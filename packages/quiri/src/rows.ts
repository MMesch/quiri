// Row expressions: inside parentheses, a leading-dot field such as .z can mean "the row's z", and the
// group becomes a function of the row:
//
//   filter (.z > 0 && .sigma > 0) sne      is   filter (\it -> it.z > 0 && it.sigma > 0) sne
//   groupBy (floor (log10 .z * 5)) sorted  is   groupBy (\it -> floor (log10 it.z * 5)) sorted
//
// The function spans the outermost parentheses passed where a function is expected: every
// leading-dot field inside belongs to that row, however deeply nested, and `it` is the whole row:
//
//   each (print (.name ++ ": " ++ show .moons)) planets
//   map { it with +years = pow .au 1.5 } planets
//
// A leading-dot field that is passed where a function is expected stays an accessor function, so
// sortBy .mass xs and points .x .y rows keep their meaning, also inside a row function
// (length (map .name .moons)). In detail:
//   * an operand of an operator, a condition or branch, a record field's value: the row's field
//   * an argument of a call: an accessor function if that parameter's type is a function type;
//     the row's field if it is a record or a plain type, and, inside a row function, also if it
//     can be anything (print, show) or is not known
//   * a list element inside a row function: the row's field (map ([.x, .y]) rows)
//   * a list element, or a group, not inside a row function: starts a row function; so does a record
//     written where a function is expected (fromTable { time = .year, lat = .lat } .air rows), and so does a
//     record update (map { it with +years = pow .au 1.5 } planets)
// `it` on its own starts one too, for a function of a plain value: map (it * 2) xs, filter (it > 0) xs.
// Explicit lambdas are their own scopes.
// The rewrite happens before type checking, so types, proofs and generated code see ordinary lambdas.

import type { Expr, Item, Pat } from './syntax.js';
import { prune, type Type } from './types.js';

type Role = 'row' | 'fn';
type TypeOf = (name: string) => Type | undefined;

/** Rewrite the row expressions in an item, in place. */
export function rowExpressions(it: Item, typeOf: TypeOf): void {
  const bound = new Set<string>();
  const top = (e: Expr) => walk(e, 'row', null, typeOf, bound);
  if (it.k === 'def') {
    it.params.forEach(p => patNames(p, bound));
    it.body = top(it.body);
  } else if (it.k === 'expr') it.expr = top(it.expr);
  else if (it.k === 'bind') it.expr = top(it.expr);
  else if (it.k === 'law') {
    it.params.forEach(p => bound.add(p.name));
    it.body = top(it.body);
  }
}

function patNames(p: Pat, out: Set<string>): void {
  const q = p as any;
  if (q.k === 'pvar') out.add(q.name);
  for (const v of Object.values(q)) {
    if (Array.isArray(v))
      for (const x of v) {
        if (x && typeof x === 'object' && 'k' in x) patNames(x as Pat, out);
        else if (Array.isArray(x))
          for (const y of x) if (y && typeof y === 'object' && 'k' in y) patNames(y as Pat, out);
      }
    else if (v && typeof v === 'object' && 'k' in (v as object) && (v as any).k?.startsWith?.('p'))
      patNames(v as Pat, out);
  }
}

const isAcc = (e: Expr): boolean => e.k === 'lam' && !!e.acc;
type Acc = Extract<Expr, { k: 'lam' }>;

/**
 * One walk from the outside in. `role` says how the parent uses e; `scope` collects the fields of the
 * row expression being built (null outside any). Parentheses in function position, or outside any
 * row expression, start a scope; parentheses used as a value inside one belong to it.
 */
function walk(e: Expr, role: Role, scope: Acc[] | null, typeOf: TypeOf, bound: Set<string>): Expr {
  if (isAcc(e)) {
    if (role === 'row' && scope) scope.push(e as Acc);
    return e;
  }
  if ((e as any).grp && role !== 'row') {
    const mine: Acc[] = [];
    const body = kids(e, 'fn', mine, typeOf, bound);
    if (!mine.length) return body;
    for (const r of mine) {
      // .a.b becomes it.a.b, in place
      if ((r as Expr).k === 'var') continue; // it itself: (it * 2)
      const at = r.at;
      let f: Expr = { k: 'var', name: 'it', at };
      for (const label of r.acc!.split('.')) f = { k: 'field', obj: f, label, at };
      for (const k of Object.keys(r)) delete (r as any)[k];
      Object.assign(r, f);
    }
    delete (body as any).grp;
    return { k: 'lam', params: [{ k: 'pvar', name: 'it', at: body.at }], body, at: body.at };
  }
  return kids(e, role, scope, typeOf, bound);
}

