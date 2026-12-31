// Reactivity: which cells a change reaches, and the state each cell sees.
// These are Session methods kept in their own file; the session delegates to the ones others call.
import { definedNames, namesUsed } from './names.js';
import type { Session } from './session.js';

const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

export type Snapshot = Record<string, Map<unknown, unknown>>;

export type Delta = [store: string, key: unknown, value: unknown, deleted: boolean][];

// ---------------------------------------------------------------- reactivity
/** The session's tables: everything a cell can define. */
export function stores(ses: Session): Snapshot {
  const c = ses.checker as any,
    v = ses.verifier as any;
  return {
    values: c.values,
    types: c.types,
    ctors: c.ctors,
    typeNames: c.typeNames,
    privateTypes: c.privateTypes,
    effects: c.effects,
    opEffect: c.opEffect,
    valueOps: c.valueOps,
    classes: c.classes,
    instances: c.instances,
    opTypes: c.opTypes,
    aliases: c.moduleAliases,
    csigs: c.sigs,
    vsigs: v.sigs,
    vshown: v.shown,
    vpending: v.pending,
    vpendingShown: v.pendingShown,
    vinline: v.inline,
    vglobals: v.globals,
    vvalueOps: v.valueOps
  };
}

export function capture(ses: Session): Snapshot {
  const out: Snapshot = {};
  for (const [k, m] of Object.entries(stores(ses))) out[k] = new Map(m);
  out.env = new Map(Object.entries(ses.env));
  out.pure = new Map([...ses.pureModules].map(n => [n, true]));
  return out;
}

export function restore(ses: Session, s: Snapshot): void {
  for (const [k, m] of Object.entries(stores(ses))) {
    m.clear();
    for (const [a, b] of s[k]) m.set(a, b);
  }
  for (const k of Object.keys(ses.env)) delete ses.env[k];
  for (const [a, b] of s.env) ses.env[a as string] = b;
  ses.pureModules.clear();
  for (const a of s.pure.keys()) ses.pureModules.add(a as string);
}

export function diff(ses: Session, before: Snapshot): Delta {
  const now = capture(ses),
    d: Delta = [];
  for (const k of Object.keys(now)) {
    for (const [key, v] of now[k]) if (before[k].get(key) !== v || !before[k].has(key)) d.push([k, key, v, false]);
    for (const key of before[k].keys()) if (!now[k].has(key)) d.push([k, key, undefined, true]);
  }
  return d;
}

/** Cells on the page above this one, in order (cells not yet placed count as below everything). */
export function above(ses: Session, id: string): string[] {
  // the page's order unknown (the order is just the order cells ran in): every other cell is 'above'
  if (!ses.pageKnown) return ses.order.filter(c => c !== id && ses.cells.has(c));
  const i = ses.order.indexOf(id);
  return (i < 0 ? ses.order : ses.order.slice(0, i)).filter(c => ses.cells.has(c));
}

export function below(ses: Session, id: string): string[] {
  if (!ses.pageKnown) return ses.order.filter(c => c !== id && ses.cells.has(c)); // the page's order unknown
  const i = ses.order.indexOf(id);
  return i < 0 ? [] : ses.order.slice(i + 1).filter(c => ses.cells.has(c));
}

/** The state a cell sees: the prelude, then what each cell above it defined, top to bottom. */
export function stateFor(ses: Session, id: string): Snapshot {
  const s: Snapshot = {};
  for (const [k, m] of Object.entries(ses.base!)) s[k] = new Map(m);
  for (const c of above(ses, id))
    for (const [k, key, v, del] of ses.cells.get(c)!.delta) {
      if (del) s[k].delete(key);
      else s[k].set(key, v);
    }
  return s;
}

export function label(ses: Session, id: string): string {
  const n = ses.cells.get(id)?.count;
  const i = ses.order.indexOf(id);
  return n ? `cell [${n}]` : i >= 0 ? `the ${ordinal(i + 1)} code cell` : 'another cell';
}

export function laterHint(ses: Session, name: string): string | undefined {
  if (!ses.current || !ses.pageKnown) return undefined; // without the page's order, no cell is known to be lower
  const i = ses.order.indexOf(ses.current);
  for (const c of [...ses.order.slice(0, Math.max(i, 0))].reverse()) {
    // the nearest cell above that defines it
    const r = ses.cells.get(c);
    if (r?.ok && r.defines.has(name)) break;
    if (definesOf(ses, c).has(name)) {
      const where = `${label(ses, c)} above`;
      return r
        ? ` (it is defined in ${where}, which failed: fix that cell first)`
        : ` (it is defined in ${where}, which has not run yet)`;
    }
  }
  const c = below(ses, ses.current).find(c => ses.cells.get(c)!.defines.has(name));
  return c
    ? ` (it is defined further down, in ${label(ses, c)}: names follow the page from top to bottom, so move that cell above this one)`
    : undefined;
}

