// The tables module at run time: data-frame verbs on records.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant TABLE_RUNTIME in runtime/text.ts.
rt => {
  const key = v => (typeof v === 'object' && v !== null ? 'o:' + rt.show(v, 1) : typeof v + ':' + String(v));
  const groups = (l, xs) => {
    const m = new Map();
    for (const r of xs) {
      const v = r[l],
        k = key(v);
      let g = m.get(k);
      if (!g) m.set(k, (g = { v, rows: [] }));
      g.rows.push(r);
    }
    return [...m.values()];
  };
  const t = {};
  t.summarise = (l, f, xs) => groups(l, xs).map(g => Object.assign({ [l]: g.v }, f(g.rows)));
  t.tally = (l, xs) => groups(l, xs).map(g => ({ [l]: g.v, n: g.rows.length }));
  t.innerJoin = (l, xs, ys) => {
    const idx = new Map();
    for (const y of ys) {
      const k = key(y[l]);
      let a = idx.get(k);
      if (!a) idx.set(k, (a = []));
      a.push(y);
    }
    const out = [];
    for (const x of xs) for (const y of idx.get(key(x[l])) || []) out.push(Object.assign({}, x, y));
    return out;
  };
  t.describe = xs => {
    if (!xs.length) return [];
    const out = [];
    for (const c of Object.keys(xs[0])) {
      const vs = xs.map(r => r[c]);
      if (!vs.every(v => typeof v === 'number')) continue;
      const ok = vs.filter(v => !Number.isNaN(v)),
        n = ok.length,
        mean = n ? ok.reduce((a, b) => a + b, 0) / n : NaN,
        sd = n > 1 ? Math.sqrt(ok.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1)) : NaN;
      out.push({
        column: c,
        n,
        missing: vs.length - n,
        mean,
        sd,
        min: n ? ok.reduce((a, b) => (b < a ? b : a)) : NaN,
        max: n ? ok.reduce((a, b) => (b > a ? b : a)) : NaN
      });
    }
    return out;
  };
  return t;
};
