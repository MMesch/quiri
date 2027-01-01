// The core runtime (rt): values, records, printing, arithmetic, effects, charts, tables.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant RUNTIME in runtime/text.ts.
(() => {
  const H = [];
  // the value of a branch that stops the computation, in a clause that answers in its other branches
  class Stops {
    constructor(v) {
      this.v = v;
    }
  }
  const isObj = v => v !== null && typeof v === 'object';
  const rt = {
    None: { $: 'None' },
    Some: v => ({ $: 'Some', _0: v }),
    stops: v => new Stops(v),
    // a constructor value is { $: name, _0, _1, ... }: its fields in order (by key: Unit is undefined)
    ctorArgs: v => {
      const out = [];
      for (let i = 0; '_' + i in v; i++) out.push(v['_' + i]);
      return out;
    },
    out: null,
    nm: l => {
      throw new Error('no match (line ' + l + ')');
    },
    fail: m => {
      throw new Error(m);
    },
    // ++: text and lists here; a type of one's own through its Combine instance
    cat: (a, b) =>
      a === rt.EMPTY
        ? b
        : b === rt.EMPTY
          ? a
          : typeof a === 'string'
            ? a + b
            : Array.isArray(a)
              ? a.concat(b)
              : rt.classOp('concatenate', a)(a)(b),
    EMPTY: { $empty: true },
    mat: (rows, cols, d) => ({ $mat: 1, rows, cols, d }),
    matRows: rs => {
      const c = rs.length ? rs[0].length : 0;
      rs.forEach((r, i) => {
        if (r.length !== c) throw new Error('matrix: row ' + i + ' has ' + r.length + ' entries, row 0 has ' + c);
      });
      return rt.mat(rs.length, c, rs.flat());
    },
    matList: m => Array.from({ length: m.rows }, (_, i) => m.d.slice(i * m.cols, (i + 1) * m.cols)),
    matT: m =>
      rt.mat(
        m.cols,
        m.rows,
        Array.from({ length: m.rows * m.cols }, (_, k) => m.d[(k % m.rows) * m.cols + Math.floor(k / m.rows)])
      ),
    matMul: (a, b) => {
      if (!a.d.every(x => typeof x === 'number') || !b.d.every(x => typeof x === 'number')) {
        const A = rt.ar,
          d = new Array(a.rows * b.cols).fill(0);
        for (let i = 0; i < a.rows; i++)
          for (let k = 0; k < a.cols; k++) {
            const x = a.d[i * a.cols + k];
            for (let j = 0; j < b.cols; j++)
              d[i * b.cols + j] = A.add(d[i * b.cols + j], A.mul(x, b.d[k * b.cols + j]));
          }
        return rt.mat(a.rows, b.cols, d);
      }
      const d = new Array(a.rows * b.cols).fill(0);
      for (let i = 0; i < a.rows; i++)
        for (let k = 0; k < a.cols; k++) {
          const x = a.d[i * a.cols + k];
          for (let j = 0; j < b.cols; j++) d[i * b.cols + j] += x * b.d[k * b.cols + j];
        }
      return rt.mat(a.rows, b.cols, d);
    },
    matIx: (i, n, what) => {
      if (!Number.isInteger(i) || i < 0 || i >= n)
        throw new Error(what + ' ' + i + ' does not exist: there are ' + n + ' (counting from 0)');
      return i;
    },
    eigen: m => {
      const n = m.rows;
      if (m.cols !== n) throw new Error('eigen: the matrix must be square, not ' + m.rows + ' × ' + m.cols);
      const a = Array.from({ length: n }, (_, i) => Float64Array.from(m.d.slice(i * n, i * n + n)));
      let scale = 0;
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          scale = Math.max(scale, Math.abs(a[i][j]));
        }
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++)
          if (Math.abs(a[i][j] - a[j][i]) > 1e-9 * (scale || 1))
            throw new Error(
              'eigen: the matrix must be symmetric (entry ' +
                (i + 1) +
                ',' +
                (j + 1) +
                ' differs from ' +
                (j + 1) +
                ',' +
                (i + 1) +
                ')'
            );
      const v = Array.from({ length: n }, (_, i) => {
        const r = new Float64Array(n);
        r[i] = 1;
        return r;
      });
      for (let sweep = 0; sweep < 60; sweep++) {
        let off = 0;
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
        if (off <= 1e-30 * (scale * scale || 1)) break;
        for (let p = 0; p < n; p++)
          for (let q = p + 1; q < n; q++) {
            const apq = a[p][q];
            if (Math.abs(apq) < 1e-300) continue;
            const th = (a[q][q] - a[p][p]) / (2 * apq),
              t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)),
              c = 1 / Math.sqrt(t * t + 1),
              s = t * c;
            for (let k = 0; k < n; k++) {
              const akp = a[k][p],
                akq = a[k][q];
              a[k][p] = c * akp - s * akq;
              a[k][q] = s * akp + c * akq;
            }
            for (let k = 0; k < n; k++) {
              const apk = a[p][k],
                aqk = a[q][k];
              a[p][k] = c * apk - s * aqk;
              a[q][k] = s * apk + c * aqk;
            }
            for (let k = 0; k < n; k++) {
              const vkp = v[k][p],
                vkq = v[k][q];
              v[k][p] = c * vkp - s * vkq;
              v[k][q] = s * vkp + c * vkq;
            }
          }
      }
      const out = [];
      for (let i = 0; i < n; i++) {
        const vec = Array.from({ length: n }, (_, k) => v[k][i]);
        let big = 0;
        for (const x of vec) if (Math.abs(x) > Math.abs(big)) big = x;
        const sg = big < 0 ? -1 : 1;
        out.push({ value: a[i][i], vector: vec.map(x => x * sg) });
      }
      return out.sort((x, y) => x.value - y.value);
    },
    matSolve: (a, b) => {
      const n = a.rows,
        m = rt.matList(a).map((r, i) => [...r, b[i]]);
      for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
        if (Math.abs(m[p][c]) < 1e-300)
          throw new Error('solve: the matrix is singular (its columns are not independent)');
        [m[c], m[p]] = [m[p], m[c]];
        for (let r = 0; r < n; r++)
          if (r !== c) {
            const f = m[r][c] / m[c][c];
            for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
          }
      }
      return m.map((r, i) => r[n] / r[i]);
    },

    // close tol a b: equal up to a relative tolerance in every number, through lists, vectors, records and constructors
    close: (tol, a, b) => {
      const num = x => (x && x.$dual ? rt.ar.prim(x) : x);
      a = num(a);
      b = num(b);
      if (typeof a === 'number' && typeof b === 'number')
        return a === b || Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)) || (a !== a && b !== b);
      if (!isObj(a) || !isObj(b)) return rt.eq(a, b);
      const ka = Object.keys(a),
        kb = Object.keys(b);
      return ka.length === kb.length && ka.every(k => rt.close(tol, a[k], b[k]));
    },
    eq: (a, b) => {
      if (a === b) return true;
      if ((a && a.$dual) || (b && b.$dual)) return rt.ar.prim(a) === rt.ar.prim(b);
      if (!isObj(a) || !isObj(b)) return a !== a && b !== b;
      const ka = Object.keys(a),
        kb = Object.keys(b);
      return ka.length === kb.length && ka.every(k => rt.eq(a[k], b[k]));
    },
    // Effect handlers. H is the stack of active handlers, innermost last. A clause either answers (mode 1: its value
    // is the operation's result), stops the computation (mode 0: its value is the handler's), or is general (mode 2:
    // it gets resume, a function, and may call it any number of times, anywhere). A handler with a general clause
    // runs its computation so that it can be replayed: every answer from outside its frame is recorded in its log,
    // and resume v runs the computation again from the start, answering from the log (printing nothing again), then
    // with v, then live. quiri code is pure, so the replayed run takes exactly the same steps.
    h: (e, ret, ops, body, ps = {}) => {
      if (!Object.values(ops).some(o => o[0] === 2)) {
        const id = {},
          f = { e, ops, id, ps };
        H.push(f);
        const d = H.length;
        let v;
        try {
          v = body();
        } catch (x) {
          H.length = d - 1;
          if (x && x.$abort === id) return x.v;
          throw x;
        }
        H.length = d - 1;
        return ret ? ret(v, f.ps) : v;
      }
      // a general clause runs here, after the computation has been unwound to this frame: so each resume adds a
      // few stack frames, not the whole depth of the computation
      const run = (log, ps) => {
        const id = {},
          f = { e, ops, id, ps, log, pos: 0, run };
        H.push(f);
        const d = H.length;
        let v;
        try {
          v = body();
        } catch (x) {
          H.length = d - 1;
          if (x && x.$abort === id) return x.v;
          if (x && x.$op === id) {
            const { fn, arg, log, ps } = x;
            return fn(arg, (v, u) => run([...log, v], u ? { ...ps, ...u } : { ...ps }), f.ps);
          }
          throw x;
        }
        H.length = d - 1;
        return ret ? ret(v, f.ps) : v;
      };
      return run([], ps);
    },
    p: (e, op, x) => {
      let i = H.length - 1;
      for (; i >= 0; i--) if (H[i].e === e) break;
      if (i < 0) throw new Error('unhandled effect ' + e);
      for (let j = H.length - 1; j >= i; j--) {
        const r = H[j];
        if (r.log && r.pos < r.log.length) {
          const v = r.log[r.pos++];
          rt.rec(j + 1, v);
          return v;
        }
      }
      const f = H[i],
        [mode, fn] = f.ops[op];
      if (mode === 2) throw { $op: f.id, fn, arg: x, log: f.log.slice(), ps: { ...f.ps } };
      let v;
      if (i === H.length - 1) {
        H.length = i;
        try {
          v = fn(x, null, f.ps);
        } finally {
          H.push(f);
        }
      } else {
        const saved = H.splice(i);
        try {
          v = fn(x, null, f.ps);
        } finally {
          H.push(...saved);
        }
      }
      if (mode === 3) {
        if (v instanceof Stops) throw { $abort: f.id, v: v.v };
      } else if (mode !== 1) throw { $abort: f.id, v };
      rt.rec(i, v);
      return v;
    },
    rec: (from, v) => {
      for (let j = from; j < H.length; j++) {
        const r = H[j];
        if (r.log) {
          r.log.push(v);
          r.pos++;
        }
      }
    },
    io: th => {
      for (let j = H.length - 1; j >= 0; j--) {
        const r = H[j];
        if (r.log && r.pos < r.log.length) return r.log[r.pos++];
      }
      const v = th();
      rt.rec(0, v);
      return v;
    },
    op: (e, op) => x => rt.p(e, op, x),
    hv: (e, r, body) => rt.h(e, 0, Object.fromEntries(Object.keys(r).map(k => [k, [1, () => r[k]]])), body),
    // numbers: plain from 0.001 to a million (and whole numbers below 1e15), otherwise 2.455e-15, 1.989e30
    num: v => {
      if (Number.isNaN(v)) return 'NaN';
      if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
      const a = Math.abs(v);
      if (Number.isInteger(v) && (a < 1e6 || (a < 1e15 && v !== +v.toPrecision(6)))) return String(v);
      if (a === 0 || (a >= 1e-3 && a < 1e6)) return String(+v.toPrecision(6));
      const [m, e] = v.toExponential(5).split('e');
      return String(+m) + 'e' + +e;
    },
    // a unit after a number: u is the unit (a string), { e: u } for the elements of a list, vector or matrix, { f: { k: u } } for a record's fields
    unit: (s, u, d) => (typeof u === 'string' && u ? (d && / /.test(s) ? '(' + s + ')' : s) + ' ' + u : s),
    show: (v, d = 0, u) => {
      if (isObj(v) && v.$grid) return rt.g.show(v);
      if (isObj(v) && v.$cmd) return '<command: ' + v.d + '>';
      if (isObj(v) && v.$app) return '<app>';
      if (v === undefined) return '()';
      if (typeof v === 'number') return rt.unit(rt.num(v), u, 0);
      if (isObj(v) && v.$shown) {
        const sc = x => rt.ar.div(x, v.u),
          w = v.v,
          t = Array.isArray(w) ? w.map(sc) : isObj(w) && w.$mat ? rt.mat(w.rows, w.cols, w.d.map(sc)) : sc(w);
        return rt.show(t, d, Array.isArray(w) || (isObj(w) && w.$mat) ? { e: v.l } : v.l);
      }
      if (isObj(v) && v.$cx) {
        const r = rt.ar.prim(v.re),
          i = rt.ar.prim(v.im),
          s =
            i === 0
              ? rt.num(r) + ' + 0i'
              : (r === 0 ? '' : rt.num(r) + (i < 0 ? ' - ' : ' + ')) +
                (r === 0 && i < 0 ? '-' : '') +
                rt.num(Math.abs(i)) +
                'i',
          w = typeof u === 'string' && u;
        return w ? '(' + s + ') ' + u : d && / /.test(s) ? '(' + s + ')' : s;
      }
      if (typeof v === 'string') return d ? JSON.stringify(v) : v;
      if (typeof v === 'boolean') return String(v);
      if (typeof v === 'function') return '<fn>';
      if (Array.isArray(v)) {
        const n = 20,
          e = u && u.e,
          one = typeof e === 'string' && e,
          s = v.slice(0, n).map(x => rt.show(x, 1, one ? undefined : e));
        if (v.length > n) s.push('… ' + (v.length - n) + ' more');
        const t = '[' + s.join(', ') + ']';
        return one ? t + ' ' + e : t;
      }
      if (isObj(v) && v.$mat) {
        const n = 12,
          e = u && u.e,
          one = typeof e === 'string' && e,
          rs = rt
            .matList(v)
            .slice(0, n)
            .map(r => rt.show(r, 1, one ? undefined : { e }));
        if (v.rows > n) rs.push('… ' + (v.rows - n) + ' more rows');
        const t = d ? '[' + rs.join(', ') + ']' : '[' + rs.join(',\n ') + ']';
        return one ? t + ' ' + e : t;
      }
      if (isObj(v)) {
        if (v.$view) return '<' + v.$view + '>';
        if (v.$dist) return '<' + v.$dist + '>';
        if (v.$seq) return rt.z.show(v);
        if (v.$dual) return rt.show(rt.ar.prim(v), d);
        if (v.$plot) return '<chart>';
        if (v.$sparse) return '<sparse ' + v.n + ' × ' + v.n + ', ' + v.idx.length + ' entries>';
        if (v.$scene) return '<3D view>';
        if (v.$optic) return '<optic>';
        if (v.$layer) return '<' + v.$layer + ' layer>';
        if (typeof v.$ === 'string') {
          const a = rt.ctorArgs(v).map(x => {
            const s = rt.show(x, 1);
            return isObj(x) && typeof x.$ === 'string' && '_0' in x ? '(' + s + ')' : s;
          });
          return [v.$, ...a].join(' ');
        }
        const ks = Object.keys(v),
          f = (u && u.f) || {};
        return ks.length ? '{ ' + ks.map(k => k + ' = ' + rt.show(v[k], 1, f[k])).join(', ') + ' }' : '{}';
      }
      return String(v);
    },
    plain: r =>
      isObj(r) &&
      !Array.isArray(r) &&
      !r.$ &&
      !r.$cx &&
      !r.$shown &&
      !r.$view &&
      !r.$plot &&
      !r.$scene &&
      !r.$sparse &&
      !r.$layer &&
      !r.$mat &&
      !r.$grid,
    scalarTree: r =>
      rt.plain(r) &&
      Object.values(r).every(
        x => x === null || typeof x !== 'object' || (x.$shown && !Array.isArray(x.v)) || x.$cx || rt.scalarTree(x)
      ),
    flatRow: (r, pre = '') =>
      Object.assign(
        {},
        ...Object.entries(r).map(([k, x]) => (rt.plain(x) ? rt.flatRow(x, pre + k + '.') : { [pre + k]: x }))
      ),
    flat: v => Array.isArray(v) && v.length > 0 && v.every(rt.scalarTree),
    esc: s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]),
    table: (rows0, max = 10, u) => {
      const rows = rows0.map(r => rt.flatRow(r)),
        ks = Object.keys(rows[0]),
        cell = x =>
          '<td>' + rt.esc(typeof x === 'number' ? rt.num(x) : x && (x.$shown || x.$cx) ? rt.show(x, 1) : x) + '</td>',
        sl = Object.fromEntries(
          ks.map(k => {
            const l = rows[0][k] && rows[0][k].$shown && typeof rows[0][k].v === 'number' ? rows[0][k].l : '';
            return [
              k,
              l && rows.every(r => r[k] && r[k].$shown && r[k].l === l && typeof r[k].v === 'number') ? l : ''
            ];
          })
        ),
        uo = k => {
          if (sl[k]) return ' (' + sl[k] + ')';
          let w = u;
          for (const p of k.split('.')) w = w && w.f && w.f[p];
          return typeof w === 'string' && w ? ' (' + w + ')' : '';
        },
        val = (k, x) => (sl[k] ? rt.ar.div(x.v, x.u) : x);
      return (
        "<table class='quiri-table'><thead><tr>" +
        ks.map(k => '<th>' + rt.esc(k + uo(k)) + '</th>').join('') +
        '</tr></thead><tbody>' +
        rows
          .slice(0, max)
          .map(r => '<tr>' + ks.map(k => cell(val(k, r[k]))).join('') + '</tr>')
          .join('') +
        "</tbody></table><div class='quiri-caption'>" +
        rows.length +
        ' rows × ' +
        ks.length +
        ' columns' +
        (rows.length > max ? ' (first ' + max + ' shown)' : '') +
        '</div>'
      );
    },
    bundle: (v, u) => {
      if (v === undefined) return null;
      if (isObj(v) && (v.$app || v.$ui) && rt.appBundle) return rt.appBundle(v);
      if (isObj(v) && v.$view) {
        if (v.$view === 'vega')
          return {
            'application/vnd.vegalite.v5+json': JSON.parse(
              JSON.stringify({ $schema: 'https://vega.github.io/schema/vega-lite/v5.json', ...v.v })
            ),
            'text/plain': '<chart>'
          };
        if (v.$view === 'table')
          return rt.flat(v.v)
            ? { 'text/html': rt.table(v.v, v.v.length), 'text/plain': rt.show(v.v) }
            : { 'text/plain': rt.show(v.v) };
        return { [v.$view]: v.v, 'text/plain': v.v };
      }
      if (isObj(v) && v.$scene) {
        const d = rt.sp.pack(rt.sceneData(v)),
          n = d.layers.reduce((s, l) => s + l.p.length + (l.t ? l.t.length : 0), 0);
        return {
          'application/vnd.quiri.scene+json': n > 200000 && rt.sceneKeep ? { id: rt.sceneKeep(d), n } : d,
          'text/plain': '<3D view: turn it with a finger or the mouse>'
        };
      }
      if (isObj(v) && (v.$plot || v.$layer)) return rt.bundle({ $view: 'vega', v: rt.vl(v.$plot ? v : rt.chart([v])) });
      if (rt.isCols(v)) {
        const rs = rt.rows(v),
          cu = u && u.f ? { f: Object.fromEntries(Object.entries(u.f).map(([k, w]) => [k, w && w.e])) } : undefined;
        return {
          'text/html': rt.table(rs, 10, cu).replace(/<\/div>$/, ' · stored by column</div>'),
          'text/plain': rt.show(v, 0, u)
        };
      }
      if (rt.flat(v)) return { 'text/html': rt.table(v, 10, u && u.e), 'text/plain': rt.show(v, 0, u) };
      return { 'text/plain': rt.show(v, 0, u) };
    },
    grid: text => {
      const rows = [];
      let row = [],
        f = '',
        q = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
          if (c === '"') {
            if (text[i + 1] === '"') {
              f += '"';
              i++;
            } else q = false;
          } else f += c;
        } else if (c === '"') q = true;
        else if (c === ',') {
          row.push(f);
          f = '';
        } else if (c === '\n' || c === '\r') {
          if (c === '\r' && text[i + 1] === '\n') i++;
          row.push(f);
          f = '';
          if (row.length > 1 || row[0] !== '') rows.push(row);
          row = [];
        } else f += c;
      }
      if (f !== '' || row.length) {
        row.push(f);
        rows.push(row);
      }
      const [head, ...body] = rows,
        miss = s => s === '' || s === 'NA' || s === 'NaN' || s === 'null';
      const numeric = head.map((_, j) => body.every(r => miss(r[j] ?? '') || Number.isFinite(+r[j])));
      const missing = {};
      head.forEach((h, j) => {
        const n = body.filter(r => miss(r[j] ?? '')).length;
        if (n) missing[h] = n;
      });
      const cell = (r, j) => {
        const s = r[j] ?? '';
        return numeric[j] ? (miss(s) ? NaN : +s) : miss(s) ? '' : s;
      };
      return { head, body, missing, cell };
    },
    // a.b.c = v, creating the nested records on the way ("mu1.e" columns become { mu1 = { e } })
    put: (o, path, v) => {
      const ks = path.split('.');
      let t = o;
      for (const k of ks.slice(0, -1)) t = t[k] ??= {};
      t[ks[ks.length - 1]] = v;
      return o;
    },
    csv: text => {
      const g = rt.grid(text);
      const out = g.body.map(r => {
        const o = {};
        g.head.forEach((h, j) => rt.put(o, h, g.cell(r, j)));
        return o;
      });
      Object.defineProperty(out, '$missing', { value: g.missing });
      return out;
    },
    csvColumns: text => {
      const g = rt.grid(text),
        o = {};
      g.head.forEach((h, j) =>
        rt.put(
          o,
          h,
          g.body.map(r => g.cell(r, j))
        )
      );
      return o;
    },
    leaves: (o, pre = '') =>
      Object.entries(o).flatMap(([k, v]) =>
        Array.isArray(v) ? [[pre + k, v]] : isObj(v) ? rt.leaves(v, pre + k + '.') : []
      ),
    rows: c => {
      const ls = rt.leaves(c),
        n = ls.length ? rt.lo(ls.map(l => l[1].length)) : 0;
      return Array.from({ length: n }, (_, i) => {
        const o = {};
        for (const [p, v] of ls) rt.put(o, p, v[i]);
        return o;
      });
    },
    columns: rs => {
      const shape = (v, get) =>
        isObj(v) && !Array.isArray(v)
          ? Object.fromEntries(Object.keys(v).map(k => [k, shape(v[k], r => get(r)[k])]))
          : rs.map(get);
      return rs.length ? shape(rs[0], r => r) : {};
    },
    isCols: v =>
      isObj(v) &&
      !v.$ &&
      !v.$view &&
      !v.$plot &&
      !v.$layer &&
      (() => {
        const ls = rt.leaves(v);
        return ls.length > 0 && ls.length === rt.count(v) && ls.every(l => l[1].length === ls[0][1].length);
      })(),
    count: o => Object.values(o).reduce((n, v) => n + (isObj(v) && !Array.isArray(v) ? rt.count(v) : 1), 0),
    named: (f, n) => ((f.$name = n), f),
    // ---------------------------------------------------------------- Apache Arrow
    // Columns (a record of lists, nested records for struct columns) <-> Arrow tables and IPC files.
    fromArrowTable: (A, t) => {
      const col = v => {
        if (v.type.typeId === A.Type.Struct)
          return Object.fromEntries(v.type.children.map((c, i) => [c.name, col(v.getChildAt(i))]));
        const n = v.length,
          out = new Array(n);
        const isNum = typeof v.get(0) === 'number' || typeof v.get(0) === 'bigint';
        for (let i = 0; i < n; i++) {
          const x = v.get(i);
          out[i] = x === null || x === undefined ? (isNum ? NaN : '') : typeof x === 'bigint' ? Number(x) : x;
        }
        return out;
      };
      return Object.fromEntries(t.schema.fields.map(f => [f.name, col(t.getChild(f.name))]));
    },
    toArrowTable: (A, v) => A.tableFromJSON(Array.isArray(v) ? v : rt.rows(v)),
    arrowLeaves: fs =>
      fs.reduce(
        (n, f) =>
          n + (f.type.children && f.type.children.length && f.type.typeId === 13 ? rt.arrowLeaves(f.type.children) : 1),
        0
      ),
    // ---------------------------------------------------------------- optics
    // An optic focuses on parts of a value: list gives them, over rewrites them (copying, never mutating).
    optic: (list, over) => ({ $optic: true, list, over }),
    lens: f => {
      if (typeof f !== 'function' || !f.$name) throw new Error('lens needs a field path, such as lens .mu1.e');
      const ks = f.$name.split('.');
      const get = s => ks.reduce((o, k) => o[k], s),
        put = (s, v, i) => (i === ks.length ? v : { ...s, [ks[i]]: put(s[ks[i]], v, i + 1) });
      return rt.optic(
        s => [get(s)],
        (s, g) => put(s, g(get(s)), 0)
      );
    },
    andThen: (a, b) =>
      rt.optic(
        s => a.list(s).flatMap(x => b.list(x)),
        (s, g) => a.over(s, x => b.over(x, g))
      ),
    // ---------------------------------------------------------------- charts
    // A layer is { $layer, rows, enc: { x, y, ... } (functions), name? }; a chart holds layers and options.
    // Defaults: the validated categorical palette in fixed order (blue, orange, aqua, ...), text in neutral
    // inks, recessive grid, 2px lines, 8px markers, tooltips on, a legend only when layers are named.
    pal: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
    ink: '#191919',
    ink2: '#666666',
    rule: '#9a9a9a',
    layer: (kind, rows, enc, extra) => ({ $layer: kind, rows, enc, ...extra }),
    // positions in lists, vectors and text (xs[i], xs[a..b]) that the prover could not show are inside
    ix: (i, x, what) => {
      if (!(Number.isInteger(i) && i >= 0 && i < x.length))
        throw new Error('position ' + i + ' in ' + what + ' ' + x.length + ' (positions count from 0)');
      return i;
    },
    cut: (a, b, x, what) => {
      if (!(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a <= b && b <= x.length))
        throw new Error(
          'positions ' + a + '..' + b + ' of ' + what + ' ' + x.length + ' (from 0; the end is not included)'
        );
      return x.slice(a, b);
    },
    // the smallest and largest of many numbers, by a loop: Math.min(...xs) puts every value on the stack, which
    // overflows a phone's (or a worker's) stack at some thousands of values
    lo: xs => {
      let m = Infinity;
      for (const v of xs) if (v < m) m = v;
      return m;
    },
    hi: xs => {
      let m = -Infinity;
      for (const v of xs) if (v > m) m = v;
      return m;
    },
    chart: layers => ({ $plot: true, layers, o: {} }),
    fn2: (c, u) => ((c.u2 = u), c),
    sparse: (n, es) => {
      const P = rt.ar ? rt.ar.prim : x => x,
        rows = Array.from({ length: n }, () => new Map());
      for (const e of es) {
        const i = e.row,
          j = e.col;
        if (!(i >= 0 && i < n && j >= 0 && j < n && Number.isInteger(i) && Number.isInteger(j)))
          throw new Error('sparse: entry (' + i + ', ' + j + ') is outside a ' + n + ' × ' + n + ' matrix');
        const m = rows[i];
        if (e.value && e.value.$dual)
          throw new Error(
            'a derivative cannot go through the entries of a sparse matrix: keep it fixed, put what changes in a vector'
          );
        m.set(j, (m.get(j) || 0) + P(e.value));
      }
      const ptr = new Int32Array(n + 1);
      let nnz = 0;
      rows.forEach((m, i) => {
        nnz += m.size;
        ptr[i + 1] = nnz;
      });
      const idx = new Int32Array(nnz),
        val = new Float64Array(nnz);
      rows.forEach((m, i) => {
        let k = ptr[i];
        for (const [j, v] of [...m.entries()].sort((a, b) => a[0] - b[0])) {
          idx[k] = j;
          val[k] = v;
          k++;
        }
      });
      return { $sparse: true, n, ptr, idx, val };
    },
    spMul: (a, v) => {
      if (v.length !== a.n)
        throw new Error('mulSparse: a ' + a.n + ' × ' + a.n + ' matrix times a vector of ' + v.length);
      let plain = true;
      for (let i = 0; i < v.length; i++)
        if (typeof v[i] !== 'number') {
          plain = false;
          break;
        }
      const n = a.n,
        ptr = a.ptr,
        idx = a.idx,
        val = a.val,
        out = new Array(n);
      if (!plain) {
        const A = rt.ar;
        for (let i = 0; i < n; i++) {
          let s = 0;
          for (let k = ptr[i], e = ptr[i + 1]; k < e; k++) s = A.add(s, A.mul(val[k], v[idx[k]]));
          out[i] = s;
        }
        return out;
      }
      const x = v;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let k = ptr[i], e = ptr[i + 1]; k < e; k++) s += val[k] * x[idx[k]];
        out[i] = s;
      }
      return out;
    },
    spSolve: (a, b0) => {
      const n = a.n;
      if (b0.length !== n) throw new Error('solveCG: a ' + n + ' × ' + n + ' matrix and a vector of ' + b0.length);
      if (b0.some(x => x && x.$dual))
        throw new Error('a derivative cannot go through solveCG yet: use solve, or write the adjoint');
      const b = Float64Array.from(b0);
      const d = new Float64Array(n);
      for (let i = 0; i < n; i++) for (let k = a.ptr[i]; k < a.ptr[i + 1]; k++) if (a.idx[k] === i) d[i] = a.val[k];
      for (let i = 0; i < n; i++)
        if (!(d[i] > 0))
          throw new Error(
            'solveCG needs a symmetric positive definite matrix; row ' +
              i +
              ' has the diagonal entry ' +
              d[i] +
              ' (a part of the structure that is not held in place?)'
          );
      const mul = (x, y) => {
        for (let i = 0; i < n; i++) {
          let s = 0;
          for (let k = a.ptr[i]; k < a.ptr[i + 1]; k++) s += a.val[k] * x[a.idx[k]];
          y[i] = s;
        }
      };
      const x = new Float64Array(n),
        r = Float64Array.from(b),
        z = new Float64Array(n),
        p = new Float64Array(n),
        q = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        z[i] = r[i] / d[i];
        p[i] = z[i];
      }
      let rz = 0,
        bb = 0;
      for (let i = 0; i < n; i++) {
        rz += r[i] * z[i];
        bb += b[i] * b[i];
      }
      if (bb === 0) return Array.from(x);
      const tol = 1e-20 * bb;
      let it = 0;
      for (; it < 20 * n; it++) {
        mul(p, q);
        let pq = 0;
        for (let i = 0; i < n; i++) pq += p[i] * q[i];
        const al = rz / pq;
        let rr = 0;
        for (let i = 0; i < n; i++) {
          x[i] += al * p[i];
          r[i] -= al * q[i];
          rr += r[i] * r[i];
        }
        if (rr < tol) break;
        let rz2 = 0;
        for (let i = 0; i < n; i++) {
          z[i] = r[i] / d[i];
          rz2 += r[i] * z[i];
        }
        const be = rz2 / rz;
        rz = rz2;
        for (let i = 0; i < n; i++) p[i] = z[i] + be * p[i];
      }
      if (it >= 20 * n) throw new Error('solveCG did not converge in ' + 20 * n + ' steps');
      rt.lastCG = { steps: it + 1 };
      return Array.from(x);
    },
    opt: (k, v) => c => (c && (c.$plot || c.$scene) ? { ...c, o: { ...c.o, [k]: v } } : c),
    // log-axis ticks: whole decades over wide ranges, else 1-2-5 or 1-3 steps
    logTicks: (lo, hi) => {
      if (!(lo > 0) || !(hi > lo)) return undefined;
      const d = Math.log10(hi / lo),
        ms = d > 4 ? [1] : d > 2 ? [1, 3] : [1, 2, 5],
        out = [];
      for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++)
        for (const m of ms) {
          const v = m * 10 ** e;
          if (v >= lo * 0.999 && v <= hi * 1.001) out.push(+v.toPrecision(3));
        }
      return out;
    },
    extent: (ls, ch) => {
      let lo = Infinity,
        hi = -Infinity;
      for (const l of ls) {
        const f = l.enc && l.enc[ch];
        if (!f) continue;
        for (const r of l.rows) {
          const v = f(r);
          if (typeof v === 'number' && v > 0) {
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
        }
      }
      return [lo, hi];
    },
    wrap: (t, n) => {
      const out = [];
      let line = '';
      for (const w of String(t).split(/\s+/)) {
        if (line && (line + ' ' + w).length > n) {
          out.push(line);
          line = w;
        } else line = line ? line + ' ' + w : w;
      }
      if (line) out.push(line);
      return out.length > 1 ? out : (out[0] ?? '');
    },
    fieldName: f => (typeof f === 'function' && f.$name ? f.$name.split('.').pop() : undefined),
    vl: c => {
      const o = c.o,
        ls = c.layers,
        SERIES = new Set([
          'line',
          'path',
          'points',
          'steps',
          'bars',
          'errorBars',
          'curve',
          'histogram',
          'pointsBy',
          'histogramBy'
        ]);
      let slot = 0;
      const dom = [],
        rng = [];
      const colorOf = l => {
        if (!SERIES.has(l.$layer)) return null;
        const col = rt.pal[Math.min(slot++, 7)];
        if (l.name) {
          dom.push(l.name);
          rng.push(col);
        }
        return col;
      };
      const groups = l => {
        const gs = [...new Set(l.rows.map(r => String(l.enc.g(r))))];
        for (const g of gs) {
          dom.push(g);
          rng.push(rt.pal[Math.min(slot++, 7)]);
        }
      };
      // tiles: ordered categories on one blue ramp, darkest first (steps 650 to 250: all clear 2:1 on white)
      const RAMP = ['#0f4a96', '#2370cd', '#519ced', '#84b9f3'],
        GREY = '#d4d4d4';
      const tileGroups = l => {
        const gs = [...new Set(l.rows.map(r => String(l.enc.g(r))))].sort();
        gs.forEach((g, i) => {
          dom.push(g);
          rng.push(RAMP[Math.min(i, RAMP.length - 1)]);
        });
      };
      const cols = ls.map(l => {
        if (/By$/.test(l.$layer)) {
          groups(l);
          return null;
        }
        if (l.$layer === 'tiles') {
          tileGroups(l);
          return null;
        }
        if (l.$layer === 'shade') {
          if (l.name) {
            dom.push(l.name);
            rng.push(GREY);
          }
          return GREY;
        }
        return colorOf(l);
      });
      const S = { domain: dom, range: rng },
        LG = dom.length
          ? { title: null, orient: 'top', direction: 'horizontal', ...(dom.length > 2 ? { columns: 2 } : {}) }
          : null;
      const first = ls.find(l => l.enc && l.enc.x);
      const xt = o.xLabel ?? (first && rt.fieldName(first.enc.x)),
        yt =
          o.yLabel ??
          (first && first.enc.y
            ? rt.fieldName(first.enc.y)
            : first && /histogram/.test(first.$layer)
              ? 'count'
              : undefined);
      const nominalX = first && first.rows.length && typeof first.enc.x(first.rows[0]) === 'string';
      const zeroY = !o.logY && ls.some(l => /bars|histogram|steps/.test(l.$layer));
      const X = {
        field: 'x',
        type: nominalX ? 'nominal' : 'quantitative',
        title: xt ?? null,
        scale: nominalX
          ? undefined
          : {
              type: o.logX ? 'log' : 'linear',
              ...(o.logX ? {} : { zero: false }),
              nice: !o.xRange && !o.logX,
              ...(o.xRange ? { domain: o.xRange } : {})
            },
        axis: nominalX
          ? { labelAngle: 0 }
          : o.logX
            ? { format: '~r', values: rt.logTicks(...(o.xRange ?? rt.extent(ls, 'x'))) }
            : {},
        ...(nominalX ? { sort: '-y' } : {})
      };
      const Y = {
        field: 'y',
        type: 'quantitative',
        stack: null,
        title: yt ?? null,
        scale: {
          type: o.logY ? 'log' : 'linear',
          ...(o.logY ? {} : { zero: zeroY }),
          ...(o.yRange ? { domain: o.yRange } : {})
        },
        axis: o.logY ? { format: '~r', values: rt.logTicks(...(o.yRange ?? rt.extent(ls, 'y'))) } : {}
      };
      const tip = [
        { field: 'x', title: xt || 'x', ...(nominalX ? {} : { format: '.4~g' }) },
        { field: 'y', title: yt || 'y', format: '.4~g' }
      ];
      // beside a heat map's colour scale, named layers use the stroke channel: one legend for them, not one per layer
      const CH = ls.some(l => /heat|diverging|tiles/.test(l.$layer)) ? 'stroke' : 'color';
      const col = l => (l.name ? { [CH]: { datum: l.name, scale: S, legend: LG } } : {});
      const gcol = { color: { field: 'g', type: 'nominal', title: null, scale: S, legend: LG } };
      const mk = (l, c, m) => ({ ...m, ...(l.name ? {} : { color: c }) });
      const spec = (l, i) => {
        const E = l.enc,
          R = l.rows,
          c = cols[i];
        switch (l.$layer) {
          case 'line':
          case 'curve':
            return {
              data: { values: R.map(r => ({ x: E.x(r), y: E.y(r) })) },
              mark: mk(l, c, { type: 'line', strokeWidth: 2 }),
              encoding: { x: X, y: Y, tooltip: tip, ...col(l, c) }
            };
          case 'path':
            return {
              data: { values: R.map((r, i) => ({ x: E.x(r), y: E.y(r), i })) },
              mark: mk(l, c, { type: 'line', strokeWidth: 2 }),
              encoding: { x: X, y: Y, order: { field: 'i', type: 'quantitative' }, tooltip: tip, ...col(l, c) }
            };
          case 'points':
            return {
              data: { values: R.map(r => ({ x: E.x(r), y: E.y(r) })) },
              mark: mk(l, c, { type: 'point', filled: true, size: 50, opacity: 0.85 }),
              encoding: { x: X, y: Y, tooltip: tip, ...col(l, c) }
            };
          case 'pointsBy': {
            return {
              data: { values: R.map(r => ({ x: E.x(r), y: E.y(r), g: String(E.g(r)) })) },
              mark: { type: 'point', filled: true, size: 50, opacity: 0.8 },
              encoding: { x: X, y: Y, ...gcol, tooltip: [...tip, { field: 'g', title: rt.fieldName(E.g) || 'group' }] }
            };
          }
          case 'steps':
            return {
              data: { values: R.map(r => ({ x: E.x(r), y: E.y(r) })).sort((a, b) => a.x - b.x) },
              mark: mk(l, c, {
                type: 'area',
                interpolate: 'step',
                fillOpacity: ls.filter(q => q.$layer === 'steps').length > 1 ? 0 : 0.2,
                line: { strokeWidth: 1.5, ...(l.name ? {} : { color: c }) }
              }),
              encoding: { x: X, y: Y, tooltip: tip, ...col(l, c) }
            };
          case 'bars': {
            const vs = R.map(r => ({ x: E.x(r), y: E.y(r) }));
            if (nominalX)
              return {
                data: { values: vs },
                mark: mk(l, c, { type: 'bar', cornerRadiusEnd: 4 }),
                encoding: { x: X, y: Y, tooltip: tip, ...col(l, c) }
              };
            const xs = [...new Set(vs.map(v => v.x))].sort((a, b) => a - b);
            let w = Infinity;
            for (let i = 1; i < xs.length; i++) w = Math.min(w, xs[i] - xs[i - 1]);
            if (!isFinite(w)) w = 1;
            return {
              data: { values: vs.map(v => ({ ...v, x0: v.x - w / 2, x1: v.x + w / 2 })) },
              mark: mk(l, c, { type: 'bar', stroke: '#ffffff', strokeWidth: 0.5 }),
              encoding: {
                x: { ...X, field: 'x0', bin: { binned: true } },
                x2: { field: 'x1' },
                y: Y,
                tooltip: tip,
                ...col(l, c)
              }
            };
          }
          case 'histogram':
          case 'histogramBy': {
            return {
              data: { values: R.map(r => ({ x: E.x(r), ...(E.g ? { g: String(E.g(r)) } : {}) })) },
              mark: E.g
                ? { type: 'bar', fillOpacity: 0.12, strokeWidth: 1.6 }
                : { type: 'bar', stroke: '#ffffff', strokeWidth: 0.5, ...(l.name ? {} : { color: c }) },
              encoding: {
                x: { ...X, bin: { maxbins: 30 }, scale: undefined },
                y: { ...Y, aggregate: 'count', field: undefined, stack: E.g ? false : undefined, title: yt ?? 'count' },
                ...(E.g ? { ...gcol, stroke: { field: 'g', type: 'nominal', scale: S, legend: LG } } : col(l, c))
              }
            };
          }
          case 'errorBars': {
            const vs = R.map(r => {
              const y = E.y(r),
                e = E.e(r);
              return { x: E.x(r), y, lo: y - e, hi: y + e };
            });
            return {
              data: { values: vs },
              layer: [
                {
                  mark: mk(l, c, { type: 'rule', strokeWidth: 1.2 }),
                  encoding: { x: X, y: { ...Y, field: 'lo' }, y2: { field: 'hi' }, ...col(l, c) }
                },
                {
                  mark: mk(l, c, { type: 'point', filled: true, size: 40, opacity: 1 }),
                  encoding: {
                    x: X,
                    y: Y,
                    tooltip: [
                      ...tip,
                      { field: 'hi', title: '+1σ', format: '.4~g' },
                      { field: 'lo', title: '−1σ', format: '.4~g' }
                    ],
                    ...col(l, c)
                  }
                }
              ]
            };
          }
          case 'tiles':
          case 'shade': {
            const step = f => {
              const vs = [...new Set(R.map(f))].sort((a, b) => a - b);
              let d = Infinity;
              for (let i = 1; i < vs.length; i++) d = Math.min(d, vs[i] - vs[i - 1]);
              return isFinite(d) ? d : 1;
            };
            const dx = step(E.x),
              dy = step(E.y),
              g = l.$layer === 'tiles';
            return {
              data: {
                values: R.map(r => ({
                  x: E.x(r),
                  y: E.y(r),
                  x0: E.x(r) - dx / 2,
                  x1: E.x(r) + dx / 2,
                  y0: E.y(r) - dy / 2,
                  y1: E.y(r) + dy / 2,
                  ...(g ? { g: String(E.g(r)) } : {})
                }))
              },
              mark: { type: 'rect', ...(g || l.name ? {} : { color: GREY }) },
              encoding: {
                x: { ...X, field: 'x0' },
                x2: { field: 'x1' },
                y: { ...Y, field: 'y0' },
                y2: { field: 'y1' },
                ...(g ? gcol : col(l, c)),
                tooltip: [...tip, ...(g ? [{ field: 'g', title: rt.fieldName(E.g) || 'group' }] : [])]
              }
            };
          }
          case 'heat':
          case 'diverging': {
            const step = f => {
              const vs = [...new Set(R.map(f))].sort((a, b) => a - b);
              let d = Infinity;
              for (let i = 1; i < vs.length; i++) d = Math.min(d, vs[i] - vs[i - 1]);
              return isFinite(d) ? d : 1;
            };
            // continuous colour: one blue ramp, light to dark; diverging: blue below zero, red above, grey at zero
            const dx = step(E.x),
              dy = step(E.y),
              div = l.$layer === 'diverging',
              zt = rt.fieldName(E.z) || 'value';
            const vals = R.map(r => ({ x: E.x(r), y: E.y(r), z: E.z(r) }))
              .filter(v => typeof v.z === 'number' && isFinite(v.z))
              .map(v => ({ ...v, x0: v.x - dx / 2, x1: v.x + dx / 2, y0: v.y - dy / 2, y1: v.y + dy / 2 }));
            const m = div ? Math.max(rt.hi(vals.map(v => Math.abs(v.z))), 1e-12) : 0;
            const scale = div
              ? { domain: [-m, 0, m], range: ['#338ced', '#efefef', '#ec4647'] }
              : { range: ['#cce3fd', '#84b9f3', '#338ced', '#1757ac', '#0e3d7e'] };
            return {
              data: { values: vals },
              mark: { type: 'rect' },
              encoding: {
                x: {
                  ...X,
                  field: 'x0',
                  scale: {
                    ...X.scale,
                    nice: false,
                    domain: [rt.lo(vals.map(v => v.x0)), rt.hi(vals.map(v => v.x1))]
                  }
                },
                x2: { field: 'x1' },
                y: {
                  ...Y,
                  field: 'y0',
                  scale: {
                    ...Y.scale,
                    nice: false,
                    zero: false,
                    domain: [rt.lo(vals.map(v => v.y0)), rt.hi(vals.map(v => v.y1))]
                  }
                },
                y2: { field: 'y1' },
                color: {
                  field: 'z',
                  type: 'quantitative',
                  title: o.zLabel ?? zt,
                  scale,
                  legend: {
                    orient: 'bottom',
                    direction: 'horizontal',
                    gradientLength: Math.max(
                      120,
                      Math.min(
                        400,
                        (o.width ?? Math.min(760, (rt.out && rt.out.chartWidth && rt.out.chartWidth()) || 330)) - 120
                      )
                    ),
                    format: '.3~g',
                    titleOrient: 'left',
                    titleAnchor: 'middle'
                  }
                },
                tooltip: [...tip, { field: 'z', title: o.zLabel ?? zt, format: '.4~g' }]
              }
            };
          }
          case 'guide':
            return {
              data: { values: R.map(r => ({ x: E.x(r), y: E.y(r) })) },
              mark: { type: 'line', strokeDash: [5, 4], strokeWidth: 1.5, color: rt.ink2 },
              encoding: { x: X, y: Y }
            };
          case 'band':
            return {
              data: { values: [{ a: l.lo, b: l.hi }] },
              mark: { type: 'rect', color: '#ececec' },
              encoding: { x: { ...X, field: 'a' }, x2: { field: 'b' } }
            };
          case 'labels':
            return {
              data: { values: R.map(r => ({ x: E.x(r), y: E.y(r), t: E.t(r) })) },
              mark: { type: 'text', dy: -7, fontSize: 12, fontWeight: 600, color: rt.ink },
              encoding: { x: X, y: Y, text: { field: 't' } }
            };
          case 'rules':
            return {
              data: { values: R.map(r => ({ x: E.x(r), t: E.t(r) })) },
              layer: [
                { mark: { type: 'rule', strokeDash: [4, 3], color: rt.rule } },
                {
                  mark: {
                    type: 'text',
                    angle: 270,
                    align: 'right',
                    baseline: 'bottom',
                    dx: -4,
                    dy: -3,
                    y: 0,
                    fontSize: 11,
                    color: rt.ink2
                  },
                  encoding: { text: { field: 't' } }
                }
              ],
              encoding: { x: X }
            };
        }
      };
      const clip = m => ({
        ...m,
        ...(m.mark
          ? { mark: typeof m.mark === 'string' ? { type: m.mark, clip: true } : { ...m.mark, clip: true } }
          : {}),
        ...(m.layer ? { layer: m.layer.map(clip) } : {})
      });
      const layer = ls.map(spec).map(m => (o.xRange || o.yRange ? clip(m) : m));
      // the whole chart (axes included) about o.width wide; long titles wrap instead of widening it
      // width: the notebook's output width (a phone screen, give or take), up to 760 px; o.width wins
      const fill = !o.width && !(rt.out && rt.out.chartFill && !rt.out.chartFill()),
        avail = (rt.out && rt.out.chartWidth && rt.out.chartWidth()) || 330,
        W = o.width ?? Math.max(260, Math.min(760, avail));
      // a map (heat layer) keeps its proportions: one degree is as wide as it is tall, give or take
      const geo = l =>
        /^(lon|longitude)$/i.test(rt.fieldName(l.enc.x) || '') && /^(lat|latitude)$/i.test(rt.fieldName(l.enc.y) || '');
      const hl = ls.find(l => (l.$layer === 'heat' || l.$layer === 'diverging') && geo(l));
      let H = o.height ?? Math.round(Math.max(200, Math.min(380, (W - 56) * 0.62)));
      if (hl && !o.height) {
        const xs = hl.rows.map(hl.enc.x),
          ys = hl.rows.map(hl.enc.y),
          sx = rt.hi(xs) - rt.lo(xs),
          sy = rt.hi(ys) - rt.lo(ys);
        if (sx > 0 && sy > 0) H = Math.round(Math.max(120, Math.min(420, ((W - 56) * sy) / sx)));
      }
      return {
        width: fill ? 'container' : W - 56,
        height: H,
        ...(fill ? { autosize: { type: 'fit-x', contains: 'padding' } } : {}),
        ...(o.title
          ? {
              title: {
                text: rt.wrap(o.title, Math.floor((W - 44) / 8.6)),
                ...(o.subtitle ? { subtitle: rt.wrap(o.subtitle, Math.floor((W - 44) / 6.6)) } : {}),
                anchor: 'start',
                offset: 10
              }
            }
          : {}),
        layer,
        config: {
          font: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
          view: { stroke: 'transparent' },
          title: {
            fontSize: 15,
            fontWeight: 600,
            color: rt.ink,
            subtitleFontSize: 12,
            subtitleColor: rt.ink2,
            subtitlePadding: 4
          },
          axis: {
            labelColor: rt.ink2,
            titleColor: rt.ink2,
            titleFontWeight: 500,
            labelFontSize: 11,
            titleFontSize: 12,
            gridColor: '#ececec',
            domain: false,
            ticks: false,
            labelPadding: 4,
            titlePadding: 8
          },
          legend: {
            labelColor: rt.ink2,
            labelFontSize: 12,
            symbolStrokeWidth: 2,
            symbolSize: 70,
            labelLimit: 320,
            columnPadding: 14
          },
          text: { font: 'system-ui, sans-serif' }
        }
      };
    }
  };
  return rt;
})();
