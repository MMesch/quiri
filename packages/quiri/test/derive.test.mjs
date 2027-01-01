// How a value was computed (derive.ts): the tree a long press opens, one level at a time, in the session and
// through the debug request `derivation` (the latter needs packages/jupyter built).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { newSession } from './node-session.mjs';

const o = { log() {}, display() {} };
const lines = async (s, q, depth = 0, out = []) => {
  const r = await s.derivation(q);
  if (r.root && !q.node) out.push(`${r.root.label} = ${r.root.value}`);
  for (const n of r.nodes) {
    out.push(
      `${'  '.repeat(depth + 1)}${n.label} = ${n.value}${n.source ? ' @' + n.source.cellId + ':' + n.source.line : ''}`
    );
    if (n.expandable && depth < 3 && n.kind !== 'value') await lines(s, { node: n.id }, depth + 1, out);
  }
  return out;
};

test('derivation: steps with their values, into a function of another cell, and the values used', async () => {
  const s = await newSession();
  await s.execute('speed p := norm p.vel', o, { cellId: 'a' });
  await s.execute('ball := { name = "ball", mass = 0.45, vel = vec [3, 4] }', o, { cellId: 'b' });
  await s.execute('fast := speed ball * 2\nslow := fast / 4', o, { cellId: 'c' });
  const t = (await lines(s, { cellId: 'c', line: 1, column: 2 })).map(l => l.trimStart());
  // a call opens straight onto its inside; a tap on it goes to the function (its cell and line)
  assert.deepEqual(t.slice(0, 2), ['fast = 10', 'speed ball = 5 @a:1']);
  assert.ok(t[2].startsWith('p = { name = "ball"'));
  assert.ok(t.includes('p.vel = [3, 4]'));
  assert.ok(t.includes('ball = { name = "ball", mass = 0.45, vel = [3, 4] } @b:1'));
  // a name under the finger (column) wins over the name the line defines
  const r = await s.derivation({ cellId: 'c', line: 2, column: 10 });
  assert.equal(r.root.label, 'fast');
});

test('derivation: a recursive call shows its own values, not those of an inner call', async () => {
  const s = await newSession();
  await s.execute('fib n := if n < 2 then n else fib (n - 1) + fib (n - 2)\nf10 := fib 10', o, { cellId: 'd' });
  const t = (await lines(s, { name: 'f10' })).map(l => l.trimStart());
  const i = t.indexOf('fib 10 = 55 @d:1');
  assert.deepEqual(t.slice(i + 1, i + 4), ['n = 10', 'n < 2 = false', 'fib (n - 1) + fib (n - 2) = 55']);
});

test('derivation: what was read from outside is not run again', async () => {
  const s = await newSession();
  await s.execute('import frames (readCsv)\nbirds <- readCsv "penguins.csv"\nn := length birds', o, { cellId: 'e' });
  const r = await s.derivation({ name: 'n' });
  const rows = r.nodes.find(x => x.label === 'birds');
  assert.equal(rows.kind, 'input');
  assert.equal(rows.expandable, false);
  assert.match(rows.code, /^<- readCsv "penguins\.csv"/);
});

test(
  'derivation: the debug request, with places as cell paths',
  { skip: !existsSync(new URL('../../jupyter/lib/debug.js', import.meta.url)) },
  async () => {
    const { Debugger } = await import(new URL('../../jupyter/lib/debug.js', import.meta.url).href);
    const s = await newSession();
    const d = new Debugger(s);
    const run = async (id, code) => {
      d.beforeRun(id, code);
      const r = await s.execute(code, o, { cellId: id });
      return d.afterRun(id, code, 1, r.status === 'ok');
    };
    const code = 'double x := 2 * x\ny := double 21';
    await run('k', code);
    const req = async a => (await d.request({ seq: 1, command: 'derivation', arguments: a })).reply;
    const r = await req({ code, line: 2 });
    assert.equal(r.success, true);
    assert.equal(r.body.root.label, 'y');
    assert.equal(r.body.root.value, '42');
    assert.match(r.body.root.source.path, /\.py$|\.qi$|\d+/);
    const call = r.body.nodes[0];
    assert.equal(call.label, 'double 21');
    const steps = (await req({ node: call.id })).body.nodes.map(n => `${n.label} = ${n.value}`);
    assert.deepEqual(steps, ['x = 21']);
  }
);

test("derivation: a block's locals are named steps", async () => {
  const s = await newSession();
  await s.execute('twice v :=\n  w := v * 2\n  w\nb := twice 1 + 40', o, { cellId: 'f' });
  const t = (await lines(s, { name: 'b' })).map(l => l.trimStart());
  assert.deepEqual(t.slice(0, 4), ['b = 42', 'twice 1 = 2 @f:1', 'v = 1', 'w = 2']);
  const call = (await s.derivation({ name: 'b' })).nodes[0];
  const w = (await s.derivation({ node: call.id })).nodes.find(n => n.label === 'w');
  assert.equal(w.code, ':= v * 2');
});

test('derivation: an opened node comes back as root with its children', async () => {
  const s = await newSession();
  await s.execute('twice v := v * 2\nb := twice 1 + 40', o, { cellId: 'g' });
  const call = (await s.derivation({ name: 'b' })).nodes[0];
  const r = await s.derivation({ node: call.id });
  assert.equal(r.root?.id, call.id);
  assert.equal(r.root?.label, 'twice 1');
});
