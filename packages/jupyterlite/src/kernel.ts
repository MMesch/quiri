// The quiri kernel for JupyterLite: Jupyter messages in, requests to the kernel's core (quiri-jupyter's core.ts)
// out, wherever the session runs: a Web Worker (the page stays free while a cell runs) or this page (host.ts).
import { KERNEL_INFO, VERSION, REACTIVE_TARGET } from 'quiri-jupyter/lib/constants.js';
import type { CoreMessage } from 'quiri-jupyter/lib/core.js';
import { KernelMessage } from '@jupyterlab/services';
import { BaseKernel, type IKernel } from '@jupyterlite/services';
import { startHost, type Host, type HostKind, type Request } from './host.js';
import type { IFiles } from './setup.js';

export type { IFiles };

export interface IQuiriKernelOptions extends IKernel.IOptions {
  /** the extension's static/quiri/ folder (with npm/ and worker/) */
  assetsUrl: string;
  files?: IFiles;
  /** where the session runs: a worker (falls back to the page where none can start; the default) or the page */
  host?: HostKind;
}

export { VERSION };

/** how long after its start the kernel waits for the page's reactive comm before opening it itself */
const OFFER_MS = 1500;

/** a core message's fields, without its id and type */
function body(m: CoreMessage): Record<string, unknown> {
  const { id: _i, type: _t, ...rest } = m;
  return rest;
}

export class QuiriKernel extends BaseKernel {
  private host!: Host;
  private _ready: Promise<void>;

  constructor(options: IQuiriKernelOptions) {
    super(options);
    this._ready = this.start(options);
  }

  private async start(options: IQuiriKernelOptions): Promise<void> {
    // files relative to the notebook's folder, or else to the top
    const where = (path: string) => (this.location ? this.location.replace(/\/?$/, '/') : '') + path;
    const f = options.files;
    const files: IFiles = {
      read: async path => (await f?.read(where(path))) ?? (await f?.read(path)),
      readBytes: async path => (await f?.readBytes?.(where(path))) ?? (await f?.readBytes?.(path)),
      write: f?.write ? (path, bytes) => f.write!(where(path), bytes) : undefined
    };
    this.host = await startHost(options.host ?? 'worker', options.assetsUrl, files);
    // no reactive comm soon after the start (a restarted or changed kernel: the page opened its comm with the one
    // before): open it from here, as jupyterlab-reactive's PROTOCOL.md allows; the page then sends the cells
    setTimeout(() => void this.offerReactive(), OFFER_MS);
  }

