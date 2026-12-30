// The lazy module at run time: lazy sequences.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant LAZY_RUNTIME in runtime/text.ts.
rt => {
  const LIMIT = 1000000;
  // a node: {$seq:true, f: () => null | [head, tailNode]}, forced at most once
  const node = f => {
    let done = false,
      v;
    return {
      $seq: true,
      force: () => {
        if (!done) {
          v = f();
          done = true;
          f = null;
        }
        return v;
      }
    };
  };
  const z = {};
  z.iterate = (f, x) => node(() => [x, z.iterate(f, f(x))]);
  z.unfold = (f, s) =>
    node(() => {
      const o = f(s);
      return o.$ === 'None' ? null : [o._[0].value, z.unfold(f, o._[0].next)];
    });
  z.map = (f, s) =>
    node(() => {
      const c = s.force();
      return c && [f(c[0]), z.map(f, c[1])];
    });
  z.filter = (p, s) =>
    node(() => {
      let c = s.force(),
        n = 0;
      while (c && !p(c[0])) {
        if (++n > LIMIT) throw new Error('filterSeq: no element passed the test in ' + LIMIT + ' steps');
        c = c[1].force();
      }
      return c && [c[0], z.filter(p, c[1])];
    });
  z.scan = (f, b, s) =>
    node(() => [
      b,
      node(() => {
        const c = s.force();
        return c ? z.scan(f, f(b)(c[0]), c[1]).force() : null;
      })
    ]);
  z.zip = (f, a, b) =>
    node(() => {
      const x = a.force(),
        y = b.force();
      return x && y && [f(x[0])(y[0]), z.zip(f, x[1], y[1])];
    });
  z.prefix = (n, s) => {
    const out = [];
    let c = s.force();
    while (c && out.length < n) {
      out.push(c[0]);
      if (out.length < n) c = c[1].force();
    }
    return out;
  };
  z.takeWhile = (p, s) => {
    const out = [];
    let c = s.force();
    while (c && p(c[0])) {
      out.push(c[0]);
      if (out.length > LIMIT) throw new Error('takeWhile: still going after ' + LIMIT + ' elements');
      c = c[1].force();
    }
    return out;
  };
  z.firstWhere = (p, s) => {
    let c = s.force(),
      n = 0;
    while (c) {
      if (p(c[0])) return c[0];
      if (++n > LIMIT) throw new Error('firstWhere: no element passed the test in ' + LIMIT + ' steps');
      c = c[1].force();
    }
    throw new Error('firstWhere: the sequence ended and no element passed the test');
  };
  z.settle = (tol, s) => {
    let c = s.force(),
      n = 0;
    if (!c) throw new Error('settle: the sequence is empty');
    let prev = c[0];
    c = c[1].force();
    while (c) {
      const x = c[0];
      if (Math.abs(x - prev) < tol) return x;
      if (++n > LIMIT) throw new Error('settle: still changing by more than ' + tol + ' after ' + LIMIT + ' steps');
      prev = x;
      c = c[1].force();
    }
    throw new Error('settle: the sequence ended before it settled');
  };
  z.show = s => {
    try {
      const xs = [];
      let c = s.force();
      while (c && xs.length < 6) {
        xs.push(c[0]);
        if (xs.length < 6) c = c[1].force();
        else break;
      }
      return (
        '<sequence: ' +
        xs
          .slice(0, 5)
          .map(x => rt.show(x, 1))
          .join(', ') +
        (xs.length > 5 || (c && xs.length === 5) ? ', …' : '') +
        '>'
      );
    } catch (e) {
      return '<sequence>';
    }
  };
  return z;
};
