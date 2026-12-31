// The quiri kernel: a JupyterLite kernel around a Session. The compiler runs in the kernel's
// thread (it is small and fast); compiled code runs in a hidden page (realm.ts).
import { LanguageService } from 'quiri/lib/lsp.js';
import {
  KERNEL_INFO,
  VERSION,
  completeReply,
  inspectReply,
  planOf,
  Reactive,
  REACTIVE_TARGET
} from 'quiri-jupyter/lib/replies.js';
import { KernelMessage } from '@jupyterlab/services';
import { Debugger, type DapRequest } from 'quiri-jupyter/lib/debug.js';
import { BaseKernel, type IKernel } from '@jupyterlite/services';

import { IframeRealm } from './realm.js';
import { Session, type ExecuteResult, type Package } from 'quiri/lib/session.js';

export interface IFiles {
  read(path: string): Promise<string | undefined>;
  readBytes?(path: string): Promise<Uint8Array | undefined>;
  write?(path: string, bytes: Uint8Array): Promise<void>;
}

export interface IQuiriKernelOptions extends IKernel.IOptions {
  /** the extension's static/quiri/ folder (with npm/) */
  assetsUrl: string;
  files?: IFiles;
}

export { VERSION };

export class QuiriKernel extends BaseKernel {
  private realm = new IframeRealm();
  private session!: Session;
  private lsp!: LanguageService;
  private _ready: Promise<void>;

  constructor(options: IQuiriKernelOptions) {
    super(options);
    this._ready = this.start(options);
  }

