import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { IKernelSpecs } from '@jupyterlite/services';
import { IEditorLanguageRegistry } from '@jupyterlab/codemirror';
import { qurioLanguage } from './editor.js';
import { stepperPlugin } from './stepper.js';
import { literatePlugin } from './literate.js';
import { diagnosticsPlugin } from './diagnostics.js';
import { appPlugin } from './app-plugin.js';
import { scenePlugin } from './scene-plugin.js';

import { QurioKernel } from './kernel.js';

const PACKAGE = 'jupyterlite-qurio-kernel';
const LOGO = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1f3b4d"/>' +
  '<circle cx="32" cy="32" r="9" fill="#ffd166"/><circle cx="32" cy="32" r="18" fill="none" stroke="#ffd166" stroke-width="3" opacity=".5"/></svg>');

const plugin: JupyterFrontEndPlugin<void> = {
  id: `${PACKAGE}:kernel`,
  autoStart: true,
  requires: [IKernelSpecs],
  activate: (app: JupyterFrontEnd, kernelspecs: IKernelSpecs) => {
    const contents = app.serviceManager.contents;
    const files = {
      read: async (path: string) => {
        try {
          const m = await contents.get(path, { content: true, format: 'text', type: 'file' });
          return typeof m.content === 'string' ? m.content : undefined;
        } catch { return undefined; }
      },
      // binary files (Arrow): the contents service keeps them base64-encoded
      readBytes: async (path: string) => {
        try {
          const m = await contents.get(path, { content: true, format: 'base64', type: 'file' });
          if (typeof m.content !== 'string') return undefined;
          const s = atob(m.content), b = new Uint8Array(s.length);
          for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
          return b;
        } catch { return undefined; }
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
    const assetsUrl = new URL(URLExt.join(PageConfig.getOption('fullLabextensionsUrl'), PACKAGE, 'static', 'qurio') + '/', location.href).href;
    kernelspecs.register({
      spec: { name: 'qurio', display_name: 'qurio', language: 'qurio', argv: [], resources: { 'logo-32x32': LOGO, 'logo-64x64': LOGO } },
      create: async options => new QurioKernel({ ...options, assetsUrl, files })
    });
  }
};

/** qurio in the editor: colours from the kernel's own lexer (not another language's mode). */
const language: JupyterFrontEndPlugin<void> = {
  id: `${PACKAGE}:language`,
  autoStart: true,
  requires: [IEditorLanguageRegistry],
  activate: (_app: JupyterFrontEnd, languages: IEditorLanguageRegistry) => {
    languages.addLanguage({ name: 'qurio', displayName: 'qurio', mime: 'text/x-qurio', extensions: ['qurio'], support: qurioLanguage });
  }
};

export default [plugin, language, diagnosticsPlugin, literatePlugin, stepperPlugin, appPlugin, scenePlugin];
