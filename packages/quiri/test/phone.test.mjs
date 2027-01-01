// Code that must not depend on a large stack: phones and Web Workers have far smaller stacks than desktop Node, so
// Math.max(...xs) over data overflowed there (the cebra notebook's spike heat map, 16000 cells). Here a heat map of
// 300000 cells, more than any engine takes as arguments; npm run check:notebooks also runs every notebook with a
// 100 KB stack.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, run } from './node-session.mjs';

test('a heat map of 300000 cells draws without overflowing the stack', async () => {
  const s = await newSession();
  const [r] = await run(s, [
    'import chart (plot, heat)\ncells := range 0 300000 |> map (\\i -> { x = i % 600, y = floor (i / 600), z = i % 7 })\nplot [heat .x .y .z cells]'
  ]);
  assert.equal(r.r.status, 'ok', JSON.stringify(r.r));
});
