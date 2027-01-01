// Running a quiri notebook is not editing it (quiri-jupyter:clean): after running every cell the notebook counts as
// saved and closes without asking; after a change to a cell's code it asks, as before; changing it back counts as
// saved again; with the setting off, a run counts as a change.
// Usage: node site/test/clean.mjs PORT   (a site from site/test/build-test-site.sh)
import { browser, sleep } from './cdp.mjs';

const [port] = process.argv.slice(2);
const path = 'quiri.ipynb';
const fails = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : `  [${JSON.stringify(detail)}]`}`);
  if (!ok) fails.push(name);
};
const b = await browser({ port: 9370 + (Number(port) % 9) });
await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
const P = `[...window.jupyterapp.shell.widgets('main')].find(w => w.context?.path === '${path}')`;
const wait = async (expr, ms = 20000) => {
  for (let t = 0; t < ms; t += 200) {
    if (await b.eval(`(() => { try { return !!(${expr}) } catch { return false } })()`)) return true;
    await sleep(200);
  }
  return false;
};
const open = async () => {
  await b.eval(
    `window.jupyterapp.commands.execute('docmanager:open', {path: '${path}', factory: 'Notebook', kernel: {name: 'quiri'}}).then(() => 1)`
  );
  await wait(`${P}?.sessionContext.session?.kernel?.status === 'idle'`, 120000);
  await sleep(1000);
};
const runAll = async () => {
  await b.eval(
    `(() => { window.jupyterapp.shell.activateById(${P}.id); void window.jupyterapp.commands.execute('notebook:run-all-cells'); return 1 })()`
  );
  await wait(
    `${P}.content.widgets.every(c => c.model.type !== 'code' || c.model.executionCount) && ${P}.sessionContext.session.kernel.status === 'idle'`,
    60000
  );
  await sleep(800);
};
const dirty = () => b.eval(`${P}.model.dirty`);
// closing: does JupyterLab ask? (the dialog, then dismissed without saving)
const closeAsks = async () => {
  void b.eval(`(() => { ${P}.close(); return 1 })()`);
  const asked = await wait(`document.querySelector('.jp-Dialog')`, 3000);
  if (asked)
    await b.eval(
      `[...document.querySelectorAll('.jp-Dialog button')].find(x => /discard|don.t save|close/i.test(x.textContent))?.click(); 1`
    );
  await wait(`!${P}`, 5000);
  return asked;
};

await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/lab/index.html` });
await wait("window.jupyterapp?.commands.hasCommand('docmanager:open')", 90000);
await open();
await runAll();
check('after running every cell the notebook counts as saved', (await dirty()) === false, await dirty());
check('closing it asks nothing', !(await closeAsks()));

await open();
await b.eval(
  `(() => { const c = ${P}.content.model.sharedModel.cells[0]; c.setSource(c.getSource() + '\\n-- a note'); return 1 })()`
);
await sleep(500);
check('a change to the code counts as a change', (await dirty()) === true);
await b.eval(
  `(() => { const c = ${P}.content.model.sharedModel.cells[0]; c.setSource(c.getSource().replace('\\n-- a note', '')); return 1 })()`
);
await sleep(500);
check('changing it back counts as saved again', (await dirty()) === false, await dirty());
await b.eval(
  `(() => { const c = ${P}.content.model.sharedModel.cells[0]; c.setSource(c.getSource() + '\\n-- a note'); return 1 })()`
);
await sleep(500);
check('closing after a change asks to save', await closeAsks());

// the setting off: a run is a change again (the settings registry, through the application's plugin registry)
const off = await b.eval(`(async () => {
  const reg = window.jupyterapp.pluginRegistry?._plugins?.get('@jupyterlab/apputils-extension:settings')?.service;
  if (!reg) return 'no registry';
  await reg.set('quiri-jupyter:clean', 'runningIsNotEditing', false);
  return 'set';
})()`);
await sleep(500);
if (off === 'set') {
  await open();
  await runAll();
  check('with the setting off, running counts as a change', (await dirty()) === true, await dirty());
  await closeAsks();
} else console.log(`SKIP the setting off (${off})`);

console.log(fails.length ? `FAIL ${fails.length}: ${fails.join('; ')}` : 'ok running is not editing');
await b.close?.();
process.exit(fails.length ? 1 : 0);
