// Type inference: Hindley-Milner with levels, row-polymorphic records, and effect rows (Koka
// style: every arrow carries an effect row; an application unifies the callee's effect with the
// ambient one; a handler removes its effect from the body's row).
import { builtinMember, CLASSES, dispatchIndex, followPath, pathToClass, substTypeAst, typeHead } from './classes.js';
import { missingCase } from './exhaustive.js';
import {
  QuiriError,
  indexText,
  parseType,
  type Expr,
  type IndexPart,
  type Item,
  type Pat,
  type Pos,
  type TypeAst
} from './syntax.js';
import {
  BASE_UNITS,
  BOOL,
  DIMLESS,
  EMPTY,
  openRow,
  openOwn,
  JS,
  NUM,
  Printer,
  STR,
  UNIT,
  UNIT_ALIASES,
  UnifyError,
  con,
  enter,
  fixSkolems,
  fresh,
  freshSkolem,
  fun,
  generalize,
  needClass,
  idxSum,
  idxVar,
  instantiate,
  leave,
  mono,
  learnSize,
  numIn,
  cxIn,
  prune,
  rowParts,
  sizeOf,
  unify,
  classHook,
  unitsHook,
  unitsOfType,
  unitsVarOf,
  type IdxKind,
  type MethodInfo,
  type Scheme,
  type TVar,
  type Type
} from './types.js';
import { Q } from './solver.js';
import { showType as showTypeAst, showExpr as showExprText } from './verify.js';
import { baseName, importHint } from './modules.js';
import { DIMENSION_FNS } from './grids.js';

export type Binding =
  { kind: 'value'; scheme: Scheme; method?: MethodInfo } | { kind: 'module'; members: Map<string, Scheme> };

const LOADED = con('Loaded'),
  STORED = con('Stored');
const BUILTIN_TYPES: Record<string, number> = {
  Num: 0,
  Complex: 0,
  Shown: 0,
  Str: 0,
  Bool: 0,
  Unit: 0,
  Js: 0,
  View: 0,
  Layer: 0,
  Cebra: 0,
  Optic: 3,
  One: 0,
  Many: 0,
  List: 1,
  Promise: 1,
  Vec: 2,
  Matrix: 3,
  Grid: 2,
  Stored: 2,
  Sparse: 1,
  Size: 1,
  Dist: 1,
  Seq: 1,
  Html: 1,
  App: 0,
  Cmd: 1
};
const SIZED: Record<string, number> = { Vec: 1, Matrix: 2, Size: 1 };
/** a dimension made of one base unit */
const unitSym = (u: string): Type => ({ t: 'idx', kind: 'dim', vars: [], syms: [[u, new Q(1n)]], c: new Q(0n) });

class Scope {
  vars = new Map<string, Scheme>();
  constructor(public parent?: Scope) {}
  get(n: string): Scheme | undefined {
    return this.vars.get(n) ?? this.parent?.get(n);
  }
}

export interface ItemResult {
  kind: Item['k'];
  name?: string;
  scheme?: Scheme;
  type?: Type;
  /** names this item defines at run time (constructors, effect operations) */
  defines?: string[];
  /** a law's parameter types */
  paramTypes?: Type[];
  /** a definition without parameters, or an expression: whether computing it does nothing but compute (no IO) */
  pure?: boolean;
  /** an instance: its methods' definitions, each with the type the class gives it (sig, then def) */
  items?: Item[];
}

/** A class declared in the notebook or the prelude: its type variable, methods and laws; for each law, which of
 *  its parameters have the class's type (an instance checks the law with those parameters of its own type). */
export interface ClassInfo {
  param: string;
  methods: { name: string; ty: TypeAst }[];
  laws: Extract<Item, { k: 'law' }>[];
  /** per law, per parameter: of the class's type (true), or f a with f the class's variable (the number of
   *  arguments: the instance's type applied to that many numbers), else false */
  ofClass: (boolean | number)[][];
}

interface ResumeCtx {
  op: Type;
  result: Type;
  eff: Type;
  params: Map<string, Type>;
}

/** each expression's type, as inferred (pruned when read): a built app's code generator uses it (codegen.ts, spec) */
export const exprTypes = new WeakMap<Expr, Type>();

export class Checker {
  values = new Map<string, Binding>();
  /** classes (class Shape a = …) and, for each, the types with an instance (immutable sets: cells keep snapshots) */
  classes = new Map<string, ClassInfo>();
  instances = new Map<string, Set<string>>();
  /** the traces (e ? and e ??) met while checking the last item, with their types */
  traces: { e: Extract<Expr, { k: 'trace' }>; t: Type }[] = [];
  /** class methods met while checking an item, to find their instances once the item's types are known */
  private pendingInst: { e: Expr; t: Type; m: MethodInfo }[] = [];
  /** uses of definitions whose type needs a class of one's own (Scale a => a -> a): the type the class variable is at
   *  each, once the item is checked, lets a built program call a copy made for that type (codegen, specCopy) */
  private pendingSpec: { e: Expr; v: Type; classes: string[] }[] = [];
  /** products and quotients of operands not yet known to be numbers or vectors (resolveScales) */
  private pendingScales: { e: Extract<Expr, { k: 'bin' }>; l: Type; r: Type; res: Type }[] = [];
  /** abs x where x is not known yet: a number or a complex number, decided with the item's types */
  private pendingAbs: { arg: Type; res: Type; at: Pos; unitDefault?: boolean }[] = [];
  /** r.f with r not known yet: a record's field or a table's column (resolveScales) */
  private pendingFields: { e: Extract<Expr, { k: 'field' }>; obj: Type; res: Type }[] = [];
  /** the builtin bindings of rows and columns, whose result types come from their argument's type */
  /** the bindings of frames.rows and frames.columns (typed specially), however they are named */
  layout = new Map<Binding, 'rows' | 'columns'>();
  /** imported library modules: alias -> module */
  moduleAliases = new Map<string, string>();
  types = new Map<string, number>(Object.entries(BUILTIN_TYPES));
  /** constructors by the name written; tag: the name values carry at run time (geo.Box for a file module's) */
  ctors = new Map<string, { type: string; scheme: Scheme; arity: number; tag?: string; hidden?: string }>();
  /** a type's written name -> its name in types (a file module's Box is geo.Box) */
  typeNames = new Map<string, string>();
  /** while a file module loads: its name; its types and constructors are qualified with it */
  modulePrefix: string | undefined;
  /** while a file module with a module line loads: the types it exports, and those with their constructors */
  moduleSpec: { types: Set<string>; open: Set<string> } | undefined;
  /** a file module's types it doesn't export (geo.Hidden -> geo) */
  privateTypes = new Map<string, string>();
  /** each file module's exported values, named when one of its private constructors is used outside */
  moduleValues = new Map<string, string[]>();
  /** a constructor used outside the module that keeps it private: the error */
  private hiddenCtor(c: { type: string; hidden?: string }, at?: Pos): void {
    if (!c.hidden || c.hidden === this.modulePrefix) return;
    const fs = this.moduleValues.get(c.hidden) ?? [];
    this.err(
      `the constructors of ${c.type} are private to the module ${c.hidden}${fs.length ? `; use its functions: ${fs.join(', ')}` : ''}`,
      at
    );
  }
  /** things worth knowing that are not errors (a match missing a case); the session prints and clears them */
  warnings: { at: Pos; text: string }[] = [];
  effects = new Map<string, Map<string, Scheme>>();
  opEffect = new Map<string, string>();
  /** effect operations with a plain type (read like variables) */
  valueOps = new Map<string, Scheme>();
  /** the declared type of each effect operation, for the verifier */
  opTypes = new Map<string, TypeAst>();
  private sigs = new Map<string, TypeAst>();
  /** a hint for a name defined further down the notebook */
  laterHint?: (name: string) => string | undefined;
  /** the clause being checked: its operation's result type, the handler's result type and effects, and its state */
  private resume: (ResumeCtx | undefined)[] = [];

  // ------------------------------------------------------------ errors
  private err(msg: string, at?: Pos): never {
    throw new QuiriError(msg, at, 'TypeError');
  }

  /** A type variable in a signature means any type at all: `f : a -> b` promises a b of every type, from an a
   *  of every type. The definition was checked against the signature with its variables free to become
   *  anything; here they are held fixed (each its own type, equal to nothing else), and the definition's own
   *  type must still fit. Otherwise the signature claims more than the definition does: `bad : a -> b` with
   *  `bad x := x` only works when a and b are the same type. (Units and effects in a signature stay free.) */
  private signatureHolds(name: string, sig: TypeAst, scheme: Scheme, at: Pos): void {
    const vars = new Map<string, Type>();
    let st: Type;
    try {
      st = this.toType(sig, vars);
    } catch {
      return;
    }
    const held: string[] = [];
    for (const [n, v] of vars) {
      const p = prune(v);
      if (p.t === 'var' && !p.v.row && !p.v.idx) {
        try {
          unify(p, con(n));
          held.push(n);
        } catch {
          /* not a plain type variable */
        }
      }
    }
    if (!held.length) return;
    const shown = new Printer().scan(st).type(st);
    try {
      unify(st, instantiate(scheme));
    } catch (e) {
      if (!(e instanceof UnifyError)) return;
      const own = new Printer().scan(scheme.type).type(scheme.type);
      const any =
        held.length === 1
          ? `any type ${held[0]}`
          : `any types ${held.slice(0, -1).join(', ')} and ${held[held.length - 1]}`;
      this.err(
        `'${name}' does not have the type its signature promises: '${name} : ${shown}' means for ${any}, but the definition has the type ${own}, which is less general`,
        at
      );
    }
  }

  private unifyAt(expected: Type, found: Type, at: Pos, what: string): void {
    try {
      unify(expected, found);
    } catch (e) {
      if (!(e instanceof UnifyError)) throw e;
      const p = new Printer().scan(expected, found, e.a, e.b);
      const isGrid = (t: Type) => {
        t = prune(t);
        return t.t === 'con' && t.name === 'Grid';
      };
      if (e.missing && (isGrid(expected) || isGrid(found))) {
        // reduce .depth on a grid without depth
        const hint = suggest(e.missing.label, e.missing.present);
        this.err(
          `the grid has no dimension '${e.missing.label}'${hint ? ` (did you mean '${hint}'?)` : ''}: it has ${[...e.missing.present].sort().join(', ')}`,
          at
        );
      }
      const ab0 = [prune(e.a), prune(e.b)].map(t => (t.t === 'con' ? t.name : ''));
      if (ab0.includes('Shown'))
        // x as km is for showing
        this.err(
          `${what}: expected ${p.type(prune(expected))}, found ${p.type(prune(found))}. A value written with 'as' (x as km) is for showing only: compute with the quantity itself, and put 'as' last`,
          at
        );
      if (ab0.includes('Complex') && ab0.includes('Num'))
        // no silent widening: a real number where a complex one is expected
        this.err(
          `${what}: expected ${p.type(prune(expected))}, found ${p.type(prune(found))}. A real number becomes complex with toComplex x (or write it as 2 + 0i); a complex number gives its parts with re z and im z, and its size with abs z`,
          at
        );
      if (ab0.includes('Loaded') && ab0.includes('Stored'))
        this.err(
          `${what}: this grid is still in its file. Read it first with  name <- load grid  (select and pick before load, to read less)`,
          at
        );
      if (e.missing && /^[A-Z]/.test(e.missing.label)) {
        // effect rows share the machinery of records, but their labels are effects (capitalized): a function that
        // does an effect where the type rules it out, such as one given where <> asks for no effects at all
        this.err(
          `${what}: this may do ${e.missing.label}, which the type here does not allow. An arrow without effects means none: write <${e.missing.label}> after the arrow to allow it, or <e> where a function passes on the effects of a function it is given, as in (a -> <e> b) -> a -> <e> b`,
          at
        );
      }
      if (e.missing) {
        const hint = suggest(e.missing.label, e.missing.present);
        this.err(
          `record has no field '${e.missing.label}'${hint ? ` (did you mean '${hint}'?)` : e.missing.present.length ? ` (fields: ${e.missing.present.join(', ')})` : ''}`,
          at
        );
      }
      const notIn = /^not ([A-Z]\w*)$/.exec(e.message ?? '');
      if (notIn) {
        // a type outside a class: say which types are in it
        const c = notIn[1],
          ty = new Printer().type(prune(e.b));
        const own = [...(this.instances.get(c) ?? [])];
        const members = CLASSES[c]
          ? CLASSES[c].split(':')[0] + (own.length ? `, and ${own.join(', ')}` : '')
          : own.length
            ? own.join(', ')
            : 'no type yet';
        this.err(
          `${what}: ${ty} is not in class ${c} (its members: ${members}${CLASSES[c] ? '' : `; add one with ${ty.split(' ')[0]} is ${c} = …`})`,
          at
        );
      }
      if (e.message) this.err(`${what}: ${e.message}`, at);
      const inner =
        prune(e.a) !== prune(expected) || prune(e.b) !== prune(found) ? ` (${p.type(e.a)} vs ${p.type(e.b)})` : '';
      const ab = [prune(e.a), prune(e.b)].map(t => (t.t === 'con' ? t.name : ''));
      const optic =
        ab.includes('One') && ab.includes('Many')
          ? '. This optic can focus on several values (or none): use listOf to get them all, or over and set to change them'
          : '';
      // a function written for numbers, given a vector, matrix or record of numbers: its signature could ask for any
      // Additive type instead
      const pe = prune(expected),
        pf = prune(found);
      const addable = (t: Type) =>
        (t.t === 'con' && (t.name === 'Vec' || t.name === 'Matrix' || t.name === 'Complex')) || t.t === 'rec';
      const cls =
        what.startsWith('argument of') && pe.t === 'con' && pe.name === 'Num' && addable(pf)
          ? `. ${what.slice('argument of '.length)} takes numbers only: a signature like a -> a where a is Additive takes vectors, matrices and records of numbers as well (with + - and sum)`
          : '';
      this.err(`${what}: expected ${p.type(expected)}, found ${p.type(found)}${inner}${optic}${cls}`, at);
    }
  }

