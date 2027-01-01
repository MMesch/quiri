// Smoke test for a built site: open a notebook in headless Chrome, run all cells, and count the
// cells that ran and the cells that failed.  Serve the site first:
//   python3 site/test/serve.py 8771 eval sameorigin &
//   [KERNEL=quiri-worker] node site/test/smoke.mjs 8771 units.ipynb [seconds]
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [port, nb, secs = '60'] = process.argv.slice(2);
// KERNEL=quiri-worker runs the notebook with that kernel instead of its own
const KERNEL = process.env.KERNEL ?? '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cdp = 9300 + (Number(port) % 50);
const chrome = spawn(
  process.env.CHROME ?? 'google-chrome',
  [
    '--headless=new',
    '--no-sandbox',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    `--remote-debugging-port=${cdp}`,
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`,
    'about:blank'
  ],
  { stdio: 'ignore' }
);
let ws;
for (let i = 0; i < 50 && !ws; i++) {
  await sleep(200);
  try {
    const t = await (await fetch(`http://127.0.0.1:${cdp}/json`)).json();
    const p = t.find(x => x.type === 'page');
    if (p) ws = new WebSocket(p.webSocketDebuggerUrl);
  } catch {}
}
await new Promise(r => (ws.onopen = r));
let id = 0;
const wait = new Map();
ws.onmessage = m => {
  const d = JSON.parse(m.data);
  if (wait.has(d.id)) {
    wait.get(d.id)(d);
    wait.delete(d.id);
  }
};
const send = (method, params = {}) =>
  new Promise(r => {
    wait.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const ev = async e => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.result?.value;
// headless Chrome has no focused window: without this JupyterLab may have no current notebook, and
// notebook:run-all-cells (which acts on the current one) does nothing
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
// SMOKE_PLAIN=1: a site served as it is (python3 -m http.server), not through serve.py's wrapper
await send('Page.navigate', {
  url: process.env.SMOKE_PLAIN ? `http://127.0.0.1:${port}/lab/index.html` : `http://127.0.0.1:${port}/a/x7/index.html`
});
let result = 'no notebook';
for (let i = 0; i < Number(secs) * 2; i++) {
  await sleep(500);
  const s =
    await ev(`(()=>{const a=window.jupyterapp;if(!a)return null;const w=[...a.shell.widgets('main')].find(w=>w.context?.path===${JSON.stringify(nb)});
    if(!w){if(!window.__op){window.__op=1;a.commands.execute('docmanager:open',{path:${JSON.stringify(nb)},factory:'Notebook',kernel:{name:'quiri'}})}return null}if(!w.sessionContext.session?.kernel)return null;if(${JSON.stringify(KERNEL)}&&w.sessionContext.session.kernel.name!==${JSON.stringify(KERNEL)}){if(!window.__ck){window.__ck=1;w.sessionContext.changeKernel({name:${JSON.stringify(KERNEL)}})}return null}if(w.sessionContext.session.kernel.status!=='idle'&&!window.__ran)return null;const t=Date.now();const started=[...w.content.model.cells].some(c=>c.type==='code'&&c.executionCount!=null)||!!w.content.node.querySelector('.jp-InputPrompt')?.textContent.includes('*');
    if(!window.__ran||(t-window.__ran>15000&&!started)){if(a.shell.currentWidget!==w){a.shell.activateById(w.id);w.content.activeCellIndex=0;w.content.activeCell?.node.focus();return null}window.__ran=t;a.commands.execute('notebook:run-all-cells');return null}
    const d=w.content.node;const cs=[...w.content.model.cells].filter(c=>c.type==='code');
    const outs=c=>{const o=c.outputs;return Array.from({length:o.length},(_,i)=>o.get(i).toJSON())};
    const busy=[...d.querySelectorAll('.jp-CodeCell .jp-InputPrompt')].filter(x=>x.textContent.includes('*')).length;
    return {cells:cs.length,ran:cs.filter(c=>c.executionCount!=null).length,busy,errors:cs.filter(c=>outs(c).some(o=>o.output_type==='error'||(o.output_type==='stream'&&o.name==='stderr'))).length,apps:cs.filter(c=>outs(c).some(o=>o.data&&o.data['application/vnd.quiri.app+json'])).length,appsNotDrawn:[...d.querySelectorAll('.quiri-app-output')].filter(o=>o.textContent.includes('Run the cell to start it')).length,appErrors:[...d.querySelectorAll('.qa-error')].map(e=>e.textContent.slice(0,120))}})()`);
  if (s) {
    result = s;
    if (s.ran === s.cells && !s.busy && s.cells) break;
  }
}
console.log(nb, JSON.stringify(result));
chrome.kill();
process.exit(result.cells && result.ran === result.cells ? 0 : 1);
