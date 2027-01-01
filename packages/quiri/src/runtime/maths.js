// The maths module at run time: special functions, counting, more logarithms and roots, small helpers.
// This file is not imported as a module: its text is evaluated in the session's realm as one expression, on the
// module's first import (embed-runtime.mjs turns it into runtime/text-maths.ts). Every function takes dual numbers
// too (rt.ar.lift gives a function of one number its derivative), so derivatives go through them.
rt => {
  const ar = rt.ar,
    lift = ar.lift,
    prim = ar.prim,
    SQRT_PI = Math.sqrt(Math.PI);

  // gamma by Lanczos (g = 7, 9 terms: about 15 digits), with the reflection formula below 1/2; whole numbers up
  // to 171 exactly, as a product; its poles (0, -1, -2, ...) give NaN
  const C = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  const gammaN = x => {
    if (Number.isInteger(x)) {
      if (x <= 0) return NaN;
      if (x > 171) return Infinity;
      let p = 1;
      for (let i = 2; i < x; i++) p *= i;
      return p;
    }
    if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gammaN(1 - x));
    x -= 1;
    let a = C[0];
    const t = x + 7.5;
    for (let i = 1; i < 9; i++) a += C[i] / (x + i);
    return Math.sqrt(2 * Math.PI) * Math.pow(t, x + 0.5) * Math.exp(-t) * a;
  };
  const lgammaN = x => {
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgammaN(1 - x);
    x -= 1;
    let a = C[0];
    const t = x + 7.5;
    for (let i = 1; i < 9; i++) a += C[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  };
  // digamma and trigamma: shifted up past 12, then their asymptotic series; reflection below 0
  const digammaN = x => {
    if (x <= 0 && Number.isInteger(x)) return NaN;
    if (x < 0) return digammaN(1 - x) - Math.PI / Math.tan(Math.PI * x);
    let r = 0;
    while (x < 12) r -= 1 / x++;
    const f = 1 / (x * x);
    return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f * (1 / 132)))));
  };
  const trigammaN = x => {
    if (x <= 0 && Number.isInteger(x)) return NaN;
    if (x < 0) {
      const s = Math.sin(Math.PI * x);
      return (Math.PI * Math.PI) / (s * s) - trigammaN(1 - x);
    }
    let r = 0;
    while (x < 12) r += 1 / (x * x++);
    const f = 1 / (x * x);
    return r + 1 / x + f / 2 + (f / x) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f * (1 / 30))));
  };
  // erf by its series below 2; erfc by a continued fraction (Lentz) from 2 on, where the series would lose digits
  const erfSeries = x => {
    let s = 0,
      term = x;
    for (let n = 0; n < 200; n++) {
      const add = term / (2 * n + 1);
      s += add;
      if (Math.abs(add) < 1e-17 * Math.abs(s)) break;
      term *= (-x * x) / (n + 1);
    }
    return (2 / SQRT_PI) * s;
  };
  const erfcTail = x => {
    // erfc x = exp (-x²) / √π / (x + (1/2) / (x + 1 / (x + (3/2) / (x + ...))))
    let f = x,
      c = x,
      d = 0;
    for (let n = 1; n < 500; n++) {
      const a = n / 2;
      d = x + a * d;
      d = d === 0 ? 1e300 : 1 / d;
      c = x + a / c;
      if (c === 0) c = 1e-300;
      const delta = c * d;
      f *= delta;
      if (Math.abs(delta - 1) < 1e-16) break;
    }
    return Math.exp(-x * x) / SQRT_PI / f;
  };
  const erfcN = x => (x < 0 ? 2 - erfcN(-x) : x < 2 ? 1 - erfSeries(x) : erfcTail(x));
  const erfN = x => (Math.abs(x) < 2 ? erfSeries(x) : Math.sign(x) * (1 - erfcTail(Math.abs(x))));

  const m = {};
  m.trigamma = lift(trigammaN, () => NaN); // the third derivative of lgamma is not taken
  m.digamma = lift(digammaN, x => m.trigamma(x));
  m.gamma = lift(gammaN, x => ar.mul(m.gamma(x), m.digamma(x)));
  m.lgamma = lift(lgammaN, x => m.digamma(x));
  m.erf = lift(erfN, x => ar.mul(2 / SQRT_PI, ar.f.exp(ar.neg(ar.mul(x, x)))));
  m.erfc = lift(erfcN, x => ar.mul(-2 / SQRT_PI, ar.f.exp(ar.neg(ar.mul(x, x)))));
  m.log1p = lift(Math.log1p, x => ar.div(1, ar.add(1, x)));
  m.expm1 = lift(Math.expm1, x => ar.f.exp(x));
  m.log2 = lift(Math.log2, x => ar.div(1, ar.mul(x, Math.LN2)));
  m.cbrt = lift(Math.cbrt, x => {
    const c = m.cbrt(x);
    return ar.div(1, ar.mul(3, ar.mul(c, c)));
  });
  m.asinh = lift(Math.asinh, x => ar.div(1, ar.f.sqrt(ar.add(ar.mul(x, x), 1))));
  m.acosh = lift(Math.acosh, x => ar.div(1, ar.f.sqrt(ar.sub(ar.mul(x, x), 1))));
  m.atanh = lift(Math.atanh, x => ar.div(1, ar.sub(1, ar.mul(x, x))));
  m.beta = (a, b) =>
    typeof a === 'number' && typeof b === 'number'
      ? Math.exp(lgammaN(a) + lgammaN(b) - lgammaN(a + b))
      : ar.f.exp(ar.sub(ar.add(m.lgamma(a), m.lgamma(b)), m.lgamma(ar.add(a, b))));

  // counting: whole numbers exactly (as far as doubles go); anything else through gamma
  m.factorial = n => (typeof n === 'number' ? gammaN(n + 1) : m.gamma(ar.add(n, 1)));
  m.choose = (n, k) => {
    if (typeof n === 'number' && typeof k === 'number' && Number.isInteger(n) && Number.isInteger(k)) {
      if (k < 0 || k > n) return 0;
      k = Math.min(k, n - k);
      let r = 1;
      for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
      return Math.round(r);
    }
    const lg = x => m.lgamma(x);
    return ar.f.exp(ar.sub(lg(ar.add(n, 1)), ar.add(lg(ar.add(k, 1)), lg(ar.add(ar.sub(n, k), 1)))));
  };
  const gcdN = (a, b) => {
    a = Math.abs(Math.round(a));
    b = Math.abs(Math.round(b));
    while (b) [a, b] = [b, a % b];
    return a;
  };
  m.gcd = (a, b) => gcdN(prim(a), prim(b));
  m.lcm = (a, b) => {
    const x = Math.abs(Math.round(prim(a))),
      y = Math.abs(Math.round(prim(b)));
    return x && y ? (x / gcdN(x, y)) * y : 0;
  };

  // helpers
  m.hypot = (a, b) =>
    typeof a === 'number' && typeof b === 'number' ? Math.hypot(a, b) : ar.f.sqrt(ar.add(ar.mul(a, a), ar.mul(b, b)));
  m.clamp = (lo, hi, x) => (ar.lt(x, lo) ? lo : ar.lt(hi, x) ? hi : x);
  m.lerp = (a, b, t) => ar.add(a, ar.mul(ar.sub(b, a), t));
  m.mod = (a, b) =>
    typeof a === 'number' && typeof b === 'number'
      ? ((a % b) + b) % b
      : ar.sub(a, ar.mul(b, Math.floor(prim(a) / prim(b))));
  m.sign = x => Math.sign(prim(x));
  m.trunc = x => Math.trunc(prim(x));
  m.frac = x => (typeof x === 'number' ? x - Math.floor(x) : ar.sub(x, Math.floor(prim(x))));
  m.radians = d => ar.mul(d, Math.PI / 180);
  m.degrees = r => ar.mul(r, 180 / Math.PI);
  return m;
};
