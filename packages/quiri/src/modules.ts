import { BAYES_NAMES, CEBRA_NAMES, SPACE_NAMES, UI_NAMES } from './builtin-names.js';
// Modules: a small core is always in scope; the rest of the library is imported.
//
//   import stats                  stats.mean xs
//   import stats as s             s.mean xs
//   import stats (mean, median)   mean xs
//   import units (*)              every unit constant
//
// A module member is stored under its qualified name ("stats.mean"), which no program can write
// (a dot is field access), so a user's own `mean` never hides the library's. This pass, run before
// type checking, rewrites `alias.member` into that name.

import type { Expr, Item, Pat, Pos } from './syntax.js';
import { QuiriError } from './syntax.js';
import { AD_NAMES } from './ad.js';
import { MATHS_CORE, MATHS_NAMES } from './maths.js';
import { TABLE_NAMES } from './tables.js';
import { GPU_NAMES } from './gpu.js';
import { LIBRARY_INDEX } from './libs/index.js';

export const MODULES: Record<
  string,
  { about: string; names: string[]; types?: string[]; hidden?: Record<string, string>; core?: string[] }
> = {
  frames: {
    about: 'tables from files: CSV, columns, Apache Arrow',
    names: ['readCsv', 'parseCsv', 'readColumns', 'rows', 'columns', 'readArrow', 'writeArrow', 'toArrow', 'fromArrow']
  },
  chart: {
    about: 'charts: layers, titles, axes',
    names: [
      'plot',
      'line',
      'path',
      'points',
      'pointsBy',
      'steps',
      'bars',
      'errorBars',
      'histogram',
      'histogramBy',
      'curve',
      'tiles',
      'heat',
      'diverging',
      'shade',
      'guide',
      'band',
      'labels',
      'rules',
      'named',
      'titled',
      'xLabel',
      'yLabel',
      'zLabel',
      'logX',
      'logY',
      'xRange',
      'yRange',
      'size',
      'vegaLite'
    ]
  },
  units: {
    about: 'units of measure and physical constants (SI)',
    names: [
      'meter',
      'second',
      'kilogram',
      'kelvin',
      'ampere',
      'mole',
      'km',
      'cm',
      'mm',
      'micrometer',
      'nm',
      'angstrom',
      'gram',
      'minute',
      'hour',
      'day',
      'year',
      'gigayear',
      'ms',
      'microsecond',
      'ns',
      'femtosecond',
      'century',
      'degree',
      'arcsecond',
      'solarMass',
      'earthMass',
      'astronomicalUnit',
      'lightyear',
      'parsec',
      'megaparsec',
      'newton',
      'joule',
      'watt',
      'hertz',
      'coulomb',
      'volt',
      'eV',
      'jansky',
      'speedOfLight',
      'planck',
      'hbar',
      'boltzmann',
      'gravitation',
      'elementaryCharge',
      'electronMass',
      'protonMass',
      'avogadro'
    ]
  },
  linalg: {
    about:
      'more on vectors and matrices with sizes in their types (vec, norm and dot, and + - * on vectors, are in the core)',
    names: [
      'vlist',
      'vlength',
      'vfill',
      'vgen',
      'vsize',
      'vmap',
      'vzip',
      'vzip3',
      'vzip4',
      'vappend',
      'vcons',
      'vhead',
      'vtail',
      'matchSize',
      'matrix',
      'fromRows',
      'fromColumns',
      'rowsOf',
      'columnsOf',
      'transpose',
      'matmul',
      'mulVec',
      'solve',
      'eigen',
      'tabulate',
      'identity',
      'mmap',
      'stack',
      'hcat',
      'row',
      'column',
      'entry',
      'outer',
      'sparse',
      'mulSparse',
      'solveCG'
    ]
  },
  space: {
    about: '3D views you can turn: points3, points3By, points3Colored, path3, surface, mesh, isosurface, in a scene',
    names: SPACE_NAMES
  },
  grids: {
    about: 'arrays with named dimensions (like xarray), and Zarr files',
    names: [
      'gridOf',
      'fromTable',
      'cells',
      'values',
      'sizes',
      'mapGrid',
      'combine',
      'reduce',
      'select',
      'pick',
      'coords',
      'load',
      'readZarr',
      'writeZarr'
    ]
  },
  bayes: {
    about:
      'probabilistic models: distributions, Sample and Factor, inference (enumerate, importance, rejection, mh, smc)',
    names: BAYES_NAMES
  },
  maths: {
    about:
      "more mathematics: gamma, lgamma, digamma, beta, erf, erfc, factorial, choose, gcd, lcm, log1p, expm1, log2, cbrt, asinh, acosh, atanh, hypot, clamp, lerp, mod, sign, trunc, frac, radians, degrees, tau, e (and the core's sqrt, exp, sin, … under maths. too)",
    names: MATHS_NAMES,
    core: MATHS_CORE
  },
  calculus: {
    about: 'exact derivatives of quiri functions (automatic differentiation): derivative, gradient, minimize',
    names: AD_NAMES
  },
  cebra: {
    about:
      'CEBRA embeddings of recordings (neural data, with or without behaviour), trained in the notebook: train, trainWith, embed, losses, defaults',
    names: CEBRA_NAMES
  },
  gpu: {
    about:
      'step functions repeated on the graphics card (WebGPU): run (in a notebook), repeat (in an app), processor, status',
    names: GPU_NAMES
  },
  ui: {
    about:
      'apps: init, update and view (in the style of Elm), drawn by React: page, card, grid, stat, chart, table, slider, choose, toggle, button, textbox',
    names: UI_NAMES
  },
  tables: {
    about: 'data-frame verbs on lists of records, typed by column: summarise, tally, innerJoin, describe',
    names: TABLE_NAMES
  },
  optics: {
    about: 'lenses, prisms and traversals for nested data',
    names: ['lens', 'andThen', 'view', 'set', 'over', 'listOf', 'every', 'some', 'filtered', 'at', 'both']
  }
};

