// jupyterlab-mobile's debugger with a kernel, in a phone viewport with touch events: Step, a breakpoint by
// tapping a line number, run, stop, values beside lines, step over, the Variables drawer, continue; stepping
// through a cell (with the debugger on, a cell's run button starts it paused on its first line); then at desktop size, values beside lines without a debug session (if the kernel offers them).
// Usage: node site/test/mobile-debugger.mjs PORT [quiri|quiri-worker|xpython] [NOTEBOOK]
// (a JupyterLite >= 0.10 site with jupyterlab-mobile; site/test/build-test-site.sh builds one, given jupyterlab-mobile's labextension)
import { browser, sleep } from './cdp.mjs';

const [port, kernel = 'quiri', path = kernel.startsWith('quiri') ? 'quiri.ipynb' : 'debug.ipynb'] =
  process.argv.slice(2);
const K = {
  quiri: {
    setup: 'x := 1\ntwice v :=\n  let w = v * 2 in\n  w',
    cell: 'a := x\nb := twice a + 40\nc := b * 2',
    first: 'a := x',
    stop: 'b := twice a + 40',
    next: 'c := b * 2',
    into: 'twice v :=',
    intoNext: 'let w = v * 2 in'
  },
  xpython: {
    setup: 'x = 1',
    cell: 'a = x\nb = a + 41\nc = b * 2',
    first: 'a = x',
    stop: 'b = a + 41',
    next: 'c = b * 2'
  }
}[kernel === 'quiri-worker' ? 'quiri' : kernel];
const fails = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : `  [${JSON.stringify(detail)}]`}`);
  if (!ok) fails.push(name);
};
const b = await browser({ port: 9390 + (Number(port) % 9), width: 390, height: 844, mobile: true });
await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
const P = `[...window.jupyterapp.shell.widgets('main')].find(w => w.context?.path === '${path}')`;
const wait = async (expr, ms = 20000) => {
  for (let t = 0; t < ms; t += 200) {
    if (await b.eval(`(() => { try { return !!(${expr}) } catch { return false } })()`)) return true;
    await sleep(200);
  }
  return false;
};
const tapAt = async (x, y) => {
  await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(400);
};
const tap = async selector => {
  const r = await b.eval(
    `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
  );
  if (r) await tapAt(r.x, r.y);
  return !!r;
};
const action = a => `#jpm-cellbar button[data-action="${a}"]`;
// while stopped, the step controls are on the paused cell: its own ▶ is Next, the rest beside it
const PAUSED = '.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Cell.jpm-mod-paused';
const step = a => `${PAUSED} .jpm-dbg-steps button[data-action="${a}"]`;
const NEXT = `${PAUSED} .jpm-cellbtn-run`;
const there = sel => b.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
const has = async a => b.eval(`!!document.querySelector('${action(a)}')`);
const current = () =>
  b.eval(
    `document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')?.textContent.trim() ?? null`
  );
const values = i =>
  b.eval(`[...${P}.content.widgets[${i}].node.querySelectorAll('.jpm-dbg-value')].map(e => e.textContent)`);
const runCell = async i =>
  tap(`.jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell:nth-child(${i + 1}) .jpm-cellbtn-run`);
// run a cell the notebook's way (not its own button, which steps through it while the debugger is on)
const runCellCommand = i =>
  b.eval(
    `(() => { const p = ${P}; p.content.activeCellIndex = ${i}; void window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
  );

await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/lab/index.html` });
await wait("window.jupyterapp?.commands.hasCommand('docmanager:open')", 90000);
await b.eval(
  `window.jupyterapp.commands.execute('docmanager:open', {path: '${path}', factory: 'Notebook', kernel: {name: '${kernel}'}}).then(() => 1)`
);
await wait(`${P}?.sessionContext.session?.kernel`, 120000);
// the notebook names its own kernel: change to the one under test
if ((await b.eval(`${P}.sessionContext.session.kernel.name`)) !== kernel)
  await b.eval(`${P}.sessionContext.changeKernel({ name: '${kernel}' }).then(() => 1)`);
