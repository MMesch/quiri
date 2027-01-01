#!/usr/bin/env node
// quiri from a terminal.
//
//   quiri run   program.qi            run it; print what it shows
//   quiri check program.qi            check types, units, proofs and laws; print only problems
//   quiri build program.qi [-o dir]   make a web page of its app (main := ui.app {…})
//   quiri add quiri-sorted            add a quiri package from npm to quiri.json here (bin/packages-cli.mjs)
//   quiri new sorted                  make a quiri package to publish
//
// A program imports its own files by name: `import physics` reads physics.qi next to it. Data files
// (readCsv "penguins.csv") are read from the program's folder too.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, basename, resolve, relative } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const { Session } = await import(pathToFileURL(join(here, 'lib/session.js')).href);

const usage = `quiri: a small typed functional language for data and science

  quiri run   program.qi            run it and print what it shows
  quiri check program.qi            check types, units, proofs and laws; print only problems
  quiri build program.qi [-o dir]   make a web page of the program's app (main := ui.app {…})
  --general                        compile without whole-program specialisation (as a notebook does)
  --sourcemap                      build: source maps, so the browser's debugger shows the quiri code
  --title "…"                      build: the page's title (otherwise the app's ui.page or first ui.heading)
  quiri add quiri-sorted[@0.1]     add a quiri package from npm to quiri.json in this folder (or: quiri add ../folder)
  quiri new sorted                 make a quiri package to publish: sorted/ with its module, an example and a README

A program imports its own files with  import name  (name.qi next to it).`;

const [cmd, file, ...rest] = process.argv.slice(2);
if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  console.log(usage);
  process.exit(0);
}
if (cmd === 'add' || cmd === 'new') {
  const { add, create } = await import(pathToFileURL(join(here, 'bin/packages-cli.mjs')).href);
  try {
    console.log(cmd === 'add' ? await add(file, process.cwd()) : create(file, process.cwd()));
    process.exit(0);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
if (!['run', 'check', 'build'].includes(cmd)) {
  console.error(`quiri: unknown command '${cmd}'\n\n${usage}`);
  process.exit(2);
}
if (!file) {
  console.error(`quiri ${cmd}: which program? e.g.  quiri ${cmd} main.qi`);
  process.exit(2);
}
const path = resolve(file);
if (!existsSync(path)) {
  console.error(`quiri: there is no file ${file}`);
  process.exit(2);
}
const dir = dirname(path);

function packages() {
  const d = join(here, 'assets/quiri/npm');
  if (!existsSync(join(d, 'index.json'))) return {};
  const index = JSON.parse(readFileSync(join(d, 'index.json'), 'utf8'));
  const out = {};
  for (const [name, p] of Object.entries(index)) {
    const { entry, files } = JSON.parse(readFileSync(join(d, p.types), 'utf8'));
    out[name] = { url: pathToFileURL(join(d, p.js)).href, entry, files };
  }
  return out;
}

/** files the program read (its modules and data): a build copies them */
const read = new Set();
async function session() {
  const realm = { fn: (ps, body) => new Function(...ps, body), import: url => import(url) };
  const local = p => {
    const f = resolve(dir, p);
    // quiri sources of a package on disk ("file:../my-lib" in quiri.json) may be elsewhere: they are compiled
    // into the program, not copied
    if (relative(dir, f).startsWith('..') && /(\.qi|\/quiri\.json)$/.test(f)) return f;
    if (relative(dir, f).startsWith('..')) throw new Error(`${p}: outside the program's folder`);
    read.add(relative(dir, f));
    return f;
  };
  const io = {
    readBytes: async p => new Uint8Array(readFileSync(local(p))),
    writeBytes: async (p, bytes) => {
      const f = resolve(dir, p);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, bytes);
    },
    arrowUrl: existsSync(join(here, 'assets/quiri/arrow.js'))
      ? pathToFileURL(join(here, 'assets/quiri/arrow.js')).href
      : undefined,
    tfUrl: existsSync(join(here, 'assets/quiri/tf.js'))
      ? pathToFileURL(join(here, 'assets/quiri/tf.js')).href
      : undefined
  };
  const s = new Session(realm, packages(), async p => readFileSync(local(p), 'utf8'), io);
  await s.init();
  return s;
}

const tty = process.stdout.isTTY;
const dim = t => (tty ? `\x1b[2m${t}\x1b[0m` : t),
  red = t => (tty ? `\x1b[31m${t}\x1b[0m` : t);

const s = await session();
const code = readFileSync(path, 'utf8');
// a program file is a whole program: unless it takes derivatives or samples, its numbers compile as plain JS
// (built apps do the same in the browser); --general keeps the general code, as a notebook has
if (!rest.includes('--general')) await s.wholeProgram(code);
const quiet = cmd !== 'run';
const r = await s.execute(code, {
  log: (text, stream) => {
    if (!quiet || stream === 'stderr' || /^law |fails|counterexample/i.test(text))
      (stream === 'stderr' ? process.stderr : process.stdout).write(text);
  },
  display: b => {
    if (quiet) return;
    if (b['application/vnd.quiri.app+json']) {
      console.log(dim(`<app: see it with  quiri build ${file}>`));
      return;
    }
    if (b['application/vnd.vegalite.v5+json']) {
      console.log(dim('<chart: charts show in a notebook or in a built app>'));
      return;
    }
    console.log(String(b['text/plain'] ?? ''));
  }
});
if (r.status === 'error') {
  const tb = r.traceback.join('\n');
  const m = /^(\w+) \(line (\d+), column (\d+)\): ([^\n]*)\n?([\s\S]*)$/.exec(tb);
  console.error(
    m ? `${red(`${file}:${m[2]}:${m[3]}: ${m[1]}`)}: ${m[4]}\n${m[5]}` : `${red(`${file}: ${r.ename}`)}\n${tb}`
  );
  process.exit(1);
}
if (cmd === 'check') {
  console.log(`${basename(file)}: ok`);
  process.exit(0);
}
if (cmd === 'run') process.exit(0);

// ---- build: a folder with index.html, the app script, the program and every file it read
const out = resolve(
  rest[rest.indexOf('-o') + 1] && rest.includes('-o') ? rest[rest.indexOf('-o') + 1] : join(dir, 'dist')
);
const main = s.env.main;
if (!main || !main.$app) {
  console.error(
    red(`${basename(file)}: nothing to build`) +
      `\nA built app shows the program's 'main', made by ui.app:\n  main := ui.app { init = …, update = …, view = … }`
  );
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const bundle = join(here, 'dist/quiri-app.js');
if (!existsSync(bundle)) {
  console.error(red('quiri build: the app script is missing (dist/quiri-app.js); run the package build first'));
  process.exit(1);
}
copyFileSync(bundle, join(out, 'quiri-app.js'));
if (existsSync(join(here, 'dist/quiri-app.LICENSES.txt')))
  copyFileSync(join(here, 'dist/quiri-app.LICENSES.txt'), join(out, 'THIRD-PARTY-LICENSES.txt'));
copyFileSync(path, join(out, 'main.qi'));
for (const f of read) {
  const to = join(out, f);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(dir, f), to);
}
// the page's title: --title, else the app's ui.page or first ui.heading written as text, else the file's name
const titleOf =
  (rest.includes('--title') ? rest[rest.indexOf('--title') + 1] : undefined) ??
  /ui\.(?:page|heading)\s+"([^"]*)"/.exec(code)?.[1] ??
  basename(file, '.qi');
const esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
writeFileSync(
  join(out, 'index.html'),
  `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(titleOf)}</title>
<meta name="color-scheme" content="light dark">
<style>
  html,body{margin:0;min-height:100%;background:#f6f7fb}
  @media (prefers-color-scheme:dark){html,body{background:#0f1117}}
  #app{min-height:100vh}
  .quiri-host .qa-app.qa-full{border-radius:0;min-height:100vh;max-width:1280px;margin:0 auto}
  .quiri-loading{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:14px;font:14px ui-sans-serif,system-ui,sans-serif;color:#8a90a0}
  .quiri-loading i{width:28px;height:28px;border-radius:50%;border:3px solid #8a90a044;border-top-color:#4f46e5;animation:qs 0.8s linear infinite}
  @keyframes qs{to{transform:rotate(360deg)}}
  .quiri-foot{text-align:center;font:12px ui-sans-serif,system-ui,sans-serif;color:#8a90a0;padding:6px 0 18px}.quiri-foot a{color:inherit}
  .quiri-fail{max-width:760px;margin:40px auto;padding:0 18px;font:14px ui-sans-serif,system-ui,sans-serif;color:#9b1c1c}
  .quiri-fail h1{font-size:18px}.quiri-fail pre{white-space:pre-wrap;background:#fdecec;padding:12px;border-radius:10px;font-size:13px}
</style>
</head>
<body>
<div id="app"><div class="quiri-loading"><i></i>Starting ${esc(titleOf)}…</div></div>
<footer class="quiri-foot">Made with quiri · <a href="main.qi">the program</a>${[...read]
    .filter(f => f.endsWith('.qi'))
    .map(f => ` · <a href="${esc(f)}">${esc(f)}</a>`)
    .join('')}</footer>
<script>window.QUIRI = ${JSON.stringify({ main: 'main.qi', ...(rest.includes('--general') ? { general: true } : {}), ...(rest.includes('--sourcemap') ? { sourceMaps: true } : {}) })};</script>
<script type="module" src="quiri-app.js"></script>
</body>
</html>
`
);
const shown = p => {
  const r = relative(process.cwd(), p) || '.';
  return r.startsWith('..') ? p : r;
};
const size = readdirSync(out).reduce((a, f) => a + statSync(join(out, f)).size, 0);
console.log(
  `built ${shown(out)}/: index.html, quiri-app.js, THIRD-PARTY-LICENSES.txt, main.qi${read.size ? ', ' + [...read].join(', ') : ''} (${(size / 1e6).toFixed(1)} MB). Open index.html through a web server, e.g.  npx serve ${shown(out)}`
);
