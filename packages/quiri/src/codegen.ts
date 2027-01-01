// JavaScript generation. Values are native JS: numbers, strings, booleans, arrays (List), plain
// objects (records), undefined (Unit), functions (curried). Variants are {$: "Ctor", _0, _1, ...} (fields in the object itself: one allocation).
// An item compiles to a function body over ($env, $rt): the names it uses from earlier items are
// destructured once from $env (so later redefinitions do not change it), then its value returned.
import { AD_OPS } from './ad.js';
import type { Expr, Item, Pat } from './syntax.js';
import { freeVars, occurrences, origin, original, patNames, substitute } from './inline.js';
import { exprTypes } from './check.js';
import { prune } from './types.js';

const RESERVED = new Set(
  (
    'break case catch class const continue debugger default delete do else enum export extends false finally for ' +
    'function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static ' +
    'implements interface package private protected public await arguments eval undefined NaN Infinity'
  ).split(' ')
);

export const jsName = (n: string) => {
  const s = n.replace(/'/g, '$q').replace(/\./g, '$$').replace(/@/g, '$at$');
  return RESERVED.has(s) ? s + '$' : s;
}; // stats.mean -> stats$mean
const key = (l: string) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(l) ? l : JSON.stringify(l));
const prop = (o: string, l: string) =>
  /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(l) ? `${o}.${l}` : `${o}[${JSON.stringify(l)}]`;

export interface GenEnv {
  gpu?: Spec;
  /** source maps: a position comment (\/*@line:col*\/) before each call, name and operator (sourcemap.ts) */
  marks?: boolean;
  /** how many fields a constructor takes (Some: 1), so a full application is built in place */
  ctorArity?: (name: string) => number | undefined;
  /** how many parameters a global definition takes when it has an uncurried form (.u), outside built apps */
  arity?: (name: string) => number | undefined;
  /** is this global name the built-in (not defined again by the user)? */
  builtin?: (name: string) => boolean;
  effOf?: (op: string) => string | undefined;
  valueOp?: (name: string) => string | undefined;
  /** %why: record the first value of each of these expressions, by its number, through $tr (why.ts) */
  trace?: Map<Expr, number>;
  /** a whole program that no derivative or sampler reaches (a built app): numbers are plain JS numbers there */
  spec?: Spec;
  /** while a debugger is attached: record each function entered and each line reached (with the locals) through
   *  $rt.st, for the debugger's replay (recorded tracing). The cell the code is in. Optimisations that would hide
   *  a function's body (fused pipelines, tail loops, uncurried forms) are off then. */
  steps?: { cell: string };
  /** a built program: the name (in the environment) of a copy of a definition made for one type of its class
   *  variable, compiling it when first asked (session.ts) */
  specCopy?: (name: string, head: string, classes: string[]) => string | undefined;
  /** compiling such a copy: methods of these classes found at run time go straight to this type's instance */
  instFor?: { head: string; classes: string[] };
  /** recorded tracing: an expression's text, for the steps the debugger shows (the session's verify.showExpr) */
  showExpr?: (e: Expr) => string;
}

/** What a built app's code generator knows of the whole program (session.ts). */
export interface Spec {
  /** an expression's kind, from its type: a number, a vector of numbers, text or a truth value */
  kind(e: Expr): 'num' | 'vec' | 'prim' | undefined;
  /** how many parameters a definition of the program takes, if it was compiled with an uncurried form (.u) */
  arity(name: string): number | undefined;
  /** a definition that may be put where it is called: its parameters and body (none of the names it uses changed after it) */
  inline(name: string): { params: string[]; body: Expr } | undefined;
  /** a call that has no effects (its function's type says so) */
  pureCall(e: Expr): boolean;
}

/** builtins with no effects whose vector results fusion takes as they are */
const PURE_VEC = new Set([
  'mulSparse',
  'linalg.mulSparse',
  'mulVec',
  'linalg.mulVec',
  'matchSize',
  'linalg.matchSize',
  'vec'
]);

/** core math on one number: Math's own function, when the argument is a plain number */
const MATH1: Record<string, string> = {
  sqrt: 'sqrt',
  abs: 'abs',
  floor: 'floor',
  ceil: 'ceil',
  round: 'round',
  log: 'log',
  exp: 'exp',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  atan: 'atan',
  asin: 'asin',
  acos: 'acos',
  sinh: 'sinh',
  cosh: 'cosh',
  tanh: 'tanh',
  log10: 'log10'
};
const VZIP = new Set(['vzip', 'linalg.vzip']),
  VMAP = new Set(['vmap', 'linalg.vmap']);
const VZIP3 = new Set(['vzip3', 'linalg.vzip3']),
  VZIP4 = new Set(['vzip4', 'linalg.vzip4']);

class Ctx {
  effOf: (op: string) => string | undefined;
  valueOp: (name: string) => string | undefined;
  trace?: Map<Expr, number>;
  marks?: boolean;
  spec?: Spec;
  /** kinds and definitions for gpuPlan, in a notebook too */
  gpu?: Spec;
  /** kinds of the names that checks added after type checking bind ($d1 = mm): verify.ts makes them */
  madeKinds = new Map<string, 'num' | 'vec' | 'prim'>();
  /** an expression's kind: from its type, or, for code that checks added after type checking, from its parts */
  kind(e: Expr): 'num' | 'vec' | 'prim' | undefined {
    const k = this.spec?.kind(original(e));
    if (k || !this.spec) return k;
    if (e.k === 'num') return e.imag ? undefined : 'num';
    if (e.k === 'var' && e.name.startsWith('$')) return this.madeKinds.get(e.name);
    if (
      e.k === 'bin' &&
      AD_OPS[e.op] &&
      !['<', '<=', '>', '>='].includes(e.op) &&
      this.kind(e.l) === 'num' &&
      this.kind(e.r) === 'num'
    )
      return 'num';
    if (
      e.k === 'app' &&
      e.fn.k === 'var' &&
      (e.fn.name === 'length' || e.fn.name === 'lists.length') &&
      !this.local(e.fn.name)
    )
      return 'num';
    return undefined;
  }
  /** how deep definitions are being put where they are called (fuse): a limit, for ones that call themselves */
  inlining = 0;
  /** a fold's state, while its step is written into the loop, and the list fields of it that nothing else holds:
   *  appending to one of those adds to the list itself (emitPipe, linearFields) */
  linear?: { name: string; fields: Set<string> };
  /** vector expressions that fusion took as they are: generated the general way */
  leaves = new WeakSet<Expr>();
  /** the definition being compiled, when it has an uncurried form: its own recursive calls use that */
  self?: { name: string; arity: number };
  /** recorded tracing (GenEnv.steps): the cell, the name the next function frame takes, and names not shown as locals */
  steps?: { cell: string };
  frameName?: string;
  hidden = new Set<string>();
  /** a line event: where the code is, and a thunk of the locals in scope (quiri values never change, so the
   *  thunk gives the values they had here, whenever the debugger asks) */
  stepLine(at: { line: number } | undefined): string {
    return `$rt.st.l(${JSON.stringify(this.steps!.cell)},${at?.line ?? 0},${this.locals()})`;
  }
  /** recorded tracing: e with each step of its chain recording its value (chainSteps), else e as it is */
  /** outer false: a definition's value (x := …, let x = …): its last step is the value the name shows at the next
   *  stop, so it is not a stop of its own */
  traced(e: Expr, outer = true): string {
    if (!this.steps) return gen(e, this);
    const t = chainSteps(e, this.showExpr);
    return gen(outer || (t as unknown as TraceNode).k !== 'vstep' ? t : (t as unknown as TraceNode).e, this);
  }
  locals(): string {
    const seen = new Set<string>();
    for (const sc of this.scopes) for (const n of sc) if (!n.startsWith('$') && !this.hidden.has(n)) seen.add(n);
    return `()=>[${[...seen].map(n => `[${JSON.stringify(n)},${jsName(n)}]`).join(',')}]`;
  }
  constructor(g: GenEnv = {}) {
    this.steps = g.steps;
    this.effOf = g.effOf ?? (() => undefined);
    this.valueOp = g.valueOp ?? (() => undefined);
    this.trace = g.trace;
    this.marks = g.marks;
    this.spec = g.spec;
    this.gpu = g.gpu;
    this.ctorArity = g.ctorArity ?? (() => undefined);
    this.arity = g.arity ?? (() => undefined);
    this.builtin = g.builtin ?? (() => false);
    this.specCopy = g.specCopy;
    this.instFor = g.instFor;
    this.showExpr = g.showExpr ?? (() => 'value');
  }
  showExpr: (e: Expr) => string;
  specCopy?: (name: string, head: string, classes: string[]) => string | undefined;
  instFor?: { head: string; classes: string[] };
  ctorArity: (name: string) => number | undefined;
  arity: (name: string) => number | undefined;
  builtin: (name: string) => boolean;
  /** the definition being generated (outside built apps), whose calls of itself with every argument go to
   *  its uncurried form (self$u) instead of allocating a partial application per call */
  genSelf?: { name: string; k: number; scope: number };
  scopes: Set<string>[] = [new Set()];
  env = new Set<string>();
  n = 0;
  /** the handler clauses being generated, innermost last: how their resume compiles */
  clauses: { mode: 1 | 2; k: string; ps: string; inPlace?: Set<string> }[] = [];
  local(name: string): boolean {
    return this.scopes.some(s => s.has(name));
  }
  push(names: string[] = []): void {
    this.scopes.push(new Set(names));
  }
  pop(): void {
    this.scopes.pop();
  }
  bind(name: string): string {
    this.scopes[this.scopes.length - 1].add(name);
    return jsName(name);
  }
  tmp(): string {
    return `$${this.n++}`;
  }
}

/** Conditions and bindings that match pattern p against the JS expression s. */
function pat(p: Pat, s: string, c: Ctx, conds: string[], binds: string[]): void {
  switch (p.k) {
    case 'pwild':
      return;
    case 'pvar':
      binds.push(`${c.bind(p.name)}=${s}`);
      return;
    case 'plit':
      conds.push(`${s}===${JSON.stringify(p.v)}`);
      return;
    case 'pcon':
      conds.push(`${s}.$===${JSON.stringify(p.name)}`);
      p.args.forEach((a, i) => pat(a, `${s}._${i}`, c, conds, binds));
      return;
    case 'plist':
      conds.push(`${s}.length${p.rest ? '>=' : '==='}${p.items.length}`);
      p.items.forEach((a, i) => pat(a, `${s}[${i}]`, c, conds, binds));
      if (p.rest) binds.push(`${c.bind(p.rest)}=${s}.slice(${p.items.length})`);
      return;
    case 'prec':
      for (const [l, fp] of p.fields) pat(fp, prop(s, l), c, conds, binds);
  }
}

/** A one-parameter arrow function for pattern p and a body (generated inside its scope). */
/** For tailStmt outside a loop: a name no call has, so every tail position simply returns */
const NO_TAIL: Tail = { name: '', k: -1, vars: [], builders: new Map() };

/** A function's body as statements when it is a match or a let (no function made and called for each call);
 *  undefined: write it as an expression. Not while tracing (%why wraps expressions). */
function bodyStmts(e: Expr, c: Ctx): (() => string) | undefined {
  while (e.k === 'ann') e = e.e;
  if (c.trace || c.steps || (e.k !== 'match' && e.k !== 'let')) return undefined;
  return () => tailStmt(e, c, NO_TAIL);
}

function arrow(p: Pat, c: Ctx, body: () => string, stmts = false): string {
  c.push();
  let head: string,
    pre = '';
  if (p.k === 'pvar') head = c.bind(p.name);
  else if (p.k === 'pwild') head = '_';
  else if (p.k === 'prec' && p.fields.every(([, fp]) => fp.k === 'pvar' || fp.k === 'pwild')) {
    head = `({${p.fields
      .filter(([, fp]) => fp.k === 'pvar')
      .map(([l, fp]) => {
        const n = c.bind((fp as any).name);
        return n === l ? n : `${key(l)}:${n}`;
      })
      .join(',')}})`;
  } else {
    head = c.tmp();
    const binds: string[] = [];
    pat(p, head, c, [], binds);
    if (binds.length) pre = `const ${binds.join(',')};`;
  }
  const b = body();
  c.pop();
  if (stmts) return `${head}=>{${pre}${b}}`;
  return pre ? `${head}=>{${pre}return ${b}}` : `${head}=>${b.startsWith('{') ? `(${b})` : b}`;
}

/** A value event around an expression (recorded tracing): made by chainSteps, compiled by gen. */
interface TraceNode {
  k: 'vstep';
  e: Expr;
  label: string;
  at: { line: number; col: number };
}
const TRIVIAL = new Set(['var', 'num', 'str', 'bool', 'unit', 'lam', 'con']);
/** The steps of an expression's chain, each recording its value for the debugger: the left side of an operator (or
 *  the value before |>) first, then the whole, labelled by what it adds (|> filter (…), + x); the arguments of a
 *  call, then the call. range 1 11 |> filter p |> sum records range 1 11, |> filter p and |> sum: the values a
 *  pipeline passes on, with no rule of its own for |> (a + b + c gives the partial sums, f >> g the functions). */
function chainSteps(e: Expr, showExpr: (e: Expr) => string): Expr {
  const node = (x: Expr, label: string, line: number): Expr =>
    ({
      k: 'vstep',
      e: x,
      label: label.length > 60 ? label.slice(0, 59) + '…' : label,
      at: { line, col: 0 }
    }) as unknown as Expr;
  const go = (x: Expr): Expr => {
    if (TRIVIAL.has(x.k)) return x;
    if (x.k === 'bin') {
      const l = go(x.l);
      return node({ ...x, l }, l === x.l ? showExpr(x) : `${x.op} ${showExpr(x.r)}`, x.r.at?.line ?? x.at.line);
    }
    if (x.k === 'app') {
      if ((x as { pipe?: boolean }).pipe) {
        const arg = go(x.arg);
        return node({ ...x, arg }, arg === x.arg ? showExpr(x) : `|> ${showExpr(x.fn)}`, x.at.line);
      }
      // f a b: each argument's chain, then the call (the partial applications in between are functions)
      const args: Expr[] = [];
      let h: Expr = x;
      while (h.k === 'app' && !(h as { pipe?: boolean }).pipe) {
        args.unshift(h.arg);
        h = h.fn;
      }
      let acc = h;
      for (const a of args) acc = { k: 'app', fn: acc, arg: go(a), at: x.at };
      return node(acc, showExpr(x), x.at.line);
    }
    return x; // if, match, let …: their own lines are steps
  };
  return go(e);
}

