// Give each notebook an import cell after its title: the library modules it uses, name by name.
// Which names a notebook uses is decided by the kernel's own parser (free names: used, and bound
// neither by the notebook nor locally), and the modules come from the kernel's module table.
// A notebook marked as writing its own imports (the tour) is left alone. Running it again refreshes the cell.
//   node notebooks/tools/add-imports.mjs notebooks/content/*.ipynb      (after the build: it reads packages/quiri/lib/)
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { MODULES } from '../../packages/quiri/lib/modules.js';
import { cellItems, freeNames } from '../../packages/quiri/lib/names.js';

const ORDER = [
  'frames',
  'grids',
  'stats',
  'chart',
  'space',
  'units',
  'linalg',
  'optics',
  'bayes',
  'lazy',
  'calculus',
  'maths',
  'tables',
  'ui',
  'gpu',
  'cebra'
];
const MARK = 'quiri-imports';
const QUALIFIED_ONLY = new Set(['ui', 'cebra']); // modules whose names are written with the module's name, never imported one by one
const SKIP = new Set(['intro.ipynb', 'bayes.ipynb', 'calculus.ipynb', 'apps.ipynb', 'modules.ipynb']); // these write their own imports
const missing = Object.keys(MODULES).filter(m => !ORDER.includes(m));
if (missing.length) throw new Error(`add-imports: put the modules ${missing.join(', ')} in ORDER`);

for (const path of process.argv.slice(2)) {
  if (SKIP.has(basename(path))) continue;
  const nb = JSON.parse(readFileSync(path, 'utf8'));
  nb.cells = nb.cells.filter(c => !c.metadata?.[MARK]);
  const code = nb.cells.filter(c => c.cell_type === 'code').map(c => [c.source].flat().join(''));
  const used = freeNames(code.flatMap(cellItems));
  // a name comes from the first module that has it (optics.view, not ui.view); ui is always written ui.…
  const taken = new Set();
  const lines = ORDER.filter(m => !QUALIFIED_ONLY.has(m))
    // a module's copies of core names (maths.exp) need no import
    .map(m => [
      m,
      MODULES[m].names.filter(n => !MODULES[m].core?.includes(n) && used.has(n) && !taken.has(n) && taken.add(n))
    ])
    .filter(([, ns]) => ns.length)
    .map(([m, ns]) => `import ${m} (${ns.join(', ')})`);
  if (lines.length) {
    const first = nb.cells.findIndex(c => c.cell_type === 'markdown');
    const md = {
      cell_type: 'markdown',
      metadata: { [MARK]: true },
      source: [
        'The library functions this notebook uses, by module (the core of the language is always there; `%help` lists the modules):'
      ]
    };
    const cell = {
      cell_type: 'code',
      execution_count: null,
      metadata: { [MARK]: true },
      outputs: [],
      source: lines.map((l, i) => (i < lines.length - 1 ? l + '\n' : l))
    };
    nb.cells.splice(first + 1, 0, md, cell);
  }
  writeFileSync(path, JSON.stringify(nb, null, 1));
  console.log(basename(path), '|', lines.join(' ; ') || '-');
}
