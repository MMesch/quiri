// Refinement checking. Types may carry facts: `Num where it != 0`, `(xs : List a where length xs > 0)`.
// Inference ignores them; this pass walks each item after inference, computes a symbolic term for
// every expression, collects facts (conditions, patterns, signatures, data, the types of library
// functions) and asks the solver whether each obligation follows: an argument meeting its
// parameter's refinement, a divisor that is not zero, a result meeting its signature.
// An obligation that cannot be proved is not an error: the code is rewritten to check it when it
// runs, and a note says so.
import {
  FALSE,
  Q,
  TRUE,
  and,
  asAtom,
  atomsOfF,
  cmp,
  isConst,
  ladd,
  latom,
  lconst,
  lkey,
  lscale,
  lsub,
  not,
  or,
  valid,
  type F,
  type Lin,
  type Op
} from './solver.js';
import { QuiriError, indexText, type Expr, type Item, type Pat, type Pos, type TypeAst } from './syntax.js';
import { BASE_UNITS, boundedType, unitsMode } from './types.js';

interface Param {
  self: string[];
  pred?: Expr;
  elem?: Expr;
}
export interface RefSig {
  params: Param[];
  binders: (string | undefined)[];
  result?: { self: string[]; pred: Expr };
  elem?: Expr;
}
/** a type without its source positions (two signatures written alike compare equal) */
function stripPos(t: unknown): unknown {
  return JSON.parse(JSON.stringify(t, (k, v) => (k === 'at' ? undefined : v)));
}
/** a reason that says the fact itself: "y > 1 (the condition on line 3)"; long conditions only by their place */
function said(e: Expr, where: string, negated = false): string {
  const t = showExpr(e);
  return t.length > 40 ? where : `${negated ? `not (${t})` : t} (${where})`;
}
/** the reasons of the facts the solver had (at most 6, each once): what a reader is shown for an unproved goal */
function knownOf(facts: { why: string }[]): string[] {
  const out: string[] = [];
  for (const f of facts) if (f.why && !out.includes(f.why) && out.push(f.why) >= 6) break;
  return out;
}
interface Fact {
  f: F;
  why: string;
  deps?: string[];
  bind?: boolean;
  pre?: boolean;
}
/** lifted: the fact became part of the function's inferred type (checked where it is called);
 *  hint: a fact the written signature could ask for */
export interface Obligation {
  at: Pos;
  what: string;
  pred: string;
  proved: boolean;
  reasons: string[];
  lifted?: string;
  hint?: string;
  /** not proved: what the solver knew (the facts' reasons), so the reader sees what is missing */
  known?: string[];
}
/** The facts inferred for a function without a written signature: what it needs, and (for a small formula) what it computes. */
export interface Inferred {
  params: { name: string; pred?: Expr }[];
  result?: Expr;
}
interface Ctx {
  env: Map<string, Lin>;
  facts: Fact[];
}
interface Hooks {
  pure(name: string): boolean;
  numResult?(name: string): boolean;
}

const INT_FNS = new Set(['length', 'count']);
/** Functions that pass list elements to a function argument: which argument is the function, which the list, which parameter gets each element. */
const HOF: Record<string, { fn: number; list: number; param: number; list2?: number }> = {
  zipWith: { fn: 0, list: 1, param: 0, list2: 2 },
  map: { fn: 0, list: 1, param: 0 },
  filter: { fn: 0, list: 1, param: 0 },
  flatMap: { fn: 0, list: 1, param: 0 },
  all: { fn: 0, list: 1, param: 0 },
  any: { fn: 0, list: 1, param: 0 },
  count: { fn: 0, list: 1, param: 0 },
  each: { fn: 0, list: 1, param: 0 },
  sortBy: { fn: 0, list: 1, param: 0 },
  groupBy: { fn: 0, list: 1, param: 0 },
  find: { fn: 0, list: 1, param: 0 },
  foldl: { fn: 0, list: 2, param: 1 },
  scanl: { fn: 0, list: 2, param: 1 }
};
/** Functions whose result keeps the elements of their list argument (at this index). */
const KEEPS: Record<string, number> = { sortBy: 1, take: 1, drop: 1, reverse: 0, unique: 0 };
const CMP: Record<string, Op> = { '<': '<', '<=': '<=', '>': '>', '>=': '>=', '==': '==', '!=': '!=' };

/** The refinements along a function type's arrows (undefined if there are none). */
export function refSigOf(ty: TypeAst): RefSig | undefined {
  const params: Param[] = [],
    binders: (string | undefined)[] = [];
  if (ty.k === 'tcls') ty = ty.ty; // classes are the checker's business
  let t = ty,
    any = false;
  const part = (a: TypeAst): { binder?: string; pred?: Expr } => {
    let binder: string | undefined, pred: Expr | undefined;
    for (;;) {
      if (a.k === 'tbind') {
        binder = a.name;
        a = a.ty;
        continue;
      }
      if (a.k === 'tref') {
        pred = a.pred;
        a = a.base;
        continue;
      }
      return { binder, pred };
    }
  };
  while (t.k === 'tfun' || (t.k === 'tbind' && t.ty.k === 'tfun')) {
    if (t.k === 'tbind') t = t.ty;
    const f = t as Extract<TypeAst, { k: 'tfun' }>;
    const { binder, pred } = part(f.from);
    let pb: TypeAst = f.from;
    while (pb.k === 'tbind' || pb.k === 'tref') pb = pb.k === 'tbind' ? pb.ty : pb.base;
    const pelem = pb.k === 'tcon' && pb.name === 'List' && pb.args[0]?.k === 'tref' ? pb.args[0].pred : undefined;
    params.push({ self: binder ? ['it', binder] : ['it'], pred, elem: pelem });
    binders.push(binder);
    if (pred || pelem) any = true;
    t = f.to;
  }
  const r = part(t);
  if (r.pred) any = true;
  // a list whose elements are refined: List (T where P)
  let base: TypeAst = t;
  while (base.k === 'tbind' || base.k === 'tref') base = base.k === 'tbind' ? base.ty : base.base;
  const elem = base.k === 'tcon' && base.name === 'List' && base.args[0]?.k === 'tref' ? base.args[0].pred : undefined;
  if (elem) any = true;
  if (!any) return undefined;
  return { params, binders, result: r.pred ? { self: ['it'], pred: r.pred } : undefined, elem };
}

/** Print a written type, refinements included. */
export function showType(t: TypeAst, prec = 0): string {
  const paren = (s: string, p: number) => (p < prec ? `(${s})` : s);
  switch (t.k) {
    case 'tvar':
      return t.name;
    case 'tcon':
      if (t.name === 'Num' && t.args[0]?.k === 'tunit') {
        const onlyVars = t.args[0].factors.every(
          ([n]) => /^[a-z]/.test(n) && !n.startsWith('units ') && !BASE_UNITS.includes(n)
        );
        return onlyVars && !(unitsMode.forced ?? unitsMode.seen) ? 'Num' : `Num<${showType(t.args[0])}>`;
      }
      return t.args.length ? paren(`${t.name} ${t.args.map(a => showType(a, 3)).join(' ')}`, 2) : t.name;
    case 'tunit': {
      const term = ([n, a, b]: [string, number, number]) => (a === b ? n : `${n}^${b === 1 ? a : `(${a}/${b})`}`);
      const pos = t.factors.filter(f => f[1] > 0).map(term),
        neg = t.factors.filter(f => f[1] < 0).map(([n, a, b]) => term([n, -a, b]));
      const num = pos.join(' ') || '1';
      return !neg.length ? num : neg.length === 1 ? `${num}/${neg[0]}` : `${num}/(${neg.join(' ')})`;
    }
    case 'tsize': {
      const parts = t.terms.map(
        ([n, q, ex], i) =>
          `${i ? (q < 0 ? ' - ' : ' + ') : q < 0 ? '-' : ''}${Math.abs(q) === 1 ? '' : `${Math.abs(q)}*`}${ex ? '?' : ''}${n}`
      );
      const c = t.c
        ? `${parts.length ? (t.c < 0 ? ' - ' : ' + ') : t.c < 0 ? '-' : ''}${Math.abs(t.c)}`
        : parts.length
          ? ''
          : '0';
      const str = parts.join('') + c;
      return / /.test(str) ? `(${str})` : str;
    }
    case 'tfun': {
      const eff =
        t.eff && (t.eff.labels.length || t.eff.tail)
          ? ` <${t.eff.labels.join(', ')}${t.eff.tail ? `${t.eff.labels.length ? ' | ' : ''}${t.eff.tail}` : ''}>`
          : '';
      const unit = t.from.k === 'tcon' && t.from.name === 'Unit' && !t.from.args.length;
      return paren(`${unit ? '\\' : `${showType(t.from, 1)} `}->${eff} ${showType(t.to, 0)}`, 0);
    }
    case 'trec':
      return `{ ${t.fields.map(([l, ft]) => `${l} : ${showType(ft)}`).join(', ')}${t.tail ? ` | ${t.tail}` : ''} }`;
    case 'tref':
      return paren(boundedType(showType(t.base, 2), showExpr(t.pred)), 0);
    case 'tbind': {
      // (b : Num where b > 0) reads (b : Num > 0): a fact about the parameter alone, in the short form
      if (t.ty.k === 'tref') {
        const pred = showExpr(t.ty.pred);
        if (!/\bit\b/.test(pred) && new RegExp(`\\b${t.name}\\b`).test(pred)) {
          const short = boundedType(showType(t.ty.base, 2), pred.replace(new RegExp(`\\b${t.name}\\b`, 'g'), 'it'));
          if (!short.includes(' where ')) return `(${t.name} : ${short})`;
        }
      }
      return `(${t.name} : ${showType(t.ty)})`;
    }
    case 'tcls': {
      // the classes after the type (as the checker prints them): … where a is Additive and Ordered, b is Shaped
      const vs = [...new Set(t.cls.map(([, v]) => v))];
      const body = showType(t.ty);
      const clause = vs
        .map(
          v =>
            `${v} is ${t.cls
              .filter(([, w]) => w === v)
              .map(([c]) => c)
              .join(' and ')}`
        )
        .join(', ');
      return `${body}${/ where /.test(body.slice(body.lastIndexOf('->') + 1)) ? ',' : ' where'} ${clause}`;
    }
  }
}