function gen(e: Expr, c: Ctx): string {
  if ((e as unknown as TraceNode).k === 'vstep') {
    const t = e as unknown as TraceNode;
    return `$rt.st.v(${JSON.stringify(c.steps?.cell ?? '')},${t.at.line},${c.locals()},${JSON.stringify(t.label)},${gen(t.e, c)})`;
  }
  const id = c.trace?.get(e);
  const out = id === undefined ? genNode(e, c) : `$tr(${id},${genNode(e, c)})`;
  // never before code that starts with { (a comment there would make an arrow's object body a block)
  return c.marks && MARKED.has(e.k) && e.at && out[0] !== '{' ? `/*@${e.at.line}:${e.at.col}*/${out}` : out;
}
/** where a source map points: calls, names and operators */
const MARKED = new Set(['app', 'var', 'bin']);
function genNode(e: Expr, c: Ctx): string {
  // a branch of an answer-or-stop clause that does not resume (markStops)
  if ((e as { k: string }).k === 'stops') return `$rt.stops(${gen((e as unknown as { e: Expr }).e, c)})`;
  switch (e.k) {
    case 'num':
      return e.imag ? `$rt.ar.cx(0,${e.v})` : e.v < 0 ? `(${e.v})` : String(e.v);
    case 'str':
      return JSON.stringify(e.v);
    case 'bool':
      return String(e.v);
    case 'unit':
      return 'void 0';
    case 'var':
    case 'con': {
      const E = e.k === 'var' && !c.local(e.name) ? c.valueOp(e.name) : undefined;
      if (E) return `$rt.p(${JSON.stringify(E)},${JSON.stringify(e.name)})`; // ask the nearest handler
      // a class method whose instance the checker found from the types (check.ts): that instance's own definition
      let inst = e.k === 'var' && !c.local(e.name) ? (e as { inst?: string }).inst : undefined;
      // in a copy made for one type (instFor): a method found at run time is that type's
      const mcls = (e as { mcls?: string }).mcls;
      if (!inst && mcls && c.instFor?.classes.includes(mcls) && !c.local(e.name)) inst = c.instFor.head;
      // a call of a definition for a class of one's own, at a type known here: the copy made for that type
      const sp = (e as { spec?: { head: string; classes: string[] } }).spec;
      if (!inst && sp && e.k === 'var' && !c.local(e.name) && c.specCopy) {
        const key = c.specCopy(e.name, sp.head, sp.classes);
        if (key) {
          c.env.add(key);
          return jsName(key);
        }
      }
      if (inst) {
        c.env.add(`${e.name}@${inst}`);
        return jsName(`${e.name}@${inst}`);
      }
      if (!c.local(e.name)) c.env.add(e.name);
      return jsName(e.name);
    }
    case 'lam': {
      const frame = c.frameName ?? 'λ';
      c.frameName = undefined;
      const go = (i: number): string => {
        if (i === e.params.length) {
          if (!c.steps) return gen(e.body, c);
          // recorded tracing: entering the function is an event, its parameters the locals
          return `$rt.st.f(${JSON.stringify(frame)},${JSON.stringify(c.steps.cell)},${e.at?.line ?? 0},${c.locals()},()=>${wrap(c.traced(e.body))})`;
        }
        const st = i === e.params.length - 1 ? bodyStmts(e.body, c) : undefined;
        return st ? arrow(e.params[i], c, st, true) : arrow(e.params[i], c, () => go(i + 1));
      };
      // an accessor (.mass) keeps its field name, which charts use as an axis title
      if (e.acc) return `$rt.named(${go(0)},${JSON.stringify(e.acc)})`;
      const curried = go(0);
      // a function of two simple parameters also carries an uncurried form (u2), which map-like builtins call
      // directly: no closure made for each element (vzip, zipWith, foldl, scanl)
      const m =
        e.params.length >= 2 && e.params.slice(0, 2).every(p => p.k === 'pvar' || p.k === 'pwild')
          ? /^([\w$]+)=>([\w$]+)=>/.exec(curried)
          : null;
      if (m)
        return `$rt.fn2(${curried},(${m[1]},${m[2] === m[1] ? m[2] + '$2' : m[2]})=>${curried.slice(m[0].length)})`;
      return `(${curried})`;
    }
    case 'app': {
      if (c.spec) {
        const s = specApp(e, c);
        if (s !== undefined) return s;
      } else if (c.gpu && !c.steps) {
        const s = gpuCall(e, c);
        if (s !== undefined) return s;
      }
      // a list pipeline (sum (map f xs), foldl g z (filter p xs), ...): one loop, no lists in between; in a
      // notebook or a compiled library too, with arithmetic that also takes dual numbers
      if (!c.spec && !c.steps) {
        const l = loop(e, c);
        if (l !== undefined) return l;
      }
      {
        const { head, args } = spine(e);
        if (head.k === 'con') {
          // a constructor with all its fields: the value itself, { $: "Some", _0: x }, with no call (an effect
          // operation, also capitalised, is not a constructor: ctorArity knows only constructors)
          const n = c.ctorArity(head.name);
          if (n !== undefined && n === args.length && n > 0)
            return `{$:${JSON.stringify(head.name)},${args.map((a, i) => `_${i}:${gen(a, c)}`).join(',')}}`;
        }
        // the definition calling itself with every argument: its uncurried form, no partial applications
        const s = c.genSelf;
        if (s && head.k === 'var' && head.name === s.name && args.length === s.k && !shadowedAbove(c, s.name, s.scope))
          return `${jsName(s.name)}$u(${args.map(a => gen(a, c)).join(',')})`;
        const g = global(head, c);
        if (g && c.builtin(g)) {
          const fast = fastBuiltin(g, args, c);
          if (fast !== undefined) return fast;
        }
        // another definition with every argument: its uncurried form
        const k = g ? c.arity(g) : undefined;
        if (g && k !== undefined && k >= 2 && args.length >= k && !c.steps) {
          c.env.add(g);
          return (
            `${jsName(g)}.u(${args
              .slice(0, k)
              .map(a => gen(a, c))
              .join(',')})` +
            args
              .slice(k)
              .map(a => `(${gen(a, c)})`)
              .join('')
          );
        }
      }
      const f = gen(e.fn, c);
      const a = gen(e.arg, c);
      return `${f}(${e.arg.k === 'lam' && !e.arg.acc && !a.startsWith('$rt.fn2(') ? a.slice(1, -1) : a})`;
    }
    case 'let': {
      if (c.spec && e.pat.k === 'pvar') {
        // a name for a name, a number or a field (the checks verify.ts adds make many): no binding at all
        const v = e.value,
          atom =
            v.k === 'var' ||
            (v.k === 'num' && !v.imag) ||
            v.k === 'str' ||
            v.k === 'bool' ||
            (v.k === 'field' && v.obj.k === 'var');
        if (atom) {
          const b = substitute(e.body, e.pat.name, v);
          if (b) {
            const k = c.kind(v);
            if (k && e.pat.name.startsWith('$')) c.madeKinds.set(e.pat.name, k);
            return gen(b, c);
          }
        }
      }
      if (c.spec && e.pat.k === 'pvar' && c.kind(e.value) === 'vec' && pure(e.value, c)) {
        // a vector computed once and used once, not inside a lambda or a branch: put where it is used, so it fuses
        const o = occurrences(e.body, e.pat.name);
        if (o && o.n === 1 && !o.inLambda) {
          const b = substitute(e.body, e.pat.name, e.value);
          if (b) return gen(b, c);
        }
      }
      const at = c.steps ? c.stepLine((e.value as { at?: { line: number } }).at ?? e.at) + ',' : '';
      const v = c.traced(e.value, false);
      if (at) {
        if (e.pat.k === 'pwild') return `(${at}${v},${gen(e.body, c)})`;
        return `(${at}(${arrow(e.pat, c, () => gen(e.body, c))})(${v}))`;
      }
      if (c.spec && e.pat.k === 'pvar' && e.pat.name.startsWith('$')) {
        const k = c.kind(e.value);
        if (k) c.madeKinds.set(e.pat.name, k);
      }
      if (e.pat.k === 'pwild') return `(${v},${gen(e.body, c)})`;
      return `(${arrow(e.pat, c, () => gen(e.body, c))})(${v})`;
    }
    case 'if':
      if (c.steps) {
        const br = (x: Expr) => `(${c.stepLine((x as { at?: { line: number } }).at)},${c.traced(x)})`;
        return `(${gen(e.c, c)}?${br(e.t)}:${br(e.e)})`;
      }
      return `(${gen(e.c, c)}?${gen(e.t, c)}:${gen(e.e, c)})`;
    case 'match': {
      const s = c.tmp();
      const arms = e.arms.map(a => {
        c.push();
        const conds: string[] = [],
          binds: string[] = [];
        pat(a.pat, s, c, conds, binds);
        const pre = binds.length ? `const ${binds.join(',')};` : '';
        const body = () =>
          c.steps ? `(${c.stepLine((a.body as { at?: { line: number } }).at)},${c.traced(a.body)})` : gen(a.body, c);
        const ret = a.guard ? `if(${gen(a.guard, c)})return ${body()}` : `return ${body()}`;
        c.pop();
        const inner = `${pre}${ret}`;
        return conds.length ? `if(${conds.join('&&')}){${inner}}` : pre || a.guard ? `{${inner}}` : inner;
      });
      return `(${s}=>{${arms.join(';')};return $rt.nm(${e.at.line})})(${gen(e.scrut, c)})`;
    }
    case 'rec':
      return `{${e.fields.map(([l, v]) => `${key(l)}:${gen(v, c)}`).join(',')}}`;
    case 'with':
      return `{...${gen(e.base, c)},${e.fields.map(f => `${key(f.label)}:${gen(f.value, c)}`).join(',')}}`;
    case 'without':
      return `(({${e.labels.map((l, i) => `${key(l)}:$w${i}`).join(',')},...$r})=>$r)(${gen(e.base, c)})`;
    case 'open':
      throw new Error('a local open is resolved before this (resolveModules)');
    case 'index':
      throw new Error('an index is resolved by the checker (it becomes a let and a call)');
    case 'field':
      return (e as { col?: boolean }).col
        ? `${gen(e.obj, c)}.map(r=>${prop('r', e.label)})`
        : prop(gen(e.obj, c), e.label); // a column of a table
    case 'list':
      return `[${[...e.items.map(i => gen(i, c)), ...(e.rest ? [`...${gen(e.rest, c)}`] : [])].join(',')}]`;
    case 'bin': {
      const sp = c.spec;
      if (sp) {
        if (c.kind(e) === 'vec' && ['+', '-', '*', '/'].includes(e.op) && !c.leaves.has(e)) return fuse(e, c);
        const kl = c.kind(e.l),
          kr = c.kind(e.r);
        if (kl === 'num' && kr === 'num' && (AD_OPS[e.op] || e.op === '%'))
          return `(${gen(e.l, c)}${e.op === '^' ? '**' : e.op}${gen(e.r, c)})`;
        // a number compared with a number written in the code: === (equality differs from it only for NaN, which no literal is)
        // (a number literal makes the other side a number too: in a whole program, a plain one)
        const lit = (x: Expr) => x.k === 'num' && !x.imag;
        if ((e.op === '==' || e.op === '!=') && (lit(e.l) || lit(e.r))) return `(${gen(e.l, c)}${e.op}=${gen(e.r, c)})`;
        if (kl === 'prim' && kr === 'prim' && (e.op === '==' || e.op === '!='))
          return `(${gen(e.l, c)}${e.op}=${gen(e.r, c)})`;
      }
      const l = gen(e.l, c),
        r = gen(e.r, c);
      // in a tail loop's fast copy, both sides known plain numbers: plain JavaScript
      if (plainLoop.scope >= 0 && plainNum(e.l, c) && plainNum(e.r, c)) {
        if (INLINE_NUM[e.op]) return `(${l}${e.op}${r})`;
        if (e.op === '^' && e.r.k === 'num') return e.r.v === 2 && /^[\w$]+$/.test(l) ? `(${l}*${l})` : `(${l}**${r})`;
        const lit = (x: Expr) => x.k === 'num';
        if ((e.op === '==' || e.op === '!=') && (lit(e.l) || lit(e.r))) return `(${l}${e.op}=${r})`;
      }
      // small helpers that do plain numbers in place and pass anything else on (runtime/ad.js nadd …; the engine
      // inlines them, where it does not inline the general $ar.add): in every function, not only in loops
      if (e.op === '==' || e.op === '!=') {
        // no literal is NaN, so === is equality when one side is one
        if ((e.l.k === 'num' && !e.l.imag) || (e.r.k === 'num' && !e.r.imag)) {
          const other = e.l.k === 'num' ? e.r : e.l;
          if (other.k === 'var' && c.local(other.name))
            return `${e.op === '!=' ? '!' : ''}(typeof ${gen(other, c)}==="number"?${l}===${r}:$rt.eq(${l},${r}))`;
        }
        return `${e.op === '!=' ? '!' : ''}$ar.neq(${l},${r})`;
      }
      if (e.op === '==') return `$rt.eq(${l},${r})`;
      if (e.op === '!=') return `!$rt.eq(${l},${r})`;
      if (e.op === 'implies') return `(!${l}||${r})`;
      const op = AD_OPS[e.op]; // arithmetic and comparisons go through $ar (plain numbers take the fast path; ad.ts)
      // x ^ 2: one multiplication for a plain number (anything else, a dual number or a vector, through $ar.pow)
      if (e.op === '^' && e.r.k === 'num' && !e.r.imag && e.r.v === 2) return `$ar.nsq(${l})`;
      // + - * / < <= > >= on two plain numbers: done in place; anything else through $ar (dual numbers, vectors, units' values)
      if (op && INLINE_NUM[e.op]) return `$ar.n${op}(${l},${r})`;
      if (op) return `$ar.${op}(${l},${r})`;
      // ++: text joins with +; lists and types of one's own through $rt.cat (core.js)
      if (e.op === '++') return c.kind(e) === 'prim' ? `(${l}+${r})` : `$rt.cat(${l},${r})`;
      return `(${l}${e.op}${r})`;
    }
    case 'neg': {
      const k = c.spec ? (c.kind(e) ?? (c.kind(e.e) === 'num' ? 'num' : undefined)) : undefined;
      if (k === 'num' || plainNum(e.e, c)) return `(-${gen(e.e, c)})`;
      if (k === 'vec' && !c.leaves.has(e)) return fuse(e, c);
      return `$ar.neg(${gen(e.e, c)})`;
    }
    case 'ann':
      return gen(e.e, c);
    case 'trace':
      return e.mode === 'value' ? `$rt.spy(${JSON.stringify(e.span.join(':'))},${gen(e.e, c)})` : gen(e.e, c); // ?? shows the value as it passes
    case 'resume': {
      const cl = c.clauses[c.clauses.length - 1];
      const v = gen(e.e, c);
      const ups = (e.updates ?? []).map(u => [u.name, gen(u.value, c)] as const);
      if (cl.mode === 2)
        return `${cl.k}(${v}${ups.length ? `,{${ups.map(([n, x]) => `${key(n)}:${x}`).join(',')}}` : ''})`;
      if (!ups.length) return v; // the clause's last step: its value is the answer
      // a list of the state that only grows (inPlaceLists): added to in place
      const grow = (e.updates ?? []).map(u => (cl.inPlace?.has(u.name) ? appendedTo(u.value, u.name) : undefined));
      const t = c.tmp(); // new state, computed from the old, then stored
      if (grow.some(g => g)) {
        const parts = (e.updates ?? []).map((u, i) => {
          const g = grow[i];
          if (!g) return undefined;
          const arr = prop(cl.ps, u.name);
          const items = g.k === 'list' && !g.rest ? g.items.map(x => gen(x, c)).join(',') : `...${gen(g, c)}`;
          return `${arr}.push(${items})`;
        });
        const rest = ups.filter((_, i) => !grow[i]);
        return `((${t},${rest.map((_, i) => `${t}_${i}`).join(',')})=>(${[
          ...parts.filter(p => p),
          ...rest.map(([n], i) => `${prop(cl.ps, n)}=${t}_${i}`)
        ].join(',')},${t}))(${v},${rest.map(([, x]) => x).join(',')})`;
      }
      return `((${t},${ups.map((_, i) => `${t}_${i}`).join(',')})=>(${ups.map(([n], i) => `${prop(cl.ps, n)}=${t}_${i}`).join(',')},${t}))(${v},${ups.map(([, x]) => x).join(',')})`;
    }
    case 'handler': {
      // state: fresh for each use of the handler; clauses see it as variables
      const params = e.params ?? [];
      const ps = c.tmp();
      const names = params.map(p => p.name);
      const unpack = names.length ? `const {${names.map(n => `${key(n)}:${jsName(n)}`).join(',')}}=${ps};` : '';
      const clause = (pt: Pat, body: Expr, mode: 0 | 1 | 2 | 3) => {
        const k = c.tmp();
        c.push(names);
        c.clauses.push({ mode: mode === 2 ? 2 : 1, k, ps, inPlace });
        const fn = arrow(pt, c, () => gen(body, c));
        c.clauses.pop();
        c.pop();
        const x = c.tmp();
        return `(${x},${k},${ps})=>{${unpack}return (${fn})(${x})}`;
      };
      const ret = e.ret
        ? (() => {
            c.push(names);
            const fn = arrow(e.ret!.pat, c, () => gen(e.ret!.body, c));
            c.pop();
            const x = c.tmp();
            return `(${x},${ps})=>{${unpack}return (${fn})(${x})}`;
          })()
        : '0';
      // 0 stops the computation, 1 answers, 3 answers or stops (by branch), 2 is general (replayed)
      const modes = e.ops.map(o => (o.general ? 2 : !mentions(o.body) ? 0 : endsInResume(o.body) ? 1 : 3));
      const bodies = e.ops.map((o, i) => (modes[i] === 3 ? markStops(o.body) : o.body));
      const inPlace = modes.includes(2) ? new Set<string>() : inPlaceLists(params, bodies);
      const ops = e.ops.map((o, i) => `${key(o.op)}:[${modes[i]},${clause(o.pat, bodies[i], modes[i])}]`);
      const init = params.length ? `{${params.map(p => `${key(p.name)}:${gen(p.init, c)}`).join(',')}}` : '{}';
      return `(f=>{const ${ps}=${init};return $rt.h(${JSON.stringify(e.eff)},${ret},{${ops.join(',')}},()=>f(void 0),${ps})})`;
    }
    case 'handle': {
      if (e.using && e.usingHandler) return `(${gen(e.using, c)})(_=>${wrap(gen(e.body, c))})`;
      if (e.using) return `$rt.hv(${JSON.stringify(e.eff)},${gen(e.using, c)},()=>${wrap(gen(e.body, c))})`;
      const ret = e.ret ? arrow(e.ret.pat, c, () => gen(e.ret!.body, c)) : '0';
      const ops = e.ops.map(o => `${key(o.op)}:[${mentions(o.body) ? 1 : 0},${arrow(o.pat, c, () => gen(o.body, c))}]`);
      return `$rt.h(${JSON.stringify(e.eff ?? c.effOf(e.ops[0]?.op))},${ret},{${ops.join(',')}},()=>${wrap(gen(e.body, c))})`;
    }
  }
}