  /** Open jupyterlab-reactive's comm from the kernel, with its hello, when the page has not opened one. A page
   *  without jupyterlab-reactive answers with a close; one with it takes the comm and sends the notebook's cells. */
  private async offerReactive(): Promise<void> {
    if (this.isDisposed || this.reactiveComm) return;
    const r = await this.ask({ type: 'reactive-open', data: { cells: [] } });
    const [hello] = (r.messages as Record<string, unknown>[] | undefined) ?? [];
    if (!hello || this.reactiveComm) return; // the page opened one meanwhile
    const parent = this.parent?.header;
    if (!parent) return; // nothing from the page yet: a message needs a session the page listens on
    const id = crypto.randomUUID();
    this.reactiveComm = id;
    // through handleComm with the last request's header, as sendReactive: JupyterLite routes by the parent's session
    this.handleComm('comm_open', { comm_id: id, target_name: REACTIVE_TARGET, data: hello } as any, {}, [], parent);
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  /** where the session runs now: 'worker' or 'page' */
  get hostKind(): HostKind | undefined {
    return this.host?.kind;
  }

  /** Stop (JupyterLite's interrupt only cancels the cells waiting; index.ts makes it call this too) */
  async interrupt(): Promise<void> {
    await this.host?.interrupt();
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.host?.dispose();
    super.dispose();
  }

  private async ask(msg: Request, on?: (m: CoreMessage) => void): Promise<CoreMessage> {
    await this.ready;
    return this.host.request(msg, on);
  }

  // ---- the debugger (quiri-jupyter's debug.ts, in the core): JupyterLite's BaseKernel drops debug_request, so it
  // is caught here, answered, and the reply sent on the control channel; events go out as debug_event
  async handleMessage(msg: KernelMessage.IMessage): Promise<void> {
    // JupyterLite's BaseKernel never answers comm_info_request (it has commInfoRequest, but no case for it), so a
    // client asking which comms are open (jupyterlab-reactive on a kernel change) waits forever: answer it here
    if (msg.header.msg_type === 'comm_info_request')
      return this.replyQuietly(msg, 'comm_info_reply', () =>
        this.commInfoRequest(msg.content as KernelMessage.ICommInfoRequestMsg['content'])
      );
    // the editor's language requests (values beside lines, problems as you type, {{ }} in markdown) travel as
    // inspect requests with cursor -1: answered at once, with no busy, so scrolling doesn't light the kernel indicator
    if (msg.header.msg_type === 'inspect_request' && (msg.content as { cursor_pos?: number }).cursor_pos === -1)
      return this.replyQuietly(msg, 'inspect_reply', () =>
        this.inspectRequest(msg.content as KernelMessage.IInspectRequestMsg['content'])
      );
    if (msg.header.msg_type !== 'debug_request') return super.handleMessage(msg);
    await this.ready;
    // busy and idle around it, as the base kernel does for its own requests: a client's request is done
    // only with its reply and the idle status
    const status = (state: 'idle') =>
      this.send(
        KernelMessage.createMessage({
          channel: 'iopub',
          msgType: 'status',
          session: msg.header.session,
          parentHeader: msg.header as never,
          content: { execution_state: state }
        })
      );
    // no busy: the reply is at once, and a busy/idle pair per request makes the kernel indicator flash when the page
    // asks often (values beside lines, a stepping debugger); the idle is what ends the request for the page
    const r = await this.ask({ type: 'debug', data: msg.content });
    for (const e of (r.events as Record<string, unknown>[] | undefined) ?? []) this.debugEvent(e, msg.header);
    this.send(
      KernelMessage.createMessage({
        channel: 'control',
        msgType: 'debug_reply',
        session: msg.header.session,
        parentHeader: msg.header as never,
        content: (r.reply ?? { type: 'response', success: false, message: String(r.evalue ?? 'failed') }) as never
      })
    );
    status('idle');
  }
  /** answer a request at once on the shell channel, then idle (no busy: nothing runs) */
  private async replyQuietly(
    msg: KernelMessage.IMessage,
    msgType: 'comm_info_reply' | 'inspect_reply',
    answer: () => Promise<unknown>
  ): Promise<void> {
    const content = await answer();
    this.send(
      KernelMessage.createMessage({
        channel: 'shell',
        msgType: msgType as 'inspect_reply',
        session: msg.header.session,
        parentHeader: msg.header as never,
        content: content as never
      } as never)
    );
    this.send(
      KernelMessage.createMessage({
        channel: 'iopub',
        msgType: 'status',
        session: msg.header.session,
        parentHeader: msg.header as never,
        content: { execution_state: 'idle' }
      })
    );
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
    await this.ready.catch(() => undefined);
    return {
      implementation: 'jupyterlite-quiri',
      implementation_version: VERSION,
      status: 'ok',
      ...KERNEL_INFO,
      // where the session runs: a worker keeps the page free during runs
      quiri_host: this.host?.kind
    } as KernelMessage.IInfoReplyMsg['content'];
  }

  async executeRequest(
    content: KernelMessage.IExecuteRequestMsg['content']
  ): Promise<KernelMessage.IExecuteReplyMsg['content']> {
    const parent = this.parent?.header;
    const meta = ((this.parent as any)?.metadata ?? {}) as { cellId?: string; deletedCells?: string[] };
    let r: CoreMessage;
    try {
      r = await this.ask(
        {
          type: 'execute',
          code: content.code,
          storeHistory: content.store_history !== false,
          cellId: meta.cellId,
          deleted: meta.deletedCells,
          count: this.executionCount
        },
        m => {
          if (m.type === 'stream') this.stream({ name: m.name as 'stdout' | 'stderr', text: String(m.text) });
          else if (m.type === 'display') this.displayData({ data: m.data as any, metadata: {}, transient: {} });
          else if (m.type === 'debug') this.debugEvent(m.data as Record<string, unknown>, parent);
          else if (m.type === 'plan' && !this.reactiveComm) this.sendPlan(m.data as Record<string, unknown>);
          else if (m.type === 'reactive') this.sendReactive(m.data as Record<string, unknown>);
        }
      );
    } catch (e) {
      r = { id: 0, type: 'reply', status: 'error', ename: 'KernelError', evalue: String(e), traceback: [String(e)] };
    }
    if (r.status === 'ok') return { status: 'ok', execution_count: this.executionCount, user_expressions: {} };
    const ename = String(r.ename ?? 'Error'),
      evalue = String(r.evalue ?? ''),
      traceback = (r.traceback as string[]) ?? [];
    this.publishExecuteError({ ename, evalue, traceback });
    // a cell tagged raises-exception fails on purpose (JupyterLab sends it with stop_on_error off):
    // its error is shown, but the reply is ok, because JupyterLite cancels every cell queued behind
    // an error reply, whatever stop_on_error says, and Run all should carry on past it
    if (content.stop_on_error === false && meta.cellId)
      return { status: 'ok', execution_count: this.executionCount, user_expressions: {} };
    return { status: 'error', execution_count: this.executionCount, ename, evalue, traceback };
  }

  async completeRequest(
    content: KernelMessage.ICompleteRequestMsg['content']
  ): Promise<KernelMessage.ICompleteReplyMsg['content']> {
    const r = await this.ask({ type: 'complete', code: content.code, cursor: content.cursor_pos });
    return body(r) as unknown as KernelMessage.ICompleteReplyMsg['content'];
  }

  async inspectRequest(
    content: KernelMessage.IInspectRequestMsg['content']
  ): Promise<KernelMessage.IInspectReplyMsg['content']> {
    const r = await this.ask({ type: 'inspect', code: content.code, cursor: content.cursor_pos });
    return body(r) as unknown as KernelMessage.IInspectReplyMsg['content'];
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
  // ---- jupyterlab-reactive (its PROTOCOL.md): the notebook sends its cells, the kernel reports facts
  private reactiveComm: string | null = null;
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
      this.reactiveComm = msg.content.comm_id;
      const r = await this.ask({ type: 'reactive-open', data: msg.content.data });
      for (const m of (r.messages as Record<string, unknown>[] | undefined) ?? []) this.sendReactive(m);
      return;
    }
    if (msg.content.target_name !== 'jupyter.run_plan') return;
    this.planComm = msg.content.comm_id;
    await this.onPlanData(msg.content.data);
  }
  async commMsg(msg: KernelMessage.ICommMsgMsg): Promise<void> {
    if (msg.content.comm_id === this.planComm) await this.onPlanData(msg.content.data);
    if (msg.content.comm_id === this.reactiveComm) {
      const data = msg.content.data as { type?: string; cells?: { id: unknown; source?: unknown }[] };
      if (data?.type === 'cells') {
        const r = await this.ask({ type: 'reactive-cells', cells: data.cells });
        for (const m of (r.messages as Record<string, unknown>[] | undefined) ?? []) this.sendReactive(m);
      }
    }
  }
  async commClose(msg: KernelMessage.ICommCloseMsg): Promise<void> {
    if (msg.content.comm_id === this.planComm) this.planComm = null;
    if (msg.content.comm_id === this.reactiveComm) {
      this.reactiveComm = null;
      await this.ask({ type: 'reactive-close' });
    }
  }
  private async onPlanData(data: any): Promise<void> {
    if (data?.type !== 'cells' || !Array.isArray(data.cells)) return;
    const r = await this.ask({ type: 'cells', cells: data.cells });
    if (r.preview) this.sendPlan(r.preview as Record<string, unknown>);
  }
}
