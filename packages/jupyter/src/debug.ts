// The Jupyter Debug Protocol for quiri (the Debug Adapter Protocol in debug_request / debug_reply, events in
// debug_event), shared by the JupyterLite kernel and the server kernel. Each kernel passes a request's content
// to request() and sends back the reply and the events; after each run it calls afterRun().
//
// quiri code is pure, so a stop does not need to freeze a running cell: a cell with breakpoints runs to the end
// as always, and then the debugger stops at the first item (a definition or an expression) that holds a
// breakpoint, as a replay. Stepping goes from item to item; the variables are the names defined so far. The
// call stack is the cell: stepping into functions is not offered. Values beside lines (`inlineValues`, a
// custom request; see jupyterlab-mobile's DEBUGGER.md) come from the values the session records on each run.
import type { Session } from 'quiri/lib/session.js';
import type { LineValue } from 'quiri/lib/lsp.js';
import { itemSpans } from 'quiri/lib/assist.js';

/** A DAP request, as it comes in a debug_request's content. */
export interface DapRequest {
  type?: 'request';
  seq: number;
  command: string;
  arguments?: Record<string, unknown>;
}
type Json = Record<string, unknown>;

/** How cells map to paths: the same scheme as ipykernel (dumpCell gives prefix + murmur2(code, seed) + suffix). */
const HASH_SEED = 3339675911;
const PREFIX = '/quiri/cells/';
const SUFFIX = '.qi';
const THREAD = 1;
const CELL_SCOPE = 1;
const NOTEBOOK_SCOPE = 2;

const CAPABILITIES = {
  supportsConfigurationDoneRequest: true,
  supportsEvaluateForHovers: false,
  supportsStepBack: false,
  supportsSetVariable: false,
  supportsRestartFrame: false,
  supportsTerminateRequest: false,
  supportsDelayedStackTraceLoading: false,
  supportsVariablePaging: true,
  exceptionBreakpointFilters: [],
  // jupyterlab-mobile's custom request: a value beside each line, after a run and at stops
  supportsInlineValues: true,
  inlineValuesOptions: { afterRun: true, atStop: true },
  // jupyterlab-mobile's capability: the steps this kernel really has. A stop is a replay that moves item by
  // item, so Into would be Next and Out would be Continue: show Next (and Continue) only
  supportedSteps: ['next']
};

interface Stop {
  cellId: string;
  code: string;
  path: string;
  /** the items' lines and names, and where the replay is */
  items: { line: number; endLine: number; defines: string[] }[];
  index: number;
}

export class Debugger {
  private started = false;
  private seq = 0;
  /** breakpoints by source path, and the code of each path (from dumpCell and runs) */
  private breakpoints = new Map<string, number[]>();
  private codeOf = new Map<string, string>();
  /** the cell each path last ran in, and its execution count */
  private cellOf = new Map<string, string>();
  private counts = new Map<string, number>();
  private stop: Stop | null = null;
  /** JupyterLab's variable tree shows a value only for Python type names (int, float, str, bool) */
  private pythonTypes = false;

  constructor(private session: Session) {}