export class Verifier {
  sigs = new Map<string, RefSig>();
  /** a library function moves into its module (mean -> stats.mean), or an import gives it a plain name */
  rename(from: string, to: string, keep = false): void {
    for (const m of [this.sigs, this.shown, this.inline, this.globals, this.inferred] as Map<string, unknown>[]) {
      if (!m.has(from)) continue;
      m.set(to, m.get(from));
      if (!keep) m.delete(from);
    }
  }
  /** written types that carry refinements, for display */
  /** written signatures with facts, shown as written (formatted when shown: units may appear later) */
  shown = new Map<string, TypeAst>();
  private pending = new Map<string, RefSig | undefined>();
  private inline = new Map<string, { params: string[]; body: Expr }>();
  /** inferred types of functions without written signatures (for display) */
  inferred = new Map<string, Inferred>();
  /** the structure of applied-function atoms, so a term can be written back as code */
  private apps = new Map<string, { f: string; args: Lin[] }>();
  /** while checking a function: its parameters' atoms, and the facts lifted into its type */
  private lift?: { names: Map<string, string>; order: string[]; pres: Expr[]; written: boolean; name: string };
  private globals = new Map<string, Lin>();
  private atomFacts = new Map<string, Fact[]>();
  private ints = new Set<string>();
  private meta = new Map<string, { op: 'mul' | 'div'; a: Lin; b: Lin }>();
  private valueOps = new Map<string, RefSig | undefined>();
  private effectOps = new Map<string, string[]>();
  /** facts about the elements of lists, by the list's atom */
  private elems = new Map<string, (x: Lin) => Fact[]>();
  private n = 0;
  private obligations: Obligation[] = [];
  private depth = 0;
  private current?: string; // the definition being checked
  private naming?: string; // a top-level value being defined (for wording reasons)

  constructor(private hooks: Hooks) {}

  // ------------------------------------------------------------ declarations
  addSig(name: string, ty: TypeAst): void {
    const s = refSigOf(ty);
    if (s) {
      this.sigs.set(name, s);
      this.shown.set(name, ty);
    } else {
      this.sigs.delete(name);
      this.shown.delete(name);
    }
  }
  sig(name: string, ty: TypeAst): void {
    this.pending.set(name, refSigOf(ty));
    this.pendingShown.set(name, ty);
  }
  private pendingShown = new Map<string, TypeAst>();
  /** the operations whose clauses are being checked, innermost last */
  private clauseOps: string[] = [];
  effect(it: Extract<Item, { k: 'effect' }>): void {
    for (const old of this.effectOps.get(it.name) ?? []) this.valueOps.delete(old);
    this.effectOps.set(
      it.name,
      it.ops.map(o => o.name)
    );
    for (const op of it.ops) this.valueOps.set(op.name, op.ty.k === 'tfun' ? undefined : refSigOf(op.ty));
    for (const op of it.ops) if (op.ty.k === 'tfun') this.valueOps.delete(op.name);
  }
  /** A top-level name bound to a JS value (data): its length is a fact. */
  bindData(name: string, value: unknown): void {
    const t = latom(`${name}@${this.n++}`);
    this.globals.set(name, t);
    this.forget(name);
    if (Array.isArray(value))
      this.addFact(this.app('length', [t]), {
        f: cmp('==', this.app('length', [t]), lconst(Q.of(value.length))),
        why: `the data: '${name}' has ${value.length} rows`
      });
  }
  private forget(name: string): void {
    this.sigs.delete(name);
    this.inline.delete(name);
    this.inferred.delete(name);
  }

  /** after item(): for a function that calls itself, whether each call gets a smaller value (it ends); else undefined */
  total: boolean | undefined;
  /** the function being checked, while it calls itself: its parameters' terms, the names that are parts of a
   *  parameter (patterns), and its calls so far */
  private self?: { name: string; terms: Lin[]; smaller: Map<string, number>; ok: boolean; calls: number; uses: number };

  /** A call of the function being checked with all its arguments: does some argument get smaller (a part of the
   *  parameter, or a number at least 1 less than the parameter while the parameter is 0 or more, from what is known
   *  here)? */
  private selfCall(args: Expr[], ts: Lin[], ctx: Ctx): void {
    const me = this.self!;
    me.calls++;
    if (args.length < me.terms.length) {
      me.ok = false;
      return;
    }
    const one = lconst(Q.of(1)),
      zero = lconst(Q.of(0));
    const smaller = me.terms.some((p, i) => {
      const a = args[i];
      if (a.k === 'var' && me.smaller.get(a.name) === i) return true;
      // the parameter is 0 or more here and the argument at least 1 less: at most (first value + 1) calls in a row
      return this.prove(cmp('>=', p, zero), ctx).proved && this.prove(cmp('<=', ts[i], lsub(p, one)), ctx).proved;
    });
    if (!smaller) me.ok = false;
  }

  /** after item(): a definition's last written signature and its new one, when they differ (trust.ts compares them) */
  changed: { before: TypeAst; now: RefSig | undefined } | undefined;
  /** the signatures the cell being run wrote last time (session.runCell): what a new one is compared with */
  previous = new Map<string, TypeAst>();
  /** for trust.ts: the solver's parts it needs (fresh atoms, formulas, proofs) */
  get parts() {
    return {
      fresh: (n: string) => this.fresh(n),
      formula: (e: Expr, env: Map<string, Lin>) => this.formula(e, { env, facts: [] }, false),
      prove: (goal: F, facts: F[]) =>
        this.prove(goal, { env: new Map(), facts: facts.map(f => ({ f, why: '' })) }).proved,
      predEnv: (sig: RefSig, i: number, terms: Lin[], self: string[], t?: Lin) => this.predEnv(sig, i, terms, self, t),
      refSigOf,
      showExpr
    };
  }

  // ------------------------------------------------------------ items
  /** Check an item (after inference); rewrites it in place where obligations need run-time checks. */
  item(it: Item): Obligation[] {
    this.obligations = [];
    const ctx: Ctx = { env: new Map(), facts: [] };
    switch (it.k) {
      case 'def': {
        this.current = it.name;
        const sig = this.pending.get(it.name);
        const written = this.pendingShown.has(it.name); // a signature was written, with or without facts
        // a signature written again, and different: does the definition now ask more, or promise less?
        const before = this.shown.get(it.name) ?? this.previous.get(it.name),
          now = this.pendingShown.get(it.name);
        // compared by trust.ts, loaded only then (session.item): a signature written again differently is rare
        this.changed =
          before && (!now || JSON.stringify(stripPos(before)) !== JSON.stringify(stripPos(now)))
            ? { before, now: sig }
            : undefined;
        this.pending.delete(it.name);
        this.forget(it.name);
        this.shown.delete(it.name);
        if (sig) this.shown.set(it.name, this.pendingShown.get(it.name)!);
        this.pendingShown.delete(it.name);
        if (!it.params.length) {
          this.naming = it.body.k === 'list' ? it.name : undefined;
          const t = this.term(it.body, ctx, true);
          this.naming = undefined;
          this.globals.set(it.name, t);
          if (sig?.result) {
            this.result(it, sig, [], t, ctx);
            // proved or checked at run time: from here on the value has the stated property
            this.addFact(t, {
              f: this.formula(sig.result.pred, { env: new Map([['it', t]]), facts: [] }, false),
              why: `the type of '${it.name}'`
            });
          }
          if (sig?.elem) this.elemResult(it, sig, [], t, ctx);
          break;
        }
        if (sig) this.sigs.set(it.name, sig);
        this.globals.delete(it.name);
        const inner: Ctx = { env: new Map(), facts: [] };
        const terms = it.params.map(p => this.bindPat(p, this.fresh(p.k === 'pvar' ? p.name : 'arg'), inner, it.at));
        // Without a written signature, what the body needs from its parameters becomes part of its type.
        // (Not for recursive functions: their own calls would have to be checked against facts still being found.)
        const names = it.params.map(p => (p.k === 'pvar' ? p.name : ''));
        if (names.every(n => n) && (written || !mentions(it.body, it.name)))
          this.lift = {
            names: new Map(terms.map((t, i) => [lkey(t), names[i]])),
            order: terms.map(lkey),
            pres: [],
            written,
            name: it.name
          };
        if (sig)
          sig.params.forEach((p, i) => {
            if (p.elem && i < terms.length) {
              const pred = p.elem;
              this.elems.set(lkey(terms[i]), x => [
                {
                  f: this.formula(pred, { env: new Map([['it', x]]), facts: [] }, false),
                  why: `the signature of '${it.name}'`
                }
              ]);
            }
            if (!p.pred || i >= terms.length) return;
            const env = this.predEnv(sig, i, terms, p.self);
            inner.facts.push({
              f: this.formula(p.pred, { env, facts: [] }, false),
              why: `the signature of '${it.name}'`
            });
          });
        let t: Lin;
        let lift: typeof this.lift;
        // a function that calls itself: does each of its calls get a smaller value (so it ends)? appTerm looks
        const recursive = mentions(it.body, it.name);
        this.total = undefined;
        if (recursive)
          this.self = {
            name: it.name,
            terms,
            smaller: smallerParts(it),
            ok: true,
            calls: 0,
            uses: countUses(it.body, it.name)
          };
        try {
          t = this.term(it.body, inner, true);
        } finally {
          lift = this.lift;
          this.lift = undefined;
          if (this.self) this.total = this.self.ok && this.self.calls === this.self.uses;
          this.self = undefined;
        }
        if (lift && !lift.written) this.infer(it, names, lift, t, inner);
        if (sig?.result && sig.params.length === it.params.length) this.result(it, sig, terms, t, inner);
        if (sig?.elem && sig.params.length === it.params.length) this.elemResult(it, sig, terms, t, inner);
        break;
      }
      case 'expr':
        this.term(it.expr, ctx, true);
        break;
      case 'bind':
        this.term(it.expr, ctx, true);
        break;
    }
    this.current = undefined;
    return this.obligations;
  }

