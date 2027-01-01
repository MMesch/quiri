// 3D views, isosurfaces, sparse matrices, nth, and \-> ignoring its argument
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSession } from './node-session.mjs';

const run = async (s, code) => {
  const out = [];
  const r = await s.execute(code, {
    log: t => out.push(String(t).trim()),
    display: d =>
      out.push(
        d['application/vnd.quiri.scene+json']
          ? 'SCENE ' + JSON.stringify(d['application/vnd.quiri.scene+json']).slice(0, 200)
          : (d['text/plain'] ?? '')
      )
  });
  return r.status === 'ok' ? out.join(' | ') : 'ERROR ' + r.traceback.join(' ');
};

test('scenes: layers become arrays; chart layers are refused', async () => {
  const s = await newSession();
  await run(s, 'import space (*)\nimport chart (titled, points)');
  assert.match(
    await run(s, 'scene [points3 .x .y .z [{ x = 1, y = 2, z = 3 }]] |> titled "T" ""'),
    /SCENE \{"layers":\[\{"kind":"points","p":\[1,2,3\]\}\],"o":\{"title":"T"/
  );
  assert.match(
    await run(s, 'scene [points3By .x .y .z .g [{ x = 1, y = 2, z = 3, g = "a" }]]'),
    /"groups":\["a"\],"gi":\[0\]/
  );
  assert.match(await run(s, 'scene [surface (\\x y -> x * y) 0 1 0 1]'), /"kind":"mesh"/);
  assert.match(await run(s, 'scene [points .x .y [{ x = 1, y = 2 }]]'), /'points' is a chart layer: use plot for it/);
});

test('isosurface of a sphere is a closed surface', async () => {
  const s = await newSession();
  await run(
    s,
    'import space (*)\nimport grids (*)\ng := gridOf { a = range 0 10, b = range 0 10, c = range 0 10 } (\\p -> (p.a - 4.5) ^ 2 + (p.b - 4.5) ^ 2 + (p.c - 4.5) ^ 2)'
  );
  const r = await run(s, 'm := isosurface 16 g\n{ v = length m.points, f = length m.triangles }');
  const [, v, f] = r.match(/v = (\d+), f = (\d+)/).map(Number);
  assert.equal(f, 2 * v - 4); // Euler: V - E + F = 2 with E = 3F/2
  assert.match(
    await run(s, 'isosurface 1 (gridOf { a = range 0 3 } (\\p -> p.a))'),
    /isosurface needs a grid with three dimensions/
  );
});

test('sparse matrices: repeated entries add, conjugate gradients solve with units', async () => {
  const s = await newSession();
  await run(
    s,
    'import linalg (*)\nimport units (*)\na := sparse 2 [{ row = 0, col = 0, value = 2 * newton / meter }, { row = 0, col = 0, value = 2 * newton / meter }, { row = 1, col = 1, value = 1 * newton / meter }]'
  );
  assert.equal(await run(s, 'solveCG a (vec [8 * newton, 3 * newton])'), '[2, 3] m');
  assert.equal(await run(s, 'mulSparse a (vec [1 * meter, 1 * meter])'), '[4, 1] N');
  assert.match(
    await run(s, 'solveCG (sparse 2 [{ row = 0, col = 0, value = 1 }]) (vec [1, 1])'),
    /symmetric positive definite matrix; row 1/
  );
});

test('nth, and \\-> ignoring any argument', async () => {
  const s = await newSession();
  assert.equal(await run(s, 'nth [5, 6, 7] 1'), '6');
  assert.match(await run(s, 'nth [5, 6, 7] 3'), /never true here/);
  assert.equal(await run(s, 'map (\\-> 0) [1, 2, 3]'), '[0, 0, 0]');
  assert.match(await run(s, 'h := \\-> 1\nh?'), /h : \\-> Num/);
  assert.match(await run(s, 'g := \\() -> 1\ng 5'), /expected Unit, found Num/);
});

test('readZarr reads a store inlined in one JSON reference file', async () => {
  const s = await newSession();
  await run(s, 'import grids (*)');
  const { copyFileSync } = await import('node:fs');
  copyFileSync(
    new URL('../../../notebooks/content/science/brain.zarr.json', import.meta.url),
    '/tmp/brain-test.zarr.json'
  ); // the node session's files are in /tmp
  assert.match(await run(s, 'stored <- readZarr "brain-test.zarr.json"\nstored.wm'), /Stored grid x 65 × y 77 × z 63/);
  assert.match(await run(s, 'wm <- load stored.wm'), /read 5 of 5 chunks of 'wm'/);
});

test('finding functions: %help MODULE, %find TYPE, completion after |>', async () => {
  const s = await newSession();
  const help = await run(s, '%help space');
  assert.match(help, /options, added with \|>[\s\S]*pointSize : Num -> View -> View\n\s+the diameter of points/);
  assert.match(help, /layers, for plot[\s\S]*points3 :/);
  const found = await run(s, '%find View -> View');
  assert.match(found, /chart\.logX : View -> View/);
  assert.match(found, /after its first arguments[\s\S]*chart\.titled : Str -> Str -> View -> View/);
  assert.doesNotMatch(found, /vegaLite|optics/);
  assert.match(await run(s, '%find List Num -> Num'), /stats\.mean[\s\S]*sum : /);
  assert.match(await run(s, '%find Nope ->'), /is not a type/);
  await run(s, 'import space (*)\nimport chart (*)');
  const c = s.complete('scene [] |> p', 'scene [] |> p');
  assert.deepEqual(c.matches.slice(0, 2).sort(), ['palette', 'pointSize']);
  assert.match(c.details.pointSize, /Num -> View -> View — the diameter/);
  assert.ok(s.complete('xs := [1, 2] |> ', 'xs := [1, 2] |> ').matches.includes('sum'));
});
