// Libraries written in quiri, compiled to JavaScript ahead of time (compile-libs.mjs), so a session
// loads them like built-ins: nothing is parsed, checked or compiled when a notebook starts.
import type { Item } from './syntax.js';

/** One definition of a compiled library. */
export interface LibraryItem {
  name: string;
  /** the signature as written (with its facts and units); exported names have one, helpers don't */
  sig?: string;
  /** the help line: the comment just above the signature */
  doc?: string;
  /** the generated JavaScript: evaluated with ($env, $rt), it returns the value */
  body: string;
  /** the definition, for inlining in built apps */
  /** the definition's tree, kept only where the session could inline it (plain parameters, not recursive) */
  ast?: Extract<Item, { k: 'def' }>;
  /** parameters of the uncurried form (f.u), when it has one */
  arity?: number;
}

export interface CompiledLibrary {
  module: string;
  about: string;
  items: LibraryItem[];
  /** the library's own primitives (lib.json): name -> JavaScript over $rt. Their values are loaded with the
   *  library, but their types are known only while it compiles, so no notebook can call them. */
  primitives?: Record<string, string>;
}

/** What a session knows of a library before it is imported (libs/index.ts): its module's names (their help lines
 *  are in libs/docs.ts, loaded with the help texts).
 *  The library itself (libs/<module>.ts) is loaded on the module's first import. */
export interface LibraryIndexEntry {
  module: string;
  about: string;
  /** the exported names, in order */
  names: string[];
  /** libraries to load first (lib.json "after") */
  after?: string[];
}

/** A primitive as lib.json declares it. */
export interface Primitive {
  type: string;
  js: string;
}

/** The library's help texts and signatures, read from its source: the comment lines just above each
 *  `name : type` line, and that type's text (which may continue on indented lines). */
export function signaturesOf(src: string): Map<string, { sig: string; doc?: string }> {
  const lines = src.split('\n');
  const out = new Map<string, { sig: string; doc?: string }>();
  for (let i = 0; i < lines.length; i++) {
    const m = /^([a-z][A-Za-z0-9_']*)\s+:\s+(.*)$/.exec(lines[i]);
    if (!m) continue;
    let sig = m[2];
    for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]) && !/(^|[^=!<>:])=(?!=)/.test(lines[j]); j++)
      sig += ' ' + lines[j].trim();
    const doc: string[] = [];
    for (let j = i - 1; j >= 0 && /^--/.test(lines[j]); j--) doc.unshift(lines[j].replace(/^--\s?/, ''));
    out.set(m[1], { sig, doc: doc.length ? doc.join(' ') : undefined });
  }
  return out;
}
