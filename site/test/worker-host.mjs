// The quiri kernel in a Web Worker (kernel "quiri", the default): it says where it runs, runs cells, prints,
// completes, imports a module file beside the notebook (read through the page), the page keeps drawing while a long
// cell runs, and apps (drawn by the page, run by the worker) answer their controls and animate. With quiri-page
// ("quiri (in page)") the same checks run in the page, where the long run holds the page.
// Usage: node site/test/worker-host.mjs PORT [quiri|quiri-page]   (a site from site/test/build-test-site.sh)
import { browser, sleep } from './cdp.mjs';

const [port, kernel = 'quiri'] = process.argv.slice(2);
const worker = kernel !== 'quiri-page';
const fails = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : `  [${JSON.stringify(detail)}]`}`);
  if (!ok) fails.push(name);
};
const b = await browser({ port: 9380 + (Number(port) % 9), width: 1200, height: 900 });
await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
const P = `[...window.jupyterapp.shell.widgets('main')].find(w => w.context?.path === 'quiri.ipynb')`;
const wait = async (expr, ms = 20000) => {
  for (let t = 0; t < ms; t += 200) {
    if (await b.eval(`(() => { try { return !!(${expr}) } catch { return false } })()`)) return true;
    await sleep(200);
  }
  return false;
};
await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/lab/index.html` });
await wait("window.jupyterapp?.commands.hasCommand('docmanager:open')", 90000);
await b.eval(
  `window.jupyterapp.commands.execute('docmanager:open', {path: 'quiri.ipynb', factory: 'Notebook', kernel: {name: '${kernel}'}}).then(() => 1)`
);
await wait(`${P}?.sessionContext.session?.kernel`, 120000);
// the notebook asks for kernel quiri: change to the one under test
if (kernel !== 'quiri') await b.eval(`${P}.sessionContext.changeKernel({ name: '${kernel}' }).then(() => 1)`);
const K = `${P}.sessionContext.session.kernel`;
check(
  'kernel starts',
  (await wait(`${K}?.status === 'idle' && ${K}.name === '${kernel}'`, 120000)) && (await b.eval(`${K}.name`)) === kernel
);
const info = await b.eval(`${K}.info.then(i => i.quiri_host ?? null)`);
check(`kernel info says where it runs (${worker ? 'worker' : 'page'})`, info === (worker ? 'worker' : 'page'), info);

// run code through the kernel directly: outputs as the notebook would get them
const run = code =>
  b.eval(`(async () => {
    const k = ${K}; const out = [];
    const f = k.requestExecute({ code: ${JSON.stringify(code)}, store_history: true, stop_on_error: true }, false, { cellId: 'c' + Math.random() });
    f.onIOPub = m => { const c = m.content; if (c.text) out.push(c.text); if (c.data) out.push(c.data['text/plain'] ?? Object.keys(c.data).join(',')); if (c.evalue) out.push('error: ' + c.evalue); };
    const r = await f.done; return { status: r.content.status, out: out.join('').trim() };
  })()`);
let r = await run('a := 2 + 3\nprint (show (a * 2))');
check('a cell runs and prints', r.status === 'ok' && r.out.includes('10'), r);
r = await run('a + 1');
check('a later cell sees the earlier definition', r.out.includes('6'), r);
r = await run('import geo\ngeo.area 2');
check('a module file beside the notebook is read (through the page)', r.status === 'ok' && r.out.includes('12'), r);
// JupyterLite's BaseKernel never answers comm_info_request; quiri's kernel does
const commInfo = await b.eval(
  `Promise.race([${K}.requestCommInfo({}).then(m => m.content.status), new Promise(r => setTimeout(() => r('no answer'), 5000))])`
);
check('comm info is answered', commInfo === 'ok', commInfo);
const comp = await b.eval(`${K}.requestComplete({ code: 'pri', cursor_pos: 3 }).then(m => m.content.matches)`);
check('completion', Array.isArray(comp) && comp.includes('print'), comp);
r = await run('nope + 1');
check('an error comes back as an error', r.status === 'error' && /nope/.test(r.out), r);

