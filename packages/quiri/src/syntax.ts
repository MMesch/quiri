// quiri syntax: tokens, AST, and a hand-written parser (Pratt for operators).
//
// A cell is a sequence of top-level items. An item starts at column 0; indented lines (and lines
// starting with | ) ] } , -> then else in with) continue it. Inside an item newlines are
// whitespace, so expressions span lines freely.

export interface Pos {
  line: number;
  col: number;
}
export class QuiriError extends Error {
  constructor(
    msg: string,
    public at?: Pos,
    public kind = 'SyntaxError'
  ) {
    super(msg);
  }
}

// ---------------------------------------------------------------- tokens
export type TokKind = 'id' | 'up' | 'num' | 'str' | 'op' | 'kw' | 'bt' | 'acc' | 'eof' | 'comment' | 'err';
/** A token: its kind, its value, where it starts (line and column, from 1), and its offsets in the source. */
export interface Tok {
  k: TokKind;
  v: string;
  at: Pos;
  s: number;
  e: number;
}

const KEYWORDS = new Set([
  'let',
  'have',
  'in',
  'if',
  'then',
  'else',
  'match',
  'with',
  'handle',
  'handler',
  'resume',
  'return',
  'type',
  'effect',
  'import',
  'js',
  'as',
  'pure',
  'true',
  'false',
  'without',
  'where',
  'law',
  'implies',
  'class',
  'instance',
  'proof'
]);
const OPS = [
  ':=',
  '<-',
  '->',
  '=>',
  '|>',
  '>>',
  '++',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '..',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '?',
  '=',
  '|',
  ':',
  '.',
  ',',
  ';',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  '\\'
];

/** The one lexer: the parser, the editor's colours, showing types on tap and the notebook tools all use it.
 *  tolerant: never throw (code being typed): what cannot be read becomes an 'err' token. comments: keep them. */
export function lex(src: string, line0 = 0, opts: { tolerant?: boolean; comments?: boolean } = {}): Tok[] {
  const toks: Tok[] = [];
  let i = 0,
    line = line0,
    ls = 0;
  const at = (): Pos => ({ line: line + 1, col: i - ls + 1 });
  const push = (k: TokKind, v: string, p: Pos, s: number, e: number) => {
    toks.push({ k, v, at: p, s, e });
    i = e;
  };
  const fail = (msg: string, p: Pos, s: number, e: number): void => {
    if (!opts.tolerant) throw new QuiriError(msg, p);
    push('err', src.slice(s, e), p, s, e);
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') {
      i++;
      line++;
      ls = i;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    const p = at(),
      s0 = i;
    if (c === '-' && src[i + 1] === '-') {
      let j = i;
      while (j < src.length && src[j] !== '\n') j++;
      if (opts.comments) push('comment', src.slice(i, j), p, i, j);
      else i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9][0-9_]*(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(src.slice(i))!;
      if (src[i + m[0].length] === 'i' && !/[A-Za-z0-9_']/.test(src[i + m[0].length + 1] ?? '')) {
        push('num', m[0].replace(/_/g, '') + 'i', p, i, i + m[0].length + 1);
        continue;
      } // an imaginary number: 2i
      push('num', m[0].replace(/_/g, ''), p, i, i + m[0].length);
      continue;
    }
    if (/[a-z_]/.test(c) || /[A-Z]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_']*/.exec(src.slice(i))!;
      const v = m[0];
      push(KEYWORDS.has(v) ? 'kw' : /[A-Z]/.test(c) ? 'up' : 'id', v, p, i, i + v.length);
      continue;
    }
    if (c === '"') {
      let j = i + 1,
        str = '',
        bad = false;
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\') {
          const e = src[++j];
          str += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          j++;
        } else {
          if (src[j] === '\n') {
            bad = true;
            break;
          }
          str += src[j++];
        }
      }
      if (bad || j >= src.length) {
        fail('unterminated string', p, s0, j);
        continue;
      }
      push('str', str, p, i, j + 1);
      continue;
    }
    if (c === '`') {
      // `f` : a named function used between its two arguments
      const m = /^`([a-z_][A-Za-z0-9_']*(\.[A-Za-z_][A-Za-z0-9_']*)?)`/.exec(src.slice(i));
      if (!m) {
        fail('expected a function name between backticks, as in a `max` b', p, i, i + 1);
        continue;
      }
      push('bt', m[1], p, i, i + m[0].length);
      continue;
    }
    if (c === '.' && /[A-Za-z_]/.test(src[i + 1] ?? '') && (i === 0 || /[\s([{,=|>]/.test(src[i - 1]))) {
      // .mass (with a space or bracket before it) is the function \r -> r.mass
      const m = /^\.([A-Za-z_][A-Za-z0-9_']*(\.[A-Za-z_][A-Za-z0-9_']*)*)/.exec(src.slice(i))!;
      push('acc', m[1], p, i, i + m[0].length);
      continue;
    }
    if (src.startsWith('**', i)) {
      fail('for a power write ^, as in maths: x ^ 2 (not **)', p, i, i + 2);
      continue;
    }
    const op = OPS.find(o => src.startsWith(o, i));
    if (!op) {
      fail(`unexpected character '${c}'`, p, i, i + 1);
      continue;
    }
    push('op', op, p, i, i + op.length);
  }
  toks.push({ k: 'eof', v: '', at: at(), s: i, e: i });
  return toks;
}

/** Split a cell into items: [first line (0-based), text]. */
export function splitItems(src: string): [number, string][] {
  const lines = src.split('\n');
  const items: [number, string[]][] = [];
  const cont = /^(\s|\||\)|\]|\}|,|->|then\b|else\b|in\b|with\b|where\b|implies\b|--)/;
  lines.forEach((l, n) => {
    if (!l.trim()) {
      if (items.length) items[items.length - 1][1].push(l);
      return;
    }
    if (items.length && cont.test(l)) items[items.length - 1][1].push(l);
    else if (/^--/.test(l) && !items.length) return;
    else items.push([n, [l]]);
  });
  return items
    .map(([n, ls]) => [n, ls.join('\n')] as [number, string])
    .filter(([, t]) => t.replace(/--.*$/gm, '').trim());
}

// ---------------------------------------------------------------- AST
export type TypeAst =
  | { k: 'tcon'; name: string; args: TypeAst[] }
  | { k: 'tvar'; name: string }
  | { k: 'tfun'; from: TypeAst; eff?: EffAst; to: TypeAst }
  | { k: 'trec'; fields: [string, TypeAst][]; tail?: string }
  | { k: 'tref'; base: TypeAst; pred: Expr } // T where P (P speaks of 'it')
  | { k: 'tcls'; cls: [string, string][]; ty: TypeAst } // Additive a => T: a type variable in a class (classes.ts)
  | { k: 'tbind'; name: string; ty: TypeAst } // (x : T): names a parameter for later types
  | { k: 'tunit'; factors: [string, number, number][] } // Num<kg m^2/s^2>: [name, exponent n/d]
  | { k: 'tsize'; terms: [string, number, boolean][]; c: number }; // Vec (n + 1): [name, coef, unknown (?k)]
export interface EffAst {
  labels: string[];
  tail?: string;
}

export type Pat =
  | { k: 'pwild'; at: Pos; unit?: boolean; short?: boolean } // short: the parameter of \-> e
  | { k: 'pvar'; name: string; at: Pos }
  | { k: 'plit'; v: number | string | boolean; at: Pos }
  | { k: 'pcon'; name: string; args: Pat[]; at: Pos }
  | { k: 'plist'; items: Pat[]; rest?: string; at: Pos }
  | { k: 'prec'; fields: [string, Pat][]; at: Pos };

