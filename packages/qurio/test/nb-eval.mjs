import { readFileSync } from 'node:fs';
import { newSession } from './node-session.mjs';
const [nb, ...exprs] = process.argv.slice(2);
const s = await newSession();
const q = () => ({ log: () => {}, display: () => {} });
for (const c of JSON.parse(readFileSync(nb, 'utf8')).cells)
  if (c.cell_type === 'code') await s.execute([].concat(c.source).join(''), q());
for (const e of exprs) {
  const out = [];
  const r = await s.execute(e, { log: t => out.push(String(t)), display: d => out.push(d['text/plain'] ?? '') });
  console.log(e.slice(0, 60), '=>', r.status === 'ok' ? out.join(' ') : r.traceback.join(' '));
}
