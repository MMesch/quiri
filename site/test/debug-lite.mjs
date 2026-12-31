// The debugger in JupyterLite: debug requests through JupyterLab's kernel connection to quiri's in-browser
// kernel (which catches them; JupyterLite's base kernel drops them). Serve a site with quiri's kernel and a
// notebook quiri.ipynb (site/test/build-test-site.sh makes one), then:
//   node site/test/debug-lite.mjs PORT
import assert from 'node:assert/strict';
import { browser, sleep } from './cdp.mjs';

const port = process.argv[2];
const b = await browser({ port: 9370 });
await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/lab/index.html` });
// on JupyterLite 0.10 the app object exists before its commands are registered
for (let i = 0; i < 120 && !(await b.eval("!!window.jupyterapp?.commands.hasCommand('docmanager:open')")); i++)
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
const result = await b.eval(`(async () => {
  const p = [...window.jupyterapp.shell.widgets('main')].find(w => w.context?.path === 'quiri.ipynb');
  const k = p.sessionContext.session.kernel;
  const info = await k.info;
  const events = [];
  k.iopubMessage.connect((_, m) => { if (m.header.msg_type === 'debug_event') events.push(m.content.event + (m.content.body?.reason ? ':' + m.content.body.reason : '')); });
  let seq = 0;
  const dap = async (command, args = {}) => (await k.requestDebug({ type: 'request', seq: ++seq, command, arguments: args }).done).content;
  const out = { features: info.supported_features, debugger: info.debugger };
  out.init = (await dap('initialize', { clientID: 't', adapterID: 'quiri' })).body.supportsInlineValues;
  out.attach = (await dap('attach')).success;
  const code = 'da := 2\\ndb := da * 10\\ndc := db + 1';
  const path = (await dap('dumpCell', { code })).body.sourcePath;
  out.bp = (await dap('setBreakpoints', { source: { path }, breakpoints: [{ line: 2 }] })).body.breakpoints[0].verified;
  await dap('configurationDone');
  await k.requestExecute({ code, store_history: true }, false, { cellId: 'dbg1' }).done;
  await new Promise(r => setTimeout(r, 1000));
  out.afterRun = [...events];
  out.line = (await dap('stackTrace', { threadId: 1 })).body.stackFrames[0].line;
  out.vars = (await dap('variables', { variablesReference: 1 })).body.variables.map(v => v.name + '=' + v.value);
  await dap('next', { threadId: 1 });
  out.vars2 = (await dap('variables', { variablesReference: 1 })).body.variables.map(v => v.name + '=' + v.value);
  await dap('continue', { threadId: 1 });
  out.inline = (await dap('inlineValues', { cellId: 'dbg1' })).body.values.map(v => v.line + ':' + v.text);
  out.events = events;
  out.disconnect = (await dap('disconnect')).success;
  return out;
})()`);
console.log(JSON.stringify(result, null, 1));
assert.ok(result.features.includes('debugger'));
assert.deepEqual(result.afterRun, ['initialized', 'stopped:breakpoint']);
assert.equal(result.line, 2);
assert.deepEqual(result.vars, ['da=2']);
assert.deepEqual(result.vars2, ['da=2', 'db=20']);
assert.deepEqual(result.inline, ['1:2', '2:20', '3:21']); // the value alone: the line itself starts with the name
assert.deepEqual(result.events, ['initialized', 'stopped:breakpoint', 'continued', 'stopped:step', 'continued']);
console.log('ok debugger in JupyterLite');
b.close();