  // ------------------------------------------------------------ type annotations
  toType(ast: TypeAst, vars = new Map<string, Type>()): Type {
    const KIND = { dim: 'unit', size: 'size' } as const;
    const v = (name: string, row: boolean, idx?: IdxKind) => {
      if (!vars.has(name)) vars.set(name, idx ? idxVar(idx) : fresh(row));
      const t = vars.get(name)!,
        k = t.t === 'var' ? t.v.idx : undefined;
      if (k !== idx)
        this.err(`'${name}' is used both as a ${k ? KIND[k] : 'type'} and as a ${idx ? KIND[idx] : 'type'}`);
      return t;
    };
    const go = (a: TypeAst): Type => {
      switch (a.k) {
        case 'tvar':
          return v(a.name, false);
        case 'tcon': {
          // f a (an applied type variable); once f is replaced by a type (an instance's List), List a
          if (a.name === '$app') {
            const [h, ...rest] = a.args;
            if (h.k === 'tcon' && h.name !== '$app') return go({ ...h, args: [...h.args, ...rest] });
            return { t: 'con', name: '$app', args: a.args.map(go) };
          }
          if (a.name === 'Num') return a.args.length === 1 && a.args[0].k === 'tunit' ? numIn(go(a.args[0])) : NUM;
          if (a.name === 'Complex') return a.args.length === 1 && a.args[0].k === 'tunit' ? cxIn(go(a.args[0])) : CX;
          const canon = this.typeNames.get(a.name);
          if (canon) return go({ ...a, name: canon });
          const owner = this.privateTypes.get(a.name);
          if (owner && owner !== this.modulePrefix)
            this.err(`the type ${a.name} is private to the module ${owner} (its module line doesn't export it)`);
          const arity = this.types.get(a.name);
          if (arity === undefined) this.err(`unknown type '${a.name}'${hintFor(a.name, [...this.types.keys()])}`);
          if (arity !== a.args.length) this.err(`type '${a.name}' takes ${arity} argument(s), got ${a.args.length}`);
          a.args.forEach((x, i) => {
            if (i < (SIZED[a.name] ?? 0) !== (x.k === 'tsize'))
              this.err(
                i < (SIZED[a.name] ?? 0)
                  ? `the ${['first', 'second'][i]} argument of '${a.name}' is a size`
                  : `a size cannot stand here`
              );
          });
          // a grid in memory or still in its file: one type with a hidden third argument (Loaded or Stored)
          if (a.name === 'Grid' || a.name === 'Stored')
            return con('Grid', go(a.args[0]), go(a.args[1]), a.name === 'Stored' ? STORED : LOADED);
          return con(a.name, ...a.args.map(go));
        }
        case 'tunit': {
          const parts: [Type, Q][] = [];
          for (const [name, n, d] of a.factors) {
            const e = new Q(BigInt(n), BigInt(d));
            if (name.startsWith('units ')) {
              // units a: the units of the numbers inside the type a
              const of = name.slice(6);
              if (/^[a-z]\w*$/.test(of)) {
                const tv = prune(v(of, false));
                if (tv.t !== 'var') this.err(`units ${of}: name a type variable`);
                parts.push([unitsVarOf((tv as { v: TVar }).v), e]);
              } else {
                // units (Vec 2 Num<m>), as an instance's method types say it
                try {
                  parts.push([unitsOfType(this.toType(parseType(of), vars)), e]);
                } catch (err) {
                  if (err instanceof UnifyError) this.err(`${of} ${err.message}`);
                  throw err;
                }
              }
              continue;
            }
            if (BASE_UNITS.includes(name)) parts.push([unitSym(name), e]);
            else if (UNIT_ALIASES[name])
              for (const [u, k] of Object.entries(UNIT_ALIASES[name])) parts.push([unitSym(u), e.mul(Q.of(k))]);
            else if (/^[a-z]/.test(name)) parts.push([v(name, false, 'dim'), e]);
            else
              this.err(
                `unknown unit '${name}': types use the SI base units ${BASE_UNITS.join(', ')} and ${Object.keys(UNIT_ALIASES).join(', ')}`
              );
          }
          return parts.length ? idxSum('dim', parts) : DIMLESS;
        }
        case 'tsize': {
          const parts: [Type, number][] = a.terms.map(([name, q, unknown]) => {
            if (!unknown) return [v(name, false, 'size'), q];
            const key = `?${name}`; // one unknown size per name in a signature
            if (!vars.has(key))
              vars.set(key, { t: 'idx', kind: 'size', vars: [], syms: [[freshSkolem(), new Q(1n)]], c: new Q(0n) });
            return [vars.get(key)!, q];
          });
          return idxSum('size', parts, a.c);
        }
        case 'tfun': {
          // an arrow says its effects: none written (or <>) is none at all, <Fail> exactly Fail, <Fail | e> Fail and
          // whatever e is (effects passing through from a function given as an argument)
          let eff: Type = a.eff?.tail ? v(a.eff.tail, true) : EMPTY;
          for (const l of [...(a.eff?.labels ?? [])].reverse()) {
            if (l !== 'IO' && !this.effects.has(l)) this.err(`unknown effect '${l}'`);
            eff = { t: 'ext', label: l, type: con(l), rest: eff };
          }
          return { t: 'fun', from: go(a.from), eff, to: go(a.to) };
        }
        case 'trec': {
          let row: Type = a.tail ? v(a.tail, true) : EMPTY;
          for (const [l, t] of [...a.fields].reverse()) row = { t: 'ext', label: l, type: go(t), rest: row };
          return { t: 'rec', row };
        }
        case 'tref':
          return go(a.base); // refinements are checked by the verifier, not by inference
        case 'tbind':
          return go(a.ty);
        case 'tcls': {
          const t = go(a.ty);
          for (const [c, name] of a.cls) {
            if (!CLASSES[c] && !this.classes.has(c))
              this.err(
                `unknown class '${c}': the classes are ${[...new Set([...Object.keys(CLASSES), ...this.classes.keys()])].join(', ')}`
              );
            needClass(v(name, false), c);
          }
          return t;
        }
      }
    };
    return go(ast);
  }

  /** A scheme from an annotation, generalized over its variables. */
  schemeOf(ast: TypeAst): Scheme {
    enter();
    const t = this.toType(ast);
    leave();
    return generalize(t);
  }

  /** A parameter that takes a computation for later (\-> a) delays its argument: earth (fallTime 20)
   *  is earth (\-> fallTime 20). An argument that already is one is passed as it is: a lambda, or a
   *  name whose type is a function (or not known yet, like a parameter passed on). */
  private delayArg(e: Extract<Expr, { k: 'app' }>, tf: Type, scope: Scope): void {
    if (tf.t !== 'fun') return;
    const want = prune(tf.from);
    if (want.t !== 'fun') return;
    const from = prune(want.from);
    if (!(from.t === 'con' && from.name === 'Unit' && !from.args.length)) return;
    const a = e.arg;
    if (a.k === 'lam' || a.k === 'handler') return;
    if (a.k === 'var' && !this.valueOps.has(a.name)) {
      const b = this.values.get(a.name);
      const s = scope.get(a.name) ?? (b?.kind === 'value' ? b.scheme : undefined);
      if (s) {
        const t = prune(s.type);
        if (t.t === 'fun' || t.t === 'var') return;
      }
    }
    e.arg = { k: 'lam', params: [{ k: 'pwild', at: a.at, unit: true }], body: a, at: a.at } as Expr;
  }

  // ------------------------------------------------------------ patterns
  private pat(p: Pat, t: Type, scope: Scope): void {
    switch (p.k) {
      case 'pwild':
        if (p.unit) this.unifyAt(t, UNIT, p.at, 'the pattern ()');
        return;
      case 'pvar':
        this.probe?.push({ at: p.at, t, name: p.name });
        if (scope.vars.has(p.name)) this.err(`'${p.name}' is bound twice in this pattern`, p.at);
        scope.vars.set(p.name, mono(t));
        return;
      case 'plit':
        this.unifyAt(t, typeof p.v === 'number' ? NUM : typeof p.v === 'string' ? STR : BOOL, p.at, 'pattern');
        return;
      case 'pcon': {
        const c = this.ctors.get(p.name);
        if (!c) this.err(`unknown constructor '${p.name}'${hintFor(p.name, [...this.ctors.keys()])}`, p.at);
        this.hiddenCtor(c, p.at);
        if (c.tag) p.name = c.tag; // one name for a constructor from here on (codegen, missing cases)
        if (c.arity !== p.args.length)
          this.err(`constructor '${p.name}' takes ${c.arity} argument(s), got ${p.args.length}`, p.at);
        let ct = instantiate(c.scheme);
        for (const a of p.args) {
          const f = prune(ct) as Extract<Type, { t: 'fun' }>;
          this.pat(a, f.from, scope);
          ct = f.to;
        }
        this.unifyAt(t, ct, p.at, 'pattern');
        return;
      }
      case 'plist': {
        const el = fresh();
        this.unifyAt(t, con('List', el), p.at, 'list pattern');
        p.items.forEach(i => this.pat(i, el, scope));
        if (p.rest) scope.vars.set(p.rest, mono(con('List', el)));
        return;
      }
      case 'prec': {
        let row: Type = fresh(true);
        const fts: [Pat, Type][] = [];
        for (const [l, fp] of [...p.fields].reverse()) {
          const ft = fresh();
          fts.push([fp, ft]);
          row = { t: 'ext', label: l, type: ft, rest: row };
        }
        this.unifyAt(t, { t: 'rec', row }, p.at, 'record pattern');
        for (const [fp, ft] of fts) this.pat(fp, ft, scope);
      }
    }
  }