  /** Prove a law: its parameters are unknown values meeting their refinements. */
  /** laws of classes that the terms of the current proof relied on (named among its reasons) */
  private classLaws = new Set<string>();
  law(it: Extract<Item, { k: 'law' }>): { proved: boolean; reasons: string[]; known?: string[] } {
    this.obligations = [];
    this.classLaws.clear();
    const ctx: Ctx = { env: new Map(), facts: [] };
    for (const p of it.params) {
      const t = this.fresh(p.name);
      ctx.env.set(p.name, t);
      const s = p.ty ? refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } }) : undefined;
      const pred = s?.params[0].pred;
      // a condition may name earlier parameters (it > l)
      if (pred)
        ctx.facts.push({
          f: this.formula(pred, { env: new Map([...ctx.env, ['it', t], [p.name, t]]), facts: [] }, false),
          why: `the type of the parameter '${p.name}'`
        });
      const elem = s?.params[0].elem;
      if (elem)
        this.elems.set(lkey(t), x => [
          {
            f: this.formula(elem, { env: new Map([...ctx.env, ['it', x]]), facts: [] }, false),
            why: `the type of the parameter '${p.name}'`
          }
        ]);
    }
    const goal = this.formula(it.body, ctx, false);
    const proof = this.prove(goal, ctx);
    if (proof.proved && this.classLaws.size) proof.reasons = [...this.classLaws, ...proof.reasons];
    if (!proof.proved) this.term(it.body, ctx, true); // guard what the body itself needs, for testing
    return proof;
  }

  /** Every element of a definition's list must meet its declared element refinement. */
  private elemResult(it: Extract<Item, { k: 'def' }>, sig: RefSig, terms: Lin[], t: Lin, ctx: Ctx): void {
    const pred = sig.elem!;
    const x = this.fresh('el');
    const ef = this.elems.get(lkey(t));
    const goal = this.formula(pred, { env: this.predEnv(sig, sig.params.length, terms, ['it'], x), facts: [] }, false);
    const p = this.prove(goal, { env: ctx.env, facts: [...ctx.facts, ...(ef ? ef(x) : [])] });
    const text = showExpr(substitute(pred, new Map([['it', { k: 'var', name: 'x', at: it.at } as Expr]])));
    this.record(it.at, `each element x of '${it.name}'`, text, p);
    if (sig.params.length === 0)
      this.elems.set(lkey(t), y => [
        { f: this.formula(pred, { env: new Map([['it', y]]), facts: [] }, false), why: `the type of '${it.name}'` }
      ]);
    if (p.proved) return;
    const at = it.at,
      v = `$r${this.n++}`,
      ref: Expr = { k: 'var', name: v, at };
    const check = substitute(
      pred,
      this.substMap(
        sig,
        sig.params.length,
        it.params.map(pp => (pp.k === 'pvar' ? ({ k: 'var', name: pp.name, at } as Expr) : undefined)),
        ['it'],
        { k: 'var', name: 'it', at }
      )
    );
    const lam: Expr = {
      k: 'lam',
      params: [{ k: 'pvar', name: 'it', at }],
      body: requireCall(check, `check failed: ${text} for an element of '${it.name}' (line ${at.line})`, at),
      at
    } as any;
    const each: Expr = { k: 'app', fn: { k: 'app', fn: { k: 'var', name: 'each', at }, arg: lam, at }, arg: ref, at };
    it.body = letIn(v, it.body, seq(each, ref));
  }

  private result(it: Extract<Item, { k: 'def' }>, sig: RefSig, terms: Lin[], t: Lin, ctx: Ctx): void {
    const r = sig.result!;
    const env = this.predEnv(sig, sig.params.length, terms, r.self, t);
    const goal = this.formula(r.pred, { env, facts: [] }, false);
    // prove the promise in each branch of the body, with that branch's facts
    const branches: { proved: boolean; reasons: string[] }[] = [];
    const each = (e: Expr, c: Ctx): void => {
      if (e.k === 'if') {
        const f = this.formula(e.c, c, false);
        each(e.t, { env: c.env, facts: [...c.facts, { f, why: said(e.c, `the condition on line ${e.c.at.line}`) }] });
        each(e.e, {
          env: c.env,
          facts: [...c.facts, { f: not(f), why: said(e.c, `the 'else' branch on line ${e.e.at.line}`, true) }]
        });
        return;
      }
      if (e.k === 'let') {
        const inner: Ctx = { env: new Map(c.env), facts: [...c.facts] };
        this.bindPat(e.pat, this.term(e.value, c, false), inner, e.at);
        each(e.body, inner);
        return;
      }
      if (e.k === 'match') {
        const sc = this.term(e.scrut, c, false);
        const failed: Fact[] = [];
        for (const arm of e.arms) {
          const inner: Ctx = { env: new Map(c.env), facts: [...c.facts, ...failed] };
          const before = inner.facts.length;
          this.bindPat(arm.pat, sc, inner, arm.body.at);
          if (arm.guard)
            inner.facts.push({
              f: this.formula(arm.guard, inner, false),
              why: said(arm.guard, `the guard on line ${arm.guard.at.line}`)
            });
          const cond = and(
            ...inner.facts
              .slice(before)
              .filter(f => !f.bind)
              .map(f => f.f)
          );
          each(arm.body, inner);
          if (exactPat(arm.pat)) failed.push({ f: not(cond), why: `the earlier patterns on line ${arm.body.at.line}` });
          else break;
        }
        return;
      }
      const bt = this.term(e, c, false);
      const g = this.formula(
        r.pred,
        { env: this.predEnv(sig, sig.params.length, terms, r.self, bt), facts: [] },
        false
      );
      branches.push(this.prove(g, c));
    };
    each(it.body, ctx);
    let p = branches.every(b => b.proved)
      ? { proved: true, reasons: [...new Set(branches.flatMap(b => b.reasons))] }
      : { proved: false, reasons: [] };
    if (!p.proved) p = this.prove(goal, ctx);
    let call: Expr = { k: 'var', name: it.name, at: it.at };
    for (const pp of it.params)
      call = {
        k: 'app',
        fn: call,
        arg:
          pp.k === 'pvar'
            ? { k: 'var', name: pp.name, at: it.at }
            : pp.k === 'pwild' && pp.unit
              ? { k: 'var', name: '()', at: it.at }
              : { k: 'var', name: '_', at: it.at },
        at: it.at
      };
    const text = showExpr(substitute(r.pred, new Map([['it', call]])));
    this.record(it.at, `result of '${it.name}'`, text, p);
    if (!p.proved) {
      const v = `$r${this.n++}`;
      const check = substitute(
        r.pred,
        this.substMap(
          sig,
          sig.params.length,
          it.params.map(pp => (pp.k === 'pvar' ? ({ k: 'var', name: pp.name, at: it.at } as Expr) : undefined)),
          r.self,
          { k: 'var', name: v, at: it.at }
        )
      );
      it.body = letIn(
        v,
        it.body,
        seq(requireCall(check, `check failed: ${text} (result of '${it.name}', line ${it.at.line})`, it.at), {
          k: 'var',
          name: v,
          at: it.at
        })
      );
    }
  }

  // ------------------------------------------------------------ inferred facts
  /** An obligation the solver could not prove, inside a function being checked: if it is a fact about the
   *  parameters (under the conditions that lead to it), it becomes part of the function's type. With a written
   *  signature it is only suggested. */
  private tryLift(goal: F, ctx: Ctx): { lifted?: string; hint?: string } | undefined {
    const lift = this.lift;
    if (!lift || this.depth) return undefined;
    const g = this.exprOfF(goal, lift);
    if (!g) return undefined;
    const path: Expr[] = [];
    for (const f of ctx.facts) {
      if (f.pre) continue;
      const x = this.exprOfF(f.f, lift);
      if (!x) return undefined; // depends on something the type cannot mention
      if (x.k !== 'bool') path.push(x);
    }
    const at = g.at;
    const pre = path.length
      ? ({
          k: 'bin',
          op: 'implies',
          l: path.reduce((a, b) => ({ k: 'bin', op: '&&', l: a, r: b, at }) as Expr),
          r: g,
          at
        } as Expr)
      : g;
    const text = showExpr(pre);
    // a fact too long to read in a type stays a check where it is needed
    if (lift.written) return size(pre) <= 9 && pre.k === 'bin' && pre.op !== 'implies' ? { hint: text } : undefined;
    if (size(pre) > 15) return undefined;
    if (!lift.pres.some(p => showExpr(p) === text)) lift.pres.push(pre);
    ctx.facts.push({ f: goal, why: `what the type of '${lift.name}' asks for`, pre: true });
    return { lifted: lift.name };
  }

  /** The inferred type of a function without a written signature: lifted facts on its parameters and,
   *  for a small formula, the equation it computes. */
  private infer(
    it: Extract<Item, { k: 'def' }>,
    names: string[],
    lift: NonNullable<Verifier['lift']>,
    t: Lin,
    inner: Ctx
  ): void {
    const at = it.at;
    const pure = this.hooks.pure(it.name);
    const budget = { n: 0, max: 11 };
    let eq = pure ? this.exprOf(t, lift, budget) : undefined;
    let boolEq: Expr | undefined;
    if (!eq && pure) {
      // a small predicate: positive x := x > 0
      const f = this.formula(it.body, { env: inner.env, facts: [] }, false);
      boolEq = f.k === 'prop' ? undefined : this.exprOfF(f, lift, { n: 0, max: 11 });
      if (boolEq) this.inline.set(it.name, { params: names, body: it.body });
    }
    // each fact goes on the last parameter it mentions (it may name the earlier ones)
    const preds: (Expr | undefined)[] = names.map(() => undefined);
    for (const p of lift.pres) {
      const used = freeVars(p);
      let i = 0;
      names.forEach((n, j) => {
        if (used.has(n)) i = j;
      });
      preds[i] = preds[i] ? ({ k: 'bin', op: '&&', l: preds[i]!, r: p, at } as Expr) : p;
    }
    // shown as written when the body is a plain formula (mid a b := (a + b) / 2), else in the solver's form
    const src = eq || boolEq ? plainFormula(it.body) : undefined;
    if (src && eq) eq = src;
    else if (src && boolEq) boolEq = src;
    // only a formula is worth an equation: a body that is just a call (h x := ratio 1 x) says it already
    const formula = (x?: Expr) =>
      !!x && (x.k === 'neg' || (x.k === 'bin' && x.op !== '++' && x.op !== '|>' && x.op !== '>>'));
    if (!formula(eq) && !(eq?.k === 'app' && this.hooks.numResult?.(it.name))) eq = undefined; // clamp lo hi x := max lo (min hi x) is worth it too
    if (!formula(boolEq)) {
      if (boolEq) this.inline.delete(it.name);
      boolEq = undefined;
    }
    const result: Expr | undefined = eq
      ? ({ k: 'bin', op: '==', l: { k: 'var', name: 'it', at }, r: eq, at } as Expr)
      : boolEq
        ? ({ k: 'bin', op: '==', l: { k: 'var', name: 'it', at }, r: boolEq, at } as Expr)
        : undefined;
    if (preds.some(Boolean) || eq) {
      this.sigs.set(it.name, {
        params: names.map((n, i) => ({ self: ['it', n], pred: preds[i] })),
        binders: [...names],
        result: eq ? { self: ['it'], pred: result! } : undefined
      });
    }
    if (preds.some(Boolean) || result)
      this.inferred.set(it.name, { params: names.map((n, i) => ({ name: n, pred: preds[i] })), result });
  }

  /** (e : Num where it > 1): a stated fact. Proved if it can be, otherwise checked when the code runs
   *  (or, in a function, required by its type); known from here on either way. */
  private annTerm(e: Extract<Expr, { k: 'ann' }>, ctx: Ctx, check: boolean): Lin {
    const t = this.term(e.e, ctx, check);
    let ty = e.ty,
      binder: string | undefined;
    while (ty.k === 'tbind') {
      binder = ty.name;
      ty = ty.ty;
    }
    if (ty.k !== 'tref') return t;
    // the condition may name what is in scope (have x > 0 in ..., or (y : Num where it < x))
    const pred = ty.pred,
      env = new Map([...ctx.env, ['it', t]]);
    if (binder) env.set(binder, t);
    const goal = this.formula(pred, { env, facts: [] }, false);
    if (check) {
      const self = (x: Expr) => new Map<string, Expr>([['it', x], ...(binder ? [[binder, x] as [string, Expr]] : [])]);
      const text = showExpr(substitute(pred, self(e.e)));
      const p = this.prove(goal, ctx);
      if (!p.proved) this.refute(goal, ctx, e.at, 'a stated fact', text);
      const l = p.proved ? undefined : this.tryLift(goal, ctx);
      this.record(e.at, 'a stated fact', text, p, l);
      if (!p.proved && l?.lifted === undefined) {
        const v = `$s${this.n++}`,
          at = e.at,
          ref: Expr = { k: 'var', name: v, at };
        replace(
          e,
          letIn(
            v,
            e.e,
            seq(requireCall(substitute(pred, self(ref)), `check failed: ${text} (stated on line ${at.line})`, at), ref)
          )
        );
      }
    }
    this.addFact(t, { f: goal, why: `the fact stated on line ${e.at.line}` });
    return t;
  }

  /** A term written back as code over the function's parameters (undefined if it mentions anything else). */
  private exprOf(
    l: Lin,
    lift: { names: Map<string, string>; order: string[] },
    budget = { n: 0, max: 24 }
  ): Expr | undefined {
    const at: Pos = { line: 1, col: 1 } as Pos;
    const num = (q: Q): Expr =>
      (q.d === 1n
        ? { k: 'num', v: Number(q.n), at }
        : { k: 'bin', op: '/', l: { k: 'num', v: Number(q.n), at }, r: { k: 'num', v: Number(q.d), at }, at }) as Expr;
    const rank = (k: string) => {
      const i = lift.order.findIndex(o => k === o || k.includes(o));
      return i < 0 ? 1e9 : i;
    };
    const atoms = [...l.c].sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : 1));
    let out: Expr | undefined;
    for (const [a, q] of atoms) {
      const x = this.atomExpr(a, lift, budget);
      if (!x || ++budget.n > budget.max) return undefined;
      const mag = q.sign() < 0 ? q.neg() : q;
      const term: Expr = mag.n === 1n && mag.d === 1n ? x : ({ k: 'bin', op: '*', l: num(mag), r: x, at } as Expr);
      out = !out
        ? q.sign() < 0
          ? ({ k: 'neg', e: term, at } as Expr)
          : term
        : ({ k: 'bin', op: q.sign() < 0 ? '-' : '+', l: out, r: term, at } as Expr);
    }
    if (!out) return num(l.k);
    if (!l.k.isZero())
      out = { k: 'bin', op: l.k.sign() < 0 ? '-' : '+', l: out, r: num(l.k.sign() < 0 ? l.k.neg() : l.k), at } as Expr;
    return out;
  }
  private atomExpr(
    a: string,
    lift: { names: Map<string, string>; order: string[] },
    budget: { n: number; max: number }
  ): Expr | undefined {
    const at: Pos = { line: 1, col: 1 } as Pos;
    const n = lift.names.get(a);
    if (n) return { k: 'var', name: n, at };
    const m = this.meta.get(a);
    if (m) {
      const x = this.exprOf(m.a, lift, budget),
        y = this.exprOf(m.b, lift, budget);
      return x && y ? ({ k: 'bin', op: m.op === 'mul' ? '*' : '/', l: x, r: y, at } as Expr) : undefined;
    }
    const ap = this.apps.get(a);
    if (ap) {
      if (ap.f === 'pow' || ap.f === 'mod') {
        const [x, y] = ap.args.map(g => this.exprOf(g, lift, budget));
        return x && y ? ({ k: 'bin', op: ap.f === 'pow' ? '^' : '%', l: x, r: y, at } as Expr) : undefined;
      }
      if (
        !/^[a-z][A-Za-z0-9_']*(\.[a-z][A-Za-z0-9_']*)?$/.test(ap.f) ||
        ['at', 'apply', 'tag'].includes(ap.f) ||
        ap.f === this.lift?.name
      )
        return undefined;
      const [mod, fn] = ap.f.includes('.') ? ap.f.split('.') : [undefined, ap.f];
      let call: Expr = mod
        ? ({ k: 'field', obj: { k: 'var', name: mod, at }, label: fn, at } as Expr)
        : { k: 'var', name: fn, at };
      for (const g of ap.args) {
        const x = this.exprOf(g, lift, budget);
        if (!x) return undefined;
        call = { k: 'app', fn: call, arg: x, at } as Expr;
      }
      return call;
    }
    const dot = a.lastIndexOf('.'); // a field of a parameter: p.mass
    if (dot > 0 && /^[a-z]\w*$/.test(a.slice(dot + 1))) {
      const base = this.atomExpr(a.slice(0, dot), lift, budget);
      return base ? ({ k: 'field', obj: base, label: a.slice(dot + 1), at } as Expr) : undefined;
    }
    return undefined;
  }
  /** A formula written back as code (constants moved to the right: b - 1 != 0 becomes b != 1). */
  private exprOfF(
    f: F,
    lift: { names: Map<string, string>; order: string[] },
    budget = { n: 0, max: 24 }
  ): Expr | undefined {
    const at: Pos = { line: 1, col: 1 } as Pos;
    const flip: Record<Op, Op> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '==': '==', '!=': '!=' };
    const negate: Record<Op, Op> = { '<': '>=', '<=': '>', '>': '<=', '>=': '<', '==': '!=', '!=': '==' };
    const go = (f: F, neg: boolean): Expr | undefined => {
      switch (f.k) {
        case 'true':
        case 'false':
          return { k: 'bool', v: (f.k === 'true') !== neg, at } as Expr;
        case 'not':
          return go(f.f, !neg);
        case 'and':
        case 'or': {
          const parts = f.fs.map(g => go(g, neg));
          if (parts.some(p => !p)) return undefined;
          const op = (f.k === 'and') !== neg ? '&&' : '||';
          const kept = parts.filter(p => !(p!.k === 'bool' && (p as any).v === (op === '&&'))) as Expr[];
          if (!kept.length) return { k: 'bool', v: op === '&&', at } as Expr;
          return kept.reduce((a, b) => ({ k: 'bin', op, l: a, r: b, at }) as Expr);
        }
        case 'cmp': {
          let op = neg ? negate[f.op] : f.op;
          const d = lsub(f.l, f.r);
          let v: Lin = { c: new Map(d.c), k: Q.of(0) },
            k = d.k.neg();
          if (!v.c.size) return undefined;
          const rank = (key: string) => {
            const i = lift.order.findIndex(o => key === o || key.includes(o));
            return i < 0 ? 1e9 : i;
          };
          const first = [...v.c].sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : 1))[0];
          if (first[1].sign() < 0) {
            v = lscale(v, Q.of(-1));
            k = k.neg();
            op = flip[op];
          }
          const l = this.exprOf(v, lift, budget);
          if (!l) return undefined;
          return {
            k: 'bin',
            op,
            l,
            r: k.sign() < 0 ? { k: 'neg', e: this.exprOf(lconst(k.neg()), lift)!, at } : this.exprOf(lconst(k), lift)!,
            at
          } as Expr;
        }
        default:
          return undefined;
      }
    };
    return go(f, false);
  }

  // ------------------------------------------------------------ facts and atoms
  private fresh(name: string): Lin {
    return latom(`${name}$${this.n++}`);
  }
  /** Remember a fact under its atom and every atom it mentions (so any of them leads to it). */
  /** Index a fact under every atom it mentions, or (only) under the atom it defines. */
  private addFact(atom: Lin, fact: Fact, only = false): void {
    const keys = new Set<string>([lkey(atom)]);
    if (!only) atomsOfF(fact.f, keys);
    const id = JSON.stringify(fact.f, rep);
    for (const k of keys) {
      const fs = this.atomFacts.get(k) ?? [];
      if (!fs.some(x => x === fact || (x.why === fact.why && JSON.stringify(x.f, rep) === id))) fs.push(fact);
      this.atomFacts.set(k, fs);
    }
  }
  /** The atom for f applied to these terms (structural: equal arguments give the same atom). */
  private app(f: string, args: Lin[]): Lin {
    const key = `${f}(${args.map(lkey).join(',')})`;
    if (INT_FNS.has(f)) this.ints.add(key);
    this.apps.set(key, { f, args });
    const t = latom(key);
    if (f === 'length' && !this.atomFacts.has(key))
      this.addFact(t, { f: cmp('>=', t, lconst(Q.of(0))), why: 'a length is never negative' });
    return t;
  }

  private predEnv(sig: RefSig, i: number, terms: Lin[], self: string[], selfTerm: Lin = terms[i]): Map<string, Lin> {
    const env = new Map<string, Lin>();
    sig.binders.forEach((b, j) => {
      if (b && j < terms.length && j <= i) env.set(b, terms[j]);
    });
    if (selfTerm) for (const s of self) env.set(s, selfTerm);
    return env;
  }
  private substMap(
    sig: RefSig,
    i: number,
    args: (Expr | undefined)[],
    self: string[],
    selfExpr?: Expr
  ): Map<string, Expr> {
    const m = new Map<string, Expr>();
    sig.binders.forEach((b, j) => {
      if (b && args[j] && j <= i) m.set(b, args[j]!);
    });
    const se = selfExpr ?? args[i];
    if (se) for (const s of self) m.set(s, se);
    return m;
  }

  // ------------------------------------------------------------ proving
  private prove(goal: F, ctx: Ctx): { proved: boolean; reasons: string[]; known?: string[] } {
    const facts = this.relevant(goal, ctx.facts);
    const isInt = (x: string) => this.ints.has(x);
    const fs = facts.map(f => f.f);
    if (!valid(fs, goal, isInt)) {
      // signs of products and quotients, worked out from the facts, then try again
      const extra = this.signs(goal, facts, isInt);
      if (!extra.length || !valid([...fs, ...extra.map(e => e.f)], goal, isInt))
        return { proved: false, reasons: [], known: knownOf(facts) }; // only when it fails: nothing on the proved path
      facts.push(...extra);
    }
    return { proved: true, reasons: this.minimal(facts, goal, isInt) };
  }

  /** Context facts plus the facts known about every atom they mention (transitively). */
  private relevant(goal: F, ctxFacts: Fact[]): Fact[] {
    const out: Fact[] = [...ctxFacts];
    const seen = new Set<string>(),
      todo: string[] = [];
    const scan = (f: F) => {
      const s = new Set<string>();
      atomsOfF(f, s);
      for (const a of s)
        if (!seen.has(a)) {
          seen.add(a);
          todo.push(a);
        }
    };
    scan(goal);
    ctxFacts.forEach(f => scan(f.f));
    const have = new Set<Fact>(out);
    while (todo.length && out.length < 200) {
      const a = todo.pop()!;
      for (const f of this.atomFacts.get(a) ?? [])
        if (!have.has(f)) {
          have.add(f);
          out.push(f);
          scan(f.f);
        }
      const m = this.meta.get(a);
      if (m) {
        scan(cmp('==', m.a, m.a));
        scan(cmp('==', m.b, m.b));
      }
    }
    return out;
  }

  private signs(goal: F, facts0: Fact[], isInt: (x: string) => boolean): Fact[] {
    const all: Fact[] = [];
    for (let round = 0; round < 8; round++) {
      const extra = this.signRound(goal, [...facts0, ...all], isInt).filter(
        e => !all.some(a => JSON.stringify(a.f, rep) === JSON.stringify(e.f, rep))
      );
      if (!extra.length) break;
      all.push(...extra);
    }
    return all;
  }

  private signRound(goal: F, facts: Fact[], isInt: (x: string) => boolean): Fact[] {
    const atoms = new Set<string>();
    atomsOfF(goal, atoms);
    facts.forEach(f => atomsOfF(f.f, atoms));
    for (let grew = true; grew;) {
      // every product and quotient nested inside, innermost included
      grew = false;
      for (const a of [...atoms]) {
        const m = this.meta.get(a);
        if (!m) continue;
        const n = atoms.size;
        atomsOfF(cmp('==', m.a, m.b), atoms);
        if (atoms.size > n) grew = true;
      }
    }
    const fs = facts.map(f => f.f);
    const zero = lconst(Q.of(0));
    const deps: string[] = [];
    const sign = (t: Lin): string => {
      if (isConst(t)) {
        const s = t.k.sign();
        return s > 0 ? '+' : s < 0 ? '-' : '0';
      }
      for (const [op, s] of [
        ['>', '+'],
        ['<', '-'],
        ['>=', '0+'],
        ['<=', '0-']
      ] as [Op, string][]) {
        const g = cmp(op, t, zero);
        if (valid(fs, g, isInt)) {
          deps.push(...this.minimal(facts, g, isInt));
          return s;
        }
      }
      return '?';
    };
    const out: Fact[] = [];
    for (const a of atoms) {
      const m = this.meta.get(a);
      if (!m) continue;
      deps.length = 0;
      const sa = sign(m.a),
        sb = sign(m.b);
      if (sa === '?' || sb === '?') continue;
      const neg = (s: string) => s.includes('-'),
        strict = (s: string) => s === '+' || s === '-';
      const why = `the sign of a ${m.op === 'mul' ? 'product' : 'quotient'}`;
      if (sa === '0' || (m.op === 'mul' && sb === '0')) {
        out.push({ f: cmp('==', latom(a), zero), why, deps: [...deps] });
        continue;
      }
      const negative = neg(sa) !== neg(sb);
      const op: Op = strict(sa) && strict(sb) ? (negative ? '<' : '>') : negative ? '<=' : '>=';
      out.push({ f: cmp(op, latom(a), zero), why, deps: [...deps] });
      // a quotient of positives compared with 1: a/b ≥ 1 exactly when a ≥ b
      if (m.op === 'div' && strict(sa) && strict(sb) && !neg(sa) && !neg(sb)) {
        const one = lconst(Q.of(1));
        for (const [rel, q] of [
          ['>', '>'],
          ['>=', '>='],
          ['<', '<'],
          ['<=', '<=']
        ] as [Op, Op][]) {
          if (valid(fs, cmp(rel, m.a, m.b), isInt)) {
            out.push({
              f: cmp(q, latom(a), one),
              why: 'comparing a quotient with 1',
              deps: [...deps, ...this.minimal(facts, cmp(rel, m.a, m.b), isInt)]
            });
            break;
          }
        }
      }
    }
    return out;
  }

  /** The reasons a proof needed: drop facts one by one while the goal still follows. */
  private minimal(facts: Fact[], goal: F, isInt: (x: string) => boolean): string[] {
    const whys = (fs: Fact[]) => [...new Set(fs.flatMap(f => [...(f.deps ?? []), f.why]))];
    if (facts.length > 24) return whys(facts);
    let keep = [...facts];
    for (const f of facts) {
      const without = keep.filter(x => x !== f);
      if (
        valid(
          without.map(x => x.f),
          goal,
          isInt
        )
      )
        keep = without;
    }
    return whys(keep);
  }

  /** An obligation whose negation follows from the facts can never hold: that is an error now. */
  private refute(goal: F, ctx: Ctx, at: Pos, what: string, text: string): void {
    const facts = this.relevant(goal, ctx.facts);
    if (
      valid(
        facts.map(f => f.f),
        not(goal),
        x => this.ints.has(x)
      )
    )
      throw new QuiriError(
        `${text} is never true here (${what}): ${what.startsWith('argument') ? 'this call' : 'this'} would always fail`,
        at,
        'TypeError'
      );
  }

  private record(
    at: Pos,
    what: string,
    pred: string,
    p: { proved: boolean; reasons: string[]; known?: string[] },
    l?: { lifted?: string; hint?: string }
  ): void {
    this.obligations.push({
      at,
      what,
      pred,
      proved: p.proved,
      reasons: p.reasons,
      ...(p.known?.length ? { known: p.known } : {}),
      ...l
    });
  }

  // ------------------------------------------------------------ terms
  /** The symbolic value of e. With check = true, obligations are proved (or guarded) and recorded. */
  private term(e: Expr, ctx: Ctx, check: boolean): Lin {
    switch (e.k) {
      case 'num':
        return lconst(Q.of(e.v));
      case 'str':
        return latom(JSON.stringify(e.v));
      case 'bool':
        return latom(String(e.v));
      case 'unit':
        return latom('()');
      case 'var':
        return this.varTerm(e.name, ctx);
      case 'con':
        return latom(e.name);
      case 'ann':
        return this.annTerm(e, ctx, check);
      case 'trace':
        return this.term(e.e, ctx, check);
      case 'neg':
        return lscale(this.term(e.e, ctx, check), Q.of(-1));
      case 'open':
        throw new Error('a local open is resolved before this (resolveModules)');
      case 'field': {
        if ((e as { col?: boolean }).col) {
          // a table's column: what map .label xs is (its length, its elements)
          const at = e.at,
            r: Expr = { k: 'var', name: '$row', at };
          const acc: Expr = {
            k: 'lam',
            params: [{ k: 'pvar', name: '$row', at }],
            body: { k: 'field', obj: r, label: e.label, at },
            acc: e.label,
            at
          } as Expr;
          return this.term(
            { k: 'app', fn: { k: 'app', fn: { k: 'var', name: 'map', at }, arg: acc, at }, arg: e.obj, at },
            ctx,
            check
          );
        }
        if (
          e.obj.k === 'var' &&
          !ctx.env.has(e.obj.name) &&
          !this.globals.has(e.obj.name) &&
          !this.inline.has(e.obj.name)
        )
          return latom(`${e.obj.name}.${e.label}`);
        return latom(`${lkey(this.term(e.obj, ctx, check))}.${e.label}`);
      }
      case 'list': {
        const its = e.items.map(i => this.term(i, ctx, check));
        const t = this.fresh('list');
        if (e.rest) {
          // [a, b, ..more]: two more than more
          const more = this.term(e.rest, ctx, check);
          this.addFact(this.app('length', [t]), {
            f: cmp('==', this.app('length', [t]), ladd(this.app('length', [more]), lconst(Q.of(e.items.length)))),
            why: `the list on line ${e.at.line} has ${e.items.length} element${e.items.length === 1 ? '' : 's'} before '..'`
          });
          return t;
        }
        if (its.length)
          this.elems.set(lkey(t), x => [
            { f: or(...its.map(i => cmp('==', x, i))), why: `the list on line ${e.at.line}` }
          ]);
        this.addFact(this.app('length', [t]), {
          f: cmp('==', this.app('length', [t]), lconst(Q.of(e.items.length))),
          why: `${this.naming ? `'${this.naming}'` : `the list on line ${e.at.line}`} has ${e.items.length} element${e.items.length === 1 ? '' : 's'}`
        });
        return t;
      }
      case 'rec': {
        const t = this.fresh('rec');
        for (const [l, v] of e.fields)
          this.addFact(latom(`${lkey(t)}.${l}`), {
            f: cmp('==', latom(`${lkey(t)}.${l}`), this.term(v, ctx, check)),
            why: `the record on line ${e.at.line}`
          });
        return t;
      }
      case 'with': {
        this.term(e.base, ctx, check);
        const t = this.fresh('rec');
        for (const f of e.fields)
          this.addFact(latom(`${lkey(t)}.${f.label}`), {
            f: cmp('==', latom(`${lkey(t)}.${f.label}`), this.term(f.value, ctx, check)),
            why: `the record on line ${f.at.line}`
          });
        return t;
      }
      case 'without':
        this.term(e.base, ctx, check);
        return this.fresh('rec');
      case 'index':
        throw new Error('an index is resolved by the checker');
      case 'lam': {
        const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts] };
        e.params.forEach(p => this.bindPat(p, this.fresh(p.k === 'pvar' ? p.name : 'arg'), inner, e.at));
        this.term(e.body, inner, check);
        return this.fresh('fn');
      }
      case 'let': {
        const v = this.term(e.value, ctx, check);
        const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts] };
        this.bindPat(e.pat, v, inner, e.at);
        return this.term(e.body, inner, check);
      }
      case 'if': {
        const c = this.formula(e.c, ctx, check);
        const tt = this.term(
          e.t,
          { env: ctx.env, facts: [...ctx.facts, { f: c, why: said(e.c, `the condition on line ${e.c.at.line}`) }] },
          check
        );
        const te = this.term(
          e.e,
          {
            env: ctx.env,
            facts: [...ctx.facts, { f: not(c), why: said(e.c, `the 'else' branch on line ${e.e.at.line}`, true) }]
          },
          check
        );
        const r = this.fresh('if');
        // filed under the result only: a case split about r should not burden every proof about c's variables
        this.addFact(
          r,
          { f: and(or(not(c), cmp('==', r, tt)), or(c, cmp('==', r, te))), why: `the 'if' on line ${e.at.line}` },
          true
        );
        return r;
      }
      case 'match': {
        const s = this.term(e.scrut, ctx, check);
        const r = this.fresh('match');
        const failed: Fact[] = []; // earlier arms that did not match
        const clauses: F[] = [];
        for (const arm of e.arms) {
          const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts, ...failed] };
          const before = inner.facts.length;
          this.bindPat(arm.pat, s, inner, arm.body.at);
          if (arm.guard)
            inner.facts.push({
              f: this.formula(arm.guard, inner, check),
              why: said(arm.guard, `the guard on line ${arm.guard.at.line}`)
            });
          const cond = and(
            ...inner.facts
              .slice(before)
              .filter(f => !f.bind)
              .map(f => f.f)
          );
          const t = this.term(arm.body, inner, check);
          clauses.push(or(not(and(...failed.map(f => f.f), cond)), cmp('==', r, t)));
          if (exactPat(arm.pat)) failed.push({ f: not(cond), why: `the earlier patterns on line ${arm.body.at.line}` });
          else break;
        }
        this.addFact(r, { f: and(...clauses), why: `the 'match' on line ${e.at.line}` }, true);
        return r;
      }
      case 'bin':
        return this.binTerm(e, ctx, check);
      case 'app':
        return this.appTerm(e, ctx, check);
      case 'handle': {
        if (e.using && !e.usingHandler) this.handlerFacts(e, ctx, check);
        else if (e.using) this.term(e.using, ctx, check);
        this.term(e.body, ctx, check);
        if (e.ret) {
          const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts] };
          this.bindPat(e.ret.pat, this.fresh('r'), inner, e.at);
          this.term(e.ret.body, inner, check);
        }
        for (const o of e.ops) {
          const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts] };
          this.bindPat(o.pat, this.fresh('x'), inner, o.at);
          this.term(o.body, inner, check);
        }
        return this.fresh('handled');
      }
      case 'resume': {
        // the answer must meet what the operation promises (gravity : Num where it > 0)
        const t = this.term(e.e, ctx, check);
        for (const u of e.updates ?? []) this.term(u.value, ctx, check);
        const op = this.clauseOps[this.clauseOps.length - 1];
        const s = op ? this.valueOps.get(op) : undefined;
        if (check && op && s?.result) {
          const goal = this.formula(s.result.pred, { env: new Map([['it', t]]), facts: [] }, false);
          const p = this.prove(goal, ctx);
          const text = showExpr(substitute(s.result.pred, new Map([['it', { k: 'var', name: op, at: e.at } as Expr]])));
          this.record(e.e.at, `answer for '${op}'`, text, p);
          if (!p.proved) {
            this.refute(goal, ctx, e.e.at, `answer for '${op}'`, text);
            const v = `$r${this.n++}`,
              at = e.e.at,
              ref: Expr = { k: 'var', name: v, at };
            e.e = letIn(
              v,
              e.e,
              seq(
                requireCall(
                  substitute(s.result.pred, new Map([['it', ref]])),
                  `check failed: ${text} (the answer for '${op}', line ${at.line})`,
                  at
                ),
                ref
              )
            );
          }
        }
        return this.fresh('resumed');
      }
      case 'handler': {
        if (e.ret) {
          const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts] };
          this.bindPat(e.ret.pat, this.fresh('r'), inner, e.at);
          this.term(e.ret.body, inner, check);
        }
        for (const o of e.ops) {
          const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts] };
          this.bindPat(o.pat, this.fresh('x'), inner, o.at);
          this.clauseOps.push(o.op);
          try {
            this.term(o.body, inner, check);
          } finally {
            this.clauseOps.pop();
          }
        }
        return this.fresh('handler');
      }
    }
  }

  /** A record handler's answers must meet the refinements its effect declares (checked at run time if unproved). */
  private handlerFacts(e: Extract<Expr, { k: 'handle' }>, ctx: Ctx, check: boolean): void {
    const original = structuredClone(e.using!);
    const t = this.term(e.using!, ctx, check);
    if (!check || !e.eff) return;
    const guards: { label: string; pred: Expr; text: string }[] = [];
    for (const op of this.effectOps.get(e.eff) ?? []) {
      const s = this.valueOps.get(op);
      if (!s?.result) continue;
      const goal = this.formula(s.result.pred, { env: new Map([['it', latom(`${lkey(t)}.${op}`)]]), facts: [] }, false);
      const p = this.prove(goal, ctx);
      const fieldOf = (obj: Expr): Expr => ({ k: 'field', obj, label: op, at: e.at });
      const text = showExpr(substitute(s.result.pred, new Map([['it', { k: 'var', name: op, at: e.at } as Expr]])));
      void fieldOf;
      void original;
      this.record(e.using!.at, `answer for '${op}' (${e.eff})`, text, p);
      if (!p.proved) {
        this.refute(goal, ctx, e.using!.at, `answer for '${op}'`, text);
        guards.push({ label: op, pred: s.result.pred, text });
      }
    }
    if (!guards.length) return;
    const v = `$h${this.n++}`,
      at = e.at,
      ref: Expr = { k: 'var', name: v, at };
    let body: Expr = ref;
    for (const g of [...guards].reverse())
      body = seq(
        requireCall(
          substitute(g.pred, new Map([['it', { k: 'field', obj: ref, label: g.label, at } as Expr]])),
          `check failed: ${g.text} (handler for ${e.eff}, line ${at.line})`,
          at
        ),
        body
      );
    e.using = letIn(v, e.using!, body);
  }

  /** A lambda whose parameters get extra facts (the elements of the list it is mapped over). */
  private lamWith(e: Extract<Expr, { k: 'lam' }>, ctx: Ctx, check: boolean, facts: (ps: Lin[]) => Fact[]): Lin {
    const inner: Ctx = { env: new Map(ctx.env), facts: [...ctx.facts] };
    const ps = e.params.map(p => this.bindPat(p, this.fresh(p.k === 'pvar' ? p.name : 'arg'), inner, e.at));
    inner.facts.push(...facts(ps));
    this.term(e.body, inner, check);
    return this.fresh('fn');
  }

  /** Facts about the elements of a function's result list. */
  private resultElems(name: string, sig: RefSig | undefined, args: Expr[], ts: Lin[], r: Lin, ctx: Ctx): void {
    const key = lkey(r);
    if (sig?.elem && args.length >= sig.params.length) {
      const pred = sig.elem;
      this.elems.set(key, x => [
        {
          f: this.formula(pred, { env: this.predEnv(sig, sig.params.length, ts, ['it'], x), facts: [] }, false),
          why: `the type of '${name}'`
        }
      ]);
      return;
    }
    if (name === 'filter' && args.length >= 2 && args[0].k === 'lam' && args[0].params.length === 1) {
      const lam = args[0],
        prev = this.elems.get(lkey(ts[1]));
      this.elems.set(key, x => {
        const tmp: Ctx = { env: new Map(ctx.env), facts: [] };
        this.bindPat(lam.params[0], x, tmp, lam.at);
        return [
          ...(prev ? prev(x) : []),
          { f: this.formula(lam.body, tmp, false), why: `the filter on line ${lam.at.line}` }
        ];
      });
      return;
    }
    if ((name === 'map' || name === 'zipWith') && args[0]?.k === 'lam') {
      const lam = args[0],
        lists = name === 'map' ? [ts[1]] : [ts[1], ts[2]];
      if (lam.params.length < lists.length || lists.some(l => !l)) return;
      const efs = lists.map(l => this.elems.get(lkey(l)));
      this.elems.set(key, y => {
        const tmp: Ctx = { env: new Map(ctx.env), facts: [] };
        const ps = lists.map((_, i) => this.bindPat(lam.params[i], this.fresh('el'), tmp, lam.at));
        ps.forEach((p, i) => {
          const ef = efs[i];
          if (ef) tmp.facts.push(...ef(p));
        });
        const body = this.term(lam.body, tmp, false);
        return [...tmp.facts, { f: cmp('==', y, body), why: `the function on line ${lam.at.line}` }];
      });
      return;
    }
    if (name === 'append' && ts[0] && ts[1]) {
      const fa = this.elems.get(lkey(ts[0])),
        fb = this.elems.get(lkey(ts[1]));
      if (fa && fb)
        this.elems.set(key, x => {
          const a = fa(x),
            b = fb(x);
          return [
            {
              f: or(and(...a.map(q => q.f)), and(...b.map(q => q.f))),
              why: [...new Set([...a, ...b].map(q => q.why))].join('; ')
            }
          ];
        });
      return;
    }
    const keep = KEEPS[name];
    if (keep !== undefined && ts[keep]) {
      const prev = this.elems.get(lkey(ts[keep]));
      if (prev) this.elems.set(key, prev);
    }
  }

  private varTerm(name: string, ctx: Ctx): Lin {
    const l = ctx.env.get(name);
    if (l) return l;
    if (this.valueOps.has(name)) {
      // each read asks a handler: a fresh value meeting the declaration
      const t = this.fresh(name);
      const s = this.valueOps.get(name);
      if (s?.result)
        this.addFact(t, {
          f: this.formula(s.result.pred, { env: new Map([['it', t]]), facts: [] }, false),
          why: `the declaration of '${name}'`
        });
      return t;
    }
    const g = this.globals.get(name);
    if (g) return g;
    const s = this.sigs.get(name);
    if (s && !s.params.length && s.result) {
      // a refined constant, like pi
      const t = latom(name);
      this.addFact(t, {
        f: this.formula(s.result.pred, { env: new Map([['it', t]]), facts: [] }, false),
        why: `the type of '${name}'`
      });
      return t;
    }
    return latom(name);
  }

  private binTerm(e: Extract<Expr, { k: 'bin' }>, ctx: Ctx, check: boolean): Lin {
    const rText = showExpr(e.r);
    if (CMP[e.op] || e.op === '&&' || e.op === '||' || e.op === 'implies') {
      this.formula(e, ctx, check);
      return this.fresh('bool');
    }
    const l = this.term(e.l, ctx, check);
    if (e.op === '++') {
      // the laws of Combine: ++ is associative and empty changes nothing, so a chain of ++ is its parts in order,
      // without empty ((x ++ y) ++ z and x ++ (y ++ z) are one term)
      const parts: Expr[] = [];
      const flat = (x: Expr): void => {
        if (x.k === 'bin' && x.op === '++') {
          flat(x.l);
          flat(x.r);
        } else if (!(x.k === 'var' && x.name === 'empty' && !ctx.env.has('empty'))) parts.push(x);
      };
      flat(e);
      this.classLaws.add('the laws of Combine (++ is associative, empty changes nothing)');
      this.term(e.r, ctx, check);
      const ts = parts.map(p => (p === e.l ? l : this.term(p, ctx, check)));
      return ts.length === 1 ? ts[0] : this.app('++', ts);
    }
    const r = this.term(e.r, ctx, check);
    switch (e.op) {
      case '+':
        return ladd(l, r);
      case '-':
        return lsub(l, r);
      case '*':
        if (isConst(l)) return lscale(r, l.k);
        if (isConst(r)) return lscale(l, r.k);
        return this.product('mul', l, r);
      case '^': {
        // a square is a product (so it is never negative); other powers are opaque
        if (isConst(r) && r.k.d === 1n && r.k.n >= 2n && r.k.n <= 4n) {
          // x^3 = x * x * x, so the sign rules apply
          let acc = this.product('mul', l, l);
          for (let i = 2n; i < r.k.n; i++) acc = this.product('mul', acc, l);
          return acc;
        }
        if (isConst(l) && isConst(r) && r.k.d === 1n && r.k.sign() >= 0) {
          let v = Q.of(1);
          for (let i = 0n; i < r.k.n; i++) v = v.mul(l.k);
          return lconst(v);
        }
        return this.app('pow', [l, r]);
      }
      case '/':
      case '%': {
        if (check) {
          const goal = cmp('!=', r, lconst(Q.of(0)));
          const p = this.prove(goal, ctx);
          const text = `${rText} != 0`;
          if (!p.proved) this.refute(goal, ctx, e.at, `divisor of '${e.op}'`, text);
          const l = p.proved ? undefined : this.tryLift(goal, ctx);
          this.record(e.at, `divisor of '${e.op}'`, text, p, l);
          if (!p.proved && l?.lifted === undefined) {
            // let d = r in (require (d != 0) ...; l / d)
            const v = `$d${this.n++}`,
              at = e.at;
            const div: Expr = { k: 'bin', op: e.op, l: e.l, r: { k: 'var', name: v, at }, at };
            const cond: Expr = { k: 'bin', op: '!=', l: { k: 'var', name: v, at }, r: { k: 'num', v: 0, at }, at };
            replace(e, letIn(v, e.r, seq(requireCall(cond, `check failed: ${text} (line ${at.line})`, at), div)));
          }
        }
        if (e.op === '/' && isConst(r) && !r.k.isZero()) return lscale(l, Q.of(1).div(r.k));
        return e.op === '/' ? this.product('div', l, r) : this.app('mod', [l, r]);
      }
    }
    return this.fresh('num');
  }

  private product(op: 'mul' | 'div', a: Lin, b: Lin): Lin {
    const [x, y] = op === 'mul' && lkey(a) > lkey(b) ? [b, a] : [a, b];
    const key = `${op}(${lkey(x)},${lkey(y)})`;
    this.meta.set(key, { op, a: x, b: y });
    const t = latom(key);
    if (op === 'mul' && lkey(x) === lkey(y))
      this.addFact(t, { f: cmp('>=', t, lconst(Q.of(0))), why: 'a square is never negative' });
    return t;
  }

  private appTerm(e: Expr, ctx: Ctx, check: boolean): Lin {
    const args: Expr[] = [];
    let f: Expr = e;
    while (f.k === 'app') {
      args.unshift(f.arg);
      f = f.fn;
    }
    const name = f.k === 'var' && !ctx.env.has(f.name) ? f.name : undefined;
    const sig = name ? this.sigs.get(name) : undefined;
    // a refined function used with too few arguments: make it a lambda, so its calls are checked
    if (check && sig && args.length < sig.params.length && sig.params.slice(args.length).some(p => p.pred)) {
      const at = e.at,
        ps = sig.params.slice(args.length).map(() => `$e${this.n++}`);
      let body: Expr = { ...e } as Expr;
      for (const p of ps) body = { k: 'app', fn: body, arg: { k: 'var', name: p, at }, at };
      replace(e, { k: 'lam', params: ps.map(p => ({ k: 'pvar', name: p, at })), body, at });
      return this.term(e, ctx, check);
    }
    const original = sig && check ? args.map(a => structuredClone(a)) : args;
    const hof = name && !ctx.env.has(name) ? HOF[name] : undefined;
    let ts: Lin[];
    if (hof && args.length > hof.list && args[hof.fn].k === 'lam') {
      ts = new Array(args.length);
      ts[hof.list] = this.term(args[hof.list], ctx, check);
      const ef = this.elems.get(lkey(ts[hof.list]));
      args.forEach((a, i) => {
        if (i !== hof.fn && i !== hof.list) ts[i] = this.term(a, ctx, check);
      });
      const ef2 = hof.list2 !== undefined && ts[hof.list2] ? this.elems.get(lkey(ts[hof.list2])) : undefined;
      ts[hof.fn] = this.lamWith(args[hof.fn] as Extract<Expr, { k: 'lam' }>, ctx, check, ps => [
        ...(ef && ps[hof.param] ? ef(ps[hof.param]) : []),
        ...(ef2 && ps[hof.param + 1] ? ef2(ps[hof.param + 1]) : [])
      ]);
    } else ts = args.map(a => this.term(a, ctx, check));
    if (check && this.self && name === this.self.name) this.selfCall(args, ts, ctx);
    if (f.k === 'var' && ctx.env.has(f.name)) return this.fresh('call'); // an unknown function value
    if (f.k === 'con') return this.app(f.name, ts);
    if (f.k === 'field' && f.obj.k === 'var' && !ctx.env.has(f.obj.name)) {
      const n = `${f.obj.name}.${f.label}`;
      return this.hooks.pure(f.obj.name) ? this.app(n, ts) : this.fresh('call');
    }
    if (!name) {
      this.term(f, ctx, check);
      return this.fresh('call');
    }
    if (sig) {
      const n = Math.min(args.length, sig.params.length);
      const guards: { i: number; pred: Expr; text: string }[] = [];
      if (check)
        for (let i = 0; i < n; i++) {
          const p = sig.params[i];
          if (!p.pred) continue;
          const goal = this.formula(p.pred, { env: this.predEnv(sig, i, ts, p.self), facts: [] }, false);
          const pr = this.prove(goal, ctx);
          const text = showExpr(substitute(p.pred, this.substMap(sig, i, original, p.self)));
          if (!pr.proved) this.refute(goal, ctx, args[i].at, `argument ${i + 1} of '${name}'`, text);
          const l = pr.proved ? undefined : this.tryLift(goal, ctx);
          this.record(args[i].at, `argument ${i + 1} of '${name}'`, text, pr, l);
          if (!pr.proved && l?.lifted === undefined) guards.push({ i, pred: p.pred, text });
        }
      if (check)
        for (let i = 0; i < n; i++) {
          const pred = sig.params[i].elem;
          if (!pred) continue;
          const x = this.fresh('el'),
            ef = this.elems.get(lkey(ts[i]));
          const goal = this.formula(pred, { env: new Map([['it', x]]), facts: [] }, false);
          const pr = this.prove(goal, { env: ctx.env, facts: [...ctx.facts, ...(ef ? ef(x) : [])] });
          const text = showExpr(substitute(pred, new Map([['it', { k: 'var', name: 'x', at: args[i].at } as Expr]])));
          this.record(args[i].at, `each element x of argument ${i + 1} of '${name}'`, text, pr);
          if (!pr.proved) {
            // check each element when the call runs
            const at = args[i].at,
              v = `$l${this.n++}`,
              ref: Expr = { k: 'var', name: v, at };
            const lam: Expr = {
              k: 'lam',
              params: [{ k: 'pvar', name: 'it', at }],
              body: requireCall(
                pred,
                `check failed: ${text} for an element of argument ${i + 1} of '${name}' (line ${at.line})`,
                at
              ),
              at
            } as any;
            const each: Expr = {
              k: 'app',
              fn: { k: 'app', fn: { k: 'var', name: 'each', at }, arg: lam, at },
              arg: ref,
              at
            };
            const inner = { ...args[i] };
            Object.assign(args[i], letIn(v, inner as Expr, seq(each, ref)));
          }
        }
      let r = this.hooks.pure(name) ? this.app(name, ts.slice(0, n)) : this.fresh(name);
      if (sig.result && args.length >= sig.params.length) {
        const env = this.predEnv(sig, sig.params.length, ts, sig.result.self, r);
        this.addFact(r, {
          f: this.formula(sig.result.pred, { env, facts: [] }, false),
          why: name === this.current ? `the signature of '${name}' for the recursive call` : `the type of '${name}'`
        });
      }
      this.resultElems(name, sig, args, ts, r, ctx);
      if (guards.length) this.guardCall(e, f, args, sig, guards, name);
      for (let i = n; i < ts.length; i++) r = this.app('apply', [r, ts[i]]);
      return r;
    }
    const inl = undefined as { params: string[]; body: Expr } | undefined; // a body is only used through the equation in its type
    if (inl && args.length >= inl.params.length && this.depth < 4) {
      this.depth++;
      const env = new Map<string, Lin>();
      inl.params.forEach((p, i) => env.set(p, ts[i]));
      let r: Lin;
      try {
        r = this.term(inl.body, { env, facts: [] }, false);
      } finally {
        this.depth--;
      }
      for (let i = inl.params.length; i < ts.length; i++) r = this.app('apply', [r, ts[i]]);
      return r;
    }
    const r = this.hooks.pure(name) ? this.app(name, ts) : this.fresh('call');
    this.resultElems(name, undefined, args, ts, r, ctx);
    return r;
  }

  /** Rewrite a call so the unproved refinements are checked when it runs. */
  private guardCall(
    e: Expr,
    f: Expr,
    args: Expr[],
    sig: RefSig,
    guards: { i: number; pred: Expr; text: string }[],
    name: string
  ): void {
    const at = e.at;
    const vars = args.map(() => `$a${this.n++}`);
    const ref = (j: number): Expr => ({ k: 'var', name: vars[j], at });
    let call: Expr = f;
    vars.forEach((_, j) => {
      call = { k: 'app', fn: call, arg: ref(j), at };
    });
    let body = call;
    for (const g of [...guards].reverse()) {
      const cond = substitute(
        g.pred,
        this.substMap(
          sig,
          g.i,
          vars.map((_, j) => ref(j)),
          sig.params[g.i].self
        )
      );
      body = seq(
        requireCall(cond, `check failed: ${g.text} (argument ${g.i + 1} of '${name}', line ${args[g.i].at.line})`, at),
        body
      );
    }
    for (let j = vars.length - 1; j >= 0; j--) body = letIn(vars[j], args[j], body);
    replace(e, body);
  }

  // ------------------------------------------------------------ patterns
  private bindPat(p: Pat, t: Lin, ctx: Ctx, at: Pos): Lin {
    const why = `the pattern on line ${p.at?.line ?? at.line}`;
    switch (p.k) {
      case 'pvar':
        ctx.env.set(p.name, t);
        break;
      case 'plit':
        ctx.facts.push({
          f: cmp(
            '==',
            t,
            typeof p.v === 'number'
              ? lconst(Q.of(p.v))
              : latom(typeof p.v === 'string' ? JSON.stringify(p.v) : String(p.v))
          ),
          why
        });
        break;
      case 'plist': {
        const len = this.app('length', [t]),
          n = lconst(Q.of(p.items.length));
        ctx.facts.push({ f: cmp(p.rest ? '>=' : '==', len, n), why });
        p.items.forEach((q, i) => this.bindPat(q, this.app('at', [t, lconst(Q.of(i))]), ctx, at));
        if (p.rest) {
          const r = this.app('drop', [lconst(Q.of(p.items.length)), t]);
          ctx.env.set(p.rest, r);
          ctx.facts.push({ f: cmp('==', this.app('length', [r]), lsub(len, n)), why, bind: true });
        }
        break;
      }
      case 'prec':
        for (const [l, q] of p.fields) this.bindPat(q, latom(`${lkey(t)}.${l}`), ctx, at);
        break;
      case 'pcon': // which constructor matched is a condition of its own (not always true)
        ctx.facts.push({ f: cmp('==', this.app('tag', [t]), latom(`#${p.name}`)), why });
        p.args.forEach((q, i) => this.bindPat(q, this.app(`${p.name}#${i}`, [t]), ctx, at));
        break;
    }
    return t;
  }

  // ------------------------------------------------------------ formulas
  formula(e: Expr, ctx: Ctx, check: boolean): F {
    switch (e.k) {
      case 'bool':
        return e.v ? TRUE : FALSE;
      case 'bin': {
        const op = CMP[e.op];
        if (op) return cmp(op, this.term(e.l, ctx, check), this.term(e.r, ctx, check));
        if (e.op === '&&' || e.op === '||' || e.op === 'implies') {
          const l = this.formula(e.l, ctx, check);
          const assume = e.op === '||' ? not(l) : l;
          const r = this.formula(
            e.r,
            { env: ctx.env, facts: [...ctx.facts, { f: assume, why: `'${e.op}' on line ${e.at.line}` }] },
            check
          );
          return e.op === '&&' ? and(l, r) : e.op === '||' ? or(l, r) : or(not(l), r);
        }
        break;
      }
      case 'app':
        if (e.fn.k === 'var' && e.fn.name === 'not' && !ctx.env.has('not')) return not(this.formula(e.arg, ctx, check));
        {
          let f: Expr = e;
          const args: Expr[] = [];
          while (f.k === 'app') {
            args.unshift(f.arg);
            f = f.fn;
          }
          const inl = f.k === 'var' && !ctx.env.has(f.name) ? this.inline.get(f.name) : undefined;
          if (inl && args.length === inl.params.length && this.depth < 4) {
            // a small predicate: use its definition
            const ts = args.map(a => this.term(a, ctx, check));
            this.depth++;
            try {
              return this.formula(inl.body, { env: new Map(inl.params.map((p, i) => [p, ts[i]])), facts: [] }, false);
            } finally {
              this.depth--;
            }
          }
        }
        break;
      case 'if': {
        const c = this.formula(e.c, ctx, check);
        return and(or(not(c), this.formula(e.t, ctx, check)), or(c, this.formula(e.e, ctx, check)));
      }
    }
    const t = this.term(e, ctx, check);
    const a = asAtom(t);
    return a === 'true' ? TRUE : a === 'false' ? FALSE : { k: 'prop', key: lkey(t) };
  }
}

