// Best-of-N timings and results of the bayes inference methods: node test/bench-bayes.mjs [N]
import { newSession, run } from './node-session.mjs';
const s = await newSession();
const setup = [
  `import bayes (*)`,
  `import frames (readCsv)`,
  `penguins <- readCsv "penguins.csv"`,
  `birds := filter (not (isNaN .flipper_length_mm || isNaN .body_mass_g)) penguins
chance : Unit -> <Sample> Num where it >= 0 && it <= 1
chance () := Sample (uniform 0 1)
bias heads := let p = chance () in observe (binomial 10 p) heads; p
spread : Unit -> <Sample> Num where it > 0
spread () := Sample (uniform 1 2000)
massModel birds :=
  let a = Sample (normal 4000 1000) in
  let b = Sample (normal 0 100) in
  let s = spread () in
  each (observe (normal (a + b * (.flipper_length_mm - 200)) s) .body_mass_g) birds;
  { a = a, b = b, s = s }
states := [-1, 0, 1]
move s := categorical (map (if it == s then 0.8 else 0.1) states) states
step path y :=
  let s = Sample (match head path with | None -> uniformDraw states | Some prev -> move prev) in
  observe (normal s 1) y;
  append [s] path
hmm ys := reverse (foldl step [] ys)
measured := [0.9, 0.8, 0.7, 0, -0.025, 5, 2, 0.1, 0, 0.13, 0.45, 6, 0.2, 0.3, -1, -1]
lastIs s path := head (reverse path) == Some s
twoCoins := \\-> let a = flip 0.5 in let b = flip 0.5 in condition (a || b); a && b`
];
for (const { r } of await run(s, setup)) if (r.status !== 'ok') console.log('setup', r.evalue);
const cases = {
  enumerate: `probability (lastIs 1) (enumerate (hmm (take 6 measured)))`,
  rejection: `probability (it) (rejection 2000 twoCoins)`,
  importance: `expect (it) (importance 4000 (bias 7))`,
  mh: `expect (it) (mh 4000 (bias 7))`,
  mhMass: `let f = mh 4000 (massModel birds) in [expect .a f, expect .b f, expect .s f]`,
  hmc: `let f = hmc 300 (massModel birds) in [expect .a f, expect .b f]`,
  rmsmc: `let f = rmsmc 50 1 (massModel birds) in [expect .a f, expect .b f]`,
  mhHmm: `probability (lastIs 1) (mh 4000 (hmm measured))`,
  importanceHmm: `probability (lastIs 1) (importance 4000 (hmm measured))`,
  smc: `probability (lastIs 1) (smc 1000 (hmm measured))`,
  evidence: `evidence 2000 (\\-> observe (binomial 10 (chance ())) 9)`
};
const N = +(process.argv[2] ?? 5);
const res = {};
for (const [k, code] of Object.entries(cases)) {
  let best = Infinity,
    out;
  for (let i = 0; i < N; i++) {
    const t = performance.now();
    const [{ r, out: o }] = await run(s, [code]);
    const ms = performance.now() - t;
    if (r.status !== 'ok') {
      out = 'ERROR ' + r.evalue;
      break;
    }
    best = Math.min(best, ms);
    out = o.join(' ').replace(/^\[\S+\] /, '');
  }
  res[k] = { ms: +best.toFixed(1), out };
  console.log(k.padEnd(11), String(res[k].ms).padStart(8), out);
}
