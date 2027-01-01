// Type class instances and laws: dispatch, generated tests and proofs.
// These are Session methods kept in their own file; the session delegates to the ones others call.
import { type ItemResult } from './check.js';
import { genItem } from './codegen.js';
import { refSigOf, substitute } from './verify.js';
import { QuiriError, type Expr, type Item } from './syntax.js';
import { messageOf } from './errors.js';
import { generator, numBounds, within } from './generators.js';
import { instantiate, unify, prune, rowParts, type Type } from './types.js';
import { SILENT, knownLine, type Output, type Session } from './session.js';

/** A function call that may be treated as a value of its arguments (no effects in its type). */
export function isPure(ses: Session, name: string): boolean {
  const b = ses.checker.values.get(name);
  if (!b) return false;
  if (b.kind === 'module') return ses.pureModules.has(name);
  const effects = (t: Type): boolean => {
    t = prune(t);
    if (t.t === 'fun') return rowParts(t.eff).fields.length > 0 || effects(t.from) || effects(t.to);
    if (t.t === 'con') return t.args.some(effects);
    return false;
  };
  return !effects(b.scheme.type);
}

/** instance Shape Figure = …: its definitions run as area@Figure (checked against the class's types), then
 *  each law of the class is proved or tested for Figure, so a wrong instance is found where it is written. */
export async function instance(
  ses: Session,
  it: Extract<Item, { k: 'instance' }>,
  res: ItemResult,
  out: Output,
  show: boolean
): Promise<void> {
  for (const sub of res.items ?? []) await ses.item(sub, SILENT);
  const ci = ses.checker.classes.get(it.cls)!;
  const head = res.name!;
  if (show || ci.laws.length)
    out.log(
      `instance ${it.cls} ${head}${ci.laws.length ? `: the laws of ${it.cls}` : ''}
`,
      'stdout'
    );
  for (let i = 0; i < ci.laws.length; i++) {
    const l = ci.laws[i];
    const law: Extract<Item, { k: 'law' }> = {
      ...l,
      params: l.params.map((p, j) => {
        const oc = ci.ofClass[i][j];
        if (oc === true) return { ...p, ty: it.ty };
        // f a, for an instance of a type that takes arguments (Mappable List): tested on List Num
        if (typeof oc === 'number' && it.ty.k === 'tcon') {
          const num = { k: 'tcon' as const, name: 'Num', args: [] };
          return { ...p, ty: { ...it.ty, args: [...it.ty.args, ...Array.from({ length: oc }, () => num)] } };
        }
        return p;
      })
    };
    // a law that fails is this instance's error: shown at the instance (the law itself is written with the class)
    try {
      await ses.item(law, out);
    } catch (e) {
      if (e instanceof QuiriError)
        throw new QuiriError(
          `instance ${it.cls} ${head} breaks the law '${l.name}' of ${it.cls}: ${e.message.replace(/^law '[^']*' fails /, 'it fails ')}`,
          it.at,
          e.kind
        );
      throw e;
    }
  }
}

/** A class method: finds the instance from the value it is given (its parameter number k), when the checker
 *  could not tell from the types (in a function that works for any member of the class). */