  /** Answer one request: the reply content and the events to send (on IOPub, as debug_event). */
  async request(req: DapRequest): Promise<{ reply: Json; events: Json[] }> {
    const events: Json[] = [];
    const ok = (body: Json = {}) => ({
      type: 'response',
      request_seq: req.seq,
      success: true,
      command: req.command,
      body
    });
    const fail = (message: string) => ({
      type: 'response',
      request_seq: req.seq,
      success: false,
      command: req.command,
      message,
      body: {}
    });
    const a = req.arguments ?? {};
    try {
      switch (req.command) {
        case 'initialize':
          this.pythonTypes = a.clientID === 'jupyterlab';
          return { reply: ok(CAPABILITIES), events };
        case 'attach':
        case 'launch':
          this.started = true;
          events.push(this.event('initialized'));
          return { reply: ok(), events };
        case 'configurationDone':
        case 'setExceptionBreakpoints':
          return { reply: ok(), events };
        case 'debugInfo':
          return {
            reply: ok({
              isStarted: this.started,
              hashMethod: 'Murmur2',
              hashSeed: HASH_SEED,
              tmpFilePrefix: PREFIX,
              tmpFileSuffix: SUFFIX,
              breakpoints: [...this.breakpoints].map(([source, lines]) => ({
                source,
                breakpoints: lines.map(line => ({ line }))
              })),
              stoppedThreads: this.stop ? [THREAD] : [],
              richRendering: false,
              exceptionPaths: [],
              ...CAPABILITIES
            }),
            events
          };
        case 'dumpCell': {
          const code = String(a.code ?? '');
          const path = pathOf(code);
          this.codeOf.set(path, code);
          return { reply: ok({ sourcePath: path }), events };
        }
        case 'setBreakpoints': {
          const path = String((a.source as Json | undefined)?.path ?? '');
          const lines = ((a.breakpoints as { line: number }[] | undefined) ?? []).map(b => b.line);
          if (lines.length) this.breakpoints.set(path, lines);
          else this.breakpoints.delete(path);
          const spans = itemSpans(this.codeOf.get(path) ?? '');
          return {
            reply: ok({
              breakpoints: lines.map(line => {
                const it = spans.find(s => line >= s.line && line <= s.endLine);
                // a breakpoint stops at the item that holds its line
                return { verified: !!it || !spans.length, line: it?.line ?? line, source: { path } };
              })
            }),
            events
          };
        }
        case 'source': {
          const path = String((a.source as Json | undefined)?.path ?? '');
          const code = this.codeOf.get(path);
          return code === undefined
            ? { reply: fail('unknown source'), events }
            : { reply: ok({ content: code }), events };
        }
        case 'threads':
          return { reply: ok({ threads: [{ id: THREAD, name: 'cell' }] }), events };
        case 'stackTrace': {
          const s = this.stop;
          if (!s) return { reply: ok({ stackFrames: [], totalFrames: 0 }), events };
          const it = s.items[s.index];
          const frame = {
            id: 1,
            name: `item ${s.index + 1} of ${s.items.length}`,
            line: it.line,
            column: 1,
            endLine: it.endLine,
            source: { path: s.path, name: 'cell' }
          };
          return { reply: ok({ stackFrames: [frame], totalFrames: 1 }), events };
        }
        case 'scopes':
          return {
            reply: ok({
              scopes: [
                { name: 'Cell', variablesReference: CELL_SCOPE, expensive: false },
                { name: 'Notebook', variablesReference: NOTEBOOK_SCOPE, expensive: false }
              ]
            }),
            events
          };
        case 'variables': {
          const ref = Number(a.variablesReference);
          const all =
            ref === CELL_SCOPE ? this.cellVariables() : ref === NOTEBOOK_SCOPE ? this.notebookVariables() : [];
          const start = Number(a.start ?? 0),
            count = Number(a.count ?? all.length);
          return { reply: ok({ variables: all.slice(start, start + (count || all.length)) }), events };
        }
        case 'inspectVariables':
          // JupyterLab's variables panel, also when not stopped: every name the notebook defined
          return { reply: ok({ variables: this.notebookVariables() }), events };
        case 'next':
        case 'stepIn':
          events.push(...this.move(this.stop ? this.stop.index + 1 : -1, 'step'));
          return { reply: ok(), events };
        case 'stepOut':
        case 'continue': {
          const s = this.stop;
          const next = s ? s.items.findIndex((it, i) => i > s.index && this.hits(s, i)) : -1;
          events.push(...this.move(next, 'breakpoint'));
          return { reply: ok({ allThreadsContinued: true }), events };
        }
        case 'pause':
          return { reply: fail('quiri cells run to the end; set a breakpoint to stop in one'), events };
        case 'inlineValues':
          return { reply: ok(this.inlineValues(a)), events };
        case 'evaluate':
          return { reply: fail('not available: the values are in Variables and beside the lines'), events };
        case 'modules':
          return { reply: ok({ modules: [], totalModules: 0 }), events };
        case 'disconnect':
        case 'terminate':
          this.started = false;
          this.breakpoints.clear();
          if (this.stop) events.push(this.event('continued', { threadId: THREAD, allThreadsContinued: true }));
          this.stop = null;
          return { reply: ok(), events };
        default:
          return { reply: fail(`unknown command: ${req.command}`), events };
      }
    } catch (e) {
      return { reply: fail(e instanceof Error ? e.message : String(e)), events };
    }
  }

  /** After a cell ran (it ran to the end): remember it, and stop at its first breakpoint. The events to send. */
  afterRun(cellId: string | undefined, code: string, count: number, ok: boolean): Json[] {
    const path = pathOf(code);
    this.codeOf.set(path, code);
    if (cellId) {
      this.cellOf.set(path, cellId);
      this.counts.set(cellId, count);
    }
    const events: Json[] = [];
    if (this.stop) events.push(this.event('continued', { threadId: THREAD, allThreadsContinued: true }));
    this.stop = null;
    if (!this.started || !ok || !cellId || !this.breakpoints.get(path)?.length) return events;
    const items = itemSpans(code);
    const s: Stop = { cellId, code, path, items, index: 0 };
    const first = items.findIndex((_, i) => this.hits(s, i));
    if (first < 0) return events;
    s.index = first;
    this.stop = s;
    events.push(this.event('stopped', { reason: 'breakpoint', threadId: THREAD, allThreadsStopped: true }));
    return events;
  }

  /** a stopped replay: is there a breakpoint in item i? */
  private hits(s: Stop, i: number): boolean {
    const it = s.items[i];
    return (this.breakpoints.get(s.path) ?? []).some(l => l >= it.line && l <= it.endLine);
  }

