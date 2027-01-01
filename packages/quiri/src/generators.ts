// Random values of a type, for testing laws (law ... : the instance is tried on random values).
import { jsName } from './codegen.js';
import { QuiriError, type Expr } from './syntax.js';
import { NUM, Printer, con, prune, rowParts, type Type } from './types.js';
// ---------------------------------------------------------------- random values for laws
export interface Gen {
  gen(size: number): unknown;
  shrink(v: unknown): unknown[];
}

/** Numeric bounds a refinement states directly: it > 0 && it < 0.01 gives (0, 0.01). */
export function numBounds(pred: Expr, name: string, env = new Map<string, number>()): { lo: number; hi: number } {
  const b = { lo: -Infinity, hi: Infinity };
  const value = (e: Expr): number | undefined => {
    if (e.k === 'num') return e.v;
    if (e.k === 'var' && env.has(e.name)) return env.get(e.name);
    if (e.k === 'neg') {
      const v = value(e.e);
      return v === undefined ? undefined : -v;
    }
    if (e.k === 'bin' && ['+', '-', '*', '/'].includes(e.op)) {
      const l = value(e.l),
        r = value(e.r);
      if (l === undefined || r === undefined) return undefined;
      return e.op === '+' ? l + r : e.op === '-' ? l - r : e.op === '*' ? l * r : l / r;
    }
    return undefined;
  };
  const self = (e: Expr) => e.k === 'var' && (e.name === 'it' || e.name === name);
  const walk = (e: Expr): void => {
    if (e.k !== 'bin') return;
    if (e.op === '&&') {
      walk(e.l);
      walk(e.r);
      return;
    }
    const flip: Record<string, string> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
    let op = e.op,
      c: number | undefined;
    if (self(e.l)) c = value(e.r);
    else if (self(e.r)) {
      c = value(e.l);
      op = flip[op] ?? op;
    } else return;
    if (c === undefined) return;
    if (op === '>' || op === '>=') b.lo = Math.max(b.lo, c);
    if (op === '<' || op === '<=') b.hi = Math.min(b.hi, c);
  };
  walk(pred);
  return b;
}

/** Draw numbers inside the bounds (mostly), keeping the plain generator's shrinking. */
export function within(g: Gen, { lo, hi }: { lo: number; hi: number }): Gen {
  if (lo === -Infinity && hi === Infinity) return g;
  return {
    gen: size => {
      const r = Math.random();
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        if (r < 0.1) return pick([lo, hi, (lo + hi) / 2]);
        return lo + (hi - lo) * Math.random() ** (r < 0.4 ? 3 : 1); // some near the lower end
      }
      const scale = 1 + 100 * size * Math.random();
      return Number.isFinite(lo)
        ? lo + (r < 0.2 ? Math.random() : scale * Math.random())
        : hi - (r < 0.2 ? Math.random() : scale * Math.random());
    },
    shrink: v => [...g.shrink(v), ...(Number.isFinite(lo) && Number.isFinite(hi) ? [(lo + hi) / 2] : [])]
  };
}
const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

/** The constructors of a type of the notebook's own, with their argument types at t (for random values). */
export type AdtOf = (t: Type) => { name: string; args: Type[] }[] | undefined;
/** A size written in a type (Vec 3), or 3 when it is left open (all open sizes in a law are the same). */
const sizeIn = (t: Type): number => {
  const p = prune(t);
  return p.t === 'idx' && !p.vars.length && !p.syms.length && p.c.d === 1n ? Number(p.c.n) : 3;
};

