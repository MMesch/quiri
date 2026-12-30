// A light reader of TypeScript declaration files (.d.ts): a syntactic parser of the declaration
// subset plus a resolver for imports and re-exports across files. No TypeScript compiler.
// It maps exported functions and constants to qurio types and generates curried JS wrappers.
//
//   number, string, boolean, void     -> Num, Str, Bool, Unit
//   T[], Array<T>, readonly T[]       -> List T          (JS arrays, no conversion)
//   { a: T; b: U } / interfaces       -> { a : T, b : U } (plain objects, no conversion)
//   T | undefined | null              -> Opt T           (converted at the boundary)
//   (x: A) => B                       -> A -> B          (callbacks uncurried at the boundary)
//   Promise<T>                        -> Promise T
//   generics <T>                      -> type variables
//   anything else                     -> Js              (opaque)
// TypeScript says nothing about effects: every function gets <IO> unless imported `pure`.
import type { EffAst, TypeAst } from './syntax.js';

type TsType =
  | { k: 'kw'; name: string }
  | { k: 'ref'; name: string; args: TsType[] }
  | { k: 'arr'; el: TsType }
  | { k: 'fn'; params: TsParam[]; ret: TsType }
  | { k: 'obj'; props: { name: string; type: TsType; opt: boolean }[]; opaque: boolean }
  | { k: 'union'; types: TsType[] }
  | { k: 'tuple'; els: TsType[] }
  | { k: 'lit'; v: string }
  | { k: 'any' };
interface TsParam {
  name: string;
  type: TsType;
  opt: boolean;
  rest: boolean;
}
type Decl =
  | { k: 'fn'; tparams: string[]; params: TsParam[]; ret: TsType }
  | { k: 'const'; type: TsType }
  | { k: 'alias'; tparams: string[]; type: TsType }
  | { k: 'other' };
interface Mod {
  decls: Map<string, Decl[]>;
  imports: Map<string, { from: string; name: string }>;
  exports: Map<string, { local?: string; from?: string; name?: string }>;
  stars: string[];
}

// ---------------------------------------------------------------- tokenizer
const PUNCT = [
  '=>',
  '...',
  '{',
  '}',
  '(',
  ')',
  '[',
  ']',
  '<',
  '>',
  ',',
  ';',
  ':',
  '?',
  '|',
  '&',
  '=',
  '.',
  '*',
  '@',
  '!',
  '-',
  '+'
];
function tokenize(s: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      const j = s.indexOf('*/', i + 2);
      i = j < 0 ? s.length : j + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === '\\' ? 2 : 1;
      out.push(s.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    const m = /^[A-Za-z_$][\w$]*|^[0-9][\w.]*/.exec(s.slice(i, i + 200));
    if (m) {
      out.push(m[0]);
      i += m[0].length;
      continue;
    }
    const p = PUNCT.find(q => s.startsWith(q, i)) ?? c;
    out.push(p);
    i += p.length;
  }
  return out;
}
const unquote = (t: string) => t.slice(1, -1);
const isName = (t?: string) => !!t && /^[A-Za-z_$][\w$]*$/.test(t);

