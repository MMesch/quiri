// The page of an app built with `quiri build`: compiles the program (main.qi and the files it imports) in
// the browser, then draws its `main` (a ui.app) with React. Charts are drawn by vega-embed.
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import vegaEmbed from 'vega-embed';
import { Session } from './session.js';
import { mountApp } from './ui-render.js';
import { stackOf } from './errors.js';

async function start(): Promise<void> {
  const node = document.getElementById('app')!;
  const cfg = (window as any).QUIRI ?? {};
  const mainFile: string = cfg.main ?? 'main.qi';
  const fail = (title: string, text: string) => {
    node.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'quiri-fail';
    const h = document.createElement('h1');
    h.textContent = title;
    const pre = document.createElement('pre');
    pre.textContent = text;
    box.append(h, pre);
    node.appendChild(box);
  };
  try {
    const fetchText = async (path: string) => {
      const r = await fetch(path);
      if (!r.ok) throw new Error(`${path}: ${r.status} ${r.statusText}`);
      return r.text();
    };
    const realm = {
      fn: (ps: string[], body: string) => new Function(...ps, body) as any,
      import: (url: string) => import(/* @vite-ignore */ url)
    };
    const session = new Session(realm as any, {}, fetchText, {
      readBytes: async path => {
        const r = await fetch(path);
        if (!r.ok) throw new Error(`${path}: ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      },
      chartWidth: () => 600
    });
    await session.init();
    // quiri build --sourcemap: the browser's debugger shows main.qi (sourcemap.ts)
    if (cfg.sourceMaps) {
      session.sourceMaps = true;
      session.sourceName = mainFile;
    }
    const code = await fetchText(mainFile);
    // the whole program is here: unless it takes derivatives or samples, compile its numbers as plain JS (codegen.ts, spec)
    if (!cfg.general) await session.wholeProgram(code);
    const logs: string[] = [];
    const r = await session.execute(code, {
      log: (t: string) => {
        logs.push(t);
        console.log(t.trimEnd());
      },
      display: () => {}
    } as any);
    if (r.status === 'error') {
      fail(`${mainFile} has an error`, r.traceback.join('\n'));
      return;
    }
    const app = (session as any).env.main;
    if (!app || !app.$app) {
      fail(
        'Nothing to show',
        `${mainFile} has no 'main' made by ui.app.\nAdd:  main := ui.app { init = …, update = …, view = … }`
      );
      return;
    }
    node.innerHTML = '';
    const host = document.createElement('div');
    host.className = 'quiri-host';
    node.appendChild(host);
    mountApp(
      host,
      app,
      {
        React,
        createRoot,
        drawChart: async (el, spec: any) => {
          const res = await vegaEmbed(el, spec, { actions: false, renderer: 'svg' });
          return { finalize: () => res.finalize() };
        }
      },
      { className: 'qa-auto qa-full' }
    );
  } catch (e) {
    fail('The app could not start', stackOf(e));
  }
}

void start();
