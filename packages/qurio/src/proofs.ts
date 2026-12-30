// Proofs you write: equations shown step by step, each step checked.
//
//   proof sumOfAppend (xs ys : List Num) : sum (append xs ys) == sum xs + sum ys
//     | [] ->
//         sum (append [] ys)
//         == sum ys
//         == sum [] + sum ys
//     | [x, ..rest] ->
//         sum (append [x, ..rest] ys)
//         == sum [x, ..append rest ys]
//         == x + sum (append rest ys)
//         == x + (sum rest + sum ys)
//         == sum [x, ..rest] + sum ys
//
// The statement is a type that speaks of the parameters' values (for every xs and ys, this equation), and the
// proof is a program by cases of xs whose recursive use is the induction: the Curry-Howard reading of a proof,
// as in Agda, Lean or Idris, written as equations a reader can follow.
//
// Each step must follow from the one before by ONE of: unfolding a definition (a case of a function written
// with match, the library's sum, length, append, map, reverse, or a function without cases), the induction
// hypothesis (the statement for the smaller value: rest, or a part of the same type), a proof above, or
// arithmetic (sums and products of numbers and terms, exactly). A step may also be read backwards (folding a
// definition), and a step may use one of these on each side. More than that needs a step in between: the
// point is that every step can be checked, by the compiler and by a reader.

import type { Expr, Item, Pat, Pos } from './syntax.js';
import { QurioError, parseItem } from './syntax.js';
import { showExpr } from './verify.js';
import { Q } from './solver.js';

type Proof = Extract<Item, { k: 'proof' }>;
type Def = Extract<Item, { k: 'def' }>;
interface Rule {
  lhs: Expr;
  rhs: Expr;
  vars: Set<string>;
  why: (b: Map<string, Expr>) => string;
}
export interface ProofEnv {
  /** the definitions in scope, by name (the notebook's own) */
  defs: Map<string, Def>;
  /** proofs already checked */
  proved: Map<string, Proof>;
}

// the library functions a proof may unfold, written as the equations they are
const LIBRARY = `sum xs := match xs with | [] -> 0 | [x, ..rest] -> x + sum rest
length xs := match xs with | [] -> 0 | [x, ..rest] -> 1 + length rest
append xs ys := match xs with | [] -> ys | [x, ..rest] -> [x, ..append rest ys]
map f xs := match xs with | [] -> [] | [x, ..rest] -> [f x, ..map f rest]
reverse xs := match xs with | [] -> [] | [x, ..rest] -> append (reverse rest) [x]`;
let library: Def[] | undefined;
const libraryDefs = () => (library ??= LIBRARY.split('\n').map(l => parseItem(l) as Def));

const at0: Pos = { line: 0, col: 0 };
const v = (name: string): Expr => ({ k: 'var', name, at: at0 });

// ---------------------------------------------------------------- terms
/** light normal form: no annotations or groups; [a, ..[b, ..r]] is [a, b, ..r]; x |> f is f x */
function simp(e: Expr): Expr {
  switch (e.k) {
    case 'ann':
    case 'trace':
      return simp(e.e);
    case 'app': {
      const fn = simp(e.fn),
        arg = simp(e.arg);
      // (\x -> body) a is body with a for x (the step a reader makes without writing it)
      if (fn.k === 'lam' && fn.params[0]?.k === 'pvar') {
        const body = subst(fn.body, new Map([[(fn.params[0] as { name: string }).name, arg]]));
        return simp(fn.params.length > 1 ? { ...fn, params: fn.params.slice(1), body } : body);
      }
      return { ...e, fn, arg };
    }
    case 'bin':
      if (e.op === '|>') return { k: 'app', fn: simp(e.r), arg: simp(e.l), at: e.at };
      return { ...e, l: simp(e.l), r: simp(e.r) };
    case 'neg':
      return { ...e, e: simp(e.e) };
    case 'if':
      return { ...e, c: simp(e.c), t: simp(e.t), e: simp(e.e) };
    case 'list': {
      let items = e.items.map(simp),
        rest = e.rest && simp(e.rest);
      while (rest && rest.k === 'list') {
        items = [...items, ...rest.items];
        rest = rest.rest;
      }
      if (rest && !items.length) return rest;
      return rest ? { k: 'list', items, rest, at: e.at } : { k: 'list', items, at: e.at };
    }
    default:
      return e;
  }
}
const spine = (e: Expr): [Expr, Expr[]] => {
  const args: Expr[] = [];
  while (e.k === 'app') {
    args.unshift(e.arg);
    e = e.fn;
  }
  return [e, args];
};

