// Tests of the compiler and session in Node (needs tsc output in lib/ and assets/quiri/npm).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newSession, run } from './node-session.mjs';

/** a session with every library module imported, silently (most tests are not about modules) */
const allSession = async () => {
  const s = await newSession();
  for (const m of ['stats', 'frames', 'chart', 'units', 'linalg', 'optics', 'grids'])
    await s.execute(`import ${m} (*)`, { log() {}, display() {} }, {});
  await s.execute('%types on', { log() {}, display() {} }, {}); // these tests read the types
  return s;
};
const typed = async () => {
  const s = await newSession();
  await s.execute('%types on', { log() {}, display() {} }, {});
  return s;
};
const results = async cells =>
  (await run(await allSession(), cells)).map(({ r, out }) =>
    r.status === 'ok' ? out.join('\n') : `ERROR ${r.evalue}`
  );
const bare = async cells =>
  (await run(await typed(), cells)).map(({ r, out }) => (r.status === 'ok' ? out.join('\n') : `ERROR ${r.evalue}`));

test('inference: functions, records with rows, variants', async () => {
  const [a, b, c] = await results([
    'square x := x * x\nmap square [1, 2, 3]',
    'norm p := sqrt (p.x * p.x + p.y * p.y)\nnorm { x = 3, y = 4, z = 9 }',
    'type Shape = Circle Num | Rect Num Num\narea s := match s with\n  | Circle r -> 3 * r * r\n  | Rect w h -> w * h\nmap area [Circle 1, Rect 2 3]'
  ]);
  assert.match(a, /square : \(x : Num\) -> Num where it == x \* x\n\[text\] \[1, 4, 9\]/);
  assert.match(
    b,
    /norm : \(p : \{ x : Num, y : Num \| r \}\) -> Num where it == sqrt \(p\.x \* p\.x \+ p\.y \* p\.y\)\n\[text\] 5/
  );
  assert.match(c, /area : Shape -> Num\n\[text\] \[3, 6\]/);
});

test('records: extension, update, punning, patterns', async () => {
  const [a, b] = await results([
    'p := { x = 1, y = 2 }\nq := { p with +z = 3 }\n{ q with x = "now a string" }',
    'map (\\{ x, y } -> x * y) [{ x = 2, y = 3 }]'
  ]);
  assert.match(a, /q : \{ x : Num, y : Num, z : Num \}/);
  assert.match(a, /x = now a string|x = "now a string"/);
  assert.match(b, /\[6\]/);
  const [dup] = await results(['p := { x = 1 }\n{ p with +x = 2 }']);
  assert.match(dup, /ERROR .*already has a field .x./);
});

test('effects: typed, handled by resuming and aborting clauses, unhandled is an error', async () => {
  const [a, b, c] = await results([
    'effect Fail = Fail : Str -> a\nsafeDiv a b := if b == 0 then Fail "zero" else a / b\nattempt := handler\n  | return x -> Some x\n  | Fail m -> None\n[attempt (\\-> safeDiv 1 2), attempt (\\-> safeDiv 1 0)]',
    'effect Tick = Tick : Unit -> Num\nten := handler | Tick _ -> resume 10\nten (\\-> map (\\x -> x + Tick ()) [1, 2])',
    'safeDiv 1 0'
  ]);
  assert.match(a, /safeDiv : Num -> Num -> <Fail> Num/);
  assert.match(a, /attempt : \(\\-> <Fail \| e> a\) -> <e> Opt a/);
  assert.match(a, /\[Some 0\.5, None\]/);
  assert.match(b, /\[11, 12\]/);
  assert.match(c, /ERROR unknown name|ERROR unhandled effect Fail/);
});

test('effects: an arrow without effects is pure; <e> passes effects through; signatures are promises', async () => {
  const [a, b, c, d, e, f, g, h] = await results([
    'effect Fail = Fail : Str -> a\nsafeDiv a b := if b == 0 then Fail "zero" else a / b\nsquare x := x * x',
    'chain : (b -> c) -> (a -> b) -> a -> c\nchain f g x := f (g x)\nchain square square 3',
    'chain square (safeDiv 100) 4',
    'chainAny : (b -> <e> c) -> (a -> <e> b) -> a -> <e> c\nchainAny f g x := f (g x)\nattempt := handler\n  | return x -> Some x\n  | Fail m -> None\nattempt (\\-> chainAny square (safeDiv 100) 4)',
    'half : Num -> Num\nhalf x := if x % 2 == 0 then x / 2 else Fail "odd"',
    'halfOk : Num -> <Fail> Num\nhalfOk x := if x % 2 == 0 then x / 2 else Fail "odd"\neffect World = Gravity : Num\nweigh : Num -> <World> Num\nweigh m := m * Gravity\nboth x := chainAny weigh halfOk x',
    'pureChain : (b -> <> c) -> (a -> <> b) -> a -> c\npureChain f g x := f (g x)',
    'r := { a = 1 }\nr.b'
  ]);
  assert.match(a, /safeDiv : Num -> Num -> <Fail> Num/);
  assert.match(b, /chain : \(\w -> \w\) -> \(\w -> \w\) -> \w -> \w\b/); // as written: pure functions only
  assert.match(b, /\b81\b/);
  assert.match(
    c,
    /ERROR argument of 'chain': this may do Fail, which the type here does not allow\. An arrow without effects means none: write <Fail>/
  );
  assert.match(d, /chainAny : \(\w -> <e> \w\) -> \(\w -> <e> \w\) -> \w -> <e> \w/);
  assert.match(d, /Some 625/);
  assert.match(e, /ERROR .*this may do Fail, which the type here does not allow/); // the signature promised no effects
  assert.match(f, /both : Num -> <World, Fail> Num|both : Num -> <Fail, World> Num/); // exact rows still combine
  assert.match(g, /pureChain : \(\w -> \w\) -> \(\w -> \w\) -> \w -> \w\b/); // <> is the same as nothing written
  assert.match(h, /ERROR record has no field 'b'/); // records keep their own message
});

test('class methods found at run time: fast paths still see an instance defined again', async () => {
  const [, a, , b] = await results([
    'class Sized a =\n  size : a -> Num\ntype Box = Box Num\nBox is Sized =\n  size (Box n) := n\ntotal : Sized a => List a -> Num\ntotal xs := foldl (\\acc x -> acc + size x) 0 xs',
    'total [Box 1, Box 2, Box 3]',
    'Box is Sized =\n  size (Box n) := 10 * n',
    'total [Box 1, Box 2, Box 3]'
  ]);
  assert.match(a, /\b6\b/);
  assert.match(b, /\b60\b/);
});

test('Combine: ++ and empty for text, lists and instances; laws proved for any type', async () => {
  const [a, b, c, d, e, f, g, h] = await results([
    '"a" ++ "b" ++ empty',
    '[1] ++ [2, 3]',
    'concatAll xs := foldl (\\acc x -> acc ++ x) empty xs\nconcatAll [[1], [2]]',
    'type Path = Path (List Str)\nPath is Combine =\n  concatenate (Path a) (Path b) := Path (a ++ b)\n  empty := Path []\nconcatAll [Path ["x"], Path ["y"]]',
    'type Bad = Bad (List Str)\nBad is Combine =\n  concatenate (Bad a) (Bad b) := Bad (a ++ b ++ ["x"])\n  empty := Bad []',
    'law catAssoc (x y z : a) : (x ++ y) ++ z == x ++ (y ++ z)',
    'double x := x + x\nlaw doubleSum (x y : a) : double (x + y) == double x + double y',
    '1 ++ 2'
  ]);
  assert.match(a, /\bab\b/);
  assert.match(b, /\[1, 2, 3\]/);
  assert.match(c, /concatAll : List a -> a where a is Combine[\s\S]*\[1, 2\]/);
  assert.match(d, /Path \["x", "y"\]/);
  assert.match(e, /ERROR Bad is Combine, but it breaks the law/);
  assert.match(f, /proved, using the laws of Combine/);
  assert.match(g, /law doubleSum\n\s+proved/);
  assert.match(h, /ERROR '\+\+' joins text, lists and types with a Combine instance, not Num \(to add, write \+\)/);
});

test('higher-kinded classes: Mappable and Foldable over List, Opt, Vec and own types; f a in types', async () => {
  const [a, b, c, d, e, f, g, h] = await results([
    'fmap (\\x -> x * 2) [1, 2]',
    'fmap (\\x -> x + 1) (Some 4)',
    'incAll xs := fmap (\\x -> x + 1) xs\nincAll (vec [1, 2])',
    'total xs := sum (toList xs)\ntotal (Some 5)',
    'type Pair a = Pair a a\nPair is Mappable =\n  fmap g (Pair x y) := Pair (g x) (g y)\nPair is Foldable =\n  toList (Pair x y) := [x, y]\ntotal (incAll (Pair 1 2))',
    'type Skew a = Skew a a\nSkew is Mappable =\n  fmap g (Skew x y) := Skew (g x) y',
    'type Twice a = Twice a\nTwice is Mappable =\n  fmap g (Twice x) := Twice (g (g x))',
    'fmap (\\x -> x) 3'
  ]);
  assert.match(a, /\[2, 4\]/);
  assert.match(b, /Some 5/);
  assert.match(c, /incAll : f Num -> f Num where f is Mappable[\s\S]*\[2, 3\]/);
  assert.match(d, /total : f a -> a where f is Foldable, a is Additive[\s\S]*\b5\b/);
  assert.match(e, /Pair is Mappable: the laws of Mappable[\s\S]*\b5$/);
  assert.match(f, /ERROR/); // y keeps its old type: not a b -> Skew b for every a, b
  assert.match(g, /ERROR .*less general/);
  assert.match(h, /ERROR argument of 'fmap': expected f a where f is Mappable, found Num/);
});

test('errors: positions and suggestions', async () => {
  const [a, b, c] = await results(['1 + "a"', 'r := { length_mm = 1 }\nr.lenght_mm', 'xs := [{ a = 1 }]\nxs.a']);
  assert.match(a, /ERROR right of '\+': expected Num, found Str/);
  assert.match(b, /did you mean 'length_mm'/);
  assert.match(c, /\[1\]/); // a list of records is a table: xs.a is its column
});