// the libraries written in quiri (libs/*), compiled ahead of time: their exported names
// (a library may add to a module with built-in members, as bayes does: inference in quiri, distributions built in)
for (const lib of LIBRARY_INDEX) {
  const own = lib.names;
  const builtIn = (MODULES[lib.module]?.names ?? []).filter(n => !own.includes(n));
  MODULES[lib.module] = { ...MODULES[lib.module], about: lib.about, names: [...builtIn, ...own] };
}
/** names that come from a library (loaded on the module's first import), as module.name */
export const LIBRARY_NAMES = new Set(LIBRARY_INDEX.flatMap(l => l.names.map(n => `${l.module}.${n}`)));

/** module of each member */
export const MODULE_OF = new Map<string, string>(
  Object.entries(MODULES).flatMap(([m, { names, core }]) =>
    names.filter(n => !core?.includes(n)).map(n => [n, m] as [string, string])
  )
);
export const qualified = (module: string, name: string) => `${module}.${name}`;
/** a qualified name's own name: stats.mean -> mean */
export const baseName = (n: string) => n.slice(n.indexOf('.') + 1);

/** The hint for a name that is not in scope but is in a module. */
export function importHint(name: string, aliases: Map<string, string>): string | undefined {
  const m = MODULE_OF.get(name);
  if (!m) return undefined;
  const alias = [...aliases].find(([, mod]) => mod === m)?.[0];
  return alias
    ? ` (it is in the module ${m}, imported as '${alias}': write ${alias}.${name}, or import ${m} (${name}))`
    : ` (it is in the module ${m}: add 'import ${m} (${name})', or 'import ${m}' and write ${m}.${name})`;
}

function patNames(p: Pat, out: Set<string>): void {
  const q = p as any;
  if (q.k === 'pvar') out.add(q.name);
  for (const v of Object.values(q)) {
    if (Array.isArray(v))
      v.forEach(x => {
        if (x && typeof x === 'object') {
          if ('k' in x) patNames(x as Pat, out);
          else if (Array.isArray(x)) x.forEach(y => y && typeof y === 'object' && 'k' in y && patNames(y, out));
        }
      });
    else if (v && typeof v === 'object' && typeof (v as any).k === 'string' && (v as any).k.startsWith('p'))
      patNames(v as Pat, out);
  }
}

