// Types and unification. Records and effects share one row representation: a row is either
// empty, a variable, or `label : type` in front of another row. Unification of rows rewrites
// the other row to bring the label to the front (Leijen, "Extensible records with scoped labels"),
// with "lacks" constraints on row variables keeping labels unique.
//
// Index types (HM(X)): a Num carries a dimension (Num<m/s^2>) and a Vec or Matrix carries sizes
// (Vec (n + 1) a). Both are linear forms: a dimension is a product of base units and variables with
// rational exponents, a size a sum of variables, unknown run-time sizes (skolems, ?1) and a number.
// Two indices unify by solving one linear equation over exact rationals, so inference stays
// complete and principal: no annotations are needed for code that uses them.
import { Q } from './solver.js';

export type IdxKind = 'dim' | 'size';
export interface TVar {
  id: number;
  ref?: Type;
  level: number;
  row: boolean;
  lacks?: Set<string>;
  idx?: IdxKind;
  cls?: Set<string>;
  units?: Type;
}
/** A class method: its class, where the class's type is in the method's type (a path of steps into it), and
 *  which parameter (counting from 0) has that type, so the instance can be found from the value (-1: none). */
export interface MethodInfo {
  cls: string;
  path: ('from' | 'to' | number)[];
  dispatch: number;
}
/** Type classes (classes.ts): whether a type belongs to a class; need(t, c) puts a type variable inside it in a class too. */
export const classRules: Record<string, (t: Type, need: (t: Type, c: string) => void) => boolean> = {};
// ---- units a: the units all the numbers inside a type share (Num<u>: u; Vec n Num<u>: u; { x : Num<m>, y : Num<m> }: m).
// A type variable can carry it (TVar.units, a units variable): once the variable becomes a type, its units are worked
// out and must agree. So norm : a -> Num<units a> keeps a vector's metres in its norm.
/** the type variable whose units a units variable stands for (to print it as units a) */
export const unitsOwner = new WeakMap<TVar, TVar>();
/** The units variable of a type variable, made on first use. */
export function unitsVarOf(v: TVar): Type {
  if (!v.units) {
    v.units = idxVar('dim');
    const u = prune(v.units);
    if (u.t === 'var') unitsOwner.set(u.v, v);
  }
  return v.units;
}
/** For the notebook's own types: the units of their numbers (set by the checker, which knows constructors). */
export const unitsHook: { ofCon?: (t: Extract<Type, { t: 'con' }>) => Type | undefined } = {};
/** The units the numbers inside t share; a type variable keeps a link and decides when it becomes a type. */
export function unitsOfType(t: Type): Type {
  const p = prune(t);
  if (p.t === 'var' && !p.v.idx && !p.v.row) return unitsVarOf(p.v);
  if (p.t === 'con') {
    if (p.name === 'Num' || p.name === 'Complex') return p.args[0] ?? DIMLESS;
    if (p.name === 'Vec' || p.name === 'List') return unitsOfType(p.args[p.name === 'Vec' ? 1 : 0]);
    if (p.name === 'Matrix') return unitsOfType(p.args[2]);
    const u = unitsHook.ofCon?.(p);
    if (u) return u;
  }
  if (p.t === 'rec') {
    const { fields, tail } = rowParts(p.row);
    const shown = () => new Printer(true).type(p);
    if (prune(tail).t !== 'empty')
      throw new UnifyError(p, p, `${shown()} has no single unit: some of its fields are not known`);
    if (!fields.length) return DIMLESS;
    const d = unitsOfType(fields[0][1]);
    for (const [lab, ft] of fields.slice(1)) {
      try {
        unify(d, unitsOfType(ft));
      } catch {
        throw new UnifyError(
          p,
          p,
          `${shown()} has no single unit: its fields '${fields[0][0]}' and '${lab}' have different units`
        );
      }
    }
    return d;
  }
  throw new UnifyError(
    p,
    p,
    `${new Printer(true).type(p)} has no units (it has no numbers, or numbers in different units)`
  );
}

/** Instances declared in the notebook (Figure is Shape = …): set by the checker that is working. */
export const classHook: { member?: (c: string, t: Type) => boolean } = {};
export function needClass(t: Type, c: string): void {
  t = prune(t);
  if (t.t === 'var') {
    (t.v.cls ??= new Set()).add(c);
    return;
  }
  if (!(classRules[c]?.(t, needClass) || classHook.member?.(c, t)))
    throw new UnifyError({ t: 'var', v: { id: -1, level: 0, row: false, cls: new Set([c]) } }, t, `not ${c}`);
}
export type Type =
  | { t: 'var'; v: TVar }
  | { t: 'idx'; kind: IdxKind; vars: [TVar, Q][]; syms: [string, Q][]; c: Q }
  | { t: 'con'; name: string; args: Type[] }
  | { t: 'fun'; from: Type; eff: Type; to: Type }
  | { t: 'rec'; row: Type }
  | { t: 'ext'; label: string; type: Type; rest: Type }
  | { t: 'empty' };