/** What a cell defines: from its last run, or, for a cell that has not run, from its source. */
export function definesOf(ses: Session, id: string): Set<string> {
  const r = ses.cells.get(id),
    src = ses.sources.get(id);
  if (r && (src === undefined || src === r.code)) return r.ok ? r.defines : definedNames(r.code);
  return src === undefined ? new Set() : definedNames(src);
}

/** Does a cell need to run before the cells that use it? It has not run, was edited since, or is out of date.
 *  (A cell that failed with this same code is left alone: running it again would not help.) */
export function needsRun(ses: Session, id: string): boolean {
  const r = ses.cells.get(id),
    src = ses.sources.get(id);
  return !r || (src !== undefined && src !== r.code) || ses.outOfDate.has(id) || ses.pending.has(id);
}

/** The cells above that this cell needs and that have to run first, in page order: a cell runs first if it
 *  has not run, was edited or is out of date, or if a cell it needs runs first. A failed cell stops the plan. */
export function plan(ses: Session, id: string, code: string): { run: string[]; failed?: [string, string] } {
  if (!ses.sources.size) return { run: [] };
  const memo = new Map<string, boolean>(),
    run = new Set<string>();
  let failed: [string, string] | undefined;
  // what a cell needs from the cells above: the nearest definition of each name it uses (but does not define
  // itself); a failed definition counts only if no earlier one succeeded, since the name is still there then
  const deps = (code: string, pos: number): [string, string][] => {
    const out: [string, string][] = [],
      own = definedNames(code);
    for (const n of namesUsed(code)) {
      if (own.has(n)) continue;
      let failedAt: string | undefined,
        found = false;
      for (let j = pos - 1; j >= 0 && !found; j--) {
        const c = ses.order[j];
        if (!definesOf(ses, c).has(n)) continue;
        const r = ses.cells.get(c);
        if (r && !r.ok && !needsRun(ses, c)) {
          failedAt ??= c;
          continue;
        }
        out.push([n, c]);
        found = true;
      }
      if (!found && failedAt) out.push([n, failedAt]);
    }
    return out;
  };
  const needs = (c: string): boolean => {
    // must c run (again) before the cells that use it?
    if (memo.has(c)) return memo.get(c)!;
    memo.set(c, false);
    const src = ses.sources.get(c) ?? ses.cells.get(c)?.code ?? '';
    let any = needsRun(ses, c);
    for (const [n, d] of deps(src, ses.order.indexOf(c))) {
      const r = ses.cells.get(d);
      if (r && !r.ok && !needsRun(ses, d)) failed ??= [n, d];
      if (needs(d)) any = true;
    }
    memo.set(c, any);
    if (any) run.add(c);
    return any;
  };
  const pos = ses.order.indexOf(id);
  if (pos > 0)
    for (const [n, d] of deps(code, pos)) {
      const r = ses.cells.get(d);
      if (r && !r.ok && !needsRun(ses, d)) failed ??= [n, d];
      needs(d);
    }
  return { run: ses.order.filter(c => run.has(c)), failed };
}

/** For each code cell: how many cells above Run would run first, and how many below would run after it
 *  (the cells that use what it defines, transitively; slow ones only get marked out of date). */
export function preview(ses: Session): Record<string, { before: string[]; after: string[] }> | undefined {
  if (!ses.sources.size) return undefined;
  const out: Record<string, { before: string[]; after: string[] }> = {};
  for (const id of ses.order) {
    const code = ses.sources.get(id) ?? '';
    const before = plan(ses, id, code).run;
    const changed = new Set(definesOf(ses, id));
    const after: string[] = [];
    if (changed.size)
      for (const c of ses.order.slice(ses.order.indexOf(id) + 1)) {
        const r = ses.cells.get(c);
        if (!r) continue; // a cell that has not run is not rerun
        if ([...r.uses].some(n => changed.has(n))) {
          after.push(c);
          r.defines.forEach(n => changed.add(n));
        } else r.defines.forEach(n => changed.delete(n));
      }
    if (before.length || after.length) out[id] = { before, after };
  }
  return out;
}
