// Substitution on expressions, for a built app's code generator (codegen.ts, spec): a vector computed once
// and used once is put where it is used, and a small vector function is put where it is called, so that
// vector expressions across names and definitions fuse into one loop.
//
// A copy keeps a link to the node it was copied from (origin), so the generator still knows its type.
import type { Expr, Pat } from './syntax.js';

export const origin = new WeakMap<Expr, Expr>();
/** the node a copy was made from (or the node itself) */
export const original = (e: Expr): Expr => origin.get(e) ?? e;

export function patNames(p: Pat, out: string[] = []): string[] {
  switch (p.k) {
    case 'pvar':
      out.push(p.name);
      break;
    case 'pcon':
      p.args.forEach(a => patNames(a, out));
      break;
    case 'plist':
      p.items.forEach(a => patNames(a, out));
      if (p.rest) out.push(p.rest);
      break;
    case 'prec':
      p.fields.forEach(([, fp]) => patNames(fp, out));
      break;
  }
  return out;
}

/** The kinds of node substitution understands. Any other (handlers, resume, …) stops it. */
const SIMPLE = new Set([
  'num',
  'str',
  'bool',
  'unit',
  'var',
  'con',
  'lam',
  'app',
  'let',
  'if',
  'match',
  'rec',
  'with',
  'without',
  'field',
  'list',
  'bin',
  'neg',
  'ann'
]);

/** Free names of e; undefined if e has a node substitution does not understand */
export function freeVars(
  e: Expr,
  bound: Set<string> = new Set(),
  out: Set<string> = new Set()
): Set<string> | undefined {
  let ok = true;
  const go = (x: Expr, b: Set<string>): void => {
    if (!ok) return;
    if (!SIMPLE.has(x.k)) {
      ok = false;
      return;
    }
    switch (x.k) {
      case 'var':
        if (!b.has(x.name)) out.add(x.name);
        return;
      case 'lam': {
        const nb = new Set(b);
        x.params.forEach(p => patNames(p).forEach(n => nb.add(n)));
        go(x.body, nb);
        return;
      }
      case 'let': {
        go(x.value, b);
        const nb = new Set(b);
        patNames(x.pat).forEach(n => nb.add(n));
        go(x.body, nb);
        return;
      }
      case 'match': {
        go(x.scrut, b);
        for (const a of x.arms) {
          const nb = new Set(b);
          patNames(a.pat).forEach(n => nb.add(n));
          if (a.guard) go(a.guard, nb);
          go(a.body, nb);
        }
        return;
      }
      default:
        for (const c of children(x)) go(c, b);
    }
  };
  go(e, bound);
  return ok ? out : undefined;
}

function children(x: Expr): Expr[] {
  switch (x.k) {
    case 'app':
      return [x.fn, x.arg];
    case 'if':
      return [x.c, x.t, x.e];
    case 'rec':
      return x.fields.map(([, v]) => v);
    case 'with':
      return [x.base, ...x.fields.map(f => f.value)];
    case 'without':
      return [x.base];
    case 'index':
      return [x.obj, ...x.parts.flatMap(pt => [pt.from, pt.to].filter((y): y is Expr => !!y))];
    case 'field':
      return [x.obj];
    case 'list':
      return [...x.items, ...(x.rest ? [x.rest] : [])];
    case 'bin':
      return [x.l, x.r];
    case 'neg':
    case 'ann':
      return [x.e];
    default:
      return [];
  }
}

/** How often name occurs free in e, and whether any occurrence is inside a lambda (run many times, or later) */
export function occurrences(e: Expr, name: string): { n: number; inLambda: boolean } | undefined {
  let n = 0,
    inLambda = false,
    ok = true;
  const go = (x: Expr, lam: boolean): void => {
    if (!ok) return;
    if (!SIMPLE.has(x.k)) {
      ok = false;
      return;
    }
    switch (x.k) {
      case 'var':
        if (x.name === name) {
          n++;
          inLambda ||= lam;
        }
        return;
      case 'lam':
        if (!x.params.some(p => patNames(p).includes(name))) go(x.body, true);
        return;
      case 'let':
        go(x.value, lam);
        if (!patNames(x.pat).includes(name)) go(x.body, lam);
        return;
      case 'match':
        go(x.scrut, lam);
        for (const a of x.arms)
          if (!patNames(a.pat).includes(name)) {
            if (a.guard) go(a.guard, true);
            go(a.body, true);
          }
        return; // an arm may not run: as if later
      case 'if':
        go(x.c, lam);
        go(x.t, true);
        go(x.e, true);
        return; // a branch may not run
      default:
        for (const c of children(x)) go(c, lam);
    }
  };
  go(e, false);
  return ok ? { n, inLambda } : undefined;
}

