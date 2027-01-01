// quiri's size and speed, compared with bench/baseline.json. Run after `npm run build`:
//   npm run bench             compare; exits 1 if something got worse than its threshold
//   npm run bench -- --update write the current numbers as the new baseline
//   npm run bench -- --json   print the numbers as JSON
// While working on one thing (seconds instead of a minute; never with --update):
//   --only size|speed|compile|memory   one group (several: --only size,speed)
//   --case TEXT                        only the speed cases whose name contains TEXT
//   --quick                            one process per speed case, one compile pass
// In CI (env CI set) times only warn: the baseline was measured on another machine. Sizes and memory gate.
// Sizes are exact. Times vary between machines, so they are compared as ratios: generated code against
// the same task written in JavaScript, compile and startup times against a fixed JavaScript workload
// ("calibration") measured in the same run. Lower is better everywhere.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdtempSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const Q = join(root, 'packages/quiri');
const args = process.argv.slice(2);
const baselineFile = join(root, 'bench/baseline.json');
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const only = opt('--only')?.split(',');
const want = group => !only || only.includes(group);
const quick = args.includes('--quick');
const caseText = opt('--case');
if ((only || quick || caseText) && args.includes('--update')) {
  console.log('--update needs the full run (no --only, --case or --quick)');
  process.exit(2);
}

// how much worse than the baseline a number may get before the run fails
const THRESHOLD = { size: 0.01, speed: 0.2, compile: 0.3, memory: 0.15 };
// shown, never gating: too small to time steadily (parse and codegen take ~0.1 ms per definition)
const INFO = new Set(['parse per item', 'check per item', 'codegen per item']);
// what loads later may grow when code moves there from the start: the start and the total gate instead
for (const k of ['session, loaded later', 'jupyterlite kernel, loaded later'])
  for (const z of ['min', 'gzip']) INFO.add(`${k} (${z})`);

const best = (f, n) => {
  let b = Infinity;
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
};
const gc = () => {
  if (global.gc) for (let i = 0; i < 3; i++) global.gc();
};

/** A fixed JavaScript workload (parsing, closures, maps, sorting, allocation): the unit for compile times */
function calibration() {
  const text = JSON.stringify(
    Array.from({ length: 40000 }, (_, i) => ({ id: i, name: 'item' + i, tags: ['a', 'b', i % 7] }))
  );
  return best(() => {
    const xs = JSON.parse(text);
    const m = new Map();
    for (const x of xs) m.set(x.name, (m.get(x.name) ?? 0) + x.tags.length);
    const ys = xs.map(x => ({ ...x, score: (x.id * 2654435761) % 1000 })).sort((a, b) => a.score - b.score);
    let s = '';
    for (const y of ys.slice(0, 5000)) s += y.name.toUpperCase();
    return s.length + m.size;
  }, 25);
}

// ---------------------------------------------------------------- sizes

/** Bundle entry with esbuild, split: the entry file is what loads at start, the chunks what loads later
 *  (dynamic imports, such as the help texts). Returns [entry, chunks]. */
