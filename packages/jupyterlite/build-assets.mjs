// Put the vendored packages (packages/quiri/assets/quiri, from its build-vendor.mjs) into the built extension's
// static folder: jupyterlite_quiri_kernel/labextension/static/quiri/npm/; and bundle the kernel's Web Worker
// (lib/worker.js, with the compiler) into static/quiri/worker/: worker.js and the files it imports later.
//   node build-assets.mjs     (after tsc and the labextension build, which empties static/)
import { build } from 'esbuild';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const here = new URL('.', import.meta.url).pathname;
const src = join(here, '../quiri/assets/quiri'),
  dst = join(here, 'jupyterlite_quiri_kernel/labextension/static/quiri');
if (!existsSync(join(src, 'npm/index.json')))
  throw new Error('no vendored packages: run npm run vendor in packages/quiri');
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true });
console.error('assets copied to', dst);
await build({
  entryPoints: { worker: join(here, 'lib/worker.js') },
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  outdir: join(dst, 'worker'),
  chunkNames: '[name]-[hash]',
  logLevel: 'warning'
});
console.error('worker bundled into', join(dst, 'worker'));