/** A copy of e with each free occurrence of name replaced by (a copy of) repl. undefined if a binder on the
 *  way would capture one of repl's free names. */
export function substitute(e: Expr, name: string, repl: Expr): Expr | undefined {
  const fv = freeVars(repl);
  if (!fv) return undefined;
  let ok = true;
  const copy = (x: Expr, sub: boolean, bound: string[]): Expr => {
    if (!ok) return x;
    const mk = (y: Expr): Expr => {
      origin.set(y, original(x));
      return y;
    };
    const binds = (ns: string[]) => {
      if (sub && ns.some(n => fv.has(n))) ok = false;
    };
    switch (x.k) {
      case 'var':
        if (sub && x.name === name) return clone(repl);
        return mk({ ...x });
      case 'lam': {
        const ns = x.params.flatMap(p => patNames(p));
        const s = sub && !ns.includes(name);
        if (s) binds(ns);
        return mk({ ...x, body: copy(x.body, s, ns) });
      }
      case 'let': {
        const ns = patNames(x.pat),
          s = sub && !ns.includes(name);
        const value = copy(x.value, sub, bound);
        if (s) binds(ns);
        return mk({ ...x, value, body: copy(x.body, s, ns) });
      }
      case 'match':
        return mk({
          ...x,
          scrut: copy(x.scrut, sub, bound),
          arms: x.arms.map(a => {
            const ns = patNames(a.pat),
              s = sub && !ns.includes(name);
            if (s) binds(ns);
            return { ...a, guard: a.guard && copy(a.guard, s, ns), body: copy(a.body, s, ns) };
          })
        });
      case 'app':
        return mk({ ...x, fn: copy(x.fn, sub, bound), arg: copy(x.arg, sub, bound) });
      case 'if':
        return mk({ ...x, c: copy(x.c, sub, bound), t: copy(x.t, sub, bound), e: copy(x.e, sub, bound) });
      case 'rec':
        return mk({ ...x, fields: x.fields.map(([l, v]) => [l, copy(v, sub, bound)] as [string, Expr]) });
      case 'with':
        return mk({
          ...x,
          base: copy(x.base, sub, bound),
          fields: x.fields.map(f => ({ ...f, value: copy(f.value, sub, bound) }))
        });
      case 'without':
        return mk({ ...x, base: copy(x.base, sub, bound) });
      case 'index':
        return mk({
          ...x,
          obj: copy(x.obj, sub, bound),
          parts: x.parts.map(pt => ({
            ...pt,
            from: pt.from && copy(pt.from, sub, bound),
            to: pt.to && copy(pt.to, sub, bound)
          }))
        });
      case 'field':
        return mk({ ...x, obj: copy(x.obj, sub, bound) });
      case 'list':
        return mk({ ...x, items: x.items.map(i => copy(i, sub, bound)), rest: x.rest && copy(x.rest, sub, bound) });
      case 'bin':
        return mk({ ...x, l: copy(x.l, sub, bound), r: copy(x.r, sub, bound) });
      case 'neg':
      case 'ann':
        return mk({ ...x, e: copy(x.e, sub, bound) } as Expr);
      case 'num':
      case 'str':
      case 'bool':
      case 'unit':
      case 'con':
        return mk({ ...x });
      default:
        ok = false;
        return x;
    }
  };
  const r = copy(e, true, []);
  return ok ? r : undefined;
}

/** a copy, linked to the original nodes */
export function clone(e: Expr): Expr {
  return substitute(e, '\u0000none', { k: 'unit', at: e.at } as Expr) ?? e;
}