/** Rewrite alias.member into the member's qualified name, in place. */
export function resolveModules(it: Item, aliases: Map<string, string>): void {
  if (!aliases.size) return;
  qualifiedNames(it, aliases);
  /** the modules opened around the expression being read (stats.( ... )), innermost last */
  const opens: string[] = [];
  const go = (e: any, bound: Set<string>): any => {
    if (!e || typeof e !== 'object') return e;
    if (Array.isArray(e)) return e.map(x => go(x, bound));
    if (e.k === 'open') {
      const m = aliases.get(e.module);
      if (m === undefined || bound.has(e.module))
        throw new QuiriError(
          `'${e.module}' is not an imported module, so ${e.module}.( ... ) can't open it`,
          e.at,
          'TypeError'
        );
      opens.push(m);
      try {
        return go(e.body, bound);
      } finally {
        opens.pop();
      }
    }
    // inside stats.( ... ): a free name the module exports is the module's
    if (opens.length && (e.k === 'var' || e.k === 'con') && !bound.has(e.name)) {
      for (let i = opens.length - 1; i >= 0; i--)
        if (MODULES[opens[i]].names.includes(e.name)) return { k: e.k, name: qualified(opens[i], e.name), at: e.at };
      return e;
    }
    if (e.k === 'field' && e.obj?.k === 'var' && aliases.has(e.obj.name) && !bound.has(e.obj.name)) {
      const m = aliases.get(e.obj.name)!;
      if (!MODULES[m].names.includes(e.label)) {
        privateCtor(m, e.label, e.at);
        const near = MODULES[m].names.filter(n => n.toLowerCase().startsWith(e.label.slice(0, 3).toLowerCase()));
        throw new QuiriError(
          `the module ${m} has no '${e.label}'${near.length ? ` (did you mean ${near.join(', ')}?)` : ''}; it has ${MODULES[m].names.join(', ')}`,
          e.at,
          'TypeError'
        );
      }
      // geo.Box: a module's constructor
      return { k: /^[A-Z]/.test(e.label) ? 'con' : 'var', name: qualified(m, e.label), at: e.at };
    }
    const scoped = (pats: Pat[], body: any) => {
      const b = new Set(bound);
      pats.forEach(p => patNames(p, b));
      return go(body, b);
    };
    switch (e.k) {
      case 'lam':
        e.body = scoped(e.params, e.body);
        return e;
      case 'let': {
        const b = new Set(bound);
        patNames(e.pat, b);
        e.value = go(e.value, b);
        e.body = go(e.body, b);
        return e;
      }
      case 'match':
        e.scrut = go(e.scrut, bound);
        for (const a of e.arms) {
          const b = new Set(bound);
          patNames(a.pat, b);
          if (a.guard) a.guard = go(a.guard, b);
          a.body = go(a.body, b);
        }
        return e;
      case 'handle':
      case 'handler':
        if (e.body) e.body = go(e.body, bound);
        if (e.using) e.using = go(e.using, bound);
        if (e.ret) e.ret.body = scoped([e.ret.pat], e.ret.body);
        for (const o of e.ops) o.body = scoped([o.pat], o.body);
        return e;
    }
    for (const [k, v] of Object.entries(e)) if (k !== 'at' && v && typeof v === 'object') e[k] = go(v, bound);
    return e;
  };
  const bound = new Set<string>();
  switch (it.k) {
    case 'def':
      it.params.forEach(p => patNames(p, bound));
      it.body = go(it.body, bound);
      return;
    case 'expr':
    case 'bind':
      it.expr = go(it.expr, bound);
      return;
    case 'law':
      it.params.forEach(p => bound.add(p.name));
      it.body = go(it.body, bound);
      return;
    case 'proof': {
      it.params.forEach(p => bound.add(p.name));
      it.lhs = go(it.lhs, bound);
      it.rhs = go(it.rhs, bound);
      if (it.steps) it.steps = it.steps.map(e => go(e, bound));
      for (const c of it.cases ?? []) {
        const b = new Set(bound);
        patNames(c.pat, b);
        c.steps = c.steps.map(e => go(e, b));
      }
      return;
    }
  }
}

/** A constructor that its module keeps private (its type is abstract): the error, naming the module's functions. */
function privateCtor(m: string, label: string, at: unknown): void {
  const type = MODULES[m].hidden?.[label];
  if (!type) return;
  const fs = MODULES[m].names.filter(n => /^[a-z]/.test(n));
  throw new QuiriError(
    `the constructors of ${type} are private to the module ${m}${fs.length ? `; use its functions: ${fs.join(', ')}` : ''}`,
    at as Pos,
    'TypeError'
  );
}

/** g.Box in a type or a pattern, with g a module's alias: the module's name for it (geo.Box). */
function qualifiedNames(node: any, aliases: Map<string, string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach(n => qualifiedNames(n, aliases));
  if ((node.k === 'tcon' || node.k === 'pcon') && typeof node.name === 'string' && node.name.includes('.')) {
    const dot = node.name.lastIndexOf('.');
    const [alias, label] = [node.name.slice(0, dot), node.name.slice(dot + 1)];
    const m = aliases.get(alias);
    if (m === undefined)
      throw new QuiriError(`there is no module '${alias}' here (import it first)`, node.at, 'TypeError');
    if (node.k === 'pcon' && !MODULES[m].names.includes(label)) privateCtor(m, label, node.at);
    if (node.k === 'pcon' && !MODULES[m].names.includes(label))
      throw new QuiriError(`the module ${m} has no constructor '${label}'`, node.at, 'TypeError');
    node.name = qualified(m, label);
  }
  for (const [k, v] of Object.entries(node)) if (k !== 'at' && v && typeof v === 'object') qualifiedNames(v, aliases);
}

/** Expression-level form, for %type. */
export function resolveExpr(e: Expr, aliases: Map<string, string>): Expr {
  const it = { k: 'expr', expr: e, at: e.at } as unknown as Item;
  resolveModules(it, aliases);
  return (it as any).expr;
}