  // ------------------------------------------------------------ expressions
  /** While set, every expression's type and every bound name is recorded here (for showing types on tap). */
  probe?: { at: Pos; t: Type; e?: Expr; name?: string }[];
  infer(e: Expr, scope: Scope, eff: Type): Type {
    const t = this.inferNode(e, scope, eff);
    exprTypes.set(e, t);
    this.probe?.push({ at: e.at, t, e });
    return t;
  }
  private inferNode(e: Expr, scope: Scope, eff: Type): Type {
    switch (e.k) {
      case 'num':
        return e.imag ? CX : e.v === 0 ? numIn(idxVar('dim')) : NUM; // 0 has every unit: x > 0, x + 0
      case 'str':
        return STR;
      case 'bool':
        return BOOL;
      case 'unit':
        return UNIT;
      case 'var': {
        const s = scope.get(e.name);
        if (s) return openOwn(instantiate(s));
        const vop = this.valueOps.get(e.name);
        if (vop) {
          // reading a value operation asks the nearest handler
          const E = this.opEffect.get(e.name)!;
          this.unifyAt(eff, { t: 'ext', label: E, type: con(E), rest: fresh(true) }, e.at, `'${e.name}'`);
          return instantiate(vop);
        }
        const b = this.values.get(e.name);
        if (!b) {
          const op = this.opEffect.get(e.name);
          this.err(
            `unknown name '${e.name}'${op ? '' : (this.laterHint?.(e.name) ?? importHint(e.name, this.moduleAliases) ?? hintFor(e.name, [...this.values.keys()].filter(n => !n.includes('.')).concat(allNames(scope))))}`,
            e.at
          );
        }
        if (b.kind === 'module') this.err(`'${e.name}' is a JavaScript module: use ${e.name}.member`, e.at);
        const seen = b.method ? undefined : this.classVarsOf(b.scheme);
        const ti = instantiate(b.scheme, seen);
        if (seen) this.noteSpec(e, b.scheme, seen);
        if (b.method) this.pendingInst.push({ e, t: followPath(ti, b.method.path), m: b.method });
        return openOwn(ti);
      }
      case 'con': {
        if (
          !this.ctors.has(e.name) &&
          (this.values.has(e.name) || this.valueOps.has(e.name)) &&
          this.opEffect.has(e.name)
        ) {
          (e as any).k = 'var'; // an operation: asked like a function (Fail "empty") or read like a value (Gravity)
          return this.inferNode(e, scope, eff);
        }
        const c = this.ctors.get(e.name);
        if (!c) this.err(`unknown constructor '${e.name}'${hintFor(e.name, [...this.ctors.keys()])}`, e.at);
        this.hiddenCtor(c, e.at);
        if (c.tag) e.name = c.tag;
        return instantiate(c.scheme);
      }
      case 'lam': {
        const inner = new Scope(scope);
        // a definition with a signature: its parameters have the signature's types before the body is read,
        // so that what depends on them (v / norm v with v a vector) is resolved with them known
        let want = (e as { expect?: Type }).expect && prune((e as { expect?: Type }).expect!);
        const ps = e.params.map(p => {
          const t: Type = p.k === 'pwild' && p.unit ? UNIT : fresh();
          if (p.k === 'pwild' && p.short) this.pendingAbs.push({ arg: t, res: UNIT, at: p.at, unitDefault: true }); // \-> e: Unit unless the use says what it ignores
          if (want && want.t === 'fun') {
            unify(t, want.from);
            want = prune(want.to);
          } else want = undefined;
          this.pat(p, t, inner);
          return t;
        });
        const bodyEff = fresh(true);
        const body = this.infer(e.body, inner, bodyEff); // resume inside a lambda: the clause keeps the rest for later
        let t = body;
        ps.reverse().forEach((pt, i) => {
          t = { t: 'fun', from: pt, eff: i === 0 ? bodyEff : fresh(true), to: t };
        });
        return t;
      }
      case 'app': {
        const gt = this.gridApp(e, scope, eff) ?? this.tableApp(e, scope, eff) ?? this.normApp(e, scope, eff);
        if (gt) return gt;
        const lay =
          e.fn.k === 'var' && !scope.get(e.fn.name) ? this.layout.get(this.values.get(e.fn.name)!) : undefined;
        if (lay) {
          const ta = this.infer(e.arg, scope, eff);
          return lay === 'rows' ? this.rowsType(ta, e.arg.at) : this.columnsType(ta, e.arg.at);
        }
        if (
          e.fn.k === 'var' &&
          !scope.get(e.fn.name) &&
          this.values.get(e.fn.name) === this.values.get('optics.lens') &&
          !(e.arg.k === 'lam' && e.arg.acc)
        )
          this.err('lens needs a field path, such as lens .mu1.e', e.arg.at);
        const tf = prune(this.infer(e.fn, scope, eff));
        this.delayArg(e, tf, scope);
        const ta = this.infer(e.arg, scope, eff);
        // a vector or matrix written out has known sizes: vec [1, 2, 3] : Vec 3 Num
        if (
          e.fn.k === 'var' &&
          !scope.get(e.fn.name) &&
          ['vec', 'matrix', 'fromRows', 'fromColumns'].includes(baseName(e.fn.name)) &&
          e.arg.k === 'list' &&
          tf.t === 'fun'
        ) {
          const lit = e.arg;
          const rt = prune(tf.to);
          const fname = baseName(e.fn.name);
          if (rt.t === 'con' && fname === 'fromRows') learnSize(rt.args[0], lit.items.length);
          if (rt.t === 'con' && fname === 'fromColumns') learnSize(rt.args[1], lit.items.length);
          if (rt.t === 'con' && fname === 'vec') learnSize(rt.args[0], lit.items.length);
          if (rt.t === 'con' && fname === 'matrix' && lit.items.every(r => r.k === 'list')) {
            const widths = lit.items.map(r => (r as Extract<Expr, { k: 'list' }>).items.length);
            const bad = widths.findIndex(w => w !== widths[0]);
            if (bad > 0)
              this.err(`matrix: row ${bad} has ${widths[bad]} entries, row 0 has ${widths[0]}`, lit.items[bad].at);
            learnSize(rt.args[0], widths.length);
            if (widths.length) learnSize(rt.args[1], widths[0]);
          }
        }
        // a number where a Size is expected becomes the size: one the checker can work out (a literal, or a name
        // defined from literals) gives that size; any other, a size known only when the code runs
        const sizeParam = tf.t === 'fun' ? prune(tf.from) : undefined;
        if (
          sizeParam &&
          sizeParam.t === 'con' &&
          sizeParam.name === 'Size' &&
          !(prune(ta).t === 'con' && (prune(ta) as { name: string }).name === 'Size')
        ) {
          const k = this.staticSize(e.arg, scope);
          this.unifyAt(
            sizeParam.args[0],
            k !== undefined
              ? sizeOf(k)
              : { t: 'idx', kind: 'size', vars: [], syms: [[freshSkolem(), Q.of(1)]], c: Q.of(0) },
            e.arg.at,
            `size given to ${describe(e.fn)}`
          );
        }
        if (tf.t === 'fun') {
          this.unifyAt(tf.from, ta, e.arg.at, `argument of ${describe(e.fn)}`);
          this.unifyAt(eff, openRow(tf.eff), e.at, 'effect');
          return tf.to;
        }
        if (e.fn.k === 'num' || (e.fn.k === 'app' && headNum(e.fn)))
          this.err(
            'a number cannot take arguments: to pass a negative number, put it in parentheses, like f (-3)',
            e.at
          );
        if (tf.t === 'con')
          this.err(`${describe(e.fn)} is not a function (it has type ${new Printer().scan(tf).type(tf)})`, e.at);
        const r = fresh();
        this.unifyAt(tf, { t: 'fun', from: ta, eff, to: r }, e.at, 'application');
        return r;
      }
      case 'let': {
        enter();
        const tv = this.infer(e.value, scope, eff);
        if (e.pat.k === 'pvar' && isValue(e.value)) this.resolveScales();
        leave();
        const inner = new Scope(scope);
        if (e.pat.k === 'pvar' && isValue(e.value)) inner.vars.set(e.pat.name, generalize(tv));
        else this.pat(e.pat, tv, inner);
        return this.infer(e.body, inner, eff);
      }
      case 'if': {
        this.unifyAt(BOOL, this.infer(e.c, scope, eff), e.c.at, 'condition');
        const t = this.infer(e.t, scope, eff);
        this.unifyAt(t, this.infer(e.e, scope, eff), e.e.at, "'else' branch");
        return t;
      }
      case 'match': {
        const ts = this.infer(e.scrut, scope, eff);
        const r = fresh();
        for (const arm of e.arms) {
          const inner = new Scope(scope);
          this.pat(arm.pat, ts, inner);
          if (arm.guard) this.unifyAt(BOOL, this.infer(arm.guard, inner, eff), arm.guard.at, 'guard');
          this.unifyAt(r, this.infer(arm.body, inner, eff), arm.body.at, 'match arm');
        }
        const gap = missingCase(
          e.arms.map(a => ({ pat: a.pat, guarded: !!a.guard })),
          c => {
            const t = this.ctors.get(c)?.type;
            return t === undefined
              ? undefined
              : [...this.ctors]
                  .filter(([n, v]) => v.type === t && (v.tag ?? n) === n)
                  .map(([name, v]) => ({ name, arity: v.arity }));
          }
        );
        if (gap)
          this.warnings.push({
            at: e.at,
            text: `this match has no case for ${gap} (line ${e.at.line}); given one, it stops with 'no match'`
          });
        return r;
      }
      case 'rec': {
        const seen = new Set<string>();
        let row: Type = EMPTY;
        for (const [l, v] of [...e.fields].reverse()) {
          if (seen.has(l)) this.err(`duplicate field '${l}'`, e.at);
          seen.add(l);
          row = { t: 'ext', label: l, type: this.infer(v, scope, eff), rest: row };
        }
        return { t: 'rec', row: reverseRow(row) };
      }
      case 'with':
        return this.withFields(e, scope, eff);
      case 'index':
        return this.indexed(e, scope, eff);
      case 'without': {
        const tb = this.infer(e.base, scope, eff);
        const rest = fresh(true, new Set(e.labels));
        let inRow: Type = rest;
        for (const l of e.labels) inRow = { t: 'ext', label: l, type: fresh(), rest: inRow };
        try {
          unify({ t: 'rec', row: inRow }, tb);
        } catch (x) {
          if (!(x instanceof UnifyError)) throw x;
          if (x.missing)
            this.err(
              `there is no field '${x.missing.label}' to remove${hintFor(x.missing.label, x.missing.present)}`,
              e.at
            );
          this.unifyAt({ t: 'rec', row: inRow }, tb, e.base.at, 'record');
        }
        return { t: 'rec', row: rest };
      }
      case 'open':
        return this.err(`'${e.module}' is not an imported module, so ${e.module}.( ... ) can't open it`, e.at);
      case 'field': {
        if (e.obj.k === 'var' && !scope.get(e.obj.name)) {
          const b = this.values.get(e.obj.name);
          if (b?.kind === 'module') {
            const m = b.members.get(e.label);
            if (!m)
              this.err(
                `module '${e.obj.name}' has no export '${e.label}'${hintFor(e.label, [...b.members.keys()])}`,
                e.at
              );
            return instantiate(m);
          }
        }
        const to = this.infer(e.obj, scope, eff);
        const pt = prune(to);
        // a list of records is a table: planets.moons is its column, the field of each row (map .moons planets);
        // when it is not known yet whether this is a record or a list, the item's types decide (resolveScales)
        if (open(pt)) {
          const res = fresh();
          this.pendingFields.push({ e, obj: to, res });
          return res;
        }
        return this.fieldType(e, to);
      }
      case 'list': {
        const el = fresh();
        for (const i of e.items) this.unifyAt(el, this.infer(i, scope, eff), i.at, 'list element');
        if (e.rest) this.unifyAt(con('List', el), this.infer(e.rest, scope, eff), e.rest.at, "the list after '..'");
        return con('List', el);
      }
      case 'bin': {
        // sizes add, subtract, and scale by a known number: k + 1 : Size (n + 1) when k : Size n; anything else
        // with a size is a plain number
        const l0 = this.infer(e.l, scope, eff),
          r0 = this.infer(e.r, scope, eff);
        const sizeIdx = (t: Type, x: Expr): Type | undefined => {
          const p = prune(t);
          if (p.t === 'con' && p.name === 'Size') return p.args[0];
          const k = this.staticNum(x, scope);
          return k !== undefined && Number.isInteger(k) ? sizeOf(k) : undefined;
        };
        const isSize = (t: Type) => {
          const p = prune(t);
          return p.t === 'con' && p.name === 'Size';
        };
        if ((isSize(l0) || isSize(r0)) && (e.op === '+' || e.op === '-' || e.op === '*')) {
          const a = sizeIdx(l0, e.l),
            b = sizeIdx(r0, e.r);
          if (a && b && (e.op !== '*' || !isSize(l0) || !isSize(r0))) {
            if (e.op === '+')
              return con(
                'Size',
                idxSum('size', [
                  [a, 1],
                  [b, 1]
                ])
              );
            if (e.op === '-')
              return con(
                'Size',
                idxSum('size', [
                  [a, 1],
                  [b, -1]
                ])
              );
            const k = isSize(l0) ? this.staticNum(e.r, scope)! : this.staticNum(e.l, scope)!;
            return con('Size', idxSum('size', [[isSize(l0) ? a : b, k]]));
          }
        }
        const asNum = (t: Type): Type => (isSize(t) ? NUM : t);
        const l = asNum(l0),
          r = asNum(r0);
        switch (e.op) {
          case '+':
          case '-':
          case '%': {
            // the same units on both sides
            // vectors and matrices add element by element; so does anything already known to be Additive (classes.ts)
            const pl = prune(l),
              pr = prune(r);
            // operands not known yet (a row's field, a parameter): numbers or vectors? decided with the item's types (resolveScales)
            if (e.op !== '%' && (isCx(pl) || isCx(pr)) && !scalable(pl) && !scalable(pr))
              return this.complexOp(e, l, r, 1); // complex numbers: 1 + 2i
            if (e.op !== '%' && !additive(pl) && !additive(pr) && (open(pl) || open(pr))) {
              const res = fresh();
              this.pendingScales.push({ e, l, r, res });
              return res;
            }
            if (e.op !== '%' && (additive(pl) || additive(pr))) {
              this.unifyAt(l, r, e.r.at, `right of '${e.op}'`);
              try {
                needClass(l, 'Additive');
              } catch {
                const pt = prune(l);
                this.err(
                  `'${e.op}' adds ${ADDS}, not ${new Printer().type(pt)}${pt.t === 'con' && (pt.name === 'Str' || pt.name === 'List') && e.op === '+' ? ` (to join ${pt.name === 'Str' ? 'text' : 'lists'}, write ++)` : ''}`,
                  e.at
                );
              }
              return l;
            }
            const d = numIn(idxVar('dim'));
            this.unifyAt(d, l, e.l.at, `left of '${e.op}'`);
            this.unifyAt(d, r, e.r.at, `right of '${e.op}'`);
            return d;
          }
          case '*':
          case '/': {
            // units multiply or divide
            // a number scales a vector, a matrix or a record of numbers: 2 * v, v / 2 (its units multiply each element's)
            const pl = prune(l),
              pr = prune(r);
            // not known yet whether an operand is a number or a vector (a parameter): decided once the item's types are
            // known (a signature, or a later use), before its type is generalized; if still open then, numbers
            if ((isCx(pl) || isCx(pr)) && !scalable(pl) && !scalable(pr) && !open(pl) && !open(pr))
              return this.complexOp(e, l, r, e.op === '*' ? 1 : -1); // an open side may be a vector: decided below
            if (!scalable(pl) && !scalable(pr) && (open(pl) || open(pr))) {
              const res = fresh();
              this.pendingScales.push({ e, l, r, res });
              return res;
            }
            if (scalable(pl) || (e.op === '*' && scalable(pr))) {
              const onLeft = scalable(pl);
              if (onLeft && e.op === '*' && scalable(pr))
                this.err(
                  `'*' between two ${pl.t === 'rec' ? 'records' : pl.t === 'con' ? (pl.name === 'Vec' ? 'vectors' : 'matrices') : 'values'}: write dot u v for a dot product, matmul for a matrix product`,
                  e.at
                );
              const ds = idxVar('dim');
              const k = onLeft ? r : l,
                cx = isCx(prune(k)); // a complex number scales too: its result is complex
              this.unifyAt(
                cx ? cxIn(ds) : numIn(ds),
                k,
                onLeft ? e.r.at : e.l.at,
                `${onLeft ? 'right' : 'left'} of '${e.op}' (a number, which scales each element)`
              );
              return this.scaled(onLeft ? pl : pr, ds, e.op === '*' ? 1 : -1, onLeft ? e.l.at : e.r.at, cx);
            }
            const dl = idxVar('dim'),
              dr = idxVar('dim');
            this.unifyAt(numIn(dl), l, e.l.at, `left of '${e.op}'`);
            this.unifyAt(numIn(dr), r, e.r.at, `right of '${e.op}'`);
            return numIn(
              idxSum('dim', [
                [dl, 1],
                [dr, e.op === '*' ? 1 : -1]
              ])
            );
          }
          case '^': {
            // a power: units too, when the exponent is a number written out
            // the exponent: a number written out, or a fraction of numbers (x ^ (-8 / 3)), exactly
            const exact = (x: Expr): Q | undefined => {
              if (x.k === 'num') return Number.isFinite(x.v) ? Q.of(x.v) : undefined;
              if (x.k === 'neg') {
                const v = exact(x.e);
                return v && v.neg();
              }
              if (x.k === 'bin' && ['+', '-', '*', '/'].includes(x.op)) {
                const a = exact(x.l),
                  b = exact(x.r);
                if (!a || !b) return undefined;
                if (x.op === '/' && b.isZero()) return undefined;
                return x.op === '+' ? a.add(b) : x.op === '-' ? a.sub(b) : x.op === '*' ? a.mul(b) : a.div(b);
              }
              return undefined;
            };
            if (isCx(prune(l))) {
              // a complex number to a power: z ^ 2; units only for a power written out
              const q0 = exact(e.r),
                d0 = idxVar('dim');
              this.unifyAt(NUM, r, e.r.at, "right of '^'");
              if (!q0) {
                this.unifyAt(CX, l, e.l.at, "left of '^' (for a power with units, write the exponent as a number)");
                return CX;
              }
              this.unifyAt(cxIn(d0), l, e.l.at, "left of '^'");
              return cxIn(idxSum('dim', [[d0, q0]]));
            }
            const q = exact(e.r);
            const k = q && q.toNumber();
            if (q === undefined || k === undefined || !Number.isFinite(k)) {
              this.unifyAt(NUM, l, e.l.at, "left of '^' (for a power with units, write the exponent as a number)");
              this.unifyAt(NUM, r, e.r.at, "right of '^'");
              return NUM;
            }
            const d = idxVar('dim');
            this.unifyAt(numIn(d), l, e.l.at, "left of '^'");
            this.unifyAt(NUM, r, e.r.at, "right of '^'");
            return numIn(idxSum('dim', [[d, q]]));
          }
          case '++': {
            // joins text, lists, and types with an instance of Combine (its concatenate)
            this.unifyAt(l, r, e.r.at, "right of '++'");
            try {
              needClass(l, 'Combine');
            } catch {
              this.err(
                `'++' joins text, lists and types with a Combine instance, not ${new Printer().type(prune(l))}${additive(prune(l)) || (prune(l).t === 'con' && (prune(l) as { name: string }).name === 'Num') ? ' (to add, write +)' : ''}`,
                e.at
              );
            }
            return l;
          }
          case '&&':
          case '||':
            this.unifyAt(BOOL, l, e.l.at, `left of '${e.op}'`);
            this.unifyAt(BOOL, r, e.r.at, `right of '${e.op}'`);
            return BOOL;
          default:
            this.unifyAt(l, r, e.r.at, `right of '${e.op}'`);
            if (e.op !== '==' && e.op !== '!=' && e.op !== 'implies') {
              // order: numbers and text (classes.ts)
              try {
                needClass(l, 'Ordered');
              } catch {
                this.err(`'${e.op}' compares numbers or text, not ${new Printer().type(prune(l))}`, e.at);
              }
            }
            return BOOL;
        }
      }
      case 'neg': {
        const t = this.infer(e.e, scope, eff),
          p = prune(t);
        if (additive(p)) {
          try {
            needClass(t, 'Additive');
          } catch {
            this.err(`'-' negates ${ADDS}, not ${new Printer().type(p)}`, e.at);
          }
          return t;
        }
        const d = numIn(idxVar('dim'));
        this.unifyAt(d, t, e.at, 'negation');
        return d;
      }
      case 'trace': {
        // e ? / e ??: the type here, for the session to show
        const t = this.infer(e.e, scope, eff);
        this.traces.push({ e, t });
        return t;
      }
      case 'ann': {
        const t = this.toType(e.ty);
        this.unifyAt(t, this.infer(e.e, scope, eff), e.at, 'annotation');
        return t;
      }
      case 'resume': {
        // resume v: continue the handled computation with v; its value is what the handler returns
        const r = this.resume[this.resume.length - 1];
        if (!r) this.err("'resume' is only allowed in a handler clause", e.at);
        this.unifyAt(r!.op, this.infer(e.e, scope, eff), e.e.at, 'resume value');
        for (const u of e.updates ?? []) {
          const t = r!.params.get(u.name);
          if (!t)
            this.err(
              r!.params.size
                ? `the handler keeps ${[...r!.params.keys()].map(n => `'${n}'`).join(', ')}, not '${u.name}'`
                : `'resume ... with ${u.name} = ...' needs a handler that keeps '${u.name}': handler (${u.name} = ...)`,
              u.at
            );
          this.unifyAt(t!, this.infer(u.value, scope, eff), u.value.at, `new value of '${u.name}'`);
        }
        try {
          unify(eff, r!.eff);
        } catch {
          this.err('resume continues the handled computation, whose effects this code cannot do here', e.at);
        }
        return r!.result;
      }
      case 'handle':
        return this.handle(e, scope, eff);
      case 'handler':
        return this.handlerValue(e, scope);
    }
  }

