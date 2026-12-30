// Apps made by a notebook, kept on the page until the notebook's renderer draws them (a function cannot
// travel in an output; the output carries the app's id).
export const APP_MIME = 'application/vnd.qurio.app+json';
export const APPS = new Map<string, unknown>();
let n = 0;
export function registerApp(app: unknown): string {
  const id = `app${++n}-${Date.now().toString(36)}`;
  APPS.set(id, app);
  return id;
}

/** Large 3D views (an isosurface of an MRI): kept on the page, the output carries the id. Small ones travel
 *  in the output itself, so a saved notebook still shows them. */
export const SCENES = new Map<string, unknown>();
export function registerScene(data: unknown): string {
  const id = `scene${++n}-${Date.now().toString(36)}`;
  SCENES.set(id, data);
  if (SCENES.size > 40) SCENES.delete(SCENES.keys().next().value as string); // the oldest go
  return id;
}
