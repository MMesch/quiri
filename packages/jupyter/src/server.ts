// The quiri side of the kernel for Jupyter servers: a Node process that runs one quiri session and
// talks to the Python kernel (quiri_kernel/kernel.py, which speaks the Jupyter protocol) through
// JSON lines on stdin and stdout. Built into one file, quiri_kernel/server/server.mjs.
//
// Requests: {"id": 1, "type": "execute" | "complete" | "inspect" | "cells", ...}
// Answers:  {"id": 1, "type": "stream" | "display" | "plan", ...} while it runs, then {"id": 1, "type": "reply", ...}
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { Session, type ExecuteResult, type Output, type Package } from 'quiri/lib/session.js';
import { LanguageService } from 'quiri/lib/lsp.js';
import { APP_MIME } from 'quiri/lib/apps.js';
import { atOf as _atOf, messageOf, stackOf } from 'quiri/lib/errors.js';
import { completeReply, inspectReply, planOf, Reactive } from './replies.js';
import { Debugger, type DapRequest } from './debug.js';

/** A request from the Python side. */
interface Request {
  id: number;
  type:
    | 'execute'
    | 'complete'
    | 'inspect'
    | 'cells'
    | 'ping'
    | 'reactive-open'
    | 'reactive-cells'
    | 'reactive-close'
    | 'debug';
  code?: string;
  cursor?: number;
  cellId?: string;
  deleted?: string[];
  storeHistory?: boolean;
  count?: number;
  cells?: { id: unknown; source?: unknown }[];
  data?: unknown;
}

/** the debugger (debug.ts): the Python side passes debug_request contents and sends replies and events */
let debuggerState: Debugger | null = null;
const dbg = () => (debuggerState ??= new Debugger(session));

/** jupyterlab-reactive's comm, when the notebook opened one (the Python side owns the comm) */
let reactive: Reactive | null = null;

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

async function execute(id: number, msg: Request): Promise<void> {
  const out: Output = {
    log: (text, name) => send({ id, type: 'stream', name, text }),
    display: data => send({ id, type: 'display', data: forJupyter(data as Record<string, unknown>) })
  };
  let result: ExecuteResult;
  active = out;
  try {
    await ready;
    const info =
      msg.storeHistory !== false && msg.cellId
        ? { cellId: String(msg.cellId), deleted: msg.deleted, count: msg.count }
        : {};
    if (msg.cellId && msg.storeHistory !== false) dbg().beforeRun(String(msg.cellId)); // record while breakpoints are set
    result = await session.execute(String(msg.code ?? ''), out, info);
    if (msg.cellId && msg.storeHistory !== false)
      for (const e of dbg().afterRun(
        String(msg.cellId),
        String(msg.code ?? ''),
        Number(msg.count ?? 0),
        result.status === 'ok'
      ))
        send({ id, type: 'debug', data: e });
    if (reactive) {
      const report = reactive.report(result, msg.cellId);
      if (report) send({ id, type: 'reactive', data: report });
    } else {
      const plan = planOf(result, msg.cellId);
      if (plan) send({ id, type: 'plan', data: plan });
      const cells = session.preview();
      if (cells) send({ id, type: 'plan', data: { type: 'preview', cells, labels: session.labels() } });
    }
  } catch (e) {
    result = { status: 'error', ename: 'KernelError', evalue: messageOf(e), traceback: [stackOf(e)] };
  } finally {
    active = null;
  }
  send({ id, type: 'reply', ...result });
}

async function handle(msg: Request): Promise<void> {
  const id = Number(msg.id);
  try {
    switch (msg.type) {
      case 'execute':
        return await execute(id, msg);
      case 'complete':
        await ready;
        return send({ id, type: 'reply', ...completeReply(lsp, String(msg.code), Number(msg.cursor)) });
      case 'inspect':
        await ready;
        return send({ id, type: 'reply', ...(await inspectReply(lsp, String(msg.code), Number(msg.cursor))) });
      case 'cells': {
        await ready;
        session.setCells((msg.cells ?? []).map(c => [String(c.id), String(c.source ?? '')] as [string, string]));
        const cells = session.preview();
        return send({
          id,
          type: 'reply',
          preview: cells ? { type: 'preview', cells, labels: session.labels() } : null
        });
      }
      case 'ping':
        await ready;
        return send({ id, type: 'reply', status: 'ok' });
      case 'reactive-open':
        await ready;
        reactive = new Reactive(session);
        return send({ id, type: 'reply', messages: reactive.open(msg.data) });
      case 'reactive-cells':
        await ready;
        return send({ id, type: 'reply', messages: reactive ? reactive.cells(msg.cells) : [] });
      case 'debug': {
        await ready;
        const { reply, events } = await dbg().request(msg.data as DapRequest);
        return send({ id, type: 'reply', reply, events });
      }
      case 'reactive-close':
        reactive = null;
        session.selfPlanning = true;
        return send({ id, type: 'reply', status: 'ok' });
      default:
        return send({
          id,
          type: 'reply',
          status: 'error',
          ename: 'ProtocolError',
          evalue: `unknown request ${msg.type}`,
          traceback: []
        });
    }
  } catch (e) {
    send({ id, type: 'reply', status: 'error', ename: 'KernelError', evalue: messageOf(e), traceback: [stackOf(e)] });
  }
}

// One request at a time, in order: the Python side waits for each reply.
let queue = Promise.resolve();
createInterface({ input: process.stdin })
  .on('line', line => {
    if (!line.trim()) return;
    let msg: Request;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    queue = queue.then(() => handle(msg));
  })
  .on('close', () => {
    void queue.then(() => process.exit(0));
  });
