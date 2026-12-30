// JupyterLab's own debugger UI with the quiri JupyterLite kernel (JupyterLite >= 0.10 ships the debugger).
// Usage: node site/test/jupyterlab-debugger.mjs PORT  (a site built with jupyterlab-reactive's test/e2e/build-site.sh)
import { browser, sleep } from '../../../jupyterlab-reactive/test/e2e/cdp.mjs';
const fails = [];
const expect = (ok, what) => {
  if (!ok) fails.push(what);
};
const port = process.argv[2];
const b = await browser({ port: 9373, width: 1400, height: 900 });
await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/lab/index.html` });
for (
  let i = 0;
  i < 120 && !(await b.eval("!!window.jupyterapp && window.jupyterapp.commands.hasCommand('docmanager:open')"));
  i++
)
  await sleep(500);
await b.eval(
  `window.jupyterapp.commands.execute('docmanager:open', {path: 'quiri.ipynb', factory: 'Notebook', kernel: {name: 'quiri'}}).then(() => 1)`
);
for (let i = 0; i < 120; i++) {
  await sleep(500);
  if (
    await b.eval(
      `(() => { const p = [...window.jupyterapp.shell.widgets('main')].find(w => w.context?.path === 'quiri.ipynb'); return p?.sessionContext.session?.kernel?.status === 'idle' })()`
    )
  )
    break;
}
await sleep(1500);
const P = `[...window.jupyterapp.shell.widgets('main')].find(w => w.context?.path === 'quiri.ipynb')`;

{
  const r = await b.eval(
    `(() => { const p = ${P}; const n = p.content.widgets[0].node.getBoundingClientRect(); return {x: n.x + 40, y: n.y + 10} })()`
  );
  for (const type of ['mousePressed', 'mouseReleased'])
    await b.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  await sleep(2500);
}
// a cell of three definitions
await b.eval(
  `(() => { const p = ${P}; p.content.widgets[1].model.sharedModel.setSource('y := x * 10\\nyy := y + 1\\nyyy := yy * 2'); return 1 })()`
);
const bug = await b.eval(
  `(() => { const p = ${P}; const el = p.toolbar.node.querySelector('[data-jp-item-name="debugger-icon"] button, .jp-DebuggerBugButton, button[title*="ebugger"], jp-button[title*="ebugger"]'); return el ? (el.getAttribute('title') || el.className) + ' disabled=' + (el.disabled || el.getAttribute('aria-disabled')) : 'none: ' + [...p.toolbar.node.querySelectorAll('[data-jp-item-name]')].map(e => e.dataset.jpItemName).join(',') })()`
);
expect(/Enable Debugger/.test(bug), 'bug button: ' + bug);
await b.eval(
  `(() => { const p = ${P}; const el = p.toolbar.node.querySelector('[data-jp-item-name="debugger-icon"] button, [data-jp-item-name="debugger-icon"] jp-button, [data-jp-item-name="debugger-icon"]'); (el.querySelector('button, jp-button') || el).click(); return 1 })()`
);
await sleep(2000);
// a breakpoint on line 1 of cell 2 (g[0] is the gutter spacer)
const rect = await b.eval(
  `(() => { const p = ${P}; const g = [...p.content.widgets[1].node.querySelectorAll('.cm-breakpoint-gutter .cm-gutterElement')].filter(e => e.offsetHeight > 0); const r = g[1].getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2} })()`
);
for (const type of ['mousePressed', 'mouseReleased'])
  await b.send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
await sleep(1500);
// run cells 1 and 2
await b.eval(
  `(async () => { const p = ${P}; p.content.activeCellIndex = 0; await window.jupyterapp.commands.execute('notebook:run-cell'); p.content.activeCellIndex = 1; window.jupyterapp.commands.execute('notebook:run-cell'); return 1 })()`
);
await sleep(4000);
const panel = await b.eval(
  `(() => { const t = s => [...document.querySelectorAll(s)].map(e => e.textContent.trim().replace(/\\s+/g, ' ')).filter(Boolean).slice(0, 8); return { highlight: document.querySelectorAll('.jp-DebuggerEditor-highlight').length, callstack: t('.jp-DebuggerCallstackFrame'), variables: t('.jp-DebuggerVariables-body .jp-DebuggerVariables-item, .jp-DebuggerVariables-body li, .jp-DebuggerVariables-body tr').slice(0, 6), sidebar: !!document.querySelector('.jp-DebuggerSidebar') } })()`
);
expect(
  panel.highlight === 1 && /item 1 of 3/.test(panel.callstack[0] ?? ''),
  'stopped at item 1: ' + JSON.stringify(panel)
);
await b.eval(`window.jupyterapp.commands.execute('debugger:next').then(() => 1)`);
await sleep(2000);
const vars = await b.eval(
  `(() => { const v = document.querySelector('.jp-DebuggerVariables'); return v ? v.innerText.replace(/\\s+/g, ' ').slice(0, 300) : 'none' })()`
);
expect(/y:? 20/.test(vars), 'variables after a step: ' + vars);
const frames = await b.eval(
  `[...document.querySelectorAll('.jp-DebuggerCallstackFrame')].map(e => e.textContent.trim()).join('|')`
);
expect(/item 2 of 3/.test(frames), 'after next: ' + frames);
await b.eval(`window.jupyterapp.commands.execute('debugger:continue').then(() => 1)`);
await sleep(2000);
const done = await b.eval(
  `JSON.stringify({ highlight: document.querySelectorAll('.jp-DebuggerEditor-highlight').length, prompt: ${P}.content.widgets[1].node.querySelector('.jp-InputPrompt').textContent })`
);
expect(done === '{"highlight":0,"prompt":"[2]:"}', 'after continue: ' + done);
b.close();
if (fails.length) {
  console.log('FAILED\n' + fails.join('\n'));
  process.exit(1);
}
console.log("ok JupyterLab's debugger with quiri");