test('staged types from data, and a typed TypeScript library', async () => {
  const [a, b, c] = await results([
    'penguins <- readCsv "penguins.csv"',
    'import js "simple-statistics" as ss pure ?',
    'fit := ss.linearRegression [[1, 2], [2, 4], [3, 6]]\n[fit.m, ss.mean [1, 2, 3]]'
  ]);
  assert.match(a, /penguins : List \{ bill_depth_mm : Num, .*species : Str, year : Num \}/);
  assert.match(b, /ss : module "simple-statistics" \(\d+ functions/);
  assert.match(c, /fit : \{ b : Num, m : Num \}/);
  assert.match(c, /\[2, 2\]/);
});

test('generated JS is compact and values are computed once', async () => {
  const s = await allSession();
  const [js] = await run(s, ['%js\nscale k := map (\\x -> x * k)']);
  assert.match(js.out[0], /const\{map\}=\$env;const scale=\(k=>map\(x=>\$ar\.nmul\(x,k\)\)\);return scale/);
  const rs = await run(s, ['n := (print "computing"; 42)', 'n + n']);
  assert.equal(rs[0].out.filter(o => o === 'computing').length, 1);
  assert.equal(rs[1].out.filter(o => o === 'computing').length, 0);
});

test('record forms: change (x = ..), add (+x = ..), remove (-x), each checked where it is written', async () => {
  const [a, b, c, d, e, f, g, h, i] = await results([
    'b := { x = 1, y = 2 }\nshow { b with x = 5, +z = 3 } ++ " " ++ show { b with y = 0, +w = 1, -x }\n',
    '{ b with z = 1 }',
    '{ b with +x = 1 }',
    '{ b with -x }',
    '{ b with -z }',
    '%type { b with -x, +x = "now text" }',
    '{ b with new z = 1 }',
    '{ b with -x, x = 3 }',
    '{ b without x }'
  ]);
  assert.match(a, /\{ x = 5, y = 2, z = 3 \} \{ y = 0, w = 1 \}/);
  assert.match(b, /ERROR record has no field 'z'.*to add it, write '\+z = \.\.\.'/);
  assert.match(c, /ERROR the record already has a field 'x': drop the '\+'/);
  assert.match(d, /\{ y = 2 \}/);
  assert.match(e, /ERROR there is no field 'z' to remove/);
  assert.match(f, /: \{ y : Num, x : Str \}|: \{ x : Str, y : Num \}/);
  assert.match(g, /ERROR to add a field write '\+z = \.\.\.'/);
  assert.match(h, /ERROR '-x' removes the field: to give it a new value write 'x = \.\.\.'/);
  assert.match(i, /ERROR to remove a field write \{ r with -field \}/);
  // a row function in map needs no parentheses, and the parts of a value keep their minus signs
  const [j] = await results(['rs := [{ a = 1, b = 4 }]\nmap { it with +d = .a - .b, -b } rs']);
  assert.match(j, /\[\{ a = 1, d = -3 \}\]/);
});

test('backticks, value operations, and handle ... with is gone', async () => {
  const [a, b, c] = await results([
    '10 `max` 3',
    'effect Config = G : Num\nt h := 2 * h / G\nconfig v := handler\n  | G -> resume v\n[config 3 (\\-> t 9), config 1 (\\-> t 9)]',
    'handle t 9 with { G = 3 }'
  ]);
  assert.match(a, /\[text\] 10/);
  assert.match(b, /\[6, 18\]/);
  assert.match(c, /ERROR 'handle e with h' is now a plain call: h \(\\-> e\)/);
});

test('refinements: proved, guarded at run time, laws', async () => {
  const [a, b, c, d, e, b2] = await results([
    '%proofs\nratio a b := if b == 0 then 0 else a / b',
    'r2 a b := a / b\nr2 1 0',
    '%proofs\nnums := [1, 2, 3]\nmean (map (\\x -> x * 2) nums)',
    'law lengths (xs ys : List Num) : length (append xs ys) == length xs + length ys',
    'law grows x : x * x >= x',
    'r3 : Num -> Num -> Num\nr3 a b := a / b\nr3 1 0'
  ]);
  assert.match(a, /✓ b != 0/);
  assert.match(b, /ERROR 0 != 0 is never true here \(argument 2 of 'r2'\)/); // the type of r2 asks for b != 0
  assert.match(b2, /ERROR check failed: b != 0/); // a written signature without the fact: checked inside
  assert.match(c, /✓ length \(map .*\) > 0[\s\S]*the type of 'map'/);
  assert.match(d, /law lengths\n\s+proved/);
  assert.match(e, /ERROR law 'grows' fails for x = 0.5/);
});

test('laws: conditions naming earlier parameters are known; list elements drawn within their refinement', async () => {
  const [dep, elems] = await results([
    'law between (l : Num) (h : Num where it > l) (x : Num where it > l && it < h) : x - l < h - l',
    'law sumNonNeg (xs : List (Num where it >= 0)) : sum xs >= 0'
  ]);
  assert.match(dep, /law between\n\s+proved/);
  assert.match(elems, /law sumNonNeg\n\s+not proved; held for 300 random values/);
});

test('accessors, operator sections, nested columns, rows and columns', async () => {
  const [acc, sec, nested, cols, back, bad] = await results([
    'sortBy .mass [{ mass = 3 }, { mass = 1 }] |> map .mass',
    'foldl (+) 0 [1, 2, 3]',
    'rs := parseCsv "a.x,a.y,b\\n1,2,3\\n4,5,6"\nmap .a.y (fromJs rs)',
    'c := { m = { e = [1, 2], q = [1, -1] } }\nrs := rows c\nmap .m.e rs',
    'c := columns [{ p = { x = 1 }, n = "a" }, { p = { x = 2 }, n = "b" }]\nc.p.x',
    'rows { a = 1 }'
  ]);
  assert.match(acc, /\[1, 3\]/);
  assert.match(sec, /6/);
  assert.match(nested, /\[2, 5\]/);
  assert.match(cols, /rs : List \{ m : \{ e : Num, q : Num \} \}/);
  assert.match(cols, /\[1, 2\]/);
  assert.match(back, /c : \{ n : List Str, p : \{ x : List Num \} \}/);
  assert.match(bad, /ERROR rows needs a record of columns, but field 'a' is not a list/);
});

test('charts: layers, defaults, axis titles from accessors', async () => {
  const s = await allSession();
  const specs = [];
  await s.execute(
    'plot [points .mass .n [{ mass = 1, n = 2 }], curve (\\x -> x) 0 1 |> named "fit"] |> titled "T" "S" |> logX',
    {
      log() {},
      display: b => specs.push(b['application/vnd.vegalite.v5+json'])
    }
  );
  const v = specs[0];
  assert.equal(v.title.text, 'T');
  assert.equal(v.layer.length, 2);
  assert.equal(v.layer[0].encoding.x.title, 'mass');
  assert.equal(v.layer[0].encoding.x.scale.type, 'log');
  assert.equal(v.layer[0].mark.color, '#257de0');
  assert.deepEqual(v.layer[1].encoding.color.scale.domain, ['fit']);
});

test('row expressions: .field inside parentheses is the row field where a value is expected', async () => {
  const rows = '[{ z = 1, s = 2, name = "a" }, { z = -1, s = 4, name = "b" }]';
  const [flt, nested, rec, keep, chart, lam, ty] = await results([
    `filter (.z > 0 && .s > 0) ${rows} |> map .name`,
    `map (floor (log10 (.s * 10))) ${rows}`,
    `map ({ name = .name, w = 1 / (.s * .s) }) ${rows} |> map .w`,
    `sortBy .s ${rows} |> map .name`,
    `plot [points .z .s ${rows}]`,
    `map (\\r -> r.z + 1) ${rows}`,
    '%type map (.z + 1)'
  ]);
  assert.match(flt, /\["?a"?\]/);
  assert.match(nested, /\[1, 1\]/);
  assert.match(rec, /\[0.25, 0.0625\]/);
  assert.match(keep, /\["?a"?, "?b"?\]/);
  assert.match(chart, /vegalite/);
  assert.match(lam, /\[2, 0\]/);
  assert.match(ty, /List \{ z : Num \| r \} -> List Num/);
});

test('optics: lenses, traversals, kinds, columns, laws', async () => {
  const evs =
    '[{ mu1 = { e = 10, q = 1 }, mu2 = { e = 20, q = -1 } }, { mu1 = { e = 30, q = -1 }, mu2 = { e = 40, q = 1 } }]';
  const [vw, st, tr, flt, cols, kind, notPath, law, poly] = await results([
    `view (lens .mu1.e) (first ${evs})`,
    `set (lens .mu1.e) 5 (first ${evs}) |> view (lens .mu1.e)`,
    `listOf (every >> both (lens .mu1) (lens .mu2) >> lens .e) ${evs}`,
    `over (every >> both (lens .mu1) (lens .mu2) >> filtered (.q > 0) >> lens .e) (\\e -> e + 1000) ${evs} |> listOf (every >> lens .mu2.e)`,
    `over (lens .mu1.e) (map (\\e -> e / 10)) (columns ${evs}) |> view (lens .mu1.e)`,
    `view (every >> lens .x) [{ x = 1 }]`,
    'lens (\\r -> r.x)',
    'law lensLaw (r : { x : Num, y : Num }) (v : Num) : view (lens .x) (set (lens .x) v r) == v',
    'pt := lens .x\n{ a = view pt { x = 1 }, b = view pt { x = 2, y = "other record type" } }'
  ]);
  assert.match(vw, /10/);
  assert.match(st, /5/);
  assert.match(tr, /\[10, 20, 30, 40\]/);
  assert.match(flt, /\[20, 1040\]/);
  assert.match(cols, /\[1, 3\]/);
  assert.match(kind, /ERROR .*One vs Many.*listOf/);
  assert.match(notPath, /ERROR lens needs a field path/);
  assert.match(law, /held for 300 random values/);
  assert.match(poly, /a = 1, b = 2/);
});

test('arrow: write, read back, nested structs keep their types', async () => {
  const [w, r, ty] = await results([
    'writeArrow "t.arrow" (columns [{ m = { e = 1.5, q = 1 }, name = "a" }, { m = { e = 2.5, q = -1 }, name = "b" }])',
    't <- readArrow "t.arrow"\nt.m.e',
    '%type t'
  ]);
  assert.match(w, /wrote t.arrow: 2 rows, 3 columns/);
  assert.match(r, /\[1.5, 2.5\]/);
  assert.match(ty, /t : \{ m : \{ e : List Num, q : List Num \}, name : List Str \}/);
});

test('units: inferred, combined, checked; exp needs none', async () => {
  const [g, fall, bad, expBad, kin, planck] = await results([
    'g := 9.81 * meter / second ^ 2',
    'fallTime : Num<m> -> Num<s>\nfallTime h := sqrt (2 * h / g)\nfallTime (20 * meter) / second',
    '3 * meter + 2 * second',
    'exp meter',
    'kinetic m v := m * v ^ 2 / 2',
    '%type planck'
  ]);
  assert.match(g, /g : Num<m\/s\^2>/);
  assert.match(fall, /fallTime : Num<m> -> Num<s>/);
  assert.match(fall, /2\.019/);
  assert.match(bad, /ERROR right of '\+': the units m and s differ/);
  assert.match(expBad, /ERROR argument of 'exp': the units 1 \(no units\) and m differ/);
  assert.match(kin, /kinetic : \(m : Num<u>\) -> \(v : Num<v>\) -> Num<u v\^2> where it == m \* v \^ 2 \/ 2/);
  assert.match(planck, /Num<J s>/);
});

test('sizes: literal and staged sizes, mismatches, unknown sizes, matrices', async () => {
  const [v, d, bad, f, unk, tail, a, mm, mmBad, solve] = await results([
    'v := vec [1, 2, 3]',
    'dot v (vec [4, 5, 6])',
    'dot v (vec [1, 2])',
    'f xs := vec xs',
    'g xs ys := dot (vec xs) (vec ys)',
    'vtail (vec [])',
    'a := matrix [[1, 2], [3, 4]]',
    'matmul a (matrix [[1, 0, 2], [0, 1, 3]])',
    'matmul (matrix [[1, 0, 2], [0, 1, 3]]) a',
    'solve a (vec [5, 11])'
  ]);
  assert.match(v, /v : Vec 3 Num/);
  assert.match(d, /32/);
  assert.match(bad, /ERROR argument of 'dot': the sizes 3 and 2 differ/);
  assert.match(f, /f : List a -> Vec \?1 a/);
  assert.match(unk, /ERROR .*the sizes \?1 and \?2 may differ/);
  assert.match(tail, /ERROR .*no whole-number size/);
  assert.match(a, /a : Matrix 2 2 Num/);
  assert.match(mm, /\[\[1, 2, 8\],\s*\[3, 4, 18\]\]/);
  assert.match(mmBad, /ERROR argument of 'matmul': the sizes 3 and 2 differ/);
  assert.match(solve, /\[1, 2\]/);
});

test("sizes: an unknown size becomes the value's size once a top-level binding has run", async () => {
  const [, w, ok, bad, check] = await results([
    'xs := [1, 2, 3, 4]',
    'w := vec (map (\\x -> x * 2) xs)',
    'dot w (vec [1, 1, 1, 1])',
    'w + vec [1]',
    'matchSize w (vec (filter (\\x -> x > 2) xs))'
  ]);
  assert.match(w, /w : Vec 4 Num/);
  assert.match(ok, /20/);
  assert.match(bad, /ERROR .*the sizes 4 and 1 differ/);
  assert.match(check, /ERROR matchSize: the sizes 4 and 2 differ/);
});

test('modules: a small core; the rest imported, qualified or by name, with hints', async () => {
  const [unknown, q, byName, typo, mine, none] = await bare([
    'mean [1, 2, 3]',
    'import stats\nstats.mean [1, 2, 3]',
    'import stats (median, sd)\n[median [3, 1, 2], sd [1, 2, 3, 4]]',
    'stats.medain [1]',
    'mean := 5\nstats.mean [2, 4]',
    'import nothing'
  ]);
  assert.match(unknown, /ERROR unknown name 'mean' \(it is in the module stats: add 'import stats \(mean\)'/);
  assert.match(q, /\[text\] 2|^2$|\n2$/m);
  assert.match(byName, /\[2, 1\.29099\]/);
  assert.match(typo, /ERROR the module stats has no 'medain' \(did you mean median\?\)/);
  assert.match(mine, /3/);
  assert.match(none, /ERROR there is no module 'nothing'/);
});

test('handlers are functions from a computation (\\-> <E> a)', async () => {
  const [, orNone, used, param, later, same] = await results([
    'effect Fail = Fail : Str -> a\nsafeDiv a b := if b == 0 then Fail "division by zero" else a / b',
    'orNone := handler\n  | return x -> Some x\n  | Fail msg -> None',
    '[orNone (\\-> safeDiv 1 4), orNone (\\-> safeDiv 1 0)]',
    'orDefault d := handler\n  | Fail msg -> d\norDefault 0 (\\-> safeDiv 1 0)',
    'later := \\-> safeDiv 1 0\norNone later',
    'attempt work := orNone (\\-> work ())\n[orNone (\\-> safeDiv 1 4), attempt (\\-> safeDiv 1 0)]'
  ]);
  assert.match(orNone, /orNone : \(\\-> <Fail \| e> a\) -> <e> Opt a/);
  assert.match(same, /attempt : \(\\-> <Fail \| e> a\) -> <e> Opt a/);
  assert.match(same, /\[Some 0\.25, None\]/);
  assert.match(used, /\[Some 0\.25, None\]/);
  assert.match(param, /orDefault : a -> \(\\-> <Fail \| e> a\) -> <e> a/);
  assert.match(later, /None/);
});

test('row expressions span the outermost parentheses; it is the row', async () => {
  const [, nested, show, upd] = await results([
    'planets := [{ name = "Mars", moons = 2, au = 1.52 }, { name = "Jupiter", moons = 95, au = 5.2 }]',
    'each (print (.name ++ ": " ++ show .moons)) planets',
    'map (show .moons) planets',
    'map { it with +years = pow .au 1.5 } planets |> map .years'
  ]);
  assert.match(nested, /Mars: 2\nJupiter: 95/);
  assert.match(show, /\["2", "95"\]/);
  assert.match(upd, /1\.87398/);
});

test('handlers that keep state: handler (s = ...) and resume v with s = ...; the order of handlers decides', async () => {
  const [, counter, run, outer, inner, traced] = await results([
    'effect Fail = Fail : Str -> a\neffect State = Get : Unit -> Num | Put : Num -> Unit\norNone := handler\n  | return x -> Some x\n  | Fail msg -> None\ntick _ := Put (Get () + 1)',
    'counter start := handler (s = start)\n  | return x -> { value = x, final = s }\n  | Get _ -> resume s\n  | Put n -> resume () with s = n',
    'counter 10 (\\-> tick (); tick (); Get () * 100)',
    'orNone (\\-> counter 0 (\\-> tick (); Fail "stop"))',
    'counter 0 (\\-> orNone (\\-> tick (); Fail "stop"))',
    'effect Log = Note : Str -> Unit\ntraced := handler (log = [])\n  | return x -> { value = x, log = log }\n  | Note m -> resume () with log = append log [m]\ntraced (\\-> Note "a"; Note "b"; 42)'
  ]);
  assert.match(counter, /counter : Num -> \(\\-> <State \| e> a\) -> <e> \{ final : Num, value : a \}/);
  assert.match(run, /\{ value = 1200, final = 12 \}/);
  assert.match(outer, /\[text\] None/); // the failure discards the state with the counter
  assert.match(inner, /\{ value = None, final = 1 \}/); // the counter outside keeps the tick
  assert.match(traced, /\{ value = 42, log = \["a", "b"\] \}/);
});

test('general handlers: resume more than once, or with work after it; replays print nothing twice', async () => {
  const [, all, gen, noisy, shared, prob] = await results([
    'effect Choose = Flip : Unit -> Bool\neffect Yield = Yield : Num -> Unit\neffect State = Get : Unit -> Num | Put : Num -> Unit\nallResults := handler\n  | return x -> [x]\n  | Flip _ -> append (resume true) (resume false)\ncounter start := handler (s = start)\n  | return x -> { value = x, final = s }\n  | Get _ -> resume s\n  | Put n -> resume () with s = n',
    'allResults (\\-> { a = Flip (), b = Flip () })',
    'collect := handler\n  | return _ -> []\n  | Yield x -> append [x] (resume ())\ncountdown n := if n == 0 then () else (Yield n; countdown (n - 1))\ncollect (\\-> countdown 500)',
    'allResults (\\-> print "choosing"; let x = Flip () in print ("got " ++ show x); x)',
    'counter 0 (\\-> allResults (\\-> let b = Flip () in Put (Get () + 1); Get ()))',
    'effect Coin = Coin : Num -> Bool\nenumerate := handler\n  | return x -> [{ p = 1, value = x }]\n  | Coin q -> append (map (\\r -> { r with p = q * r.p }) (resume true)) (map (\\r -> { r with p = (1 - q) * r.p }) (resume false))\nenumerate (\\-> Coin 0.25 && Coin 0.5)'
  ]);
  assert.match(
    all,
    /\[\{ a = true, b = true \}, \{ a = true, b = false \}, \{ a = false, b = true \}, \{ a = false, b = false \}\]/
  );
  assert.match(gen, /\[500, 499, 498/);
  assert.equal(noisy.match(/choosing/g).length, 1);
  assert.match(noisy, /got true\ngot false/);
  assert.match(shared, /\{ value = \[1, 2\], final = 2 \}/); // the state outside is shared by both branches, in order
  assert.match(prob, /p = 0\.125, value = true/);
});

test('effects are declared like types: effect State = Get : Num | Put : Num -> Unit', async () => {
  const [decl, braces, old, lower, two, clause] = await results([
    'effect Fail = Fail : Str -> a\neffect World = Gravity : Num where it > 0\neffect State =\n  | Get : Num\n  | Put : Num -> Unit',
    'effect Fail { Fail : Str -> a }',
    'fail := effect Fail : Str -> a',
    'effect Oops = oops : Str -> a',
    'h := handler\n  | Get -> resume 1\nh Get',
    'k := handler | fail m -> 0'
  ]);
  assert.match(
    decl,
    /Fail : Str -> <Fail> a\nGravity : <World> Num where it > 0\nGet : <State> Num\nPut : Num -> <State> Unit/
  );
  assert.match(braces, /ERROR an effect lists its operations like a type lists its constructors: effect Fail = Op/);
  assert.match(old, /ERROR effects are declared like types now, with capitalized operations: effect Fail = Fail : …/);
  assert.match(lower, /ERROR an operation is capitalized, like a constructor: effect Oops = Oops/);
  assert.match(two, /ERROR handler for State is missing operation 'Put'/);
  assert.match(clause, /ERROR an operation is capitalized, like a constructor: \| Fail/);
});

test('an answer given with resume must keep the promise of the operation', async () => {
  const [, unchecked, signed, wrong] = await results([
    'effect World = Gravity : Num where it > 0\nfall h := 2 * h / Gravity',
    'planet g := handler\n  | Gravity -> resume g\nplanet (-3) (\\-> fall 10)',
    'planet2 : (g : Num where it > 0) -> (\\-> <World | e> a) -> <e> a\nplanet2 g := handler\n  | Gravity -> resume g\nplanet2 9.81 (\\-> fall 10)',
    'planet2 (-3) (\\-> fall 10)'
  ]);
  assert.match(unchecked, /ERROR check failed: Gravity > 0 \(the answer for 'Gravity'/);
  assert.match(signed, /planet2 : \(g : Num where it > 0\) -> \(\\-> <World \| e> a\) -> <e> a/);
  assert.match(signed, /\[text\] 2\.03/);
  assert.match(wrong, /ERROR -3 > 0 is never true here \(argument 1 of 'planet2'\)/);
});

test('types are hidden by default; a definition or expression ending in ? shows its own', async () => {
  const [plain, asked, expr, quoted] = (
    await run(await newSession(), ['xs := [1, 2, 3]', 'ys := map (\\x -> x * 2) xs ?', 'sum ys ?', 's := "is it?"'])
  ).map(({ out }) => out.join('\n'));
  assert.equal(plain, '');
  assert.match(asked, /^ys : List Num$/);
  assert.match(expr, /sum ys : Num\n\[text\] 12/);
  assert.equal(quoted, '');
});

test('grids: dimensions by name in the type; reduce, select, pick, combine broadcast by name', async () => {
  const [made, red, wrong, bc, bc2, picked, sel, units, table] = await results([
    't := gridOf { time = [1, 2, 3], lat = [10, 20], lon = [100, 110] } (\\c -> c.lat + c.lon / 100 + c.time * 1000)',
    'clim := reduce .time mean t\nvalues clim',
    'reduce .depth mean t',
    'combine (-) t clim',
    'values (pick .time 1 (combine (-) clim t))',
    'pick .time 2 t',
    'coords .lat (select .lat (\\l -> l > 15) t)',
    'combine (+) (mapGrid (\\v -> v * kelvin) t) t',
    'fromTable { year = .y, site = .s } .v [{ y = 2000, s = 1, v = 5 }, { y = 2001, s = 1, v = 7 }]'
  ]);
  assert.match(made, /t : Grid \{ lat : Num, lon : Num, time : Num \} Num/);
  assert.match(red, /clim : Grid \{ lat : Num, lon : Num \} Num\n\[text\] \[2011, 2011\.1, 2021, 2021\.1\]/);
  assert.match(wrong, /ERROR the grid has no dimension 'depth': it has lat, lon, time/);
  assert.match(bc, /Grid time 3 × lat 2 × lon 2: 12 values, from -1000 to 1000/);
  assert.match(bc2, /\[1000, 1000, 1000, 1000\]/); // clim - t at time 1: the order of the grids does not matter for matching
  assert.match(picked, /Grid lat 2 × lon 2: 4 values/);
  assert.match(sel, /\[20\]/);
  assert.match(units, /ERROR '\*': the units 1 \(no units\) and K differ/);
  assert.match(table, /Grid year 2 × site 1: 2 values, from 5 to 7/);
});

test('Zarr: write, then read lazily (only the chunks a selection touches); units survive', async () => {
  const [, wrote, opened, loaded, early] = await results([
    'k := gridOf { time = [1, 2, 3], lat = [10, 20] } (\\c -> (c.lat + c.time) * kelvin)',
    'writeZarr "test-k.zarr" { k = k }',
    'back <- readZarr "test-k.zarr"',
    'one <- load (pick .time 2 back.k)\nvalues one',
    'mapGrid (\\v -> v) back.k'
  ]);
  assert.match(wrote, /wrote test-k\.zarr: k \(time 3 × lat 2\); \d+ chunks/);
  assert.match(opened, /back : \{ k : Stored \{ lat : Num, time : Num \} Num<K> \}/);
  assert.match(loaded, /read 1 of 3 chunks of 'k'/);
  assert.match(loaded, /one : Grid \{ lat : Num \} Num<K>/);
  assert.match(loaded, /\[12, 22\]/);
  assert.match(early, /ERROR .*this grid is still in its file/);
});

test('a record becomes a row function only where the parameter is a function', async () => {
  const [, kept] = await results([
    'rs := [{ x = 1 }, { x = 2 }]\ntotal g := sum (map g rs)',
    'Some { s = total (.x * 2) }'
  ]);
  assert.match(kept, /Some \{ s = 6 \}/);
});

test('tap a token to see its type: names, locals, fields, accessors, numbers, text, operators, imports', async () => {
  const s = await newSession();
  const o = { log() {}, display() {} };
  await s.execute('import stats (mean)', o);
  const code =
    'planets := [{ name = "Earth", moons = 1 }]\nnames := map (\\p -> p.name) planets\navg := mean (map .moons planets)';
  await s.execute(code, o);
  const at = (needle, k = 1) => s.inspectAt(code, code.indexOf(needle) + k);
  assert.match(at('planets :='), /^planets : List \{ moons : Num, name : Str \}/);
  assert.match(at('name ='), /^name : Str {2}\(a field\)/);
  assert.match(at('"Earth"'), /^"Earth" : Str/);
  assert.match(at('1 }', 0), /^1 : Num/);
  assert.match(at('p ->', 0), /^p : \{ moons : Num, name : Str \}/);
  assert.match(at('.name'), /^\.name : Str/);
  assert.match(at('map (\\'), /^map : .*\n {2}here: \(\{ moons : Num, name : Str \} -> Str\)/);
  assert.match(at('.moons'), /^\.moons : Num/);
  assert.match(at('mean ('), /^mean : \(xs : List Num where length xs > 0\) -> Num/);
  assert.match(s.inspectAt('import stats (median)', 8), /^stats : module, summary statistics/);
  assert.match(s.inspectAt('import stats (median)', 16), /^stats\.median : /);
  assert.match(s.inspectAt('x := "a" ++ "b"', 10), /^\+\+ : a -> a -> a where a is Combine/);
  assert.match(s.inspectAt('y := if true then 1 else 2', 6), /^if: /);
});

test('imports say nothing, unless asked with ?', async () => {
  const [quiet, asked] = (await run(await newSession(), ['import stats (mean)', 'import stats (sd) ?'])).map(
    ({ out }) => out.join('\n')
  );
  assert.equal(quiet, '');
  assert.match(
    asked,
    /^stats: summary statistics\n {2}sd : \(xs : List Num where length xs > 1\) -> Num where it >= 0/
  );
});

test('with %types on, imports show their names and types too', async () => {
  const [, typed] = (await run(await newSession(), ['%types on', 'import stats (mean)'])).map(({ out }) =>
    out.join('\n')
  );
  assert.match(typed, /^stats: summary statistics\n {2}mean : \(xs : List Num where length xs > 0\) -> Num/);
});

test('inferred facts: what a function needs goes into its type, with the formula it computes', async () => {
  const [ratio, use, bad, path, stated, top, sig, rec, pred] = await results([
    'ratio a b := a / b ?',
    '%proofs\nh x := ratio 1 (x - 2) ?\nh 5',
    'ratio 1 0',
    'g x := if x > 0 then 1 / (x - 1) else 0 ?',
    '%proofs\nf xs := 10 / ((length xs : Num where it > 1) - 1) ?',
    'n := (length [] : Num where it > 1)',
    '%proofs\nr : Num -> Num -> Num\nr a b := a / b',
    'down n := if n == 0 then 0 else 1 / n + down (n - 2) ?',
    'positive x := x > 0 ?\nk x := if positive x then 1 / x else 0 ?'
  ]);
  assert.match(ratio, /ratio : \(a : Num\) -> \(b : Num where it != 0\) -> Num where it == a \/ b/);
  assert.match(use, /h : \(x : Num where it != 2\) -> Num where it == ratio 1 \(x - 2\)/);
  assert.match(use, /→ x - 2 != 0[\s\S]*the type of 'h' asks for it[\s\S]*✓ 5 != 2/);
  assert.match(bad, /ERROR 0 != 0 is never true here/);
  assert.match(path, /g : \(Num where it > 0 implies it != 1\) -> Num/);
  assert.match(stated, /f : \(xs : List a where length it > 1\) -> Num where it == 10 \/ \(length xs - 1\)/);
  assert.match(stated, /✓ … - 1 != 0[\s\S]*using the fact stated on line 2/); // line 2 of the cell (line 1 is %proofs)
  assert.match(top, /ERROR length \[\] > 1 is never true here \(a stated fact\): this would always fail/);
  assert.match(sig, /✗ b != 0[\s\S]*the signature could ask for it: b != 0/);
  assert.match(rec, /down : Num -> Num$/m); // recursive: checked inside, nothing lifted
  assert.match(pred, /positive : \(x : Num\) -> Bool where it == \(x > 0\)\nk : Num -> Num$/m);
});

test('short functions with it, () as a pattern, and handlers that delay their argument', async () => {
  const [its, unit, delay] = await results([
    'map (it * 2) [1, 2, 3]\nfilter (it > 1) [1, 2, 3]',
    'g := \\() -> 1 + 2 ?\ng ()\nf () := 7\nf ()',
    'effect World = Gravity : Num where it > 0\nearth := handler\n  | Gravity -> resume 9.81\njob := \\-> Gravity + 1\nrun j := earth j ?\n[earth (Gravity * 2), earth job, run job, earth (\\-> Gravity)]'
  ]);
  assert.match(its, /\[2, 4, 6\][\s\S]*\[2, 3\]/);
  assert.match(unit, /g : \\-> Num\n\[text\] 3\nf : \\-> Num\n\[text\] 7/);
  assert.match(delay, /run : \(\\-> <World \| e> a\) -> <e> a/); // a parameter passed on is not delayed twice
  assert.match(delay, /\[19\.62, 10\.81, 10\.81, 9\.81\]/);
});

test('bayes: one model, five inference methods; results agree with exact answers', async () => {
  const s = await newSession();
  const r = (
    await run(s, [
      'import bayes (*)',
      'twoCoins := \\->\n  let a = flip 0.5 in\n  let b = flip 0.5 in\n  condition (a || b);\n  a && b ?',
      '[probability (it) (enumerate twoCoins), probability (it) (rejection 2000 twoCoins), probability (it) (importance 2000 twoCoins), probability (it) (mh 3000 twoCoins), probability (it) (smc 2000 twoCoins)]',
      'chance : Unit -> <Sample> Num where it >= 0 && it <= 1\nchance () := Sample (uniform 0 1)\nbias heads := let p = chance () in observe (binomial 10 p) heads; p\n[expect (it) (mh 4000 (bias 7)), evidence 2000 (bias 7)]',
      'enumerate (Sample (normal 0 1))'
    ])
  ).map(({ r, out }) => (r.status === 'ok' ? out.join('\n') : `ERROR ${r.evalue}`));
  assert.match(r[1], /twoCoins : \\-> <Sample, Factor> Bool/);
  const ps = JSON.parse(r[2].match(/\[[^\]]*\]$/)[0]);
  assert.equal(ps[0].toFixed(6), '0.333333');
  for (const p of ps) assert.ok(Math.abs(p - 1 / 3) < 0.05, `estimate ${p} far from 1/3`);
  const [m, ev] = JSON.parse(r[3].match(/\[[^\]]*\]$/)[0]);
  assert.ok(Math.abs(m - 8 / 12) < 0.02, `posterior mean ${m}`); // beta 8 4
  assert.ok(Math.abs(ev - Math.log(1 / 11)) < 0.1, `log evidence ${ev}`);
  assert.match(r[4], /ERROR enumerate needs choices with finitely many outcomes, and normal 0 1 has infinitely many/);
});

test('a match that misses a case says which, before it runs', async () => {
  const [shape, list, nested, lits, full] = await results([
    'type Shape = Circle Num | Rect Num Num | Tri Num\narea s := match s with\n  | Circle r -> 3 * r * r\n  | Rect w h -> w * h',
    'f xs := match xs with\n  | [x, ..rest] -> x',
    'h o := match o with\n  | Some (Circle r) -> r\n  | None -> 0',
    'n x := match x with\n  | 0 -> 1\n  | 1 -> 2',
    'g xs := match xs with\n  | [] -> 0\n  | [x] -> x\n  | [x, y, ..r] -> y'
  ]);
  assert.match(shape, /note: this match has no case for Tri _ \(line 2\)/);
  assert.match(list, /no case for \[\]/);
  assert.match(nested, /no case for Some \(Rect _ _\)/);
  assert.match(lits, /no case for values other than 0, 1/);
  assert.doesNotMatch(full, /no case/);
});

test('a definition run again with the same code and inputs keeps its value', async () => {
  const s = await newSession();
  s.keptNoteMs = 0; // announce every kept value: how long the first run takes depends on the machine
  const slow = [
    'slow := sum (range 0 6000000 |> map (it * 2) |> filter (it > 3) |> map (it / 2))',
    'n := 1',
    'twice := slow * 2 + n'
  ];
  await run(s, slow);
  const again = (await run(s, slow)).map(({ out }) => out.join('\n'));
  assert.match(again[0], /slow: kept from the last run \(it took [\d.]+ s, and nothing it uses has changed\)/);
  await run(s, ['n := 2']); // a changed input: what uses it computes again
  const r = (await run(s, ['twice'])).map(({ out }) => out.join('\n'));
  assert.match(r[0], /35999993999999/);
});

test('lazy sequences, exact derivatives with units, and %why', async () => {
  const [seqs, d, units, fit, , why] = await results([
    'import lazy (*)\n[iterate (\\x -> (x + 2 / x) / 2) 1 |> settle 0.000000000001, firstWhere (\\n -> n * n > 50) naturals]\nnaturals |> mapSeq (\\k -> k * k) |> scanSeq (+) 0 |> prefix 5',
    'import calculus (*)\n[derivative (\\x -> x ^ 3) 2, derivative (derivative (\\x -> x ^ 3)) 2, derivative (\\x -> max x (2 * x) + abs x + sqrt x) 4]',
    'import units (meter, second)\nh t := 100 * meter - 4.9 * meter / (second * second) * t * t\nv t := derivative h t ?\nv (2 * second)',
    'rosen p := match p with | [x, y] -> (1 - x) ^ 2 + 100 * (y - x * x) ^ 2 | _ -> 0\nminimize rosen [-1.2, 1]\ngradient rosen [1, 1]',
    'base := 3\nsquared := base * base',
    '%why squared'
  ]);
  assert.match(seqs, /\[1\.41421, 8\][\s\S]*\[0, 0, 1, 5, 14\]/);
  assert.match(d, /\[12, 12, 3\.25\]/);
  assert.match(units, /v : Num<s> -> Num<m\/s>[\s\S]*-19\.6/);
  assert.match(fit, /\[1, 1\][\s\S]*\[0, 0\]/);
  assert.match(why, /squared = 9\n {2}:= base \* base\n {2}base = 3\n {4}:= 3/);
});

test('bayes: hmc and resample-move smc agree with the exact posterior', async () => {
  const [r] = await results([
    'import bayes (*)\nbias heads := let p = Sample (beta 1 1) in observe (binomial 10 p) heads; p\n[expect (it) (hmc 1000 (bias 7)), expect (it) (rmsmc 300 2 (bias 7))]'
  ]);
  const [h, s] = JSON.parse(r.match(/\[[^\]]*\]$/)[0]);
  assert.ok(Math.abs(h - 8 / 12) < 0.02, `hmc ${h}`);
  assert.ok(Math.abs(s - 8 / 12) < 0.03, `rmsmc ${s}`);
});

test('light type classes: Additive and Ordered', async () => {
  const [vecs, ord, fn, bad1, bad2] = await results([
    'import linalg (vec)\n[sum [vec [1, 2], vec [3, 4]], vec [1, 2] + vec [10, 20]]',
    '[maximum ["pear", "apple"], withDefault "" (head (sortBy (it) ["pear", "apple"]))]',
    'bigger a b := if a > b then a else b ?\ntotal xs := sum xs ?',
    'bad := [1, 2] < [3]',
    '"a" + "b"'
  ]);
  assert.match(vecs, /\[\[4, 6\], \[11, 22\]\]/);
  assert.match(ord, /\["pear", "apple"\]/);
  assert.match(fn, /bigger : a -> a -> a where a is Ordered\ntotal : List a -> a where a is Additive/);
  assert.match(bad1, /ERROR '<' compares numbers or text, not List Num/);
  assert.match(bad2, /ERROR '\+' adds numbers, .*not Str \(to join text, write \+\+\)/);
});

test('gradients go through mulSparse and outer; sparse entries and solveCG refuse them instead of losing them', async () => {
  const [a, b, c] = await results([
    'import calculus (gradient, derivative)\nimport linalg (*)\nm := sparse 2 [{ row = 0, col = 0, value = 2 }, { row = 0, col = 1, value = 3 }, { row = 1, col = 1, value = 5 }]\n' +
      'f [x, y] := vlist (mulSparse m (vec [x * x, y])) |> sum\n[gradient f [1, 1], [derivative (\\x -> f [x, 1]) 1], gradient (\\[x, y] -> entry 0 0 (outer (vec [x, 1]) (vec [y, 2]))) [3, 4]]',
    'gradient (\\[x] -> vlist (mulSparse (sparse 1 [{ row = 0, col = 0, value = x }]) (vec [1])) |> sum) [2]',
    'gradient (\\[x] -> vlist (solveCG (sparse 1 [{ row = 0, col = 0, value = 2 }]) (vec [x])) |> sum) [2]'
  ]);
  assert.match(a, /\[\[4, 8\], \[4\], \[4, 3\]\]/);
  assert.match(b, /ERROR .*cannot go through the entries of a sparse matrix/);
  assert.match(c, /ERROR .*cannot go through solveCG/);
});

test('editor support: problems as you type, %why with the steps, reverse-mode gradients', async () => {
  const s = await newSession();
  await run(s, ['import calculus (*)', 'type Shape = Circle Num | Rect Num Num', 'x := 3', 'y := x * 2 + 1']);
  const d = s.diagnose('y := x + "a"\nf s := match s with\n  | Circle r -> r\ng := (1 +');
  assert.deepEqual(
    d.map(p => [p.line, p.severity]),
    [
      [1, 'error'],
      [2, 'warning'],
      [4, 'error']
    ]
  );
  assert.equal(s.definingCell('x'), undefined); // cells sent with ids only (no %cells here)
  const r = (
    await run(s, [
      '%why y',
      'gradient (\\v -> match v with | [a, b] -> (1 - a) ^ 2 + 100 * (b - a * a) ^ 2 | _ -> 0) [0.5, 2]'
    ])
  ).map(({ out }) => out.join('\n'));
  assert.match(r[0], /y = 7\n {2}:= x \* 2 \+ 1\n {5}x \* 2 = 6/);
  assert.match(r[1], /\[-351, 350\]/); // d/da = -2(1-a) - 400a(b-a²) = -1 - 350; d/db = 200(b-a²) = 350
});

test('the language service answers LSP messages: sync, diagnostics, hover, definition, completion', async () => {
  const { LanguageService } = await import('../lib/lsp.js');
  const s = await newSession();
  const o = { log: () => {}, display: () => {} };
  await s.execute('x := 3\ntype Shape = Circle Num | Rect Num Num', o, { cellId: 'a' });
  const lsp = new LanguageService(s);
  assert.ok(lsp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize' }).capabilities.hoverProvider);
  const uri = 'cell:b',
    text = 'y := x + "a"\nz := x * 2';
  lsp.handle({
    jsonrpc: '2.0',
    method: 'textDocument/didOpen',
    params: { textDocument: { uri, languageId: 'quiri', version: 1, text } }
  });
  const diag = lsp.handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'textDocument/diagnostic',
    params: { textDocument: { uri } }
  });
  assert.equal(diag.kind, 'full');
  assert.deepEqual(
    diag.items.map(d => [d.range.start.line, d.severity, d.source]),
    [[0, 1, 'quiri']]
  );
  const hover = lsp.handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'textDocument/hover',
    params: { textDocument: { uri }, position: { line: 1, character: 5 } }
  });
  assert.match(hover.contents.value, /^x : Num/);
  const def = lsp.handle({
    jsonrpc: '2.0',
    id: 4,
    method: 'textDocument/definition',
    params: { textDocument: { uri }, position: { line: 1, character: 5 } }
  });
  assert.deepEqual(def, { uri: 'cell:a', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } } });
  lsp.handle({
    jsonrpc: '2.0',
    method: 'textDocument/didChange',
    params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: 'w := Cir' }] }
  });
  const comp = lsp.handle({
    jsonrpc: '2.0',
    id: 5,
    method: 'textDocument/completion',
    params: { textDocument: { uri }, position: { line: 0, character: 8 } }
  });
  assert.deepEqual(
    comp.items.map(i => [i.label, i.kind, i.textEdit.range.start.character]),
    [['Circle', 4, 5]]
  );
});