const wrap = (s: string) => (s.startsWith('{') ? `(${s})` : s);
function mentions(e: Expr): boolean {
  return JSON.stringify(e).includes('"k":"resume"');
}
/** The handler's state lists that only grow: initially [], and in the clauses (outside the branches that
 *  stop) only ever written as `p = append p ys` in a resume's update. Their updates push in place: the
 *  state is new for each use of the handler, and nothing else holds the list until the handler ends. */
function inPlaceLists(params: { name: string; init: Expr }[], bodies: Expr[]): Set<string> {
  const out = new Set<string>();
  for (const p of params) {
    if (p.init.k !== 'list' || p.init.items.length || p.init.rest) continue;
    let ok = true;
    const go = (x: Expr, allowed: boolean): void => {
      if (!ok || !x || typeof x !== 'object') return;
      const k = (x as { k: string }).k;
      if (k === 'stops' || k === 'handler') return; // a branch that ends the handler; a handler's own state
      if (x.k === 'var' && x.name === p.name) {
        if (!allowed) ok = false;
        return;
      }
      // a binding of the same name could hide the state: give up on this list
      const binders =
        x.k === 'lam' ? x.params : x.k === 'let' ? [x.pat] : x.k === 'match' ? x.arms.map(a => a.pat) : [];
      if (binders.some(b => JSON.stringify(b).includes(`"name":"${p.name}"`))) ok = false;
      if (x.k === 'resume') {
        go(x.e, false);
        for (const u of x.updates ?? []) {
          const a = u.name === p.name ? appendedTo(u.value, p.name) : undefined;
          if (a) go(a, false);
          else go(u.value, false);
        }
        return;
      }
      for (const v of Object.values(x)) {
        if (Array.isArray(v)) v.forEach(y => y && typeof y === 'object' && go(y as Expr, false));
        else if (v && typeof v === 'object' && 'k' in v) go(v as Expr, false);
        else if (v && typeof v === 'object')
          for (const w of Object.values(v)) if (w && typeof w === 'object' && 'k' in w) go(w as Expr, false);
      }
    };
    bodies.forEach(b => go(b, false));
    if (ok) out.add(p.name);
  }
  return out;
}
/** append p ys: ys */
function appendedTo(e: Expr, name: string): Expr | undefined {
  const { head, args } = spine(e);
  if (head.k !== 'var' || (head.name !== 'append' && head.name !== 'lists.append') || args.length !== 2)
    return undefined;
  return args[0].k === 'var' && args[0].name === name ? args[1] : undefined;
}
/** Built-ins done in place (outside built apps too): the length of a list, an element by index, a check. */
function fastBuiltin(g: string, args: Expr[], c: Ctx): string | undefined {
  if ((g === 'length' || g === 'lists.length') && args.length === 1) {
    c.env.add(g);
    return `((x)=>Array.isArray(x)?x.length:${jsName(g)}(x))(${gen(args[0], c)})`;
  }
  if ((g === 'nth' || g === 'lists.nth') && args.length === 2) {
    c.env.add(g);
    return `((x,i)=>Array.isArray(x)&&Number.isInteger(i)&&i>=0&&i<x.length?x[i]:${jsName(g)}(x)(i))(${gen(args[0], c)},${gen(args[1], c)})`;
  }
  if (g === 'require' && args.length === 2) return `(${gen(args[0], c)}||$rt.fail(${gen(args[1], c)}),void 0)`;
  return undefined;
}
/** The branches of a clause that do not end in resume, marked: their value stops the computation. */
function markStops(e: Expr): Expr {
  switch (e.k) {
    case 'resume':
      return e;
    case 'if':
      return { ...e, t: markStops(e.t), e: markStops(e.e) };
    case 'match':
      return { ...e, arms: e.arms.map(a => ({ ...a, body: markStops(a.body) })) };
    case 'let':
      return { ...e, body: markStops(e.body) };
    default:
      return { k: 'stops', e, at: e.at } as unknown as Expr;
  }
}
/** Does every branch of a clause end in resume? (Then it just answers; otherwise some branch stops the computation.) */
function endsInResume(e: Expr): boolean {
  switch (e.k) {
    case 'resume':
      return true;
    case 'if':
      return endsInResume(e.t) && endsInResume(e.e);
    case 'match':
      return e.arms.every(a => endsInResume(a.body));
    case 'let':
      return endsInResume(e.body);
    default:
      return false;
  }
}

// ---------------------------------------------------------------- a built app's specialised code (spec)

/** f a b c as its head and arguments */
function spine(e: Expr): { head: Expr; args: Expr[] } {
  const args: Expr[] = [];
  while (e.k === 'app') {
    args.unshift(e.arg);
    e = e.fn;
  }
  return { head: e, args };
}
const global = (e: Expr, c: Ctx): string | undefined =>
  e.k === 'var' && !c.local(e.name) && !(e as { inst?: string }).inst && !c.valueOp(e.name) ? e.name : undefined;

/** An application in a built app: a vector map fused into one loop, Math on a number, or a call of a
 *  definition with all its arguments at once (its uncurried form). undefined: the general way. */
function specApp(e: Extract<Expr, { k: 'app' }>, c: Ctx): string | undefined {
  const sp = c.spec!;
  const { head, args } = spine(e);
  const g = global(head, c);
  // gpu.repeat k step state done, in a built app: the step compiled to GPU shaders when it can be (gpuPlan)
  const gc = gpuCall(e, c);
  if (gc !== undefined) return gc;
  // a list as a vector and back: the same array (nothing changes an array in place; packages get copies, dts.ts)
  if (g && args.length === 1 && ['vec', 'vlist', 'linalg.vlist'].includes(g)) return gen(args[0], c);
  // append s.f xs, with s a fold's state and f one of its lists that nothing else holds: added to in place
  if (g && (g === 'append' || g === 'lists.append') && args.length === 2 && c.linear) {
    const a0 = args[0];
    if (a0.k === 'field' && a0.obj.k === 'var' && a0.obj.name === c.linear.name && c.linear.fields.has(a0.label)) {
      const arr = prop(jsName(a0.obj.name), a0.label),
        x = args[1];
      const items = x.k === 'list' && !x.rest ? x.items.map(i => gen(i, c)).join(',') : `...${gen(x, c)}`;
      return `(${arr}.push(${items}),${arr})`;
    }
  }
  // xs at i: looked up here (the place has its own record of what arrays it sees), checked as nth checks
  if ((g === 'nth' || g === 'lists.nth') && args.length === 2) {
    c.env.add(g);
    return `((x,i)=>Number.isInteger(i)&&i>=0&&i<x.length?x[i]:${jsName(g)}(x)(i))(${gen(args[0], c)},${gen(args[1], c)})`;
  }
  if ((g === 'length' || g === 'lists.length') && args.length === 1) return `${gen(args[0], c)}.length`;
  // a check that the prover could not discharge (verify.ts): tested in place, no curried call
  if (g === 'require' && args.length === 2) return `(${gen(args[0], c)}||$rt.fail(${gen(args[1], c)}),void 0)`;
  if (g && args.length === 1 && MATH1[g] && c.kind(args[0]) === 'num') return `Math.${MATH1[g]}(${gen(args[0], c)})`;
  if (g && c.kind(e) === 'vec' && !c.leaves.has(e) && fusable(e, c)) return fuse(e, c);
  if (g) {
    const l = loop(e, c);
    if (l !== undefined) return l;
  }
  const self = head.k === 'var' && c.self?.name === head.name && c.local(head.name) ? c.self : undefined;
  const k = self?.arity ?? (g ? sp.arity(g) : undefined);
  if (k === undefined || args.length < k) return undefined;
  let f: string;
  if (self) f = `${jsName(self.name)}$u`;
  else {
    c.env.add(g!);
    f = `${jsName(g!)}.u`;
  }
  const now = args
    .slice(0, k)
    .map(a => gen(a, c))
    .join(',');
  return (
    `${f}(${now})` +
    args
      .slice(k)
      .map(a => `(${gen(a, c)})`)
      .join('')
  );
}

/** vzip f u v and vmap f v with f a lambda of simple parameters: one element at a time, inside a fused loop */
function mapForm(e: Expr, c: Ctx): { lam: Extract<Expr, { k: 'lam' }>; vs: Expr[] } | undefined {
  const { head, args } = spine(e);
  const g = global(head, c);
  if (!g) return undefined;
  const n = VZIP.has(g) ? 2 : VMAP.has(g) ? 1 : VZIP3.has(g) ? 3 : VZIP4.has(g) ? 4 : 0;
  if (!n || args.length !== n + 1) return undefined;
  const lam = args[0];
  if (
    lam.k !== 'lam' ||
    lam.acc ||
    lam.params.length !== n ||
    !lam.params.every(p => p.k === 'pvar' || p.k === 'pwild')
  )
    return undefined;
  return { lam, vs: args.slice(1) };
}
function fusable(e: Expr, c: Ctx): boolean {
  if (mapForm(e, c)) return true;
  const { head, args } = spine(e);
  const g = global(head, c),
    d = g ? c.spec!.inline(g) : undefined;
  return !!d && d.params.length === args.length && c.kind(d.body) === 'vec';
}