// ---------------------------------------------------------------- AST helpers
/** A pattern whose match condition the facts capture exactly (no constructors). */
/** A copy of an expression made only of names, numbers, operators, calls and fields (stated facts dropped), or undefined. */
function plainFormula(e: Expr): Expr | undefined {
  const go = (x: Expr): Expr | undefined => {
    switch (x.k) {
      case 'var':
      case 'num':
        return { ...x };
      case 'ann':
        return go(x.e);
      case 'trace':
        return go(x.e);
      case 'neg': {
        const y = go(x.e);
        return y && { ...x, e: y };
      }
      case 'field': {
        const y = go(x.obj);
        return y && { ...x, obj: y };
      }
      case 'bin': {
        const l = go(x.l),
          r = go(x.r);
        return l && r && { ...x, l, r };
      }
      case 'app': {
        const f = go(x.fn),
          a = go(x.arg);
        return f && a && { ...x, fn: f, arg: a };
      }
      default:
        return undefined;
    }
  };
  return go(e);
}
/** The number of nodes in an expression (how long a fact reads). */
function size(e: Expr): number {
  let n = 0;
  const go = (x: any): void => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(go);
    if (typeof x.k === 'string') n++;
    for (const [k, v] of Object.entries(x)) if (k !== 'at') go(v);
  };
  go(e);
  return n;
}
/** how many times a name is used in an expression */
function countUses(e: Expr, name: string): number {
  let n = 0;
  const go = (x: any): void => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(go);
    if (x.k === 'var' && x.name === name) n++;
    for (const [k, v] of Object.entries(x)) if (k !== 'at') go(v);
  };
  go(e);
  return n;
}
/** the names a pattern binds to parts of the value (strictly smaller than it) */
function partsOf(p: Pat): string[] {
  if (p.k === 'plist')
    return [...(p.rest ? [p.rest] : []), ...p.items.flatMap(q => (q.k === 'pvar' ? [q.name] : partsOf(q)))];
  if (p.k === 'pcon') return p.args.flatMap(q => (q.k === 'pvar' ? [q.name] : partsOf(q)));
  if (p.k === 'prec') return p.fields.flatMap(([, q]) => (q.k === 'pvar' ? [q.name] : partsOf(q)));
  return [];
}
/** The names that are parts of a parameter, by its index: bound by the parameter's own pattern, or by a match on
 *  the parameter (or on a part of it, and so on). */
