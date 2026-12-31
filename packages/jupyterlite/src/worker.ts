// The quiri kernel's session in a Web Worker (host.ts WorkerHost starts it): the page stays free while a cell
// runs. Bundled on its own by build-assets.mjs into the extension's static/quiri/worker/.
//
// Page -> worker: {start: {assetsUrl}}, then core requests (core.ts), each with the notebook's chart width,
//                 and {rpc, result | error} answers.
// Worker -> page: core messages, and {rpc, op: 'read' | 'readBytes' | 'write', path, bytes} for files, which
//                 only the page can reach (JupyterLab's contents).
import type { Output } from 'quiri/lib/session.js';
import { APP_MIME, SCENES } from 'quiri/lib/apps.js';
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

// An app is drawn by the page that holds its functions: not yet across the worker's boundary
const APP_NOTE =
  '<div style="padding:10px 12px;border:1px dashed #999;border-radius:8px;font-size:13px">' +
  'An interactive quiri app. Apps are drawn by the kernel <b>quiri</b> (in the page) for now; this kernel ' +
  '(<b>quiri (worker)</b>) shows the other outputs. Change the kernel to see the app.</div>';
function forPage(data: Record<string, unknown>): Record<string, unknown> {
  if (APP_MIME in data) {
    const { [APP_MIME]: _a, ...rest } = data;
    return { 'text/plain': 'An interactive quiri app', ...rest, 'text/html': APP_NOTE };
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
