// The kernel's core, the same wherever the session runs: in the Jupyter server's Node process (server.ts), in a
// Web Worker beside JupyterLite (jupyterlite's worker.ts), or in JupyterLite's own page. It takes requests and
// answers with messages; the host only gives it a session and carries the messages. No Node and no DOM here.
//
// Requests: {"id": 1, "type": "execute" | "complete" | "inspect" | "cells" | ..., ...}
// Answers:  {"id": 1, "type": "stream" | "display" | "plan" | "reactive" | "debug", ...} while it runs, then
//           {"id": 1, "type": "reply", ...}
import type { ExecuteResult, Output, Session } from 'quiri/lib/session.js';
import type { LanguageService } from 'quiri/lib/lsp.js';
import { messageOf, stackOf } from 'quiri/lib/errors.js';
import { completeReply, inspectReply, planOf, Reactive } from './replies.js';
import { Debugger, type DapRequest } from './debug.js';

/** A request from the host. */
export interface CoreRequest {
  id: number;
  type:
    | 'execute'
    | 'complete'
    | 'inspect'
    | 'cells'
    | 'ping'
    | 'reactive-open'
    | 'reactive-cells'
    | 'reactive-close'
    | 'debug'
    | 'interrupt';
  code?: string;
  cursor?: number;
  cellId?: string;
  deleted?: string[];
  storeHistory?: boolean;
  count?: number;
  cells?: { id: unknown; source?: unknown }[];
  data?: unknown;
}

export type CoreMessage = { id: number; type: string } & Record<string, unknown>;

export interface CoreOptions {
  /** the output of the running cell, for console output of JavaScript libraries (null between runs) */
  setActive?: (out: Output | null) => void;
  /** what a display becomes before it is sent (the server shows a note in place of apps) */
  display?: (data: Record<string, unknown>) => Record<string, unknown>;
  /** called before each run with the request (the worker reads the page's chart width from it) */
  beforeRun?: (msg: CoreRequest) => void;
}

export interface Core {
  handle(msg: CoreRequest, send: (m: CoreMessage) => void): Promise<void>;
  readonly session: Session;
}

export function kernelCore(session: Session, lsp: LanguageService, ready: Promise<void>, opts: CoreOptions = {}): Core {
  let debuggerState: Debugger | null = null;
  const dbg = () => (debuggerState ??= new Debugger(session));
  /** jupyterlab-reactive's comm, when the notebook opened one (the host owns the comm) */
  let reactive: Reactive | null = null;

  async function execute(msg: CoreRequest, send: (m: CoreMessage) => void): Promise<void> {
    const id = msg.id;
    const out: Output = {
      log: (text, name) => send({ id, type: 'stream', name, text }),
      display: data => {
        const d = data as Record<string, unknown>;
        send({ id, type: 'display', data: opts.display ? opts.display(d) : d });
      }
    };
    let result: ExecuteResult;
    opts.setActive?.(out);
    try {
      await ready;
      opts.beforeRun?.(msg);
      const run = msg.storeHistory !== false && msg.cellId ? String(msg.cellId) : undefined;
      const info = run ? { cellId: run, deleted: msg.deleted, count: msg.count } : {};
      if (run) dbg().beforeRun(run, String(msg.code ?? '')); // record the run while the debugger has breakpoints
      result = await session.execute(String(msg.code ?? ''), out, info);
      // the debugger: a run with breakpoints stops at the first one (a replay; debug.ts)
      if (run)
        for (const e of dbg().afterRun(run, String(msg.code ?? ''), Number(msg.count ?? 0), result.status === 'ok'))
          send({ id, type: 'debug', data: e });
      if (reactive) {
        // jupyterlab-reactive plans the runs: only the report of what changed
        const report = reactive.report(result, msg.cellId);
        if (report) send({ id, type: 'reactive', data: report });
      } else {
        // the run-plan protocol (jupyterlab-mobile's RUN_PLAN.md): cells above to run first, or cells below to
        // run again or mark out of date; then what Run on each cell would also run
        const plan = planOf(result, msg.cellId);
        if (plan) send({ id, type: 'plan', data: plan });
        const cells = session.preview();
        if (cells) send({ id, type: 'plan', data: { type: 'preview', cells, labels: session.labels() } });
      }
    } catch (e) {
      result = { status: 'error', ename: 'KernelError', evalue: messageOf(e), traceback: [stackOf(e)] };
    } finally {
      opts.setActive?.(null);
    }
    send({ id, type: 'reply', ...result });
  }

  async function handle(msg: CoreRequest, send: (m: CoreMessage) => void): Promise<void> {
    const id = Number(msg.id);
    try {
      switch (msg.type) {
        case 'execute':
          return await execute({ ...msg, id }, send);
        case 'complete':
          await ready;
          return send({ id, type: 'reply', ...completeReply(lsp, String(msg.code), Number(msg.cursor)) });
        case 'inspect':
          await ready;
          return send({ id, type: 'reply', ...(await inspectReply(lsp, String(msg.code), Number(msg.cursor))) });
        case 'cells': {
          await ready;
          session.setCells((msg.cells ?? []).map(c => [String(c.id), String(c.source ?? '')] as [string, string]));
          const cells = session.preview();
          return send({
            id,
            type: 'reply',
            preview: cells ? { type: 'preview', cells, labels: session.labels() } : null
          });
        }
        case 'interrupt':
          // Stop: answered at once (it comes while a run is going); the run stops before its next item
          session.interrupt();
          return send({ id, type: 'reply', status: 'ok' });
        case 'ping':
          await ready;
          return send({ id, type: 'reply', status: 'ok' });
        case 'reactive-open':
          await ready;
          reactive = new Reactive(session);
          return send({ id, type: 'reply', messages: reactive.open(msg.data) });
        case 'reactive-cells':
          await ready;
          return send({ id, type: 'reply', messages: reactive ? reactive.cells(msg.cells) : [] });
        case 'debug': {
          await ready;
          const { reply, events } = await dbg().request(msg.data as DapRequest);
          return send({ id, type: 'reply', reply, events });
        }
        case 'reactive-close':
          reactive = null;
          session.selfPlanning = true;
          return send({ id, type: 'reply', status: 'ok' });
        default:
          return send({
            id,
            type: 'reply',
            status: 'error',
            ename: 'ProtocolError',
            evalue: `unknown request ${msg.type}`,
            traceback: []
          });
      }
    } catch (e) {
      send({ id, type: 'reply', status: 'error', ename: 'KernelError', evalue: messageOf(e), traceback: [stackOf(e)] });
    }
  }

  return { handle, session };
}
