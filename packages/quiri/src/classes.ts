// Light type classes: a few built-in classes that a type variable can be required to belong to, written
// before a type as in PureScript and Haskell: Additive a => List a -> a. There are no user-defined classes
// and no dictionaries: the run-time operations ($rt.ar) already work on every member, so a class only
// tells the checker which types may stand for the variable.
//
//   Additive  + - and sum: numbers (with any units), vectors and matrices of them
//   Ordered   < <= > >=, maximum, minimum and the keys of sortBy: numbers (with any units) and text
import { classRules, prune, rowParts, type Type } from './types.js';
import type { TypeAst } from './syntax.js';

export const CLASSES: Record<string, string> = {
  Additive: 'numbers (with any units), vectors, matrices and records of them, and types with an instance: + - and sum',
  Ordered: 'numbers (with any units) and text: < <= > >=, maximum, minimum, and the keys of sortBy',
  Normed: 'numbers, vectors, matrices and records whose numbers share their units, and types with an instance: norm',
  Combine: 'text, lists and types with an instance: ++ (concatenate) and empty',
  Mappable: 'List, Opt, Vec n and types with an instance: fmap (map over what is inside)',
  Foldable: 'List, Opt, Vec n and types with an instance: toList (the values inside, in order)'
};

classRules.Additive = (t, need) => {
  t = prune(t);
  if (t.t !== 'con') return false;
  if (t.name === 'Num' || t.name === 'Complex') return true;
  if (t.name === 'Vec') {
    need(t.args[1], 'Additive');
    return true;
  }
  if (t.name === 'Matrix') {
    need(t.args[2], 'Additive');
    return true;
  }
  return false;
};
// a record whose fields are all Additive adds field by field ({ x : Num<m>, y : Num<m> })
const builtinAdditive = classRules.Additive;
classRules.Additive = (t, need) => {
  const p = prune(t);
  if (p.t === 'rec') {
    const { fields, tail } = rowParts(p.row);
    if (prune(tail).t !== 'empty') return false;
    for (const [, ft] of fields) need(ft, 'Additive');
    return true;
  }
  return builtinAdditive(p, need);
};
// norm x : Num<units x> (types.ts works out the units, and says so when they differ)
classRules.Normed = t => {
  const p = prune(t);
  return p.t === 'rec' || (p.t === 'con' && ['Num', 'Complex', 'Vec', 'Matrix'].includes(p.name));
};
/** the types whose instance of a built-in class the session provides itself (add@Num, combine@Str …) */
const BUILTIN_HEADS: Record<string, string[]> = {
  Additive: ['Num', 'Complex', 'Vec', 'Matrix'],
  Normed: ['Num', 'Complex', 'Vec', 'Matrix'],
  Combine: ['Str', 'List'],
  Mappable: ['List', 'Opt', 'Vec'],
  Foldable: ['List', 'Opt', 'Vec']
};
export const builtinMember = (cls: string, head: string): boolean => !!BUILTIN_HEADS[cls]?.includes(head);
// ++ joins text and lists (of anything); empty is "" and []
classRules.Combine = (t: Type) => {
  t = prune(t);
  return t.t === 'con' && (t.name === 'Str' || t.name === 'List');
};
// containers: a type that takes its element last (f in f a); Vec n once its size is given
classRules.Mappable = classRules.Foldable = (t: Type) => {
  t = prune(t);
  return (
    t.t === 'con' && (t.name === 'List' || t.name === 'Opt' ? !t.args.length : t.name === 'Vec' && t.args.length === 1)
  );
};
classRules.Ordered = (t: Type) => {
  t = prune(t);
  return t.t === 'con' && (t.name === 'Num' || t.name === 'Str');
};

// ---------------------------------------------------------------- classes declared in notebooks
// class Shape a = area : a -> Num, with laws; instance Shape Figure = area f := …
// An instance is found from the types where they say (the checker marks the method, codegen calls area@Figure),
// else at run time from the value the method is given (dispatch below). One instance per type, found from the
// type's name alone (no overlap): which instance runs is always plain.

/** The name an instance is found by: a named type's name ('record' for a record), or undefined if not known yet. */
export function typeHead(t: Type): string | undefined {
  const p = prune(t);
  return p.t === 'con' ? (p.name === '$app' ? undefined : p.name) : p.t === 'rec' ? 'record' : undefined;
}
/** f a with f a type variable of the class: the value's whole type is where its instance is found from */
const appOfClass = (p: Type, cls: string): boolean => {
  if (p.t !== 'con' || p.name !== '$app') return false;
  const h = prune(p.args[0]);
  return h.t === 'var' && !!h.v.cls?.has(cls);
};

type Step = 'from' | 'to' | number;
/** Where a class's variable is in a method's type, as steps (into a function's parameter or result, a type's argument). */
export function pathToClass(t: Type, cls: string): Step[] | undefined {
  const p = prune(t);
  if (p.t === 'var') return p.v.cls?.has(cls) ? [] : undefined;
  if (appOfClass(p, cls)) return [];
  if (p.t === 'fun') {
    const a = pathToClass(p.from, cls);
    if (a) return ['from', ...a];
    const b = pathToClass(p.to, cls);
    if (b) return ['to', ...b];
    return undefined;
  }
  if (p.t === 'con')
    for (let i = 0; i < p.args.length; i++) {
      const a = pathToClass(p.args[i], cls);
      if (a) return [i, ...a];
    }
  return undefined;
}
export function followPath(t: Type, path: Step[]): Type {
  let p = prune(t);
  for (const s of path) {
    if (s === 'from' && p.t === 'fun') p = prune(p.from);
    else if (s === 'to' && p.t === 'fun') p = prune(p.to);
    else if (typeof s === 'number' && p.t === 'con') p = prune(p.args[s]);
    else return p;
  }
  return p;
}
/** Which parameter has exactly the class's type (the value an instance can be found from at run time), or -1. */
export function dispatchIndex(t: Type, cls: string): number {
  let p = prune(t);
  for (let i = 0; p.t === 'fun'; i++, p = prune(p.to)) {
    const a = prune(p.from);
    if ((a.t === 'var' && a.v.cls?.has(cls)) || appOfClass(a, cls)) return i;
  }
  return -1;
}
/** A method's declared type with the class's variable replaced by the instance's type. */
export function substTypeAst(t: TypeAst, v: string, by: TypeAst): TypeAst {
  const go = (a: TypeAst): TypeAst => {
    switch (a.k) {
      case 'tvar':
        return a.name === v ? by : a;
      case 'tcon':
        return { ...a, args: a.args.map(go) };
      case 'tfun':
        return { ...a, from: go(a.from), to: go(a.to) };
      case 'trec':
        return { ...a, fields: a.fields.map(([l, f]) => [l, go(f)] as [string, TypeAst]) };
      case 'tref':
        return { ...a, base: go(a.base) };
      case 'tcls':
        return { ...a, cls: a.cls.filter(([, n]) => n !== v), ty: go(a.ty) };
      case 'tbind':
        return { ...a, ty: go(a.ty) };
      default:
        return a;
    }
  };
  return go(t);
}
