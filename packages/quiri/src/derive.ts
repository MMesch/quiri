// How a value was computed, as a tree that a front end opens one level at a time: the answer to a long press on a
// value ("how was this computed?"). Loaded only when asked for (session.derivation).
//
// A value's node opens into the steps of its definition, with the value each step had, and the notebook's values it
// used. A step that calls a function of the notebook opens into that function's own steps, worked out again with
// the same arguments. quiri code is pure, so working a definition out again gives exactly the value it had; code that
// reads files or draws random numbers (<-, or an effect in a function's type) is shown as it is, not run again.
//
//   fast = 10                       = speed ball * 2
//     speed ball = 5                (opens: inside speed)
//       p.vel = [3, 4]
//       norm p.vel = 5
//     ball = { name = "ball", … }   = { name = "ball", mass = 0.45, vel = vec [3, 4] }
//
// Node ids: v:<name> a notebook value; s:<n> a step worked out earlier; c:<n> the inside of a call.
import { genItem } from './codegen.js';
import { bodyText } from './why.js';
import { showExpr } from './verify.js';
import { Printer, prune } from './types.js';
import { rowExpressions } from './rows.js';
import { resolveModules } from './modules.js';
import { lex, parseItem, type Expr, type Item } from './syntax.js';
import type { Session } from './session.js';

export interface DerivationNode {
  id: string;
  /** what this node is: a name, or the text of a step */
  label: string;
  /** its value, shortened */
  value: string;
  /** value: a notebook value; function; input: read from outside (<-); step: part of a computation; call: the inside
   *  of a function call; note: a remark */
  kind: 'value' | 'function' | 'input' | 'step' | 'call' | 'note';
  /** the code that made it (a definition's right-hand side) */
  code?: string;
  expandable: boolean;
  /** where it is: the cell and its line (from 1) */
  source?: { cellId: string; line: number };
}
export interface DerivationQuery {
  name?: string;
  cellId?: string;
  line?: number;
  column?: number;
  node?: string;
}

interface Step {
  e: Expr;
  id: number;
  children: Step[];
  /** a call of a notebook function with all its arguments: the function and its arguments' step ids */
  call?: { fn: string; args: number[] };
  /** the value of a local (s = … in a block, let s = … in): shown as s = value, with its code */
  local?: string;
}
interface Worked {
  steps: Step[];
  values: Map<number, unknown>;
}
type Entry = { worked: Worked; step: Step } | { fn: string; args: unknown[] };

const MAX_STEPS = 60;
type Cache = { entries: Map<string, Entry>; next: number; shown: Map<string, DerivationNode> };
const caches = new WeakMap<Session, Cache>();

export async function derivation(
  ses: Session,
  q: DerivationQuery
): Promise<{ root?: DerivationNode; nodes: DerivationNode[] }> {
  let cache = caches.get(ses);
  if (!cache) caches.set(ses, (cache = { entries: new Map(), next: 0, shown: new Map() }));
  const D = new Deriver(ses, cache);
  const keep = (r: { root?: DerivationNode; nodes: DerivationNode[] }) => {
    for (const n of r.root ? [r.root, ...r.nodes] : r.nodes) cache!.shown.set(n.id, n);
    return r;
  };
  // a node opened: its children, and the node itself as root (clients may expect one with every answer)
  if (q.node) {
    const root = cache.shown.get(q.node) ?? (q.node.startsWith('v:') ? D.valueNode(q.node.slice(2)) : undefined);
    return keep({ ...(root ? { root } : {}), nodes: D.children(q.node) });
  }
  const name = q.name ?? D.nameAt(q.cellId, q.line, q.column);
  if (!name || !ses.why.has(name)) return { nodes: [] };
  // a new question: the steps worked out for earlier ones are not needed any more
  cache.entries.clear();
  cache.shown.clear();
  return keep({ root: D.valueNode(name), nodes: D.children('v:' + name) });
}

class Deriver {
  constructor(
    private ses: Session,
    private cache: Cache
  ) {}

  private show(v: unknown): string {
    if (typeof v === 'function') return 'a function';
    let s: string;
    try {
      s = this.ses.rt.show(v, 1);
    } catch {
      s = String(v);
    }
    s = s.replace(/\s+/g, ' ');
    const more = Array.isArray(v) && v.length > 3 ? `  (${v.length} values)` : '';
    return (s.length > 80 ? s.slice(0, 79) + '…' : s) + more;
  }
  private short(s: string, n = 90): string {
    const one = s.replace(/\s+/g, ' ').trim();
    return one.length > n ? one.slice(0, n - 1) + '…' : one;
  }