test('records as data frames: summarise, tally, innerJoin, describe', async () => {
  const [sum, joined, clash, typo, desc] = await results([
    'import tables (*)\nrows := [{ s = "a", x = 1 }, { s = "b", x = 4 }, { s = "a", x = 3 }]\nby := summarise .s (\\g -> { n = length g, top = maximum (map .x g) }) rows ?\nby',
    'names := [{ s = "a", long = "alpha" }, { s = "b", long = "beta" }]\ninnerJoin .s (tally .s rows) names ?',
    'innerJoin .s rows rows',
    'tally .ss rows',
    'map .column (describe rows)'
  ]);
  assert.match(sum, /by : List \{ n : Num, s : Str, top : Num \}/);
  assert.match(sum, /\{ s = "a", n = 2, top = 3 \}, \{ s = "b", n = 1, top = 4 \}/);
  assert.match(joined, /: List \{ long : Str, n : Num, s : Str \}/);
  assert.match(joined, /\{ s = "a", n = 2, long = "alpha" \}/);
  assert.match(clash, /ERROR innerJoin: both tables have a column 'x'/);
  assert.match(typo, /ERROR record has no field 'ss' \(did you mean 's'\?\)/);
  assert.match(desc, /\["x"\]/);
});

test('literate output: values for {{ expr }} in markdown', async () => {
  const { LanguageService } = await import('../lib/lsp.js');
  const s = await newSession();
  const o = { log: () => {}, display: () => {} };
  await s.execute('xs := [1, 2, 3, 4]\nname := "penguins"\neffect Ask = Ask : Num', o, { cellId: 'a' });
  const lsp = new LanguageService(s);
  const r = lsp.handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'quiri/evaluate',
    params: { expressions: ['sum xs / length xs', 'name', 'later + 1', 'Ask + 1', 'y := 2', 'xs + "a"'] }
  });
  assert.deepEqual(r[0], { text: '2.5' });
  assert.deepEqual(r[1], { text: 'penguins' });
  assert.match(r[2].error, /unknown name 'later'.*run the cell/);
  assert.match(r[3].error, /has effects/);
  assert.match(r[4].error, /only an expression/);
  assert.ok(r[5].error);
  // nothing leaks into the session
  const again = lsp.handle({ jsonrpc: '2.0', id: 2, method: 'quiri/evaluate', params: { expressions: ['length xs'] } });
  assert.deepEqual(again, [{ text: '4' }]);
});

