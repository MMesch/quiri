// quiri's charts with JupyterLab's own Vega renderer, without its PNG copy. After drawing a chart, that renderer makes
// a PNG of it and writes it into the output (model.setData), which renders the output again; in a JupyterLite site
// served as it is (GitHub Pages) this went round without end, the page stopped answering and its memory grew by
// gigabytes in seconds (under a host whose security policy makes the PNG fail, nothing happened). For quiri's charts
// (Vega-Lite whose text is '<chart>') the renderer is handed a view of the output that says a PNG is already there,
// so it draws the chart and stops. Nothing is written into the notebook; other kernels' charts are left alone.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IRenderMimeRegistry, type IRenderMime } from '@jupyterlab/rendermime';

const VEGALITE = 'application/vnd.vegalite.v5+json';

const isQuiriChart = (model: IRenderMime.IMimeModel) =>
  model.data['text/plain'] === '<chart>' && VEGALITE in model.data;

/** The output as the renderer sees it: with a PNG said to be there already, and nothing written back. */
const drawOnly = (model: IRenderMime.IMimeModel): IRenderMime.IMimeModel => ({
  trusted: model.trusted,
  metadata: model.metadata,
  data: { ...model.data, 'image/png': 'quiri: no PNG copy' },
  setData: () => undefined
});

const WRAPPED = Symbol('quiri charts');

/** The same factory (all its MIME types), whose renderers draw quiri's charts without the PNG copy. */
function wrap(factory: IRenderMime.IRendererFactory): IRenderMime.IRendererFactory {
  if ((factory as { [WRAPPED]?: true })[WRAPPED]) return factory;
  return Object.assign(
    {
      ...factory,
      createRenderer: (options: IRenderMime.IRendererOptions) => {
        const renderer = factory.createRenderer(options);
        const render = renderer.renderModel.bind(renderer);
        renderer.renderModel = model => render(isQuiriChart(model) ? drawOnly(model) : model);
        return renderer;
      }
    },
    { [WRAPPED]: true as const }
  );
}

export const chartPlugin: JupyterFrontEndPlugin<void> = {
  id: 'quiri-jupyter:charts',
  autoStart: true,
  requires: [IRenderMimeRegistry],
  activate: (_app: JupyterFrontEnd, registry: IRenderMimeRegistry) => {
    // JupyterLab's Vega renderer is a plugin of its own, registered before or after this one: wrap it when it comes,
    // and wrap it now if it is already there
    const add = registry.addFactory.bind(registry);
    registry.addFactory = (factory, rank) => add(factory.mimeTypes.includes(VEGALITE) ? wrap(factory) : factory, rank);
    const there = registry.getFactory(VEGALITE);
    if (there) add(wrap(there), registry.getRank(VEGALITE));
  }
};
