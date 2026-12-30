// Curated JS packages for offline use: each is bundled into one minified ES module and its .d.ts
// files are packed (comments stripped) into one JSON file. A kernel imports these without any
// network access; other packages come from esm.sh at run time.
//
// It also bundles apache-arrow into assets/quiri/arrow.js, which the kernel loads for Arrow tables.
//
//   node build-vendor.mjs [package ...]      (packages are installed into vendor/npm first)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as esbuild from 'esbuild';

const here = new URL('.', import.meta.url).pathname;
const pkgs = process.argv.slice(2).length ? process.argv.slice(2) : ['simple-statistics'];
const npmDir = join(here, 'vendor/npm');
const out = join(here, 'assets/quiri/npm');
mkdirSync(npmDir, { recursive: true });
mkdirSync(out, { recursive: true });
if (!existsSync(join(npmDir, 'package.json'))) writeFileSync(join(npmDir, 'package.json'), '{"private":true}');
execFileSync('npm', ['install', '--no-audit', '--no-fund', '--prefix', npmDir, ...pkgs, 'apache-arrow@^21.2.0'], {
  stdio: 'inherit'
});
await esbuild.build({
  stdin: { contents: 'export * from "apache-arrow";', resolveDir: npmDir },
  bundle: true,
  format: 'esm',
  minify: true,
  outfile: join(here, 'assets/quiri/arrow.js'),
  logLevel: 'warning'
});

const walk = d =>
  readdirSync(d).flatMap(f => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? (f === 'node_modules' ? [] : walk(p)) : [p];
  });
const strip = s =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\n\s*\n+/g, '\n');

const index = {};
for (const name of pkgs) {
  const dir = join(npmDir, 'node_modules', name);
  const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = name.replace(/\//g, '__');
  await esbuild.build({
    stdin: { contents: `export * from ${JSON.stringify(name)};`, resolveDir: npmDir },
    bundle: true,
    format: 'esm',
    minify: true,
    outfile: join(out, `${file}.js`),
    logLevel: 'warning'
  });
  const files = {};
  for (const p of walk(dir)) if (/\.d\.[mc]?ts$/.test(p)) files[relative(dir, p)] = strip(readFileSync(p, 'utf8'));
  const entry = pj.types ?? pj.typings ?? 'index.d.ts';
  writeFileSync(join(out, `${file}.json`), JSON.stringify({ entry, files }));
  index[name] = { version: pj.version, js: `${file}.js`, types: `${file}.json`, license: pj.license };
  console.error(`${name}@${pj.version}: ${Object.keys(files).length} declaration files`);
}
writeFileSync(join(out, 'index.json'), JSON.stringify(index, null, 1));

// licence notices of everything vendored (the packages above, apache-arrow and their dependencies)
const nm = join(npmDir, 'node_modules');
const notices = [];
for (const top of readdirSync(nm).sort()) {
  for (const name of top.startsWith('@') ? readdirSync(join(nm, top)).map(n => `${top}/${n}`) : [top]) {
    const dir = join(nm, name);
    if (!existsSync(join(dir, 'package.json')) || name.startsWith('@types/') || name === 'undici-types') continue;
    const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const f = readdirSync(dir).find(x => /^(licen[cs]e|copying)(\.|$)/i.test(x));
    notices.push(
      `${pj.name} ${pj.version} (${pj.license})\n${'-'.repeat(60)}\n` +
        (f ? readFileSync(join(dir, f), 'utf8').trim() : `License: ${pj.license}`)
    );
    for (const extra of ['NOTICE', 'NOTICE.txt'])
      if (existsSync(join(dir, extra))) notices.push(readFileSync(join(dir, extra), 'utf8').trim());
  }
}
writeFileSync(
  join(here, 'assets/quiri/THIRD-PARTY-LICENSES.txt'),
  'Third-party software vendored into the quiri kernel (assets/quiri).\n\n' + notices.join('\n\n\n') + '\n'
);