/** Vector arithmetic in one loop, with no vector in between: 2 * u - v + w, vzip (\a b -> a * b) s (u + v), …
 *  The operands that are not part of it (other vectors, numbers) are computed once, first, in order. */
function fuse(top: Expr, c: Ctx): string {
  const pre: string[] = [],
    each: string[] = [];
  /** the condition under which the code being generated runs (inside an if's branch), or '' */
  let guard = '';
  /** the lengths of the vectors found so far, in the branch being generated */
  let lens: string[] = [];
  const once = (name: string, js: string) => pre.push(guard ? `${name}=${guard}?(${js}):void 0` : `${name}=${js}`);
  const inside = <T>(g: string, f: () => T): { r: T; len?: string } => {
    const g0 = guard,
      l0 = lens;
    guard = g0 ? `(${g0}&&${g})` : g;
    lens = [];
    try {
      const r = f();
      return { r, len: lens[0] };
    } finally {
      guard = g0;
      lens = l0;
    }
  };
  /** names that change from element to element (positions, and the names bound inside the code at hand) */
  const varying = new Set<string>();
  /** x with its parts that are the same for every element computed once, first (loop-invariant code motion) */
  const hoist = (x0: Expr): Expr => {
    const x = atomsIn(x0);
    const bound = new Set(varying);
    const collect = (e: Expr): void => {
      if (e.k === 'lam') e.params.forEach(p => patNames(p).forEach(n => bound.add(n)));
      if (e.k === 'let') patNames(e.pat).forEach(n => bound.add(n));
      if (e.k === 'match') e.arms.forEach(a => patNames(a.pat).forEach(n => bound.add(n)));
      for (const ch of kids(e)) collect(ch);
    };
    collect(x);
    const invariant = (e: Expr): boolean => {
      if (
        e.k === 'var' ||
        e.k === 'num' ||
        e.k === 'str' ||
        e.k === 'bool' ||
        e.k === 'lam' ||
        (e.k === 'field' && e.obj.k === 'var')
      )
        return false; // nothing to gain
      if (!['bin', 'app', 'neg', 'if', 'field'].includes(e.k) || !pure(e, c)) return false;
      if (e.k === 'app' && spine(e).args.length < (c.spec!.arity(global(spine(e).head, c) ?? '') ?? 1)) return false; // a partial application
      const fv = freeVars(e);
      return !!fv && ![...fv].some(n => bound.has(n));
    };
    let out = x;
    const visit = (e: Expr): void => {
      if (invariant(e)) {
        const t = c.tmp();
        once(t, gen(e, c));
        const k = c.kind(e);
        if (k) c.madeKinds.set(t, k);
        hoisted.set(e, t);
        return;
      }
      for (const ch of kids(e)) visit(ch);
    };
    visit(x);
    if (hoisted.size) out = replaceNodes(x, hoisted) ?? x;
    return out;
  };
  const hoisted = new Map<Expr, string>();
  /** a number for each element, which may depend on the element: a list pipeline becomes a loop of its own here */
  const scalar = (x0: Expr): string => {
    const x = hoist(x0);
    const ts = [...hoisted.values()];
    hoisted.clear();
    c.push(ts);
    try {
      return scalarIn(x);
    } finally {
      c.pop();
    }
  };
  const scalarIn = (x: Expr): string => {
    const p = parsePipe(x, c);
    if (p) {
      const r = c.tmp();
      const code = emitPipe(p, c, r);
      if (code !== undefined) {
        each.push(`let ${r};` + (guard ? `if(${guard}){${code}}` : code));
        return r;
      }
    }
    return `(${gen(x, c)})`;
  };
  const el = (x: Expr): string => {
    const k = c.kind(x);
    if (k === 'vec') {
      if (x.k === 'bin' && (x.op === '+' || x.op === '-')) return `(${el(x.l)}${x.op}${el(x.r)})`;
      if (x.k === 'bin' && (x.op === '*' || x.op === '/')) return `(${el(x.l)}${x.op}${el(x.r)})`;
      if (x.k === 'neg') return `(-${el(x.e)})`;
      if (x.k === 'ann') return el(x.e);
      // let n = v in …: v once, first (it has no effects)
      if (x.k === 'let' && x.pat.k === 'pvar' && pure(x.value, c)) {
        const t = c.tmp();
        once(t, gen(x.value, c));
        const kv = c.kind(x.value);
        if (kv) c.madeKinds.set(t, kv);
        const b = substitute(x.body, x.pat.name, { k: 'var', name: t, at: x.at } as Expr);
        if (b) {
          c.push([t]);
          try {
            return el(b);
          } finally {
            c.pop();
          }
        }
      }
      // if c then u else v: c once, first; each branch's vectors only when it is taken
      if (x.k === 'if' && pure(x.c, c)) {
        const t = c.tmp();
        once(t, gen(x.c, c));
        const a = inside(t, () => el(x.t)),
          b = inside(`!${t}`, () => el(x.e));
        const len = a.len && b.len ? `(${t}?${a.len}:${b.len})` : (a.len ?? b.len);
        if (len) lens.push(len);
        return `(${t}?${a.r}:${b.r})`;
      }
      const m = x.k === 'app' ? mapForm(x, c) : undefined;
      if (m) {
        const f = c.tmp();
        c.push();
        const ps = m.lam.params.map((p, i) => (p.k === 'pvar' ? c.bind(p.name) : `_${i}`));
        const b = gen(m.lam.body, c);
        c.pop();
        pre.push(`${f}=(${ps.join(',')})=>${wrap(b)}`);
        return `${f}(${m.vs.map(el).join(',')})`;
      }
      const sp2 = x.k === 'app' ? spine(x) : undefined,
        sg = sp2 && global(sp2.head, c);
      // a sparse matrix times a vector: each row's sum, in the same loop
      if (sp2 && (sg === 'mulSparse' || sg === 'linalg.mulSparse') && sp2.args.length === 2) {
        const m = c.tmp(),
          v = c.tmp(),
          r = c.tmp();
        once(m, gen(sp2.args[0], c));
        once(v, gen(sp2.args[1], c));
        once(r, `${v}.length!==${m}.n?$rt.spMul(${m},${v}):0`); // a size that does not fit: mulSparse's own message
        const row = `let ${r}s=0;for(let $k=${m}.ptr[$i],$e=${m}.ptr[$i+1];$k<$e;$k++)${r}s+=${m}.val[$k]*${v}[${m}.idx[$k]];`;
        each.push(guard ? `let ${r}s=0;if(${guard}){${row.slice(row.indexOf(';') + 1)}}` : row);
        lens.push(`${v}.length`);
        return `${r}s`;
      }
      // matchSize u v: v, checked to have u's size
      if (sp2 && (sg === 'matchSize' || sg === 'linalg.matchSize') && sp2.args.length === 2) {
        const u = c.tmp();
        once(u, gen(sp2.args[0], c));
        const v = inside('true', () => el(sp2.args[1]));
        if (v.len)
          once(
            c.tmp(),
            `${u}.length===${v.len}||$rt.fail("matchSize: the sizes "+${u}.length+" and "+${v.len}+" differ")`
          );
        lens.push(`${u}.length`);
        return v.r;
      }
      // vec (range a b |> map f): f of each position, in the same loop
      if (sp2 && sg === 'vec' && sp2.args.length === 1) {
        const q = spine(sp2.args[0]),
          qg = global(q.head, c);
        const r = q.args.length === 2 ? spine(q.args[1]) : undefined;
        if (
          oneOf(qg, L.map) &&
          r &&
          oneOf(global(r.head, c), L.range) &&
          r.args.length === 2 &&
          q.args[0].k === 'lam' &&
          q.args[0].params.length === 1 &&
          (q.args[0].params[0].k === 'pvar' || q.args[0].params[0].k === 'pwild')
        ) {
          const lam = q.args[0],
            a = c.tmp(),
            b = c.tmp(),
            p = c.tmp();
          once(a, gen(r.args[0], c));
          once(b, gen(r.args[1], c));
          lens.push(`Math.floor(Math.max(0,${b}-${a}))`);
          each.push(`let ${p}=${a}+$i;`);
          c.madeKinds.set(p, 'num');
          varying.add(p);
          const pp = lam.params[0];
          const body =
            pp.k === 'pvar' ? substitute(lam.body, pp.name, { k: 'var', name: p, at: lam.at } as Expr) : lam.body;
          if (body) {
            c.push([p]);
            try {
              return scalar(body);
            } finally {
              c.pop();
            }
          }
        }
      }
      const inl = x.k === 'app' ? inlineCall(x, c, pre, guard) : undefined;
      if (inl) {
        c.inlining++;
        c.push(inl.locals);
        try {
          return el(inl.body);
        } finally {
          c.pop();
          c.inlining--;
        }
      }
      const v = c.tmp();
      c.leaves.add(x);
      once(v, gen(x, c));
      lens.push(`${v}.length`);
      return `${v}[$i]`;
    }
    const s = c.tmp(); // a number (or anything else): once
    once(s, gen(x, c));
    return s;
  };
  const body = el(top);
  if (!lens.length) {
    const sp0 = c.spec;
    c.spec = undefined;
    const r = genNode(top, c);
    c.spec = sp0;
    return r;
  } // not reached: a vector expression has a vector in it
  return `(()=>{const ${pre.join(',')}${pre.length ? ',' : ''}$n=${lens[0]},$o=new Array($n);for(let $i=0;$i<$n;$i++){${each.join('')}$o[$i]=${body}}return $o})()`;
}

/** Code with no effects, made of arithmetic, vector forms that fuse, fields, and calls with no effects */
function pure(e: Expr, c: Ctx): boolean {
  switch (e.k) {
    case 'num':
    case 'str':
    case 'bool':
    case 'unit':
    case 'var':
    case 'lam':
      return true; // making a function does nothing yet
    case 'field':
      return pure(e.obj, c);
    case 'bin':
      return pure(e.l, c) && pure(e.r, c);
    case 'neg':
    case 'ann':
      return pure(e.e, c);
    case 'if':
      return pure(e.c, c) && pure(e.t, c) && pure(e.e, c);
    case 'let':
      return pure(e.value, c) && pure(e.body, c);
    case 'app': {
      const m = mapForm(e, c);
      if (m) return m.vs.every(v => pure(v, c)) && pure(m.lam.body, c);
      const { head, args } = spine(e);
      const g = global(head, c);
      if (!g || !args.every(a => pure(a, c))) return false;
      return PURE_VEC.has(g) || g === 'require' || (!!MATH1[g] && args.length === 1) || c.spec!.pureCall(original(e));
    }
    default:
      return false;
  }
}

/** f a b, with f a small vector definition: its body with the arguments put in (a vector argument used once,
 *  outside lambdas, goes in as it is; any other is computed once first, into a local name) */
function inlineCall(x: Expr, c: Ctx, pre: string[], guard = ''): { body: Expr; locals: string[] } | undefined {
  if (c.inlining >= 4) return undefined;
  const { head, args } = spine(x);
  const g = global(head, c);
  const d = g ? c.spec!.inline(g) : undefined;
  if (!d || d.params.length !== args.length || c.kind(d.body) !== 'vec' || !pure(d.body, c)) return undefined;
  const fv = freeVars(d.body, new Set(d.params));
  if (!fv || [...fv].some(n => c.local(n))) return undefined; // a name of the body would mean something else here
  let body = d.body;
  const locals: string[] = [],
    first: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i],
      o = occurrences(body, d.params[i]);
    if (!o) return undefined;
    let b: Expr | undefined;
    const atom = a.k === 'var' || (a.k === 'num' && !a.imag) || (a.k === 'field' && a.obj.k === 'var');
    if (atom || (c.kind(a) === 'vec' && o.n <= 1 && !o.inLambda && pure(a, c))) b = substitute(body, d.params[i], a);
    else {
      const t = c.tmp();
      first.push(guard ? `${t}=${guard}?(${gen(a, c)}):void 0` : `${t}=${gen(a, c)}`);
      const k = c.kind(a);
      if (k) c.madeKinds.set(t, k);
      locals.push(t);
      b = substitute(body, d.params[i], { k: 'var', name: t, at: a.at } as Expr);
    }
    if (!b) return undefined;
    body = b;
  }
  pre.push(...first);
  return { body, locals };
}

const LIST = (n: string) => new Set([n, `lists.${n}`]);
const L = {
  map: LIST('map'),
  filter: LIST('filter'),
  foldl: LIST('foldl'),
  sum: new Set(['sum', 'stats.sum']),
  length: LIST('length'),
  range: LIST('range'),
  zip: LIST('zip')
};
const oneOf = (g: string | undefined, set: Set<string>) => !!g && set.has(g);
/** arithmetic done in place when both sides are plain numbers: in the body of a fused loop, where it runs for
 *  every element (outside built apps, which know the kinds; other code stays compact for %js) */
const INLINE_NUM: Record<string, boolean> = {
  '+': true,
  '-': true,
  '*': true,
  '/': true,
  '<': true,
  '>': true,
  '<=': true,
  '>=': true
};

/** A lambda of simple parameters, as an uncurried arrow function defined once */

/** A list pipeline: range a b |> filter p |> map f |> foldl g z, sum (map f xs), length (filter p xs), map f xs, … */
interface Pipe {
  consumer: 'foldl' | 'sum' | 'length' | 'list';
  fold?: Extract<Expr, { k: 'lam' }>;
  z?: Expr;
  stages: { kind: 'map' | 'filter'; lam: Extract<Expr, { k: 'lam' }> }[];
  src: Expr;
  range?: [Expr, Expr];
  zip?: [Expr, Expr];
}
const simpleLam = (e: Expr, n: number): e is Extract<Expr, { k: 'lam' }> =>
  e.k === 'lam' && !e.acc && e.params.length === n && e.params.every(p => p.k === 'pvar' || p.k === 'pwild');

