// Open a built GPU app (such as the double slit) on an emulated phone in headless Chrome with WebGPU (SwiftShader): prints the GPU status, run stats and $quriogpu.check(k), the GPU-vs-CPU difference after k steps.
// Build and serve it first:
//   node packages/qurio/bin/qurio.mjs build examples/double-slit/main.qr -o out/double-slit
//   (cd out/double-slit && python3 -m http.server 8790 --bind 127.0.0.1) &
//   node examples/test/probe-gpu.mjs 8790 out/shot [path, e.g. apps/double-slit/]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [port, out] = [process.argv[2], process.argv[3]];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cdpPort = 9400 + (Number(port) % 50);
const chrome = spawn(
  'google-chrome',
  [
    '--headless=new',
    '--no-sandbox',
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
    '--use-angle=swiftshader',
    '--use-webgpu-adapter=swiftshader',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`,
    'about:blank'
  ],
  { stdio: 'ignore' }
);
process.on('exit', () => chrome.kill());
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try {
    target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find(t => t.type === 'page');
  } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 1;
const pend = new Map();
const logs = [];
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data);
  if (m.id) {
    pend.get(m.id)?.(m);
    pend.delete(m.id);
  }
  if (m.method === 'Runtime.exceptionThrown')
    logs.push(
      'EXC ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split('\n')[0]
    );
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type))
    logs.push(
      m.params.type +
        ' ' +
        m.params.args
          .map(a => a.value ?? a.description ?? '')
          .join(' ')
          .slice(0, 200)
    );
  if (m.method === 'Log.entryAdded' && /Content Security|CSP|Refused/.test(m.params.entry.text))
    logs.push('CSP ' + m.params.entry.text.slice(0, 220));
});
const send = (method, params = {}) =>
  new Promise(r => {
    const i = id++;
    pend.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const ev = async e => {
  const r = (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result;
  if (r?.exceptionDetails)
    console.log('EVAL ERR', (r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 300));
  return r?.result?.value;
};
await send('Runtime.enable');
await send('Page.enable');
await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: `http://127.0.0.1:${port}/${process.argv[4] ?? ''}` });
const shot = async name => {
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${out}-${name}.png`, Buffer.from(result.data, 'base64'));
};
await sleep(12000);
console.log('status', await ev(`new Promise(r=>$quriogpu.device().then(d=>r(d?'GPU '+$quriogpu.info:'none')))`));
console.log('stats', JSON.stringify(await ev(`$quriogpu.stats`)));
console.log('check 8', JSON.stringify(await ev(`$quriogpu.check(8)`)));
console.log('check 400', JSON.stringify(await ev(`$quriogpu.check(400)`)));
console.log('text', await ev(`document.body.innerText.slice(0,300)`));
await shot('ds');
console.log(logs.join('\n'));
process.exit(0);
