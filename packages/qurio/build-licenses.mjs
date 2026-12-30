// Write the licence notices of every npm package in an esbuild bundle, from its metafile.
//   node build-licenses.mjs [metafile out.txt "what the bundle is"]
// Without arguments: dist/qurio-app.js, the script of built apps (`qurio build` copies the notices
// next to each app as THIRD-PARTY-LICENSES.txt).
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
const [
  metaPath = join(here, 'dist/qurio-app.meta.json'),
  outPath = join(here, 'dist/qurio-app.LICENSES.txt'),
  what = 'qurio-app.js, the script of apps built with qurio'
] = process.argv.slice(2);
const meta = JSON.parse(readFileSync(metaPath, 'utf8'));

// the package folder of each bundled input: the path up to and including node_modules/<name>
const dirs = new Map();
for (const input of Object.keys(meta.inputs)) {
  const m = input.match(/^(.*node_modules\/(@[^/]+\/)?[^/]+)\//);
  if (m) dirs.set(m[1], true);
}

const licenceFile = dir => readdirSync(dir).find(f => /^(licen[cs]e|copying)(\.|$)/i.test(f));
const pkgs = [...dirs.keys()].sort().map(rel => {
  const dir = join(process.cwd(), rel);
  return { dir, pj: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')), file: licenceFile(dir) };
});
// Some packages of a monorepo (vega-util, vega-scale, ...) ship no licence file of their own: use the
// text of a sibling from the same project and licence (vega-view's), and say so.
const family = name => name.replace(/^@[^/]+\//, '').split('-')[0];
const parts = [],
  missing = [];
for (const { dir, pj, file } of pkgs) {
  let text;
  if (file) text = readFileSync(join(dir, file), 'utf8').trim();
  else {
    const sib = pkgs.find(q => q.file && family(q.pj.name) === family(pj.name) && q.pj.license === pj.license);
    if (sib)
      text =
        `(no licence file in this package; the ${pj.license} text of ${sib.pj.name}, from the same project:)\n` +
        readFileSync(join(sib.dir, sib.file), 'utf8').trim();
    else {
      text = `License: ${pj.license ?? 'not stated'} (no licence file in the package)`;
      missing.push(pj.name);
    }
  }
  parts.push(`${pj.name} ${pj.version} (${pj.license ?? 'unknown'})\n${'-'.repeat(60)}\n${text}`);
}
if (missing.length) {
  console.error(`no licence text found for: ${missing.join(', ')}`);
  process.exit(1);
}
const head = `Third-party software bundled into ${what}.\nqurio itself is under the BSD 3-Clause License: https://github.com/mmesch/qurio\n\n`;
writeFileSync(outPath, head + parts.join('\n\n\n') + '\n');
console.error(`licence notices of ${parts.length} bundled packages written to ${outPath}`);
