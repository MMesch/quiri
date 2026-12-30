// Lazy sequences: possibly endless, computed only as far as something asks. Each element is computed once
// and kept (the functions are pure, so a kept element is the right one). For series, iterations and
// "repeat until it settles" without a made-up step limit:
//
//   iterate (\x -> (x + 2 / x) / 2) 1 |> settle 1e-12          -- √2 by Newton's method
//   naturals |> mapSeq (\k -> 1 / (k + 1) ^ 2) |> scanSeq (+) 0 |> prefix 5
//
// The functions passed in take no effects: an endless sequence that printed or failed as it went would
// do so at unpredictable times.

export const LAZY_BUILTINS: [string, string, string][] = [
  ['iterate', '(a -> a) -> a -> Seq a', 'f=>x=>$rt.z.iterate(f,x)'],
  ['unfold', '(b -> Opt { value : a, next : b }) -> b -> Seq a', 'f=>s=>$rt.z.unfold(f,s)'],
  ['naturals', 'Seq Num', '$rt.z.iterate(n=>n+1,0)'],
  ['mapSeq', '(a -> b) -> Seq a -> Seq b', 'f=>s=>$rt.z.map(f,s)'],
  ['filterSeq', '(a -> Bool) -> Seq a -> Seq a', 'p=>s=>$rt.z.filter(p,s)'],
  ['scanSeq', '(b -> a -> b) -> b -> Seq a -> Seq b', 'f=>b=>s=>$rt.z.scan(f,b,s)'],
  ['zipSeq', '(a -> b -> c) -> Seq a -> Seq b -> Seq c', 'f=>a=>b=>$rt.z.zip(f,a,b)'],
  ['prefix', '(n : Num where it >= 0) -> Seq a -> List a', 'n=>s=>$rt.z.prefix(n,s)'],
  ['takeWhile', '(a -> Bool) -> Seq a -> List a', 'p=>s=>$rt.z.takeWhile(p,s)'],
  ['firstWhere', '(a -> Bool) -> Seq a -> a', 'p=>s=>$rt.z.firstWhere(p,s)'],
  ['settle', '(Num<u> where it > 0) -> Seq Num<u> -> Num<u>', 'tol=>s=>$rt.z.settle(tol,s)']
];
export const LAZY_NAMES = LAZY_BUILTINS.map(b => b[0]);

/** attached as $rt.z; no template literals inside */
export { LAZY_RUNTIME } from './runtime/text.js';
