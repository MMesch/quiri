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
// of earlier draws where it replays (qurio code is pure, so a rerun takes the same steps). The methods
// are written in qurio (libs/bayes/bayes.qr); this file keeps the distributions, observe, condition and
// flip. Random numbers come from a generator seeded the same way at each call, so a notebook gives the
// same numbers every time it runs.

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
  ['condition', 'Bool -> <Factor> Unit', 'b=>$rt.p("Factor","Factor",b?0:-Infinity)']
];

/** qurio definitions for the module (compiled with the prelude). */
export const BAYES_PRELUDE = `
effect Sample = Sample : Dist a -> a
effect Factor = Factor : Num -> Unit
flip p := Sample (bernoulli p)
`;

/** the built-in part of the module; the inference methods are written in qurio (libs/bayes) */
export const BAYES_NAMES = [...BAYES_BUILTINS.map(b => b[0]), 'flip'];

/** The runtime part: attached as $rt.b. No template literals inside (it is itself in one). */
export { BAYES_RUNTIME } from './runtime/text.js';
