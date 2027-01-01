// A quiri session: cells are split into items, and each item is parsed, type-checked, compiled to
// JS and run in turn (so a value loaded by one item has its type pinned before the next one is
// checked: staged types). The realm is where code runs: the kernel's hidden page, or Node.
import type { LineValue } from './lsp.js';
import { Checker, exprTypes, type ItemResult } from './check.js';
import { genItem, jsName, type GenEnv, type Spec } from './codegen.js';
import { freeVars } from './inline.js';
import { type Loader } from './dts.js';
import { Verifier, showExpr, showType, substitute, type Obligation } from './verify.js';
import { rowExpressions } from './rows.js';
import { cellItems, cellLabel, freeNames, namesUsed, questionMarks, withoutQuestion } from './names.js';
import { BUILTINS, PRELUDE, RUNTIME } from './prelude.js';
import { LIBRARY_NAMES, MODULES, qualified, resolveModules } from './modules.js';
import { CF_UNITS } from './grids.js';
import { LAZY_RUNTIME } from './lazy.js';
import { registerApp, registerScene, APP_MIME, BIND_MIME } from './apps.js';
import { AD_RUNTIME } from './ad.js';
import { Memo } from './memo.js';
import { Provenance } from './why.js';
import { QuiriError, parseItem, parseType, splitItems, type Expr, type Item, type TypeAst } from './syntax.js';
import { LIBRARY_INDEX } from './libs/index.js';
import { LIBRARY_FILES } from './libs/files.js';
import { type CompiledLibrary, type Primitive } from './library.js';
import { loadHelpTexts } from './helptexts.js';
import {
  BOOL,
  JS,
  NUM,
  STR,
  UNIT,
  con,
  fixSkolems,
  fresh,
  generalize,
  learnSize,
  mono,
  Printer,
  prune,
  rowParts,
  unitsMode,
  type Type
} from './types.js';

/** The runtimes that load with a module, on its first import (a separate file each in the browser build). */
const RUNTIME_FILES: Record<string, () => Promise<{ TEXT: string }>> = {
  grids: () => import('./runtime/text-grids.js'),
  space: () => import('./runtime/text-space.js'),
  bayes: () => import('./runtime/text-bayes.js'),
  gpu: () => import('./runtime/text-gpu.js'),
  ui: () => import('./runtime/text-ui.js'),
  tables: () => import('./runtime/text-tables.js'),
  cebra: () => import('./runtime/text-cebra.js'),
  maths: () => import('./runtime/text-maths.js')
};
/** Which runtimes a module needs, in order (space reads grids; ui.scene packs space's scenes). */
export const MODULE_RUNTIMES: Record<string, string[]> = {
  grids: ['grids'],
  space: ['grids', 'space'],
  bayes: ['bayes'],
  gpu: ['gpu'],
  ui: ['grids', 'space', 'ui'],
  tables: ['tables'],
  cebra: ['cebra'],
  maths: ['maths']
};
/** A built-in whose JavaScript reads one of these runtimes as it is defined (not when called): defined at import. */
const READS_LATER_RUNTIME = /^\$rt\.(g|b|t|ui|gpu|sp)\b/;

/** One event of a recorded run (codegen steps): a line reached (l), a value worked out (v: a step of a chain such
 *  as a pipeline, with its text and value), a function entered (c) or left (r), at a depth (0: the cell itself),
 *  with a thunk of the locals then in scope. */
export interface StepEvent {
  k: 'l' | 'v' | 'c' | 'r';
  cell: string;
  line: number;
  d: number;
  name?: string;
  loc?: (() => [string, unknown][]) | null;
  /** v: the step's text (|> filter (…)) and its value */
  text?: string;
  val?: unknown;
}
export interface Recorder {
  on: boolean;
  ev: StepEvent[];
  depth: number;
  cap: number;
  full: boolean;
  l(cell: string, line: number, loc: (() => [string, unknown][]) | null): void;
  v<T>(cell: string, line: number, loc: () => [string, unknown][], text: string, val: T): T;
  f<T>(name: string, cell: string, line: number, loc: () => [string, unknown][], body: () => T): T;
}
/** At most this many events in one recording: a long loop stops the recording, not the run. */
const STEP_CAP = 20000;
function newRecorder(): Recorder {
  return {
    on: false,
    ev: [],
    depth: 0,
    cap: STEP_CAP,
    full: false,
    l(cell, line, loc) {
      if (!this.on) return;
      if (this.ev.length >= this.cap) this.full = true;
      else this.ev.push({ k: 'l', cell, line, d: this.depth, loc });
    },
    v(cell, line, loc, text, val) {
      if (!this.on) return val;
      if (this.ev.length >= this.cap) this.full = true;
      else this.ev.push({ k: 'v', cell, line, d: this.depth, loc, text, val });
      return val;
    },
    f(name, cell, line, loc, body) {
      if (!this.on) return body();
      if (this.ev.length >= this.cap) this.full = true;
      else this.ev.push({ k: 'c', name, cell, line, d: this.depth, loc });
      this.depth++;
      try {
        return body();
      } finally {
        this.depth--;
        if (this.ev.length < this.cap) this.ev.push({ k: 'r', cell, line, d: this.depth });
      }
    }
  };
}

/** One macrotask's wait: lets the page draw and handle input before going on. */
const yieldTask = (): Promise<void> =>
  typeof MessageChannel === 'function'
    ? new Promise(r => {
        const c = new MessageChannel();
        c.port1.onmessage = () => {
          c.port1.close();
          r();
        };
        c.port2.postMessage(0);
      })
    : new Promise(r => setTimeout(r, 0));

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
  /** TensorFlow.js with its backends (assets/quiri/tf.js), for the modules that train networks */
  tfUrl?: string;
  /** the width a chart has in the notebook, in pixels (charts fill it; heights follow) */
  chartWidth?(): number;
  /** false where the front end cannot size a chart to its container (a plain JupyterLab output grows
   * with a chart that fills it): charts then get the fixed width chartWidth gives */
  chartFill?: boolean;
  /** false: never load a package that is not vendored from the network (esm.sh); importing one is an error */
  remotePackages?: boolean;
  /** false: start without the compiled quiri libraries (compile-libs.mjs, while compiling them) */
  libraries?: boolean;
}

export interface Package {
  url: string;
  entry: string | (() => Promise<string | undefined>);
  files?: Record<string, string>;
  load?: Loader;
}

export type ExecuteResult = (
  { status: 'ok' } | { status: 'error'; ename: string; evalue: string; traceback: string[] }
) & {
  /** cells (by id, in page order) to run again because they use what this cell defines */
  rerun?: string[];
  /** dependent cells that are slow: marked out of date instead of rerun */
  stale?: string[];
  /** the cell did not run: the cells in rerun (which end with it) run first, because it needs them */
  plan?: boolean;
  /** the names the cell defines whose values changed since its last run (unknown on its first run) */
  changed?: string[];
};

/** Where a cell sits, for reactive notebooks: its id, and cells the user deleted. */
export interface CellInfo {
  cellId?: string;
  deleted?: string[];
  count?: number;
}

/** What a cell changed in the session's tables, and the names it defines and uses. */
interface CellRecord {
  delta: Delta;
  defines: Set<string>;
  uses: Set<string>;
  count?: number;
  ms: number;
  ok: boolean;
  code: string;
  /** the runtime values of what it defines, as of its run (for run reports) */
  vals?: Map<string, unknown>;
  types?: Map<string, string>;
}
const SLOW_MS = 1500;