function parsePipe(e: Expr, c: Ctx): Pipe | undefined {
  const { head, args } = spine(e);
  const g = global(head, c);
  if (!g) return undefined;
  let p: Pipe, xs: Expr;
  const asLam = (f: Expr): Extract<Expr, { k: 'lam' }> | undefined => {
    if (simpleLam(f, 2)) return f;
    // a definition of two parameters, by name: its body, as if written here
    const fg = global(f, c),
      d = fg && c.spec ? c.spec.inline(fg) : undefined;
    if (!d || d.params.length !== 2) return undefined;
    const fv = freeVars(d.body, new Set(d.params));
    if (!fv || [...fv].some(n => c.local(n))) return undefined;
    return {
      k: 'lam',
      params: d.params.map(n => ({ k: 'pvar', name: n, at: f.at }) as Pat),
      body: d.body,
      at: f.at
    } as Extract<Expr, { k: 'lam' }>;
  };
  const fl = oneOf(g, L.foldl) && args.length === 3 ? asLam(args[0]) : undefined;
  if (fl) {
    p = { consumer: 'foldl', fold: fl, z: args[1], stages: [], src: args[2] };
    xs = args[2];
  } else if (oneOf(g, L.sum) && args.length === 1 && (!c.spec || c.kind(e) === 'num')) {
    p = { consumer: 'sum', stages: [], src: args[0] };
    xs = args[0];
  } else if (oneOf(g, L.length) && args.length === 1) {
    p = { consumer: 'length', stages: [], src: args[0] };
    xs = args[0];
  } else if ((oneOf(g, L.map) || oneOf(g, L.filter)) && args.length === 2) {
    p = { consumer: 'list', stages: [], src: e };
    xs = e;
  } else return undefined;
  let src = xs;
  for (;;) {
    const s = spine(src),
      h = global(s.head, c);
    if ((oneOf(h, L.map) || oneOf(h, L.filter)) && s.args.length === 2 && simpleLam(s.args[0], 1)) {
      p.stages.unshift({ kind: oneOf(h, L.map) ? 'map' : 'filter', lam: s.args[0] });
      src = s.args[1];
      continue;
    }
    if (oneOf(h, L.range) && s.args.length === 2) p.range = [s.args[0], s.args[1]];
    else if (oneOf(h, L.zip) && s.args.length === 2) p.zip = [s.args[0], s.args[1]]; // pairs read in the loop, no list of them
    break;
  }
  p.src = src;
  // outside a built app (whose step functions are pure), one stage only: two stages run one after the other in
  // the unfused code, and a function with effects (print) in each would see them interleaved
  if (!c.spec && p.stages.length > 1) return undefined;
  if (p.consumer === 'list' && !p.stages.length) return undefined; // map with a lambda that is not simple
  // sum xs, length xs: the builtin is as fast. foldl g z xs is not: its call of g is one call site shared by every
  // foldl of the session, which the engine cannot specialise; inlined here, g's body is part of the loop
  if (!p.stages.length && !p.range && !p.zip && p.consumer !== 'foldl') return undefined;
  if (p.consumer === 'length' && !p.stages.some(t => t.kind === 'filter') && !p.range) return undefined;
  return p;
}

/** a lambda's body with its parameters replaced by the given local names (no function made); undefined if that
 *  would change what a name means */
function bodyWith(lam: Extract<Expr, { k: 'lam' }>, names: string[], c: Ctx): string | undefined {
  let b: Expr | undefined = lam.body;
  for (let i = 0; i < names.length && b; i++) {
    const p = lam.params[i];
    if (p.k !== 'pvar') continue;
    // the parameter's kind, from where it is used
    const occ = findVar(lam.body, p.name);
    const k = occ && c.kind(occ);
    if (k) c.madeKinds.set(names[i], k);
    b = substitute(b, p.name, { k: 'var', name: names[i], at: lam.at } as Expr);
  }
  if (!b) return undefined;
  c.push(names);
  try {
    return gen(b, c);
  } finally {
    c.pop();
  }
}
const exprTypesKnown = (e: Expr) => exprTypes.has(original(e));
const isAtom = (v: Expr) =>
  v.k === 'var' ||
  (v.k === 'num' && !v.imag) ||
  v.k === 'str' ||
  v.k === 'bool' ||
  (v.k === 'field' && v.obj.k === 'var');
/** let n = (a name, number or field) in …: the value put in for the name, everywhere in e (gen does the same) */
function atomsIn(e: Expr): Expr {
  if (e.k === 'let' && e.pat.k === 'pvar' && isAtom(e.value)) {
    const b = substitute(e.body, e.pat.name, e.value);
    if (b) {
      const r = atomsIn(b);
      if (!exprTypesKnown(r)) origin.set(r, original(e));
      return r;
    } // the same value, and type, as the let
  }
  return mapKids(e, atomsIn);
}
/** a copy of e with f applied to each direct sub-expression (linked to the original node) */
function mapKids(x: Expr, f: (e: Expr) => Expr): Expr {
  const y: any = { ...x };
  let changed = false;
  const m = (e: Expr) => {
    const r = f(e);
    if (r !== e) changed = true;
    return r;
  };
  switch (x.k) {
    case 'app':
      y.fn = m(x.fn);
      y.arg = m(x.arg);
      break;
    case 'if':
      y.c = m(x.c);
      y.t = m(x.t);
      y.e = m(x.e);
      break;
    case 'rec':
      y.fields = x.fields.map(([l, v]) => [l, m(v)]);
      break;
    case 'with':
      y.base = m(x.base);
      y.fields = x.fields.map(fl => ({ ...fl, value: m(fl.value) }));
      break;
    case 'without':
      y.base = m(x.base);
      break;
    case 'index':
      y.obj = m(x.obj);
      y.parts = x.parts.map(pt => ({ ...pt, from: pt.from && m(pt.from), to: pt.to && m(pt.to) }));
      break;
    case 'field':
      y.obj = m(x.obj);
      break;
    case 'list':
      y.items = x.items.map(m);
      if (x.rest) y.rest = m(x.rest);
      break;
    case 'bin':
      y.l = m(x.l);
      y.r = m(x.r);
      break;
    case 'neg':
    case 'ann':
      y.e = m(x.e);
      break;
    case 'lam':
      y.body = m(x.body);
      break;
    case 'let':
      y.value = m(x.value);
      y.body = m(x.body);
      break;
    case 'match':
      y.scrut = m(x.scrut);
      y.arms = x.arms.map(a => ({ ...a, guard: a.guard && m(a.guard), body: m(a.body) }));
      break;
    default:
      return x;
  }
  if (!changed) return x;
  origin.set(y, original(x));
  return y;
}

/** an expression's sub-expressions */
function kids(e: Expr): Expr[] {
  switch (e.k) {
    case 'app':
      return [e.fn, e.arg];
    case 'if':
      return [e.c, e.t, e.e];
    case 'rec':
      return e.fields.map(([, v]) => v);
    case 'with':
      return [e.base, ...e.fields.map(f => f.value)];
    case 'index':
      return [e.obj, ...e.parts.flatMap(pt => [pt.from, pt.to].filter((x): x is Expr => !!x))];
    case 'without':
    case 'field':
      return [e.k === 'field' ? e.obj : e.base];
    case 'list':
      return [...e.items, ...(e.rest ? [e.rest] : [])];
    case 'bin':
      return [e.l, e.r];
    case 'neg':
    case 'ann':
      return [e.e];
    case 'lam':
      return [e.body];
    case 'let':
      return [e.value, e.body];
    case 'match':
      return [e.scrut, ...e.arms.flatMap(a => (a.guard ? [a.guard, a.body] : [a.body]))];
    default:
      return [];
  }
}
/** a copy of e with the given nodes replaced by local names (linked to the originals, as substitute's copies are) */
function replaceNodes(e: Expr, by: Map<Expr, string>): Expr | undefined {
  const go = (x: Expr): Expr => {
    const t = by.get(x);
    return t ? ({ k: 'var', name: t, at: x.at } as Expr) : mapKids(x, go);
  };
  return go(e);
}

function findVar(e: Expr, name: string): Expr | undefined {
  if (e.k === 'var') return e.name === name ? e : undefined;
  for (const v of Object.values(e)) {
    if (v && typeof v === 'object') {
      for (const x of Array.isArray(v) ? v.flat() : [v])
        if (x && typeof x === 'object' && 'k' in x && 'at' in x) {
          const r = findVar(x as Expr, name);
          if (r) return r;
        }
    }
  }
  return undefined;
}

/** A pipeline as statements that leave its value in r (declared by the caller). The stages' bodies are written
 *  into the loop: no function is made or called. undefined: a lambda whose body cannot go in. */
function emitPipe(p: Pipe, c: Ctx, r: string): string | undefined {
  return emitPipeIn(p, c, r);
}

function emitPipeIn(p: Pipe, c: Ctx, r: string): string | undefined {
  const i = c.tmp(),
    n = c.tmp(),
    v = c.tmp();
  let head = '';
  let z = '';
  if (p.consumer === 'foldl') {
    z = c.tmp();
    head += `let ${z}=${gen(p.z!, c)};`;
  } // foldl g z xs: z before xs
  let len: string, first: string;
  if (p.range) {
    const a = c.tmp(),
      b = c.tmp();
    head += `const ${a}=${gen(p.range[0], c)},${b}=${gen(p.range[1], c)};`;
    len = `Math.floor(Math.max(0,${b}-${a}))`;
    first = `${a}+${i}`;
    c.madeKinds.set(v, 'num');
  } else if (p.zip) {
    const a = c.tmp(),
      b = c.tmp();
    head += `const ${a}=${gen(p.zip[0], c)},${b}=${gen(p.zip[1], c)};`;
    len = `Math.min(${a}.length,${b}.length)`;
    first = `{fst:${a}[${i}],snd:${b}[${i}]}`;
  } else {
    const x = c.tmp();
    head += `const ${x}=${gen(p.src, c)};`;
    len = `${x}.length`;
    first = `${x}[${i}]`;
  }
  let body = `let ${v}=${first};`;
  let fast = '';
  c.push([v, r]);
  try {
    // each stage reads its own constant (a function made in a body keeps the value it saw)
    for (const t of p.stages) {
      const q = c.tmp();
      if (c.madeKinds.has(v)) c.madeKinds.set(q, c.madeKinds.get(v)!);
      const e = bodyWith(t.lam, [q], c);
      if (e === undefined) return undefined;
      body += t.kind === 'map' ? `const ${q}=${v};${v}=${e};` : `const ${q}=${v};if(!(${e}))continue;`;
      if (t.kind === 'map') c.madeKinds.delete(v);
    }
    if (p.consumer === 'foldl') {
      const qa = c.tmp(),
        qx = c.tmp();
      if (c.madeKinds.has(v)) c.madeKinds.set(qx, c.madeKinds.get(v)!);
      // the state's lists that each step only adds to, and nothing else holds: one copy before the loop, then
      // each step adds to it in place
      const accP = p.fold!.params[0];
      const lin = accP.k === 'pvar' ? linearFields(p.fold!.body, accP.name) : new Set<string>();
      const l0 = c.linear;
      if (lin.size) {
        c.linear = { name: qa, fields: lin };
        head += `${z}=${z}&&typeof ${z}==="object"?{...${z},${[...lin].map(f => `${JSON.stringify(f)}:Array.isArray(${prop(z, f)})?${prop(z, f)}.slice():${prop(z, f)}`).join(',')}}:${z};`;
      }
      let e: string | undefined;
      try {
        e = bodyWith(p.fold!, [qa, qx], c);
      } finally {
        c.linear = l0;
      }
      if (e === undefined) return undefined;
      body += `const ${qa}=${r},${qx}=${v};${r}=${e};`;
    } else
      body +=
        p.consumer === 'sum'
          ? c.spec
            ? `${r}+=${v};`
            : // as $ar.sum adds: numbers directly, anything else (dual numbers, vectors, records) through $ar.add
              `${r}=${i}===0?${v}:typeof ${r}==="number"&&typeof ${v}==="number"?${r}+${v}:$ar.add(${r},${v});`
          : p.consumer === 'length'
            ? `${r}++;`
            : `${r}.push(${v});`;
    fast = p.consumer === 'sum' && !c.spec && !p.zip ? plainSum(p, c, first, i, r) : '';
  } finally {
    c.pop();
  }
  const init = p.consumer === 'foldl' ? z : p.consumer === 'list' ? '[]' : '0';
  if (fast)
    return `${head}${r}=${init};let ${i}=0;const ${n}=${len};${fast.replace(/\$LEN\$/g, n)}for(;${i}<${n};${i}++){${body}}`;
  return `${head}${r}=${init};for(let ${i}=0,${n}=${len};${i}<${n};${i}++){${body}}`;
}

/** sum over a list or range whose map stages are plain arithmetic on the element: a plain copy of the loop with
 *  its own total, run while the elements are plain numbers (each checked before any stage runs, so a stage
 *  never runs twice for one element); at the first that is not, the general loop takes over from that element
 *  with the total so far. A total kept apart from the general loop's stays an unboxed number: 6x faster. */
function plainSum(p: Pipe, c: Ctx, first: string, i: string, r: string): string {
  const saved = { names: plainLoop.names, scope: plainLoop.scope };
  const fv = c.tmp(),
    fr = c.tmp();
  plainLoop.names = new Set([fv]);
  plainLoop.scope = (c as unknown as { scopes: unknown[] }).scopes.length - 1;
  try {
    let body = `let ${fv}=${first};` + (p.range ? '' : `if(typeof ${fv}!=="number")break;`);
    for (const t of p.stages) {
      const q = c.tmp();
      plainLoop.names.add(q);
      const param = t.lam.params[0];
      if (t.kind === 'map') {
        const sub =
          param.k === 'pvar'
            ? substitute(t.lam.body, param.name, { k: 'var', name: q, at: t.lam.at } as Expr)
            : undefined;
        if (!sub || !plainNum(sub, c)) return '';
      }
      const e = bodyWith(t.lam, [q], c);
      if (e === undefined) return '';
      body += t.kind === 'map' ? `const ${q}=${fv};${fv}=${e};` : `const ${q}=${fv};if(!(${e}))continue;`;
    }
    // as the general loop: the first element as it is, then added
    body += `${fr}=${i}===0?${fv}:${fr}+${fv};`;
    return `if(typeof ${r}==="number"){let ${fr}=${r};for(;${i}<$LEN$;${i}++){${body}}${r}=${fr};}`;
  } finally {
    plainLoop.names = saved.names;
    plainLoop.scope = saved.scope;
  }
}