function bundle(entry, name) {
  const dir = mkdtempSync(join(tmpdir(), 'quiri-bench-'));
  const ext = ['react', 'react-dom', 'three', '@codemirror/*', '@lezer/*', 'apache-arrow', 'zarrita'];
  execFileSync(
    join(root, 'node_modules/.bin/esbuild'),
    [
      entry,
      '--bundle',
      '--splitting',
      '--format=esm',
      '--minify',
      '--target=es2020',
      `--outdir=${dir}`,
      `--entry-names=${name}`,
      '--log-level=error',
      ...ext.map(e => `--external:${e}`)
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
  const files = readdirSync(dir).filter(f => f.endsWith('.js'));
  // at start: the entry and every file it imports statically (esbuild puts shared code in its own file)
  const start = new Set();
  const visit = f => {
    if (start.has(f)) return;
    start.add(f);
    const text = readFileSync(join(dir, f), 'utf8');
    for (const m of text.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[^"';]*?from\s*)?"\.\/([^"]+\.js)"/g))
      visit(m[1]);
  };
  visit(name + '.js');
  const read = fs => Buffer.concat(fs.map(f => readFileSync(join(dir, f))));
  return [read([...start]), read(files.filter(f => !start.has(f)))];
}
const sized = buf => ({ min: buf.length, gz: gzipSync(buf, { level: 9 }).length });

function sizes() {
  const lib = f => join(Q, 'lib', f);
  const core = join(mkdtempSync(join(tmpdir(), 'quiri-bench-')), 'core.mjs');
  // parse, check, codegen: what compiles quiri (it pulls in the prelude and the compiled libraries' types)
  writeFileSync(
    core,
    `export * from ${JSON.stringify(lib('syntax.js'))};\nexport { Checker } from ${JSON.stringify(lib('check.js'))};\nexport * as codegen from ${JSON.stringify(lib('codegen.js'))};\n`
  );
  const out = {
    'compiler core': sized(bundle(core, 'core')[0]),
    'session at start': sized(bundle(lib('session.js'), 'session')[0]),
    'session, loaded later': sized(bundle(lib('session.js'), 'session')[1]),
    'session, all files': sized(Buffer.concat(bundle(lib('session.js'), 'session'))),
    'runtime text': sized(bundle(lib('runtime/text.js'), 'runtime')[0]),
    // every library file and the index (each library loads on its module's first import)
    'compiled libraries': sized(
      Buffer.concat(
        readdirSync(join(Q, 'lib/libs'))
          .filter(f => /^(lib-.*|index)\.js$/.test(f))
          .sort()
          .map(f => bundle(lib('libs/' + f), f.replace('.js', ''))[0])
      )
    )
  };
  const lite = join(root, 'packages/jupyterlite/jupyterlite_quiri_kernel/labextension/static');
  if (existsSync(lite)) {
    // at start: remoteEntry, style and the files its exposed modules load (n.e(ID) in "./index":()=>…);
    // every other file is fetched on demand (the help texts, module runtimes)
    const files = readdirSync(lite).filter(f => f.endsWith('.js'));
    const entry = files.find(f => f.startsWith('remoteEntry.'));
    const text = readFileSync(join(lite, entry), 'utf8');
    const ids = new Set();
    for (const m of text.matchAll(/"\.\/[\w-]+":\(\)=>/g)) {
      const rest = text.slice(m.index + m[0].length);
      const head = rest.slice(0, rest.indexOf('.then('));
      for (const e of head.matchAll(/\.e\("?([\w$]+)"?\)/g)) ids.add(e[1]);
    }
    const atStart = f => f === entry || f === 'style.js' || ids.has(f.split('.')[0]);
    if (!ids.size) throw new Error('bench: no start files found in ' + entry);
    out['jupyterlite kernel at start'] = sized(
      Buffer.concat(files.filter(atStart).map(f => readFileSync(join(lite, f))))
    );
    out['jupyterlite kernel, all files'] = sized(Buffer.concat(files.map(f => readFileSync(join(lite, f)))));
    out['jupyterlite kernel, loaded later'] = sized(
      Buffer.concat(files.filter(f => !atStart(f)).map(f => readFileSync(join(lite, f))))
    );
    // the kernel's Web Worker (static/quiri/worker): worker.js at start, its chunks when a module or help needs them
    const wdir = join(lite, 'quiri/worker');
    if (existsSync(wdir)) {
      const wf = readdirSync(wdir).filter(f => f.endsWith('.js'));
      // at start: worker.js and every chunk it imports statically (shared code moves into chunks when other code is
      // loaded later by dynamic import)
      const start = new Set();
      const visit = f => {
        if (start.has(f) || !existsSync(join(wdir, f))) return;
        start.add(f);
        const text = readFileSync(join(wdir, f), 'utf8');
        for (const m of text.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[^"';]*?from\s*)?"\.\/([^"]+\.js)"/g))
          visit(m[1]);
      };
      visit('worker.js');
      out['jupyterlite worker at start'] = sized(Buffer.concat([...start].map(f => readFileSync(join(wdir, f)))));
      out['jupyterlite worker, all files'] = sized(Buffer.concat(wf.map(f => readFileSync(join(wdir, f)))));
    }
  }
  return out;
}

// ---------------------------------------------------------------- generated code against JavaScript

const SPEED_SRC = `
fib n := if n < 2 then n else fib (n - 1) + fib (n - 2)
sumSq xs := sum (map (\\x -> x * x) xs)
countDown n acc := if n == 0 then acc else countDown (n - 1) (acc + n)
type Shape = Circle Num | Rect Num Num
area sh := match sh with
  | Circle r -> 3.14159 * r * r
  | Rect w h -> w * h
totalArea shapes := foldl (\\a sh -> a + area sh) 0 shapes
step p := { p with x = p.x + p.vx, vx = p.vx * 0.99 }
moveN n p := if n == 0 then p else moveN (n - 1) (step p)
class Sized a =
  size : a -> Num
Shape is Sized =
  size sh := area sh
totalSize : Sized a => List a -> Num
totalSize xs := foldl (\\acc x -> acc + size x) 0 xs
shapesSize : List Shape -> Num
shapesSize xs := totalSize xs
`;

/** One case, in this process (a fresh one per case, so the JIT state of one case does not leak into the next) */
async function speedCase(newSession, run, which) {
  const s = await newSession();
  for (const { r } of await run(s, [SPEED_SRC])) if (r.status !== 'ok') throw new Error('bench source: ' + r.evalue);
  const E = s.env;
  const call = (f, ...a) => a.reduce((g, x) => g(x), f);
  const xs = Array.from({ length: 1e6 }, (_, i) => i / 1e6);
  const shapes = Array.from({ length: 1e6 }, (_, i) =>
    i % 2 ? { $: 'Circle', _0: i / 1e6 } : { $: 'Rect', _0: 1, _1: i / 1e6 }
  );
  const js = {
    fib: n => (n < 2 ? n : js.fib(n - 1) + js.fib(n - 2)),
    // an indexed loop, as quiri's fused loop is (for…of varied between processes by 30%)
    sumSq: xs => {
      let t = 0;
      for (let i = 0; i < xs.length; i++) t += xs[i] * xs[i];
      return t;
    },
    countDown: (n, acc) => {
      while (n !== 0) {
        acc += n;
        n--;
      }
      return acc;
    },
    totalArea: sh => sh.reduce((a, s) => a + (s.$ === 'Circle' ? 3.14159 * s._0 * s._0 : s._0 * s._1), 0),
    moveN: (n, p) => {
      while (n !== 0) {
        p = { ...p, x: p.x + p.vx, vx: p.vx * 0.99 };
        n--;
      }
      return p;
    }
  };
  const cases = {
    'recursion (fib 27)': [() => call(E.fib, 27), () => js.fib(27)],
    'fused loop (sum of squares, 1e6)': [() => call(E.sumSq, xs), () => js.sumSq(xs)],
    'tail loop (1e7 steps)': [() => call(E.countDown, 1e7, 0), () => js.countDown(1e7, 0)],
    'match in foldl (1e6 shapes)': [() => call(E.totalArea, shapes), () => js.totalArea(shapes)],
    'class method, polymorphic caller (1e6)': [() => call(E.shapesSize, shapes), () => js.totalArea(shapes)],
    'record updates (1e6)': [() => call(E.moveN, 1e6, { x: 0, vx: 1 }), () => js.moveN(1e6, { x: 0, vx: 1 })]
  };
  if (which === undefined) return Object.keys(cases);
  const [q, j] = cases[which];
  const a = JSON.stringify(q()),
    b = JSON.stringify(j());
  if (a !== b && Math.abs(Number(a) - Number(b)) > 1e-9 * Math.abs(Number(b)))
    throw new Error(`${which}: ${a} vs ${b}`);
  // alternate the two, best of each
  let tq = Infinity,
    tj = Infinity;
  for (let i = 0; i < 6; i++) {
    tq = Math.min(tq, best(q, 2));
    tj = Math.min(tj, best(j, 2));
  }
  return tq / tj;
}

function speed(names) {
  const out = {};
  for (const name of names) {
    // the median of five fresh processes
    const runs = (quick ? [0] : [0, 1, 2, 3, 4]).map(() =>
      Number(
        execFileSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), '--speed-case', name], {
          encoding: 'utf8'
        })
      )
    );
    out[name] = +runs.sort((a, b) => a - b)[runs.length >> 1].toFixed(3);
  }
  return out;
}

// ---------------------------------------------------------------- compiling notebooks, startup, memory

async function compile(newSession, run) {
  const passes = [];
  for (let i = 0; i < (quick ? 1 : 2); i++)
    passes.push(await compilePass(newSession, run, Math.min(calibration(), calibration())));
  const out = {};
  for (const k of Object.keys(passes[0])) out[k] = Math.min(...passes.map(p => p[k]));
  return out;
}

async function compilePass(newSession, run, cal) {
  const dir = join(root, 'notebooks/content');
  let items = 0,
    parse = 0,
    check = 0,
    gen = 0;
  // the notebooks, in their folders too, in the order of their names (as before the folders)
  const files = readdirSync(dir, { recursive: true })
    .map(String)
    .filter(f => f.endsWith('.ipynb'))
    .sort((a, b) => a.split('/').pop().localeCompare(b.split('/').pop()));
  for (const f of files) {
    const nb = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const cells = nb.cells.filter(c => c.cell_type === 'code').map(c => [].concat(c.source).join(''));
    // compile only: the session's stats split parse, check and codegen; running is the notebooks' business
    const s = await newSession();
    await run(s, cells);
    items += s.stats.items;
    parse += s.stats.parseMs;
    check += s.stats.checkMs;
    gen += s.stats.genMs;
  }
  const per = ms => +(ms / items / cal).toFixed(4);
  return {
    'compile per item': per(parse + check + gen),
    'parse per item': per(parse),
    'check per item': per(check),
    'codegen per item': per(gen),
    items
  };
}

async function startup(newSession, cal) {
  await newSession(); // warm
  const ms = [];
  for (let i = 0; i < 12; i++) {
    const t = performance.now();
    await newSession();
    ms.push(performance.now() - t);
  }
  return +(Math.min(...ms) / cal).toFixed(3);
}

async function memory(newSession) {
  // five sessions kept alive, the heap they add divided by five: one alone is near the noise of the collector
  await newSession(); // the modules themselves loaded and warm
  gc();
  const h0 = process.memoryUsage().heapUsed;
  const keep = [];
  for (let i = 0; i < 5; i++) keep.push(await newSession());
  gc();
  const mb = (process.memoryUsage().heapUsed - h0) / 5 / 2 ** 20;
  void keep;
  return +mb.toFixed(2);
}

// ---------------------------------------------------------------- comparing

const { newSession, run } = await import(join(Q, 'test/node-session.mjs'));
const caseAt = args.indexOf('--speed-case');
if (caseAt >= 0) {
  process.stdout.write(String(await speedCase(newSession, run, args[caseAt + 1])));
  process.exit(0);
}
const cal = calibration();
const current = {};
// the heap first, before the other measures load and warm anything
const memMB = want('memory') ? await memory(newSession) : 0;
if (want('size'))
  current.size = Object.fromEntries(
    Object.entries(sizes()).flatMap(([k, v]) => [
      [`${k} (min)`, v.min],
      [`${k} (gzip)`, v.gz]
    ])
  );
if (want('speed'))
  current.speed = speed((await speedCase(newSession, run)).filter(n => !caseText || n.includes(caseText)));
let items = 0;
if (want('compile')) {
  const comp = await compile(newSession, run);
  items = comp.items;
  delete comp.items;
  current.compile = { ...comp, 'new session': await startup(newSession, Math.min(calibration(), cal)) };
}
if (want('memory')) current.memory = { 'new session heap (MB)': memMB };

if (args.includes('--json')) {
  console.log(JSON.stringify(current, null, 1));
  process.exit(0);
}
if (args.includes('--update') || !existsSync(baselineFile)) {
  writeFileSync(baselineFile, JSON.stringify(current, null, 1) + '\n');
  console.log(`wrote ${baselineFile}`);
}
const base = JSON.parse(readFileSync(baselineFile, 'utf8'));

const unit = {
  size: v => `${(v / 1024).toFixed(1)} KB`,
  speed: v => `${v.toFixed(2)}x JS`,
  compile: v => `${v.toFixed(3)} cal`,
  memory: v => `${v.toFixed(1)} MB`
};
const rows = [];
let worse = 0,
  better = 0;
for (const [group, values] of Object.entries(current))
  for (const [name, v] of Object.entries(values)) {
    const b = base[group]?.[name];
    const change = b === undefined ? undefined : (v - b) / b;
    const th = THRESHOLD[group];
    const verdict =
      change === undefined ? 'new' : INFO.has(name) ? 'ok' : change > th ? 'WORSE' : change < -th ? 'better' : 'ok';
    if (verdict === 'WORSE' && !(process.env.CI && (group === 'speed' || group === 'compile'))) worse++;
    if (verdict === 'better') better++;
    rows.push({
      group,
      name,
      now: unit[group](v),
      baseline: b === undefined ? '' : unit[group](b),
      change: change === undefined ? '' : `${change >= 0 ? '+' : ''}${(100 * change).toFixed(1)}%`,
      verdict
    });
  }

const table = [
  '| | measure | now | baseline | change | |',
  '|---|---|---|---|---|---|',
  ...rows.map(
    r => `| ${r.group} | ${r.name} | ${r.now} | ${r.baseline} | ${r.change} | ${r.verdict === 'ok' ? '' : r.verdict} |`
  )
].join('\n');
const note = `Parse, check and codegen apart are shown only; their sum gates. Calibration ${cal.toFixed(1)} ms; ${items} definitions compiled. Thresholds: size +${THRESHOLD.size * 100}%, speed +${THRESHOLD.speed * 100}%, compile +${THRESHOLD.compile * 100}%, memory +${THRESHOLD.memory * 100}%.`;
console.log(table + '\n\n' + note);
if (process.env.GITHUB_STEP_SUMMARY)
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, `## quiri benchmark\n\n${table}\n\n${note}\n`, { flag: 'a' });
if (better)
  console.log(
    `\n${better} measure(s) improved past the threshold: run \`npm run bench -- --update\` to keep them there.`
  );
if (worse) {
  console.log(
    `\n${worse} measure(s) got worse than the threshold. If that is intended, update the baseline in the same commit and say why.`
  );
  process.exit(1);
}
