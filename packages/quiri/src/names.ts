// What a cell's code defines and uses, read with the kernel's own parser (never with patterns of
// text): for reactivity (which cells depend on which), for planning runs, for the notebook tools
// (which library names a notebook uses) and, later, an in-browser language server.
import { MODULES } from './modules.js';
import { BUILTINS } from './prelude.js';
import { lex, parseItem, splitItems, type Expr, type Item, type Pat, type TypeAst } from './syntax.js';

/** The items of a cell, parsed; a magic first line (%types on) is skipped, a trailing ? removed.
 *  Items that do not parse are left out (a cell being typed still yields the rest). */
export function cellItems(code: string): Item[] {
  const out: Item[] = [];
  for (const [line0, raw] of splitItems(code)) {
    let text = raw;
    if (/^\s*%/.test(text)) {
      // the code after %type, %js or %why: what it uses must run first, like any other cell's (an expression only,
      // so these never define anything)
      const m = /^(\s*%(?:type|js|why)\b)(.*\S[\s\S]*)$/.exec(text);
      if (m) {
        try {
          const it = parseItem(' '.repeat(m[1].length) + m[2], line0);
          if (it.k === 'expr') out.push(it);
        } catch {
          /* not (yet) valid */
        }
        continue;
      }
      if (!/^\s*%(types|units|proofs|notes|values)\b/.test(text)) continue;
      text = text.replace(/^\s*%[^\n]*/, m => ' '.repeat(m.length));
    }
    if (endsInQuestion(text)) text = withoutQuestion(text);
    try {
      out.push(parseItem(text, line0));
    } catch {
      /* not (yet) valid */
    }
  }
  return out;
}

/** Does an item end in ? (asking for its type)? Asked of the lexer, so text in quotes never counts. */
/** How many question marks end an item: 0, 1 (show its type) or 2 (show its value too). */
export function questionMarks(text: string): 0 | 1 | 2 {
  const toks = lex(text, 0, { tolerant: true }).filter(t => t.k !== 'eof');
  const q = (t?: { k: string; v: string }) => !!t && t.k === 'op' && t.v === '?';
  const last = toks[toks.length - 1],
    before = toks[toks.length - 2];
  return !q(last) ? 0 : q(before) && before!.e === last.s ? 2 : 1;
}
export function endsInQuestion(text: string): boolean {
  return questionMarks(text) > 0;
}
export function withoutQuestion(text: string): string {
  const toks = lex(text, 0, { tolerant: true }).filter(t => t.k !== 'eof');
  const n = questionMarks(text);
  if (!n) return text;
  const first = toks[toks.length - n],
    last = toks[toks.length - 1];
  return text.slice(0, first.s) + ' '.repeat(last.e - first.s) + text.slice(last.e);
}

/** The names an item defines at the top of the notebook. */
export function itemDefines(it: Item): string[] {
  switch (it.k) {
    case 'def':
    case 'bind':
    case 'sig':
      return [it.name];
    case 'type':
      return [it.name, ...it.ctors.map(c => c.name)];
    case 'effect':
      return [it.name, ...it.ops.map(o => o.name)];
    case 'class':
      // the class and its methods: a cell with an instance of it, or one calling a method, needs this cell
      return [it.name, ...it.methods.map(m => m.name)];
    case 'import':
      return [it.alias];
    case 'use':
      return [it.alias, ...(it.names === '*' ? (MODULES[it.module]?.names ?? []) : (it.names ?? []))];
    default:
      return [];
  }
}

/** A label for a cell, from its code (nothing is run): a first-line comment if it has one (-- loading the
 *  data), else the names it defines (penguins, clean +2), else what it imports (import stats), else the start of
 *  its code (fallTime 20). Undefined when it has none of these (an empty cell): the page then shows its position. */
export function cellLabel(code: string): { label?: string; names: string[] } {
  const lines = code
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  const comment = /^--\s*(.+)$/.exec(lines[0] ?? '');
  const items = cellItems(code);
  const names: string[] = [];
  const add = (n: string) => {
    if (!names.includes(n)) names.push(n);
  };
  const imports: string[] = [];
  for (const it of items) {
    if (
      it.k === 'def' ||
      it.k === 'bind' ||
      it.k === 'sig' ||
      it.k === 'type' ||
      it.k === 'effect' ||
      it.k === 'class' ||
      it.k === 'law' ||
      it.k === 'proof'
    )
      add(it.name);
    else if (it.k === 'instance')
      add(
        `${(it.ty as { k: string; name?: string }).k === 'tcon' ? (it.ty as { name: string }).name : 'a type'} is ${it.cls}`
      );
    else if (it.k === 'use') imports.push(it.module);
    else if (it.k === 'import') imports.push(it.alias);
  }
  const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
  if (comment) return { label: cut(comment[1], 40), names };
  if (names.length)
    return {
      label: names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', '),
      names
    };
  if (imports.length) return { label: cut(`import ${imports.join(', ')}`, 32), names };
  const first = lines.find(l => !l.startsWith('--'));
  return { label: first ? cut(first, 28) : undefined, names };
}

