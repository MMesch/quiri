// Programs outside notebooks: file modules, the ui module, and the qurio command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newSession } from './node-session.mjs';

const here = new URL('..', import.meta.url).pathname;
const qurio = (...args) => {
  try {
    return {
      code: 0,
      out: execFileSync('node', [join(here, 'bin/qurio.mjs'), ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      })
    };
  } catch (e) {
    return { code: e.status, out: String(e.stdout) + String(e.stderr) };
  }
};

function folder(files) {
  const d = mkdtempSync(join(tmpdir(), 'qurio-'));
  for (const [f, text] of Object.entries(files)) writeFileSync(join(d, f), text);
  return d;
}

test('import loads a .qr file next to the program as a module', async () => {
  const d = folder({ 'geo.qr': 'import units (*)\narea r := 3 * r ^ 2\nside := 2 * meter\n' });
  const s = await newSession(d);
  const r = await s.execute('import geo\nx := geo.area 2\ny := geo.side', { log: () => {}, display: () => {} });
  assert.equal(r.status, 'ok');
  assert.equal(s.env.x, 12);
  assert.equal(s.env.y, 2);
});

test('an error in a module file names the file and its line', async () => {
  const d = folder({ 'bad.qr': 'ok := 1\nnope := 1 + "a"\n' });
  const s = await newSession(d);
  const r = await s.execute('import bad', { log: () => {}, display: () => {} });
  assert.equal(r.status, 'error');
  assert.match(r.evalue, /in bad\.qr, line 2/);
});

test('a module that does not exist says what there is', async () => {
  const s = await newSession(folder({}));
  const r = await s.execute('import nothing', { log: () => {}, display: () => {} });
  assert.match(r.evalue, /no module 'nothing' and no file nothing\.qr/);
});

const counter = `import ui
type Msg = Inc | Dec | Set Num
update msg n := match msg with
  | Inc -> n + 1
  | Dec -> n - 1
  | Set k -> k
view n := ui.page "Counter" [ui.slider "n" 0 10 n Set] [ui.stat "n" n, ui.button "+1" Inc]
main := ui.app { init = 0, update = update, view = view }
`;

test('ui.app: update and view are the program functions; the view is plain data', async () => {
  const s = await newSession(folder({}));
  const r = await s.execute(counter, { log: () => {}, display: () => {} });
  assert.equal(r.status, 'ok');
  const app = s.env.main;
  assert.ok(app.$app);
  const n = app.update(s.env.Inc)(app.update(s.env.Inc)(app.init));
  assert.equal(n, 2);
  const v = app.view(n);
  assert.equal(v.$ui, 'page');
  assert.equal(v.xs[0].t, '2');
  assert.equal(app.update(v.side[0].f(7))(n), 7); // the slider sends Set 7
});

test('ui: a control whose message has the wrong type is a type error', async () => {
  const s = await newSession(folder({}));
  const r = await s.execute('import ui\ntype Msg = Pick Str\nv := ui.slider "x" 0 1 0.5 Pick', {
    log: () => {},
    display: () => {}
  });
  assert.equal(r.status, 'error');
});

test('qurio run, check and build', () => {
  const d = folder({ 'main.qr': counter + 'main\n2 + 3\n' });
  const run = qurio('run', join(d, 'main.qr'));
  assert.equal(run.code, 0);
  assert.match(run.out, /<app: see it with/);
  assert.match(run.out, /\n5\n/);
  assert.match(qurio('check', join(d, 'main.qr')).out, /main\.qr: ok/);
  const bad = folder({ 'bad.qr': 'x := 1 + "a"\n' });
  const c = qurio('check', join(bad, 'bad.qr'));
  assert.equal(c.code, 1);
  assert.match(c.out, /bad\.qr:1:10: TypeError: right of '\+'/);
  if (existsSync(join(here, 'dist/qurio-app.js'))) {
    const b = qurio('build', join(d, 'main.qr'), '-o', join(d, 'out'));
    assert.equal(b.code, 0, b.out);
    assert.ok(existsSync(join(d, 'out/index.html')) && existsSync(join(d, 'out/qurio-app.js')));
    assert.match(readFileSync(join(d, 'out/index.html'), 'utf8'), /<title>Counter<\/title>/);
  }
});

test('ui.program: update returns a command; commands run and send messages back', async () => {
  const d = folder({ 'rows.csv': 'a,b\n1,x\n2,y\n', 'bad.csv': 'a\nhello\n' });
  const s = await newSession(d);
  const r = await s.execute(
    `import ui
import frames (readCsv)
start <- readCsv "rows.csv"
type Msg row = Load Str | Got (List row) | Failed Str | Roll | Rolled Num
update msg st := match msg with
  | Load f   -> { state = st, cmd = ui.fetchCsv f start Got Failed }
  | Got rs   -> ui.only { st with n = length rs, err = "" }
  | Failed e -> ui.only { st with err = e }
  | Roll     -> { state = st, cmd = ui.random Rolled }
  | Rolled x -> ui.only { st with n = x }
main := ui.program { init = { n = 0, err = "" }, start = ui.none, update = update, view = \\st -> ui.text st.err }
`,
    { log: () => {}, display: () => {} }
  );
  assert.equal(r.status, 'ok', JSON.stringify(r));
  const app = s.env.main;
  const step = (msg, st) => app.update(msg)(st);
  const runCmd = cmd => new Promise(res => cmd.run(m => res(m), { later: (f, ms) => setTimeout(f, ms) }));
  let st = app.init;
  let out = step(s.env.Load('rows.csv'), st);
  assert.match(out.cmd.d, /fetch rows\.csv/);
  st = step(await runCmd(out.cmd), out.state).state;
  assert.equal(st.n, 2);
  out = step(s.env.Load('bad.csv'), st);
  st = step(await runCmd(out.cmd), out.state).state;
  assert.match(st.err, /bad\.csv: the rows\[0\]\.a should be a number/);
  out = step(s.env.Roll, st);
  st = step(await runCmd(out.cmd), out.state).state;
  assert.ok(st.n >= 0 && st.n < 1);
});

