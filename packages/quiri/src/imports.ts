// Imports: library modules, quiri files, compiled libraries and JavaScript packages.
// These are Session methods kept in their own file; the session delegates to the ones others call.
import { freeVars } from './inline.js';
import { readDts, type Loader } from './dts.js';
import { MODULES, qualified } from './modules.js';
import { QuiriError, parseItem, parseType, splitItems, type Item, type Pos } from './syntax.js';
import { signaturesOf, type CompiledLibrary, type Primitive } from './library.js';
import { type Scheme } from './types.js';
import { FILE_MODULES, SILENT, type Output, type Package, type Session } from './session.js';

/** The names the prelude (quiri source) defines, read with the parser. */
/** names that were in a module and are now in the core: importing them from it still works (and does nothing) */
const MOVED_TO_CORE: Record<string, string> = { vec: 'linalg', norm: 'linalg', dot: 'linalg' };

function esmSh(pkg: string): Package {
  const url = `https://esm.sh/${pkg}`;
  return {
    url,
    entry: async () => {
      const r = await fetch(url, { method: 'HEAD' });
      const t = r.headers.get('x-typescript-types');
      return t ? new URL(t, url).href : undefined;
    },
    load: async (path: string) => {
      if (!/^https?:/.test(path)) return undefined;
      const r = await fetch(path);
      return r.ok ? r.text() : undefined;
    }
  };
}

/** import stats; import stats as s; import stats (mean, sd); import units (*) */
export async function importModule(
  ses: Session,
  it: Extract<Item, { k: 'use' }>,
  out: Output,
  asked = false
): Promise<void> {
  // a file module is read again on every import: a cell that runs again starts from the state before it
  // (without the module's names), and the file may have changed
  if (!MODULES[it.module] || FILE_MODULES.has(it.module)) await loadModuleFile(ses, it);
  const mod = MODULES[it.module];
  if (mod && !FILE_MODULES.has(it.module)) {
    await ses.loadRuntimes(it.module);
    await ses.loadLibraries(it.module);
  }
  if (!mod)
    throw new QuiriError(
      `there is no module '${it.module}'; the modules are ${Object.keys(MODULES).join(', ')} (everything else is always there)`,
      it.at
    );
  const taken = ses.checker.values.get(it.alias);
  if (taken && !ses.importedNames.has(it.alias))
    throw new QuiriError(`'${it.alias}' is already a name here; import ${it.module} as another name`, it.at);
  ses.checker.moduleAliases.set(it.alias, it.module);
  const names = it.names === '*' ? mod.names : (it.names ?? []);
  for (const n of names) {
    if (!mod.names.includes(n) && MOVED_TO_CORE[n] === it.module) continue; // vec, norm, dot: in the core now, so importing them changes nothing
    if (mod.types?.includes(n)) {
      // a file module's type, unqualified from here on (import geo (Box))
      ses.checker.typeNames.set(n, qualified(it.module, n));
      continue;
    }
    if (/^[A-Z]/.test(n) && mod.names.includes(n)) {
      // one of its exported constructors
      ses.checker.ctors.set(n, ses.checker.ctors.get(qualified(it.module, n))!);
      continue;
    }
    if (!mod.names.includes(n))
      throw new QuiriError(`the module ${it.module} has no '${n}'; it has ${mod.names.join(', ')}`, it.at);
    const q = qualified(it.module, n);
    ses.checker.define(n, (ses.checker.values.get(q) as any).scheme);
    ses.checker.values.set(n, ses.checker.values.get(q)!); // the same binding: rows stays rows
    ses.env[n] = ses.env[q];
    ses.verifier.rename(q, n, true);
    ses.importedNames.add(n);
  }
  if (out === SILENT) return;
  // import stats (mean) ?   the module, and the type of each name brought in (or of all, for the module itself)
  // import chart (*) under %types on: the names on one line (all their types only when asked with ?)
  if (it.names === '*' && !asked) {
    out.log(
      `${it.module}: ${mod.about}; ${names.length} names: ${names.filter(n => !mod.core?.includes(n)).join(', ')} (end the import with ? for their types)\n`,
      'stdout'
    );
    return;
  }
  const shown = names.length ? names : mod.names.filter(n => !mod.core?.includes(n)); // not the core's copies (maths.exp)
  const typeOf = (n: string) =>
    (ses.inspect(names.length ? n : qualified(it.module, n))?.replace(`${it.module}.`, `${it.alias}.`) ?? n).split(
      '\n'
    )[0];
  out.log(`${it.module}: ${mod.about}\n${shown.map(n => `  ${typeOf(n)}`).join('\n')}\n`, 'stdout');
}

