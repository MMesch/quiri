// Automatic differentiation: dual numbers (forward) and tapes (reverse), with units.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant AD_RUNTIME in runtime/text.ts.
rt => {
  let TAG = 0;
  function D(t, v, d) {
    this.t = t;
    this.v = v;
    this.d = d;
  }
  D.prototype.$dual = true;
  D.prototype.valueOf = function () {
    throw new Error(
      'a derivative went through an operation that cannot follow it (only quiri arithmetic and the core math functions can): take the derivative of simpler code, or tell us which step it was'
    );
  };
  const isD = x => x instanceof D;
  // reverse mode: a node on the active tape; each node remembers up to two parents and the local slopes
  let T = null;
  function N(v, pa, wa, pb, wb) {
    this.v = v;
    this.i = T.v.length;
    T.v.push(v);
    T.pa.push(pa);
    T.wa.push(wa);
    T.pb.push(pb);
    T.wb.push(wb);
  }
  N.prototype.valueOf = D.prototype.valueOf;
  N.prototype.$dual = true;
  const isN = x => x instanceof N;
  const ix = x => (isN(x) ? x.i : -1),
    vv = x => (isN(x) ? x.v : x);
  const noMix = () => {
    throw new Error(
      'a gradient and a derivative met in one calculation: take the gradient of plain numbers, or nest them the other way round'
    );
  };
  const rv = {
    add: (a, b) => new N(vv(a) + vv(b), ix(a), 1, ix(b), 1),
    sub: (a, b) => new N(vv(a) - vv(b), ix(a), 1, ix(b), -1),
    mul: (a, b) => {
      const x = vv(a),
        y = vv(b);
      return new N(x * y, ix(a), y, ix(b), x);
    },
    div: (a, b) => {
      const x = vv(a),
        y = vv(b);
      return new N(x / y, ix(a), 1 / y, ix(b), -x / (y * y));
    },
    pow: (a, b) => {
      const x = vv(a),
        y = vv(b),
        p = x ** y;
      return new N(p, ix(a), y === 0 ? 0 : y * x ** (y - 1), ix(b), isN(b) ? p * Math.log(x) : 0);
    }
  };
  const prim = x => {
    while (isD(x)) x = x.v;
    return isN(x) ? x.v : x;
  };
  const tagOf = (a, b) => Math.max(isD(a) ? a.t : -1, isD(b) ? b.t : -1);
  const part = (x, t) => (isD(x) && x.t === t ? [x.v, x.d] : [x, 0]);
  const mk = (t, v, d) => (d === 0 ? v : new D(t, v, d));
  // A gradient carries all its partial derivatives at once: the derivative part is then a vector (V) of them,
  // so one run of a function gives its whole gradient.
  function V(a) {
    this.a = a;
  }
  const isV = x => x instanceof V;
  const vmap2 = (x, y, f) => {
    const a = isV(x) ? x.a : null,
      b = isV(y) ? y.a : null,
      n = (a || b).length,
      o = new Array(n);
    for (let i = 0; i < n; i++) o[i] = f(a ? a[i] : x, b ? b[i] : y);
    return new V(o);
  };
  const vplus = (p, q) => (typeof p === 'number' && typeof q === 'number' ? p + q : ar.add(p, q)),
    vminus = (p, q) => (typeof p === 'number' && typeof q === 'number' ? p - q : ar.sub(p, q));
  const vscale = (x, k) => {
    const o = new Array(x.a.length);
    for (let i = 0; i < o.length; i++)
      o[i] = typeof k === 'number' && typeof x.a[i] === 'number' ? x.a[i] * k : ar.mul(x.a[i], k);
    return new V(o);
  };
  const vk = x => x;
  const ar = {};
  // complex numbers: a real and an imaginary part, each a number or a dual (so derivatives go through them)
  function C(re, im) {
    this.re = re;
    this.im = im;
  }
  C.prototype.$cx = true;
  const isC = x => x !== null && typeof x === 'object' && x.$cx === true;
  const Re = x => (isC(x) ? x.re : x),
    Im = x => (isC(x) ? x.im : 0);
  const cxo = {
    add: (a, b) => new C(ar.add(Re(a), Re(b)), ar.add(Im(a), Im(b))),
    sub: (a, b) => new C(ar.sub(Re(a), Re(b)), ar.sub(Im(a), Im(b))),
    mul: (a, b) => {
      const p = Re(a),
        q = Im(a),
        r = Re(b),
        s = Im(b);
      return new C(ar.sub(ar.mul(p, r), ar.mul(q, s)), ar.add(ar.mul(p, s), ar.mul(q, r)));
    },
    div: (a, b) => {
      const p = Re(a),
        q = Im(a),
        r = Re(b),
        s = Im(b),
        m = ar.add(ar.mul(r, r), ar.mul(s, s));
      return new C(ar.div(ar.add(ar.mul(p, r), ar.mul(q, s)), m), ar.div(ar.sub(ar.mul(q, r), ar.mul(p, s)), m));
    },
    pow: (a, n) => {
      const k = prim(n);
      if (Number.isInteger(k) && !isD(n) && !isN(n)) {
        let r = new C(1, 0),
          b = a,
          e = Math.abs(k);
        while (e) {
          if (e & 1) r = cxo.mul(r, b);
          b = cxo.mul(b, b);
          e >>= 1;
        }
        return k < 0 ? cxo.div(1, r) : r;
      }
      const m = ar.pow(ar.abs2(a), ar.div(n, 2)),
        t = ar.mul(ar.atan2(Im(a), Re(a)), n);
      return new C(ar.mul(m, f1.cos(t)), ar.mul(m, f1.sin(t)));
    }
  };
  ar.cx = (re, im) => new C(re, im);
  ar.isC = isC;
  ar.re = Re;
  ar.im = Im;
  ar.conj = x => (isC(x) ? new C(x.re, ar.neg(x.im)) : x);
  ar.abs2 = x => (isC(x) ? ar.add(ar.mul(x.re, x.re), ar.mul(x.im, x.im)) : ar.mul(x, x));
  ar.cis = t => new C(f1.cos(t), f1.sin(t));
  ar.phase = x => ar.atan2(Im(x), Re(x));
  // records add field by field; values of a type of the notebook's own use its instance of Additive (classes.ts)
  const isRec = x => {
    if (x === null || typeof x !== 'object' || Array.isArray(x) || x.$ !== undefined || x.$mat) return false;
    const p = Object.getPrototypeOf(x);
    return p === null || Object.getPrototypeOf(p) === null;
  };
  const isAdt = x => x !== null && typeof x === 'object' && typeof x.$ === 'string';
  const recMap = (a, f) => {
    const o = {};
    for (const k in a) o[k] = f(a[k], k);
    return o;
  };
  // vectors of plain numbers (no derivatives, complex numbers or records inside): one loop, no calls per element
  const numArr = a => {
    for (let i = 0; i < a.length; i++) if (typeof a[i] !== 'number') return false;
    return true;
  };
  const fast2 = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && numArr(a) && numArr(b);
  const scaled = (x, k) =>
    typeof k === 'number' && Array.isArray(x) && numArr(x)
      ? (() => {
          const o = x.slice();
          for (let i = 0; i < o.length; i++) o[i] *= k;
          return o;
        })()
      : Array.isArray(x)
        ? x.map(y => ar.mul(y, k))
        : x.$mat
          ? rt.mat(
              x.rows,
              x.cols,
              x.d.map(y => ar.mul(y, k))
            )
          : recMap(x, y => ar.mul(y, k));
  const container = x => Array.isArray(x) || (x !== null && typeof x === 'object' && (x.$mat || isRec(x)));
  ar.isNum = x => typeof x === 'number' || isD(x) || isN(x) || isV(x);
  ar.add = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a + b;
    if (fast2(a, b)) {
      const o = a.slice();
      for (let i = 0; i < o.length; i++) o[i] += b[i];
      return o;
    }
    if (isC(a) || isC(b)) return cxo.add(a, b);
    if (isAdt(a)) return rt.classOp('add', a)(a)(b);
    if (isRec(a)) return recMap(a, (x, k) => ar.add(x, b[k]));
    if (Array.isArray(a)) return a.map((x, i) => ar.add(x, Array.isArray(b) ? b[i] : b));
    if (a && a.$mat)
      return rt.mat(
        a.rows,
        a.cols,
        a.d.map((x, i) => ar.add(x, b.d[i]))
      );
    if (isN(a) || isN(b)) {
      if (isD(a) || isD(b)) noMix();
      return rv.add(a, b);
    }
    if (isV(a) || isV(b)) return b === 0 ? a : a === 0 ? b : vmap2(a, b, vplus);
    const t = tagOf(a, b),
      [av, ad] = part(a, t),
      [bv, bd] = part(b, t);
    return mk(t, ar.add(av, bv), ar.add(ad, bd));
  };
  ar.sub = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    if (fast2(a, b)) {
      const o = a.slice();
      for (let i = 0; i < o.length; i++) o[i] -= b[i];
      return o;
    }
    if (isC(a) || isC(b)) return cxo.sub(a, b);
    if (isAdt(a)) return rt.classOp('add', a)(a)(rt.classOp('negate', b)(b));
    if (isRec(a)) return recMap(a, (x, k) => ar.sub(x, b[k]));
    if (Array.isArray(a)) return a.map((x, i) => ar.sub(x, Array.isArray(b) ? b[i] : b));
    if (a && a.$mat)
      return rt.mat(
        a.rows,
        a.cols,
        a.d.map((x, i) => ar.sub(x, b.d[i]))
      );
    if (isN(a) || isN(b)) {
      if (isD(a) || isD(b)) noMix();
      return rv.sub(a, b);
    }
    if (isV(a) || isV(b)) return b === 0 ? a : vmap2(a, b, vminus);
    const t = tagOf(a, b),
      [av, ad] = part(a, t),
      [bv, bd] = part(b, t);
    return mk(t, ar.sub(av, bv), ar.sub(ad, bd));
  };
  ar.mul = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a * b;
    if (container(b)) return scaled(b, a);
    if (container(a)) return scaled(a, b);
    if (isC(a) || isC(b)) return cxo.mul(a, b);
    if (isN(a) || isN(b)) {
      if (isD(a) || isD(b)) noMix();
      return rv.mul(a, b);
    }
    if (isV(a)) return b === 0 ? 0 : vscale(a, vk(b, '*'));
    if (isV(b)) return a === 0 ? 0 : vscale(b, vk(a, '*'));
    const t = tagOf(a, b),
      [av, ad] = part(a, t),
      [bv, bd] = part(b, t);
    return mk(t, ar.mul(av, bv), ar.add(ar.mul(ad, bv), ar.mul(av, bd)));
  };
  ar.div = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a / b;
    if (container(a)) return scaled(a, ar.div(1, b));
    if (isC(a) || isC(b)) return cxo.div(a, b);
    if (isN(a) || isN(b)) {
      if (isD(a) || isD(b)) noMix();
      return rv.div(a, b);
    }
    if (isV(a)) return vscale(a, ar.div(1, b));
    const t = tagOf(a, b),
      [av, ad] = part(a, t),
      [bv, bd] = part(b, t);
    const q = ar.div(av, bv);
    return mk(t, q, ar.div(ar.sub(ad, ar.mul(q, bd)), bv));
  };
  ar.neg = a =>
    typeof a === 'number'
      ? -a
      : Array.isArray(a) && numArr(a)
        ? a.map(x => -x)
        : isC(a)
          ? new C(ar.neg(a.re), ar.neg(a.im))
          : isAdt(a)
            ? rt.classOp('negate', a)(a)
            : isRec(a)
              ? recMap(a, ar.neg)
              : Array.isArray(a)
                ? a.map(ar.neg)
                : a && a.$mat
                  ? rt.mat(a.rows, a.cols, a.d.map(ar.neg))
                  : isN(a)
                    ? new N(-a.v, a.i, -1, -1, 0)
                    : isV(a)
                      ? vscale(a, -1)
                      : new D(a.t, ar.neg(a.v), ar.neg(a.d));
  ar.pow = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a ** b;
    if (isC(a)) return cxo.pow(a, b);
    if (isN(a) || isN(b)) {
      if (isD(a) || isD(b)) noMix();
      return rv.pow(a, b);
    }
    const t = tagOf(a, b),
      [av, ad] = part(a, t),
      [bv, bd] = part(b, t);
    const p = ar.pow(av, bv);
    let d = 0;
    if (ad !== 0) d = ar.mul(ad, ar.mul(bv, ar.pow(av, ar.sub(bv, 1))));
    if (bd !== 0) d = ar.add(d, ar.mul(bd, ar.mul(p, f1.log(av))));
    return mk(t, p, d);
  };
  ar.lt = (a, b) => prim(a) < prim(b);
  ar.le = (a, b) => prim(a) <= prim(b);
  ar.gt = (a, b) => prim(a) > prim(b);
  ar.ge = (a, b) => prim(a) >= prim(b);
  // one-argument functions: value, and derivative in terms of x (both may be duals)
  const lift = (f, df) => {
    const g = x => {
      if (typeof x === 'number') return f(x);
      if (isN(x)) return new N(f(x.v), x.i, df(x.v), -1, 0);
      return new D(x.t, g(x.v), ar.mul(x.d, df(x.v)));
    };
    return g;
  };
  ar.lift = lift; // for the maths module's functions (runtime/maths.js)
  const f1 = {};
  f1.exp = lift(Math.exp, x => f1.exp(x));
  f1.log = lift(Math.log, x => ar.div(1, x));
  f1.sqrt = lift(Math.sqrt, x => ar.div(0.5, f1.sqrt(x)));
  f1.sin = lift(Math.sin, x => f1.cos(x));
  f1.cos = lift(Math.cos, x => ar.neg(f1.sin(x)));
  f1.tan = lift(Math.tan, x => {
    const c = f1.cos(x);
    return ar.div(1, ar.mul(c, c));
  });
  f1.atan = lift(Math.atan, x => ar.div(1, ar.add(1, ar.mul(x, x))));
  f1.asin = lift(Math.asin, x => ar.div(1, f1.sqrt(ar.sub(1, ar.mul(x, x)))));
  f1.acos = lift(Math.acos, x => ar.neg(ar.div(1, f1.sqrt(ar.sub(1, ar.mul(x, x))))));
  f1.sinh = lift(Math.sinh, x => f1.cosh(x));
  f1.cosh = lift(Math.cosh, x => f1.sinh(x));
  f1.tanh = lift(Math.tanh, x => {
    const c = f1.cosh(x);
    return ar.div(1, ar.mul(c, c));
  });
  f1.log10 = lift(Math.log10, x => ar.div(1, ar.mul(x, Math.LN10)));
  const absR = lift(Math.abs, x => (prim(x) < 0 ? -1 : 1));
  f1.abs = x => (isC(x) ? f1.sqrt(ar.abs2(x)) : absR(x));
  f1.floor = x => Math.floor(prim(x));
  f1.ceil = x => Math.ceil(prim(x));
  f1.round = x => Math.round(prim(x));
  ar.f = f1;
  ar.atan2 = (y, x) => {
    if (typeof y === 'number' && typeof x === 'number') return Math.atan2(y, x);
    if (isN(y) || isN(x)) {
      const a = vv(y),
        c = vv(x),
        r = a * a + c * c;
      return new N(Math.atan2(a, c), ix(y), c / r, ix(x), -a / r);
    }
    const t = tagOf(y, x),
      [yv, yd] = part(y, t),
      [xv, xd] = part(x, t);
    return mk(
      t,
      ar.atan2(yv, xv),
      ar.div(ar.sub(ar.mul(xv, yd), ar.mul(yv, xd)), ar.add(ar.mul(xv, xv), ar.mul(yv, yv)))
    );
  };
  ar.sum = xs => {
    if (!xs.length) return 0;
    let s = xs[0];
    for (let i = 1; i < xs.length; i++) {
      const x = xs[i];
      s = typeof s === 'number' && typeof x === 'number' ? s + x : ar.add(s, x);
    }
    return s;
  };
  ar.extreme = (xs, sgn) => {
    let b = xs[0];
    for (const x of xs) if (sgn > 0 ? ar.gt(x, b) : ar.lt(x, b)) b = x;
    return b;
  };
  ar.isDual = x => isD(x) || isN(x);
  ar.prim = prim;
  ar.variance = xs => {
    const n = xs.length,
      m = ar.div(ar.sum(xs), n);
    let s = 0;
    for (const x of xs) {
      const d = ar.sub(x, m);
      s = ar.add(s, ar.mul(d, d));
    }
    return ar.div(s, n - 1);
  };
  ar.correlation = (xs, ys) => {
    const n = xs.length,
      mx = ar.div(ar.sum(xs), n),
      my = ar.div(ar.sum(ys), n);
    let sxy = 0,
      sxx = 0,
      syy = 0;
    for (let i = 0; i < n; i++) {
      const dx = ar.sub(xs[i], mx),
        dy = ar.sub(ys[i], my);
      sxy = ar.add(sxy, ar.mul(dx, dy));
      sxx = ar.add(sxx, ar.mul(dx, dx));
      syy = ar.add(syy, ar.mul(dy, dy));
    }
    return ar.div(sxy, f1.sqrt(ar.mul(sxx, syy)));
  };
  // a function with a known derivative on plain numbers (second derivatives through it are not followed)
  ar.liftWith = (f, df) => lift(f, x => df(prim(x)));
  // the derivative of f at x: run f on x + ε, read the ε part
  const dpart = (y, t) => (isD(y) && y.t === t ? y.d : 0);
  const vpart = (y, t) => (isD(y) && y.t === t ? y.v : y);
  ar.derivative = (f, x) => {
    const t = ++TAG;
    try {
      return dpart(f(new D(t, x, 1)), t);
    } finally {
      TAG--;
    }
  };
  ar.gradient = (f, xs) => ar.valueAndGradient(f, xs).g;
  // both at once, in one run: each input carries a unit vector as its derivative part
  ar.valueAndGradient = (f, xs) => {
    const n = xs.length;
    if (!n) return { v: f(xs), g: [] };
    if (T === null && xs.every(x => typeof x === 'number')) {
      // reverse mode: one run, one pass back
      T = { v: [], pa: [], wa: [], pb: [], wb: [] };
      try {
        const ins = xs.map(x => new N(x, -1, 0, -1, 0)),
          y = f(ins);
        if (isD(y)) noMix();
        if (!isN(y)) return { v: y, g: xs.map(() => 0) };
        const adj = new Float64Array(T.v.length);
        adj[y.i] = 1;
        for (let k = y.i; k >= n; k--) {
          const a = adj[k];
          if (a === 0) continue;
          const p = T.pa[k],
            q = T.pb[k];
          if (p >= 0) adj[p] += a * T.wa[k];
          if (q >= 0) adj[q] += a * T.wb[k];
        }
        return { v: y.v, g: Array.from(adj.subarray(0, n)) };
      } finally {
        T = null;
      }
    }
    const t = ++TAG;
    try {
      const y = f(
        xs.map((x, i) => {
          const e = new Array(n).fill(0);
          e[i] = 1;
          return new D(t, x, new V(e));
        })
      );
      const d = dpart(y, t);
      return { v: vpart(y, t), g: isV(d) ? Array.from(d.a) : xs.map(() => 0) };
    } finally {
      TAG--;
    }
  };
  // BFGS with a backtracking line search: for fits with a handful of parameters
  ar.minimize = (f, x0) => {
    const n = x0.length;
    let x = x0.slice(),
      { v: fx, g } = ar.valueAndGradient(f, x);
    if (!isFinite(fx)) throw new Error('minimize: the function is not finite at the starting point (' + fx + ')');
    let H = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
    for (let it = 0; it < 500; it++) {
      const gn = Math.sqrt(g.reduce((s, a) => s + a * a, 0));
      if (gn < 1e-9 * (1 + Math.abs(fx))) break;
      let p = H.map(r => -r.reduce((s, h, j) => s + h * g[j], 0));
      let slope = p.reduce((s, a, i) => s + a * g[i], 0);
      if (!(slope < 0)) {
        H = H.map((r, i) => r.map((_, j) => (i === j ? 1 : 0)));
        p = g.map(a => -a);
        slope = -gn * gn;
      }
      let a = 1,
        xn,
        fn;
      for (let k = 0; k < 60; k++) {
        xn = x.map((xi, i) => xi + a * p[i]);
        fn = f(xn);
        if (isFinite(fn) && fn <= fx + 1e-4 * a * slope) break;
        a /= 2;
      }
      if (!(fn < fx)) break;
      const r = ar.valueAndGradient(f, xn),
        s = xn.map((xi, i) => xi - x[i]),
        y = r.g.map((gi, i) => gi - g[i]),
        sy = s.reduce((t, si, i) => t + si * y[i], 0);
      if (sy > 1e-12) {
        const Hy = H.map(row => row.reduce((t, h, j) => t + h * y[j], 0)),
          yHy = y.reduce((t, yi, i) => t + yi * Hy[i], 0);
        H = H.map((row, i) =>
          row.map((h, j) => h + ((sy + yHy) * s[i] * s[j]) / (sy * sy) - (Hy[i] * s[j] + s[i] * Hy[j]) / sy)
        );
      }
      x = xn;
      fx = r.v;
      g = r.g;
    }
    return x;
  };
  // small enough for the engine to inline: plain numbers in place, anything else (dual numbers, vectors,
  // units' values) through ar. Generated code calls these for every operator (codegen INLINE_NUM).
  ar.nadd = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a + b : ar.add(a, b));
  ar.nsub = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : ar.sub(a, b));
  ar.nmul = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a * b : ar.mul(a, b));
  ar.ndiv = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a / b : ar.div(a, b));
  ar.nlt = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a < b : ar.lt(a, b));
  ar.nle = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a <= b : ar.le(a, b));
  ar.ngt = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a > b : ar.gt(a, b));
  ar.nge = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a >= b : ar.ge(a, b));
  ar.neq = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a === b || (a !== a && b !== b) : rt.eq(a, b));
  ar.nsq = t => (typeof t === 'number' ? t * t : ar.pow(t, 2));
  return ar;
};
