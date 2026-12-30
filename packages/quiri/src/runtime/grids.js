// The grids module at run time: gridded data, Zarr reading and writing.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant GRID_RUNTIME in runtime/text.ts.
rt => {
  const isNum = v => typeof v === 'number';
  const prod = xs => xs.reduce((a, b) => a * b, 1);
  const make = (dims, coords, data, extra) =>
    Object.assign({ $grid: 1, dims, coords, shape: dims.map(d => coords[d].length), data }, extra || {});
  const strides = shape => {
    const s = new Array(shape.length);
    let k = 1;
    for (let i = shape.length - 1; i >= 0; i--) {
      s[i] = k;
      k *= shape[i];
    }
    return s;
  };
  const fmtBytes = n =>
    n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' kB' : (n / 1048576).toFixed(2) + ' MB';
  const dimsText = g => g.dims.map(d => d + ' ' + g.coords[d].length).join(' × ');
  const axisOf = (g, d) => {
    const i = g.dims.indexOf(d);
    if (i < 0) throw new Error("the grid has no dimension '" + d + "' (it has " + g.dims.join(', ') + ')');
    return i;
  };
  const sortVals = vs => vs.sort((a, b) => (isNum(a) && isNum(b) ? a - b : String(a).localeCompare(String(b))));
  const g = {
    need: x => {
      if (x.stored)
        throw new Error(
          'this grid is still in its file: read it first with  name <- load grid  (select and pick before load read less)'
        );
      return x;
    },
    gridOf: (rec, f) => {
      const dims = Object.keys(rec),
        coords = {};
      for (const d of dims) coords[d] = rec[d].slice();
      const shape = dims.map(d => coords[d].length),
        n = prod(shape),
        data = new Array(n),
        idx = new Array(dims.length).fill(0);
      for (let k = 0; k < n; k++) {
        const c = {};
        dims.forEach((d, i) => {
          c[d] = coords[d][idx[i]];
        });
        data[k] = f(c);
        for (let i = dims.length - 1; i >= 0; i--) {
          if (++idx[i] < shape[i]) break;
          idx[i] = 0;
        }
      }
      return make(dims, coords, data);
    },
    fromTable: (spec, vf, rows) => {
      if (!rows.length) throw new Error('fromTable: the table is empty');
      const at = rows.map(r => spec(r)),
        dims = Object.keys(at[0]),
        coords = {},
        pos = {};
      for (const d of dims) {
        coords[d] = sortVals([...new Set(at.map(c => c[d]))]);
        pos[d] = new Map(coords[d].map((v, i) => [v, i]));
      }
      const shape = dims.map(d => coords[d].length),
        st = strides(shape),
        data = new Array(prod(shape)).fill(NaN);
      rows.forEach((r, j) => {
        let k = 0;
        dims.forEach((d, i) => {
          k += pos[d].get(at[j][d]) * st[i];
        });
        data[k] = vf(r);
      });
      return make(dims, coords, data);
    },
    cells: x => {
      g.need(x);
      const out = new Array(x.data.length),
        idx = new Array(x.dims.length).fill(0);
      for (let k = 0; k < x.data.length; k++) {
        const at = {};
        x.dims.forEach((d, i) => {
          at[d] = x.coords[d][idx[i]];
        });
        out[k] = { at, value: x.data[k] };
        for (let i = x.dims.length - 1; i >= 0; i--) {
          if (++idx[i] < x.shape[i]) break;
          idx[i] = 0;
        }
      }
      return out;
    },
    mapGrid: (f, x) =>
      make(
        x.dims,
        x.coords,
        g.need(x).data.map(v => f(v))
      ),
    combine: (f, a, b) => {
      g.need(a);
      g.need(b);
      for (const d of a.dims)
        if (b.dims.includes(d)) {
          const ca = a.coords[d],
            cb = b.coords[d];
          if (ca.length !== cb.length || ca.some((v, i) => v !== cb[i]))
            throw new Error(
              "combine: the two grids have different coordinates along '" +
                d +
                "' (" +
                ca.length +
                ' and ' +
                cb.length +
                ' values): select the same ones first'
            );
        }
      const dims = [...a.dims, ...b.dims.filter(d => !a.dims.includes(d))],
        coords = {};
      for (const d of dims) coords[d] = a.coords[d] || b.coords[d];
      const shape = dims.map(d => coords[d].length),
        n = prod(shape),
        sa = strides(a.shape),
        sb = strides(b.shape);
      const ka = dims.map(d => {
          const i = a.dims.indexOf(d);
          return i < 0 ? 0 : sa[i];
        }),
        kb = dims.map(d => {
          const i = b.dims.indexOf(d);
          return i < 0 ? 0 : sb[i];
        });
      const data = new Array(n),
        idx = new Array(dims.length).fill(0);
      for (let k = 0; k < n; k++) {
        let ia = 0,
          ib = 0;
        for (let i = 0; i < dims.length; i++) {
          ia += idx[i] * ka[i];
          ib += idx[i] * kb[i];
        }
        data[k] = f(a.data[ia])(b.data[ib]);
        for (let i = dims.length - 1; i >= 0; i--) {
          if (++idx[i] < shape[i]) break;
          idx[i] = 0;
        }
      }
      return make(dims, coords, data);
    },
    reduce: (d, f, x) => {
      g.need(x);
      const ax = axisOf(x, d),
        dims = x.dims.filter(e => e !== d),
        coords = {};
      for (const e of dims) coords[e] = x.coords[e];
      const st = strides(x.shape),
        shape = dims.map(e => coords[e].length),
        n = prod(shape),
        data = new Array(n),
        idx = new Array(dims.length).fill(0),
        len = x.shape[ax];
      const other = x.dims.map((e, i) => i).filter(i => i !== ax);
      for (let k = 0; k < n; k++) {
        let base = 0;
        other.forEach((i, j) => {
          base += idx[j] * st[i];
        });
        const vs = new Array(len);
        for (let t = 0; t < len; t++) vs[t] = x.data[base + t * st[ax]];
        data[k] = f(vs);
        for (let i = dims.length - 1; i >= 0; i--) {
          if (++idx[i] < shape[i]) break;
          idx[i] = 0;
        }
      }
      return make(dims, coords, data);
    },
    // keep the positions along one dimension (a list of indices): in memory, or in the stored selection
    keep: (x, ax, keepIdx, drop) => {
      const d = x.dims[ax],
        coords = { ...x.coords };
      const dims = drop ? x.dims.filter((e, i) => i !== ax) : x.dims;
      if (drop) delete coords[d];
      else coords[d] = keepIdx.map(i => x.coords[d][i]);
      if (x.stored) {
        const s = x.stored,
          full = s.dims.indexOf(d),
          sel = s.sel.slice(),
          dropped = s.drop.slice();
        sel[full] = keepIdx.map(i => s.sel[full][i]);
        if (drop) dropped[full] = true;
        return make(dims, coords, undefined, { stored: { ...s, sel, drop: dropped }, units: x.units });
      }
      const st = strides(x.shape),
        shape = x.dims.map((e, i) => (i === ax ? keepIdx.length : x.shape[i])),
        n = prod(shape),
        data = new Array(n),
        idx = new Array(x.dims.length).fill(0);
      for (let k = 0; k < n; k++) {
        let src = 0;
        for (let i = 0; i < idx.length; i++) src += (i === ax ? keepIdx[idx[i]] : idx[i]) * st[i];
        data[k] = x.data[src];
        for (let i = idx.length - 1; i >= 0; i--) {
          if (++idx[i] < shape[i]) break;
          idx[i] = 0;
        }
      }
      return make(dims, coords, data, { units: x.units });
    },
    select: (d, p, x) => {
      const ax = axisOf(x, d),
        ks = [];
      x.coords[d].forEach((v, i) => {
        if (p(v)) ks.push(i);
      });
      if (!ks.length) throw new Error("select: no coordinate of '" + d + "' passes the test");
      return g.keep(x, ax, ks, false);
    },
    pick: (d, v, x) => {
      const ax = axisOf(x, d),
        cs = x.coords[d];
      let best = -1;
      if (isNum(v)) {
        let bd = Infinity;
        cs.forEach((c, i) => {
          const e = Math.abs(c - v);
          if (e < bd) {
            bd = e;
            best = i;
          }
        });
      } else best = cs.indexOf(v);
      if (best < 0) throw new Error("pick: '" + d + "' has no coordinate " + rt.show(v));
      return g.keep(x, ax, [best], true);
    },
    coordsOf: (d, x) => {
      axisOf(x, d);
      return x.coords[d].slice();
    },
    show: x => {
      const kind = x.stored ? 'Stored grid' : 'Grid',
        n = prod(x.shape);
      if (x.stored)
        return (
          kind +
          ' ' +
          (x.dims.length ? dimsText(x) : '(one value)') +
          ' in ' +
          x.stored.src.name +
          ': nothing read yet (' +
          n +
          ' value' +
          (n === 1 ? '' : 's') +
          ' selected)'
        );
      const fin = x.data.filter(v => isNum(v) && isFinite(v));
      let lo = Infinity,
        hi = -Infinity;
      for (const v of fin) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const range = fin.length ? ', from ' + rt.num(lo) + ' to ' + rt.num(hi) : '';
      return (
        kind + ' ' + (x.dims.length ? dimsText(x) : '(one value)') + ': ' + n + ' value' + (n === 1 ? '' : 's') + range
      );
    },
    // ------------------------------------------------------------------ Zarr
    // a Zarr store in a zip file (as zarr-python's ZipStore writes): read whole, once; entries stored or deflated
    zipStore: path => {
      const http = /^https?:\/\//.test(path);
      let dir;
      const open = async () => {
        if (dir) return dir;
        let b;
        if (http) {
          const r = await fetch(path);
          if (!r.ok) throw new Error('reading ' + path + ': HTTP ' + r.status);
          b = new Uint8Array(await r.arrayBuffer());
        } else b = await rt.out.readBytes(path);
        const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
        let e = b.length - 22;
        while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
        if (e < 0) throw new Error(path + ' is not a zip file');
        const n = v.getUint16(e + 10, true);
        let p = v.getUint32(e + 16, true);
        const ents = new Map();
        for (let i = 0; i < n; i++) {
          const method = v.getUint16(p + 10, true),
            size = v.getUint32(p + 20, true),
            nl = v.getUint16(p + 28, true),
            xl = v.getUint16(p + 30, true),
            cl = v.getUint16(p + 32, true),
            off = v.getUint32(p + 42, true);
          const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
          ents.set(name.replace(/^\.\//, ''), { method, size, off });
          p += 46 + nl + xl + cl;
        }
        return (dir = { b, v, ents });
      };
      return {
        name: path,
        http,
        get: async key => {
          const z = await open(),
            en = z.ents.get(key);
          if (!en) return undefined;
          const start = en.off + 30 + z.v.getUint16(en.off + 26, true) + z.v.getUint16(en.off + 28, true),
            data = z.b.subarray(start, start + en.size);
          if (en.method === 0) return data.slice();
          if (en.method === 8) return g.stream(data, 'deflate-raw', 'in');
          throw new Error(
            path + ': the entry ' + key + ' is compressed in a way quiri cannot read (zip method ' + en.method + ')'
          );
        },
        set: async () => {
          throw new Error('quiri cannot write into a zip file: write a folder (a name without .zip)');
        }
      };
    },
    // a Zarr store as one JSON file of references (fsspec / kerchunk format, version 1) whose chunks are inlined:
    // "base64:…" for bytes, a string or an object for metadata. Chunks kept in other files ([url, offset, length]) are not read yet.
    jsonStore: path => {
      const http = /^https?:\/\//.test(path);
      let refs;
      const open = async () => {
        if (refs) return refs;
        let b;
        if (http) {
          const r = await fetch(path);
          if (!r.ok) throw new Error('reading ' + path + ': HTTP ' + r.status);
          b = new Uint8Array(await r.arrayBuffer());
        } else b = await rt.out.readBytes(path);
        const j = JSON.parse(new TextDecoder().decode(b));
        return (refs = j.refs || j);
      };
      return {
        name: path,
        http,
        get: async key => {
          const r = await open(),
            v = r[key];
          if (v === undefined) return undefined;
          if (typeof v === 'string') {
            if (v.startsWith('base64:')) {
              const s = atob(v.slice(7)),
                o = new Uint8Array(s.length);
              for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i);
              return o;
            }
            return new TextEncoder().encode(v);
          }
          if (Array.isArray(v))
            throw new Error(
              path +
                ': the chunk ' +
                key +
                ' is kept in another file (' +
                v[0] +
                '), which quiri cannot read yet: inline the chunks'
            );
          return new TextEncoder().encode(JSON.stringify(v));
        },
        set: async () => {
          throw new Error('quiri cannot write into a reference file: write a folder (a name without .json)');
        }
      };
    },
    store: path => {
      if (/\.zip$/i.test(path)) return g.zipStore(path);
      if (/\.json$/i.test(path)) return g.jsonStore(path);
      const http = /^https?:\/\//.test(path),
        base = path.replace(/\/+$/, '');
      return {
        name: path,
        http,
        get: async key => {
          if (http) {
            const r = await fetch(base + '/' + key);
            if (r.status === 404 || r.status === 403) return undefined;
            if (!r.ok) throw new Error('reading ' + base + '/' + key + ': HTTP ' + r.status);
            return new Uint8Array(await r.arrayBuffer());
          }
          try {
            return await rt.out.readBytes(base + '/' + key);
          } catch (e) {
            return undefined;
          }
        },
        set: async (key, bytes) => {
          if (http) throw new Error('cannot write to a web address');
          await rt.out.writeBytes(base + '/' + key, bytes);
        }
      };
    },
    json: async (st, key) => {
      const b = await st.get(key);
      return b === undefined ? undefined : JSON.parse(new TextDecoder().decode(b));
    },
    stream: async (bytes, how, dir) => {
      const S = dir === 'in' ? DecompressionStream : CompressionStream;
      return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new S(how))).arrayBuffer());
    },
    dtypes: {
      float64: [Float64Array, 8],
      float32: [Float32Array, 4],
      int32: [Int32Array, 4],
      int16: [Int16Array, 2],
      int8: [Int8Array, 1],
      uint8: [Uint8Array, 1],
      uint16: [Uint16Array, 2],
      uint32: [Uint32Array, 4],
      int64: [BigInt64Array, 8],
      uint64: [BigUint64Array, 8]
    },
    v2types: {
      '<f8': 'float64',
      '<f4': 'float32',
      '<i4': 'int32',
      '<i2': 'int16',
      '|i1': 'int8',
      '|u1': 'uint8',
      '<u2': 'uint16',
      '<u4': 'uint32',
      '<i8': 'int64',
      '<u8': 'uint64'
    },
    // one array's metadata, in one shape for both formats
    arrayMeta: (name, m, attrs) => {
      if (m.zarr_format === 3) {
        const comp = [],
          dt = m.data_type,
          bytes = m.codecs.find(c => c.name === 'bytes');
        for (const c of m.codecs) {
          if (c.name === 'bytes') continue;
          if (c.name === 'gzip' || c.name === 'zlib') comp.push(c.name);
          else
            throw new Error(
              "Zarr array '" +
                name +
                "' uses the codec '" +
                c.name +
                "', which quiri cannot read yet (it reads uncompressed, gzip and zlib chunks)"
            );
        }
        if (bytes && bytes.configuration && bytes.configuration.endian === 'big')
          throw new Error("Zarr array '" + name + "' is big-endian, which quiri cannot read yet");
        const enc = m.chunk_key_encoding || { name: 'default' },
          sep = (enc.configuration && enc.configuration.separator) || (enc.name === 'v2' ? '.' : '/');
        return {
          name,
          shape: m.shape,
          chunks: m.chunk_grid.configuration.chunk_shape,
          dtype: dt,
          comp,
          fill: m.fill_value,
          dims: m.dimension_names || null,
          attrs: m.attributes || {},
          key:
            enc.name === 'v2'
              ? ix => name + '/' + (ix.length ? ix.join(sep) : '0')
              : ix => name + '/c' + (ix.length ? sep + ix.join(sep) : '')
        };
      }
      const dt = g.v2types[m.dtype];
      if (!dt)
        throw new Error("Zarr array '" + name + "' has the data type " + m.dtype + ', which quiri cannot read yet');
      if (m.order && m.order !== 'C')
        throw new Error("Zarr array '" + name + "' is stored in Fortran order, which quiri cannot read yet");
      if (m.filters && m.filters.length)
        throw new Error("Zarr array '" + name + "' uses filters, which quiri cannot read yet");
      const c = m.compressor,
        comp = !c ? [] : c.id === 'gzip' || c.id === 'zlib' ? [c.id] : null;
      if (!comp)
        throw new Error(
          "Zarr array '" +
            name +
            "' is compressed with " +
            c.id +
            ', which quiri cannot read yet (it reads uncompressed, gzip and zlib chunks)'
        );
      const sep = m.dimension_separator || '.';
      return {
        name,
        shape: m.shape,
        chunks: m.chunks,
        dtype: dt,
        comp,
        fill: m.fill_value,
        dims: (attrs && attrs._ARRAY_DIMENSIONS) || null,
        attrs: attrs || {},
        key: ix => name + '/' + (ix.length ? ix.join(sep) : '0')
      };
    },
    chunk: async (st, a, ix) => {
      let b = await st.get(a.key(ix));
      const n = prod(a.chunks),
        T = g.dtypes[a.dtype];
      if (!T)
        throw new Error("Zarr array '" + a.name + "' has the data type " + a.dtype + ', which quiri cannot read yet');
      if (b === undefined) {
        const fill = a.fill === 'NaN' || a.fill === null || a.fill === undefined ? NaN : Number(a.fill);
        return { vals: new Float64Array(n).fill(fill), bytes: 0 };
      }
      const size = b.length;
      for (const c of [...a.comp].reverse()) b = await g.stream(b, c === 'zlib' ? 'deflate' : 'gzip', 'in');
      const arr = new T[0](b.buffer.slice(b.byteOffset, b.byteOffset + n * T[1]));
      return {
        vals: T[0] === BigInt64Array || T[0] === BigUint64Array ? Float64Array.from(arr, Number) : arr,
        bytes: size
      };
    },
    readAll: async (st, a) => {
      const nc = a.shape.map((s, i) => Math.ceil(s / a.chunks[i]));
      if (a.shape.length !== 1) throw new Error('coordinates must be one-dimensional');
      const out = [];
      for (let c = 0; c < nc[0]; c++) {
        const { vals } = await g.chunk(st, a, [c]);
        for (let i = 0; i < a.chunks[0] && c * a.chunks[0] + i < a.shape[0]; i++) out.push(vals[i]);
      }
      return out;
    },
    readZarr: async path => {
      const st = g.store(path);
      let metas = {};
      const root = await g.json(st, 'zarr.json');
      if (root) {
        if (root.node_type === 'array')
          throw new Error(path + ' is a single Zarr array: quiri reads groups (a dataset of arrays)');
        const cm = root.consolidated_metadata && root.consolidated_metadata.metadata;
        if (!cm)
          throw new Error(
            path +
              ' has no consolidated metadata, so quiri cannot tell which arrays it holds (xarray writes it by default: to_zarr(..., consolidated=True))'
          );
        for (const [k, m] of Object.entries(cm))
          if (m.node_type === 'array' && !k.includes('/')) metas[k] = g.arrayMeta(k, m);
      } else {
        const z = await g.json(st, '.zmetadata');
        if (!z) throw new Error('no Zarr store at ' + path + ' (looked for zarr.json and .zmetadata)');
        for (const [k, m] of Object.entries(z.metadata))
          if (k.endsWith('/.zarray') && k.split('/').length === 2) {
            const name = k.split('/')[0];
            metas[name] = g.arrayMeta(name, m, z.metadata[name + '/.zattrs']);
          }
      }
      const coordNames = Object.keys(metas).filter(k => {
        const a = metas[k];
        return a.shape.length === 1 && a.dims && a.dims[0] === k;
      });
      const coords = {};
      for (const k of coordNames) coords[k] = await g.readAll(st, metas[k]);
      const out = {};
      for (const [k, a] of Object.entries(metas)) {
        if (coordNames.includes(k) || !a.shape.length) continue;
        const dims = a.dims || a.shape.map((s, i) => 'dim_' + i),
          cs = {};
        dims.forEach((d, i) => {
          cs[d] =
            coords[d] && coords[d].length === a.shape[i] ? coords[d] : Array.from({ length: a.shape[i] }, (v, j) => j);
        });
        out[k] = make(dims, cs, undefined, {
          stored: {
            src: st,
            arr: a,
            dims,
            sel: a.shape.map(s => Array.from({ length: s }, (v, j) => j)),
            drop: dims.map(() => false)
          },
          units: typeof a.attrs.units === 'string' ? a.attrs.units : undefined
        });
      }
      if (!Object.keys(out).length) throw new Error(path + ' holds no data arrays');
      return out;
    },
    load: async x => {
      if (!x.stored) return x;
      const s = x.stored,
        a = s.arr,
        cs = a.chunks;
      // the chunks the selection touches, then the selected values out of them
      const need = s.sel.map((ix, i) => [...new Set(ix.map(j => Math.floor(j / cs[i])))]);
      const keys = need.reduce((acc, list) => acc.flatMap(p => list.map(c => [...p, c])), [[]]);
      const got = new Map();
      let bytes = 0;
      await Promise.all(
        keys.map(async ix => {
          const c = await g.chunk(s.src, a, ix);
          bytes += c.bytes;
          got.set(ix.join(','), c.vals);
        })
      );
      const cst = strides(cs),
        total = prod(a.shape.map((n, i) => Math.ceil(n / cs[i])));
      const shape = s.sel.map(ix => ix.length),
        n = prod(shape),
        data = new Array(n),
        idx = new Array(shape.length).fill(0);
      for (let k = 0; k < n; k++) {
        const full = idx.map((j, i) => s.sel[i][j]),
          key = full.map((j, i) => Math.floor(j / cs[i])).join(',');
        let off = 0;
        full.forEach((j, i) => {
          off += (j % cs[i]) * cst[i];
        });
        data[k] = got.get(key)[off];
        for (let i = shape.length - 1; i >= 0; i--) {
          if (++idx[i] < shape[i]) break;
          idx[i] = 0;
        }
      }
      rt.out.print(
        'read ' +
          keys.length +
          ' of ' +
          total +
          ' chunk' +
          (total === 1 ? '' : 's') +
          " of '" +
          a.name +
          "' (" +
          fmtBytes(bytes) +
          ')'
      );
      return make(x.dims, x.coords, data, { units: x.units });
    },
    writeZarr: async (path, rec) => {
      if (!rec || typeof rec !== 'object' || rec.$grid)
        throw new Error('writeZarr takes a record of grids, such as { air = air }');
      const st = g.store(path),
        coords = {},
        vars = Object.entries(rec);
      for (const [k, x] of vars) {
        if (!x || !x.$grid) throw new Error("writeZarr: '" + k + "' is not a grid");
        g.need(x);
        for (const d of x.dims) {
          const c = x.coords[d];
          if (!c.every(isNum))
            throw new Error(
              "writeZarr: the coordinates of '" + d + "' are not numbers (Zarr coordinates here are numbers)"
            );
          if (coords[d] && (coords[d].length !== c.length || coords[d].some((v, i) => v !== c[i])))
            throw new Error("writeZarr: the grids disagree about the coordinates of '" + d + "'");
          coords[d] = c;
        }
        if (coords[k]) throw new Error("writeZarr: '" + k + "' is also the name of a dimension");
      }
      const enc = async vals =>
        g.stream(new Uint8Array(Float64Array.from(vals, v => (isNum(v) ? v : NaN)).buffer), 'gzip', 'out');
      const meta = (shape, chunks, dims) => ({
        zarr_format: 3,
        node_type: 'array',
        shape,
        data_type: 'float64',
        chunk_grid: { name: 'regular', configuration: { chunk_shape: chunks } },
        chunk_key_encoding: { name: 'default', configuration: { separator: '/' } },
        fill_value: 'NaN',
        codecs: [
          { name: 'bytes', configuration: { endian: 'little' } },
          { name: 'gzip', configuration: { level: 6 } }
        ],
        dimension_names: dims,
        attributes: {},
        storage_transformers: []
      });
      const arrays = {};
      let bytes = 0,
        chunks = 0;
      const put = async (key, b) => {
        await st.set(key, b);
        bytes += b.length;
      };
      for (const [d, c] of Object.entries(coords)) {
        arrays[d] = meta([c.length], [c.length], [d]);
        await put(d + '/c/0', await enc(c));
        chunks++;
      }
      for (const [k, x] of vars) {
        const ch = x.shape.map((n, i) => (i === 0 && x.shape.length > 1 ? 1 : n));
        arrays[k] = meta(x.shape, ch, x.dims);
        if (x.units) arrays[k].attributes.units = x.units;
        const per = prod(ch),
          nc = x.shape.length > 1 ? x.shape[0] : 1;
        for (let c = 0; c < nc; c++) {
          await put(
            k + '/c/' + (x.shape.length > 1 ? [c, ...ch.slice(1).map(() => 0)] : [0]).join('/'),
            await enc(x.data.slice(c * per, (c + 1) * per))
          );
          chunks++;
        }
      }
      for (const [k, m] of Object.entries(arrays))
        await put(k + '/zarr.json', new TextEncoder().encode(JSON.stringify(m, null, 1)));
      await put(
        'zarr.json',
        new TextEncoder().encode(
          JSON.stringify(
            {
              zarr_format: 3,
              node_type: 'group',
              attributes: {},
              consolidated_metadata: { kind: 'inline', must_understand: false, metadata: arrays }
            },
            null,
            1
          )
        )
      );
      return (
        'wrote ' +
        path +
        ': ' +
        vars.map(([k, x]) => k + ' (' + dimsText(x) + ')').join(', ') +
        '; ' +
        chunks +
        ' chunks, ' +
        fmtBytes(bytes) +
        ' (Zarr v3, gzip)'
      );
    }
  };
  return g;
};
