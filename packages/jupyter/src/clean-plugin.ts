// Running a quiri notebook is not editing it. JupyterLab counts new outputs and execution counts as changes, so a
// notebook that was only run asks "Save your work?" when it is closed. Outputs come back by running again, and on a
// JupyterLite site a saved copy stays in the browser in place of the published notebook. So while a quiri
// notebook's code and text are as they were when it was opened or last saved, it counts as saved. A real edit (a
// cell's source or type, a cell added, removed or moved) still asks. The setting `runningIsNotEditing` turns it off.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker, type NotebookPanel } from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';

const ID = 'quiri-jupyter:clean';

/** What an edit changes: each cell's type and source (not outputs, execution counts or metadata). */
function fingerprint(panel: NotebookPanel): string {
  const cells = panel.model?.sharedModel.cells ?? [];
  return JSON.stringify(cells.map(c => [c.cell_type, c.getSource()]));
}

function isQuiri(panel: NotebookPanel): boolean {
  const m = panel.model;
  const spec = m?.getMetadata('kernelspec') as { language?: string; name?: string } | undefined;
  const info = m?.getMetadata('language_info') as { name?: string } | undefined;
  const kernel = panel.sessionContext.session?.kernel?.name ?? '';
  return (
    spec?.language === 'quiri' ||
    info?.name === 'quiri' ||
    kernel.startsWith('quiri') ||
    !!spec?.name?.startsWith('quiri')
  );
}

export const cleanPlugin: JupyterFrontEndPlugin<void> = {
  id: ID,
  autoStart: true,
  requires: [INotebookTracker],
  optional: [ISettingRegistry],
  activate: (_app: JupyterFrontEnd, tracker: INotebookTracker, settings: ISettingRegistry | null) => {
    let on = true;
    if (settings)
      void settings
        .load(ID)
        .then(s => {
          const read = () => (on = s.get('runningIsNotEditing').composite !== false);
          read();
          s.changed.connect(read);
        })
        .catch(() => undefined);

    tracker.widgetAdded.connect((_, panel) => {
      void panel.context.ready.then(() => {
        const model = panel.model;
        if (!model) return;
        let saved = fingerprint(panel);
        panel.context.saveState.connect((_, state) => {
          if (state === 'completed') saved = fingerprint(panel);
        });
        // after a revert or a reload from disk the file is the reference again
        panel.context.fileChanged.connect(() => (saved = fingerprint(panel)));
        model.stateChanged.connect((_, change) => {
          if (change.name !== 'dirty' || change.newValue !== true || !on || !isQuiri(panel)) return;
          if (fingerprint(panel) === saved) model.dirty = false;
        });
        // the code changed and changed back: saved again
        model.contentChanged.connect(() => {
          if (model.dirty && on && isQuiri(panel) && fingerprint(panel) === saved) model.dirty = false;
        });
      });
    });
  }
};
