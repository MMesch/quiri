// The bayes module at run time: distributions, Sample and Score handlers, inference.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant BAYES_RUNTIME in runtime/text.ts.
rt => {
  const SEED = 20261222;
  const gen = s => {
    let a = s >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  let R = gen(SEED);
  const fresh = () => {
    R = gen(SEED);
  };
  const u01 = () => {
    let u = R();
    while (u === 0) u = R();
    return u;
  };
  const LOG2PI = Math.log(2 * Math.PI);
  const lgamma = x => {
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
    const g = 7,
      c = [
        0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
        12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
      ];
    x -= 1;
    let a = c[0];
    const t = x + g + 0.5;
    for (let i = 1; i < 9; i++) a += c[i] / (x + i);
    return 0.5 * LOG2PI + (x + 0.5) * Math.log(t) - t + Math.log(a);
  };
  const isInt = x => typeof x === 'number' && Number.isInteger(x);
  const gauss = () => Math.sqrt(-2 * Math.log(u01())) * Math.cos(2 * Math.PI * R());
  const gammaS = k => {
    if (k < 1) return gammaS(k + 1) * Math.pow(u01(), 1 / k);
    const d = k - 1 / 3,
      c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x, v;
      do {
        x = gauss();
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = u01();
      if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  const poissonS = l => {
    if (l < 30) {
      const L = Math.exp(-l);
      let k = 0,
        p = 1;
      do {
        k++;
        p *= R();
      } while (p > L);
      return k - 1;
    }
    const sl = Math.sqrt(l),
      b = 0.931 + 2.53 * sl,
      a = -0.059 + 0.02483 * b,
      inv = 1.1239 + 1.1328 / (b - 3.4),
      vr = 0.9277 - 3.6224 / (b - 2),
      ll = Math.log(l);
    for (;;) {
      const u = R() - 0.5,
        v = u01(),
        us = 0.5 - Math.abs(u),
        k = Math.floor(((2 * a) / us + b) * u + l + 0.43);
      if (us >= 0.07 && v <= vr) return k;
      if (k < 0 || (us < 0.013 && v > us)) continue;
      if (Math.log(v) + Math.log(inv) - Math.log(a / (us * us) + b) <= -l + k * ll - lgamma(k + 1)) return k;
    }
  };
  // Densities are written with $rt.ar arithmetic, so parameters and values may be dual numbers: that is how
  // hmc gets the gradient of a model's log density. Names and range checks use the plain values.
  const P = x => rt.ar.prim(x);
  const nm = x => rt.num(P(x));
  function Dist(name, s, lp, sup, lo, hi) {
    this.nm = name;
    this.s = s;
    this.lp0 = lp;
    this.sup = sup;
    this.lo = lo;
    this.hi = hi;
  }
  Object.defineProperty(Dist.prototype, '$dist', {
    get() {
      return typeof this.nm === 'function' ? this.nm() : this.nm;
    }
  }); // the name is only written out when shown
  Dist.prototype.lp = function (x) {
    const v = this.lp0(x);
    return Number.isNaN(P(v)) ? -Infinity : v;
  };
  const dist = (name, s, lp, sup, lo, hi) => new Dist(name, s, lp, sup, lo, hi);
  const digamma = x => {
    let r = 0;
    while (x < 6) {
      r -= 1 / x;
      x += 1;
    }
    const f = 1 / (x * x);
    return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
  };
  const lg = x => (typeof x === 'number' ? lgamma(x) : rt.ar.liftWith(lgamma, digamma)(x));
  const L = x => rt.ar.f.log(x),
    add = (a, c) => rt.ar.add(a, c),
    sub = (a, c) => rt.ar.sub(a, c),
    mul = (a, c) => rt.ar.mul(a, c),
    dv = (a, c) => rt.ar.div(a, c);
  const need = (ok, msg) => {
    if (!ok) throw new Error(msg);
  };
  const b = {
    bernoulli: p =>
      dist(
        () => 'bernoulli ' + nm(p),
        () => R() < P(p),
        x => L(x ? p : sub(1, p)),
        () => [true, false]
      ),
    uniform: (lo, hi) => {
      need(P(hi) > P(lo), 'uniform: the upper end (' + nm(hi) + ') must be above the lower end (' + nm(lo) + ')');
      return dist(
        () => 'uniform ' + nm(lo) + ' ' + nm(hi),
        () => P(lo) + (P(hi) - P(lo)) * R(),
        x => (P(x) >= P(lo) && P(x) <= P(hi) ? rt.ar.neg(L(sub(hi, lo))) : -Infinity),
        null,
        lo,
        hi
      );
    },
    normal: (m, s) =>
      dist(
        () => 'normal ' + nm(m) + ' ' + nm(s),
        () => P(m) + P(s) * gauss(),
        x => {
          const z = dv(sub(x, m), s);
          return sub(sub(mul(-0.5, mul(z, z)), L(s)), 0.5 * LOG2PI);
        },
        null,
        -Infinity,
        Infinity
      ),
    beta: (a, c) =>
      dist(
        () => 'beta ' + nm(a) + ' ' + nm(c),
        () => {
          const x = gammaS(P(a)),
            y = gammaS(P(c));
          return x / (x + y);
        },
        x => {
          const lb = sub(add(lg(a), lg(c)), lg(add(a, c)));
          const xv = P(x);
          return xv > 0 && xv < 1
            ? sub(add(mul(sub(a, 1), L(x)), mul(sub(c, 1), L(sub(1, x)))), lb)
            : (xv === 0 && P(a) === 1) || (xv === 1 && P(c) === 1)
              ? rt.ar.neg(lb)
              : -Infinity;
        },
        null,
        0,
        1
      ),
    gamma: (k, t) =>
      dist(
        () => 'gamma ' + nm(k) + ' ' + nm(t),
        () => gammaS(P(k)) * P(t),
        x => (P(x) > 0 ? sub(sub(sub(mul(sub(k, 1), L(x)), dv(x, t)), lg(k)), mul(k, L(t))) : -Infinity),
        null,
        0,
        Infinity
      ),
    exponential: r =>
      dist(
        () => 'exponential ' + nm(r),
        () => -Math.log(u01()) / P(r),
        x => (P(x) >= 0 ? sub(L(r), mul(r, x)) : -Infinity),
        null,
        0,
        Infinity
      ),
    poisson: l =>
      dist(
        () => 'poisson ' + nm(l),
        () => poissonS(P(l)),
        x => (isInt(x) && x >= 0 ? sub(sub(mul(x, L(l)), l), lgamma(x + 1)) : -Infinity),
        null
      ),
    binomial: (n, p) => {
      need(isInt(n), 'binomial: the number of trials must be a whole number, not ' + nm(n));
      const pv = P(p);
      return dist(
        () => 'binomial ' + n + ' ' + nm(p),
        () => {
          let u = R(),
            k = 0,
            q = Math.pow(1 - pv, n);
          if (pv === 1) return n;
          const r = pv / (1 - pv);
          while (u > q && k < n) {
            u -= q;
            k++;
            q *= (r * (n - k + 1)) / k;
          }
          return k;
        },
        x =>
          isInt(x) && x >= 0 && x <= n
            ? add(
                lgamma(n + 1) - lgamma(x + 1) - lgamma(n - x + 1),
                add(
                  pv === 0 ? (x === 0 ? 0 : -Infinity) : mul(x, L(p)),
                  pv === 1 ? (x === n ? 0 : -Infinity) : mul(n - x, L(sub(1, p)))
                )
              )
            : -Infinity,
        () => Array.from({ length: n + 1 }, (_, i) => i)
      );
    },
    categorical: (ws, xs) => {
      need(ws.length === xs.length, 'categorical: ' + ws.length + ' weights for ' + xs.length + ' values');
      need(xs.length > 0, 'categorical: no values to draw from');
      need(
        ws.every(w => P(w) >= 0),
        'categorical: weights must not be negative'
      );
      const tot = ws.reduce((a, c) => add(a, c), 0);
      need(P(tot) > 0, 'categorical: the weights add up to 0');
      const ps = ws.map(w => dv(w, tot));
      return dist(
        'categorical',
        () => {
          let u = R();
          for (let i = 0; i < ps.length; i++) {
            u -= P(ps[i]);
            if (u < 0) return xs[i];
          }
          return xs[xs.length - 1];
        },
        x => {
          let p = 0;
          xs.forEach((v, i) => {
            if (rt.eq(v, x)) p = add(p, ps[i]);
          });
          return L(p);
        },
        () => {
          const out = [];
          xs.forEach(v => {
            if (!out.some(o => rt.eq(o, v))) out.push(v);
          });
          return out;
        }
      );
    }
  };
  const merge = ps => {
    const out = [],
      key = new Map();
    for (const r of ps) {
      const k = rt.show(r.value, 1);
      const o = key.get(k);
      if (o) o.p += r.p;
      else {
        const c = { p: r.p, value: r.value };
        key.set(k, c);
        out.push(c);
      }
    }
    return out;
  };
  // for the inference code (libs/bayes, written in quiri): the generator, which a new inference resets,
  // and results with equal values merged (by their printed form) keeping the first one's place
  b.random = () => R();
  b.gauss = gauss;
  b.fresh = fresh;
  b.merge = merge;
  return b;
};