export type Expr =
  | { k: 'num'; v: number; at: Pos; imag?: boolean } // imag: 2i, an imaginary number
  | { k: 'str'; v: string; at: Pos }
  | { k: 'bool'; v: boolean; at: Pos }
  | { k: 'unit'; at: Pos }
  | { k: 'var'; name: string; at: Pos }
  | { k: 'con'; name: string; at: Pos }
  | { k: 'lam'; params: Pat[]; body: Expr; at: Pos; acc?: string }
  | { k: 'app'; fn: Expr; arg: Expr; at: Pos }
  | { k: 'let'; pat: Pat; value: Expr; body: Expr; at: Pos }
  | { k: 'if'; c: Expr; t: Expr; e: Expr; at: Pos }
  | { k: 'match'; scrut: Expr; arms: Arm[]; at: Pos }
  | { k: 'rec'; fields: [string, Expr][]; at: Pos }
  | { k: 'with'; base: Expr; fields: WithField[]; at: Pos }
  | { k: 'index'; obj: Expr; parts: IndexPart[]; at: Pos }
  | { k: 'without'; base: Expr; labels: string[]; at: Pos }
  | { k: 'field'; obj: Expr; label: string; at: Pos }
  | { k: 'open'; module: string; body: Expr; at: Pos } // stats.( mean xs ): gone after resolveModules
  | { k: 'list'; items: Expr[]; rest?: Expr; at: Pos } // [a, b] or [a, b, ..more]
  | { k: 'bin'; op: string; l: Expr; r: Expr; at: Pos }
  | { k: 'neg'; e: Expr; at: Pos }
  | {
      k: 'handle';
      eff?: string;
      body: Expr;
      ret?: { pat: Pat; body: Expr };
      ops: { op: string; pat: Pat; body: Expr; at: Pos }[];
      using?: Expr;
      usingHandler?: boolean;
      at: Pos;
    } // usingHandler: h is a function, h (\-> e)
  // a handler: a function (\-> <E | e> a) -> <e> b; params: state it keeps, given new values by resume v with s = e
  | {
      k: 'handler';
      eff?: string;
      params?: { name: string; init: Expr; at: Pos }[];
      ret?: { pat: Pat; body: Expr };
      ops: { op: string; pat: Pat; body: Expr; at: Pos; general?: boolean }[];
      at: Pos;
    }
  | { k: 'resume'; e: Expr; updates?: { name: string; value: Expr; at: Pos }[]; at: Pos }
  | { k: 'ann'; e: Expr; ty: TypeAst; at: Pos }
  // xs |> filter p ? |> map f: shows the type there (?) or, when it runs, the value too (??); span: its source text
  | { k: 'trace'; e: Expr; mode: 'type' | 'value'; span: [number, number]; at: Pos };
export interface Arm {
  pat: Pat;
  guard?: Expr;
  body: Expr;
}
/** What an index's hidden name ($ixN, for the value being indexed) stands for, as written: messages show that. */
export const indexText = new Map<string, string>();
/** One position in xs[...]: a number (from), or a slice from..to (either may be left out: from the start, to the end). */
export interface IndexPart {
  from?: Expr;
  to?: Expr;
  slice: boolean;
}
/** A field in { r with ... }: change an existing field (x = ..) or add a new one (+x = ..). */
export interface WithField {
  label: string;
  mode: 'change' | 'new';
  value: Expr;
  at: Pos;
}

export type Item =
  | { k: 'sig'; name: string; ty: TypeAst; at: Pos }
  | { k: 'def'; name: string; params: Pat[]; body: Expr; at: Pos }
  | { k: 'type'; name: string; params: string[]; ctors: { name: string; args: TypeAst[] }[]; at: Pos }
  | { k: 'effect'; name: string; ops: { name: string; ty: TypeAst }[]; at: Pos } // effect E = Op : T | Op2 : T2 (like a type and its constructors)
  | { k: 'import'; pkg: string; alias: string; pure: boolean; at: Pos }
  | { k: 'use'; module: string; alias: string; names?: string[] | '*'; at: Pos } // import stats (mean)
  | { k: 'bind'; name: string; expr: Expr; at: Pos }
  | { k: 'law'; name: string; params: { name: string; ty?: TypeAst; at: Pos }[]; body: Expr; at: Pos }
  // proof name (xs ys : List Num) : lhs == rhs, then a chain of equal terms, or one chain per case of the
  // first list parameter (an induction): | [] -> t1 == t2 == … | [x, ..rest] -> … (proofs.ts)
  | {
      k: 'proof';
      name: string;
      params: { name: string; ty?: TypeAst; at: Pos }[];
      lhs: Expr;
      rhs: Expr;
      steps?: Expr[];
      cases?: { pat: Pat; steps: Expr[]; at: Pos }[];
      at: Pos;
    }
  // class Shape a = (one per line) area : a -> Num, law positive x : area x >= 0
  | {
      k: 'class';
      name: string;
      param: string;
      methods: { name: string; ty: TypeAst; at: Pos }[];
      laws: Extract<Item, { k: 'law' }>[];
      at: Pos;
    }
  // Figure is Shape = (one per line) area f = …
  | { k: 'instance'; cls: string; ty: TypeAst; defs: Extract<Item, { k: 'def' }>[]; at: Pos }
  | { k: 'expr'; expr: Expr; at: Pos };

// ---------------------------------------------------------------- parser
const PREC: Record<string, [number, 'l' | 'r' | 'n']> = {
  '|>': [1, 'l'],
  implies: [2, 'r'],
  '||': [3, 'r'],
  '&&': [4, 'r'],
  '==': [5, 'n'],
  '!=': [5, 'n'],
  '<': [5, 'n'],
  '>': [5, 'n'],
  '<=': [5, 'n'],
  '>=': [5, 'n'],
  '>>': [9, 'r'],
  '++': [6, 'r'],
  '+': [7, 'l'],
  '-': [7, 'l'],
  '*': [8, 'l'],
  '/': [8, 'l'],
  '%': [8, 'l'],
  '`': [8, 'l'],
  '^': [10, 'r']
};

/** the last comparison's right side in a chain a < b && b <= c: the value the next comparison starts from */
function rightmost(e: Expr): Expr {
  let x = e;
  while (x.k === 'bin' && x.op === '&&') x = x.r;
  return x.k === 'bin' ? x.r : x;
}

/** types whose first arguments are sizes */
const SIZED: Record<string, number> = { Vec: 1, Matrix: 2, Size: 1 };

/** Local definitions written as lines of a block, the same way as in a notebook:
 *    hyp p q =
 *      s = p * p + q * q
 *      sqrt s
 *  become let s = p * p + q * q in sqrt s. A line is such a definition when it starts with a name (or a pattern)
 *  and = (defHead), and sits indented under a definition or a line ending in = : -> in then else ( ; its value ends where the
 *  next line at its own indentation starts, and that line is what comes after. (Under a `Shape is Shaped =` or a
 *  class, indented definitions stay what they are.) */
const OPEN = new Set(['(', '[', '{']),
  CLOSE = new Set([')', ']', '}']),
  BLOCK_AFTER = new Set(['=', ':', '->', 'in', 'then', 'else', '(']),
  HOLDS_DEFS = new Set(['class', 'instance', 'type', 'effect', 'handler']),
  HEAD_OPS = new Set(['(', ')', '[', ']', '{', '}', ',', '..']);
/** Where the = of a definition that starts at t[i] is (name or pattern, then patterns, then =, on one line), or -1:
 *  before the = at depth 0 only names, constructors, literals, brackets, commas and .. may come, never a keyword or
 *  another operator, so x == y, let x = 1 in x and resume k with s = 1 are not definitions. */
