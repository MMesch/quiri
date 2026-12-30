// Missing cases in a match, found before the code runs: the usefulness algorithm of Maranget,
// "Warnings for pattern matching" (2007), on constructors, true/false, lists and records.
// It answers with an example of a value no arm takes, such as `Tri _` or `[_, _, .._]`.
import type { Pat } from './syntax.js';

/** A pattern reduced to a constructor with arguments, or a wildcard. */
type P = { c: string; args: P[] } | null;

/** What the checker knows: the constructors of the type a constructor belongs to, with their arities. */
export type Siblings = (ctor: string) => { name: string; arity: number }[] | undefined;

const WILD: P = null;

function norm(p: Pat): P {
  switch (p.k) {
    case 'pwild':
    case 'pvar':
      return WILD;
    case 'plit':
      return { c: typeof p.v === 'boolean' ? String(p.v) : `lit:${JSON.stringify(p.v)}`, args: [] };
    case 'pcon':
      return { c: p.name, args: p.args.map(norm) };
    case 'plist': {
      // [a, b, ...r] is cons a (cons b r); [a] is cons a nil
      let tail: P = p.rest !== undefined ? WILD : { c: '[]', args: [] };
      for (const it of [...p.items].reverse()) tail = { c: '::', args: [norm(it), tail] };
      return tail;
    }
    case 'prec':
      return {
        c: `{${p.fields
          .map(f => f[0])
          .sort()
          .join(',')}}`,
        args: p.fields.sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(f => norm(f[1]))
      };
  }
}

/** Every constructor of the type `c` belongs to, if the set is finite. */
function family(c: string, sib: Siblings): { name: string; arity: number }[] | undefined {
  if (c === 'true' || c === 'false')
    return [
      { name: 'true', arity: 0 },
      { name: 'false', arity: 0 }
    ];
  if (c === '[]' || c === '::')
    return [
      { name: '[]', arity: 0 },
      { name: '::', arity: 2 }
    ];
  if (c.startsWith('{')) return [{ name: c, arity: c === '{}' ? 0 : c.slice(1, -1).split(',').length }];
  if (c.startsWith('lit:')) return undefined; // numbers and text: never all listed
  return sib(c);
}

const arityIn = (rows: P[][], c: string) => {
  for (const r of rows) if (r[0] && r[0].c === c) return r[0].args.length;
  return 0;
};

function specialize(rows: P[][], c: string, n: number): P[][] {
  const out: P[][] = [];
  for (const r of rows) {
    const h = r[0];
    if (h === null) out.push([...Array(n).fill(WILD), ...r.slice(1)]);
    else if (h.c === c) out.push([...h.args, ...r.slice(1)]);
  }
  return out;
}

/** A vector of values that no row matches, or undefined if the rows cover everything. */
function useful(rows: P[][], width: number, sib: Siblings, depth = 0): P[] | undefined {
  if (width === 0) return rows.length ? undefined : [];
  if (depth > 40) return undefined; // a deep enough answer to stop looking
  const heads = [
    ...new Set(
      rows
        .map(r => r[0])
        .filter(h => h !== null)
        .map(h => h!.c)
    )
  ];
  const fam = heads.length ? family(heads[0], sib) : undefined;
  if (fam && fam.every(f => heads.includes(f.name))) {
    // every constructor appears: try each
    for (const f of fam) {
      const n = heads.includes(f.name) ? arityIn(rows, f.name) : f.arity;
      const w = useful(specialize(rows, f.name, n), n + width - 1, sib, depth + 1);
      if (w) return [{ c: f.name, args: w.slice(0, n) }, ...w.slice(n)];
    }
    return undefined;
  }
  // some constructor is missing (or the set is open): the rows with a wildcard first decide
  const rest = rows.filter(r => r[0] === null).map(r => r.slice(1));
  const w = useful(rest, width - 1, sib, depth + 1);
  if (!w) return undefined;
  const missing = fam?.find(f => !heads.includes(f.name));
  return [missing ? { c: missing.name, args: Array(missing.arity).fill(WILD) } : WILD, ...w];
}

function show(p: P, top = true): string {
  if (p === null) return '_';
  if (p.c === '[]' || p.c === '::') {
    // back to list syntax
    const items: string[] = [];
    let t: P = p;
    while (t && t.c === '::') {
      items.push(show(t.args[0]));
      t = t.args[1];
    }
    return t === null ? `[${[...items, '.._'].join(', ')}]` : `[${items.join(', ')}]`;
  }
  if (p.c.startsWith('{'))
    return `{ ${p.c
      .slice(1, -1)
      .split(',')
      .map((l, i) => `${l} = ${show(p.args[i])}`)
      .join(', ')} }`;
  if (p.c.startsWith('lit:')) return p.c.slice(4);
  const s = [p.c, ...p.args.map(a => show(a, false))].join(' ');
  return p.args.length && !top ? `(${s})` : s;
}

/** An example of a value the arms miss (arms with a guard do not count), or undefined. */
export function missingCase(pats: { pat: Pat; guarded: boolean }[], sib: Siblings): string | undefined {
  const rows = pats.filter(p => !p.guarded).map(p => [norm(p.pat)]);
  const w = useful(rows, 1, sib);
  if (!w) return undefined;
  if (w[0] === null) {
    // an open set of literals: name the ones handled
    const lits = rows
      .map(r => r[0])
      .filter(h => h && h.c.startsWith('lit:'))
      .map(h => h!.c.slice(4));
    if (lits.length) return `values other than ${lits.join(', ')}`;
  }
  return show(w[0]);
}
