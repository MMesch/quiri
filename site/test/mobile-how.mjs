// jupyterlab-mobile's type popup and "How was this computed?" with quiri, in a phone viewport with touch events:
// a tap on a name while reading shows its type and the How link; a tap on the popup closes it; the How tab shows the
// value, the steps of its definition, children a level at a time, and a step's place marked in its cell; a tap on a
// name inside a function (a block's local, a parameter) and in a cell that has not run shows its type; a long press
// edits a cell and ✓ reads again; a Markdown cell shows rendered after editing.
// Usage: node site/test/mobile-how.mjs PORT   (a site from site/test/build-test-site.sh with jupyterlab-mobile)
import { browser, sleep } from './cdp.mjs';

const [port] = process.argv.slice(2);
const path = 'quiri.ipynb';
const fails = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : `  [${JSON.stringify(detail)}]`}`);
  if (!ok) fails.push(name);
};
const b = await browser({ port: 9380 + (Number(port) % 9), width: 390, height: 844, mobile: true });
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
const touch = async (x, y, hold = 0) => {
  await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  if (hold) await sleep(hold);
  await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
};
const tap = async selector => {
  const r = await b.eval(
    `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
  );
  if (r) await touch(r.x, r.y);
  return !!r;
};
// the screen point of a character of a cell's code (the one after the start of needle), scrolled into view
const point = (i, needle, k = 0) =>
  b.eval(`(() => { const c = ${P}.content.widgets[${i}]; c.node.scrollIntoView({ block: 'center' }); const ed = c.editor;
    const off = c.model.sharedModel.getSource().indexOf(${JSON.stringify(needle)}) + ${k};
    const r = ed.getCoordinateForPosition(ed.getPositionAt(off)); return { x: r.left + 3, y: (r.top + r.bottom) / 2 } })()`);
const tapCode = async (i, needle, k = 0, hold = 0) => {
  await sleep(300); // the scroll settles
  const p = await point(i, needle, k);
  await touch(p.x, p.y, hold);
};
const popup = () => b.eval(`document.querySelector('.jpm-inspect')?.textContent ?? null`);
const closePopup = async () => {
  if (await b.eval(`!!document.querySelector('.jpm-inspect')`)) await tap('.jpm-inspect');
};
const HOW = '.jpm-dbg-drawer:not([hidden]) .jpm-dbg-how';
const rows = () => b.eval(`[...document.querySelectorAll('${HOW} .jpm-dbg-how-text')].map(t => t.textContent)`);
const editing = () =>
  b.eval(
    `!!document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden).jpm-mod-editing, .jpm-mod-editing .jp-Notebook')`
  );

await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/lab/index.html` });
await wait("window.jupyterapp?.commands.hasCommand('docmanager:open')", 90000);
await b.eval(
  `window.jupyterapp.commands.execute('docmanager:open', {path: '${path}', factory: 'Notebook', kernel: {name: 'quiri'}}).then(() => 1)`
);
await wait(`${P}?.sessionContext.session?.kernel`, 120000);
if ((await b.eval(`${P}.sessionContext.session.kernel.name`)) !== 'quiri')
  await b.eval(`${P}.sessionContext.changeKernel({ name: 'quiri' }).then(() => 1)`);
check('kernel starts', await wait(`${P}?.sessionContext.session?.kernel?.status === 'idle'`, 120000));
await sleep(1500);
check(
  'mobile layout, reading',
  await b.eval(`document.body.classList.contains('jp-mod-mobile') && !!document.querySelector('.jpm-mod-reading')`)
);

// two cells that run, a block in the first; then a third that has not run, and a Markdown cell
const setup = 'x := 1\ntwice v :=\n  w := v * 2\n  w',
  cell = 'a := x\nb := twice a + 40\nc := b * 2',
  later = 'd := c + 1';
await b.eval(`(() => { const m = ${P}.content.model.sharedModel; const n = m.cells.length;
  m.cells[0].setSource(${JSON.stringify(setup)}); m.cells[1].setSource(${JSON.stringify(cell)});
  for (let i = n - 1; i >= 2; i--) m.deleteCell(i);
  document.querySelectorAll('.Toastify__toast').forEach(t => t.closest('.Toastify')?.remove()); return 1 })()`);
for (const i of [0, 1]) {
  await b.eval(
    `(() => { const p = ${P}; p.content.activeCellIndex = ${i}; void window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
  );
  await wait(
    `${P}.content.widgets[${i}].model.executionCount && ${P}.sessionContext.session.kernel.status === 'idle'`,
    30000
  );
}
await b.eval(`(() => { const m = ${P}.content.model.sharedModel;
  m.insertCell(2, { cell_type: 'code', source: ${JSON.stringify(later)} });
  m.insertCell(3, { cell_type: 'markdown', source: 'Some **notes**.' }); return 1 })()`);
await sleep(1500);

// a tap on b (in c := b * 2): its type, and the How link
await tapCode(1, 'b * 2');
check(
  'a tap on a name while reading shows its type',
  await wait(`/^b\\s*:/.test(document.querySelector('.jpm-inspect')?.textContent ?? '')`, 8000),
  await popup()
);
check(
  'the popup offers How was this computed?',
  await wait(`document.querySelector('.jpm-inspect-how')`, 4000),
  await popup()
);
await tap('.jpm-inspect');
check('a tap on the popup closes it', await wait(`!document.querySelector('.jpm-inspect')`, 3000));

