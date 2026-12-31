// Where the kernel's session runs: in this page (PageHost: compiled code in a hidden same-origin page, realm.ts)
// or in a Web Worker (WorkerHost, worker.ts), which keeps the page free while a cell runs. Both take core
// requests (quiri-jupyter's core.ts) and give back its messages, so the kernel (kernel.ts) is the same for both.
import { APP_MIME, REMOTE_APPS, SCENES } from 'quiri/lib/apps.js';
import type { CoreMessage, CoreRequest } from 'quiri-jupyter/lib/core.js';
// the compiler comes with setup.js: the page host loads it when it starts (the worker has its own copy)
import type { IFiles } from './setup.js';
import type { Core } from 'quiri-jupyter/lib/core.js';

export type HostKind = 'page' | 'worker';
export type Request = Omit<CoreRequest, 'id'>;

export interface Host {
  readonly kind: HostKind;
  readonly ready: Promise<void>;
  /** send a request; messages before its reply go to `on`; resolves with the reply */
  request(msg: Request, on?: (m: CoreMessage) => void): Promise<CoreMessage>;
  /** Stop: the run stops before its next item; a worker that doesn't stop soon is started again */
  interrupt(): Promise<void>;
  dispose(): void;
}

/** the output width of the notebook on screen */
export function chartWidth(): number {
  const panel = [...document.querySelectorAll<HTMLElement>('.jp-NotebookPanel')].find(
    p => p.offsetParent !== null && !p.classList.contains('lm-mod-hidden')
  );
  const area =
    panel?.querySelector<HTMLElement>('.jp-Cell-outputArea') ?? panel?.querySelector<HTMLElement>('.jp-Cell-inputArea');
  const w = area?.clientWidth || panel?.clientWidth || window.innerWidth;
  return Math.round(w - 16); // the output's own padding
}

export class PageHost implements Host {
  readonly kind = 'page';
  readonly ready: Promise<void>;
  private realm: import('./realm.js').IframeRealm | undefined;
  private core: Core | undefined;
  private ids = 0;

  constructor(assetsUrl: string, files: IFiles) {
    this.ready = (async () => {
      const [{ IframeRealm }, { setup }] = await Promise.all([import('./realm.js'), import('./setup.js')]);
      const realm = (this.realm = new IframeRealm());
      await realm.ready;
      this.core = setup({ realm, assetsUrl, files, chartWidth, core: { setActive: o => (realm.active = o) } });
    })();
  }

  async request(msg: Request, on?: (m: CoreMessage) => void): Promise<CoreMessage> {
    await this.ready;
    const id = ++this.ids;
    let reply: CoreMessage | undefined;
    await this.core!.handle({ ...msg, id } as CoreRequest, m => {
      if (m.type === 'reply') reply = m;
      else on?.(m);
    });
    return reply ?? { id, type: 'reply', status: 'error', ename: 'KernelError', evalue: 'no reply', traceback: [] };
  }

  async interrupt(): Promise<void> {
    // between items the run gives the page a turn, and this is answered there; a long item can't be stopped here
    await this.request({ type: 'interrupt' });
  }

  dispose(): void {
    this.realm?.dispose();
  }
}

/** how long a worker may take to say hello before the kernel runs in the page instead */
const WORKER_START_MS = 8000;

/** how long a Stop waits for the run to end before the worker is started again */
const STOP_MS = 1500;

export class WorkerHost implements Host {
  readonly kind = 'worker';
  ready: Promise<void>;
  private worker!: Worker;
  private ids = 0;
  /** what a new worker needs to be where this one was: the cells that ran (last code, by cell), the notebook's
   *  cells, jupyterlab-reactive's comm */
  private history = new Map<string, string>();
  private lastCells: { id: unknown; source?: unknown }[] | undefined;
  private reactive: { data: unknown; cells?: { id: unknown; source?: unknown }[] } | undefined;
  /** runs going on now (request ids) */
  private running = new Set<number>();
  private pending = new Map<number, { on?: (m: CoreMessage) => void; done: (m: CoreMessage) => void }>();
  /** apps drawn here whose code runs in the worker: each mount's listener */
  private mounts = new Map<number, (u: { tree?: unknown; error?: string | null; kept?: string }) => void>();
  private mountIds = 0;

