// Open the wrapper on an emulated phone, wait for the notebook, run all cells, report, screenshot.
// node run.mjs PORT out-prefix [introspect]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [port, out, introspect] = [process.argv[2], process.argv[3], process.argv[4] === 'introspect'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cdpPort = 9400 + Number(port) % 50;
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', ...(process.env.GPU ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find(t => t.type === 'page'); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 1; const pend = new Map(); const logs = [];
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id) { pend.get(m.id)?.(m); pend.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split('\n')[0]);
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ' ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 200));
  if (m.method === 'Log.entryAdded' && /Content Security|CSP|Refused/.test(m.params.entry.text)) logs.push('CSP ' + m.params.entry.text.slice(0, 220));
});
const send = (method, params = {}) => new Promise(r => { const i = id++; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => { const r = (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result; if (r?.exceptionDetails) console.log('EVAL ERR', (r.exceptionDetails.exception?.description||r.exceptionDetails.text).slice(0,300)); return r?.result?.value; };
await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
const t0 = Date.now();
if(process.env.DESKTOP){await send('Page.navigate',{url:process.env.URL});await sleep(1500);await ev(`localStorage.setItem('jupyterlab-mobile:override','desktop')`);}
await send('Page.navigate', { url: process.env.URL || `http://127.0.0.1:${port}/` });
const shot = async name => { const { result } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${out}-${name}.png`, Buffer.from(result.data, 'base64')); };
const F = process.env.URL ? 'window' : 'document.querySelector("iframe").contentWindow';
for (let i = 0; i < 100; i++) { await sleep(200); if (await ev(`!!${F}.document.querySelector('.jp-Notebook .jp-Cell')`)) break; }
await sleep(3000);
await sleep(1500);
// open the notebook and watch: cells in the page, cells run, kernel state, long tasks
await ev(`(()=>{const w=${F};w.__long=[];try{new w.PerformanceObserver(l=>{for(const e of l.getEntries())w.__long.push([Math.round(e.startTime),Math.round(e.duration)])}).observe({entryTypes:['longtask']})}catch(e){};return 1})()`);
await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 500 }); await send('Profiler.start');
const tOpen = Date.now();
await ev(`${F}.jupyterapp.commands.execute('docmanager:open',{path:${JSON.stringify(process.env.NB)},factory:'Notebook',kernel:{name:'qurio'}});1`);
const W = `[...${F}.jupyterapp.shell.widgets('main')].find(w=>w.context&&w.context.path===${JSON.stringify(process.env.NB)})`;
let last = '';
for (let i = 0; i < Number(process.env.SECS ?? 40) * 4; i++) {
  await sleep(250);
  const s = await ev(`(()=>{const w=${W};if(!w)return 'no widget';const n=w.content;const d=n.node;const cells=d.querySelectorAll('.jp-Cell').length;const model=n.model?n.model.cells.length:0;
    const prompts=[...d.querySelectorAll('.jp-InputPrompt')].map(p=>p.textContent.trim());const ran=prompts.filter(p=>/\\[\\d+\\]/.test(p)).length;const busy=prompts.filter(p=>p.includes('*')).length;
    const k=w.sessionContext.session?.kernel?.status;return cells+'/'+model+' cells, ran '+ran+', busy '+busy+', kernel '+k+', windowing '+n.notebookConfig?.windowingMode})()`);
  if (s !== last) { console.log(((Date.now() - tOpen) / 1000).toFixed(2).padStart(6), s); last = s; }
}
const prof = (await send('Profiler.stop')).result.profile; writeFileSync(join(tmpdir(), 'qurio-load.cpuprofile'), JSON.stringify(prof));
if (process.env.RUNALL) { if (process.env.QUICK) { await ev(`(()=>{const w=${W};${F}.jupyterapp.shell.activateById(w.id);${F}.jupyterapp.commands.execute('notebook:run-all-cells');return 1})()`); } else {
  await ev(`(()=>{const w=${W};${F}.jupyterapp.shell.activateById(w.id);${F}.jupyterapp.commands.execute('notebook:run-all-cells');return 1})()`);
  const t1 = Date.now(); let lastBusy = 0;
  for (let i = 0; i < 600; i++) { await sleep(250);
    const st = await ev(`(()=>{const w=${W};return w.sessionContext.session.kernel.status+' '+w.content.node.querySelectorAll('.jp-OutputArea-child').length})()`);
    if (!st.startsWith('idle')) lastBusy = Date.now();
    else if (lastBusy && Date.now() - lastBusy > 3000) { console.log('run all done in', ((lastBusy - t1) / 1000).toFixed(1), 's; outputs', st); break; } }
}}
if (process.env.FIND) { await sleep(Number(process.env.FINDWAIT ?? 15000)); console.log('found:', await ev(`(()=>{try{const t=${F}.document.body.outerHTML;const i=t.indexOf(${JSON.stringify(process.env.FIND)});return i<0?'none':t.slice(Math.max(0,i-200),i+120)}catch(e){return 'ERR '+e}})()`)); }
const lt = await ev(`JSON.stringify(${F}.__long.filter(x=>x[1]>200))`);
console.log('long tasks >200ms', lt);
process.exit(0);
