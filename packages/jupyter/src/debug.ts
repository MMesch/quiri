// The Jupyter Debug Protocol for quiri (the Debug Adapter Protocol in debug_request / debug_reply, events in
// debug_event), shared by the JupyterLite kernel and the server kernel. Each kernel passes a request's content
// to request() and sends back the reply and the events; after each run it calls afterRun().
//
// quiri code is pure, so a stop does not need to freeze a running cell: a cell runs to the end as always, and
// the debugger then replays it. While a debugger is attached, code is compiled to record each function it enters
// and each line it reaches, with the locals (recorded tracing: codegen GenEnv.steps, session startRecording),
// and a run is recorded whenever a breakpoint is set. The replay walks that recording: Next stays in the frame,
// Into goes into calls (also of functions given to map or foldl), Out goes back to the caller, Continue to the
// next breakpoint in any cell; the call stack and each frame's locals come from the recording. Without a
// recording, it steps from item to item of the cell. Values beside lines (`inlineValues`, a custom request; see
// jupyterlab-mobile's DEBUGGER.md) come from the values the session records on each run.
import type { Session, StepEvent } from 'quiri/lib/session.js';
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
  // jupyterlab-mobile's capability: the steps this kernel has (Into and Out walk the recording)
  supportedSteps: ['next', 'stepIn', 'stepOut']
};

interface Stop {
  cellId: string;
  code: string;
  path: string;
  /** the items' lines and names, and where the replay is */
  items: { line: number; endLine: number; defines: string[] }[];
  index: number;
  /** the recorded run, and the event the replay is at (a line reached or a function entered) */
  ev?: StepEvent[];
  pos?: number;
}

