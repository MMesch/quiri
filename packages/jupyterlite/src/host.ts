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

  dispose(): void {
    this.realm?.dispose();
  }
}

/** how long a worker may take to say hello before the kernel runs in the page instead */
const WORKER_START_MS = 8000;

export class WorkerHost implements Host {
  readonly kind = 'worker';
  readonly ready: Promise<void>;
  private worker: Worker;
  private ids = 0;
  private pending = new Map<number, { on?: (m: CoreMessage) => void; done: (m: CoreMessage) => void }>();
  /** apps drawn here whose code runs in the worker: each mount's listener */
  private mounts = new Map<number, (u: { tree?: unknown; error?: string | null; kept?: string }) => void>();
  private mountIds = 0;

  constructor(
    assetsUrl: string,
    private files: IFiles
  ) {
    this.worker = new Worker(new URL('worker/worker.js', assetsUrl), { type: 'module', name: 'quiri kernel' });
    this.ready = new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('the worker did not start')), WORKER_START_MS);
      this.worker.addEventListener('error', e => {
        clearTimeout(timer);
        fail(new Error(`the worker did not start: ${e.message || 'error'}`));
      });
      this.worker.addEventListener('message', e => {
        if (e.data?.hello) {
          clearTimeout(timer);
          this.worker.postMessage({ start: { assetsUrl } });
          ok();
        }
      });
    });
    this.worker.addEventListener('message', e => void this.onMessage(e.data));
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
      mount: (kept, update) => {
        const mount = ++this.mountIds;
        this.mounts.set(mount, update);
        this.worker.postMessage({ appOp: 'mount', app: id, mount, kept });
        return {
          send: msg => this.worker.postMessage({ appOp: 'message', mount, msg }),
          drawn: () => this.worker.postMessage({ appOp: 'drawn', mount }),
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
    const id = ++this.ids;
    return new Promise<CoreMessage>(done => {
      this.pending.set(id, { on, done });
      this.worker.postMessage({ ...msg, id, width: chartWidth() });
    });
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
