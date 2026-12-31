// quiri add and quiri new: quiri packages from a terminal (the format: src/packages.ts, PUBLISHING.md).
//
//   quiri add quiri-sorted[@0.1.0]   add a package from npm to quiri.json in this folder
//   quiri add ../my-lib              add a package on disk (while you write it)
//   quiri new sorted                 make a package to publish: sorted/ with its module, an example and a README
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, relative, basename } from 'node:path';

const REGISTRY = 'https://registry.npmjs.org/';
const CDN = 'https://cdn.jsdelivr.net/npm/';

const readJson = f => JSON.parse(readFileSync(f, 'utf8'));

/** this folder's quiri.json with one more dependency */
function addDependency(dir, name, spec) {
  const file = join(dir, 'quiri.json');
  const json = existsSync(file) ? readJson(file) : {};
  json.dependencies = { ...(json.dependencies ?? {}), [name]: spec };
  writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
}

/** the newest published version that starts with the one asked for (0.1 -> 0.1.3), or the latest */
function pickVersion(meta, wanted) {
  if (!wanted) return meta['dist-tags']?.latest;
  if (meta.versions?.[wanted]) return wanted;
  const num = v => v.split(/[.-]/).map(x => (/^\d+$/.test(x) ? Number(x) : -1));
  const newer = (a, b) => {
    const [x, y] = [num(a), num(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++)
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
  };
  const fits = Object.keys(meta.versions ?? {}).filter(v => v.startsWith(`${wanted}.`) && !v.includes('-'));
  return fits.reduce((best, v) => (!best || newer(v, best) ? v : best), undefined);
}

export async function add(arg, dir) {
  if (!arg) throw new Error('quiri add: which package? e.g.  quiri add quiri-sorted  or  quiri add ../my-lib');
  if (/^[./]/.test(arg)) {
    const folder = resolve(dir, arg);
    const file = join(folder, 'quiri.json');
    if (!existsSync(file)) throw new Error(`quiri add: there is no quiri.json in ${arg}`);
    const pkg = readJson(file);
    const name = pkg.name ?? basename(folder);
    addDependency(dir, name, `file:${relative(dir, folder) || '.'}`);
    return `added ${name} from ${arg}: ${Object.keys(pkg.modules ?? {}).join(', ')}`;
  }
  const m = /^((?:@[\w.-]+\/)?[\w.-]+)(?:@(\S+))?$/.exec(arg);
  if (!m) throw new Error(`quiri add: '${arg}' is not a package name`);
  const [, name, wanted] = m;
  let meta;
  try {
    const r = await fetch(REGISTRY + name.replace('/', '%2f'));
    if (r.status === 404) throw new Error(`quiri add: npm has no package ${name}`);
    if (!r.ok) throw new Error(`quiri add: npm answered ${r.status} for ${name}`);
    meta = await r.json();
  } catch (e) {
    throw e instanceof Error && e.message.startsWith('quiri add')
      ? e
      : new Error(`quiri add: could not reach npm (${e.message})`);
  }
  const version = pickVersion(meta, wanted);
  if (!version) throw new Error(`quiri add: ${name} has no version ${wanted}`);
  let modules;
  try {
    const r = await fetch(`${CDN}${name}@${version}/quiri.json`);
    if (!r.ok)
      throw new Error(`quiri add: ${name} ${version} is on npm, but it is not a quiri package (no quiri.json)`);
    modules = Object.keys((await r.json()).modules ?? {});
  } catch (e) {
    throw e instanceof Error && e.message.startsWith('quiri add')
      ? e
      : new Error(`quiri add: could not reach the npm CDN (${e.message})`);
  }
  addDependency(dir, name, version);
  return `added ${name} ${version}: ${modules.length > 1 ? 'modules' : 'module'} ${modules.join(', ')}; import ${modules[0]} to use it`;
}

export function create(name, dir) {
  if (!name || !/^[a-z][a-z0-9]*$/.test(name))
    throw new Error('quiri new: give the module a lowercase name of letters and digits, e.g.  quiri new sorted');
  const folder = join(dir, name);
  if (existsSync(folder)) throw new Error(`quiri new: ${name}/ is already there`);
  mkdirSync(folder);
  const npmName = `quiri-${name}`;
  const files = {
    'package.json':
      JSON.stringify(
        {
          name: npmName,
          version: '0.1.0',
          description: `quiri module ${name}`,
          keywords: ['quiri', 'quiri-package'],
          license: 'MIT',
          files: ['*.qi', 'quiri.json', 'README.md'],
          scripts: { test: `quiri check example.qi` }
        },
        null,
        2
      ) + '\n',
    'quiri.json':
      JSON.stringify(
        { name: npmName, version: '0.1.0', about: `what ${name} is for`, modules: { [name]: `${name}.qi` } },
        null,
        2
      ) + '\n',
    [`${name}.qi`]: `-- ${name}: what it is for, in a sentence.

module ${name} (twice)

-- a helper: not in the module line, so only this file sees it
double x := 2 * x

-- the number, twice
twice : Num -> Num
twice x := double x
`,
    'example.qi': `-- An example that uses the module: quiri run example.qi
import ${name}

${name}.twice 21
`,
    'README.md': `# ${npmName}

A quiri module. In a notebook:

\`\`\`
%add ${npmName}
import ${name}
${name}.twice 21
\`\`\`

## Working on it

- \`${name}.qi\` is the module. Its module line lists what it offers; every value listed needs a signature.
- \`quiri run example.qi\` runs the example, \`quiri check example.qi\` checks it (also \`npm test\`).
- To try it from a notebook or another program before publishing: \`quiri add ../${name}\` there.

## Publishing

Set the version in both package.json and quiri.json, then \`npm publish\`. See PUBLISHING.md in quiri's repository.
`
  };
  for (const [f, text] of Object.entries(files)) writeFileSync(join(folder, f), text);
  return `made ${name}/: ${Object.keys(files).join(', ')}\n  cd ${name} && quiri run example.qi`;
}
