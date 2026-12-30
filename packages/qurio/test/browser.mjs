// Run a notebook of the built site (site/_output) in headless Chrome over the DevTools protocol:
// serves the site, opens the notebook, runs its cells one at a time and prints their outputs.
//
//   node test/browser.mjs [notebook.ipynb] [--screenshot out.png]
//   CHROME=/path/to/chrome node test/browser.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const shotAt = args.indexOf('--screenshot');
const screenshot = shotAt >= 0 ? args.splice(shotAt, 2)[1] : undefined;
const notebook = args[0] ?? 'penguins.ipynb';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const httpPort = 8766;
const cdpPort = 9335;
const server = spawn('python3', ['-m', 'http.server', String(httpPort), '--bind', '127.0.0.1'], {
  cwd: join(here, 'site/_output'), stdio: 'ignore'
});
const chrome = spawn(process.env.CHROME ?? 'google-chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--window-size=1200,2400', `--remote-debugging-port=${cdpPort}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'
], { stdio: 'ignore' });
const stop = () => { chrome.kill(); server.kill(); };
process.on('exit', stop);

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try {
    target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find(t => t.type === 'page');
  } catch {}
}
if (!target) throw new Error('chrome did not start');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let nextId = 1;
const pending = new Map();
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
  if (msg.method === 'Runtime.exceptionThrown') console.error('[exception]', msg.params.exceptionDetails.exception?.description);
});
const send = (method, params = {}) => new Promise(resolve => {
  const id = nextId++;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
const waitFor = async (expr, what, ms = 120_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await evaluate(expr)) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`timeout waiting for ${what}`);
};

await send('Runtime.enable');
await send('Page.enable');
const t0 = Date.now();
await send('Page.navigate', { url: `http://127.0.0.1:${httpPort}/lab/index.html` });
await waitFor('!!window.jupyterapp?.serviceManager', 'app');
await evaluate(`(async () => { await jupyterapp.restored;
  window.__nb = await jupyterapp.commands.execute("docmanager:open", { path: ${JSON.stringify(notebook)}, kernel: { name: "qurio" } });
  await window.__nb.context.ready; })()`);
await waitFor('(() => { const k = __nb.sessionContext.session?.kernel; return k && k.status === "idle"; })()', 'kernel idle');
const tKernel = Date.now();
console.log(`kernel ready after ${((tKernel - t0) / 1000).toFixed(1)} s (page load included)`);
const info = await evaluate('__nb.sessionContext.session.kernel.info.then(i => i.banner)');
console.log(`banner: ${info}`);

const n = await evaluate('__nb.content.widgets.length');
for (let i = 0; i < n; i++) {
  if ((await evaluate(`__nb.content.widgets[${i}].model.type`)) !== 'code') continue;
  const t = Date.now();
  await evaluate(`(async () => { jupyterapp.shell.activateById(__nb.id); __nb.content.activeCellIndex = ${i};
    await jupyterapp.commands.execute("notebook:run-cell"); })()`);
  await waitFor(`(() => { const c = __nb.content.widgets[${i}]; return c.model.executionCount !== null && __nb.sessionContext.session.kernel.status === "idle"; })()`, `cell ${i}`);
  const ms = Date.now() - t;
  const out = await evaluate(`__nb.content.widgets[${i}].model.outputs.toJSON()`);
  const src = await evaluate(`__nb.content.widgets[${i}].model.sharedModel.source`);
  console.log(`\n=== cell ${i} (${ms} ms) ${src.split('\n')[0]}`);
  for (const o of out) {
    if (o.output_type === 'stream') console.log(`[${o.name}] ${String(o.text).trimEnd()}`);
    else if (o.output_type === 'error') console.log(`[error] ${o.ename}: ${o.evalue}\n${o.traceback.join('\n')}`);
    else console.log(`[${o.output_type}] ${Object.keys(o.data).join(', ')}: ${String(o.data['text/plain'] ?? '').slice(0, 200)}`);
  }
}
// rendered outputs: Vega charts become SVG/canvas, HTML and SVG are in the DOM
const rendered = await evaluate(`({
  vega: document.querySelectorAll('.jp-RenderedVegaCommon5, .vega-embed').length,
  svg: [...document.querySelectorAll('.jp-RenderedSVG, .jp-RenderedImage')].length,
  markdown: document.querySelectorAll('.jp-OutputArea .jp-RenderedMarkdown').length
})`);
console.log('\nrendered outputs:', JSON.stringify(rendered));
if (screenshot) {
  await evaluate(`__nb.content.activeCellIndex = 0; __nb.content.node.scrollTop = 0`);
  await sleep(500);
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(screenshot, Buffer.from(result.data, 'base64'));
  console.log(`screenshot: ${screenshot}`);
}
stop();
process.exit(0);