/** The list fields f of a fold's state s that a step only adds to: every use of s.f is the value of field f in
 *  the record the step returns, either s.f itself or append s.f xs (in either branch of an if), at most once on
 *  any path, and s is used only through its fields. Then no other value holds those lists, and adding to them
 *  in place changes nothing anyone can see. */
function linearFields(body: Expr, s: string): Set<string> {
  const uses = new Map<string, number>(),
    bad = new Set<string>();
  let whole = false;
  const isS = (e: Expr) => e.k === 'var' && e.name === s;
  // returns the uses of each field on the worst path
  type U = Map<string, number>;
  const plus = (a: U, b: U): U => {
    const r = new Map(a);
    for (const [k, v] of b) r.set(k, (r.get(k) ?? 0) + v);
    return r;
  };
  const most = (a: U, b: U): U => {
    const r = new Map(a);
    for (const [k, v] of b) r.set(k, Math.max(r.get(k) ?? 0, v));
    return r;
  };
  const none: U = new Map();
  const walk = (e: Expr, tail: boolean, field?: string): U => {
    if (isS(e)) {
      whole = true;
      return none;
    }
    if (e.k === 'field' && isS(e.obj)) {
      if (field !== e.label) bad.add(e.label);
      return new Map([[e.label, 1]]);
    }
    if (field && e.k === 'app') {
      const { head, args } = spine(e);
      if (
        head.k === 'var' &&
        (head.name === 'append' || head.name === 'lists.append') &&
        args.length === 2 &&
        args[0].k === 'field' &&
        isS(args[0].obj) &&
        args[0].label === field
      ) {
        uses.set(field, 1);
        return plus(new Map([[field, 1]]), walk(args[1], false));
      }
    }
    if (field && e.k === 'if') return plus(walk(e.c, false), most(walk(e.t, false, field), walk(e.e, false, field)));
    if (tail && e.k === 'rec') return e.fields.reduce((u, [l, v]) => plus(u, walk(v, false, l)), none);
    if (tail && e.k === 'let')
      return plus(walk(e.value, false), patNames(e.pat).includes(s) ? none : walk(e.body, true));
    if (tail && e.k === 'if') return plus(walk(e.c, false), most(walk(e.t, true), walk(e.e, true)));
    if (e.k === 'lam') {
      if (e.params.some(p => patNames(p).includes(s))) return none;
      const u = walk(e.body, false);
      for (const k of u.keys()) bad.add(k);
      return u;
    }
    if (e.k === 'let' && patNames(e.pat).includes(s)) return walk(e.value, false);
    if (e.k === 'match' && e.arms.some(a => patNames(a.pat).includes(s))) {
      whole = true;
      return none;
    }
    if (
      ![
        'app',
        'if',
        'rec',
        'with',
        'without',
        'field',
        'list',
        'bin',
        'neg',
        'ann',
        'let',
        'match',
        'num',
        'str',
        'bool',
        'unit',
        'var',
        'con'
      ].includes(e.k)
    ) {
      whole = true;
      return none;
    }
    let u = none;
    if (e.k === 'if') return plus(walk(e.c, false), most(walk(e.t, false), walk(e.e, false)));
    for (const k of kids(e)) u = plus(u, walk(k, false));
    return u;
  };
  const worst = walk(body, true);
  const out = new Set<string>();
  if (whole) return out;
  for (const [f] of uses) if (!bad.has(f) && (worst.get(f) ?? 0) <= 1) out.add(f);
  return out;
}

/** List pipelines as one loop, as an expression */
function loop(e: Expr, c: Ctx): string | undefined {
  const p = parsePipe(e, c);
  if (!p) return undefined;
  const r = c.tmp();
  const code = emitPipe(p, c, r);
  return code === undefined ? undefined : `(()=>{let ${r};${code}return ${r}})()`;
}

// ---------------------------------------------------------------- the GPU: a step function as WGSL shaders

class NoGpu extends Error {}
const isSparse = (e: Expr): boolean => {
  const t0 = exprTypes.get(original(e));
  if (!t0) return false;
  const t = prune(t0);
  return t.t === 'con' && t.name === 'Sparse';
};
const WGSL_MATH: Record<string, string> = {
  sqrt: 'sqrt',
  abs: 'abs',
  floor: 'floor',
  ceil: 'ceil',
  round: 'round',
  log: 'log',
  exp: 'exp',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  atan: 'atan',
  asin: 'asin',
  acos: 'acos',
  sinh: 'sinh',
  cosh: 'cosh',
  tanh: 'tanh'
};
const wnum = (v: number) => {
  if (!isFinite(v)) throw new NoGpu('number');
  const s = String(v);
  return /[.e]/.test(s) ? (s.includes('e') && !s.includes('.') ? s.replace('e', '.0e') : s) : s + '.0';
};

/** A step function (a lambda of one parameter, a definition of one, or a definition given all but its last
 *  argument) as a plan for rt.gpu.repeat: one compute pass per vector it computes, with the vectors and sparse
 *  matrices it reads from outside (inputs) and the numbers (uniforms), both computed here, on the CPU, once per
 *  call. undefined: the step does something a shader cannot (then gpu.repeat runs it in JavaScript). */
function gpuCall(e: Expr, c: Ctx): string | undefined {
  const { head, args } = spine(e),
    g = global(head, c);
  if (g === 'gpu.repeat' && args.length === 4) {
    const plan = gpuPlan(args[1], c);
    if (plan)
      return `$rt.gpu.repeat(${plan},${gen(args[0], c)},${gen(args[2], c)},${gen(args[3], c)},${gen(args[1], c)})`;
  }
  if ((g === 'gpu.run' || g === 'gpu.benchmark') && args.length === 3) {
    const plan = gpuPlan(args[1], c);
    if (plan) return `$rt.gpu.${g.slice(4)}(${plan},${gen(args[0], c)},${gen(args[2], c)},${gen(args[1], c)})`;
  }
  return undefined;
}
function gpuPlan(f: Expr, c: Ctx): string | undefined {
  // in a notebook, the planner reads kinds and definitions from c.gpu, but the code that computes the inputs
  // and numbers is the notebook's own (plain), so the vectors it gives are what the cell would have
  const notebook = !c.spec;
  if (notebook) {
    if (!c.gpu) return undefined;
    c.spec = c.gpu;
  }
  try {
    return gpuPlanOf(f, c, notebook);
  } catch (e) {
    if (e instanceof NoGpu) {
      if (typeof process !== 'undefined' && process.env?.QUIRI_GPU_DEBUG) console.error('gpu plan: ' + e.message);
      return undefined;
    }
    throw e;
  } finally {
    if (notebook) c.spec = undefined;
  }
}
function gpuPlanOf(f0: Expr, c: Ctx, notebook: boolean): string {
  const plain = (e: Expr): string => {
    if (!notebook) return gen(e, c);
    const sp = c.spec;
    c.spec = undefined;
    try {
      return gen(e, c);
    } finally {
      c.spec = sp;
    }
  };
  // the step as one parameter and a body (earlier arguments put in for their parameters)
  let param: string, body: Expr;
  if (f0.k === 'lam') {
    if (f0.params.length !== 1 || f0.params[0].k !== 'pvar') throw new NoGpu('lambda');
    param = f0.params[0].name;
    body = f0.body;
  } else {
    const { head, args } = spine(f0);
    const g = global(head, c),
      d = g ? c.spec!.inline(g) : undefined;
    if (!d || d.params.length !== args.length + 1) throw new NoGpu('not a definition of the right size');
    const fv = freeVars(d.body, new Set(d.params));
    if (!fv || [...fv].some(n => c.local(n))) throw new NoGpu('names');
    body = d.body;
    for (let i = 0; i < args.length; i++) {
      const b = substitute(body, d.params[i], args[i]);
      if (!b) throw new NoGpu('capture');
      body = b;
    }
    param = d.params[args.length];
  }
  type Ref = { k: 'state'; f: string } | { k: 'tmp'; t: number } | { k: 'input'; i: number };
  type V =
    | { t: 'vec'; ref: Ref }
    | { t: 'rec'; fields: Map<string, V> }
    | { t: 'state' }
    | { t: 'sparse'; i: number }
    | { t: 'lazy'; e: Expr; env: Map<string, V> };
  const inputs: string[] = [],
    inputKeys = new Map<Expr, number>();
  const uniforms: string[] = [];
  const passes: { wgsl: string; bind: string[] }[] = [];
  const stateFields = new Set<string>();
  let wholeState = false;
  // f a b with f a definition of the program: its body with the arguments put in
  const inl = (x: Expr): Expr | undefined => {
    if (x.k !== 'app') return undefined;
    const { head, args } = spine(x);
    const g = global(head, c),
      d = g ? c.spec!.inline(g) : undefined;
    if (!d || d.params.length !== args.length || !args.length) return undefined;
    const fv = freeVars(d.body, new Set(d.params));
    if (!fv || [...fv].some(n => c.local(n))) return undefined;
    let b: Expr | undefined = d.body;
    for (let i = 0; i < args.length && b; i++) b = substitute(b, d.params[i], args[i]);
    return b;
  };
  const inputOf = (e: Expr): number => {
    const code = plain(e);
    const j = inputs.indexOf(code);
    if (j >= 0) return j;
    inputs.push(code);
    return inputs.length - 1;
  };
  const uniformOf = (e: Expr): string => {
    uniforms.push(plain(e));
    const k = uniforms.length - 1;
    return `u[${k >> 2}][${k & 3}]`;
  };
  const bound = (e: Expr, env: Map<string, V>, scalars: Set<string>): boolean => {
    const fv = freeVars(e);
    if (!fv) throw new NoGpu('expression');
    return [...fv].some(n => n === param || env.has(n) || scalars.has(n));
  };

  // one pass: the vector expression e, element by element
  const materialize = (e: Expr, env: Map<string, V>): Ref => {
    const binds: { key: string; decl: string; b: string }[] = [];
    const bindOf = (key: string, b: string, ty = 'f32', rw = 'read'): string => {
      let x = binds.find(z => z.key === key);
      if (!x) {
        const name = `b${binds.length}`;
        x = { key, decl: `@group(0) @binding(${binds.length + 1}) var<storage, ${rw}> ${name}: array<${ty}>;`, b };
        binds.push(x);
      }
      return x.decl.match(/var<[^>]*> (\w+)/)![1];
    };
    const refName = (r: Ref): string =>
      r.k === 'state'
        ? bindOf('s:' + r.f, JSON.stringify({ k: 'state', f: r.f }))
        : r.k === 'tmp'
          ? bindOf('t:' + r.t, JSON.stringify({ k: 'tmp', t: r.t }))
          : bindOf('i:' + r.i, JSON.stringify({ k: 'input', i: r.i }));
    const pre: string[] = [];
    let tmpN = 0;
    const vecValue = (x: Expr, env: Map<string, V>, scalars: Map<string, string>): V | undefined => {
      if (x.k === 'var' && env.has(x.name)) return env.get(x.name);
      if (x.k === 'var' && x.name === param) return { t: 'state' };
      if (x.k === 'field') {
        const o = vecValue(x.obj, env, scalars);
        if (o?.t === 'state') {
          if (wholeState) throw new NoGpu('state');
          stateFields.add(x.label);
          return { t: 'vec', ref: { k: 'state', f: x.label } };
        }
        if (o?.t === 'rec') return o.fields.get(x.label);
      }
      return undefined;
    };
    // the element of vector expression x, in WGSL
    const el = (x: Expr, env: Map<string, V>, scalars: Map<string, string>): string => {
      const k = c.kind(x);
      if (k === 'vec') {
        if (!bound(x, env, new Set(scalars.keys()))) {
          const i = inputKeys.get(original(x)) ?? inputOf(x);
          inputKeys.set(original(x), i);
          return `${refName({ k: 'input', i })}[i]`;
        }
        const v = vecValue(x, env, scalars);
        if (v?.t === 'vec') return `${refName(v.ref)}[i]`;
        if (v?.t === 'state') {
          wholeState = true;
          if (stateFields.size) throw new NoGpu('state');
          return `${refName({ k: 'state', f: '' })}[i]`;
        }
        if (v?.t === 'lazy') return el(v.e, v.env, scalars);
        if (x.k === 'bin' && ['+', '-', '*', '/'].includes(x.op))
          return `(${el(x.l, env, scalars)} ${x.op} ${el(x.r, env, scalars)})`;
        if (x.k === 'neg') return `(-${el(x.e, env, scalars)})`;
        if (x.k === 'ann') return el(x.e, env, scalars);
        const m = x.k === 'app' ? mapForm(x, c) : undefined;
        if (m) {
          const sc = new Map(scalars);
          m.lam.params.forEach((p, j) => {
            const t = `t${tmpN++}`;
            pre.push(`let ${t} = ${el(m.vs[j], env, scalars)};`);
            if (p.k === 'pvar') sc.set(p.name, t);
          });
          return `(${el(m.lam.body, env, sc)})`;
        }
        const sp2 = x.k === 'app' ? spine(x) : undefined,
          sg = sp2 && global(sp2.head, c);
        if (sp2 && (sg === 'mulSparse' || sg === 'linalg.mulSparse') && sp2.args.length === 2) {
          const A = sp2.args[0];
          if (!isSparse(A) || bound(A, env, new Set(scalars.keys()))) throw new NoGpu('sparse');
          const ai = inputKeys.get(original(A)) ?? inputOf(A);
          inputKeys.set(original(A), ai);
          const vv = sp2.args[1];
          let vref: Ref;
          const known = vecValue(vv, env, scalars);
          if (known?.t === 'vec') vref = known.ref;
          else if (known?.t === 'state') {
            if (stateFields.size) throw new NoGpu('state');
            wholeState = true;
            vref = { k: 'state', f: '' };
          } else if (!bound(vv, env, new Set(scalars.keys()))) {
            const i = inputKeys.get(original(vv)) ?? inputOf(vv);
            inputKeys.set(original(vv), i);
            vref = { k: 'input', i };
          } else throw new NoGpu('a product with a vector computed in the same step');
          // the matrix in one buffer (a GPU program may read only a few): where the columns and the values start,
          // then each row's start, then the columns, then the values (their bits)
          const M = bindOf(`m:${ai}`, JSON.stringify({ k: 'input', i: ai }), 'u32');
          const vn = refName(vref),
            acc = `a${tmpN++}`;
          pre.push(
            `var ${acc} = 0.0; for (var q = ${M}[i + 2u]; q < ${M}[i + 3u]; q = q + 1u) { ${acc} = ${acc} + bitcast<f32>(${M}[${M}[1] + q]) * ${vn}[${M}[${M}[0] + q]]; }`
          );
          return acc;
        }
        // matchSize like v: v (the sizes were checked when the program was)
        if (sp2 && (sg === 'matchSize' || sg === 'linalg.matchSize') && sp2.args.length === 2)
          return el(sp2.args[1], env, scalars);
        const ib = inl(x);
        if (ib) return el(ib, env, scalars);
        throw new NoGpu('vector form');
      }
      // a number: from a lambda's parameters (per element), or the same for all (a uniform)
      if (x.k === 'var' && scalars.has(x.name)) return scalars.get(x.name)!;
      if (x.k === 'num') {
        if (x.imag) throw new NoGpu('complex');
        return wnum(x.v);
      }
      if (x.k === 'bool') return x.v ? 'true' : 'false';
      const sb = new Set(scalars.keys());
      if (!bound(x, env, sb)) {
        if (k !== 'num' && k !== 'prim') throw new NoGpu('value');
        if (k === 'prim') throw new NoGpu('text');
        return uniformOf(x);
      }
      if (x.k === 'bin') {
        if (x.op === '^') {
          if (x.r.k === 'num' && x.r.v === 2) {
            const a = el(x.l, env, scalars);
            const t = `t${tmpN++}`;
            pre.push(`let ${t} = ${a};`);
            return `(${t} * ${t})`;
          }
          return `pow(${el(x.l, env, scalars)}, ${el(x.r, env, scalars)})`;
        }
        if (x.op === '%') {
          const a = el(x.l, env, scalars),
            b = el(x.r, env, scalars);
          return `(${a} - ${b} * trunc(${a} / ${b}))`;
        }
        if (['+', '-', '*', '/', '<', '<=', '>', '>=', '&&', '||'].includes(x.op))
          return `(${el(x.l, env, scalars)} ${x.op} ${el(x.r, env, scalars)})`;
        if (x.op === '==' || x.op === '!=') return `(${el(x.l, env, scalars)} ${x.op} ${el(x.r, env, scalars)})`;
        throw new NoGpu('operator ' + x.op);
      }
      if (x.k === 'neg') return `(-${el(x.e, env, scalars)})`;
      if (x.k === 'ann') return el(x.e, env, scalars);
      if (x.k === 'if') return `select(${el(x.e, env, scalars)}, ${el(x.t, env, scalars)}, ${el(x.c, env, scalars)})`;
      if (x.k === 'let' && x.pat.k === 'pvar') {
        const t = `t${tmpN++}`;
        pre.push(`let ${t} = ${el(x.value, env, scalars)};`);
        const sc = new Map(scalars);
        sc.set(x.pat.name, t);
        return el(x.body, env, sc);
      }
      if (x.k === 'app') {
        const { head, args } = spine(x),
          g = global(head, c);
        if (g && WGSL_MATH[g] && args.length === 1) return `${WGSL_MATH[g]}(${el(args[0], env, scalars)})`;
        if (g && (g === 'min' || g === 'max') && args.length === 2)
          return `${g}(${el(args[0], env, scalars)}, ${el(args[1], env, scalars)})`;
        if (g === 'not' && args.length === 1) return `(!${el(args[0], env, scalars)})`;
        const ib = inl(x);
        if (ib) return el(ib, env, scalars);
      }
      throw new NoGpu('number form ' + x.k);
    };
    const expr = el(e, env, new Map());
    const outB = binds.length + 1;
    const wgsl = [
      `@group(0) @binding(0) var<uniform> u: array<vec4<f32>, ${Math.max(1, Math.ceil(uniforms.length / 4))}>;`,
      ...binds.map(b => b.decl),
      `@group(0) @binding(${outB}) var<storage, read_write> out: array<f32>;`,
      '@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3<u32>) {',
      '  let i = gid.x;',
      '  if (i >= arrayLength(&out)) { return; }',
      '  _ = u[0];', // counts as a use, so the layout always has the numbers at binding 0
      ...pre.map(p => '  ' + p),
      `  out[i] = ${expr};`,
      '}'
    ].join('\n');
    passes.push({ wgsl, bind: ['{"k":"u"}', ...binds.map(b => b.b)] });
    return { k: 'tmp', t: passes.length - 1 };
  };

  // the body: lets and records of vectors; each vector computed is one pass
  const value = (e: Expr, env: Map<string, V>): V => {
    if (e.k === 'let' && e.pat.k === 'pvar') {
      const v = value(e.value, env);
      const env2 = new Map(env);
      env2.set(e.pat.name, v.t === 'lazy' ? { t: 'vec', ref: materialize(v.e, v.env) } : v);
      return value(e.body, env2);
    }
    if (e.k === 'rec') {
      const m = new Map<string, V>();
      for (const [l, x] of e.fields) m.set(l, value(x, env));
      return { t: 'rec', fields: m };
    }
    if (e.k === 'var' && env.has(e.name)) return env.get(e.name)!;
    if (e.k === 'var' && e.name === param) return { t: 'state' };
    if (e.k === 'field') {
      const o = value(e.obj, env);
      if (o.t === 'state') {
        stateFields.add(e.label);
        return { t: 'vec', ref: { k: 'state', f: e.label } };
      }
      if (o.t === 'rec' && o.fields.has(e.label)) return o.fields.get(e.label)!;
    }
    if (c.kind(e) === 'vec') return { t: 'lazy', e, env };
    const ib = inl(e);
    if (ib) return value(ib, env);
    throw new NoGpu('body form ' + e.k);
  };
  const out = value(body, new Map());
  // the result has the state's shape: one vector, or a record of them
  const result: Record<string, number> = {};
  const done = (v: V): number => {
    if (v.t === 'lazy') {
      const r = materialize(v.e, v.env);
      return (r as { t: number }).t;
    }
    if (v.t === 'vec' && v.ref.k === 'tmp') return v.ref.t;
    if (v.t === 'vec') {
      const r = materialize({ k: 'var', name: '$copy', at: body.at } as Expr, new Map([['$copy', v]]));
      return (r as { t: number }).t;
    }
    throw new NoGpu('result');
  };
  let state: string;
  if (out.t === 'rec') {
    for (const [l, v] of out.fields) result[l] = done(v);
    for (const f of stateFields)
      if (!(f in result)) throw new NoGpu('a field of the state the step does not give back');
    state = JSON.stringify([...out.fields.keys()]);
  } else {
    result[''] = done(out);
    state = 'null';
  }
  const key = passes.map(p => p.wgsl).join('\n//\n');
  return `{key:${JSON.stringify(key)},state:${state},result:${JSON.stringify(result)},passes:[${passes.map(p => `{wgsl:${JSON.stringify(p.wgsl)},bind:[${p.bind.join(',')}]}`).join(',')}],inputs:()=>[${inputs.join(',')}],uniforms:()=>[${uniforms.join(',')}]}`;
}