export interface Stats {
  items: number;
  parseMs: number;
  checkMs: number;
  genMs: number;
  runMs: number;
  jsBytes: number;
}

import * as cells from './cells.js';
import type { Delta, Snapshot } from './cells.js';
import * as laws from './laws.js';
// loaded when first needed: written-out proofs, and imports (libraries, files, JavaScript packages with their
// declarations): neither is needed to start a notebook
type Imports = typeof import('./imports.js');
let importsMod: Promise<Imports> | undefined;
const importsLib = (): Promise<Imports> => (importsMod ??= import('./imports.js'));
import * as magics from './magics.js';
import * as assist from './assist.js';
/** modules that are the user's own .qi files (MODULES is shared by every session) */
export const FILE_MODULES = new Set<string>();

/** What one definition or law rests on: facts proved, facts checked when the code runs, how a law was settled, and
 *  (a function that calls itself) whether it is known to end. */
export interface Trust {
  kind: 'def' | 'law';
  cell: string;
  proved: number;
  checks: { pred: string; line: number }[];
  law?: 'proved' | 'tested' | 'few';
  total?: boolean;
}

/** what the solver knew for a goal it could not prove: one line (none when it knew nothing that bears on it) */
export function knownLine(known: string[] | undefined, indent: string): string {
  return known?.length ? `\n${indent}it knew: ${known.join('; ')}` : '';
}

/** A definition `name := slider lo hi v` with plain numbers: shown as a slider bound to the name (BIND_MIME) */
function sliderOf(it: Extract<Item, { k: 'def' }>): { min: number; max: number; value: number } | undefined {
  if (it.params.length) return undefined;
  const num = (e: Expr): number | undefined =>
    e.k === 'num' && !e.imag ? e.v : e.k === 'neg' ? (n => (n === undefined ? n : -n))(num(e.e)) : undefined;
  const e = it.body;
  if (e.k !== 'app' || e.fn.k !== 'app' || e.fn.fn.k !== 'app' || e.fn.fn.fn.k !== 'var') return undefined;
  if (e.fn.fn.fn.name !== 'slider') return undefined;
  const [min, max, value] = [num(e.fn.fn.arg), num(e.fn.arg), num(e.arg)];
  return min === undefined || max === undefined || value === undefined || !(max > min)
    ? undefined
    : { min, max, value };
}

export class Session {
  checker!: Checker;
  verifier!: Verifier;
  pureModules = new Set<string>();
  proofs?: Obligation[];
  memo = new Memo();
  /** a kept value is announced when computing it took longer than this (ms) */
  keptNoteMs = 300;
  why = new Provenance();
  // reactivity: cells by id, their order on the page, and the state after the prelude
  cells = new Map<string, CellRecord>();
  order: string[] = [];
  /** show the type of each new definition under its cell (%types on|off) */
  /** types under definitions: off by default (%types on shows them all; a definition ending in ? shows its own) */
  showTypes = false;
  /** the values beside each definition's line, by cell (%values off hides them) */
  showValues = true;
  /** the notes under a cell about facts checked when the code runs (%notes off hides them; the checks still run) */
  showNotes = true;
  lineHints = new Map<string, Map<number, LineValue>>();
  arrowLib?: Promise<any>;
  tfLib?: Promise<any>;
  base?: Snapshot;
  current?: string;
  pending = new Set<string>();
  /** every code cell's source, from the page (%cells): what cells that have not run yet define */
  sources = new Map<string, string>();
  /** cells marked out of date (slow dependents that were not rerun) */
  outOfDate = new Set<string>();
  env!: Record<string, unknown>;
  rt: any;
  stats!: Stats;
  out: Output = { log: () => undefined, display: () => undefined };
  queue: Promise<unknown> = Promise.resolve();

  constructor(
    public realm: Realm,
    public packages: Record<string, Package> = {},
    public readFile?: (path: string) => Promise<string>,
    public io: SessionIO = {}
  ) {}