export function defHead(t: Tok[], i: number): number {
  const t0 = t[i];
  if (!t0 || !(t0.k === 'id' || (t0.k === 'op' && OPEN.has(t0.v)))) return -1;
  const line = t0.at.line;
  for (let j = i, d = 0; j < t.length; j++) {
    const x = t[j];
    if (x.k === 'eof' || x.at.line !== line) return -1;
    if (x.k === 'op') {
      if (OPEN.has(x.v)) d++;
      else if (CLOSE.has(x.v)) {
        if (--d < 0) return -1;
      } else if (d === 0) {
        if (x.v === '=') return j > i ? j : -1;
        if (!HEAD_OPS.has(x.v)) return -1;
      }
    } else if (d === 0 && !(x.k === 'id' || x.k === 'up' || x.k === 'num' || x.k === 'str')) return -1;
  }
  return -1;
}
/** The old way of defining: := is gone, so it says what to write. */
function noColonEquals(t: Tok[]): void {
  for (const x of t)
    if (x.k === 'op' && x.v === ':=')
      throw new QuiriError(
        "definitions are written with = now, as in x = 1 or f x = x * 2 (':=' is no longer used)",
        x.at
      );
}
export function blockLets(t: Tok[]): Tok[] {
  if (!t.length) return t;
  noColonEquals(t);
  const n = t.length,
    line0 = t[0].at.line;
  let any = false; // the usual case: no = below the first line
  for (let i = 1; i < n && !any; i++) any = t[i].v === '=' && t[i].k === 'op' && t[i].at.line !== line0;
  if (!any) return t;
  // one pass over the lines: where each starts, the = of the definition it starts with, the last line that opened a
  // { still open where it starts (a line inside a { opened on or below the line it sits under is a record's field),
  // whether it holds definitions of its own (Shape is Shaped =, class, instance, type, effect, handler), and its last token
  const starts: number[] = [],
    eqs: number[] = [],
    braces: number[] = [],
    owns: boolean[] = [],
    lasts: string[] = [],
    first = new Uint8Array(n),
    brackets: [string, number][] = [];
  for (let i = 0; i < n && t[i].k !== 'eof';) {
    const ln = t[i].at.line,
      k = starts.length;
    let brace = -1;
    for (const [v, at] of brackets) if (v === '{' && at > brace) brace = at;
    let j = i,
      own = false;
    for (; j < n && t[j].k !== 'eof' && t[j].at.line === ln; j++) {
      const x = t[j];
      if (x.k === 'op') {
        if (OPEN.has(x.v)) brackets.push([x.v, k]);
        else if (CLOSE.has(x.v)) brackets.pop();
      } else if ((x.k === 'id' && x.v === 'is') || (x.k === 'kw' && HOLDS_DEFS.has(x.v))) own = true;
    }
    first[i] = 1;
    starts.push(i);
    braces.push(brace);
    eqs.push(defHead(t, i));
    owns.push(own);
    lasts.push(t[j - 1].v);
    i = j;
  }
  let lets = 0;
  const before = new Map<number, Tok[]>(),
    open: number[] = []; // the lines above, one per indentation level, innermost last
  const col0 = t[0].at.col;
  for (let k = 0; k < starts.length; k++) {
    const i = starts[k],
      col = t[i].at.col;
    while (open.length && t[starts[open[open.length - 1]]].at.col >= col) open.pop();
    const up = open.length ? open[open.length - 1] : -1;
    open.push(k);
    const eq = eqs[k];
    if (k === 0 || col <= col0 || eq < 0 || up < 0 || owns[up] || braces[k] >= up) continue;
    if (!(eqs[up] >= 0 || BLOCK_AFTER.has(lasts[up]))) continue;
    // where its value ends: the next line at this indentation (or further out), or a bracket closing around it
    let end = eq + 1;
    for (let d = 0; end < n; end++) {
      const x = t[end];
      if (x.k === 'eof' || (d === 0 && first[end] && x.at.col <= col)) break;
      if (x.k === 'op') {
        if (OPEN.has(x.v)) d++;
        else if (CLOSE.has(x.v) && --d < 0) break;
      }
    }
    const x = t[end];
    if (!(x && x.k !== 'eof' && first[end] && x.at.col === col))
      throw new QuiriError(
        `after ${t[i].v} = … comes what the block gives: a line below it, at the same indentation as ${t[i].v}`,
        t[i].at
      );
    const virt = (v: string, at: Tok): Tok => ({ k: 'kw', v, at: at.at, s: at.s, e: at.s });
    (before.get(i) ?? before.set(i, []).get(i)!).push(virt('let', t[i]));
    lets++;
    (before.get(end) ?? before.set(end, []).get(end)!).unshift(virt('in', t[end]));
  }
  if (!lets) return t;
  const out: Tok[] = [];
  for (let i = 0; i < n; i++) {
    const b = before.get(i);
    if (b) for (const v of b) out.push(v);
    out.push(t[i]);
  }
  return out;
}

export class Parser {
  private i = 0;
  private t: Tok[];
  constructor(t: Tok[]) {
    this.t = blockLets(t);
  }

  private get p(): Tok {
    return this.t[this.i];
  }
  private kind(): TokKind {
    return this.t[this.i].k;
  }
  private peek(n = 1): Tok {
    return this.t[Math.min(this.i + n, this.t.length - 1)];
  }
  private is(v: string, k?: TokKind): boolean {
    const p = this.p;
    return p.v === v && (k ? p.k === k : p.k === 'op' || p.k === 'kw');
  }
  private next(): Tok {
    return this.t[this.i++];
  }
  private fail(msg: string, at = this.p.at): never {
    throw new QuiriError(msg, at);
  }
  /** a stray = : the reader may have meant a comparison, or a definition (name and patterns, then =) */
  private compareHint(): string {
    return this.p.k === 'op' && this.p.v === '='
      ? ' (to compare, write ==; a definition is a name, its parameters, then =)'
      : '';
  }
  private expect(v: string): Tok {
    if (!this.is(v))
      this.fail(
        `expected '${v}' but found ${this.p.k === 'eof' ? 'end of input' : `'${this.p.v}'`}${this.compareHint()}`
      );
    return this.next();
  }
  private expectKind(k: TokKind): Tok {
    if (this.p.k !== k) this.fail(`expected a ${k === 'num' ? 'number' : k}, found '${this.p.v}'`);
    return this.next();
  }
  private ident(): string {
    if (this.p.k !== 'id') this.fail(`expected a name, found '${this.p.v}'`);
    return this.next().v;
  }
  private label(): string {
    const p = this.p;
    if (p.k === 'id' || p.k === 'kw' || p.k === 'up') return this.next().v;
    if (p.k === 'str') return this.next().v;
    return this.fail(`expected a field name, found '${p.v}'`);
  }
  /** the parameters of a law or a proof, up to its ':' : x y (xs ys : List Num) */
  lawParams(what: string): { name: string; ty?: TypeAst; at: Pos }[] {
    const params: { name: string; ty?: TypeAst; at: Pos }[] = [];
    while (!this.is(':')) {
      const pt = this.p;
      if (pt.k === 'id') {
        this.next();
        params.push({ name: pt.v, at: pt.at });
        continue;
      }
      if (this.is('(')) {
        this.next();
        const names: Tok[] = [];
        while (this.p.k === 'id') names.push(this.next());
        if (!names.length) this.fail('expected parameter names');
        this.expect(':');
        const ty = this.type();
        this.expect(')');
        for (const n of names) params.push({ name: n.v, ty, at: n.at });
        continue;
      }
      this.fail(`expected a parameter or ':' in the ${what}, found '${pt.v}'`);
    }
    return params;
  }
  done(): void {
    if (this.p.k !== 'eof') this.fail(`unexpected '${this.p.v}'${this.compareHint()}`);
  }