/** A file's module line, module geo (Shape(..), Box, make): what it exports. Undefined if text isn't one. */
export function moduleLine(
  text: string,
  at: Pos
): { name: string; values: string[]; types: string[]; open: string[]; text: string } | undefined {
  const flat = text.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();
  if (!/^module\b/.test(flat)) return undefined;
  const m = /^module ([a-z][\w]*) ?\((.*)\)$/.exec(flat);
  if (!m)
    throw new QuiriError(`a module line reads: module <name> (<what it offers>), as module geo (Box(..), make)`, at);
  const out = { name: m[1], values: [] as string[], types: [] as string[], open: [] as string[], text: flat };
  for (const raw of m[2].split(',')) {
    const e = raw.trim();
    if (/^[a-z][\w]*'*$/.test(e)) out.values.push(e);
    else if (/^[A-Z]\w*$/.test(e)) out.types.push(e);
    else if (/^[A-Z]\w* ?\(\.\.\)$/.test(e)) out.open.push(e.replace(/ ?\(\.\.\)$/, ''));
    else
      throw new QuiriError(
        `'${e}' in the module line: list values (make), types (Box: its constructors stay private) or types with their constructors (Box(..))`,
        at
      );
  }
  return out;
}

export async function loadModuleFile(ses: Session, it: Extract<Item, { k: 'use' }>): Promise<void> {
  let code: string | undefined;
  let file = `${it.module}.qi`;
  try {
    code = ses.readFile ? await ses.readFile(file) : undefined;
  } catch {
    code = undefined;
  }
  if (code === undefined) {
    // a module from a quiri package (quiri.json beside the notebook, or %add): packages.ts, loaded only now
    const { packageModule } = await import('./packages.js');
    let found: Awaited<ReturnType<typeof packageModule>>;
    try {
      found = await packageModule(ses, it.module);
    } catch (e) {
      if (e instanceof QuiriError) throw new QuiriError(e.message, it.at, e.kind);
      throw e;
    }
    if (found) [code, file] = [found.code, found.file];
  }
  if (code === undefined)
    throw new QuiriError(
      `there is no module '${it.module}': no file ${file} next to this program, and no package of this notebook (quiri.json, %add) has it; the library modules are ${Object.keys(
        MODULES
      )
        .filter(m => !FILE_MODULES.has(m))
        .join(', ')}`,
      it.at
    );
  if (ses.moduleFiles.has(it.module)) return; // a file that imports itself, while it loads
  ses.moduleFiles.add(it.module);
  FILE_MODULES.add(it.module);
  const names: string[] = [];
  // the module's definitions are visible outside only under its name (geo.make): what the notebook had under
  // the same bare names is put back afterwards, and the module's own bare names go
  const before = ses.capture();
  const sessionMaps = [ses.arities, ses.inlineAsts, ses.definedAt] as Map<string, unknown>[];
  const sessionBefore = sessionMaps.map(m => new Map(m));
  // source maps of its definitions show this file (session.sourceFile)
  const was = [ses.runCode, ses.sourceName, ses.checker.modulePrefix] as const;
  ses.runCode = code;
  ses.sourceName = file;
  ses.checker.modulePrefix = it.module;
  let spec: ReturnType<typeof moduleLine>;
  const signed = new Set<string>();
  let first = true;
  /** the module's types and constructors, by their bare names (geo.Box is kept, Box goes) */
  const typeNames: string[] = [];
  const ctorNames: string[] = [];
  try {
    for (const [line0, text] of splitItems(code)) {
      if (/^\s*%/.test(text)) continue;
      try {
        const line = moduleLine(text, { line: line0 + 1, col: 1 });
        if (line) {
          if (!first) throw new QuiriError('the module line comes first in the file', { line: line0 + 1, col: 1 });
          if (line.name !== it.module)
            throw new QuiriError(`this file is ${file}, so its module line names ${it.module}, not ${line.name}`, {
              line: line0 + 1,
              col: 1
            });
          spec = line;
          ses.checker.moduleSpec = { types: new Set(line.types), open: new Set(line.open) };
          ses.checker.moduleValues.set(it.module, line.values);
          first = false;
          continue;
        }
        first = false;
        const sub = parseItem(text, line0);
        await ses.item(sub, SILENT);
        if (sub.k === 'def' || sub.k === 'bind') names.push(sub.name);
        else if (sub.k === 'type') {
          typeNames.push(sub.name);
          ctorNames.push(...sub.ctors.map(c => c.name));
        } else if (sub.k === 'sig') signed.add(sub.name); // its def follows
      } catch (e) {
        if (e instanceof QuiriError)
          throw new QuiriError(`in ${file}, line ${e.at?.line ?? 1}: ${e.message}`, it.at, e.kind);
        throw e;
      }
    }
  } finally {
    [ses.runCode, ses.sourceName, ses.checker.modulePrefix] = was;
    ses.checker.moduleSpec = undefined;
    ses.moduleFiles.delete(it.module);
  }
  // the module line: what it lists is defined here, and a listed value has a written signature
  if (spec) {
    const bad = (why: string) => new QuiriError(`in ${file}, the module line: ${why}`, it.at, 'TypeError');
    for (const v of spec.values) {
      if (!names.includes(v)) throw bad(`'${v}' isn't defined in the file`);
      if (!signed.has(v))
        throw bad(`'${v}' needs a written signature (${v} : ...): the module line is the module's contract`);
    }
    for (const t of [...spec.types, ...spec.open])
      if (!typeNames.includes(t)) throw bad(`there is no type '${t}' in the file`);
  }
  const exported = spec ? spec.values : names;
  const exportedCtors = spec
    ? ctorNames.filter(c => {
        const owner = [...ses.checker.ctors.values()].find(e => e.tag === qualified(it.module, c));
        return owner && !owner.hidden;
      })
    : ctorNames;
  for (const n of new Set(exported)) {
    const q = qualified(it.module, n);
    const b = ses.checker.values.get(n);
    if (!b) continue;
    if (b.kind === 'value') ses.checker.define(q, (b as any).scheme);
    ses.checker.values.set(q, b);
    ses.env[q] = ses.env[n];
    ses.verifier.rename(n, q, true);
    const k = ses.arities.get(n);
    if (k !== undefined) ses.arities.set(q, k);
    const d = ses.inlineAsts.get(n);
    if (d) {
      ses.inlineAsts.set(q, d);
      ses.definedAt.set(q, ses.definedAt.get(n)!);
    }
  }
  // the bare names: back to what the notebook had, or gone (the module's code keeps its own references)
  const after = ses.capture();
  for (const n of new Set([...names, ...typeNames, ...ctorNames])) {
    for (const k of Object.keys(after)) {
      if (k === 'env' || k === 'pure') continue;
      if (before[k].has(n)) after[k].set(n, before[k].get(n));
      else after[k].delete(n);
    }
    if (before.env.has(n)) after.env.set(n, before.env.get(n));
    else after.env.delete(n);
    sessionMaps.forEach((m, i) => (sessionBefore[i].has(n) ? m.set(n, sessionBefore[i].get(n)) : m.delete(n)));
  }
  ses.restore(after);
  MODULES[it.module] = {
    about: spec ? `your file ${file}: ${spec.text}` : `your file ${file}`,
    names: [...new Set([...exported, ...exportedCtors])],
    types: spec ? [...spec.types, ...spec.open] : typeNames,
    hidden: Object.fromEntries(
      ctorNames.flatMap(c => {
        const e = ses.checker.ctors.get(qualified(it.module, c));
        return e?.hidden ? [[c, e.type]] : [];
      })
    )
  };
}

/** Compile a library's quiri source (compile-libs.mjs): check and compile it in this session, and keep
 *  what loading it needs: each definition's JavaScript, and the exported names' signatures and help. */
export async function compileLibrary(
  ses: Session,
  module: string,
  about: string,
  src: string,
  primitives: Record<string, Primitive> = {}
): Promise<CompiledLibrary> {
  for (const [name, p] of Object.entries(primitives)) {
    ses.env[name] = ses.realm.fn(['$rt'], `return ${p.js}`)(ses.rt);
    const ast = parseType(p.type);
    ses.checker.define(name, ses.checker.schemeOf(ast));
    ses.verifier.addSig(name, ast);
  }
  // a module line (module stats (mean, sd)): exactly what it lists is exported; without one, every
  // definition with a written signature
  const first = splitItems(src).find(([, t]) => !/^\s*%/.test(t));
  const line = first && moduleLine(first[1], { line: first[0] + 1, col: 1 });
  const sigs = signaturesOf(src);
  if (line) {
    if (line.name !== module) throw new Error(`library ${module}: its module line names ${line.name}`);
    if (line.types.length || line.open.length)
      throw new Error(
        `library ${module}: a library can't export types yet (${[...line.types, ...line.open].join(', ')})`
      );
    for (const v of line.values)
      if (!sigs.has(v)) throw new Error(`library ${module}: '${v}' in its module line has no written signature`);
    for (const n of [...sigs.keys()]) if (!line.values.includes(n)) sigs.delete(n);
    // the line itself is not code (the comments after it are help text); lines keep their numbers
    src = src.replace(
      first[1],
      first[1].replace(/^(?!\s*--).*$/gm, l => ' '.repeat(l.length))
    );
  }
  const bodies = new Map<string, string>();
  ses.captureGen = (name, body) => bodies.set(name, body);
  const r = await ses.run(src, SILENT).finally(() => (ses.captureGen = undefined));
  if (r.status === 'error') throw new Error(`library ${module}: ${r.traceback.join('\n')}`);
  const usesPrimitive = (d: Item) => {
    if (d.k !== 'def') return false;
    const fv = freeVars(d.body, new Set(d.params.map(p => (p as { name: string }).name)));
    return !fv || [...fv].some(v => v in primitives);
  };
  const items = [...bodies].map(([name, body]) => {
    const s = sigs.get(name);
    const d = ses.inlineAsts.get(name);
    const arity = ses.arities.get(name);
    return {
      name,
      body,
      ...(s ? { sig: s.sig, doc: s.doc } : {}),
      // a tree for inlining, unless its body calls a primitive: a notebook cannot reach those, so it is never inlined
      ...(d && inlinable(d) && !usesPrimitive(d) ? { ast: d } : {}),
      ...(arity !== undefined ? { arity } : {})
    };
  });
  const prims = Object.fromEntries(Object.entries(primitives).map(([n, p]) => [n, p.js]));
  return { module, about, items, ...(Object.keys(prims).length ? { primitives: prims } : {}) };
}

/** What the session's `inline` could ever use (the same static tests) and is worth it (small): the
 *  rest need no tree in the compiled library */
function inlinable(d: Extract<Item, { k: 'def' }>): boolean {
  if (nodes(d.body) > 30) return false;
  if (!d.params.length || !d.params.every(p => p.k === 'pvar')) return false;
  const params = d.params.map(p => (p as { name: string }).name);
  const fv = freeVars(d.body, new Set(params));
  return !!fv && !fv.has(d.name);
}

function nodes(v: unknown): number {
  if (Array.isArray(v)) return v.reduce((n: number, x) => n + nodes(x), 0);
  if (!v || typeof v !== 'object') return 0;
  let n = 'k' in v ? 1 : 0;
  for (const [k, x] of Object.entries(v)) if (k !== 'at') n += nodes(x);
  return n;
}

/** A library's stored syntax trees come without source positions (compile-libs.mjs): each node gets line 0 back,
 *  once, since code that reads a tree expects one. */
function withPositions(lib: CompiledLibrary): void {
  const at = { line: 0, col: 0 };
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    const o = v as Record<string, unknown>;
    if (typeof o.k === 'string' && !o.at) o.at = at;
    for (const x of Object.values(o)) if (x && typeof x === 'object' && x !== at) walk(x);
  };
  for (const it of lib.items) if (it.ast && !(it.ast as { at?: unknown }).at) walk(it.ast);
}