/** exists: unknown sizes that each use of the scheme makes fresh (vec : List a -> Vec ?k a) */
export interface Scheme {
  vars: TVar[];
  type: Type;
  exists?: string[];
}

let nextId = 0;
export let level = 0;
export const enter = () => {
  level++;
};
export const leave = () => {
  level--;
};
export const fresh = (row = false, lacks?: Set<string>): Type => ({
  t: 'var',
  v: { id: nextId++, level, row, lacks: lacks && new Set(lacks) }
});
export const con = (name: string, ...args: Type[]): Type => ({ t: 'con', name, args });
export const fun = (from: Type, to: Type, eff: Type = fresh(true)): Type => ({ t: 'fun', from, eff, to });
export const EMPTY: Type = { t: 'empty' };
/** An effect row with its closed end opened: a function that does at most these effects can stand where more are
 *  allowed (the caller's effects take them in). */
export function openRow(row: Type): Type {
  const r = prune(row);
  if (r.t === 'empty') return fresh(true);
  if (r.t === 'ext') {
    const rest = openRow(r.rest);
    return rest === r.rest ? r : { ...r, rest };
  }
  return r;
}
/** A function's own arrows opened (not those inside its parameters, where closed means 'pure functions only'):
 *  a function written pure, or with exactly <Fail>, can be used where more effects are allowed. */
export function openOwn(type: Type): Type {
  const t = prune(type);
  if (t.t !== 'fun') return t;
  const eff = openRow(t.eff),
    to = openOwn(t.to);
  return eff === t.eff && to === t.to ? t : { ...t, eff, to };
}
export const NUM = con('Num'),
  STR = con('Str'),
  BOOL = con('Bool'),
  UNIT = con('Unit'),
  JS = con('Js');

// ---------------------------------------------------------------- index types
const QZ = new Q(0n),
  Q1 = new Q(1n);
export const idxVar = (kind: IdxKind): Type => ({ t: 'var', v: { id: nextId++, level, row: false, idx: kind } });
export const DIMLESS: Type = { t: 'idx', kind: 'dim', vars: [], syms: [], c: QZ };
export const numIn = (d: Type): Type => con('Num', d);
/** a complex number with units d: Complex<V> */
export const cxIn = (d: Type): Type => con('Complex', d);
export const sizeOf = (n: number): Type => ({ t: 'idx', kind: 'size', vars: [], syms: [], c: Q.of(n) });

/** SI base units, and the derived units a type may name (expanded to base units) */
export const BASE_UNITS = ['kg', 'm', 's', 'K', 'A', 'mol', 'cd'];
export const UNIT_ALIASES: Record<string, Record<string, number>> = {
  N: { kg: 1, m: 1, s: -2 },
  J: { kg: 1, m: 2, s: -2 },
  W: { kg: 1, m: 2, s: -3 },
  Pa: { kg: 1, m: -1, s: -2 },
  Hz: { s: -1 },
  C: { A: 1, s: 1 },
  V: { kg: 1, m: 2, s: -3, A: -1 },
  ohm: { kg: 1, m: 2, s: -3, A: -2 },
  T: { kg: 1, s: -2, A: -1 }
};
const PRINT_ALIASES = ['J', 'N', 'W', 'Pa', 'C', 'V', 'ohm', 'T'];

/** unknown sizes: the level where each was made, and the value staging learned for it */
export const skolemLevel = new Map<string, number>();
export const skolemValues = new Map<string, Q>();
let nextSk = 1;
export function freshSkolem(): string {
  const s = `?${nextSk++}`;
  skolemLevel.set(s, level);
  return s;
}

/** whether types show unit variables (Num<u>): once a program uses units, or by %units */
export const unitsMode = { seen: false, forced: undefined as boolean | undefined };
const unitsShown = () => unitsMode.forced ?? unitsMode.seen;

export interface Lin {
  vars: Map<TVar, Q>;
  syms: Map<string, Q>;
  c: Q;
}
const addQ = <K>(m: Map<K, Q>, k: K, q: Q) => {
  const v = (m.get(k) ?? QZ).add(q);
  if (v.isZero()) m.delete(k);
  else m.set(k, v);
};
const emptyLin = (): Lin => ({ vars: new Map(), syms: new Map(), c: QZ });
function addLin(out: Lin, l: Lin, q: Q): void {
  for (const [v, p] of l.vars) addQ(out.vars, v, p.mul(q));
  for (const [s, p] of l.syms) addQ(out.syms, s, p.mul(q));
  out.c = out.c.add(l.c.mul(q));
}
export const isIdx = (t: Type): boolean => {
  t = prune(t);
  return t.t === 'idx' || (t.t === 'var' && !!t.v.idx);
};
const kindOf = (t: Type): IdxKind | undefined => {
  t = prune(t);
  return t.t === 'idx' ? t.kind : t.t === 'var' ? t.v.idx : undefined;
};