function smallerParts(it: Extract<Item, { k: 'def' }>): Map<string, number> {
  const out = new Map<string, number>(),
    whole = new Map<string, number>();
  it.params.forEach((p, i) => {
    if (p.k === 'pvar') whole.set(p.name, i);
    else for (const n of partsOf(p)) out.set(n, i);
  });
  const go = (x: any): void => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(go);
    if (x.k === 'match' && x.scrut.k === 'var') {
      const i = whole.get(x.scrut.name) ?? out.get(x.scrut.name);
      if (i !== undefined) for (const arm of x.arms) for (const n of partsOf(arm.pat)) out.set(n, i);
    }
    for (const [k, v] of Object.entries(x)) if (k !== 'at') go(v);
  };
  go(it.body);
  return out;
}
/** Whether a name is used in an expression (a function that calls itself). */
function mentions(e: Expr, name: string): boolean {
  const go = (x: any): boolean =>
    !!x &&
    typeof x === 'object' &&
    (Array.isArray(x)
      ? x.some(go)
      : (x.k === 'var' && x.name === name) || Object.entries(x).some(([k, v]) => k !== 'at' && go(v)));
  return go(e);
}
/** The variable names an expression uses. */
function freeVars(e: Expr): Set<string> {
  const out = new Set<string>();
  const go = (x: any): void => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(go);
    if (x.k === 'var') out.add(x.name);
    for (const [k, v] of Object.entries(x)) if (k !== 'at') go(v);
  };
  go(e);
  return out;
}
function exactPat(p: Pat): boolean {
  switch (p.k) {
    case 'pcon':
      return p.args.every(exactPat);
    case 'plist':
      return p.items.every(exactPat);
    case 'prec':
      return p.fields.every(([, q]) => exactPat(q));
    default:
      return true;
  }
}
const rep = (_: string, v: unknown) => (typeof v === 'bigint' ? String(v) : v instanceof Map ? [...v] : v);