export interface GenResult {
  body: string;
  env: string[];
}

/** The JS function body (over $env, $rt) computing an item's value. */
export function genItem(it: Item, g: GenEnv = {}): GenResult | undefined {
  const c = new Ctx(g);
  let expr: string;
  switch (it.k) {
    case 'def': {
      const simple = it.params.every(p => p.k === 'pvar' || p.k === 'pwild');
      // a function that calls itself in tail position: a loop, in built apps too (no stack overflow)
      if (simple && it.params.length >= 1) {
        const loop = tailLoop(it, c);
        if (loop) return loop;
      }
      if (c.spec && it.params.length >= 2 && simple) {
        // a built app: the definition's own function takes all its parameters at once (self$u); the curried one,
        // which partial applications and builtins use, calls it. Calls with every argument go straight to .u
        const self = jsName(it.name),
          k = it.params.length;
        c.push([it.name]);
        c.self = { name: it.name, arity: k };
        c.push();
        const ps = it.params.map((p, i) => (p.k === 'pvar' ? c.bind(p.name) : `_${i}`));
        const body = gen(it.body, c);
        c.pop();
        const env = [...c.env];
        const as = ps.map((_, i) => `$a${i}`);
        const cur = as.map(a => `${a}=>`).join('') + `${self}$u(${as.join(',')})`;
        return {
          body: `${destructure(env)}const ${self}$u=(${ps.join(',')})=>${wrap(body)};const ${self}=${cur};${self}.u=${self}$u;${k === 2 ? `${self}.u2=${self}$u;` : ''}return ${self}`,
          env
        };
      }
      if (!c.spec && !c.steps && simple && it.params.length >= 2) {
        // one uncurried body (self$u) and a curried function calling it, as a built app's definitions; calls
        // of itself with every argument go straight to self$u
        const self = jsName(it.name),
          k = it.params.length;
        c.push([it.name]);
        c.genSelf = { name: it.name, k, scope: (c as unknown as { scopes: unknown[] }).scopes.length - 1 };
        c.push();
        const ps = it.params.map((p, i) => (p.k === 'pvar' ? c.bind(p.name) : `_${i}`));
        const body = gen(it.body, c);
        c.pop();
        c.pop();
        c.genSelf = undefined;
        const env = [...c.env];
        const as = ps.map((_, i) => `$a${i}`);
        const cur = as.map(a => `${a}=>`).join('') + `${self}$u(${as.join(',')})`;
        return {
          body: `${destructure(env)}const ${self}$u=(${ps.join(',')})=>${wrap(body)};const ${self}=${cur};${self}.u=${self}$u;${k === 2 ? `${self}.u2=${self}$u;` : ''}return ${self}`,
          env
        };
      }
      if (it.params.length) {
        c.push([it.name]); // recursive reference to itself
        c.hidden.add(it.name);
        c.frameName = it.name;
        const lam: Expr = { k: 'lam', params: it.params, body: it.body, at: it.at };
        const self = jsName(it.name);
        expr = gen(lam, c);
        const env = [...c.env];
        return { body: `${destructure(env)}const ${self}=${expr};return ${self}`, env };
      }
      expr = c.traced(it.body, false); // x := …: the steps of its value, when tracing (its name shows the last)
      break;
    }
    case 'bind':
    case 'expr':
      expr = c.traced(it.expr, it.k === 'expr');
      break;
    default:
      return undefined;
  }
  const env = [...c.env];
  return { body: `${destructure(env)}return ${expr}`, env };
}

// ---------------------------------------------------------------- calls of itself in tail position, as a loop
// f n acc := if n == 0 then acc else f (n - 1) (acc + n): the call of f is the last thing f does, so instead of
// calling it (one stack frame per step, a stack overflow after some thousands) the parameters get the new
// values and the body runs again. Each round copies them into constants, so a function made in one round keeps
// the values it saw. Tail positions: the branches of if and match, the body of let, an annotated expression.

interface Tail {
  name: string;
  k: number;
  vars: string[];
  /** parameters that only build a list (see builders): their index -> name */
  builders: Map<number, string>;
}

/** Every use of a name in e, and whether anything in e binds it again (a let, a pattern, a lambda). */
function uses(e: unknown, name: string): { n: number; rebound: boolean } {
  let n = 0,
    rebound = false;
  const go = (x: unknown): void => {
    if (!x || typeof x !== 'object') return;
    const r = x as { k?: string; name?: string };
    if (r.k === 'var' && r.name === name) n++;
    if (r.k === 'pvar' && r.name === name) rebound = true;
    for (const v of Object.values(x)) if (v && typeof v === 'object') go(v);
  };
  go(e);
  return { n, rebound };
}

const isAppend = (e: Expr, c: Ctx): { xs: Expr; ys: Expr } | undefined => {
  const { head, args } = spine(e);
  const g = global(head, c);
  return (g === 'append' || g === 'lists.append') && args.length === 2 ? { xs: args[0], ys: args[1] } : undefined;
};

/** The parameters of a tail loop that only build a list: used just as `append p ys` (ys without p) in the
 *  call of itself, in their own place, or returned as they are. Nothing else ever sees the list, so the loop
 *  copies it once and then adds to it in place: n steps cost n, not n^2. */
function builders(it: Extract<Item, { k: 'def' }>, c: Ctx): Map<number, string> {
  const out = new Map<number, string>();
  const k = it.params.length;
  it.params.forEach((p, i) => {
    if (p.k !== 'pvar') return;
    const name = p.name;
    const all = uses(it.body, name);
    if (all.rebound || all.n === 0) return;
    let allowed = 0,
      ok = true;
    const walk = (e: Expr): void => {
      switch (e.k) {
        case 'var':
          if (e.name === name) allowed++;
          return;
        case 'app': {
          const { head, args } = spine(e);
          if (head.k === 'var' && head.name === it.name && args.length === k) {
            // the list itself, append p ys, or an if choosing between those (the test without p)
            const arg = (a: Expr): number | undefined => {
              if (a.k === 'var' && a.name === name) return 1;
              const ap = isAppend(a, c);
              if (ap && ap.xs.k === 'var' && ap.xs.name === name && uses(ap.ys, name).n === 0) return 1;
              if (a.k === 'if' && uses(a.c, name).n === 0) {
                const t = arg(a.t),
                  f = arg(a.e);
                return t !== undefined && f !== undefined ? t + f : undefined;
              }
              return uses(a, name).n === 0 ? 0 : undefined;
            };
            const got = arg(args[i]);
            if (got === undefined) ok = false;
            else allowed += got;
          }
          return;
        }
        case 'if':
          walk(e.t);
          walk(e.e);
          return;
        case 'let':
          walk(e.body);
          return;
        case 'match':
          e.arms.forEach(a => walk(a.body));
          return;
        case 'ann':
          walk(e.e);
          return;
      }
    };
    walk(it.body);
    if (ok && allowed === all.n) out.set(i, name);
  });
  return out;
}