/** The linear form of an index, with bound variables and known sizes substituted. */
export function lin(t: Type): Lin {
  t = prune(t);
  const out = emptyLin();
  if (t.t === 'var') {
    out.vars.set(t.v, Q1);
    return out;
  }
  if (t.t !== 'idx') throw new Error(`not an index: ${t.t}`);
  for (const [v, q] of t.vars) addLin(out, lin({ t: 'var', v }), q);
  for (const [s, q] of t.syms) {
    const k = t.kind === 'size' ? skolemValues.get(s) : undefined;
    if (k) out.c = out.c.add(k.mul(q));
    else addQ(out.syms, s, q);
  }
  out.c = out.c.add(t.c);
  return out;
}
export function fromLin(l: Lin, kind: IdxKind): Type {
  if (!l.syms.size && l.c.isZero() && l.vars.size === 1) {
    const [[v, q]] = [...l.vars];
    if (q.n === 1n && q.d === 1n) return { t: 'var', v };
  }
  return { t: 'idx', kind, vars: [...l.vars], syms: [...l.syms], c: l.c };
}
/** the index sum Σ q·t (a product of dimensions, a sum of sizes) */
export function idxSum(kind: IdxKind, parts: [Type, number | Q][], c = 0): Type {
  const out = emptyLin();
  out.c = Q.of(c);
  for (const [t, q] of parts) addLin(out, lin(t), typeof q === 'number' ? Q.of(q) : q);
  return fromLin(out, kind);
}

function unifyIdx(a: Type, b: Type): void {
  const kind = kindOf(a) ?? kindOf(b)!;
  const d = emptyLin();
  addLin(d, lin(a), Q1);
  addLin(d, lin(b), Q1.neg());
  if (!d.vars.size && !d.syms.size && d.c.isZero()) return;
  let v: TVar | undefined;
  // solve for a variable with coefficient ±1 (no fractional exponents), the newest one: a function's
  // parameters keep their own units, and the result is written in terms of them (u v^2, not u/v^2)
  const unit = (q: Q) => q.d === 1n && (q.n === 1n || q.n === -1n);
  for (const [w, q] of d.vars) {
    if (!v) {
      v = w;
      continue;
    }
    const qv = d.vars.get(v)!;
    if ((unit(q) && !unit(qv)) || (unit(q) === unit(qv) && w.id > v.id)) v = w;
  }
  if (!v) throw new UnifyError(a, b, idxMismatch(kind, a, b));
  const k = d.vars.get(v)!;
  d.vars.delete(v);
  const sol = emptyLin();
  addLin(sol, d, Q1.neg().div(k));
  if (kind === 'size' && !sol.vars.size && !sol.syms.size && (sol.c.d !== 1n || sol.c.sign() < 0))
    throw new UnifyError(a, b, `no whole-number size makes ${show(a)} and ${show(b)} equal`);
  for (const w of sol.vars.keys()) if (w.level > v.level) w.level = v.level;
  v.ref = fromLin(sol, kind);
}
function idxMismatch(kind: IdxKind, a: Type, b: Type): string {
  const p = new Printer(true).scan(a, b),
    sa = p.type(a, 0),
    sb = p.type(b, 0);
  if (kind === 'dim') return `the units ${sa || '1 (no units)'} and ${sb || '1 (no units)'} differ`;
  const unknown = lin(a).syms.size + lin(b).syms.size > 0;
  return unknown
    ? `the sizes ${sa} and ${sb} may differ (?1, ?2 ... are sizes known only when the code runs): compare them with matchSize, which checks them when it runs`
    : `the sizes ${sa} and ${sb} differ`;
}

/** An unknown size learns its value (staging, or a vector written out): ?3 + 1 = 4 gives ?3 = 3. */
export function learnSize(size: Type, n: number): boolean {
  const l = lin(size);
  if (l.vars.size || l.syms.size !== 1) return false;
  const [[sym, q]] = [...l.syms];
  skolemValues.set(sym, Q.of(n).sub(l.c).div(q));
  return true;
}

/** A top-level binding's unknown sizes belong to it from now on: no function may take them over. */
export function fixSkolems(t: Type): void {
  t = prune(t);
  switch (t.t) {
    case 'idx':
      for (const [s] of t.syms) skolemLevel.set(s, 0);
      for (const [v] of t.vars) fixSkolems({ t: 'var', v });
      return;
    case 'con':
      t.args.forEach(fixSkolems);
      return;
    case 'fun':
      fixSkolems(t.from);
      fixSkolems(t.to);
      return;
    case 'rec':
      fixSkolems(t.row);
      return;
    case 'ext':
      fixSkolems(t.type);
      fixSkolems(t.rest);
      return;
  }
}

export function prune(t: Type): Type {
  while (t.t === 'var' && t.v.ref) t = t.v.ref;
  // f a, with f known to be a type that takes arguments (List, or Vec 3): that type applied (List a, Vec 3 a)
  if (t.t === 'con' && t.name === '$app') {
    const h = prune(t.args[0]);
    if (h.t === 'con') return prune({ t: 'con', name: h.name, args: [...h.args, ...t.args.slice(1)] });
  }
  return t;
}

