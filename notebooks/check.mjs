// Run every notebook in notebooks/content (and its folders) in a Node quiri session and check that a cell fails exactly
// when it is meant to: when it carries the 'raises-exception' tag (set by tools/tag-errors.py from
// "fails on purpose" in the markdown before it). Exit code 1 on any difference.
//   node notebooks/check.mjs [notebook.ipynb ...]      (after building: cd packages/quiri && npx tsc)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { newSession, run } from '../packages/quiri/test/node-session.mjs';

const here = new URL('.', import.meta.url).pathname;
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : notebooks(join(here, 'content')).sort((a, b) => basename(a).localeCompare(basename(b)));
/** the notebooks in a folder and its subfolders */
function notebooks(dir) {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? notebooks(p) : f.endsWith('.ipynb') ? [p] : [];
  });
}
let bad = 0;
for (const file of files) {
  const nb = JSON.parse(readFileSync(file, 'utf8'));
  const cells = nb.cells.filter(c => c.cell_type === 'code');
  const t0 = Date.now();
  const res = await run(
    await newSession(dirname(file)), // its files are beside it
    cells.map(c => [].concat(c.source).join(''))
  );
  const problems = [];
  res.forEach(({ r }, i) => {
    const meant = (cells[i].metadata?.tags ?? []).includes('raises-exception'),
      failed = r.status === 'error';
    if (meant && !failed) problems.push(`cell ${i + 1} should fail but ran`);
    if (!meant && failed) problems.push(`cell ${i + 1} failed: ${r.evalue}`);
  });
  const meant = res.filter((_, i) => (cells[i].metadata?.tags ?? []).includes('raises-exception')).length;
  console.log(
    `${problems.length ? 'FAIL' : 'ok  '} ${basename(file)}: ${cells.length} cells, ${meant} fail on purpose, ${((Date.now() - t0) / 1000).toFixed(1)} s`
  );
  for (const p of problems) console.log('     ' + p);
  bad += problems.length;
}
process.exit(bad ? 1 : 0);
