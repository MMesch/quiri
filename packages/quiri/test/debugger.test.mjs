// The debugger's replay of a recorded run (packages/jupyter/src/debug.ts, codegen steps): breakpoints, Next, Into
// (also into a function given to map, and into a function from another cell), Out, Continue, the call stack and
// each frame's locals. Needs packages/jupyter built (npm run build).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { newSession } from './node-session.mjs';

const DEBUG = new URL('../../jupyter/lib/debug.js', import.meta.url);

test(
  'recorded tracing: step into functions, through map, out again, with the stack and locals',
  { skip: !existsSync(DEBUG) },
  async () => {
    const { Debugger } = await import(DEBUG.href);
    const s = await newSession();
    const d = new Debugger(s);
    let seq = 0;
    const req = async (command, args = {}) => await d.request({ seq: ++seq, command, arguments: args });
    const o = { log() {}, display() {} };
    await req('initialize', { clientID: 'test' });
    await req('attach');
    const lib = 'square x :=\n  let y = x * x in\n  if y > 10 then y else 0';
    const cell = 'a := 3\nb := map (\\v -> square v + 1) [a, 4]\nc := b';
    const run = async (id, code) => {
      d.beforeRun(id, code);
      const r = await s.execute(code, o, { cellId: id });
      return d.afterRun(id, code, 1, r.status === 'ok');
    };
    await run('lib', lib);
    const { body } = (await req('dumpCell', { code: cell })).reply;
    await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [{ line: 2 }] });
    const ev = await run('main', cell);
    assert.ok(ev.some(e => e.event === 'stopped'));
    const where = async () => {
      const st = (await req('stackTrace', { threadId: 1 })).reply.body.stackFrames;
      return st.map(f => `${f.name}:${f.line}`).join(' < ');
    };
    const locals = async frameId => {
      const sc = (await req('scopes', { frameId })).reply.body.scopes;
      const vars = (await req('variables', { variablesReference: sc[0].variablesReference })).reply.body.variables;
      return Object.fromEntries(vars.map(v => [v.name, v.value]));
    };
    assert.equal(await where(), 'cell:2');
    const caps = (await req('initialize', { clientID: 'test' })).reply.body;
    assert.deepEqual(caps.supportedSteps, ['next', 'stepIn', 'stepOut']);
    await req('stepIn'); // into the function given to map
    assert.equal(await where(), 'λ:2 < cell:2');
    assert.deepEqual(await locals(2), { v: '3' });
    await req('stepIn'); // into square, defined in another cell
    assert.equal(await where(), 'square:1 < λ:2 < cell:2');
    assert.deepEqual(await locals(3), { x: '3' });
    await req('next'); // line 2 of square: let y = ...
    await req('next'); // line 3: y is known now
    assert.equal(await where(), 'square:3 < λ:2 < cell:2');
    assert.deepEqual(await locals(3), { x: '3', y: '9' });
    await req('stepOut'); // back in the function given to map, at the value square gave it
    assert.match(await where(), /^λ:2 < cell:2$/);
    assert.deepEqual(await locals(2), { 'square v': '0', v: '3' });
    await req('stepOut'); // back in the cell, at the next line (b's value is b itself there, not a stop of its own)
    assert.equal(await where(), 'cell:3');
    const fin = (await req('continue')).events; // no breakpoint left: the replay ends
    assert.ok(fin.some(e => e.event === 'continued'));
    assert.equal((await req('stackTrace', { threadId: 1 })).reply.body.stackFrames.length, 0);
    // a breakpoint inside a function from another cell stops there when this cell calls it
    const libPath = (await req('dumpCell', { code: lib })).reply.body.sourcePath;
    await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [] });
    await req('setBreakpoints', { source: { path: libPath }, breakpoints: [{ line: 3 }] });
    await run('main', cell);
    assert.equal(await where(), 'square:3 < λ:2 < cell:2');
    await req('disconnect');
    assert.equal(s.traceSteps, false);
  }
);