export class UnifyError extends Error {
  constructor(
    public a: Type,
    public b: Type,
    msg = '',
    public missing?: { label: string; present: string[] }
  ) {
    super(msg);
  }
}

/** The row's labels and its tail (empty or a variable). */
export function rowParts(row: Type): { fields: [string, Type][]; tail: Type } {
  const fields: [string, Type][] = [];
  row = prune(row);
  while (row.t === 'ext') {
    fields.push([row.label, row.type]);
    row = prune(row.rest);
  }
  return { fields, tail: row };
}

function occurs(v: TVar, t: Type): void {
  t = prune(t);
  switch (t.t) {
    case 'var':
      if (t.v === v) throw new UnifyError(t, t, 'infinite type');
      if (t.v.level > v.level) t.v.level = v.level; // keep generalization sound
      return;
    case 'con':
      t.args.forEach(a => occurs(v, a));
      return;
    case 'fun':
      occurs(v, t.from);
      occurs(v, t.eff);
      occurs(v, t.to);
      return;
    case 'rec':
      occurs(v, t.row);
      return;
    case 'ext':
      occurs(v, t.type);
      occurs(v, t.rest);
      return;
    case 'idx':
      for (const w of lin(t).vars.keys()) if (w.level > v.level) w.level = v.level;
      return;
  }
}

function bind(v: TVar, t: Type): void {
  occurs(v, t);
  if (v.lacks?.size) {
    const { fields, tail } = rowParts(t);
    for (const [l] of fields) if (v.lacks.has(l)) throw new UnifyError({ t: 'var', v }, t, `duplicate field '${l}'`);
    if (tail.t === 'var') {
      tail.v.lacks ??= new Set();
      for (const l of v.lacks) tail.v.lacks.add(l);
    }
  }
  if (v.cls?.size) for (const c of v.cls) needClass(t, c); // a class goes with the variable to what it becomes
  const u = v.units;
  v.ref = t;
  if (u) {
    // units a goes with it too: the units of what it becomes
    const p = prune(t);
    if (p.t === 'var' && p.v.units) unify(p.v.units, u);
    else if (p.t === 'var') {
      p.v.units = u;
      const uu = prune(u);
      if (uu.t === 'var') unitsOwner.set(uu.v, p.v);
    } else unify(u, unitsOfType(p));
  }
}

export function unify(a: Type, b: Type): void {
  a = prune(a);
  b = prune(b);
  if (a === b) return;
  if (a.t === 'var' && b.t === 'var' && a.v === b.v) return;
  if (isIdx(a) || isIdx(b)) return unifyIdx(a, b);
  if (a.t === 'var') return bind(a.v, b);
  if (b.t === 'var') return bind(b.v, a);
  if (a.t === 'con' && b.t === 'con' && (a.name === '$app' || b.name === '$app')) {
    // f a against List Num: f is List, a is Num; against Vec 3 Num: f is Vec 3 (the last arguments match f's)
    const [x, y] = a.name === '$app' ? [a, b] : [b, a];
    const xs = x.args.slice(1);
    if (y.name === '$app') {
      const ys = y.args.slice(1);
      if (xs.length !== ys.length) throw new UnifyError(a, b);
      unify(x.args[0], y.args[0]);
      xs.forEach((t, i) => unify(t, ys[i]));
      return;
    }
    const k = xs.length,
      n = y.args.length;
    if (n < k || y.name === 'Num' || y.name === 'Complex') throw new UnifyError(a, b);
    unify(x.args[0], { t: 'con', name: y.name, args: y.args.slice(0, n - k) });
    xs.forEach((t, i) => unify(t, y.args[n - k + i]));
    return;
  }
  if (a.t === 'con' && b.t === 'con') {
    if (a.name === b.name && (a.name === 'Num' || a.name === 'Complex'))
      return unify(a.args[0] ?? DIMLESS, b.args[0] ?? DIMLESS);
    // a size is a number (with no unit) whose value the type knows: Size n can be used where a Num is expected
    // (the checker turns a known number into a size where a Size is expected; see Checker.staticSize)
    if ((a.name === 'Size' && b.name === 'Num') || (a.name === 'Num' && b.name === 'Size'))
      return unify((a.name === 'Num' ? a : b).args[0] ?? DIMLESS, DIMLESS);
    if (a.name !== b.name || a.args.length !== b.args.length) throw new UnifyError(a, b);
    a.args.forEach((x, i) => unify(x, b.args[i]));
    return;
  }
  if (a.t === 'fun' && b.t === 'fun') {
    unify(a.from, b.from);
    unify(a.to, b.to);
    unify(a.eff, b.eff);
    return;
  }
  if (a.t === 'rec' && b.t === 'rec') {
    unifyRows(a.row, b.row, a.row, b.row);
    return;
  }
  if (a.t === 'empty' && b.t === 'empty') return;
  if (a.t === 'ext' || b.t === 'ext' || a.t === 'empty' || b.t === 'empty') {
    unifyRows(a, b, a, b);
    return;
  }
  throw new UnifyError(a, b);
}