  /** { r with x = .. (change), +y = .. (add) }; removals (-z) are a 'without' inside */
  /** xs[i], xs[a..b], m[i, j], m[i, ..], m[.., j]: by the type of what is indexed, the built-in it stands for (nth,
   *  slice, vat, vslice, charAt, substring, entry, row, column), checked with its bounds like any call of it. The
   *  node becomes let $ixN = xs in <that call>, so what is indexed is worked out once. */
  private ixCount = 0;
  private indexed(e: Extract<Expr, { k: 'index' }>, scope: Scope, eff: Type): Type {
    const t = prune(this.infer(e.obj, scope, eff));
    const at = e.at,
      direct = e.obj.k === 'var',
      name = direct ? (e.obj as { name: string }).name : '$ix' + ++this.ixCount;
    // a plain name is used as it is (so facts about it apply, and messages say its name); anything else is named once
    const v = (): Expr => (direct ? structuredClone(e.obj) : { k: 'var', name, at });
    const call = (f: string, ...args: Expr[]): Expr =>
      args.reduce<Expr>((fn, a) => ({ k: 'app', fn, arg: a, at }), { k: 'var', name: f, at });
    const kind = t.t === 'con' ? t.name : undefined;
    const [p, q] = e.parts;
    for (const part of e.parts)
      for (const x of [part.from, part.to])
        if (x && x.k === 'neg' && x.e.k === 'num')
          this.err(
            'positions count from 0 at the start; for the last element write last xs, or xs[length xs - 1]',
            x.at
          );
    let body: Expr;
    if (kind === 'Matrix') {
      const all = (x?: IndexPart) => !!x && x.slice && !x.from && !x.to;
      if (!q) return this.err('a matrix takes two positions: m[i, j], a row m[i, ..] or a column m[.., j]', at);
      if (!p.slice && !q.slice) body = call('entry', p.from!, q.from!, v());
      else if (!p.slice && all(q)) body = call('row', p.from!, v());
      else if (all(p) && !q.slice) body = call('column', q.from!, v());
      else
        return this.err(
          'a matrix gives one entry m[i, j], a row m[i, ..] or a column m[.., j]; for more, take its rows first (rowsOf m)',
          at
        );
    } else {
      if (q) return this.err('two positions are for a matrix (m[i, j]); for a list of lists write xs[i][j]', at);
      const [at1, cut, size] =
        kind === 'Vec'
          ? ['vat', 'vslice', 'vlength']
          : kind === 'Str'
            ? ['charAt', 'substring', 'strLen']
            : ['nth', 'slice', 'length'];
      if (!p.slice) body = call(at1, v(), p.from!);
      else body = call(cut, p.from ?? { k: 'num', v: 0, at }, p.to ?? call(size, v()), v());
    }
    const inner = new Scope(scope);
    if (!direct) {
      inner.vars.set(name, { vars: [], type: t });
      const text = showExprText(e.obj);
      indexText.set(name, /^[A-Za-z0-9_.']+(\[[^\]]*\])*$/.test(text) ? text : `(${text})`);
    }
    const result = this.infer(body, direct ? scope : inner, eff);
    // from here on it is an ordinary call, or let and call (its parts checked above): codegen, the verifier and a later
    // check see that
    const node = e as unknown as Record<string, unknown>;
    const obj = e.obj;
    for (const k of Object.keys(node)) delete node[k];
    Object.assign(node, direct ? body : { k: 'let', pat: { k: 'pvar', name, at }, value: obj, body, at });
    return result;
  }

  private withFields(e: Extract<Expr, { k: 'with' }>, scope: Scope, eff: Type): Type {
    const tb = this.infer(e.base, scope, eff);
    const seen = new Set<string>();
    for (const f of e.fields) {
      if (seen.has(f.label)) this.err(`field '${f.label}' appears twice`, f.at);
      seen.add(f.label);
    }
    const rest = fresh(true, new Set(e.fields.map(f => f.label)));
    let inRow: Type = rest,
      outRow: Type = rest;
    for (const f of e.fields) {
      const tv = this.infer(f.value, scope, eff);
      if (f.mode === 'change') inRow = { t: 'ext', label: f.label, type: fresh(), rest: inRow };
      outRow = { t: 'ext', label: f.label, type: tv, rest: outRow };
    }
    try {
      unify({ t: 'rec', row: inRow }, tb);
    } catch (x) {
      if (!(x instanceof UnifyError)) throw x;
      if (x.missing) {
        const hint = suggest(x.missing.label, x.missing.present);
        this.err(
          `record has no field '${x.missing.label}'${hint ? ` (did you mean '${hint}'?)` : ''}; to add it, write '+${x.missing.label} = ...'`,
          e.fields.find(f => f.label === x.missing!.label)?.at ?? e.at
        );
      }
      const dup = /duplicate field '(.*)'/.exec(x.message);
      if (dup)
        this.err(
          `the record already has a field '${dup[1]}': drop the '+' to change it`,
          e.fields.find(f => f.label === dup[1])?.at ?? e.at
        );
      this.unifyAt({ t: 'rec', row: inRow }, tb, e.base.at, 'record');
    }
    return { t: 'rec', row: outRow };
  }

  /** Grid functions the plain types cannot say: reduce .time removes the dimension `time` from the grid's
   *  record (and so on for select, pick, coords), gridOf turns a record of coordinate lists into the grid's
   *  dimensions, and combine lines two grids up by dimension name. */
  private isGridFn(fn: Expr, name: string, scope: Scope): boolean {
    const b = this.values.get(`grids.${name}`);
    return fn.k === 'var' && !scope.get(fn.name) && !!b && this.values.get(fn.name) === b;
  }
  /** Table verbs (tables.ts) typed from the column they name: summarise .species f rows gives rows whose first
   *  column is species and whose others are f's record; innerJoin .id a b merges the two tables' columns. */
  private tableApp(e: Extract<Expr, { k: 'app' }>, scope: Scope, eff: Type): Type | undefined {
    const isVerb = (fn: Expr, name: string) => {
      const b = this.values.get(`tables.${name}`);
      return fn.k === 'var' && !scope.get(fn.name) && !!b && this.values.get(fn.name) === b;
    };
    const arrow = (from: Type, to: Type, ef: Type = fresh(true)): Type => ({ t: 'fun', from, eff: ef, to });
    const L = (row: Type) => con('List', { t: 'rec', row });
    const column = (arg: Expr, name: string): string => {
      if (arg.k === 'str') return arg.v; // checked before (the checker may look at an expression twice)
      if (!(arg.k === 'lam' && arg.acc) || arg.acc.includes('.'))
        this.err(`${name} names a column first, like ${name} .species`, arg.at);
      const label = (arg as Extract<Expr, { k: 'lam' }>).acc!;
      (e as { arg: Expr }).arg = { k: 'str', v: label, at: arg.at }; // the runtime gets the column's name
      return label;
    };
    // innerJoin .id a b: both tables known, so their columns can be merged (a clash is an error)
    if (e.fn.k === 'app' && e.fn.fn.k === 'app' && isVerb(e.fn.fn.fn, 'innerJoin')) {
      const inner = e.fn.fn as Extract<Expr, { k: 'app' }>;
      if (inner.arg.k === 'str')
        inner.arg = { k: 'lam', params: [], body: inner.arg, acc: inner.arg.v, at: inner.arg.at } as any; // looked at before
      if (!(inner.arg.k === 'lam' && inner.arg.acc))
        this.err('innerJoin names the column to match first, like innerJoin .id people visits', inner.arg.at);
      const label = (inner.arg as Extract<Expr, { k: 'lam' }>).acc!;
      inner.arg = { k: 'str', v: label, at: inner.arg.at };
      const side = (arg: Expr, which: string) => {
        const t = prune(this.infer(arg, scope, eff));
        const el = t.t === 'con' && t.name === 'List' ? prune(t.args[0]) : undefined;
        if (!el || el.t !== 'rec') this.err(`innerJoin: the ${which} table must be a list of records`, arg.at);
        const { fields, tail } = rowParts((el as Extract<Type, { t: 'rec' }>).row);
        if (prune(tail).t !== 'empty') this.err(`innerJoin: the ${which} table's columns must be known here`, arg.at);
        const key = fields.find(([l]) => l === label);
        if (!key)
          this.err(
            `innerJoin: the ${which} table has no column '${label}'; it has ${fields.map(([l]) => l).join(', ')}`,
            arg.at
          );
        return fields;
      };
      const a = side(e.fn.arg, 'first'),
        b = side(e.arg, 'second');
      this.unifyAt(
        a.find(([l]) => l === label)![1],
        b.find(([l]) => l === label)![1],
        e.arg.at,
        `the column '${label}' of both tables`
      );
      for (const [l] of b)
        if (l !== label && a.some(([m]) => m === l))
          this.err(
            `innerJoin: both tables have a column '${l}'; rename one first ({ r with +${l}2 = r.${l}, -${l} })`,
            e.at
          );
      let row: Type = EMPTY;
      for (const [l, t] of [...a, ...b.filter(([l]) => l !== label)].reverse())
        row = { t: 'ext', label: l, type: t, rest: row };
      return L(row);
    }
    if (isVerb(e.fn, 'summarise')) {
      const label = column(e.arg, 'summarise');
      const k = fresh(),
        r = fresh(true, new Set([label])),
        s = fresh(true, new Set([label])),
        e1 = fresh(true);
      const rows = L({ t: 'ext', label, type: k, rest: r });
      return arrow(arrow(rows, { t: 'rec', row: s }, e1), arrow(rows, L({ t: 'ext', label, type: k, rest: s }), e1));
    }
    if (isVerb(e.fn, 'tally')) {
      const label = column(e.arg, 'tally');
      const k = fresh(),
        r = fresh(true, new Set([label]));
      return arrow(
        L({ t: 'ext', label, type: k, rest: r }),
        L({ t: 'ext', label, type: k, rest: { t: 'ext', label: 'n', type: NUM, rest: EMPTY } })
      );
    }
    if (isVerb(e.fn, 'innerJoin'))
      this.err('innerJoin takes a column and two tables: innerJoin .id people visits', e.at);
    return undefined;
  }

  private gridApp(e: Extract<Expr, { k: 'app' }>, scope: Scope, eff: Type): Type | undefined {
    const G = (row: Type, a: Type, s: Type): Type => con('Grid', { t: 'rec', row }, a, s);
    const arrow = (from: Type, to: Type, ef: Type = fresh(true)): Type => ({ t: 'fun', from, eff: ef, to });
    if (e.fn.k === 'app' && e.fn.fn.k === 'app' && this.isGridFn(e.fn.fn.fn, 'combine', scope))
      return this.combineType(e, scope, eff);
    for (const name of DIMENSION_FNS) {
      if (!this.isGridFn(e.fn, name, scope)) continue;
      const arg = e.arg;
      if (!(arg.k === 'lam' && arg.acc)) this.err(`${name} names a dimension first, like ${name} .time`, arg.at);
      const label = (arg as Extract<Expr, { k: 'lam' }>).acc!;
      if (label.includes('.')) this.err(`a dimension is a single name, like .time (not .${label})`, arg.at);
      (e as { arg: Expr }).arg = { k: 'str', v: label, at: arg.at }; // the runtime gets the dimension's name
      const t = fresh(),
        a = fresh(),
        b = fresh(),
        r = fresh(true, new Set([label])),
        s = fresh(),
        e1 = fresh(true);
      const inRow: Type = { t: 'ext', label, type: t, rest: r };
      const rest: Type =
        name === 'reduce'
          ? arrow(arrow(con('List', a), b, e1), arrow(G(inRow, a, LOADED), G(r, b, LOADED), e1))
          : name === 'select'
            ? arrow(arrow(t, BOOL, e1), arrow(G(inRow, a, s), G(inRow, a, s), e1))
            : name === 'pick'
              ? arrow(t, arrow(G(inRow, a, s), G(r, a, s)))
              : arrow(G(inRow, a, s), con('List', t));
      // for tapping: reduce : .month -> …, and .month : its coordinates' type
      this.probe?.push({ at: e.fn.at, t: arrow(con('.' + label), rest), e: e.fn }, { at: arg.at, t, e: arg });
      return rest;
    }
    // writeZarr path { air = air }: each grid's unit (from its type) goes into the file as its units attribute
    if (
      e.fn.k === 'app' &&
      this.isGridFn(e.fn.fn, 'writeZarr', scope) &&
      e.arg.k === 'rec' &&
      this.values.get('$unitsAttr')
    ) {
      const tf = prune(this.infer(e.fn, scope, eff)) as Extract<Type, { t: 'fun' }>;
      const tr = this.infer(e.arg, scope, eff);
      this.unifyAt(tf.from, tr, e.arg.at, "argument of 'writeZarr'");
      const recArg = e.arg;
      recArg.fields = recArg.fields.map(([l, v]) => {
        const t = prune(this.infer(v, scope, eff));
        const elem = t.t === 'con' && t.name === 'Grid' ? prune(t.args[1]) : undefined;
        const shown = elem ? new Printer().type(elem) : '';
        const m = /^Num<([^>]*)>$/.exec(shown);
        if (!m || /[a-z]/.test(m[1].replace(/[A-Za-z]+/g, w => (UNIT_ALIASES[w] || BASE_UNITS.includes(w) ? 'U' : w))))
          return [l, v];
        return [
          l,
          {
            k: 'app',
            fn: {
              k: 'app',
              fn: { k: 'var', name: '$unitsAttr', at: v.at },
              arg: { k: 'str', v: m[1], at: v.at },
              at: v.at
            },
            arg: v,
            at: v.at
          } as Expr
        ];
      });
      this.unifyAt(eff, openRow(tf.eff), e.at, 'effect');
      return tf.to;
    }
    if (this.isGridFn(e.fn, 'gridOf', scope)) {
      const tr = prune(this.infer(e.arg, scope, eff));
      const { fields, tail } = tr.t === 'rec' ? rowParts(tr.row) : { fields: [], tail: tr };
      if (tr.t !== 'rec' || prune(tail).t !== 'empty')
        this.err(
          'gridOf takes a record of coordinate lists written out, like gridOf { lat = lats, lon = lons } (\\c -> c.lat * c.lon)',
          e.arg.at
        );
      let row: Type = EMPTY;
      for (const [l, ft] of [...fields].reverse()) {
        const t = fresh();
        this.unifyAt(con('List', t), ft, e.arg.at, `coordinates of '${l}' (a list)`);
        row = { t: 'ext', label: l, type: t, rest: row };
      }
      const a = fresh(),
        e1 = fresh(true);
      return arrow(arrow({ t: 'rec', row }, a, e1), G(row, a, LOADED), e1);
    }
    return undefined;
  }
  /** combine f a b: the result has the dimensions of both, matched by name (common ones must agree) */
  private combineType(e: Extract<Expr, { k: 'app' }>, scope: Scope, eff: Type): Type {
    const r = this.combineNode(e, scope, eff);
    const head = (e.fn as Extract<Expr, { k: 'app' }>).fn as Extract<Expr, { k: 'app' }>;
    if (this.probe) {
      // combine : (a -> b -> c) -> Grid … a -> Grid … b -> Grid … c, as used here
      const [f, ga, gb] = [head.arg, (e.fn as Extract<Expr, { k: 'app' }>).arg, e.arg].map(
        x => this.probe!.filter(p => p.e === x).pop()?.t ?? fresh()
      );
      this.probe.push({
        at: head.fn.at,
        t: {
          t: 'fun',
          from: f,
          eff: fresh(true),
          to: { t: 'fun', from: ga, eff: fresh(true), to: { t: 'fun', from: gb, eff: fresh(true), to: r } }
        },
        e: head.fn
      });
    }
    return r;
  }
  private combineNode(e: Extract<Expr, { k: 'app' }>, scope: Scope, eff: Type): Type {
    const outer = e.fn as Extract<Expr, { k: 'app' }>,
      f = (outer.fn as Extract<Expr, { k: 'app' }>).arg,
      ga = outer.arg,
      gb = e.arg;
    const tf = this.infer(f, scope, eff),
      ta = prune(this.infer(ga, scope, eff)),
      tb = prune(this.infer(gb, scope, eff));
    const parts = (t: Type, at: Pos) => {
      if (t.t !== 'con' || t.name !== 'Grid') return undefined;
      if (prune(t.args[2]).t === 'con' && (prune(t.args[2]) as Extract<Type, { t: 'con' }>).name === 'Stored')
        this.err('combine needs grids in memory: read this one first with  name <- load grid', at);
      const c = prune(t.args[0]);
      if (c.t !== 'rec') return undefined;
      const { fields, tail } = rowParts(c.row);
      return prune(tail).t === 'empty' ? { fields, elem: t.args[1], state: t.args[2] } : undefined;
    };
    const A = parts(ta, ga.at),
      B = parts(tb, gb.at);
    const x = fresh(),
      y = fresh(),
      z = fresh(),
      e1 = fresh(true);
    this.unifyAt(
      { t: 'fun', from: x, eff: fresh(true), to: { t: 'fun', from: y, eff: e1, to: z } },
      tf,
      f.at,
      'the function of combine (it takes a value of each grid)'
    );
    this.unifyAt(eff, e1, e.at, 'effect');
    if (!A || !B) {
      // dimensions not known here: the grids must have the same ones
      const c = fresh();
      this.unifyAt(con('Grid', c, x, LOADED), ta, ga.at, 'first grid of combine');
      this.unifyAt(
        con('Grid', c, y, LOADED),
        tb,
        gb.at,
        'second grid of combine (with the same dimensions, as they are not known here)'
      );
      return con('Grid', c, z, LOADED);
    }
    this.unifyAt(A.state, LOADED, ga.at, 'first grid of combine');
    this.unifyAt(B.state, LOADED, gb.at, 'second grid of combine');
    this.unifyAt(x, A.elem, ga.at, 'values of the first grid');
    this.unifyAt(y, B.elem, gb.at, 'values of the second grid');
    const dims = new Map<string, Type>(A.fields);
    for (const [l, t] of B.fields) {
      if (dims.has(l)) this.unifyAt(dims.get(l)!, t, gb.at, `coordinates of '${l}' (in both grids)`);
      else dims.set(l, t);
    }
    let row: Type = EMPTY;
    for (const [l, t] of [...dims].reverse()) row = { t: 'ext', label: l, type: t, rest: row };
    return con('Grid', { t: 'rec', row }, z, LOADED);
  }

  /** handle e with record: a record of answers for an effect's value operations */
  private handleUsing(e: Extract<Expr, { k: 'handle' }>, scope: Scope, eff: Type): Type {
    const tu = prune(this.infer(e.using!, scope, eff));
    if (tu.t !== 'rec') {
      // a handler is a function from a computation: handle e with h is h (\-> e)
      e.usingHandler = true;
      const bodyEff = fresh(true);
      const bodyT = this.infer(e.body, scope, bodyEff);
      const result = fresh();
      const comp: Type = { t: 'fun', from: UNIT, eff: bodyEff, to: bodyT };
      this.unifyAt(
        { t: 'fun', from: comp, eff, to: result },
        tu,
        e.using!.at,
        "the handler after 'with' (a function from a computation, \\-> <E | e> a, or a record of answers)"
      );
      return result;
    }
    const labels = tu.t === 'rec' ? rowParts(tu.row).fields.map(([l]) => l) : [];
    if (!labels.length)
      this.err(
        "'handle ... with' needs '| op x -> ...' clauses or a record of answers, like { gravity = 9.81 }",
        e.using!.at
      );
    const effs = new Set(labels.map(l => this.opEffect.get(l)));
    if (effs.has(undefined))
      this.err(`'${labels.find(l => !this.opEffect.get(l))}' is not an effect operation`, e.using!.at);
    if (effs.size !== 1) this.err('a handler handles the operations of one effect', e.using!.at);
    const E = [...effs][0]!;
    e.eff = E;
    for (const name of this.effects.get(E)!.keys()) {
      if (!this.valueOps.has(name))
        this.err(
          `a record can only answer value operations; handle '${name}' with a '| ${name} x -> ...' clause`,
          e.using!.at
        );
      if (!labels.includes(name)) this.err(`the record is missing '${name}' (needed to handle ${E})`, e.using!.at);
    }
    let row: Type = EMPTY;
    for (const name of [...this.effects.get(E)!.keys()].reverse())
      row = { t: 'ext', label: name, type: instantiate(this.valueOps.get(name)!), rest: row };
    this.unifyAt({ t: 'rec', row }, tu, e.using!.at, `handler for ${E}`);
    return this.infer(e.body, scope, { t: 'ext', label: E, type: con(E), rest: eff });
  }

  /** handler | return x -> ... | op x -> ...: a function (\\-> <E | e> a) -> <e> b; handle e with h is h (\\-> e) */
  private handlerValue(e: Extract<Expr, { k: 'handler' }>, scope: Scope): Type {
    const effs = new Set(e.ops.map(o => this.opEffect.get(o.op)));
    if (effs.has(undefined))
      this.err(`unknown effect operation '${e.ops.find(o => !this.opEffect.get(o.op))!.op}'`, e.at);
    if (effs.size !== 1)
      this.err(
        'a handler handles the operations of one effect (write one clause per operation, with | return x -> ... if needed)',
        e.at
      );
    const E = [...effs][0]!;
    e.eff = E;
    const ops = this.effects.get(E)!;
    for (const name of ops.keys())
      if (!e.ops.some(o => o.op === name)) this.err(`handler for ${E} is missing operation '${name}'`, e.at);
    const input = fresh(),
      result = fresh(),
      eff = fresh(true);
    // the state the handler keeps: initial values, then visible in every clause
    const params = new Map<string, Type>();
    for (const p of e.params ?? []) {
      if (params.has(p.name)) this.err(`'${p.name}' is kept twice`, p.at);
      params.set(p.name, this.infer(p.init, scope, eff));
    }
    const withParams = () => {
      const inner = new Scope(scope);
      for (const [n, t] of params) this.pat({ k: 'pvar', name: n, at: e.at }, t, inner);
      return inner;
    };
    if (e.ret) {
      const inner = withParams();
      this.pat(e.ret.pat, input, inner);
      this.resume.push(undefined);
      this.unifyAt(result, this.infer(e.ret.body, inner, eff), e.ret.body.at, 'return clause');
      this.resume.pop();
    } else this.unifyAt(result, input, e.at, 'handler result');
    this.clauseTypes(e.ops, ops, withParams, eff, result, params);
    const computation: Type = { t: 'fun', from: UNIT, eff: { t: 'ext', label: E, type: con(E), rest: eff }, to: input };
    return { t: 'fun', from: computation, eff, to: result };
  }
  /** Each clause gives the handler's result. A clause whose resumes are all its last step just answers (fast);
   *  any other use of resume (twice, inside a lambda, with work after it) makes it general. */
  private clauseTypes(
    clauses: Extract<Expr, { k: 'handler' }>['ops'],
    ops: Map<string, Scheme>,
    scope: () => Scope,
    eff: Type,
    result: Type,
    params: Map<string, Type>
  ): void {
    for (const c of clauses) {
      const inst = prune(instantiate(ops.get(c.op)!));
      const opT = (inst.t === 'fun' ? inst : { t: 'fun', from: UNIT, eff: EMPTY, to: inst }) as Extract<
        Type,
        { t: 'fun' }
      >;
      const inner = scope();
      this.pat(c.pat, opT.from, inner);
      c.general = !resumesOnlyLast(c.body);
      this.resume.push({ op: opT.to, result, eff, params });
      this.unifyAt(result, this.infer(c.body, inner, eff), c.body.at, `clause '${c.op}'`);
      this.resume.pop();
    }
  }

  private handle(e: Extract<Expr, { k: 'handle' }>, scope: Scope, eff: Type): Type {
    return this.handleUsing(e, scope, eff); // clauses written in place are parsed as a handler value
  }

  // ------------------------------------------------------------ items
  /** Effects left at the top level must be IO (the host handles it); close the row. */
  private topEffect(eff: Type, at: Pos): void {
    const { fields, tail } = rowParts(eff);
    const bad = fields.map(f => f[0]).filter(l => l !== 'IO');
    if (bad.length) this.err(`unhandled effect ${bad.join(', ')}: pass the code to a handler, like orNone (code)`, at);
    if (tail.t === 'var') unify(tail, EMPTY);
  }

  /** The type of an expression together with the effects it may perform, for %type: shown as \-> <E> t. */
  exprWithEffects(e: Expr): Type {
    this.pendingScales = [];
    this.pendingFields = [];
    this.pendingAbs = [];
    enter();
    const eff = fresh(true);
    const t = this.infer(e, new Scope(), eff);
    this.resolveScales();
    leave();
    return { t: 'fun', from: UNIT, eff, to: t };
  }

  /** numbers the checker knows: defined from literals, + - * / % and other such names */
  private constants = new Map<string, number>();
  private staticNum(e: Expr, scope: Scope): number | undefined {
    switch (e.k) {
      case 'num':
        return e.imag ? undefined : e.v;
      case 'var':
        return scope.get(e.name) ? undefined : this.constants.get(e.name);
      case 'ann':
        return this.staticNum(e.e, scope);
      case 'neg': {
        const v = this.staticNum(e.e, scope);
        return v === undefined ? undefined : -v;
      }
      case 'bin': {
        const l = this.staticNum(e.l, scope),
          r = l === undefined ? undefined : this.staticNum(e.r, scope);
        if (l === undefined || r === undefined) return undefined;
        switch (e.op) {
          case '+':
            return l + r;
          case '-':
            return l - r;
          case '*':
            return l * r;
          case '/':
            return r ? l / r : undefined;
          case '%':
            return r ? l % r : undefined;
          default:
            return undefined;
        }
      }
      default:
        return undefined;
    }
  }
  /** a whole number at least 0 that the checker can work out, for a Size */
  private staticSize(e: Expr, scope: Scope): number | undefined {
    const v = this.staticNum(e, scope);
    return v !== undefined && Number.isInteger(v) && v >= 0 ? v : undefined;
  }

  item(it: Item): ItemResult {
    classHook.member = (c, t) => {
      const h = typeHead(t);
      return !!h && !!this.instances.get(c)?.has(h);
    };
    unitsHook.ofCon = t => {
      // a type of the notebook's own: the units its constructors' numbers share
      const cs = [...this.ctors.values()].filter(c => c.type === t.name);
      if (!cs.length) return undefined;
      let d: Type | undefined;
      for (const c of cs) {
        let ty = prune(instantiate(c.scheme));
        const args: Type[] = [];
        for (let i = 0; i < c.arity && ty.t === 'fun'; i++) {
          args.push(ty.from);
          ty = prune(ty.to);
        }
        unify(ty, t);
        for (const a of args) {
          const u = unitsOfType(a);
          if (d) unify(d, u);
          else d = u;
        }
      }
      return d ?? DIMLESS;
    };
    this.pendingInst = [];
    this.pendingSpec = [];
    this.pendingScales = [];
    this.pendingFields = [];
    this.pendingAbs = [];
    this.traces = [];
    const r = this.itemInner(it);
    this.resolveScales();
    // each class method used here: the instance for the type it is used at, when the types say (else found at run time)
    for (const { e, t, m } of this.pendingInst) {
      const h = typeHead(t);
      (e as { inst?: string }).inst = h && (this.classes.get(m.cls) && h !== 'record' ? h : undefined);
      // found at run time: which class, so a copy of the function made for one type can call the instance (codegen)
      if (!(e as { inst?: string }).inst) (e as { mcls?: string }).mcls = m.cls;
      // a type variable that must be in the class (a function for any Combine type): the instance is the caller's
      // (a copy of the function made for the type it is used at, codegen specCopy)
      const pt = prune(t);
      const fromCaller = pt.t === 'var' && !!pt.v.cls?.has(m.cls);
      if (!h && m.dispatch < 0 && !fromCaller)
        this.err(
          `'${(e as { name: string }).name}' of class ${m.cls}: which type is it for? Nothing here says, and it takes no value to find the instance from (write the type, like (${(e as { name: string }).name} : T))`,
          e.at
        );
    }
    this.pendingInst = [];
    for (const { e, v, classes } of this.pendingSpec) {
      const h = typeHead(v);
      if (h && h !== 'record' && classes.every(c => this.instances.get(c)?.has(h) || builtinMember(c, h)))
        (e as { spec?: { head: string; classes: string[] } }).spec = { head: h, classes };
    }
    this.pendingSpec = [];
    return r;
  }

  /** a scheme with exactly one type variable that needs classes of one's own: a map for instantiate to fill */
  private classVarsOf(s: Scheme): Map<TVar, Type> | undefined {
    let n = 0;
    for (const v of s.vars) if (v.cls && [...v.cls].some(c => this.classes.has(c))) n++;
    return n === 1 ? new Map() : undefined;
  }
  private noteSpec(e: Expr, s: Scheme, seen: Map<TVar, Type>): void {
    const v = s.vars.find(v => v.cls && [...v.cls].some(c => this.classes.has(c)))!;
    const t = seen.get(v);
    if (t) this.pendingSpec.push({ e, v: t, classes: [...v.cls!].filter(c => this.classes.has(c)) });
  }

  private itemInner(it: Item): ItemResult {
    switch (it.k) {
      case 'sig':
        this.schemeOf(it.ty);
        this.sigs.set(it.name, it.ty);
        return { kind: 'sig', name: it.name };
      case 'def': {
        const body: Expr = it.params.length ? { k: 'lam', params: it.params, body: it.body, at: it.at } : it.body;
        const scope = new Scope();
        enter();
        const self = fresh();
        if (body.k === 'lam') scope.vars.set(it.name, mono(self));
        const eff = fresh(true);
        const sig = this.sigs.get(it.name);
        if (sig && body.k === 'lam') {
          try {
            (body as { expect?: Type }).expect = this.toType(sig);
          } catch {
            /* reported below */
          }
        }
        const t = this.infer(body, scope, eff);
        if (body.k === 'lam') this.unifyAt(self, t, it.at, `recursive use of '${it.name}'`);
        if (sig) {
          this.unifyAt(this.toType(sig), t, it.at, `definition of '${it.name}' against its signature`);
          this.sigs.delete(it.name);
        }
        this.resolveScales();
        leave();
        let scheme: Scheme;
        if (isValue(body)) scheme = generalize(t);
        else {
          this.topEffect(eff, it.at);
          scheme = mono(t);
          fixSkolems(t);
        }
        if (sig && isValue(body)) this.signatureHolds(it.name, sig, scheme, it.at);
        this.values.set(it.name, { kind: 'value', scheme });
        // a name defined from literals (cells := cols * rows) is a number the checker knows, for sizes
        const known = it.params.length ? undefined : this.staticNum(it.body, new Scope());
        if (known !== undefined) this.constants.set(it.name, known);
        else this.constants.delete(it.name);
        return {
          kind: 'def',
          name: it.name,
          scheme,
          pure: !it.params.length && rowParts(prune(eff)).fields.length === 0
        };
      }
      case 'type': {
        // in a file module, the type and its constructors are qualified (geo.Box), written bare inside it
        const pre = this.modulePrefix ? `${this.modulePrefix}.` : '';
        const tname = pre + it.name;
        this.types.set(tname, it.params.length);
        if (pre) this.typeNames.set(it.name, tname);
        else this.typeNames.delete(it.name);
        // a module line decides what is seen outside: the type (listed), its constructors (listed with (..))
        const spec = pre ? this.moduleSpec : undefined;
        const hidden = spec && !spec.open.has(it.name) ? this.modulePrefix : undefined;
        if (spec && !spec.types.has(it.name) && !spec.open.has(it.name))
          this.privateTypes.set(tname, this.modulePrefix!);
        else this.privateTypes.delete(tname);
        const defines: string[] = [];
        for (const c of it.ctors) {
          enter();
          const vars = new Map(it.params.map(p => [p, fresh()] as [string, Type]));
          const args = c.args.map(a => this.toType(a, vars));
          for (const k of vars.keys())
            if (!it.params.includes(k)) this.err(`type variable '${k}' is not a parameter of ${it.name}`, it.at);
          let t: Type = con(tname, ...it.params.map(p => vars.get(p)!));
          for (const a of [...args].reverse()) t = fun(a, t);
          leave();
          const scheme = generalize(t);
          const entry = {
            type: tname,
            scheme,
            arity: args.length,
            ...(pre ? { tag: pre + c.name } : {}),
            ...(hidden ? { hidden } : {})
          };
          this.ctors.set(c.name, entry);
          this.values.delete(c.name);
          defines.push(c.name);
          if (pre) {
            this.ctors.set(pre + c.name, entry);
            defines.push(pre + c.name);
          }
        }
        return { kind: 'type', name: tname, defines };
      }
      case 'effect': {
        // the declaration lists all of the effect's operations (copies, never changed in place: cells keep snapshots)
        for (const op of it.ops)
          if (this.ctors.has(op.name))
            this.err(`'${op.name}' is already a constructor; an operation needs a name of its own`, it.at);
        for (const [old] of this.effects.get(it.name) ?? [])
          if (!it.ops.some(o => o.name === old)) {
            this.opEffect.delete(old);
            this.valueOps.delete(old);
            this.values.delete(old);
          }
        for (const op of it.ops) {
          // an operation declared again may move to another effect
          const was = this.opEffect.get(op.name);
          if (was && was !== it.name && this.effects.has(was)) {
            const m = new Map(this.effects.get(was)!);
            m.delete(op.name);
            this.effects.set(was, m);
          }
        }
        const ops = new Map<string, Scheme>();
        for (const op of it.ops) {
          this.opTypes.set(op.name, op.ty);
          this.opEffect.set(op.name, it.name);
          this.valueOps.delete(op.name);
          if (op.ty.k !== 'tfun') {
            // a value operation: read like a variable
            const s = this.schemeOf(op.ty);
            ops.set(op.name, s);
            this.valueOps.set(op.name, s);
            this.values.delete(op.name);
            continue;
          }
          enter();
          const vars = new Map<string, Type>();
          const t: Type = {
            t: 'fun',
            from: this.toType(op.ty.from, vars),
            eff: { t: 'ext', label: it.name, type: con(it.name), rest: fresh(true) },
            to: this.toType(op.ty.to, vars)
          };
          leave();
          const s = generalize(t);
          ops.set(op.name, s);
          this.values.set(op.name, { kind: 'value', scheme: s });
        }
        this.effects.set(it.name, ops);
        return { kind: 'effect', name: it.name, defines: it.ops.map(o => o.name) };
      }
      case 'bind': {
        enter();
        const eff = fresh(true);
        const t = this.infer(it.expr, new Scope(), eff);
        const inner = fresh();
        this.unifyAt(con('Promise', inner), t, it.expr.at, `'${it.name} <- ...' (needs a Promise)`);
        leave();
        this.topEffect(eff, it.at);
        return { kind: 'bind', name: it.name, type: prune(inner) };
      }
      case 'expr': {
        enter();
        const eff = fresh(true);
        const t = this.infer(it.expr, new Scope(), eff);
        leave();
        this.topEffect(eff, it.at);
        return { kind: 'expr', type: t, pure: rowParts(prune(eff)).fields.length === 0 };
      }
      case 'class':
        return this.classItem(it);
      case 'instance':
        return this.instanceItem(it);
      case 'import':
        return { kind: 'import', name: it.alias };
      case 'use':
        return { kind: 'import', name: it.alias };
      case 'proof': {
        // a proof's statement and every term of its chains have one type; a case binds its pattern's names
        // against the parameter the cases are about (the first one of the pattern's type)
        enter();
        const scope = new Scope();
        const types: Type[] = [];
        for (const p of it.params) {
          if (scope.vars.has(p.name)) this.err(`'${p.name}' is a parameter twice`, p.at);
          const t = p.ty ? this.toType(p.ty) : fresh();
          types.push(t);
          scope.vars.set(p.name, mono(t));
        }
        const eff = fresh(true);
        const t = this.infer(it.lhs, scope, eff);
        this.unifyAt(t, this.infer(it.rhs, scope, eff), it.rhs.at, `the right side of proof '${it.name}'`);
        const stepsIn = (steps: Expr[], sc: Scope) =>
          steps.forEach((s, i) =>
            this.unifyAt(
              t,
              this.infer(s, sc, eff),
              s.at,
              `step ${i + 1} of proof '${it.name}' (every step has the type of the statement's sides)`
            )
          );
        if (it.steps) stepsIn(it.steps, scope);
        if (it.cases) {
          const p0 = it.cases[0].pat;
          const head = p0.k === 'plist' ? 'List' : p0.k === 'pcon' ? this.ctors.get(p0.name)?.type : undefined;
          const k = it.params.findIndex((_, i) => {
            const pt = prune(types[i]);
            return pt.t === 'con' && pt.name === head;
          });
          if (k < 0)
            this.err(
              `the cases of proof '${it.name}' are ${p0.k === 'plist' ? 'lists' : `of the type ${head ?? '?'}`}, but no parameter has ${p0.k === 'plist' ? 'a list type' : `that type`} (write it: (xs : List Num))`,
              it.cases[0].at
            );
          (it as { on?: string }).on = it.params[k].name;
          for (const c of it.cases) {
            const inner = new Scope(scope);
            this.pat(c.pat, types[k], inner);
            stepsIn(c.steps, inner);
          }
          const gap = missingCase(
            it.cases.map(c => ({ pat: c.pat, guarded: false })),
            cn => {
              const ty = this.ctors.get(cn)?.type;
              return ty === undefined
                ? undefined
                : [...this.ctors]
                    .filter(([n, v]) => v.type === ty && (v.tag ?? n) === n)
                    .map(([name, v]) => ({ name, arity: v.arity }));
            }
          );
          if (gap)
            this.err(
              `proof '${it.name}' has no case for ${gap}: an induction needs a case for every form of ${it.params[k].name}`,
              it.at
            );
        }
        leave();
        const { fields } = rowParts(eff);
        if (fields.length) this.err(`a proof cannot use effects (${fields.map(f => f[0]).join(', ')})`, it.at);
        unify(eff, EMPTY);
        return { kind: 'proof', name: it.name, paramTypes: types };
      }
      case 'law': {
        enter();
        const scope = new Scope();
        const types: Type[] = [];
        for (const p of it.params) {
          if (scope.vars.has(p.name)) this.err(`'${p.name}' is a parameter twice`, p.at);
          const t = p.ty ? this.toType(p.ty) : fresh();
          types.push(t);
          scope.vars.set(p.name, mono(t));
        }
        const eff = fresh(true);
        this.unifyAt(
          BOOL,
          this.infer(it.body, scope, eff),
          it.body.at,
          `law '${it.name}' (a law is a true-or-false statement)`
        );
        leave();
        const { fields } = rowParts(eff);
        if (fields.length) this.err(`a law cannot use effects (${fields.map(f => f[0]).join(', ')})`, it.at);
        unify(eff, EMPTY);
        return { kind: 'law', name: it.name, paramTypes: types };
      }
    }
  }

  /** r.f: the field of a record, or a table's column when r is a list of records. */
  private fieldType(e: Extract<Expr, { k: 'field' }>, to: Type): Type {
    const pt = prune(to);
    const col = pt.t === 'con' && pt.name === 'List';
    (e as { col?: boolean }).col = col;
    const t = fresh();
    this.unifyAt(
      { t: 'rec', row: { t: 'ext', label: e.label, type: t, rest: fresh(true) } },
      col ? pt.args[0] : to,
      e.at,
      col ? `field '${e.label}' of each row` : `field '${e.label}'`
    );
    return col ? con('List', t) : t;
  }

  /** The products and quotients whose operands were open when met (see '*'): typed now, as numbers or scaling. */
  private resolveScales(): void {
    for (const { e, obj, res } of this.pendingFields.splice(0))
      this.unifyAt(res, this.fieldType(e, obj), e.at, `field '${e.label}'`);
    const ps = this.pendingScales.splice(0);
    const pa0 = this.pendingAbs.splice(0);
    // a + b with both sides still open: decided after the rest (a later x * 2 may make them numbers). Still open
    // then: one type variable of class Additive, so add a b := a + b works for numbers, vectors, records … alike
    const opened = (p: (typeof ps)[number]) =>
      (p.e.op === '+' || p.e.op === '-') && open(prune(p.l)) && open(prune(p.r));
    const later = ps.filter(opened);
    let round: typeof ps = ps.filter(p => !opened(p));
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 1) {
        round = [];
        for (const q of later) {
          if (opened(q)) {
            this.unifyAt(q.l, q.r, q.e.r.at, `right of '${q.e.op}'`);
            needClass(q.l, 'Additive');
            this.unifyAt(q.res, q.l, q.e.at, `'${q.e.op}'`);
          } else round.push(q); // decided meanwhile: as any other
        }
      }
      for (const { e, l, r, res } of round) {
        const pl = prune(l),
          pr = prune(r);
        if ((isCx(pl) || isCx(pr)) && !scalable(pl) && !scalable(pr)) {
          this.unifyAt(res, this.complexOp(e, l, r, e.op === '/' ? -1 : 1), e.at, `'${e.op}'`);
          continue;
        }
        if (e.op === '+' || e.op === '-') {
          if (additive(pl) || additive(pr)) {
            this.unifyAt(l, r, e.r.at, `right of '${e.op}'`);
            try {
              needClass(l, 'Additive');
            } catch {
              this.err(`'${e.op}' adds ${ADDS}, not ${new Printer().type(prune(l))}`, e.at);
            }
          } else {
            const d = numIn(idxVar('dim'));
            this.unifyAt(d, l, e.l.at, `left of '${e.op}'`);
            this.unifyAt(d, r, e.r.at, `right of '${e.op}'`);
          }
          this.unifyAt(res, l, e.at, `'${e.op}'`);
          continue;
        }
        if (scalable(pl) || (e.op === '*' && scalable(pr))) {
          const onLeft = scalable(pl);
          if (onLeft && e.op === '*' && scalable(pr))
            this.err(
              `'*' between two ${pl.t === 'rec' ? 'records' : 'vectors or matrices'}: write dot u v for a dot product, matmul for a matrix product`,
              e.at
            );
          const ds = idxVar('dim'),
            k = onLeft ? r : l,
            cx = isCx(prune(k));
          this.unifyAt(
            cx ? cxIn(ds) : numIn(ds),
            k,
            onLeft ? e.r.at : e.l.at,
            `${onLeft ? 'right' : 'left'} of '${e.op}' (a number, which scales each element)`
          );
          this.unifyAt(
            res,
            this.scaled(onLeft ? pl : pr, ds, e.op === '*' ? 1 : -1, onLeft ? e.l.at : e.r.at, cx),
            e.at,
            `'${e.op}'`
          );
          continue;
        }
        const dl = idxVar('dim'),
          dr = idxVar('dim');
        this.unifyAt(numIn(dl), l, e.l.at, `left of '${e.op}'`);
        this.unifyAt(numIn(dr), r, e.r.at, `right of '${e.op}'`);
        this.unifyAt(
          res,
          numIn(
            idxSum('dim', [
              [dl, 1],
              [dr, e.op === '*' ? 1 : -1]
            ])
          ),
          e.at,
          `'${e.op}'`
        );
      }
    }
    for (const { arg, res, at, unitDefault } of pa0) {
      // abs: |z| of a complex number, or a number without its sign
      if (unitDefault) {
        if (prune(arg).t === 'var') unify(arg, UNIT);
        continue;
      } // \-> e called with nothing in particular: a delay
      const d = (prune(res) as Extract<Type, { t: 'con' }>).args[0];
      this.unifyAt(isCx(prune(arg)) ? cxIn(d) : numIn(d), arg, at, "argument of 'abs'");
    }
  }

