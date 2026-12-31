// Built apps: a whole program with no derivative or sampler in it compiles its numbers to plain JS arithmetic,
// vector expressions and list pipelines to single loops, and calls with every argument to uncurried
// functions (codegen.ts, spec). Each program here must give the same answer either way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSession } from './node-session.mjs';

const answer = async (code, whole) => {
  const s = await newSession();
  if (whole) assert.equal(await s.wholeProgram(code), true, 'expected a whole program');
  const out = [];
  const r = await s.execute(code, {
    log: t => out.push(String(t).trim()),
    display: d => out.push(d['text/plain'] ?? '')
  });
  return { text: r.status === 'ok' ? out.filter(Boolean).join(' | ') : 'ERROR ' + r.traceback.join(' '), s };
};
const same = async code => {
  const a = await answer(code, false),
    b = await answer(code, true);
  assert.equal(b.text, a.text);
  assert.doesNotMatch(a.text, /^ERROR/);
  return b;
};

test('numbers, units, text and comparisons', async () => {
  await same(`import units (*)
f x y := x * x + y / 2 - x % 3 + 2 ^ 3
g a := if a > 2 && a <= 10 then 0 - a else a
speed := 3 * meter / (2 * second)
{ a = f 7 4, b = g 5, c = g 1, d = speed, e = "ab" == "a" ++ "b", h = 1 != 2, n = -(f 1 1) }`);
});

