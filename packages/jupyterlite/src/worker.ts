// The quiri kernel's session in a Web Worker (host.ts WorkerHost starts it): the page stays free while a cell
// runs. Bundled on its own by build-assets.mjs into the extension's static/quiri/worker/.
//
// Page -> worker: {start: {assetsUrl}}, then core requests (core.ts), each with the notebook's chart width,
//                 {rpc, result | error} answers, and {appOp: 'mount' | 'message' | 'drawn' | 'canvas' | 'resize' | 'unmount', ...} for apps
//                 (a canvas comes transferred: OffscreenCanvas).
// Worker -> page: core messages, {rpc, op: 'read' | 'readBytes' | 'write', path, bytes} for files, which
//                 only the page can reach (JupyterLab's contents), and {appUpdate} with an app's view tree.
import type { Output } from 'quiri/lib/session.js';
import { APP_MIME, APPS, SCENES } from 'quiri/lib/apps.js';
import { serveApps } from 'quiri/lib/app-remote.js';
import type { Core, CoreRequest } from 'quiri-jupyter/lib/core.js';
import { setup } from './setup.js';

const SCENE_MIME = 'application/vnd.quiri.scene+json';
const scope = self as unknown as {
  postMessage(m: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
};

let active: Output | null = null;
for (const [name, stream] of [
  ['log', 'stdout'],
  ['info', 'stdout'],
  ['debug', 'stdout'],
  ['warn', 'stderr'],
  ['error', 'stderr']
] as const) {
  const c = console as unknown as Record<string, (...a: unknown[]) => void>;
  const orig = c[name].bind(console);
  c[name] = (...a: unknown[]) => {
    orig(...a);
    active?.log(a.map(x => (typeof x === 'string' ? x : safe(x))).join(' ') + '\n', stream);
  };
}
function safe(x: unknown): string {
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
}

// files: asked of the page
let rpcs = 0;
const waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
function ask<T>(op: string, path: string, bytes?: Uint8Array): Promise<T> {
  const rpc = ++rpcs;
  return new Promise<T>((ok, fail) => {
    waiting.set(rpc, { ok: ok as (v: unknown) => void, fail });
    scope.postMessage({ rpc, op, path, bytes });
  });
}

// apps run here (their state, update, view and commands) and are drawn by the page (app-remote.ts)
const apps = serveApps(u => scope.postMessage({ appUpdate: u }));
function forPage(data: Record<string, unknown>): Record<string, unknown> {
  const app = data[APP_MIME] as { id?: string } | undefined;
  if (app?.id) {
    const key = (APPS.get(app.id) as { key?: string } | undefined)?.key; // the page keeps a ui.kept state
    return { ...data, [APP_MIME]: { ...app, remote: true, ...(key ? { key } : {}) } };
  }
  // a large 3D view is kept by id where it was made: its data goes along, and the page keeps it under that id
  const sc = data[SCENE_MIME] as { id?: string } | undefined;
  if (sc?.id && SCENES.has(sc.id)) return { ...data, [SCENE_MIME]: { ...sc, $scene: SCENES.get(sc.id) } };
  return data;
}

let width = 640;
let core: Core | undefined;
scope.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m?.rpc) {
    const w = waiting.get(m.rpc);
    waiting.delete(m.rpc);
    if (m.error !== undefined) w?.fail(new Error(m.error));
    else w?.ok(m.result);
    return;
  }
  if (m?.appOp) {
    if (m.appOp === 'mount') apps.mount(String(m.app), Number(m.mount), m.kept, !!m.offscreen);
    else if (m.appOp === 'canvas') apps.canvas(Number(m.mount), Number(m.slot), m.canvas, Number(m.w), Number(m.dpr));
    else if (m.appOp === 'resize') apps.resize(Number(m.mount), Number(m.slot), Number(m.w), Number(m.dpr));
    else if (m.appOp === 'message') apps.message(Number(m.mount), m.msg);
    else if (m.appOp === 'drawn') apps.drawn(Number(m.mount));
    else if (m.appOp === 'unmount') apps.unmount(Number(m.mount));
    return;
  }
  if (m?.start) {
    core = setup({
      realm: {
        fn: (ps: string[], body: string) => new Function(...ps, body) as (...a: unknown[]) => unknown,
        import: (url: string) => import(/* webpackIgnore: true */ url)
      },
      assetsUrl: m.start.assetsUrl,
      files: {
        read: path => ask<string | undefined>('read', path),
        readBytes: path => ask<Uint8Array | undefined>('readBytes', path),
        write: (path, bytes) => ask<void>('write', path, bytes)
      },
      chartWidth: () => width,
      core: { setActive: o => (active = o), display: forPage }
    });
    return;
  }
  if (!core || typeof m?.id !== 'number') return;
  const req = m as CoreRequest & { width?: number };
  if (typeof req.width === 'number') width = req.width;
  void core.handle(req, msg => scope.postMessage(msg));
};
scope.postMessage({ hello: true });
