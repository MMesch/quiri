// The qurio kernel: a JupyterLite kernel around a Session. The compiler runs in the kernel's
// thread (it is small and fast); compiled code runs in a hidden page (realm.ts).
import { LanguageService, offsetAt, positionAt, wordAt, type JsonRpc } from './lsp.js';
import type { KernelMessage } from '@jupyterlab/services';
import { BaseKernel, type IKernel } from '@jupyterlite/services';

import { IframeRealm } from './realm.js';
import { Session, type ExecuteResult, type Package } from './session.js';

export interface IFiles {
  read(path: string): Promise<string | undefined>;
  readBytes?(path: string): Promise<Uint8Array | undefined>;
  write?(path: string, bytes: Uint8Array): Promise<void>;
}

export interface IQurioKernelOptions extends IKernel.IOptions {
  /** the extension's static/qurio/ folder (with npm/) */
  assetsUrl: string;
  files?: IFiles;
}

export const VERSION = '0.1.0';

export class QurioKernel extends BaseKernel {
  private realm = new IframeRealm();
  private session!: Session;
  private lsp!: LanguageService;
  private _ready: Promise<void>;

  constructor(options: IQurioKernelOptions) {
    super(options);
    this._ready = this.start(options);
  }

  private async start(options: IQurioKernelOptions): Promise<void> {
    await this.realm.ready;
    const npm = new URL('npm/', options.assetsUrl).href;
    const index: Record<string, { js: string; types: string }> = await fetch(npm + 'index.json').then(r => r.ok ? r.json() : {}, () => ({}));
    const packages: Record<string, Package> = {};
    for (const [name, p] of Object.entries(index)) {
      let files: Promise<{ entry: string; files: Record<string, string> }> | undefined;
      const get = () => (files ??= fetch(npm + p.types).then(r => r.json()));
      packages[name] = { url: npm + p.js, entry: async () => (await get()).entry, load: async path => (await get()).files[path] };
    }
    const read = async (path: string) => {
      const dir = this.location ? this.location.replace(/\/?$/, '/') : '';
      const text = (await options.files?.read(dir + path)) ?? (await options.files?.read(path));
      if (text === undefined) throw new Error(`file not found: ${path}`);
      return text;
    };
    const where = (path: string) => (this.location ? this.location.replace(/\/?$/, '/') : '') + path;
    const io = {
      readBytes: async (path: string) => {
        const b = (await options.files?.readBytes?.(where(path))) ?? (await options.files?.readBytes?.(path));
        if (!b) throw new Error(`file not found: ${path}`);
        return b;
      },
      writeBytes: async (path: string, bytes: Uint8Array) => {
        if (!options.files?.write) throw new Error('this page cannot save files');
        await options.files.write(where(path), bytes);
      },
      arrowUrl: new URL('arrow.js', options.assetsUrl).href,
      // the output width of the notebook on screen (this page: the kernel runs beside JupyterLab)
      chartWidth: () => {
        const panel = [...document.querySelectorAll<HTMLElement>('.jp-NotebookPanel')].find(p => p.offsetParent !== null && !p.classList.contains('lm-mod-hidden'));
        const area = panel?.querySelector<HTMLElement>('.jp-Cell-outputArea') ?? panel?.querySelector<HTMLElement>('.jp-Cell-inputArea');
        const w = area?.clientWidth || panel?.clientWidth || window.innerWidth;
        return Math.round(w - 16); // the output's own padding
      }
    };
    this.session = new Session(this.realm, packages, read, io);
    this.lsp = new LanguageService(this.session);
    await this.session.init();
  }

  get ready(): Promise<void> { return this._ready; }

  dispose(): void {
    if (this.isDisposed) return;
    this.realm.dispose();
    super.dispose();
  }

  async kernelInfoRequest(): Promise<KernelMessage.IInfoReplyMsg['content']> {
    return {
      implementation: 'jupyterlite-qurio',
      implementation_version: VERSION,
      language_info: { name: 'qurio', version: VERSION, mimetype: 'text/x-qurio', file_extension: '.qurio', codemirror_mode: 'qurio' },
      protocol_version: '5.3',
      status: 'ok',
      banner: `qurio ${VERSION}: ML-style, row-typed records, effects; compiled to JavaScript in your browser. %help for help.`,
      help_links: []
    };
  }

  async executeRequest(content: KernelMessage.IExecuteRequestMsg['content']): Promise<KernelMessage.IExecuteReplyMsg['content']> {
    let result: ExecuteResult;
    try {
      await this.ready;
      const out = {
        log: (text: string, name: 'stdout' | 'stderr') => this.stream({ name, text }),
        display: (data: Record<string, unknown>) => this.displayData({ data: data as any, metadata: {}, transient: {} })
      };
      this.realm.active = out;
      const meta = ((this.parent as any)?.metadata ?? {}) as { cellId?: string; deletedCells?: string[] };
      const info = content.store_history !== false && meta.cellId ? { cellId: meta.cellId, deleted: meta.deletedCells, count: this.executionCount } : {};
      result = await this.session.execute(content.code, out, info);
      // the run-plan protocol (jupyterlab-mobile's RUN_PLAN.md): cells above to run first, or cells below to
      // run again (fast ones) or mark out of date (slow ones); then what Run on each cell would also run
      if (result.plan) this.sendPlan({ type: 'plan', from: meta.cellId, kind: 'prerequisites', run: result.rerun ?? [], stale: [] });
      else if (result.rerun?.length || result.stale?.length) this.sendPlan({ type: 'plan', from: meta.cellId, kind: 'dependents', run: result.rerun ?? [], stale: result.stale ?? [] });
      this.sendPreview();
    } catch (e) {
      result = { status: 'error', ename: 'KernelError', evalue: String(e), traceback: [String((e as any)?.stack ?? e)] };
    } finally {
      this.realm.active = null;
    }
    if (result.status === 'ok') return { status: 'ok', execution_count: this.executionCount, user_expressions: {} };
    const { ename, evalue, traceback } = result;
    this.publishExecuteError({ ename, evalue, traceback });
    // a cell tagged raises-exception fails on purpose (JupyterLab sends it with stop_on_error off):
    // its error is shown, but the reply is ok, because JupyterLite cancels every cell queued behind
    // an error reply, whatever stop_on_error says, and Run all should carry on past it
    if (content.stop_on_error === false && (this.parent as any)?.metadata?.cellId)
      return { status: 'ok', execution_count: this.executionCount, user_expressions: {} };
    return { status: 'error', execution_count: this.executionCount, ename, evalue, traceback };
  }