  /** Set up builtins and compile the prelude (quiri source). */
  async init(): Promise<void> {
    unitsMode.seen = false;
    unitsMode.forced = undefined;
    this.checker = new Checker();
    this.verifier = new Verifier({
      pure: n => this.isPure(n),
      numResult: n => {
        const b = this.checker.values.get(n);
        if (b?.kind !== 'value') return false;
        let t = prune(b.scheme.type);
        while (t.t === 'fun') t = prune(t.to);
        return t.t === 'con' && t.name === 'Num';
      }
    });
    this.pureModules.clear();
    this.env = {};
    this.rt = this.realm.fn([], `return ${RUNTIME}`)();
    this.rt.st = newRecorder();
    this.rt.z = this.realm.fn([], `return ${LAZY_RUNTIME}`)()(this.rt); // lazy sequences
    this.rt.ar = this.realm.fn([], `return ${AD_RUNTIME}`)()(this.rt); // arithmetic that also takes dual numbers
    // grids, bayes, gpu, space, ui and tables load with their module (loadRuntimes)
    this.loadedRuntimes.clear();
    this.laterBuiltins.clear();
    // an app (or a piece of one) shown in a notebook: kept on the page, and drawn by the app renderer (ui-render.ts)
    this.rt.sceneKeep = (d: unknown) => registerScene(d);
    this.rt.appBundle = (v: any) => ({
      [APP_MIME]: {
        id: registerApp(v.$app ? v : { $app: true, init: null, update: () => (s: unknown) => s, view: () => v }),
        static: !v.$app
      },
      'text/plain': v.$app ? '<app>' : '<ui element>'
    });
    this.rt.out = {
      print: (v: unknown) => this.out.log(this.rt.show(v) + '\n', 'stdout'),
      // for long runs inside one built-in (training a network): give the page a turn, and see a Stop
      breathe: () => this.breathe(),
      stopped: () => this.stopAsked,
      display: (v: unknown) => {
        const b = this.rt.bundle(v);
        if (b) this.out.display(b);
      },
      read: (path: string) => (this.readFile ? this.readFile(path) : Promise.reject(new Error('no file access'))),
      readBytes: (path: string) =>
        this.io.readBytes ? this.io.readBytes(path) : Promise.reject(new Error('no file access')),
      writeBytes: (path: string, b: Uint8Array) =>
        this.io.writeBytes ? this.io.writeBytes(path, b) : Promise.reject(new Error('no file access')),
      chartWidth: () => {
        try {
          return this.io.chartWidth?.() || 0;
        } catch {
          return 0;
        }
      },
      chartFill: () => this.io.chartFill !== false,
      arrow: () =>
        this.io.arrowUrl
          ? (this.arrowLib ??= this.realm.import(this.io.arrowUrl))
          : Promise.reject(new Error('Arrow is not available here')),
      tf: () =>
        this.io.tfUrl
          ? (this.tfLib ??= this.realm.import(this.io.tfUrl))
          : Promise.reject(new Error('TensorFlow.js is not available here'))
    };
    const [optLine, ...lines] = PRELUDE.trim().split('\n');
    await this.item(parseItem(optLine), SILENT); // type Opt a = None | Some a (builtins use it)
    for (const l of lines.filter(l => l.startsWith('effect '))) await this.item(parseItem(l), SILENT); // effects builtins name (Sample, Factor)
    const rest = lines.filter(l => !l.startsWith('effect '));
    for (const [n, , js] of BUILTINS) if (READS_LATER_RUNTIME.test(js)) this.laterBuiltins.set(n, js);
    const impls = this.realm.fn(
      ['$rt'],
      `return {${BUILTINS.filter(([n]) => !this.laterBuiltins.has(n))
        .map(([n, , js]) => `${JSON.stringify(n)}:${js}`)
        .join(',')}}`
    )(this.rt);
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
      if (!f) throw new Error(`${method}: there is no instance for ${h}`);
      return f;
    };
    const coreNorm = this.env.norm; // the built-in members of Normed share one norm (numbers, vectors, matrices, records)
    const r = await this.run(rest.join('\n'), SILENT);
    if (r.status === 'error') throw new Error(`prelude: ${r.traceback.join('\n')}`);
    // the libraries written in quiri, compiled ahead of time, load on their module's first import (loadLibraries)
    // the built-in members of Additive (classes.ts): add and negate are + and unary -
    for (const h of ['Num', 'Complex', 'Vec', 'Matrix', 'record']) {
      this.env[`add@${h}`] = (a: unknown) => (b: unknown) => this.rt.ar.add(a, b);
      this.env[`negate@${h}`] = (a: unknown) => this.rt.ar.neg(a);
    }
    for (const h of ['Num', 'Complex', 'Vec', 'Matrix', 'record']) this.env[`norm@${h}`] = coreNorm;
    // the built-in members of Combine: text and lists (++ is $rt.cat, which calls concatenate for a type of one's own)
    this.env['concatenate@Str'] = (a: string) => (b: string) => a + b;
    this.env['concatenate@List'] = (a: unknown[]) => (b: unknown[]) => a.concat(b);
    // the built-in members of Mappable and Foldable: lists and vectors are arrays, an option is Some or None
    const some = (o: { $: string; _0?: unknown }) => o.$ === 'Some';
    this.env['fmap@List'] = this.env['fmap@Vec'] = (g: (x: unknown) => unknown) => (xs: unknown[]) => xs.map(x => g(x));
    this.env['fmap@Opt'] = (g: (x: unknown) => unknown) => (o: { $: string; _0?: unknown }) =>
      some(o) ? { $: 'Some', _0: g(o._0) } : o;
    this.env['toList@List'] = this.env['toList@Vec'] = (xs: unknown[]) => xs;
    this.env['toList@Opt'] = (o: { $: string; _0?: unknown }) => (some(o) ? [o._0] : []);
    this.env['empty@Str'] = '';
    this.env['empty@List'] = [];
    // empty where no type is known at run time (code for any Combine type, outside a copy made for one type): a
    // neutral value that ++ leaves out
    this.env.empty = this.rt.EMPTY;
    // the library outside the core lives in modules, under qualified names (stats.mean)
    for (const [m, { names, core }] of Object.entries(MODULES))
      if (!FILE_MODULES.has(m))
        for (const n of names) {
          if (this.checker.values.has(qualified(m, n))) continue; // a builtin already named with its module (ui.row: the core has row)
          if (LIBRARY_NAMES.has(qualified(m, n))) continue; // from a library: on the module's first import
          const b = this.checker.values.get(n),
            q = qualified(m, n),
            keep = !!core?.includes(n); // in the core too (maths.exp is exp): copied, not moved
          if (!b) throw new Error(`module ${m}: no '${n}' in the library`);
          this.checker.values.set(q, b);
          this.env[q] = this.env[n];
          if (!keep) {
            this.checker.values.delete(n);
            delete this.env[n];
          }
          this.verifier.rename(n, q, keep);
        }
    // what libraries see: the core as it is now (their helpers live apart from the notebook's names)
    this.libScope = Object.assign(Object.create(null), this.env);
    this.loadedLibraries.clear();
    this.checker.markLayout();
    this.checker.markCore();
    void loadHelpTexts(); // in the background: a separate file in the browser build (helptexts.ts)
    this.stats = { items: 0, parseMs: 0, checkMs: 0, genMs: 0, runMs: 0, jsBytes: 0 };
    this.base = this.capture();
    this.cells.clear();
    this.pending.clear();
    this.checker.laterHint = name => this.laterHint(name);
  }

  capture(): Snapshot {
    return cells.capture(this);
  }
  restore(s: Snapshot): void {
    return cells.restore(this, s);
  }
  diff(before: Snapshot): Delta {
    return cells.diff(this, before);
  }
  above(id: string): string[] {
    return cells.above(this, id);
  }
  below(id: string): string[] {
    return cells.below(this, id);
  }
  stateFor(id: string): Snapshot {
    return cells.stateFor(this, id);
  }
  label(id: string): string {
    return cells.label(this, id);
  }
  laterHint(name: string): string | undefined {
    return cells.laterHint(this, name);
  }

  plan(id: string, code: string): { run: string[]; failed?: [string, string] } {
    return cells.plan(this, id, code);
  }

  preview(): Record<string, { before: string[]; after: string[] }> | undefined {
    return cells.preview(this);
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

  /** Does the session plan runs itself (cells above first, dependents after: the run-plan protocol)? Off
   *  when the notebook plans them (jupyterlab-reactive): the session then only runs what it is sent. */
  selfPlanning = true;

  /** The notebook's code cells, in page order, with their sources (from the run-plan comm, or %cells). */
  /** whether the notebook told the session its cells' order (setCells); until then, order is the order they ran in, and
   *  a cell sees every other cell's definitions (a kernel that was restarted, or a page without the cell protocol) */
  pageKnown = false;
  setCells(cells: [string, string][]): void {
    this.pageKnown = true;
    this.order = cells.map(([id]) => id);
    this.sources = new Map(cells);
  }

  /** Run a cell of a reactive notebook: see the cells above, then report the cells below that depend on it. */
  async runCell(code: string, out: Output, info: CellInfo): Promise<ExecuteResult> {
    const id = info.cellId!;
    const { run: first, failed } = this.selfPlanning ? this.plan(id, code) : { run: [], failed: undefined };
    if (failed) {
      const msg = `this cell depends on ${this.label(failed[1])} above (for '${failed[0]}'), which failed: fix that cell first`;
      return { status: 'error', ename: 'error', evalue: msg, traceback: [`error: ${msg}`] } as ExecuteResult;
    }
    if (first.length) {
      // run the cells above it needs first; the page runs them, then this cell again
      out.log(
        `first running the cell${first.length > 1 ? 's' : ''} above that this one needs: ${first.map(c => this.label(c)).join(', ')}\n`,
        'stdout'
      );
      [...first, id].forEach(c => this.pending.add(c)); // they run next: not also as dependents of each other
      return { status: 'ok', rerun: [...first, id], stale: [], plan: true };
    }
    const changed = new Set<string>();
    for (const d of info.deleted ?? []) {
      const r = this.cells.get(d);
      if (r) {
        r.defines.forEach(n => changed.add(n));
        this.cells.delete(d);
      }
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
    // the signatures this cell wrote last time: a new one is compared with them (the state above the cell has none)
    this.verifier.previous = new Map(
      (old?.delta ?? []).filter(([k, , , del]) => k === 'vshown' && !del).map(([, n, t]) => [n as string, t as TypeAst])
    );
    try {
      result = await this.run(code, out);
    } finally {
      this.current = undefined;
      this.verifier.previous = new Map();
    }
    const delta = this.diff(before);
    const defines = new Set<string>();
    for (const [k, key] of delta)
      if (
        ['values', 'types', 'ctors', 'effects', 'opEffect', 'valueOps', 'aliases', 'classes', 'instances'].includes(k)
      )
        defines.add(String(key));
    const magic = code.trimStart().startsWith('%') && !/^%(proofs|types|units|notes|values)\b/.test(code.trimStart()); // a setting line (%notes off) keeps the rest of the cell's definitions
    const rec: CellRecord = {
      delta: magic ? [] : delta,
      defines: magic ? new Set() : defines,
      uses: namesUsed(code),
      count: info.count,
      ms: performance.now() - t0,
      ok: result.status === 'ok',
      code
    };
    this.outOfDate.delete(id);
    this.cells.set(id, rec);
    rec.defines.forEach(n => changed.add(n));
    // a redefinition says which definition it replaces
    if (result.status === 'ok')
      for (const n of rec.defines) {
        if (!this.checker.values.has(n) || PRELUDE_NAMES.has(n)) continue;
        const prev = [...this.above(id)].reverse().find(c => this.cells.get(c)!.defines.has(n));
        if (prev) out.log(`note: '${n}' replaces the definition in ${this.label(prev)}\n`, 'stdout');
      }
    // dependents: cells below that use a changed name (unless a cell in between defines it again), transitively
    this.pending.delete(id);
    const rerun: string[] = [],
      stale: string[] = [];
    for (const c of this.below(id)) {
      const r = this.cells.get(c)!;
      if ([...r.uses].some(n => changed.has(n))) {
        if (!this.pending.has(c)) (r.ms > SLOW_MS || result.status !== 'ok' ? stale : rerun).push(c);
        r.defines.forEach(n => changed.add(n));
      } else r.defines.forEach(n => changed.delete(n));
    }
    if (this.selfPlanning) {
      rerun.forEach(c => this.pending.add(c));
      stale.forEach(c => this.outOfDate.add(c));
    }
    // the run report: which of its names came out different (a value that compares equal did not change)
    // a name changed if its value or its type (as printed) did
    rec.vals = new Map([...rec.defines].filter(n => n in this.env).map(n => [n, this.env[n]]));
    rec.types = new Map(
      [...rec.defines].map(n => {
        const e = rec.delta.find(([k, key]) => k === 'values' && key === n)?.[2] as
          { scheme?: { type: Type } } | undefined;
        return [n, e?.scheme ? this.typeLine(n, e.scheme.type) : ''];
      })
    );
    let report: string[] | undefined;
    if (old?.vals && old.types && result.status === 'ok')
      report = [...rec.defines].filter(
        n =>
          !old.vals!.has(n) ||
          !rec.vals!.has(n) ||
          old.types!.get(n) !== rec.types!.get(n) ||
          !this.rt.eq(old.vals!.get(n), rec.vals!.get(n))
      );
    // leave the session in the state after the last cell, for completion and inspection
    return { ...result, rerun, stale, ...(report ? { changed: report } : {}) };
  }

  execute(code: string, out: Output, info: CellInfo = {}): Promise<ExecuteResult> {
    this.gen++; // caches of what the environment holds (class dispatch, laws.ts) start over
    const p = this.queue.then(async () => {
      this.running = true;
      this.stopAsked = false; // a Stop counts for the run it came during (and the cells that run with it)
      try {
        return await (info.cellId && this.base ? this.runCell(code, out, info) : this.run(code, out));
      } finally {
        this.running = false;
        this.stopAsked = false;
      }
    });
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
        try {
          t = this.readFile ? await this.readFile(`${name}.qi`) : undefined;
        } catch {
          t = undefined;
        }
        if (t !== undefined && !(await scan(t))) return false;
      }
      return true;
    };
    this.spec = (await scan(code)) ? this.typeInfo() : undefined;
    return !!this.spec;
  }
  /** kinds from types, and definitions that can be put where they are called: what spec mode uses, and what
   *  gpu.repeat and gpu.run need in a notebook too, to turn a step into GPU shaders (codegen.ts, gpuPlan) */
  typeInfo(): Spec {
    return {
      kind: e => {
        const t0 = exprTypes.get(e);
        if (!t0) return undefined;
        const t = prune(t0);
        if (t.t !== 'con') return undefined;
        if (t.name === 'Num') return 'num';
        if (t.name === 'Str' || t.name === 'Bool') return 'prim';
        if (t.name === 'Vec') {
          const a = prune(t.args[1]);
          return a.t === 'con' && a.name === 'Num' ? 'vec' : undefined;
        }
        return undefined;
      },
      arity: n => this.arities.get(n),
      inline: n => {
        const d = this.inlineAsts.get(n),
          at = this.definedAt.get(n);
        if (!d || at === undefined || !d.params.length || !d.params.every(p => p.k === 'pvar')) return undefined;
        const params = d.params.map(p => (p as { name: string }).name);
        const fv = freeVars(d.body, new Set(params));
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
  gpuInfo?: Spec;
  spec?: Spec;
  /** definitions compiled with an uncurried form, and how many parameters it takes (spec) */
  arities = new Map<string, number>();
  /** each definition's tree (inlining, spec), and when each name was last defined */
  inlineAsts = new Map<string, Extract<Item, { k: 'def' }>>();
  definedAt = new Map<string, number>();
  defCount = 0;
  /** changes each time code runs: caches of environment lookups compare it (laws.ts dispatcher) */
  gen = 0;

  async run(code: string, out: Output): Promise<ExecuteResult> {
    this.out = out;
    let first = code.split('\n', 1)[0].trim();
    const ts = /^%(types|units|values|notes|sourcemaps)\s+(on|off)$/.exec(first);
    if (ts) {
      // a setting, then the rest of the cell runs as usual
      if (ts[1] === 'types') this.showTypes = ts[2] === 'on';
      else if (ts[1] === 'sourcemaps') this.sourceMaps = ts[2] === 'on';
      else if (ts[1] === 'values') this.showValues = ts[2] === 'on';
      else if (ts[1] === 'notes') this.showNotes = ts[2] === 'on';
      else unitsMode.forced = ts[2] === 'on';
      // the setting's line stays as a blank line, so that the items keep their lines in the cell (the values beside
      // the lines, errors, proofs and source maps all count lines from the cell's top)
      code = code.includes('\n') ? '\n' + code.slice(code.indexOf('\n') + 1) : '';
      first = code.replace(/^\n+/, '').split('\n', 1)[0].trim();
      if (!code.trim()) return { status: 'ok' } as ExecuteResult;
    }
    this.runCode = code; // the source a source map shows (its lines are the items' lines)
    try {
      if (first.startsWith('%')) {
        // what follows a % line is the rest of the cell, with blank lines in place of the lines above it
        const lead = /^\n*/.exec(code)![0].length;
        const after = code.slice(lead);
        const rest = after.includes('\n') ? '\n'.repeat(lead + 1) + after.slice(after.indexOf('\n') + 1) : '';
        return await this.magic(first, rest, out);
      }
      const items: [Item, string, number, 0 | 1 | 2][] = [];
      const t0 = performance.now();
      for (const [line0, text] of splitItems(code)) {
        const marks = questionMarks(text); // xs := [1, 2, 3] ?   shows the type of this one definition; ?? its value too
        const src = marks ? withoutQuestion(text) : text;
        items.push([parseItem(src, line0), src, line0, marks]);
      }
      if (this.stats) this.stats.parseMs += performance.now() - t0;
      for (const [it, src, , marks] of items) {
        await this.breathe();
        if (this.stopAsked)
          return { status: 'error', ename: 'Interrupted', evalue: 'stopped before line ' + it.at.line, traceback: [] };
        // a recorded run: each top-level item is a place to stop (depth 0)
        if (this.recordingCell && this.recordingCell === this.current)
          (this.rt.st as Recorder).l(this.current, it.at.line, null);
        await this.item(it, out, marks > 0, src, marks === 2);
      }
      return { status: 'ok' };
    } catch (e) {
      return this.error(e, code);
    }
  }

  /** What the notebook's definitions and laws rest on (%trust): kept as they are checked, by name. */
  trust = new Map<string, Trust>();
  noteTrust(name: string, obligations: Obligation[], total: boolean | undefined): void {
    const cell = this.current ?? ''; // '' outside the cell graph (a script, a test)
    const checks = obligations.filter(o => !o.proved && !o.lifted);
    const proved = obligations.filter(o => o.proved).length;
    if (!checks.length && !proved && total === undefined) {
      this.trust.delete(name);
      return;
    }
    this.trust.set(name, {
      kind: 'def',
      cell,
      proved,
      checks: checks.map(o => ({ pred: o.pred, line: o.at.line })),
      ...(total !== undefined ? { total } : {})
    });
  }

  /** Stop (the kernel's interrupt): the run stops before its next item. Seen only when the run gives the thread a
   *  turn (breathe), so a long item holds it: the worker host then restarts its worker instead. */
  stopAsked = false;
  /** whether a cell is running now: a Stop between runs is not kept for the next one */
  running = false;
  interrupt(): void {
    if (this.running) this.stopAsked = true;
  }

  /** When was the page last given a turn (performance.now()) */
  private lastBreath = 0;
  /** Between items (and so between cells): when the run has held the thread for more than 50 ms, give the
   *  page a turn, so it can draw outputs and answer the user. A macrotask: MessageChannel, not setTimeout,
   *  which browsers clamp to 4 ms once nested. Costs nothing measurable at that rate. */
  async breathe(): Promise<void> {
    const now = performance.now();
    if (now - this.lastBreath < 50) return;
    if (this.lastBreath) await yieldTask();
    this.lastBreath = performance.now();
  }

  error(e: unknown, code: string): ExecuteResult {
    if (e instanceof QuiriError) {
      const lines = code.split('\n');
      const at = e.at;
      const excerpt =
        at && lines[at.line - 1] !== undefined
          ? `\n  ${String(at.line).padStart(3)} | ${lines[at.line - 1]}\n        ${' '.repeat(at.col - 1)}^`
          : '';
      const where = at ? ` (line ${at.line}, column ${at.col})` : '';
      return {
        status: 'error',
        ename: e.kind,
        evalue: e.message,
        traceback: [`${e.kind}${where}: ${e.message}${excerpt}`]
      };
    }
    const err = e as any;
    let msg = String(err?.message ?? err);
    if (/Maximum call stack|too much recursion/.test(msg))
      msg =
        'the computation went too deep: a recursion more than about 10000 calls deep, or a handler clause that resumes, not as its last step, more than about 1000 times. To collect results, keep them in the handler instead: handler (xs = []) | yield x -> resume () with xs = append xs [x]';
    return { status: 'error', ename: 'RuntimeError', evalue: msg, traceback: [`RuntimeError: ${msg}`] };
  }

  typeLine(name: string, t: Type): string {
    return `${name} : ${new Printer().scan(t).type(t)}\n`;
  }
  /** The type of a definition, with the facts inferred for it when it has no written signature. */
  defLine(name: string, t: Type): string {
    const inf0 = this.verifier.inferred.get(name);
    if (!inf0) return this.typeLine(name, t);
    // a result fact that only says what the body says (it == x * x) is left out of the line: the definition is right
    // there, and the prover keeps using the fact
    const r = inf0.result as (Expr & { op?: string; l?: Expr }) | undefined;
    const restates = r?.k === 'bin' && r.op === '==' && r.l?.k === 'var' && (r.l as { name: string }).name === 'it';
    const inf = restates ? { ...inf0, result: undefined } : inf0;
    if (!inf.result && inf.params.every(p => !p.pred)) return this.typeLine(name, t);
    const vars = (e: Expr, out: Set<string>) =>
      JSON.stringify(e, (_, v) => {
        if (v && v.k === 'var') out.add(v.name);
        return v;
      });
    // a parameter's own fact calls it 'it'; it needs its name in the type when another fact mentions it
    const used = new Set<string>();
    inf.params.forEach(p => {
      if (p.pred) {
        const s = new Set<string>();
        vars(p.pred, s);
        s.delete(p.name);
        s.forEach(n => used.add(n));
      }
    });
    if (inf.result) vars(inf.result, used);
    const params = inf.params.map(p => ({
      binder: used.has(p.name) ? p.name : undefined,
      pred: p.pred
        ? showExpr(substitute(p.pred, new Map([[p.name, { k: 'var', name: 'it', at: p.pred.at } as Expr]])))
        : undefined
    }));
    return `${name} : ${new Printer().scan(t).refined(t, params, inf.result ? showExpr(inf.result) : undefined)}\n`;
  }

  async item(it: Item, out: Output, ask = false, src = '', spy = false): Promise<void> {
    if (this.stats) this.stats.items++;
    const show = this.showTypes || ask;
    if (it.k === 'import') return this.importJs(it, show ? out : SILENT); // say what came in only when asked: import … ? or %types on
    if (it.k === 'use') return await this.importModule(it, show ? out : SILENT, ask);
    const t0 = performance.now();
    resolveModules(it, this.checker.moduleAliases);
    rowExpressions(it, name => {
      const b = this.checker.values.get(name);
      return b && b.kind === 'value' ? b.scheme.type : undefined;
    });
    const res = this.checker.item(it);
    if (it.k === 'def') this.defAsts.set(it.name, it); // the equations a proof may unfold
    const t1 = performance.now();
    // e ? inside the code: its type, now; e ??: its value too, when it runs (see spy below)
    const traceText = (e: { span: [number, number] }) =>
      src
        ? src
            .slice(e.span[0], e.span[1])
            .replace(/ \?\??(?= |\)|$)/g, '')
            .trim()
            .replace(/\s+/g, ' ')
        : 'here';
    const spies = new Map<string, { label: string; type: Type; hits: number }>();
    for (const { e, t } of this.checker.traces) {
      if (e.mode === 'type') out.log(this.typeLine(traceText(e), t), 'stdout');
      else spies.set(e.span.join(':'), { label: traceText(e), type: t, hits: 0 });
    }
    this.rt.spy = (id: string, v: unknown) => {
      // shows the first few values that pass (a spy in a function may run often)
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
      if (it.k === 'effect' && show)
        for (const op of it.ops) {
          // fail : Str -> <Fail> a   gravity : <World> Num
          const b = this.checker.values.get(op.name);
          out.log(
            op.ty.k === 'tfun' && b?.kind === 'value'
              ? this.typeLine(op.name, b.scheme.type)
              : `${op.name} : <${it.name}> ${showType(op.ty)}\n`,
            'stdout'
          );
        }
      return;
    }
    if (it.k === 'class') {
      for (const m of it.methods) {
        this.memo.changed(m.name);
        const b = this.checker.values.get(m.name);
        this.env[m.name] =
          b?.kind === 'value' && b.method ? this.dispatcher(it.name, m.name, b.method.dispatch) : undefined;
        if (show && b?.kind === 'value') out.log(this.typeLine(m.name, b.scheme.type), 'stdout');
      }
      return;
    }
    if (it.k === 'instance') return this.instance(it, res, out, show);
    if (it.k === 'sig') {
      this.verifier.sig(it.name, it.ty);
      return;
    }
    if (it.k === 'law') return this.law(it, res, out);
    if (it.k === 'proof') {
      // proofs.ts: each step checked; a proof that holds can be used by later ones
      const { checkProof } = await import('./proofs.js');
      const shown = checkProof(it, { defs: this.defAsts, proved: this.provedEqs });
      out.display({ 'text/html': shown.html, 'text/plain': shown.text });
      this.provedEqs.set(it.name, it);
      return;
    }
    const obligations = this.verifier.item(it); // may rewrite it to check unproved facts at run time
    this.proofs?.push(...obligations);
    if (src && (it.k === 'def' || it.k === 'bind'))
      this.noteTrust(it.name, obligations, it.k === 'def' ? this.verifier.total : undefined);
    // a contract made weaker (it asks more, or promises less): say so, with the cells that relied on the old one
    const changed = it.k === 'def' && out !== SILENT && this.current ? this.verifier.changed : undefined;
    const changes = changed
      ? (await import('./trust.js')).contractChange(this.verifier, changed.before, changed.now)
      : [];
    if (it.k === 'def' && changes.length) {
      const users = [...this.cells]
        .filter(([id, r]) => id !== this.current && r.uses.has(it.name))
        .map(([id]) => this.label(id));
      out.log(
        `note: the contract of '${it.name}' got weaker\n${changes.map(c => `  ${c}\n`).join('')}` +
          (users.length ? `  cells that use '${it.name}': ${users.join(', ')}\n` : ''),
        'stdout'
      );
    }
    st.checkMs += performance.now() - t1;
    // a definition that only computes, run again with the same code and inputs, keeps its value (memo.ts)
    const memoKey =
      it.k === 'def' && src && (it.params.length > 0 || res.pure) ? this.memo.key(src, freeNames([it])) : undefined;
    const keptMs =
      memoKey !== undefined && it.k === 'def' && it.name in this.env ? this.memo.kept(it.name, memoKey) : undefined;
    let value: unknown;
    const t2 = performance.now();
    if (keptMs !== undefined && it.k === 'def') {
      value = this.env[it.name];
      if (keptMs > this.keptNoteMs)
        out.log(
          `${it.name}: kept from the last run (it took ${(keptMs / 1000).toFixed(1)} s, and nothing it uses has changed)\n`,
          'stdout'
        );
    } else {
      const tg = performance.now();
      const g = genItem(it, this.genEnv())!;
      if (it.k === 'def') this.captureGen?.(it.name, g.body);
      if (it.k === 'def' || it.k === 'bind') {
        this.definedAt.set(it.name, ++this.defCount);
        if (it.k === 'def') this.inlineAsts.set(it.name, it);
        else this.inlineAsts.delete(it.name);
      }
      if (it.k === 'def' && /\.u=/.test(g.body) && g.body.includes(`${jsName(it.name)}$u=`))
        this.arities.set(it.name, it.params.length);
      else if (it.k === 'def' || it.k === 'bind') this.arities.delete(it.name);
      st.genMs += performance.now() - tg;
      st.jsBytes += g.body.length;
      let fnBody = 'const $ar=$rt.ar;' + g.body;
      if (this.sourceMaps && !this.captureGen)
        fnBody = (await import('./sourcemap.js')).withSourceMap(fnBody, this.sourceFile(), this.runCode);
      value = this.realm.fn(['$env', '$rt'], fnBody)(this.env, this.rt);
      if (it.k === 'def') {
        if (memoKey !== undefined) this.memo.computed(it.name, memoKey, performance.now() - t2);
        else this.memo.forget(it.name);
      }
      if (it.k === 'bind') this.memo.forget(it.name);
    }
    if (src && out !== SILENT) this.why.record(it, src); // the notebook's own names, not the prelude's
    // t := slider 0 9 3: a slider bound to the name (jupyter's bind renderer writes its number back into the cell)
    if (it.k === 'def' && out !== SILENT && this.current && !this.definedAt.has('slider')) {
      const b = sliderOf(it);
      if (b) out.display({ [BIND_MIME]: { name: it.name, ...b }, 'text/plain': `${it.name} = ${b.value}` });
    }
    if (it.k === 'bind') value = await value;
    for (const sp of spies.values())
      if (sp.hits > 3) out.log(`${sp.label}: ${sp.hits} values passed; the first 3 are shown\n`, 'stdout');
    // an expression whose type is a Promise (writeArrow ...) is waited for, and its result shown
    if (it.k === 'expr') {
      const t = prune(res.type!);
      if (t.t === 'con' && t.name === 'Promise') value = await value;
    }
    st.runMs += performance.now() - t2;
    const notes = this.proofs || !this.showNotes ? [] : obligations.filter(o => !o.proved && !o.lifted);
    const noteText =
      this.checker.warnings
        .splice(0)
        .map(w => `note: ${w.text}\n`)
        .join('') +
      notes
        .map(
          o =>
            `note: could not prove ${o.pred} (${o.what}, line ${o.at.line}); it is checked when the code runs${o.hint ? `\n  the signature could ask for it: ${o.hint}` : ''}${knownLine(o.known, '  ')}\n`
        )
        .join('');
    if (it.k === 'def' || it.k === 'bind') stageSizes(it.k === 'def' ? res.scheme!.type : res.type!, value);
    if (it.k === 'def') {
      this.env[it.name] = value;
      const refined = this.verifier.shown.get(it.name);
      const typeText = !show
        ? ''
        : refined
          ? `${it.name} : ${showType(refined)}\n`
          : this.defLine(it.name, res.scheme!.type);
      if (typeText + noteText) out.log(typeText + noteText, 'stdout');
      if (spy && typeof value !== 'function') {
        const b = this.rt.bundle(value, this.unitTree(res.scheme!.type));
        if (b) out.display(b);
      } // x := … ??  shows its value
      this.hint(it, src, value, res.scheme!.type);
    } else if (it.k === 'bind') {
      let t = prune(res.type!);
      let staged = false;
      if (t.t === 'var' || (t.t === 'con' && t.name === 'Js')) {
        t = typeOfValue(value);
        staged = true;
      }
      fixSkolems(t);
      this.checker.define(it.name, staged ? mono(t) : generalize(t));
      this.env[it.name] = value;
      this.verifier.bindData(it.name, value);
      if (show) out.log(this.typeLine(it.name, t), 'stdout');
      const missing = (value as any)?.$missing as Record<string, number> | undefined;
      if (missing && Object.keys(missing).length)
        out.log(
          `missing values: ${Object.entries(missing)
            .map(([k, n]) => `${k} ${n}`)
            .join(', ')} (numbers: NaN, text: "")\n`,
          'stdout'
        );
      if (spy) {
        const b = this.rt.bundle(value, this.unitTree(t));
        if (b) out.display(b);
      } // name <- readCsv "f" ??  shows what came in
      this.hint(it, src, value, t);
    } else {
      if (ask && res.type) out.log(this.typeLine(src.trim().replace(/\s+/g, ' '), res.type), 'stdout'); // safeDiv 1 4 ?
      if (noteText) out.log(noteText, 'stdout');
      const b = this.rt.bundle(value, res.type ? this.unitTree(res.type) : undefined);
      if (b) out.display(b);
    }
  }

  isPure(name: string): boolean {
    return laws.isPure(this, name);
  }

  instance(it: Extract<Item, { k: 'instance' }>, res: ItemResult, out: Output, show: boolean): Promise<void> {
    return laws.instance(this, it, res, out, show);
  }

  dispatcher(cls: string, name: string, k: number): unknown {
    return laws.dispatcher(this, cls, name, k);
  }

  headOf(v: unknown, method: string): string {
    return laws.headOf(this, v, method);
  }

  law(it: Extract<Item, { k: 'law' }>, res: ItemResult, out: Output): Promise<void> {
    return laws.law(this, it, res, out);
  }

  genEnv(): GenEnv {
    return {
      effOf: op => this.checker.opEffect.get(op),
      ctorArity: name => this.checker.ctors.get(name)?.arity,
      marks: this.sourceMaps && !this.captureGen,
      arity: name => this.arities.get(name),
      builtin: name => !this.definedAt.has(name) && !this.arities.has(name),
      valueOp: n => (this.checker.valueOps.has(n) ? this.checker.opEffect.get(n) : undefined),
      ...(this.traceSteps && !this.spec ? { steps: { cell: this.current ?? '' }, showExpr } : {}),
      spec: this.spec,
      gpu: this.spec ?? (this.gpuInfo ??= this.typeInfo()),
      specCopy: (n: string, h: string, cls: string[]) => this.specCopy(n, h, cls)
    };
  }

  /** copies of definitions made for one type of their class variable (a built program), by name@@type, with the
   *  definition count they were made at (a definition made again gets new copies) */
  private copies = new Map<string, number>();
  /** The environment name of a copy of definition `name` in which the methods of `classes` go straight to `head`'s
   *  instance: made when first asked for. undefined: not possible (not one of the program's own definitions). */
  specCopy(name: string, head: string, classes: string[]): string | undefined {
    const it = this.inlineAsts.get(name);
    const at = this.definedAt.get(name);
    if (!it || at === undefined) return undefined;
    const key = `${name}@@${head}`;
    // made again after any definition (an instance defined again is then seen)
    if (this.copies.get(key) === this.defCount && key in this.env) return key;
    this.copies.set(key, this.defCount);
    void at;
    const g = genItem(it, { ...this.genEnv(), instFor: { head, classes } })!;
    if (/\.u=/.test(g.body) && g.body.includes(`${jsName(it.name)}$u=`)) this.arities.set(key, it.params.length);
    this.env[key] = this.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + g.body)(this.env, this.rt);
    return key;
  }

  runtimeValue(it: Item, name: string): unknown {
    if (it.k === 'effect') return this.rt.op(it.name, name);
    const c = this.checker.ctors.get(name)!;
    const tag = c.tag ?? name;
    if (c.arity === 0) return { $: tag };
    const ps = Array.from({ length: c.arity }, (_, i) => `a${i}`);
    return this.realm.fn(
      [],
      `return ${ps.map(p => `${p}=>`).join('')}({$:${JSON.stringify(tag)},${ps.map((p, i) => `_${i}:${p}`).join(',')}})`
    )();
  }

  /** quiri packages added to this session (packages.ts), by npm name */
  quiriPackages = new Map<string, import('./packages.js').PackageInfo>();
  /** whether the notebook's quiri.json has been read */
  projectRead = false;
  /** where quiri packages are fetched from when not in node_modules (packages.ts NPM_CDN) */
  npmCdn = 'https://cdn.jsdelivr.net/npm/';
  /** names given by 'import m (...)': library functions, not the notebook's own */
  importedNames = new Set<string>();
  /** where loaded libraries keep their definitions, helpers included: the core's names, then theirs */
  libScope: Record<string, unknown> = {};
  /** each loaded library's exported definitions, by module.name (signature, arity, tree) */
  librarySigs = new Map<string, import('./library.js').LibraryItem>();
  /** the libraries loaded into libScope so far */
  loadedLibraries = new Set<string>();

  /** The module's library, if it has one: loaded into libScope once (after the ones it needs), and its exported
   *  names put under module.name with their types. Every import does the second part: an earlier state that a
   *  cell starts from may not have them. */
  async loadLibraries(module: string): Promise<void> {
    const entry = LIBRARY_INDEX.find(l => l.module === module);
    if (!entry) return;
    for (const d of entry.after ?? []) await this.loadLibraries(d);
    if (!this.loadedLibraries.has(module)) {
      const { LIBRARY } = await LIBRARY_FILES[module]();
      (await importsLib()).loadLibraryInto(this, LIBRARY, this.libScope);
      this.loadedLibraries.add(module);
    }
    (await importsLib()).exposeLibrary(this, module, entry.names);
    this.libCache = undefined; // its names are in scope now: help and %find list them
  }

  /** %sourcemaps on (or quiri build --sourcemap): each definition's JavaScript carries a source map to its cell,
   *  so the browser's debugger shows quiri code (sourcemap.ts, loaded only then) */
  sourceMaps = false;
  /** while a debugger is attached: code is compiled so that a run can be recorded (codegen GenEnv.steps) */
  traceSteps = false;
  /** Turn recording code on or off, and compile again the notebook's functions defined so far, so that a debugger
   *  attached after they ran can still step into them. Functions only: compiling them again runs nothing. */
  setTracing(on: boolean): void {
    if (this.traceSteps === on) return;
    this.traceSteps = on;
    const was = this.current;
    try {
      for (const [name, it] of this.inlineAsts) {
        if (!(it.params.length > 0 || it.body.k === 'lam') || !(name in this.env)) continue;
        const cell = this.definingCell(name);
        if (!cell) continue; // a library's
        this.current = cell;
        try {
          const g = genItem(it, this.genEnv())!;
          const fn = this.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + g.body)(this.env, this.rt);
          this.env[name] = fn;
          // later cells start from the cells' records (cells.ts stateFor): the function changes there too
          const d = this.cells.get(cell)?.delta.find(([k, key]) => k === 'env' && key === name);
          if (d) d[2] = fn;
        } catch {
          // a function that no longer compiles keeps its code: it is compiled again when its cell runs
        }
      }
    } finally {
      this.current = was;
    }
  }
  /** the last recorded run (startRecording): its cell and events, and whether the cap stopped the recording */
  lastRecording: { cellId: string; events: StepEvent[]; full: boolean } | undefined;
  /** record the next run of this cell: each function entered and each line reached (codegen steps) */
  startRecording(cellId: string): void {
    const st = this.rt.st as Recorder;
    st.ev = [];
    st.depth = 0;
    st.full = false;
    st.on = true;
    this.recordingCell = cellId;
  }
  recordingCell: string | undefined;
  stopRecording(): void {
    const st = this.rt.st as Recorder;
    if (!st.on) return;
    st.on = false;
    this.lastRecording = { cellId: this.recordingCell ?? '', events: st.ev, full: st.full };
    st.ev = [];
    this.recordingCell = undefined;
  }
  /** the code being run: what the source map shows */
  runCode = '';
  /** the name a cell's code has in the browser's debugger */
  sourceFile(): string {
    return `quiri/${this.sourceName ?? (this.current ? `cell-${this.current.slice(0, 8)}.qi` : 'code.qi')}`;
  }
  /** the file name a source map gives the code (a built app: main.qi); otherwise the cell's */
  sourceName?: string;

  /** the module runtimes loaded so far (RUNTIME_FILES) */
  loadedRuntimes = new Set<string>();
  /** built-ins defined only once their runtime is in: name -> JavaScript (READS_LATER_RUNTIME) */
  laterBuiltins = new Map<string, string>();

  /** Load the runtimes a module needs (once each), and define its built-ins that read them as they are defined.
   *  Called by every import of the module: an earlier state that a cell starts from may not have them. */
  async loadRuntimes(module: string): Promise<void> {
    for (const r of MODULE_RUNTIMES[module] ?? []) {
      if (this.loadedRuntimes.has(r)) continue;
      const { TEXT } = await RUNTIME_FILES[r]();
      const made = this.realm.fn([], `return ${TEXT}`)()(this.rt);
      // grids, bayes, ui and tables return their part of $rt; gpu and space attach theirs themselves
      if (r === 'grids') this.rt.g = made;
      else if (r === 'bayes') this.rt.b = made;
      else if (r === 'ui') this.rt.ui = made;
      else if (r === 'tables') this.rt.t = made;
      else if (r === 'cebra') this.rt.cebra = made;
      else if (r === 'maths') this.rt.m = made;
      this.loadedRuntimes.add(r);
    }
    for (const [n, js] of this.laterBuiltins) {
      const key = n.includes('.') ? n : qualified(module, n);
      if (!(MODULES[module]?.names.includes(n) || n.startsWith(module + '.')) || key in this.env) continue;
      this.env[key] = this.realm.fn(['$rt'], `return ${js}`)(this.rt);
    }
  }
  async importModule(it: Extract<Item, { k: 'use' }>, out: Output, asked = false): Promise<void> {
    return (await importsLib()).importModule(this, it, out, asked);
  }

  /** import physics: no library module has that name, so it is the file physics.qi next to the program.
   *  Its definitions run once, here, and are kept under physics.name like a library module's. */
  /** file modules being loaded right now (a file that imports itself stops there) */
  moduleFiles = new Set<string>();
  /** definitions (for proofs to unfold) and proved equations, by name */
  defAsts = new Map<string, Extract<Item, { k: 'def' }>>();
  provedEqs = new Map<string, Extract<Item, { k: 'proof' }>>();

  /** set while compiling a library: receives each definition's generated JavaScript */
  captureGen?: (name: string, body: string) => void;

  async compileLibrary(
    module: string,
    about: string,
    src: string,
    primitives: Record<string, Primitive> = {}
  ): Promise<CompiledLibrary> {
    return (await importsLib()).compileLibrary(this, module, about, src, primitives);
  }

  async loadLibrary(lib: CompiledLibrary): Promise<void> {
    return (await importsLib()).loadLibrary(this, lib);
  }

  async importJs(it: Extract<Item, { k: 'import' }>, out: Output): Promise<void> {
    return (await importsLib()).importJs(this, it, out);
  }

  magic(magicLine: string, rest: string, out: Output): Promise<ExecuteResult> {
    return magics.magic(this, magicLine, rest, out);
  }

  complete(before: string, full = before): { start: number; matches: string[]; details?: Record<string, string> } {
    return assist.complete(this, before, full);
  }

  // ---------------------------------------------------------------- finding library functions
  libCache?: { name: string; module?: string }[];
  helpFor(what: string): string {
    return assist.helpFor(this, what);
  }
  findByType(text: string): string {
    return assist.findByType(this, text);
  }

  inspectAt(code: string, cursor: number): string | undefined {
    return assist.inspectAt(this, code, cursor);
  }

  /** How a value was computed, one level of the tree at a time (derive.ts, loaded when first asked) */
  async derivation(q: import('./derive.js').DerivationQuery) {
    return (await import('./derive.js')).derivation(this, q);
  }
  whySteps(name: string): string[] {
    return assist.whySteps(this, name);
  }

  diagnose(
    code: string
  ): { line: number; col: number; endLine: number; endCol: number; message: string; severity: 'error' | 'warning' }[] {
    return assist.diagnose(this, code);
  }

  evaluateInline(exprs: string[]): ({ text: string } | { error: string })[] {
    return assist.evaluateInline(this, exprs);
  }

  hint(it: Item, src: string, value: unknown, t: Type): void {
    return assist.hint(this, it, src, value, t);
  }
  unitTree(t: Type, depth = 0): unknown {
    return assist.unitTree(this, t, depth);
  }

  lineValues(cellIds: string[]): Record<string, LineValue[]> {
    return assist.lineValues(this, cellIds);
  }

  cellCode(id: string): string | undefined {
    return assist.cellCode(this, id);
  }

  definingCell(name: string): string | undefined {
    return assist.definingCell(this, name);
  }

  inspect(name: string): string | undefined {
    return assist.inspect(this, name);
  }
}

