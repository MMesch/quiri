// Seeing what a cell computes, line by line, without changing its code:
//  * values beside lines: after a run, each definition's value is shown faintly at the end of its line, cut short;
//    a tap opens it in full with its type. Nothing is added to the notebook, and editing the cell clears them.
//    (%values off turns them off.)
//  * stepping: the "step" button on the active cell runs it one definition at a time, highlighting the line and
//    showing its value and what it printed, in a small bar under the cell: next, run the rest, stop. A step changes
//    nothing in the session; "run the rest" runs the cell as usual.
//  * peeking inside a line (session.ts): tapping a |> shows what flows into it, through the type bubble.
// The values come from the kernel's language service (lsp.ts: quiri/lineValues, quiri/step).
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IEditorExtensionRegistry, EditorExtensionRegistry } from '@jupyterlab/codemirror';
import { LabIcon } from '@jupyterlab/ui-components';
import { INotebookTracker, type NotebookPanel } from '@jupyterlab/notebook';
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { KernelTransport } from './lsp-client.js';
import type { LineValue, StepResult } from 'quiri/lib/lsp.js';

const STEP_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path class="jp-icon3" d="M3 4.5l5 3.5-5 3.5z" fill="#616161"/><rect class="jp-icon3" x="10" y="4" width="7.5" height="2" rx="1" fill="#616161"/><rect class="jp-icon3" x="10" y="9" width="7.5" height="2" rx="1" fill="#616161"/><rect class="jp-icon3" x="3" y="14" width="14.5" height="2" rx="1" fill="#616161" opacity=".45"/></svg>';
const stepIcon = new LabIcon({ name: 'quiri:step', svgstr: STEP_SVG });

const CSS = `.quiri-hint{opacity:.5;font-size:.86em;margin-left:1.5em;cursor:pointer;white-space:pre;font-variant-numeric:tabular-nums}
.quiri-hint:hover{opacity:.85}
.jp-Cell:has(.jpm-dbg-value) .quiri-hint{display:none}
.quiri-step{background:rgba(255,200,60,.16)}
.quiri-step-error{background:rgba(236,70,71,.14)}
.quiri-pop{position:fixed;z-index:1000;max-width:min(92vw,640px);max-height:50vh;overflow:auto;background:var(--jp-layout-color0,#fff);color:var(--jp-ui-font-color0,#222);border:1px solid var(--jp-border-color1,#ccc);border-radius:6px;box-shadow:0 4px 18px rgba(0,0,0,.18);padding:8px 10px;font-family:var(--jp-code-font-family);font-size:12px}
.quiri-pop b{display:block;margin-bottom:4px;font-weight:600}
.quiri-pop pre{margin:0;white-space:pre-wrap;word-break:break-word}
.quiri-stepbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:4px 0 2px 0;padding:5px 8px;border-radius:6px;background:var(--jp-layout-color2,#f3f3f3);font:12px var(--jp-ui-font-family)}
.quiri-stepbar button{font:12px var(--jp-ui-font-family);padding:2px 9px;border-radius:5px;border:1px solid var(--jp-border-color1,#bbb);background:var(--jp-layout-color0,#fff);cursor:pointer}
.quiri-stepbar .quiri-steplabel{margin-right:auto;color:var(--jp-ui-font-color1,#444)}
.quiri-stepbar pre{flex-basis:100%;margin:2px 0 0;max-height:12em;overflow:auto;white-space:pre-wrap;font:12px var(--jp-code-font-family)}
.quiri-stepbar pre.err{color:#c0392b}`;

type Step = { lines: [number, number]; error: boolean } | null;
const setHints = StateEffect.define<LineValue[]>();
const setStep = StateEffect.define<Step>();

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