test('instances read type first (Figure is Shape =); the old order says how to write it', async () => {
  const [a, b] = await results([
    'class Named a =\n  nameOf : a -> Str\ntype Cat = Cat Str\nCat is Named =\n  nameOf (Cat n) := n\nnameOf (Cat "Tom")',
    'instance Named Cat =\n  nameOf (Cat n) := n'
  ]);
  assert.match(a, /Tom/);
  assert.match(b, /ERROR write the type first: Cat is Named =/);
});

test('classes: declared with laws, instances checked against them, found from types or values', async () => {
  const [decl, inst, use, poly, notIn, bad, money, sums, recs, scaled, pow] = await results([
    'type Figure = Circle Num | Rect Num Num\nclass Shape a =\n  area : a -> Num\n  label : a -> Str\n  law positive x : area x >= 0',
    'Figure is Shape =\n  area f := match f with | Circle r -> 3 * r ^ 2 | Rect w h -> abs (w * h)\n  label f := match f with | Circle r -> "circle" | Rect w h -> "rectangle"',
    'map area [Circle 1, Rect 2 3]',
    'describe s := label s ++ ": " ++ show (area s)\ndescribe (Rect 2 3)',
    'area 3',
    'type Bad = Bad Num\nBad is Shape =\n  area (Bad x) := x\n  label b := "bad"',
    'type Money = Money Num\nMoney is Additive =\n  add (Money a) (Money b) := Money (a + b)\n  negate (Money a) := Money (0 - a)',
    'sum [Money 1, Money 2] - Money 0.5',
    '{ x = 1, y = 2 } + { x = 3, y = 4 }',
    'import linalg (vec, norm)\nv := vec [3, 4]\n[2 * v, v / 2]',
    '2 ** 3'
  ]);
  assert.match(decl, /area : a -> Num where a is Shape\nlabel : a -> Str where a is Shape/);
  assert.match(inst, /Figure is Shape: the laws of Shape\nlaw positive/);
  assert.match(use, /\[3, 6\]/);
  assert.match(poly, /rectangle: 6/);
  assert.match(
    notIn,
    /ERROR argument of 'area': Num is not in class Shape \(its members: Figure; add one with Num is Shape = …\)/
  );
  assert.match(
    bad,
    /ERROR Bad is Shape, but it breaks the law 'positive' of Shape: it fails for x = Bad -1: it is false/
  );
  assert.match(money, /law commutes\n.*held for 300 random values\n[\s\S]*law negateTwice/);
  assert.match(sums, /Money 2.5/);
  assert.match(recs, /\{ x = 4, y = 6 \}/);
  assert.match(scaled, /\[\[6, 8\], \[1.5, 2\]\]/);
  assert.match(pow, /ERROR for a power write \^, as in maths: x \^ 2 \(not \*\*\)/);
});

