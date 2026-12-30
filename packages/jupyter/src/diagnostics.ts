// Problems underlined as you type, from the language service (lsp.ts) through the LSP client
// (lsp-client.ts): a few hundred milliseconds after an edit, the cell's text is synchronised
// (textDocument/didChange) and its diagnostics requested (textDocument/diagnostic, the pull model of LSP 3.17).
// Errors get a red wavy line, warnings (a match missing a case) an amber one; the message is the span's
// tooltip, and a tap on it shows the message in the type bubble.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IEditorExtensionRegistry, EditorExtensionRegistry } from '@jupyterlab/codemirror';
import { INotebookTracker, type NotebookPanel } from '@jupyterlab/notebook';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { KernelTransport, LspClient } from './lsp-client.js';

const setDiagnostics = StateEffect.define<{ from: number; to: number; message: string; severity: string }[]>();
const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setDiagnostics))
        v = Decoration.set(
          e.value
            .filter(d => d.to > d.from)
            .map(d =>
              Decoration.mark({
                class: d.severity === 'error' ? 'quiri-error' : 'quiri-warning',
                attributes: { title: d.message }
              }).range(d.from, d.to)
            ),
          true
        );
    return v;
  },
  provide: f => EditorView.decorations.from(f)
});

const CSS = `.quiri-error{text-decoration:underline wavy #ec4647;text-decoration-skip-ink:none;text-underline-offset:3px}
.quiri-warning{text-decoration:underline wavy #d99a00;text-decoration-skip-ink:none;text-underline-offset:3px}`;

export const diagnosticsPlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:diagnostics',
  autoStart: true,
  requires: [IEditorExtensionRegistry, INotebookTracker],
  activate: (_app: JupyterFrontEnd, registry: IEditorExtensionRegistry, tracker: INotebookTracker) => {
    registry.addExtension({
      name: 'quiri:diagnostics',
      factory: () => EditorExtensionRegistry.createImmutableExtension(field)
    });
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const timers = new WeakMap<object, number>();
    const clients = new WeakMap<object, LspClient>(); // one per kernel connection
    const check = async (panel: NotebookPanel, cell: any) => {
      const kernel = panel.sessionContext.session?.kernel;
      if (!kernel || cell.model.type !== 'code') return;
      const info = await kernel.info.catch(() => undefined);
      if (info?.language_info?.name !== 'quiri') return;
      const code: string = cell.model.sharedModel.getSource();
      let client = clients.get(kernel);
      if (!client) clients.set(kernel, (client = new LspClient(new KernelTransport(kernel))));
      const ds = await client.diagnostics(`cell:${cell.model.id}`, code).catch(() => undefined);
      if (!ds || cell.model.sharedModel.getSource() !== code) return; // typed on meanwhile: the next check will come
      const view: EditorView | undefined = (cell.editor as any)?.editor;
      if (!view) return;
      const doc = view.state.doc;
      const pos = (p: { line: number; character: number }) => {
        const l = doc.line(Math.min(Math.max(p.line + 1, 1), doc.lines));
        return Math.min(l.from + p.character, l.to);
      };
      const span = (d: (typeof ds)[number]) => {
        // at least one character, inside the document (an error at the very end marks the last one)
        let from = pos(d.range.start);
        const to = Math.min(Math.max(pos(d.range.end), from + 1), doc.length);
        if (from >= to) from = Math.max(0, to - 1);
        return { from, to, message: d.message, severity: d.severity === 1 ? 'error' : 'warning' };
      };
      view.dispatch({ effects: setDiagnostics.of(ds.map(span)) });
    };
    const watch = (panel: NotebookPanel) => {
      const hook = (cell: any) => {
        if (!cell || (cell as any).__quiriDiag) return;
        (cell as any).__quiriDiag = true;
        cell.model.contentChanged.connect(() => {
          clearTimeout(timers.get(cell));
          timers.set(
            cell,
            window.setTimeout(() => void check(panel, cell), 450)
          );
        });
      };
      panel.content.widgets.forEach(hook);
      panel.content.model?.cells.changed.connect(() => setTimeout(() => panel.content.widgets.forEach(hook), 0));
      panel.content.activeCellChanged.connect((_, c) => hook(c));
    };
    tracker.widgetAdded.connect((_, panel) => watch(panel));
    tracker.forEach(watch);
  }
};