export function generator(
  t: Type,
  param: string,
  elemBounds?: { lo: number; hi: number },
  adtOf?: AdtOf,
  depth = 0
): Gen {
  t = prune(t);
  // a type variable: numbers, or text when it must be joinable and not added (a law for any Combine type)
  if (t.t === 'var')
    return generator(
      t.v.cls?.has('Combine') && !t.v.cls.has('Additive') ? { t: 'con', name: 'Str', args: [] } : NUM,
      param
    );
  if (t.t === 'con') {
    const cs = adtOf?.(t);
    if (cs?.length) {
      // a value of the notebook's own type: a constructor, its arguments drawn in turn (smaller deeper down)
      const leaf = cs.filter(c =>
        c.args.every(a => {
          const p = prune(a);
          return !(p.t === 'con' && p.name === (t as { name: string }).name);
        })
      );
      const gs = () => cs.map(c => ({ c, g: c.args.map(a => generator(a, param, undefined, adtOf, depth + 1)) }));
      let made: ReturnType<typeof gs> | undefined;
      const all = () => (made ??= gs());
      return {
        gen: size => {
          const pool = depth > 3 || size < 0.2 ? all().filter(x => leaf.includes(x.c)) : all();
          const { c, g } = pick(pool.length ? pool : all());
          const v: Record<string, unknown> = { $: c.name };
          g.forEach((x, i) => (v[`_${i}`] = x.gen(size * 0.6)));
          return v;
        },
        shrink: v => {
          const o = v as Record<string, unknown> & { $: string };
          const x = all().find(y => y.c.name === o.$);
          if (!x || !x.g.length) return [];
          const out: unknown[] = [];
          x.g.forEach((gi, i) =>
            gi
              .shrink(o[`_${i}`])
              .slice(0, 3)
              .forEach(c => out.push({ ...o, [`_${i}`]: c }))
          );
          return out;
        }
      };
    }
    if (t.name === 'Vec' || t.name === 'Matrix') {
      // vectors (and matrices) of the size the type says, else 3 (2 × 2)
      const el = generator(t.name === 'Vec' ? t.args[1] : t.args[2], param, undefined, adtOf, depth + 1);
      const n = t.name === 'Vec' ? sizeIn(t.args[0]) : 0,
        r = t.name === 'Matrix' ? (sizeIn(t.args[0]) === 3 ? 2 : sizeIn(t.args[0])) : 0;
      const c = t.name === 'Matrix' ? (sizeIn(t.args[1]) === 3 ? 2 : sizeIn(t.args[1])) : 0;
      const len = t.name === 'Vec' ? n : r * c;
      const wrap = (d: unknown[]) => (t.name === 'Vec' ? d : { $mat: true, rows: r, cols: c, d });
      const unwrap = (v: unknown) => (t.name === 'Vec' ? v : (v as { d: unknown[] }).d) as unknown[];
      return {
        gen: size => wrap(Array.from({ length: len }, () => el.gen(size))),
        shrink: v => {
          const d = unwrap(v);
          return d.flatMap((x, i) =>
            el
              .shrink(x)
              .slice(0, 2)
              .map(y => {
                const e = d.slice();
                e[i] = y;
                return wrap(e);
              })
          );
        }
      };
    }
    switch (t.name) {
      case 'Num':
        return {
          gen: size => {
            const r = Math.random();
            if (r < 0.25) return pick([0, 1, -1, 2, -2, 0.5, -0.5, 10, -10, 100, 0.25, 3]);
            const m = Math.ceil(1000 * size * size) + 3;
            const n = Math.round((Math.random() * 2 - 1) * m);
            return r < 0.45 ? n / 4 : n;
          },
          shrink: v => {
            const x = v as number,
              out: number[] = [];
            // simpler means: whole before fractional, halves before quarters, then smaller, then positive
            const rank = (c: number) =>
              (Number.isInteger(c) ? 0 : Number.isInteger(c * 2) ? 1 : Number.isInteger(c * 4) ? 2 : 3) * 1e9 +
              Math.abs(c) * 2 +
              (c < 0 ? 1 : 0);
            const half = x / 2;
            for (const c of [
              0,
              1,
              -1,
              0.5,
              -0.5,
              Math.trunc(x),
              Math.round(x),
              Math.round(x * 2) / 2,
              Math.trunc(x / 2),
              Number.isInteger(half * 4) ? half : x,
              -x
            ]) {
              if (c !== x && !out.includes(c) && Number.isFinite(c) && rank(c) < rank(x)) out.push(c);
            }
            return out;
          }
        };
      case 'Complex': {
        // a complex number: two numbers; simpler means a simpler part
        const n = generator(con('Num'), param, undefined, adtOf, depth + 1),
          cxv = (re: unknown, im: unknown) => ({ re, im, __proto__: { $cx: true } });
        return {
          gen: size => cxv(n.gen(size), n.gen(size)),
          shrink: v => {
            const z = v as { re: number; im: number };
            return [
              ...(z.im !== 0 ? [cxv(z.re, 0)] : []),
              ...n
                .shrink(z.re)
                .slice(0, 3)
                .map(r => cxv(r, z.im)),
              ...n
                .shrink(z.im)
                .slice(0, 3)
                .map(i => cxv(z.re, i))
            ];
          }
        };
      }
      case 'Bool':
        return { gen: () => Math.random() < 0.5, shrink: v => (v ? [false] : []) };
      case 'Str':
        return {
          gen: () => pick(['', 'a', 'b', 'ab', 'hello', 'Z', ' ']),
          shrink: v => (v === '' ? [] : ['', (v as string).slice(1)])
        };
      case 'List': {
        const plain = generator(t.args[0], param, undefined, adtOf, depth + 1);
        const et = prune(t.args[0]);
        const el = elemBounds && et.t === 'con' && et.name === 'Num' ? within(plain, elemBounds) : plain;
        return {
          gen: size => {
            const n = Math.random() < 0.15 ? 0 : Math.floor(Math.random() * (2 + 6 * size));
            return Array.from({ length: n }, () => el.gen(size));
          },
          shrink: v => {
            const xs = v as unknown[],
              out: unknown[][] = [];
            if (xs.length) out.push([]);
            xs.forEach((_, i) => out.push([...xs.slice(0, i), ...xs.slice(i + 1)]));
            xs.forEach((x, i) =>
              el
                .shrink(x)
                .slice(0, 3)
                .forEach(c => out.push([...xs.slice(0, i), c, ...xs.slice(i + 1)]))
            );
            return out;
          }
        };
      }
    }
  }
  if (t.t === 'rec') {
    const { fields, tail } = rowParts(t.row);
    if (tail.t !== 'empty' && tail.t !== 'var') throw new QuiriError(`cannot make random values for '${param}'`);
    const gs = fields.map(([l, ft]) => [l, generator(ft, param, undefined, adtOf, depth + 1)] as [string, Gen]);
    return {
      gen: size => Object.fromEntries(gs.map(([l, g]) => [l, g.gen(size)])),
      shrink: v =>
        gs.flatMap(([l, g]) =>
          g
            .shrink((v as any)[l])
            .slice(0, 3)
            .map(c => ({ ...(v as any), [l]: c }))
        )
    };
  }
  throw new QuiriError(
    `a law can only quantify over numbers, booleans, text, lists, vectors, records and the notebook's own types; '${param}' has type ${new Printer().scan(t).type(t)}`
  );
}

export { jsName };
