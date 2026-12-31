// Draws a quiri app (ui.ts) with React. The same code serves a notebook output and a built app page; the
// host passes React, ReactDOM and a way to draw a Vega-Lite chart into a node.
//
// The state lives here: a message from a control goes through the app's update, then its view is drawn
// again. update and view are the app's own quiri functions (curried: update msg state).

import { messageOf } from './errors.js';
import { decode, outgoing, stub } from './app-remote.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface RenderHost {
  React: any;
  createRoot: (node: HTMLElement) => { render(el: unknown): void; unmount(): void };
  drawChart: (node: HTMLElement, spec: unknown) => Promise<{ finalize?: () => void } | void>;
}

export function mountApp(node: HTMLElement, app: any, host: RenderHost, opts: { className?: string } = {}): () => void {
  injectCss();
  const root = host.createRoot(node);
  root.render(host.React.createElement(makeApp(host), { app, className: opts.className }));
  return () => root.unmount();
}

function makeApp(host: RenderHost) {
  const { React } = host;
  const h = React.createElement;

  const Chart = ({ spec }: { spec: unknown }) => {
    const ref = React.useRef(null);
    const key = JSON.stringify(spec);
    React.useEffect(() => {
      let view: any,
        gone = false;
      const node = ref.current as HTMLElement | null;
      if (!node) return;
      const frame = requestAnimationFrame(() => {
        void Promise.resolve(host.drawChart(node, JSON.parse(key)))
          .then(v => {
            view = v;
            if (gone) view?.finalize?.();
          })
          .catch(e => {
            node.textContent = `chart: ${messageOf(e)}`;
          });
      });
      return () => {
        gone = true;
        cancelAnimationFrame(frame);
        view?.finalize?.();
      };
    }, [key]);
    return h('div', { className: 'qa-chart', ref });
  };

  // a 3D view (space module): three.js is loaded the first time one is shown; the camera stays where it was
  const Scene = ({ data }: { data: unknown }) => {
    const ref = React.useRef(null),
      keep = React.useRef({});
    React.useEffect(() => {
      let stop: (() => void) | undefined,
        gone = false;
      const node = ref.current as HTMLElement | null;
      if (!node) return;
      void import('./scene-render.js')
        .then(m => {
          if (!gone) stop = m.mountScene(node, data as any, keep.current);
        })
        .catch(e => {
          node.textContent = `3D view: ${messageOf(e)}`;
        });
      return () => {
        gone = true;
        stop?.();
      };
    }, [data]);
    return h('div', { className: 'qa-chart qa-scene', ref });
  };

  // marks drawn over a field or a picture: kind says the shape, label is written above
  const drawMarks = (c: CanvasRenderingContext2D, marks: any[] | undefined, sx: number, sy: number) => {
    const u = Math.max(5, Math.min(sx, sy) * 1.6);
    for (const m of marks ?? []) {
      const x = (Number(m.x) + 0.5) * sx,
        y = (Number(m.y) + 0.5) * sy;
      c.lineWidth = 2;
      c.strokeStyle = '#1d1f24';
      c.fillStyle = '#1d1f24';
      switch (m.kind) {
        case 'target':
          c.fillStyle = '#e8853d';
          c.beginPath();
          c.moveTo(x, y - u * 1.6);
          c.lineTo(x + u * 0.8, y + u * 0.6);
          c.lineTo(x - u * 0.8, y + u * 0.6);
          c.closePath();
          c.fill();
          c.stroke();
          break;
        case 'protect':
          c.fillStyle = '#2ba678';
          c.fillRect(x - u * 0.7, y - u * 0.4, u * 1.4, u);
          c.strokeRect(x - u * 0.7, y - u * 0.4, u * 1.4, u);
          c.beginPath();
          c.moveTo(x - u, y - u * 0.4);
          c.lineTo(x, y - u * 1.3);
          c.lineTo(x + u, y - u * 0.4);
          c.closePath();
          c.fill();
          c.stroke();
          break;
        case 'sensor':
          c.beginPath();
          c.moveTo(x - u * 0.55, y - u * 0.5);
          c.lineTo(x + u * 0.55, y - u * 0.5);
          c.lineTo(x, y + u * 0.4);
          c.closePath();
          c.fill();
          break;
        case 'source':
          c.fillStyle = '#ffd23f';
          c.beginPath();
          c.arc(x, y, u * 0.55, 0, 7);
          c.fill();
          c.stroke();
          break;
        case 'guess':
          c.strokeStyle = '#3d7be0';
          c.lineWidth = 3;
          c.beginPath();
          c.arc(x, y, u, 0, 7);
          c.stroke();
          break;
        case 'truth':
          c.lineWidth = 3;
          c.beginPath();
          c.moveTo(x - u, y - u);
          c.lineTo(x + u, y + u);
          c.moveTo(x + u, y - u);
          c.lineTo(x - u, y + u);
          c.stroke();
          break;
        case 'smoke':
          c.fillStyle = 'rgba(255,255,255,.8)';
          c.beginPath();
          c.arc(x, y, Math.max(1.1, Math.min(sx, sy) * 0.42), 0, 7);
          c.fill();
          break;
        case 'fallen':
          c.fillStyle = '#8c8c8c';
          c.fillRect(x - u, y, u * 2, u * 0.5);
          break;
        case 'tick': {
          // a scale mark: a short line at the left of the point, its label to the right of it
          c.strokeStyle = '#1d1f24';
          c.beginPath();
          c.moveTo(x - sx * 0.5, y);
          c.lineTo(x - sx * 0.5 + u * 1.4, y);
          c.stroke();
          if (m.label) {
            c.font = `600 ${Math.round(Math.max(11, u * 1.1))}px system-ui,sans-serif`;
            c.textAlign = 'left';
            c.textBaseline = 'middle';
            c.lineWidth = 3;
            c.strokeStyle = 'rgba(255,255,255,.85)';
            c.strokeText(String(m.label), x - sx * 0.5 + u * 1.8, y);
            c.fillStyle = '#1d1f24';
            c.fillText(String(m.label), x - sx * 0.5 + u * 1.8, y);
            c.textBaseline = 'alphabetic';
          }
          continue;
        }
        default:
          c.beginPath();
          c.arc(x, y, u * 0.4, 0, 7);
          c.fill();
      }
      if (m.label) {
        c.font = `600 ${Math.round(Math.max(11, u * 1.1))}px system-ui,sans-serif`;
        c.textAlign = 'center';
        c.lineWidth = 3;
        c.strokeStyle = 'rgba(255,255,255,.85)';
        c.strokeText(String(m.label), x, y - u * 1.9);
        c.fillStyle = '#1d1f24';
        c.fillText(String(m.label), x, y - u * 1.9);
      }
    }
  };

  // a picture (ui.pixels): the program's own colours, drawn smoothly to the width of the page; taps and drags give
  // pixel positions (at most one message a frame while dragging)
  const Pixels = ({ o, tap }: { o: any; tap: (p: { x: number; y: number }) => void }) => {
    const ref = React.useRef(null as HTMLCanvasElement | null),
      small = React.useRef(null as HTMLCanvasElement | null),
      down = React.useRef(false),
      pending = React.useRef(0);
    const cols = Math.max(1, Math.round(o.columns)),
      rows = Math.max(1, Math.floor(o.red.length / cols));
    React.useEffect(() => {
      const cv = ref.current;
      if (!cv) return;
      let off = small.current;
      if (!off || off.width !== cols || off.height !== rows) {
        off = document.createElement('canvas');
        off.width = cols;
        off.height = rows;
        small.current = off;
      }
      const g = off.getContext('2d')!,
        img = g.createImageData(cols, rows),
        d = img.data,
        R = o.red,
        G = o.green,
        B = o.blue;
      for (let i = 0, n = cols * rows; i < n; i++) {
        d[4 * i] = R[i] * 255;
        d[4 * i + 1] = G[i] * 255;
        d[4 * i + 2] = B[i] * 255;
        d[4 * i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      const W = cv.clientWidth || 320,
        H = Math.round((W * rows) / cols),
        r = Math.min(2, devicePixelRatio || 1);
      if (cv.width !== Math.round(W * r) || cv.height !== Math.round(H * r)) {
        cv.width = Math.round(W * r);
        cv.height = Math.round(H * r);
        cv.style.height = H + 'px';
      }
      const c = cv.getContext('2d')!;
      c.setTransform(r, 0, 0, r, 0, 0);
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(off, 0, 0, W, H);
      drawMarks(c, o.marks, W / cols, H / rows);
    });
    const at = (ev: any) => {
      const rect = (ev.currentTarget as HTMLCanvasElement).getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(cols - 1, Math.floor(((ev.clientX - rect.left) / rect.width) * cols))),
        y: Math.max(0, Math.min(rows - 1, Math.floor(((ev.clientY - rect.top) / rect.height) * rows)))
      };
    };
    const onDown = (ev: any) => {
      down.current = true;
      try {
        ev.currentTarget.setPointerCapture(ev.pointerId);
      } catch {
        /* fine */
      }
      tap(at(ev));
    };
    const onMove = (ev: any) => {
      if (!down.current || pending.current) return;
      const p = at(ev);
      pending.current = requestAnimationFrame(() => {
        pending.current = 0;
        tap(p);
      });
    };
    const onUp = () => {
      down.current = false;
    };
    return h('canvas', {
      ref,
      className: 'qa-field qa-pixels',
      onPointerDown: onDown,
      onPointerMove: onMove,
      onPointerUp: onUp,
      onPointerCancel: onUp
    });
  };

  // a box of cells in 3D (ui.volume): three.js is loaded the first time; one view, updated in place
  const Volume = ({ data }: { data: any }) => {
    const ref = React.useRef(null),
      view: any = React.useRef(null),
      latest: any = React.useRef(data);
    latest.current = data;
    React.useEffect(() => {
      let gone = false;
      void import('./volume-render.js')
        .then(m => {
          if (gone || !ref.current) return;
          view.current = m.mountVolume(ref.current);
          view.current.update(latest.current);
        })
        .catch(e => {
          if (ref.current) (ref.current as HTMLElement).textContent = `3D view: ${messageOf(e)}`;
        });
      return () => {
        gone = true;
        view.current?.stop();
        view.current = null;
      };
    }, []);
    React.useEffect(() => {
      view.current?.update(data);
    }, [data]);
    return h('div', { className: 'qa-chart qa-volume', ref });
  };

  // a 3D model of named parts (ui.model), updated in place
  const Model = ({ data, pick }: { data: any; pick: (id: string) => void }) => {
    const ref = React.useRef(null),
      view: any = React.useRef(null),
      latest: any = React.useRef(data),
      picker: any = React.useRef(pick);
    latest.current = data;
    picker.current = pick;
    React.useEffect(() => {
      let gone = false;
      void import('./model-render.js')
        .then(m => {
          if (gone || !ref.current) return;
          view.current = m.mountModel(ref.current, (id: string) => picker.current(id));
          view.current.update(latest.current);
        })
        .catch(e => {
          if (ref.current) (ref.current as HTMLElement).textContent = `3D view: ${messageOf(e)}`;
        });
      return () => {
        gone = true;
        view.current?.stop();
        view.current = null;
      };
    }, []);
    React.useEffect(() => {
      view.current?.update(data);
    }, [data]);
    return h('div', { className: 'qa-chart qa-model', ref });
  };

  // a picture from the device (ui.imageInput), as darkness 0..1 per cell of columns × rows
  const ImageInput = ({ e, got }: { e: any; got: (v: number[]) => void }) => {
    const [err, setErr] = React.useState('');
    const pick = (ev: any) => {
      const file = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      const url = URL.createObjectURL(file),
        img = new Image();
      img.onload = () => {
        const cols = Math.max(1, Math.round(e.c)),
          rows = Math.max(1, Math.round(e.r));
        const cv = document.createElement('canvas');
        cv.width = cols;
        cv.height = rows;
        const g = cv.getContext('2d')!;
        const s = Math.min(cols / img.naturalWidth, rows / img.naturalHeight),
          w = img.naturalWidth * s,
          hh = img.naturalHeight * s;
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, (cols - w) / 2, (rows - hh) / 2, w, hh);
        const d = g.getImageData(0, 0, cols, rows).data,
          out: number[] = [];
        for (let i = 0; i < cols * rows; i++) {
          const a = d[4 * i + 3] / 255,
            lum = (0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]) / 255;
          out.push(a * (1 - lum));
        }
        URL.revokeObjectURL(url);
        setErr('');
        got(out);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        setErr('that file is not a picture this browser can read');
      };
      img.src = url;
    };
    return h(
      'label',
      { className: 'qa-button qa-upload' },
      e.l,
      h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onChange: pick }),
      err ? h('span', { className: 'qa-error' }, ' ' + err) : null
    );
  };

  // a field (ui.field): numbers as colours over a ground map, drawn on a canvas each time; a tap gives its cell position
  const GROUND: [number, number, number][] = [
    [74, 59, 47],
    [201, 220, 181],
    [236, 229, 211],
    [185, 188, 200]
  ]; // wall, soft, soil, rock
  const groundAt = (t: number): [number, number, number] => {
    const x = Math.max(0, Math.min(2, t)),
      seg = x < 0.5 ? 0 : x < 1 ? 1 : 2,
      f = seg === 0 ? x / 0.5 : seg === 1 ? (x - 0.5) / 0.5 : x - 1;
    const a = GROUND[seg],
      b = GROUND[seg + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
  const Field = ({ o, tap }: { o: any; tap: (p: { x: number; y: number }) => void }) => {
    const ref = React.useRef(null as HTMLCanvasElement | null),
      small = React.useRef(null as HTMLCanvasElement | null);
    const cols = Math.max(1, Math.round(o.columns)),
      rows = Math.max(1, Math.ceil(o.values.length / cols));
    React.useEffect(() => {
      const cv = ref.current;
      if (!cv) return;
      let off = small.current;
      if (!off || off.width !== cols || off.height !== rows) {
        off = document.createElement('canvas');
        off.width = cols;
        off.height = rows;
        small.current = off;
      }
      const g = off.getContext('2d')!,
        img = g.createImageData(cols, rows),
        d = img.data,
        range = Math.abs(Number(o.range)) || 1;
      for (let i = 0; i < cols * rows; i++) {
        const base = groundAt(o.ground && o.ground.length === o.values.length ? Number(o.ground[i]) : 1);
        const v = Math.max(-1, Math.min(1, Number(o.values[i] ?? 0) / range)),
          a = Math.min(1, Math.abs(v) * 1.15);
        const w = v >= 0 ? [215, 38, 61] : [27, 108, 168];
        d[4 * i] = base[0] + (w[0] - base[0]) * a;
        d[4 * i + 1] = base[1] + (w[1] - base[1]) * a;
        d[4 * i + 2] = base[2] + (w[2] - base[2]) * a;
        d[4 * i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      const W = cv.clientWidth || 320,
        H = Math.round((W * rows) / cols),
        r = Math.min(2, devicePixelRatio || 1);
      if (cv.width !== Math.round(W * r) || cv.height !== Math.round(H * r)) {
        cv.width = Math.round(W * r);
        cv.height = Math.round(H * r);
        cv.style.height = H + 'px';
      }
      const c = cv.getContext('2d')!;
      c.setTransform(r, 0, 0, r, 0, 0);
      c.imageSmoothingEnabled = true;
      c.drawImage(off, 0, 0, W, H);
      drawMarks(c, o.marks, W / cols, H / rows);
    });
    const onDown = (ev: any) => {
      const rect = (ev.currentTarget as HTMLCanvasElement).getBoundingClientRect();
      tap({
        x: Math.max(0, Math.min(cols - 1, Math.floor(((ev.clientX - rect.left) / rect.width) * cols))),
        y: Math.max(0, Math.min(rows - 1, Math.floor(((ev.clientY - rect.top) / rect.height) * rows)))
      });
    };
    return h('canvas', { ref, className: 'qa-field', onPointerDown: onDown });
  };

  const fmt = (x: number) => {
    if (!Number.isFinite(x)) return String(x);
    const a = Math.abs(x);
    return a >= 1e6 || (a > 0 && a < 1e-3)
      ? x.toPrecision(3)
      : (+x.toPrecision(4)).toLocaleString('en-US', { maximumFractionDigits: 6 });
  };
  const niceStep = (lo: number, hi: number) => {
    const raw = Math.abs(hi - lo) / 200 || 1,
      p = Math.pow(10, Math.floor(Math.log10(raw)));
    return [1, 2, 5, 10].map(k => k * p).find(s => s >= raw) ?? raw;
  };

  const El = ({ e, send }: { e: any; send: (m: unknown) => void }): any => {
    if (e === null || typeof e !== 'object') return h('span', null, String(e));
    const kids = (xs: any[]) => (xs ?? []).map((x, i) => h(El, { key: i, e: x, send }));
    switch (e.$ui) {
      case 'text':
        return h('p', { className: 'qa-text' }, e.t);
      case 'heading':
        return h('h2', { className: 'qa-heading' }, e.t);
      case 'note':
        return h('p', { className: 'qa-note' }, e.t);
      case 'column':
        return h('div', { className: 'qa-column' }, kids(e.xs));
      case 'row':
        return h('div', { className: 'qa-row' }, kids(e.xs));
      case 'grid':
        return h('div', { className: 'qa-grid' }, kids(e.xs));
      case 'card':
        return h(
          'section',
          { className: 'qa-card' },
          e.t ? h('h3', { className: 'qa-card-title' }, e.t) : null,
          kids(e.xs)
        );
      case 'stat':
        return h(
          'div',
          { className: 'qa-stat' },
          h('div', { className: 'qa-stat-value' }, e.t),
          h('div', { className: 'qa-stat-label' }, e.l)
        );
      case 'chart':
        return h(Chart, { spec: e.spec });
      case 'scene':
        return h(Scene, { data: e.data });
      case 'field':
        return h(Field, { o: e.o, tap: (p: { x: number; y: number }) => send(e.f(p)) });
      case 'pixels':
        return h(Pixels, { o: e.o, tap: (p: { x: number; y: number }) => send(e.f(p)) });
      case 'table':
        return h(
          'div',
          { className: 'qa-table' },
          h(
            'div',
            { className: 'qa-table-scroll' },
            h(
              'table',
              null,
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  e.cols.map((c: string) => h('th', { key: c }, c))
                )
              ),
              h(
                'tbody',
                null,
                e.cells.map((r: any[], i: number) =>
                  h(
                    'tr',
                    { key: i },
                    r.map((c, j) => h('td', { key: j, className: c.n ? 'qa-num' : undefined }, c.t))
                  )
                )
              )
            )
          ),
          h(
            'div',
            { className: 'qa-note' },
            e.n > e.cells.length
              ? `the first ${e.cells.length} of ${e.n.toLocaleString('en-US')} rows`
              : `${e.n.toLocaleString('en-US')} row${e.n === 1 ? '' : 's'}`
          )
        );
      case 'slider': {
        const step = niceStep(e.lo, e.hi);
        return h(
          'label',
          { className: 'qa-control' },
          h('span', { className: 'qa-label' }, e.l, h('span', { className: 'qa-value' }, fmt(e.v))),
          h('input', {
            type: 'range',
            min: e.lo,
            max: e.hi,
            step,
            value: e.v,
            onChange: (ev: any) => send(e.f(Number(ev.target.value))),
            style: { '--qa-fill': `${((e.v - e.lo) / (e.hi - e.lo || 1)) * 100}%` }
          })
        );
      }
      case 'choose':
        return h(
          'div',
          { className: 'qa-control' },
          h('span', { className: 'qa-label' }, e.l),
          e.os.length <= 4
            ? h(
                'div',
                { className: 'qa-segments', role: 'radiogroup', 'aria-label': e.l },
                e.os.map((o: string) =>
                  h(
                    'button',
                    {
                      key: o,
                      type: 'button',
                      role: 'radio',
                      'aria-checked': o === e.v,
                      className: o === e.v ? 'qa-on' : '',
                      onClick: () => send(e.f(o))
                    },
                    o
                  )
                )
              )
            : h(
                'select',
                { value: e.v, onChange: (ev: any) => send(e.f(ev.target.value)), 'aria-label': e.l },
                e.os.map((o: string) => h('option', { key: o, value: o }, o))
              )
        );
      case 'toggle':
        return h(
          'label',
          { className: 'qa-control qa-toggle' },
          h('span', { className: 'qa-label' }, e.l),
          h('input', {
            type: 'checkbox',
            role: 'switch',
            checked: !!e.v,
            onChange: (ev: any) => send(e.f(ev.target.checked))
          })
        );
      case 'button':
        return h('button', { type: 'button', className: 'qa-button', onClick: () => send(e.m) }, e.l);
      case 'volume':
        return h(Volume, { data: e.d });
      case 'model':
        return h(Model, { data: e.d, pick: (id: string) => send(e.f(id)) });
      case 'imageInput':
        return h(ImageInput, { e, got: (v: number[]) => send(e.f(v)) });
      case 'textbox':
        return h(
          'label',
          { className: 'qa-control' },
          h('span', { className: 'qa-label' }, e.l),
          h('input', {
            type: 'text',
            className: 'qa-input',
            value: e.v,
            onChange: (ev: any) => send(e.f(ev.target.value))
          })
        );
      case 'page':
        return h(Page, { e, send });
      default:
        return h('pre', { className: 'qa-error' }, `not something ui can draw: ${JSON.stringify(e).slice(0, 80)}`);
    }
  };

  // a page: title, controls at the side (on a phone, folded under a "Controls" bar), the rest in the middle
  const Page = ({ e, send }: { e: any; send: (m: unknown) => void }) => {
    const [open, setOpen] = React.useState(false);
    const kids = (xs: any[]) => (xs ?? []).map((x, i) => h(El, { key: i, e: x, send }));
    return h(
      'div',
      { className: 'qa-page' },
      h('header', { className: 'qa-top' }, h('h1', null, e.t)),
      h(
        'div',
        { className: 'qa-body' },
        e.side?.length
          ? h(
              'aside',
              { className: `qa-side${open ? ' qa-open' : ''}` },
              h(
                'button',
                { type: 'button', className: 'qa-fold', 'aria-expanded': open, onClick: () => setOpen(!open) },
                h('span', null, 'Controls'),
                h('span', { className: 'qa-chev', 'aria-hidden': true }, '›')
              ),
              h('div', { className: 'qa-side-body' }, kids(e.side))
            )
          : null,
        h('main', { className: 'qa-main' }, kids(e.xs))
      )
    );
  };

  // an app whose code runs in the kernel's worker: its trees come here, the controls' messages go back
  const RemoteApp = ({ app, className }: { app: any; className?: string }) => {
    const [view, setView] = React.useState({ tree: undefined as any, error: null as string | null });
    const conn = React.useRef(null as { send(m: unknown): void; unmount(): void; drawn(): void } | null);
    React.useEffect(() => {
      const storeKey = app.key ? `quiri:${app.key}` : null;
      let kept: string | undefined;
      if (storeKey)
        try {
          kept = localStorage.getItem(storeKey) ?? undefined;
        } catch {
          /* no storage here */
        }
      // the next tree comes once this one is on screen: after the next frame (or 100 ms where frames stop)
      let acking = false;
      const ack = () => {
        if (acking) return;
        acking = true;
        let done = false;
        const go = () => {
          if (done) return;
          done = true;
          acking = false;
          c.drawn();
        };
        requestAnimationFrame(go);
        setTimeout(go, 100);
      };
      const c = app.mount(kept, (u: any) => {
        setView((v: any) => ({ tree: u.tree === undefined ? v.tree : decode(u.tree, stub), error: u.error ?? null }));
        ack();
        if (storeKey && u.kept !== undefined)
          try {
            localStorage.setItem(storeKey, u.kept);
          } catch {
            /* storage full or off */
          }
      });
      conn.current = c;
      return () => {
        conn.current = null;
        c.unmount();
      };
    }, [app]);
    const send = React.useCallback((m: unknown) => conn.current?.send(outgoing(m)), []);
    return h(
      'div',
      { className: `qa-app${className ? ' ' + className : ''}` },
      view.error ? h('div', { className: 'qa-error', role: 'alert' }, view.error) : null,
      view.tree !== undefined ? h(El, { e: view.tree, send }) : null
    );
  };

  const LocalApp = function App({ app, className }: { app: any; className?: string }) {
    // the state: the app's init, or (ui.kept) the state kept from the last visit if it still has init's shape
    const storeKey = app.key ? `quiri:${app.key}` : null;
    const first = () => {
      if (storeKey)
        try {
          const kept = JSON.parse(localStorage.getItem(storeKey) ?? 'null');
          if (kept !== null && !app.conforms(kept)) return kept;
        } catch {
          /* no storage here, or nothing usable kept */
        }
      return app.init;
    };
    const [state, setState] = React.useState(() => ({ s: first(), error: null as string | null }));
    const timers = React.useRef(new Set<any>());
    const live = React.useRef(true);
    const sendRef = React.useRef((_m: unknown) => {});
    const frames = React.useRef(new Set<number>());
    const ctx = React.useMemo(
      () => ({
        later: (f: () => void, ms: number) => {
          const t = setTimeout(() => {
            timers.current.delete(t);
            if (live.current) f();
          }, ms);
          timers.current.add(t);
        },
        frame: (f: (ts: number) => void) => {
          const id = requestAnimationFrame(ts => {
            frames.current.delete(id);
            if (live.current) f(ts);
          });
          frames.current.add(id);
        }
      }),
      []
    );
    // a command runs after the state it came with is in place; what it finds comes back as a message
    const run = React.useCallback(
      (cmd: any) => {
        if (!cmd || typeof cmd.run !== 'function') return;
        queueMicrotask(() => {
          try {
            cmd.run((m: unknown) => {
              if (live.current) sendRef.current(m);
            }, ctx);
          } catch (e) {
            setState((st: any) => ({ ...st, error: `${cmd.d}: ${messageOf(e)}` }));
          }
        });
      },
      [ctx]
    );
    // the state is kept in a ref too, so that a message is applied at once, in order, and its command known
    const current = React.useRef(state.s);
    const send = React.useCallback(
      (msg: unknown) => {
        let next: any, cmd: any;
        try {
          const r = app.update(msg)(current.current);
          if (app.program) {
            next = r.state;
            cmd = r.cmd;
          } else next = r;
        } catch (e) {
          setState((st: any) => ({ ...st, error: `update: ${messageOf(e)}` }));
          return;
        }
        current.current = next;
        setState({ s: next, error: null });
        run(cmd);
      },
      [app, run]
    );
    sendRef.current = send;
    React.useEffect(() => {
      live.current = true;
      if (app.program) run(app.start);
      return () => {
        live.current = false;
        timers.current.forEach(clearTimeout);
        timers.current.clear();
        frames.current.forEach(cancelAnimationFrame);
        frames.current.clear();
      };
    }, [app]);
    React.useEffect(() => {
      if (storeKey)
        try {
          localStorage.setItem(storeKey, JSON.stringify(state.s));
        } catch {
          /* storage full or off */
        }
    }, [state.s]);
    let tree: any,
      viewError: string | null = null;
    try {
      tree = app.view(state.s);
    } catch (e) {
      viewError = `view: ${messageOf(e)}`;
    }
    const error = state.error ?? viewError;
    return h(
      'div',
      { className: `qa-app${className ? ' ' + className : ''}` },
      error ? h('div', { className: 'qa-error', role: 'alert' }, error) : null,
      tree !== undefined ? h(El, { e: tree, send }) : null
    );
  };
  return (props: { app: any; className?: string }) => h(props.app?.$remote ? RemoteApp : LocalApp, props);
}

let cssDone = false;
function injectCss(): void {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
}

const CSS = `
.qa-app{--qa-bg:#f6f7fb;--qa-panel:#fff;--qa-ink:#1b1f2a;--qa-muted:#6b7280;--qa-line:#e5e7ef;--qa-accent:#4f46e5;--qa-accent-soft:#eef0ff;--qa-shadow:0 1px 2px rgba(16,24,40,.04),0 4px 16px rgba(16,24,40,.06);
  font:15px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--qa-ink);background:var(--qa-bg);border-radius:14px;overflow:hidden;-webkit-font-smoothing:antialiased}
@media (prefers-color-scheme:dark){.qa-app.qa-auto{--qa-bg:#0f1117;--qa-panel:#171a23;--qa-ink:#e7e9f0;--qa-muted:#9aa1b2;--qa-line:#262a36;--qa-accent:#8b85ff;--qa-accent-soft:#23234a;--qa-shadow:0 1px 2px rgba(0,0,0,.3)}}
[data-jp-theme-light="false"] .qa-app{--qa-bg:#0f1117;--qa-panel:#171a23;--qa-ink:#e7e9f0;--qa-muted:#9aa1b2;--qa-line:#262a36;--qa-accent:#8b85ff;--qa-accent-soft:#23234a;--qa-shadow:0 1px 2px rgba(0,0,0,.3)}
.qa-app *{box-sizing:border-box}
.qa-page{min-height:100%}
.qa-top{padding:18px 22px 6px}
.qa-top h1{margin:0;font-size:22px;font-weight:700;letter-spacing:-.01em}
.qa-body{display:grid;grid-template-columns:minmax(220px,280px) 1fr;gap:18px;padding:12px 22px 22px;align-items:start}
.qa-side-body{display:flex;flex-direction:column;gap:18px}
.qa-fold{display:none}
.qa-side{display:flex;flex-direction:column;gap:18px;background:var(--qa-panel);border:1px solid var(--qa-line);border-radius:14px;padding:16px;box-shadow:var(--qa-shadow);position:sticky;top:12px}
.qa-main{display:flex;flex-direction:column;gap:18px;min-width:0}
@media (max-width:720px){.qa-body{grid-template-columns:1fr;padding:8px 12px 16px;gap:14px}.qa-top{padding:14px 14px 2px}
  .qa-side{position:sticky;top:0;z-index:3;padding:0;gap:0;max-height:100vh;overflow:auto}
  .qa-fold{display:flex;justify-content:space-between;align-items:center;width:100%;border:0;background:transparent;color:var(--qa-ink);font:inherit;font-weight:600;padding:12px 16px;min-height:48px;cursor:pointer}
  .qa-chev{display:inline-block;transition:transform .15s;font-size:20px;line-height:1;color:var(--qa-muted)}
  .qa-open .qa-chev{transform:rotate(90deg)}
  .qa-side-body{display:none;padding:2px 16px 16px}.qa-open .qa-side-body{display:flex}}
.qa-column{display:flex;flex-direction:column;gap:14px}
.qa-row{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start}.qa-row>*{flex:1 1 220px;min-width:0}.qa-row>.qa-button{flex:0 0 auto;min-width:64px}
.qa-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px}
.qa-card,.qa-chart,.qa-table,.qa-stat{background:var(--qa-panel);border:1px solid var(--qa-line);border-radius:14px;box-shadow:var(--qa-shadow)}
.qa-card{padding:14px 16px;display:flex;flex-direction:column;gap:10px;min-width:0}
.qa-card .qa-chart,.qa-card .qa-table,.qa-card .qa-stat{box-shadow:none;border:0;padding:0}
.qa-card-title{margin:0;font-size:13px;font-weight:600;color:var(--qa-muted);text-transform:uppercase;letter-spacing:.04em}
.qa-stat{padding:14px 16px}
.qa-stat-value{font-size:28px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.1}
.qa-stat-label{color:var(--qa-muted);font-size:13px;margin-top:4px}
.qa-chart{padding:12px;min-height:200px;width:100%}
.qa-field{display:block;width:100%;border-radius:12px;touch-action:manipulation;cursor:crosshair}
.qa-pixels{touch-action:none;background:#05060a}
.qa-chart .vega-embed,.qa-chart .jp-RenderedVegaCommon5{width:100%;max-width:none}
.qa-chart .vega-embed summary{opacity:.4}
.qa-heading{margin:4px 0 0;font-size:17px}
.qa-text{margin:0}.qa-note{margin:0;color:var(--qa-muted);font-size:13px}
.qa-control{display:flex;flex-direction:column;gap:8px}
.qa-label{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;font-weight:600;color:var(--qa-muted)}
.qa-value{color:var(--qa-ink);font-variant-numeric:tabular-nums;font-weight:600}
.qa-control input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:28px;background:transparent;margin:0;touch-action:pan-y}
.qa-control input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:3px;background:linear-gradient(to right,var(--qa-accent) var(--qa-fill),var(--qa-line) var(--qa-fill))}
.qa-control input[type=range]::-moz-range-track{height:6px;border-radius:3px;background:linear-gradient(to right,var(--qa-accent) var(--qa-fill),var(--qa-line) var(--qa-fill))}
.qa-control input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;border-radius:50%;background:#fff;border:2px solid var(--qa-accent);margin-top:-8px;box-shadow:0 1px 4px rgba(0,0,0,.2)}
.qa-control input[type=range]::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:#fff;border:2px solid var(--qa-accent)}
.qa-segments{display:flex;background:var(--qa-bg);border:1px solid var(--qa-line);border-radius:10px;padding:3px;gap:3px}
.qa-segments button{flex:1;border:0;background:transparent;color:var(--qa-muted);font:inherit;font-size:14px;font-weight:600;padding:7px 6px;border-radius:7px;cursor:pointer;min-height:36px}
.qa-segments button.qa-on{background:var(--qa-panel);color:var(--qa-accent);box-shadow:0 1px 3px rgba(16,24,40,.12)}
.qa-control select,.qa-input{font:inherit;padding:8px 10px;border-radius:10px;border:1px solid var(--qa-line);background:var(--qa-panel);color:var(--qa-ink);min-height:40px}
.qa-toggle{flex-direction:row;justify-content:space-between;align-items:center}
.qa-toggle input{-webkit-appearance:none;appearance:none;width:44px;height:26px;border-radius:13px;background:var(--qa-line);position:relative;cursor:pointer;transition:background .15s;flex:none;margin:0}
.qa-toggle input::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .15s}
.qa-toggle input:checked{background:var(--qa-accent)}.qa-toggle input:checked::after{transform:translateX(18px)}
.qa-upload{display:inline-flex;align-items:center;justify-content:center}.qa-button{font:inherit;font-weight:600;border:0;border-radius:10px;padding:9px 14px;background:var(--qa-accent);color:#fff;cursor:pointer;min-height:40px}
.qa-table{overflow:hidden}
.qa-table-scroll{overflow:auto;max-height:340px}
.qa-table table{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums}
.qa-table th{position:sticky;top:0;background:var(--qa-panel);text-align:left;font-weight:600;color:var(--qa-muted);padding:8px 10px;border-bottom:1px solid var(--qa-line);white-space:nowrap}
.qa-table td{padding:6px 10px;border-bottom:1px solid var(--qa-line);white-space:nowrap}
.qa-table td.qa-num{text-align:right}
.qa-table .qa-note{padding:8px 10px}
.qa-error{margin:12px;padding:10px 12px;border-radius:10px;background:#fdecec;color:#9b1c1c;font:13px/1.4 ui-monospace,monospace;white-space:pre-wrap}
`;