const field = StateField.define<{ hints: LineValue[]; step: Step; deco: DecorationSet }>({
  create: () => ({ hints: [], step: null, deco: Decoration.none }),
  update(v, tr) {
    let { hints, step } = v;
    let changed = false;
    if (tr.docChanged) {
      hints = [];
      step = null;
      changed = true;
    } // the code changed: the values were of other code
    for (const e of tr.effects) {
      if (e.is(setHints)) {
        hints = e.value;
        changed = true;
      }
      if (e.is(setStep)) {
        step = e.value;
        changed = true;
      }
    }
    if (!changed) return v;
    const doc = tr.state.doc,
      ranges: Range<Decoration>[] = [];
    const lineOf = (n: number) => doc.line(Math.min(Math.max(n, 1), doc.lines));
    if (step)
      for (let n = step.lines[0]; n <= step.lines[1] && n <= doc.lines; n++)
        ranges.push(Decoration.line({ class: step.error ? 'quiri-step-error' : 'quiri-step' }).range(lineOf(n).from));
    for (const h of hints)
      if (h.endLine <= doc.lines)
        ranges.push(Decoration.widget({ widget: new Hint(h), side: 1 }).range(lineOf(h.endLine).to));
    return { hints, step, deco: Decoration.set(ranges, true) };
  },
  provide: f => EditorView.decorations.from(f, v => v.deco)
});

