// The WebGPU runtime: device, buffer pool, resident results, the CPU fallback check.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant GPU_RUNTIME in runtime/text.ts.
rt => {
  const g = {};
  const cmd = (name, d, run) => ({ $cmd: name, d, run });
  let dev = null,
    devP = null,
    why = '';
  g.info = '';
  g.device = () => {
    if (dev) return Promise.resolve(dev);
    if (!devP)
      devP = (async () => {
        try {
          const nav = typeof navigator !== 'undefined' ? navigator : null;
          if (!nav || !nav.gpu) throw new Error('this browser has no WebGPU');
          const ad = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
          if (!ad) throw new Error('no GPU adapter');
          const lim = {};
          for (const k of ['maxStorageBuffersPerShaderStage', 'maxStorageBufferBindingSize', 'maxBufferSize'])
            if (ad.limits && ad.limits[k]) lim[k] = ad.limits[k];
          const d = await ad.requestDevice({ requiredLimits: lim });
          const i = ad.info || {};
          g.info = i.description || [i.vendor, i.architecture].filter(Boolean).join(' ') || 'WebGPU';
          d.lost.then(() => {
            dev = null;
            devP = null;
          });
          dev = d;
          return d;
        } catch (e) {
          why = e.message || String(e);
          return null;
        }
      })();
    return devP;
  };
  g.why = () => why;
  g.status = h =>
    cmd('gpuStatus', 'which processor runs gpu.repeat', send => {
      g.device().then(d => send(h(d ? 'GPU: ' + g.info : 'CPU: ' + why)));
    });

  // buffers: inputs kept by identity (a vector or sparse matrix that does not change is uploaded once), the latest
  // results kept on the GPU (passing them back in costs nothing), and a pool of free buffers by size
  const inputs = new WeakMap(),
    resident = new Map(),
    pool = new Map();
  const usage = () => GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
  const take = (d, bytes) => {
    const l = pool.get(bytes);
    if (l && l.length) return l.pop();
    return d.createBuffer({ size: Math.max(16, bytes), usage: usage() });
  };
  const give = b => {
    const l = pool.get(b.size) || [];
    l.push(b);
    pool.set(b.size, l);
  };
  const upload = (d, arr, Kind) => {
    const a = Kind === Float32Array && arr instanceof Float32Array ? arr : Kind.from(arr);
    const b = d.createBuffer({ size: Math.max(16, a.byteLength), usage: usage() });
    d.queue.writeBuffer(b, 0, a);
    return b;
  };
  const vecBuf = (d, arr) => {
    const r = resident.get(arr);
    if (r) return r;
    let c = inputs.get(arr);
    if (!c) {
      c = upload(d, arr, Float32Array);
      inputs.set(arr, c);
    }
    return c;
  };
  // a sparse matrix in one buffer of u32: [start of columns, start of values, row starts (n+1), columns, values' bits]
  const sparseBufs = (d, m) => {
    let c = inputs.get(m);
    if (!c) {
      const n1 = m.ptr.length,
        nz = m.idx.length,
        io = 2 + n1,
        vo = io + nz;
      const a = new Uint32Array(vo + nz);
      a[0] = io;
      a[1] = vo;
      a.set(m.ptr, 2);
      a.set(m.idx, io);
      new Float32Array(a.buffer, vo * 4, nz).set(m.val);
      c = d.createBuffer({ size: Math.max(16, a.byteLength), usage: usage() });
      d.queue.writeBuffer(c, 0, a);
      inputs.set(m, c);
    }
    return c;
  };
  const pipes = new Map();
  const pipeline = (d, code) => {
    let p = pipes.get(code);
    if (!p) {
      p = d.createComputePipeline({
        layout: 'auto',
        compute: { module: d.createShaderModule({ code }), entryPoint: 'main' }
      });
      pipes.set(code, p);
    }
    return p;
  };
  const broken = new Set();

  // run a plan (codegen.ts gpuPlan) k times on the state x
  async function onGpu(d, plan, k, x) {
    d.pushErrorScope('validation');
    const fields = plan.state; // null: the state is one vector; else its vector fields
    const vecOf = f => (f === null ? x : x[f]);
    const n = vecOf(fields === null ? null : fields[0]).length;
    for (const f of fields === null ? [null] : fields) {
      const v = vecOf(f);
      if (!v || v.length !== n || (n && typeof v[0] !== 'number'))
        throw new Error('the state is not plain vectors of one size');
    }
    const K = f => (f === null ? '' : f); // a state that is one vector: its key is ""
    let cur = {};
    for (const f of fields === null ? [null] : fields) cur[K(f)] = vecBuf(d, vecOf(f));
    const ins = plan.inputs().map(v => (v && v.$sparse ? sparseBufs(d, v) : vecBuf(d, v)));
    const uv = plan.uniforms(),
      us = new Float32Array(Math.max(4, Math.ceil(uv.length / 4) * 4));
    us.set(uv);
    const ub = d.createBuffer({ size: us.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(ub, 0, us);
    // a GPU program may read only so many buffers: more, and the steps run in JavaScript
    const most = (d.limits && d.limits.maxStorageBuffersPerShaderStage) || 8;
    for (const ps of plan.passes)
      if (ps.bind.length > most)
        throw new Error(
          'a step reads more vectors at once (' + ps.bind.length + ') than this GPU allows (' + most + ')'
        );
    const enc = d.createCommandEncoder();
    const mine = new Set(); // buffers taken from the pool during this call
    for (let it = 0; it < k; it++) {
      const tmp = [];
      for (const ps of plan.passes) {
        const used = new Set();
        const buf = b => (b.k === 'u' ? ub : b.k === 'state' ? cur[b.f] : b.k === 'tmp' ? tmp[b.t] : ins[b.i]);
        for (const b of ps.bind) used.add(buf(b));
        let out = take(d, n * 4);
        while (used.has(out)) {
          const o2 = take(d, n * 4);
          give(out);
          out = o2;
        }
        mine.add(out);
        const p = pipeline(d, ps.wgsl);
        const entries = ps.bind.map((b, j) => ({ binding: j, resource: { buffer: buf(b) } }));
        entries.push({ binding: ps.bind.length, resource: { buffer: out } });
        const pass = enc.beginComputePass();
        pass.setPipeline(p);
        pass.setBindGroup(0, d.createBindGroup({ layout: p.getBindGroupLayout(0), entries }));
        pass.dispatchWorkgroups(Math.ceil(n / 64));
        pass.end();
        tmp.push(out);
      }
      const next = {};
      for (const f of fields === null ? [null] : fields) next[K(f)] = tmp[plan.result[K(f)]];
      const keep = new Set(Object.values(next));
      for (const b of tmp) if (!keep.has(b)) give(b);
      for (const f in cur) {
        const b = cur[f];
        if (mine.has(b) && !keep.has(b)) give(b);
      }
      cur = next;
    }
    // read the result back
    const reads = [];
    for (const f of fields === null ? [null] : fields) {
      const r = d.createBuffer({ size: n * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      enc.copyBufferToBuffer(cur[K(f)], 0, r, 0, n * 4);
      reads.push([f, r]);
    }
    d.queue.submit([enc.finish()]);
    const err = await d.popErrorScope();
    if (err) {
      for (const [, r] of reads) r.destroy();
      ub.destroy();
      throw new Error(err.message);
    }
    await Promise.all(reads.map(([, r]) => r.mapAsync(GPUMapMode.READ)));
    // results stay on the GPU, known by the arrays handed back; the previous ones go back to the pool
    for (const [, b] of resident) if (!Object.values(cur).includes(b)) give(b);
    resident.clear();
    ub.destroy();
    const outArr = {};
    for (const [f, r] of reads) {
      const a = Array.from(new Float32Array(r.getMappedRange()));
      r.unmap();
      r.destroy();
      outArr[K(f)] = a;
      resident.set(a, cur[K(f)]);
    }
    if (fields === null) return outArr[''];
    const y = Object.assign({}, x);
    for (const f of fields) y[f] = outArr[f];
    return y;
  }
  g.stats = { gpu: 0, cpu: 0, gpuMs: 0, cpuMs: 0 };
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  // k steps: on the GPU when there is a plan and a device, else in JavaScript (and from then on, for a plan that failed)
  g.run = (plan, k, x, f) => {
    const t0 = now();
    const cpu = () => {
      let y = x;
      for (let i = 0; i < k; i++) y = f(y);
      g.stats.cpu++;
      g.stats.cpuMs += now() - t0;
      return y;
    };
    if (plan) g.last = { plan, k, x, f };
    if (!plan || broken.has(plan.key) || k < 1) return Promise.resolve().then(cpu);
    return g.device().then(d => {
      if (!d) return cpu();
      return onGpu(d, plan, k, x).then(
        y => {
          g.stats.gpu++;
          g.stats.gpuMs += now() - t0;
          return y;
        },
        e => {
          broken.add(plan.key);
          console.warn('gpu: running on the CPU instead:', (e && e.message) || e);
          return cpu();
        }
      );
    });
  };
  g.benchmark = async (plan, k, x, f) => {
    let t0 = now(),
      y = x;
    for (let i = 0; i < k; i++) y = f(y);
    const cpu = now() - t0;
    const d = await g.device();
    if (!d || !plan)
      return { processor: d ? 'CPU: this step cannot run on the GPU' : 'CPU: ' + why, gpu: 0, cpu, difference: 0 };
    await onGpu(d, plan, 1, x); // the first call compiles the shaders and uploads the inputs
    t0 = now();
    const z = await onGpu(d, plan, k, x);
    const gpu = now() - t0;
    const fl = plan.state === null ? [[y, z]] : plan.state.map(f => [y[f], z[f]]);
    let m = 0;
    for (const [a, b] of fl) for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
    return { processor: 'GPU: ' + g.info, gpu, cpu, difference: m };
  };
  g.repeat = (plan, k, x, h, f) =>
    cmd('gpuRepeat', (plan ? 'on the GPU: ' : '') + k + ' steps', send => {
      g.run(plan, k, x, f).then(y => send(h(y)));
    });
  // for tests: the largest difference between the GPU and the CPU on the last call's step and state
  g.check = async k => {
    const L = g.last,
      d = await g.device();
    if (!L || !d) return null;
    k = k || L.k;
    let y = L.x;
    for (let i = 0; i < k; i++) y = L.f(y);
    const z = await onGpu(d, L.plan, k, L.x);
    const fl = L.plan.state === null ? [[y, z]] : L.plan.state.map(f => [y[f], z[f]]);
    let m = 0,
      s = 0;
    for (const [a, b] of fl)
      for (let i = 0; i < a.length; i++) {
        m = Math.max(m, Math.abs(a[i] - b[i]));
        s = Math.max(s, Math.abs(a[i]));
      }
    return { k, maxDiff: m, maxValue: s };
  };
  rt.gpu = g;
  if (typeof globalThis !== 'undefined') globalThis.$quriogpu = g; // for tests: stats, status
};