  /** + - * / with a complex number on either side: the other is a number or complex; units as for numbers. */
  private complexOp(e: Extract<Expr, { k: 'bin' }>, l: Type, r: Type, sign: number): Type {
    const side = (t: Type, d: Type, at: Pos, what: string) =>
      this.unifyAt(isCx(prune(t)) || open(prune(t)) ? cxIn(d) : numIn(d), t, at, what);
    if (e.op === '+' || e.op === '-') {
      const d = idxVar('dim');
      side(l, d, e.l.at, `left of '${e.op}'`);
      side(r, d, e.r.at, `right of '${e.op}'`);
      return cxIn(d);
    }
    const dl = idxVar('dim'),
      dr = idxVar('dim');
    side(l, dl, e.l.at, `left of '${e.op}'`);
    side(r, dr, e.r.at, `right of '${e.op}'`);
    return cxIn(
      idxSum('dim', [
        [dl, 1],
        [dr, sign]
      ])
    );
  }

  /** A vector, matrix or record of numbers, scaled by a number with units ds (to the power sign). */
  private scaled(t: Type, ds: Type, sign: number, at: Pos, cx = false): Type {
    // each element's units times the number's; complex if either is (a complex number scales a real vector: c * v)
    const times = (el: Type, what: string) => {
      const de = idxVar('dim'),
        c = cx || isCx(prune(el));
      this.unifyAt(isCx(prune(el)) ? cxIn(de) : numIn(de), el, at, what);
      return (c ? cxIn : numIn)(
        idxSum('dim', [
          [de, 1],
          [ds, sign]
        ])
      );
    };
    if (t.t === 'con' && t.name === 'Vec')
      return con('Vec', t.args[0], times(t.args[1], 'the elements of a vector scaled by a number'));
    if (t.t === 'con' && t.name === 'Matrix')
      return con('Matrix', t.args[0], t.args[1], times(t.args[2], 'the elements of a matrix scaled by a number'));
    if (t.t !== 'rec') return this.err('only vectors, matrices and records of numbers are scaled by a number', at);
    const { fields, tail } = rowParts(t.row);
    if (prune(tail).t !== 'empty') this.err('scaling a record needs to know all its fields', at);
    let row: Type = EMPTY;
    for (const [lab, ft] of [...fields].reverse())
      row = { t: 'ext', label: lab, type: times(ft, `field '${lab}' of a record scaled by a number`), rest: row };
    return { t: 'rec', row };
  }