function unifyRows(a: Type, b: Type, ta: Type, tb: Type): void {
  a = prune(a);
  b = prune(b);
  if (a.t === 'ext') {
    const tailA = rowParts(a.rest).tail;
    const { type, rest } = rewrite(b, a.label, ta, tb);
    if (tailA.t === 'var' && tailA.v.ref) throw new UnifyError(ta, tb, 'recursive row');
    unify(a.type, type);
    unifyRows(a.rest, rest, ta, tb);
    return;
  }
  if (b.t === 'ext') return unifyRows(b, a, tb, ta);
  unify(a, b); // empty or variables
}

/** Bring `label` to the front of `row`: its type and the rest of the row. */
function rewrite(row: Type, label: string, ta: Type, tb: Type): { type: Type; rest: Type } {
  row = prune(row);
  if (row.t === 'ext') {
    if (row.label === label) return { type: row.type, rest: row.rest };
    const r = rewrite(row.rest, label, ta, tb);
    return { type: r.type, rest: { t: 'ext', label: row.label, type: row.type, rest: r.rest } };
  }
  if (row.t === 'var') {
    if (row.v.lacks?.has(label)) throw new UnifyError(ta, tb, `duplicate field '${label}'`);
    const type = fresh(),
      rest = fresh(true, row.v.lacks);
    (rest as any).v.level = row.v.level;
    (type as any).v.level = row.v.level;
    bind(row.v, { t: 'ext', label, type, rest });
    return { type, rest };
  }
  const present = rowParts(tb).fields.map(f => f[0]);
  throw new UnifyError(ta, tb, '', { label, present: present.length ? present : rowParts(ta).fields.map(f => f[0]) });
}

// ---------------------------------------------------------------- schemes
export function generalize(t: Type): Scheme {
  const vars: TVar[] = [];
  const seen = new Set<TVar>();
  const exists = new Set<string>();
  const add = (v: TVar) => {
    if (v.level > level && !seen.has(v)) {
      seen.add(v);
      vars.push(v);
      if (v.units) go(v.units);
    }
  };
  const go = (t: Type): void => {
    t = prune(t);
    switch (t.t) {
      case 'var':
        add(t.v);
        return;
      case 'con':
        t.args.forEach(go);
        return;
      case 'fun':
        go(t.from);
        go(t.eff);
        go(t.to);
        return;
      case 'rec':
        go(t.row);
        return;
      case 'ext':
        go(t.type);
        go(t.rest);
        return;
      case 'idx': {
        const l = lin(t);
        for (const v of l.vars.keys()) add(v);
        for (const s of l.syms.keys()) if ((skolemLevel.get(s) ?? 0) > level) exists.add(s); // made inside: fresh at each use
        return;
      }
    }
  };
  go(t);
  return exists.size ? { vars, type: t, exists: [...exists] } : { vars, type: t };
}

export const mono = (type: Type): Scheme => ({ vars: [], type });

export function instantiate(s: Scheme, seen?: Map<TVar, Type>): Type {
  if (!s.vars.length && !s.exists?.length) {
    noteUnits(s.type);
    return s.type;
  }
  const map = seen ?? new Map<TVar, Type>();
  for (const v of s.vars) {
    const f = v.idx ? idxVar(v.idx) : fresh(v.row, v.lacks);
    if (v.cls?.size && f.t === 'var') f.v.cls = new Set(v.cls);
    map.set(v, f);
  }
  const syms = new Map((s.exists ?? []).map(x => [x, freshSkolem()]));
  const go = (t: Type): Type => {
    t = prune(t);
    switch (t.t) {
      case 'var':
        return map.get(t.v) ?? t;
      case 'idx': {
        const l = lin(t),
          out = emptyLin();
        out.c = l.c;
        for (const [v, q] of l.vars) addLin(out, lin(map.get(v) ?? { t: 'var', v }), q);
        for (const [x, q] of l.syms) addQ(out.syms, syms.get(x) ?? x, q);
        if (t.kind === 'dim' && out.syms.size) unitsMode.seen = true;
        return fromLin(out, t.kind);
      }
      case 'con':
        return t.args.length ? { t: 'con', name: t.name, args: t.args.map(go) } : t;
      case 'fun':
        return { t: 'fun', from: go(t.from), eff: go(t.eff), to: go(t.to) };
      case 'rec':
        return { t: 'rec', row: go(t.row) };
      case 'ext':
        return { t: 'ext', label: t.label, type: go(t.type), rest: go(t.rest) };
      default:
        return t;
    }
  };
  for (const v of s.vars)
    if (v.units) {
      // the copy of a variable keeps the link to (the copy of) its units
      const f = map.get(v);
      if (f?.t === 'var') {
        f.v.units = go(v.units);
        const u = prune(f.v.units);
        if (u.t === 'var') unitsOwner.set(u.v, f.v);
      }
    }
  return go(s.type);
}
/** a type with concrete units in it turns on the display of unit variables */
function noteUnits(t: Type): void {
  if (unitsMode.seen) return;
  t = prune(t);
  if (t.t === 'con') {
    if ((t.name === 'Num' || t.name === 'Complex') && t.args[0] && lin(t.args[0]).syms.size) unitsMode.seen = true;
    else t.args.forEach(noteUnits);
  } else if (t.t === 'fun') {
    noteUnits(t.from);
    noteUnits(t.to);
  }
}