test(
  'recorded tracing: a long tail loop stays a loop; the recording stops at its cap, not the run',
  { skip: !existsSync(DEBUG) },
  async () => {
    const { Debugger } = await import(DEBUG.href);
    const s = await newSession();
    const d = new Debugger(s);
    let seq = 0;
    const req = async (command, args = {}) => await d.request({ seq: ++seq, command, arguments: args });
    await req('initialize', { clientID: 'test' });
    await req('attach');
    const code = 'count n acc := if n == 0 then acc else count (n - 1) (acc + 1)\ntotal := count 100000 0';
    const { body } = (await req('dumpCell', { code })).reply;
    await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [{ line: 2 }] });
    d.beforeRun('c');
    const out = [];
    const r = await s.execute(code, { log: t => out.push(t), display() {} }, { cellId: 'c' });
    assert.equal(r.status, 'ok');
    const ev = d.afterRun('c', code, 1, true);
    assert.ok(ev.some(e => e.event === 'output' && /stopped after 20000 steps/.test(e.body.output)));
    assert.equal(s.env.total, 100000); // the run itself went to the end
    await req('stepIn');
    await req('stepIn');
    const st = (await req('stackTrace', { threadId: 1 })).reply.body.stackFrames;
    assert.equal(st[0].name, 'count');
    const sc = (await req('scopes', { frameId: st[0].id })).reply.body.scopes;
    const vars = (await req('variables', { variablesReference: sc[0].variablesReference })).reply.body.variables;
    assert.deepEqual(Object.fromEntries(vars.map(v => [v.name, v.value])), { n: '100000', acc: '0' });
  }
);

test(
  'recorded tracing: a debugger attached after a function was defined still steps into it',
  { skip: !existsSync(DEBUG) },
  async () => {
    const { Debugger } = await import(DEBUG.href);
    const s = await newSession();
    const d = new Debugger(s);
    let seq = 0;
    const req = async (command, args = {}) => await d.request({ seq: ++seq, command, arguments: args });
    const o = { log() {}, display() {} };
    await s.execute('twice v :=\n  let w = v * 2 in\n  w', o, { cellId: 'lib' }); // before the debugger
    await req('initialize', { clientID: 'test' });
    await req('attach');
    const cell = 'a := 1\nb := twice a + 40\nc := b * 2';
    const { body } = (await req('dumpCell', { code: cell })).reply;
    await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [{ line: 2 }] });
    d.beforeRun('main');
    const r = await s.execute(cell, o, { cellId: 'main' });
    const ev = d.afterRun('main', cell, 1, r.status === 'ok');
    assert.ok(ev.some(e => e.event === 'stopped'));
    await req('stepIn');
    const st = (await req('stackTrace', { threadId: 1 })).reply.body.stackFrames;
    assert.equal(st.map(f => `${f.name}:${f.line}`).join(' < '), 'twice:1 < cell:2');
    await req('disconnect');
    assert.equal(s.env.twice(5), 10); // compiled again without recording code, still works
  }
);

test(
  'cells that run while another is paused (its dependents) neither record nor take the pause',
  { skip: !existsSync(DEBUG) },
  async () => {
    const { Debugger } = await import(DEBUG.href);
    const s = await newSession();
    const d = new Debugger(s);
    let seq = 0;
    const req = async (command, args = {}) => await d.request({ seq: ++seq, command, arguments: args });
    const o = { log() {}, display() {} };
    const run = async (id, code) => {
      d.beforeRun(id, code);
      const r = await s.execute(code, o, { cellId: id });
      return d.afterRun(id, code, 1, r.status === 'ok');
    };
    const where = async () =>
      (await req('stackTrace', { threadId: 1 })).reply.body.stackFrames.map(f => `${f.name}:${f.line}`).join(' < ');
    await req('initialize', { clientID: 'test' });
    await req('attach');
    const def = 'square x := x * x\nhyp a b := sqrt (square a + square b)\nhyp 3 4';
    const use = 'map square [5, 6, 7]';
    const { body } = (await req('dumpCell', { code: def })).reply;
    await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [{ line: 1 }] });
    assert.ok((await run('def', def)).some(e => e.event === 'stopped'));
    assert.equal(await where(), 'cell:1');
    // the page re-runs the dependent cell (its reply came already): square's breakpoint is not hit there
    assert.deepEqual(await run('use', use), []);
    assert.equal(await where(), 'cell:1');
    await req('next');
    assert.equal(await where(), 'cell:2');
    await req('next');
    assert.equal(await where(), 'cell:3');
    await req('continue'); // to the end of the replay (square's breakpoint: in hyp 3 4's calls first)
    while ((await where()) !== '') await req('continue');
    // not paused any more: a run of the dependent stops in square, where the breakpoint still is
    assert.ok((await run('use', use)).some(e => e.event === 'stopped'));
    assert.equal(await where(), 'square:1 < cell:1');
    // paused there; another cell with a breakpoint of its own (Step through on it) takes the pause over
    const other = 'z := 7\nw := z + 1';
    const op = (await req('dumpCell', { code: other })).reply.body.sourcePath;
    await req('setBreakpoints', { source: { path: op }, breakpoints: [{ line: 1 }] });
    const took = await run('other', other);
    assert.ok(took.some(e => e.event === 'continued') && took.some(e => e.event === 'stopped'));
    assert.equal(await where(), 'cell:1');
    assert.equal((await req('stackTrace', { threadId: 1 })).reply.body.stackFrames[0].source.path, op);
  }
);

