// Reactivity: cells by id, page order, reruns of dependents, redefinitions, names defined further down.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession } from './node-session.mjs';

async function nb() {
  const s = await newSession();
  let count = 0;
  const run = async (id, code) => {
    const out = [];
    const r = await s.execute(
      code,
      { log: t => out.push(t.trimEnd()), display: b => out.push(String(b['text/plain'])) },
      { cellId: id, count: ++count }
    );
    return { ...r, out: out.join('\n') };
  };
  const order = ids => s.execute('%order ' + ids.join(' '), { log() {}, display() {} });
  return { run, order };
}

test('editing a cell reruns the cells that depend on it, in page order', async () => {
  const { run, order } = await nb();
  await order(['a', 'b', 'c', 'd']);
  await run('a', 'g := 9.81');
  await run('b', 'fall t := g * t * t / 2');
  await run('c', 'fall 2');
  await run('d', 'other := 1');
  const r = await run('a', 'g := 1.62');
  assert.deepEqual(r.rerun, ['b', 'c']);
  const b = await run('b', 'fall t := g * t * t / 2');
  assert.deepEqual(b.rerun, []); // c is already scheduled
  const c = await run('c', 'fall 2');
  assert.match(c.out, /3\.24/);
});

test('a redefinition says what it replaces; cells see the version above them', async () => {
  const { run, order } = await nb();
  await order(['a', 'b', 'c', 'd']);
  await run('a', 'xs := [1, 2, 3]');
  await run('b', 'length xs');
  const c = await run('c', 'xs := append xs [4, 5]');
  assert.match(c.out, /'xs' replaces the definition in cell \[1\]/);
  const d = await run('d', 'length xs');
  assert.match(d.out, /^5$/m);
  const b = await run('b', 'length xs');
  assert.match(b.out, /^3$/m); // b sits above the redefinition
  const a = await run('a', 'xs := [1]');
  assert.deepEqual(a.rerun, ['b', 'c', 'd']);
});

test('a name defined further down is an error that says where', async () => {
  const { run, order } = await nb();
  await order(['top', 'def']);
  await run('def', 'lightSpeed := 299792458');
  const r = await run('top', 'lightSpeed * 2');
  assert.equal(r.status, 'error');
  assert.match(r.evalue, /defined further down, in cell \[1\]/);
});

test('%types off hides definition types and keeps reactivity', async () => {
  const { newSession } = await import('./node-session.mjs');
  const s = await newSession();
  const outs = [];
  const exec = async (code, cellId) => {
    const o = [];
    await s.execute(code, { log: t => o.push(t), display: b => o.push(String(b['text/plain'])) }, { cellId });
    outs.push(o.join(''));
  };
  s.execute('%order a b', { log() {}, display() {} }, {});
  await exec('%types off\nx := 2', 'a');
  await exec('x * 10', 'b');
  assert.equal(outs[0], '');
  assert.match(outs[1], /20/);
});

test('running a cell first runs the cells above that it needs and that have not run (the page runs the plan)', async () => {
  const s = await newSession();
  const o = { log() {}, display() {} };
  const cells = [
    ['a', 'x := 21'],
    ['b', 'unused := 1'],
    ['c', 'y := x * 2'],
    ['d', 'y + 1']
  ];
  const send = () => s.execute('%cells\n' + JSON.stringify(cells), o);
  const run = id => s.execute(cells.find(c => c[0] === id)[1], o, { cellId: id });
  await send();
  const plan = await run('d');
  assert.equal(plan.plan, true);
  assert.deepEqual(plan.rerun, ['a', 'c', 'd']); // not b: d doesn't need it
  for (const id of plan.rerun) assert.equal((await run(id)).status, 'ok');
  assert.equal((await run('d')).plan, undefined); // everything it needs has run
  cells[0][1] = 'x := undefinedName';
  await send(); // edited, not run: needed again, and so is c
  assert.deepEqual((await run('d')).rerun, ['a', 'c', 'd']);
  assert.equal((await run('a')).status, 'error');
  const r = await run('d');
  assert.equal(r.status, 'error');
  assert.match(r.evalue, /depends on .* \(for 'x'\), which failed/);
});

