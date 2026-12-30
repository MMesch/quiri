// Run every code cell of a notebook in a Node qurio session and print the outputs.
import { readFileSync } from 'node:fs';
import { newSession, run } from './node-session.mjs';

const nb = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const cells = nb.cells.filter(c => c.cell_type === 'code').map(c => [].concat(c.source).join(''));
const res = await run(await newSession(), cells);
res.forEach(({ r, out }, i) => {
  console.log(`--- [${i + 1}] ${r.status}${r.status === 'error' ? ': ' + r.evalue : ''}`);
  for (const l of out) console.log('  ' + l.slice(0, 200));
});
