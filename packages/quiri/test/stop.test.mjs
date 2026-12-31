// Stop (the kernel's interrupt): a run stops before its next item, a Stop between runs is not kept, and the
// session goes on with what ran before the Stop.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession } from './node-session.mjs';

test('Stop ends a run before its next item, and the session goes on', async () => {
  const s = await newSession();
  const o = { log() {}, display() {} };
  await s.execute('count n acc :=\n  if n == 0 then acc else count (n - 1) (acc + n)', o, { cellId: 'a' });
  s.interrupt(); // between runs: not kept
  assert.equal((await s.execute('x := 1', o, { cellId: 'b' })).status, 'ok');
  const code = Array.from({ length: 40 }, (_, i) => `v${i} := count 20000000 ${i}`).join('\n');
  const p = s.execute(code, o, { cellId: 'c' });
  setTimeout(() => s.interrupt(), 200);
  const r = await p;
  assert.equal(r.status, 'error');
  assert.equal(r.ename, 'Interrupted');
  assert.match(r.evalue, /stopped before line \d+/);
  assert.equal(s.running, false);
  const after = await s.execute('x + 1', o, { cellId: 'd' });
  assert.equal(after.status, 'ok');
});