  /** class Shape a = methods and laws: each method becomes a value whose type puts its variable in the class */
  private classItem(it: Extract<Item, { k: 'class' }>): ItemResult {
    if (this.types.has(it.name)) this.err(`'${it.name}' is a type; a class needs a name of its own`, it.at);
    const seen = new Set<string>();
    for (const m of it.methods) {
      if (seen.has(m.name)) this.err(`'${m.name}' is a method of ${it.name} twice`, m.at);
      seen.add(m.name);
      if (this.opEffect.has(m.name))
        this.err(`'${m.name}' is an effect operation; a method needs a name of its own`, m.at);
      const other = this.values.get(m.name);
      if (other?.kind === 'value' && other.method && other.method.cls !== it.name)
        this.err(`'${m.name}' is already a method of ${other.method.cls}`, m.at);
    }
    const old = this.classes.get(it.name);
    for (const m of old?.methods ?? []) if (!seen.has(m.name)) this.values.delete(m.name);
    this.classes.set(it.name, {
      param: it.param,
      methods: it.methods.map(m => ({ name: m.name, ty: m.ty })),
      laws: [],
      ofClass: []
    });
    for (const m of it.methods) {
      const scheme = this.schemeOf({ k: 'tcls', cls: [[it.name, it.param]], ty: m.ty });
      const path = pathToClass(scheme.type, it.name);
      if (!path) this.err(`the type of '${m.name}' should mention ${it.param}, the type the class is about`, m.at);
      this.values.set(m.name, {
        kind: 'value',
        scheme,
        method: { cls: it.name, path, dispatch: dispatchIndex(scheme.type, it.name) }
      });
    }
    const ofClass = it.laws.map(l => {
      const r = this.itemInner(l);
      return (r.paramTypes ?? []).map(t => {
        const p = prune(t);
        if (p.t === 'con' && p.name === '$app') {
          const h = prune(p.args[0]);
          return h.t === 'var' && !!h.v.cls?.has(it.name) ? p.args.length - 1 : false;
        }
        return p.t === 'var' && !!p.v.cls?.has(it.name);
      });
    });
    this.classes.set(it.name, {
      param: it.param,
      methods: it.methods.map(m => ({ name: m.name, ty: m.ty })),
      laws: it.laws,
      ofClass
    });
    return { kind: 'class', name: it.name, defines: it.methods.map(m => m.name) };
  }