test('+ and * on operands not known yet: decided by the types the item ends with', async () => {
  const [mom, pairs, plain] = await results([
    'momentum : { mass : Num, vel : Vec n Num | r } -> Vec n Num\nmomentum { mass, vel } := mass * vel\nmomentum { mass = 2, vel = vec [3, 4] }',
    'evs := [{ a = { e = 1, px = 2 }, b = { e = 3, px = 4 } }]\nmap (.a + .b) evs',
    'f x y := x * y + 1 ?'
  ]);
  assert.match(mom, /\[6, 8\]/);
  assert.match(pairs, /\{ e = 4, px = 6 \}/);
  assert.match(plain, /f : \(x : Num\) -> \(y : Num\) -> Num where it == x \* y \+ 1/);
});

test('a section like (2 ^) points to the short function (2 ^ it)', async () => {
  const [right, left, ok] = await results(['map (2 ^) [1, 2]', 'map (+ 1) [1, 2]', 'map (2 ^ it) [1, 2]']);
  assert.match(
    right,
    /ERROR an operator needs a value on each side; for a function of the missing one write it: \(… \^ it\)/
  );
  assert.match(left, /\(it \+ …\), as in map \(it \+ 1\) xs/);
  assert.match(ok, /\[2, 4\]/);
});

test('norm and dot follow their argument: numbers, vectors, records of one unit; abs stays with numbers', async () => {
  const [num, rec, d, mixed, absV, gen] = await results([
    'import units (meter, second)\nnorm (0 - 3 * meter) ?',
    'p := { x = 3 * meter, y = 4 * meter }\nnorm p ?',
    'dot p p ?',
    'norm { x = 1 * meter, t = 2 * second }',
    'abs (vec [3, -4])',
    'f x := norm x ?'
  ]);
  assert.match(num, /norm \(0 - 3 \* meter\) : Num<m>\n\[text\] 3/);
  assert.match(rec, /norm p : Num<m>\n\[text\] 5/);
  assert.match(d, /dot p p : Num<m\^2>\n\[text\] 25/);
  assert.match(
    mixed,
    /ERROR argument of 'norm': \{ t : Num<s>, x : Num<m> \} has no single unit: its fields 't' and 'x' have different units/
  );
  assert.match(
    absV,
    /ERROR abs takes a number: for the length write norm v; for each element without its sign, vmap abs v/
  );
  assert.match(gen, /f : \(x : a\) -> Num<units a>.*a is Normed/);
});

