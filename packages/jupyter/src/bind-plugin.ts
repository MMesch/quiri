// A slider bound to a notebook name: the output of `t := slider 0 9 3` (the session shows it, BIND_MIME). Moving it
// writes the number into the cell's own text (so the notebook keeps it) and runs that cell again, without moving the
// selection; the cells that use t follow, as after any edit (jupyterlab-reactive, or the kernel's run plan).
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker, NotebookActions } from '@jupyterlab/notebook';
import { IRenderMimeRegistry, type IRenderMime } from '@jupyterlab/rendermime';
import { Widget } from '@lumino/widgets';
import { BIND_MIME } from 'quiri/lib/apps.js';

interface Bind {
  name: string;
  min: number;
  max: number;
  value: number;
}

/** a step of 1, 2 or 5 times a power of ten, about a hundredth of the range */
function niceStep(range: number): number {
  const raw = range / 100,
    p = Math.pow(10, Math.floor(Math.log10(raw))),
    m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
const decimals = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** the cell text with the slider's number replaced (the line `name := slider lo hi v`) */
export function withValue(source: string, name: string, text: string): string | undefined {
  const NUM = '\\(?\\s*-?\\s*[0-9.eE+]+\\s*\\)?';
  const re = new RegExp(`^(\\s*${esc(name)}\\s*:=\\s*slider\\s+${NUM}\\s+${NUM}\\s+)(${NUM})(.*)$`, 'm');
  if (!re.test(source)) return undefined;
  const v = text.startsWith('-') ? `(${text})` : text;
  return source.replace(re, (_m, head: string, _old: string, rest: string) => head + v + rest);
}

class BindOutput extends Widget implements IRenderMime.IRenderer {
  constructor(private tracker: INotebookTracker) {
    super();
    this.addClass('quiri-bind');
  }

  async renderModel(model: IRenderMime.IMimeModel): Promise<void> {
    const b = model.data[BIND_MIME] as unknown as Bind;
    const step = niceStep(b.max - b.min),
      dp = decimals(step);
    this.node.innerHTML = '';
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:4px 2px;font-size:13px;max-width:520px';
    const name = document.createElement('code');
    name.textContent = b.name;
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min: String(b.min), max: String(b.max), step: String(step) });
    input.value = String(b.value);
    input.style.cssText = 'flex:1;min-width:120px;accent-color:var(--jp-brand-color1)';
    input.setAttribute('aria-label', b.name);
    const shown = document.createElement('span');
    shown.style.cssText = 'min-width:4em;text-align:right;font-variant-numeric:tabular-nums';
    const show = () => (shown.textContent = Number(input.value).toFixed(dp));
    show();
    input.addEventListener('input', show);
    // on release (a drag that ran the cell at each step would rebuild this slider under the finger)
    input.addEventListener('change', () => this.apply(b.name, String(Number(Number(input.value).toFixed(dp)))));
    row.append(name, input, shown);
    this.node.appendChild(row);
  }

  /** write the number into the cell that shows this slider, and run that cell */
  private apply(name: string, text: string): void {
    let done = false;
    this.tracker.forEach(panel => {
      if (done) return;
      const cell = panel.content.widgets.find(c => c.node.contains(this.node));
      if (!cell) return;
      done = true;
      const src = withValue(cell.model.sharedModel.getSource(), name, text);
      if (src === undefined) return; // the cell no longer says name := slider ...
      cell.model.sharedModel.setSource(src);
      void NotebookActions.runCells(panel.content, [cell], panel.sessionContext);
    });
  }
}

export const bindPlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:bind',
  autoStart: true,
  requires: [IRenderMimeRegistry, INotebookTracker],
  activate: (_app: JupyterFrontEnd, registry: IRenderMimeRegistry, tracker: INotebookTracker) => {
    registry.addFactory(
      { safe: true, mimeTypes: [BIND_MIME], defaultRank: 10, createRenderer: () => new BindOutput(tracker) },
      10
    );
  }
};
