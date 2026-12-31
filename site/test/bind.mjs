// A slider bound to a name: `t := slider 0 10 3` shows a slider; moving it writes the number into the cell, runs the
// cell again without moving the selection, and a cell that uses t follows (jupyterlab-reactive runs it).
// Usage: node site/test/bind.mjs PORT [KERNEL] [PAGE]  (a site from site/test/build-test-site.sh with
// jupyterlab-reactive, or the notebook site: PAGE a/x7/index.html)
import { browser, sleep } from './cdp.mjs';

const [port, kernel = 'quiri', page = 'lab/index.html'] = process.argv.slice(2);
const fails = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : `  [${JSON.stringify(detail)}]`}`);
  if (!ok) fails.push(name);
};
const b = await browser({ port: 9386, width: 1200, height: 900 });
await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
const P = `[...window.jupyterapp.shell.widgets('main')].find(w => w.context?.path === 'quiri.ipynb')`;
const wait = async (expr, ms = 20000) => {
  for (let t = 0; t < ms; t += 200) {
    if (await b.eval(`(() => { try { return !!(${expr}) } catch { return false } })()`)) return true;
    await sleep(200);
  }
  return false;
};
await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/${page}` });
await wait("window.jupyterapp?.commands.hasCommand('docmanager:open')", 90000);
await b.eval(
  `window.jupyterapp.commands.execute('docmanager:open', {path: 'quiri.ipynb', factory: 'Notebook'}).then(() => 1)`
);
await wait(`${P}?.sessionContext.session?.kernel`, 120000);
if (kernel !== 'quiri') await b.eval(`${P}.sessionContext.changeKernel({ name: '${kernel}' }).then(() => 1)`);
check(
  'kernel starts',
  await wait(
    `${P}.sessionContext.session.kernel.status === 'idle' && ${P}.sessionContext.session.kernel.name === '${kernel}'`,
    120000
  )
);
await sleep(2000); // jupyterlab-reactive opens its comm with the kernel
await b.eval(
  `(async () => { const p = ${P}; const c = p.content.widgets; c[0].model.sharedModel.setSource('t := slider 0 10 3'); c[1].model.sharedModel.setSource('t * 2'); p.content.activeCellIndex = 0; await window.jupyterapp.commands.execute('notebook:run-cell'); p.content.activeCellIndex = 1; await window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
);
const out1 = () =>
  b.eval(`${P}.content.widgets[1].model.outputs.toJSON().map(o => o.data?.['text/plain'] ?? o.text ?? '').join('')`);
check(
  'the cell that uses t shows 6',
  await wait(`${P}.content.widgets[1].model.outputs.toJSON().some(o => o.data?.['text/plain'] === '6')`),
  await out1()
);
const S = `${P}.content.widgets[0].node.querySelector('.quiri-bind input[type=range]')`;
check('a slider is drawn under t := slider 0 10 3', await wait(S));
// the user selects another cell, then moves the slider
await b.eval(`(${P}.content.activeCellIndex = 2, 1)`);
await b.eval(
  `(() => { const s = ${S}; s.value = '7'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); return 1 })()`
);
check(
  'moving it writes the number into the cell',
  await wait(`${P}.content.widgets[0].model.sharedModel.getSource() === 't := slider 0 10 7'`, 5000),
  await b.eval(`${P}.content.widgets[0].model.sharedModel.getSource()`)
);
check(
  'the cell that uses t follows (14)',
  await wait(`${P}.content.widgets[1].model.outputs.toJSON().some(o => o.data?.['text/plain'] === '14')`, 15000),
  await out1()
);
check(
  'the selection stays where the user put it',
  (await b.eval(`${P}.content.activeCellIndex`)) === 2,
  await b.eval(`${P}.content.activeCellIndex`)
);
check('the slider is drawn again at 7', await wait(`${S}?.value === '7'`, 5000));
b.close();
if (fails.length) {
  console.log('FAILED ' + fails.length);
  process.exit(1);
}
console.log('ok bound slider');
