// The maths module: special functions and counting to about 15 digits, derivatives through them, units, the core's
// elementary functions staying in the core and also offered as maths.exp, and help that says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, run } from './node-session.mjs';

const values = async (s, code) => {
  const [r] = await run(s, [code]);
  assert.equal(r.r.status, 'ok', JSON.stringify(r.r));
  return r.out.at(-1);
};
// relative errors against reference values, all below tol
const close = async (s, pairs, tol) => {
  const code = `[${pairs.map(([e, v]) => `abs ((${e}) - ${v}) / ${Math.abs(v)}`).join(', ')}]`;
  const errs = JSON.parse((await values(s, code)).replace('[text] ', '').replace(/(\d)e/g, '$1e'));
  errs.forEach((e, i) => assert.ok(e < tol, `${pairs[i][0]}: relative error ${e}`));
};

test('special functions and counting', async () => {
  const s = await newSession();
  await values(s, 'import maths');
  await close(
    s,
    [
      ['maths.gamma 0.1', 9.513507698668732],
      ['maths.gamma (0 - 1.5)', 2.3632718012073548],
      ['maths.gamma 0.5 ^ 2', Math.PI],
      ['maths.lgamma 0.5', 0.5723649429247001],
      ['maths.lgamma 100', 359.1342053695754],
      ['maths.digamma 1', -0.5772156649015329],
      ['maths.digamma (0 - 0.5)', 0.03648997397857652],
      ['maths.erf 0.1', 0.1124629160182849],
      ['maths.erfc 0.5', 0.4795001221869535],
      ['maths.erfc 2', 0.004677734981047266],
      ['maths.erfc 6', 2.1519736712498913e-17],
      ['maths.beta 2 3', 1 / 12]
    ],
    5e-14
  );
  assert.equal(
    await values(s, '[maths.gamma 5, maths.factorial 10, maths.choose 10 3, maths.gcd 12 18, maths.lcm 4 6]'),
    '[text] [24, 3.6288e6, 120, 6, 12]'
  );
  assert.equal(
    await values(
      s,
      '[maths.mod (0 - 7) 3, maths.clamp 0 1 1.5, maths.lerp 0 10 0.25, maths.frac 2.75, maths.sign (0 - 2)]'
    ),
    '[text] [2, 1, 2.5, 0.75, -1]'
  );
  assert.equal(await values(s, 'maths.gamma 0'), '[text] NaN');
});

test('derivatives go through the module', async () => {
  const s = await newSession();
  await values(s, 'import maths\nimport calculus (derivative)');
  await close(
    s,
    [
      ['derivative maths.gamma 3', 1.8455686701969343], // Γ(3) ψ(3)
      ['derivative (derivative maths.gamma) 2', 0.8236806608528794], // Γ''(2)
      ['derivative maths.erf 0', 2 / Math.sqrt(Math.PI)],
      ['derivative maths.lgamma 2', 0.42278433509846713],
      ['derivative maths.cbrt 8', 1 / 12],
      ['derivative (\\x -> maths.hypot x 4) 3', 0.6]
    ],
    1e-12
  );
});

test('units, facts, the core names and help', async () => {
  const s = await newSession();
  assert.equal(
    await values(s, 'import maths\nimport units (meter)\nmaths.hypot (3 * meter) (4 * meter)'),
    '[text] 5 m'
  );
  assert.equal(await values(s, 'maths.cbrt (27 * meter * meter * meter)'), '[text] 3 m');
  const [bad] = await run(s, ['maths.clamp 2 1 0']);
  assert.match(bad.r.evalue, /1 >= 2 is never true/);
  // the elementary functions stay in the core, and are the same as the module's
  assert.equal(await values(s, 'exp 1 == maths.exp 1'), '[text] true');
  assert.equal(await values(s, 'maths.( sqrt 4 + gamma 3 )'), '[text] 4');
  assert.equal(await values(s, 'import maths (gamma, erf)\ngamma 4 + erf 0'), '[text] 6');
  const [h] = await run(s, ['%help sin']);
  assert.match(h.out.join('\n'), /^sin : Num -> -1 <= Num <= 1/);
  const [m] = await run(s, ['%help maths.mod']);
  assert.match(m.out.join('\n'), /maths\.mod : \(a : Num(<u>)?\) -> \(b : Num(<u>)? > 0\) -> 0 <= Num(<u>)? < b/);
});

test('a fresh session has exp but not gamma', async () => {
  const s = await newSession();
  assert.equal(await values(s, 'exp 0'), '[text] 1');
  const [r] = await run(s, ['gamma 3']);
  assert.match(r.r.evalue, /unknown name 'gamma'.*module maths/);
});

test('an import in the same cell is seen by the inline check of the lines after it', async () => {
  const s = await newSession();
  // a library never loaded: nothing said about the lines after its import (the run checks them)
  assert.deepEqual(s.diagnose('import maths\nmaths.( gamma 0.5 + sqrt 2 )'), []);
  await values(s, 'import maths');
  // once loaded, the lines after it are checked, a real mistake included
  assert.deepEqual(s.diagnose('import maths\nmaths.( gamma 0.5 + sqrt 2 )'), []);
  const [bad] = s.diagnose('import maths\nmaths.( gamma "x" )');
  assert.match(bad.message, /Str|Num/);
  assert.equal(s.checker.moduleAliases.has('maths'), true);
  // a built-in module, and names imported by list
  const t = await newSession();
  assert.deepEqual(t.diagnose('import units (meter)\nd := 3 * meter'), []);
  assert.equal(t.checker.moduleAliases.has('units'), false, 'the check leaves the session as it was');
});
