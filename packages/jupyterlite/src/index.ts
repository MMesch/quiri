// The quiri kernel for JupyterLite: it runs in the browser, beside JupyterLab. The renderers and editor
// features come from quiri-jupyter, which works with this kernel and with the one for Jupyter servers.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { IKernelClient, IKernelSpecs } from '@jupyterlite/services';
import { QuiriKernel } from './kernel.js';

const PACKAGE = 'jupyterlite-quiri-kernel';
const LOGO =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1f3b4d"/>' +
      '<circle cx="32" cy="32" r="9" fill="#ffd166"/><circle cx="32" cy="32" r="18" fill="none" stroke="#ffd166" stroke-width="3" opacity=".5"/></svg>'
  );

const plugin: JupyterFrontEndPlugin<void> = {
  id: `${PACKAGE}:kernel`,
  autoStart: true,
  requires: [IKernelSpecs],
  optional: [IKernelClient],
  activate: (app: JupyterFrontEnd, kernelspecs: IKernelSpecs, client: IKernelClient | null) => {
    // Stop: JupyterLite's interrupt cancels only the cells waiting; quiri's kernels stop the running one too
    const running = new Map<string, QuiriKernel>();
    if (client) {
      const interrupt = client.interrupt.bind(client);
      client.interrupt = async (id: string) => {
        const k = running.get(id);
        await Promise.all([interrupt(id), k?.interrupt()]);
      };
    }
    const contents = app.serviceManager.contents;
    const files = {
      read: async (path: string) => {
        try {
          const m = await contents.get(path, { content: true, format: 'text', type: 'file' });
          return typeof m.content === 'string' ? m.content : undefined;
        } catch {
          return undefined;
        }
      },
      // binary files (Arrow): the contents service keeps them base64-encoded
      readBytes: async (path: string) => {
        try {
          const m = await contents.get(path, { content: true, format: 'base64', type: 'file' });
          if (typeof m.content !== 'string') return undefined;
          const s = atob(m.content),
            b = new Uint8Array(s.length);
          for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
          return b;
        } catch {
          return undefined;
        }
      },
      write: async (path: string, bytes: Uint8Array) => {
        // folders first (a Zarr store is a folder of files): the browser's file system does not make them itself
        const parts = path.split('/').slice(0, -1);
        for (let i = 1; i <= parts.length; i++) {
          const dir = parts.slice(0, i).join('/');
          if (!dir) continue;
          const there = await contents.get(dir, { content: false }).catch(() => null);
          if (!there) await contents.save(dir, { type: 'directory' });
        }
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        await contents.save(path, { type: 'file', format: 'base64', content: btoa(s) });
      }
    };
    const assetsUrl = new URL(
      URLExt.join(PageConfig.getOption('fullLabextensionsUrl'), PACKAGE, 'static', 'quiri') + '/',
      location.href
    ).href;
    // two ways to run: in a Web Worker, which keeps the page free while a cell runs (the default; it runs in the
    // page where a worker can't start), or in this page. A site can make "quiri" run in the page: "quiriHost":
    // "page" in jupyter-lite.json. Changing the kernel starts the session again.
    const main = PageConfig.getOption('quiriHost') === 'page' ? 'page' : 'worker';
    const kernels: [name: string, display: string, host: 'page' | 'worker'][] = [
      ['quiri', 'quiri', main],
      main === 'page' ? ['quiri-worker', 'quiri (worker)', 'worker'] : ['quiri-page', 'quiri (in page)', 'page']
    ];
    for (const [name, display_name, host] of kernels)
      kernelspecs.register({
        spec: {
          name,
          display_name,
          language: 'quiri',
          argv: [],
          // JupyterLab's debugger looks here, not at kernel_info
          metadata: { debugger: true },
          resources: { 'logo-32x32': LOGO, 'logo-64x64': LOGO }
        },
        create: async options => {
          const k = new QuiriKernel({ ...options, assetsUrl, files, host });
          running.set(options.id, k);
          k.disposed.connect(() => running.delete(options.id));
          return k;
        }
      });
  }
};

export default [plugin];
