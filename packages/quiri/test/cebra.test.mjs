// The cebra module: training on synthetic place cells, embedding, and the errors it gives.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, run } from './node-session.mjs';

const text = async (s, cells) =>
  (await run(s, cells)).map(({ r, out }) => (r.status === 'error' ? 'ERROR ' + r.evalue : out.join('\n')));

test('cebra: a behaviour model of place cells puts nearby positions close together', async () => {
  const s = await newSession();
  const [, model, embed, decode, losses] = await text(s, [
    'import cebra\n' +
      'track := range 0 800 |> map (\\t -> let x = t % 160 in if x < 80 then x / 80 else 2 - x / 80)\n' +
      'recording := track |> map (\\x -> range 0 12 |> map (\\j -> 4 * exp (0 - (x - j / 11) ^ 2 / 0.02) + 0.2 * sin (91.7 * j + 3000 * x)))',
    'model <- cebra.trainWith { cebra.defaults with steps = 120, batch = 64, units = 8, learningRate = 0.01 } recording (track |> map (\\x -> [x]))\nmodel',
    'pts <- cebra.embed model recording\n[length pts, length (first pts), round (sum (map (\\v -> v * v) (first pts)))]',
    // each point's nearest other point (away from its own moment) is at a nearby position
    'near i := range 0 800 |> filter (\\j -> abs (j - i) > 20) |> sortBy (\\j -> zip (nth pts i) (nth pts j) |> map ((.fst - .snd) ^ 2) |> sum) |> first\n' +
      'range 0 40 |> map (\\k -> let i = 20 * k in abs (nth track i - nth track (near i))) |> sum |> (\\e -> e / 40 < 0.1)',
    'ls := cebra.losses model\n(first ls).loss > (last ls).loss'
  ]);
  assert.match(model, /mode = "behaviour".*engine = "cpu"/);
  assert.match(embed, /\[800, 3, 1\]/);
  assert.match(decode, /true/);
  assert.match(losses, /true/);
});

test('cebra: errors name what is wrong', async () => {
  const s = await newSession();
  const [, a, b, c] = await text(s, [
    'import cebra\nshort := range 0 12 |> map (\\t -> [t, 1])',
    'm <- cebra.train cebra.defaults short',
    'm <- cebra.trainWith { cebra.defaults with steps = 1 } (range 0 40 |> map (\\t -> [t])) [[1]]',
    'm <- cebra.train { cebra.defaults with dims = 0 } short'
  ]);
  assert.match(a, /ERROR .*too short for windows of 10 steps/);
  assert.match(b, /ERROR .*40 time steps and the behaviour 1/);
  assert.match(c, /ERROR .*dims must be a whole number above 0/);
});
