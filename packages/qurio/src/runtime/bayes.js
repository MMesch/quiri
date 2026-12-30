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
  const STOP = {};
  // run the model once: draws answered by sample(d), factors given to factor(s)
  const run = (m, sample, factor) =>
    rt.h('Sample', 0, { Sample: [1, d => sample(d)] }, () =>
      rt.h(
        'Factor',
        0,
        {
          Factor: [
            1,
            s => {
              factor(s);
              return undefined;
            }
          ]
        },
        () => m(undefined)
      )
    );
  const finish = (items, what) => {
    const mx = Math.max(...items.map(r => r.lw));
    need(mx > -Infinity, what + ': every run was ruled out by the observations (all weights are 0)');
    const ws = items.map(r => Math.exp(r.lw - mx)),
      tot = ws.reduce((a, c) => a + c, 0);
    return items.map((r, i) => ({ p: ws[i] / tot, value: r.value }));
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
  b.enumerate = m => {
    const done = [],
      stack = [[]];
    let runs = 0;
    while (stack.length) {
      const path = stack.pop();
      if (++runs > 200000) throw new Error('enumerate: more than 200000 paths; use importance, mh or smc');
      let pos = 0,
        lw = 0;
      const taken = [];
      try {
        const value = run(
          m,
          d => {
            need(
              d.sup,
              'enumerate needs choices with finitely many outcomes, and ' +
                d.$dist +
                ' has infinitely many: use importance, mh or smc'
            );
            const sup = d.sup();
            const k = pos < path.length ? path[pos] : 0;
            if (pos >= path.length) for (let j = sup.length - 1; j >= 1; j--) stack.push([...taken, j]);
            taken.push(k);
            pos++;
            const v = sup[k];
            lw += d.lp(v);
            if (lw === -Infinity) throw STOP;
            return v;
          },
          s => {
            lw += s;
            if (lw === -Infinity) throw STOP;
          }
        );
        done.push({ lw, value });
      } catch (x) {
        if (x !== STOP) throw x;
      }
    }
    return merge(finish(done, 'enumerate'));
  };
  b.importance = (n, m) => {
    fresh();
    const items = [];
    for (let i = 0; i < n; i++) {
      let lw = 0;
      const value = run(
        m,
        d => d.s(),
        s => {
          lw += s;
        }
      );
      items.push({ lw, value });
    }
    return merge(finish(items, 'importance'));
  };
  b.rejection = (n, m) => {
    fresh();
    const out = [];
    let tries = 0;
    const max = Math.max(100000, 1000 * n);
    while (out.length < n) {
      if (++tries > max)
        throw new Error(
          'rejection: only ' +
            out.length +
            ' of ' +
            n +
            ' runs accepted in ' +
            max +
            ' tries; the observations are too unlikely for rejection: use importance, mh or smc'
        );
      let lw = 0;
      const value = run(
        m,
        d => d.s(),
        s => {
          need(
            s <= 0,
            'rejection needs factors of at most 0 (conditions, or observations of discrete values), not ' +
              rt.num(s) +
              ': use importance, mh or smc'
          );
          lw += s;
        }
      );
      if (lw === 0 || Math.log(R()) < lw) out.push(value);
    }
    return merge(out.map(v => ({ p: 1 / n, value: v })));
  };
  // Metropolis-Hastings over the trace: change one draw, rerun, keep the others where they still fit
  const traced = (m, old, site, nv) => {
    const tr = [];
    let fac = 0,
      freshLp = 0,
      pos = 0;
    const used = new Set();
    const value = run(
      m,
      d => {
        const k = pos++;
        let v;
        if (k === site) v = nv;
        else if (old && k < old.length && d.lp(old[k].v) > -Infinity) {
          v = old[k].v;
          used.add(k);
        } else {
          v = d.s();
          freshLp += d.lp(v);
        }
        tr.push({ d, v, lp: d.lp(v) });
        return v;
      },
      s => {
        fac += s;
      }
    );
    let staleLp = 0;
    if (old)
      old.forEach((e, k) => {
        if (k !== site && !used.has(k)) staleLp += e.lp;
      });
    const score = tr.reduce((a, e) => a + e.lp, 0) + fac;
    return { tr, value, score, freshLp, staleLp };
  };
  // A draw from a distribution with finitely many outcomes is proposed again from that distribution (as in
  // WebPPL and monad-bayes); a continuous one takes a random-walk step, whose size adapts during burn-in.
  b.mh = (n, m) => {
    fresh();
    let cur = null;
    for (let i = 0; i < 1000 && !(cur && cur.score > -Infinity); i++) cur = traced(m, null, -1, undefined);
    need(
      cur.score > -Infinity,
      'mh: the model ruled out all of 1000 runs from its prior; check its observations, or use smc'
    );
    const burn = Math.max(200, Math.floor(n / 4)),
      out = [],
      step = [];
    for (let it = 0; it < burn + n; it++) {
      if (cur.tr.length) {
        const site = Math.floor(R() * cur.tr.length),
          e = cur.tr[site],
          walk = !e.d.sup && typeof e.v === 'number';
        if (walk && step[site] === undefined) step[site] = Math.max(Math.abs(e.v) * 0.1, 0.1);
        const nv = walk ? e.v + step[site] * gauss() : e.d.s();
        if (walk && e.d.lp(nv) === -Infinity) {
          if (it < burn) step[site] *= Math.exp(-0.44 * 0.2);
          if (it >= burn) out.push({ p: 1 / n, value: cur.value });
          continue;
        } // a step outside the distribution's range
        const prop = traced(m, cur.tr, site, nv);
        const q = walk ? 0 : e.lp - e.d.lp(nv); // a random walk is symmetric
        const a =
          prop.score -
          cur.score +
          Math.log(cur.tr.length / Math.max(1, prop.tr.length)) +
          q +
          prop.staleLp -
          prop.freshLp;
        const ok = prop.score > -Infinity && (a >= 0 || Math.log(R()) < a);
        if (walk && it < burn) step[site] *= Math.exp(((ok ? 1 : 0) - 0.44) * 0.2);
        if (ok) cur = prop;
      }
      if (it >= burn) out.push({ p: 1 / n, value: cur.value });
    }
    return merge(out);
  };
  // Sequential Monte Carlo: each particle runs to its next observation, then the particles are resampled.
  // With moves > 0 (resample-move, as monad-bayes's rmsmc), each particle then takes Metropolis-Hastings
  // steps on the draws made so far, aimed at the observations so far: this keeps fixed unknowns (a slope,
  // a spread) from collapsing onto the few values the first particles happened to draw.
  const prefix = (m, vals, site, nv, k) => {
    const tr = [];
    let pos = 0,
      fc = 0,
      fac = 0,
      freshLp = 0,
      done = false,
      value;
    const used = new Set();
    try {
      value = run(
        m,
        d => {
          const i = pos++;
          let v;
          if (i === site) v = nv;
          else if (i < vals.length && P(d.lp(vals[i])) > -Infinity) {
            v = vals[i];
            used.add(i);
          } else {
            v = d.s();
            freshLp += P(d.lp(v));
          }
          tr.push({ d, v, lp: P(d.lp(v)) });
          return v;
        },
        s => {
          fc++;
          if (fc > k) throw STOP;
          fac += P(s);
        }
      );
      done = true;
    } catch (x) {
      if (x !== STOP) throw x;
    }
    return { tr, score: tr.reduce((a, e) => a + e.lp, 0) + fac, freshLp, used, done, value };
  };
  const smcCore = (n, m, moves, what) => {
    fresh();
    let ps = Array.from({ length: n }, () => ({ tr: [], k: 0, lw: 0, done: false, value: undefined }));
    let logZ = 0;
    for (let step = 0; step < 100000 && !ps.every(p => p.done); step++) {
      const inc = ps.map(p => {
        if (p.done) return 0;
        let pos = 0,
          fc = 0,
          add = 0;
        try {
          p.value = run(
            m,
            d => {
              if (pos < p.tr.length) return p.tr[pos++];
              const v = d.s();
              p.tr.push(v);
              pos++;
              return v;
            },
            s => {
              fc++;
              if (fc <= p.k) return;
              add = P(s);
              throw STOP;
            }
          );
          p.done = true;
          return 0;
        } catch (x) {
          if (x !== STOP) throw x;
          p.k++;
          return add;
        }
      });
      const before = ps.map(p => p.lw),
        mx0 = Math.max(...before);
      ps.forEach((p, i) => {
        p.lw += inc[i];
      });
      const mx = Math.max(...ps.map(p => p.lw));
      need(
        mx > -Infinity,
        what + ': every particle was ruled out by the observations; use more particles, or check the model'
      );
      const s0 = before.reduce((a, c) => a + Math.exp(c - mx0), 0),
        s1 = ps.reduce((a, p) => a + Math.exp(p.lw - mx0), 0);
      logZ += Math.log(s1 / s0);
      if (ps.every(p => p.done)) break;
      // systematic resampling
      const ws = ps.map(p => Math.exp(p.lw - mx)),
        tot = ws.reduce((a, c) => a + c, 0),
        u = R() / n,
        next = [];
      let c = ws[0] / tot,
        i = 0;
      for (let j = 0; j < n; j++) {
        const t = u + j / n;
        while (t > c && i < n - 1) {
          i++;
          c += ws[i] / tot;
        }
        const q = ps[i];
        next.push({ tr: q.tr.slice(), k: q.k, lw: 0, done: q.done, value: q.value });
      }
      ps = next;
      if (moves > 0) {
        // the spread of each draw across particles sets the size of its steps
        const len = Math.max(...ps.map(p => p.tr.length)),
          scale = [];
        for (let s = 0; s < len; s++) {
          const xs = ps.map(p => p.tr[s]).filter(v => typeof v === 'number');
          if (xs.length > 1) {
            const mu = xs.reduce((a, c) => a + c, 0) / xs.length;
            scale[s] = Math.sqrt(xs.reduce((a, c) => a + (c - mu) * (c - mu), 0) / xs.length) || 0;
          }
        }
        for (const p of ps)
          for (let mv = 0; mv < moves; mv++) {
            const k = p.done ? Infinity : p.k,
              cur = prefix(m, p.tr, -1, undefined, k);
            if (!cur.tr.length) break;
            const site = Math.floor(R() * cur.tr.length),
              e = cur.tr[site],
              walk = !e.d.sup && typeof e.v === 'number' && scale[site] > 0;
            const nv = walk ? e.v + scale[site] * gauss() : e.d.s();
            if (walk && e.d.lp(nv) === -Infinity) continue;
            const prop = prefix(
              m,
              cur.tr.map(x => x.v),
              site,
              nv,
              k
            );
            let stale = 0;
            cur.tr.forEach((x, j) => {
              if (j !== site && !prop.used.has(j)) stale += x.lp;
            });
            const a =
              prop.score -
              cur.score +
              Math.log(cur.tr.length / Math.max(1, prop.tr.length)) +
              (walk ? 0 : e.lp - P(e.d.lp(nv))) +
              stale -
              prop.freshLp;
            if (prop.score > -Infinity && (a >= 0 || Math.log(R()) < a)) {
              p.tr = prop.tr.map(x => x.v);
              if (p.done) p.value = prop.value;
            }
          }
      }
    }
    return {
      out: merge(
        finish(
          ps.map(p => ({ lw: p.lw, value: p.value })),
          what
        )
      ),
      logZ
    };
  };
  b.smc = (n, m) => smcCore(n, m, 0, 'smc');
  b.rmsmc = (n, k, m) => smcCore(n, m, k, 'rmsmc');
  // Hamiltonian Monte Carlo: every draw continuous; each draw is moved to the whole real line (a log or logit
  // for a bounded range, with the matching correction), and the gradient of the log density comes from
  // automatic differentiation of the model itself (calculus, forward mode: one run per draw).
  const toZ = (d, x) => {
    const lo = P(d.lo),
      hi = P(d.hi);
    if (lo === -Infinity && hi === Infinity) return x;
    if (hi === Infinity) return Math.log(x - lo);
    const u = (x - lo) / (hi - lo);
    return Math.log(u / (1 - u));
  };
  const fromZ = (d, z) => {
    const A = rt.ar,
      lo = d.lo,
      hi = d.hi;
    if (P(lo) === -Infinity && P(hi) === Infinity) return { x: z, lj: 0 };
    if (P(hi) === Infinity) {
      const e = A.f.exp(z);
      return { x: A.add(lo, e), lj: z };
    }
    const s = A.div(1, A.add(1, A.f.exp(A.neg(z)))),
      w = A.sub(hi, lo);
    return { x: A.add(lo, A.mul(w, s)), lj: A.add(A.f.log(w), A.add(A.f.log(s), A.f.log(A.sub(1, s)))) };
  };
  b.hmc = (n, m) => {
    fresh();
    const A = rt.ar;
    let init = null;
    for (let i = 0; i < 1000 && !init; i++) {
      const t = traced(m, null, -1, undefined);
      if (t.score > -Infinity) init = t;
    }
    need(init, 'hmc: the model ruled out all of 1000 runs from its prior; check its observations');
    init.tr.forEach(e =>
      need(
        !e.d.sup && e.d.lo !== undefined,
        'hmc needs every draw to be continuous, and ' + e.d.$dist + ' is not: use mh or smc'
      )
    );
    const dim = init.tr.length;
    const logpost = zs => {
      let pos = 0,
        lp = 0;
      const value = run(
        m,
        d => {
          need(pos < zs.length && !d.sup && d.lo !== undefined, 'hmc needs the same continuous draws in every run');
          const o = fromZ(d, zs[pos++]);
          lp = A.add(lp, A.add(d.lp(o.x), o.lj));
          return o.x;
        },
        s => {
          lp = A.add(lp, s);
        }
      );
      need(pos === zs.length, 'hmc needs the same draws in every run');
      return { lp, value };
    };
    const vg = zs => {
      const r = A.valueAndGradient(q => logpost(q).lp, zs);
      return { lp: P(r.v), g: r.g.map(P) };
    };
    let z = init.tr.map(e => toZ(e.d, e.v)),
      cur = vg(z),
      val = logpost(z).value,
      eps = 0.05;
    const L = 12,
      burn = Math.max(300, Math.floor(n / 2)),
      out = [];
    let inv = z.map(() => 1);
    const seen = [];
    need(isFinite(cur.lp), 'hmc: the log density is not finite at the starting point');
    for (let it = 0; it < burn + n; it++) {
      if (dim) {
        const p0 = z.map((_, i) => gauss() / Math.sqrt(inv[i]));
        let zn = z.slice(),
          p = p0.slice(),
          s = cur,
          ok = true;
        p = p.map((pi, i) => pi + 0.5 * eps * s.g[i]);
        for (let l = 0; l < L; l++) {
          zn = zn.map((zi, i) => zi + eps * inv[i] * p[i]);
          s = vg(zn);
          if (!isFinite(s.lp)) {
            ok = false;
            break;
          }
          if (l < L - 1) p = p.map((pi, i) => pi + eps * s.g[i]);
        }
        let acc = 0;
        if (ok) {
          p = p.map((pi, i) => pi + 0.5 * eps * s.g[i]);
          const ke = q => 0.5 * q.reduce((a, c, i) => a + c * c * inv[i], 0),
            h0 = -cur.lp + ke(p0),
            h1 = -s.lp + ke(p);
          acc = Math.min(1, Math.exp(h0 - h1));
          if (R() < acc) {
            z = zn;
            cur = s;
            val = logpost(z).value;
          }
        }
        if (it < burn) {
          eps *= Math.exp(0.15 * (acc - 0.65));
          // learn each direction's spread in the middle of the warm-up, and scale the steps to it
          if (it >= burn * 0.3 && it < burn * 0.75) seen.push(z.slice());
          if (it === Math.floor(burn * 0.75) && seen.length > 10)
            inv = z.map((_, i) => {
              const xs = seen.map(q => q[i]),
                mu = xs.reduce((a, c) => a + c, 0) / xs.length;
              return Math.max(1e-8, xs.reduce((a, c) => a + (c - mu) * (c - mu), 0) / xs.length);
            });
        }
      }
      if (it >= burn) out.push({ p: 1 / n, value: val });
    }
    return merge(out);
  };
  b.resample = (n, ps) => {
    fresh();
    need(ps.length > 0, 'resample: the list is empty');
    const tot = ps.reduce((a, r) => a + r.p, 0),
      out = [],
      u = R() / n;
    let c = ps[0].p / tot,
      i = 0;
    for (let j = 0; j < n; j++) {
      const t = u + j / n;
      while (t > c && i < ps.length - 1) {
        i++;
        c += ps[i].p / tot;
      }
      out.push(ps[i].value);
    }
    return out;
  };
  return b;
};