  /** The name at a position of a cell (a long press on it), or the name the line defines. */
  nameAt(cellId?: string, line?: number, column?: number): string | undefined {
    const rec = cellId ? this.ses.cells.get(cellId) : undefined;
    if (!rec || !line) return undefined;
    const text = rec.code.split('\n')[line - 1] ?? '';
    if (column !== undefined) {
      const t = lex(text, 0, { tolerant: true }).find(
        x => x.k === 'id' && x.at.col <= column && column <= x.at.col + x.v.length
      );
      if (t && this.ses.why.has(t.v)) return t.v;
    }
    const m = /^([a-z_][A-Za-z0-9_']*)\b[^=\n]*((?<![<>!])=(?!=)|<-)/.exec(text);
    return m && this.ses.why.has(m[1]) ? m[1] : undefined;
  }

  /** Where a name is defined: the last cell (in page order) that defines it, and the line. */
  private where(name: string): { cellId: string; line: number } | undefined {
    let found: { cellId: string; line: number } | undefined;
    for (const [cellId, rec] of this.ses.cells)
      if (rec.defines.has(name)) {
        const lines = rec.code.split('\n');
        const re = new RegExp(`^${name.replace(/[$']/g, '\\$&')}\\b[^=\\n]*((?<![<>!])=(?!=)|<-)`);
        const i = lines.findIndex(l => re.test(l));
        found = { cellId, line: i >= 0 ? i + 1 : 1 };
      }
    return found;
  }

  /** a function's parameter names as written (a pattern shows as its text) */
  private params(name: string): string[] {
    try {
      const it = parseItem(this.ses.why.origin(name)!.src) as Item;
      return it.k === 'def' ? it.params.map(p => (p.k === 'pvar' ? p.name : 'argument')) : [];
    } catch {
      return [];
    }
  }
  private isFunction(name: string): boolean {
    return (this.ses.why.origin(name)?.params ?? 0) > 0;
  }
  /** a function whose type allows effects (IO, random numbers): not run again */
  private effectful(name: string): boolean {
    const b = this.ses.checker.values.get(name);
    if (!b || b.kind !== 'value') return true;
    const t = prune(b.scheme.type);
    return /<(?!e>)[^>]*[A-Z]/.test(new Printer().scan(t).type(t));
  }

  valueNode(name: string): DerivationNode {
    const o = this.ses.why.origin(name)!;
    const v = this.ses.env[name];
    const code = this.short(bodyText(o.src));
    const kind = o.kind === 'bind' ? 'input' : o.params > 0 ? 'function' : 'value';
    return {
      id: 'v:' + name,
      label: name,
      value: kind === 'function' ? 'a function' : this.show(v),
      kind,
      code: (o.kind === 'bind' ? '<- ' : '= ') + code,
      // a value opens into its steps and what it used; a function shows its code (its insides open from a call);
      // what was read in from outside is where the story starts
      expandable: kind === 'value' && (o.uses.some(u => this.ses.why.has(u)) || o.params === 0),
      source: this.where(name)
    };
  }

  children(id: string): DerivationNode[] {
    if (id.startsWith('v:')) return this.valueChildren(id.slice(2));
    const e = this.cache.entries.get(id);
    if (!e) return [];
    if ('fn' in e) return this.callChildren(e.fn, e.args);
    const out = this.shown(e.worked, e.step.children).map(s => this.stepNode(e.worked, s));
    if (e.step.call && !this.effectful(e.step.call.fn) && e.step.call.args.every(a => e.worked.values.has(a))) {
      const args = e.step.call.args.map(a => e.worked.values.get(a));
      // nothing else to show (twice a): the call opens straight onto its inside
      if (!out.length) return this.callChildren(e.step.call.fn, args);
      const key = 'c:' + this.cache.next++;
      this.cache.entries.set(key, { fn: e.step.call.fn, args });
      out.push({
        id: key,
        label: `inside ${e.step.call.fn}`,
        value: this.show(e.worked.values.get(e.step.id)),
        kind: 'call',
        expandable: true,
        source: this.where(e.step.call.fn)
      });
    }
    return out;
  }

  /** the steps to show: one that never got a value (the compiler fused it into a loop, as range in a pipeline) is
   *  left out, and its inner steps take its place */
  private shown(worked: Worked, steps: Step[]): Step[] {
    return steps.flatMap(s => (worked.values.has(s.id) ? [s] : this.shown(worked, s.children)));
  }

  private stepNode(worked: Worked, s: Step): DerivationNode {
    const key = 's:' + this.cache.next++;
    this.cache.entries.set(key, { worked, step: s });
    return {
      id: key,
      label: s.local ?? this.short(showExpr(s.e), 70),
      value: worked.values.has(s.id) ? this.show(worked.values.get(s.id)) : '(not reached)',
      ...(s.local ? { code: '= ' + this.short(showExpr(s.e), 70) } : {}),
      // a call of a notebook function: a tap goes to the function
      ...(s.call ? { source: this.where(s.call.fn) } : {}),
      kind: 'step',
      expandable: this.shown(worked, s.children).length > 0 || !!s.call
    };
  }

  private valueChildren(name: string): DerivationNode[] {
    const o = this.ses.why.origin(name);
    if (!o) return [];
    const out: DerivationNode[] = [];
    if (o.kind === 'def' && o.params === 0) {
      const worked = this.work(name, undefined);
      if (worked && 'note' in worked)
        out.push({ id: 'n:' + name, label: worked.note, value: '', kind: 'note', expandable: false });
      else if (worked) out.push(...this.shown(worked, worked.steps).map(s => this.stepNode(worked, s)));
    }
    for (const u of o.uses) if (this.ses.why.has(u)) out.push(this.valueNode(u));
    return out;
  }

  private callChildren(fn: string, args: unknown[]): DerivationNode[] {
    const worked = this.work(fn, args);
    const out: DerivationNode[] = [];
    // what it was called with, by parameter name
    const params = this.params(fn);
    args.forEach((a, i) =>
      out.push({
        id: `a:${fn}:${i}`,
        label: params[i] ?? `argument ${i + 1}`,
        value: this.show(a),
        kind: 'step',
        expandable: false
      })
    );
    if (worked && 'note' in worked)
      out.push({ id: 'n:' + fn, label: worked.note, value: '', kind: 'note', expandable: false });
    else if (worked) out.push(...this.shown(worked, worked.steps).map(s => this.stepNode(worked, s)));
    const o = this.ses.why.origin(fn);
    for (const u of o?.uses ?? []) if (this.ses.why.has(u) && !this.isFunction(u)) out.push(this.valueNode(u));
    return out;
  }

  /** Work a definition out again with its steps traced: a value (args undefined), or a function called with args. */
  private work(name: string, args: unknown[] | undefined): Worked | { note: string } | undefined {
    const ses = this.ses,
      o = ses.why.origin(name);
    if (!o || o.kind !== 'def') return undefined;
    let ms = 0;
    try {
      ms = (ses.memo as unknown as { keys?: Map<string, { ms: number }> }).keys?.get(name)?.ms ?? 0;
    } catch {
      /* no timing */
    }
    if (ms > 3000) return { note: `its steps are not shown: computing it took ${(ms / 1000).toFixed(1)} s` };
    const snap = ses.capture();
    try {
      const it = parseItem(o.src) as Item;
      if (it.k !== 'def') return undefined;
      resolveModules(it, ses.checker.moduleAliases);
      rowExpressions(it, n => {
        const b = ses.checker.values.get(n);
        return b && b.kind === 'value' ? b.scheme.type : undefined;
      });
      const res = ses.checker.item(it);
      if (args === undefined && !res.pure)
        return { note: 'it reads from outside the notebook, so it is not worked out again' };
      const { steps, ids } = this.steps(it.body, new Set(it.params.flatMap(p => (p.k === 'pvar' ? [p.name] : []))));
      const values = new Map<number, unknown>();
      ses.rt.tr = (i: number, v: unknown) => {
        if (!values.has(i)) values.set(i, v);
        return v;
      };
      // the traced copy gets another name, so a function that calls itself calls the notebook's own (untraced)
      // definition: only the outermost call's steps are recorded (its inner calls open on their own)
      if (args) (it as { name: string }).name = '$derived';
      const g = genItem(it, { ...ses.genEnv(), trace: ids })!;
      // the code returns the value, or for a function the traced function itself
      const made = ses.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;const $tr=$rt.tr;' + g.body)(ses.env, ses.rt);
      if (args) {
        let f = made as unknown;
        for (const a of args) f = (f as (x: unknown) => unknown)(a);
      }
      return { steps, values };
    } catch (e) {
      if ((globalThis as { quiriDeriveDebug?: boolean }).quiriDeriveDebug) console.error(e);
      return undefined;
    } finally {
      ses.restore(snap);
    }
  }

  /** The steps of a body worth showing (as %why: operations, calls, conditions, fields; not the insides of functions
   *  passed along, which run many times), nested as in the code. The arguments of a call of a notebook function are
   *  kept too, plain names included, so the call can be opened with them. */
  private steps(body: Expr, locals: Set<string>): { steps: Step[]; ids: Map<Expr, number> } {
    const ids = new Map<Expr, number>();
    const top: Step[] = [];
    const add = (e: Expr, into: Step[], extra?: Partial<Step>): Step => {
      const s: Step = { e, id: ids.size, children: [], ...extra };
      ids.set(e, s.id);
      into.push(s);
      return s;
    };
    const notebookFn = (name: string) => !locals.has(name) && this.ses.why.has(name) && this.isFunction(name);
    const go = (e: any, into: Step[], isTop: boolean): void => {
      if (!e || typeof e !== 'object' || ids.size > MAX_STEPS) return;
      switch (e.k) {
        case 'lam':
        case 'handler':
          return;
        case 'let': {
          // a local (s = v in a block): its value is a step named s
          if (e.pat?.k === 'pvar' && e.value?.k !== 'lam') {
            locals.add(e.pat.name);
            go(e.value, into, true);
            const last = into[into.length - 1];
            if (last && last.e === e.value) last.local = e.pat.name;
            else add(e.value, into, { local: e.pat.name });
          } else go(e.value, into, true);
          go(e.body, into, true);
          return;
        }
        case 'app': {
          let f = e;
          const args: Expr[] = [];
          while (f.k === 'app') {
            args.unshift(f.arg);
            f = f.fn;
          }
          const fn = f.k === 'var' && notebookFn(f.name) ? (f.name as string) : undefined;
          const full = fn !== undefined && args.length >= (this.ses.why.origin(fn)?.params ?? 0);
          const here = isTop ? add(e, into) : undefined;
          const inner = here ? here.children : into;
          if (f.k !== 'var' && f.k !== 'con' && f.k !== 'field') go(f, inner, true);
          if (full && here) {
            const argIds: number[] = [];
            for (const a of args) {
              const before = ids.size;
              go(a, inner, true);
              // a plain argument (a name, a number) is not a step of its own: keep its value anyway, quietly
              if (ids.get(a) === undefined) ids.set(a, ids.size);
              argIds.push(ids.get(a)!);
              void before;
            }
            here.call = { fn: fn!, args: argIds };
          } else for (const a of args) go(a, inner, true);
          return;
        }
        case 'bin':
        case 'neg':
        case 'if':
        case 'match':
        case 'field': {
          // a field of a notebook value is plain to see on that value's node; a field of a parameter or local is a step
          const here =
            isTop && !(e.k === 'field' && e.obj?.k === 'var' && !locals.has(e.obj.name) && this.ses.why.has(e.obj.name))
              ? add(e, into)
              : undefined;
          const inner = here ? here.children : into;
          for (const [k, v] of Object.entries(e))
            if (k !== 'at' && v && typeof v === 'object') {
              if (Array.isArray(v)) v.forEach(x => go(x, inner, true));
              else go(v, inner, true);
            }
          return;
        }
      }
      for (const [k, v] of Object.entries(e))
        if (k !== 'at' && v && typeof v === 'object') {
          if (Array.isArray(v)) v.forEach(x => go(x, into, true));
          else go(v, into, true);
        }
    };
    // the whole body is the definition's value, shown on its node already; but when it is a call of a notebook
    // function (f10 = fib 10), it is a step, so the call can be opened
    let head: any = body;
    while (head.k === 'app') head = head.fn;
    go(body, top, head.k === 'var' && notebookFn(head.name));
    return { steps: top, ids };
  }
}
