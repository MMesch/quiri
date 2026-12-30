// The space module at run time: 3D views and scenes.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant SPACE_RUNTIME in runtime/text.ts.
rt => {
  const P = x => (rt.ar ? rt.ar.prim(x) : x);
  const sp = {};
  sp.surface = (f, a, b, c, d) => {
    const n = 48,
      pts = [],
      tri = [],
      vals = [];
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const x = a + ((b - a) * i) / n,
          y = c + ((d - c) * j) / n,
          z = P(f(x)(y));
        pts.push({ x, y, z });
        vals.push(z);
      }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = j * (n + 1) + i;
        tri.push({ a: k, b: k + 1, c: k + n + 2 }, { a: k, b: k + n + 2, c: k + n + 1 });
      }
    return rt.layer('mesh', [], {}, { m: { points: pts, triangles: tri, values: vals }, surface: true });
  };
  // marching tetrahedra: each cube of eight neighbouring values is cut into six tetrahedra; in each, the
  // level surface is one or two triangles, with corners where the values cross the level along an edge
  const TETS = [
    [0, 5, 1, 6],
    [0, 1, 2, 6],
    [0, 2, 3, 6],
    [0, 3, 7, 6],
    [0, 7, 4, 6],
    [0, 4, 5, 6]
  ];
  const CORNER = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1]
  ];
  sp.iso = (level, g0) => {
    const g = rt.g.need(g0);
    if (g.dims.length !== 3)
      throw new Error('isosurface needs a grid with three dimensions; this one has ' + g.dims.length);
    const [A, B, C] = g.dims,
      ca = g.coords[A].map(P),
      cb = g.coords[B].map(P),
      cc = g.coords[C].map(P),
      na = ca.length,
      nb = cb.length,
      nc = cc.length,
      L = P(level);
    const val = (i, j, k) => P(g.data[(i * nb + j) * nc + k]);
    const pts = [],
      vals = [],
      tri = [],
      seen = new Map();
    const vert = (p, q) => {
      const key = p[3] < q[3] ? p[3] + ',' + q[3] : q[3] + ',' + p[3];
      let v = seen.get(key);
      if (v !== undefined) return v;
      const t = (L - p[4]) / (q[4] - p[4] || 1e-30),
        x = p[0] + (q[0] - p[0]) * t,
        y = p[1] + (q[1] - p[1]) * t,
        z = p[2] + (q[2] - p[2]) * t;
      v = pts.length;
      pts.push({ x, y, z });
      vals.push(L);
      seen.set(key, v);
      return v;
    };
    for (let i = 0; i < na - 1; i++)
      for (let j = 0; j < nb - 1; j++)
        for (let k = 0; k < nc - 1; k++) {
          const cube = CORNER.map(([di, dj, dk]) => {
            const I = i + di,
              J = j + dj,
              K = k + dk;
            return [ca[I], cb[J], cc[K], (I * nb + J) * nc + K, val(I, J, K)];
          });
          let any = 0;
          for (const q of cube) any |= q[4] >= L ? 1 : 2;
          if (any !== 3) continue;
          for (const t of TETS) {
            const q = t.map(n => cube[n]),
              ins = q.filter(p => p[4] >= L),
              out = q.filter(p => p[4] < L);
            if (ins.length === 0 || ins.length === 4) continue;
            // each triangle faces outwards, from the values above the level to those below: a consistent winding, so lighting is smooth
            const dx = out[0][0] - ins[0][0],
              dy = out[0][1] - ins[0][1],
              dz = out[0][2] - ins[0][2];
            const face = (a, b, c) => {
              const A = pts[a],
                B = pts[b],
                C = pts[c],
                ux = B.x - A.x,
                uy = B.y - A.y,
                uz = B.z - A.z,
                vx = C.x - A.x,
                vy = C.y - A.y,
                vz = C.z - A.z;
              const nx = uy * vz - uz * vy,
                ny = uz * vx - ux * vz,
                nz = ux * vy - uy * vx;
              tri.push(nx * dx + ny * dy + nz * dz >= 0 ? { a, b, c } : { a, b: c, c: b });
            };
            if (ins.length === 1 || ins.length === 3) {
              const [s, o] = ins.length === 1 ? [ins[0], out] : [out[0], ins];
              face(vert(s, o[0]), vert(s, o[1]), vert(s, o[2]));
            } else {
              const a = vert(ins[0], out[0]),
                b = vert(ins[0], out[1]),
                c = vert(ins[1], out[1]),
                d = vert(ins[1], out[0]);
              face(a, b, c);
              face(a, c, d);
            }
          }
        }
    return { points: pts, triangles: tri, values: vals };
  };
  // numbers rounded to 5 significant digits: a scene in a saved notebook stays small
  sp.pack = d => {
    const r = x => (x == null || !Number.isFinite(x) ? 0 : +x.toPrecision(5));
    return { layers: d.layers.map(l => ({ ...l, p: l.p.map(r), c: l.c && l.c.map(r) })), o: d.o };
  };
  rt.sp = sp;
  // a scene as plain arrays for the renderer: positions, colours (numbers or groups), triangles
  rt.sceneData = s => {
    const ls = s.layers.map(l => {
      const k = l.$layer;
      if (k === 'points3' || k === 'path3') {
        const E = l.enc,
          rs = l.rows,
          p = new Array(rs.length * 3);
        rs.forEach((r, i) => {
          p[3 * i] = P(E.x(r));
          p[3 * i + 1] = P(E.y(r));
          p[3 * i + 2] = P(E.z(r));
        });
        const o = { kind: k === 'points3' ? 'points' : 'path', name: l.name, p };
        if (E.c) o.c = rs.map(r => P(E.c(r)));
        if (E.g) {
          const gs = rs.map(r => rt.show(E.g(r), 1).replace(/^"|"$/g, ''));
          o.groups = [...new Set(gs)];
          o.gi = gs.map(x => o.groups.indexOf(x));
        }
        return o;
      }
      if (k === 'mesh') {
        const m = l.m,
          p = new Array(m.points.length * 3);
        m.points.forEach((q, i) => {
          p[3 * i] = P(q.x);
          p[3 * i + 1] = P(q.y);
          p[3 * i + 2] = P(q.z);
        });
        const t = new Array(m.triangles.length * 3);
        m.triangles.forEach((q, i) => {
          t[3 * i] = q.a;
          t[3 * i + 1] = q.b;
          t[3 * i + 2] = q.c;
        });
        const c = m.values && m.values.length === m.points.length ? m.values.map(P) : undefined;
        return { kind: 'mesh', name: l.name, p, t, c, surface: !!l.surface };
      }
      throw new Error(
        "scene shows 3D layers (points3, path3, surface, mesh); '" + k + "' is a chart layer: use plot for it"
      );
    });
    return { layers: ls, o: s.o };
  };
};