/** Every name a cell mentions (an over-approximation is fine for reactivity: it only causes extra reruns). */
/** The names a cell's code uses and defines, kept per source text: the run plans ask for them many times over
 *  for every cell, and parsing the same text again each time made opening a large notebook take seconds. */
const usedCache = new Map<string, Set<string>>(),
  definedCache = new Map<string, Set<string>>();
function cached(cache: Map<string, Set<string>>, code: string, f: (code: string) => Set<string>): Set<string> {
  let r = cache.get(code);
  if (!r) {
    r = f(code);
    if (cache.size > 2000) cache.delete(cache.keys().next().value!); // the oldest
    cache.set(code, r);
  }
  return new Set(r); // a copy: callers may change theirs
}
export function namesUsed(code: string): Set<string> {
  return cached(usedCache, code, namesUsedNow);
}
function namesUsedNow(code: string): Set<string> {
  const out = new Set<string>();
  const walk = (x: any): void => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) {
      x.forEach(walk);
      return;
    }
    if ((x.k === 'var' || x.k === 'con' || x.k === 'tcon' || x.k === 'pcon') && typeof x.name === 'string')
      out.add(x.name);
    if (x.k === 'instance') out.add(x.cls); // the class it is an instance of
    if (x.k === 'tcls') for (const [cls] of x.cls) out.add(cls);
    if (x.k === 'open') out.add(x.module);
    if (x.k === 'handle') for (const o of x.ops ?? []) out.add(o.op);
    if (x.k === 'sig' || x.k === 'def') out.add(x.name); // a signature and its definition go together
    for (const [k, v] of Object.entries(x)) if (k !== 'at') walk(v);
  };
  cellItems(code).forEach(walk);
  return out;
}

/** The names a cell defines, without running it. */
export function definedNames(code: string): Set<string> {
  return cached(definedCache, code, c => new Set(cellItems(c).flatMap(itemDefines)));
}

/** The free names of items: used, but bound neither by the items themselves nor locally (parameters,
 *  let, match arms, handler clauses). Exact, as the parser sees the code. */
export function freeNames(items: Item[]): Set<string> {
  const free = new Set<string>();
  const top = new Set(items.flatMap(itemDefines));
  const patNames = (p: Pat, into: Set<string>): void => {
    switch (p.k) {
      case 'pvar':
        into.add(p.name);
        return;
      case 'pcon':
        // a constructor matched in a pattern is used (its type's cell comes first)
        if (!top.has(p.name) && !into.has(p.name.split('.')[0])) free.add(p.name);
        p.args.forEach(a => patNames(a, into));
        return;
      case 'plist':
        p.items.forEach(a => patNames(a, into));
        if (p.rest) into.add(p.rest);
        return;
      case 'prec':
        p.fields.forEach(([, f]) => patNames(f, into));
        return;
    }
  };
  const bind = (bound: Set<string>, pats: Pat[]) => {
    const b = new Set(bound);
    pats.forEach(p => patNames(p, b));
    return b;
  };
  const use = (name: string, bound: Set<string>) => {
    const head = name.split('.')[0];
    if (!bound.has(head) && !top.has(name)) free.add(name);
  };
  /** the type names and classes a type mentions (Shape, geo.Box, Additive a => ...) are used too */
  const typeUses = (t: TypeAst | undefined): void => {
    if (!t || typeof t !== 'object') return;
    if (t.k === 'tcon' && !top.has(t.name)) free.add(t.name);
    if (t.k === 'tcls') for (const [cls] of t.cls) if (!top.has(cls)) free.add(cls);
    for (const v of Object.values(t))
      if (Array.isArray(v)) v.forEach(x => (Array.isArray(x) ? x.forEach(y => typeUses(y)) : typeUses(x)));
      else if (v && typeof v === 'object' && 'k' in v) typeUses(v as TypeAst);
  };
  const expr = (e: Expr, bound: Set<string>): void => {
    switch (e.k) {
      case 'var':
      case 'con':
        use(e.name, bound);
        return;
      case 'open':
        // stats.( ... ): the module is used; inside, free names may be the module's (counted as used too)
        use(e.module, bound);
        expr(e.body, bound);
        return;
      case 'lam':
        expr(e.body, bind(bound, e.params));
        return;
      case 'let':
        expr(e.value, bound);
        expr(e.body, bind(bound, [e.pat]));
        return;
      case 'match':
        expr(e.scrut, bound);
        for (const a of e.arms) {
          const b = bind(bound, [a.pat]);
          if (a.guard) expr(a.guard, b);
          expr(a.body, b);
        }
        return;
      case 'handler': {
        const state = new Set(bound);
        (e.params ?? []).forEach(p => {
          expr(p.init, bound);
          state.add(p.name);
        });
        if (e.ret) expr(e.ret.body, bind(state, [e.ret.pat]));
        for (const o of e.ops) {
          use(o.op, bound);
          expr(o.body, bind(state, [o.pat]));
        }
        return;
      }
      case 'handle': {
        expr(e.body, bound);
        if (e.using) expr(e.using, bound);
        if (e.ret) expr(e.ret.body, bind(bound, [e.ret.pat]));
        for (const o of e.ops) expr(o.body, bind(bound, [o.pat]));
        return;
      }
      case 'resume':
        expr(e.e, bound);
        (e.updates ?? []).forEach(u => expr(u.value, bound));
        return;
      default:
        for (const [k, v] of Object.entries(e)) {
          if (k === 'at' || k === 'ty') continue;
          if (Array.isArray(v))
            v.forEach(x => {
              if (Array.isArray(x)) x.forEach(y => y && typeof y === 'object' && 'k' in y && expr(y as Expr, bound));
              else if (x && typeof x === 'object' && 'k' in x) expr(x as Expr, bound);
              else if (x && typeof x === 'object' && 'value' in x) expr((x as { value: Expr }).value, bound);
            });
          else if (v && typeof v === 'object' && 'k' in v) expr(v as Expr, bound);
        }
    }
  };
  for (const it of items) {
    switch (it.k) {
      case 'def':
        expr(it.body, bind(new Set([it.name]), it.params));
        break;
      case 'bind':
        expr(it.expr, new Set());
        break;
      case 'expr':
        expr(it.expr, new Set());
        break;
      case 'law':
        expr(it.body, new Set(it.params.map(p => p.name)));
        it.params.forEach(p => typeUses(p.ty));
        break;
      case 'sig':
        typeUses(it.ty);
        break;
      case 'type':
        it.ctors.forEach(c => c.args.forEach(typeUses));
        break;
      case 'effect':
        it.ops.forEach(o => typeUses(o.ty));
        break;
      case 'class':
        it.methods.forEach(m => typeUses(m.ty));
        for (const l of it.laws) expr(l.body, new Set(l.params.map(p => p.name)));
        break;
      case 'instance':
        // the class, the type, and what the method bodies call
        if (!top.has(it.cls)) free.add(it.cls);
        typeUses(it.ty);
        for (const d of it.defs) expr(d.body, bind(new Set(), d.params));
        break;
      case 'proof': {
        const ps = new Set(it.params.map(p => p.name));
        [it.lhs, it.rhs, ...(it.steps ?? [])].forEach(e => expr(e, ps));
        for (const c of it.cases ?? []) {
          const b = bind(new Set(ps), [c.pat]);
          c.steps.forEach(e => expr(e, b));
        }
        break;
      }
    }
  }
  return free;
}

