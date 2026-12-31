// Seeing what a cell computes, line by line, without changing its code:
//  * values beside lines: after a run, each definition's value is shown faintly at the end of its line, cut short;
//    a tap opens it in full with its type. Nothing is added to the notebook, and editing the cell clears them.
//    (%values off turns them off.)
//  * peeking inside a line (session.ts): tapping a |> shows what flows into it, through the type bubble.
// Stepping through a cell is the debugger's (debug.ts; jupyterlab-mobile's Step, JupyterLab's debugger).
// The values come from the kernel's language service (lsp.ts: quiri/lineValues).
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IEditorExtensionRegistry, EditorExtensionRegistry } from '@jupyterlab/codemirror';
import { INotebookTracker, type NotebookPanel } from '@jupyterlab/notebook';
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { KernelTransport } from './lsp-client.js';
import type { LineValue } from 'quiri/lib/lsp.js';

// beside a line, jupyterlab-mobile's values take the place of quiri's own (they show the same); in a cell paused
// in the debugger quiri's stay hidden even before the first value: they are the values of the last full run, and
// lines below the pause have not run yet
const CSS = `.quiri-hint{opacity:.5;font-size:.86em;margin-left:1.5em;cursor:pointer;white-space:pre;font-variant-numeric:tabular-nums}
.quiri-hint:hover{opacity:.85}
.jp-Cell:has(.jpm-dbg-value) .quiri-hint{display:none}
.jp-Cell.jpm-mod-paused .quiri-hint{display:none}
.quiri-pop{position:fixed;z-index:1000;max-width:min(92vw,640px);max-height:50vh;overflow:auto;background:var(--jp-layout-color0,#fff);color:var(--jp-ui-font-color0,#222);border:1px solid var(--jp-border-color1,#ccc);border-radius:6px;box-shadow:0 4px 18px rgba(0,0,0,.18);padding:8px 10px;font-family:var(--jp-code-font-family);font-size:12px}
.quiri-pop b{display:block;margin-bottom:4px;font-weight:600}
.quiri-pop pre{margin:0;white-space:pre-wrap;word-break:break-word}`;

const setHints = StateEffect.define<LineValue[]>();

let popover: HTMLElement | undefined;
function closePop() {
  popover?.remove();
  popover = undefined;
}
function openPop(anchor: HTMLElement, title: string, body: string) {
  closePop();
  const el = document.createElement('div');
  el.className = 'quiri-pop';
  const b = document.createElement('b');
  b.textContent = title;
  const pre = document.createElement('pre');
  pre.textContent = body;
  if (body.includes('\n')) pre.style.whiteSpace = 'pre'; // a table keeps its columns
  el.append(b, pre);
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect(),
    w = el.offsetWidth,
    h = el.offsetHeight;
  el.style.left = `${Math.max(6, Math.min(r.left, window.innerWidth - w - 6))}px`;
  el.style.top = `${r.bottom + h + 8 < window.innerHeight ? r.bottom + 4 : Math.max(6, r.top - h - 4)}px`;
  popover = el;
  setTimeout(
    () =>
      document.addEventListener(
        'pointerdown',
        e => {
          if (!el.contains(e.target as Node)) closePop();
        },
        { once: true }
      ),
    0
  );
}

class Hint extends WidgetType {
  constructor(readonly v: LineValue) {
    super();
  }
  eq(o: Hint) {
    return o.v.short === this.v.short && o.v.line === this.v.line && o.v.type === this.v.type;
  }
  toDOM() {
    const s = document.createElement('span');
    s.className = 'quiri-hint';
    s.textContent = `= ${this.v.short}`;
    s.title = this.v.type;
    s.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
    });
    s.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      openPop(s, this.v.type, this.v.full);
    });
    return s;
  }
  ignoreEvent() {
    return true;
  }
}

const field = StateField.define<{ hints: LineValue[]; deco: DecorationSet }>({
  create: () => ({ hints: [], deco: Decoration.none }),
  update(v, tr) {
    let { hints } = v;
    let changed = false;
    if (tr.docChanged) {
      hints = [];
      changed = true;
    } // the code changed: the values were of other code
    for (const e of tr.effects)
      if (e.is(setHints)) {
        hints = e.value;
        changed = true;
      }
    if (!changed) return v;
    const doc = tr.state.doc,
      ranges: Range<Decoration>[] = [];
    const lineOf = (n: number) => doc.line(Math.min(Math.max(n, 1), doc.lines));
    for (const h of hints)
      if (h.endLine <= doc.lines)
        ranges.push(Decoration.widget({ widget: new Hint(h), side: 1 }).range(lineOf(h.endLine).to));
    return { hints, deco: Decoration.set(ranges, true) };
  },
  provide: f => EditorView.decorations.from(f, v => v.deco)
});

export const linesPlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:lines',
  autoStart: true,
  requires: [IEditorExtensionRegistry, INotebookTracker],
  activate: (app: JupyterFrontEnd, registry: IEditorExtensionRegistry, tracker: INotebookTracker) => {
    registry.addExtension({
      name: 'quiri:lines',
      factory: () => EditorExtensionRegistry.createImmutableExtension(field)
    });
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const transports = new WeakMap<object, KernelTransport>();
    const isQuiri = async (panel: NotebookPanel) => {
      const k = panel.sessionContext.session?.kernel;
      if (!k) return undefined;
      const info = await k.info.catch(() => undefined);
      if (info?.language_info?.name !== 'quiri') return undefined;
      let t = transports.get(k);
      if (!t) transports.set(k, (t = new KernelTransport(k)));
      return t;
    };
    const viewOf = (cell: any): EditorView | undefined => cell?.editor?.editor;

    // values beside lines: asked for after every run
    const refresh = async (panel: NotebookPanel) => {
      const t = await isQuiri(panel);
      if (!t) return;
      const cells = panel.content.widgets.filter(c => c.model.type === 'code');
      const res = await t
        .request<Record<string, LineValue[]>>('quiri/lineValues', { cellIds: cells.map(c => c.model.id) })
        .catch(() => undefined);
      if (!res) return;
      for (const c of cells) {
        const view = viewOf(c),
          hs = res[c.model.id];
        if (view && hs) view.dispatch({ effects: setHints.of(hs) });
      }
    };
    const timers = new WeakMap<object, number>();
    const soon = (panel: NotebookPanel) => {
      clearTimeout(timers.get(panel));
      timers.set(
        panel,
        window.setTimeout(() => void refresh(panel), 200)
      );
    };

    const watch = (panel: NotebookPanel) => {
      // after code runs, every value may have changed: the kernel goes idle after an execute_input
      let ran = false;
      panel.sessionContext.iopubMessage.connect((_, msg) => {
        if (msg.header.msg_type === 'execute_input') ran = true;
        else if (msg.header.msg_type === 'status' && (msg.content as any).execution_state === 'idle' && ran) {
          ran = false;
          soon(panel);
        }
      });
      panel.sessionContext.ready.then(() => soon(panel));
    };
    tracker.widgetAdded.connect((_, panel) => watch(panel));
    tracker.forEach(watch);
  }
};
