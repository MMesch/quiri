// Apps whose code runs in another thread than the page that draws them (the kernel in a Web Worker): the app's
// state, update, view and commands run where the app was made (serveApps); the page draws the view trees it
// gets (ui-render.ts RemoteApp) and sends back what the controls produce. A tree travels as data: every
// function in it (a control's handler) becomes {$h: n}, which the page turns into a stub; calling the stub gives
// {$call: n, args}, and the app's side calls its handler n with them. No DOM here.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { APPS } from './apps.js';
import { messageOf } from './errors.js';
import type { CanvasLike } from './draw.js';

/** the drawing code (draw.ts), loaded when the first canvas comes: most apps have none */
let draw: typeof import('./draw.js') | undefined;

/** what the app's side sends the page for a mounted app */
export interface AppUpdate {
  mount: number;
  tree?: unknown;
  error?: string | null;
  /** the state as JSON, for an app kept between visits (ui.kept): the page stores it */
  kept?: string;
}

const plain = (v: any) => {
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

/** functions to {$h: n}, everything else as it is (arrays of numbers and typed arrays not walked) */
export function encode(v: any, fn: (f: (...a: any[]) => any) => number): any {
  if (typeof v === 'function') return { $h: fn(v) };
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    if (v.length && typeof v[0] === 'number') return v;
    return v.map(x => encode(x, fn));
  }
  if (!plain(v)) return v; // typed arrays, dates: cloned as they are
  const o: any = {};
  for (const k in v) o[k] = encode(v[k], fn);
  return o;
}

/** {$h: n} to a value made by `make` (the page: a stub; the app's side: its handler) */
export function decode(v: any, make: (n: number) => any): any {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    if (v.length && typeof v[0] === 'number') return v;
    return v.map(x => decode(x, make));
  }
  if (!plain(v)) return v;
  if (typeof v.$h === 'number' && Object.keys(v).length === 1) return make(v.$h);
  const o: any = {};
  for (const k in v) o[k] = decode(v[k], make);
  return o;
}

/** the page's stubs: calling one gives the call to send; a stub sent as a value goes back as {$h: n} */
export function stub(n: number): (...args: any[]) => any {
  const f = (...args: any[]) => ({ $call: n, args });
  (f as any).$h = n;
  return f;
}
/** a message from the page's controls, ready to post (stubs back to {$h: n}) */
export function outgoing(msg: any): any {
  return encode(msg, f => (f as any).$h ?? -1);
}

interface Mounted {
  app: any;
  state: any;
  handlers: Map<number, (...a: any[]) => any>;
  /** the first handler id of the tree before the last one: older ids are forgotten */
  keepFrom: number;
  next: number;
  live: boolean;
  timers: Set<any>;
  pending: boolean;
  error: string | null;
  /** a tree sent and not yet drawn by the page: the next waits (a slow page gets the newest, not a queue) */
  inflight: boolean;
  dirty: boolean;
  /** the page can hand canvases over: fields and pictures are numbered (slots) and drawn here */
  offscreen: boolean;
  canvases: Map<number, { canvas: CanvasLike; w: number; dpr: number; keep: { small?: CanvasLike } }>;
}

/** Fields and pictures of a tree, in order: each gets its slot; one whose canvas is here is drawn on it, and the page
 *  gets only its shape (no numbers to copy). */
function placeGrids(tree: any, m: Mounted): any {
  let slot = 0;
  const walk = (v: any): any => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.length && typeof v[0] === 'number' ? v : v.map(walk);
    if (!plain(v)) return v;
    if ((v.$ui === 'field' || v.$ui === 'pixels') && v.o) {
      const k = slot++,
        c = m.canvases.get(k);
      if (!c || !draw) return { ...v, $slot: k };
      try {
        draw.drawGrid(v.$ui, v.o, c.canvas, c.w, c.dpr, (w, h) => new OffscreenCanvas(w, h) as any, c.keep);
      } catch {
        return { ...v, $slot: k }; // the page draws it
      }
      const { cols, rows } = draw.gridOf(v.$ui, v.o);
      return { ...v, $slot: k, o: { columns: cols, rows, offscreen: true } };
    }
    const o: any = {};
    for (const key in v) o[key] = walk(v[key]);
    return o;
  };
  return walk(tree);
}