test('a field of a list of records is its column', async () => {
  const [col, nested, inFn, typo] = await results([
    'ps := [{ name = "a", m = 1, ev = { e = 2 } }, { name = "b", m = 3, ev = { e = 4 } }]\nps.m ?',
    'ps.ev.e',
    'tot t := sum t.rows.m\ntot { rows = 5 }',
    'ps.nmae'
  ]);
  assert.match(col, /ps.m : List Num\n\[text\] \[1, 3\]/);
  assert.match(nested, /\[2, 4\]/);
  assert.match(inFn, /ERROR/); // in a function on its own, t.rows is read as a record
  assert.match(typo, /record has no field 'nmae' \(did you mean 'name'\?\)/);
});

test('units a: a class method keeps the units of the type it is used at (Normed)', async () => {
  const [ty, own, use, poly] = await results([
    '%type norm',
    'import units (kilogram)\ntype Money = Money Num<kg>\nMoney is Normed =\n  norm (Money a) := abs a',
    'norm (Money (-3 * kilogram)) ?',
    'twice x := 2 * norm x ?\ntwice (vec [3 * kilogram, 4 * kilogram]) ?'
  ]);
  assert.match(ty, /norm : \(x : a\) -> Num<units a> where it >= 0, a is Normed/);
  assert.match(own, /law nonNegative\n {4}proved/);
  assert.match(use, /norm \(Money \(-3 \* kilogram\)\) : Num<kg>\n\[text\] 3/);
  assert.match(poly, /twice : \(x : a\) -> Num<units a>.*a is Normed[\s\S]*: Num<kg>\n\[text\] 10/);
});

