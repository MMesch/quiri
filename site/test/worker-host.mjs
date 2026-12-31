// The quiri kernel in a Web Worker (kernel "quiri (worker)"): it says where it runs, runs cells, prints, completes,
// imports a module file beside the notebook (read through the page), and the page keeps drawing frames while a
// long cell runs. With KERNEL=quiri the same checks run in the page, where the long run holds the page.
// Usage: node site/test/worker-host.mjs PORT [quiri-worker|quiri]   (a site from site/test/build-test-site.sh)
import { browser, sleep } from './cdp.mjs';

const [port, kernel = 'quiri-worker'] = process.argv.slice(2);
const worker = kernel === 'quiri-worker';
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
await b.eval(`${P}.sessionContext.changeKernel({ name: '${kernel}' }).then(() => 1)`);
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
r = await run('big');
check('the long run finished with its value', /1\.8e\+?17/.test(r.out), r);

b.close();
if (fails.length) {
  console.log('FAILED ' + fails.length);
  process.exit(1);
}
console.log('ok worker host');