// ---------------------------------------------------------------- parser
class P {
  i = 0;
  constructor(public t: string[]) {}
  get p() {
    return this.t[this.i];
  }
  at(v: string, n = 0) {
    return this.t[this.i + n] === v;
  }
  eat(v: string) {
    if (this.at(v)) {
      this.i++;
      return true;
    }
    return false;
  }
  next() {
    return this.t[this.i++];
  }
  end() {
    return this.i >= this.t.length;
  }
  /** skip a balanced group starting at the current opening token */
  skipGroup() {
    const open = this.p,
      close = ({ '{': '}', '(': ')', '[': ']', '<': '>' } as any)[open];
    let d = 0;
    do {
      if (this.p === open) d++;
      else if (this.p === close) d--;
      this.i++;
    } while (d > 0 && !this.end());
  }
  /** skip to the end of a statement */
  skipStatement() {
    while (!this.end()) {
      if (this.p === ';') {
        this.i++;
        return;
      }
      if (this.p === '{') {
        this.skipGroup();
        if (this.at(';')) this.i++;
        return;
      }
      if ('([<'.includes(this.p)) {
        this.skipGroup();
        continue;
      }
      this.i++;
    }
  }
  tparams(): string[] {
    const names: string[] = [];
    if (!this.at('<')) return names;
    this.i++;
    let d = 0,
      expectName = true;
    while (!this.end()) {
      const t = this.next();
      if (t === '<' || t === '(' || t === '{' || t === '[') d++;
      else if (t === ')' || t === '}' || t === ']') d--;
      else if (t === '>') {
        if (d === 0) break;
        d--;
      } else if (t === ',' && d === 0) {
        expectName = true;
        continue;
      } else if (expectName && d === 0 && isName(t)) names.push(t);
      expectName = false;
    }
    return names;
  }
  params(): TsParam[] {
    const ps: TsParam[] = [];
    this.eat('(');
    while (!this.end() && !this.at(')')) {
      const rest = this.eat('...');
      let name = '_';
      if (this.at('{') || this.at('[')) this.skipGroup();
      else name = this.next();
      const opt = this.eat('?');
      const type = this.eat(':') ? this.type() : ({ k: 'any' } as TsType);
      if (this.eat('=')) this.skipValue();
      ps.push({ name, type, opt, rest });
      if (!this.eat(',')) break;
    }
    this.eat(')');
    return ps.filter(p => p.name !== 'this');
  }
  skipValue() {
    while (!this.end() && !this.at(',') && !this.at(')')) {
      if ('([{<'.includes(this.p)) this.skipGroup();
      else this.i++;
    }
  }