// a sum of monomials, each a product of atoms (non-arithmetic terms, by key) with an exact coefficient
type Poly = Map<string, Q>;
const ONE_KEY = '1';
function poly(e: Expr): Poly {
  e = simp(e);
  const add = (a: Poly, b: Poly, s = 1): Poly => {
    const r = new Map(a);
    for (const [m, c] of b) {
      const n = (r.get(m) ?? Q.of(0)).add(s < 0 ? c.neg() : c);
      if (n.isZero()) r.delete(m);
      else r.set(m, n);
    }
    return r;
  };
  const mul = (a: Poly, b: Poly): Poly => {
    let r: Poly = new Map();
    for (const [ma, ca] of a)
      for (const [mb, cb] of b) {
        const m =
          [...ma.split('·'), ...mb.split('·')]
            .filter(x => x !== ONE_KEY)
            .sort()
            .join('·') || ONE_KEY;
        r = add(r, new Map([[m, ca.mul(cb)]]));
      }
    return r;
  };
  if (e.k === 'num') return e.v === 0 ? new Map() : new Map([[ONE_KEY, Q.of(e.v)]]);
  if (e.k === 'neg') return add(new Map(), poly(e.e), -1);
  if (e.k === 'bin') {
    if (e.op === '+') return add(poly(e.l), poly(e.r));
    if (e.op === '-') return add(poly(e.l), poly(e.r), -1);
    if (e.op === '*') return mul(poly(e.l), poly(e.r));
    if (e.op === '/') {
      const d = poly(e.r);
      if (d.size === 1 && d.has(ONE_KEY)) return mul(poly(e.l), new Map([[ONE_KEY, Q.of(1).div(d.get(ONE_KEY)!)]]));
    }
    if (e.op === '^' && e.r.k === 'num' && Number.isInteger(e.r.v) && e.r.v >= 0 && e.r.v <= 8) {
      let r: Poly = new Map([[ONE_KEY, Q.of(1)]]);
      for (let i = 0; i < e.r.v; i++) r = mul(r, poly(e.l));
      return r;
    }
  }
  return new Map([[atomKey(e), Q.of(1)]]);
}
function atomKey(e: Expr): string {
  switch (e.k) {
    case 'var':
    case 'con':
      return e.name;
    case 'str':
      return JSON.stringify(e.v);
    case 'bool':
      return String(e.v);
    case 'app': {
      const [h, args] = spine(e);
      return `(${atomKey(h)} ${args.map(canon).join(' ')})`;
    }
    case 'list':
      return `[${e.items.map(canon).join(', ')}${e.rest ? ` | ${canon(e.rest)}` : ''}]`;
    case 'bin':
      return `(${canon(e.l)} ${e.op} ${canon(e.r)})`;
    case 'if':
      return `(if ${canon(e.c)} ${canon(e.t)} ${canon(e.e)})`;
    case 'field':
      return `${canon(e.obj)}.${e.label}`;
    default:
      return JSON.stringify(e, (k, x) => (k === 'at' ? undefined : x));
  }
}
/** the key of a term: equal keys, equal by arithmetic */
export function canon(e: Expr): string {
  const p = poly(e);
  if (!p.size) return '0';
  return [...p]
    .map(([m, c]) => `${c}*${m}`)
    .sort()
    .join(' + ');
}

