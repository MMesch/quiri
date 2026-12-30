// Automatic differentiation, forward mode, with dual numbers. Arithmetic in compiled code goes through small
// helpers ($rt.ar) that take the plain JavaScript path for numbers and the dual path otherwise, so any
// quiri function, closure or model can be differentiated, not only ones written in a special way.
//
// A dual number carries a value and a derivative: x + x'ε with ε² = 0. Each derivative being taken gets its
// own tag, and the parts of a dual may themselves be duals with lower tags, so derivatives of derivatives
// come out right (no "perturbation confusion", as in Siskind and Pearlmutter's work). Units are erased at
// run time; the types carry them: derivative : (Num<u> -> Num<v>) -> Num<u> -> Num<v/u>.
//
// A gradient of a function of plain numbers is taken in reverse mode instead: one run records each operation
// on a tape (nodes N), and one pass backwards over the tape gives every partial derivative. That is what
// hmc and minimize use; it costs about one run, however many inputs there are. Inside a derivative (inputs
// that are already duals) gradients fall back to forward mode with a vector of derivatives.
//
// A JavaScript builtin that has not been taught about duals refuses one (with a message naming the
// operation) instead of silently dropping the derivative.

export const AD_BUILTINS: [string, string, string][] = [
  ['derivative', '(Num<u> -> Num<v>) -> Num<u> -> Num<v/u>', 'f=>x=>$rt.ar.derivative(f,x)'],
  ['gradient', '(List Num -> Num) -> List Num -> List Num', 'f=>xs=>$rt.ar.gradient(f,xs)'],
  ['minimize', '(List Num -> Num) -> List Num -> List Num', 'f=>xs=>$rt.ar.minimize(f,xs)']
];
export const AD_NAMES = AD_BUILTINS.map(b => b[0]);

/** Builtins of the core whose implementations are replaced by ones that also take duals. */
export const AD_MATH: Record<string, string> = {
  sum: 'x=>$rt.ar.sum(x)',
  maximum: 'x=>$rt.ar.extreme(x,1)',
  minimum: 'x=>$rt.ar.extreme(x,-1)',
  sqrt: '$rt.ar.f.sqrt',
  abs: '$rt.ar.f.abs',
  floor: '$rt.ar.f.floor',
  ceil: '$rt.ar.f.ceil',
  round: '$rt.ar.f.round',
  log: '$rt.ar.f.log',
  exp: '$rt.ar.f.exp',
  pow: 'a=>b=>$rt.ar.pow(a,b)',
  min: 'a=>b=>$rt.ar.lt(b,a)?b:a',
  max: 'a=>b=>$rt.ar.lt(a,b)?b:a',
  sin: '$rt.ar.f.sin',
  cos: '$rt.ar.f.cos',
  tan: '$rt.ar.f.tan',
  atan: '$rt.ar.f.atan',
  asin: '$rt.ar.f.asin',
  acos: '$rt.ar.f.acos',
  sinh: '$rt.ar.f.sinh',
  cosh: '$rt.ar.f.cosh',
  tanh: '$rt.ar.f.tanh',
  log10: '$rt.ar.f.log10',
  atan2: 'y=>x=>$rt.ar.atan2(y,x)',
  dot: 'a=>b=>{const A=$rt.ar;if(A.isNum(a)||A.isC(a))return A.mul(A.conj(a),b);const m=a&&a.$mat,ks=Array.isArray(a)||m?null:Object.keys(a),xs=m?a.d:ks?ks.map(k=>a[k]):a,ys=m?b.d:ks?ks.map(k=>b[k]):b;return xs.reduce((s,x,i)=>A.add(s,A.mul(A.conj(x),ys[i])),0)}',
  norm: 'v=>{const A=$rt.ar;if(A.isNum(v))return A.lt(v,0)?A.neg(v):v;if(A.isC(v))return A.f.abs(v);const xs=Array.isArray(v)?v:v.$mat?v.d:Object.values(v);return A.f.sqrt(xs.reduce((s,x)=>A.add(s,A.abs2(x)),0))}',
  // statistics, with the same arithmetic (so a fit can minimize a standard deviation, say)
  variance: 'xs=>$rt.ar.variance(xs)',
  sd: 'xs=>$rt.ar.f.sqrt($rt.ar.variance(xs))',
  median:
    'xs=>{const s=[...xs].sort((a,b)=>$rt.ar.prim(a)-$rt.ar.prim(b)),m=s.length>>1;return s.length%2?s[m]:$rt.ar.div($rt.ar.add(s[m-1],s[m]),2)}',
  quantile:
    'q=>xs=>{const A=$rt.ar,s=[...xs].sort((a,b)=>A.prim(a)-A.prim(b)),i=A.prim(q)*(s.length-1),lo=Math.floor(i),hi=Math.ceil(i);return A.add(s[lo],A.mul(A.sub(s[hi],s[lo]),i-lo))}',
  correlation: 'xs=>ys=>$rt.ar.correlation(xs,ys)'
};

/** The operators compiled through the helpers: + - * / ^ and comparisons; unary minus is 'neg'. */
export const AD_OPS: Record<string, string> = {
  '+': 'add',
  '-': 'sub',
  '*': 'mul',
  '/': 'div',
  '^': 'pow',
  '<': 'lt',
  '<=': 'le',
  '>': 'gt',
  '>=': 'ge'
};

/** attached as $rt.ar; no template literals inside */
export { AD_RUNTIME } from './runtime/text.js';
