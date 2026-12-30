// The editor features of quiri in the shapes of the Language Server Protocol (LSP 3.17): diagnostics,
// hover, go to definition and completion, answered by the kernel's own parser and checker.
//
// Only the transport is particular to JupyterLite today: JSON-RPC messages travel inside a kernel inspect
// request (cursor position -1, the message as the code), because a JupyterLite page has no server for
// jupyter-lsp to run in. When JupyterLab can run language servers in a web worker (the WorkerConnector
// proposal, jupyterlab#15929), this same service can answer there, and editors that speak LSP can use it.
//
// Each notebook cell is its own document, with the URI `cell:<id>`; documents are synchronised in full
// (didOpen / didChange with the whole text). Positions are 0-based lines and UTF-16 characters, as in LSP.
import { definedNames } from './names.js';
import { splitItems } from './syntax.js';

export interface Position {
  line: number;
  character: number;
}
export interface Range {
  start: Position;
  end: Position;
}
export const enum Severity {
  Error = 1,
  Warning = 2,
  Information = 3,
  Hint = 4
}
export interface Diagnostic {
  range: Range;
  severity: Severity;
  source: 'quiri';
  message: string;
}
export interface Hover {
  contents: { kind: 'plaintext'; value: string };
}
export interface Location {
  uri: string;
  range: Range;
}
export interface CompletionItem {
  label: string;
  kind: number;
  detail?: string;
  textEdit?: { range: Range; newText: string };
}
export interface CompletionList {
  isIncomplete: boolean;
  items: CompletionItem[];
}
export interface JsonRpc {
  jsonrpc: '2.0';
  id?: number | string;
  method: string;
  params?: any;
}

/** What the kernel's session provides (session.ts). */
export interface Backend {
  diagnose(
    code: string
  ): { line: number; col: number; endLine: number; endCol: number; message: string; severity: 'error' | 'warning' }[];
  inspectAt(code: string, offset: number): string | undefined;
  definingCell(name: string): string | undefined;
  cellCode(id: string): string | undefined;
  complete(before: string, full?: string): { start: number; matches: string[]; details?: Record<string, string> };
  evaluateInline(exprs: string[]): ({ text: string } | { error: string })[];
  lineValues(cellIds: string[]): Record<string, LineValue[]>;
  step(cellId: string, code: string, index: number): Promise<StepResult>;
}
/** A definition's value, shown beside its line: short there, in full when tapped (lines count from 1). */
export interface LineValue {
  line: number;
  endLine: number;
  /** the name the line defines, when it is a definition */
  name?: string;
  short: string;
  full: string;
  type: string;
}
/** One step through a cell: item index (from 0) of count, its lines, what it printed, its value, or its error. */
export interface StepResult {
  index: number;
  count: number;
  line: number;
  endLine: number;
  outputs: string[];
  value?: LineValue;
  error?: string;
}

export function offsetAt(text: string, p: Position): number {
  const lines = text.split('\n');
  let o = 0;
  for (let i = 0; i < Math.min(p.line, lines.length - 1); i++) o += lines[i].length + 1;
  return o + Math.min(p.character, (lines[Math.min(p.line, lines.length - 1)] ?? '').length);
}
export function positionAt(text: string, offset: number): Position {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length - 1, character: before[before.length - 1].length };
}
const COMPLETION_KIND = { variable: 6, module: 9, constructor: 4, field: 5 };

export class LanguageService {
  private docs = new Map<string, string>();
  constructor(private b: Backend) {}