test('proof: an induction checked step by step; a step that skips, or uses what it may not, fails', async () => {
  const s = await newSession(folder({}));
  const out = [];
  const run = code => s.execute(code, { log: t => out.push(t), display: b => out.push(String(b['text/plain'] ?? '')) });
  let r = await run(`proof sumOfAppend (xs ys : List Num) : sum (append xs ys) == sum xs + sum ys
  | [] -> sum (append [] ys) == sum ys == sum [] + sum ys
  | [x, ..rest] ->
      sum (append [x, ..rest] ys)
      == sum [x, ..append rest ys]
      == x + sum (append rest ys)
      == x + (sum rest + sum ys)
      == sum [x, ..rest] + sum ys`);
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.match(out.join(''), /the induction hypothesis \(sum \(append rest ys\) == sum rest \+ sum ys\)/);
  // a proof above can be used
  r = await run(`proof again (xs : List Num) : sum (append xs xs) == 2 * sum xs`);
  assert.equal(r.status, 'ok', JSON.stringify(r));
  // two definitions at once is too much for one step
  r = await run(`proof fast (xs ys : List Num) : length (append xs ys) == length xs + length ys
  | [] -> length (append [] ys) == length [] + length ys
  | [x, ..rest] -> length (append [x, ..rest] ys) == 1 + length (append rest ys) == length [x, ..rest] + length ys`);
  assert.equal(r.status, 'error');
  assert.match(r.evalue, /does not follow/);
  // no equations from a function that might not finish, or from a case that overlaps an earlier one
  r = await run(`f x := f x + 1\nproof bad (x : Num) :\n  0 == f x - f x == f x + 1 - f x == 1`);
  assert.equal(r.status, 'error');
  assert.match(r.evalue, /might not|nothing shows that it finishes/);
  r = await run(`g xs := match xs with | [x] -> 1 | [x, ..rest] -> 2\nproof bad2 (x : Num) : g [x] == 2`);
  assert.equal(r.status, 'error');
  assert.match(r.evalue, /overlaps an earlier case/);
  // the cases must cover every form, and every step has the statement's type
  r = await run(
    `proof gap (xs : List Num) : append xs [] == xs\n  | [x, ..rest] -> append [x, ..rest] [] == [x, ..rest]`
  );
  assert.match(r.evalue, /no case for \[\]/);
  r = await run(
    `proof typed (xs : List Num) : sum xs == sum xs + 0\n  | [] -> sum [] == "zero" == 0\n  | [x, ..rest] -> sum [x, ..rest] == sum [x, ..rest] + 0`
  );
  assert.match(r.evalue, /expected Num, found Str/);
});

test('[x, ..rest] in ordinary code', async () => {
  const s = await newSession(folder({}));
  const r = await s.execute('xs := [1, 2, ..[3, 4]]\nys := [0, ..xs]', { log: () => {}, display: () => {} });
  assert.equal(r.status, 'ok');
  assert.deepEqual(s.env.ys, [0, 1, 2, 3, 4]);
});

test('cell labels come from the code: names defined, imports, a first comment, or the start of the code', async () => {
  const s = await newSession(folder({}));
  s.setCells([
    ['a', 'import stats'],
    ['b', 'xs := [1, 2]\nys := map (it + 1) xs\nzs := xs\nws := 1'],
    ['c', '-- the total\nsum xs'],
    ['d', 'mean xs'],
    ['e', 'xs := [3]'],
    ['f', '']
  ]);
  assert.deepEqual(s.labels(), { a: 'import stats', b: 'xs, ys +2', c: 'the total', d: 'mean xs', e: 'xs (again)' });
});

test('eigen, tabulate, fractional exponents with units, and %notes off', async () => {
  const s = await newSession(folder({}));
  const out = [];
  const r = await s.execute(
    `import linalg (tabulate, eigen)
import units (second)
xs := vec [1, 2, 3]
m := tabulate xs xs (\\a b -> if a == b then 2 else if abs (a - b) == 1 then -1 else 0)
es := eigen m |> map (.value)
t := (8 * second) ^ (2 / 3)`,
    { log: x => out.push(x), display: () => {} }
  );
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.deepEqual(
    s.env.es.map(x => +x.toFixed(6)),
    [2 - Math.SQRT2, 2, 2 + Math.SQRT2].map(x => +x.toFixed(6))
  );
  assert.ok(Math.abs(s.env.t - 4) < 1e-12);
  const bad = await s.execute('import linalg (matrix, eigen)\neigen (matrix [[1, 2], [3, 4]])', {
    log: () => {},
    display: () => {}
  });
  assert.match(bad.evalue ?? bad.traceback?.join(''), /symmetric/);
  const noted = [];
  await s.execute('k1 := 1 / sum [1, 2]', { log: x => noted.push(x), display: () => {} });
  const quiet = [];
  await s.execute('%notes off\nk2 := 1 / sum [1, 2]', { log: x => quiet.push(x), display: () => {} });
  assert.match(noted.join(''), /note: could not prove/);
  assert.doesNotMatch(quiet.join(''), /note: could not prove/);
});