export const stepperPlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:stepper',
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

    // ---- values beside lines: asked for after every run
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
        if (view && hs && !steps.has(c)) view.dispatch({ effects: setHints.of(hs) });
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

    // ---- stepping
    const steps = new Map<
      any,
      { panel: NotebookPanel; code: string; index: number; count: number; bar: HTMLElement }
    >();
    const stop = (cell: any, keep = false) => {
      const s = steps.get(cell);
      if (!s) return;
      steps.delete(cell);
      if (!keep) s.bar.remove();
      const view = viewOf(cell);
      if (view) view.dispatch({ effects: setStep.of(null) });
    };
    const show = (cell: any, r: StepResult) => {
      const s = steps.get(cell)!;
      const view = viewOf(cell);
      const label = s.bar.querySelector('.quiri-steplabel')!;
      const out = s.bar.querySelector('pre')!;
      const next = s.bar.querySelector('button[data-k=next]') as HTMLButtonElement;
      const done = r.error || r.index + 1 >= r.count;
      label.textContent = r.error
        ? `stopped at line ${r.line}`
        : `line ${r.line}${r.endLine > r.line ? `–${r.endLine}` : ''} · step ${r.index + 1} of ${r.count}${done ? ' · the end' : ''}`;
      const lines = [...(r.value ? [r.value.type, r.value.full] : []), ...r.outputs];
      out.textContent = r.error ? r.error : lines.join('\n');
      out.style.whiteSpace = r.value && r.value.full.includes('\n') ? 'pre' : 'pre-wrap'; // a table keeps its columns (and scrolls sideways)
      out.className = r.error ? 'err' : '';
      out.style.display = out.textContent ? '' : 'none';
      next.disabled = !!done;
      if (view) {
        view.dispatch({
          effects: [
            setStep.of({ lines: [r.line, Math.max(r.line, r.endLine)], error: !!r.error }),
            ...(r.value
              ? [setHints.of([...view.state.field(field).hints.filter(h => h.line !== r.value!.line), r.value])]
              : [])
          ]
        });
        const at = view.state.doc.line(Math.min(Math.max(r.line, 1), view.state.doc.lines)).from;
        view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'nearest' }) });
      }
    };
    const advance = async (cell: any) => {
      const s = steps.get(cell);
      if (!s) return;
      const t = await isQuiri(s.panel);
      if (!t) return;
      const r = await t
        .request<StepResult>('quiri/step', { cellId: cell.model.id, code: s.code, index: s.index })
        .catch(
          (e: any) =>
            ({
              index: s.index,
              count: s.count,
              line: 1,
              endLine: 1,
              outputs: [],
              error: String(e?.message ?? e)
            }) as StepResult
        );
      if (!steps.has(cell)) return;
      if (!r.count) {
        show(cell, { ...r, error: r.error ?? 'nothing to step through' });
        return;
      }
      s.count = r.count;
      show(cell, r);
      s.index = r.index + 1;
    };
    const start = (panel: NotebookPanel, cell: any) => {
      if (steps.has(cell)) return void advance(cell);
      const bar = document.createElement('div');
      bar.className = 'quiri-stepbar';
      bar.innerHTML =
        '<span class="quiri-steplabel">stepping</span><button data-k="next" title="run the next definition">next ▸</button><button data-k="rest" title="run the whole cell as usual">run the rest</button><button data-k="stop" title="stop stepping">stop</button><pre style="display:none"></pre>';
      bar.addEventListener('click', e => {
        const k = (e.target as HTMLElement).closest('button')?.getAttribute('data-k');
        if (k === 'next') void advance(cell);
        if (k === 'stop') stop(cell);
        if (k === 'rest') {
          stop(cell);
          panel.content.activeCellIndex = panel.content.widgets.indexOf(cell);
          void app.commands.execute('notebook:run-cell');
        }
      });
      const input = cell.node.querySelector('.jp-Cell-inputWrapper') ?? cell.node;
      input.insertAdjacentElement('afterend', bar);
      steps.set(cell, { panel, code: cell.model.sharedModel.getSource(), index: 0, count: 0, bar });
      void advance(cell);
    };

    // ---- the step button: one command, 'quiri:step'. On a phone, jupyterlab-mobile shows it in the cell's row of
    // buttons (run, step, edit, ⋯); on a desktop, JupyterLab's own cell toolbar shows it (schema/stepper.json).
    const current = () => {
      const panel = tracker.currentWidget;
      const cell = panel?.content.activeCell as any;
      return panel && cell ? { panel, cell } : undefined;
    };
    const quiriPanels = new WeakSet<object>();
    app.commands.addCommand('quiri:step', {
      label: 'Step through this cell',
      caption: 'Step through this cell, one definition at a time',
      icon: stepIcon,
      isVisible: () => {
        const c = current();
        return !!c && c.cell.model.type === 'code' && quiriPanels.has(c.panel);
      },
      execute: () => {
        const c = current();
        if (c && c.cell.model.type === 'code') start(c.panel, c.cell);
      }
    });
    void app.restored.then(() => {
      if (!app.commands.hasCommand('mobile-notebook:add-cell-action')) return;
      void app.commands.execute('mobile-notebook:add-cell-action', {
        id: 'quiri-step',
        label: 'Step through this cell',
        icon: STEP_SVG,
        command: 'quiri:step',
        placement: 'row',
        show: 'active',
        when: { cellType: ['code'], kernel: ['quiri'] }
      });
    });
    const placeChip = async (panel: NotebookPanel) => {
      if (await isQuiri(panel)) quiriPanels.add(panel);
      else quiriPanels.delete(panel);
      app.commands.notifyCommandChanged('quiri:step');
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
      panel.content.activeCellChanged.connect(() => void placeChip(panel));
      panel.sessionContext.ready.then(() => {
        void placeChip(panel);
        soon(panel);
      });
      // editing a cell while stepping stops the stepping (the steps were of other code)
      const hook = (cell: any) => {
        if (!cell || cell.__quiriSteps) return;
        cell.__quiriSteps = true;
        cell.model.contentChanged.connect(() => {
          const s = steps.get(cell);
          if (s && cell.model.sharedModel.getSource() !== s.code) stop(cell);
        });
      };
      panel.content.widgets.forEach(hook);
      panel.content.model?.cells.changed.connect(() => setTimeout(() => panel.content.widgets.forEach(hook), 0));
      panel.content.activeCellChanged.connect((_, c) => hook(c));
    };
    tracker.currentChanged.connect(() => app.commands.notifyCommandChanged('quiri:step'));
    tracker.widgetAdded.connect((_, panel) => watch(panel));
    tracker.forEach(watch);
  }
};