// ---------------------------------------------------------------- rules
function patExpr(p: Pat, fresh: () => string): Expr {
  switch (p.k) {
    case 'pvar':
      return v(p.name);
    case 'pwild':
      return v(fresh());
    case 'plit':
      return typeof p.v === 'number'
        ? { k: 'num', v: p.v, at: p.at }
        : typeof p.v === 'string'
          ? { k: 'str', v: p.v, at: p.at }
          : { k: 'bool', v: p.v, at: p.at };
    case 'pcon':
      return p.args.reduce<Expr>((f, a) => ({ k: 'app', fn: f, arg: patExpr(a, fresh), at: p.at }), {
        k: 'con',
        name: p.name,
        at: p.at
      });
    case 'plist':
      return p.rest
        ? { k: 'list', items: p.items.map(q => patExpr(q, fresh)), rest: v(p.rest), at: p.at }
        : { k: 'list', items: p.items.map(q => patExpr(q, fresh)), at: p.at };
    case 'prec':
      return { k: 'rec', fields: p.fields.map(([l, q]) => [l, patExpr(q, fresh)] as [string, Expr]), at: p.at };
  }
}
function varsOf(e: Expr, out = new Set<string>()): Set<string> {
  if (e.k === 'var') out.add(e.name);
  for (const x of Object.values(e)) {
    if (Array.isArray(x)) x.forEach(y => y && typeof y === 'object' && 'k' in y && varsOf(y as Expr, out));
    else if (x && typeof x === 'object' && 'k' in x) varsOf(x as Expr, out);
  }
  return out;
}
/** the names an equation's left side binds: its pattern variables, never the function's own name */
const patternVars = (lhs: Expr, fn: string) => {
  const s = varsOf(lhs);
  s.delete(fn);
  return s;
};
const apply = (f: string, args: Expr[]): Expr =>
  args.reduce<Expr>((g, a) => ({ k: 'app', fn: g, arg: a, at: at0 }), v(f));

const PROOF_CSS =
  '<style>.qp{font-size:13px;line-height:1.35}.qp code{font-family:var(--jp-code-font-family,monospace);white-space:pre-wrap}.qp-head{margin-bottom:4px}.qp-case{margin:6px 0 2px;font-weight:600}.qp-step{padding-left:14px;margin:1px 0}.qp-why{display:block;padding-left:22px;color:var(--jp-ui-font-color2,#777);font-size:12px;font-style:italic}.qp-done{margin-top:6px;color:var(--jp-success-color1,#2e7d32);font-weight:600}</style>';
const wrap = (parts: string[]) => `${PROOF_CSS}<div class="qp">${parts.join('')}</div>`;
const showPat = (p: Pat): string => showExpr(patExpr(p, () => '_'));

