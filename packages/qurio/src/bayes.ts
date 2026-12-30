// Probabilistic programming: models are ordinary code with two effects, inference is a handler.
//
//   effect Sample = Sample : Dist a -> a      draw a value from a distribution
//   effect Factor = Factor : Num -> Unit      multiply the run's weight by exp(the number)
//
// After monad-bayes, the model says *what* is random and what was observed, and stays the same whatever
// inference runs it: the same model goes to enumerate (exact, discrete), importance, rejection, mh
// (Metropolis-Hastings over the trace of draws, as in WebPPL and monad-bayes's Traced) and smc
// (particles resampled at each observation). Every method gives the same kind of result, a weighted list
// List { p : Num, value : a } whose weights add up to 1, so the helpers (expect, probability,
// resample) and charts work on any of them.
//
// Every method runs the model again from the start as often as it needs, answering Sample from a record
// of earlier draws where it replays: the same idea as general handlers (qurio code is pure, so a rerun
// takes the same steps). Random numbers come from a generator seeded the same way at each call, so a
// notebook gives the same numbers every time it runs.

/** name, type, implementation: added to the builtins, under the module bayes */
export const BAYES_BUILTINS: [string, string, string][] = [
  ['bernoulli', '(Num where it >= 0 && it <= 1) -> Dist Bool', 'p=>$rt.b.bernoulli(p)'],
  ['uniform', 'Num<u> -> Num<u> -> Dist Num<u>', 'a=>b=>$rt.b.uniform(a,b)'],
  ['normal', 'Num<u> -> (Num<u> where it > 0) -> Dist Num<u>', 'm=>s=>$rt.b.normal(m,s)'],
  ['beta', '(Num where it > 0) -> (Num where it > 0) -> Dist Num', 'a=>b=>$rt.b.beta(a,b)'],
  ['gamma', '(Num where it > 0) -> (Num<u> where it > 0) -> Dist Num<u>', 'k=>t=>$rt.b.gamma(k,t)'],
  ['exponential', '(Num where it > 0) -> Dist Num', 'r=>$rt.b.exponential(r)'],
  ['poisson', '(Num where it > 0) -> Dist Num', 'l=>$rt.b.poisson(l)'],
  ['binomial', '(Num where it >= 0) -> (Num where it >= 0 && it <= 1) -> Dist Num', 'n=>p=>$rt.b.binomial(n,p)'],
  ['categorical', 'List Num -> List a -> Dist a', 'ws=>xs=>$rt.b.categorical(ws,xs)'],
  ['uniformDraw', '(xs : List a where length xs > 0) -> Dist a', 'xs=>$rt.b.categorical(xs.map(()=>1),xs)'],
  ['logDensity', 'Dist a -> a -> Num', 'd=>x=>d.lp(x)'],
  ['observe', 'Dist a -> a -> <Factor> Unit', 'd=>x=>$rt.p("Factor","Factor",d.lp(x))'],
  ['condition', 'Bool -> <Factor> Unit', 'b=>$rt.p("Factor","Factor",b?0:-Infinity)'],
  ['enumerate', '(Unit -> <Sample, Factor | e> a) -> <e> List { p : Num, value : a }', 'm=>$rt.b.enumerate(m)'],
  [
    'importance',
    '(Num where it > 0) -> (Unit -> <Sample, Factor | e> a) -> <e> List { p : Num, value : a }',
    'n=>m=>$rt.b.importance(n,m)'
  ],
  [
    'rejection',
    '(Num where it > 0) -> (Unit -> <Sample, Factor | e> a) -> <e> List { p : Num, value : a }',
    'n=>m=>$rt.b.rejection(n,m)'
  ],
  [
    'mh',
    '(Num where it > 0) -> (Unit -> <Sample, Factor | e> a) -> <e> List { p : Num, value : a }',
    'n=>m=>$rt.b.mh(n,m)'
  ],
  [
    'smc',
    '(Num where it > 0) -> (Unit -> <Sample, Factor | e> a) -> <e> List { p : Num, value : a }',
    'n=>m=>$rt.b.smc(n,m).out'
  ],
  [
    'rmsmc',
    '(Num where it > 0) -> (Num where it >= 0) -> (Unit -> <Sample, Factor | e> a) -> <e> List { p : Num, value : a }',
    'n=>k=>m=>$rt.b.rmsmc(n,k,m).out'
  ],
  [
    'hmc',
    '(Num where it > 0) -> (Unit -> <Sample, Factor | e> a) -> <e> List { p : Num, value : a }',
    'n=>m=>$rt.b.hmc(n,m)'
  ],
  ['evidence', '(Num where it > 0) -> (Unit -> <Sample, Factor | e> a) -> <e> Num', 'n=>m=>$rt.b.smc(n,m).logZ'],
  [
    'expect',
    '(a -> <e> Num<u>) -> List { p : Num, value : a } -> <e> Num<u>',
    'f=>ps=>ps.reduce((s,r)=>s+r.p*f(r.value),0)'
  ],
  [
    'probability',
    '(a -> <e> Bool) -> List { p : Num, value : a } -> <e> Num',
    'f=>ps=>ps.reduce((s,r)=>s+(f(r.value)?r.p:0),0)'
  ],
  [
    'resample',
    '(n : Num where it > 0) -> List { p : Num, value : a } -> List a where length it == n',
    'n=>ps=>$rt.b.resample(n,ps)'
  ]
];

/** qurio definitions for the module (compiled with the prelude). */
export const BAYES_PRELUDE = `
effect Sample = Sample : Dist a -> a
effect Factor = Factor : Num -> Unit
flip p := Sample (bernoulli p)
`;

export const BAYES_NAMES = [...BAYES_BUILTINS.map(b => b[0]), 'flip'];

/** The runtime part: attached as $rt.b. No template literals inside (it is itself in one). */
export { BAYES_RUNTIME } from './runtime/text.js';
