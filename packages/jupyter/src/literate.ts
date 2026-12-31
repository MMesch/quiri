// Literate output: {{ expr }} in a markdown cell shows the value of expr, so the prose can quote numbers
// that the notebook computes ("the mean mass is {{ round meanMass }} g") and they stay true when the data
// or the code changes.
//
// The values come from the language service (lsp.ts, method quiri/evaluate), which checks each expression
// against the notebook's names and runs it only if it does nothing but compute. They are filled in when a
// markdown cell is rendered, and again after any code cell runs. An expression whose names are not defined
// yet (cells not run) stays as written, greyed; one with an error is marked, with the message as its tooltip.
// Code spans and code blocks are left alone, so `{{ x }}` can still be written about.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker, type NotebookPanel } from '@jupyterlab/notebook';
import { KernelTransport } from './lsp-client.js';

const CSS = `.quiri-inline{font-variant-numeric:tabular-nums;border-bottom:1px dotted currentColor;cursor:help}
.quiri-inline-pending{opacity:.55;font-family:var(--jp-code-font-family);font-size:.92em}
.quiri-inline-error{opacity:.8;font-family:var(--jp-code-font-family);font-size:.92em;text-decoration:underline wavy #ec4647;text-decoration-skip-ink:none;border-bottom:none}`;

const PATTERN = /\{\{([\s\S]+?)\}\}/g;
type Answer = { text: string } | { error: string };

/** Text nodes holding {{ … }} in rendered markdown, outside code. */
function holes(root: Element): Text[] {
  const out: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n =>
      n.parentElement?.closest('code, pre, .quiri-inline')
        ? NodeFilter.FILTER_REJECT
        : /\{\{[\s\S]+?\}\}/.test(n.nodeValue ?? '')
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text);
  return out;
}

/** Replace each {{ expr }} in the text nodes by a span that remembers its expression. */
function mark(root: Element): void {
  for (const node of holes(root)) {
    const text = node.nodeValue ?? '';
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(PATTERN)) {
      frag.append(text.slice(last, m.index));
      const span = document.createElement('span');
      span.className = 'quiri-inline quiri-inline-pending';
      span.dataset.expr = m[1].trim();
      span.textContent = m[0];
      span.title = 'run the cells above to see this value';
      frag.append(span);
      last = m.index! + m[0].length;
    }
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
}

/** set only what changed: a span rewritten with the same text is still a change the page has to draw */
function put(span: HTMLElement, cls: string, text: string, title: string): void {
  if (span.className !== cls) span.className = cls;
  if (span.textContent !== text) span.textContent = text;
  if (span.title !== title) span.title = title;
}

function show(span: HTMLElement, a: Answer): void {
  const expr = span.dataset.expr!;
  if ('text' in a) put(span, 'quiri-inline', a.text, `{{ ${expr} }}`);
  else {
    const pending = /unknown name|run the cell/.test(a.error);
    put(
      span,
      'quiri-inline ' + (pending ? 'quiri-inline-pending' : 'quiri-inline-error'),
      `{{ ${expr} }}`,
      pending ? `run the cells above to see this value (${a.error})` : a.error
    );
  }
}

export const literatePlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:literate',
  autoStart: true,
  requires: [INotebookTracker],
  activate: (_app: JupyterFrontEnd, tracker: INotebookTracker) => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const transports = new WeakMap<object, KernelTransport>();
    const timers = new WeakMap<object, number>();
    // answers kept until code runs (only then can a value change): a cell drawn again when it scrolls into view is
    // filled from here, without asking the kernel
    const known = new WeakMap<object, Map<string, Answer>>();

    const fill = async (panel: NotebookPanel) => {
      const node = panel.content.node;
      const kernel = panel.sessionContext.session?.kernel;
      if (!kernel || !node.querySelector('.jp-MarkdownCell')) return;
      const info = await kernel.info.catch(() => undefined);
      if (info?.language_info?.name !== 'quiri') return;
      node.querySelectorAll('.jp-MarkdownCell .jp-RenderedMarkdown').forEach(mark);
      const spans = [...node.querySelectorAll<HTMLElement>('.jp-MarkdownCell .quiri-inline[data-expr]')];
      if (!spans.length) return;
      let cache = known.get(panel);
      if (!cache) known.set(panel, (cache = new Map()));
      for (const s of spans) {
        const a = cache.get(s.dataset.expr!);
        if (a) show(s, a);
      }
      const missing = [...new Set(spans.map(s => s.dataset.expr!).filter(e => !cache!.has(e)))];
      if (!missing.length) return;
      let t = transports.get(kernel);
      if (!t) transports.set(kernel, (t = new KernelTransport(kernel)));
      const answers = await t.request<Answer[]>('quiri/evaluate', { expressions: missing }).catch(() => undefined);
      answers?.forEach((a, i) => cache!.set(missing[i], a));
      for (const s of spans) {
        const a = cache.get(s.dataset.expr!);
        if (a && s.isConnected) show(s, a);
      }
    };
    const soon = (panel: NotebookPanel, ms = 150) => {
      clearTimeout(timers.get(panel));
      timers.set(
        panel,
        window.setTimeout(() => void fill(panel), ms)
      );
    };

    const watch = (panel: NotebookPanel) => {
      // a markdown cell rendered (or rendered again after an edit): new text to fill
      new MutationObserver(records => {
        if (
          records.some(
            r =>
              // not our own spans' text: a value not known yet shows '{{ expr }}' there, which would start this again
              !(r.target as Element).closest?.('.quiri-inline') &&
              [...r.addedNodes].some(n =>
                n.nodeType === 1
                  ? !(n as Element).classList.contains('quiri-inline')
                  : n.nodeType === 3 && /\{\{/.test(n.nodeValue ?? '')
              )
          )
        )
          soon(panel);
      }).observe(panel.content.node, { childList: true, subtree: true });
      // after code runs (from any button, or a rerun the page starts), every value may have changed: the kernel
      // goes idle after an execute_input. (Not after any idle: the requests made here make the kernel busy too.)
      let ran = false;
      panel.sessionContext.iopubMessage.connect((_, msg) => {
        if (msg.header.msg_type === 'execute_input') ran = true;
        else if (msg.header.msg_type === 'status' && (msg.content as any).execution_state === 'idle' && ran) {
          ran = false;
          known.get(panel)?.clear(); // values may have changed
          soon(panel, 200);
        }
      });
      panel.sessionContext.kernelChanged.connect(() => {
        known.get(panel)?.clear();
        soon(panel, 300);
      });
      panel.sessionContext.ready.then(() => soon(panel, 300));
    };
    tracker.widgetAdded.connect((_, panel) => watch(panel));
    tracker.forEach(watch);
  }
};
