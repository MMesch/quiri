// quiri packages (src/packages.ts): a quiri.json beside the notebook lists them; their modules come from a
// folder on disk (file:), node_modules, or the npm CDN (here a local server standing in for jsDelivr).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newSession } from './node-session.mjs';

const SORTED = `module sorted (Sorted, fromList, toList)

type Sorted a = Sorted (List a)

fromList : List Num -> Sorted Num
fromList xs := Sorted (sortBy (\\x -> x) xs)

toList : Sorted a -> List a
toList (Sorted xs) := xs
`;
const META = { name: 'quiri-sorted', version: '0.1.0', modules: { sorted: 'sorted.qi' } };

function folder(files) {
  const dir = mkdtempSync(join(tmpdir(), 'quiri-pkg-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}
const runner = s => async code => {
  const out = [];
  const r = await s.execute(code, { log: t => out.push(String(t)), display: d => out.push(d['text/plain']) });
  return r.status === 'ok' ? out.join('') : r.traceback.join(' ');
};

test('a package in node_modules, listed in quiri.json: its modules import like files', async () => {
  const dir = folder({
    'quiri.json': { dependencies: { 'quiri-sorted': '0.1.0' } },
    'node_modules/quiri-sorted/quiri.json': META,
    'node_modules/quiri-sorted/sorted.qi': SORTED
  });
  const go = runner(await newSession(dir));
  assert.match(await go('import sorted\nsorted.toList (sorted.fromList [3, 1, 2])'), /\[1, 2, 3\]/);
  assert.match(await go('sorted.Sorted [1]'), /private to the module sorted/); // its module line holds
  assert.match(await go('import nothing'), /no package of this notebook/);
});

test('a package from the npm CDN, added with %add: its dependencies come too', async () => {
  const cdn = folder({
    'quiri-sorted@0.1.0/quiri.json': { ...META, dependencies: { 'quiri-stats2': '1.0' } },
    'quiri-sorted@0.1.0/sorted.qi': SORTED,
    'quiri-stats2@1.0/quiri.json': { name: 'quiri-stats2', version: '1.0.2', modules: { stats2: 'stats2.qi' } },
    'quiri-stats2@1.0/stats2.qi': 'module stats2 (middle)\nmiddle : List Num -> Num\nmiddle xs := sum xs / length xs\n'
  });
  const server = createServer((req, res) => {
    try {
      res.end(readFileSync(join(cdn, decodeURIComponent(req.url.replace(/^\/npm\//, '')))));
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const s = await newSession(folder({}));
    s.npmCdn = `http://127.0.0.1:${server.address().port}/npm/`;
    const go = runner(s);
    assert.match(await go('%add quiri-sorted@0.1.0'), /quiri-sorted 0\.1\.0.*module sorted; import sorted to use it/);
    assert.match(await go('import sorted\nsorted.toList (sorted.fromList [2, 1])'), /\[1, 2\]/);
    assert.match(await go('import stats2\nstats2.middle [1, 2, 3]'), /^2/); // a dependency of quiri-sorted
    assert.match(await go('%add quiri-nothing@1.0'), /there is no quiri package quiri-nothing@1\.0/);
  } finally {
    server.close();
  }
});

test('a package on disk (file:) while it is written; two packages with the same module are refused', async () => {
  const dir = folder({
    'lib/quiri.json': META,
    'lib/sorted.qi': SORTED,
    'other/quiri.json': { name: 'quiri-other', version: '1.0.0', modules: { sorted: 'sorted.qi' } },
    'other/sorted.qi': SORTED,
    'proj/quiri.json': { dependencies: { 'quiri-sorted': 'file:../lib' } },
    'clash/quiri.json': { dependencies: { 'quiri-sorted': 'file:../lib', 'quiri-other': 'file:../other' } }
  });
  // node-session reads paths relative to its folder, also ../
  const go = runner(await newSession(join(dir, 'proj')));
  assert.match(await go('import sorted\nsorted.toList (sorted.fromList [5, 4])'), /\[4, 5\]/);
  const clash = runner(await newSession(join(dir, 'clash')));
  assert.match(await clash('import sorted'), /the packages quiri-sorted and quiri-other both have a module 'sorted'/);
});