test('vector expressions fuse into one loop', async () => {
  const { s } = await same(`import linalg (*)
u := vec [1, 2, 3, 4]
v := vec [10, 20, 30, 40]
x := 1000
w := 2 * u - v / 4 + vzip (\\a b -> a * b) u (vmap (\\x -> x + 1) v) - vzip (\\a b -> a - b + x) v u
step a b := 2 * a - vzip (\\p q -> p * q) a b
{ w = vlist w, neg = vlist (-(u + v)), s = vlist (step u v) }`);
  const code = s.env.step.u.toString();
  assert.match(code, /for\(let \$i=0/);
  assert.doesNotMatch(code, /\$ar\./);
});

test('list pipelines become loops; filters and maps keep their order', async () => {
  const { s } = await same(`seen := 7
total n := range 1 (n + 1) |> filter (\\k -> k % 3 != 0) |> map (\\k -> k * k + seen) |> foldl (\\acc k -> acc + k) 0
{ t = total 100, s = sum (map (\\x -> x / 2) [1, 2, 3]), l = length (filter (\\x -> x > 2) [1, 5, 3, 0]),
  m = range 0 5 |> map (\\i -> i * 10), f = range 2.5 6 |> map (\\i -> i), e = range 5 2 |> map (\\i -> i),
  names = ["a", "bb", "ccc"] |> filter (\\w -> w != "a") |> map (\\w -> w ++ "!") }
squares n := range 0 n |> map (\\i -> i + 1) |> sum`);
  assert.match(s.env.squares.toString(), /for\(let \$\d+=0,\$\d+=Math\.floor/);
  assert.doesNotMatch(s.env.squares.toString(), /=>.*=>.*=>/); // no function made for the stage
});

test('definitions called with every argument go straight to their uncurried form', async () => {
  const { s } = await same(`add3 a b c := a + b + c
fact n acc := if n <= 1 then acc else fact (n - 1) (acc * n)
total a n := if n == 0 then 0 else a + total a (n - 1)
pair { x, y } z := x + y + z
twice f x := f (f x)
{ a = add3 1 2 3, b = map (add3 1 2) [10, 20], c = fact 10 1, d = pair { x = 1, y = 2 } 3, e = twice (add3 1 1) 0,
  g = zipWith (\\a b -> a * b) [1, 2] [3, 4], t = total 2 5 }`);
  assert.match(s.env.total.u.toString(), /total\$u\(a,\(n-1\)\)|total\$u\(a,/);
  assert.match(s.env.fact.u.toString(), /for\(;;\)/); // tail calls of itself: a loop
});

test('a lambda inside a fused loop sees the right names', async () => {
  await same(`k := 100
xs := [1, 2, 3]
r := xs |> map (\\x -> x + k) |> map (\\k -> k * 2) |> map (\\y -> y + k)
inner := xs |> map (\\x -> xs |> map (\\y -> x * y) |> sum)
{ r = r, inner = inner }`);
});

test('effects inside a pipeline still reach their handler', async () => {
  await same(`effect Count = Tick : Num -> Num
tens := handler | Tick n -> resume (n * 10)
counted xs := tens (\\-> xs |> map (\\x -> Tick x + 1) |> sum)
counter := handler (s = 0)
  | return x -> { value = x, final = s }
  | Tick n -> resume n with s = s + n
{ a = counted [1, 2, 3], b = counter (\\-> range 0 4 |> filter (\\i -> Tick i > 0) |> length) }`);
});

test('a program with derivatives, a sampler or their import stays general', async () => {
  for (const code of [
    'import calculus (*)\nderivative (\\x -> x * x) 3',
    'import bayes\n1 + 1',
    '-- a comment about gradients\n1 + 1'
  ]) {
    const s = await newSession();
    assert.equal(await s.wholeProgram(code), code.startsWith('--'));
  }
});

test('the wave module (echoes) computes the same either way', async () => {
  const dir = new URL('../../../examples/echoes/', import.meta.url).pathname;
  const code = `import wave
import linalg (*)
w := wave.world (vec (range 0 600 |> map (\\_ -> 0))) 30 20 (\\i -> if i % 30 == 15 && i > 200 then 0 else 1) false
src := [{ cell = 5 + 30 * 10, start = 0, amp = 1 }]
end := range 0 90 |> foldl (\\sim _ -> wave.step w src sim) (wave.start w)
{ peak = end.cur |> vlist |> map abs |> maximum, shake = wave.shakeAt w end 320 }`;
  const run = async whole => {
    const s = await newSession(dir);
    if (whole) assert.ok(await s.wholeProgram(code));
    const out = [];
    const r = await s.execute(code, { log: t => out.push(t), display: d => out.push(d['text/plain']) });
    return r.status === 'ok' ? out.join('') : r.traceback.join(' ');
  };
  const a = await run(false),
    b = await run(true);
  assert.match(a, /peak = /);
  assert.equal(b, a);
});

test('a vector used once and small vector functions are put in place: one loop, sparse products included', async () => {
  const { s } = await same(`import linalg (*)
n := 6
a := sparse n (range 0 n |> flatMap (\\i -> [{ row = i, col = i, value = 2 }, { row = i, col = (i + 1) % n, value = 0 - 1 }]))
mass := vec (range 0 n |> map (\\i -> 1 + i))
times v w := vzip (\\x y -> x * y) v w
half := vec (range 0 n |> map (\\_ -> 0.5))
step u p :=
  let f = 3 * u - mulSparse a u in
  let acc = vzip (\\g m -> g / m) f mass in
  times half (2 * u - p + 0.1 * acc)
u0 := vec (range 0 n |> map (\\i -> i * i))
{ once = vlist (step u0 u0), twice = vlist (step (step u0 u0) u0) }`);
  const code = s.env.step.u.toString();
  assert.equal((code.match(/for\(let \$i=0/g) ?? []).length, 1, code);
  assert.doesNotMatch(code, /times\.u|mulSparse\(/);
});

test('a vector used twice, or in a branch, is computed once', async () => {
  const { s } = await same(`import linalg (*)
pick : Bool -> Vec n Num -> Vec n Num
pick b u := let d = u + u in if b then d - u else u
twice : Vec n Num -> Vec n Num
twice u := let d = 2 * u in d + d
{ a = vlist (pick true (vec [1, 2])), b = vlist (pick false (vec [1, 2])), c = vlist (twice (vec [1, 2])) }`);
  assert.equal((s.env.twice.toString().match(/for\(let \$i=0/g) ?? []).length, 2);
});

test('a fold adds to its state lists in place only when nothing else holds them', async () => {
  const { s } = await same(`start := { log = [0], seen = [] }
grow s k := { log = append s.log [k], seen = s.seen }
kept s k := { log = append s.log [k], seen = append s.seen [s.log] }
twice s k := if k % 2 == 0 then { log = append s.log [k, k], seen = s.seen } else { log = s.log, seen = s.seen }
a := range 1 6 |> foldl grow start
b := range 1 4 |> foldl kept start
c := range 0 5 |> foldl twice start
d := range 1 3 |> foldl (\\st k -> { log = append st.log [k * 10], seen = st.seen }) start
growAll n := range 1 n |> foldl grow start
{ a = a, b = b, c = c, d = d, start = start, g = growAll 4 }`);
  assert.deepEqual(s.env.start.log, [0]); // the starting state is untouched
  assert.match(String(s.env.growAll), /\.push\(/); // grow's log: added to in place
  assert.deepEqual(
    s.env.b.seen.map(l => l.length),
    [1, 2, 3]
  ); // kept keeps each log: copies, as before
});

test('gpu.repeat: a step of vectors becomes WebGPU shaders, and runs on the CPU where there is no GPU', async () => {
  const code = `import gpu
import linalg (*)
n := 6
like := matchSize (vec (range 0 n |> map (\\-> 0.0))) (vec (range 0 n |> map (\\-> 0.0)))
lap := sparse n (range 0 n |> flatMap (\\i -> [{ row = i, col = i, value = -2 }, { row = i, col = (i + 1) % n, value = 1 }, { row = i, col = (i + n - 1) % n, value = 1 }]))
damp := matchSize like (vec (range 0 n |> map (\\i -> 1 - i / 100)))
step keep w := let a = vzip (\\k v -> k * v) keep (w.a + 0.1 * mulSparse lap w.b) in { a = a, b = vmap (\\v -> if v > 0.5 then sqrt v else v ^ 2) (w.b - 0.1 * mulSparse lap a) }
start := { a = matchSize like (vec [1, 0, 0, 0, 0, 0]), b = matchSize like (vec [0, 0.5, 0, 0.9, 0, 0]) }
byHand := range 0 5 |> foldl (\\w _ -> step damp w) start
viaGpu := gpu.repeat 5 (step damp) start (\\w -> w)`;
  const s = await newSession();
  assert.ok(await s.wholeProgram(code));
  const r = await s.execute(code, { log: () => {}, display: () => {} });
  assert.equal(r.status, 'ok', r.traceback?.join(' '));
  const cmd = s.env.viaGpu;
  assert.match(cmd.d, /on the GPU/); // the step was turned into a plan
  const got = await new Promise(res => cmd.run(res, {}));
  assert.deepEqual(got, s.env.byHand); // no WebGPU in node: the same steps in JavaScript
  // a step the GPU cannot run (a list inside) still works, in JavaScript
  const code2 = `import gpu\nviaCpu := gpu.repeat 3 (\\xs -> map (\\x -> x + 1) xs) [1, 2] (\\w -> w)`;
  const s2 = await newSession();
  await s2.wholeProgram(code2);
  await s2.execute(code2, { log: () => {}, display: () => {} });
  assert.doesNotMatch(s2.env.viaCpu.d, /GPU/);
  assert.deepEqual(await new Promise(res => s2.env.viaCpu.run(res, {})), [4, 5]);
});

test('gpu.run in a notebook: steps defined in earlier cells, a single vector or a record as the state', async () => {
  const s = await newSession();
  const cells = [
    `import gpu\nimport linalg (*)`,
    `n := 8\nlike := vec (range 0 n |> map (\\-> 0))\nlap := sparse n (range 0 n |> flatMap (\\i -> [{ row = i, col = i, value = -2 }, { row = i, col = (i + 1) % n, value = 1 }, { row = i, col = (i + n - 1) % n, value = 1 }]))`,
    `heat u := u + 0.2 * mulSparse lap u`,
    `start := matchSize like (vec [0, 0, 0, 1, 0, 0, 0, 0])`,
    `warm <- gpu.run 10 heat start`,
    `byHand := range 0 10 |> foldl (\\u _ -> heat u) start`
  ];
  for (const c of cells) {
    const r = await s.execute(c, { log: () => {}, display: () => {} });
    assert.equal(r.status, 'ok', c + ' ' + r.traceback?.join(' '));
  }
  assert.deepEqual(s.env.warm, s.env.byHand);
  assert.ok(globalThis.$quirigpu.last && globalThis.$quirigpu.last.plan.state === null); // it was planned for the GPU
});

test('a function that calls itself in tail position runs as a loop in a built app too: no stack overflow', async () => {
  await same(`countdown n := if n == 0 then 0 else countdown (n - 1)
steps acc n := if n == 0 then acc else steps (acc + 1) (n - 1)
countdown 100000
steps 0 200000`);
});
