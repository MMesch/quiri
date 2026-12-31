// The parts of a quiri kernel's replies that do not depend on where it runs: shared by the JupyterLite
// kernel (kernel.ts, in the browser) and the kernel for Jupyter servers (server.ts, in Node).
import { LanguageService, offsetAt, positionAt, wordAt, type JsonRpc } from 'quiri/lib/lsp.js';
import type { ExecuteResult, Session } from 'quiri/lib/session.js';
import { cellFacts } from 'quiri/lib/names.js';
import { messageOf } from 'quiri/lib/errors.js';

export const VERSION = '0.1.0';

export const KERNEL_INFO = {
  language_info: {
    name: 'quiri',
    version: VERSION,
    mimetype: 'text/x-quiri',
    file_extension: '.quiri',
    codemirror_mode: 'quiri'
  },
  protocol_version: '5.3',
  // the Jupyter Debug Protocol (debug.ts): both the old flag and JEP 92's list; values beside lines also
  // without a debug session (a request jupyterlab-mobile's debugger may send whenever a kernel says so)
  debugger: true,
  supported_features: ['debugger'],
  inline_values: true,
  banner: `quiri ${VERSION}: a typed functional language with row-typed records and effects, compiled to JavaScript. %help for help.`,
  help_links: [] as { text: string; url: string }[]
};

/** The run plan the notebook front end can act on (jupyterlab-mobile's RUN_PLAN.md), or none. */
export function planOf(result: ExecuteResult, cellId?: string): Record<string, unknown> | undefined {
  if (result.plan) return { type: 'plan', from: cellId, kind: 'prerequisites', run: result.rerun ?? [], stale: [] };
  if (result.rerun?.length || result.stale?.length)
    return { type: 'plan', from: cellId, kind: 'dependents', run: result.rerun ?? [], stale: result.stale ?? [] };
  return undefined;
}

// ---- jupyterlab-reactive's cell graph protocol (its PROTOCOL.md): the notebook opens a comm with this target,
// sends its cells, and plans runs itself from the facts the kernel reports about each cell.
export const REACTIVE_TARGET = 'jupyterlab_reactive';
const REACTIVE_VERSION = 1;

export class Reactive {
  private analysed = new Map<string, string>();
  constructor(private session: Session) {}

  /** the comm opened (its data): hello and the facts of every cell, or unsupported */
  open(data: unknown): Record<string, unknown>[] {
    const d = (data ?? {}) as { version?: number; cells?: unknown };
    if (typeof d.version === 'number' && d.version < REACTIVE_VERSION)
      return [{ type: 'unsupported', versions: [REACTIVE_VERSION] }];
    this.session.selfPlanning = false;
    this.analysed.clear();
    const hello = {
      type: 'hello',
      version: REACTIVE_VERSION,
      language: 'quiri',
      supplies: 'facts',
      names: 'page',
      analyses: 'source',
      effects: true,
      handles: false,
      markdown: false,
      reports: true,
      mode: 'run'
    };
    // no cells (the kernel opening the comm itself, before the page has sent any): the page's order stays as it is
    return [hello, ...(Array.isArray(d.cells) && d.cells.length ? this.cells(d.cells) : [])];
  }

  /** the notebook's cells (after an edit): the facts of those whose source is new */
  cells(cells: unknown): Record<string, unknown>[] {
    if (!Array.isArray(cells)) return [];
    const code = cells
      .filter(c => c && (c as { kind?: string }).kind !== 'markdown')
      .map(
        c => [String((c as { id: unknown }).id), String((c as { source?: unknown }).source ?? '')] as [string, string]
      );
    this.session.setCells(code); // page order: each cell sees the definitions above it
    const fresh = code.filter(([id, src]) => this.analysed.get(id) !== src);
    for (const [id, src] of fresh) this.analysed.set(id, src);
    const ids = new Set(code.map(([id]) => id));
    for (const id of [...this.analysed.keys()]) if (!ids.has(id)) this.analysed.delete(id);
    return fresh.length ? [{ type: 'facts', cells: fresh.map(([id, src]) => ({ id, ...cellFacts(src) })) }] : [];
  }

  /** after a cell ran: which of its names changed value */
  report(result: ExecuteResult, cellId?: string): Record<string, unknown> | undefined {
    return cellId && result.changed ? { type: 'report', cell: cellId, changed: result.changed } : undefined;
  }
}

export interface CompleteReply {
  matches: string[];
  cursor_start: number;
  cursor_end: number;
  metadata: Record<string, unknown>;
  status: 'ok';
}

export function completeReply(lsp: LanguageService, code: string, cursor: number): CompleteReply {
  const empty: CompleteReply = { matches: [], cursor_start: cursor, cursor_end: cursor, metadata: {}, status: 'ok' };
  const list = lsp.completion(code, positionAt(code, cursor));
  if (!list.items.length) return empty;
  const start = offsetAt(code, list.items[0].textEdit!.range.start);
  // the kind of each name for the completer; its type and a line about it go in the inspector (below)
  const types = list.items.map(i => ({
    start,
    end: cursor,
    text: i.label,
    type: i.detail && / -> /.test(i.detail) ? 'function' : 'value',
    signature: i.detail ?? ''
  }));
  return {
    ...empty,
    matches: list.items.map(i => i.label),
    cursor_start: start,
    metadata: { _jupyter_types_experimental: types }
  };
}

export interface InspectReply {
  status: 'ok';
  found: boolean;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
}

/** cursor -1: the code is a JSON-RPC message for the language service (the editor's channel, lsp-client.ts);
 * otherwise hover and go to definition at the cursor (Shift+Tab, the inspector). */
export async function inspectReply(lsp: LanguageService, code: string, cursor: number): Promise<InspectReply> {
  const none: InspectReply = { status: 'ok', found: false, data: {}, metadata: {} };
  if (cursor < 0) {
    let msg: JsonRpc | undefined;
    try {
      msg = JSON.parse(code);
    } catch {
      /* not a message */
    }
    if (!msg?.method) return none;
    let reply: Record<string, unknown>;
    try {
      reply = { jsonrpc: '2.0', id: msg.id ?? null, result: (await lsp.handle(msg)) ?? null };
    } catch (e) {
      reply = { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: messageOf(e) } };
    }
    return { status: 'ok', found: true, data: { 'application/vnd.quiri.lsp+json': reply }, metadata: {} };
  }
  const pos = positionAt(code, cursor);
  const hover = lsp.hover(code, pos);
  if (!hover) return none;
  const def = lsp.definition(code, pos);
  const name = wordAt(code, cursor);
  return {
    status: 'ok',
    found: true,
    data: {
      'text/plain': hover.contents.value,
      ...(def
        ? { 'application/vnd.quiri.definition+json': { cellId: def.uri.slice(5), name, line: def.range.start.line } }
        : {})
    },
    metadata: {}
  };
}