/** can two patterns match the same value? */
function overlap(a: Pat, b: Pat): boolean {
  if (a.k === 'pvar' || a.k === 'pwild' || b.k === 'pvar' || b.k === 'pwild') return true;
  if (a.k === 'plit' && b.k === 'plit') return a.v === b.v;
  if (a.k === 'pcon' && b.k === 'pcon') return a.name === b.name && a.args.every((x, i) => overlap(x, b.args[i]));
  if (a.k === 'plist' && b.k === 'plist') {
    const n = Math.min(a.items.length, b.items.length);
    const lengthsMeet =
      a.rest && b.rest
        ? true
        : a.rest
          ? b.items.length >= a.items.length
          : b.rest
            ? a.items.length >= b.items.length
            : a.items.length === b.items.length;
    return lengthsMeet && a.items.slice(0, n).every((x, i) => overlap(x, b.items[i]));
  }
  if (a.k === 'prec' || b.k === 'prec') return true;
  return false;
}
/** the names a pattern binds to parts of the value (strictly smaller than it) */
function partsOf(p: Pat): string[] {
  if (p.k === 'plist')
    return [...(p.rest ? [p.rest] : []), ...p.items.flatMap(q => (q.k === 'pvar' ? [] : partsOf(q)))];
  if (p.k === 'pcon') return p.args.flatMap(q => (q.k === 'pvar' ? [q.name] : partsOf(q)));
  return [];
}
/** does every use of f in e call it on a part of the k-th argument (f … part …)? */
function callsOnParts(e: Expr, f: string, k: number, nargs: number, parts: Set<string>): boolean {
  if (e.k === 'app') {
    const [h, args] = spine(e);
    if (h.k === 'var' && h.name === f) {
      if (args.length !== nargs) return false;
      const a = args[k];
      return a.k === 'var' && parts.has(a.name) && args.every(x => callsOnParts(x, f, k, nargs, parts));
    }
  }
  if (e.k === 'var') return e.name !== f;
  for (const x of Object.values(e)) {
    if (Array.isArray(x)) {
      if (!x.every(y => !(y && typeof y === 'object' && 'k' in y) || callsOnParts(y as Expr, f, k, nargs, parts)))
        return false;
    } else if (x && typeof x === 'object' && 'k' in x && !callsOnParts(x as Expr, f, k, nargs, parts)) return false;
  }
  return true;
}
const mentions = (e: Expr, f: string): boolean => varsOf(e).has(f);

/** why a definition gives a proof fewer equations than it has cases, or none */
function limits(d: Def): string | undefined {
  const b = d.body;
  if (b.k === 'match' && b.scrut.k === 'var' && b.arms.every(a => !a.guard)) {
    const k = d.params.findIndex(p => p.k === 'pvar' && p.name === (b.scrut as { name: string }).name);
    if (k >= 0) {
      if (!b.arms.every(a => callsOnParts(a.body, d.name, k, d.params.length, new Set(partsOf(a.pat)))))
        return `${d.name} is not unfolded in proofs: it calls itself on something other than a part of what it matches, so nothing shows that it finishes (and an equation like f x = f x + 1 would prove anything)`;
      const later = b.arms.filter((a, i) => b.arms.slice(0, i).some(e => overlap(e.pat, a.pat)));
      if (later.length)
        return `the case ${later.map(a => showPat(a.pat)).join(', ')} of ${d.name} is not an equation a proof can use: it overlaps an earlier case, so it holds only where that one does not match`;
      return undefined;
    }
  }
  if (b.k === 'match' && b.arms.some(a => a.guard))
    return `${d.name} is not unfolded in proofs: its cases have conditions (if …), which a step cannot check`;
  if (d.params.length && mentions(b, d.name))
    return `${d.name} is not unfolded in proofs: it calls itself without matching on a parameter, so nothing shows that it finishes`;
  return undefined;
}

/** The equations of a definition: one per case of a match on a parameter, or the whole body. Only equations
 *  that are true as equations: a case that overlaps an earlier one (it applies only where those did not) is
 *  left out, and so is a definition that might not finish (recursion other than on a part of the matched
 *  parameter), since f x = f x + 1 would prove 0 == 1. */
function defRules(d: Def): Rule[] {
  let n = 0;
  const fresh = () => `_${++n}`;
  const params = d.params.map(p => patExpr(p, fresh));
  const why = () => `the definition of ${d.name}`;
  const b = d.body;
  if (b.k === 'match' && b.scrut.k === 'var' && b.arms.every(a => !a.guard)) {
    const k = params.findIndex(p => p.k === 'var' && p.name === (b.scrut as { name: string }).name);
    if (k >= 0) {
      const ok = b.arms.every(a => callsOnParts(a.body, d.name, k, d.params.length, new Set(partsOf(a.pat))));
      if (!ok) return [];
      return b.arms
        .filter((a, i) => !b.arms.slice(0, i).some(e => overlap(e.pat, a.pat)))
        .map(a => {
          const args = params.map((p, i) => (i === k ? patExpr(a.pat, fresh) : p));
          const lhs = apply(d.name, args);
          return { lhs, rhs: a.body, vars: patternVars(lhs, d.name), why };
        });
    }
  }
  if (!d.params.length || mentions(b, d.name)) return [];
  const lhs = apply(d.name, params);
  return [{ lhs, rhs: b, vars: patternVars(lhs, d.name), why }];
}