/** Load a compiled library: each definition's value from its JavaScript; the exported names' types
 *  from their signatures, as for built-ins. */
export function loadLibrary(ses: Session, lib: CompiledLibrary): void {
  withPositions(lib);
  for (const [name, js] of Object.entries(lib.primitives ?? {}))
    ses.env[name] = ses.realm.fn(['$rt'], `return ${js}`)(ses.rt);
  for (const it of lib.items) {
    ses.env[it.name] = ses.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + it.body)(ses.env, ses.rt);
    if (it.ast) ses.inlineAsts.set(it.name, it.ast);
    if (it.arity !== undefined) ses.arities.set(it.name, it.arity);
    if (!it.sig) continue;
    const ast = parseType(it.sig);
    ses.checker.define(it.name, ses.checker.schemeOf(ast));
    ses.verifier.addSig(it.name, ast);
  }
}

/** A compiled library's definitions, evaluated into scope (the session's libScope): its helpers stay there,
 *  apart from the notebook's names. Types and inlining are set up per exported name by exposeLibrary. */
export function loadLibraryInto(ses: Session, lib: CompiledLibrary, scope: Record<string, unknown>): void {
  withPositions(lib);
  for (const [name, js] of Object.entries(lib.primitives ?? {}))
    scope[name] = ses.realm.fn(['$rt'], `return ${js}`)(ses.rt);
  for (const it of lib.items) {
    scope[it.name] = ses.realm.fn(['$env', '$rt'], 'const $ar=$rt.ar;' + it.body)(scope, ses.rt);
    if (it.sig) ses.librarySigs.set(qualified(lib.module, it.name), it);
  }
}

