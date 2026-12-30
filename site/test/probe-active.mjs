// Open the wrapper on an emulated phone, wait for the notebook, run all cells, report, screenshot.
// node run.mjs PORT out-prefix [introspect]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [port, out, introspect] = [process.argv[2], process.argv[3], process.argv[4] === 'introspect'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cdpPort = 9400 + Number(port) % 50;
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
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
const NB = process.env.NB ?? 'fem.ipynb';
await ev(`${F}.jupyterapp.commands.execute('docmanager:open',{path:${JSON.stringify(NB)},factory:'Notebook',kernel:{name:'qurio'}});1`);
await sleep(4000);
const state = (label) => ev(`(()=>{const a=${F}.jupyterapp, s=a.shell;const cw=s.currentWidget, aw=s.activeWidget;
  const nb=cw&&cw.content; const bar=${F}.document.querySelector('.jpm-cellbar');
  return ${JSON.stringify(label)}+': current='+(cw&&cw.title.label)+' active='+(aw?aw.title.label||aw.id:'none')+' activeCell='+(nb&&nb.activeCellIndex)+' mode='+(nb&&nb.mode)
   +' runEnabled='+a.commands.isEnabled('notebook:run-cell-and-select-next')+' cellbar='+(bar?(bar.offsetParent?'shown':'hidden'):'none')
   +' focus='+(${F}.document.activeElement?.className||'').toString().slice(0,40)+' nbFocused='+(nb&&nb.node.contains(${F}.document.activeElement))})()`);
console.log(await state('opened'));
// a real tap (as a person's finger gives the page focus): on the header's empty middle
for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 330, y: 24, button: 'left', clickCount: 1 });
await sleep(500);
console.log(await state('real tap on header'));
console.log('why', await ev(`(()=>{const a=${F}.jupyterapp;const d=${F}.document;const OPEN='.jpm-sheet-backdrop, .jpm-viewer, .lm-Menu, .jp-Dialog, .jp-Completer:not(.lm-mod-hidden), .qurio-type .qurio-goto';
  const w=a.shell.currentWidget;return JSON.stringify({left:a.shell.leftCollapsed,right:a.shell.rightCollapsed,hidden:w.isHidden,open:[...d.querySelectorAll(OPEN)].map(e=>e.className).slice(0,3),keep:${F}.__keep, why:${F}.__why, scriptLoaded: !!d.querySelector('script[src*=qurio-cells]')})})()`));
await shot('opened');
// tap the header title area, then a markdown cell, then an output
const clickSel = async (sel, label) => { const ok = await ev(`(()=>{const e=${F}.document.querySelector(${JSON.stringify(sel)});if(!e)return 'missing';const r=e.getBoundingClientRect();const o={bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+5,pointerId:1,pointerType:'touch'};for(const t of ['pointerdown','mousedown','pointerup','mouseup','click'])e.dispatchEvent(new (t.startsWith('pointer')?PointerEvent:MouseEvent)(t,o));return 'ok'})()`); await sleep(500); console.log(await state(label + ' ' + ok)); };
await clickSel('.jpm-header', 'tap header');
await clickSel('.jp-MarkdownCell .jp-RenderedMarkdown', 'tap markdown');
await clickSel('.jpm-nav button:nth-child(3)', 'open outline');
await clickSel('.jpm-nav [data-target="doc"]', 'back to doc');
await clickSel('.jpm-nav [data-target="more"]', 'open more');
await ev(`(()=>{${F}.document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return 1})()`); await sleep(400); console.log(await state('escape'));
await clickSel('.jp-OutputArea-output', 'tap an output');
const key = async (k, label) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: k === 'ArrowDown' ? 40 : k === 'ArrowUp' ? 38 : 13 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: k === 'ArrowDown' ? 40 : 38 }); await sleep(300); console.log(await state(label)); };
await key('ArrowDown', 'key down');
await key('ArrowDown', 'key down');
await clickSel('.jpm-nav [data-target="files"]', 'open files');
await clickSel('.jpm-nav [data-target="doc"]', 'back to doc');
await key('ArrowDown', 'key down');
await ev(`(()=>{const a=${F}.jupyterapp;a.commands.execute('notebook:enter-edit-mode');const nb=a.shell.currentWidget.content;nb.activeCell.editor.focus();return 1})()`);
await sleep(400);
await send('Input.insertText', { text: '-- typed ' });
await sleep(600);
console.log(await state('editing'), await ev(`${F}.jupyterapp.shell.currentWidget.content.activeCell.model.sharedModel.getSource().slice(0,30)`));
await shot('end');
process.exit(0);
