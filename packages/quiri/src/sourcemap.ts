// Source maps for generated JavaScript (opt-in: %sourcemaps on, quiri build --sourcemap), so the browser's
// debugger shows quiri code: breakpoints, stepping and names on the cell's own lines. Loaded only when source
// maps are on (a dynamic import), so normal runs carry none of this.
//
// Codegen writes a comment /*@line:col*/ before each call, name and operator (GenEnv marks). Here the comments
// are taken out and their places become the mappings of a version 3 source map, inlined as a data URL.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** One number as base64 VLQ (source map version 3) */
function vlq(n: number): string {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += B64[digit];
  } while (v > 0);
  return out;
}

function base64(text: string): string {
  const g = globalThis as {
    Buffer?: { from(s: string, e: string): { toString(e: string): string } };
    btoa?: (s: string) => string;
  };
  if (g.Buffer) return g.Buffer.from(text, 'utf8').toString('base64');
  return g.btoa!(unescape(encodeURIComponent(text)));
}

/** A position comment: /*@line:col*\/ (lines and columns of the quiri source, from 1) */
const MARK = /\/\*@(\d+):(\d+)\*\//g;

/**
 * The body of a function made with new Function(params, body), its position comments replaced by a source map:
 * `file` names the cell in the debugger, `source` is its quiri code. The engine puts two lines before the body
 * ("(function anonymous(params" and ") {"), which the map skips.
 */
export function withSourceMap(body: string, file: string, source: string): string {
  let out = '';
  let last = 0;
  let line = 0,
    col = 0; // where the next character of out goes
  const segments: string[][] = [[]];
  let prevCol = 0,
    prevSrcLine = 0,
    prevSrcCol = 0;
  const advance = (text: string) => {
    for (const ch of text)
      if (ch === '\n') {
        line++;
        col = 0;
        segments.push([]);
        prevCol = 0;
      } else col++;
    out += text;
  };
  for (const m of body.matchAll(MARK)) {
    advance(body.slice(last, m.index));
    last = m.index! + m[0].length;
    const srcLine = Number(m[1]) - 1,
      srcCol = Number(m[2]) - 1;
    segments[line].push(vlq(col - prevCol) + vlq(0) + vlq(srcLine - prevSrcLine) + vlq(srcCol - prevSrcCol));
    prevCol = col;
    prevSrcLine = srcLine;
    prevSrcCol = srcCol;
  }
  advance(body.slice(last));
  const map = {
    version: 3,
    file,
    sources: [file],
    sourcesContent: [source],
    names: [],
    mappings: ';;' + segments.map(s => s.join(',')).join(';')
  };
  return `${out}\n//# sourceURL=${file}\n//# sourceMappingURL=data:application/json;base64,${base64(JSON.stringify(map))}`;
}

/** Decode a mappings string (for tests): [generated line, generated column, source line, source column], from 0 */
export function decodeMappings(mappings: string): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  let srcLine = 0,
    srcCol = 0;
  mappings.split(';').forEach((group, gl) => {
    let gc = 0;
    for (const seg of group.split(',')) {
      if (!seg) continue;
      const nums: number[] = [];
      let v = 0,
        shift = 0;
      for (const ch of seg) {
        const d = B64.indexOf(ch);
        v |= (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          nums.push(v & 1 ? -(v >>> 1) : v >>> 1);
          v = 0;
          shift = 0;
        }
      }
      gc += nums[0];
      srcLine += nums[2];
      srcCol += nums[3];
      out.push([gl, gc, srcLine, srcCol]);
    }
  });
  return out;
}
