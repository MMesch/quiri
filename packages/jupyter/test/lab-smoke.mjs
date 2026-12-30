// Open a notebook in a running JupyterLab server (with the quiri kernel and extension installed) in
// headless Chrome, run all cells, and print each cell's outputs and any extension errors.
//   node test/lab-smoke.mjs http://127.0.0.1:8890 test.ipynb
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [base, nb] = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cdp = 9351;
const chrome = spawn(
  process.env.CHROME ?? 'google-chrome',
  [
    '--headless=new',
    '--no-sandbox',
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
const errors = [];
ws.onmessage = m => {
  const d = JSON.parse(m.data);
  if (wait.has(d.id)) {
    wait.get(d.id)(d);
    wait.delete(d.id);
  } else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error')
    errors.push(
      d.params.args
        .map(a => a.value ?? a.description)
        .join(' ')
        .slice(0, 300)
    );
  else if (d.method === 'Runtime.exceptionThrown')
    errors.push(
      String(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300)
    );
};
const send = (method, params = {}) =>
  new Promise(r => {
    wait.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const ev = async e =>
  (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Runtime.enable');
await send('Page.navigate', { url: `${base}/lab/tree/${nb}` });
const W = `[...window.jupyterapp.shell.widgets('main')].find(w=>w.context?.path===${JSON.stringify(nb)})`;
let ok = false;
for (let i = 0; i < 120; i++) {
  await sleep(500);
  if (
    await ev(
      `(()=>{try{const w=${W};return !!(w&&w.sessionContext.session?.kernel?.status==='idle')}catch{return false}})()`
    )
  ) {
    ok = true;
    break;
  }
}
if (!ok) {
  console.log('kernel did not start');
  console.log(errors.join('\n'));
  chrome.kill();
  process.exit(1);
}
const plugins = await ev(`[...window.jupyterapp.listPlugins()].filter(p=>p.startsWith('quiri-jupyter')).join(', ')`);
console.log('quiri plugins:', plugins);
await ev(
  `(()=>{const w=${W};window.jupyterapp.shell.activateById(w.id);return window.jupyterapp.commands.execute('notebook:run-all-cells')})()`
);
for (let i = 0; i < 60; i++) {
  await sleep(500);
  const busy = await ev(
    `(()=>{const w=${W};return w.sessionContext.session.kernel.status!=='idle'||[...w.content.node.querySelectorAll('.jp-InputPrompt')].some(p=>p.textContent.includes('*'))})()`
  );
  if (!busy && i > 2) break;
}
const cells = await ev(
  `(()=>{const w=${W};return w.content.widgets.map(c=>({prompt:c.node.querySelector('.jp-InputPrompt')?.textContent.trim(), out:[...c.node.querySelectorAll('.jp-OutputArea-output')].map(o=>(o.querySelector('.quiri-app-output')?'[app widget] ':'')+(o.querySelector('canvas,svg')?'[chart] ':'')+o.textContent.trim().slice(0,160))}))})()`
);
for (const c of cells) console.log(c.prompt, JSON.stringify(c.out));
const own = errors.filter(e => /quiri/i.test(e));
console.log(own.length ? 'quiri errors:\n' + own.join('\n') : 'no quiri errors in the console');
chrome.kill();
process.exit(0);