  item(): Item {
    const p = this.p,
      at = p.at;
    if (this.is('type', 'kw')) return this.typeDecl();
    if (this.is('effect', 'kw')) return this.effectDecl();
    if (this.is('class', 'kw')) return this.classDecl();
    if (this.is('instance', 'kw')) {
      const c = this.t[this.i + 1],
        ty = this.t[this.i + 2];
      this.fail(
        `write the type first: ${ty?.k === 'up' ? ty.v : 'T'} is ${c?.k === 'up' ? c.v : 'C'} = (then the methods, one per line)`
      );
    }
    if (this.p.k === 'up' && this.instanceAhead()) return this.instanceDecl();
    if (this.is('proof', 'kw')) {
      this.next();
      const name = this.ident();
      const params = this.lawParams('proof');
      this.next();
      // the statement, lhs == rhs, then its cases; or, without cases, a chain lhs == t1 == … == rhs
      const chain = (): Expr[] => {
        const xs = [this.binary(6)];
        while (this.is('==')) {
          this.next();
          xs.push(this.binary(6));
        }
        return xs;
      };
      const head = chain();
      if (head.length < 2) this.fail(`a proof states an equation: proof ${name} … : left == right`);
      if (this.is('|')) {
        if (head.length > 2)
          this.fail('a proof by cases states its equation (left == right), then gives its steps in each case');
        const cases: { pat: Pat; steps: Expr[]; at: Pos }[] = [];
        while (this.is('|')) {
          const cat = this.p.at;
          this.next();
          const pat = this.pat();
          this.expect('->');
          cases.push({ pat, steps: chain(), at: cat });
        }
        this.done();
        return { k: 'proof', name, params, lhs: head[0], rhs: head[1], cases, at };
      }
      this.done();
      return { k: 'proof', name, params, lhs: head[0], rhs: head[head.length - 1], steps: head.slice(1, -1), at };
    }
    if (this.is('law', 'kw')) {
      this.next();
      const name = this.ident();
      const params = this.lawParams('law');
      this.next();
      const body = this.expr();
      this.done();
      return { k: 'law', name, params, body, at };
    }
    if (this.is('import', 'kw') && this.peek().k === 'id') {
      // a library module: import stats, import stats (mean, sd), import units (*)
      this.next();
      const module = this.ident();
      let alias = module,
        names: string[] | '*' | undefined;
      if (this.is('as', 'kw')) {
        this.next();
        alias = this.ident();
      }
      if (this.is('(')) {
        this.next();
        if (this.is('*')) {
          this.next();
          names = '*';
        } else {
          // values, and a module's types or constructors (import geo (Box, make))
          const one = () => (this.p.k === 'up' ? this.next().v : this.ident());
          names = [one()];
          while (this.is(',')) {
            this.next();
            names.push(one());
          }
        }
        this.expect(')');
      }
      this.done();
      return { k: 'use', module, alias, names, at };
    }
    if (this.is('import', 'kw')) {
      this.next();
      this.expect('js');
      if (this.p.k !== 'str') this.fail('expected a package name in quotes');
      const pkg = this.next().v;
      let alias = pkg.replace(/^@[^/]+\//, '').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ?? '').toUpperCase());
      alias = alias[0].toLowerCase() + alias.slice(1);
      if (this.is('as', 'kw')) {
        this.next();
        alias = this.ident();
      }
      let pure = false;
      if (this.is('pure', 'kw')) {
        this.next();
        pure = true;
      }
      this.done();
      return { k: 'import', pkg, alias, pure, at };
    }
    if (p.k === 'id' && this.peek().v === ':' && this.peek().k === 'op') {
      const name = this.next().v;
      this.next();
      const ty = this.type();
      this.done();
      return { k: 'sig', name, ty, at };
    }
    if (p.k === 'id' && this.peek().v === '=' && this.peek(2).v === 'effect' && this.peek(2).k === 'kw') {
      // the old form: fail = effect Fail : Str -> a
      const name = this.next().v;
      this.next();
      this.next();
      const eff = this.p.k === 'up' ? this.p.v : 'Fail';
      const op = name[0].toUpperCase() + name.slice(1);
      this.fail(`effects are declared like types now, with capitalized operations: effect ${eff} = ${op} : …`);
    }
    if (p.k === 'id' && this.peek().v === '<-') {
      const name = this.next().v;
      this.next();
      const expr = this.expr();
      this.done();
      return { k: 'bind', name, expr, at };
    }
    // a definition: name pats* = expr (an = at depth 0, with only patterns before it)
    if (p.k === 'id' && defHead(this.t, this.i) >= 0) {
      const name = this.next().v;
      const params: Pat[] = [];
      while (!this.is('=')) params.push(this.patAtom());
      this.next();
      const body = this.expr();
      this.done();
      return { k: 'def', name, params, body, at };
    }
    const expr = this.expr();
    this.done();
    return { k: 'expr', expr, at };
  }

  /** The members of a class or an instance: one per line, each starting at the same column, parsed as items. */
  private members(what: string): Item[] {
    const start = this.i;
    if (this.p.k === 'eof') this.fail(`${what} lists its members after '=', one per line`);
    const col = this.p.at.col;
    const groups: Tok[][] = [];
    let line = -1;
    for (let j = start; j < this.t.length - 1; j++) {
      const q = this.t[j];
      const first = q.at.line !== line;
      line = q.at.line;
      if (first && q.at.col < col) this.fail(`the members of ${what} line up under the first one`, q.at);
      if ((first && q.at.col === col) || !groups.length) groups.push([]);
      groups[groups.length - 1].push(q);
    }
    this.i = this.t.length - 1;
    const eof = this.t[this.t.length - 1];
    return groups.map(g => new Parser([...g, { ...eof, at: g[g.length - 1].at }]).item());
  }

  /** class Shape a = then, one per line, methods (area : a -> Num) and laws (law positive x : area x >= 0) */
  private classDecl(): Item {
    const at = this.next().at;
    if (this.p.k !== 'up') this.fail('expected a class name (capitalized): class Shape a = …');
    const name = this.next().v;
    if (this.kind() !== 'id') this.fail(`a class is about one type, named by a variable: class ${name} a = …`);
    const param = this.next().v;
    this.expect('=');
    const methods: { name: string; ty: TypeAst; at: Pos }[] = [],
      laws: Extract<Item, { k: 'law' }>[] = [];
    for (const m of this.members(`class ${name}`)) {
      if (m.k === 'sig') methods.push({ name: m.name, ty: m.ty, at: m.at });
      else if (m.k === 'law') laws.push(m);
      else
        this.fail(
          `a class lists methods with their types (area : ${param} -> Num) and laws (law name x : …); definitions go in an instance`,
          m.at
        );
    }
    if (!methods.length) this.fail(`class ${name} needs at least one method, like describe : ${param} -> Str`, at);
    return { k: 'class', name, param, methods, laws, at };
  }

  /** Figure is Shape = on its own line: an instance (the type, then the class), not an expression */
  private instanceAhead(): boolean {
    const line = this.p.at.line;
    for (let j = this.i + 1; j < this.t.length && this.t[j].at.line === line; j++) {
      const t = this.t[j];
      if (t.k === 'id' && t.v === 'is') return this.t[j + 1]?.k === 'up' && this.t[j + 2]?.v === '=';
      if (t.v === '=' || t.v === ':') return false;
    }
    return false;
  }

  /** Figure is Shape = then, one per line, the methods' definitions (area f = …); the type reads like the
   *  classes in a signature (where a is Shape) */
  private instanceDecl(): Item {
    const at = this.p.at;
    const ty = this.typeAtom();
    if (!(this.p.k === 'id' && this.p.v === 'is'))
      this.fail('an instance names one type, then is and the class: Figure is Shape = …');
    this.next();
    const cls = this.next().v;
    this.expect('=');
    const defs: Extract<Item, { k: 'def' }>[] = [];
    for (const m of this.members(`${(ty as { name?: string }).name ?? 'the type'} is ${cls}`)) {
      if (m.k !== 'def') this.fail(`an instance defines the class's methods, like name x = …`, m.at);
      defs.push(m);
    }
    return { k: 'instance', cls, ty, defs, at };
  }

  private typeDecl(): Item {
    const at = this.next().at;
    if (this.p.k !== 'up') this.fail('expected a type name (capitalized)');
    const name = this.next().v;
    const params: string[] = [];
    while (this.kind() === 'id') params.push(this.next().v);
    this.expect('=');
    if (this.is('|')) this.next();
    const ctors: { name: string; args: TypeAst[] }[] = [];
    do {
      if (this.p.k !== 'up') this.fail('expected a constructor name (capitalized)');
      const cname = this.next().v;
      const args: TypeAst[] = [];
      while (this.kind() === 'id' || this.kind() === 'up' || this.is('(') || this.is('{')) args.push(this.typeAtom());
      ctors.push({ name: cname, args });
    } while (this.is('|') && this.next());
    this.done();
    return { k: 'type', name, params, ctors, at };
  }

  /** effect State = Get : Num | Put : Num -> Unit: an effect and the operations (questions) code can ask with it,
   *  declared like a type and its constructors; each operation says what it is given and what it is answered with. */
  private effectDecl(): Item {
    const at = this.next().at;
    if (this.p.k !== 'up') this.fail('expected an effect name (capitalized): effect Fail = Fail : Str -> a');
    const name = this.next().v;
    if (!this.is('='))
      this.fail(
        `an effect lists its operations like a type lists its constructors: effect ${name} = Op : Str -> a | Other : Num`
      );
    this.next();
    if (this.is('|')) this.next();
    const ops: { name: string; ty: TypeAst }[] = [];
    do {
      if (this.p.k !== 'up')
        this.fail(
          `an operation is capitalized, like a constructor: effect ${name} = ${this.p.k === 'id' ? this.p.v[0].toUpperCase() + this.p.v.slice(1) : 'Op'} : ...`
        );
      const op = this.next().v;
      this.expect(':');
      ops.push({ name: op, ty: this.type() });
    } while (this.is('|') && this.next());
    this.done();
    return { k: 'effect', name, ops, at };
  }

  // ---- types
  /** classes from where a is Class clauses met inside the type being read: put around the whole type at the end,
   *  as Additive a => … is */
  private typeCls: [string, string][] | undefined;
  type(): TypeAst {
    if (this.typeCls) return this.typeInner();
    this.typeCls = [];
    try {
      const t = this.typeInner();
      return this.typeCls.length ? { k: 'tcls', cls: this.typeCls, ty: t } : t;
    } finally {
      this.typeCls = undefined;
    }
  }
  private typeInner(): TypeAst {
    {
      // Additive a, Ordered k => T
      let j = this.i;
      const cls: [string, string][] = [];
      while (this.t[j]?.k === 'up' && this.t[j + 1]?.k === 'id') {
        cls.push([this.t[j].v, this.t[j + 1].v]);
        j += 2;
        if (this.t[j]?.v === ',') j++;
        else break;
      }
      if (cls.length && this.t[j]?.v === '=>') {
        this.i = j + 1;
        return { k: 'tcls', cls, ty: this.type() };
      }
    }
    if (this.is('\\')) {
      // \-> <E> a: a computation for later, the type of \-> e (Unit -> <E> a)
      this.next();
      this.expect('->');
      let eff: EffAst | undefined;
      if (this.is('<')) eff = this.effRow();
      return { k: 'tfun', from: { k: 'tcon', name: 'Unit', args: [] }, eff, to: this.type() };
    }
    // bounds written on the type: 0 < Num <= 1, Num > 0, Num<m> != 0 * m; the type stands for the value (it)
    const it = (at: Pos): Expr => ({ k: 'var', name: 'it', at });
    let lower: Expr | undefined;
    if (this.boundBefore()) {
      const at = this.p.at;
      const l = this.binary(6);
      const op = this.next().v; // < or <=
      lower = { k: 'bin', op: op === '<' ? '>' : '>=', l: it(at), r: l, at };
    }
    let from = this.typeApp();
    let fact = false;
    let pred = lower;
    const cmp = this.boundAfter();
    if (cmp) {
      const at = this.p.at;
      this.next();
      const b: Expr = { k: 'bin', op: cmp, l: it(at), r: this.binary(6), at };
      pred = pred ? { k: 'bin', op: '&&', l: pred, r: b, at } : b;
    }
    if (this.is('where', 'kw') && !this.classClauseNext()) {
      this.next();
      const w = this.binary(2);
      pred = pred ? { k: 'bin', op: '&&', l: pred, r: w, at: w.at } : w;
    }
    if (pred) {
      from = { k: 'tref', base: from, pred };
      fact = true;
    }
    // a -> a where a is Additive (and Ordered), b is Shaped: the classes a type variable must be in, after the type
    // (the same as Additive a => …; the requirement holds for the variable wherever it is in the signature)
    // after a fact the classes may join it with a comma: Num where it > 0, a is Additive
    if (this.classClauseNext() || (fact && this.is(',') && this.classListNext(this.i + 1))) {
      this.next();
      const cls: [string, string][] = [];
      do {
        const v = this.next().v;
        this.next(); // is
        do cls.push([this.expectUp(), v]);
        while (this.p.k === 'id' && this.p.v === 'and' && this.t[this.i + 1]?.k === 'up' && this.next());
      } while (this.is(',') && this.t[this.i + 1]?.k === 'id' && this.t[this.i + 2]?.v === 'is' && this.next());
      this.typeCls!.push(...cls);
    }
    if (this.is('->')) {
      this.next();
      let eff: EffAst | undefined;
      if (this.is('<')) eff = this.effRow();
      return { k: 'tfun', from, eff, to: this.type() };
    }
    return from;
  }
  /** whether the current token starts right where the one before it ended (Num<m>, xs[0]) */
  private attached(): boolean {
    const prev = this.t[this.i - 1];
    return !!prev && prev.e === this.p.s;
  }
  /** a comparison after a type, as a bound on it: > >= <= !=, and < with a space before it (Num<m> is a unit); an
   *  equality stays a fact (Num where it == 2 * x) */
  private boundAfter(): string | undefined {
    const p = this.p;
    if (p.k !== 'op') return undefined;
    if (['>', '>=', '<=', '!='].includes(p.v)) return p.v;
    if (p.v === '<' && !this.attached()) return '<';
    return undefined;
  }
  /** a lower bound before a type: 0 < Num, -1 <= Num, lo < Num (a number, a minus, or a name, then < or <=, then a type) */
  private boundBefore(): boolean {
    const t = this.t;
    let j = this.i;
    if (t[j]?.v === '-') j++;
    if (!(t[j]?.k === 'num' || (t[j]?.k === 'id' && t[j + 1]?.k === 'op' && ['<', '<='].includes(t[j + 1].v))))
      return false;
    // scan to the comparison on this level: it must be < or <=, followed by a type name
    let depth = 0;
    for (let k = j; k < t.length; k++) {
      const x = t[k];
      if (x.v === '(') depth++;
      else if (x.v === ')') {
        if (depth === 0) return false;
        depth--;
      } else if (depth === 0 && x.k === 'op' && (x.v === '<' || x.v === '<='))
        return t[k + 1]?.k === 'up' || (t[k + 1]?.k === 'id' && t[k + 1]?.v === 'it');
      else if (depth === 0 && (x.v === ',' || x.v === '->' || x.k === 'eof')) return false;
    }
    return false;
  }
  /** where a is Class: the tokens start a list of classes rather than a fact */
  private classClauseNext(): boolean {
    return this.is('where', 'kw') && this.classListNext(this.i + 1);
  }
  private classListNext(i: number): boolean {
    const t = this.t;
    return t[i]?.k === 'id' && t[i + 1]?.k === 'id' && t[i + 1]?.v === 'is' && t[i + 2]?.k === 'up';
  }
  private expectUp(): string {
    if (this.p.k !== 'up') this.fail(`expected a class name, found '${this.p.v}'`);
    return this.next().v;
  }
  private effRow(): EffAst {
    this.expect('<');
    const labels: string[] = [];
    let tail: string | undefined;
    while (!this.is('>')) {
      if (this.p.k === 'up') labels.push(this.next().v);
      else if (this.p.k === 'id') tail = this.next().v;
      else if (this.is(',') || this.is('|')) this.next();
      else this.fail(`unexpected '${this.p.v}' in an effect row`);
    }
    this.next();
    return { labels, tail };
  }
  private typeApp(): TypeAst {
    const q = this.moduleUp();
    if (q !== undefined || this.p.k === 'up') {
      const name = q ?? this.next().v;
      // Num<m>: a unit is written attached; Num < 3 with a space is a bound (typeInner)
      if ((name === 'Num' || name === 'Complex') && this.is('<') && this.attached())
        return { k: 'tcon', name, args: [this.unitType()] };
      const args: TypeAst[] = [];
      for (let i = 0; i < (SIZED[name] ?? 0); i++) args.push(this.sizeAtom());
      while (this.kind() === 'id' || this.kind() === 'up' || this.is('(') || this.is('{')) args.push(this.typeAtom());
      return { k: 'tcon', name, args };
    }
    // f a: a type variable applied to types (f stands for a type that takes arguments, like List or Opt)
    const head = this.typeAtom();
    if (head.k === 'tvar' && (this.kind() === 'id' || this.kind() === 'up' || this.is('(') || this.is('{'))) {
      const args: TypeAst[] = [];
      while (this.kind() === 'id' || this.kind() === 'up' || this.is('(') || this.is('{')) args.push(this.typeAtom());
      return { k: 'tcon', name: '$app', args: [head, ...args] };
    }
    return head;
  }
  /** <kg m^2/s^2>: factors side by side (or with *) multiply; everything after / divides */
  private unitType(): TypeAst {
    this.expect('<');
    const factors: [string, number, number][] = [];
    const product = (sign: number, stop: () => boolean) => {
      while (!stop()) {
        if (this.is('*')) {
          this.next();
          continue;
        }
        if (this.is('/')) {
          this.next();
          product(-sign, () => this.is('>') || this.is(')'));
          return;
        }
        let inner: [string, number, number][] = [];
        if (this.is('(')) {
          this.next();
          const save = factors.length;
          product(1, () => this.is(')'));
          this.expect(')');
          inner = factors.splice(save);
        } else if (this.p.k === 'num' && this.p.v === '1') {
          this.next();
          continue;
        } else if (this.p.v === 'units' && this.p.k === 'id' && this.peek().k === 'id') {
          this.next();
          inner = [[`units ${this.next().v}`, 1, 1]];
        } // units a: those of a type's numbers
        else if (this.p.k === 'id' || this.p.k === 'up') inner = [[this.next().v, 1, 1]];
        else this.fail(`unexpected '${this.p.v}' in units: write them like m/s^2 or kg m^2/s^2`);
        let [n, d] = [1, 1];
        if (this.is('^')) {
          this.next();
          const paren = this.is('(') ? (this.next(), true) : false;
          const neg = this.is('-') ? (this.next(), -1) : 1;
          n = neg * Number(this.expectKind('num').v);
          if (paren && this.is('/')) {
            this.next();
            d = Number(this.expectKind('num').v);
          } // m^(1/2)
          if (paren) this.expect(')');
        }
        for (const [name, fn, fd] of inner) factors.push([name, sign * fn * n, fd * d]);
      }
    };
    product(1, () => this.is('>'));
    this.expect('>');
    return { k: 'tunit', factors };
  }
  /** a size: 3, n, ?k (known when the code runs), or (n + 1), (2*n - 1) */
  private sizeAtom(): TypeAst {
    const term = (): [string, number, boolean] | number => {
      if (this.p.k === 'num') {
        const c = Number(this.next().v);
        if (!this.is('*')) return c;
        this.next();
        const [name, , ex] = term() as [string, number, boolean];
        return [name, c, ex];
      }
      if (this.is('?')) {
        this.next();
        return [this.ident(), 1, true];
      }
      if (this.p.k === 'id') return [this.next().v, 1, false];
      return this.fail(`expected a size (a number, a name like n, or ?k), found '${this.p.v}'`);
    };
    const terms: [string, number, boolean][] = [];
    let c = 0;
    const add = (t: ReturnType<typeof term>, s: number) => {
      if (typeof t === 'number') c += s * t;
      else terms.push([t[0], s * t[1], t[2]]);
    };
    if (this.is('(')) {
      this.next();
      add(term(), 1);
      while (this.is('+') || this.is('-')) {
        const s = this.next().v === '+' ? 1 : -1;
        add(term(), s);
      }
      this.expect(')');
    } else add(term(), 1);
    return { k: 'tsize', terms, c };
  }
  private typeAtom(): TypeAst {
    const p = this.p;
    const q = this.moduleUp();
    if (q !== undefined) return { k: 'tcon', name: q, args: [] };
    if (p.k === 'id') {
      this.next();
      return { k: 'tvar', name: p.v };
    }
    if (p.k === 'up') {
      this.next();
      if ((p.v === 'Num' || p.v === 'Complex') && this.is('<'))
        return { k: 'tcon', name: p.v, args: [this.unitType()] };
      return { k: 'tcon', name: p.v, args: [] };
    }
    if (this.is('(')) {
      this.next();
      if (this.is(')')) {
        this.next();
        return { k: 'tcon', name: 'Unit', args: [] };
      }
      if (this.p.k === 'id' && this.peek().k === 'op' && this.peek().v === ':') {
        // (x : T)
        const name = this.next().v;
        this.next();
        const ty = this.type();
        this.expect(')');
        return { k: 'tbind', name, ty };
      }
      const t = this.type();
      this.expect(')');
      return t;
    }
    if (this.is('{')) {
      this.next();
      const fields: [string, TypeAst][] = [];
      let tail: string | undefined;
      while (!this.is('}')) {
        if (this.is('|')) {
          this.next();
          tail = this.ident();
          continue;
        }
        const l = this.label();
        this.expect(':');
        fields.push([l, this.type()]);
        if (this.is(',')) this.next();
      }
      this.next();
      return { k: 'trec', fields, tail };
    }
    return this.fail(`expected a type, found '${p.v}'`);
  }

  /** geo.Box, written without spaces: a module's type or constructor (taken; undefined if not there) */
  private moduleUp(): string | undefined {
    const [a, d, b] = [this.p, this.peek(), this.peek(2)];
    if (a.k !== 'id' || d.v !== '.' || b.k !== 'up' || a.e !== d.s || d.e !== b.s) return undefined;
    this.next();
    this.next();
    this.next();
    return `${a.v}.${b.v}`;
  }

  // ---- patterns
  pat(): Pat {
    const at = this.p.at;
    const q = this.p.k === 'up' ? this.next().v : this.moduleUp();
    if (q !== undefined) {
      const args: Pat[] = [];
      while (this.startsPat()) args.push(this.patAtom());
      return { k: 'pcon', name: q, args, at };
    }
    return this.patAtom();
  }
  private startsPat(): boolean {
    const p = this.p;
    return (
      p.k === 'id' ||
      p.k === 'up' ||
      p.k === 'num' ||
      p.k === 'str' ||
      this.is('true') ||
      this.is('false') ||
      this.is('(') ||
      this.is('[') ||
      this.is('{')
    );
  }
  patAtom(): Pat {
    const p = this.p,
      at = p.at;
    const q = this.moduleUp();
    if (q !== undefined) return { k: 'pcon', name: q, args: [], at };
    if (p.k === 'id') {
      this.next();
      return p.v === '_' ? { k: 'pwild', at } : { k: 'pvar', name: p.v, at };
    }
    if (p.k === 'up') {
      this.next();
      return { k: 'pcon', name: p.v, args: [], at };
    }
    if (p.k === 'num') {
      this.next();
      return { k: 'plit', v: Number(p.v), at };
    }
    if (p.k === 'str') {
      this.next();
      return { k: 'plit', v: p.v, at };
    }
    if (this.is('true') || this.is('false')) {
      this.next();
      return { k: 'plit', v: p.v === 'true', at };
    }
    if (this.is('(')) {
      this.next();
      if (this.is(')')) {
        this.next();
        return { k: 'pwild', at, unit: true };
      } // (): the unit value; \() -> e is \-> e
      const q = this.pat();
      this.expect(')');
      return q;
    }
    if (this.is('[')) {
      this.next();
      const items: Pat[] = [];
      let rest: string | undefined;
      while (!this.is(']')) {
        if (this.is('..')) {
          this.next();
          rest = this.ident();
        } else items.push(this.pat());
        if (this.is(',')) this.next();
      }
      this.next();
      return { k: 'plist', items, rest, at };
    }
    if (this.is('{')) {
      this.next();
      const fields: [string, Pat][] = [];
      while (!this.is('}')) {
        const lt = this.p;
        const l = this.label();
        if (this.is('=')) {
          this.next();
          fields.push([l, this.pat()]);
        } else fields.push([l, { k: 'pvar', name: l, at: lt.at }]);
        if (this.is(',')) this.next();
      }
      this.next();
      return { k: 'prec', fields, at };
    }
    return this.fail(`expected a pattern, found '${p.v}'`);
  }

  // ---- expressions
  expr(): Expr {
    const e = this.binary(0);
    if (this.is(';')) {
      // e1; e2 = let _ = e1 in e2
      const at = this.next().at;
      return { k: 'let', pat: { k: 'pwild', at }, value: e, body: this.expr(), at };
    }
    return e;
  }

  private binary(min: number): Expr {
    const start = this.p.s;
    let l = this.unary();
    for (;;) {
      if (min === 0) l = this.traceMark(l, start);
      const p = this.p;
      if (min === 0 && p.k === 'kw' && p.v === 'as') {
        // x as km: shown in a unit you choose, named as written
        this.next();
        const i0 = this.i,
          u = this.binary(2);
        const label = this.t
          .slice(i0, this.i)
          .map(t => t.v)
          .join(' ')
          .replace(/\s*([/^])\s*/g, '$1')
          .replace(/\(\s*/g, '(')
          .replace(/\s*\)/g, ')')
          .replace(/\s*\*\s*/g, ' ');
        const fn: Expr = { k: 'var', name: '$as', at: p.at };
        l = {
          k: 'app',
          fn: { k: 'app', fn: { k: 'app', fn, arg: { k: 'str', v: label, at: p.at }, at: p.at }, arg: l, at: p.at },
          arg: u,
          at: p.at
        };
        continue;
      }
      const info =
        p.k === 'op' || (p.k === 'kw' && p.v === 'implies') ? PREC[p.v] : p.k === 'bt' ? PREC['`'] : undefined;
      if (!info || info[0] < min) return l;
      this.next();
      // (2 ^): a section, as in Haskell; here the missing side is written it, one way for every short function
      if (this.is(')') && p.k === 'op')
        this.fail(
          `an operator needs a value on each side; for a function of the missing one write it: (… ${p.v} it), as in map (2 ^ it) xs`,
          p.at
        );
      const [prec, assoc] = info;
      const r = this.binary(assoc === 'r' ? prec : prec + 1);
      if (p.k === 'bt') {
        // a `f` b = f a b
        const [m, f] = p.v.includes('.') ? p.v.split('.') : [undefined, p.v];
        const fn: Expr = m
          ? { k: 'field', obj: { k: 'var', name: m, at: p.at }, label: f, at: p.at }
          : { k: 'var', name: f, at: p.at };
        l = { k: 'app', fn: { k: 'app', fn, arg: l, at: p.at }, arg: r, at: p.at };
        continue;
      }
      if (p.v === '>>') {
        // optic composition: a >> b focuses with a, then with b inside
        l = {
          k: 'app',
          fn: { k: 'app', fn: { k: 'var', name: 'optics.andThen', at: p.at }, arg: l, at: p.at },
          arg: r,
          at: p.at
        };
        continue;
      }
      l =
        p.v === '|>'
          ? ({ k: 'app', fn: r, arg: l, at: p.at, pipe: true } as Expr)
          : { k: 'bin', op: p.v, l, r, at: p.at };
      // 0 < x <= 1: comparisons that order the same way chain, meaning 0 < x && x <= 1 (the middle is worked out
      // once per side: quiri code is pure, so that gives the same value)
      const up = (o: string) => o === '<' || o === '<=',
        down = (o: string) => o === '>' || o === '>=';
      while (
        assoc === 'n' &&
        this.p.k === 'op' &&
        ((up(p.v) && up(this.p.v)) || (down(p.v) && down(this.p.v))) &&
        l.k === 'bin'
      ) {
        const q = this.next();
        const mid = structuredClone(rightmost(l));
        const r2 = this.binary(prec + 1);
        l = { k: 'bin', op: '&&', l, r: { k: 'bin', op: q.v, l: mid, r: r2, at: q.at }, at: q.at };
      }
      if (assoc === 'n' && this.p.k === 'op' && PREC[this.p.v]?.[0] === prec)
        this.fail(
          'these comparisons do not chain: a chain orders one way (0 < x <= 1, or 9 > y >= 0); add parentheses or &&'
        );
    }
  }
  /** e ? or e ?? inside an expression (before an operator or a closing bracket): a type trace or a spy on e. */
  private traceMark(l: Expr, start: number): Expr {
    if (!this.is('?')) return l;
    const q2 = this.t[this.i + 1];
    const two = q2?.k === 'op' && q2.v === '?' && q2.s === this.p.e;
    const after = this.t[this.i + (two ? 2 : 1)];
    const ends =
      after &&
      ((after.k === 'op' && (PREC[after.v] || [')', ']', ',', '}'].includes(after.v))) ||
        (after.k === 'kw' && ['in', 'then', 'else', 'with'].includes(after.v)));
    if (!ends) return l;
    const end = this.t[this.i - 1].e,
      at = this.p.at;
    this.next();
    if (two) this.next();
    return { k: 'trace', e: l, mode: two ? 'value' : 'type', span: [start, end], at };
  }
  private unary(): Expr {
    if (this.is('-')) {
      const at = this.next().at;
      return { k: 'neg', e: this.unary(), at };
    }
    return this.app();
  }
  private startsAtom(): boolean {
    const p = this.p;
    if (p.k === 'id' || p.k === 'up' || p.k === 'num' || p.k === 'str' || p.k === 'acc') return true;
    if (p.k === 'kw') return p.v === 'true' || p.v === 'false';
    return p.k === 'op' && (p.v === '(' || p.v === '[' || p.v === '{' || p.v === '\\');
  }
  private app(): Expr {
    if (this.is('resume', 'kw')) {
      const at = this.next().at;
      const e = this.app();
      if (!this.is('with', 'kw')) return { k: 'resume', e, at };
      this.next(); // resume v with s = e, t = e: continue with new values for the handler's state
      const updates: { name: string; value: Expr; at: Pos }[] = [];
      do {
        const uat = this.p.at;
        const name = this.ident();
        this.expect('=');
        updates.push({ name, value: this.binary(0), at: uat });
      } while (this.is(',') && this.next());
      return { k: 'resume', e, updates, at };
    }
    let f = this.postfix();
    while (this.startsAtom()) {
      const arg = this.is('\\') ? this.lambda() : this.postfix();
      f = { k: 'app', fn: f, arg, at: f.at };
    }
    return f;
  }
  private postfix(): Expr {
    let e = this.atom();
    for (;;) {
      if (this.is('[') && this.attached()) {
        e = this.index(e);
        continue;
      }
      if (!this.is('.')) break;
      const dot = this.next();
      const at = this.p.at;
      if (e.k === 'var' && this.is('(') && dot.e === this.p.s) {
        // stats.( sd xs / mean xs ): the module's names in scope inside the parentheses
        this.next();
        const body = this.expr();
        this.expect(')');
        e = { k: 'open', module: e.name, body, at: e.at };
        continue;
      }
      e = { k: 'field', obj: e, label: this.label(), at };
    }
    return e;
  }
  /** xs[i], m[i, j], xs[a..b], xs[a..], xs[..b], m[i, ..], m[.., j]: attached brackets (with a space, [..] is a list
   *  given to a function). The checker turns it into nth, slice, entry, row, column, … by the type of xs. */
  private index(obj: Expr): Expr {
    const at = this.expect('[').at;
    const parts: IndexPart[] = [];
    do {
      if (this.is('..')) {
        this.next();
        const to = this.is(',') || this.is(']') ? undefined : this.expr();
        parts.push({ from: undefined, to, slice: true });
      } else {
        const a = this.expr();
        if (this.is('..')) {
          this.next();
          const to = this.is(',') || this.is(']') ? undefined : this.expr();
          parts.push({ from: a, to, slice: true });
        } else parts.push({ from: a, slice: false });
      }
    } while (this.is(',') && this.next());
    this.expect(']');
    if (parts.length > 2) this.fail('an index has one position (xs[i]) or two (a matrix: m[i, j])', at);
    return { k: 'index', obj, parts, at };
  }
  /** | return x -> ...  | op x -> ... */
  private clauses(): { ret?: { pat: Pat; body: Expr }; ops: { op: string; pat: Pat; body: Expr; at: Pos }[] } {
    let ret: { pat: Pat; body: Expr } | undefined;
    const ops: { op: string; pat: Pat; body: Expr; at: Pos }[] = [];
    if (!this.is('|')) this.fail("a handler needs clauses: '| return x -> ...' and '| op x -> ...'");
    while (this.is('|')) {
      this.next();
      if (this.is('return', 'kw')) {
        this.next();
        const pat = this.patAtom();
        this.expect('->');
        ret = { pat, body: this.expr() };
        continue;
      }
      const opAt = this.p.at;
      if (this.p.k === 'id')
        this.fail(
          `an operation is capitalized, like a constructor: | ${this.p.v[0].toUpperCase() + this.p.v.slice(1)} …`
        );
      if (this.p.k !== 'up') this.fail(`expected an operation, found '${this.p.v}'`);
      const op = this.next().v;
      const pat = this.is('->') ? ({ k: 'pwild', at: opAt } as Pat) : this.patAtom();
      this.expect('->');
      ops.push({ op, pat, body: this.expr(), at: opAt });
    }
    if (!ops.length && !ret) this.fail("a handler needs at least one '| op x -> ...' clause");
    return { ret, ops };
  }
  private lambda(): Expr {
    const at = this.expect('\\').at;
    const params: Pat[] = [];
    while (!this.is('->')) params.push(this.patAtom());
    if (!params.length) params.push({ k: 'pwild', at, short: true }); // \-> e: ignores its argument; () when nothing says otherwise (a computation for later)
    this.next();
    return { k: 'lam', params, body: this.expr(), at };
  }
  private atom(): Expr {
    const p = this.p,
      at = p.at;
    switch (p.k) {
      case 'num':
        this.next();
        return p.v.endsWith('i')
          ? { k: 'num', v: Number(p.v.slice(0, -1)), at, imag: true }
          : { k: 'num', v: Number(p.v), at };
      case 'str':
        this.next();
        return { k: 'str', v: p.v, at };
      case 'id':
        this.next();
        return { k: 'var', name: p.v, at };
      case 'up':
        this.next();
        return { k: 'con', name: p.v, at };
      case 'acc': {
        this.next();
        let body: Expr = { k: 'var', name: 'r', at };
        for (const label of p.v.split('.')) body = { k: 'field', obj: body, label, at };
        return { k: 'lam', params: [{ k: 'pvar', name: 'r', at } as Pat], body, at, acc: p.v };
      }
    }
    if (this.is('true') || this.is('false')) {
      this.next();
      return { k: 'bool', v: p.v === 'true', at };
    }
    if (this.is('\\')) return this.lambda();
    if (this.is('(')) {
      this.next();
      if (this.is(')')) {
        this.next();
        return { k: 'unit', at };
      }
      // (+), (<=), (++): an operator as a two-argument function
      const sec = this.p;
      if (sec.k === 'op' && PREC[sec.v] && sec.v !== '|>' && this.peek().k === 'op' && this.peek().v === ')') {
        this.next();
        this.next();
        const a: Expr = { k: 'var', name: 'a', at },
          b: Expr = { k: 'var', name: 'b', at };
        return {
          k: 'lam',
          params: [
            { k: 'pvar', name: 'a', at },
            { k: 'pvar', name: 'b', at }
          ],
          body: { k: 'bin', op: sec.v, l: a, r: b, at },
          at
        };
      }
      if (sec.k === 'op' && PREC[sec.v] && sec.v !== '-' && sec.v !== '|>')
        this.fail(
          `an operator needs a value on each side; for a function of the missing one write it: (it ${sec.v} …), as in map (it + 1) xs`,
          sec.at
        );
      const e = this.expr();
      if (this.is(':')) {
        this.next();
        const ty = this.type();
        this.expect(')');
        return { k: 'ann', e, ty, at };
      }
      this.expect(')');
      (e as any).grp = true; // a parenthesised group: may become a row expression (rows.ts)
      return e;
    }
    if (this.is('[')) {
      this.next();
      const items: Expr[] = [];
      let rest: Expr | undefined;
      while (!this.is(']')) {
        if (this.is('..')) {
          this.next();
          rest = this.expr();
          if (!this.is(']')) this.fail("'..more' ends a list: [a, b, ..more]");
          break;
        }
        items.push(this.expr());
        if (!this.is(']')) this.expect(',');
      }
      this.next();
      return rest ? { k: 'list', items, rest, at } : { k: 'list', items, at };
    }
    if (this.is('{')) return this.record();
    if (this.is('have', 'kw')) {
      // have x + y < 256 in body: a fact proved (or checked when the code runs) and known in body; it is the stated
      // fact (true : Bool where x + y < 256), so the verifier proves and remembers it as any stated fact
      this.next();
      const cond = this.expr();
      this.expect('in');
      const fact: Expr = {
        k: 'ann',
        e: { k: 'bool', v: true, at },
        ty: { k: 'tref', base: { k: 'tcon', name: 'Bool', args: [] }, pred: cond },
        at
      };
      return { k: 'let', pat: { k: 'pwild', at }, value: fact, body: this.expr(), at };
    }
    if (this.is('let', 'kw')) {
      this.next();
      let pat: Pat;
      const fnParams: Pat[] = [];
      if (this.p.k === 'id' && this.peek().v !== '=') {
        pat = { k: 'pvar', name: this.next().v, at: this.p.at };
        while (!this.is('=')) fnParams.push(this.patAtom());
      } else pat = this.pat();
      this.expect('=');
      let value = this.expr();
      if (fnParams.length) value = { k: 'lam', params: fnParams, body: value, at };
      this.expect('in');
      return { k: 'let', pat, value, body: this.expr(), at };
    }
    if (this.is('if', 'kw')) {
      this.next();
      const c = this.expr();
      this.expect('then');
      const t = this.expr();
      this.expect('else');
      return { k: 'if', c, t, e: this.expr(), at };
    }
    if (this.is('match', 'kw')) {
      this.next();
      const scrut = this.expr();
      this.expect('with');
      const arms: Arm[] = [];
      if (!this.is('|')) this.fail("expected '|' starting a match arm");
      while (this.is('|')) {
        this.next();
        const pat = this.pat();
        let guard: Expr | undefined;
        if (this.is('if', 'kw')) {
          this.next();
          guard = this.expr();
        }
        this.expect('->');
        arms.push({ pat, guard, body: this.expr() });
      }
      return { k: 'match', scrut, arms, at };
    }
    if (this.is('handle', 'kw')) {
      this.fail(
        "'handle e with h' is now a plain call: h (\\-> e). A record of answers becomes a handler: earth = handler | Gravity -> resume 9.81"
      );
      this.next();
      const body = this.expr();
      this.expect('with');
      if (!this.is('|')) return { k: 'handle', body, ops: [], using: this.expr(), at }; // handle e with a record or a handler value
      return { k: 'handle', body, ops: [], using: { k: 'handler', ...this.clauses(), at }, at }; // clauses in place: a handler value
    }
    if (this.is('handler', 'kw')) {
      this.next();
      let params: { name: string; init: Expr; at: Pos }[] | undefined;
      if (this.is('(') && this.peek().k === 'id' && this.peek(2).v === '=') {
        // handler (s = 0, log = []): state the handler keeps
        this.next();
        params = [];
        do {
          const pat = this.p.at;
          const name = this.ident();
          this.expect('=');
          params.push({ name, init: this.expr(), at: pat });
        } while (this.is(',') && this.next());
        this.expect(')');
      }
      return { k: 'handler', params, ...this.clauses(), at };
    }
    return this.fail(p.k === 'eof' ? 'unexpected end of input' : `unexpected '${p.v}'${this.compareHint()}`);
  }
  private record(): Expr {
    const at = this.expect('{').at;
    const fields = (): [string, Expr][] => {
      const fs: [string, Expr][] = [];
      while (!this.is('}')) {
        const lt = this.p;
        const l = this.label();
        if (this.is('=')) {
          this.next();
          fs.push([l, this.expr()]);
        } else fs.push([l, { k: 'var', name: l, at: lt.at }]); // punning: { x } = { x = x }
        if (!this.is('}')) this.expect(',');
      }
      this.next();
      return fs;
    };
    // { label = ... } or { label, ... } or {} : a record literal; otherwise { e | ... } / { e with ... }
    const p = this.p,
      q = this.peek();
    if (
      this.is('}') ||
      ((p.k === 'id' || p.k === 'kw' || p.k === 'str') && (q.v === '=' || q.v === ',' || q.v === '}') && q.k === 'op')
    ) {
      return { k: 'rec', fields: fields(), at };
    }
    const base = this.expr();
    if (this.is('with', 'kw')) {
      // { r with x = 5, +w = 1, -z }: change x (it must be there), add w (it must not be), remove z (it must be);
      // removals come first, so { r with -x, +x = "a" } gives x a value of another type on purpose
      this.next();
      const fs: WithField[] = [],
        removed: string[] = [],
        seen = new Map<string, string>();
      const once = (label: string, how: string, at: Pos) => {
        const before = seen.get(label);
        if (before && !(before === '-' && how === '+'))
          this.fail(
            before === '-' && how === ''
              ? `'-${label}' removes the field: to give it a new value write '${label} = ...', or '-${label}, +${label} = ...' to give it a value of another type`
              : `field '${label}' appears twice`,
            at
          );
        seen.set(label, how);
      };
      while (!this.is('}')) {
        const nx = this.peek();
        const word =
          this.p.k === 'id' && (this.p.v === 'new' || this.p.v === 'set') && ['id', 'up', 'str', 'kw'].includes(nx.k);
        if (word)
          this.fail(
            this.p.v === 'new'
              ? `to add a field write '+${nx.v} = ...'`
              : `write '${nx.v} = ...' to change the field or '+${nx.v} = ...' to add it`
          );
        if (this.is('-')) {
          const mt = this.next();
          const label = this.label();
          once(label, '-', mt.at);
          removed.push(label);
          if (this.is('=')) this.fail(`'-${label}' removes the field; to change it write '${label} = ...'`);
        } else {
          const add = this.is('+');
          if (add) this.next();
          const lt = this.p;
          const label = this.label();
          once(label, add ? '+' : '', lt.at);
          let value: Expr;
          if (this.is('=')) {
            this.next();
            value = this.expr();
          } else value = { k: 'var', name: label, at: lt.at };
          fs.push({ label, mode: add ? 'new' : 'change', value, at: lt.at });
        }
        if (!this.is('}')) this.expect(',');
      }
      this.next();
      const rest: Expr = removed.length ? { k: 'without', base, labels: removed, at } : base;
      return fs.length ? { k: 'with', base: rest, fields: fs, at } : rest;
    }
    if (this.is('without', 'kw')) this.fail('to remove a field write { r with -field }');
    if (this.is('|')) return this.fail('to add a field write { r with +field = ... }');
    return this.fail("expected 'with' after the record");
  }
}

/** Parse one item (its text starts at line `line0`, 0-based). */
export function parseItem(text: string, line0 = 0): Item {
  return new Parser(lex(text, line0)).item();
}

export function parseType(text: string): TypeAst {
  const p = new Parser(lex(text));
  const t = p.type();
  p.done();
  return t;
}
