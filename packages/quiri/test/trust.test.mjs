// What a notebook's code rests on: unproved goals show what the solver knew, %trust sums it up, a contract that got
// weaker is pointed out, `have` gives the solver a fact, recursion is checked for a smaller value at each call, and
// close compares two ways of computing the same thing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession } from './node-session.mjs';

/** run cells in order (known to the session as the notebook's cells); the text each printed, by id */
async function notebook(cells) {
  const s = await newSession();
  s.setCells(cells);
  const shown = {};
  for (const [id, code] of cells) {
    let text = '';
    const r = await s.execute(code, { log: t => (text += t), display() {} }, { cellId: id });
    shown[id] = r.status === 'ok' ? text : `${text}error: ${r.evalue}`;
  }
  return { s, shown };
}

const HALF = 'half : (n : Num where it > 0) -> Num where it > 0\nhalf n := n / 2';

test('an unproved goal says what the solver knew, conditions by their text', async () => {
  const { shown } = await notebook([
    ['a', HALF],
    ['b', '%proofs\ng : Num -> Num\ng y := if y > 1 then half (y - 2) else 1']
  ]);
  assert.match(shown.b, /✗ y - 2 > 0/);
  assert.match(shown.b, /it knew: y > 1 \(the condition on line 3\)/);
});

test('%trust: checked at run time, only tested, may not end, proved', async () => {
  const { shown } = await notebook([
    ['a', HALF],
    ['b', 'f : Num -> Num\nf x := half (x - 3)'],
    ['c', 'law plusCommutes x y : x + y == y + x'],
    ['d', 'law grows x : x * x + 1 > x'],
    ['e', 'fib n := if n < 2 then n else fib (n - 1) + fib (n - 2)'],
    ['f', 'count n acc := if n == 0 then acc else count (n - 1) (acc + n)'],
    ['t', '%trust']
  ]);
  const t = shown.t;
  assert.match(t, /checked when the code runs \(1\)[^\n]*\n {2}f: x - 3 > 0/);
  assert.match(t, /laws only tested \(1\)[^\n]*\n {2}grows/);
  assert.match(t, /may not end \(1\)[^\n]*\n {2}count/);
  assert.match(t, /proved \(3\): half, law plusCommutes, fib/);
});

test('a contract that got weaker is pointed out, with the cells that use it; a stronger one is not', async () => {
  const { s } = await notebook([
    ['a', HALF],
    ['b', 'h := half 4']
  ]);
  const again = async code => {
    let text = '';
    await s.execute(code, { log: t => (text += t), display() {} }, { cellId: 'a' });
    return text;
  };
  assert.equal(await again(HALF), '');
  const less = await again('half : (n : Num where it > 0) -> Num where it >= 0\nhalf n := n / 2');
  assert.match(less, /the contract of 'half' got weaker\n {2}it promises less: it said it > 0, now it >= 0/);
  assert.match(less, /cells that use 'half': /);
  const more = await again('half : (n : Num where it > 2) -> Num where it >= 0\nhalf n := n / 2');
  assert.match(more, /it asks more of argument 1: it > 2/);
  assert.equal(await again('half : (n : Num where it > 2) -> Num where it >= 0 && it < n\nhalf n := n / 2'), '');
});

test('have: a fact checked once, then known', async () => {
  const { s, shown } = await notebook([
    ['a', HALF],
    ['b', '%proofs\ng : Num -> Num\ng x :=\n  have x > 0 in\n  half x + half (x * 3)']
  ]);
  assert.match(shown.b, /✗ x > 0\n {4}a stated fact/);
  assert.match(shown.b, /✓ x > 0\n {4}argument 1 of 'half', line 5\n {4}using the fact stated on line 4/);
  assert.match(shown.b, /✓ x \* 3 > 0/);
  const r = await s.execute('g (0 - 1)', { log() {}, display() {} }, { cellId: 'c' });
  assert.match(r.evalue, /check failed: x > 0/);
});

test('recursion: each call on a smaller value (a part, or a number at least 1 less while not negative)', async () => {
  const cells = [
    ['fib', 'fib n := if n < 2 then n else fib (n - 1) + fib (n - 2)'],
    ['down', 'down n acc := if n <= 0 then acc else down (n - 1) (acc + n)'],
    ['len', 'len xs := match xs with | [] -> 0 | [x, ..rest] -> 1 + len rest'],
    ['len2', 'len2 [] := 0\nlen2 [x, ..rest] := 1 + len2 rest'],
    ['tree', 'type T = Leaf | Node T Num T\ntsum t := match t with | Leaf -> 0 | Node l v r -> tsum l + v + tsum r'],
    ['loop', 'loop x := loop x'],
    ['count', 'count n acc := if n == 0 then acc else count (n - 1) (acc + n)'],
    ['asValue', 'twice xs := if length xs > 3 then xs else map (\\x -> x) (twice (append xs xs))']
  ];
  const { s } = await notebook(cells);
  const total = n => s.trust.get(n)?.total;
  for (const n of ['fib', 'down', 'len', 'len2', 'tsum']) assert.equal(total(n), true, n);
  for (const n of ['loop', 'count', 'twice']) assert.equal(total(n), false, n);
});

test('close: laws comparing two implementations with floating point', async () => {
  const { shown } = await notebook([
    ['a', 'mean1 xs := sum xs / length xs\nmean2 xs := foldl (\\a x -> a + x / length xs) 0 xs'],
    ['b', 'law same (xs : List Num where length it > 0) : close 1e-9 (mean1 xs) (mean2 xs)'],
    ['c', 'law wrong (x : Num) : close 1e-12 { a = x, b = [x, 1] } { a = x + 1, b = [x, 1] }']
  ]);
  assert.match(shown.b, /held for 300 random values/);
  assert.match(shown.c, /law 'wrong' fails for x = 0/);
});