/** The items of a cell, or the first parse error. */
function parseCell(code: string): Item[] {
  const out: Item[] = [];
  for (const [line0, raw] of splitItems(code)) {
    const text = endsInQuestion(raw) ? withoutQuestion(raw) : raw;
    out.push(parseItem(text, line0));
  }
  return out;
}

/** Built-ins whose type has IO: a cell that calls one (or binds with <-) has effects. */
let IO_NAMES: Set<string> | undefined;
const ioNames = () => (IO_NAMES ??= new Set(BUILTINS.filter(b => /\bIO\b/.test(b[1])).map(b => b[0])));

/** What the cell graph needs to know about a cell (jupyterlab-reactive's protocol, "facts"), from its source:
 *  the names it defines and the free names it uses (a module alias counts as used when a qualified name
 *  is), whether it has effects (binds with <-, or calls a built-in with IO), and whether it changes what
 *  every later cell sees without naming it (a % setting, an instance). */
export function cellFacts(code: string): {
  defines: string[];
  uses: string[];
  effectful: boolean;
  global: boolean;
  error: string | null;
} {
  const trimmed = code.trimStart();
  let setting = false;
  if (trimmed.startsWith('%')) {
    // a setting line (%notes off) or %proofs: the rest of the cell runs as usual, so its names count like any cell's
    // (the line stays blank, so errors keep their lines)
    if (/^%(types|units|notes|values|sourcemaps|proofs)\b/.test(trimmed)) {
      setting = !trimmed.startsWith('%proofs');
      code = code.replace(/^\s*%[^\n]*/, m => m.replace(/[^\n]/g, ' '));
    } else {
      // another magic: effects of its own; what %type, %js or %why look at must run first
      const uses = [...freeNames(cellItems(code))].sort();
      return { defines: [], uses, effectful: true, global: false, error: null };
    }
  }
  let items: Item[];
  try {
    items = parseCell(code);
  } catch (e) {
    return { defines: [], uses: [], effectful: true, global: false, error: e instanceof Error ? e.message : String(e) };
  }
  const defines = [...new Set(items.flatMap(itemDefines))];
  const used = new Set<string>();
  for (const n of freeNames(items)) {
    used.add(n);
    const dot = n.indexOf('.');
    if (dot > 0) used.add(n.slice(0, dot));
  }
  const io = ioNames();
  const effectful = items.some(it => it.k === 'bind') || [...used].some(n => io.has(n));
  const global = setting || items.some(it => it.k === 'instance');
  return { defines, uses: [...used].sort(), effectful, global, error: null };
}