check(
  'kernel starts',
  await wait(
    `${P}?.sessionContext.session?.kernel?.status === 'idle' && ${P}.sessionContext.session.kernel.name === '${kernel}'`,
    120000
  )
);
await sleep(1500);
check('mobile layout', await b.eval(`document.body.classList.contains('jp-mod-mobile')`));
await b.eval(
  `(() => { const p = ${P}; const c = p.content.widgets; c[0].model.sharedModel.setSource(${JSON.stringify(K.setup)}); c[1].model.sharedModel.setSource(${JSON.stringify(K.cell)}); document.querySelectorAll('.Toastify__toast').forEach(t => t.closest('.Toastify')?.remove()); return 1 })()`
);
check('Step button for a kernel that can debug', await has('debug'));
await runCell(0);
await wait(`${P}.content.widgets[0].model.executionCount`);
await tap(action('debug'));
check(
  'Step turns the debugger on (line numbers)',
  await wait(`${P}.content.widgets[1].node.querySelector('.jpm-dbg-gutter')`)
);
const pt = await b.eval(
  `(() => { const e = [...${P}.content.widgets[1].node.querySelectorAll('.jpm-dbg-gutter .cm-gutterElement')].find(e => e.textContent.trim() === '2' && e.getBoundingClientRect().height > 0); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
);
if (pt) await tapAt(pt.x, pt.y);
check(
  'tapping line number 2 sets a breakpoint',
  (await b.eval(`${P}.content.widgets[1].node.querySelectorAll('.jpm-dbg-bp').length`)) === 1
);
await runCellCommand(1);
const stopped = await wait(
  `document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')?.textContent.trim().startsWith(${JSON.stringify(K.stop)})`
);
check('run stops at the breakpoint (current line)', stopped, await current());
check('step controls on the paused cell (Next, Continue)', (await there(NEXT)) && (await there(step('dbg-continue'))));
// quiri announces supportedSteps: ['next', 'stepIn', 'stepOut'] (its replay walks a recording of the run); a kernel
// that announces nothing gets every step
check('Into and Out shown', (await there(step('dbg-in'))) && (await there(step('dbg-out'))));
await sleep(1200);
const v1 = await values(1);
check(
  'value beside line 1 at the stop',
  v1.some(v => /^(a\s*=\s*)?1$/.test(v.trim())), // quiri sends the value alone; other kernels may name it
  v1
);
await b.screenshot('/tmp/shots/mobile-debugger-' + kernel + '.png');
await tap(NEXT);
check(
  'Next moves to line 3',
  await wait(
    `document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')?.textContent.trim().startsWith(${JSON.stringify(K.next)})`
  ),
  await current()
);
await sleep(800);
const soFar = await b.eval(
  `document.querySelector('${PAUSED} .jpm-dbg-locals')?.innerText.replace(/\\s+/g, ' ').slice(0, 200) ?? ''`
);
check('Variables so far, below the paused cell, shows b = 42', /b\b.{0,20}42/.test(soFar), soFar);
const varsAction = '.jpm-dbg-locals-all';
await tap(`${PAUSED} ${varsAction}`);
await sleep(1500);
const drawer = await b.eval(
  `document.querySelector('.jpm-sheet, .jpm-dbg-drawer')?.innerText.replace(/\\s+/g, ' ').slice(0, 300) ?? ''`
);
check('Variables drawer shows b = 42', /b\b.{0,20}42/.test(drawer), drawer || varsAction);
await b.screenshot('/tmp/shots/mobile-debugger-vars-' + kernel + '.png');
await b.eval(
  `(() => { document.querySelectorAll('.jpm-sheet [data-action=close], .jpm-sheet-close').forEach(e => e.click()); return 1 })()`
);
await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(500);
await tap(step('dbg-continue'));
check('Continue ends the stop', await wait(`!document.querySelector('${PAUSED}')`));
check('the cell finished', await wait(`${P}.content.widgets[1].model.executionCount`));
// stepping through: the cell's own button starts it paused on its first line, then the breakpoint still holds
const count = await b.eval(`${P}.content.widgets[1].model.executionCount`);
await runCell(1);
check(
  'step through: the cell button stops on the first line',
  await wait(
    `document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')?.textContent.trim().startsWith(${JSON.stringify(K.first)})`
  ),
  await current()
);
await tap(step('dbg-continue'));
check(
  'step through: Continue goes on to the breakpoint',
  await wait(
    `document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')?.textContent.trim().startsWith(${JSON.stringify(K.stop)})`
  ),
  await current()
);
await tap(step('dbg-continue'));
check(
  'step through: the cell finished',
  await wait(`${P}.content.widgets[1].model.executionCount > ${count} && !document.querySelector('${PAUSED}')`)
);
// quiri: Into goes into the function the stopped line calls (defined in the cell above), Out comes back
const at = text =>
  wait(
    `document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jpm-dbg-current')?.textContent.trim().startsWith(${JSON.stringify(text)})`
  );
if (K.into) {
  await runCellCommand(1);
  check('run stops at the breakpoint again', await at(K.stop), await current());
  await tap(step('dbg-in'));
  check('Into goes into the function, in the cell above', await at(K.into), await current());
  await tap(NEXT);
  check('Next goes on inside the function', await at(K.intoNext), await current());
  await sleep(800);
  const inFn = await b.eval(
    `[...document.querySelectorAll('.jpm-dbg-locals')].map(e => e.innerText.replace(/\\s+/g, ' ')).join(' | ')`
  );
  check("Variables so far shows the function's parameter v = 1", /v\b.{0,20}\b1\b/.test(inFn), inFn);
  await tap(step('dbg-out'));
  check('Out comes back to the cell', await at(K.next), await current());
  await tap(step('dbg-continue'));
  check('Continue finishes', await wait(`!document.querySelector('${PAUSED}')`));
}
await tap(action('debug'));
await sleep(1000);

// desktop size: no Debug of ours; values beside lines without a debug session, if the kernel offers them
await b.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(1500);
check('desktop: no mobile layout', !(await b.eval(`document.body.classList.contains('jp-mod-mobile')`)));
const offers = await b.eval(
  `${P}.sessionContext.session.kernel.info.then(i => !!(i.inline_values || (i.supported_features ?? []).includes('inline_values')))`
);
if (offers) {
  await b.eval(
    `(async () => { const p = ${P}; p.content.activeCellIndex = 1; await window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
  );
  await sleep(2500);
  const v = await values(1);
  check(
    'desktop: values beside lines without a session',
    v.some(x => /^(b\s*=\s*)?42$/.test(x.trim())),
    v
  );
  // the kernel's own extension may show values too: there should be one set, not two
  const own = await b.eval(
    `[...${P}.content.widgets[1].node.querySelectorAll('.quiri-hint')].filter(e => e.offsetParent !== null).length`
  );
  check('desktop: values shown once (not also by the kernel extension)', own === 0, own);
  await b.screenshot('/tmp/shots/mobile-debugger-desktop-' + kernel + '.png');
}
b.close();
if (fails.length) {
  console.log(`FAILED ${fails.length}`);
  process.exit(1);
}
console.log(`ok jupyterlab-mobile debugger with ${kernel}`);