  /** One JSON-RPC message in, its result out (undefined for notifications). */
  handle(msg: JsonRpc): unknown {
    const p = msg.params ?? {};
    switch (msg.method) {
      case 'initialize':
        return {
          capabilities: {
            textDocumentSync: 1,
            hoverProvider: true,
            definitionProvider: true,
            completionProvider: { triggerCharacters: ['.'] },
            diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: false }
          },
          serverInfo: { name: 'quiri' }
        };
      case 'textDocument/didOpen':
        this.docs.set(p.textDocument.uri, p.textDocument.text);
        return undefined;
      case 'textDocument/didChange':
        this.docs.set(p.textDocument.uri, p.contentChanges[p.contentChanges.length - 1].text);
        return undefined;
      case 'textDocument/didClose':
        this.docs.delete(p.textDocument.uri);
        return undefined;
      case 'textDocument/diagnostic':
        return { kind: 'full', items: this.diagnostics(this.text(p)) };
      case 'textDocument/hover':
        return this.hover(this.text(p), p.position);
      case 'textDocument/definition':
        return this.definition(this.text(p), p.position);
      case 'textDocument/completion':
        return this.completion(this.text(p), p.position);
      // not part of LSP: values for {{ expr }} in markdown cells (literate output)
      case 'quiri/evaluate':
        return this.b.evaluateInline(p.expressions ?? []);
      // not part of LSP: the values beside each definition's line, and running a cell one item at a time
      case 'quiri/lineValues':
        return this.b.lineValues(p.cellIds ?? []);
      case 'quiri/step':
        return this.b.step(p.cellId, p.code, p.index ?? 0);
      default:
        throw new Error(`quiri language service: no method '${msg.method}'`);
    }
  }
  private text(p: any): string {
    const t = this.docs.get(p.textDocument?.uri);
    if (t === undefined) throw new Error(`quiri language service: '${p.textDocument?.uri}' was not opened`);
    return t;
  }

  diagnostics(text: string): Diagnostic[] {
    return this.b.diagnose(text).map(d => ({
      range: {
        start: { line: d.line - 1, character: d.col - 1 },
        end: { line: d.endLine - 1, character: d.endCol - 1 }
      },
      severity: d.severity === 'error' ? Severity.Error : Severity.Warning,
      source: 'quiri',
      message: d.message
    }));
  }

  /** What is at a position: a problem there first, then its type (and, for a name, how it was made). */
  hover(text: string, pos: Position): Hover | null {
    const problem = this.diagnostics(text).find(
      d =>
        d.range.start.line === pos.line &&
        pos.character >= d.range.start.character &&
        pos.character <= d.range.end.character
    );
    const type = this.b.inspectAt(text, offsetAt(text, pos));
    const value = [
      problem ? `${problem.severity === Severity.Error ? 'error' : 'warning'}: ${problem.message}` : '',
      type ?? ''
    ]
      .filter(Boolean)
      .join('\n');
    return value ? { contents: { kind: 'plaintext', value } } : null;
  }

  /** The cell that defines the name at a position, at the line of its definition. */
  definition(text: string, pos: Position): Location | null {
    const name = wordAt(text, offsetAt(text, pos));
    const id = name && this.b.definingCell(name);
    if (!name || !id) return null;
    const code = this.b.cellCode(id) ?? '';
    let line = 0;
    try {
      for (const [l0, src] of splitItems(code)) {
        let defs = new Set<string>();
        try {
          defs = definedNames(src);
        } catch {
          /* a part that does not parse defines nothing */
        }
        if (defs.has(name)) {
          line = l0;
          break;
        }
      }
    } catch {
      /* the start of the cell will do */
    }
    const first = code.split('\n')[line] ?? '';
    return { uri: `cell:${id}`, range: { start: { line, character: 0 }, end: { line, character: first.length } } };
  }

  completion(text: string, pos: Position): CompletionList {
    const offset = offsetAt(text, pos),
      lineStart = text.lastIndexOf('\n', offset - 1) + 1;
    const before = text.slice(lineStart, offset);
    const { start, matches, details } = this.b.complete(before, text.slice(0, offset));
    const range: Range = { start: { line: pos.line, character: start }, end: pos };
    const field = /\.[A-Za-z0-9_']*$/.test(before);
    return {
      isIncomplete: false,
      items: matches.map(label => ({
        label,
        kind: field
          ? COMPLETION_KIND.field
          : /^[A-Z]/.test(label)
            ? COMPLETION_KIND.constructor
            : COMPLETION_KIND.variable,
        ...(details?.[label] ? { detail: details[label] } : {}),
        textEdit: { range, newText: label }
      }))
    };
  }
}

/** The name (possibly qualified, a.b) around an offset. */
export function wordAt(text: string, offset: number): string | undefined {
  const left = /[A-Za-z_][\w.']*$/.exec(text.slice(0, offset))?.[0] ?? '';
  const right = /^[\w']*/.exec(text.slice(offset))?.[0] ?? '';
  const w = (left + right).replace(/\.$/, '');
  return w || undefined;
}
