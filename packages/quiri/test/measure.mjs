// Size and speed measurements: the compiler bundle (raw/minified/gzip/brotli, per module), the
// extension, the vendored package, source lines, compile times per notebook item, memory, and
// generated code size. Run after ./build.sh and tsc:  node scripts/measure.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, brotliCompressSync, constants } from 'node:zlib';
import * as esbuild from 'esbuild';

import { newSession, run } from '../test/node-session.mjs';

const here = new URL('..', import.meta.url).pathname;
const kb = n => `${(n / 1024).toFixed(1)} KB`;
const sizes = buf => ({
  raw: buf.length,
  gz: gzipSync(buf, { level: 9 }).length,
  br: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length
});
const row = (name, s) => `| ${name} | ${kb(s.raw)} | ${kb(s.gz)} | ${kb(s.br)} |`;
const out = [];

// 1. the compiler as a standalone library (everything a page needs: parser, checker, codegen,
//    .d.ts reader, prelude, runtime library, session)
const r = await esbuild.build({
  entryPoints: [join(here, 'src/session.ts')],
  bundle: true,
  minify: true,
  format: 'esm',
  write: false,
  metafile: true,
  target: 'es2022'
});
const lib = Buffer.from(r.outputFiles[0].contents);
out.push(
  '### Compiler (standalone, minified)',
  '',
  '| | raw | gzip | brotli |',
  '|---|---|---|---|',
  row('**whole compiler** (src/session.ts bundle)', sizes(lib))
);
const mods = Object.entries(r.metafile.outputs[Object.keys(r.metafile.outputs)[0]].inputs).sort(
  (a, b) => b[1].bytesInOutput - a[1].bytesInOutput
);
for (const [file, info] of mods) out.push(`| ${file.replace(/^src\//, '')} | ${kb(info.bytesInOutput)} | | |`);

// 2. the extension as served
const ext = join(here, 'jupyterlite_quiri_kernel/labextension/static');
const files = readdirSync(ext).filter(f => f.endsWith('.js'));
const extJs = Buffer.concat(files.map(f => readFileSync(join(ext, f))));
const npm = join(ext, 'quiri/npm');
out.push(
  '',
  '### Download',
  '',
  '| | raw | gzip | brotli |',
  '|---|---|---|---|',
  row(`extension JS (${files.length} files, incl. JupyterLab glue)`, sizes(extJs))
);
for (const f of readdirSync(npm).filter(f => f !== 'index.json'))
  out.push(row(`vendored ${f}`, sizes(readFileSync(join(npm, f)))));
const ts = join(here, 'node_modules/typescript/lib/typescript.js');
if (existsSync(ts)) {
  const t = readFileSync(ts);
  const min = (await esbuild.transform(t.toString(), { minify: true, loader: 'js' })).code;
  out.push(row('*for comparison:* TypeScript compiler (typescript.js, minified)', sizes(Buffer.from(min))));
}

// 3. source size
const srcFiles = readdirSync(join(here, 'src')).filter(f => f.endsWith('.ts'));
const lines = f =>
  readFileSync(join(here, 'src', f), 'utf8')
    .split('\n')
    .filter(l => l.trim() && !/^\s*\/\//.test(l)).length;
const compilerFiles = ['syntax.ts', 'types.ts', 'check.ts', 'codegen.ts', 'dts.ts', 'prelude.ts', 'session.ts'];
out.push('', '### Source (non-blank, non-comment lines)', '', '| file | lines |', '|---|---|');
for (const f of srcFiles) out.push(`| ${f}${compilerFiles.includes(f) ? '' : ' (kernel)'} | ${lines(f)} |`);
out.push(
  `| **compiler total** | **${compilerFiles.reduce((a, f) => a + lines(f), 0)}** |`,
  `| **kernel glue total** | **${srcFiles.filter(f => !compilerFiles.includes(f)).reduce((a, f) => a + lines(f), 0)}** |`
);

// 4. speed and memory: session start (prelude), then the demo notebook, item by item
global.gc?.();
const heap0 = process.memoryUsage().heapUsed;
let t0 = performance.now();
const s = await newSession();
const initMs = performance.now() - t0;
const heap1 = process.memoryUsage().heapUsed;
const nb = JSON.parse(readFileSync(join(here, 'site/content/penguins.ipynb'), 'utf8'));
const cells = nb.cells
  .filter(c => c.cell_type === 'code')
  .map(c => c.source)
  .filter(c => !c.startsWith('%') && !c.includes('bill_lenght'));
t0 = performance.now();
await run(s, cells);
const nbMs = performance.now() - t0;
global.gc?.();
const heap2 = process.memoryUsage().heapUsed;
const st = s.stats;
const srcBytes = cells.reduce((a, c) => a + c.length, 0);
out.push(
  '',
  '### Speed and memory (Node, demo notebook)',
  '',
  `| | |`,
  `|---|---|`,
  `| session start (runtime, builtins, prelude compiled) | ${initMs.toFixed(1)} ms |`,
  `| notebook: ${st.items} items, compile (parse + check + codegen) | ${(st.parseMs + st.checkMs + st.genMs).toFixed(1)} ms (${((st.parseMs + st.checkMs + st.genMs) / st.items).toFixed(2)} ms per item) |`,
  `| notebook: run, incl. CSV load, .d.ts read, analysis | ${st.runMs.toFixed(1)} ms (total ${nbMs.toFixed(0)} ms) |`,
  `| quiri source → generated JS | ${srcBytes} B → ${st.jsBytes} B |`,
  `| heap: session ${kb(heap1 - heap0)}, after notebook ${kb(heap2 - heap0)} (incl. data) | |`
);

console.log(out.join('\n'));