  type(): TsType {
    const t = this.union();
    if (this.at('extends')) {
      // conditional type: T extends U ? X : Y
      this.i++;
      this.union();
      this.eat('?');
      this.type();
      this.eat(':');
      this.type();
      return { k: 'any' };
    }
    return t;
  }
  union(): TsType {
    this.eat('|');
    const ts = [this.inter()];
    while (this.eat('|')) ts.push(this.inter());
    return ts.length === 1 ? ts[0] : { k: 'union', types: ts };
  }
  inter(): TsType {
    this.eat('&');
    const ts = [this.postfix()];
    while (this.eat('&')) ts.push(this.postfix());
    if (ts.length === 1) return ts[0];
    if (ts.every(t => t.k === 'obj' && !t.opaque))
      return { k: 'obj', props: ts.flatMap(t => (t as any).props), opaque: false };
    return { k: 'any' };
  }
  postfix(): TsType {
    let t = this.primary();
    while (this.at('[')) {
      if (this.at(']', 1)) {
        this.i += 2;
        t = { k: 'arr', el: t };
      } else {
        this.skipGroup();
        t = { k: 'any' };
      } // indexed access
    }
    return t;
  }
  primary(): TsType {
    const p = this.p;
    if (p === 'readonly' || p === 'unique') {
      this.i++;
      return this.postfix();
    }
    if (p === 'keyof' || p === 'typeof' || p === 'infer') {
      this.i++;
      this.postfix();
      return { k: 'any' };
    }
    if (p === 'new' || p === 'abstract') {
      this.i++;
      if (this.at('new')) this.i++;
      this.tparams();
      this.params();
      this.eat('=>');
      this.type();
      return { k: 'any' };
    }
    if (p === '<') {
      const tps = this.tparams();
      return this.fnType(tps);
    }
    if (p === '(') {
      // a function type if the matching ) is followed by =>
      let j = this.i,
        d = 0;
      do {
        if (this.t[j] === '(') d++;
        else if (this.t[j] === ')') d--;
        j++;
      } while (d > 0 && j < this.t.length);
      if (this.t[j] === '=>') return this.fnType([]);
      this.i++;
      const t = this.type();
      this.eat(')');
      return t;
    }
    if (p === '{') return this.objType();
    if (p === '[') {
      this.i++;
      const els: TsType[] = [];
      while (!this.end() && !this.at(']')) {
        this.eat('...');
        if (isName(this.p) && (this.at(':', 1) || this.at('?', 1))) {
          this.i++;
          this.eat('?');
          this.eat(':');
        }
        els.push(this.type());
        this.eat('?');
        if (!this.eat(',')) break;
      }
      this.eat(']');
      return { k: 'tuple', els };
    }
    if (p?.[0] === '"' || p?.[0] === "'" || p?.[0] === '`' || /^[0-9]/.test(p ?? '') || p === '-') {
      if (p === '-') this.i++;
      this.i++;
      return { k: 'lit', v: p };
    }
    if (
      [
        'number',
        'string',
        'boolean',
        'void',
        'undefined',
        'null',
        'any',
        'unknown',
        'never',
        'object',
        'bigint',
        'symbol',
        'true',
        'false',
        'this'
      ].includes(p)
    ) {
      this.i++;
      return p === 'true' || p === 'false' ? { k: 'kw', name: 'boolean' } : { k: 'kw', name: p };
    }
    if (isName(p)) {
      let name = this.next();
      while (this.at('.') && isName(this.t[this.i + 1])) {
        this.i++;
        name += '.' + this.next();
      }
      const args: TsType[] = [];
      if (this.at('<')) {
        this.i++;
        while (!this.end() && !this.at('>')) {
          args.push(this.type());
          if (!this.eat(',')) break;
        }
        this.eat('>');
      }
      return { k: 'ref', name, args };
    }
    this.i++;
    return { k: 'any' };
  }
  fnType(_tparams: string[]): TsType {
    const params = this.params();
    this.eat('=>');
    return { k: 'fn', params, ret: this.type() };
  }
  objType(): TsType {
    this.eat('{');
    const props: { name: string; type: TsType; opt: boolean }[] = [];
    let opaque = false;
    while (!this.end() && !this.at('}')) {
      if (this.eat(';') || this.eat(',')) continue;
      this.eat('readonly');
      if (this.at('[') || this.at('(') || this.at('<') || this.at('new')) {
        // index, call or construct signatures
        opaque = true;
        if (this.at('[')) {
          this.skipGroup();
          this.eat('?');
          if (this.eat(':')) this.type();
        } else {
          this.eat('new'); // a constructor signature: read like a method
          this.tparams();
          this.params();
          if (this.eat(':')) this.type();
        }
        continue;
      }
      if (this.at('-') || this.at('+')) {
        this.i++;
        continue;
      }
      let name = this.next();
      if (name?.[0] === '"' || name?.[0] === "'") name = unquote(name);
      const opt = this.eat('?');
      if (this.at('(') || this.at('<')) {
        // method: a function-typed property
        const tps = this.tparams();
        const params = this.params();
        const ret = this.eat(':') ? this.type() : ({ k: 'any' } as TsType);
        props.push({ name, type: { k: 'fn', params, ret }, opt: true }); // methods need `this`: left out
        void tps;
        continue;
      }
      const type = this.eat(':') ? this.type() : ({ k: 'any' } as TsType);
      props.push({ name, type, opt });
    }
    this.eat('}');
    return { k: 'obj', props, opaque };
  }