// the page during a long run: 16 ms timers (what a frame needs), and the longest time between two of them
await run('count n acc :=\n  if n == 0 then acc else count (n - 1) (acc + n)');
const frames = await b.eval(`(async () => {
  let last = performance.now(), worst = 0, n = 0, on = true;
  const tick = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; n++; if (on) setTimeout(tick, 16); };
  setTimeout(tick, 16);
  const t0 = performance.now();
  const f = ${K}.requestExecute({ code: 'big := count 600000000 0', store_history: true }, false, { cellId: 'long' });
  await f.done; on = false;
  worst = Math.max(worst, performance.now() - last); // the gap up to the end of the run
  return { ms: Math.round(performance.now() - t0), frames: n, worst: Math.round(worst) };
})()`);
console.log('long run:', JSON.stringify(frames));
if (worker) check('the page keeps drawing during a long run (no gap over 250 ms)', frames.worst < 250, frames);
else check('in the page, a long run holds the page (as expected)', frames.worst >= 250, frames);
// Stop (JupyterLab's interrupt): a run of many items stops before its next item; one long item makes the worker
// start again, and the cells that had run are run again, so their names are back
const stopAfter = (code, ms) =>
  b.eval(`(async () => {
    const k = ${K}; const t0 = performance.now(); let ename = null;
    const f = k.requestExecute({ code: ${JSON.stringify(code)}, store_history: true, stop_on_error: true }, false, { cellId: 'stop' + Math.random() });
    f.onIOPub = m => { if (m.content.ename) ename = m.content.ename; };
    setTimeout(() => k.interrupt(), ${ms});
    const r = await f.done;
    return { status: r.content.status, ename: r.content.ename ?? ename, ms: Math.round(performance.now() - t0) };
  })()`);
const many = Array.from({ length: 60 }, (_, i) => `s${i} := count 40000000 ${i}`).join('\n');
let st = await stopAfter(many, 500);
console.log('stop between items:', JSON.stringify(st));
check(
  'Stop ends a run of many items before its next item',
  st.status === 'error' && st.ename === 'Interrupted' && st.ms < 1400,
  st
);
r = await run('a + 1');
check('after a Stop between items, the names are still there', r.out.includes('6'), r);
if (worker) {
  st = await stopAfter('huge := count 9000000000 0', 500);
  console.log('stop in one long item:', JSON.stringify(st));
  check('Stop ends one long item (the worker starts again)', st.status === 'error' && st.ms < 4000, st);
  r = await run('a + 1');
  check('after a restart, the cells that had run are back (a + 1)', r.status === 'ok' && r.out.includes('6'), r);
  r = await run('geo.area 3');
  check('and so is the imported module file', r.status === 'ok' && r.out.includes('27'), r);
}
r = await run('big');
check('the long run finished with its value', /1\.8e\+?17/.test(r.out), r);

