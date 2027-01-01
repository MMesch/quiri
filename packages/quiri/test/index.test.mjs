// Bracket indexing and slices, chained comparisons, and bounds written on types (Num > 0, 0 < Num <= 1).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, run } from './node-session.mjs';

const results = async (cells, s) =>
  (await run(s ?? (await newSession()), cells)).map(({ r, out }) =>
    r.status === 'error' ? 'ERROR ' + r.evalue : out.join('\n')
  );

test('indexing: lists, nested lists, vectors, matrices, text; slices of each; a space keeps a list an argument', async () => {
  const [a, b, c, d, e, f, g] = await results([
    'xs := [10, 20, 30, 40, 50]\n[xs[0], xs[4], xs[1 + 1]]',
    '[xs[1..3], xs[3..], xs[..2], xs[..]]',
    'pts := [[1, 2], [3, 4]]\npts[1][0]',
    'import linalg (*)\nm := matrix [[1, 2, 3], [4, 5, 6]]\n{ e = m[1, 2], r = vlist m[0, ..], c = vlist m[.., 1] }',
    'v := vec [5, 6, 7]\n{ one = v[2], part = vlist v[1..] }',
    's := "quiri"\n{ c = s[0], t = s[1..3] }',
    'map (\\x -> [x]) [1, 2]'
  ]);
  assert.match(a, /\[10, 50, 30\]/);
  assert.match(b, /\[\[20, 30\], \[40, 50\], \[10, 20\], \[10, 20, 30, 40, 50\]\]/);
  assert.match(c, /\b3$/);
  assert.match(d, /\{ e = 6, r = \[1, 2, 3\], c = \[2, 5\] \}/);
  assert.match(e, /\{ one = 7, part = \[6, 7\] \}/);
  assert.match(f, /\{ c = "q", t = "ui" \}/);
  assert.match(g, /\[\[1\], \[2\]\]/);
});

test('indexing is sound: bounds are proved or checked, messages read as written, no counting from the end', async () => {
  const s = await newSession();
  const [, a, b, c, d, e, f] = await results(
    [
      'xs := [10, 20, 30]\npts := [[1, 2], [3, 4]]',
      'at k := xs[k]\nat 9',
      'part a b := xs[a..b]\npart 1 9',
      'xs[-1]',
      'xs[2..9]',
      'pts[1][0]',
      'import linalg (*)\nm := matrix [[1, 2], [3, 4]]\nm[0..1, 0]'
    ],
    s
  );
  assert.match(a, /ERROR check failed: k >= 0 && k < length xs \(argument 2 of 'nth'/);
  assert.match(b, /ERROR check failed: a >= 0 && \(a <= b && b <= length xs\) \(argument 3 of 'slice'/);
  assert.match(c, /ERROR positions count from 0 at the start; for the last element write last xs/);
  assert.match(d, /ERROR .*is never true here \(argument 3 of 'slice'\): this call would always fail/);
  assert.match(e, /could not prove 0 >= 0 && 0 < length pts\[1\]/);
  assert.match(f, /ERROR a matrix gives one entry m\[i, j\], a row m\[i, \.\.\] or a column m\[\.\., j\]/);
});

test('comparisons chain when they order one way', async () => {
  const [a, b] = await results(['[0 < 3 <= 3, 5 > 4 > 4, 1 < 2 < 3, 0 <= 1 - 1 < 1]', '1 < 2 > 0']);
  assert.match(a, /\[true, false, true, true\]/);
  assert.match(b, /ERROR these comparisons do not chain: a chain orders one way/);
});

test('bounds on types: written and printed as Num > 0 and 0 < Num <= 1; units attached, bounds spaced', async () => {
  const s = await newSession();
  const [, , a, , b, c, , d, , e, f, , g] = await results(
    [
      'half : (n : Num > 0) -> Num > 0\nhalf n := n / 2',
      'fit : (om : 0 < Num <= 1) -> (x : Num where x > om) -> Num\nfit om x := om * x',
      '%type half',
      'boost : (beta : -1 < Num < 1) -> Num\nboost b := b',
      '%type fit',
      'fit 2 3',
      'import units (meter)\nlong : (d : Num<m> > 2 * meter) -> Num<m>\nlong d := d',
      '%type long',
      'inv : (Num != 0) -> Num\ninv x := 1 / x',
      '%type inv',
      'inv 0',
      'safe : (ys : List (Num >= 0)) -> Num\nsafe ys := sum ys',
      '%type safe'
    ],
    s
  );
  assert.match(a, /half : \(n : Num > 0\) -> Num > 0/);
  assert.match(b, /fit : \(om : 0 < Num <= 1\) -> \(x : Num where x > om\) -> Num/);
  assert.match(c, /ERROR 2 > 0 && 2 <= 1 is never true here \(argument 1 of 'fit'\)/);
  assert.match(d, /long : \(d : Num<m> > 2 m\) -> Num<m>|long : \(d : Num<m> > 2 \* meter\) -> Num<m>/);
  assert.match(e, /inv : \(Num != 0\) -> Num/);
  assert.match(f, /ERROR .*never true/);
  assert.match(g, /safe : \(ys : List \(Num >= 0\)\) -> Num/);
});

test('a tap in a cell that has not run shows the types of what it uses from cells above that have not run', async () => {
  const s = await newSession();
  const a = 'square x := x * x',
    b = 'hyp p q := sqrt (square p + square q)\nhyp 3 4';
  s.setCells([
    ['a', a],
    ['b', b],
  ]);
  assert.equal(s.inspectAt(b, b.indexOf('p +')), 'p : Num');
  assert.match(s.inspectAt(b, b.indexOf('square')), /^square : Num -> Num/);
  assert.equal(s.checker.values.has('square'), false, 'the check leaves the session as it was');
});
