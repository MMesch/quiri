// A JupyterLite kernel's session, made the same way in the page (host.ts PageHost) and in a Web Worker
// (worker.ts): the vendored packages from the extension's static folder, files through the host's file access.
// No DOM here: what needs the page (the chart width, JupyterLab's files) comes in as functions.
import { LanguageService } from 'quiri/lib/lsp.js';
import { Session, type Package, type Realm } from 'quiri/lib/session.js';
import { kernelCore, type Core, type CoreOptions } from 'quiri-jupyter/lib/core.js';

/** File access, relative to the notebook's folder (the host resolves paths). */
export interface IFiles {
  read(path: string): Promise<string | undefined>;
  readBytes?(path: string): Promise<Uint8Array | undefined>;
  write?(path: string, bytes: Uint8Array): Promise<void>;
}

export interface SetupOptions {
  realm: Realm;
  /** the extension's static/quiri/ folder (with npm/ and arrow.js) */
  assetsUrl: string;
  files: IFiles;
  /** the output width of the notebook on screen */
  chartWidth: () => number;
  core?: CoreOptions;
}

export async function packagesAt(assetsUrl: string): Promise<Record<string, Package>> {
  const npm = new URL('npm/', assetsUrl).href;
  const index: Record<string, { js: string; types: string }> = await fetch(npm + 'index.json').then(
    r => (r.ok ? r.json() : {}),
    () => ({})
  );
  const packages: Record<string, Package> = {};
  for (const [name, p] of Object.entries(index)) {
    let files: Promise<{ entry: string; files: Record<string, string> }> | undefined;
    const get = () => (files ??= fetch(npm + p.types).then(r => r.json()));
    packages[name] = {
      url: npm + p.js,
      entry: async () => (await get()).entry,
      load: async path => (await get()).files[path]
    };
  }
  return packages;
}

/** The session and its kernel core. The core waits for the session's start itself. */
export function setup(o: SetupOptions): Core {
  const read = async (path: string) => {
    const text = await o.files.read(path);
    if (text === undefined) throw new Error(`file not found: ${path}`);
    return text;
  };
  const io = {
    readBytes: async (path: string) => {
      const b = await o.files.readBytes?.(path);
      if (!b) throw new Error(`file not found: ${path}`);
      return b;
    },
    writeBytes: async (path: string, bytes: Uint8Array) => {
      if (!o.files.write) throw new Error('this page cannot save files');
      await o.files.write(path, bytes);
    },
    arrowUrl: new URL('arrow.js', o.assetsUrl).href,
    tfUrl: new URL('tf.js', o.assetsUrl).href,
    chartWidth: o.chartWidth
  };
  let session!: Session;
  let lsp!: LanguageService;
  const ready = (async () => {
    session = new Session(o.realm, await packagesAt(o.assetsUrl), read, io);
    lsp = new LanguageService(session);
    await session.init();
  })();
  // the core is made once the session exists; until then, requests wait for it
  let core: Core | undefined;
  const made = ready.then(() => (core = kernelCore(session, lsp, Promise.resolve(), o.core)));
  return {
    handle: async (msg, send) => {
      try {
        await made;
      } catch (e) {
        send({ id: msg.id, type: 'reply', status: 'error', ename: 'KernelError', evalue: String(e), traceback: [] });
        return;
      }
      return core!.handle(msg, send);
    },
    get session() {
      return session;
    }
  };
}