export function dispatcher(ses: Session, cls: string, name: string, k: number): unknown {
  if (k < 0) return undefined; // a method that takes no value of the type: always chosen by the checker
  // the instance's name in the environment, remembered per constructor (values of a type of one's own) or per kind of
  // plain value: the lookup is then one Map get and one property read, not working out the type each call. The
  // environment is read each time, so an instance defined again in a later cell is used at once.
  const keys = new Map<unknown, string>();
  const keyOf = (v: unknown): unknown => {
    if (v && typeof v === 'object') {
      const t = (v as { $?: unknown }).$;
      return typeof t === 'string' ? t : Array.isArray(v) ? Array : (v as object).constructor;
    }
    return typeof v;
  };
  // the last kind of value and its instance: a loop over values of one type skips even the Map (kept only while no
  // new code has run, so an instance defined again is seen)
  let lastK: unknown,
    lastF: any,
    lastGen = -1;
  const pick = (v: unknown): any => {
    const kk = keyOf(v);
    if (kk === lastK && lastGen === ses.gen) return lastF;
    let key = keys.get(kk);
    // a record, matrix or complex number shares its key with other objects: those are not remembered
    if (key === undefined) {
      key = `${name}@${headOf(ses, v, name)}`;
      if (typeof kk === 'string' || kk === Array) keys.set(kk, key);
    }
    const f = ses.env[key];
    if (!f) throw new Error(`${name}: there is no instance of ${cls} for ${key.slice(name.length + 1)}`);
    if (typeof kk === 'string' || kk === Array) {
      lastK = kk;
      lastF = f;
      lastGen = ses.gen;
    }
    return f;
  };
  // the value that decides is argument k (0, 1 or 2 nearly always): curried functions of that many arguments, with
  // no list of arguments built per call
  if (k === 0) return (x: unknown) => pick(x)(x);
  if (k === 1) return (a: unknown) => (x: unknown) => pick(x)(a)(x);
  if (k === 2) return (a: unknown) => (b: unknown) => (x: unknown) => pick(x)(a)(b)(x);
  const go =
    (args: unknown[]) =>
    (x: unknown): unknown => {
      const a = [...args, x];
      if (a.length <= k) return go(a);
      return a.reduce((f: any, v) => f(v), pick(a[k]));
    };
  return go([]);
}

/** The constructors of a type of the notebook's own, with their argument types (for a law's random values). */
export function adtOf(ses: Session, t: Type): { name: string; args: Type[] }[] | undefined {
  const p = prune(t);
  if (p.t !== 'con') return undefined;
  const cs = [...ses.checker.ctors].filter(([, c]) => c.type === p.name);
  if (!cs.length) return undefined;
  return cs.map(([name, c]) => {
    let ty = prune(instantiate(c.scheme));
    const args: Type[] = [];
    for (let i = 0; i < c.arity && ty.t === 'fun'; i++) {
      args.push(ty.from);
      ty = prune(ty.to);
    }
    try {
      unify(ty, p);
    } catch {
      /* a constructor of another instantiation: its arguments as declared */
    }
    return { name, args };
  });
}

/** The name of a value's type, as instances are found by it (classes.ts). */
export function headOf(ses: Session, v: unknown, method: string): string {
  if (typeof v === 'string') return 'Str';
  if (typeof v === 'boolean') return 'Bool';
  if (ses.rt.ar.isNum(v)) return 'Num';
  if (Array.isArray(v)) return `${method}@Vec` in ses.env ? 'Vec' : 'List';
  if (v && typeof v === 'object') {
    const o = v as { $?: unknown; $mat?: boolean; $cx?: boolean };
    if (o.$mat) return 'Matrix';
    if ((o as { $grid?: unknown }).$grid) return 'Grid';
    if ((o as { $seq?: unknown }).$seq) return 'Seq';
    if (o.$cx) return 'Complex';
    if (typeof o.$ === 'string') return ses.checker.ctors.get(o.$)?.type ?? o.$;
    return 'record';
  }
  return typeof v;
}

