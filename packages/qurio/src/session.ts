// A qurio session: cells are split into items, and each item is parsed, type-checked, compiled to
// JS and run in turn (so a value loaded by one item has its type pinned before the next one is
// checked: staged types). The realm is where code runs: the kernel's hidden page, or Node.
import type { LineValue, StepResult } from './lsp.js';
import { Checker, exprTypes, type ItemResult } from './check.js';
import { genItem, jsName, type GenEnv, type Spec } from './codegen.js';
import { freeVars } from './inline.js';
import { readDts, type Loader } from './dts.js';
import { Verifier, refSigOf, showExpr, showType, substitute, type Obligation } from './verify.js';
import { rowExpressions } from './rows.js';
import { cellItems, cellLabel, definedNames, endsInQuestion, freeNames, namesUsed, questionMarks, withoutQuestion } from './names.js';
import { BUILTINS, PRELUDE, RUNTIME } from './prelude.js';
import { DOCS, docOf } from './docs.js';
import { MODULES, qualified, resolveExpr, resolveModules } from './modules.js';
import { GRID_RUNTIME, CF_UNITS } from './grids.js';
import { BAYES_RUNTIME } from './bayes.js';
import { LAZY_RUNTIME } from './lazy.js';
import { SPACE_RUNTIME } from './space.js';
import { UI_RUNTIME } from './ui.js';
import { GPU_RUNTIME } from './gpu.js';
import { registerApp, registerScene, APP_MIME } from './apps.js';
import { AD_RUNTIME } from './ad.js';
import { TABLE_RUNTIME } from './tables.js';
import { Memo } from './memo.js';
import { Provenance, traceable, traceLines } from './why.js';
import { QurioError, lex, parseItem, parseType, splitItems, type Expr, type Item, type Tok } from './syntax.js';
import { BOOL, JS, NUM, STR, UNIT, con, fixSkolems, fresh, generalize, instantiate, unify, learnSize, mono, Printer, prune, rowParts, skolemValues, unitsMode, lin, type Scheme, type Type } from './types.js';
import { Q } from './solver.js';

export interface Realm {
  /** new Function(params..., body) in the realm */
  fn(params: string[], body: string): (...args: any[]) => any;
  /** dynamic import of an ES module in the realm */
  import(url: string): Promise<any>;
}

export interface Output {
  log(text: string, stream: 'stdout' | 'stderr'): void;
  display(bundle: Record<string, unknown>): void;
}

/** A JavaScript package the kernel can import: its module URL and its declaration files. */
/** Binary files and the Arrow library, where the host provides them. */
export interface SessionIO {
  readBytes?(path: string): Promise<Uint8Array>;
  writeBytes?(path: string, bytes: Uint8Array): Promise<void>;
  arrowUrl?: string;
  /** the width a chart has in the notebook, in pixels (charts fill it; heights follow) */
  chartWidth?(): number;
  /** false where the front end cannot size a chart to its container (a plain JupyterLab output grows
   * with a chart that fills it): charts then get the fixed width chartWidth gives */
  chartFill?: boolean;
  /** false: never load a package that is not vendored from the network (esm.sh); importing one is an error */
  remotePackages?: boolean;
}

export interface Package { url: string; entry: string | (() => Promise<string | undefined>); files?: Record<string, string>; load?: Loader }

export type ExecuteResult = ({ status: 'ok' } | { status: 'error'; ename: string; evalue: string; traceback: string[] }) & {
  /** cells (by id, in page order) to run again because they use what this cell defines */
  rerun?: string[];
  /** dependent cells that are slow: marked out of date instead of rerun */
  stale?: string[];
  /** the cell did not run: the cells in rerun (which end with it) run first, because it needs them */
  plan?: boolean;
};

/** Where a cell sits, for reactive notebooks: its id, and cells the user deleted. */
export interface CellInfo { cellId?: string; deleted?: string[]; count?: number }

/** What a cell changed in the session's tables, and the names it defines and uses. */
interface CellRecord { delta: Delta; defines: Set<string>; uses: Set<string>; count?: number; ms: number; ok: boolean; code: string }
type Snapshot = Record<string, Map<unknown, unknown>>;
type Delta = [store: string, key: unknown, value: unknown, deleted: boolean][];
const SLOW_MS = 1500;

export interface Stats { items: number; parseMs: number; checkMs: number; genMs: number; runMs: number; jsBytes: number }

export const HELP = `qurio: an ML-style language with row-typed records and effects, compiled to JavaScript.

Syntax (part of the language, not library functions)
  xs := [1, 2, 3]                       a definition (its type is shown);  f x y := x * y + 1   a function
  f : Num -> Num                        a signature, on its own line before the definition
  xs := [1, 2, 3] ?   xs := … ??        ? at the end shows the type; ?? the value too (a load, name <- readCsv "f", shows nothing unless asked)
  rows |> filter p ? |> map f ?? |> sum ? or ?? after any step (or inside parentheses): its type, or its value as it passes (a spy)
  (in the editor) each definition's value shows faintly beside its line (%values off hides them; tap one for all of it);
  the step button on a cell runs it one definition at a time; tapping a |> shows what flows into it
  \\x -> x + 1   \\{ x, y } -> x * y   \\-> work ()   functions; \\-> e ignores its argument: a computation run later, with (), or map (\\-> 0) xs
  map (it * 2) xs   filter (.mass > 1) rows   short functions: it is the value, .mass its field
  if c then a else b    match o with | Some x -> x | None -> 0    let x = 1 in x + 1
  type Shape = Circle Num | Rect Num Num        effect State = Get : Num | Put : Num -> Unit   (an effect and its operations)
  orNone := handler | return x -> Some x | Fail m -> None    a handler: a function (\\-> <Fail | e> a) -> <e> Opt a
  counter := handler (s = 0) | Get -> resume s | Put n -> resume () with s = n    a handler that keeps state
  handler | flip _ -> append (resume true) (resume false)    resume anywhere, even twice: runs the rest again (by replay)
  orNone (safeDiv 1 0)   earth := handler | Gravity -> resume 9.81   earth (launch 10)   using a handler: a call (its argument is delayed for you)
  penguins <- readCsv "penguins.csv"    wait for a Promise; data gets its type from its value
  import stats   import stats (mean, sd)   import stats as s   import units (*)     a library module
  import js "simple-statistics" as ss pure     a JS/TS package, typed from its .d.ts
  law name (x : Num) : x * x >= 0       a law: proved, or tested on random values
  proof name (xs : List Num) : a == b   an equation you prove step by step, by cases (induction): see induction.ipynb
  class Shape a =                       a class: methods (one per line) and laws that every instance must pass
    area : a -> Num
    law positive x : area x >= 0
  instance Shape Figure =               an instance: the methods for one type; the class's laws are checked for it
    area f := match f with | Circle r -> 3.14 * r ^ 2 | Rect w h -> abs (w * h)
Vectors: vec [3, 4] : Vec 2 Num; u + v, u - v, 2 * v, v / 2, sum vs; norm v, norm v ^ 2, dot u v (records of numbers add and scale too)
  norm : Normed a => a -> Num<units a> measures numbers (norm x = abs x), vectors, matrices, records whose fields share units,
    and your own types (instance Normed T = norm t := …); units a, in any type, are the units of a's numbers; abs is for numbers only
Records: { x = 1, y = 2 }, r.x, { r with x = 5 } (change), { r with new z = 3 }, { r with set z = 3 }, r without z
Tables: a list of records; rs.name is its column (map .name rs), so stats.median planets.moons
Rows: .x is \\r -> r.x (map .name rs); parentheses passed as a function make one: filter (.z > 0 && .sigma > 0) sne,
  each (print (.name ++ ": " ++ show .moons)) rs, map ({ it with new f = .a * 2 }) rs   (it: the whole row)
Effects in types: Str -> <IO> Unit prints; <Fail | e>: Fail and whatever e stands for (the effects of a function passed in);
  \\-> <E> a: a computation for later (Unit -> <E> a); effects combine as a set: <Fail, World>; %type shows them

Core (always there): numbers (sqrt exp log pow abs min max floor round sin cos … pi fmt), lists (map filter foldl
  flatMap each length sum range take drop reverse append concat sortBy groupBy unique count any all first maximum
  minimum head find scanl zipWith zip linspace), vectors (vec norm dot),
  x as km: a quantity shown in a unit you choose (checked to be the same kind; for showing, written last),
  complex numbers (3 + 4i : Complex; re im conj abs phase cis toComplex complex; Complex<m> carries units), text (show split join strLen parseNum), Opt and withDefault, print,
  display, table html markdown, readText, require, toJs fromJs
Modules (import them):
  stats   mean median variance sd quantile correlation
  frames  readCsv parseCsv readColumns rows columns readArrow writeArrow toArrow fromArrow
  chart   plot [line .x .y rs, points, steps, bars, errorBars .x .y .err rs, histogram .x rs, curve f lo hi, band lo hi, heat/diverging .x .y .z rs,
          labels, rules, tiles, shade, guide] |> titled "title" "subtitle" |> xLabel "…" |> logX ; layer |> named "fit"
  units   meter km megaparsec eV speedOfLight planck boltzmann …: Num<m/s^2>; values are SI, so 3 * km, d / megaparsec
          + - and comparisons need the same units; * / ^2 combine them; exp, log, sin need none
  linalg  Matrix m n a, Vec (n + 1) a: matrix matmul mulVec transpose solve outer identity matchSize vhead vtail …
  optics  lens .mu1.e, every, both a b, filtered p, some, at i; compose with >>; view, listOf, set, over
  grids   Grid { lat : Num, lon : Num, month : Num } Num<K>: fromTable gridOf cells values mapGrid; reduce .month mean g,
          select .lon p g, pick .lat 40 g, coords .lat g; combine (-) a b (matched by name); readZarr writeZarr load
  bayes   models: Sample (normal 0 1), flip 0.5, observe (binomial 10 p) 7, condition b  :  \\-> <Sample, Factor> a
          inference: enumerate m, importance n m, rejection n m, mh n m, smc n m, evidence n m -> List { p, value }
          reading results: expect f r, probability p r, resample n r; bernoulli binomial categorical uniformDraw poisson
          uniform normal beta gamma exponential logDensity
  lazy    Seq a, computed as far as needed: iterate f x, unfold, naturals, mapSeq, filterSeq, scanSeq, zipSeq;
          prefix n s, takeWhile p s, firstWhere p s, settle 1e-12 s (the first value that stops changing)
  tables  summarise .species (\\rows -> { n = length rows }) t, tally .island t, innerJoin .id a b, describe t
  space   3D views to turn: scene [points3 .x .y .z rs, path3, surface f x0 x1 y0 y1, mesh m, isosurface level grid] |> palette "inferno"
  ui      apps: ui.app { init, update, view } with ui.page, ui.slider, ui.choose, ui.stat, ui.view, ui.card …; ui.program for commands
  calculus  exact derivatives of any qurio function: derivative f x : Num<v/u> for f : Num<u> -> Num<v>;
          derivative (derivative f) x; gradient f [x, y]; minimize f [x0, y0] (BFGS)
Facts in types: d : Num where it != 0     stats.mean : (xs : List Num where length xs > 0) -> Num
Finding things: %help MODULE lists a module, each function with its type and what it does (%help chart); %help NAME one function;
  %find TYPE the functions of every module that fit a type (%find View -> View: the options of charts and scenes);
  in the editor, after |> the suggestions are the functions that take what flows in
Magics: %types off|on   %units on|off   %notes on|off   %type EXPR   %why NAME (how a value was computed)   %js ITEM   %proofs CODE   %env   %stats   %reset   %help`;

import { checkProof } from './proofs.js';
/** modules that are the user's own .qr files (MODULES is shared by every session) */
const FILE_MODULES = new Set<string>();