// an app: drawn by the page, its update and view run where the kernel runs
const APP = `import ui
type Msg = Add Num | Reset | Roll | Rolled Num
upd msg s := match msg with
  | Add k -> ui.only { s with n = s.n + k }
  | Reset -> ui.only { s with n = 0 }
  | Roll -> { state = s, cmd = ui.random Rolled }
  | Rolled r -> ui.only { s with die = 1 + floor (6 * r), rolls = s.rolls + 1 }
vw s := ui.card "Counter"
  [ ui.stat "The count" s.n, ui.stat "Rolls" s.rolls,
    ui.row [ui.button "+1" (Add 1), ui.button "+10" (Add 10), ui.button "Reset" Reset, ui.button "Roll" Roll] ]
ui.program { init = { n = 0, die = 1, rolls = 0 }, start = ui.none, update = upd, view = vw }`;
await b.eval(
  `(async () => { const p = ${P}; p.content.widgets[0].model.sharedModel.setSource(${JSON.stringify(APP)}); p.content.activeCellIndex = 0; await window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
);
const APPQ = `${P}.content.widgets[0].node.querySelector('.qa-app')`;
check('an app is drawn in the output', await wait(APPQ, 30000));
const stats = () => b.eval(`[...${APPQ}.querySelectorAll('.qa-stat-value')].map(e => e.textContent.trim()).join(',')`);
const press = label =>
  b.eval(
    `(() => { const x = [...${APPQ}.querySelectorAll('button')].find(e => e.textContent.trim() === ${JSON.stringify(label)}); x?.click(); return !!x })()`
  );
check(
  'it starts at its init',
  await wait(
    `[...${APPQ}.querySelectorAll('.qa-stat-value')].map(e => e.textContent.trim()).join(',') === '0,0'`,
    5000
  ),
  await stats()
);
await press('+10');
await press('+1');
check(
  'buttons update it (update and view run in the kernel)',
  await wait(`${APPQ}.querySelector('.qa-stat-value')?.textContent.trim() === '11'`, 5000),
  await stats()
);
await press('Roll');
check(
  'a command runs and its message comes back (ui.random)',
  await wait(`[...${APPQ}.querySelectorAll('.qa-stat-value')][1]?.textContent.trim() === '1'`, 5000),
  await stats()
);
await press('Reset');
check('Reset', await wait(`${APPQ}.querySelector('.qa-stat-value')?.textContent.trim() === '0'`, 5000), await stats());

// an animation: a 160 x 100 field computed each frame, sent to the page and drawn; the page draws at its pace and
// nothing piles up (one tree at a time)
const ANIM = `import ui
import units (second)
type A = Frame Num<s> | Tap { x : Num, y : Num }
anim msg s := match msg with
  | Frame t -> { state = { s with t = t, n = s.n + 1 }, cmd = ui.nextFrame Frame }
  | Tap p -> ui.only s
wave s := ui.column [ ui.stat "frames" s.n,
  ui.field { columns = 160, values = map (\\i -> sin (i / 7 + 3 * s.t / second)) (range 0 16000), range = 1, ground = [], marks = [] } Tap ]
ui.program { init = { t = 0 * second, n = 0 }, start = ui.nextFrame Frame, update = anim, view = wave }`;
await b.eval(
  `(async () => { const p = ${P}; p.content.widgets[0].model.sharedModel.setSource(${JSON.stringify(ANIM)}); p.content.activeCellIndex = 0; await window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
);
check('an animated app is drawn', await wait(`${APPQ}?.querySelector('canvas')`, 30000));
// in the worker the field is drawn there: its canvas was handed over (the page can't draw on it any more)
const handed = await b.eval(
  `(() => { try { ${APPQ}.querySelector('canvas').getContext('2d'); return false } catch { return true } })()`
);
check(
  worker ? 'the field is drawn in the worker (canvas handed over)' : 'the field is drawn by the page',
  handed === worker,
  handed
);
const anim = await b.eval(`(async () => {
  const v = () => Number(${APPQ}.querySelector('.qa-stat-value')?.textContent ?? 0);
  const seen = new Set(), heap = [], t0 = performance.now();
  while (performance.now() - t0 < 4000) {
    seen.add(v());
    heap.push([performance.now() - t0, performance.memory.usedJSHeapSize]);
    await new Promise(r => setTimeout(r, 10));
  }
  // the lowest heap of the first and of the last second (after a collection): what stays, not what waits for one
  const low = (a, b) => Math.min(...heap.filter(([t]) => t >= a && t < b).map(([, h]) => h));
  return { drawn: seen.size, heapGrowthMB: Math.round((low(3000, 4000) - low(0, 1000)) / 1e6), last: v() };
})()`);
console.log('animation:', JSON.stringify(anim));
check('the animation runs (over 40 frames drawn in 4 s)', anim.drawn > 40, anim);
// in the page the app's own arrays (16000 numbers a frame) are in the page's heap too
const limit = worker ? 50 : 100;
check(`the page heap stays bounded (under ${limit} MB growth in 4 s)`, anim.heapGrowthMB < limit, anim);

b.close();
if (fails.length) {
  console.log('FAILED ' + fails.length);
  process.exit(1);
}
console.log('ok worker host');