/** A law: proved by the verifier, or else tested on random values (a failure is shrunk and reported). */
export async function law(ses: Session, it: Extract<Item, { k: 'law' }>, res: ItemResult, out: Output): Promise<void> {
  const proof = ses.verifier.law(it);
  const keep = (law: 'proved' | 'tested' | 'few') =>
    ses.trust.set(`law ${it.name}`, { kind: 'law', cell: ses.current ?? '', proved: 0, checks: [], law });
  if (proof.proved) {
    keep('proved');
    out.log(
      `law ${it.name}\n    proved${proof.reasons.length ? `, using ${proof.reasons.join('; ')}` : ' by arithmetic alone'}\n`,
      'stdout'
    );
    return;
  }
  const at = it.at;
  const fnOf = (params: string[], body: Expr): ((...a: unknown[]) => unknown) => {
    const def: Item = { k: 'def', name: '$law', params: params.map(name => ({ k: 'pvar', name, at })), body, at };
    const g = genItem(def, ses.genEnv())!;
    const f = ses.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + g.body)(ses.env, ses.rt) as any;
    return (...a: unknown[]) => a.reduce((h: any, x) => h(x), f);
  };
  const names = it.params.map(p => p.name);
  const holds = fnOf(names, it.body);
  const allowed = it.params.map(p => {
    const s = p.ty && refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } });
    const pred = s?.params[0].pred;
    if (!pred) return () => true;
    const f = fnOf(['it'], {
      k: 'let',
      pat: { k: 'pvar', name: p.name, at },
      value: { k: 'var', name: 'it', at },
      body: pred,
      at
    });
    return (v: unknown) => {
      try {
        return f(v) === true;
      } catch {
        return false;
      }
    };
  });
  // list elements are drawn inside the bounds of their refinement, List (Num where it >= 0)
  const elemPreds = it.params.map(p =>
    p.ty ? refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } })?.params[0].elem : undefined
  );
  const gens = res.paramTypes!.map((t, i) =>
    generator(t, it.params[i].name, elemPreds[i] && numBounds(elemPreds[i]!, 'it'), t => adtOf(ses, t))
  );
  const elemOk = elemPreds.map(pr => pr && fnOf(['it'], pr));
  // numbers are drawn inside the bounds their refinements state, which may name earlier parameters
  const preds = it.params.map((p, i) => {
    const s = p.ty && refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } });
    const nt = prune(res.paramTypes![i]);
    return nt.t === 'con' && nt.name === 'Num' ? s?.params[0].pred : undefined;
  });
  const draw = (size: number): unknown[] => {
    const vals: unknown[] = [],
      env = new Map<string, number>();
    it.params.forEach((p, i) => {
      const pred = preds[i];
      const v = pred ? within(gens[i], numBounds(pred, p.name, env)).gen(size) : gens[i].gen(size);
      vals.push(v);
      if (typeof v === 'number') env.set(p.name, v);
    });
    return vals;
  };
  const ok = (vals: unknown[]): string | undefined => {
    // undefined if the law holds for these values
    try {
      return holds(...vals) === true ? undefined : 'it is false';
    } catch (e) {
      return messageOf(e);
    }
  };
  // all conditions together: a parameter's condition may name earlier parameters
  const conds = it.params
    .map(
      (p, i) =>
        preds[i] ??
        (p.ty && refSigOf({ k: 'tfun', from: p.ty, to: { k: 'tcon', name: 'Unit', args: [] } })?.params[0].pred)
    )
    .map((pr, i) => pr && substitute(pr, new Map([['it', { k: 'var', name: it.params[i].name, at } as Expr]])))
    .filter((x): x is Expr => !!x);
  const allTogether = conds.length
    ? fnOf(
        names,
        conds.reduce((a, b) => ({ k: 'bin', op: '&&', l: a, r: b, at }) as Expr)
      )
    : undefined;
  const fits = (vals: unknown[]) => {
    try {
      if (!elemOk.every((f, i) => !f || (Array.isArray(vals[i]) && (vals[i] as unknown[]).every(x => f(x) === true))))
        return false;
      return !allTogether || allTogether(...vals) === true;
    } catch {
      return false;
    }
  };
  void allowed;
  const N = 300;
  let tested = 0;
  for (let k = 0; k < N * 20 && tested < N; k++) {
    const vals = draw(Math.min(1, (tested / N) * 1.5 + 0.1));
    if (!fits(vals)) continue;
    tested++;
    let why = ok(vals);
    if (!why) continue;
    // shrink: simpler values that still break the law
    for (let progress = true, steps = 0; progress && steps < 300; steps++) {
      progress = false;
      for (let i = 0; i < vals.length && !progress; i++)
        for (const c of gens[i].shrink(vals[i])) {
          const v2 = vals.slice();
          v2[i] = c;
          const w = fits(v2) ? ok(v2) : undefined;
          if (w) {
            vals.splice(0, vals.length, ...v2);
            why = w;
            progress = true;
            break;
          }
        }
    }
    const shown = names.map((n, i) => `${n} = ${ses.rt.show(vals[i], 1)}`).join(', ');
    throw new QuiriError(`law '${it.name}' fails${shown ? ` for ${shown}` : ''}: ${why}`, at, 'LawError');
  }
  keep(tested < N / 10 ? 'few' : 'tested');
  if (tested < N / 10)
    out.log(`law ${it.name}\n    not proved, and few random values meet its conditions (${tested} tested)\n`, 'stdout');
  else
    out.log(
      `law ${it.name}\n    not proved; held for ${tested} random values${knownLine(proof.known, '    ')}\n`,
      'stdout'
    );
}