  /** go to item i of the replay (or, past the end or at -1, finish it) */
  private move(i: number, reason: string): Json[] {
    const s = this.stop;
    if (!s) return [];
    const events = [this.event('continued', { threadId: THREAD, allThreadsContinued: true })];
    if (i < 0 || i >= s.items.length) {
      this.stop = null;
      return events;
    }
    s.index = i;
    events.push(this.event('stopped', { reason, threadId: THREAD, allThreadsStopped: true }));
    return events;
  }

  /** the names the stopped cell defined before the current item */
  private cellVariables(): Json[] {
    const s = this.stop;
    if (!s) return [];
    const names = s.items.slice(0, s.index).flatMap(it => it.defines);
    return this.describe(s.cellId, names);
  }

  /** every name the notebook's cells defined, as of their runs */
  private notebookVariables(): Json[] {
    const cells = (this.session as unknown as { cells: Map<string, { vals?: Map<string, unknown> }> }).cells;
    const seen = new Set<string>();
    const out: Json[] = [];
    for (const [id, rec] of cells)
      for (const n of rec.vals?.keys() ?? [])
        if (!seen.has(n)) {
          seen.add(n);
          out.push(...this.describe(id, [n]));
        }
    return out.sort((x, y) => String(x.name).localeCompare(String(y.name)));
  }

  private describe(cellId: string, names: string[]): Json[] {
    const rec = (
      this.session as unknown as {
        cells: Map<string, { vals?: Map<string, unknown>; types?: Map<string, string> }>;
      }
    ).cells.get(cellId);
    const rt = (this.session as unknown as { rt: { show: (v: unknown) => string } }).rt;
    return [...new Set(names)]
      .filter(n => rec?.vals?.has(n))
      .map(n => {
        const v = rec!.vals!.get(n);
        let text: string;
        try {
          text = typeof v === 'function' ? '<function>' : rt.show(v);
        } catch {
          text = String(v);
        }
        const type = (rec!.types?.get(n) ?? '').replace(/^[^:]*:\s*/, '').trim();
        const value = shorten(text, 200);
        if (!this.pythonTypes) return { name: n, value, type, variablesReference: 0 };
        // there, any other type name is shown in place of the value: leave it out
        const py =
          typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v === 'boolean' ? 'bool' : undefined;
        return py ? { name: n, value, type: py, variablesReference: 0 } : { name: n, value, variablesReference: 0 };
      });
  }

  /** inlineValues: the cell's values from its last run (or up to the stop, with frameId) */
  private inlineValues(a: Json): Json {
    const path =
      String((a.source as Json | undefined)?.path ?? '') || (a.code !== undefined ? pathOf(String(a.code)) : '');
    const cellId = (a.cellId as string | undefined) ?? this.cellOf.get(path);
    if (!cellId) return { values: [] };
    const max = Number(a.maxTextLength ?? 40),
      maxFull = Number(a.maxFullTextLength ?? 10000);
    let values: LineValue[] = this.session.lineValues([cellId])[cellId] ?? [];
    const s = this.stop;
    if (a.frameId !== undefined && s && s.cellId === cellId) {
      const at = s.items[s.index].line;
      values = values.filter(v => v.endLine < at);
    }
    return {
      cellId,
      executionCount: this.counts.get(cellId),
      values: values
        .slice()
        .sort((x, y) => x.line - y.line)
        .map(v => ({
          line: v.line,
          endLine: v.endLine,
          // the value alone: the line itself starts with the name it defines (a := x), so "a = 1" beside it would say
          // the name twice; the name goes in name, for the full view's title (the spec leaves the text to the kernel)
          text: shorten(v.short, max),
          fullText: maxFull > 0 ? shorten(v.full, maxFull) : '',
          type: v.type ?? '',
          ...(v.name ? { name: v.name } : {})
        }))
    };
  }

  private event(event: string, body: Json = {}): Json {
    return { type: 'event', seq: ++this.seq, event, body };
  }
}

const shorten = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s);
const pathOf = (code: string) => `${PREFIX}${murmur2(code, HASH_SEED)}${SUFFIX}`;

/** MurmurHash2, 32 bits, of the string's UTF-8 bytes: the hash ipykernel uses for cell paths. */
export function murmur2(text: string, seed: number): number {
  const data = new TextEncoder().encode(text);
  const m = 0x5bd1e995;
  let len = data.length;
  let h = (seed ^ len) >>> 0;
  let i = 0;
  while (len >= 4) {
    let k = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
    k = Math.imul(k, m);
    k ^= k >>> 24;
    k = Math.imul(k, m);
    h = Math.imul(h, m) ^ k;
    i += 4;
    len -= 4;
  }
  switch (len) {
    case 3:
      h ^= data[i + 2] << 16;
    // falls through
    case 2:
      h ^= data[i + 1] << 8;
    // falls through
    case 1:
      h ^= data[i];
      h = Math.imul(h, m);
  }
  h ^= h >>> 13;
  h = Math.imul(h, m);
  h ^= h >>> 15;
  return h >>> 0;
}
