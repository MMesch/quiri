// quiri packages: modules written in quiri, published on npm, used with `import`.
//
// A package is an npm package with a quiri.json beside its package.json:
//   { "name": "quiri-sorted", "version": "0.1.0", "modules": { "sorted": "sorted.qi" },
//     "dependencies": { "quiri-other": "0.2" } }
// Each module file is a module like a file beside the notebook (module line, abstract types, ...); it is
// compiled when it is first imported. A notebook or program lists the packages it uses in its own quiri.json
// ({ "dependencies": { "quiri-sorted": "0.1.0" } }), written by `quiri add` or `%add`.
//
// Where a package's files come from, first found wins: a dependency written "file:<folder>" (a package on
// disk, for writing one), node_modules/<name>/ (Node.js, after npm install), then the npm CDN
// (jsDelivr: any version npm has, in the browser and in Node.js alike). Nothing runs at install time;
// a package's code runs with the rights of the page, like any import js.
import { QuiriError } from './syntax.js';
import type { Session } from './session.js';

export interface PackageInfo {
  name: string;
  version: string;
  /** the version asked for (exact, a range, or file:folder) */
  spec: string;
  /** module name -> file, from its quiri.json */
  modules: Record<string, string>;
  dependencies: Record<string, string>;
  about?: string;
  /** read one of its files */
  read: (file: string) => Promise<string>;
}

/** the npm CDN quiri packages come from (a session can point elsewhere: tests, mirrors) */
export const NPM_CDN = 'https://cdn.jsdelivr.net/npm/';

const fetchText = async (url: string): Promise<string | undefined> => {
  try {
    const r = await fetch(url);
    return r.ok ? await r.text() : undefined;
  } catch {
    return undefined;
  }
};

/** A package by name and version (or file:folder), with its quiri.json read. Undefined if not found. */
export async function findPackage(ses: Session, name: string, spec: string): Promise<PackageInfo | undefined> {
  const local = (base: string) => async (file: string) => {
    if (!ses.readFile) throw new Error('no file access');
    return ses.readFile(`${base}${file}`);
  };
  const tries: [string, (file: string) => Promise<string | undefined>][] = [];
  if (spec.startsWith('file:')) tries.push([spec, local(spec.slice(5).replace(/\/?$/, '/'))]);
  else {
    tries.push([`node_modules/${name}`, local(`node_modules/${name}/`)]);
    const base = `${ses.npmCdn}${name}@${spec || 'latest'}/`;
    tries.push([base, file => fetchText(base + file)]);
  }
  for (const [, read] of tries) {
    let text: string | undefined;
    try {
      text = await read('quiri.json');
    } catch {
      text = undefined;
    }
    if (text === undefined) continue;
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(text);
    } catch {
      throw new QuiriError(`the package ${name}: its quiri.json is not valid JSON`);
    }
    const modules = (json.modules ?? {}) as Record<string, string>;
    if (!Object.keys(modules).length) throw new QuiriError(`the package ${name}: its quiri.json lists no modules`);
    return {
      name,
      version: String(json.version ?? spec),
      spec,
      modules,
      dependencies: (json.dependencies ?? {}) as Record<string, string>,
      about: typeof json.about === 'string' ? json.about : undefined,
      read: async file => {
        const t = await read(file);
        if (t === undefined) throw new QuiriError(`the package ${name} has no file ${file}`);
        return t;
      }
    };
  }
  return undefined;
}

/** Add a package (and the packages it depends on) to the session. Its modules can then be imported. */
export async function addPackage(ses: Session, name: string, spec: string): Promise<PackageInfo> {
  const have = ses.quiriPackages.get(name);
  if (have) return have;
  const p = await findPackage(ses, name, spec);
  if (!p)
    throw new QuiriError(
      spec.startsWith('file:')
        ? `there is no quiri package in ${spec.slice(5)} (no quiri.json there)`
        : `there is no quiri package ${name}${spec ? `@${spec}` : ''}: not in node_modules, and the npm CDN has no quiri.json for it`
    );
  for (const [m, file] of Object.entries(p.modules)) {
    const other = [...ses.quiriPackages.values()].find(q => q.modules[m]);
    if (other) throw new QuiriError(`the packages ${other.name} and ${name} both have a module '${m}'`);
    if (!/^[a-z][\w]*$/.test(m) || !/\.qi$/.test(file))
      throw new QuiriError(`the package ${name}: module '${m}' should be a lowercase name with a .qi file`);
  }
  ses.quiriPackages.set(name, p);
  for (const [dep, depSpec] of Object.entries(p.dependencies)) await addPackage(ses, dep, depSpec);
  return p;
}

/** The packages the notebook's own quiri.json lists, added once per session (none if there is no file). */
export async function projectPackages(ses: Session): Promise<void> {
  if (ses.projectRead) return;
  ses.projectRead = true;
  let text: string | undefined;
  try {
    text = ses.readFile ? await ses.readFile('quiri.json') : undefined;
  } catch {
    text = undefined;
  }
  if (text === undefined) return;
  let json: { dependencies?: Record<string, string> };
  try {
    json = JSON.parse(text);
  } catch {
    throw new QuiriError('quiri.json beside this notebook is not valid JSON');
  }
  for (const [name, spec] of Object.entries(json.dependencies ?? {})) await addPackage(ses, name, spec);
}

/** The source of a module that one of the session's packages provides, with a name for its file. */
export async function packageModule(
  ses: Session,
  module: string
): Promise<{ code: string; file: string; pkg: PackageInfo } | undefined> {
  await projectPackages(ses);
  for (const p of ses.quiriPackages.values()) {
    const file = p.modules[module];
    if (file) return { code: await p.read(file), file: `${p.name}/${file}`, pkg: p };
  }
  return undefined;
}

/** %add quiri-sorted@0.1: add a package for this session, and to quiri.json beside the notebook if it can be written. */
export async function addCommand(ses: Session, arg: string): Promise<string> {
  const m = /^((?:@[\w.-]+\/)?[\w.-]+)(?:@(\S+))?$/.exec(arg.trim());
  if (!m) throw new QuiriError('%add takes a package: %add quiri-sorted or %add quiri-sorted@0.1.0');
  const [, name, spec = ''] = m;
  await projectPackages(ses);
  const p = await addPackage(ses, name, spec);
  const pinned = spec || p.version;
  let saved = '';
  if (ses.io.writeBytes && ses.readFile) {
    let json: { dependencies?: Record<string, string> } = {};
    try {
      json = JSON.parse(await ses.readFile('quiri.json'));
    } catch {
      json = {};
    }
    json.dependencies = { ...(json.dependencies ?? {}), [name]: pinned };
    try {
      await ses.io.writeBytes('quiri.json', new TextEncoder().encode(JSON.stringify(json, null, 2) + '\n'));
      saved = ' (saved in quiri.json)';
    } catch {
      saved = '';
    }
  }
  const mods = Object.keys(p.modules);
  return `${name} ${p.version}${saved}: ${mods.length > 1 ? 'modules' : 'module'} ${mods.join(', ')}; import ${mods[0]} to use it\n`;
}
