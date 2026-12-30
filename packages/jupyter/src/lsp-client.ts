// The editor's side of the language service (lsp.ts): LSP requests and notifications over a transport.
// Today the transport is the kernel (an inspect request carrying the JSON-RPC message); a web-worker
// transport (jupyterlab#15929) would only need another implementation of Transport.
import type { Kernel } from '@jupyterlab/services';

export interface Transport {
  /** Send a request and get its result (or an error). */
  request<T>(method: string, params: unknown): Promise<T>;
  /** Send a notification (no result). */
  notify(method: string, params: unknown): Promise<void>;
}

const MIME = 'application/vnd.qurio.lsp+json';

/** JSON-RPC inside kernel inspect requests: cursor position -1, the message as the code. */
export class KernelTransport implements Transport {
  private id = 0;
  constructor(private kernel: Kernel.IKernelConnection) {}
  private async send(msg: Record<string, unknown>): Promise<any> {
    const reply = await this.kernel.requestInspect({ code: JSON.stringify(msg), cursor_pos: -1, detail_level: 0 });
    const r = (reply.content as any).data?.[MIME];
    if (!r) throw new Error('the kernel does not answer language requests');
    if (r.error) throw new Error(r.error.message);
    return r.result;
  }
  request<T>(method: string, params: unknown): Promise<T> {
    return this.send({ jsonrpc: '2.0', id: ++this.id, method, params });
  }
  async notify(method: string, params: unknown): Promise<void> {
    await this.send({ jsonrpc: '2.0', method, params });
  }
}

/** Keeps documents in step (full text) and asks for what the editor shows. */
export class LspClient {
  private versions = new Map<string, number>();
  constructor(readonly transport: Transport) {}
  async sync(uri: string, text: string): Promise<void> {
    const v = this.versions.get(uri);
    if (v === undefined)
      await this.transport.notify('textDocument/didOpen', {
        textDocument: { uri, languageId: 'qurio', version: 1, text }
      });
    else
      await this.transport.notify('textDocument/didChange', {
        textDocument: { uri, version: v + 1 },
        contentChanges: [{ text }]
      });
    this.versions.set(uri, (v ?? 0) + 1);
  }
  async diagnostics(
    uri: string,
    text: string
  ): Promise<
    {
      range: { start: { line: number; character: number }; end: { line: number; character: number } };
      severity: number;
      message: string;
    }[]
  > {
    await this.sync(uri, text);
    return (
      (await this.transport.request<{ items: any[] }>('textDocument/diagnostic', { textDocument: { uri } })) ?? {
        items: []
      }
    ).items;
  }
}
