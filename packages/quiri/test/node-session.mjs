// A quiri session in Node (tests): code runs in Node's realm, curated packages come from
// assets/quiri/npm, files from a directory.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

import { Session } from '../lib/session.js';

const here = new URL('..', import.meta.url).pathname;

export function packages() {
  const dir = join(here, 'assets/quiri/npm');
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  const out = {};
  for (const [name, p] of Object.entries(index)) {
    const { entry, files } = JSON.parse(readFileSync(join(dir, p.types), 'utf8'));
    out[name] = { url: pathToFileURL(join(dir, p.js)).href, entry, files };
  }
  return out;
}

const content = join(here, '../../notebooks/content');
/** the notebooks' folders (notebooks/folders.json): a test's file may be beside any of them */
const FOLDERS = [content, ...['analysis', 'language', 'science', 'apps'].map(f => join(content, f))];

/** A session whose files come from dataDir; by default from the notebooks' folders, so a test finds any data file
 *  the notebooks have. */
export async function newSession(dataDir = content) {
  const dirs = dataDir === content ? FOLDERS : [dataDir];
  const find = path => {
    for (const d of dirs) {
      const f = join(d, path);
      if (existsSync(f)) return f;
    }
    return join(dataDir, path);
  };
  const realm = { fn: (ps, body) => new Function(...ps, body), import: url => import(url) };
  const io = {
    readBytes: async path => {
      try {
        return new Uint8Array(readFileSync(find(path)));
      } catch {
        return new Uint8Array(readFileSync(join(process.env.QUIRI_OUT ?? '/tmp', path)));
      }
    },
    writeBytes: async (path, bytes) => {
      const f = join(process.env.QUIRI_OUT ?? '/tmp', path);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, bytes);
    },
    arrowUrl: pathToFileURL(join(here, 'assets/quiri/arrow.js')).href,
    tfUrl: pathToFileURL(join(here, 'assets/quiri/tf.js')).href
  };
  const s = new Session(realm, packages(), async path => readFileSync(find(path), 'utf8'), io);
  await s.init();
  return s;
}

/** Run cells; each result has status and outputs as text lines. */
export async function run(session, cells) {
  const results = [];
  for (const code of cells) {
    const out = [];
    const r = await session.execute(code, {
      log: (text, stream) => out.push(`${stream === 'stderr' ? 'err: ' : ''}${text.trimEnd()}`),
      display: b =>
        out.push(
          `[${
            Object.keys(b)
              .filter(k => k !== 'text/plain')
              .join(',') || 'text'
          }] ${String(b['text/plain']).slice(0, 300)}`
        )
    });
    results.push({ r, out });
  }
  return results;
}
