// Put the vendored packages (packages/qurio/assets/qurio, from its build-vendor.mjs) into the built extension's
// static folder: jupyterlite_qurio_kernel/labextension/static/qurio/npm/.
//   node build-assets.mjs     (after the labextension build, which empties static/)
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const here = new URL('.', import.meta.url).pathname;
const src = join(here, '../qurio/assets/qurio'),
  dst = join(here, 'jupyterlite_qurio_kernel/labextension/static/qurio');
if (!existsSync(join(src, 'npm/index.json')))
  throw new Error('no vendored packages: run npm run vendor in packages/qurio');
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true });
console.error('assets copied to', dst);