test('a cell that redefines a name after a failed attempt does not wait for the failed cell', async () => {
  const s = await newSession();
  const o = { log() {}, display() {} };
  const cells = [
    ['a', 'f x := x + nope'],
    ['b', 'f x := x + 1'],
    ['c', 'f 1']
  ];
  await s.execute('%cells\n' + JSON.stringify(cells), o);
  const run = id => s.execute(cells.find(c => c[0] === id)[1], o, { cellId: id });
  assert.equal((await run('a')).status, 'error');
  assert.equal((await run('b')).status, 'ok');
  assert.equal((await run('c')).plan, undefined);
});

test('cells ending in ? (show my type) still count as defining their names, for plans and reruns', async () => {
  const s = await newSession();
  const o = { log() {}, display() {} };
  const cells = [
    ['i', 'import stats (mean)'],
    ['a', 'xs := [1, 2, 3] ?'],
    ['b', 'm := mean xs ?'],
    ['c', 'm * 2']
  ];
  const run = id => s.execute(cells.find(c => c[0] === id)[1], o, { cellId: id });
  await s.execute('%cells\n' + JSON.stringify(cells), o);
  const plan = await run('c');
  assert.equal(plan.plan, true);
  assert.deepEqual(plan.rerun, ['i', 'a', 'b', 'c']);
  for (const id of plan.rerun) assert.equal((await run(id)).status, 'ok');
  const again = await run('a'); // a changed: b and c use it
  assert.deepEqual(again.rerun, ['b', 'c']);
});

test('cell facts: a class defines its methods; an instance uses its class, its type and what its methods call', async () => {
  const { cellFacts } = await import('../lib/names.js');
  const cls = cellFacts('class Shaped a =\n  area2 : a -> Num\n  label : a -> Str');
  assert.deepEqual(cls.defines, ['Shaped', 'area2', 'label']);
  const inst = cellFacts(
    'Shape is Shaped =\n  area2 s := area s\n  label s := match s with | Circle r -> "c" | Rect w h -> "r"'
  );
  for (const n of ['Shaped', 'Shape', 'area', 'Circle', 'Rect']) assert.ok(inst.uses.includes(n), n);
  assert.ok(cellFacts('f : geo.Box -> Num\nf b := 1').uses.includes('geo')); // a module's type in a signature
  assert.ok(cellFacts('z := stats.( mean xs )').uses.includes('stats')); // a local open
  assert.ok(cellFacts('g s := match s with | Circle r -> r').uses.includes('Circle')); // a constructor in a pattern
});

test('cell facts: a setting line or %proofs keeps the rest of the cell (a cell after an import uses its names)', async () => {
  const { cellFacts } = await import('../lib/names.js');
  const imp = cellFacts('import gpu\nimport linalg (*)');
  assert.ok(imp.defines.includes('sparse'));
  const lap = cellFacts('%notes off\nlap := sparse 3 [1]');
  assert.deepEqual([lap.defines, lap.uses, lap.global, lap.error], [['lap'], ['sparse'], true, null]);
  const proofs = cellFacts('%proofs\nh x := 1 / x\ny := h k');
  assert.deepEqual([proofs.defines, proofs.uses, proofs.global], [['h', 'y'], ['k'], false]);
  assert.deepEqual(cellFacts('%type vsize v').uses, ['v', 'vsize']); // what %type looks at runs first
  assert.equal(cellFacts('%notes off\nx := (').error !== null, true); // errors still reported
});