await tapCode(1, 'b * 2');
await wait(`document.querySelector('.jpm-inspect-how')`, 8000);
await tap('.jpm-inspect-how');
await wait(`document.querySelector('${HOW} .jpm-dbg-how-text')`, 10000);
let r = await rows();
check('the How tab: b = 42 first', /^b\s*=\s*42/.test(r[0] ?? ''), r);
check(
  'then the steps of its definition (twice a = 2)',
  r.some(t => /twice a\s*=\s*2/.test(t)),
  r
);
const before = r.length;
// the call's chevron (twice a): the inside of the call
const chev =
  await b.eval(`(() => { const t = [...document.querySelectorAll('${HOW} .jpm-dbg-how-text')].find(t => /^twice a/.test(t.textContent));
  let row = t; while (row && !row.querySelector('.jpm-dbg-how-chevron')) row = row.parentElement;
  const c = row?.querySelector('.jpm-dbg-how-chevron'); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
if (chev) await touch(chev.x, chev.y);

const opened = !!chev;
await sleep(1500);
r = await rows();
check(
  'opening the call twice a shows its inside: v = 1, w = 2',
  opened && r.length > before && r.some(t => /^v\s*=\s*1/.test(t)) && r.some(t => /^w\s*=\s*2/.test(t)),
  r
);
check(
  'a function shows its block on one line',
  r.some(t => /w := v \* 2, then w/.test(t)),
  r
);
// a node with a place: the line is marked in its cell
const placed = await b.eval(
  `(() => { const t = [...document.querySelectorAll('${HOW} .jpm-dbg-how-text')].find(t => /^a\\s*=/.test(t.textContent) || /^x\\s*=/.test(t.textContent)); if (!t) return null; t.scrollIntoView({ block: 'center' }); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: t.textContent } })()`
);
if (placed) await touch(placed.x, placed.y);
const mark = await b.eval(`(() => { const el = document.querySelector('.jpm-dbg-traced'); if (!el) return null;
  return [[...${P}.content.widgets].findIndex(c => c.node.contains(el)), el.textContent.trim()] })()`);
check('a step with a place marks its line in its cell', !!mark && mark[0] >= 0, { placed, mark });
await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await b.eval(
  `document.querySelector('.jpm-dbg-drawer:not([hidden]) .jpm-dbg-close, .jpm-dbg-drawer:not([hidden]) [data-action="close"]')?.click(); 1`
);
await sleep(800);

// inside a function: a block's local and a parameter
await closePopup();
await tapCode(0, 'w := v', 0);
check(
  "a tap on a block's local inside a function shows its type",
  await wait(`/^w\\s*:\\s*Num/.test(document.querySelector('.jpm-inspect')?.textContent ?? '')`, 8000),
  await popup()
);
await closePopup();
await tapCode(0, 'v * 2', 0);
check(
  'a tap on a parameter inside a function shows its type',
  await wait(`/^v\\s*:\\s*Num/.test(document.querySelector('.jpm-inspect')?.textContent ?? '')`, 8000),
  await popup()
);
await closePopup();
// a cell that has not run
await tapCode(2, 'c + 1', 0);
check(
  'a tap in a cell that has not run shows the type',
  await wait(`/^c\\s*:\\s*Num/.test(document.querySelector('.jpm-inspect')?.textContent ?? '')`, 8000),
  await popup()
);
await closePopup();

// a long press edits; ✓ reads again
await tapCode(1, 'a := x', 1, 900);
check('a long press on a cell edits it', await wait(`!document.querySelector('.jpm-mod-reading')`, 4000));
check(
  '✓ Done on the cell being edited',
  await b.eval(`!!document.querySelector('.jp-Cell.jp-mod-active .jpm-cellbtn-done')`)
);
await closePopup();
await tap('.jp-Cell.jp-mod-active .jpm-cellbtn-done');
check('✓ goes back to reading', await wait(`!!document.querySelector('.jpm-mod-reading')`, 4000));
// a Markdown cell: edited, then shown rendered
await b.eval(`(() => { const c = ${P}.content.widgets[3]; c.node.scrollIntoView({ block: 'center' }); return 1 })()`);
await sleep(400);
const md = await b.eval(
  `(() => { const r = ${P}.content.widgets[3].node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
);
await touch(md.x, md.y, 900);
await wait(`!document.querySelector('.jpm-mod-reading')`, 4000);
await tap('.jp-Cell.jp-mod-active .jpm-cellbtn-done');
await wait(`!!document.querySelector('.jpm-mod-reading')`, 4000);
check(
  'a Markdown cell shows rendered after editing',
  await wait(`${P}.content.widgets[3].rendered`, 4000),
  await b.eval(`${P}.content.widgets[3].rendered`)
);

const errs = await b.eval(`(window.__errors ?? []).slice(0, 3)`);
check('no page errors', !errs?.length, errs);
console.log(fails.length ? `FAIL ${fails.length}: ${fails.join('; ')}` : 'ok mobile type popup and How with quiri');
await b.close?.();
process.exit(fails.length ? 1 : 0);