  module(): Mod {
    const m: Mod = { decls: new Map(), imports: new Map(), exports: new Map(), stars: [] };
    const add = (n: string, d: Decl) => m.decls.set(n, [...(m.decls.get(n) ?? []), d]);
    while (!this.end()) {
      if (this.eat(';')) continue;
      let exported = false;
      if (this.at('export')) {
        this.i++;
        exported = true;
        if (this.eat('default')) {
          if (isName(this.p) && this.at(';', 1)) {
            m.exports.set('default', { local: this.next() });
            this.eat(';');
            continue;
          }
          if (this.at('function')) {
            this.i++;
            const name = isName(this.p) && !this.at('(') ? this.next() : '$default';
            this.declFn(name, add);
            m.exports.set('default', { local: name });
            continue;
          }
          this.skipStatement();
          continue;
        }
        if (this.eat('=')) {
          if (isName(this.p)) m.exports.set('default', { local: this.p });
          this.skipStatement();
          continue;
        }
        if (this.at('*')) {
          this.i++;
          if (this.eat('as')) {
            this.next();
            this.skipStatement();
            continue;
          }
          this.eat('from');
          m.stars.push(unquote(this.next()));
          this.eat(';');
          continue;
        }
        this.eat('type');
        if (this.at('{')) {
          this.i++;
          const items: [string, string][] = [];
          while (!this.end() && !this.at('}')) {
            this.eat('type');
            const local = this.next();
            const as = this.eat('as') ? this.next() : local;
            items.push([local, as]);
            if (!this.eat(',')) break;
          }
          this.eat('}');
          const from = this.eat('from') ? unquote(this.next()) : undefined;
          for (const [local, as] of items) m.exports.set(as, from ? { from, name: local } : { local });
          this.eat(';');
          continue;
        }
      }
      if (this.at('import')) {
        this.i++;
        this.eat('type');
        const names: [string, string][] = [];
        if (isName(this.p) && this.p !== 'from') {
          names.push(['default', this.next()]);
          this.eat(',');
        }
        if (this.at('*')) {
          this.i++;
          this.eat('as');
          names.push(['*', this.next()]);
        }
        if (this.at('{')) {
          this.i++;
          while (!this.end() && !this.at('}')) {
            this.eat('type');
            const n = this.next();
            names.push([n, this.eat('as') ? this.next() : n]);
            if (!this.eat(',')) break;
          }
          this.eat('}');
        }
        if (this.eat('from')) {
          const from = unquote(this.next());
          for (const [name, local] of names) m.imports.set(local, { from, name });
        }
        this.skipStatement();
        continue;
      }
      this.eat('declare');
      const kw = this.p;
      if (kw === 'function') {
        this.i++;
        const name = this.next();
        this.declFn(name, add);
        if (exported) m.exports.set(name, { local: name });
        continue;
      }
      if (kw === 'const' || kw === 'let' || kw === 'var') {
        this.i++;
        const name = this.next();
        const type = this.eat(':') ? this.type() : ({ k: 'any' } as TsType);
        add(name, { k: 'const', type });
        if (exported) m.exports.set(name, { local: name });
        this.skipStatement();
        continue;
      }
      if (kw === 'interface') {
        this.i++;
        const name = this.next();
        const tparams = this.tparams();
        while (!this.end() && !this.at('{')) this.i++; // extends ... (left out)
        add(name, { k: 'alias', tparams, type: this.objType() });
        if (exported) m.exports.set(name, { local: name });
        continue;
      }
      if (kw === 'type' && isName(this.t[this.i + 1])) {
        this.i++;
        const name = this.next();
        const tparams = this.tparams();
        this.eat('=');
        add(name, { k: 'alias', tparams, type: this.type() });
        if (exported) m.exports.set(name, { local: name });
        this.eat(';');
        continue;
      }
      if (['class', 'namespace', 'module', 'enum', 'abstract', 'global'].includes(kw)) {
        this.i++;
        const name = this.p;
        while (!this.end() && !this.at('{') && !this.at(';')) this.i++;
        if (this.at('{')) this.skipGroup();
        if (isName(name)) add(name, { k: 'other' });
        if (exported && isName(name)) m.exports.set(name, { local: name });
        continue;
      }
      this.skipStatement();
    }
    return m;
  }
  declFn(name: string, add: (n: string, d: Decl) => void) {
    const tparams = this.tparams();
    const params = this.params();
    const ret = this.eat(':') ? this.type() : ({ k: 'kw', name: 'void' } as TsType);
    if (this.at('{')) this.skipGroup();
    this.eat(';');
    add(name, { k: 'fn', tparams, params, ret });
  }
}

