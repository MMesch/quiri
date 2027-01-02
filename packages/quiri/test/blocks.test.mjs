// Local definitions as lines of a block: name = value lines under a definition, then the result.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, run } from './node-session.mjs';

const value = async (s, code) => {
  const [r] = await run(s, [code]);
  assert.equal(r.r.status, 'ok', JSON.stringify(r));
  return r.out.at(-1);
};

test('locals, a local function, a destructured record, nesting, inside a lambda', async () => {
  const s = await newSession();
  assert.equal(await value(s, 'hyp p q =\n  s = p * p + q * q\n  sqrt s\nhyp 3 4'), '[text] 5');
  assert.equal(await value(s, 'f x =\n  a = x + 1\n  b = a * 2\n  sq y = y * y\n  sq b - a\nf 1'), '[text] 14');
  assert.equal(await value(s, 'm p =\n  { x, y } = p\n  x + y\nm { x = 1, y = 2 }'), '[text] 3');
  assert.equal(await value(s, 'h x =\n  s =\n    t = x * 3\n    t + 1\n  s * 2\nh 1'), '[text] 8');
  assert.equal(await value(s, 'g xs = xs |> map (\\x ->\n    d = x * 2\n    d + 1)\ng [1, 2]'), '[text] [3, 5]');
  assert.deepEqual([...s.cells.values()].flatMap(c => [...c.defines]).includes('s'), false);
});

test('a block needs its result; the bodies of instances keep their definitions', async () => {
  const s = await newSession();
  const [r] = await run(s, ['k x =\n  s = x + 1\nk 1']);
  assert.match(r.r.evalue, /after s = … comes what the block gives/);
  const [t] = await run(s, [
    'type Shape = Circle Num | Sq Num\nclass Shaped a =\n  area2 : a -> Num\nShape is Shaped =\n  area2 s = match s with | Circle r -> r | Sq a -> a * a\narea2 (Sq 3)'
  ]);
  assert.equal(t.r.status, 'ok', JSON.stringify(t));
  assert.equal(t.out.at(-1), '[text] 9');
});

test('definitions use =: records over several lines, let, == and resume are not definitions; := says what to write', async () => {
  const s = await newSession();
  assert.equal(await value(s, 'r = {\n  a = 1,\n  b = 2\n}\nr.a + r.b'), '[text] 3');
  assert.equal(await value(s, 'f x =\n  p = {\n    a = x,\n    b = x * 2\n  }\n  p.a + p.b\nf 2'), '[text] 6');
  assert.equal(await value(s, 'k0 = 1\na = {\n  k = 2,\n  f = \\t ->\n    u = t * 3\n    u + k0 }\na.f 2'), '[text] 7');
  assert.equal(await value(s, 'let y = 4 in y * 2'), '[text] 8');
  assert.equal(await value(s, 'n = 3\nn == 3'), '[text] true');
  const [old] = await run(s, ['z := 1']);
  assert.match(old.r.evalue, /definitions are written with = now, as in x = 1/);
  const [cmp] = await run(s, ['if 1 = 1 then 2 else 3']);
  assert.match(cmp.r.evalue, /to compare, write ==/);
});