  /** Figure is Shape = definitions: checked against the class's method types at Figure (by the session,
   *  which runs them as ordinary definitions named area@Figure), then against the class's laws */
  private instanceItem(it: Extract<Item, { k: 'instance' }>): ItemResult {
    const ci = this.classes.get(it.cls);
    if (!ci)
      this.err(
        CLASSES[it.cls]
          ? `${it.cls} is built in: its instances are the types listed in %help classes`
          : `unknown class '${it.cls}'${hintFor(it.cls, [...this.classes.keys()])}`,
        it.at
      );
    const head = it.ty.k === 'tcon' ? it.ty.name : undefined;
    if (!head) this.err(`an instance is for a named type, like Figure is ${it.cls} = …`, it.at);
    if (!this.types.has(head)) this.err(`unknown type '${head}'${hintFor(head, [...this.types.keys()])}`, it.at);
    if (it.ty.k === 'tcon' && it.ty.args.some(a => a.k !== 'tvar' && a.k !== 'tsize'))
      this.err(`an instance is for all of ${head}: write its parameters as variables, like ${head} a`, it.at);
    const defined = new Set<string>();
    for (const d of it.defs) {
      if (!ci.methods.some(m => m.name === d.name))
        this.err(
          `'${d.name}' is not a method of ${it.cls} (its methods: ${ci.methods.map(m => m.name).join(', ')})`,
          d.at
        );
      if (defined.has(d.name)) this.err(`'${d.name}' is defined twice`, d.at);
      defined.add(d.name);
    }
    const missing = ci.methods.filter(m => !defined.has(m.name));
    if (missing.length)
      this.err(
        `${head} is ${it.cls} needs ${missing.map(m => `${m.name} : ${showTypeAst(substTypeAst(m.ty, ci.param, it.ty))}`).join(' and ')}`,
        it.at
      );
    this.instances.set(it.cls, new Set([...(this.instances.get(it.cls) ?? []), head]));
    const items: Item[] = [];
    for (const d of it.defs) {
      const m = ci.methods.find(x => x.name === d.name)!;
      const name = `${d.name}@${head}`;
      items.push(
        { k: 'sig', name, ty: substUnits(substTypeAst(m.ty, ci.param, it.ty), ci.param, showTypeAst(it.ty)), at: d.at },
        { ...d, name }
      );
    }
    return { kind: 'instance', name: head, items };
  }

  define(name: string, scheme: Scheme): void {
    this.values.set(name, { kind: 'value', scheme });
  }
  /** Mark the current bindings of rows and columns as the layout builtins. */
  /** The core's own dot and abs (a notebook may define its own under these names): typed by normApp. */
  private core = new Map<string, Binding | undefined>();
  markCore(): void {
    for (const n of ['dot', 'abs', 'mulVec', 'matmul'])
      this.core.set(n, this.values.get(n) ?? this.values.get(`linalg.${n}`));
  }
  private isCore(e: Expr, name: string, scope: Scope): boolean {
    return (
      e.k === 'var' &&
      (e.name === name || e.name === `linalg.${name}`) &&
      !scope.get(e.name) &&
      !!this.core.get(name) &&
      this.values.get(e.name) === this.core.get(name)
    );
  }

  /** The units of the size of t, for norm and dot: a number's own, a vector's or matrix's elements', or those of a
   *  record's fields (all the same); undefined while t is not known yet (then the vector reading applies). */
  private normUnits(t: Type, at: Pos, what: string): Type | undefined {
    const p = prune(t);
    if (open(p)) return undefined;
    const d = idxVar('dim');
    const el = (t: Type) => (isCx(prune(t)) ? cxIn : numIn)(d); // complex numbers have a size too: |z|
    if (p.t === 'con' && (p.name === 'Num' || p.name === 'Complex')) {
      this.unifyAt(el(p), p, at, what);
      return d;
    }
    if (p.t === 'con' && p.name === 'Vec') {
      this.unifyAt(el(p.args[1]), p.args[1], at, `${what} (the elements of a vector)`);
      return d;
    }
    if (p.t === 'con' && p.name === 'Matrix') {
      this.unifyAt(el(p.args[2]), p.args[2], at, `${what} (the elements of a matrix)`);
      return d;
    }
    if (p.t === 'rec') {
      const { fields, tail } = rowParts(p.row);
      if (prune(tail).t !== 'empty') this.err(`${what} needs a record whose fields are all known here`, at);
      for (const [lab, ft] of fields)
        this.unifyAt(numIn(d), ft, at, `${what}: field '${lab}' (all fields need the same units)`);
      return d;
    }
    return this.err(
      `${what} measures numbers, vectors, matrices and records of numbers, not ${new Printer().type(p)}`,
      at
    );
  }