const fmtQ = (q: Q) => (q.d === 1n ? q.toString() : `(${q})`);

// ---------------------------------------------------------------- printing
/** Print types with shared variable names (a, b, ... for types; r for rows; e for effects). */
/** names for type variables: the alphabet without the letters effects, rows, units and sizes use */
const TYPE_LETTERS = 'abcdfghilopqstxyz'.split('');

export class Printer {
  private names = new Map<TVar, string>();
  private counts = new Map<TVar, number>();
  /** variables that occur inside a parameter's type (an effect variable is shown only then) */
  private inParams = new Set<TVar>();
  private n = { t: 0, r: 0, e: 0, u: 0, n: 0 };
  private skolems = new Map<string, string>();
  /** allUnits: show unit variables even before a program uses units (for messages about units) */
  constructor(private allUnits = false) {}

  /** Count variable occurrences first, so a lone effect variable can be left out. */
  scan(...ts: Type[]): this {
    let inParam = 0;
    const go = (t: Type): void => {
      t = prune(t);
      switch (t.t) {
        case 'var':
          this.counts.set(t.v, (this.counts.get(t.v) ?? 0) + 1);
          if (inParam) this.inParams.add(t.v);
          return;
        case 'con':
          t.args.forEach(go);
          return;
        case 'fun':
          inParam++;
          go(t.from);
          inParam--;
          go(t.eff);
          go(t.to);
          return;
        case 'rec':
          go(t.row);
          return;
        case 'ext':
          go(t.type);
          go(t.rest);
          return;
      }
    };
    ts.forEach(go);
    return this;
  }
  /** names of a signature's parameters: no type variable is given one of them ((a : a) would read badly) */
  private taken = new Set<string>();
  private name(v: TVar, kind: 't' | 'r' | 'e' | 'u' | 'n'): string {
    let s = this.names.get(v);
    if (!s) {
      let k = this.n[kind]++;
      const used = new Set(this.names.values());
      if (kind === 't')
        while (k < TYPE_LETTERS.length && (this.taken.has(TYPE_LETTERS[k]) || used.has(TYPE_LETTERS[k])))
          k = this.n[kind]++;
      const series = kind === 'u' ? ['u', 'v', 'w'] : kind === 'n' ? ['n', 'm', 'k', 'j'] : [];
      s =
        kind === 't'
          ? k < TYPE_LETTERS.length
            ? TYPE_LETTERS[k]
            : `t${k}` // not e, r, u… (effects, rows, units, sizes)
          : series.length
            ? k < series.length
              ? series[k]
              : `${series[0]}${k}`
            : `${kind}${k ? k : ''}`;
      this.names.set(v, s);
    }
    return s;
  }
  /** A function type with facts on its parameters and result: (b : Num where it != 0) -> Num where it == a / b */
  refined(t: Type, params: { binder?: string; pred?: string }[], result?: string): string {
    this.depth++;
    try {
      for (const p of params) if (p.binder) this.taken.add(p.binder);
      const body = this.refinedIn(t, params, result);
      this.taken.clear();
      // after a fact on the result, the classes join it with a comma: … where it == x + x, a is Additive
      return body + this.classClause(!!result);
    } finally {
      this.depth--;
    }
  }
  private refinedIn(t: Type, params: { binder?: string; pred?: string }[], result?: string): string {
    const parts: string[] = [];
    let cur = prune(t);
    for (const p of params) {
      if (cur.t !== 'fun') break;
      let s = this.type(cur.from, p.pred || p.binder ? 0 : 1);
      if (p.pred) s = boundedType(s, p.pred);
      if (p.binder) s = `(${p.binder} : ${s})`;
      else if (p.pred) s = `(${s})`;
      const eff = this.eff(cur.eff);
      parts.push(`${s} ->${eff ? ` ${eff}` : ''}`);
      cur = prune(cur.to);
    }
    parts.push(result ? boundedType(this.type(cur, 1), result) : this.type(cur, 0));
    return parts.join(' ');
  }
  private depth = 0;
  private constrained = new Set<TVar>();
  /** the classes the variables met must be in, after the type: ' where a is Additive and Ordered, b is Shaped' (the
   *  shape of the type reads first; Additive a => … is accepted in signatures too) */
  private classClause(afterFact = false): string {
    const cs = [...this.constrained].map(v => `${this.names.get(v)} is ${[...v.cls!].sort().join(' and ')}`);
    this.constrained.clear();
    return cs.length ? `${afterFact ? ',' : ' where'} ${cs.join(', ')}` : '';
  }
  /** A type; the classes its variables must be in come last, as in List a -> a where a is Additive. */
  type(t: Type, prec = 0): string {
    if (this.depth) return this.typeIn(t, prec);
    this.depth++;
    try {
      const body = this.typeIn(t, prec);
      return body + this.classClause();
    } finally {
      this.depth--;
    }
  }
  private typeIn(t: Type, prec = 0): string {
    t = prune(t);
    switch (t.t) {
      case 'var':
        if (t.v.idx === 'dim') return this.dim(t);
        if (t.v.idx === 'size') return this.name(t.v, 'n');
        if (t.v.cls?.size) this.constrained.add(t.v);
        return this.name(t.v, t.v.row ? 'r' : 't');
      case 'idx':
        return t.kind === 'dim' ? this.dim(t) : this.size(t, prec);
      case 'con': {
        if (t.name === 'Num' || t.name === 'Complex') {
          const d = t.args[0] ? this.dim(t.args[0]) : '';
          return d ? `${t.name}<${d}>` : t.name;
        }
        if (t.name === 'Grid' && t.args.length === 3) {
          // Grid c a, or Stored c a for a grid still in its file
          const st = prune(t.args[2]);
          const s = `${st.t === 'con' && st.name === 'Stored' ? 'Stored' : 'Grid'} ${this.type(t.args[0], 2)} ${this.type(t.args[1], 2)}`;
          return prec >= 2 ? `(${s})` : s;
        }
        if (!t.args.length) return t.name;
        if (t.name === '$app') {
          // f a: a variable that takes arguments is named f, g, h …
          const h = prune(t.args[0]);
          if (h.t === 'var' && !this.names.has(h.v)) {
            const used = new Set(this.names.values());
            const letter = ['f', 'g', 'h', 'k'].find(l => !used.has(l) && !this.taken.has(l)) ?? `f${this.names.size}`;
            this.names.set(h.v, letter);
          }
        }
        const s =
          t.name === '$app'
            ? t.args.map(a => this.type(a, 2)).join(' ') // f a
            : `${t.name} ${t.args.map(a => this.type(a, 2)).join(' ')}`;
        return prec > 1 ? `(${s})` : s;
      }
      case 'fun': {
        const eff = this.eff(t.eff),
          from = prune(t.from);
        const unit = from.t === 'con' && from.name === 'Unit' && !from.args.length; // \-> <E> a: a computation for later
        const fromText = unit ? '\\' : `${this.type(t.from, 1)} `;
        const s = `${fromText}->${eff ? ` ${eff}` : ''} ${this.type(t.to, 0)}`;
        return prec > 0 ? `(${s})` : s;
      }
      case 'rec': {
        const { fields, tail } = rowParts(t.row);
        const fs = fields
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([l, ft]) => `${/^[a-z_][A-Za-z0-9_']*$/.test(l) ? l : JSON.stringify(l)} : ${this.type(ft)}`);
        const tl = tail.t === 'var' ? ` | ${this.name(tail.v, 'r')}` : '';
        return fs.length ? `{ ${fs.join(', ')}${tl} }` : tl ? `{${tl} }` : '{}';
      }
      default:
        return '?';
    }
  }
  /** a dimension: kg m^2/s^2, or '' when it has none (or only variables, before units are used) */
  dim(t: Type): string {
    const l = lin(t);
    if (!l.vars.size && !l.syms.size) return '';
    if (!l.syms.size && !(this.allUnits || unitsShown())) return '';
    if (!l.vars.size) {
      const alias = PRINT_ALIASES.find(a => {
        const want = Object.entries(UNIT_ALIASES[a]);
        return want.length === l.syms.size && want.every(([u, e]) => l.syms.get(u)?.toString() === String(e));
      });
      if (alias) return alias;
      // an energy, power or force with one more factor: J s, J/K, W/m^2, N s
      if (l.syms.get('kg')?.toString() === '1')
        for (const a of ['N', 'J', 'W']) {
          // N first: a stiffness is N/m
          const rest = new Map(l.syms);
          for (const [u, e] of Object.entries(UNIT_ALIASES[a])) addQ(rest, u, Q.of(-e));
          if (rest.size !== 1) continue;
          const [[u, e]] = [...rest];
          const ok =
            (u === 's' && e.toString() === '1') ||
            (u === 'K' && e.toString() === '-1') ||
            (u === 'mol' && e.toString() === '-1') ||
            (u === 'm' && (e.toString() === '-2' || e.toString() === '-3' || (a === 'N' && e.toString() === '-1')));
          if (ok) return e.sign() > 0 ? `${a} ${u}` : `${a}/${u}${e.toString() === '-1' ? '' : `^${fmtQ(e.neg())}`}`;
        }
    }
    const unitName = (v: TVar): string => {
      // units a, while a is still a variable
      const o = unitsOwner.get(v);
      if (o && !o.ref && o.units && prune(o.units).t === 'var' && (prune(o.units) as { v: TVar }).v === v) {
        if (o.cls?.size) this.constrained.add(o);
        return `units ${this.name(o, 't')}`;
      }
      return this.name(v, 'u');
    };
    if (l.vars.size === 1 && !l.syms.size) {
      const [[v, q]] = [...l.vars];
      if (q.n === 1n && q.d === 1n) return unitName(v);
    }
    const factors: [string, Q][] = [
      ...[...l.vars].map(([v, q]) => [unitName(v), q] as [string, Q]),
      ...[...l.syms].sort(([a], [b]) => BASE_UNITS.indexOf(a) - BASE_UNITS.indexOf(b))
    ];
    const term = (n: string, q: Q) => (q.n === 1n && q.d === 1n ? n : `${n}^${fmtQ(q)}`);
    const pos = factors.filter(([, q]) => q.sign() > 0).map(([n, q]) => term(n, q));
    const neg = factors.filter(([, q]) => q.sign() < 0).map(([n, q]) => term(n, q.neg()));
    const num = pos.join(' ') || '1';
    return !neg.length ? num : neg.length === 1 ? `${num}/${neg[0]}` : `${num}/(${neg.join(' ')})`;
  }
  /** a size: 344, n + 1, ?1 (known when the code runs) */
  size(t: Type, prec = 0): string {
    const l = lin(t);
    const parts: [string, Q][] = [
      ...[...l.vars].map(([v, q]) => [this.name(v, 'n'), q] as [string, Q]),
      ...[...l.syms].map(([s, q]) => {
        if (!this.skolems.has(s)) this.skolems.set(s, `?${this.skolems.size + 1}`);
        return [this.skolems.get(s)!, q] as [string, Q];
      })
    ];
    let s = '';
    for (const [n, q] of parts) {
      const a = q.sign() < 0 ? q.neg() : q,
        coef = a.n === 1n && a.d === 1n ? n : `${fmtQ(a)}*${n}`;
      s += !s ? (q.sign() < 0 ? `-${coef}` : coef) : q.sign() < 0 ? ` - ${coef}` : ` + ${coef}`;
    }
    if (!l.c.isZero() || !s) s += !s ? fmtQ(l.c) : l.c.sign() < 0 ? ` - ${fmtQ(l.c.neg())}` : ` + ${fmtQ(l.c)}`;
    return prec > 1 && /[ ]/.test(s) ? `(${s})` : s;
  }

  eff(row: Type): string {
    const { fields, tail } = rowParts(row);
    const labels = fields.map(([l]) => l);
    let tl = '';
    // inside a parameter an effect variable is always shown: a -> b there means a pure function only
    if (tail.t === 'var' && ((this.counts.get(tail.v) ?? 0) > 1 || this.inParams.has(tail.v)))
      tl = this.name(tail.v, 'e');
    // an effect variable never inside a parameter's type can be any effect, the same as none: count n acc, whose
    // recursion ties its two arrows together, is Num -> Num -> Num, not Num -> <e> Num -> <e> Num
    if (!labels.length) return tl && tail.t === 'var' && this.inParams.has(tail.v) ? `<${tl}>` : '';
    return `<${labels.join(', ')}${tl ? ` | ${tl}` : ''}>`;
  }
}

