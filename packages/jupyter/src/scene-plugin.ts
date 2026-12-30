// Draws a 3D view (space module) in a cell's output. three.js is loaded the first time one is shown.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IRenderMimeRegistry, type IRenderMime } from '@jupyterlab/rendermime';
import { Widget } from '@lumino/widgets';
import { SCENES } from 'quiri/lib/apps.js';

export const SCENE_MIME = 'application/vnd.quiri.scene+json';

class SceneOutput extends Widget implements IRenderMime.IRenderer {
  private stop?: () => void;
  constructor() {
    super();
    this.addClass('quiri-scene-output');
  }
  async renderModel(model: IRenderMime.IMimeModel): Promise<void> {
    this.stop?.();
    this.node.textContent = '';
    let data = model.data[SCENE_MIME] as any;
    if (data?.id) {
      // a large view, kept on the page while the notebook is open
      data = SCENES.get(data.id);
      if (!data) {
        this.node.innerHTML =
          '<div style="padding:10px 12px;border:1px dashed var(--jp-border-color1);border-radius:8px;color:var(--jp-ui-font-color2);font-size:13px">A large 3D view. Run the cell to draw it.</div>';
        return;
      }
    }
    const { mountScene } = await import('quiri/lib/scene-render.js');
    this.stop = mountScene(this.node, data);
  }
  dispose(): void {
    this.stop?.();
    super.dispose();
  }
}

export const scenePlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:scenes',
  autoStart: true,
  requires: [IRenderMimeRegistry],
  activate: (_app: JupyterFrontEnd, registry: IRenderMimeRegistry) => {
    registry.addFactory(
      { safe: true, mimeTypes: [SCENE_MIME], defaultRank: 10, createRenderer: () => new SceneOutput() },
      10
    );
  }
};