test('? and ?? : a type trace or a spy, at the end or after any step; loads show nothing unless asked', async () => {
  const [load, loadSpy, pipe, inside, many] = await results([
    'import frames (readCsv)\nh <- readCsv "hydrogen.csv"',
    'h2 <- readCsv "hydrogen.csv" ??',
    'xs := [1, 2, 3, 4] |> filter (it > 1) ? |> map (it * 2) ?? |> sum',
    'f x := (x + 1 ?) * 2',
    'map (it * 2 ??) [1, 2, 3, 4, 5]'
  ]);
  assert.doesNotMatch(load, /wavelength_A = /);
  assert.match(
    loadSpy,
    /h2 : List \{ intensity : Num, lower : Num, medium : Str, upper : Num, wavelength_A : Num \}\n\[text\/html\] \[\{ lower = 1/
  );
  assert.match(
    pipe,
    /\[1, 2, 3, 4\] \|> filter \(it > 1\) : List Num\n\[1, 2, 3, 4\] \|> filter \(it > 1\) \|> map \(it \* 2\) : List Num =\n\[text\] \[4, 6, 8\]/
  );
  assert.match(inside, /x \+ 1 : Num/);
  assert.match(many, /it \* 2: 5 values passed; the first 3 are shown/);
});

test('a file module: its definitions are seen only under its name; the notebook keeps its own', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'quiri-mod-'));
  writeFileSync(
    join(dir, 'geo.qi'),
    'helper x := x + 1\nscale := 10\nmake x := helper x * scale\nsafe : (x : Num where it != 0) -> Num\nsafe x := 1 / x\n'
  );
  const s = await newSession(dir);
  const out = [];
  const o = { log: t => out.push(String(t)), display: d => out.push(d['text/plain']) };
  const go = async code => {
    out.length = 0;
    const r = await s.execute(code, o);
    return r.status === 'ok' ? out.join('') : r.traceback.join(' ');
  };
  assert.doesNotMatch(await go('scale := 3\nimport geo'), /Error/);
  assert.match(await go('geo.make 1'), /20/); // the module's helper and its own scale
  assert.match(await go('scale'), /^3/); // the notebook's scale is still its own
  assert.match(await go('helper 1'), /unknown name 'helper'/);
  assert.match(await go('make 1'), /unknown name 'make'/);
  assert.match(await go('geo.safe 0'), /never true/); // the refinement of a module's function still holds
});

test("a file module's types and constructors are qualified: geo.Box in code, patterns and signatures", async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'quiri-mod-'));
  writeFileSync(
    join(dir, 'geo.qi'),
    'type Shape = Dot | Sq Num\nmake x := Sq (x + 1)\narea s := match s with\n  | Dot -> 0\n  | Sq a -> a * a\n'
  );
  const s = await newSession(dir);
  const out = [];
  const o = { log: t => out.push(String(t)), display: d => out.push(d['text/plain']) };
  const go = async code => {
    out.length = 0;
    const r = await s.execute(code, o);
    return r.status === 'ok' ? out.join('') : r.traceback.join(' ');
  };
  await go('import geo');
  assert.match(await go('geo.area (geo.make 2)'), /9/);
  assert.match(await go('geo.Sq 4'), /geo\.Sq 4/);
  assert.match(
    await go('side : geo.Shape -> Num\nside s := match s with\n  | geo.Sq a -> a\n  | geo.Dot -> 0\nside (geo.Sq 5)'),
    /5/
  );
  assert.match(await go('Dot'), /unknown constructor 'Dot'/);
  assert.match(await go('type Shape = Dot\nDot'), /^Dot/); // the notebook's own Shape is another type
  assert.match(await go('geo.area Dot'), /TypeError/);
});

/** a session over a folder holding the given module files; go(code) runs a cell and gives its output or error */
async function withFiles(files) {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'quiri-mod-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const s = await newSession(dir);
  const out = [];
  const o = { log: t => out.push(String(t)), display: d => out.push(d['text/plain']) };
  return async code => {
    out.length = 0;
    const r = await s.execute(code, o);
    return r.status === 'ok' ? out.join('') : r.traceback.join(' ');
  };
}

const SORTED = `module sorted (Sorted, fromList, merge, toList)

type Sorted a = Sorted (List a)

fromList : List Num -> Sorted Num
fromList xs := Sorted (sortBy (\\x -> x) xs)

merge : Sorted Num -> Sorted Num -> Sorted Num
merge (Sorted xs) (Sorted ys) := Sorted (sortBy (\\x -> x) (append xs ys))

toList : Sorted a -> List a
toList (Sorted xs) := xs

helper x := x
`;

test('a module line: only what it lists is seen outside; an abstract type is made and taken apart by its functions', async () => {
  const go = await withFiles({ 'sorted.qi': SORTED });
  assert.match(
    await go('import sorted ?'),
    /module sorted \(Sorted, fromList, merge, toList\)\n {2}sorted\.fromList : List Num -> sorted.Sorted Num/
  );
  assert.match(await go('sorted.toList (sorted.merge (sorted.fromList [3, 1]) (sorted.fromList [2]))'), /\[1, 2, 3\]/);
  const priv =
    /the constructors of sorted\.Sorted are private to the module sorted; use its functions: fromList, merge, toList/;
  assert.match(await go('sorted.Sorted [3, 1]'), priv);
  assert.match(await go('f s := match s with | sorted.Sorted xs -> xs'), priv);
  assert.match(await go('sorted.helper 1'), /has no 'helper'/);
  assert.match(
    await go('g : sorted.Sorted Num -> Num\ng s := length (sorted.toList s)\ng (sorted.fromList [4, 5])'),
    /2/
  );
  assert.match(
    await go('import sorted (Sorted, fromList)\nh : Sorted Num -> Sorted Num\nh s := s\nh (fromList [1])'),
    /sorted\.Sorted \[1\]/
  );
  const help = await go('%help sorted');
  assert.match(help, /fromList/);
  assert.doesNotMatch(help, /helper/);
});

