// How a value was computed. Every name defined in the notebook keeps the code that made it; since quiri
// code is pure, that code and the current values of the names it uses explain the value completely.
// `%why name` prints the tree, down to the data that was read in; a tap on a name shows the first step.
//
//   fit = [{ p = 0.00025, value = … }, …]  (4000 values)
//     = mh 4000 (massModel birds)
//     massModel  a function   = let a = Sample (normal 4000 1000) in …
//     birds = [{ species = "Adelie", … }, …]  (342 values)   = filter (…) penguins
//       penguins = [{ … }, …]  (344 values)   <- readCsv "penguins.csv"
import type { Expr, Item } from './syntax.js';
import { freeNames } from './names.js';

export interface Origin {
  src: string;
  kind: 'def' | 'bind';
  uses: string[];
  params: number;
}

export class Provenance {
  private origins = new Map<string, Origin>();

  /** Remember how a name was made: its code and the notebook's names that code uses. */
  record(it: Item, src: string): void {
    if (it.k !== 'def' && it.k !== 'bind') return;
    const uses = [...freeNames([it])].filter(n => n !== it.name);
    this.origins.set(it.name, {
      src: src
        .trim()
        .replace(/\?\s*$/, '')
        .trim(),
      kind: it.k,
      uses,
      params: it.k === 'def' ? it.params.length : 0
    });
  }
  has(name: string): boolean {
    return this.origins.has(name);
  }
  origin(name: string): Origin | undefined {
    return this.origins.get(name);
  }

  /** One line: how the name was made (its code, shortened). */
  step(name: string): string | undefined {
    const o = this.origins.get(name);
    if (!o) return undefined;
    const text = bodyText(o.src);
    return `${o.kind === 'bind' ? '<-' : '='} ${shorten(text, 90)}`;
  }

  /** The whole tree, as text; show(v) gives a short form of a value. */
  tree(
    name: string,
    value: (n: string) => unknown,
    show: (v: unknown) => string,
    depth = 4,
    inner: string[] = []
  ): string {
    const lines: string[] = [];
    const seen = new Set<string>();
    const go = (n: string, indent: string, d: number) => {
      const o = this.origins.get(n);
      const v = value(n);
      const what = typeof v === 'function' ? '(a function)' : `= ${describe(v, show)}`;
      if (!o) return; // the core, a module, a constructor: nothing to explain
      if (seen.has(n)) {
        lines.push(`${indent}${n}  (above)`);
        return;
      }
      seen.add(n);
      const code = shorten(o.src.replace(/^[^]*?((?<![<>!=])=(?!=)|<-)\s*/, ''), 90);
      lines.push(`${indent}${n} ${what}`);
      lines.push(
        `${indent}  ${o.kind === 'bind' ? '<-' : '='} ${code}${o.kind === 'bind' ? '   (read in from outside the notebook)' : ''}`
      );
      if (n === name) for (const l of inner) lines.push(`${indent}     ${l}`); // the root's own steps, with their values
      if (d <= 0) {
        if (o.uses.some(u => this.origins.has(u))) lines.push(`${indent}  …`);
        return;
      }
      for (const u of o.uses) go(u, indent + '  ', d - 1);
    };
    go(name, '', depth);
    return lines.join('\n');
  }
}

function shorten(s: string, n: number): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n - 1) + '…' : one;
}
function describe(v: unknown, show: (v: unknown) => string): string {
  const text = shorten(show(v), 70);
  return Array.isArray(v) && v.length > 3 ? `${text}  (${v.length} values)` : text;
}

/** The steps inside a definition worth showing with their values: operations, calls, conditions, fields,
 *  but not the insides of functions passed along (they run many times), nor plain names and numbers. */
export function traceable(body: Expr): Map<Expr, number> {
  const ids = new Map<Expr, number>();
  const go = (e: any, top: boolean): void => {
    if (!e || typeof e !== 'object' || ids.size > 40) return;
    switch (e.k) {
      case 'lam':
      case 'handler':
        return;
      case 'app': {
        if (top) ids.set(e, ids.size);
        let f = e;
        const args: Expr[] = [];
        while (f.k === 'app') {
          args.unshift(f.arg);
          f = f.fn;
        }
        if (f.k !== 'var' && f.k !== 'con' && f.k !== 'field') go(f, true);
        for (const a of args) go(a, true);
        return;
      }
      case 'bin':
      case 'neg':
      case 'if':
      case 'match':
      case 'field':
        if (top && !(e.k === 'field' && e.obj?.k === 'var')) ids.set(e, ids.size);
        break;
    }
    for (const [k, v] of Object.entries(e))
      if (k !== 'at' && v && typeof v === 'object') {
        if (Array.isArray(v)) v.forEach(x => go(x, true));
        else go(v, true);
      }
  };
  go(body, false); // the whole body is the definition's value: shown already
  return ids;
}

/** Lines "step = value", indented by how deep each step sits. */
export function traceLines(
  body: Expr,
  ids: Map<Expr, number>,
  values: Map<number, unknown>,
  text: (e: Expr) => string,
  show: (v: unknown) => string
): string[] {
  const out: string[] = [];
  const go = (e: any, depth: number): void => {
    if (!e || typeof e !== 'object' || out.length > 14) return;
    if (e.k === 'lam' || e.k === 'handler') return;
    const id = ids.get(e);
    let d = depth;
    if (id !== undefined && values.has(id)) {
      out.push(`${'  '.repeat(depth)}${shorten(text(e), 60)} = ${shorten(show(values.get(id)), 50)}`);
      d = depth + 1;
    }
    for (const [k, v] of Object.entries(e))
      if (k !== 'at' && v && typeof v === 'object') {
        if (Array.isArray(v)) v.forEach(x => go(x, d));
        else go(v, d);
      }
  };
  go(body, 0);
  return out;
}

/** A definition's right-hand side on one line: a block (locals on their own lines, then the result) reads
 *  'locals, then result'; any other line break is a space. */
export function bodyText(src: string): string {
  const rest = src.replace(/^[^]*?((?<![<>!=])=(?!=)|<-)/, '');
  const lines = rest
    .trim()
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  return /^[ \t]*\n/.test(rest) && lines.length > 1 && /(^|[^=!<>])=(?!=)/.test(lines[0])
    ? `${lines.slice(0, -1).join(', ')}, then ${lines[lines.length - 1]}`
    : lines.join(' ');
}