function match(p: Expr, t: Expr, vars: Set<string>, b: Map<string, Expr>): boolean {
  p = simp(p);
  t = simp(t);
  if (p.k === 'var' && vars.has(p.name)) {
    const old = b.get(p.name);
    if (old) return canon(old) === canon(t);
    b.set(p.name, t);
    return true;
  }
  switch (p.k) {
    case 'var':
      return t.k === 'var' && t.name === p.name;
    case 'con':
      return t.k === 'con' && t.name === p.name;
    case 'num':
    case 'str':
    case 'bool':
      return canon(p) === canon(t);
    case 'app': {
      const [ph, pa] = spine(p),
        [th, ta] = spine(t);
      return pa.length === ta.length && match(ph, th, vars, b) && pa.every((x, i) => match(x, ta[i], vars, b));
    }
    case 'list': {
      if (t.k !== 'list') {
        // [] or [..r] patterns against a list variable: only [..r]
        return !p.items.length && !!p.rest && match(p.rest, t, vars, b);
      }
      if (t.items.length < p.items.length) return false;
      if (!p.rest && (t.rest || t.items.length !== p.items.length)) return false;
      if (!p.items.every((x, i) => match(x, t.items[i], vars, b))) return false;
      if (!p.rest) return true;
      const left = t.items.slice(p.items.length);
      const restTerm: Expr = left.length
        ? t.rest
          ? { k: 'list', items: left, rest: t.rest, at: t.at }
          : { k: 'list', items: left, at: t.at }
        : (t.rest ?? { k: 'list', items: [], at: t.at });
      return match(p.rest, restTerm, vars, b);
    }
    case 'bin':
      return t.k === 'bin' && t.op === p.op && match(p.l, t.l, vars, b) && match(p.r, t.r, vars, b);
    case 'neg':
      return t.k === 'neg' && match(p.e, t.e, vars, b);
    default:
      return canon(p) === canon(t);
  }
}
function subst(e: Expr, b: Map<string, Expr>): Expr {
  if (e.k === 'var') return b.get(e.name) ?? e;
  if (e.k === 'lam') {
    const inner = new Map(b);
    e.params.forEach(p => p.k === 'pvar' && inner.delete(p.name));
    return { ...e, body: subst(e.body, inner) };
  }
  const out: any = Array.isArray(e) ? [] : {};
  for (const [k, x] of Object.entries(e)) {
    if (k === 'at') {
      out[k] = x;
      continue;
    }
    if (Array.isArray(x)) out[k] = x.map(y => (y && typeof y === 'object' && 'k' in y ? subst(y as Expr, b) : y));
    else if (x && typeof x === 'object' && 'k' in x) out[k] = subst(x as Expr, b);
    else out[k] = x;
  }
  return out as Expr;
}