test('a module line: its errors (wrong name, unknown name, unsigned value, bad entry)', async () => {
  const go = await withFiles({
    'a.qi': 'module b (x)\nx : Num\nx := 1\n',
    'c.qi': 'module c (y)\nx : Num\nx := 1\n',
    'd.qi': 'module d (x)\nx := 1\n',
    'e.qi': 'module e (x, 3)\nx : Num\nx := 1\n',
    'f.qi': 'module f (Box(..))\ntype Box = Box Num\n'
  });
  assert.match(await go('import a'), /this file is a\.qi, so its module line names a, not b/);
  assert.match(await go('import c'), /'y' isn't defined in the file/);
  assert.match(await go('import d'), /'x' needs a written signature/);
  assert.match(await go('import e'), /'3' in the module line/);
  assert.match(await go('import f\nf.Box 2'), /f\.Box 2/); // (..) exports the constructors
});

test("a local open: stats.( ... ) reads the module's names inside the parentheses only", async () => {
  const go = await withFiles({ 'sorted.qi': SORTED });
  await go('import stats\nimport sorted\nxs := [2, 4]\nmean x := 100');
  assert.match(await go('[stats.( mean xs ), mean xs]'), /\[3, 100\]/); // the notebook's own mean outside
  assert.match(await go('stats.( let mean = 7 in mean )'), /^7/); // an inner binding shadows the module's
  assert.match(await go('sorted.( toList (merge (fromList [3, 1]) (fromList [2])) )'), /\[1, 2, 3\]/);
  assert.match(await go('nope.( 1 + 1 )'), /'nope' is not an imported module/);
});

test('a library with a module line exports what it lists, also when a helper has a signature', async () => {
  const s = await newSession();
  const lib = await s.compileLibrary(
    'mylib',
    'a test',
    '-- a test library\n\nmodule mylib (double)\n\ntwice : Num -> Num\ntwice x := 2 * x\n\n-- twice x\ndouble : Num -> Num\ndouble x := twice x\n'
  );
  const signed = lib.items.filter(i => i.sig).map(i => i.name);
  assert.deepEqual(signed, ['double']);
  assert.equal(lib.items.find(i => i.name === 'double').doc, 'twice x');
  await assert.rejects(
    (await newSession()).compileLibrary('other', '', 'module other (half)\nhalf x := x / 2\n'),
    /'half' in its module line has no written signature/
  );
});

test('two modules may both define a constructor of the same name', async () => {
  const go = await withFiles({
    'p.qi': 'type Box = Box Num\nopen : Box -> Num\nopen (Box x) := x\n',
    'q.qi': 'type Box = Box Str\nopen : Box -> Str\nopen (Box s) := s\n'
  });
  await go('import p\nimport q');
  assert.match(await go('p.open (p.Box 2)'), /^2/);
  assert.match(await go('q.open (q.Box "two")'), /two/);
  assert.match(await go('p.open (q.Box "two")'), /TypeError/);
});

test('a % line at the top of a cell keeps the lines below it where they are', async () => {
  const { LanguageService } = await import('../lib/lsp.js');
  const s = await newSession();
  const lines = [];
  const o = { log: t => lines.push(String(t)), display: () => {} };
  const lsp = new LanguageService(s);
  const at = id => {
    const r = lsp.handle({ jsonrpc: '2.0', id: 1, method: 'quiri/lineValues', params: { cellIds: [id] } });
    return r[id].map(h => [h.line, h.short]);
  };
  await s.execute('%notes off\na := 1\nb := a + 41', o, { cellId: 'c1' });
  assert.deepEqual(at('c1'), [
    [2, '1'],
    [3, '42']
  ]);
  await s.execute('%notes off\n%proofs\nc := 10 / 2', o, { cellId: 'c2' });
  assert.deepEqual(at('c2'), [[3, '5']]);
  assert.match(lines.join(''), /divisor of '\/', line 3/);
  await s.execute('%proofs\nd := 1\ne := 6 / d', o, { cellId: 'c3' });
  assert.deepEqual(at('c3'), [
    [2, '1'],
    [3, '6']
  ]);
  const r = await s.execute('%notes off\nf := 1\ng := nope', o, { cellId: 'c4' });
  assert.match(r.traceback.join('\n'), /3 \| g := nope/);
});

test('line by line: values beside lines, and what flows into a |>', async () => {
  const { LanguageService } = await import('../lib/lsp.js');
  const s = await newSession();
  const o = { log: () => {}, display: () => {} };
  const code =
    'xs := [1, 2, 3, 4, 5]\nbig := xs |> filter (it > 2) |> map (it * 10)\nf x := x + 1\nrows := [{ a = 1, b = "x" }, { a = 2, b = "y" }]\ntotal := sum big + nope';
  await s.execute(code.replace(' + nope', ''), o, { cellId: 'c1' });
  const lsp = new LanguageService(s);
  const hints = lsp.handle({ jsonrpc: '2.0', id: 1, method: 'quiri/lineValues', params: { cellIds: ['c1'] } }).c1;
  assert.deepEqual(
    hints.map(h => [h.line, h.short]),
    [
      [1, '[1, 2, … 5 values]'],
      [2, '[30, 40, 50]'],
      [4, '2 rows: a, b'],
      [5, '120']
    ]
  );
  assert.match(hints[2].full, /^a {2}b\n1 {2}x\n2 {2}y$/);
  assert.match(s.inspectAt(code, code.indexOf('|> map')), /what flows into this \|> : List Num\n\[3, 4, 5\]/);
  assert.match(s.inspectAt('g y := y |> map (it * 2)', 9), /known only when the code runs/);
});

test('offline sessions load vendored packages only, and say so for any other', async () => {
  const { Session } = await import('../lib/session.js');
  const { packages } = await import('./node-session.mjs');
  const realm = { fn: (ps, body) => new Function(...ps, body), import: url => import(url) };
  const s = new Session(realm, packages(), undefined, { remotePackages: false });
  await s.init();
  const [ok, refused] = (
    await run(s, ['import js "simple-statistics" as ss pure', 'import js "left-pad" as lp pure'])
  ).map(({ r }) => r);
  assert.equal(ok.status, 'ok');
  assert.equal(refused.status, 'error');
  assert.match(refused.evalue, /left-pad.*not one of the packages that come with quiri.*network is turned off/);
});

test('fused loops and the compiled stats library also take dual numbers (derivatives)', async () => {
  const [g, v, js] = await results([
    'import calculus (*)\ngradient (\\v -> sum (map (\\x -> x ^ 2) v)) [1, 2, 3]',
    'import calculus (*)\nimport stats (variance)\ngradient (\\v -> variance v) [1, 2, 6]',
    '%js\nsq xs := sum (map (\\x -> x ^ 2) xs)'
  ]);
  assert.match(g, /\[2, 4, 6\]/); // d/dx sum x^2 = 2x
  assert.match(v, /\[-2, -1, 3\]/); // d/dx_i variance = 2 (x_i - mean) / (n - 1): mean 3, n - 1 = 2
  assert.match(js, /for\(let|for\(;/); // sum (map f xs): one loop
  // with a plain copy for plain numbers, its own total, the element checked first
  assert.match(js, /if\(typeof \$\d+==="number"\)\{let \$\d+=\$\d+;for\(;/);
  assert.match(js, /if\(typeof \$\d+!=="number"\)break;/);
});

test('a function that calls itself in tail position runs as a loop: no stack overflow, closures keep their values', async () => {
  const [deep, viaMatch, closures, notTail] = await results([
    'steps n acc := if n == 0 then acc else steps (n - 1) (acc + 1)\nsteps 1000000 0',
    'total acc ys := match ys with | [] -> acc | [y, ..rest] -> total (acc + y) rest\ntotal 0 (range 0 2000)',
    'grab n fs := if n == 0 then fs else grab (n - 1) [\\-> n, ..fs]\nmap (\\f -> f ()) (grab 3 [])',
    'fact n := if n <= 1 then 1 else n * fact (n - 1)\nfact 10'
  ]);
  assert.match(deep, /1e6/);
  assert.match(viaMatch, /1\.999e6/);
  assert.match(closures, /\[1, 2, 3\]/);
  assert.match(notTail, /3\.6288e6/);
});

test('a tail loop that builds a list with append adds to it in place: linear time, the caller keeps its list', async () => {
  const [big, kept, chosen] = await results([
    'upTo n acc := if n == 0 then acc else upTo (n - 1) (append acc [n])\nlength (upTo 1000000 [])',
    'upTo n acc := if n == 0 then acc else upTo (n - 1) (append acc [n])\nstart := [0]\n[start, upTo 3 start]',
    'evens n acc := if n == 0 then acc else evens (n - 1) (if n % 2 == 0 then append acc [n] else acc)\nevens 10 []'
  ]);
  assert.match(big, /1e6/); // quadratic copying would take minutes
  assert.match(kept, /\[\[0\], \[0, 3, 2, 1\]\]/);
  assert.match(chosen, /\[10, 8, 6, 4, 2\]/);
});

test('library primitives are hidden from notebooks', async () => {
  const [a, b] = await results(['delaySeq', 'import lazy (prefix, naturals)\nprefix 3 naturals']);
  assert.match(a, /ERROR unknown name 'delaySeq'/);
  assert.match(b, /\[0, 1, 2\]/);
});

test('a clause that resumes in some branches and stops in others is fast and keeps its state', async () => {
  const [both] = await results([
    `effect Obs = Obs : Num -> Unit
upTo k := handler (n = 0, sum = 0)
  | return x -> { done = true, sum = sum }
  | Obs v -> if n < k then resume () with n = n + 1, sum = sum + v else { done = false, sum = sum }
go _ := Obs 1; Obs 2; Obs 3; 0
[upTo 2 (go ()), upTo 5 (go ())]`
  ]);
  assert.match(both, /\[\{ done = false, sum = 3 \}, \{ done = true, sum = 6 \}\]/);
});

test('a tail loop over plain numbers runs a plain copy; dual numbers (derivatives) still take the general loop', async () => {
  const [plain, d, mixed, js] = await results([
    'osc n x v := if n == 0 then x else osc (n - 1) (x + v * 0.5) (v - x * 0.5)\nosc 3 1 0',
    'import calculus (*)\nosc2 n x v := if n == 0 then x else osc2 (n - 1) (x + v * 0.5) (v - x * 0.5)\nderivative (\\x -> osc2 3 x 0) 1',
    // acc is a list: only n is plain, and the list still grows in place
    'collect n acc := if n == 0 then acc else collect (n - 1) (append acc [n * 2])\ncollect 3 []',
    '%js\ncountDown n acc := if n == 0 then acc else countDown (n - 1) (acc + n)'
  ]);
  // x: 1 -> 1 -> 0.75 -> 0.25 (v: 0 -> -0.5 -> -1 -> -1.375); linear in x, so the derivative is the value at x = 1
  assert.match(plain, /0\.25/);
  assert.match(d, /0\.25/);
  assert.match(mixed, /\[6, 4, 2\]/);
  assert.match(js, /if\(typeof \$t0==="number"&&typeof \$t1==="number"\)for\(;;\)/);
  assert.match(js, /\$t1=\(acc\+n\)/);
});

test('%sourcemaps on: each definition carries a source map to its quiri lines; off, nothing changes', async () => {
  const { newSession, run } = await import('./node-session.mjs');
  const { decodeMappings } = await import('../lib/sourcemap.js');
  const s = await newSession();
  const bodies = [];
  const fn = s.realm.fn;
  s.realm.fn = (ps, body) => (bodies.push(body), fn(ps, body));
  const code = '%sourcemaps on\ndouble x := x * 2\n\nquad x :=\n  double (double x)\nquad 5';
  const [{ r, out }] = await run(s, [code]);
  assert.equal(r.status, 'ok');
  assert.match(out.join(' '), /20/);
  const quad = bodies.find(b => b.includes('const quad'));
  assert.match(quad, /\/\/# sourceURL=quiri\/code\.qi/);
  assert.doesNotMatch(quad, /\/\*@/); // the position comments are gone
  const map = JSON.parse(Buffer.from(quad.match(/base64,(.*)$/)[1], 'base64').toString());
  assert.equal(map.sourcesContent[0], '\n' + code.slice(code.indexOf('\n') + 1)); // the setting's line kept blank
  // the calls of double in quad's body: line 5 of the cell (0-based 4), where `double (double x)` is
  const lines = new Set(decodeMappings(map.mappings).map(m => m[2]));
  assert.ok(lines.has(4), JSON.stringify([...lines]));
  // and each mapped place in the generated code is where a call or name starts
  const gen = quad.split('\n');
  for (const [gl, gc] of decodeMappings(map.mappings)) assert.match(gen[gl - 2]?.[gc] ?? '', /[\w$(]/);
  // off: no map, no comments
  bodies.length = 0;
  await run(s, ['%sourcemaps off\ntriple x := x * 3']);
  assert.ok(bodies.every(b => !b.includes('sourceMappingURL') && !b.includes('/*@')));
});

test("a handler's state list that only grows is added to in place, fresh for each use", async () => {
  const [twice, big] = await results([
    `effect Log = Note : Str -> Unit
logged := handler (log = [])
  | return x -> log
  | Note m -> resume () with log = append log [m]
[logged (Note "a"; Note "b"), logged (Note "c")]`,
    `effect Log = Note : Str -> Unit
logged := handler (log = [])
  | return x -> length log
  | Note m -> resume () with log = append log [m]
logged (each (\\i -> Note "x") (range 0 200000))`
  ]);
  assert.match(twice, /\[\["a", "b"\], \["c"\]\]/);
  assert.match(big, /200000|2e5/);
});

test('calls of definitions with every argument use their uncurried form, also after a redefinition', async () => {
  const [a, b, c] = await results([
    'add3 x y z := x + y + z\nadd3 1 2 3',
    'add3 x y := x * y\nadd3 4 5',
    'length xs := 42\nlength [1, 2]'
  ]);
  assert.match(a, /6/);
  assert.match(b, /20/);
  assert.match(c, /42/); // a redefined built-in is not taken in place
});

test('the bayes inference written in quiri gives the same numbers as before', async () => {
  const [coins, bias] = await results([
    'import bayes (*)\ntwoCoins := \\-> let a = flip 0.5 in let b = flip 0.5 in condition (a || b); a && b\n[probability (it) (enumerate twoCoins), probability (it) (rejection 2000 twoCoins)]',
    'import bayes (*)\nbias heads := let p = Sample (uniform 0 1) in observe (binomial 10 p) heads; p\n[expect (it) (importance 4000 (bias 7)), expect (it) (mh 4000 (bias 7)), evidence 2000 (\\-> observe (binomial 10 (Sample (uniform 0 1))) 9)]'
  ]);
  assert.match(coins, /\[0\.333333, 0\.3455\]/);
  assert.match(bias, /\[0\.670246, 0\.674216, -2\.37724\]/);
});