  private async start(options: IQuiriKernelOptions): Promise<void> {
    await this.realm.ready;
    const npm = new URL('npm/', options.assetsUrl).href;
    const index: Record<string, { js: string; types: string }> = await fetch(npm + 'index.json').then(
      r => (r.ok ? r.json() : {}),
      () => ({})
    );
    const packages: Record<string, Package> = {};
    for (const [name, p] of Object.entries(index)) {
      let files: Promise<{ entry: string; files: Record<string, string> }> | undefined;
      const get = () => (files ??= fetch(npm + p.types).then(r => r.json()));
      packages[name] = {
        url: npm + p.js,
        entry: async () => (await get()).entry,
        load: async path => (await get()).files[path]
      };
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
        const panel = [...document.querySelectorAll<HTMLElement>('.jp-NotebookPanel')].find(
          p => p.offsetParent !== null && !p.classList.contains('lm-mod-hidden')
        );
        const area =
          panel?.querySelector<HTMLElement>('.jp-Cell-outputArea') ??
          panel?.querySelector<HTMLElement>('.jp-Cell-inputArea');
        const w = area?.clientWidth || panel?.clientWidth || window.innerWidth;
        return Math.round(w - 16); // the output's own padding
      }
    };
    this.session = new Session(this.realm, packages, read, io);
    this.lsp = new LanguageService(this.session);
    await this.session.init();
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.realm.dispose();
    super.dispose();
  }

  // ---- the debugger (quiri-jupyter's debug.ts): JupyterLite's BaseKernel drops debug_request, so it is
  // caught here, answered, and the reply sent on the control channel; events go out as debug_event
  private debugger: Debugger | null = null;
  private get dbg(): Debugger {
    return (this.debugger ??= new Debugger(this.session));
  }
  async handleMessage(msg: KernelMessage.IMessage): Promise<void> {
    if (msg.header.msg_type !== 'debug_request') return super.handleMessage(msg);
    await this.ready;
    // busy and idle around it, as the base kernel does for its own requests: a client's request is done
    // only with its reply and the idle status
    const status = (state: 'busy' | 'idle') =>
      this.send(
        KernelMessage.createMessage({
          channel: 'iopub',
          msgType: 'status',
          session: msg.header.session,
          parentHeader: msg.header as never,
          content: { execution_state: state }
        })
      );
    status('busy');
    const { reply, events } = await this.dbg.request(msg.content as unknown as DapRequest);
    for (const e of events) this.debugEvent(e, msg.header);
    this.send(
      KernelMessage.createMessage({
        channel: 'control',
        msgType: 'debug_reply',
        session: msg.header.session,
        parentHeader: msg.header as never,
        content: reply as never
      })
    );
    status('idle');
  }
  private debugEvent(content: Record<string, unknown>, parent?: KernelMessage.IHeader): void {
    this.send(
      KernelMessage.createMessage({
        channel: 'iopub',
        msgType: 'debug_event',
        session: parent?.session ?? '',
        parentHeader: parent as never,
        content: content as never
      })
    );
  }
  /** the base kernel's own way out (not public in its types) */
  private send(msg: KernelMessage.IMessage): void {
    (this as unknown as { _sendMessage: (m: KernelMessage.IMessage) => void })._sendMessage(msg);
  }

  async kernelInfoRequest(): Promise<KernelMessage.IInfoReplyMsg['content']> {
    return { implementation: 'jupyterlite-quiri', implementation_version: VERSION, status: 'ok', ...KERNEL_INFO };
  }

  async executeRequest(
    content: KernelMessage.IExecuteRequestMsg['content']
  ): Promise<KernelMessage.IExecuteReplyMsg['content']> {
    let result: ExecuteResult;
    try {
      await this.ready;
      const out = {
        log: (text: string, name: 'stdout' | 'stderr') => this.stream({ name, text }),
        display: (data: Record<string, unknown>) => this.displayData({ data: data as any, metadata: {}, transient: {} })
      };
      this.realm.active = out;
      const meta = ((this.parent as any)?.metadata ?? {}) as { cellId?: string; deletedCells?: string[] };
      const info =
        content.store_history !== false && meta.cellId
          ? { cellId: meta.cellId, deleted: meta.deletedCells, count: this.executionCount }
          : {};
      if (info.cellId) this.dbg.beforeRun(meta.cellId); // record the run while the debugger has breakpoints
      result = await this.session.execute(content.code, out, info);
      // the debugger: a run with breakpoints stops at the first one (a replay; debug.ts)
      if (info.cellId)
        for (const e of this.dbg.afterRun(meta.cellId, content.code, this.executionCount, result.status === 'ok'))
          this.debugEvent(e, this.parent?.header);
      // the run-plan protocol (jupyterlab-mobile's RUN_PLAN.md): cells above to run first, or cells below to
      // run again (fast ones) or mark out of date (slow ones); then what Run on each cell would also run
      if (this.reactiveComm) {
        // jupyterlab-reactive plans the runs: only the report of what changed
        const report = this.reactive?.report(result, meta.cellId);
        if (report) this.sendReactive(report);
      } else {
        const plan = planOf(result, meta.cellId);
        if (plan) this.sendPlan(plan);
        this.sendPreview();
      }
    } catch (e) {
      result = {
        status: 'error',
        ename: 'KernelError',
        evalue: String(e),
        traceback: [String((e as any)?.stack ?? e)]
      };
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

  async completeRequest(
    content: KernelMessage.ICompleteRequestMsg['content']
  ): Promise<KernelMessage.ICompleteReplyMsg['content']> {
    await this.ready;
    return completeReply(this.lsp, content.code, content.cursor_pos) as KernelMessage.ICompleteReplyMsg['content'];
  }

  async inspectRequest(
    content: KernelMessage.IInspectRequestMsg['content']
  ): Promise<KernelMessage.IInspectReplyMsg['content']> {
    await this.ready;
    return (await inspectReply(
      this.lsp,
      content.code,
      content.cursor_pos
    )) as KernelMessage.IInspectReplyMsg['content'];
  }

  async isCompleteRequest(): Promise<KernelMessage.IIsCompleteReplyMsg['content']> {
    return { status: 'complete' };
  }
  // ---- run plans: the notebook opens a comm 'jupyter.run_plan' and sends its code cells; the kernel answers
  // with plans and previews. Without a comm (an older page), the same messages go out as display updates.
  private planComm: string | null = null;
  private sendPlan(data: Record<string, unknown>): void {
    if (this.planComm)
      this.handleComm('comm_msg', { comm_id: this.planComm, data } as any, {}, [], this.parent?.header); // the message being handled (a comm message too, not only an execute)
    else
      this.updateDisplayData({
        data: { 'application/vnd.jupyter.run-plan+json': data } as any,
        metadata: {},
        transient: { display_id: 'quiri-run-plan-' + data.type }
      });
  }
  private sendPreview(): void {
    const cells = this.session.preview();
    if (cells) this.sendPlan({ type: 'preview', cells, labels: this.session.labels() }); // labels: what to show for each cell instead of [n]
  }
  // ---- jupyterlab-reactive (its PROTOCOL.md): the notebook sends its cells, the kernel reports facts
  private reactiveComm: string | null = null;
  private reactive: Reactive | null = null;
  private sendReactive(data: Record<string, unknown>): void {
    if (this.reactiveComm)
      this.handleComm('comm_msg', { comm_id: this.reactiveComm, data } as any, {}, [], this.parent?.header);
  }
  async commInfoRequest(
    content: KernelMessage.ICommInfoRequestMsg['content']
  ): Promise<KernelMessage.ICommInfoReplyMsg['content']> {
    const comms: Record<string, { target_name: string }> = {};
    if (this.planComm && (!content.target_name || content.target_name === 'jupyter.run_plan'))
      comms[this.planComm] = { target_name: 'jupyter.run_plan' };
    if (this.reactiveComm && (!content.target_name || content.target_name === REACTIVE_TARGET))
      comms[this.reactiveComm] = { target_name: REACTIVE_TARGET };
    return { status: 'ok', comms };
  }
  inputReply(): void {}
  async commOpen(msg: KernelMessage.ICommOpenMsg): Promise<void> {
    if (msg.content.target_name === REACTIVE_TARGET) {
      await this.ready;
      this.reactiveComm = msg.content.comm_id;
      this.reactive = new Reactive(this.session);
      for (const m of this.reactive.open(msg.content.data)) this.sendReactive(m);
      return;
    }
    if (msg.content.target_name !== 'jupyter.run_plan') return;
    this.planComm = msg.content.comm_id;
    await this.onPlanData(msg.content.data);
  }
  async commMsg(msg: KernelMessage.ICommMsgMsg): Promise<void> {
    if (msg.content.comm_id === this.planComm) await this.onPlanData(msg.content.data);
    if (msg.content.comm_id === this.reactiveComm && this.reactive) {
      const data = msg.content.data as { type?: string; cells?: unknown };
      if (data?.type === 'cells') for (const m of this.reactive.cells(data.cells)) this.sendReactive(m);
    }
  }
  async commClose(msg: KernelMessage.ICommCloseMsg): Promise<void> {
    if (msg.content.comm_id === this.planComm) this.planComm = null;
    if (msg.content.comm_id === this.reactiveComm) {
      this.reactiveComm = null;
      this.reactive = null;
      this.session.selfPlanning = true;
    }
  }
  private async onPlanData(data: any): Promise<void> {
    if (data?.type !== 'cells' || !Array.isArray(data.cells)) return;
    await this.ready;
    this.session.setCells(data.cells.map((c: any) => [String(c.id), String(c.source ?? '')]));
    this.sendPreview();
  }
}