test(
  'a pipeline steps through the value after each stage; Into a function and Next back to the pipeline',
  { skip: !existsSync(DEBUG) },
  async () => {
    const { Debugger } = await import(DEBUG.href);
    const s = await newSession();
    const d = new Debugger(s);
    let seq = 0;
    const req = async (command, args = {}) => (await d.request({ seq: ++seq, command, arguments: args })).reply;
    const o = { log() {}, display() {} };
    const run = async (id, code) => {
      d.beforeRun(id, code);
      const r = await s.execute(code, o, { cellId: id });
      return d.afterRun(id, code, 1, r.status === 'ok');
    };
    await req('initialize', { clientID: 'test' });
    await req('attach');
    await run('sq', 'square x := x * x');
    const code = 'range 1 11\n  |> filter (it ^ 2 > 20)\n  |> map square\n  |> sum';
    const { body } = await req('dumpCell', { code });
    await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [{ line: 1 }] });
    await run('p', code);
    const step = async () => {
      const st = (await req('stackTrace', { threadId: 1 })).body.stackFrames;
      if (!st.length) return 'finished';
      const sc = (await req('scopes', { frameId: st[0].id })).body.scopes;
      const v = (await req('variables', { variablesReference: sc[0].variablesReference })).body.variables[0];
      return `${st.map(f => `${f.name}:${f.line}`).join(' < ')} ${v ? `${v.name} = ${v.value}` : ''}`.trim();
    };
    const seen = [await step()];
    for (const how of ['next', 'next', 'stepIn', 'next', 'next', 'next', 'next']) {
      await req(how, { threadId: 1 });
      seen.push(await step());
    }
    assert.deepEqual(seen, [
      'cell:1',
      'cell:1 range 1 11 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]',
      'cell:2 |> filter (it ^ 2 > 20) = [5, 6, 7, 8, 9, 10]',
      'square:1 < cell:3 x = 5',
      'square:1 < cell:3 x * x = 25',
      'cell:3 |> map square = [25, 36, 49, 64, 81, 100]',
      'cell:4 |> sum = 355',
      'finished'
    ]);
    // beside the lines, at a stop: the value after each stage reached so far
    await run('p', code);
    for (const how of ['next', 'next', 'next']) await req(how, { threadId: 1 });
    const frame = (await req('stackTrace', { threadId: 1 })).body.stackFrames[0];
    const iv = (await req('inlineValues', { cellId: 'p', frameId: frame.id })).body.values;
    assert.deepEqual(
      iv.map(v => `${v.line}:${v.text}`),
      ['1:[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]', '2:[5, 6, 7, 8, 9, 10]', '3:[25, 36, 49, 64, 81, 100]']
    );
  }
);

test(
  'a breakpoint on a line that runs nothing (%proofs, a blank line, a comment) stops at the next item',
  { skip: !existsSync(DEBUG) },
  async () => {
    const { Debugger } = await import(DEBUG.href);
    const s = await newSession();
    const d = new Debugger(s);
    let seq = 0;
    const req = async (command, args = {}) => (await d.request({ seq: ++seq, command, arguments: args })).reply;
    const o = { log() {}, display() {} };
    await req('initialize', { clientID: 'test' });
    await req('attach');
    for (const [code, line] of [
      ['%proofs\nx := 4\ny := x + 1', 2],
      ['\n-- a comment\nx := 4', 3]
    ]) {
      const { body } = await req('dumpCell', { code });
      const set = await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [{ line: 1 }] });
      assert.equal(set.body.breakpoints[0].line, line); // where it was put
      d.beforeRun('c', code);
      await s.execute(code, o, { cellId: 'c' });
      const ev = d.afterRun('c', code, 1, true);
      assert.ok(
        ev.some(e => e.event === 'stopped'),
        code
      );
      assert.equal((await req('stackTrace', { threadId: 1 })).body.stackFrames[0].line, line);
      while ((await req('stackTrace', { threadId: 1 })).body.stackFrames.length) await req('continue');
      await req('setBreakpoints', { source: { path: body.sourcePath }, breakpoints: [] });
    }
  }
);
