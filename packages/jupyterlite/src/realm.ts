// The realm where a kernel session's code runs: one hidden same-origin page. Compiled items are
// functions created there; JS packages are imported there; console output of a running cell
// (from JS libraries) goes to that cell.
import type { Output, Realm } from 'quiri/lib/session.js';

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<script type="module">window.__import = url => import(url);</script></body></html>`;

export class IframeRealm implements Realm {
  private frame?: HTMLIFrameElement;
  readonly ready: Promise<any>;
  private win: any;
  active: Output | null = null;

  constructor() {
    // A hidden same-origin page keeps cells' globals and console apart from JupyterLab's. Where a
    // sandbox makes it unreachable (no allow-same-origin), code runs in this page instead.
    this.ready = this.page().catch(() => this.useWindow(window));
  }

  private page(): Promise<any> {
    const frame = (this.frame = document.createElement('iframe'));
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    Object.assign(frame.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '1px',
      height: '1px',
      border: '0',
      opacity: '0',
      pointerEvents: 'none'
    });
    const p = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('page timeout')), 4000);
      frame.addEventListener(
        'load',
        () => {
          let win: any;
          try {
            win = frame.contentWindow;
            void win.document;
          } catch (e) {
            clearTimeout(timer);
            reject(e);
            return;
          }
          const wait = () => (win.__import ? (clearTimeout(timer), resolve(this.useWindow(win))) : setTimeout(wait, 5));
          wait();
        },
        { once: true }
      );
    });
    frame.srcdoc = PAGE;
    document.body.appendChild(frame);
    return p.catch(e => {
      frame.remove();
      this.frame = undefined;
      throw e;
    });
  }

  private useWindow(win: any): any {
    this.win = win;
    if (!win.__import) win.__import = (url: string) => import(/* webpackIgnore: true */ url);
    for (const [name, stream] of [
      ['log', 'stdout'],
      ['info', 'stdout'],
      ['warn', 'stderr'],
      ['error', 'stderr']
    ] as const) {
      const orig = win.console[name].bind(win.console);
      win.console[name] = (...a: unknown[]) => {
        orig(...a);
        this.active?.log(a.map(x => (typeof x === 'string' ? x : safe(x))).join(' ') + '\n', stream);
      };
    }
    return win;
  }

  fn(params: string[], body: string): (...args: any[]) => any {
    return new this.win.Function(...params, body);
  }

  import(url: string): Promise<any> {
    return this.win.__import(url);
  }

  dispose(): void {
    this.frame?.remove();
  }
}

function safe(x: unknown): string {
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
}