/** The app's side: mount, message and unmount requests from the page; updates go out through `post`. */
export function serveApps(post: (u: AppUpdate) => void) {
  const mounts = new Map<number, Mounted>();
  const frame: (f: (t: number) => void) => any =
    typeof (globalThis as any).requestAnimationFrame === 'function'
      ? f => (globalThis as any).requestAnimationFrame(f)
      : f => setTimeout(() => f(performance.now()), 16);

  const render = (id: number, m: Mounted) => {
    m.pending = false;
    if (!m.live) return;
    if (m.inflight) {
      m.dirty = true; // drawn when the page has drawn the last one
      return;
    }
    let tree: unknown,
      error = m.error;
    try {
      tree = m.app.view(m.state);
      if (m.offscreen && tree !== undefined) tree = placeGrids(tree, m);
    } catch (e) {
      error = `view: ${messageOf(e)}`;
    }
    const from = m.next;
    const encoded =
      tree === undefined
        ? undefined
        : encode(tree, f => {
            const n = m.next++;
            m.handlers.set(n, f);
            return n;
          });
    // a control of the tree shown until now may still answer: keep its handlers one tree longer
    for (const n of m.handlers.keys()) if (n < m.keepFrom) m.handlers.delete(n);
    m.keepFrom = from;
    let kept: string | undefined;
    if (m.app.key)
      try {
        kept = JSON.stringify(m.state);
      } catch {
        /* not kept */
      }
    m.inflight = true;
    m.dirty = false;
    post({ mount: id, tree: encoded, error, kept });
  };
  const later = (id: number, m: Mounted) => {
    if (m.pending) return;
    m.pending = true;
    queueMicrotask(() => render(id, m)); // messages of the same moment give one tree
  };
  const run = (id: number, m: Mounted, cmd: any) => {
    if (!cmd || typeof cmd.run !== 'function') return;
    const ctx = {
      later: (f: () => void, ms: number) => {
        const t = setTimeout(() => {
          m.timers.delete(t);
          if (m.live) f();
        }, ms);
        m.timers.add(t);
      },
      frame: (f: (ts: number) => void) => frame(ts => m.live && f(ts))
    };
    queueMicrotask(() => {
      try {
        cmd.run((msg: unknown) => m.live && send(id, msg), ctx);
      } catch (e) {
        m.error = `${cmd.d}: ${messageOf(e)}`;
        later(id, m);
      }
    });
  };
  const send = (id: number, msg: unknown) => {
    const m = mounts.get(id);
    if (!m?.live) return;
    let next: any, cmd: any;
    try {
      const r = m.app.update(msg)(m.state);
      if (m.app.program) {
        next = r.state;
        cmd = r.cmd;
      } else next = r;
    } catch (e) {
      m.error = `update: ${messageOf(e)}`;
      later(id, m);
      return;
    }
    m.state = next;
    m.error = null;
    later(id, m);
    run(id, m, cmd);
  };

  return {
    mount(appId: string, id: number, kept?: string, offscreen = false): void {
      const app: any = APPS.get(appId);
      if (!app) {
        post({ mount: id, error: 'This app is gone (the kernel restarted): run its cell again.' });
        return;
      }
      let state = app.init;
      if (app.key && kept)
        try {
          const k = JSON.parse(kept);
          if (k !== null && !app.conforms(k)) state = k;
        } catch {
          /* nothing usable kept */
        }
      const m: Mounted = {
        app,
        state,
        handlers: new Map(),
        keepFrom: 0,
        next: 1,
        live: true,
        timers: new Set(),
        pending: false,
        error: null,
        inflight: false,
        dirty: false,
        offscreen: offscreen && typeof OffscreenCanvas !== 'undefined',
        canvases: new Map()
      };
      mounts.set(id, m);
      render(id, m);
      if (app.program) run(id, m, app.start);
    },
    /** a message from a control: a plain value, or {$call: n, args} for handler n */
    message(id: number, raw: unknown): void {
      const m = mounts.get(id);
      if (!m) return;
      const v = decode(raw, n => m.handlers.get(n));
      if (v && typeof v === 'object' && typeof (v as any).$call === 'number') {
        const f = m.handlers.get((v as any).$call);
        if (!f) return; // a control of a tree long gone
        let msg: unknown;
        try {
          msg = f(...((v as any).args ?? []));
        } catch (e) {
          m.error = `${messageOf(e)}`;
          later(id, m);
          return;
        }
        send(id, msg);
      } else send(id, v);
    },
    /** a canvas the page handed over for slot `slot`, `w` CSS pixels wide */
    canvas(id: number, slot: number, canvas: CanvasLike, w: number, dpr: number): void {
      const m = mounts.get(id);
      if (!m) return;
      m.canvases.set(slot, { canvas, w, dpr, keep: {} });
      if (draw) later(id, m);
      else
        void import('./draw.js').then(d => {
          draw = d;
          later(id, m);
        });
    },
    resize(id: number, slot: number, w: number, dpr: number): void {
      const c = mounts.get(id)?.canvases.get(slot);
      if (!c || (c.w === w && c.dpr === dpr)) return;
      c.w = w;
      c.dpr = dpr;
      later(id, mounts.get(id)!);
    },
    /** the page has drawn the last tree */
    drawn(id: number): void {
      const m = mounts.get(id);
      if (!m) return;
      m.inflight = false;
      if (m.dirty) render(id, m);
    },
    unmount(id: number): void {
      const m = mounts.get(id);
      if (!m) return;
      m.live = false;
      m.timers.forEach(clearTimeout);
      mounts.delete(id);
    }
  };
}
