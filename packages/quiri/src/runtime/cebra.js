// The cebra module at run time: CEBRA (Schneider, Lee and Mathis, Nature 2023), consistent embeddings of
// recordings, trained by contrastive learning. This file is not imported as a module: its text is evaluated in the
// session's realm, as one expression. embed-runtime.mjs turns it into the string constant in runtime/text-cebra.ts.
//
// It follows the reference implementation (github.com/AdaptiveMotorControlLab/CEBRA):
//   model   "offset10-model": Conv1d(neurons, units, 2), GELU; three residual blocks of Conv1d(units, units, 3)
//           and GELU, each added to its input cropped by one step at both ends; Conv1d(units, dims, 3); the
//           output normalised to length 1. A window of 10 time steps (5 before, 4 after) gives one point.
//   loss    InfoNCE: mean over the batch of -<f(x), f(y+)>/t + log sum_j exp(<f(x), f(y-_j)>/t), with the
//           negatives shared across the batch and the positive left out of the sum.
//   pairs   CEBRA-Time: the positive is `offset` steps later. CEBRA-Behavior ("time_delta"): the sample whose
//           behaviour is nearest to the reference's behaviour plus a change seen over `offset` steps somewhere
//           in the recording. Negatives: uniform over the recording.
//   fit     Adam; weights and biases start uniform in +-1/sqrt(fan in), as PyTorch's Conv1d.
//
// Two engines compute the same network. With WebGPU or WebGL, TensorFlow.js (assets/quiri/tf.js, loaded then).
// Otherwise (and in Node) plain JavaScript, with the backward pass written out: TensorFlow.js's own CPU backend
// is its reference implementation, about ten times slower.
rt => {
  const BEFORE = 5,
    WINDOW = 10;
  // random numbers from a seed (mulberry32), so a notebook trains the same way each time
  const rng = seed => {
    let a = seed >>> 0 || 1;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const matrix = (rows, what) => {
    if (!Array.isArray(rows) || !rows.length) throw new Error('cebra: ' + what + ' has no rows');
    const n = rows[0].length;
    if (!n) throw new Error('cebra: ' + what + ' has rows without numbers');
    const d = new Float32Array(rows.length * n);
    rows.forEach((r, i) => {
      if (r.length !== n)
        throw new Error('cebra: row ' + i + ' of ' + what + ' has ' + r.length + ' numbers, not ' + n);
      for (let j = 0; j < n; j++) d[i * n + j] = rt.ar.prim(r[j]);
    });
    return { d, rows: rows.length, cols: n };
  };
  // the layers: [kernel, in, out] weights (the layout of TensorFlow's conv1d) and biases, as plain arrays
  const shapes = (n, u, dims) => [
    { k: 2, cin: n, cout: u },
    { k: 3, cin: u, cout: u },
    { k: 3, cin: u, cout: u },
    { k: 3, cin: u, cout: u },
    { k: 3, cin: u, cout: dims }
  ];
  const initial = (r, sh) =>
    sh.map(({ k, cin, cout }) => {
      const b = 1 / Math.sqrt(k * cin),
        w = new Float32Array(k * cin * cout),
        bias = new Float32Array(cout);
      for (let i = 0; i < w.length; i++) w[i] = (2 * r() - 1) * b;
      for (let i = 0; i < cout; i++) bias[i] = (2 * r() - 1) * b;
      return { k, cin, cout, w, b: bias };
    });

  // ---- the plain JavaScript engine ----
  // erf (Abramowitz and Stegun 7.1.26, error below 1.5e-7), GELU and its slope
  const erf = x => {
    const s = x < 0 ? -1 : 1,
      a = Math.abs(x),
      t = 1 / (1 + 0.3275911 * a);
    return (
      s *
      (1 -
        ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
          t *
          Math.exp(-a * a))
    );
  };
  const INV_SQRT2 = Math.SQRT1_2,
    INV_SQRT2PI = 1 / Math.sqrt(2 * Math.PI);
  // conv: x [len, cin] -> z [len - k + 1, cout]
  const convF = (L, x, len, z) => {
    const { k, cin, cout, w, b } = L,
      out = len - k + 1;
    for (let t = 0; t < out; t++) {
      const zo = t * cout;
      for (let o = 0; o < cout; o++) z[zo + o] = b[o];
      for (let j = 0; j < k; j++) {
        const xo = (t + j) * cin,
          wo = j * cin * cout;
        for (let i = 0; i < cin; i++) {
          const xv = x[xo + i];
          if (xv === 0) continue;
          const wr = wo + i * cout;
          for (let o = 0; o < cout; o++) z[zo + o] += xv * w[wr + o];
        }
      }
    }
  };
  // its transpose: dz -> dx (added), and the weight and bias slopes (added)
  const convB = (L, x, len, dz, dx, G) => {
    const { k, cin, cout, w } = L,
      out = len - k + 1;
    for (let t = 0; t < out; t++) {
      const zo = t * cout;
      for (let o = 0; o < cout; o++) G.b[o] += dz[zo + o];
      for (let j = 0; j < k; j++) {
        const xo = (t + j) * cin,
          wo = j * cin * cout;
        for (let i = 0; i < cin; i++) {
          const wr = wo + i * cout,
            xv = x[xo + i];
          let s = 0;
          for (let o = 0; o < cout; o++) {
            const g = dz[zo + o];
            s += g * w[wr + o];
            G.w[wr + o] += xv * g;
          }
          if (dx) dx[xo + i] += s;
        }
      }
    }
  };
  // one window through the network, keeping what the backward pass needs
  const cpuForward = (layers, x) => {
    const keep = [];
    let h = x,
      len = WINDOW;
    layers.forEach((L, li) => {
      const out = len - L.k + 1,
        z = new Float32Array(out * L.cout);
      convF(L, h, len, z);
      if (li === layers.length - 1) {
        keep.push({ h, len, z });
        h = z;
      } else {
        const a = new Float32Array(z.length);
        for (let i = 0; i < z.length; i++) a[i] = 0.5 * z[i] * (1 + erf(z[i] * INV_SQRT2));
        let next = a;
        if (li > 0) {
          // residual: the input cropped by one step at both ends, plus the new part
          next = new Float32Array(a.length);
          for (let t = 0; t < out; t++)
            for (let o = 0; o < L.cout; o++) next[t * L.cout + o] = h[(t + 1) * L.cin + o] + a[t * L.cout + o];
        }
        keep.push({ h, len, z });
        h = next;
      }
      len = out;
    });
    let r = 0;
    for (const v of h) r += v * v;
    r = Math.sqrt(r) + 1e-8;
    const e = new Float32Array(h.length);
    for (let i = 0; i < h.length; i++) e[i] = h[i] / r;
    return { e, r, keep };
  };
  const cpuBackward = (layers, f, de, grads) => {
    // through the normalisation: dy = (de - e (e . de)) / r
    let dot = 0;
    for (let i = 0; i < de.length; i++) dot += f.e[i] * de[i];
    let dh = new Float32Array(de.length);
    for (let i = 0; i < de.length; i++) dh[i] = (de[i] - f.e[i] * dot) / f.r;
    for (let li = layers.length - 1; li >= 0; li--) {
      const L = layers[li],
        { h, len, z } = f.keep[li];
      let dz = dh;
      const dx = new Float32Array(len * L.cin);
      if (li < layers.length - 1) {
        dz = new Float32Array(z.length);
        for (let i = 0; i < z.length; i++) {
          const v = z[i];
          dz[i] = dh[i] * (0.5 * (1 + erf(v * INV_SQRT2)) + v * INV_SQRT2PI * Math.exp(-0.5 * v * v));
        }
        if (li > 0) {
          const out = len - L.k + 1;
          for (let t = 0; t < out; t++) for (let o = 0; o < L.cout; o++) dx[(t + 1) * L.cin + o] += dh[t * L.cout + o];
        }
      }
      convB(L, h, len, dz, li > 0 ? dx : null, grads[li]);
      dh = dx;
    }
  };
  const cpuEngine = (layers, data, cols) => {
    const win = t => data.subarray((t - BEFORE) * cols, (t - BEFORE + WINDOW) * cols);
    const m = layers.map(L => ({ w: new Float32Array(L.w.length), b: new Float32Array(L.b.length) }));
    const v = layers.map(L => ({ w: new Float32Array(L.w.length), b: new Float32Array(L.b.length) }));
    let steps = 0;
    return {
      name: 'cpu',
      step(ref, pos, neg, tau, lr) {
        const n = ref.length,
          F = ref.map(t => cpuForward(layers, win(t))),
          P = pos.map(t => cpuForward(layers, win(t))),
          N = neg.map(t => cpuForward(layers, win(t))),
          d = F[0].e.length;
        const dF = F.map(() => new Float32Array(d)),
          dP = P.map(() => new Float32Array(d)),
          dN = N.map(() => new Float32Array(d));
        let loss = 0;
        const S = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          let sp = 0;
          for (let k = 0; k < d; k++) sp += F[i].e[k] * P[i].e[k];
          sp /= tau;
          let mx = -Infinity;
          for (let j = 0; j < n; j++) {
            let s = 0;
            for (let k = 0; k < d; k++) s += F[i].e[k] * N[j].e[k];
            S[j] = s / tau;
            if (S[j] > mx) mx = S[j];
          }
          let sum = 0;
          for (let j = 0; j < n; j++) sum += S[j] = Math.exp(S[j] - mx);
          loss += -sp + mx + Math.log(sum);
          // slopes of this row's loss, divided by n for the mean
          for (let k = 0; k < d; k++) {
            dF[i][k] -= P[i].e[k] / (tau * n);
            dP[i][k] -= F[i].e[k] / (tau * n);
          }
          for (let j = 0; j < n; j++) {
            const p = S[j] / sum / (tau * n);
            for (let k = 0; k < d; k++) {
              dF[i][k] += p * N[j].e[k];
              dN[j][k] += p * F[i].e[k];
            }
          }
        }
        const grads = layers.map(L => ({ w: new Float32Array(L.w.length), b: new Float32Array(L.b.length) }));
        for (let i = 0; i < n; i++) {
          cpuBackward(layers, F[i], dF[i], grads);
          cpuBackward(layers, P[i], dP[i], grads);
          cpuBackward(layers, N[i], dN[i], grads);
        }
        // Adam
        steps++;
        const c1 = 1 - Math.pow(0.9, steps),
          c2 = 1 - Math.pow(0.999, steps);
        layers.forEach((L, li) => {
          for (const key of ['w', 'b']) {
            const p = L[key],
              g = grads[li][key],
              mm = m[li][key],
              vv = v[li][key];
            for (let i = 0; i < p.length; i++) {
              mm[i] = 0.9 * mm[i] + 0.1 * g[i];
              vv[i] = 0.999 * vv[i] + 0.001 * g[i] * g[i];
              p[i] -= (lr * (mm[i] / c1)) / (Math.sqrt(vv[i] / c2) + 1e-8);
            }
          }
        });
        return loss / n;
      },
      async embed(ts, padded, pcols) {
        return ts.map(t =>
          Array.from(cpuForward(layers, padded.subarray((t - BEFORE) * pcols, (t - BEFORE + WINDOW) * pcols)).e)
        );
      }
    };
  };

  // ---- the TensorFlow.js engine (WebGPU or WebGL) ----
  const tfEngine = (tf, backend, layers0, data0, rows, cols, lr) => {
    const layers = layers0.map(L => ({
      w: tf.variable(tf.tensor(L.w, [L.k, L.cin, L.cout])),
      b: tf.variable(tf.tensor(L.b, [L.cout]))
    }));
    const data = tf.tensor(data0, [rows, cols]);
    const gelu = x => tf.mul(tf.mul(x, 0.5), tf.add(1, tf.erf(tf.mul(x, Math.SQRT1_2))));
    const forward = x => {
      let h = x;
      layers.forEach((L, li) => {
        const z = tf.add(tf.conv1d(h, L.w, 1, 'valid'), L.b);
        if (li === layers.length - 1) h = z;
        else if (li === 0) h = gelu(z);
        else h = tf.add(tf.slice(h, [0, 1, 0], [-1, h.shape[1] - 2, -1]), gelu(z));
      });
      const out = tf.squeeze(h, [1]);
      return tf.div(out, tf.add(tf.norm(out, 'euclidean', 1, true), 1e-8));
    };
    const windows = (src, ts) => {
      const idx = new Int32Array(ts.length * WINDOW);
      ts.forEach((t, i) => {
        for (let k = 0; k < WINDOW; k++) idx[i * WINDOW + k] = t - BEFORE + k;
      });
      return tf.reshape(tf.gather(src, tf.tensor1d(idx, 'int32')), [ts.length, WINDOW, src.shape[1]]);
    };
    const opt = tf.train.adam(lr);
    let pending = null;
    return {
      name: backend,
      step(ref, pos, neg, tau) {
        const loss = opt.minimize(() => {
          const f = forward(windows(data, ref)),
            fp = forward(windows(data, pos)),
            fn = forward(windows(data, neg));
          const align = tf.neg(tf.mean(tf.div(tf.sum(tf.mul(f, fp), 1), tau)));
          return tf.add(align, tf.mean(tf.logSumExp(tf.div(tf.matMul(f, fn, false, true), tau), 1)));
        }, true);
        if (pending) pending.dispose();
        pending = loss;
        return loss;
      },
      async embed(ts, padded, pcols) {
        const src = tf.tensor(padded, [padded.length / pcols, pcols]),
          out = [];
        for (let s = 0; s < ts.length; s += 1024) {
          const part = ts.slice(s, s + 1024),
            y = tf.tidy(() => forward(windows(src, part))),
            v = await y.data(),
            d = y.shape[1];
          y.dispose();
          for (let i = 0; i < part.length; i++) out.push(Array.from(v.subarray(i * d, (i + 1) * d)));
        }
        src.dispose();
        return out;
      }
    };
  };

  const check = o => {
    for (const k of ['dims', 'steps', 'batch', 'offset', 'units'])
      if (!(Number.isInteger(o[k]) && o[k] > 0))
        throw new Error('cebra: ' + k + ' must be a whole number above 0, not ' + o[k]);
    if (!(o.temperature > 0)) throw new Error('cebra: temperature must be above 0');
    if (!(o.learningRate > 0)) throw new Error('cebra: learningRate must be above 0');
  };
  // graphics drawn in software (SwiftShader, llvmpipe: a machine without a graphics card) are slower than the plain engine
  const software = () => {
    try {
      const gl = new OffscreenCanvas(1, 1).getContext('webgl2') || new OffscreenCanvas(1, 1).getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return /swiftshader|llvmpipe|softpipe|software/i.test(
        ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
      );
    } catch (e) {
      return false;
    }
  };
  // WebGPU or WebGL if the page has them, on a real graphics card; otherwise (or in Node) the plain engine
  const gpu = async () => {
    // globalThis.quiriCebraEngine = 'cpu' or 'gpu' overrides the choice (tests)
    const forced = globalThis.quiriCebraEngine;
    if (forced === 'cpu' || typeof navigator === 'undefined' || (forced !== 'gpu' && software())) return null;
    try {
      const lib = await rt.out.tf(),
        b = await lib.ready(['webgpu', 'webgl']);
      return { tf: lib.tf, backend: b };
    } catch (e) {
      return null;
    }
  };
  const c = {};
  c.train = async (o, neural, behaviour) => {
    check(o);
    const X = matrix(neural, 'the recording'),
      B = behaviour ? matrix(behaviour, 'the behaviour') : null;
    if (B && B.rows !== X.rows)
      throw new Error('cebra: the recording has ' + X.rows + ' time steps and the behaviour ' + B.rows);
    const T = X.rows,
      lo = BEFORE,
      hi = T - (WINDOW - BEFORE); // windows fit around t for lo <= t <= hi
    if (hi - lo < o.offset + 2)
      throw new Error('cebra: the recording is too short for windows of ' + WINDOW + ' steps ' + o.offset + ' apart');
    const r = rng(o.seed),
      layers = initial(r, shapes(X.cols, o.units, o.dims));
    const g = await gpu(),
      engine = g ? tfEngine(g.tf, g.backend, layers, X.d, T, X.cols, o.learningRate) : cpuEngine(layers, X.d, X.cols);
    const pick = (a, b) => a + Math.floor(r() * (b - a + 1));
    const nearest = target => {
      let best = lo,
        bd = Infinity;
      for (let j = lo; j <= hi; j++) {
        let d = 0;
        for (let k = 0; k < B.cols; k++) {
          const e = B.d[j * B.cols + k] - target[k];
          d += e * e;
        }
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
      return best;
    };
    const positive = t => {
      if (!B) return t + o.offset;
      const s = pick(lo, hi - o.offset),
        target = new Array(B.cols);
      for (let k = 0; k < B.cols; k++)
        target[k] = B.d[t * B.cols + k] + B.d[(s + o.offset) * B.cols + k] - B.d[s * B.cols + k];
      return nearest(target);
    };
    const losses = [],
      every = Math.max(1, Math.round(o.steps / 100)),
      started = Date.now();
    let last = NaN;
    for (let step = 0; step < o.steps; step++) {
      const ref = [],
        pos = [],
        neg = [];
      for (let i = 0; i < o.batch; i++) {
        const t = pick(lo, B ? hi : hi - o.offset);
        ref.push(t);
        pos.push(positive(t));
        neg.push(pick(lo, hi));
      }
      const loss = engine.step(ref, pos, neg, o.temperature, o.learningRate);
      if (step % every === 0 || step === o.steps - 1) {
        last = typeof loss === 'number' ? loss : (await loss.data())[0];
        losses.push({ step, loss: last });
        await rt.out.breathe();
        if (rt.out.stopped()) throw new Error('cebra: stopped after ' + step + ' steps');
      }
    }
    const model = {
      mode: B ? 'behaviour' : 'time',
      neurons: X.cols,
      dims: o.dims,
      steps: o.steps,
      loss: last,
      seconds: Math.round((Date.now() - started) / 100) / 10,
      engine: engine.name
    };
    // the network and its history stay out of the printed value
    Object.defineProperty(model, '$engine', { value: engine });
    Object.defineProperty(model, '$losses', { value: losses });
    return model;
  };
  c.embed = async (model, neural) => {
    if (!model || !model.$engine) throw new Error('cebra.embed takes a model from cebra.train or cebra.trainWith');
    const X = matrix(neural, 'the recording');
    if (X.cols !== model.neurons)
      throw new Error(
        'cebra.embed: the model was trained on ' + model.neurons + ' neurons, the recording has ' + X.cols
      );
    // the edges repeated, so every time step gets a point (the reference implementation pads too)
    const T = X.rows,
      padded = new Float32Array((T + WINDOW - 1) * X.cols);
    for (let i = 0; i < T + WINDOW - 1; i++) {
      const src = Math.min(T - 1, Math.max(0, i - BEFORE));
      padded.set(X.d.subarray(src * X.cols, (src + 1) * X.cols), i * X.cols);
    }
    const ts = [];
    for (let t = 0; t < T; t++) ts.push(t + BEFORE);
    return model.$engine.embed(ts, padded, X.cols);
  };
  c.losses = model => (model && model.$losses ? model.$losses.map(x => ({ step: x.step, loss: x.loss })) : []);
  return c;
};