/** Does f call itself with all k arguments in a tail position of e (not where a local of the same name hides it)? */
function hasTailSelf(e: Expr, name: string, k: number, bound: Set<string>): boolean {
  switch (e.k) {
    case 'app': {
      const { head, args } = spine(e);
      return head.k === 'var' && head.name === name && !bound.has(name) && args.length === k;
    }
    case 'if':
      return hasTailSelf(e.t, name, k, bound) || hasTailSelf(e.e, name, k, bound);
    case 'let': {
      const b = new Set(bound);
      patNames(e.pat).forEach(n => b.add(n));
      return hasTailSelf(e.body, name, k, b);
    }
    case 'match':
      return e.arms.some(a => {
        const b = new Set(bound);
        patNames(a.pat).forEach(n => b.add(n));
        return hasTailSelf(a.body, name, k, b);
      });
    case 'ann':
      return hasTailSelf(e.e, name, k, bound);
    default:
      return false;
  }
}

/** e in a tail position, as statements: return its value, or start the next round (a call of itself). */
function tailStmt(e: Expr, c: Ctx, t: Tail): string {
  switch (e.k) {
    case 'app': {
      const { head, args } = spine(e);
      if (head.k === 'var' && head.name === t.name && args.length === t.k && !shadowed(c, t.name)) {
        const built = (a: Expr, v: string): string => {
          if (a.k === 'if') return `(${gen(a.c, c)}?${built(a.t, v)}:${built(a.e, v)})`;
          const ap = isAppend(a, c);
          if (!ap) return v; // the list itself, unchanged
          const ys = ap.ys;
          const items = ys.k === 'list' && !ys.rest ? ys.items.map(y => gen(y, c)).join(',') : `...${gen(ys, c)}`;
          return `(${v}.push(${items}),${v})`;
        };
        const vals = args.map((a, i) => (t.builders.has(i) ? built(a, t.vars[i]) : gen(a, c)));
        return `{${t.vars.map((v, i) => `${v}=${vals[i]}`).join(';')};continue}`;
      }
      break;
    }
    case 'if': {
      const at = (x: Expr) => (c.steps ? `${c.stepLine((x as { at?: { line: number } }).at)};` : '');
      return `if(${gen(e.c, c)}){${at(e.t)}${tailStmt(e.t, c, t)}}else{${at(e.e)}${tailStmt(e.e, c, t)}}`;
    }
    case 'let': {
      const step = c.steps ? `${c.stepLine((e.value as { at?: { line: number } }).at ?? e.at)};` : '';
      const v = gen(e.value, c);
      if (step && e.pat.k === 'pwild') return `{${step}${v};${tailStmt(e.body, c, t)}}`;
      if (e.pat.k === 'pwild') return `{${v};${tailStmt(e.body, c, t)}}`;
      c.push();
      let pre: string;
      if (e.pat.k === 'pvar') pre = `const ${c.bind(e.pat.name)}=${v};`;
      else {
        const s = c.tmp(),
          binds: string[] = [];
        pat(e.pat, s, c, [], binds);
        pre = `const ${s}=${v};` + (binds.length ? `const ${binds.join(',')};` : '');
      }
      const body = tailStmt(e.body, c, t);
      c.pop();
      return `{${step}${pre}${body}}`;
    }
    case 'match': {
      const s = c.tmp();
      const arms = e.arms.map(a => {
        c.push();
        const conds: string[] = [],
          binds: string[] = [];
        pat(a.pat, s, c, conds, binds);
        const pre = binds.length ? `const ${binds.join(',')};` : '';
        const at = c.steps ? `${c.stepLine((a.body as { at?: { line: number } }).at)};` : '';
        const body = a.guard
          ? `if(${gen(a.guard, c)}){${at}${tailStmt(a.body, c, t)}}`
          : `${at}${tailStmt(a.body, c, t)}`;
        c.pop();
        return conds.length ? `if(${conds.join('&&')}){${pre}${body}}` : `{${pre}${body}}`;
      });
      return `{const ${s}=${gen(e.scrut, c)};${arms.join('')}return $rt.nm(${e.at.line})}`;
    }
    case 'ann':
      return tailStmt(e.e, c, t);
  }
  return `return ${gen(e, c)};`;
}

/** Is name bound by a scope above the given one (a local that hides the definition's own name)? */
function shadowedAbove(c: Ctx, name: string, own: number): boolean {
  const scopes = (c as unknown as { scopes: Set<string>[] }).scopes;
  for (let i = scopes.length - 1; i > own; i--) if (scopes[i].has(name)) return true;
  return false;
}

/** Is name bound by a scope inside the function's own (a local that hides it)? */
function shadowed(c: Ctx, name: string): boolean {
  const scopes = (c as unknown as { scopes: Set<string>[] }).scopes;
  const own = (c as unknown as { selfScope?: number }).selfScope ?? 0;
  for (let i = scopes.length - 1; i > own; i--) if (scopes[i].has(name)) return true;
  return false;
}

/** Inside a tail loop's fast copy: parameters known to hold plain numbers (checked once before the loop),
 *  and the scope they live in. Arithmetic between them and number literals is plain JavaScript there. */
const plainLoop = { names: new Set<string>(), scope: -1 };

/** Is e certainly a plain number in the fast copy of a tail loop? */
function plainNum(e: Expr, c: Ctx): boolean {
  if (plainLoop.scope < 0) return false;
  switch (e.k) {
    case 'num':
      return !e.imag;
    case 'var':
      // codegen's own names ($…) are unique, so nothing can hide them; a parameter's name could be
      if (e.name.startsWith('$')) return plainLoop.names.has(e.name);
      return plainLoop.names.has(e.name) && !!c.local(e.name) && !shadowedAbove(c, e.name, plainLoop.scope);
    case 'neg':
    case 'ann':
      return plainNum(e.e, c);
    case 'bin':
      // x ^ k with k a number written in the code: Math.pow for plain numbers, as $ar.pow does
      if (e.op === '^') return e.r.k === 'num' && !e.r.imag && plainNum(e.l, c);
      return PLAIN_ARITH.has(e.op) && plainNum(e.l, c) && plainNum(e.r, c);
    default:
      return false;
  }
}
const PLAIN_ARITH = new Set(['+', '-', '*', '/']);
const NUM_OPS = new Set(['+', '-', '*', '/', '<', '>', '<=', '>=', '==', '!=']);

/** The same test without a context, for choosing the parameters: names in `ps`, literals, + - * / */
function plainOver(e: Expr, ps: Set<string>): boolean {
  switch (e.k) {
    case 'num':
      return !e.imag;
    case 'var':
      return ps.has(e.name);
    case 'neg':
    case 'ann':
      return plainOver(e.e, ps);
    case 'bin':
      return PLAIN_ARITH.has(e.op) && plainOver(e.l, ps) && plainOver(e.r, ps);
    default:
      return false;
  }
}

/** The argument lists of e's tail calls of itself (as hasTailSelf finds them) */
function tailCalls(e: Expr, name: string, k: number, out: Expr[][] = []): Expr[][] {
  switch (e.k) {
    case 'app': {
      const { head, args } = spine(e);
      if (head.k === 'var' && head.name === name && args.length === k) out.push(args);
      break;
    }
    case 'if':
      tailCalls(e.t, name, k, out);
      tailCalls(e.e, name, k, out);
      break;
    case 'let':
      tailCalls(e.body, name, k, out);
      break;
    case 'match':
      for (const a of e.arms) tailCalls(a.body, name, k, out);
      break;
    case 'ann':
      tailCalls(e.e, name, k, out);
      break;
  }
  return out;
}

/** Does anything inside e bind one of these names again (a let, a match arm, a lambda)? */
function rebinds(e: unknown, names: Set<string>): boolean {
  if (!e || typeof e !== 'object') return false;
  if (Array.isArray(e)) return e.some(x => rebinds(x, names));
  const o = e as Record<string, unknown>;
  const pats = [o.pat, ...(Array.isArray(o.params) ? o.params : [])].filter(Boolean) as Pat[];
  for (const p of pats) if (patNames(p).some(n => names.has(n))) return true;
  for (const [key, v] of Object.entries(o))
    if (key !== 'at' && key !== 'pat' && key !== 'params' && rebinds(v, names)) return true;
  return false;
}

/** The parameters that stay plain numbers round after round: in every call of itself, the new value is made
 *  of literals and such parameters with + - * / (a fixpoint: drop the ones that fail until none do). */
function plainParams(it: Extract<Item, { k: 'def' }>): number[] {
  const names = it.params.map(p => (p.k === 'pvar' ? p.name : undefined));
  const calls = tailCalls(it.body, it.name, it.params.length);
  // evidence that it is a number at all: an operand of arithmetic or a comparison somewhere in the body
  // (a function or a list passed along unchanged would pass the fixpoint below without it)
  const operands = new Set<string>();
  const scan = (e: unknown): void => {
    if (!e || typeof e !== 'object') return;
    if (Array.isArray(e)) return e.forEach(scan);
    const o = e as Record<string, unknown>;
    if (o.k === 'bin' && NUM_OPS.has(o.op as string))
      for (const side of [o.l, o.r] as Expr[]) if (side.k === 'var') operands.add(side.name);
    for (const [key, v] of Object.entries(o)) if (key !== 'at') scan(v);
  };
  scan(it.body);
  let keep = new Set(names.flatMap((n, i) => (n && operands.has(n) ? [i] : [])));
  for (;;) {
    const ps = new Set([...keep].map(i => names[i]!));
    const next = new Set([...keep].filter(i => calls.every(args => plainOver(args[i], ps))));
    if (next.size === keep.size) break;
    keep = next;
  }
  if (!keep.size || rebinds(it.body, new Set([...keep].map(i => names[i]!)))) return [];
  return [...keep];
}

/** Fast copies of a tail loop's body above this many characters are not made: size matters too */
const PLAIN_COPY_MAX = 3000;
/** …and the copy must come out at most this fraction of the general body */
const PLAIN_COPY_RATIO = 0.75;

/** A definition that calls itself in a tail position: its body as a loop (outside built apps; see above). */
function tailLoop(it: Extract<Item, { k: 'def' }>, c: Ctx): GenResult | undefined {
  const k = it.params.length;
  const params = new Set(it.params.flatMap(p => (p.k === 'pvar' ? [p.name] : [])));
  if (params.has(it.name) || !hasTailSelf(it.body, it.name, k, params)) return undefined;
  const self = jsName(it.name);
  c.push([it.name]);
  c.hidden.add(it.name);
  (c as unknown as { selfScope?: number }).selfScope = (c as unknown as { scopes: unknown[] }).scopes.length - 1;
  c.push();
  const vars = it.params.map((_, i) => `$t${i}`);
  const ps = it.params.map((p, i) => (p.k === 'pvar' ? c.bind(p.name) : `_${i}`));
  const bs = builders(it, c);
  let body: string;
  let fast = '';
  const plain = c.steps ? [] : plainParams(it);
  // recorded tracing: each round of the loop is a place to stop, with the parameters as its locals
  const round = c.steps ? `${c.stepLine(it.at)};` : '';
  const entry = c.steps
    ? `()=>[${it.params.flatMap((p, i) => (p.k === 'pvar' ? [`[${JSON.stringify(p.name)},${vars[i]}]`] : [])).join(',')}]`
    : '';
  {
    body = tailStmt(it.body, c, { name: it.name, k, vars, builders: bs });
    // parameters that stay plain numbers: a copy of the loop for when they are (checked once, before it), where
    // their arithmetic is plain JavaScript; dual numbers (derivatives) and anything else take the general loop
    if (plain.length && body.length <= PLAIN_COPY_MAX) {
      const saved = { names: plainLoop.names, scope: plainLoop.scope };
      plainLoop.names = new Set(plain.map(i => (it.params[i] as { name: string }).name));
      plainLoop.scope = (c as unknown as { scopes: unknown[] }).scopes.length - 1;
      try {
        const fbody = tailStmt(it.body, c, { name: it.name, k, vars, builders: bs });
        const guard = plain.map(i => `typeof ${vars[i]}==="number"`).join('&&');
        // worth its size only where much of the body is arithmetic that became plain (it then comes out shorter);
        // a loop that mostly calls other functions gains little
        if (fbody.length <= body.length * PLAIN_COPY_RATIO)
          fast = `if(${guard})for(;;){const ${ps.map((p, i) => `${p}=${vars[i]}`).join(',')};${fbody}}`;
      } finally {
        plainLoop.names = saved.names;
        plainLoop.scope = saved.scope;
      }
    }
  }
  c.pop();
  c.pop();
  const env = [...c.env];
  // a list being built: copied once (the caller may still hold it), then added to in place
  const copies = [...bs.keys()].map(i => `${vars[i]}=${vars[i]}.slice();`).join('');
  const inner = `${copies}${fast}for(;;){const ${ps.map((p, i) => `${p}=${vars[i]}`).join(',')};${round}${body}}`;
  const loop = c.steps
    ? `(${vars.join(',')})=>$rt.st.f(${JSON.stringify(it.name)},${JSON.stringify(c.steps.cell)},${it.at?.line ?? 0},${entry},()=>{${inner}})`
    : `(${vars.join(',')})=>{${inner}}`;
  const as = vars.map((_, i) => `$a${i}`);
  const cur = as.map(a => `${a}=>`).join('') + `${self}$u(${as.join(',')})`;
  return {
    body: `${destructure(env)}const ${self}$u=${loop};const ${self}=${cur};${self}.u=${self}$u;${k === 2 ? `${self}.u2=${self}$u;` : ''}return ${self}`,
    env
  };
}

function destructure(env: string[]): string {
  if (!env.length) return '';
  return `const{${env.map(n => (jsName(n) === n ? n : `${key(n)}:${jsName(n)}`)).join(',')}}=$env;`;
}