export const show = (t: Type): string => new Printer().scan(t).type(t);

/** A type with a fact about its value, as written in signatures: bounds on the type itself where the fact is one or
 *  two comparisons of it with something that does not mention it (Num > 0, 0 < Num <= 1, Num != 0), otherwise
 *  T where P (an equality too: Num where it == x * y reads better than Num == x * y). */
export function boundedType(base: string, pred: string): string {
  // a bound written 0 - 1 (as facts write negative numbers) reads -1
  const parts = pred
    .split(' && ')
    .map(p => /^it (>=|<=|!=|>|<) (.+)$/.exec(p.trim().replace(/^(it \S+ )0 - (\d[\d.e]*)$/, '$1-$2')));
  if (parts.every(m => m && !/\bit\b/.test(m[2]) && !/ (\|\||&&|implies) /.test(m[2]))) {
    const ms = parts as RegExpExecArray[];
    if (ms.length === 1) return `${base} ${ms[0][1]} ${ms[0][2]}`;
    const lo = ms.find(m => m[1] === '>' || m[1] === '>='),
      hi = ms.find(m => m[1] === '<' || m[1] === '<=');
    if (ms.length === 2 && lo && hi) return `${lo[2]} ${lo[1] === '>' ? '<' : '<='} ${base} ${hi[1]} ${hi[2]}`;
  }
  return `${base} where ${pred}`;
}
