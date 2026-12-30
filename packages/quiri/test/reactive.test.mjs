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
