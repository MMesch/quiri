// The ui module at run time: elements, apps, commands.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant UI_RUNTIME in runtime/text.ts.
rt => {
  const ui = {};
  const isObj = v => v !== null && typeof v === 'object';
  ui.text = v =>
    isObj(v) && v.$cmd
      ? '<command: ' + v.d + '>'
      : typeof v === 'string'
        ? v
        : typeof v === 'number'
          ? ui.num(v)
          : rt.show(v, 1);
  ui.num = x => {
    if (!Number.isFinite(x)) return String(x);
    const a = Math.abs(x);
    if (Number.isInteger(x) && a < 1e15) return x.toLocaleString('en-US');
    if (a >= 1e6 || (a < 1e-3 && a > 0)) return x.toPrecision(3);
    return (+x.toPrecision(a >= 100 ? 5 : 4)).toLocaleString('en-US', { maximumFractionDigits: 6 });
  };
  ui.spec = c => {
    const v = isObj(c) && c.$view === 'vega' ? c.v : rt.vl(c.$plot ? c : rt.chart([c]));
    const s = JSON.parse(JSON.stringify({ $schema: 'https://vega.github.io/schema/vega-lite/v5.json', ...v }));
    s.width = 'container';
    if (!s.height || s.height > 300) s.height = 260;
    s.autosize = { type: 'fit', contains: 'padding' };
    const k = s.config || {};
    s.config = Object.assign({}, k, ui.config, {
      axis: Object.assign({}, k.axis, ui.config.axis),
      legend: Object.assign({}, k.legend, ui.config.legend),
      title: Object.assign({}, k.title, ui.config.title)
    });
    return s;
  };
  ui.config = {
    background: null,
    font: 'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    view: { stroke: null },
    axis: {
      labelColor: '#8a90a0',
      titleColor: '#8a90a0',
      gridColor: '#8a90a033',
      domain: false,
      tickColor: '#8a90a055',
      labelFontSize: 11,
      titleFontWeight: 600,
      titleFontSize: 12
    },
    legend: { labelColor: '#8a90a0', titleColor: '#8a90a0', orient: 'top' },
    title: { color: '#8a90a0', fontSize: 13, anchor: 'start' },
    point: { filled: true, size: 46, opacity: 0.75 }
  };
  ui.table = rs0 => {
    const rs = rt.isCols && rt.isCols(rs0) ? rt.rows(rs0) : Array.isArray(rs0) ? rs0 : [rs0];
    const flat = rs.slice(0, 200).map(r => (isObj(r) && !Array.isArray(r) ? rt.flatRow(r) : { value: r }));
    const cols = flat.length ? Object.keys(flat[0]) : [];
    return {
      $ui: 'table',
      cols,
      cells: flat.map(r =>
        cols.map(k => {
          const x = r[k];
          return { t: x === undefined ? '' : ui.text(x), n: typeof x === 'number' };
        })
      ),
      n: rs.length
    };
  };
  // commands: {$cmd, d (what it does, for show), run(send, ctx)}; ctx.later(f, ms) is a timer the app clears when it goes
  const cmd = (name, d, run) => ({ $cmd: name, d, run });
  ui.none = cmd('none', 'nothing', () => {});
  ui.batch = cs =>
    cmd('batch', cs.map(c => c.d).join(', then ') || 'nothing', (send, ctx) => cs.forEach(c => c.run(send, ctx)));
  ui.after = (t, m) =>
    cmd('after', 'wait ' + ui.num(t) + ' s', (send, ctx) => ctx.later(() => send(m), Math.max(0, t * 1000)));
  ui.nextFrame = f => cmd('nextFrame', 'the next frame', (send, ctx) => ctx.frame(ts => send(f(ts / 1000))));
  ui.now = f => cmd('now', 'read the clock', send => send(f(Date.now() / 1000)));
  ui.random = f => cmd('random', 'draw a random number', send => send(f(Math.random())));
  ui.read = u =>
    /^[a-z][a-z0-9+.-]*:/i.test(u)
      ? fetch(u).then(r => (r.ok ? r.text() : Promise.reject(new Error(u + ': ' + r.status + ' ' + r.statusText))))
      : rt.out.read(u);
  ui.fetch = (u, kind, like, ok, no) =>
    cmd('fetch', 'fetch ' + u, send => {
      ui.read(u)
        .then(text => {
          let v = text;
          if (kind === 'csv') v = rt.csv(text);
          if (kind === 'json') v = JSON.parse(text);
          if (like !== undefined) {
            const bad = ui.conforms(v, like, kind === 'csv' ? 'the rows' : 'the value');
            if (bad) throw new Error(u + ': ' + bad);
          }
          send(ok(v));
        })
        .catch(e => send(no(String((e && e.message) || e))));
    });
  // does v have the shape of the example ex? null if so, else what differs
  ui.conforms = (v, ex, where) => {
    if (ex === null || ex === undefined) return null;
    if (typeof ex === 'number')
      return typeof v === 'number' ? null : where + ' should be a number, not ' + JSON.stringify(v);
    if (typeof ex === 'string')
      return typeof v === 'string' ? null : where + ' should be text, not ' + JSON.stringify(v);
    if (typeof ex === 'boolean')
      return typeof v === 'boolean' ? null : where + ' should be true or false, not ' + JSON.stringify(v);
    if (Array.isArray(ex)) {
      if (!Array.isArray(v)) return where + ' should be a list';
      if (!ex.length) return null;
      for (let i = 0; i < v.length; i++) {
        const b = ui.conforms(v[i], ex[0], where + '[' + i + ']');
        if (b) return b;
      }
      return null;
    }
    if (isObj(ex)) {
      if (!isObj(v) || Array.isArray(v)) return where + ' should be a record';
      if (ex.$ !== undefined) return typeof v.$ === 'string' ? null : where + ' should be a constructor value';
      for (const k of Object.keys(ex)) {
        if (!(k in v)) return where + " has no field '" + k + "'";
        const b = ui.conforms(v[k], ex[k], where + '.' + k);
        if (b) return b;
      }
      return null;
    }
    return null;
  };
  return ui;
};