function replace(e: Expr, by: Expr): void {
  for (const k of Object.keys(e)) delete (e as any)[k];
  Object.assign(e, by);
}
const letIn = (name: string, value: Expr, body: Expr): Expr => ({
  k: 'let',
  pat: { k: 'pvar', name, at: value.at },
  value,
  body,
  at: value.at
});
const seq = (a: Expr, b: Expr): Expr => ({ k: 'let', pat: { k: 'pwild', at: a.at }, value: a, body: b, at: a.at });
const requireCall = (cond: Expr, msg: string, at: Pos): Expr => ({
  k: 'app',
  fn: { k: 'app', fn: { k: 'var', name: 'require', at }, arg: cond, at },
  arg: { k: 'str', v: msg, at },
  at
});

/** Replace free variables by expressions (predicates are small: no shadowing to worry about but lambdas). */
export function substitute(e: Expr, m: Map<string, Expr>): Expr {
  const go = (x: any, bound: Set<string>): any => {
    if (!x || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map(y => go(y, bound));
    if (x.k === 'var' && m.has(x.name) && !bound.has(x.name)) return m.get(x.name);
    if (x.k === 'lam') {
      const b = new Set(bound);
      for (const p of x.params) if (p.k === 'pvar') b.add(p.name);
      return { ...x, body: go(x.body, b) };
    }
    const out: any = {};
    for (const [k, v] of Object.entries(x)) out[k] = k === 'at' ? v : go(v, bound);
    return out;
  };
  return go(e, new Set());
}

const BIN_PREC: Record<string, number> = {
  implies: 2,
  '||': 3,
  '&&': 4,
  '==': 5,
  '!=': 5,
  '<': 5,
  '>': 5,
  '<=': 5,
  '>=': 5,
  '++': 6,
  '+': 7,
  '-': 7,
  '*': 8,
  '/': 8,
  '%': 8,
  '^': 10
};

/** Print an expression the way it is written (for messages about predicates). */
export function showExpr(e: Expr, prec = 0): string {
  const paren = (s: string, p: number) => (p < prec ? `(${s})` : s);
  switch (e.k) {
    case 'num':
      return String(e.v);
    case 'str':
      return JSON.stringify(e.v);
    case 'bool':
      return String(e.v);
    case 'unit':
      return '()';
    case 'var':
      return indexText.get(e.name) ?? e.name;
    case 'con':
      return e.name;
    case 'field':
      return `${showExpr(e.obj, 10)}.${e.label}`;
    case 'neg':
      return `-${showExpr(e.e, 10)}`;
    case 'app': {
      // nth xs i and slice a b xs read as written: xs[i], xs[a..b]
      const f = e.fn;
      if (f.k === 'app' && f.fn.k === 'var' && ['nth', 'vat', 'charAt'].includes(f.fn.name))
        return `${showExpr(f.arg, 11)}[${showExpr(e.arg)}]`;
      if (
        f.k === 'app' &&
        f.fn.k === 'app' &&
        f.fn.fn.k === 'var' &&
        ['slice', 'vslice', 'substring'].includes(f.fn.fn.name)
      )
        return `${showExpr(e.arg, 11)}[${showExpr(f.fn.arg)}..${showExpr(f.arg)}]`;
      return paren(`${showExpr(e.fn, 9)} ${showExpr(e.arg, 10)}`, 9);
    }
    case 'bin': {
      const p = BIN_PREC[e.op] ?? 5;
      return paren(`${showExpr(e.l, p)} ${e.op} ${showExpr(e.r, p + 1)}`, p);
    }
    case 'list':
      return `[${[...e.items.map(i => showExpr(i)), ...(e.rest ? [`..${showExpr(e.rest)}`] : [])].join(', ')}]`;
    case 'lam':
      if (e.acc) return '.' + e.acc;
      if (e.params.length === 1 && e.params[0].k === 'pvar' && e.params[0].name === 'it')
        // a row expression: (it > 100), (.mass > 1)
        return `(${showExpr(e.body).replace(/\bit\.(?=[a-z_])/g, '.')})`;
      if (e.params.length === 1 && e.params[0].k === 'pwild' && e.params[0].unit)
        return paren(`\\-> ${showExpr(e.body)}`, 1);
      return paren(
        `\\${e.params.map(q => (q.k === 'pvar' ? q.name : q.k === 'pwild' ? '_' : '…')).join(' ')} -> ${showExpr(e.body)}`,
        1
      );
    default:
      return '…';
  }
}