/** every term one rule away from t (at the top or inside), with the reason */
function rewrites(t: Expr, rules: Rule[]): { term: Expr; why: string }[] {
  t = simp(t);
  const out: { term: Expr; why: string }[] = [];
  for (const r of rules) {
    if (r.lhs.k === 'var' && r.vars.has(r.lhs.name)) continue; // x == append x []: only read the other way
    const b = new Map<string, Expr>();
    if (match(r.lhs, t, r.vars, b)) out.push({ term: simp(subst(r.rhs, b)), why: r.why(b) });
  }
  const inside = (rebuild: (x: Expr) => Expr, child: Expr) => {
    for (const w of rewrites(child, rules)) out.push({ term: simp(rebuild(w.term)), why: w.why });
  };
  switch (t.k) {
    case 'app':
      inside(x => ({ ...t, fn: x }), t.fn);
      inside(x => ({ ...t, arg: x }), t.arg);
      break;
    case 'bin':
      inside(x => ({ ...t, l: x }), t.l);
      inside(x => ({ ...t, r: x }), t.r);
      break;
    case 'neg':
      inside(x => ({ ...t, e: x }), t.e);
      break;
    case 'list':
      t.items.forEach((it, i) => inside(x => ({ ...t, items: t.items.map((y, j) => (j === i ? x : y)) }), it));
      if (t.rest) inside(x => ({ ...t, rest: x }), t.rest);
      break;
    case 'if':
      inside(x => ({ ...t, c: x }), t.c);
      inside(x => ({ ...t, t: x }), t.t);
      inside(x => ({ ...t, e: x }), t.e);
      break;
  }
  return out;
}

/** why b follows from a, or undefined */
function step(a: Expr, b: Expr, rules: Rule[]): string | undefined {
  const ka = canon(a),
    kb = canon(b);
  if (ka === kb) return 'arithmetic';
  const ra = rewrites(a, rules);
  for (const r of ra) if (canon(r.term) === kb) return r.why;
  const rb = rewrites(b, rules);
  for (const r of rb) if (canon(r.term) === ka) return r.why;
  const seen = new Map(ra.map(r => [canon(r.term), r.why]));
  for (const r of rb) {
    const w = seen.get(canon(r.term));
    if (w) return w === r.why ? w : `${w}; ${r.why}`;
  }
  return undefined;
}

