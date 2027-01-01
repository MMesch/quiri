// The maths module: what goes beyond the elementary functions. sqrt, exp, log, sin, cos, pi and the rest stay in
// the core, always there, since nearly every formula uses them; the module offers them too (maths.exp), so
// `import maths (*)` or `maths.( … )` can say where a name comes from. Its own: special functions (gamma, lgamma,
// digamma, beta, erf, erfc), counting (factorial, choose, gcd, lcm), more logarithms and roots (log1p, expm1, log2,
// cbrt), the inverse hyperbolic functions, small helpers (hypot, clamp, lerp, mod, sign, trunc, frac, radians,
// degrees) and the constants tau and e. Its own functions are a library written in quiri (src/libs/maths) over primitives whose JavaScript is
// runtime/maths.js, loaded on the module's first import; they take dual numbers, so derivatives go through them.

/** The core's elementary functions, offered by the module too (they stay in the core). */
export const MATHS_CORE = [
  'sqrt',
  'abs',
  'round',
  'floor',
  'ceil',
  'log',
  'log10',
  'exp',
  'pow',
  'min',
  'max',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sinh',
  'cosh',
  'tanh',
  'pi'
];

/** The module's own names (gamma, erf, …) come from its library, src/libs/maths. */
export const MATHS_NAMES = MATHS_CORE;