/** the frame an event is in: a function entered starts a frame one deeper than its caller */
const frameOf = (e: StepEvent) => (e.k === 'c' ? e.d + 1 : e.d);
const LOCALS = 1000;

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
          this.session.setTracing(true);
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
          const asked = ((a.breakpoints as { line: number }[] | undefined) ?? []).map(b => b.line);
          const lines = this.placed(path, asked);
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
          if (s.ev) {
            const frames = this.frames(s).map(f => ({
              id: f.depth + 1,
              name: f.name,
              line: f.line,
              column: 1,
              source: { path: this.pathOfCell(f.cell), name: f.depth ? f.name : 'cell' }
            }));
            return { reply: ok({ stackFrames: frames, totalFrames: frames.length }), events };
          }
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
          if (this.stop?.ev && Number(a.frameId ?? 1) > 1)
            return {
              reply: ok({
                scopes: [{ name: 'Locals', variablesReference: LOCALS + Number(a.frameId) - 1, expensive: false }]
              }),
              events
            };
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
            ref === CELL_SCOPE
              ? this.cellVariables()
              : ref === NOTEBOOK_SCOPE
                ? this.notebookVariables()
                : ref > LOCALS
                  ? this.frameLocals(ref - LOCALS)
                  : [];
          const start = Number(a.start ?? 0),
            count = Number(a.count ?? all.length);
          return { reply: ok({ variables: all.slice(start, start + (count || all.length)) }), events };
        }
        case 'inspectVariables':
          // JupyterLab's variables panel, also when not stopped: every name the notebook defined
          return { reply: ok({ variables: this.notebookVariables() }), events };
        case 'next':
        case 'stepIn':
        case 'stepOut':
          if (this.stop?.ev) {
            events.push(...this.walk(req.command as 'next' | 'stepIn' | 'stepOut'));
            return { reply: ok(), events };
          }
          if (req.command === 'stepOut') {
            const s = this.stop;
            const next = s ? s.items.findIndex((it, i) => i > s.index && this.hits(s, i)) : -1;
            events.push(...this.move(next, 'breakpoint'));
            return { reply: ok(), events };
          }
          events.push(...this.move(this.stop ? this.stop.index + 1 : -1, 'step'));
          return { reply: ok(), events };
        case 'continue': {
          if (this.stop?.ev) {
            events.push(...this.walk('continue'));
            return { reply: ok({ allThreadsContinued: true }), events };
          }
          const s = this.stop;
          const next = s ? s.items.findIndex((it, i) => i > s.index && this.hits(s, i)) : -1;
          events.push(...this.move(next, 'breakpoint'));
          return { reply: ok({ allThreadsContinued: true }), events };
        }
        case 'pause':
          return { reply: fail('quiri cells run to the end; set a breakpoint to stop in one'), events };
        case 'inlineValues':
          return { reply: ok(this.inlineValues(a)), events };
        case 'derivation':
          return { reply: ok(await this.derivation(a)), events };
        case 'evaluate':
          return { reply: fail('not available: the values are in Variables and beside the lines'), events };
        case 'modules':
          return { reply: ok({ modules: [], totalModules: 0 }), events };
        case 'disconnect':
        case 'terminate':
          this.started = false;
          this.session.setTracing(false);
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

  /** Before a cell runs: while attached, with a breakpoint anywhere, record the run (the replay walks it). */
  beforeRun(cellId: string | undefined, code?: string): void {
    this.session.setTracing(this.started);
    if (this.keepsStop(cellId, code)) return; // another cell runs while one is paused: not recorded, the pause stays
    if (this.started && cellId && [...this.breakpoints.values()].some(l => l.length))
      this.session.startRecording(cellId);
  }

  /** After a cell ran (it ran to the end): remember it, and stop at its first breakpoint. The events to send. */
  afterRun(cellId: string | undefined, code: string, count: number, ok: boolean): Json[] {
    this.session.stopRecording();
    const path = pathOf(code);
    this.codeOf.set(path, code);
    // breakpoints set before the code was known: placed on lines with code now
    const bps = this.breakpoints.get(path);
    if (bps) this.breakpoints.set(path, this.placed(path, bps));
    if (cellId) {
      this.cellOf.set(path, cellId);
      this.counts.set(cellId, count);
    }
    const events: Json[] = [];
    // a cell paused in the debugger has finished running (the pause is a replay), so the cells that depend on it
    // run while it is paused (jupyterlab-reactive re-runs them on its reply): they don't take its place
    if (this.keepsStop(cellId, code)) return events;
    if (this.stop) events.push(this.event('continued', { threadId: THREAD, allThreadsContinued: true }));
    this.stop = null;
    const rec = this.session.lastRecording;
    this.session.lastRecording = undefined;
    if (this.started && ok && cellId && rec && rec.cellId === cellId && rec.events.length) {
      // the recorded run: stop at the first line or function entry that holds a breakpoint, in any cell
      const ev = rec.events;
      const first = ev.findIndex(e => e.k !== 'r' && this.hitsEvent(e));
      if (first < 0) return events;
      const s: Stop = { cellId, code, path, items: itemSpans(code), index: 0, ev, pos: first };
      s.index = this.topIndex(s);
      this.stop = s;
      if (rec.full)
        events.push(
          this.event('output', {
            category: 'console',
            output: 'the recording stopped after 20000 steps: stepping ends there (the cell itself ran to the end)\n'
          })
        );
      events.push(this.event('stopped', { reason: 'breakpoint', threadId: THREAD, allThreadsStopped: true }));
      return events;
    }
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

  /** is a cell paused, and is this run another cell's? (Running the paused cell again starts it over.) */
  /** is a cell paused, and is this run another cell's that must not take its place? The cells re-run because they
   *  use the paused one must not; a cell with a breakpoint of its own (Step through on it) starts a new pause. */
  private keepsStop(cellId: string | undefined, code?: string): boolean {
    if (!this.stop || cellId === this.stop.cellId) return false;
    return !(code !== undefined && (this.breakpoints.get(pathOf(code))?.length ?? 0) > 0);
  }

  /** Breakpoints on lines that run nothing (a magic such as %proofs, a blank line, a comment: Step through puts one
   *  on a cell's first line) moved to the next item's first line, or the last item's at the end: a replay never
   *  reaches those lines, so it would never stop. Lines as asked when the cell's code is not known yet. */
  private placed(path: string, lines: number[]): number[] {
    const code = this.codeOf.get(path);
    if (code === undefined) return lines;
    const spans = itemSpans(code);
    if (!spans.length) return lines;
    return [
      ...new Set(
        lines.map(l =>
          spans.some(s => l >= s.line && l <= s.endLine)
            ? l
            : (spans.find(s => s.line > l) ?? spans[spans.length - 1]).line
        )
      )
    ];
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

  /** a cell's path (from its code, as dumpCell gives it), remembered so that source requests find its code */
  private pathOfCell(cellId: string): string {
    const code = this.session.cellCode(cellId) ?? '';
    const path = pathOf(code);
    if (code) this.codeOf.set(path, code);
    return path;
  }
  private hitsEvent(e: StepEvent): boolean {
    return (this.breakpoints.get(this.pathOfCell(e.cell)) ?? []).includes(e.line);
  }
  /** the item of the stopped cell the replay is in (from the last line reached in the cell itself) */
  private topIndex(s: Stop): number {
    if (!s.ev || s.pos === undefined) return s.index;
    let line = 0;
    for (let i = s.pos; i >= 0; i--)
      if (s.ev[i].k !== 'r' && frameOf(s.ev[i]) === 0) {
        line = s.ev[i].line;
        break;
      }
    const i = s.items.findIndex(it => line >= it.line && line <= it.endLine);
    return i < 0 ? 0 : i;
  }
  /** the call stack at the replay's position, innermost first: each frame's function, cell, line and the event
   *  whose locals it shows */
  private frames(s: Stop): { depth: number; name: string; cell: string; line: number; at: number; from: number }[] {
    const ev = s.ev!,
      pos = s.pos!;
    const out: { depth: number; name: string; cell: string; line: number; at: number; from: number }[] = [];
    let at = pos;
    let line: number | undefined; // the caller's line, when the step it is working out is known
    for (let d = frameOf(ev[pos]); d >= 0; d--) {
      // the event that opened frame d (a function entered at depth d - 1), for its name
      let opener = -1;
      if (d > 0)
        for (let i = at; i >= 0; i--)
          if (ev[i].k === 'c' && ev[i].d === d - 1) {
            opener = i;
            break;
          }
      out.push({
        depth: d,
        name: d ? (ev[opener]?.name ?? 'λ') : 'cell',
        cell: ev[at].cell,
        line: line ?? ev[at].line,
        at,
        from: opener + 1 // this call's first event (0 for the cell)
      });
      if (d === 0) break;
      // the caller: where it was when it made this call (its last event before the call) …
      let j = opener - 1;
      while (j >= 0 && (ev[j].k === 'r' || frameOf(ev[j]) !== d - 1)) j--;
      at = j >= 0 ? j : opener;
      // … shown at the step it is working out: its next value (the recording knows it), such as |> map square on
      // the line below the last value it finished
      line = undefined;
      for (let k = opener + 1; k < ev.length; k++)
        if (ev[k].k !== 'r' && frameOf(ev[k]) === d - 1) {
          if (ev[k].k === 'v' && ev[k].cell === ev[at].cell && ev[k].line >= ev[at].line) line = ev[k].line;
          break;
        }
    }
    return out;
  }
  private frameLocals(depth: number): Json[] {
    const s = this.stop;
    if (!s?.ev) return [];
    const f = this.frames(s).find(x => x.depth === depth);
    const rt = (this.session as unknown as { rt: { show: (v: unknown) => string } }).rt;
    const here = f ? s.ev[f.at] : undefined;
    // at a value worked out (a step of a pipeline …): that value first, under its text
    const loc: [string, unknown][] = [
      ...(here?.k === 'v' ? [[here.text ?? 'value', here.val] as [string, unknown]] : []),
      ...(here ? (here.loc?.() ?? []) : [])
    ];
    return loc.map(([name, v]) => {
      let text: string;
      try {
        text = typeof v === 'function' ? '<function>' : rt.show(v);
      } catch {
        text = String(v);
      }
      const value = shorten(text, 200);
      const py =
        typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v === 'boolean' ? 'bool' : undefined;
      return this.pythonTypes && py
        ? { name, value, type: py, variablesReference: 0 }
        : { name, value, variablesReference: 0 };
    });
  }
  /** a step through the recording: Next stays in the frame (or leaves it), Into goes to the very next event,
   *  Out to the next one in a caller, Continue to the next breakpoint; past the end, the replay finishes */
  private walk(how: 'next' | 'stepIn' | 'stepOut' | 'continue'): Json[] {
    const s = this.stop!;
    const ev = s.ev!,
      pos = s.pos!;
    const here = ev[pos],
      d = frameOf(here);
    const same = (e: StepEvent) => e.cell === here.cell && e.line === here.line && frameOf(e) === d;
    let next = -1;
    // Next stays in this call of the function: once it returns (its 'r'), a later call at the same depth (map calling
    // it again) is not 'here'; Next goes on in the caller
    let returned = false;
    for (let i = pos + 1; i < ev.length; i++) {
      const e = ev[i];
      if (e.k === 'r') {
        if (e.d === d - 1) returned = true;
        continue;
      }
      const fd = frameOf(e);
      const fits =
        how === 'stepIn'
          ? true
          : how === 'next'
            ? fd < d || (fd === d && !returned)
            : how === 'stepOut'
              ? fd < d || (d === 0 && this.hitsEvent(e))
              : this.hitsEvent(e);
      if (!fits) continue;
      // two events on one line of one frame (a let and its body on one line) are one stop
      // (a value worked out is always a stop: it is what the step shows)
      if (how !== 'continue' && same(e) && i === pos + 1 && e.k !== 'v') continue;
      next = i;
      break;
    }
    const events = [this.event('continued', { threadId: THREAD, allThreadsContinued: true })];
    if (next < 0) {
      this.stop = null;
      return events;
    }
    s.pos = next;
    s.index = this.topIndex(s);
    events.push(
      this.event('stopped', {
        reason: how === 'continue' || (how === 'stepOut' && d === 0) ? 'breakpoint' : 'step',
        threadId: THREAD,
        allThreadsStopped: true
      })
    );
    return events;
  }

  /** the names the stopped cell defined before the current item (after the value just worked out, when the replay
   *  is at a step of the cell's own code: a pipeline's value after this line) */
  private cellVariables(): Json[] {
    const s = this.stop;
    if (!s) return [];
    const names = s.items.slice(0, s.index).flatMap(it => it.defines);
    const here = s.ev && s.pos !== undefined ? s.ev[s.pos] : undefined;
    const step = here?.k === 'v' && here.d === 0 ? this.frameLocals(0).slice(0, 1) : [];
    return [...step, ...this.describe(s.cellId, names)];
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

  /** derivation: how a value was computed, a level at a time (a long press on a value). Arguments: the value's place
   *  (source.path or code, and line, column from 1) or a name, or a node of an earlier answer to open. */
  private async derivation(a: Json): Promise<Json> {
    const path =
      String((a.source as Json | undefined)?.path ?? '') || (a.code !== undefined ? pathOf(String(a.code)) : '');
    const cellId = (a.cellId as string | undefined) ?? (path ? this.cellOf.get(path) : undefined);
    const r = await this.session.derivation({
      name: a.name as string | undefined,
      node: a.node as string | undefined,
      cellId,
      line: a.line as number | undefined,
      column: a.column as number | undefined
    });
    // places as the client knows them: the cell's path (as in breakpoints) besides its id
    const paths = new Map([...this.cellOf].map(([p, id]) => [id, p]));
    const place = (n: { source?: { cellId: string; line: number } }) =>
      n.source
        ? { ...n, source: { path: paths.get(n.source.cellId) ?? '', cellId: n.source.cellId, line: n.source.line } }
        : n;
    return { ...(r.root ? { root: place(r.root) } : {}), nodes: r.nodes.map(place) };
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
    // the steps worked out so far (a pipeline's value after each line), the last per line: in the innermost frame whose
    // code is in this cell (the stopped cell itself, or a function from this cell that the replay is in)
    const f =
      a.frameId !== undefined && s?.ev && s.pos !== undefined ? this.frames(s).find(x => x.cell === cellId) : undefined;
    if (f && s?.ev) {
      const rt = (this.session as unknown as { rt: { show: (v: unknown) => string } }).rt;
      const byLine = new Map<number, StepEvent>();
      for (let i = f.from; i <= f.at; i++) {
        const e = s.ev[i];
        if (e.k === 'v' && frameOf(e) === f.depth && e.cell === cellId) byLine.set(e.line, e);
      }
      for (const [line, e] of byLine) {
        let text: string;
        try {
          text = typeof e.val === 'function' ? '<function>' : rt.show(e.val);
        } catch {
          text = String(e.val);
        }
        values = [
          ...values.filter(v => !(v.line <= line && v.endLine >= line)),
          { line, endLine: line, short: text, full: text } as LineValue
        ];
      }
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