/** Check a proof. Returns the lines to show; throws a QurioError at the step that does not follow. */
export function checkProof(it: Proof, env: ProofEnv): { text: string; html: string } {
  const defs = [...libraryDefs().filter(d => !env.defs.has(d.name)), ...env.defs.values()];
  const base: Rule[] = defs.flatMap(defRules);
  for (const p of env.proved.values()) {
    const vars = new Set(p.params.map(q => q.name));
    const why = (b: Map<string, Expr>) => `${p.name} (${showExpr(subst(p.lhs, b))} == ${showExpr(subst(p.rhs, b))})`;
    base.push({ lhs: p.lhs, rhs: p.rhs, vars, why }, { lhs: p.rhs, rhs: p.lhs, vars, why });
  }
  const lines: string[] = [];
  // the same, as HTML: each step on its line, its reason under it (narrow screens wrap nothing mid-step)
  const esc = (t: string) => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  const html: string[] = [];
  const chainCheck = (chain: Expr[], rules: Rule[], label: string) => {
    for (let i = 1; i < chain.length; i++) {
      const why = step(chain[i - 1], chain[i], rules);
      if (!why) {
        const stuck = [...varsOf(chain[i - 1])].filter(
          n =>
            it.params.some(p => p.name === n) && it.params.find(p => p.name === n)?.name !== (it as { on?: string }).on
        );
        const named = new Set([...varsOf(chain[i - 1]), ...varsOf(chain[i])]);
        const limit = defs
          .filter(d => named.has(d.name))
          .map(limits)
          .find(Boolean);
        const hint = limit
          ? ` Note: ${limit}.`
          : !it.cases && stuck.length && defs.some(d => named.has(d.name) && d.body.k === 'match')
            ? ` A definition by cases cannot unfold on ${stuck[0]} itself, only on its forms (such as [] and [x, ..rest]): prove it by cases of ${stuck[0]} (| [] -> … | [x, ..rest] -> …), which is an induction.`
            : '';
        throw new QurioError(
          `proof '${it.name}'${label}: ${showExpr(chain[i - 1])} == ${showExpr(chain[i])} does not follow. One step may unfold a definition, use ${it.cases ? 'the induction hypothesis, ' : ''}a proof above, or do arithmetic; this needs more, so add a step in between.${hint}`,
          chain[i].at?.line ? chain[i].at : it.at,
          'ProofError'
        );
      }
      const t = `      == ${showExpr(chain[i])}`,
        w = `-- ${why}`;
      lines.push(t.length + w.length < 64 ? `${t}   ${w}` : `${t}\n           ${w}`); // the reason as a comment: the output reads as qurio
      html.push(
        `<div class="qp-step"><code>== ${esc(showExpr(chain[i]))}</code><span class="qp-why">${esc(why)}</span></div>`
      );
    }
  };
  const ends = (first: Expr, steps: Expr[], last: Expr): Expr[] => {
    const chain = [...steps];
    if (!chain.length || canon(chain[0]) !== canon(first)) chain.unshift(first);
    if (canon(chain[chain.length - 1]) !== canon(last)) chain.push(last);
    return chain;
  };
  if (!it.cases) {
    lines.push(`proof ${it.name}: ${showExpr(it.lhs)} == ${showExpr(it.rhs)}`);
    html.push(
      `<div class="qp-head">proof <b>${esc(it.name)}</b>: <code>${esc(showExpr(it.lhs))} == ${esc(showExpr(it.rhs))}</code></div>`
    );
    const chain = ends(it.lhs, it.steps ?? [], it.rhs);
    lines.push(`      ${showExpr(chain[0])}`);
    html.push(`<div class="qp-step"><code>${esc(showExpr(chain[0]))}</code></div>`);
    chainCheck(chain, base, '');
    lines.push('    proved');
    html.push('<div class="qp-done">✓ proved</div>');
    return { text: lines.join('\n') + '\n', html: wrap(html) };
  }
  const on = (it as { on?: string }).on!;
  lines.push(`proof ${it.name}: ${showExpr(it.lhs)} == ${showExpr(it.rhs)}, by induction on ${on}`);
  html.push(
    `<div class="qp-head">proof <b>${esc(it.name)}</b>: <code>${esc(showExpr(it.lhs))} == ${esc(showExpr(it.rhs))}</code>, by induction on <code>${esc(on)}</code></div>`
  );
  for (const c of it.cases) {
    let n = 0;
    const pe = patExpr(c.pat, () => `_${++n}`);
    const here = new Map([[on, pe]]);
    // the induction hypothesis: the statement for each smaller value the case names (rest, or a part of the
    // same type), for any values of the other parameters
    const smaller =
      c.pat.k === 'plist'
        ? c.pat.rest
          ? [c.pat.rest]
          : []
        : c.pat.k === 'pcon'
          ? c.pat.args.filter(a => a.k === 'pvar').map(a => (a as { name: string }).name)
          : [];
    const others = new Set(it.params.map(p => p.name).filter(n => n !== on));
    const ih: Rule[] = smaller.flatMap(s => {
      const at = new Map([[on, v(s)]]);
      const l = subst(it.lhs, at),
        r = subst(it.rhs, at);
      const why = (b: Map<string, Expr>) =>
        `the induction hypothesis (${showExpr(subst(l, b))} == ${showExpr(subst(r, b))})`;
      return [
        { lhs: l, rhs: r, vars: others, why },
        { lhs: r, rhs: l, vars: others, why }
      ];
    });
    lines.push(`  case ${showPat(c.pat)}`);
    html.push(`<div class="qp-case">case <code>${esc(showPat(c.pat))}</code></div>`);
    const chain = ends(subst(it.lhs, here), c.steps, subst(it.rhs, here));
    lines.push(`      ${showExpr(chain[0])}`);
    html.push(`<div class="qp-step"><code>${esc(showExpr(chain[0]))}</code></div>`);
    chainCheck(chain, [...base, ...ih], `, case ${showPat(c.pat)}`);
  }
  lines.push(`    proved, for every ${on}`);
  html.push(`<div class="qp-done">✓ proved, for every <code>${esc(on)}</code></div>`);
  return { text: lines.join('\n') + '\n', html: wrap(html) };
}
