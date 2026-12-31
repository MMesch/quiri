// Apps made by a notebook, kept on the page until the notebook's renderer draws them (a function cannot
// travel in an output; the output carries the app's id).
export const APP_MIME = 'application/vnd.quiri.app+json';
/** a slider bound to a notebook name (`t := slider 0 9 3`; jupyter's bind-plugin.ts draws it) */
export const BIND_MIME = 'application/vnd.quiri.bind+json';
// The maps live on globalThis: the kernel that registers an app and the renderer that draws it can come
// from different bundles (two JupyterLab extensions), each with its own copy of this module.
const shared = globalThis as unknown as {
  __quiriApps?: Map<string, unknown>;
  __quiriScenes?: Map<string, unknown>;
  __quiriRemoteApps?: Map<string, RemoteApp>;
};
export const APPS: Map<string, unknown> = (shared.__quiriApps ??= new Map());

/** An app made in another thread (the kernel in a Web Worker): the page draws it through this link
 *  (app-remote.ts has the other side). `mount` starts it with the state kept from the last visit (ui.kept). */
export interface RemoteApp {
  $remote: true;
  key?: string;
  /** `offscreen`: the page can hand canvases over (fields and pictures are then drawn in the worker) */
  mount(
    kept: string | undefined,
    offscreen: boolean,
    update: (u: { tree?: unknown; error?: string | null; kept?: string }) => void
  ): {
    send(msg: unknown): void;
    unmount(): void;
    drawn(): void;
    canvas(slot: number, canvas: unknown, cssWidth: number, dpr: number): void;
    resize(slot: number, cssWidth: number, dpr: number): void;
  };
}
export const REMOTE_APPS: Map<string, RemoteApp> = (shared.__quiriRemoteApps ??= new Map());
let n = 0;
export function registerApp(app: unknown): string {
  const id = `app${++n}-${Date.now().toString(36)}`;
  APPS.set(id, app);
  return id;
}

/** Large 3D views (an isosurface of an MRI): kept on the page, the output carries the id. Small ones travel
 *  in the output itself, so a saved notebook still shows them. */
export const SCENES: Map<string, unknown> = (shared.__quiriScenes ??= new Map());
export function registerScene(data: unknown): string {
  const id = `scene${++n}-${Date.now().toString(36)}`;
  SCENES.set(id, data);
  if (SCENES.size > 40) SCENES.delete(SCENES.keys().next().value as string); // the oldest go
  return id;
}