// ---------------------------------------------------------------- resolution and mapping
export interface JsExport {
  name: string;
  type: TypeAst;
  wrap: string;
}
export type Loader = (path: string) => Promise<string | undefined>;

function join(base: string, rel: string): string {
  if (/^[a-z]+:/.test(rel)) return rel;
  if (/^[a-z]+:/.test(base)) return new URL(rel, base).href;
  const parts = base.split('/').slice(0, -1);
  for (const p of rel.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

export async function readDts(
  entry: string,
  load: Loader,
  pure: boolean
): Promise<{ exports: JsExport[]; skipped: string[] }> {
  const mods = new Map<string, Mod | null>();
  const getMod = async (path: string): Promise<[string, Mod] | undefined> => {
    const candidates = /\.d\.[mc]?ts$/.test(path)
      ? [path]
      : [path.replace(/\.[mc]?js$/, '') + '.d.ts', path.replace(/\.[mc]?js$/, '') + '.d.mts', path + '/index.d.ts'];
    for (const c of candidates) {
      if (mods.has(c)) {
        const m = mods.get(c);
        if (m) return [c, m];
        continue;
      }
      const text = await load(c);
      if (text === undefined) {
        mods.set(c, null);
        continue;
      }
      const m = new P(tokenize(text)).module();
      mods.set(c, m);
      return [c, m];
    }
    return undefined;
  };
  // an export name of a module -> its declarations (with the module it lives in)
  const resolve = async (
    path: string,
    name: string,
    depth = 0
  ): Promise<{ path: string; mod: Mod; decls: Decl[] } | undefined> => {
    if (depth > 12) return undefined;
    const got = await getMod(path);
    if (!got) return undefined;
    const [p, mod] = got;
    const ex = mod.exports.get(name);
    if (ex?.from) return resolve(join(p, ex.from), ex.name!, depth + 1);
    if (ex?.local) return local(p, mod, ex.local, depth);
    for (const s of mod.stars) {
      const r = await resolve(join(p, s), name, depth + 1);
      if (r) return r;
    }
    return undefined;
  };
  const local = async (p: string, mod: Mod, name: string, depth: number) => {
    const decls = mod.decls.get(name);
    if (decls) return { path: p, mod, decls };
    const imp = mod.imports.get(name);
    if (imp && imp.name !== '*') return resolve(join(p, imp.from), imp.name, depth + 1);
    return undefined;
  };
  const exportNames = async (path: string, seen = new Set<string>()): Promise<string[]> => {
    const got = await getMod(path);
    if (!got || seen.has(got[0])) return [];
    seen.add(got[0]);
    const names = [...got[1].exports.keys()];
    for (const s of got[1].stars)
      names.push(...(await exportNames(join(got[0], s), seen)).filter(n => n !== 'default'));
    return [...new Set(names)];
  };

  // TS type -> qurio type (undefined: opaque Js). Type references are resolved first (async).
  const aliasCache = new Map<string, Decl | undefined>();
  const collectRefs = async (t: TsType, path: string, mod: Mod, depth: number): Promise<void> => {
    switch (t.k) {
      case 'ref': {
        const key = `${path}#${t.name}`;
        if (
          !aliasCache.has(key) &&
          !['Array', 'ReadonlyArray', 'Promise', 'PromiseLike'].includes(t.name) &&
          depth < 6
        ) {
          const r = await local(path, mod, t.name, 0);
          const d = r?.decls.find(d => d.k === 'alias');
          aliasCache.set(key, d);
          if (d && d.k === 'alias' && r) {
            aliasPaths.set(key, [r.path, r.mod]);
            await collectRefs(d.type, r.path, r.mod, depth + 1);
          }
        }
        for (const a of t.args) await collectRefs(a, path, mod, depth);
        return;
      }
      case 'arr':
        return collectRefs(t.el, path, mod, depth);
      case 'fn':
        for (const p of t.params) await collectRefs(p.type, path, mod, depth);
        return collectRefs(t.ret, path, mod, depth);
      case 'obj':
        for (const p of t.props) await collectRefs(p.type, path, mod, depth);
        return;
      case 'union':
        for (const u of t.types) await collectRefs(u, path, mod, depth);
        return;
      case 'tuple':
        for (const e of t.els) await collectRefs(e, path, mod, depth);
        return;
    }
  };
  const aliasPaths = new Map<string, [string, Mod]>();

  const exports: JsExport[] = [];
  const skipped: string[] = [];
  for (const name of await exportNames(entry)) {
    if (name === 'default' || !/^[a-z_][A-Za-z0-9_]*$/.test(name)) {
      if (name !== 'default') skipped.push(name);
      continue;
    }
    const r = await resolve(entry, name);
    const d = r?.decls.find(d => d.k === 'fn' || d.k === 'const');
    if (!r || !d) {
      skipped.push(name);
      continue;
    }
    if (d.k === 'fn') for (const p of d.params) await collectRefs(p.type, r.path, r.mod, 0);
    if (d.k === 'fn') await collectRefs(d.ret, r.path, r.mod, 0);
    if (d.k === 'const') await collectRefs(d.type, r.path, r.mod, 0);
    const conv = new Converter(r.path, aliasCache, aliasPaths, d.k === 'fn' ? d.tparams : [], pure);
    const ex = d.k === 'fn' ? conv.fnExport(name, d) : conv.constExport(name, d.type);
    if (ex) exports.push(ex);
    else skipped.push(name);
  }
  return { exports: exports.sort((a, b) => a.name.localeCompare(b.name)), skipped };
}

class Converter {
  private tvars = new Map<string, string>();
  private eff: EffAst;
  constructor(
    private path: string,
    private aliases: Map<string, Decl | undefined>,
    private aliasPaths: Map<string, [string, Mod]>,
    tparams: string[],
    pure: boolean
  ) {
    tparams.forEach((t, i) => this.tvars.set(t, String.fromCharCode(97 + (i % 26)) + (i >= 26 ? i : '')));
    this.eff = { labels: pure ? [] : ['IO'], tail: 'e' };
  }
  private js(): TypeAst {
    return { k: 'tcon', name: 'Js', args: [] };
  }
  /** the qurio type, and whether values need the Opt conversion */
  conv(t: TsType, path = this.path, depth = 0): TypeAst {
    if (depth > 8) return this.js();
    switch (t.k) {
      case 'kw':
        return t.name === 'number'
          ? { k: 'tcon', name: 'Num', args: [] }
          : t.name === 'string'
            ? { k: 'tcon', name: 'Str', args: [] }
            : t.name === 'boolean'
              ? { k: 'tcon', name: 'Bool', args: [] }
              : t.name === 'void' || t.name === 'undefined'
                ? { k: 'tcon', name: 'Unit', args: [] }
                : this.js();
      case 'arr':
        return { k: 'tcon', name: 'List', args: [this.conv(t.el, path, depth + 1)] };
      case 'tuple': {
        const els = t.els.map(e => this.conv(e, path, depth + 1));
        return els.length && els.every(e => JSON.stringify(e) === JSON.stringify(els[0]))
          ? { k: 'tcon', name: 'List', args: [els[0]] }
          : this.js();
      }
      case 'ref': {
        if (this.tvars.has(t.name)) return { k: 'tvar', name: this.tvars.get(t.name)! };
        if ((t.name === 'Array' || t.name === 'ReadonlyArray') && t.args.length === 1)
          return { k: 'tcon', name: 'List', args: [this.conv(t.args[0], path, depth + 1)] };
        if ((t.name === 'Promise' || t.name === 'PromiseLike') && t.args.length === 1)
          return { k: 'tcon', name: 'Promise', args: [this.conv(t.args[0], path, depth + 1)] };
        const key = `${path}#${t.name}`;
        const d = this.aliases.get(key);
        if (d && d.k === 'alias' && d.tparams.length === 0)
          return this.conv(d.type, this.aliasPaths.get(key)?.[0] ?? path, depth + 1);
        return this.js();
      }
      case 'obj': {
        if (t.opaque) return this.js();
        const fields: [string, TypeAst][] = [];
        for (const p of t.props)
          if (!p.opt && p.type.k !== 'fn') fields.push([p.name, this.conv(p.type, path, depth + 1)]);
        return fields.length ? { k: 'trec', fields } : this.js();
      }
      case 'union': {
        const rest = t.types.filter(u => !(u.k === 'kw' && (u.name === 'undefined' || u.name === 'null')));
        if (rest.length === 1 && rest.length < t.types.length) return this.js(); // nested optional: opaque
        if (rest.every(u => u.k === 'lit' && /^["'`]/.test(u.v))) return { k: 'tcon', name: 'Str', args: [] };
        if (rest.every(u => u.k === 'lit' && !/^["'`]/.test(u.v))) return { k: 'tcon', name: 'Num', args: [] };
        if (rest.length === 1) return this.conv(rest[0], path, depth + 1);
        return this.js();
      }
      case 'fn': {
        const ps = t.params.filter(p => !p.opt && !p.rest);
        let r = this.conv(t.ret, path, depth + 1);
        if (!ps.length) return { k: 'tfun', from: { k: 'tcon', name: 'Unit', args: [] }, eff: this.eff, to: r };
        ps.slice()
          .reverse()
          .forEach((p, i) => {
            r = { k: 'tfun', from: this.conv(p.type, path, depth + 1), eff: i === 0 ? this.eff : undefined, to: r };
          });
        return r;
      }
      default:
        return this.js();
    }
  }
  /** a top-level union with undefined/null: Opt of the rest */
  private optional(t: TsType): TsType | undefined {
    if (t.k !== 'union') return undefined;
    const rest = t.types.filter(u => !(u.k === 'kw' && (u.name === 'undefined' || u.name === 'null')));
    return rest.length === 1 && rest.length < t.types.length ? rest[0] : undefined;
  }
  /** JS that converts a qurio value to the TS parameter's shape */
  private argConv(t: TsType): (v: string) => string {
    if (t.k === 'fn') {
      const n = t.params.filter(p => !p.opt && !p.rest).length;
      if (n === 0) return v => `(()=>${v}(void 0))`;
      const as = Array.from({ length: n }, (_, i) => `a${i}`);
      return v => `((${as.join(',')})=>${v}${as.map(a => `(${a})`).join('')})`;
    }
    // a package may change an array it is given; qurio's lists never change, and may be shared: it gets a copy
    if (t.k === 'arr' || (t.k === 'ref' && t.name === 'Array')) return v => `${v}.slice()`;
    return v => v;
  }
  fnExport(name: string, d: Extract<Decl, { k: 'fn' }>): JsExport {
    const ps = d.params.filter(p => !p.opt && !p.rest);
    const opt = this.optional(d.ret);
    let ret = opt ? ({ k: 'tcon', name: 'Opt', args: [this.conv(opt)] } as TypeAst) : this.conv(d.ret);
    const call = `m[${JSON.stringify(name)}](${ps.map((p, i) => this.argConv(p.type)(`x${i}`)).join(',')})`;
    const body = opt ? `(v=>v==null?$rt.None:$rt.Some(v))(${call})` : call;
    if (!ps.length)
      return {
        name,
        type: { k: 'tfun', from: { k: 'tcon', name: 'Unit', args: [] }, eff: this.eff, to: ret },
        wrap: `_=>${body}`
      };
    ps.slice()
      .reverse()
      .forEach((p, i) => {
        ret = { k: 'tfun', from: this.conv(p.type), eff: i === 0 ? this.eff : undefined, to: ret };
      });
    return { name, type: ret, wrap: `${ps.map((_, i) => `x${i}=>`).join('')}${body}` };
  }
  constExport(name: string, t: TsType): JsExport {
    return { name, type: this.conv(t), wrap: `m[${JSON.stringify(name)}]` };
  }
}