  async completeRequest(content: KernelMessage.ICompleteRequestMsg['content']): Promise<KernelMessage.ICompleteReplyMsg['content']> {
    const { code, cursor_pos: cursor } = content;
    const empty = { matches: [], cursor_start: cursor, cursor_end: cursor, metadata: {}, status: 'ok' as const };
    await this.ready;
    const list = this.lsp.completion(code, positionAt(code, cursor));
    if (!list.items.length) return empty;
    const start = offsetAt(code, list.items[0].textEdit!.range.start);
    // the types (and a line about each), where the editor shows them: after |> they say what each function does with what flows in
    // the type and a line about each name go in the documentation panel (inspect, below); here, its kind
    const types = list.items.map(i => ({ start, end: cursor, text: i.label, type: i.detail && / -> /.test(i.detail) ? 'function' : 'value', signature: i.detail ?? '' }));
    return { ...empty, matches: list.items.map(i => i.label), cursor_start: start, metadata: { _jupyter_types_experimental: types } };
  }

  async inspectRequest(content: KernelMessage.IInspectRequestMsg['content']): Promise<KernelMessage.IInspectReplyMsg['content']> {
    await this.ready;
    // cursor_pos -1: the code is a JSON-RPC message for the language service (lsp.ts), the editor's channel
    if (content.cursor_pos < 0) {
      let msg: JsonRpc | undefined;
      try { msg = JSON.parse(content.code); } catch { /* not a message */ }
      if (!msg?.method) return { status: 'ok', found: false, data: {}, metadata: {} };
      let reply: Record<string, unknown>;
      try { reply = { jsonrpc: '2.0', id: msg.id ?? null, result: (await this.lsp.handle(msg)) ?? null }; }
      catch (e: any) { reply = { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: e?.message ?? String(e) } }; }
      return { status: 'ok', found: true, data: { 'application/vnd.qurio.lsp+json': reply as any }, metadata: {} };
    }
    // Shift+Tab and the tap bubble: hover and go to definition from the same service
    const pos = positionAt(content.code, content.cursor_pos);
    const hover = this.lsp.hover(content.code, pos);
    if (!hover) return { status: 'ok', found: false, data: {}, metadata: {} };
    const def = this.lsp.definition(content.code, pos);
    const name = wordAt(content.code, content.cursor_pos);
    return { status: 'ok', found: true, data: { 'text/plain': hover.contents.value, ...(def ? { 'application/vnd.qurio.definition+json': { cellId: def.uri.slice(5), name, line: def.range.start.line } as any } : {}) }, metadata: {} };
  }


  async isCompleteRequest(): Promise<KernelMessage.IIsCompleteReplyMsg['content']> { return { status: 'complete' }; }
  // ---- run plans: the notebook opens a comm 'jupyter.run_plan' and sends its code cells; the kernel answers
  // with plans and previews. Without a comm (an older page), the same messages go out as display updates.
  private planComm: string | null = null;
  private sendPlan(data: Record<string, unknown>): void {
    if (this.planComm) this.handleComm('comm_msg', { comm_id: this.planComm, data } as any, {}, [], this.parent?.header); // the message being handled (a comm message too, not only an execute)
    else this.updateDisplayData({ data: { 'application/vnd.jupyter.run-plan+json': data } as any, metadata: {}, transient: { display_id: 'qurio-run-plan-' + data.type } });
  }
  private sendPreview(): void {
    const cells = this.session.preview();
    if (cells) this.sendPlan({ type: 'preview', cells, labels: this.session.labels() }); // labels: what to show for each cell instead of [n]
  }
  async commInfoRequest(content: KernelMessage.ICommInfoRequestMsg['content']): Promise<KernelMessage.ICommInfoReplyMsg['content']> {
    const mine = this.planComm && (!content.target_name || content.target_name === 'jupyter.run_plan');
    return { status: 'ok', comms: mine ? { [this.planComm!]: { target_name: 'jupyter.run_plan' } } : {} };
  }
  inputReply(): void {}
  async commOpen(msg: KernelMessage.ICommOpenMsg): Promise<void> {
    if (msg.content.target_name !== 'jupyter.run_plan') return;
    this.planComm = msg.content.comm_id;
    await this.onPlanData(msg.content.data);
  }
  async commMsg(msg: KernelMessage.ICommMsgMsg): Promise<void> {
    if (msg.content.comm_id === this.planComm) await this.onPlanData(msg.content.data);
  }
  async commClose(msg: KernelMessage.ICommCloseMsg): Promise<void> {
    if (msg.content.comm_id === this.planComm) this.planComm = null;
  }
  private async onPlanData(data: any): Promise<void> {
    if (data?.type !== 'cells' || !Array.isArray(data.cells)) return;
    await this.ready;
    this.session.setCells(data.cells.map((c: any) => [String(c.id), String(c.source ?? '')]));
    this.sendPreview();
  }
}
