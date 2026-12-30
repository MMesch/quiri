// Editor support: completion, help, hover, inline values, diagnostics and the stepper.
// These are Session methods kept in their own file; the session delegates to the ones others call.
import type { LineValue, StepResult } from './lsp.js';
import { Checker } from './check.js';
import { genItem } from './codegen.js';
import { showExpr, showType } from './verify.js';
import { rowExpressions } from './rows.js';
import { cellItems, endsInQuestion, itemDefines, questionMarks, withoutQuestion } from './names.js';
import { BUILTINS } from './prelude.js';
import { helpTexts } from './helptexts.js';

import { MODULES, qualified, resolveExpr, resolveModules } from './modules.js';
import { traceable, traceLines } from './why.js';
import { QuiriError, lex, parseItem, splitItems, type Expr, type Item, type Tok } from './syntax.js';
import { atOf, messageOf } from './errors.js';
import { generalize, instantiate, unify, Printer, prune, unitsMode, lin, type Scheme, type Type } from './types.js';
import { SILENT, recordLabels, type Output, type Session } from './session.js';

/** a library function's help text, once the help texts are in (helptexts.ts) */
const docOf = (n: string): string | undefined => helpTexts()?.docs.docOf(n);

/** The token at a position, as the kernel's lexer reads the cell: a name, a field accessor (.a.b), a number,
 *  a text in quotes or an operator; with the tokens just before it (for p.name and stats.mean). */