// values may come from another realm (the page's code runs in one)

export const PRELUDE_NAMES = new Set(
  cellItems(PRELUDE).flatMap(it => (it.k === 'def' || it.k === 'bind' ? [it.name] : []))
);

export const SILENT: Output = { log: () => undefined, display: () => undefined };

export function recordLabels(t: Type): string[] {
  t = prune(t);
  if (t.t === 'con' && t.name === 'List' && t.args[0]) return recordLabels(t.args[0]);
  if (t.t !== 'rec') return [];
  const out: string[] = [];
  let r = prune(t.row);
  while (r.t === 'ext') {
    out.push(r.label);
    r = prune(r.rest);
  }
  return out;
}

/** Staged sizes: once a top-level value exists, its unknown sizes (?1) are known numbers. */
function stageSizes(t: Type, v: any): void {
  t = prune(t);
  const learn = learnSize;
  if (t.t === 'con' && t.name === 'Vec' && Array.isArray(v)) learn(t.args[0], v.length);
  else if (t.t === 'con' && t.name === 'Matrix' && v?.$mat) {
    learn(t.args[0], v.rows);
    learn(t.args[1], v.cols);
  } else if (t.t === 'rec' && v && typeof v === 'object')
    for (const [l, ft] of rowParts(t.row).fields) stageSizes(ft, v[l]);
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
  if (v && typeof v === 'object' && (v as any).$grid) {
    // a grid: its dimensions, coordinate types and units
    const g = v as { dims: string[]; coords: Record<string, unknown[]>; stored?: unknown; units?: string };
    let row: Type = { t: 'empty' };
    for (const d of [...g.dims].reverse())
      row = { t: 'ext', label: d, type: g.coords[d].length ? typeOfValue(g.coords[d][0]) : NUM, rest: row };
    // units from the file: CF names (degK, m s-1), or quiri's own (what writeZarr writes)
    const unitType = (u: string) => {
      try {
        return new Checker().schemeOf(parseType(`Num<${u}>`)).type;
      } catch {
        return undefined;
      }
    };
    const elem = (g.units && unitType(CF_UNITS[g.units] ?? g.units)) || NUM;
    return con('Grid', { t: 'rec', row }, elem, con(g.stored ? 'Stored' : 'Loaded'));
  }
  if (isPlainObject(v)) {
    let row: Type = { t: 'empty' };
    for (const [k, x] of Object.entries(v as object).reverse())
      row = { t: 'ext', label: k, type: typeOfValue(x), rest: row };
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