test('editing a class reruns the cell with its instance (the planner sees the class)', async () => {
  const { run, order } = await nb();
  await order(['t', 'c', 'i']);
  await run('t', 'type Shape = Circle Num | Square Num');
  await run('c', 'class Shaped a =\n  size : a -> Num');
  await run('i', 'Shape is Shaped =\n  size s := match s with | Circle r -> r | Square a -> a');
  const r = await run('c', 'class Shaped a =\n  size : a -> Num\n  sides : a -> Num');
  assert.deepEqual(r.rerun, ['i']);
});

test('running the import of a file module again keeps its names, and reads the file anew', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'quiri-mod-'));
  writeFileSync(join(dir, 'geo.qi'), 'twice : Num -> Num\ntwice x := 2 * x\n');
  const s = await newSession(dir);
  const go = async (id, code) => {
    const out = [];
    const r = await s.execute(
      code,
      { log: t => out.push(String(t)), display: d => out.push(d['text/plain']) },
      { cellId: id }
    );
    return r.status === 'ok' ? out.join('') : r.traceback.join(' ');
  };
  await go('a', 'import geo');
  assert.match(await go('b', 'geo.twice 5'), /^10/);
  writeFileSync(join(dir, 'geo.qi'), 'twice : Num -> Num\ntwice x := 3 * x\n');
  await go('a', 'import geo');
  assert.match(await go('b', 'geo.twice 5'), /^15/);
});

test('a long cell gives the page a turn between its items', async () => {
  const s = await newSession();
  await s.execute('slow n := foldl (\\a x -> a + x * x) 0 (range 0 n)', { log() {}, display() {} });
  let fired = false;
  let firedBeforeEnd = false;
  setTimeout(() => (fired = true), 0);
  const items = ['a := slow 20000001', 'b := slow 20000002', 'c := slow 20000003'];
  // the timer, set before the cell, must run before the cell ends: the session yielded between items
  const run = s.execute(items.join('\n'), { log() {}, display() {} });
  const done = run.then(() => (firedBeforeEnd = fired));
  await done;
  assert.ok(firedBeforeEnd);
});

test('without the page order (a restarted kernel), a cell sees what ran, and nothing is said to be further down', async () => {
  const s = await newSession();
  const o = [];
  const exec = async (code, cellId) => {
    o.length = 0;
    const r = await s.execute(code, { log: t => o.push(t), display: b => o.push(String(b['text/plain'])) }, { cellId });
    return r.status === 'ok' ? o.join('') : r.evalue;
  };
  // the page has the square cell above; it is run second
  const first = await exec('xs := [1, 2, 3] |> map square', 'use');
  assert.match(first, /unknown name 'square'/);
  assert.doesNotMatch(first, /further down/);
  await exec('square x := x * x', 'def');
  assert.equal(await exec('xs := [1, 2, 3] |> map square', 'use'), '');
  assert.equal(await exec('xs', 'show'), '[1, 4, 9]');
});

test('%type, %why and %js run the cells their code needs first, and follow them', async () => {
  const s = await newSession();
  const o = { log() {}, display() {} };
  const cells = [
    ['i', 'import stats'],
    ['a', 'sq x := x * x'],
    ['t', '%type stats.mean'],
    ['u', '%type sq 3'],
    ['w', 'total := sq 4'],
    ['y', '%why total']
  ];
  const run = id => s.execute(cells.find(c => c[0] === id)[1], o, { cellId: id });
  await s.execute('%cells\n' + JSON.stringify(cells), o);
  assert.deepEqual((await run('t')).rerun, ['i', 't']); // only the import
  assert.deepEqual((await run('u')).rerun, ['a', 'u']);
  assert.deepEqual((await run('y')).rerun, ['a', 'w', 'y']);
  for (const id of ['i', 'a', 't', 'u', 'w', 'y']) assert.equal((await run(id)).status, 'ok', id);
  cells[1][1] = 'sq x := x * x * 1';
  await s.execute('%cells\n' + JSON.stringify(cells), o);
  const again = await run('a'); // sq changed: the %type cell and what uses total follow
  assert.deepEqual(again.rerun, ['u', 'w', 'y']);
});
