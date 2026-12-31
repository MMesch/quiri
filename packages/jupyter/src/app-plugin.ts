// Draws an app made in a notebook (ui.app, or a ui element shown on its own) in the cell's output.
// The output carries only the app's id; the app itself is kept on the page (apps.ts). Charts inside it
// are drawn by JupyterLab's own Vega-Lite renderer.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IRenderMimeRegistry, MimeModel, type IRenderMime } from '@jupyterlab/rendermime';
import { Widget } from '@lumino/widgets';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { APPS, APP_MIME, REMOTE_APPS } from 'quiri/lib/apps.js';
import { mountApp } from 'quiri/lib/ui-render.js';

const VEGA = 'application/vnd.vegalite.v5+json';

class AppOutput extends Widget implements IRenderMime.IRenderer {
  private stop?: () => void;
  constructor(private registry: IRenderMimeRegistry) {
    super();
    this.addClass('quiri-app-output');
  }
  async renderModel(model: IRenderMime.IMimeModel): Promise<void> {
    this.stop?.();
    this.node.textContent = '';
    const { id } = (model.data[APP_MIME] ?? {}) as { id?: string };
    const app = id ? (APPS.get(id) ?? REMOTE_APPS.get(id)) : undefined; // made here, or in the kernel's worker
    if (!app) {
      this.node.innerHTML =
        '<div style="padding:10px 12px;border:1px dashed var(--jp-border-color1);border-radius:8px;color:var(--jp-ui-font-color2);font-size:13px">An app. Run the cell to start it.</div>';
      return;
    }
    const host = document.createElement('div');
    this.node.appendChild(host);
    this.stop = mountApp(host, app, {
      React,
      createRoot,
      drawChart: async (node, spec) => {
        const r = this.registry.createRenderer(VEGA);
        node.textContent = '';
        Widget.attach(r, node); // attached first: the chart takes the width of the place it is drawn in
        await r.renderModel(new MimeModel({ data: { [VEGA]: spec as any }, trusted: true })); // the app's own chart, made by the ui module
        return { finalize: () => r.dispose() };
      }
    });
  }
  dispose(): void {
    this.stop?.();
    super.dispose();
  }
}

export const appPlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:apps',
  autoStart: true,
  requires: [IRenderMimeRegistry],
  activate: (_app: JupyterFrontEnd, registry: IRenderMimeRegistry) => {
    registry.addFactory(
      { safe: true, mimeTypes: [APP_MIME], defaultRank: 10, createRenderer: () => new AppOutput(registry) },
      10
    );
  }
};