/** A non-empty list of records (a table, to show as one). */
const isTable = (v: unknown): v is Record<string, unknown>[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v[0] !== null &&
  typeof v[0] === 'object' &&
  !Array.isArray(v[0]) &&
  Object.prototype.toString.call(v[0]) === '[object Object]' &&
  !('$' in (v[0] as object)) &&
  !('$mat' in (v[0] as object));

function tokenAt(
  code: string,
  cursor: number
):
  | { text: string; line: number; col: number; kind: 'word' | 'acc' | 'num' | 'str' | 'op'; toks: Tok[]; i: number }
  | undefined {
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

/** Completions for the text before the cursor. */
export function complete(
  ses: Session,
  before: string,
  full = before
): { start: number; matches: string[]; details?: Record<string, string> } {
  const pipedResult = /\|>\s*([A-Za-z_][\w']*)?$/.exec(before)
    ? typeBeforePipe(ses, full, piped => {
        // after |>: the names whose last argument takes what flows in, the most specific first
        const word = /([A-Za-z_][\w']*)?$/.exec(before)![0];
        const inScope = [...ses.checker.values.entries()].filter(
          ([n, b]) => b.kind === 'value' && !n.includes('@') && !n.startsWith('$') && n.startsWith(word) && n !== word
        );
        const fit = inScope
          .filter(([, b]) => b.kind === 'value' && takesLast(ses, b.scheme, piped) && lastIsNamed(ses, b.scheme))
          .map(([n, b]) => ({
            n,
            score:
              specificity(ses, (b as { scheme: Scheme }).scheme.type) + (libNames(ses).some(l => l.name === n) ? 0 : 5)
          }))
          .sort((a, b) => b.score - a.score || a.n.localeCompare(b.n));
        const plain = new Set(fit.map(f => f.n).filter(n => !n.includes('.')));
        fit.splice(
          0,
          fit.length,
          ...fit.filter(f => !f.n.includes('.') || !plain.has(f.n.slice(f.n.lastIndexOf('.') + 1))).slice(0, 80)
        );
        if (fit.length) {
          const details: Record<string, string> = {};
          for (const { n } of fit)
            details[n] = [(inspect(ses, n) ?? n).split('\n')[0], isLibrary(ses, n) ? docOf(n) : undefined]
              .filter(Boolean)
              .join(' — '); // a notebook's own names have no line here
          return { start: before.length - word.length, matches: fit.map(f => f.n), details };
        }
        return undefined;
      })
    : undefined;
  if (pipedResult) return pipedResult;
  const m = /([a-z_][A-Za-z0-9_']*)\.([A-Za-z0-9_']*)$/.exec(before);
  if (m) {
    const b = ses.checker.values.get(m[1]);
    const labels = b?.kind === 'module' ? [...b.members.keys()] : b ? recordLabels(b.scheme.type) : [];
    return { start: before.length - m[2].length, matches: labels.filter(l => l.startsWith(m[2])).sort() };
  }
  const w = /[A-Za-z_][A-Za-z0-9_']*$/.exec(before);
  if (!w) return { start: before.length, matches: [] };
  const names = [...ses.checker.values.keys(), ...ses.checker.ctors.keys()];
  return {
    start: before.length - w[0].length,
    matches: [...new Set(names)].filter(n => n.startsWith(w[0]) && n !== w[0]).sort()
  };
}

/** Every library function: the core's, then each module's (qualified, as stats.mean). */
export function libNames(ses: Session): { name: string; module?: string }[] {
  if (ses.libCache) return ses.libCache;
  const inModule = new Set(Object.values(MODULES).flatMap(m => m.names));
  const core = [...BUILTINS.map(b => b[0]), ...Object.keys(helpTexts()?.docs.DOCS ?? {})].filter(
    n =>
      !n.includes('.') &&
      !n.startsWith('$') &&
      !n.includes('@') &&
      !inModule.has(n) &&
      ses.checker.values.get(n)?.kind === 'value'
  );
  const mods = Object.entries(MODULES).flatMap(([m, d]) =>
    d.names
      .map(n => ({ name: qualified(m, n), module: m }))
      .filter(x => ses.checker.values.get(x.name)?.kind === 'value')
  );
  const all = [...[...new Set(core)].map(name => ({ name })), ...mods];
  if (helpTexts()) ses.libCache = all; // not before the help texts are in: their names belong in the list
  return all;
}

/** Whether a name is a library function here (not one the notebook defined in its place). */
export function isLibrary(ses: Session, n: string): boolean {
  const b = ses.checker.values.get(n);
  return (
    n.includes('.') ||
    ses.importedNames.has(n) ||
    Object.entries(MODULES).some(([m, d]) => d.names.includes(n) && ses.checker.values.get(qualified(m, n)) === b) ||
    (libNames(ses).some(l => l.name === n) && !definingCell(ses, n))
  );
}

export function isImported(ses: Session, m: string): boolean {
  return [...ses.checker.moduleAliases.values()].includes(m);
}

export function schemeOfName(ses: Session, n: string): Scheme | undefined {
  const b = ses.checker.values.get(n);
  return b?.kind === 'value' ? b.scheme : undefined;
}

/** How many of f's first arguments to give before the rest has type q (undefined: it never does). */
export function fitsAfter(ses: Session, s: Scheme, q: Scheme): number | undefined {
  for (let k = 0; k < 8; k++) {
    let t = prune(instantiate(s));
    for (let i = 0; i < k && t.t === 'fun'; i++) t = prune(t.to);
    if (k > 0 && t.t !== 'fun') return undefined;
    // where the type asked for names a type (View, List …), f's own type must name one too: a bare a fits anything, and says nothing
    if (!namesWhereAsked(ses, t, prune(instantiate(q)))) {
      if (t.t !== 'fun') return undefined;
      continue;
    }
    try {
      unify(instantiate(q), t);
      return k;
    } catch {
      /* not with k arguments */
    }
    if (t.t !== 'fun') return undefined;
  }
  return undefined;
}

export function namesWhereAsked(ses: Session, t: Type, q: Type, inParams?: Set<unknown>): boolean {
  t = prune(t);
  q = prune(q);
  if (!inParams) {
    // the variables f's parameters mention: a result that is one of them is decided by the arguments (sum : List a -> a)
    inParams = new Set();
    const walk = (x: Type): void => {
      x = prune(x);
      if (x.t === 'var') inParams!.add(x.v);
      else if (x.t === 'con') x.args.forEach(walk);
      else if (x.t === 'fun') {
        walk(x.from);
        walk(x.to);
      }
    };
    for (let u = t; u.t === 'fun'; u = prune(u.to)) walk(u.from);
  }
  if (q.t === 'fun')
    return (
      t.t === 'fun' && namesWhereAsked(ses, t.from, q.from, new Set()) && namesWhereAsked(ses, t.to, q.to, inParams)
    );
  return q.t !== 'con' || t.t === 'con' || (t.t === 'var' && inParams.has(t.v));
}

/** Whether a value of type q can flow into f through |> (as f's last argument). */
export function takesLast(ses: Session, s: Scheme, q: Scheme): boolean {
  let t = prune(instantiate(s)),
    last: Type | undefined;
  while (t.t === 'fun') {
    last = t.from;
    t = prune(t.to);
  }
  if (!last) return false;
  try {
    unify(last, instantiate(q));
    return true;
  } catch {
    return false;
  }
}

export function lastIsNamed(ses: Session, s: Scheme): boolean {
  let t = prune(s.type),
    last: Type | undefined;
  while (t.t === 'fun') {
    last = t.from;
    t = prune(t.to);
  }
  return !!last && prune(last).t !== 'var';
}

/** How specific a type is: its named types, counted (more specific matches are listed first). */
export function specificity(ses: Session, t: Type): number {
  t = prune(t);
  if (t.t === 'con') return 1 + t.args.reduce((s, a) => s + specificity(ses, a), 0);
  if (t.t === 'fun') return specificity(ses, t.from) + specificity(ses, t.to);
  return 0;
}

export function libLine(ses: Session, n: string, module?: string): string {
  const ty = (inspect(ses, n) ?? n).split('\n')[0];
  const doc = docOf(n);
  return `  ${ty}${doc ? `\n      ${doc}` : ''}${module && !isImported(ses, module) ? `   (import ${module})` : ''}`;
}

/** %help NAME: one module, listed by kind, or one function. */
export function helpFor(ses: Session, what: string): string {
  const mod = MODULES[what];
  if (mod) {
    const names = mod.names.map(n => qualified(what, n)).filter(n => schemeOfName(ses, n));
    const groups = new Map<string, string[]>();
    for (const n of names) {
      let t = prune(schemeOfName(ses, n)!.type),
        last: Type | undefined;
      while (t.t === 'fun') {
        last = t.from;
        t = prune(t.to);
      }
      const head = t.t === 'con' ? t.name : '';
      const lastHead = last && prune(last).t === 'con' ? (prune(last) as Extract<Type, { t: 'con' }>).name : '';
      const g =
        head === 'View' && lastHead === 'View'
          ? 'options, added with |>: … |> titled "A" ""'
          : head === 'Layer'
            ? 'layers, for plot [ … ] or scene [ … ]'
            : head === 'View'
              ? 'views'
              : head === 'Html'
                ? 'elements of an app'
                : head === 'Cmd'
                  ? 'commands (ui.program)'
                  : !last
                    ? 'values'
                    : 'functions';
      groups.set(g, [...(groups.get(g) ?? []), n]);
    }
    const order = [
      'views',
      'layers, for plot [ … ] or scene [ … ]',
      'options, added with |>: … |> titled "A" ""',
      'functions',
      'elements of an app',
      'commands (ui.program)',
      'values'
    ];
    const body = order
      .filter(g => groups.has(g))
      .map(
        g =>
          `${g}\n${groups
            .get(g)!
            .map(n => libLine(ses, n).replace(`${what}.`, ''))
            .join('\n')}`
      )
      .join('\n\n');
    return `${what}: ${mod.about}${isImported(ses, what) ? '' : `\n(import ${what} (*) to use these names directly, or import ${what} and write ${what}.name)`}\n\n${body}\n\n%find TYPE lists the functions of every module that fit a type: %find View -> View\n`;
  }
  const lib = libNames(ses).find(l => l.name === what || l.name.endsWith(`.${what}`));
  if (lib) return libLine(ses, lib.name, lib.module).trimStart() + '\n';
  return `%help: '${what}' is not a module or a library function. The modules: ${Object.keys(MODULES).join(', ')}.\n%help alone shows the whole language; %find TYPE finds functions by their type.\n`;
}

/** %find TYPE: the library functions of that type, or that take some arguments first and then have it. */
export function findByType(ses: Session, text: string): string {
  const src = text.trim();
  if (!src) return '%find TYPE: for example %find View -> View, %find List Num -> Num, %find Grid c a -> List a\n';
  let q: Scheme;
  try {
    const it = parseItem(`find__ : ${src}`);
    if (it.k !== 'sig') throw new Error('not a type');
    q = ses.checker.schemeOf(it.ty);
  } catch (e) {
    return `%find: '${src}' is not a type (${messageOf(e).split('\n')[0]})\n`;
  }
  const hits: { name: string; module?: string; k: number; score: number }[] = [];
  for (const l of libNames(ses)) {
    const s = schemeOfName(ses, l.name)!;
    const k = fitsAfter(ses, s, q);
    if (k !== undefined) hits.push({ ...l, k, score: specificity(ses, s.type) - 3 * k });
  }
  if (!hits.length) return `%find ${src}: no library function has that type\n`;
  hits.sort((a, b) => a.k - b.k || b.score - a.score);
  const shown = hits.slice(0, 40),
    exact = shown.filter(h => h.k === 0),
    after = shown.filter(h => h.k > 0);
  const part = (hs: typeof hits, title: string) =>
    hs.length ? `${title}\n${hs.map(h => libLine(ses, h.name, h.module)).join('\n')}\n` : '';
  return (
    part(exact, `${src}: exactly`) +
    (exact.length && after.length ? '\n' : '') +
    part(after, `${src}, after its first arguments (as in … |> f a b)`) +
    (hits.length > 40 ? `… and ${hits.length - 40} more\n` : '')
  );
}

/** The type of the code before a |> at the end of `full`, if it can be known without running anything. */
export function typeBeforePipe<R>(ses: Session, full: string, then: (t: Scheme) => R): R | undefined {
  const m = /\|>\s*[A-Za-z_]?[\w'.]*$/.exec(full);
  if (!m) return undefined;
  const upto = full.slice(0, m.index);
  // the expression starts after the := of its definition, or at the start of its first line
  const lines = upto.split('\n');
  let i = lines.length - 1;
  while (i > 0 && /^\s/.test(lines[i])) i--;
  let expr = lines.slice(i).join('\n');
  const d = /^[A-Za-z_][\w']*(?:\s+[A-Za-z_][\w']*)*\s*:=/.exec(expr);
  if (d) {
    if (/^[A-Za-z_][\w']*\s+[A-Za-z_]/.test(expr)) return undefined;
    expr = expr.slice(d[0].length);
  } // a function's argument: not known here
  if (!expr.trim()) return undefined;
  const snap = ses.capture();
  try {
    // the cell's own imports, not run yet: their names, for this check only
    for (const m of upto.matchAll(/^import\s+([a-z]\w*)\s*(?:\(([^)]*)\))?\s*$/gm)) {
      const mod = MODULES[m[1]];
      if (!mod) continue;
      const names = !m[2] ? [] : m[2].trim() === '*' ? mod.names : m[2].split(',').map(x => x.trim());
      for (const n of names) {
        const b = ses.checker.values.get(qualified(m[1], n));
        if (b) ses.checker.values.set(n, b);
      }
      if (!m[2]) ses.checker.moduleAliases.set(m[1], m[1]);
    }
    const it = parseItem(expr);
    if (it.k !== 'expr') return undefined;
    it.expr = resolveExpr(it.expr, ses.checker.moduleAliases);
    rowExpressions(it, name => {
      const b = ses.checker.values.get(name);
      return b && b.kind === 'value' ? b.scheme.type : undefined;
    });
    const ft = prune(ses.checker.exprWithEffects(it.expr));
    return then(generalize(ft.t === 'fun' ? ft.to : ft)); // with the cell's imports still in place
  } catch {
    return undefined;
  } finally {
    ses.restore(snap);
  }
}

/** The type of a name, for Shift+Tab. */
/** The type of whatever is at a position in a cell: re-check the cell (without running it), recording the
 *  type of every expression and bound name, then describe the one under the cursor. */
export function inspectAt(ses: Session, code: string, cursor: number): string | undefined {
  const r = inspectAt0(ses, code, cursor),
    tok = tokenAt(code, cursor);
  // a library function: its type, then what it does (the tap bubble and the completer's documentation panel)
  if (r && tok?.kind === 'word' && isLibrary(ses, tok.text) && docOf(tok.text) && !r.includes(docOf(tok.text)!))
    return `${r}\n${docOf(tok.text)}`;
  return r;
}

export function inspectAt0(ses: Session, code: string, cursor: number): string | undefined {
  const tok = tokenAt(code, cursor);
  if (!tok) return undefined;
  const { text, line, col, kind, toks, i } = tok;
  if (kind === 'word' && helpTexts()?.help.KEYWORD_HELP[text])
    return `${text}: ${helpTexts()!.help.KEYWORD_HELP[text]}`;
  if (text === '|>') {
    const v = peekPipe(ses, code, line, col);
    if (v) return v;
  }
  // import stats (mean, median): the module, or one of its names (the line's first tokens say so)
  const onLine = toks.filter(t => t.at.line === line);
  const imp =
    onLine[0]?.k === 'kw' && onLine[0].v === 'import' && onLine[1]?.k === 'id' ? [onLine[0].v, onLine[1].v] : null;
  if (imp && kind === 'word' && MODULES[imp[1]]) {
    const m = MODULES[imp[1]];
    if (text === imp[1])
      return `${text} : module, ${m.about}\n${m.names
        .slice(0, 14)
        .map(n => inspect(ses, `${text}.${n}`) ?? `  ${n}`)
        .map(l => '  ' + l.trim())
        .join('\n')}${m.names.length > 14 ? `\n  … and ${m.names.length - 14} more` : ''}`;
    if (m.names.includes(text)) return inspect(ses, `${imp[1]}.${text}`) ?? inspect(ses, text);
  }
  // the cell, checked again on a copy of the session's tables
  const probe: NonNullable<Checker['probe']> = [];
  const snap = ses.capture();
  ses.checker.probe = probe;
  try {
    for (const it of cellItems(code)) {
      // the kernel's own reading of the cell (commands and trailing ? set aside)
      try {
        if (it.k === 'use') continue;
        resolveModules(it, ses.checker.moduleAliases);
        rowExpressions(it, name => {
          const b = ses.checker.values.get(name);
          return b && b.kind === 'value' ? b.scheme.type : undefined;
        });
        // rows <- readCsv …: once loaded, the name has its real type (from the data); keep it
        const loaded = it.k === 'bind' ? ses.checker.values.get(it.name) : undefined;
        ses.checker.item(it);
        if (loaded && it.k === 'bind') ses.checker.values.set(it.name, loaded);
      } catch {
        /* a cell that does not check still shows what it can */
      }
    }
  } finally {
    ses.checker.probe = undefined;
    ses.restore(snap);
  }
  const here = probe.filter(p => p.at.line === line && p.at.col === col);
  const show = (t: Type) => new Printer().type(prune(t));
  const pick = (f: (p: (typeof probe)[number]) => boolean) => here.find(f);
  if (kind === 'num') {
    const p = pick(p => p.e?.k === 'num');
    return `${text} : ${p ? show(p.t) : 'Num'}`;
  }
  if (kind === 'str') {
    const p = pick(p => p.e?.k === 'str');
    return `${text.length > 40 ? text.slice(0, 38) + '…"' : text} : ${p ? show(p.t) : 'Str'}`;
  }
  if (kind === 'acc') {
    // .at.lon: the field's type (an accessor is a function from a row to it)
    const p = pick(p => p.e?.k === 'lam' && !!p.e.acc) ?? pick(p => p.e?.k === 'field');
    if (p && prune(p.t).t !== 'fun' && p.e?.k === 'lam')
      return `${text} : ${show(p.t)}  (a dimension of the grid: its coordinates)`;
    if (p) {
      const t = prune(p.t);
      return `${text} : ${show(t.t === 'fun' ? t.to : t)}${t.t === 'fun' ? `\n  (the field of each row: ${show(t)})` : ''}`;
    }
  }
  if (kind === 'op') {
    const h = helpTexts()?.help.OPERATOR_HELP[text];
    return h ? `${text} : ${h}` : undefined;
  }
  if (kind === 'word') {
    // a field of a record written out, { name = "Earth" }: the type of its value (the expression after =)
    const prev = toks[i - 1],
      next = toks[i + 1],
      value = toks[i + 2];
    if (
      prev &&
      next &&
      value &&
      prev.k === 'op' &&
      (prev.v === '{' || prev.v === ',') &&
      next.k === 'op' &&
      next.v === '='
    ) {
      const vals = probe.filter(p => p.at.line === value.at.line && p.at.col === value.at.col && p.e);
      if (vals.length) return `${text} : ${show(vals[vals.length - 1].t)}  (a field)`;
    }
    // stats.mean: the qualified name
    if (toks[i - 1]?.k === 'op' && toks[i - 1].v === '.' && toks[i - 2]?.k === 'id') {
      const q = inspect(ses, `${toks[i - 2].v}.${text}`);
      if (q) return q;
    }
    const bind = pick(p => p.name === text);
    if (bind) return `${text} : ${show(bind.t)}`;
    const field = pick(p => p.e?.k === 'field' && p.e.label === text);
    if (field) return `.${text} : ${show(field.t)}`;
    const use = pick(p => p.e?.k === 'var' && (p.e.name === text || p.e.name.endsWith('.' + text)));
    const general = inspect(ses, text) ?? (use?.e?.k === 'var' ? inspect(ses, use.e.name) : undefined);
    if (use) {
      const here = `${text} : ${show(use.t)}`;
      if (!general) return here;
      const g = general.replace(/^[^:]*: /, '');
      return g.replace(/\s+/g, ' ') === show(use.t).replace(/\s+/g, ' ')
        ? general
        : `${general}\n  here: ${show(use.t)}`;
    }
    if (general) return general;
    if (ses.checker.types.has(text)) return `${text} : a type`;
  }
  return undefined;
}

/** The steps of a value's own definition with their values: the definition is run again with each step
 *  recorded (it only computes, so it gives the same value). Not for functions, reads, or slow cells. */
export function whySteps(ses: Session, name: string): string[] {
  const o = ses.why.origin(name);
  if (!o || o.kind !== 'def' || o.params > 0) return [];
  let ms = 0;
  try {
    ms = (ses.memo as any).keys?.get(name)?.ms ?? 0;
  } catch {
    /* no timing */
  }
  if (ms > 3000) return [`(its steps are not shown: computing it took ${(ms / 1000).toFixed(1)} s)`];
  const snap = ses.capture();
  try {
    const it = parseItem(o.src);
    if (it.k !== 'def') return [];
    resolveModules(it, ses.checker.moduleAliases);
    rowExpressions(it, n => {
      const b = ses.checker.values.get(n);
      return b && b.kind === 'value' ? b.scheme.type : undefined;
    });
    const res = ses.checker.item(it);
    if (!res.pure) return [];
    const ids = traceable(it.body);
    if (!ids.size) return [];
    const values = new Map<number, unknown>();
    ses.rt.tr = (i: number, v: unknown) => {
      if (!values.has(i)) values.set(i, v);
      return v;
    };
    const g = genItem(it, { ...ses.genEnv(), trace: ids })!;
    ses.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;const $tr=$rt.tr;' + g.body)(ses.env, ses.rt);
    return traceLines(it.body, ids, values, showExpr, v => ses.rt.show(v, 1));
  } catch {
    return [];
  } finally {
    ses.restore(snap);
  }
}

/** Problems in a cell as it is being typed, checked on a copy of the session's tables: errors (parse, type),
 *  and missing match cases as warnings. Positions are lines and columns from 1. */
export function diagnose(
  ses: Session,
  code: string
): { line: number; col: number; endLine: number; endCol: number; message: string; severity: 'error' | 'warning' }[] {
  const out: ReturnType<Session['diagnose']> = [];
  const lines = code.split('\n');
  const span = (line: number, col: number, message: string, severity: 'error' | 'warning') => {
    const text = lines[line - 1] ?? '';
    const rest = text.slice(col - 1);
    const m = rest.match(/^[A-Za-z_][\w']*|^\S/); // the token there, or one character
    out.push({ line, col, endLine: line, endCol: col + Math.max(1, m ? m[0].length : 1), message, severity });
  };
  const snap = ses.capture();
  try {
    const items: Item[] = [];
    for (const [line0, raw] of splitItems(code)) {
      // like cellItems, but a part that does not parse is reported
      let text = raw;
      if (/^\s*%/.test(text)) {
        if (!/^\s*%(types|units|proofs|notes|values)\b/.test(text)) continue;
        text = text.replace(/^\s*%[^\n]*/, m => ' '.repeat(m.length));
      }
      if (endsInQuestion(text)) text = withoutQuestion(text);
      try {
        items.push(parseItem(text, line0));
      } catch (e) {
        const at = atOf(e);
        span(at?.line ?? line0 + 1, at?.col ?? 1, messageOf(e), 'error');
      }
    }
    for (const it of items) {
      try {
        if (it.k === 'use') continue;
        resolveModules(it, ses.checker.moduleAliases);
        rowExpressions(it, n => {
          const b = ses.checker.values.get(n);
          return b && b.kind === 'value' ? b.scheme.type : undefined;
        });
        const loaded = it.k === 'bind' ? ses.checker.values.get(it.name) : undefined;
        ses.checker.item(it);
        if (loaded && it.k === 'bind') ses.checker.values.set(it.name, loaded);
        for (const w of ses.checker.warnings.splice(0)) span(w.at.line, w.at.col, w.text, 'warning');
      } catch (e) {
        const at = atOf(e) ?? (it as { at?: { line: number; col: number } }).at;
        span(at?.line ?? 1, at?.col ?? 1, messageOf(e), 'error');
      }
    }
  } finally {
    ses.checker.warnings.length = 0;
    ses.restore(snap);
  }
  return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

/** Values for inline expressions in markdown text, {{ expr }} (literate output). Each is checked on a copy
 *  of the session's tables and run only if it does nothing but compute: no effects, no new names. Text is
 *  shown without quotes, so it reads as part of the sentence. */
export function evaluateInline(ses: Session, exprs: string[]): ({ text: string } | { error: string })[] {
  return exprs.map(src => {
    let it: Item;
    try {
      it = parseItem(src.trim(), 0);
    } catch (e) {
      return { error: messageOf(e) };
    }
    if (it.k !== 'expr') return { error: 'only an expression can go inside {{ }}, not a definition' };
    const r = evalPure(ses, it, 'text in markdown only shows values');
    return 'error' in r ? r : { text: r.text };
  });
}

/** An expression's value, if computing it does nothing but compute; the session is left as it was. */
export function evalPure(
  ses: Session,
  it: Extract<Item, { k: 'expr' }>,
  why: string
): { text: string; type: string } | { error: string } {
  {
    const snap = ses.capture();
    try {
      resolveModules(it, ses.checker.moduleAliases);
      rowExpressions(it, n => {
        const b = ses.checker.values.get(n);
        return b && b.kind === 'value' ? b.scheme.type : undefined;
      });
      const res = ses.checker.item(it);
      ses.checker.warnings.length = 0;
      if (!res.pure) return { error: `this expression has effects; ${why} (run it in a code cell)` };
      const g = genItem(it, ses.genEnv())!;
      const v = ses.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + g.body)(ses.env, ses.rt);
      if (v && typeof (v as any).then === 'function')
        return { error: 'this expression waits for something; give its result a name in a code cell' };
      return {
        text: typeof v === 'string' ? v : fullText(ses, v),
        type: new Printer().scan(res.type!).type(res.type!)
      };
    } catch (e) {
      const msg = messageOf(e);
      if (/^unhandled effect/.test(msg))
        return {
          error: `this expression has effects (${msg.split(':')[0].replace('unhandled effect', 'it uses')}); ${why}`
        };
      return {
        error:
          /unknown name '([^']+)'/.test(msg) && !/module/.test(msg)
            ? `${msg} (run the cell that defines it, or, inside a function, the values depend on its arguments)`
            : msg
      };
    } finally {
      ses.restore(snap);
    }
  }
}

/** Tapping a |> : the value that flows into it, computed from the code before it (if that only computes). */
export function peekPipe(ses: Session, code: string, line: number, col: number): string | undefined {
  for (const it of cellItems(code)) {
    let found: Extract<Expr, { k: 'app' }> | undefined;
    JSON.stringify(it, (_, v) => {
      if (!found && v && v.k === 'app' && v.at?.line === line && v.at?.col === col && v.arg) found = v;
      return v;
    });
    if (!found) continue;
    const r = evalPure(ses, { k: 'expr', expr: found.arg, at: found.arg.at }, 'a peek only shows values');
    if ('error' in r)
      return /unknown name/.test(r.error)
        ? "|> : what flows in here is known only when the code runs (it uses a function's argument, or a cell not run yet)"
        : `|> : what flows in here is not shown: ${r.error}`;
    return `what flows into this |> : ${r.type}\n${r.text}`;
  }
  return undefined;
}

/** A definition's value, for the hint beside its line (a function has none: its type is a tap away). */
export function hint(ses: Session, it: Item, src: string, value: unknown, t: Type): void {
  const hints = ses.current ? ses.lineHints.get(ses.current) : undefined;
  if (!hints || !src || typeof value === 'function' || value === undefined || (it.k !== 'def' && it.k !== 'bind'))
    return;
  const line = it.at.line,
    endLine = line + src.replace(/\s+$/, '').split('\n').length - 1;
  const u = unitTree(ses, t);
  hints.set(line, {
    line,
    endLine,
    name: it.name,
    short: shortText(ses, value, u),
    full: fullText(ses, value, u),
    type: ses.typeLine(it.name, t).trim()
  });
}

/** The units to print after the numbers of a value of type t (rt.show's u): known units only, none when
 *  %units off asks for it. A string for a number, { e } for elements, { f } for a record's fields. */
export function unitTree(ses: Session, t: Type, depth = 0): unknown {
  if (unitsMode.forced === false || depth > 6) return undefined;
  const p = prune(t);
  if (p.t === 'con' && (p.name === 'Num' || p.name === 'Complex')) {
    const d = p.args[0];
    if (!d || lin(d).vars.size) return undefined;
    return new Printer(true).dim(d) || undefined;
  }
  if (p.t === 'con' && ['List', 'Vec', 'Matrix', 'Seq'].includes(p.name)) {
    const e = unitTree(ses, p.args[p.args.length - 1], depth + 1);
    return e === undefined ? undefined : { e };
  }
  if (p.t === 'rec') {
    const f: Record<string, unknown> = {};
    let r = prune(p.row);
    while (r.t === 'ext') {
      const u = unitTree(ses, r.type, depth + 1);
      if (u !== undefined && !(r.label in f)) f[r.label] = u;
      r = prune(r.rest);
    }
    return Object.keys(f).length ? { f } : undefined;
  }
  return undefined;
}

/** A value in a few words: a list says how long it is. */
export function shortText(ses: Session, v: unknown, u?: any): string {
  const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  if (isTable(v)) {
    const cols = Object.keys(v[0] as object);
    return cut(`${v.length} rows: ${cols.join(', ')}`, 56);
  }
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    const one = typeof u?.e === 'string' ? ` ${u.e}` : '';
    const head = v
      .slice(0, v.length > 3 ? 2 : 3)
      .map(x => cut(String(ses.rt.show(x, 1, one ? undefined : u?.e)), 18))
      .join(', ');
    return v.length > 3 ? `[${head}, … ${v.length} values]${one}` : `[${head}]${one}`;
  }
  return cut(typeof v === 'string' ? JSON.stringify(v) : String(ses.rt.show(v, 0, u)), 48);
}

export function fullText(ses: Session, v: unknown, u?: unknown): string {
  if (isTable(v)) return tableText(ses, v as Record<string, unknown>[]);
  const s = String(ses.rt.show(v, 0, u));
  return s.length > 4000 ? s.slice(0, 4000) + ' …' : s;
}

/** A list of records as a small text table: its first rows, columns lined up. */
export function tableText(ses: Session, rows: Record<string, unknown>[], max = 12): string {
  const cols = Object.keys(rows[0]);
  const cell = (x: unknown) => {
    const s = typeof x === 'string' ? x : String(ses.rt.show(x));
    return s.length > 16 ? s.slice(0, 15) + '…' : s;
  };
  const body = rows.slice(0, max).map(r => cols.map(c => cell(r[c])));
  const w = cols.map((c, i) => Math.max(c.length, ...body.map(r => r[i].length)));
  const line = (xs: string[]) =>
    xs
      .map((x, i) => x.padEnd(w[i]))
      .join('  ')
      .trimEnd();
  return [line(cols), ...body.map(line), ...(rows.length > max ? [`… ${rows.length} rows in all`] : [])].join('\n');
}

/** The values beside the lines of these cells, as their last run left them. */
export function lineValues(ses: Session, cellIds: string[]): Record<string, LineValue[]> {
  const out: Record<string, LineValue[]> = {};
  for (const id of cellIds) out[id] = ses.showValues ? [...(ses.lineHints.get(id)?.values() ?? [])] : [];
  return out;
}

/** The items of a cell as the stepper sees them (% lines left out): each one's lines and the names it defines.
 *  Empty when the cell does not parse. For the debugger (stops and steps are items). */
export function itemSpans(code: string): { line: number; endLine: number; defines: string[] }[] {
  const out: { line: number; endLine: number; defines: string[] }[] = [];
  try {
    for (const [line0, text] of splitItems(code)) {
      if (text.trimStart().startsWith('%')) continue;
      const src = questionMarks(text) ? withoutQuestion(text) : text;
      const it = parseItem(src, line0);
      const endLine =
        it.at.line +
        src
          .replace(/^\s*\n/, '')
          .replace(/\s+$/, '')
          .split('\n').length -
        1;
      out.push({ line: it.at.line, endLine, defines: itemDefines(it) });
    }
  } catch {
    return [];
  }
  return out;
}

/** One step through a cell: its items before index run quietly from the state the cell starts from, then item
 *  index with its output caught; afterwards the session is as it was (a step changes nothing; running the
 *  cell does). Code that only computes gives the same values as a run; a step that would draw random numbers
 *  or read a file repeats that each time. */
export function step(ses: Session, cellId: string, code: string, index: number): Promise<StepResult> {
  const p = ses.queue.then(async () => {
    const items: [Item, string, number, 0 | 1 | 2][] = [];
    try {
      for (const [line0, text] of splitItems(code)) {
        if (text.trimStart().startsWith('%')) continue;
        const marks = questionMarks(text);
        const src = marks ? withoutQuestion(text) : text;
        items.push([parseItem(src, line0), src, line0, marks]);
      }
    } catch (e) {
      const err = e as QuiriError;
      return {
        index,
        count: 0,
        line: err.at?.line ?? 1,
        endLine: err.at?.line ?? 1,
        outputs: [],
        error: err.message
      };
    }
    const count = items.length;
    if (index >= count) return { index, count, line: 0, endLine: 0, outputs: [] };
    const snap = ses.capture(),
      env = { ...ses.env },
      hints = ses.lineHints.get(cellId);
    const saved = { current: ses.current, out: ses.out };
    if (ses.base && ses.cells.has(cellId)) ses.restore(ses.stateFor(cellId));
    ses.current = cellId;
    ses.lineHints.set(cellId, new Map());
    const [it, src, , marks] = items[index];
    const line0 = it.at.line,
      endLine =
        line0 +
        src
          .replace(/^\s*\n/, '')
          .replace(/\s+$/, '')
          .split('\n').length -
        1;
    const outputs: string[] = [];
    const catcher: Output = {
      log: (t: string) => {
        outputs.push(t.replace(/\n$/, ''));
      },
      display: (b: Record<string, unknown>) => {
        outputs.push(String(b['text/plain'] ?? b['text/html'] ?? ''));
      }
    } as unknown as Output;
    try {
      for (let i = 0; i < index; i++) await ses.item(items[i][0], SILENT, false, items[i][1]);
      await ses.item(it, catcher, marks > 0, src, marks === 2);
      if (it.k === 'expr') {
        /* its value was displayed into outputs */
      }
      const value = ses.lineHints.get(cellId)?.get(it.at.line);
      return { index, count, line: line0, endLine, outputs, value };
    } catch (e) {
      const r = ses.error(e, code);
      return {
        index,
        count,
        line: (e as QuiriError)?.at?.line ?? line0,
        endLine,
        outputs,
        error: (r as { evalue?: string }).evalue
      };
    } finally {
      ses.restore(snap);
      for (const k of Object.keys(ses.env)) if (!(k in env)) delete ses.env[k];
      Object.assign(ses.env, env);
      if (hints) ses.lineHints.set(cellId, hints);
      else ses.lineHints.delete(cellId);
      ses.current = saved.current;
      ses.out = saved.out;
    }
  });
  ses.queue = p.catch(() => undefined);
  return p;
}

/** A cell's code, as last run. */
export function cellCode(ses: Session, id: string): string | undefined {
  return ses.cells.get(id)?.code;
}

/** The cell that defines a name, for "go to definition". */
export function definingCell(ses: Session, name: string): string | undefined {
  for (const id of [...ses.order].reverse()) if (ses.cells.get(id)?.defines.has(name)) return id;
  return undefined;
}

export function inspect(ses: Session, name: string): string | undefined {
  const shown = ses.verifier.shown.get(name); // a written signature, with its facts
  if (shown) return `${name} : ${showType(shown)}`;
  const op = ses.checker.valueOps.has(name) ? ses.checker.opEffect.get(name) : undefined;
  const ty = ses.checker.opTypes.get(name);
  if (op && ty) return `${name} : <${op}> ${showType(ty)}`; // gravity : <World> Num where it > 0
  const b = ses.checker.values.get(name);
  if (b?.kind === 'value') {
    // with how it was made, for the notebook's own names (why.ts)
    const step = ses.why.step(name);
    return (
      ses.defLine(name, b.scheme.type).trimEnd() + (step ? `\n${step}\n(%why ${name} shows how, step by step)` : '')
    );
  }
  if (b?.kind === 'module')
    return `${name} : module\n${[...b.members].map(([n, s]) => ses.typeLine(`  ${n}`, s.type).trimEnd()).join('\n')}`;
  const c = ses.checker.ctors.get(name);
  return c ? ses.typeLine(name, c.scheme.type).trimEnd() : undefined;
}
