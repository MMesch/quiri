// Local definitions as lines of a block: name := value lines under a definition, then the result.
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
  assert.equal(await value(s, 'hyp p q :=\n  s := p * p + q * q\n  sqrt s\nhyp 3 4'), '[text] 5');
  assert.equal(await value(s, 'f x :=\n  a := x + 1\n  b := a * 2\n  sq y := y * y\n  sq b - a\nf 1'), '[text] 14');
  assert.equal(await value(s, 'm p :=\n  { x, y } := p\n  x + y\nm { x = 1, y = 2 }'), '[text] 3');
  assert.equal(await value(s, 'h x :=\n  s :=\n    t := x * 3\n    t + 1\n  s * 2\nh 1'), '[text] 8');
  assert.equal(await value(s, 'g xs := xs |> map (\\x ->\n    d := x * 2\n    d + 1)\ng [1, 2]'), '[text] [3, 5]');
  assert.deepEqual([...s.cells.values()].flatMap(c => [...c.defines]).includes('s'), false);
});

test('a block needs its result; the bodies of instances keep their definitions', async () => {
  const s = await newSession();
  const [r] = await run(s, ['k x :=\n  s := x + 1\nk 1']);
  assert.match(r.r.evalue, /after s := … comes what the block gives/);
  const [t] = await run(s, [
    'type Shape = Circle Num | Sq Num\nclass Shaped a =\n  area2 : a -> Num\nShape is Shaped =\n  area2 s := match s with | Circle r -> r | Sq a -> a * a\narea2 (Sq 3)'
  ]);
  assert.equal(t.r.status, 'ok', JSON.stringify(t));
  assert.equal(t.out.at(-1), '[text] 9');
});