  constructor(
    private assetsUrl: string,
    private files: IFiles
  ) {
    this.ready = this.boot();
  }

  private boot(): Promise<void> {
    const worker = (this.worker = new Worker(new URL('worker/worker.js', this.assetsUrl), {
      type: 'module',
      name: 'quiri kernel'
    }));
    worker.addEventListener('message', e => worker === this.worker && void this.onMessage(e.data));
    return new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('the worker did not start')), WORKER_START_MS);
      worker.addEventListener('error', e => {
        clearTimeout(timer);
        fail(new Error(`the worker did not start: ${e.message || 'error'}`));
      });
      worker.addEventListener('message', e => {
        if (e.data?.hello) {
          clearTimeout(timer);
          worker.postMessage({ start: { assetsUrl: this.assetsUrl } });
          ok();
        }
      });
    });
  }

  private async onMessage(m: any): Promise<void> {
    if (m?.rpc) return this.answer(m);
    if (m?.appUpdate) return this.mounts.get(m.appUpdate.mount)?.(m.appUpdate);
    if (typeof m?.id !== 'number') return;
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.type === 'reply') {
      this.pending.delete(m.id);
      p.done(m);
      return;
    }
    if (m.type === 'display') {
      // a large 3D view's data came along: keep it here under its id, where the renderer looks
      const sc = (m.data as Record<string, any>)?.['application/vnd.quiri.scene+json'];
      if (sc?.$scene !== undefined) {
        SCENES.set(sc.id, sc.$scene);
        delete sc.$scene;
      }
      // an app made in the worker: the renderer finds this link under its id
      const app = (m.data as Record<string, any>)?.[APP_MIME];
      if (app?.remote && app.id) REMOTE_APPS.set(app.id, this.remoteApp(app.id, app.key));
    }
    p.on?.(m);
  }

  private remoteApp(id: string, key?: string): import('quiri/lib/apps.js').RemoteApp {
    return {
      $remote: true,
      key,
      mount: (kept, offscreen, update) => {
        const mount = ++this.mountIds;
        this.mounts.set(mount, update);
        this.worker.postMessage({ appOp: 'mount', app: id, mount, kept, offscreen });
        return {
          send: msg => this.worker.postMessage({ appOp: 'message', mount, msg }),
          drawn: () => this.worker.postMessage({ appOp: 'drawn', mount }),
          canvas: (slot, canvas, w, dpr) =>
            this.worker.postMessage({ appOp: 'canvas', mount, slot, canvas, w, dpr }, [canvas as Transferable]),
          resize: (slot, w, dpr) => this.worker.postMessage({ appOp: 'resize', mount, slot, w, dpr }),
          unmount: () => {
            this.mounts.delete(mount);
            this.worker.postMessage({ appOp: 'unmount', mount });
          }
        };
      }
    };
  }

  /** files: only the page reaches JupyterLab's contents */
  private async answer(m: { rpc: number; op: string; path: string; bytes?: Uint8Array }): Promise<void> {
    try {
      let result: unknown;
      if (m.op === 'read') result = await this.files.read(m.path);
      else if (m.op === 'readBytes') result = await this.files.readBytes?.(m.path);
      else if (m.op === 'write') {
        if (!this.files.write) throw new Error('this page cannot save files');
        await this.files.write(m.path, m.bytes!);
      } else throw new Error(`unknown file request ${m.op}`);
      this.worker.postMessage({ rpc: m.rpc, result });
    } catch (e) {
      this.worker.postMessage({ rpc: m.rpc, error: e instanceof Error ? e.message : String(e) });
    }
  }

  async request(msg: Request, on?: (m: CoreMessage) => void): Promise<CoreMessage> {
    await this.ready;
    if (msg.type === 'cells') this.lastCells = msg.cells;
    else if (msg.type === 'reactive-open') this.reactive = { data: msg.data };
    else if (msg.type === 'reactive-cells' && this.reactive) this.reactive.cells = msg.cells;
    else if (msg.type === 'reactive-close') this.reactive = undefined;
    const id = ++this.ids;
    if (msg.type === 'execute') this.running.add(id);
    const reply = await this.post(msg, id, on);
    this.running.delete(id);
    if (msg.type === 'execute' && reply.status === 'ok' && msg.cellId && msg.storeHistory !== false) {
      this.history.delete(msg.cellId);
      this.history.set(msg.cellId, String(msg.code ?? ''));
    }
    return reply;
  }

  private post(msg: Request, id: number, on?: (m: CoreMessage) => void): Promise<CoreMessage> {
    return new Promise<CoreMessage>(done => {
      this.pending.set(id, { on, done });
      this.worker.postMessage({ ...msg, id, width: chartWidth() });
    });
  }

  /** Stop: the run stops before its next item. One long item holds the worker: after STOP_MS it is started
   *  again, and the cells that had run are run again (quietly), so their names are back. */
  async interrupt(): Promise<void> {
    if (!this.running.size) return;
    const watched = [...this.running];
    this.worker.postMessage({ type: 'interrupt', id: ++this.ids });
    await new Promise(r => setTimeout(r, STOP_MS));
    if (watched.some(id => this.pending.has(id))) await this.restart();
  }

  private async restart(): Promise<void> {
    this.worker.terminate();
    for (const [id, p] of this.pending)
      p.done({
        id,
        type: 'reply',
        status: 'error',
        ename: 'Interrupted',
        evalue: 'stopped: the kernel was started again, and the cells that had run were run again',
        traceback: []
      });
    this.pending.clear();
    this.running.clear();
    for (const f of this.mounts.values())
      f({ error: 'The kernel was started again: run this cell to start the app again.' });
    this.mounts.clear();
    this.ready = this.boot().then(() => this.replay());
    await this.ready.catch(e => console.warn('quiri: the kernel could not start again:', e));
  }

  /** a new worker: the notebook's cells, the reactive comm, then the cells that had run, in the notebook's order */
  private async replay(): Promise<void> {
    if (this.lastCells) await this.post({ type: 'cells', cells: this.lastCells }, ++this.ids);
    if (this.reactive) {
      await this.post({ type: 'reactive-open', data: this.reactive.data }, ++this.ids);
      if (this.reactive.cells) await this.post({ type: 'reactive-cells', cells: this.reactive.cells }, ++this.ids);
    }
    const order = (this.reactive?.cells ?? this.lastCells ?? []).map(c => String(c.id));
    const at = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
    const runs = [...this.history].map(([cellId, code], i) => ({ cellId, code, i }));
    runs.sort((a, b) => at(a.cellId) - at(b.cellId) || a.i - b.i);
    for (const r of runs) {
      const reply = await this.post(
        { type: 'execute', code: r.code, cellId: r.cellId, storeHistory: true },
        ++this.ids
      );
      if (reply.status !== 'ok') this.history.delete(r.cellId);
    }
  }

  dispose(): void {
    this.worker.terminate();
    for (const [id, p] of this.pending)
      p.done({ id, type: 'reply', status: 'error', ename: 'KernelError', evalue: 'the kernel stopped', traceback: [] });
    this.pending.clear();
  }
}

/** The worker host, or the page host where a worker can't start (or `kind` asks for the page). */
export async function startHost(kind: HostKind, assetsUrl: string, files: IFiles): Promise<Host> {
  if (kind === 'worker' && typeof Worker !== 'undefined') {
    const w = new WorkerHost(assetsUrl, files);
    try {
      await w.ready;
      return w;
    } catch (e) {
      console.warn('quiri: running the kernel in the page:', e);
      w.dispose();
    }
  }
  const p = new PageHost(assetsUrl, files);
  await p.ready;
  return p;
}
