// jupyterlab-reactive runs what a cell needs first, imports included, also when the cell starts with a setting line
// (%notes off): a notebook with markdown cells, an import, and a cell using the imported name; only that cell is run.
// Usage: node site/test/reactive.mjs PORT [KERNEL]  (a site from site/test/build-test-site.sh with jupyterlab-reactive)
import { browser, sleep } from './cdp.mjs';

const [port, kernel = 'quiri'] = process.argv.slice(2);
// CELLS=file.json RUN=i: other cells (the first ones of a notebook) and the one to run; passes when no cell shows an error
const cells = process.env.CELLS
  ? (await import('node:fs')).readFileSync(process.env.CELLS, 'utf8')
  : JSON.stringify([
      { cell_type: 'markdown', source: '# Imports' },
      'import stats (mean)',
      'n := 3',
      { cell_type: 'markdown', source: 'The mean, with a setting line first.' },
      '%notes off\nm := mean [1, 2, n]\nm'
    ]);
const run = Number(process.env.RUN ?? 4);
const fails = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : `  [${JSON.stringify(detail)}]`}`);
  if (!ok) fails.push(name);
};
const b = await browser({ port: 9387, width: 1200, height: 900 });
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
  `(async () => { const p = ${P}; const src = ${cells}; const m = p.model.sharedModel; m.transact(() => { m.deleteCellRange(0, m.cells.length); m.insertCells(0, src.map(c => typeof c === 'string' ? { cell_type: 'code', source: c } : c)); }); await new Promise(r => setTimeout(r, 1500)); p.content.activeCellIndex = ${run}; await window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
);
const done = await wait(
  `${P}.content.widgets[${run}].model.executionCount !== null && ${P}.sessionContext.session.kernel.status === 'idle'`,
  60000
);
await sleep(3000);
const outs = await b.eval(
  `JSON.stringify(${P}.content.widgets.map((w, i) => [i, w.model.executionCount, (w.model.outputs?.toJSON() ?? []).map(o => o.ename ? o.ename + ': ' + o.evalue : '').join('').slice(0, 200)]))`
);
console.log(outs);
check(`cell ${run} ran without an error`, done && !JSON.parse(outs)[run][2], outs);
if (!process.env.CELLS)
  check(
    'the import and n ran first, and the cell shows 2',
    await wait(
      `${P}.content.widgets[1].model.executionCount !== null && ${P}.content.widgets[2].model.executionCount !== null && ${P}.content.widgets[4].model.outputs.toJSON().some(o => o.data?.['text/plain'] === '2')`,
      5000
    ),
    outs
  );
b.close();
if (fails.length) {
  console.log('FAILED ' + fails.length);
  process.exit(1);
}
console.log('ok: what a cell needs ran first, imports included');