/** Put a loaded library's exported names under module.name (value, type, arity; its tree for inlining when
 *  that mentions only core names: a helper of the library is not among the notebook's names) */
export function exposeLibrary(ses: Session, module: string, names: string[]): void {
  for (const n of names) {
    const q = qualified(module, n);
    if (q in ses.env && ses.checker.values.has(q)) continue;
    const it = ses.librarySigs.get(q)!;
    ses.env[q] = ses.libScope[n];
    const ast = parseType(it.sig!);
    ses.checker.define(q, ses.checker.schemeOf(ast));
    ses.verifier.addSig(q, ast);
    if (it.arity !== undefined) ses.arities.set(q, it.arity);
    if (it.ast) {
      const params = it.ast.params.map(p => (p as { name: string }).name);
      const fv = freeVars(it.ast.body, new Set(params));
      if (fv && [...fv].every(v => v in ses.env && ses.env[v] === ses.libScope[v])) ses.inlineAsts.set(q, it.ast);
    }
  }
}

export async function importJs(ses: Session, it: Extract<Item, { k: 'import' }>, out: Output): Promise<void> {
  const vendored = ses.packages[it.pkg];
  if (!vendored && ses.io.remotePackages === false)
    throw new QuiriError(
      `"${it.pkg}" is not one of the packages that come with quiri (${Object.keys(ses.packages).join(', ') || 'none'}), and loading packages from the network is turned off here`,
      it.at,
      'ImportError'
    );
  const pkg = vendored ?? esmSh(it.pkg);
  const load: Loader = pkg.load ?? (async p => pkg.files?.[p]);
  const t0 = performance.now();
  const entry = typeof pkg.entry === 'string' ? pkg.entry : await pkg.entry();
  if (!entry) throw new QuiriError(`no TypeScript declarations found for "${it.pkg}"`, it.at, 'ImportError');
  const [{ exports, skipped }, m] = await Promise.all([readDts(entry, load, it.pure), ses.realm.import(pkg.url)]);
  const members = new Map<string, Scheme>();
  const obj: Record<string, unknown> = {};
  for (const ex of exports) {
    try {
      members.set(ex.name, ses.checker.schemeOf(ex.type));
      obj[ex.name] = ses.realm.fn(['m', '$rt'], `return ${ex.wrap}`)(m, ses.rt);
    } catch {
      skipped.push(ex.name);
    }
  }
  ses.checker.addModule(it.alias, members);
  if (it.pure) ses.pureModules.add(it.alias);
  else ses.pureModules.delete(it.alias);
  ses.env[it.alias] = obj;
  const ms = performance.now() - t0;
  out.log(
    `${it.alias} : module "${it.pkg}" (${members.size} functions${skipped.length ? `, ${skipped.length} skipped` : ''}${it.pure ? ', pure' : ', effects <IO>'}; ${ms.toFixed(0)} ms)\n`,
    'stdout'
  );
}
