// Complex numbers: literals, arithmetic with units, vectors and matrices, laws, derivatives
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSession } from './node-session.mjs';

const run = async (s, code) => {
  const out = [];
  const r = await s.execute(code, {
    log: t => out.push(String(t).trim()),
    display: d => out.push(d['text/plain'] ?? '')
  });
  return r.status === 'ok' ? out.join(' | ') : 'ERROR ' + r.traceback.join(' ');
};

test('complex numbers: literals, arithmetic, parts, display', async () => {
  const s = await newSession();
  await run(s, 'z := 3 + 4i');
  assert.equal(await run(s, 'z * z'), '-7 + 24i');
  assert.equal(await run(s, 'abs z'), '5');
  assert.equal(await run(s, 'conj z / z'), '-0.28 - 0.96i');
  assert.equal(await run(s, 'z ^ 3'), '-117 + 44i');
  assert.equal(await run(s, 're z + im z'), '7');
  assert.equal(await run(s, 'z?'), 'z : Complex | 3 + 4i');
  assert.match(await run(s, '[1i, 2]'), /expected Complex, found Num\. A real number becomes complex with toComplex/);
  assert.match(await run(s, '1i < 2i'), /ERROR/);
});

test('complex numbers carry units', async () => {
  const s = await newSession();
  assert.match(
    await run(s, 'import units (*)\nw := (2 + 1i) * meter\nw * w ?'),
    /w \* w : Complex<m\^2> \| \(3 \+ 4i\) m\^2/
  );
  assert.match(await run(s, 'w + 1'), /the units m and 1 \(no units\) differ/);
  assert.match(await run(s, 'abs w ?'), /abs w : Num<m>/);
});

test('complex vectors and matrices: scaling, dot conjugates, products', async () => {
  const s = await newSession();
  await run(s, 'import linalg (*)\nh := matrix [[1, 2], [2, 1]]\nv := vec [1i, toComplex 1]');
  assert.match(await run(s, 'mulVec h v ?'), /Vec 2 Complex \| \[\(2 \+ 1i\), \(1 \+ 2i\)\]/);
  assert.equal(await run(s, 'dot v v'), '2 + 0i');
  assert.equal(await run(s, 'norm v'), '1.41421');
  assert.match(await run(s, '2i * v ?'), /Vec 2 Complex/);
  assert.match(await run(s, 'dot (vec [1, 0]) v ?'), /Complex \| 1i/);
  assert.match(await run(s, 'f : Vec k Complex -> Vec k Num\nf w := vmap (\\z -> abs z ^ 2) w\nf v'), /\[1, 1\]/);
});

test('complex numbers: laws on random values, derivatives through them', async () => {
  const s = await newSession();
  assert.match(
    await run(s, 'law cisAdd (s : Num) (t : Num) : abs (cis (s + t) - cis s * cis t) < 0.000001'),
    /held for 300/
  );
  assert.match(
    await run(
      s,
      'law conjMul (a : Complex) (b : Complex) : abs (conj (a * b) - conj a * conj b) <= 0.000001 * (1 + abs a * abs b)'
    ),
    /held for 300/
  );
  assert.match(await run(s, 'law wrong (a : Complex) : abs (a * a) == abs a'), /counterexample|false/i);
  assert.equal(await run(s, 'import calculus (*)\nderivative (\\x -> re (cis x * cis x)) 0.3'), '-1.12928');
});

test('numbers print plainly in the middle, in e notation outside; units follow', async () => {
  const s = await newSession();
  assert.equal(await run(s, '0.0000023'), '2.3e-6');
  assert.equal(await run(s, '1.989e30'), '1.989e30');
  assert.equal(await run(s, '299792458'), '299792458');
  assert.equal(await run(s, '1234567.8'), '1.23457e6');
  assert.equal(await run(s, '0.229'), '0.229');
  await run(s, 'import units (*)');
  assert.equal(await run(s, '3 * km'), '3000 m');
  assert.equal(await run(s, '3 * km / km'), '3');
  assert.equal(await run(s, '{ a = 3 * km, b = 2.5 }'), '{ a = 3000 m, b = 2.5 }');
  assert.equal(await run(s, '[1 * meter, 2 * meter]'), '[1, 2] m');
  assert.equal(await run(s, 'boltzmann'), '1.38065e-23 J/K');
  assert.equal(await run(s, '50 * volt / ampere + 1i * volt / ampere'), '(50 + 1i) ohm');
  assert.equal(await run(s, '%units off\n3 * km'), '3000');
});

test('x as unit: shown in a chosen unit, checked, for showing only', async () => {
  const s = await newSession();
  await run(s, 'import units (*)');
  assert.equal(await run(s, '42.195 * km as km'), '42.195 km');
  assert.equal(await run(s, '4.45e-10 as microsecond / day'), '38.448 microsecond/day');
  assert.equal(await run(s, '{ e = 13.6 * eV as eV, n = 2 }'), '{ e = 13.6 eV, n = 2 }');
  assert.equal(await run(s, '[1 * eV, 2 * eV] as eV'), '[1, 2] eV');
  assert.match(await run(s, '1 * km as second'), /right of 'as'.*the units m and s differ/);
  assert.match(await run(s, 'x := 5 * km as km\nx + 1'), /for showing only: compute with the quantity itself/);
});
