// A small decision procedure for the facts refinement types produce: linear arithmetic over the
// rationals (exact, with BigInt fractions), with opaque atoms for everything else (lengths, fields,
// function results, products). A goal holds if the facts and the goal's negation are contradictory.
// Disjunctions and ≠ are split into cases (DNF, capped); each case is refuted by Fourier–Motzkin.

// ---------------------------------------------------------------- rationals
export class Q {
  readonly n: bigint;
  readonly d: bigint;
  constructor(n: bigint, d: bigint = 1n) {
    if (d === 0n) throw new Error('division by zero');
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = gcd(n < 0n ? -n : n, d);
    this.n = g > 1n ? n / g : n;
    this.d = g > 1n ? d / g : d;
  }
  static of(x: number): Q {
    if (Number.isInteger(x) && Math.abs(x) < 2 ** 53) return new Q(BigInt(x));
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(x));
    if (!m) throw new Error(`not a finite number: ${x}`);
    const [, sign, int, frac = '', exp = '0'] = m;
    let n = BigInt(int + frac),
      d = 10n ** BigInt(frac.length);
    const e = Number(exp);
    if (e > 0) n *= 10n ** BigInt(e);
    else if (e < 0) d *= 10n ** BigInt(-e);
    return new Q(sign ? -n : n, d);
  }
  add(o: Q): Q {
    return new Q(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  sub(o: Q): Q {
    return new Q(this.n * o.d - o.n * this.d, this.d * o.d);
  }
  mul(o: Q): Q {
    return new Q(this.n * o.n, this.d * o.d);
  }
  div(o: Q): Q {
    return new Q(this.n * o.d, this.d * o.n);
  }
  neg(): Q {
    return new Q(-this.n, this.d);
  }
  sign(): number {
    return this.n > 0n ? 1 : this.n < 0n ? -1 : 0;
  }
  isZero(): boolean {
    return this.n === 0n;
  }
  toNumber(): number {
    return Number(this.n) / Number(this.d);
  }
  toString(): string {
    return this.d === 1n ? String(this.n) : `${this.n}/${this.d}`;
  }
}
function gcd(a: bigint, b: bigint): bigint {
  while (b) [a, b] = [b, a % b];
  return a || 1n;
}
const ZERO = new Q(0n),
  ONE = new Q(1n);

// ---------------------------------------------------------------- linear terms
/** Σ c·atom + k */
export interface Lin {
  c: Map<string, Q>;
  k: Q;
}
export const lconst = (k: Q): Lin => ({ c: new Map(), k });
export const latom = (key: string): Lin => ({ c: new Map([[key, ONE]]), k: ZERO });
export function ladd(a: Lin, b: Lin, s = ONE): Lin {
  const c = new Map(a.c);
  for (const [x, q] of b.c) {
    const v = (c.get(x) ?? ZERO).add(q.mul(s));
    if (v.isZero()) c.delete(x);
    else c.set(x, v);
  }
  return { c, k: a.k.add(b.k.mul(s)) };
}
export const lsub = (a: Lin, b: Lin): Lin => ladd(a, b, ONE.neg());
export function lscale(a: Lin, s: Q): Lin {
  if (s.isZero()) return lconst(ZERO);
  return { c: new Map([...a.c].map(([x, q]) => [x, q.mul(s)])), k: a.k.mul(s) };
}
export const isConst = (a: Lin) => a.c.size === 0;
/** The atom a term is exactly (coefficient 1, no constant), if any. */
export function asAtom(a: Lin): string | undefined {
  if (a.c.size !== 1 || !a.k.isZero()) return undefined;
  const [[x, q]] = [...a.c];
  return q.n === 1n && q.d === 1n ? x : undefined;
}
/** A canonical key for a term, used to name atoms built from it. */
export function lkey(a: Lin): string {
  const at = asAtom(a);
  if (at !== undefined) return at;
  if (isConst(a)) return a.k.toString();
  const parts = [...a.c].sort(([x], [y]) => (x < y ? -1 : 1)).map(([x, q]) => `${q}*${x}`);
  if (!a.k.isZero()) parts.push(a.k.toString());
  return `(${parts.join('+')})`;
}
export function atomsOf(a: Lin, out: Set<string>): void {
  for (const x of a.c.keys()) out.add(x);
}

// ---------------------------------------------------------------- formulas
export type Op = '<' | '<=' | '==' | '!=' | '>' | '>=';
export type F =
  | { k: 'cmp'; op: Op; l: Lin; r: Lin }
  | { k: 'and'; fs: F[] }
  | { k: 'or'; fs: F[] }
  | { k: 'not'; f: F }
  | { k: 'true' }
  | { k: 'false' }
  | { k: 'prop'; key: string };

export const TRUE: F = { k: 'true' },
  FALSE: F = { k: 'false' };
export const and = (...fs: F[]): F => ({ k: 'and', fs });
export const or = (...fs: F[]): F => ({ k: 'or', fs });
export const not = (f: F): F => ({ k: 'not', f });
export const cmp = (op: Op, l: Lin, r: Lin): F => ({ k: 'cmp', op, l, r });

export function atomsOfF(f: F, out: Set<string>): void {
  switch (f.k) {
    case 'cmp':
      atomsOf(f.l, out);
      atomsOf(f.r, out);
      return;
    case 'and':
    case 'or':
      f.fs.forEach(g => atomsOfF(g, out));
      return;
    case 'not':
      atomsOfF(f.f, out);
      return;
    case 'prop':
      out.add(f.key);
      return;
  }
}

// ---------------------------------------------------------------- decision procedure
class GiveUp extends Error {}
const MAX_CASES = 512,
  MAX_ROWS = 3000;

/** A literal: Σ ≤/</=/≠ 0, or a propositional atom. */
type Lit = { k: 'lin'; e: Lin; op: '<' | '<=' | '==' | '!=' } | { k: 'prop'; key: string; pos: boolean };

function lit(op: Op, l: Lin, r: Lin): Lit {
  switch (op) {
    case '<':
      return { k: 'lin', e: lsub(l, r), op: '<' };
    case '<=':
      return { k: 'lin', e: lsub(l, r), op: '<=' };
    case '>':
      return { k: 'lin', e: lsub(r, l), op: '<' };
    case '>=':
      return { k: 'lin', e: lsub(r, l), op: '<=' };
    case '==':
      return { k: 'lin', e: lsub(l, r), op: '==' };
    case '!=':
      return { k: 'lin', e: lsub(l, r), op: '!=' };
  }
}
const NEG: Record<Op, Op> = { '<': '>=', '<=': '>', '>': '<=', '>=': '<', '==': '!=', '!=': '==' };

/** Disjunctive normal form of f (or of ¬f), as a list of cases. */
function dnf(f: F, neg: boolean): Lit[][] {
  switch (f.k) {
    case 'true':
      return neg ? [] : [[]];
    case 'false':
      return neg ? [[]] : [];
    case 'prop':
      return [[{ k: 'prop', key: f.key, pos: !neg }]];
    case 'not':
      return dnf(f.f, !neg);
    case 'cmp': {
      const op = neg ? NEG[f.op] : f.op;
      if (op === '!=') return [[lit('<', f.l, f.r)], [lit('>', f.l, f.r)]];
      return [[lit(op, f.l, f.r)]];
    }
    case 'and':
    case 'or': {
      const conj = (f.k === 'and') !== neg;
      const parts = f.fs.map(g => dnf(g, neg));
      if (!conj) {
        const out = parts.flat();
        if (out.length > MAX_CASES) throw new GiveUp();
        return out;
      }
      let acc: Lit[][] = [[]];
      for (const p of parts) {
        const next: Lit[][] = [];
        for (const a of acc)
          for (const b of p) {
            next.push([...a, ...b]);
            if (next.length > MAX_CASES) throw new GiveUp();
          }
        acc = next;
      }
      return acc;
    }
  }
}

interface Row {
  c: Map<string, Q>;
  k: Q;
  strict: boolean;
} // Σ c·x + k  (< or ≤)  0

/** True if the conjunction of literals has no rational solution (integer atoms are tightened). */
function refute(lits: Lit[], isInt: (x: string) => boolean): boolean {
  const props = new Map<string, boolean>();
  const rows: Row[] = [];
  for (const l of lits) {
    if (l.k === 'prop') {
      if (props.has(l.key) && props.get(l.key) !== l.pos) return true;
      props.set(l.key, l.pos);
      continue;
    }
    if (l.op === '==') {
      rows.push({ c: l.e.c, k: l.e.k, strict: false });
      rows.push({ c: lscale(l.e, ONE.neg()).c, k: l.e.k.neg(), strict: false });
    } else rows.push({ c: l.e.c, k: l.e.k, strict: l.op === '<' });
  }
  return fourierMotzkin(rows.map(r => tighten(r, isInt)));
}

/** Over integers, Σ < 0 with integer coefficients means Σ + 1 ≤ 0. */
function tighten(r: Row, isInt: (x: string) => boolean): Row {
  if (!r.strict || ![...r.c.keys()].every(isInt)) return r;
  let l = r.k.d;
  for (const q of r.c.values()) l = (l * q.d) / gcd(l, q.d);
  const s = new Q(l);
  const c = new Map([...r.c].map(([x, q]) => [x, q.mul(s)]));
  return { c, k: r.k.mul(s).add(ONE), strict: false };
}

function fourierMotzkin(rows: Row[]): boolean {
  for (;;) {
    const live: Row[] = [];
    for (const r of rows) {
      if (r.c.size) {
        live.push(r);
        continue;
      }
      const s = r.k.sign();
      if (s > 0 || (s === 0 && r.strict)) return true; // 0 < k ≤ 0: contradiction
    }
    if (!live.length) return false;
    // eliminate the variable with the fewest combinations
    const count = new Map<string, [number, number]>();
    for (const r of live)
      for (const [x, q] of r.c) {
        const p = count.get(x) ?? [0, 0];
        p[q.sign() > 0 ? 0 : 1]++;
        count.set(x, p);
      }
    let best = '',
      cost = Infinity;
    for (const [x, [p, n]] of count) {
      const k = p * n - p - n;
      if (k < cost) {
        cost = k;
        best = x;
      }
    }
    const pos: Row[] = [],
      negs: Row[] = [],
      rest: Row[] = [];
    for (const r of live) {
      const q = r.c.get(best);
      if (!q) rest.push(r);
      else (q.sign() > 0 ? pos : negs).push(r);
    }
    for (const a of pos)
      for (const b of negs) {
        const qa = a.c.get(best)!,
          qb = b.c.get(best)!.neg(); // a: qa·x + …, b: -qb·x + …
        const c = new Map<string, Q>();
        const put = (x: string, v: Q) => {
          const w = (c.get(x) ?? ZERO).add(v);
          if (w.isZero()) c.delete(x);
          else c.set(x, w);
        };
        for (const [x, q] of a.c) if (x !== best) put(x, q.mul(qb));
        for (const [x, q] of b.c) if (x !== best) put(x, q.mul(qa));
        rest.push({ c, k: a.k.mul(qb).add(b.k.mul(qa)), strict: a.strict || b.strict });
        if (rest.length > MAX_ROWS) throw new GiveUp();
      }
    rows = rest;
  }
}

/** Does goal follow from facts? false also when the problem is too large to decide. */
export function valid(facts: F[], goal: F, isInt: (x: string) => boolean = () => false): boolean {
  try {
    const cases = dnf(and(...facts, not(goal)), false);
    return cases.every(c => {
      // split ≠ literals into < or >
      let alts: Lit[][] = [[]];
      for (const l of c) {
        if (l.k === 'lin' && l.op === '!=') {
          const lo: Lit = { k: 'lin', e: l.e, op: '<' },
            hi: Lit = { k: 'lin', e: lscale(l.e, ONE.neg()), op: '<' };
          alts = alts.flatMap(a => [
            [...a, lo],
            [...a, hi]
          ]);
          if (alts.length > MAX_CASES) throw new GiveUp();
        } else alts.forEach(a => a.push(l));
      }
      return alts.every(a => refute(a, isInt));
    });
  } catch (e) {
    if (e instanceof GiveUp) return false;
    throw e;
  }
}