function kids(e: Expr, role: Role, scope: Acc[] | null, typeOf: TypeOf, bound: Set<string>): Expr {
  const w = (x: Expr, r: Role, b: Set<string> = bound) => walk(x, r, scope, typeOf, b);
  const fresh = (x: Expr, b: Set<string>) => walk(x, 'row', null, typeOf, b); // an explicit lambda: its own context
  const extend = (ps: Pat[]) => {
    const b = new Set(bound);
    ps.forEach(p => patNames(p, b));
    return b;
  };
  switch (e.k) {
    case 'lam':
      if (!e.acc) e.body = fresh(e.body, extend(e.params));
      return e;
    case 'app': {
      const spine: Extract<Expr, { k: 'app' }>[] = [];
      let h: Expr = e;
      while (h.k === 'app') {
        spine.unshift(h);
        h = h.fn;
      }
      const head = h;
      if (!isAcc(head)) spine[0].fn = w(head, 'row');
      spine.forEach((a, i) => {
        // a record written where the parameter is a function: fromTable { time = .t } ..., map { it with +d = .a } rows
        // (not where it can be anything)
        if (
          (a.arg.k === 'rec' || a.arg.k === 'with' || a.arg.k === 'without') &&
          !(a.arg as any).grp &&
          paramIsFunction(head, i, typeOf, bound)
        )
          (a.arg as any).grp = true;
        const r = isAcc(a.arg) || (a.arg as any).grp ? paramRole(head, i, typeOf, bound, !!scope) : 'row';
        a.arg = w(a.arg, r);
      });
      return e;
    }
    case 'bin':
      e.l = w(e.l, 'row');
      e.r = w(e.r, e.op === '|>' ? 'fn' : 'row');
      return e;
    case 'neg':
      e.e = w(e.e, 'row');
      return e;
    case 'if':
      e.c = w(e.c, 'row');
      e.t = w(e.t, 'row');
      e.e = w(e.e, 'row');
      return e;
    case 'let': {
      const b = extend([e.pat]);
      e.value = w(e.value, 'row', b);
      e.body = w(e.body, 'row', b);
      return e;
    }
    case 'match':
      e.scrut = w(e.scrut, 'row');
      for (const a of e.arms) {
        const b = extend([a.pat]);
        if (a.guard) a.guard = w(a.guard, 'row', b);
        a.body = w(a.body, 'row', b);
      }
      return e;
    case 'rec':
      e.fields = e.fields.map(([l, v]) => [l, w(v, 'row')]);
      return e;
    case 'with':
      e.base = w(e.base, 'row');
      for (const f of e.fields) f.value = w(f.value, 'row');
      return e;
    case 'without':
      e.base = w(e.base, 'row');
      return e;
    case 'index':
      e.obj = w(e.obj, 'row');
      for (const pt of e.parts) {
        if (pt.from) pt.from = w(pt.from, 'row');
        if (pt.to) pt.to = w(pt.to, 'row');
      }
      return e;
    case 'field':
      e.obj = w(e.obj, 'row');
      return e;
    // a list element: a function of its own outside a row function ([(.x > 0), (.y > 0)]), the row's field inside one
    // (map ([.x, .y]) rows is map (\it -> [it.x, it.y]) rows)
    case 'list':
      e.items = e.items.map(x => w(x, scope ? 'row' : 'fn'));
      if (e.rest) e.rest = w(e.rest, scope ? 'row' : 'fn');
      return e;
    case 'ann':
      e.e = w(e.e, 'row');
      return e;
    case 'trace':
      e.e = w(e.e, role);
      return e;
    case 'var': // it on its own also makes a row function: map (it * 2) xs
      if (e.name === 'it' && scope && !bound.has('it')) scope.push(e as unknown as Acc);
      return e;
    case 'resume':
      e.e = w(e.e, 'row');
      return e;
    case 'handler':
      if (e.ret) e.ret.body = fresh(e.ret.body, extend([e.ret.pat]));
      for (const o of e.ops) o.body = fresh(o.body, extend([o.pat]));
      return e;
    case 'handle':
      e.body = w(e.body, 'row');
      if (e.ret) e.ret.body = fresh(e.ret.body, extend([e.ret.pat]));
      for (const o of e.ops) o.body = fresh(o.body, extend([o.pat]));
      if (e.using) e.using = w(e.using, 'row');
      return e;
    default:
      return e;
  }
}

/** Does the called function take a function at this position? Inside a row function, only a
 *  parameter that is explicitly a function keeps an accessor; outside, unknown ones do too. */
/** Is parameter i of a known function explicitly a function type? */
function paramIsFunction(head: Expr, i: number, typeOf: TypeOf, bound: Set<string>): boolean {
  if (head.k !== 'var' || bound.has(head.name)) return false;
  let t = typeOf(head.name);
  if (!t) return false;
  t = prune(t);
  for (let j = 0; t.t === 'fun'; j++) {
    if (j === i) return prune(t.from).t === 'fun';
    t = prune(t.to);
  }
  return false;
}

function paramRole(head: Expr, i: number, typeOf: TypeOf, bound: Set<string>, inRow: boolean): Role {
  const unknown: Role = inRow ? 'row' : 'fn';
  if (head.k !== 'var' || bound.has(head.name)) return unknown;
  let t = typeOf(head.name);
  if (!t) return unknown;
  t = prune(t);
  for (let j = 0; t.t === 'fun'; j++) {
    if (j === i) {
      const p = prune(t.from);
      return p.t === 'fun' ? 'fn' : p.t === 'con' || p.t === 'rec' ? 'row' : unknown;
    }
    t = prune(t.to);
  }
  return unknown;
}
