// Bundle the kernel's Node side (src/server.ts with the quiri compiler and runtime) into one file,
// quiri_kernel/server/server.mjs, with the vendored packages beside it (server/assets) and the
// licence notices of what it bundles. The Python package then needs no npm at install time.
//   node build-server.mjs     (after tsc here, and the quiri package's build and vendor steps)
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
const out = join(here, 'quiri_kernel/server');
const assets = join(here, '../quiri/assets/quiri');
if (!existsSync(join(assets, 'npm/index.json')))
  throw new Error('no vendored packages: run npm run vendor in packages/quiri');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(here, 'lib/server.js')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  outfile: join(out, 'server.mjs'),
  metafile: true,
  minify: false,
  logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
}).then(r =>
  import('node:fs').then(fs => fs.writeFileSync(join(here, 'lib/server.meta.json'), JSON.stringify(r.metafile)))
);
cpSync(assets, join(out, 'assets'), { recursive: true });
execFileSync(
  'node',
  [
    join(here, '../quiri/build-licenses.mjs'),
    join(here, 'lib/server.meta.json'),
    join(out, 'THIRD-PARTY-LICENSES.txt'),
    'server.mjs, the Node side of the quiri kernel'
  ],
  { stdio: 'inherit', cwd: here }
);
console.error('kernel server built in', out);