export class Session {
  checker!: Checker;
  verifier!: Verifier;
  private pureModules = new Set<string>();
  private proofs?: Obligation[];
  private memo = new Memo();
  private why = new Provenance();
  // reactivity: cells by id, their order on the page, and the state after the prelude
  private cells = new Map<string, CellRecord>();
  private order: string[] = [];
  /** show the type of each new definition under its cell (%types on|off) */
  /** types under definitions: off by default (%types on shows them all; a definition ending in ? shows its own) */
  private showTypes = false;
  /** the values beside each definition's line, by cell (%values off hides them) */
  private showValues = true;
  /** the notes under a cell about facts checked when the code runs (%notes off hides them; the checks still run) */
  private showNotes = true;
  private lineHints = new Map<string, Map<number, LineValue>>();
  private arrowLib?: Promise<any>;
  private base?: Snapshot;
  private current?: string;
  private pending = new Set<string>();
  /** every code cell's source, from the page (%cells): what cells that have not run yet define */
  private sources = new Map<string, string>();
  /** cells marked out of date (slow dependents that were not rerun) */
  private outOfDate = new Set<string>();
  env!: Record<string, unknown>;
  rt: any;
  stats!: Stats;
  private out: Output = { log: () => undefined, display: () => undefined };
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private realm: Realm, private packages: Record<string, Package> = {}, private readFile?: (path: string) => Promise<string>, private io: SessionIO = {}) {}

  /** Set up builtins and compile the prelude (qurio source). */
  async init(): Promise<void> {
    unitsMode.seen = false; unitsMode.forced = undefined;
    this.checker = new Checker();
    this.verifier = new Verifier({
      pure: n => this.isPure(n),
      numResult: n => { const b = this.checker.values.get(n); if (b?.kind !== 'value') return false; let t = prune(b.scheme.type); while (t.t === 'fun') t = prune(t.to); return t.t === 'con' && t.name === 'Num'; },
    });
    this.pureModules.clear();
    this.env = {};
    this.rt = this.realm.fn([], `return ${RUNTIME}`)();
    this.rt.g = this.realm.fn([], `return ${GRID_RUNTIME}`)()(this.rt); // grids and Zarr
    this.rt.b = this.realm.fn([], `return ${BAYES_RUNTIME}`)()(this.rt); // probabilistic models
    this.rt.z = this.realm.fn([], `return ${LAZY_RUNTIME}`)()(this.rt); // lazy sequences
    this.rt.ar = this.realm.fn([], `return ${AD_RUNTIME}`)()(this.rt); // arithmetic that also takes dual numbers
    this.rt.t = this.realm.fn([], `return ${TABLE_RUNTIME}`)()(this.rt); // table verbs
    this.rt.ui = this.realm.fn([], `return ${UI_RUNTIME}`)()(this.rt); // apps (ui.ts)
    this.realm.fn([], `return ${GPU_RUNTIME}`)()(this.rt); // gpu.repeat (gpu.ts)
    this.realm.fn([], `return ${SPACE_RUNTIME}`)()(this.rt); // 3D views (space.ts)
    // an app (or a piece of one) shown in a notebook: kept on the page, and drawn by the app renderer (ui-render.ts)
    this.rt.sceneKeep = (d: unknown) => registerScene(d);
    this.rt.appBundle = (v: any) => ({ [APP_MIME]: { id: registerApp(v.$app ? v : { $app: true, init: null, update: () => (s: unknown) => s, view: () => v }), static: !v.$app }, 'text/plain': v.$app ? '<app>' : '<ui element>' });
    this.rt.out = {
      print: (v: unknown) => this.out.log(this.rt.show(v) + '\n', 'stdout'),
      display: (v: unknown) => { const b = this.rt.bundle(v); if (b) this.out.display(b); },
      read: (path: string) => this.readFile ? this.readFile(path) : Promise.reject(new Error('no file access')),
      readBytes: (path: string) => this.io.readBytes ? this.io.readBytes(path) : Promise.reject(new Error('no file access')),
      writeBytes: (path: string, b: Uint8Array) => this.io.writeBytes ? this.io.writeBytes(path, b) : Promise.reject(new Error('no file access')),
      chartWidth: () => { try { return this.io.chartWidth?.() || 0; } catch { return 0; } },
      chartFill: () => this.io.chartFill !== false,
      arrow: () => this.io.arrowUrl ? (this.arrowLib ??= this.realm.import(this.io.arrowUrl)) : Promise.reject(new Error('Arrow is not available here'))
    };
    const [optLine, ...lines] = PRELUDE.trim().split('\n');
    await this.item(parseItem(optLine), SILENT); // type Opt a = None | Some a (builtins use it)
    for (const l of lines.filter(l => l.startsWith('effect '))) await this.item(parseItem(l), SILENT); // effects builtins name (Sample, Factor)
    const rest = lines.filter(l => !l.startsWith('effect '));
    const impls = this.realm.fn(['$rt'], `return {${BUILTINS.map(([n, , js]) => `${JSON.stringify(n)}:${js}`).join(',')}}`)(this.rt);
    for (const [name, type] of BUILTINS) {
      const ast = parseType(type);
      this.checker.define(name, this.checker.schemeOf(ast));
      this.verifier.addSig(name, ast);
      this.env[name] = impls[name];
    }
    // + and - on a value of the notebook's own type use its instance of Additive ($rt.ar, classes.ts)
    this.rt.classOp = (method: string, v: unknown) => {
      const h = this.headOf(v, method);
      const f = this.env[`${method}@${h}`];
      if (!f) throw new Error(`${method}: there is no instance of Additive for ${h}`);
      return f;
    };
    const coreNorm = this.env.norm; // the built-in members of Normed share one norm (numbers, vectors, matrices, records)
    const r = await this.run(rest.join('\n'), SILENT);
    if (r.status === 'error') throw new Error(`prelude: ${r.traceback.join('\n')}`);
    // the built-in members of Additive (classes.ts): add and negate are + and unary -
    for (const h of ['Num', 'Complex', 'Vec', 'Matrix', 'record']) {
      this.env[`add@${h}`] = (a: unknown) => (b: unknown) => this.rt.ar.add(a, b);
      this.env[`negate@${h}`] = (a: unknown) => this.rt.ar.neg(a);
    }
    for (const h of ['Num', 'Complex', 'Vec', 'Matrix', 'record']) this.env[`norm@${h}`] = coreNorm;
    // the library outside the core lives in modules, under qualified names (stats.mean)
    for (const [m, { names }] of Object.entries(MODULES)) if (!FILE_MODULES.has(m)) for (const n of names) {
      if (this.checker.values.has(qualified(m, n))) continue; // a builtin already named with its module (ui.row: the core has row)
      const b = this.checker.values.get(n), q = qualified(m, n);
      if (!b) throw new Error(`module ${m}: no '${n}' in the library`);
      this.checker.values.set(q, b); this.checker.values.delete(n);
      this.env[q] = this.env[n]; delete this.env[n];
      this.verifier.rename(n, q);
    }
    this.checker.markLayout();
    this.checker.markCore();
    this.stats = { items: 0, parseMs: 0, checkMs: 0, genMs: 0, runMs: 0, jsBytes: 0 };
    this.base = this.capture();
    this.cells.clear();
    this.pending.clear();
    this.checker.laterHint = name => this.laterHint(name);
  }

  // ---------------------------------------------------------------- reactivity
  /** The session's tables: everything a cell can define. */
  private stores(): Snapshot {
    const c = this.checker as any, v = this.verifier as any;
    return {
      values: c.values, types: c.types, ctors: c.ctors, effects: c.effects, opEffect: c.opEffect, valueOps: c.valueOps, classes: c.classes, instances: c.instances,
      opTypes: c.opTypes, aliases: c.moduleAliases, csigs: c.sigs, vsigs: v.sigs, vshown: v.shown, vpending: v.pending, vpendingShown: v.pendingShown,
      vinline: v.inline, vglobals: v.globals, vvalueOps: v.valueOps
    };
  }
  private capture(): Snapshot {
    const out: Snapshot = {};
    for (const [k, m] of Object.entries(this.stores())) out[k] = new Map(m);
    out.env = new Map(Object.entries(this.env));
    out.pure = new Map([...this.pureModules].map(n => [n, true]));
    return out;
  }
  private restore(s: Snapshot): void {
    for (const [k, m] of Object.entries(this.stores())) { m.clear(); for (const [a, b] of s[k]) m.set(a, b); }
    for (const k of Object.keys(this.env)) delete this.env[k];
    for (const [a, b] of s.env) this.env[a as string] = b;
    this.pureModules.clear();
    for (const a of s.pure.keys()) this.pureModules.add(a as string);
  }
  private diff(before: Snapshot): Delta {
    const now = this.capture(), d: Delta = [];
    for (const k of Object.keys(now)) {
      for (const [key, v] of now[k]) if (before[k].get(key) !== v || !before[k].has(key)) d.push([k, key, v, false]);
      for (const key of before[k].keys()) if (!now[k].has(key)) d.push([k, key, undefined, true]);
    }
    return d;
  }
  /** Cells on the page above this one, in order (cells not yet placed count as below everything). */
  private above(id: string): string[] {
    const i = this.order.indexOf(id);
    return (i < 0 ? this.order : this.order.slice(0, i)).filter(c => this.cells.has(c));
  }
  private below(id: string): string[] {
    const i = this.order.indexOf(id);
    return i < 0 ? [] : this.order.slice(i + 1).filter(c => this.cells.has(c));
  }
  /** The state a cell sees: the prelude, then what each cell above it defined, top to bottom. */
  private stateFor(id: string): Snapshot {
    const s: Snapshot = {};
    for (const [k, m] of Object.entries(this.base!)) s[k] = new Map(m);
    for (const c of this.above(id)) for (const [k, key, v, del] of this.cells.get(c)!.delta) del ? s[k].delete(key) : s[k].set(key, v);
    return s;
  }
  private label(id: string): string {
    const n = this.cells.get(id)?.count;
    const i = this.order.indexOf(id);
    return n ? `cell [${n}]` : i >= 0 ? `the ${ordinal(i + 1)} code cell` : 'another cell';
  }
  private laterHint(name: string): string | undefined {
    if (!this.current) return undefined;
    const i = this.order.indexOf(this.current);
    for (const c of [...this.order.slice(0, Math.max(i, 0))].reverse()) { // the nearest cell above that defines it
      const r = this.cells.get(c);
      if (r?.ok && r.defines.has(name)) break;
      if (this.definesOf(c).has(name)) {
        const where = `${this.label(c)} above`;
        return r ? ` (it is defined in ${where}, which failed: fix that cell first)` : ` (it is defined in ${where}, which has not run yet)`;
      }
    }
    const c = this.below(this.current).find(c => this.cells.get(c)!.defines.has(name));
    return c ? ` (it is defined further down, in ${this.label(c)}: names follow the page from top to bottom, so move that cell above this one)` : undefined;
  }

  /** What a cell defines: from its last run, or, for a cell that has not run, from its source. */
  private definesOf(id: string): Set<string> {
    const r = this.cells.get(id), src = this.sources.get(id);
    if (r && (src === undefined || src === r.code)) return r.ok ? r.defines : definedNames(r.code);
    return src === undefined ? new Set() : definedNames(src);
  }
  /** Does a cell need to run before the cells that use it? It has not run, was edited since, or is out of date.
   *  (A cell that failed with this same code is left alone: running it again would not help.) */
  private needsRun(id: string): boolean {
    const r = this.cells.get(id), src = this.sources.get(id);
    return !r || (src !== undefined && src !== r.code) || this.outOfDate.has(id) || this.pending.has(id);
  }
  /** The cells above that this cell needs and that have to run first, in page order: a cell runs first if it
   *  has not run, was edited or is out of date, or if a cell it needs runs first. A failed cell stops the plan. */
  private plan(id: string, code: string): { run: string[]; failed?: [string, string] } {
    if (!this.sources.size) return { run: [] };
    const memo = new Map<string, boolean>(), run = new Set<string>();
    let failed: [string, string] | undefined;
    // what a cell needs from the cells above: the nearest definition of each name it uses (but does not define
    // itself); a failed definition counts only if no earlier one succeeded, since the name is still there then
    const deps = (code: string, pos: number): [string, string][] => {
      const out: [string, string][] = [], own = definedNames(code);
      for (const n of namesUsed(code)) {
        if (own.has(n)) continue;
        let failedAt: string | undefined, found = false;
        for (let j = pos - 1; j >= 0 && !found; j--) {
          const c = this.order[j];
          if (!this.definesOf(c).has(n)) continue;
          const r = this.cells.get(c);
          if (r && !r.ok && !this.needsRun(c)) { failedAt ??= c; continue; }
          out.push([n, c]); found = true;
        }
        if (!found && failedAt) out.push([n, failedAt]);
      }
      return out;
    };
    const needs = (c: string): boolean => { // must c run (again) before the cells that use it?
      if (memo.has(c)) return memo.get(c)!;
      memo.set(c, false);
      const src = this.sources.get(c) ?? this.cells.get(c)?.code ?? '';
      let any = this.needsRun(c);
      for (const [n, d] of deps(src, this.order.indexOf(c))) {
        const r = this.cells.get(d);
        if (r && !r.ok && !this.needsRun(d)) failed ??= [n, d];
        if (needs(d)) any = true;
      }
      memo.set(c, any);
      if (any) run.add(c);
      return any;
    };
    const pos = this.order.indexOf(id);
    if (pos > 0) for (const [n, d] of deps(code, pos)) {
      const r = this.cells.get(d);
      if (r && !r.ok && !this.needsRun(d)) failed ??= [n, d];
      needs(d);
    }
    return { run: this.order.filter(c => run.has(c)), failed };
  }

  /** For each code cell: how many cells above Run would run first, and how many below would run after it
   *  (the cells that use what it defines, transitively; slow ones only get marked out of date). */
  preview(): Record<string, { before: string[]; after: string[] }> | undefined {
    if (!this.sources.size) return undefined;
    const out: Record<string, { before: string[]; after: string[] }> = {};
    for (const id of this.order) {
      const code = this.sources.get(id) ?? '';
      const before = this.plan(id, code).run;
      const changed = new Set(this.definesOf(id));
      const after: string[] = [];
      if (changed.size) for (const c of this.order.slice(this.order.indexOf(id) + 1)) {
        const r = this.cells.get(c);
        if (!r) continue; // a cell that has not run is not rerun
        if ([...r.uses].some(n => changed.has(n))) { after.push(c); r.defines.forEach(n => changed.add(n)); }
        else r.defines.forEach(n => changed.delete(n));
      }
      if (before.length || after.length) out[id] = { before, after };
    }
    return out;
  }

  /** What the page shows for each code cell instead of its execution count (names.ts cellLabel); a name an
   *  earlier cell defines too is marked: this cell's definition is the one that counts from here on. */
  labels(): Record<string, string> {
    const out: Record<string, string> = {};
    const seen = new Set<string>();
    for (const id of this.order) {
      const { label, names } = cellLabel(this.sources.get(id) ?? '');
      const again = names.filter(n => seen.has(n));
      names.forEach(n => seen.add(n));
      if (label) out[id] = again.length && label.split(/, | \+/)[0] === names[0] ? `${label} (again)` : label;
    }
    return out;
  }

  /** The notebook's code cells, in page order, with their sources (from the run-plan comm, or %cells). */
  setCells(cells: [string, string][]): void {
    this.order = cells.map(([id]) => id);
    this.sources = new Map(cells);
  }

  /** Run a cell of a reactive notebook: see the cells above, then report the cells below that depend on it. */
  private async runCell(code: string, out: Output, info: CellInfo): Promise<ExecuteResult> {
    const id = info.cellId!;
    const { run: first, failed } = this.plan(id, code);
    if (failed) {
      const msg = `this cell depends on ${this.label(failed[1])} above (for '${failed[0]}'), which failed: fix that cell first`;
      return { status: 'error', ename: 'error', evalue: msg, traceback: [`error: ${msg}`] } as ExecuteResult;
    }
    if (first.length) { // run the cells above it needs first; the page runs them, then this cell again
      out.log(`first running the cell${first.length > 1 ? 's' : ''} above that this one needs: ${first.map(c => this.label(c)).join(', ')}\n`, 'stdout');
      [...first, id].forEach(c => this.pending.add(c)); // they run next: not also as dependents of each other
      return { status: 'ok', rerun: [...first, id], stale: [], plan: true };
    }
    const changed = new Set<string>();
    for (const d of info.deleted ?? []) {
      const r = this.cells.get(d);
      if (r) { r.defines.forEach(n => changed.add(n)); this.cells.delete(d); }
      this.order = this.order.filter(c => c !== d);
    }
    if (!this.order.includes(id)) this.order.push(id);
    const old = this.cells.get(id);
    old?.defines.forEach(n => changed.add(n));
    this.restore(this.stateFor(id));
    const before = this.capture();
    this.current = id;
    this.lineHints.set(id, new Map());
    const t0 = performance.now();
    let result: ExecuteResult;
    try { result = await this.run(code, out); } finally { this.current = undefined; }
    const delta = this.diff(before);
    const defines = new Set<string>();
    for (const [k, key] of delta) if (['values', 'types', 'ctors', 'effects', 'opEffect', 'valueOps', 'aliases', 'classes', 'instances'].includes(k)) defines.add(String(key));
    const magic = code.trimStart().startsWith('%') && !/^%(proofs|types|units|notes|values)\b/.test(code.trimStart()); // a setting line (%notes off) keeps the rest of the cell's definitions
    const rec: CellRecord = { delta: magic ? [] : delta, defines: magic ? new Set() : defines, uses: namesUsed(code), count: info.count, ms: performance.now() - t0, ok: result.status === 'ok', code };
    this.outOfDate.delete(id);
    this.cells.set(id, rec);
    rec.defines.forEach(n => changed.add(n));
    // a redefinition says which definition it replaces
    if (result.status === 'ok') for (const n of rec.defines) {
      if (!this.checker.values.has(n) || PRELUDE_NAMES.has(n)) continue;
      const prev = [...this.above(id)].reverse().find(c => this.cells.get(c)!.defines.has(n));
      if (prev) out.log(`note: '${n}' replaces the definition in ${this.label(prev)}\n`, 'stdout');
    }
    // dependents: cells below that use a changed name (unless a cell in between defines it again), transitively
    this.pending.delete(id);
    const rerun: string[] = [], stale: string[] = [];
    for (const c of this.below(id)) {
      const r = this.cells.get(c)!;
      if ([...r.uses].some(n => changed.has(n))) {
        if (!this.pending.has(c)) (r.ms > SLOW_MS || result.status !== 'ok' ? stale : rerun).push(c);
        r.defines.forEach(n => changed.add(n));
      } else r.defines.forEach(n => changed.delete(n));
    }
    rerun.forEach(c => this.pending.add(c));
    stale.forEach(c => this.outOfDate.add(c));
    // leave the session in the state after the last cell, for completion and inspection
    return { ...result, rerun, stale };
  }

  execute(code: string, out: Output, info: CellInfo = {}): Promise<ExecuteResult> {
    const p = this.queue.then(() => (info.cellId && this.base ? this.runCell(code, out, info) : this.run(code, out)));
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** A built app asks for this before it runs its program: the whole program is then known, and if no
   *  derivative, gradient or sampler is in it (or in the files it imports), its numbers are always plain
   *  numbers, so arithmetic compiles to JavaScript's own (codegen.ts, spec). A notebook never does this:
   *  a later cell could take the derivative of an earlier function. */
  async wholeProgram(code: string): Promise<boolean> {
    const seen = new Set<string>();
    const dual = /\b(derivative|gradient|minimize|calculus|bayes)\b/;
    const scan = async (text: string): Promise<boolean> => {
      const plain = text.replace(/--.*$/gm, '').replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
      if (dual.test(plain)) return false;
      for (const m of plain.matchAll(/^\s*import\s+([A-Za-z_]\w*)/gm)) {
        const name = m[1];
        if (seen.has(name) || (MODULES[name] && !FILE_MODULES.has(name))) continue;
        seen.add(name);
        let t: string | undefined;
        try { t = this.readFile ? await this.readFile(`${name}.qr`) : undefined; } catch { t = undefined; }
        if (t !== undefined && !(await scan(t))) return false;
      }
      return true;
    };
    this.spec = (await scan(code)) ? this.typeInfo() : undefined;
    return !!this.spec;
  }
  /** kinds from types, and definitions that can be put where they are called: what spec mode uses, and what
   *  gpu.repeat and gpu.run need in a notebook too, to turn a step into GPU shaders (codegen.ts, gpuPlan) */
  private typeInfo(): Spec {
    return {
      kind: e => {
        const t0 = exprTypes.get(e);
        if (!t0) return undefined;
        const t = prune(t0);
        if (t.t !== 'con') return undefined;
        if (t.name === 'Num') return 'num';
        if (t.name === 'Str' || t.name === 'Bool') return 'prim';
        if (t.name === 'Vec') { const a = prune(t.args[1]); return a.t === 'con' && a.name === 'Num' ? 'vec' : undefined; }
        return undefined;
      },
      arity: n => this.arities.get(n),
      inline: n => {
        const d = this.inlineAsts.get(n), at = this.definedAt.get(n);
        if (!d || at === undefined || !d.params.length || !d.params.every(p => p.k === 'pvar')) return undefined;
        const params = d.params.map(p => (p as { name: string }).name);
        const fv = freeVars(d.body, new Set([...params, d.name]));
        if (!fv || fv.has(d.name)) return undefined; // it calls itself
        for (const v of fv) if ((this.definedAt.get(v) ?? 0) > at) return undefined; // a name it uses was defined again later
        return { params, body: d.body };
      },
      pureCall: e => {
        // the function's type where it is called: no effect on any of its arrows
        let f: Expr = e;
        while (f.k === 'app') f = f.fn;
        const t0 = exprTypes.get(f);
        if (!t0) return false;
        let t = prune(t0);
        while (t.t === 'fun') {
          const eff = prune(t.eff);
          if (eff.t !== 'empty' && eff.t !== 'var') return false;
          t = prune(t.to);
        }
        return true;
      }
    };
  }
  private gpuInfo?: Spec;
  private spec?: Spec;
  /** definitions compiled with an uncurried form, and how many parameters it takes (spec) */
  private arities = new Map<string, number>();
  /** each definition's tree (inlining, spec), and when each name was last defined */
  private inlineAsts = new Map<string, Extract<Item, { k: 'def' }>>();
  private definedAt = new Map<string, number>();
  private defCount = 0;

  private async run(code: string, out: Output): Promise<ExecuteResult> {
    this.out = out;
    let first = code.split('\n', 1)[0].trim();
    const ts = /^%(types|units|values|notes)\s+(on|off)$/.exec(first);
    if (ts) { // a setting, then the rest of the cell runs as usual
      if (ts[1] === 'types') this.showTypes = ts[2] === 'on'; else if (ts[1] === 'values') this.showValues = ts[2] === 'on'; else if (ts[1] === 'notes') this.showNotes = ts[2] === 'on'; else unitsMode.forced = ts[2] === 'on';
      code = code.slice(code.indexOf('\n') + 1 || code.length);
      first = code.split('\n', 1)[0].trim();
      if (!code.trim()) return { status: 'ok' } as ExecuteResult;
    }
    try {
      if (first.startsWith('%')) return await this.magic(first, code.slice(code.indexOf('\n') + 1 || code.length), out);
      const items: [Item, string, number, 0 | 1 | 2][] = [];
      let t0 = performance.now();
      for (const [line0, text] of splitItems(code)) {
        const marks = questionMarks(text); // xs := [1, 2, 3] ?   shows the type of this one definition; ?? its value too
        const src = marks ? withoutQuestion(text) : text;
        items.push([parseItem(src, line0), src, line0, marks]);
      }
      if (this.stats) this.stats.parseMs += performance.now() - t0;
      for (const [it, src, , marks] of items) await this.item(it, out, marks > 0, src, marks === 2);
      return { status: 'ok' };
    } catch (e) {
      return this.error(e, code);
    }
  }

  private error(e: unknown, code: string): ExecuteResult {
    if (e instanceof QurioError) {
      const lines = code.split('\n');
      const at = e.at;
      const excerpt = at && lines[at.line - 1] !== undefined ? `\n  ${String(at.line).padStart(3)} | ${lines[at.line - 1]}\n        ${' '.repeat(at.col - 1)}^` : '';
      const where = at ? ` (line ${at.line}, column ${at.col})` : '';
      return { status: 'error', ename: e.kind, evalue: e.message, traceback: [`${e.kind}${where}: ${e.message}${excerpt}`] };
    }
    const err = e as any;
    let msg = String(err?.message ?? err);
    if (/Maximum call stack|too much recursion/.test(msg)) msg = 'the computation went too deep: a recursion more than about 10000 calls deep, or a handler clause that resumes, not as its last step, more than about 1000 times. To collect results, keep them in the handler instead: handler (xs = []) | yield x -> resume () with xs = append xs [x]';
    return { status: 'error', ename: 'RuntimeError', evalue: msg, traceback: [`RuntimeError: ${msg}`] };
  }

  private typeLine(name: string, t: Type): string {
    return `${name} : ${new Printer().scan(t).type(t)}\n`;
  }
  /** The type of a definition, with the facts inferred for it when it has no written signature. */
  private defLine(name: string, t: Type): string {
    const inf = this.verifier.inferred.get(name);
    if (!inf) return this.typeLine(name, t);
    const vars = (e: Expr, out: Set<string>) => JSON.stringify(e, (_, v) => { if (v && v.k === 'var') out.add(v.name); return v; });
    // a parameter's own fact calls it 'it'; it needs its name in the type when another fact mentions it
    const used = new Set<string>();
    inf.params.forEach(p => { if (p.pred) { const s = new Set<string>(); vars(p.pred, s); s.delete(p.name); s.forEach(n => used.add(n)); } });
    if (inf.result) vars(inf.result, used);
    const params = inf.params.map(p => ({
      binder: used.has(p.name) ? p.name : undefined,
      pred: p.pred ? showExpr(substitute(p.pred, new Map([[p.name, { k: 'var', name: 'it', at: p.pred.at } as Expr]]))) : undefined,
    }));
    return `${name} : ${new Printer().scan(t).refined(t, params, inf.result ? showExpr(inf.result) : undefined)}\n`;
  }

  private async item(it: Item, out: Output, ask = false, src = '', spy = false): Promise<void> {
    if (this.stats) this.stats.items++;
    const show = this.showTypes || ask;
    if (it.k === 'import') return this.importJs(it, show ? out : SILENT); // say what came in only when asked: import … ? or %types on
    if (it.k === 'use') return await this.importModule(it, show ? out : SILENT, ask);
    let t0 = performance.now();
    resolveModules(it, this.checker.moduleAliases);
    rowExpressions(it, name => { const b = this.checker.values.get(name); return b && b.kind === 'value' ? b.scheme.type : undefined; });
    const res = this.checker.item(it);
    if (it.k === 'def') this.defAsts.set(it.name, it); // the equations a proof may unfold
    let t1 = performance.now();
    // e ? inside the code: its type, now; e ??: its value too, when it runs (see spy below)
    const traceText = (e: { span: [number, number] }) => src ? src.slice(e.span[0], e.span[1]).replace(/ \?\??(?= |\)|$)/g, '').trim().replace(/\s+/g, ' ') : 'here';
    const spies = new Map<string, { label: string; type: Type; hits: number }>();
    for (const { e, t } of this.checker.traces) {
      if (e.mode === 'type') out.log(this.typeLine(traceText(e), t), 'stdout');
      else spies.set(e.span.join(':'), { label: traceText(e), type: t, hits: 0 });
    }
    this.rt.spy = (id: string, v: unknown) => { // shows the first few values that pass (a spy in a function may run often)
      const sp = spies.get(id);
      if (sp && ++sp.hits <= 3) {
        out.log(this.typeLine(sp.label, sp.type).replace(/\n$/, ' =\n'), 'stdout');
        const b = this.rt.bundle(v, this.unitTree(sp.type));
        if (b) out.display(b);
      }
      return v;
    };
    const st = this.stats ?? { items: 0, parseMs: 0, checkMs: 0, genMs: 0, runMs: 0, jsBytes: 0 };
    st.checkMs += t1 - t0;
    if (it.k === 'effect') this.verifier.effect(it);
    if (it.k === 'type' || it.k === 'effect') {
      for (const name of [it.name, ...(res.defines ?? [])]) this.memo.changed(name);
      for (const name of res.defines ?? []) this.env[name] = this.runtimeValue(it, name);
      if (it.k === 'effect' && show) for (const op of it.ops) { // fail : Str -> <Fail> a   gravity : <World> Num
        const b = this.checker.values.get(op.name);
        out.log(op.ty.k === 'tfun' && b?.kind === 'value' ? this.typeLine(op.name, b.scheme.type) : `${op.name} : <${it.name}> ${showType(op.ty)}\n`, 'stdout');
      }
      return;
    }
    if (it.k === 'class') {
      for (const m of it.methods) {
        this.memo.changed(m.name);
        const b = this.checker.values.get(m.name);
        this.env[m.name] = b?.kind === 'value' && b.method ? this.dispatcher(it.name, m.name, b.method.dispatch) : undefined;
        if (show && b?.kind === 'value') out.log(this.typeLine(m.name, b.scheme.type), 'stdout');
      }
      return;
    }
    if (it.k === 'instance') return this.instance(it, res, out, show);
    if (it.k === 'sig') { this.verifier.sig(it.name, it.ty); return; }
    if (it.k === 'law') return this.law(it, res, out);
    if (it.k === 'proof') { // proofs.ts: each step checked; a proof that holds can be used by later ones
      const shown = checkProof(it, { defs: this.defAsts, proved: this.provedEqs });
      out.display({ 'text/html': shown.html, 'text/plain': shown.text });
      this.provedEqs.set(it.name, it);
      return;
    }
    const obligations = this.verifier.item(it); // may rewrite it to check unproved facts at run time
    this.proofs?.push(...obligations);
    st.checkMs += performance.now() - t1;
    // a definition that only computes, run again with the same code and inputs, keeps its value (memo.ts)
    const memoKey = it.k === 'def' && src && (it.params.length > 0 || res.pure) ? this.memo.key(src, freeNames([it])) : undefined;
    const keptMs = memoKey !== undefined && it.k === 'def' && it.name in this.env ? this.memo.kept(it.name, memoKey) : undefined;
    let value: unknown;
    const t2 = performance.now();
    if (keptMs !== undefined && it.k === 'def') {
      value = this.env[it.name];
      if (keptMs > 300) out.log(`${it.name}: kept from the last run (it took ${(keptMs / 1000).toFixed(1)} s, and nothing it uses has changed)\n`, 'stdout');
    } else {
      const g = genItem(it, this.genEnv())!;
      if (it.k === 'def' || it.k === 'bind') { this.definedAt.set(it.name, ++this.defCount); if (it.k === 'def') this.inlineAsts.set(it.name, it); else this.inlineAsts.delete(it.name); }
      if (this.spec && it.k === 'def') { if (/\.u=/.test(g.body) && g.body.includes(`${jsName(it.name)}$u=`)) this.arities.set(it.name, it.params.length); else this.arities.delete(it.name); }
      st.genMs += performance.now() - t1;
      st.jsBytes += g.body.length;
      value = this.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + g.body)(this.env, this.rt);
      if (it.k === 'def') { if (memoKey !== undefined) this.memo.computed(it.name, memoKey, performance.now() - t2); else this.memo.forget(it.name); }
      if (it.k === 'bind') this.memo.forget(it.name);
    }
    if (src && out !== SILENT) this.why.record(it, src); // the notebook's own names, not the prelude's
    if (it.k === 'bind') value = await value;
    for (const sp of spies.values()) if (sp.hits > 3) out.log(`${sp.label}: ${sp.hits} values passed; the first 3 are shown\n`, 'stdout');
    // an expression whose type is a Promise (writeArrow ...) is waited for, and its result shown
    if (it.k === 'expr') { const t = prune(res.type!); if (t.t === 'con' && t.name === 'Promise') value = await value; }
    st.runMs += performance.now() - t2;
    const notes = this.proofs || !this.showNotes ? [] : obligations.filter(o => !o.proved && !o.lifted);
    const noteText = this.checker.warnings.splice(0).map(w => `note: ${w.text}\n`).join('') + notes.map(o => `note: could not prove ${o.pred} (${o.what}, line ${o.at.line}); it is checked when the code runs${o.hint ? `\n  the signature could ask for it: ${o.hint}` : ''}\n`).join('');
    if (it.k === 'def' || it.k === 'bind') stageSizes(it.k === 'def' ? res.scheme!.type : res.type!, value);
    if (it.k === 'def') {
      this.env[it.name] = value;
      const refined = this.verifier.shown.get(it.name);
      const typeText = !show ? '' : refined ? `${it.name} : ${showType(refined)}\n` : this.defLine(it.name, res.scheme!.type);
      if (typeText + noteText) out.log(typeText + noteText, 'stdout');
      if (spy && typeof value !== 'function') { const b = this.rt.bundle(value, this.unitTree(res.scheme!.type)); if (b) out.display(b); } // x := … ??  shows its value
      this.hint(it, src, value, res.scheme!.type);
    } else if (it.k === 'bind') {
      let t = prune(res.type!);
      let staged = false;
      if (t.t === 'var' || (t.t === 'con' && t.name === 'Js')) { t = typeOfValue(value); staged = true; }
      fixSkolems(t);
      this.checker.define(it.name, staged ? mono(t) : generalize(t));
      this.env[it.name] = value;
      this.verifier.bindData(it.name, value);
      if (show) out.log(this.typeLine(it.name, t), 'stdout');
      const missing = (value as any)?.$missing as Record<string, number> | undefined;
      if (missing && Object.keys(missing).length) out.log(`missing values: ${Object.entries(missing).map(([k, n]) => `${k} ${n}`).join(', ')} (numbers: NaN, text: "")\n`, 'stdout');
      if (spy) { const b = this.rt.bundle(value, this.unitTree(t)); if (b) out.display(b); } // name <- readCsv "f" ??  shows what came in
      this.hint(it, src, value, t);
    } else {
      if (ask && res.type) out.log(this.typeLine(src.trim().replace(/\s+/g, ' '), res.type), 'stdout'); // safeDiv 1 4 ?
      if (noteText) out.log(noteText, 'stdout');
      const b = this.rt.bundle(value, res.type ? this.unitTree(res.type) : undefined);
      if (b) out.display(b);
    }
  }

  /** A function call that may be treated as a value of its arguments (no effects in its type). */
  private isPure(name: string): boolean {
    const b = this.checker.values.get(name);
    if (!b) return false;
    if (b.kind === 'module') return this.pureModules.has(name);
    const effects = (t: Type): boolean => {
      t = prune(t);
      if (t.t === 'fun') return rowParts(t.eff).fields.length > 0 || effects(t.from) || effects(t.to);
      if (t.t === 'con') return t.args.some(effects);
      return false;
    };
    return !effects(b.scheme.type);
  }

  /** instance Shape Figure = …: its definitions run as area@Figure (checked against the class's types), then
   *  each law of the class is proved or tested for Figure, so a wrong instance is found where it is written. */
  private async instance(it: Extract<Item, { k: 'instance' }>, res: ItemResult, out: Output, show: boolean): Promise<void> {
    for (const sub of res.items ?? []) await this.item(sub, SILENT);
    const ci = this.checker.classes.get(it.cls)!;
    const head = res.name!;
    if (show || ci.laws.length) out.log(`instance ${it.cls} ${head}${ci.laws.length ? `: the laws of ${it.cls}` : ''}
`, 'stdout');
    for (let i = 0; i < ci.laws.length; i++) {
      const l = ci.laws[i];
      const law: Extract<Item, { k: 'law' }> = { ...l, params: l.params.map((p, j) => ci.ofClass[i][j] ? { ...p, ty: it.ty } : p) };
      // a law that fails is this instance's error: shown at the instance (the law itself is written with the class)
      try { await this.item(law, out); } catch (e) {
        if (e instanceof QurioError) throw new QurioError(`instance ${it.cls} ${head} breaks the law '${l.name}' of ${it.cls}: ${e.message.replace(/^law '[^']*' fails /, 'it fails ')}`, it.at, e.kind);
        throw e;
      }
    }
  }

  /** A class method: finds the instance from the value it is given (its parameter number k), when the checker
   *  could not tell from the types (in a function that works for any member of the class). */
  private dispatcher(cls: string, name: string, k: number): unknown {
    if (k < 0) return undefined; // a method that takes no value of the type: always chosen by the checker
    const pick = (v: unknown) => {
      const h = this.headOf(v, name);
      const f = this.env[`${name}@${h}`];
      if (!f) throw new Error(`${name}: there is no instance of ${cls} for ${h}`);
      return f as (x: unknown) => unknown;
    };
    const go = (args: unknown[]) => (x: unknown): unknown => {
      const a = [...args, x];
      if (a.length <= k) return go(a);
      return a.reduce((f: any, v) => f(v), pick(a[k]));
    };
    return go([]);
  }
  /** The constructors of a type of the notebook's own, with their argument types (for a law's random values). */
  private adtOf = (t: Type): { name: string; args: Type[] }[] | undefined => {
    const p = prune(t);
    if (p.t !== 'con') return undefined;
    const cs = [...this.checker.ctors].filter(([, c]) => c.type === p.name);
    if (!cs.length) return undefined;
    return cs.map(([name, c]) => {
      let ty = prune(instantiate(c.scheme));
      const args: Type[] = [];
      for (let i = 0; i < c.arity && ty.t === 'fun'; i++) { args.push(ty.from); ty = prune(ty.to); }
      try { unify(ty, p); } catch { /* a constructor of another instantiation: its arguments as declared */ }
      return { name, args };
    });
  };
  /** The name of a value's type, as instances are found by it (classes.ts). */
  private headOf(v: unknown, method: string): string {
    if (typeof v === 'string') return 'Str';
    if (typeof v === 'boolean') return 'Bool';
    if (this.rt.ar.isNum(v)) return 'Num';
    if (Array.isArray(v)) return `${method}@Vec` in this.env ? 'Vec' : 'List';
    if (v && typeof v === 'object') {
      const o = v as { $?: unknown; $mat?: boolean; $cx?: boolean };
      if (o.$mat) return 'Matrix';
      if (o.$cx) return 'Complex';
      if (typeof o.$ === 'string') return this.checker.ctors.get(o.$)?.type ?? o.$;
      return 'record';
    }
    return typeof v;
  }

  /** A law: proved by the verifier, or else tested on random values (a failure is shrunk and reported). */
  private async law(it: Extract<Item, { k: 'law' }>, res: ItemResult, out: Output): Promise<void> {
    const proof = this.verifier.law(it);
    if (proof.proved) {
      out.log(`law ${it.name}\n    proved${proof.reasons.length ? `, using ${proof.reasons.join('; ')}` : ' by arithmetic alone'}\n`, 'stdout');
      return;
    }
    const at = it.at;
    const fnOf = (params: string[], body: Expr): (...a: unknown[]) => unknown => {
      const def: Item = { k: 'def', name: '$law', params: params.map(name => ({ k: 'pvar', name, at })), body, at };
      const g = genItem(def, this.genEnv())!;
      const f = this.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + g.body)(this.env, this.rt) as any;
      return (...a: unknown[]) => a.reduce((h: any, x) => h(x), f);
    };
    const names = it.params.map(p => p.name);
    const holds = fnOf(names, it.body);
    const allowed = it.params.map(p => {
      const s = p.ty && refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } });
      const pred = s?.params[0].pred;
      if (!pred) return () => true;
      const f = fnOf(['it'], { k: 'let', pat: { k: 'pvar', name: p.name, at }, value: { k: 'var', name: 'it', at }, body: pred, at });
      return (v: unknown) => { try { return f(v) === true; } catch { return false; } };
    });
    // list elements are drawn inside the bounds of their refinement, List (Num where it >= 0)
    const elemPreds = it.params.map(p => p.ty ? refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } })?.params[0].elem : undefined);
    const gens = res.paramTypes!.map((t, i) => generator(t, it.params[i].name, elemPreds[i] && numBounds(elemPreds[i]!, 'it'), this.adtOf));
    const elemOk = elemPreds.map(pr => pr && fnOf(['it'], pr));
    // numbers are drawn inside the bounds their refinements state, which may name earlier parameters
    const preds = it.params.map((p, i) => {
      const s = p.ty && refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } });
      const nt = prune(res.paramTypes![i]);
      return nt.t === 'con' && nt.name === 'Num' ? s?.params[0].pred : undefined;
    });
    const draw = (size: number): unknown[] => {
      const vals: unknown[] = [], env = new Map<string, number>();
      it.params.forEach((p, i) => {
        const pred = preds[i];
        const v = pred ? within(gens[i], numBounds(pred, p.name, env)).gen(size) : gens[i].gen(size);
        vals.push(v);
        if (typeof v === 'number') env.set(p.name, v);
      });
      return vals;
    };
    const ok = (vals: unknown[]): string | undefined => { // undefined if the law holds for these values
      try { return holds(...vals) === true ? undefined : 'it is false'; } catch (e: any) { return String(e?.message ?? e); }
    };
    // all conditions together: a parameter's condition may name earlier parameters
    const conds = it.params.map((p, i) => preds[i] ?? (p.ty && refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } })?.params[0].pred))
      .map((pr, i) => pr && substitute(pr, new Map([['it', { k: 'var', name: it.params[i].name, at } as Expr]]))).filter((x): x is Expr => !!x);
    const allTogether = conds.length ? fnOf(names, conds.reduce((a, b) => ({ k: 'bin', op: '&&', l: a, r: b, at } as Expr))) : undefined;
    const fits = (vals: unknown[]) => {
      try {
        if (!elemOk.every((f, i) => !f || (Array.isArray(vals[i]) && (vals[i] as unknown[]).every(x => f(x) === true)))) return false;
        return !allTogether || allTogether(...vals) === true;
      } catch { return false; }
    };
    void allowed;
    const N = 300;
    let tested = 0;
    for (let k = 0; k < N * 20 && tested < N; k++) {
      const vals = draw(Math.min(1, tested / N * 1.5 + 0.1));
      if (!fits(vals)) continue;
      tested++;
      let why = ok(vals);
      if (!why) continue;
      // shrink: simpler values that still break the law
      for (let progress = true, steps = 0; progress && steps < 300; steps++) {
        progress = false;
        for (let i = 0; i < vals.length && !progress; i++) for (const c of gens[i].shrink(vals[i])) {
          const v2 = vals.slice(); v2[i] = c;
          const w = fits(v2) ? ok(v2) : undefined;
          if (w) { vals.splice(0, vals.length, ...v2); why = w; progress = true; break; }
        }
      }
      const shown = names.map((n, i) => `${n} = ${this.rt.show(vals[i], 1)}`).join(', ');
      throw new QurioError(`law '${it.name}' fails${shown ? ` for ${shown}` : ''}: ${why}`, at, 'LawError');
    }
    if (tested < N / 10) out.log(`law ${it.name}\n    not proved, and few random values meet its conditions (${tested} tested)\n`, 'stdout');
    else out.log(`law ${it.name}\n    not proved; held for ${tested} random values\n`, 'stdout');
  }

  genEnv(): GenEnv {
    return { effOf: op => this.checker.opEffect.get(op), valueOp: n => this.checker.valueOps.has(n) ? this.checker.opEffect.get(n) : undefined, spec: this.spec, gpu: this.spec ?? (this.gpuInfo ??= this.typeInfo()) };
  }

  private runtimeValue(it: Item, name: string): unknown {
    if (it.k === 'effect') return this.rt.op(it.name, name);
    const c = this.checker.ctors.get(name)!;
    if (c.arity === 0) return { $: name };
    const ps = Array.from({ length: c.arity }, (_, i) => `a${i}`);
    return this.realm.fn([], `return ${ps.map(p => `${p}=>`).join('')}({$:${JSON.stringify(name)},_:[${ps.join(',')}]})`)();
  }

  /** names given by 'import m (...)': library functions, not the notebook's own */
  private importedNames = new Set<string>();
  /** import stats; import stats as s; import stats (mean, sd); import units (*) */
  private async importModule(it: Extract<Item, { k: 'use' }>, out: Output, asked = false): Promise<void> {
    if (!MODULES[it.module] || (FILE_MODULES.has(it.module) && !this.moduleFiles.has(it.module))) await this.loadModuleFile(it);
    const mod = MODULES[it.module];
    if (!mod) throw new QurioError(`there is no module '${it.module}'; the modules are ${Object.keys(MODULES).join(', ')} (everything else is always there)`, it.at);
    const taken = this.checker.values.get(it.alias);
    if (taken && !this.importedNames.has(it.alias)) throw new QurioError(`'${it.alias}' is already a name here; import ${it.module} as another name`, it.at);
    this.checker.moduleAliases.set(it.alias, it.module);
    const names = it.names === '*' ? mod.names : it.names ?? [];
    for (const n of names) {
      if (!mod.names.includes(n) && MOVED_TO_CORE[n] === it.module) continue; // vec, norm, dot: in the core now, so importing them changes nothing
      if (!mod.names.includes(n)) throw new QurioError(`the module ${it.module} has no '${n}'; it has ${mod.names.join(', ')}`, it.at);
      const q = qualified(it.module, n);
      this.checker.define(n, (this.checker.values.get(q) as any).scheme);
      this.checker.values.set(n, this.checker.values.get(q)!); // the same binding: rows stays rows
      this.env[n] = this.env[q];
      this.verifier.rename(q, n, true);
      this.importedNames.add(n);
    }
    if (out === SILENT) return;
    // import stats (mean) ?   the module, and the type of each name brought in (or of all, for the module itself)
    // import chart (*) under %types on: the names on one line (all their types only when asked with ?)
    if (it.names === '*' && !asked) { out.log(`${it.module}: ${mod.about}; ${names.length} names: ${names.join(', ')} (end the import with ? for their types)\n`, 'stdout'); return; }
    const shown = names.length ? names : mod.names;
    const typeOf = (n: string) => (this.inspect(names.length ? n : qualified(it.module, n))?.replace(`${it.module}.`, `${it.alias}.`) ?? n).split('\n')[0];
    out.log(`${it.module}: ${mod.about}\n${shown.map(n => `  ${typeOf(n)}`).join('\n')}\n`, 'stdout');
  }

  /** import physics: no library module has that name, so it is the file physics.qr next to the program.
   *  Its definitions run once, here, and are kept under physics.name like a library module's. */
  private moduleFiles = new Set<string>();
  /** definitions (for proofs to unfold) and proved equations, by name */
  private defAsts = new Map<string, Extract<Item, { k: 'def' }>>();
  private provedEqs = new Map<string, Extract<Item, { k: 'proof' }>>();
  private async loadModuleFile(it: Extract<Item, { k: 'use' }>): Promise<void> {
    const file = `${it.module}.qr`;
    let code: string | undefined;
    try { code = this.readFile ? await this.readFile(file) : undefined; } catch { code = undefined; }
    if (code === undefined) throw new QurioError(`there is no module '${it.module}' and no file ${file} next to this program; the library modules are ${Object.keys(MODULES).filter(m => !FILE_MODULES.has(m)).join(', ')}`, it.at);
    if (this.moduleFiles.has(it.module)) return;
    this.moduleFiles.add(it.module); FILE_MODULES.add(it.module); // also stops a file that imports itself
    const names: string[] = [];
    for (const [line0, text] of splitItems(code)) {
      if (/^\s*%/.test(text)) continue;
      try {
        const sub = parseItem(text, line0);
        await this.item(sub, SILENT);
        if (sub.k === 'def' || sub.k === 'bind') names.push(sub.name);
        else if (sub.k === 'sig') { /* its def follows */ }
      } catch (e) {
        if (e instanceof QurioError) throw new QurioError(`in ${file}, line ${e.at?.line ?? 1}: ${e.message}`, it.at, e.kind);
        throw e;
      }
    }
    for (const n of new Set(names)) {
      const q = qualified(it.module, n);
      const b = this.checker.values.get(n);
      if (!b) continue;
      if (b.kind === 'value') this.checker.define(q, (b as any).scheme);
      this.checker.values.set(q, b);
      this.env[q] = this.env[n];
      const k = this.arities.get(n);
      if (k !== undefined) this.arities.set(q, k);
      const d = this.inlineAsts.get(n);
      if (d) { this.inlineAsts.set(q, d); this.definedAt.set(q, this.definedAt.get(n)!); }
    }
    MODULES[it.module] = { about: `your file ${file}`, names: [...new Set(names)] };
  }

  private async importJs(it: Extract<Item, { k: 'import' }>, out: Output): Promise<void> {
    const vendored = this.packages[it.pkg];
    if (!vendored && this.io.remotePackages === false)
      throw new QurioError(`"${it.pkg}" is not one of the packages that come with qurio (${Object.keys(this.packages).join(', ') || 'none'}), and loading packages from the network is turned off here`, it.at, 'ImportError');
    const pkg = vendored ?? esmSh(it.pkg);
    const load: Loader = pkg.load ?? (async p => pkg.files?.[p]);
    const t0 = performance.now();
    const entry = typeof pkg.entry === 'string' ? pkg.entry : await pkg.entry();
    if (!entry) throw new QurioError(`no TypeScript declarations found for "${it.pkg}"`, it.at, 'ImportError');
    const [{ exports, skipped }, m] = await Promise.all([readDts(entry, load, it.pure), this.realm.import(pkg.url)]);
    const members = new Map<string, Scheme>();
    const obj: Record<string, unknown> = {};
    for (const ex of exports) {
      try {
        members.set(ex.name, this.checker.schemeOf(ex.type));
        obj[ex.name] = this.realm.fn(['m', '$rt'], `return ${ex.wrap}`)(m, this.rt);
      } catch { skipped.push(ex.name); }
    }
    this.checker.addModule(it.alias, members);
    if (it.pure) this.pureModules.add(it.alias); else this.pureModules.delete(it.alias);
    this.env[it.alias] = obj;
    const ms = performance.now() - t0;
    out.log(`${it.alias} : module "${it.pkg}" (${members.size} functions${skipped.length ? `, ${skipped.length} skipped` : ''}${it.pure ? ', pure' : ', effects <IO>'}; ${ms.toFixed(0)} ms)\n`, 'stdout');
  }

  // ---------------------------------------------------------------- magics
  private async magic(magicLine: string, rest: string, out: Output): Promise<ExecuteResult> {
    const [name, ...args] = magicLine.split(/\s+/);
    const arg = args.join(' ');
    switch (name) {
      case '%help': out.log(arg.trim() ? this.helpFor(arg.trim()) : HELP, 'stdout'); break;
      case '%find': out.log(this.findByType(arg || rest), 'stdout'); break;
      case '%proofs': { // run the code, then list every fact it had to establish
        this.proofs = [];
        let r: ExecuteResult;
        try { r = await this.run(rest, out); } finally { var proofs = this.proofs; this.proofs = undefined; }
        if (r.status === 'error') return r;
        if (!proofs!.length) out.log('nothing to prove: no division, and no function whose type carries facts\n', 'stdout');
        // short lines: phones are narrow
        out.log(proofs!.map(o => `${o.proved ? '✓' : o.lifted ? '→' : '✗'} ${o.pred}\n    ${o.what}, line ${o.at.line}\n    ${
          o.lifted ? `not proved here: the type of '${o.lifted}' asks for it, so it is checked where '${o.lifted}' is used`
            : !o.proved ? `not proved: checked when the code runs${o.hint ? `\n    the signature could ask for it: ${o.hint}` : ''}`
            : o.reasons.length ? `using ${o.reasons.join('; ')}` : 'by arithmetic alone'}\n`).join(''), 'stdout');
        return r;
      }
      case '%why': { // how a value was computed, down to the data read in
        const name = (arg || rest).trim();
        if (!this.why.has(name)) { out.log(`%why: '${name}' is not defined in this notebook (give the name of a value)\n`, 'stderr'); break; }
        out.log(this.why.tree(name, n => this.env[n], v => this.rt.show(v, 1), 4, this.whySteps(name)) + '\n', 'stdout');
        break;
      }
      case '%type': {
        if (arg && /^\s*%type\b/.test(rest)) { // several %type lines: one type each
          for (const l of [magicLine, ...rest.split('\n')].filter(l => l.trim())) {
            const r = await this.magic(l.trim(), '', out);
            if (r.status === 'error') return r;
          }
          break;
        }
        const text = arg || rest;
        const it = parseItem(text);
        if (it.k !== 'expr') throw new QurioError('%type takes an expression');
        it.expr = resolveExpr(it.expr, this.checker.moduleAliases);
        rowExpressions(it, name => { const b = this.checker.values.get(name); return b && b.kind === 'value' ? b.scheme.type : undefined; });
        const refined = it.expr.k === 'var' ? this.verifier.shown.get(it.expr.name) : undefined;
        if (refined) { out.log(`${text.trim()} : ${showType(refined)}\n`, 'stdout'); break; }
        // an expression with effects shows them before its type: safeDiv 1 0 : <Fail> Num
        const ft = this.checker.exprWithEffects(it.expr);
        const line = this.typeLine(text.trim(), ft);
        out.log(line.replace(/ : ((?:[A-Z]\w* \w+, )*(?:[A-Z]\w* \w+ => ))?\\-> /, ' : $1'), 'stdout'); // classes stay in front
        break;
      }
      case '%js': {
        const text = arg || rest;
        const lines: string[] = [];
        for (const [l0, t] of splitItems(text)) {
          const it = parseItem(t, l0);
          const g = genItem(it, this.genEnv());
          lines.push(g ? `// ${t.split('\n')[0]}\n${g.body}` : `// ${t.split('\n')[0]}: no code`);
        }
        out.display({ 'text/markdown': '```js\n' + lines.join('\n\n') + '\n```', 'text/plain': lines.join('\n\n') });
        break;
      }
      case '%env': {
        const lines: string[] = [];
        for (const [n, b] of this.checker.values) {
          if (BUILTINS.some(([bn]) => bn === n) || PRELUDE_NAMES.has(n) || n.includes('.') || this.importedNames.has(n)) continue;
          lines.push(b.kind === 'module' ? `${n} : module (${b.members.size} functions)` : this.typeLine(n, b.scheme.type).trimEnd());
        }
        out.log((lines.join('\n') || 'nothing defined yet') + '\n', 'stdout');
        break;
      }
      case '%stats': {
        const s = this.stats;
        out.log(`${s.items} items: parse ${s.parseMs.toFixed(1)} ms, check ${s.checkMs.toFixed(1)} ms, codegen ${s.genMs.toFixed(1)} ms, run ${s.runMs.toFixed(1)} ms; ${s.jsBytes} bytes of JS generated\n`, 'stdout');
        break;
      }
      case '%reset': await this.init(); out.log('definitions forgotten\n', 'stdout'); break;
      case '%order': this.order = args; break; // the cells' order on the page (sent by the notebook page)
      case '%cells': { // the code cells, in page order, with their sources: [[id, code], ...]
        this.setCells(JSON.parse(rest || arg) as [string, string][]);
        break;
      }
      default: throw new QurioError(`unknown magic ${name}; try %help`);
    }
    return { status: 'ok' };
  }

  /** Completions for the text before the cursor. */
  complete(before: string, full = before): { start: number; matches: string[]; details?: Record<string, string> } {
    const pipedResult = /\|>\s*([A-Za-z_][\w']*)?$/.exec(before) ? this.typeBeforePipe(full, piped => { // after |>: the names whose last argument takes what flows in, the most specific first
      const word = /([A-Za-z_][\w']*)?$/.exec(before)![0];
      const inScope = [...this.checker.values.entries()].filter(([n, b]) => b.kind === 'value' && !n.includes('@') && !n.startsWith('$') && n.startsWith(word) && n !== word);
      const fit = inScope.filter(([, b]) => b.kind === 'value' && this.takesLast(b.scheme, piped) && this.lastIsNamed(b.scheme))
        .map(([n, b]) => ({ n, score: this.specificity((b as { scheme: Scheme }).scheme.type) + (this.libNames().some(l => l.name === n) ? 0 : 5) }))
        .sort((a, b) => b.score - a.score || a.n.localeCompare(b.n));
      const plain = new Set(fit.map(f => f.n).filter(n => !n.includes('.')));
      fit.splice(0, fit.length, ...fit.filter(f => !f.n.includes('.') || !plain.has(f.n.slice(f.n.lastIndexOf('.') + 1))).slice(0, 60));
      if (fit.length) {
        const details: Record<string, string> = {};
        for (const { n } of fit) details[n] = [(this.inspect(n) ?? n).split('\n')[0], this.isLibrary(n) ? docOf(n) : undefined].filter(Boolean).join(' — '); // a notebook's own names have no line here
        return { start: before.length - word.length, matches: fit.map(f => f.n), details };
      }
      return undefined;
    }) : undefined;
    if (pipedResult) return pipedResult;
    const m = /([a-z_][A-Za-z0-9_']*)\.([A-Za-z0-9_']*)$/.exec(before);
    if (m) {
      const b = this.checker.values.get(m[1]);
      const labels = b?.kind === 'module' ? [...b.members.keys()] : b ? recordLabels(b.scheme.type) : [];
      return { start: before.length - m[2].length, matches: labels.filter(l => l.startsWith(m[2])).sort() };
    }
    const w = /[A-Za-z_][A-Za-z0-9_']*$/.exec(before);
    if (!w) return { start: before.length, matches: [] };
    const names = [...this.checker.values.keys(), ...this.checker.ctors.keys()];
    return { start: before.length - w[0].length, matches: [...new Set(names)].filter(n => n.startsWith(w[0]) && n !== w[0]).sort() };
  }

  // ---------------------------------------------------------------- finding library functions
  private libCache?: { name: string; module?: string }[];
  /** Every library function: the core's, then each module's (qualified, as stats.mean). */
  private libNames(): { name: string; module?: string }[] {
    if (this.libCache) return this.libCache;
    const inModule = new Set(Object.values(MODULES).flatMap(m => m.names));
    const core = [...BUILTINS.map(b => b[0]), ...Object.keys(DOCS)].filter(n => !n.includes('.') && !n.startsWith('$') && !n.includes('@') && !inModule.has(n) && this.checker.values.get(n)?.kind === 'value');
    const mods = Object.entries(MODULES).flatMap(([m, d]) => d.names.map(n => ({ name: qualified(m, n), module: m })).filter(x => this.checker.values.get(x.name)?.kind === 'value'));
    return (this.libCache = [...[...new Set(core)].map(name => ({ name })), ...mods]);
  }
  /** Whether a name is a library function here (not one the notebook defined in its place). */
  private isLibrary(n: string): boolean { const b = this.checker.values.get(n); return n.includes('.') || this.importedNames.has(n) || Object.entries(MODULES).some(([m, d]) => d.names.includes(n) && this.checker.values.get(qualified(m, n)) === b) || (this.libNames().some(l => l.name === n) && !this.definingCell(n)); }
  private isImported(m: string): boolean { return [...this.checker.moduleAliases.values()].includes(m); }
  private schemeOfName(n: string): Scheme | undefined { const b = this.checker.values.get(n); return b?.kind === 'value' ? b.scheme : undefined; }
  /** How many of f's first arguments to give before the rest has type q (undefined: it never does). */
  private fitsAfter(s: Scheme, q: Scheme): number | undefined {
    for (let k = 0; k < 8; k++) {
      let t = prune(instantiate(s));
      for (let i = 0; i < k && t.t === 'fun'; i++) t = prune(t.to);
      if (k > 0 && t.t !== 'fun') return undefined;
      // where the type asked for names a type (View, List …), f's own type must name one too: a bare a fits anything, and says nothing
      if (!this.namesWhereAsked(t, prune(instantiate(q)))) { if (t.t !== 'fun') return undefined; continue; }
      try { unify(instantiate(q), t); return k; } catch { /* not with k arguments */ }
      if (t.t !== 'fun') return undefined;
    }
    return undefined;
  }
  private namesWhereAsked(t: Type, q: Type, inParams?: Set<unknown>): boolean {
    t = prune(t); q = prune(q);
    if (!inParams) { // the variables f's parameters mention: a result that is one of them is decided by the arguments (sum : List a -> a)
      inParams = new Set();
      const walk = (x: Type): void => { x = prune(x); if (x.t === 'var') inParams!.add(x.v); else if (x.t === 'con') x.args.forEach(walk); else if (x.t === 'fun') { walk(x.from); walk(x.to); } };
      for (let u = t; u.t === 'fun'; u = prune(u.to)) walk(u.from);
    }
    if (q.t === 'fun') return t.t === 'fun' && this.namesWhereAsked(t.from, q.from, new Set()) && this.namesWhereAsked(t.to, q.to, inParams);
    return q.t !== 'con' || t.t === 'con' || (t.t === 'var' && inParams.has(t.v));
  }
  /** Whether a value of type q can flow into f through |> (as f's last argument). */
  private takesLast(s: Scheme, q: Scheme): boolean {
    let t = prune(instantiate(s)), last: Type | undefined;
    while (t.t === 'fun') { last = t.from; t = prune(t.to); }
    if (!last) return false;
    try { unify(last, instantiate(q)); return true; } catch { return false; }
  }
  private lastIsNamed(s: Scheme): boolean { let t = prune(s.type), last: Type | undefined; while (t.t === 'fun') { last = t.from; t = prune(t.to); } return !!last && prune(last).t !== 'var'; }
  /** How specific a type is: its named types, counted (more specific matches are listed first). */
  private specificity(t: Type): number {
    t = prune(t);
    if (t.t === 'con') return 1 + t.args.reduce((s, a) => s + this.specificity(a), 0);
    if (t.t === 'fun') return this.specificity(t.from) + this.specificity(t.to);
    return 0;
  }
  private libLine(n: string, module?: string): string {
    const ty = (this.inspect(n) ?? n).split('\n')[0];
    const doc = docOf(n);
    return `  ${ty}${doc ? `\n      ${doc}` : ''}${module && !this.isImported(module) ? `   (import ${module})` : ''}`;
  }
  /** %help NAME: one module, listed by kind, or one function. */
  helpFor(what: string): string {
    const mod = MODULES[what];
    if (mod) {
      const names = mod.names.map(n => qualified(what, n)).filter(n => this.schemeOfName(n));
      const groups = new Map<string, string[]>();
      for (const n of names) {
        let t = prune(this.schemeOfName(n)!.type), last: Type | undefined;
        while (t.t === 'fun') { last = t.from; t = prune(t.to); }
        const head = t.t === 'con' ? t.name : '';
        const lastHead = last && prune(last).t === 'con' ? (prune(last) as Extract<Type, { t: 'con' }>).name : '';
        const g = head === 'View' && lastHead === 'View' ? 'options, added with |>: … |> titled "A" ""'
          : head === 'Layer' ? 'layers, for plot [ … ] or scene [ … ]' : head === 'View' ? 'views' : head === 'Html' ? 'elements of an app'
          : head === 'Cmd' ? 'commands (ui.program)' : !last ? 'values' : 'functions';
        groups.set(g, [...(groups.get(g) ?? []), n]);
      }
      const order = ['views', 'layers, for plot [ … ] or scene [ … ]', 'options, added with |>: … |> titled "A" ""', 'functions', 'elements of an app', 'commands (ui.program)', 'values'];
      const body = order.filter(g => groups.has(g)).map(g => `${g}\n${groups.get(g)!.map(n => this.libLine(n).replace(`${what}.`, '')).join('\n')}`).join('\n\n');
      return `${what}: ${mod.about}${this.isImported(what) ? '' : `\n(import ${what} (*) to use these names directly, or import ${what} and write ${what}.name)`}\n\n${body}\n\n%find TYPE lists the functions of every module that fit a type: %find View -> View\n`;
    }
    const lib = this.libNames().find(l => l.name === what || l.name.endsWith(`.${what}`));
    if (lib) return this.libLine(lib.name, lib.module).trimStart() + '\n';
    return `%help: '${what}' is not a module or a library function. The modules: ${Object.keys(MODULES).join(', ')}.\n%help alone shows the whole language; %find TYPE finds functions by their type.\n`;
  }
  /** %find TYPE: the library functions of that type, or that take some arguments first and then have it. */
  findByType(text: string): string {
    const src = text.trim();
    if (!src) return '%find TYPE: for example %find View -> View, %find List Num -> Num, %find Grid c a -> List a\n';
    let q: Scheme;
    try {
      const it = parseItem(`find__ : ${src}`);
      if (it.k !== 'sig') throw new Error('not a type');
      q = this.checker.schemeOf(it.ty);
    } catch (e: any) { return `%find: '${src}' is not a type (${String(e?.message ?? e).split('\n')[0]})\n`; }
    const hits: { name: string; module?: string; k: number; score: number }[] = [];
    for (const l of this.libNames()) {
      const s = this.schemeOfName(l.name)!;
      const k = this.fitsAfter(s, q);
      if (k !== undefined) hits.push({ ...l, k, score: this.specificity(s.type) - 3 * k });
    }
    if (!hits.length) return `%find ${src}: no library function has that type\n`;
    hits.sort((a, b) => a.k - b.k || b.score - a.score);
    const shown = hits.slice(0, 40), exact = shown.filter(h => h.k === 0), after = shown.filter(h => h.k > 0);
    const part = (hs: typeof hits, title: string) => hs.length ? `${title}\n${hs.map(h => this.libLine(h.name, h.module)).join('\n')}\n` : '';
    return part(exact, `${src}: exactly`) + (exact.length && after.length ? '\n' : '') + part(after, `${src}, after its first arguments (as in … |> f a b)`) + (hits.length > 40 ? `… and ${hits.length - 40} more\n` : '');
  }
  /** The type of the code before a |> at the end of `full`, if it can be known without running anything. */
  private typeBeforePipe<R>(full: string, then: (t: Scheme) => R): R | undefined {
    const m = /\|>\s*[A-Za-z_]?[\w'.]*$/.exec(full);
    if (!m) return undefined;
    const upto = full.slice(0, m.index);
    // the expression starts after the := of its definition, or at the start of its first line
    const lines = upto.split('\n');
    let i = lines.length - 1;
    while (i > 0 && /^\s/.test(lines[i])) i--;
    let expr = lines.slice(i).join('\n');
    const d = /^[A-Za-z_][\w']*(?:\s+[A-Za-z_][\w']*)*\s*:=/.exec(expr);
    if (d) { if (/^[A-Za-z_][\w']*\s+[A-Za-z_]/.test(expr)) return undefined; expr = expr.slice(d[0].length); } // a function's argument: not known here
    if (!expr.trim()) return undefined;
    const snap = this.capture();
    try {
      // the cell's own imports, not run yet: their names, for this check only
      for (const m of upto.matchAll(/^import\s+([a-z]\w*)\s*(?:\(([^)]*)\))?\s*$/gm)) {
        const mod = MODULES[m[1]];
        if (!mod) continue;
        const names = !m[2] ? [] : m[2].trim() === '*' ? mod.names : m[2].split(',').map(x => x.trim());
        for (const n of names) { const b = this.checker.values.get(qualified(m[1], n)); if (b) this.checker.values.set(n, b); }
        if (!m[2]) this.checker.moduleAliases.set(m[1], m[1]);
      }
      const it = parseItem(expr);
      if (it.k !== 'expr') return undefined;
      it.expr = resolveExpr(it.expr, this.checker.moduleAliases);
      rowExpressions(it, name => { const b = this.checker.values.get(name); return b && b.kind === 'value' ? b.scheme.type : undefined; });
      const ft = prune(this.checker.exprWithEffects(it.expr));
      return then(generalize(ft.t === 'fun' ? ft.to : ft)); // with the cell's imports still in place
    } catch { return undefined; } finally { this.restore(snap); }
  }

  /** The type of a name, for Shift+Tab. */
  /** The type of whatever is at a position in a cell: re-check the cell (without running it), recording the
   *  type of every expression and bound name, then describe the one under the cursor. */
  inspectAt(code: string, cursor: number): string | undefined {
    const r = this.inspectAt0(code, cursor), tok = tokenAt(code, cursor);
    // a library function: its type, then what it does (the tap bubble and the completer's documentation panel)
    if (r && tok?.kind === 'word' && this.isLibrary(tok.text) && docOf(tok.text) && !r.includes(docOf(tok.text)!)) return `${r}\n${docOf(tok.text)}`;
    return r;
  }
  private inspectAt0(code: string, cursor: number): string | undefined {
    const tok = tokenAt(code, cursor);
    if (!tok) return undefined;
    const { text, line, col, kind, toks, i } = tok;
    if (kind === 'word' && KEYWORD_HELP[text]) return `${text}: ${KEYWORD_HELP[text]}`;
    if (text === '|>') { const v = this.peekPipe(code, line, col); if (v) return v; }
    // import stats (mean, median): the module, or one of its names (the line's first tokens say so)
    const onLine = toks.filter(t => t.at.line === line);
    const imp = onLine[0]?.k === 'kw' && onLine[0].v === 'import' && onLine[1]?.k === 'id' ? [onLine[0].v, onLine[1].v] : null;
    if (imp && kind === 'word' && MODULES[imp[1]]) {
      const m = MODULES[imp[1]];
      if (text === imp[1]) return `${text} : module, ${m.about}\n${m.names.slice(0, 14).map(n => this.inspect(`${text}.${n}`) ?? `  ${n}`).map(l => '  ' + l.trim()).join('\n')}${m.names.length > 14 ? `\n  … and ${m.names.length - 14} more` : ''}`;
      if (m.names.includes(text)) return this.inspect(`${imp[1]}.${text}`) ?? this.inspect(text);
    }
    // the cell, checked again on a copy of the session's tables
    const probe: NonNullable<Checker['probe']> = [];
    const snap = this.capture();
    this.checker.probe = probe;
    try {
      for (const it of cellItems(code)) { // the kernel's own reading of the cell (commands and trailing ? set aside)
        try {
          if (it.k === 'use') continue;
          resolveModules(it, this.checker.moduleAliases);
          rowExpressions(it, name => { const b = this.checker.values.get(name); return b && b.kind === 'value' ? b.scheme.type : undefined; });
          // rows <- readCsv …: once loaded, the name has its real type (from the data); keep it
          const loaded = it.k === 'bind' ? this.checker.values.get(it.name) : undefined;
          this.checker.item(it);
          if (loaded && it.k === 'bind') this.checker.values.set(it.name, loaded);
        } catch { /* a cell that does not check still shows what it can */ }
      }
    } finally {
      this.checker.probe = undefined;
      this.restore(snap);
    }
    const here = probe.filter(p => p.at.line === line && p.at.col === col);
    const show = (t: Type) => new Printer().type(prune(t));
    const pick = (f: (p: (typeof probe)[number]) => boolean) => here.find(f);
    if (kind === 'num') { const p = pick(p => p.e?.k === 'num'); return `${text} : ${p ? show(p.t) : 'Num'}`; }
    if (kind === 'str') { const p = pick(p => p.e?.k === 'str'); return `${text.length > 40 ? text.slice(0, 38) + '…"' : text} : ${p ? show(p.t) : 'Str'}`; }
    if (kind === 'acc') { // .at.lon: the field's type (an accessor is a function from a row to it)
      const p = pick(p => p.e?.k === 'lam' && !!p.e.acc) ?? pick(p => p.e?.k === 'field');
      if (p && prune(p.t).t !== 'fun' && p.e?.k === 'lam') return `${text} : ${show(p.t)}  (a dimension of the grid: its coordinates)`;
      if (p) { const t = prune(p.t); return `${text} : ${show(t.t === 'fun' ? t.to : t)}${t.t === 'fun' ? `\n  (the field of each row: ${show(t)})` : ''}`; }
    }
    if (kind === 'op') return OPERATOR_HELP[text] ? `${text} : ${OPERATOR_HELP[text]}` : undefined;
    if (kind === 'word') {
      // a field of a record written out, { name = "Earth" }: the type of its value (the expression after =)
      const prev = toks[i - 1], next = toks[i + 1], value = toks[i + 2];
      if (prev && next && value && prev.k === 'op' && (prev.v === '{' || prev.v === ',') && next.k === 'op' && next.v === '=') {
        const vals = probe.filter(p => p.at.line === value.at.line && p.at.col === value.at.col && p.e);
        if (vals.length) return `${text} : ${show(vals[vals.length - 1].t)}  (a field)`;
      }
      // stats.mean: the qualified name
      if (toks[i - 1]?.k === 'op' && toks[i - 1].v === '.' && toks[i - 2]?.k === 'id') {
        const q = this.inspect(`${toks[i - 2].v}.${text}`);
        if (q) return q;
      }
      const bind = pick(p => p.name === text);
      if (bind) return `${text} : ${show(bind.t)}`;
      const field = pick(p => p.e?.k === 'field' && p.e.label === text);
      if (field) return `.${text} : ${show(field.t)}`;
      const use = pick(p => p.e?.k === 'var' && (p.e.name === text || p.e.name.endsWith('.' + text)));
      const general = this.inspect(text) ?? (use?.e?.k === 'var' ? this.inspect(use.e.name) : undefined);
      if (use) {
        const here = `${text} : ${show(use.t)}`;
        if (!general) return here;
        const g = general.replace(/^[^:]*: /, '');
        return g.replace(/\s+/g, ' ') === show(use.t).replace(/\s+/g, ' ') ? general : `${general}\n  here: ${show(use.t)}`;
      }
      if (general) return general;
      if (this.checker.types.has(text)) return `${text} : a type`;
    }
    return undefined;
  }

  /** The steps of a value's own definition with their values: the definition is run again with each step
   *  recorded (it only computes, so it gives the same value). Not for functions, reads, or slow cells. */
  private whySteps(name: string): string[] {
    const o = this.why.origin(name);
    if (!o || o.kind !== 'def' || o.params > 0) return [];
    let ms = 0;
    try { ms = (this.memo as any).keys?.get(name)?.ms ?? 0; } catch { /* no timing */ }
    if (ms > 3000) return [`(its steps are not shown: computing it took ${(ms / 1000).toFixed(1)} s)`];
    const snap = this.capture();
    try {
      const it = parseItem(o.src);
      if (it.k !== 'def') return [];
      resolveModules(it, this.checker.moduleAliases);
      rowExpressions(it, n => { const b = this.checker.values.get(n); return b && b.kind === 'value' ? b.scheme.type : undefined; });
      const res = this.checker.item(it);
      if (!res.pure) return [];
      const ids = traceable(it.body);
      if (!ids.size) return [];
      const values = new Map<number, unknown>();
      this.rt.tr = (i: number, v: unknown) => { if (!values.has(i)) values.set(i, v); return v; };
      const g = genItem(it, { ...this.genEnv(), trace: ids })!;
      this.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;const $tr=$rt.tr;' + g.body)(this.env, this.rt);
      return traceLines(it.body, ids, values, showExpr, v => this.rt.show(v, 1));
    } catch { return []; } finally { this.restore(snap); }
  }

  /** Problems in a cell as it is being typed, checked on a copy of the session's tables: errors (parse, type),
   *  and missing match cases as warnings. Positions are lines and columns from 1. */
  diagnose(code: string): { line: number; col: number; endLine: number; endCol: number; message: string; severity: 'error' | 'warning' }[] {
    const out: ReturnType<Session['diagnose']> = [];
    const lines = code.split('\n');
    const span = (line: number, col: number, message: string, severity: 'error' | 'warning') => {
      const text = lines[line - 1] ?? '';
      const rest = text.slice(col - 1);
      const m = rest.match(/^[A-Za-z_][\w']*|^\S/); // the token there, or one character
      out.push({ line, col, endLine: line, endCol: col + Math.max(1, m ? m[0].length : 1), message, severity });
    };
    const snap = this.capture();
    try {
      const items: Item[] = [];
      for (const [line0, raw] of splitItems(code)) { // like cellItems, but a part that does not parse is reported
        let text = raw;
        if (/^\s*%/.test(text)) { if (!/^\s*%(types|units|proofs|notes|values)\b/.test(text)) continue; text = text.replace(/^\s*%[^\n]*/, m => ' '.repeat(m.length)); }
        if (endsInQuestion(text)) text = withoutQuestion(text);
        try { items.push(parseItem(text, line0)); }
        catch (e: any) { const at = e?.at; span(at?.line ?? line0 + 1, at?.col ?? 1, e?.message ?? String(e), 'error'); }
      }
      for (const it of items) {
        try {
          if (it.k === 'use') continue;
          resolveModules(it, this.checker.moduleAliases);
          rowExpressions(it, n => { const b = this.checker.values.get(n); return b && b.kind === 'value' ? b.scheme.type : undefined; });
          const loaded = it.k === 'bind' ? this.checker.values.get(it.name) : undefined;
          this.checker.item(it);
          if (loaded && it.k === 'bind') this.checker.values.set(it.name, loaded);
          for (const w of this.checker.warnings.splice(0)) span(w.at.line, w.at.col, w.text, 'warning');
        } catch (e: any) {
          const at = e?.at ?? (it as any).at;
          span(at?.line ?? 1, at?.col ?? 1, e?.message ?? String(e), 'error');
        }
      }
    } finally { this.checker.warnings.length = 0; this.restore(snap); }
    return out.sort((a, b) => a.line - b.line || a.col - b.col);
  }

  /** Values for inline expressions in markdown text, {{ expr }} (literate output). Each is checked on a copy
   *  of the session's tables and run only if it does nothing but compute: no effects, no new names. Text is
   *  shown without quotes, so it reads as part of the sentence. */
  evaluateInline(exprs: string[]): ({ text: string } | { error: string })[] {
    return exprs.map(src => {
      let it: Item;
      try { it = parseItem(src.trim(), 0); } catch (e: any) { return { error: String(e?.message ?? e) }; }
      if (it.k !== 'expr') return { error: 'only an expression can go inside {{ }}, not a definition' };
      const r = this.evalPure(it, 'text in markdown only shows values');
      return 'error' in r ? r : { text: r.text };
    });
  }

  /** An expression's value, if computing it does nothing but compute; the session is left as it was. */
  private evalPure(it: Extract<Item, { k: 'expr' }>, why: string): { text: string; type: string } | { error: string } {
    {
      const snap = this.capture();
      try {
        resolveModules(it, this.checker.moduleAliases);
        rowExpressions(it, n => { const b = this.checker.values.get(n); return b && b.kind === 'value' ? b.scheme.type : undefined; });
        const res = this.checker.item(it);
        this.checker.warnings.length = 0;
        if (!res.pure) return { error: `this expression has effects; ${why} (run it in a code cell)` };
        const g = genItem(it, this.genEnv())!;
        const v = this.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + g.body)(this.env, this.rt);
        if (v && typeof (v as any).then === 'function') return { error: 'this expression waits for something; give its result a name in a code cell' };
        return { text: typeof v === 'string' ? v : this.fullText(v), type: new Printer().scan(res.type!).type(res.type!) };
      } catch (e: any) {
        const msg = String(e?.message ?? e);
        if (/^unhandled effect/.test(msg)) return { error: `this expression has effects (${msg.split(':')[0].replace('unhandled effect', 'it uses')}); ${why}` };
        return { error: /unknown name '([^']+)'/.test(msg) && !/module/.test(msg) ? `${msg} (run the cell that defines it, or, inside a function, the values depend on its arguments)` : msg };
      } finally { this.restore(snap); }
    }
  }

  /** Tapping a |> : the value that flows into it, computed from the code before it (if that only computes). */
  private peekPipe(code: string, line: number, col: number): string | undefined {
    for (const it of cellItems(code)) {
      let found: Extract<Expr, { k: 'app' }> | undefined;
      JSON.stringify(it, (_, v) => { if (!found && v && v.k === 'app' && v.at?.line === line && v.at?.col === col && v.arg) found = v; return v; });
      if (!found) continue;
      const r = this.evalPure({ k: 'expr', expr: found.arg, at: found.arg.at }, 'a peek only shows values');
      if ('error' in r) return /unknown name/.test(r.error) ? '|> : what flows in here is known only when the code runs (it uses a function\'s argument, or a cell not run yet)' : `|> : what flows in here is not shown: ${r.error}`;
      return `what flows into this |> : ${r.type}\n${r.text}`;
    }
    return undefined;
  }

  /** A definition's value, for the hint beside its line (a function has none: its type is a tap away). */
  private hint(it: Item, src: string, value: unknown, t: Type): void {
    const hints = this.current ? this.lineHints.get(this.current) : undefined;
    if (!hints || !src || typeof value === 'function' || value === undefined || (it.k !== 'def' && it.k !== 'bind')) return;
    const line = it.at.line, endLine = line + src.replace(/\s+$/, '').split('\n').length - 1;
    const u = this.unitTree(t);
    hints.set(line, { line, endLine, short: this.shortText(value, u), full: this.fullText(value, u), type: this.typeLine(it.name, t).trim() });
  }
  /** The units to print after the numbers of a value of type t (rt.show's u): known units only, none when
   *  %units off asks for it. A string for a number, { e } for elements, { f } for a record's fields. */
  unitTree(t: Type, depth = 0): unknown {
    if (unitsMode.forced === false || depth > 6) return undefined;
    const p = prune(t);
    if (p.t === 'con' && (p.name === 'Num' || p.name === 'Complex')) {
      const d = p.args[0];
      if (!d || lin(d).vars.size) return undefined;
      return new Printer(true).dim(d) || undefined;
    }
    if (p.t === 'con' && ['List', 'Vec', 'Matrix', 'Seq'].includes(p.name)) { const e = this.unitTree(p.args[p.args.length - 1], depth + 1); return e === undefined ? undefined : { e }; }
    if (p.t === 'rec') {
      const f: Record<string, unknown> = {};
      let r = prune(p.row);
      while (r.t === 'ext') { const u = this.unitTree(r.type, depth + 1); if (u !== undefined && !(r.label in f)) f[r.label] = u; r = prune(r.rest); }
      return Object.keys(f).length ? { f } : undefined;
    }
    return undefined;
  }

  /** A value in a few words: a list says how long it is. */
  private shortText(v: unknown, u?: any): string {
    const cut = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + '…' : s;
    if (isTable(v)) { const cols = Object.keys(v[0] as object); return cut(`${v.length} rows: ${cols.join(', ')}`, 56); }
    if (Array.isArray(v)) {
      if (!v.length) return '[]';
      const one = typeof u?.e === 'string' ? ` ${u.e}` : '';
      const head = v.slice(0, v.length > 3 ? 2 : 3).map(x => cut(String(this.rt.show(x, 1, one ? undefined : u?.e)), 18)).join(', ');
      return v.length > 3 ? `[${head}, … ${v.length} values]${one}` : `[${head}]${one}`;
    }
    return cut(typeof v === 'string' ? JSON.stringify(v) : String(this.rt.show(v, 0, u)), 48);
  }
  private fullText(v: unknown, u?: unknown): string {
    if (isTable(v)) return this.tableText(v as Record<string, unknown>[]);
    const s = String(this.rt.show(v, 0, u));
    return s.length > 4000 ? s.slice(0, 4000) + ' …' : s;
  }

  /** A list of records as a small text table: its first rows, columns lined up. */
  private tableText(rows: Record<string, unknown>[], max = 12): string {
    const cols = Object.keys(rows[0]);
    const cell = (x: unknown) => { const s = typeof x === 'string' ? x : String(this.rt.show(x)); return s.length > 16 ? s.slice(0, 15) + '…' : s; };
    const body = rows.slice(0, max).map(r => cols.map(c => cell(r[c])));
    const w = cols.map((c, i) => Math.max(c.length, ...body.map(r => r[i].length)));
    const line = (xs: string[]) => xs.map((x, i) => x.padEnd(w[i])).join('  ').trimEnd();
    return [line(cols), ...body.map(line), ...(rows.length > max ? [`… ${rows.length} rows in all`] : [])].join('\n');
  }

  /** The values beside the lines of these cells, as their last run left them. */
  lineValues(cellIds: string[]): Record<string, LineValue[]> {
    const out: Record<string, LineValue[]> = {};
    for (const id of cellIds) out[id] = this.showValues ? [...(this.lineHints.get(id)?.values() ?? [])] : [];
    return out;
  }

  /** One step through a cell: its items before index run quietly from the state the cell starts from, then item
   *  index with its output caught; afterwards the session is as it was (a step changes nothing; running the
   *  cell does). Code that only computes gives the same values as a run; a step that would draw random numbers
   *  or read a file repeats that each time. */
  step(cellId: string, code: string, index: number): Promise<StepResult> {
    const p = this.queue.then(async () => {
      const items: [Item, string, number, 0 | 1 | 2][] = [];
      try {
        for (const [line0, text] of splitItems(code)) {
          if (text.trimStart().startsWith('%')) continue;
          const marks = questionMarks(text);
          const src = marks ? withoutQuestion(text) : text;
          items.push([parseItem(src, line0), src, line0, marks]);
        }
      } catch (e) {
        const err = e as QurioError;
        return { index, count: 0, line: err.at?.line ?? 1, endLine: err.at?.line ?? 1, outputs: [], error: err.message };
      }
      const count = items.length;
      if (index >= count) return { index, count, line: 0, endLine: 0, outputs: [] };
      const snap = this.capture(), env = { ...this.env }, hints = this.lineHints.get(cellId);
      const saved = { current: this.current, out: this.out };
      if (this.base && this.cells.has(cellId)) this.restore(this.stateFor(cellId));
      this.current = cellId;
      this.lineHints.set(cellId, new Map());
      const [it, src, , marks] = items[index];
      const line0 = it.at.line, endLine = line0 + src.replace(/^\s*\n/, '').replace(/\s+$/, '').split('\n').length - 1;
      const outputs: string[] = [];
      const catcher: Output = {
        log: (t: string) => { outputs.push(t.replace(/\n$/, '')); },
        display: (b: Record<string, unknown>) => { outputs.push(String(b['text/plain'] ?? b['text/html'] ?? '')); },
      } as unknown as Output;
      try {
        for (let i = 0; i < index; i++) await this.item(items[i][0], SILENT, false, items[i][1]);
        await this.item(it, catcher, marks > 0, src, marks === 2);
        if (it.k === 'expr') { /* its value was displayed into outputs */ }
        const value = this.lineHints.get(cellId)?.get(it.at.line);
        return { index, count, line: line0, endLine, outputs, value };
      } catch (e) {
        const r = this.error(e, code);
        return { index, count, line: (e as QurioError)?.at?.line ?? line0, endLine, outputs, error: (r as { evalue?: string }).evalue };
      } finally {
        this.restore(snap);
        for (const k of Object.keys(this.env)) if (!(k in env)) delete this.env[k];
        Object.assign(this.env, env);
        if (hints) this.lineHints.set(cellId, hints); else this.lineHints.delete(cellId);
        this.current = saved.current; this.out = saved.out;
      }
    });
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** A cell's code, as last run. */
  cellCode(id: string): string | undefined { return this.cells.get(id)?.code; }

  /** The cell that defines a name, for "go to definition". */
  definingCell(name: string): string | undefined {
    for (const id of [...this.order].reverse()) if (this.cells.get(id)?.defines.has(name)) return id;
    return undefined;
  }

  inspect(name: string): string | undefined {
    const shown = this.verifier.shown.get(name); // a written signature, with its facts
    if (shown) return `${name} : ${showType(shown)}`;
    const op = this.checker.valueOps.has(name) ? this.checker.opEffect.get(name) : undefined;
    const ty = this.checker.opTypes.get(name);
    if (op && ty) return `${name} : <${op}> ${showType(ty)}`; // gravity : <World> Num where it > 0
    const b = this.checker.values.get(name);
    if (b?.kind === 'value') { // with how it was made, for the notebook's own names (why.ts)
      const step = this.why.step(name);
      return this.defLine(name, b.scheme.type).trimEnd() + (step ? `\n${step}\n(%why ${name} shows how, step by step)` : '');
    }
    if (b?.kind === 'module') return `${name} : module\n${[...b.members].map(([n, s]) => this.typeLine(`  ${n}`, s.type).trimEnd()).join('\n')}`;
    const c = this.checker.ctors.get(name);
    return c ? this.typeLine(name, c.scheme.type).trimEnd() : undefined;
  }
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** The token at a position, as the kernel's lexer reads the cell: a name, a field accessor (.a.b), a number,
 *  a text in quotes or an operator; with the tokens just before it (for p.name and stats.mean). */
/** A non-empty list of records (a table, to show as one). */
const isTable = (v: unknown): v is Record<string, unknown>[] =>
  Array.isArray(v) && v.length > 0 && v[0] !== null && typeof v[0] === 'object' && !Array.isArray(v[0])
  && Object.prototype.toString.call(v[0]) === '[object Object]' && !('$' in (v[0] as object)) && !('$mat' in (v[0] as object)); // values may come from another realm (the page's code runs in one)

function tokenAt(code: string, cursor: number): { text: string; line: number; col: number; kind: 'word' | 'acc' | 'num' | 'str' | 'op'; toks: Tok[]; i: number } | undefined {
  const toks = lex(code, 0, { tolerant: true, comments: true }).filter(t => t.k !== 'eof');
  // the token the cursor is in, or just after (a tap often lands at a word's end)
  let i = toks.findIndex(t => cursor >= t.s && cursor < t.e);
  if (i < 0) i = toks.findIndex(t => cursor === t.e);
  if (i < 0) return undefined;
  const t = toks[i];
  if (t.k === 'comment' || t.k === 'err') return undefined;
  const kind = t.k === 'num' ? 'num' : t.k === 'str' ? 'str' : t.k === 'acc' ? 'acc' : t.k === 'op' ? 'op' : 'word';
  const text = t.k === 'str' || t.k === 'acc' ? code.slice(t.s, t.e) : t.v;
  return { text, line: t.at.line, col: t.at.col, kind, toks, i };
}

const OPERATOR_HELP: Record<string, string> = {
  '+': 'Additive a => a -> a -> a  (numbers with the same units, vectors, matrices, records of numbers, types with an instance)', '-': 'Additive a => a -> a -> a  (like +)',
  '*': 'Num<u> -> Num<v> -> Num<u v>  (units multiply); a number times a vector, matrix or record scales it', '/': 'Num<u> -> Num<v> -> Num<u/v>  (units divide); a vector, matrix or record divided by a number', '%': 'Num<u> -> Num<u> -> Num<u>  (remainder)',
  '^': 'Num<u> -> Num -> Num<u^n>  (a power; a literal exponent scales the units)', '++': 'Str -> Str -> Str  (joins text)',
  '==': 'a -> a -> Bool', '!=': 'a -> a -> Bool', '<': 'Num<u> -> Num<u> -> Bool', '>': 'Num<u> -> Num<u> -> Bool', '<=': 'Num<u> -> Num<u> -> Bool', '>=': 'Num<u> -> Num<u> -> Bool',
  '&&': 'Bool -> Bool -> Bool  (and)', '||': 'Bool -> Bool -> Bool  (or)', '|>': 'x |> f is f x: pass a value on to a function', '>>': 'optic composition: lens .a >> lens .b',
  ':=': 'name := value defines a name', '<-': 'name <- promise: waits for a file or a load, then defines the name', '->': 'in a function \\x -> body, a type a -> b, or a match arm',
  '\\->': 'a computation for later: \\-> e (short for \\() -> e) runs e when called; a handler delays its argument for you',
};

const KEYWORD_HELP: Record<string, string> = {
  if: 'if c then a else b: a when c holds, b otherwise (both of the same type)', then: 'part of if c then a else b', else: 'part of if c then a else b',
  match: 'match e with | pattern -> result | …: the first pattern that fits', with: "part of match e with …, { r with x = 1 } (a record with x changed), or resume v with s = e",
  let: 'let x = e in body: a local name', in: 'part of let x = e in body', handler: 'handler | return x -> … | op x -> … resume v: a function that handles an effect',
  resume: 'resume v: continue the handled computation, with v as the answer of the operation',
  class: 'class C a = methods (one per line, like area : a -> Num) and laws: a family of types that share these methods',
  instance: 'instance C T = the methods for the type T, one per line; the laws of C are proved or tested for T', effect: 'effect E = Op : T | Other : T2 declares an effect and its operations, like a type and its constructors',
  import: 'import m, import m as a, import m (x, y), import m (*): use a library module', as: 'import m as a: refer to the module m as a',
  where: "where …: a fact about a value (a refinement), checked by the compiler or when the code runs", law: 'law name (x : T) : fact: a property the compiler proves or tests', proof: 'proof name (xs : List Num) : a == b, then steps a == … == b (by cases | [] -> … | [x, ..rest] -> …): an equation proved step by step, each step checked',
  implies: 'a implies b: if a then b (in facts and laws)', type: 'type T = A | B x: a new type with constructors', it: 'it: the value a fact is about, the whole row in a row expression, or the value in a short function: map (it * 2) xs',
};

/** The names the prelude (qurio source) defines, read with the parser. */
/** names that were in a module and are now in the core: importing them from it still works (and does nothing) */
const MOVED_TO_CORE: Record<string, string> = { vec: 'linalg', norm: 'linalg', dot: 'linalg' };
const PRELUDE_NAMES = new Set(cellItems(PRELUDE).flatMap(it => (it.k === 'def' || it.k === 'bind' ? [it.name] : [])));

function recordLabels(t: Type): string[] {
  t = prune(t);
  if (t.t === 'con' && t.name === 'List' && t.args[0]) return recordLabels(t.args[0]);
  if (t.t !== 'rec') return [];
  const out: string[] = [];
  let r = prune(t.row);
  while (r.t === 'ext') { out.push(r.label); r = prune(r.rest); }
  return out;
}

/** Staged sizes: once a top-level value exists, its unknown sizes (?1) are known numbers. */
function stageSizes(t: Type, v: any): void {
  t = prune(t);
  const learn = learnSize;
  if (t.t === 'con' && t.name === 'Vec' && Array.isArray(v)) learn(t.args[0], v.length);
  else if (t.t === 'con' && t.name === 'Matrix' && v?.$mat) { learn(t.args[0], v.rows); learn(t.args[1], v.cols); }
  else if (t.t === 'rec' && v && typeof v === 'object') for (const [l, ft] of rowParts(t.row).fields) stageSizes(ft, v[l]);
}

/** The type of a JS value (staged types for data entering at the top level). */
export function typeOfValue(v: unknown): Type {
  if (typeof v === 'number') return NUM;
  if (typeof v === 'string') return STR;
  if (typeof v === 'boolean') return BOOL;
  if (v === undefined) return UNIT;
  if (Array.isArray(v)) {
    if (!v.length) return con('List', fresh());
    const ts = v.slice(0, 500).map(typeOfValue);
    const p = new Printer();
    const s0 = p.type(ts[0]);
    return con('List', ts.every(t => new Printer().type(t) === s0) ? ts[0] : JS);
  }
  if (v && typeof v === 'object' && (v as any).$grid) { // a grid: its dimensions, coordinate types and units
    const g = v as { dims: string[]; coords: Record<string, unknown[]>; stored?: unknown; units?: string };
    let row: Type = { t: 'empty' };
    for (const d of [...g.dims].reverse()) row = { t: 'ext', label: d, type: g.coords[d].length ? typeOfValue(g.coords[d][0]) : NUM, rest: row };
    // units from the file: CF names (degK, m s-1), or qurio's own (what writeZarr writes)
    const unitType = (u: string) => { try { return new Checker().schemeOf(parseType(`Num<${u}>`)).type; } catch { return undefined; } };
    const elem = (g.units && (unitType(CF_UNITS[g.units] ?? g.units))) || NUM;
    return con('Grid', { t: 'rec', row }, elem, con(g.stored ? 'Stored' : 'Loaded'));
  }
  if (isPlainObject(v)) {
    let row: Type = { t: 'empty' };
    for (const [k, x] of Object.entries(v as object).reverse()) row = { t: 'ext', label: k, type: typeOfValue(x), rest: row };
    return { t: 'rec', row };
  }
  return JS;
}

/** A plain object from any realm (the iframe has its own Object.prototype), not a variant or view. */
function isPlainObject(v: unknown): v is object {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return (proto === null || Object.getPrototypeOf(proto) === null) && !('$' in v) && !('$view' in v);
}

function esmSh(pkg: string): Package {
  const url = `https://esm.sh/${pkg}`;
  return {
    url,
    entry: async () => {
      const r = await fetch(url, { method: 'HEAD' });
      const t = r.headers.get('x-typescript-types');
      return t ? new URL(t, url).href : undefined;
    },
    load: async (path: string) => {
      if (!/^https?:/.test(path)) return undefined;
      const r = await fetch(path);
      return r.ok ? r.text() : undefined;
    }
  };
}

const SILENT: Output = { log: () => undefined, display: () => undefined };

// ---------------------------------------------------------------- random values for laws
interface Gen { gen(size: number): unknown; shrink(v: unknown): unknown[] }

/** Numeric bounds a refinement states directly: it > 0 && it < 0.01 gives (0, 0.01). */
function numBounds(pred: Expr, name: string, env = new Map<string, number>()): { lo: number; hi: number } {
  const b = { lo: -Infinity, hi: Infinity };
  const value = (e: Expr): number | undefined => {
    if (e.k === 'num') return e.v;
    if (e.k === 'var' && env.has(e.name)) return env.get(e.name);
    if (e.k === 'neg') { const v = value(e.e); return v === undefined ? undefined : -v; }
    if (e.k === 'bin' && ['+', '-', '*', '/'].includes(e.op)) {
      const l = value(e.l), r = value(e.r);
      if (l === undefined || r === undefined) return undefined;
      return e.op === '+' ? l + r : e.op === '-' ? l - r : e.op === '*' ? l * r : l / r;
    }
    return undefined;
  };
  const self = (e: Expr) => e.k === 'var' && (e.name === 'it' || e.name === name);
  const walk = (e: Expr): void => {
    if (e.k !== 'bin') return;
    if (e.op === '&&') { walk(e.l); walk(e.r); return; }
    const flip: Record<string, string> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
    let op = e.op, c: number | undefined;
    if (self(e.l)) c = value(e.r); else if (self(e.r)) { c = value(e.l); op = flip[op] ?? op; } else return;
    if (c === undefined) return;
    if (op === '>' || op === '>=') b.lo = Math.max(b.lo, c);
    if (op === '<' || op === '<=') b.hi = Math.min(b.hi, c);
  };
  walk(pred);
  return b;
}

/** Draw numbers inside the bounds (mostly), keeping the plain generator's shrinking. */
function within(g: Gen, { lo, hi }: { lo: number; hi: number }): Gen {
  if (lo === -Infinity && hi === Infinity) return g;
  return {
    gen: size => {
      const r = Math.random();
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        if (r < 0.1) return pick([lo, hi, (lo + hi) / 2]);
        return lo + (hi - lo) * Math.random() ** (r < 0.4 ? 3 : 1); // some near the lower end
      }
      const scale = 1 + 100 * size * Math.random();
      return Number.isFinite(lo) ? lo + (r < 0.2 ? Math.random() : scale * Math.random()) : hi - (r < 0.2 ? Math.random() : scale * Math.random());
    },
    shrink: v => [...g.shrink(v), ...(Number.isFinite(lo) && Number.isFinite(hi) ? [(lo + hi) / 2] : [])]
  };
}
const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

/** The constructors of a type of the notebook's own, with their argument types at t (for random values). */
type AdtOf = (t: Type) => { name: string; args: Type[] }[] | undefined;
/** A size written in a type (Vec 3), or 3 when it is left open (all open sizes in a law are the same). */
const sizeIn = (t: Type): number => { const p = prune(t); return p.t === 'idx' && !p.vars.length && !p.syms.length && p.c.d === 1n ? Number(p.c.n) : 3; };

function generator(t: Type, param: string, elemBounds?: { lo: number; hi: number }, adtOf?: AdtOf, depth = 0): Gen {
  t = prune(t);
  if (t.t === 'var') return generator(NUM, param);
  if (t.t === 'con') {
    const cs = adtOf?.(t);
    if (cs?.length) { // a value of the notebook's own type: a constructor, its arguments drawn in turn (smaller deeper down)
      const leaf = cs.filter(c => c.args.every(a => { const p = prune(a); return !(p.t === 'con' && p.name === (t as { name: string }).name); }));
      const gs = () => cs.map(c => ({ c, g: c.args.map(a => generator(a, param, undefined, adtOf, depth + 1)) }));
      let made: ReturnType<typeof gs> | undefined;
      const all = () => (made ??= gs());
      return {
        gen: size => {
          const pool = depth > 3 || size < 0.2 ? all().filter(x => leaf.includes(x.c)) : all();
          const { c, g } = pick(pool.length ? pool : all());
          return g.length ? { $: c.name, _: g.map(x => x.gen(size * 0.6)) } : { $: c.name };
        },
        shrink: v => {
          const o = v as { $: string; _?: unknown[] };
          const x = all().find(y => y.c.name === o.$);
          if (!x || !o._) return [];
          const out: unknown[] = [];
          o._.forEach((a, i) => x.g[i].shrink(a).slice(0, 3).forEach(c => { const args = o._!.slice(); args[i] = c; out.push({ $: o.$, _: args }); }));
          return out;
        }
      };
    }
    if (t.name === 'Vec' || t.name === 'Matrix') { // vectors (and matrices) of the size the type says, else 3 (2 × 2)
      const el = generator(t.name === 'Vec' ? t.args[1] : t.args[2], param, undefined, adtOf, depth + 1);
      const n = t.name === 'Vec' ? sizeIn(t.args[0]) : 0, r = t.name === 'Matrix' ? (sizeIn(t.args[0]) === 3 ? 2 : sizeIn(t.args[0])) : 0;
      const c = t.name === 'Matrix' ? (sizeIn(t.args[1]) === 3 ? 2 : sizeIn(t.args[1])) : 0;
      const len = t.name === 'Vec' ? n : r * c;
      const wrap = (d: unknown[]) => t.name === 'Vec' ? d : { $mat: true, rows: r, cols: c, d };
      const unwrap = (v: unknown) => (t.name === 'Vec' ? v : (v as { d: unknown[] }).d) as unknown[];
      return {
        gen: size => wrap(Array.from({ length: len }, () => el.gen(size))),
        shrink: v => { const d = unwrap(v); return d.flatMap((x, i) => el.shrink(x).slice(0, 2).map(y => { const e = d.slice(); e[i] = y; return wrap(e); })); }
      };
    }
    switch (t.name) {
      case 'Num': return {
        gen: size => {
          const r = Math.random();
          if (r < 0.25) return pick([0, 1, -1, 2, -2, 0.5, -0.5, 10, -10, 100, 0.25, 3]);
          const m = Math.ceil(1000 * size * size) + 3;
          const n = Math.round((Math.random() * 2 - 1) * m);
          return r < 0.45 ? n / 4 : n;
        },
        shrink: v => {
          const x = v as number, out: number[] = [];
          // simpler means: whole before fractional, halves before quarters, then smaller, then positive
          const rank = (c: number) => (Number.isInteger(c) ? 0 : Number.isInteger(c * 2) ? 1 : Number.isInteger(c * 4) ? 2 : 3) * 1e9 + Math.abs(c) * 2 + (c < 0 ? 1 : 0);
          const half = x / 2;
          for (const c of [0, 1, -1, 0.5, -0.5, Math.trunc(x), Math.round(x), Math.round(x * 2) / 2, Math.trunc(x / 2), Number.isInteger(half * 4) ? half : x, -x]) {
            if (c !== x && !out.includes(c) && Number.isFinite(c) && rank(c) < rank(x)) out.push(c);
          }
          return out;
        }
      };
      case 'Complex': { // a complex number: two numbers; simpler means a simpler part
        const n = generator(con('Num'), param, undefined, adtOf, depth + 1), cxv = (re: unknown, im: unknown) => ({ re, im, __proto__: { $cx: true } });
        return {
          gen: size => cxv(n.gen(size), n.gen(size)),
          shrink: v => { const z = v as { re: number; im: number }; return [...(z.im !== 0 ? [cxv(z.re, 0)] : []), ...n.shrink(z.re).slice(0, 3).map(r => cxv(r, z.im)), ...n.shrink(z.im).slice(0, 3).map(i => cxv(z.re, i))]; }
        };
      }
      case 'Bool': return { gen: () => Math.random() < 0.5, shrink: v => (v ? [false] : []) };
      case 'Str': return { gen: () => pick(['', 'a', 'b', 'ab', 'hello', 'Z', ' ']), shrink: v => (v === '' ? [] : ['', (v as string).slice(1)]) };
      case 'List': {
        const plain = generator(t.args[0], param, undefined, adtOf, depth + 1);
        const et = prune(t.args[0]);
        const el = elemBounds && et.t === 'con' && et.name === 'Num' ? within(plain, elemBounds) : plain;
        return {
          gen: size => { const n = Math.random() < 0.15 ? 0 : Math.floor(Math.random() * (2 + 6 * size)); return Array.from({ length: n }, () => el.gen(size)); },
          shrink: v => {
            const xs = v as unknown[], out: unknown[][] = [];
            if (xs.length) out.push([]);
            xs.forEach((_, i) => out.push([...xs.slice(0, i), ...xs.slice(i + 1)]));
            xs.forEach((x, i) => el.shrink(x).slice(0, 3).forEach(c => out.push([...xs.slice(0, i), c, ...xs.slice(i + 1)])));
            return out;
          }
        };
      }
    }
  }
  if (t.t === 'rec') {
    const { fields, tail } = rowParts(t.row);
    if (tail.t !== 'empty' && tail.t !== 'var') throw new QurioError(`cannot make random values for '${param}'`);
    const gs = fields.map(([l, ft]) => [l, generator(ft, param, undefined, adtOf, depth + 1)] as [string, Gen]);
    return {
      gen: size => Object.fromEntries(gs.map(([l, g]) => [l, g.gen(size)])),
      shrink: v => gs.flatMap(([l, g]) => g.shrink((v as any)[l]).slice(0, 3).map(c => ({ ...(v as any), [l]: c })))
    };
  }
  throw new QurioError(`a law can only quantify over numbers, booleans, text, lists, vectors, records and the notebook's own types; '${param}' has type ${new Printer().scan(t).type(t)}`);
}

export { jsName };