  /** dot u v and abs x, applied directly: their types follow the argument (norm is the class Normed's method). */
  private normApp(e: Extract<Expr, { k: 'app' }>, scope: Scope, eff: Type): Type | undefined {
    if (this.isCore(e.fn, 'abs', scope)) {
      const ta = prune(this.infer(e.arg, scope, eff));
      if (ta.t === 'rec' || (ta.t === 'con' && (ta.name === 'Vec' || ta.name === 'Matrix')))
        this.err(
          `abs takes a number: for the length write norm ${ta.t === 'rec' ? 'r' : 'v'}; for each element without its sign, ${ta.t === 'con' && ta.name === 'Vec' ? 'vmap abs v' : ta.t === 'con' ? 'mmap abs m' : 'change the fields one by one'}`,
          e.arg.at
        );
      if (isCx(ta)) {
        const dc = idxVar('dim');
        this.unifyAt(cxIn(dc), ta, e.arg.at, "argument of 'abs'");
        return numIn(dc);
      } // |z|
      if (open(ta)) {
        const res = numIn(idxVar('dim'));
        this.pendingAbs.push({ arg: ta, res, at: e.arg.at });
        return res;
      }
      const d = numIn(idxVar('dim'));
      this.unifyAt(d, ta, e.arg.at, "argument of 'abs'");
      return d;
    }
    // x as km (syntax.ts): $as "km" x km; x and the unit have the same units, and the result is for showing
    if (e.fn.k === 'app' && e.fn.fn.k === 'app' && e.fn.fn.fn.k === 'var' && e.fn.fn.fn.name === '$as') {
      const tx = this.infer(e.fn.arg, scope, eff),
        tu = this.infer(e.arg, scope, eff),
        d = idxVar('dim');
      const px = prune(tx),
        el = px.t === 'con' && px.name === 'List' ? px.args[0] : tx;
      const ux = this.normUnits(el, e.fn.arg.at, "left of 'as'") ?? d;
      this.unifyAt(
        numIn(ux),
        tu,
        e.arg.at,
        `right of 'as' (a unit with the same units as the value, ${new Printer(true).type(numIn(ux))})`
      );
      void d;
      return con('Shown');
    }
    // a matrix times a vector or a matrix, with complex numbers on either side: the result is complex
    if (e.fn.k === 'app' && (this.isCore(e.fn.fn, 'mulVec', scope) || this.isCore(e.fn.fn, 'matmul', scope))) {
      const isVec = this.isCore(e.fn.fn, 'mulVec', scope);
      const ta = this.infer(e.fn.arg, scope, eff),
        tb = this.infer(e.arg, scope, eff);
      const core = instantiate((this.core.get(isVec ? 'mulVec' : 'matmul') as { scheme: Scheme }).scheme);
      if (!hasCx(ta) && !hasCx(tb)) {
        const r1 = fresh(),
          r = fresh(),
          nm = isVec ? 'mulVec' : 'matmul';
        this.unifyAt(core, fun(ta, r1), e.fn.arg.at, `argument of '${nm}'`);
        this.unifyAt(r1, fun(tb, r), e.arg.at, `argument of '${nm}'`);
        return r;
      }
      const rs = idxVar('size'),
        ks = idxVar('size'),
        cs = idxVar('size'),
        du = idxVar('dim'),
        dv = idxVar('dim');
      const el = (t: Type, d: Type) => (isCx(prune(t)) ? cxIn : numIn)(d);
      const pa = prune(ta),
        pb = prune(tb);
      const ea = pa.t === 'con' && pa.name === 'Matrix' ? pa.args[2] : fresh(),
        eb = pb.t === 'con' ? pb.args[pb.args.length - 1] : fresh();
      this.unifyAt(
        con('Matrix', rs, ks, el(ea, du)),
        ta,
        e.fn.arg.at,
        `first argument of '${isVec ? 'mulVec' : 'matmul'}'`
      );
      this.unifyAt(
        isVec ? con('Vec', ks, el(eb, dv)) : con('Matrix', ks, cs, el(eb, dv)),
        tb,
        e.arg.at,
        `second argument of '${isVec ? 'mulVec' : 'matmul'}'`
      );
      const out = cxIn(
        idxSum('dim', [
          [du, 1],
          [dv, 1]
        ])
      );
      return isVec ? con('Vec', rs, out) : con('Matrix', rs, cs, out);
    }
    if (e.fn.k === 'app' && this.isCore(e.fn.fn, 'dot', scope)) {
      const ta = this.infer(e.fn.arg, scope, eff),
        tb = this.infer(e.arg, scope, eff);
      const pa = prune(ta),
        pb = prune(tb);
      if (open(pa) && open(pb)) {
        const r = fresh();
        this.unifyAt(
          instantiate((this.core.get('dot') as { scheme: Scheme }).scheme),
          fun(ta, fun(tb, r)),
          e.at,
          "arguments of 'dot'"
        );
        return r;
      }
      // the same shape on both sides (sizes and field names); each side's units multiply
      const kind = (t: Type) => (isCx(prune(t)) ? CX : NUM); // dot of complex vectors: <u, v>, the first conjugated
      const strip = (t: Type): Type => {
        const p = prune(t);
        if (p.t === 'con' && (p.name === 'Num' || p.name === 'Complex')) return NUM;
        if (p.t === 'con' && p.name === 'Vec') return con('Vec', p.args[0], kind(p.args[1]));
        if (p.t === 'con' && p.name === 'Matrix') return con('Matrix', p.args[0], p.args[1], kind(p.args[2]));
        return p.t === 'rec' ? { t: 'rec', row: stripRow(p.row) } : p;
      };
      const stripRow = (r: Type): Type => {
        const p = prune(r);
        return p.t === 'ext' ? { t: 'ext', label: p.label, type: NUM, rest: stripRow(p.rest) } : p;
      };
      // not known, and the other is complex: the same shape with real numbers (a basis vector against a state, <phi|psi>)
      const realLike = (t: Type): Type => {
        const p = prune(t);
        return p.t === 'con' && p.name === 'Vec'
          ? con('Vec', p.args[0], numIn(idxVar('dim')))
          : p.t === 'con' && p.name === 'Matrix'
            ? con('Matrix', p.args[0], p.args[1], numIn(idxVar('dim')))
            : numIn(idxVar('dim'));
      };
      if (open(pa) && hasCx(tb)) this.unifyAt(realLike(tb), ta, e.fn.arg.at, "argument of 'dot'");
      if (open(pb) && hasCx(ta)) this.unifyAt(realLike(ta), tb, e.arg.at, "argument of 'dot'");
      const ua = this.normUnits(open(prune(ta)) ? tb : ta, e.fn.arg.at, 'dot'),
        ub = this.normUnits(open(prune(tb)) ? ta : tb, e.arg.at, 'dot');
      if (open(prune(ta)))
        this.unifyAt(ta, tb, e.fn.arg.at, "argument of 'dot'"); // not known: like the other, units included
      else if (open(prune(tb))) this.unifyAt(tb, ta, e.arg.at, "argument of 'dot'");
      else if (!hasCx(ta) && !hasCx(tb)) this.unifyAt(strip(ta), strip(tb), e.arg.at, "argument of 'dot'");
      else {
        const sa = prune(strip(ta)),
          sb = prune(strip(tb));
        if (sa.t === 'con' && sb.t === 'con') {
          if (sa.name !== sb.name)
            this.err(
              `dot needs two vectors or two matrices, found ${new Printer().type(prune(ta))} and ${new Printer().type(prune(tb))}`,
              e.at
            );
          this.unifyAt(sa.args[0], sb.args[0], e.arg.at, "argument of 'dot' (sizes)");
        }
      }
      return (hasCx(ta) || hasCx(tb) ? cxIn : numIn)(
        idxSum('dim', [
          [ua!, 1],
          [ub!, 1]
        ])
      );
    }
    return undefined;
  }

  markLayout(): void {
    for (const n of ['rows', 'columns'] as const) {
      const b = this.values.get(`frames.${n}`);
      if (b) this.layout.set(b, n);
    }
  }

  private fields(t: Type, at: Pos, what: string): [string, Type][] {
    const r = prune(t);
    if (r.t !== 'rec')
      this.err(`${what} needs a record whose fields are known here (found ${new Printer().scan(r).type(r)})`, at);
    const out: [string, Type][] = [];
    let row = prune(r.row);
    while (row.t === 'ext') {
      out.push([row.label, row.type]);
      row = prune(row.rest);
    }
    if (row.t !== 'empty') this.err(`${what} needs a record whose fields are all known here`, at);
    return out;
  }
  private record(fs: [string, Type][]): Type {
    let row: Type = { t: 'empty' };
    for (const [l, t] of [...fs].reverse()) row = { t: 'ext', label: l, type: t, rest: row };
    return { t: 'rec', row };
  }
  /** columns : List { a : A, b : { c : C } } -> { a : List A, b : { c : List C } } */
  columnsType(t: Type, at: Pos): Type {
    const l = prune(t);
    if (l.t !== 'con' || l.name !== 'List') this.err(`columns needs a list of records`, at);
    const go = (r: Type): Type =>
      this.record(this.fields(r, at, 'columns').map(([k, v]) => [k, prune(v).t === 'rec' ? go(v) : con('List', v)]));
    return go(l.args[0]);
  }
  /** rows : { a : List A, b : { c : List C } } -> List { a : A, b : { c : C } } */
  rowsType(t: Type, at: Pos): Type {
    const go = (r: Type): Type =>
      this.record(
        this.fields(r, at, 'rows').map(([k, v]) => {
          const p = prune(v);
          if (p.t === 'rec') return [k, go(p)];
          if (p.t === 'con' && p.name === 'List') return [k, p.args[0]];
          this.err(`rows needs a record of columns, but field '${k}' is not a list`, at);
        })
      );
    return con('List', go(t));
  }
  addModule(alias: string, members: Map<string, Scheme>): void {
    this.values.set(alias, { kind: 'module', members });
  }
}

// ---------------------------------------------------------------- helpers
const OPTIC_BUILDERS = new Set(['lens', 'andThen', 'both', 'filtered', 'at']);

function isValue(e: Expr): boolean {
  switch (e.k) {
    case 'lam':
    case 'handler':
    case 'num':
    case 'str':
    case 'bool':
    case 'unit':
    case 'var':
    case 'con':
      return true;
    case 'list':
      return e.items.every(isValue) && (!e.rest || isValue(e.rest));
    case 'rec':
      return e.fields.every(f => isValue(f[1]));
    // a constructor applied to values, or an optic built from values (no state, so it may stay polymorphic)
    case 'app': {
      let f: Expr = e;
      while (f.k === 'app') {
        if (!isValue(f.arg)) return false;
        f = f.fn;
      }
      return f.k === 'con' || (f.k === 'var' && OPTIC_BUILDERS.has(f.name));
    }
    default:
      return false;
  }
}

function reverseRow(row: Type): Type {
  const { fields, tail } = rowParts(row);
  let r = tail;
  for (const [l, t] of fields) r = { t: 'ext', label: l, type: t, rest: r };
  return r;
}

function headNum(e: Expr): boolean {
  while (e.k === 'app') e = e.fn;
  return e.k === 'num';
}

function describe(e: Expr): string {
  if (e.k === 'var') return `'${e.name}'`;
  if (e.k === 'field' && e.obj.k === 'var') return `'${e.obj.name}.${e.label}'`;
  if (e.k === 'app') return describe(e.fn);
  return 'the function';
}

/** Is every resume in a clause its last step (then the clause just answers, and compiles to a plain return)? */
function resumesOnlyLast(e: Expr): boolean {
  let ok = true;
  const go = (x: Expr, tail: boolean): void => {
    if (!ok) return;
    switch (x.k) {
      case 'resume':
        if (!tail) ok = false;
        go(x.e, false);
        (x.updates ?? []).forEach(u => go(u.value, false));
        return;
      case 'if':
        go(x.c, false);
        go(x.t, tail);
        go(x.e, tail);
        return;
      case 'match':
        go(x.scrut, false);
        x.arms.forEach(a => {
          if (a.guard) go(a.guard, false);
          go(a.body, tail);
        });
        return;
      case 'let':
        go(x.value, false);
        go(x.body, tail);
        return;
      case 'seq' as any: {
        const xs = (x as any).items ?? [(x as any).a, (x as any).b];
        xs.forEach((y: Expr, i: number) => y && go(y, tail && i === xs.length - 1));
        return;
      }
      case 'handler':
        return; // its resumes are its own
      case 'lam':
        if (JSON.stringify(x.body).includes('"k":"resume"') && !JSON.stringify(x.body).match(/"k":"handler"/))
          ok = false;
        return;
      default:
        for (const v of Object.values(x)) {
          if (Array.isArray(v)) v.forEach(y => y && typeof y === 'object' && 'k' in y && go(y as Expr, false));
          else if (v && typeof v === 'object' && 'k' in v) go(v as Expr, false);
        }
    }
  };
  go(e, true);
  return ok;
}

function allNames(s: Scope): string[] {
  const out: string[] = [];
  for (let c: Scope | undefined = s; c; c = c.parent) out.push(...c.vars.keys());
  return out;
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function suggest(name: string, candidates: string[]): string | undefined {
  let best: string | undefined,
    bd = Infinity;
  for (const c of candidates) {
    const d = distance(name.toLowerCase(), c.toLowerCase());
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best !== undefined && bd <= Math.max(2, Math.floor(name.length / 3)) ? best : undefined;
}
/** units a in a method's type, for an instance's type: units (Money) */
function substUnits(t: TypeAst, v: string, by: string): TypeAst {
  return JSON.parse(JSON.stringify(t), (k, x) =>
    Array.isArray(x) && x.length === 3 && x[0] === `units ${v}` ? [`units (${by})`, x[1], x[2]] : x
  );
}

/** What + and - work on (classes.ts), for messages */
const ADDS = 'numbers, vectors, matrices, records of numbers and types with an Additive instance';
/** whether + takes the Additive path (not plain numbers with units): vectors, matrices, records, own types, class variables */
const additive = (t: Type) =>
  (t.t === 'con' && t.name !== 'Num') || t.t === 'rec' || (t.t === 'var' && !!t.v.cls?.has('Additive'));
/** a type not known yet: a plain type variable (not a size, units or row, and in no class) */
const open = (t: Type) => t.t === 'var' && !t.v.row && !t.v.idx && !t.v.cls?.size;
/** a complex number (Complex<u>) */
const isCx = (t: Type) => t.t === 'con' && t.name === 'Complex';
const CX = con('Complex');
/** a complex number, or a vector or matrix of them */
const hasCx = (t: Type): boolean => {
  const p = prune(t);
  return (
    isCx(p) || (p.t === 'con' && (p.name === 'Vec' || p.name === 'Matrix') && isCx(prune(p.args[p.args.length - 1])))
  );
};
const scalable = (t: Type) => (t.t === 'con' && (t.name === 'Vec' || t.name === 'Matrix')) || t.t === 'rec';
const hintFor = (name: string, cands: string[]) => {
  const s = suggest(name, cands);
  return s ? ` (did you mean '${s}'?)` : '';
};

export { JS };
