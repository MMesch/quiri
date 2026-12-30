// A small Chrome DevTools Protocol client for end-to-end tests: headless Chrome, a page, evaluate.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function browser({ port = 9333, width = 1280, height = 900, mobile = false } = {}) {
  const chrome = spawn(
    process.env.CHROME ?? 'google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`,
      `--window-size=${width},${height}`,
      'about:blank'
    ],
    { stdio: 'ignore' }
  );
  let ws;
  for (let i = 0; i < 50 && !ws; i++) {
    await sleep(200);
    try {
      const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const p = t.find(x => x.type === 'page');
      if (p) ws = new WebSocket(p.webSocketDebuggerUrl);
    } catch {
      /* not yet */
    }
  }
  await new Promise(r => (ws.onopen = r));
  let id = 0;
  const wait = new Map();
  const logs = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (wait.has(d.id)) {
      wait.get(d.id)(d);
      wait.delete(d.id);
    } else if (d.method === 'Runtime.exceptionThrown') logs.push(d.params.exceptionDetails?.exception?.description);
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error')
      logs.push(d.params.args.map(a => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) =>
    new Promise(r => {
      wait.set(++id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  await send('Runtime.enable');
  if (mobile) await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
  return {
    send,
    logs,
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'error');
      return r.result?.result?.value;
    },
    async screenshot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    },
    close() {
      ws.close();
      chrome.kill();
    }
  };
}
