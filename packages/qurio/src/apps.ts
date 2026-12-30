// Apps made by a notebook, kept on the page until the notebook's renderer draws them (a function cannot
// travel in an output; the output carries the app's id).
export const APP_MIME = 'application/vnd.qurio.app+json';
// The maps live on globalThis: the kernel that registers an app and the renderer that draws it can come
// from different bundles (two JupyterLab extensions), each with its own copy of this module.
const shared = globalThis as unknown as { __qurioApps?: Map<string, unknown>; __qurioScenes?: Map<string, unknown> };
export const APPS: Map<string, unknown> = (shared.__qurioApps ??= new Map());
let n = 0;
export function registerApp(app: unknown): string {
  const id = `app${++n}-${Date.now().toString(36)}`;
  APPS.set(id, app);
  return id;
}

/** Large 3D views (an isosurface of an MRI): kept on the page, the output carries the id. Small ones travel
 *  in the output itself, so a saved notebook still shows them. */
export const SCENES: Map<string, unknown> = (shared.__qurioScenes ??= new Map());
export function registerScene(data: unknown): string {
  const id = `scene${++n}-${Date.now().toString(36)}`;
  SCENES.set(id, data);
  if (SCENES.size > 40) SCENES.delete(SCENES.keys().next().value as string); // the oldest go
  return id;
}
