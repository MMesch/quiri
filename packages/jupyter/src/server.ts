// The quiri side of the kernel for Jupyter servers: a Node process that runs one quiri session and
// talks to the Python kernel (quiri_kernel/kernel.py, which speaks the Jupyter protocol) through
// JSON lines on stdin and stdout. Built into one file, quiri_kernel/server/server.mjs.
//
// The requests and answers are core.ts's, shared with the JupyterLite kernel.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { Session, type Output, type Package } from 'quiri/lib/session.js';
import { LanguageService } from 'quiri/lib/lsp.js';
import { APP_MIME } from 'quiri/lib/apps.js';
import { kernelCore, type CoreRequest } from './core.js';

const SCENE_MIME = 'application/vnd.quiri.scene+json';

// The protocol owns stdout: keep a private writer, and send everything else that is printed (by
// quiri's print, or by a JavaScript library) to the running cell as a stream.
const write = process.stdout.write.bind(process.stdout);
const send = (msg: Record<string, unknown>) => {
  write(JSON.stringify(msg) + '\n');
};
let active: Output | null = null;
for (const [name, stream] of [
  ['log', 'stdout'],
  ['info', 'stdout'],
  ['debug', 'stdout'],
  ['warn', 'stderr'],
  ['error', 'stderr']
] as const) {
  (console as unknown as Record<string, (...a: unknown[]) => void>)[name] = (...a: unknown[]) => {
    const text = a.map(x => (typeof x === 'string' ? x : safe(x))).join(' ') + '\n';
    if (active) active.log(text, stream);
    else process.stderr.write(text);
  };
}
process.stdout.write = ((chunk: string | Uint8Array) => {
  const t = String(chunk);
  if (active) active.log(t, 'stdout');
  else process.stderr.write(t);
  return true;
}) as typeof process.stdout.write;

function safe(x: unknown): string {
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
}

// Where the vendored packages and arrow.js are: next to this file once built (server/assets), or in
// the quiri package when run from a source checkout (QUIRI_ASSETS).
const here = dirname(fileURLToPath(import.meta.url));
const assets = process.env.QUIRI_ASSETS ?? join(here, 'assets');

function packages(): Record<string, Package> {
  const dir = join(assets, 'npm');
  let index: Record<string, { js: string; types: string }> = {};
  try {
    index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  } catch {
    /* no vendored packages */
  }
  const out: Record<string, Package> = {};
  for (const [name, p] of Object.entries(index)) {
    let files: { entry: string; files: Record<string, string> } | undefined;
    const get = () => (files ??= JSON.parse(readFileSync(join(dir, p.types), 'utf8')));
    out[name] = {
      url: pathToFileURL(join(dir, p.js)).href,
      entry: async () => get().entry,
      load: async (path: string) => get().files[path]
    };
  }
  return out;
}

// Files are read and written relative to the kernel's working folder: the notebook's folder.
const cwd = process.cwd();
const realm = {
  fn: (ps: string[], body: string) => new Function(...ps, body) as (...a: unknown[]) => unknown,
  import: (url: string) => import(url)
};
const io = {
  readBytes: async (path: string) => new Uint8Array(readFileSync(resolve(cwd, path))),
  writeBytes: async (path: string, bytes: Uint8Array) => {
    const f = resolve(cwd, path);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, bytes);
  },
  arrowUrl: pathToFileURL(join(assets, 'arrow.js')).href,
  tfUrl: pathToFileURL(join(assets, 'tf.js')).href,
  // a chart that fills a JupyterLab output makes the output grow without end: draw it at a set width
  chartWidth: () => Number(process.env.QUIRI_CHART_WIDTH) || 640,
  chartFill: false,
  // QUIRI_OFFLINE=1: only the vendored packages, nothing fetched from esm.sh
  remotePackages: !/^(1|true|yes)$/i.test(process.env.QUIRI_OFFLINE ?? '')
};
const session = new Session(realm, packages(), async path => readFileSync(resolve(cwd, path), 'utf8'), io);
const lsp = new LanguageService(session);
const ready = session.init();

// Apps and 3D scenes are drawn by the page that runs the session (JupyterLite). This kernel runs on the
// server, so it shows a note in their place, with whatever text the output also has.
const APP_NOTE =
  '<div style="padding:10px 12px;border:1px dashed #999;border-radius:8px;font-size:13px">' +
  'An interactive quiri app. Apps and 3D views run in the browser: open this notebook in JupyterLite, ' +
  'or build the app with <code>quiri build</code>. This kernel shows the other outputs.</div>';
function forJupyter(data: Record<string, unknown>): Record<string, unknown> {
  if (!(APP_MIME in data) && !(SCENE_MIME in data)) return data;
  const { [APP_MIME]: _a, [SCENE_MIME]: _s, ...rest } = data;
  return {
    'text/plain': 'An interactive quiri app (runs in JupyterLite or as a built app).',
    ...rest,
    'text/html': APP_NOTE
  };
}

const core = kernelCore(session, lsp, ready, { setActive: o => (active = o), display: forJupyter });

// One request at a time, in order: the Python side waits for each reply.
let queue = Promise.resolve();
createInterface({ input: process.stdin })
  .on('line', line => {
    if (!line.trim()) return;
    let msg: CoreRequest;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    queue = queue.then(() => core.handle(msg, send));
  })
  .on('close', () => {
    void queue.then(() => process.exit(0));
  });
