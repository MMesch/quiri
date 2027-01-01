// The cebra module: CEBRA embeddings (Schneider, Lee and Mathis, Nature 2023), trained in the notebook with
// TensorFlow.js. The runtime is runtime/cebra.js, loaded on the module's first import; TensorFlow.js itself
// (assets/quiri/tf.js) loads on the first training.
//
//   import cebra
//   model <- cebra.train cebra.defaults recording             CEBRA-Time: no labels
//   model <- cebra.trainWith cebra.defaults recording position CEBRA-Behavior: points near in behaviour, near
//   points <- cebra.embed model recording                     one point on the unit sphere per time step

const OPTIONS =
  '{ dims : Num, steps : Num, batch : Num, offset : Num, temperature : Num, units : Num, learningRate : Num, seed : Num }';

export const CEBRA_BUILTINS: [string, string, string][] = [
  [
    'cebra.defaults',
    OPTIONS,
    '({dims:3,steps:1000,batch:256,offset:10,temperature:1,units:32,learningRate:0.003,seed:1})'
  ],
  ['cebra.train', `${OPTIONS} -> List (List Num) -> <IO> Promise Cebra`, 'o=>x=>$rt.cebra.train(o,x,null)'],
  [
    'cebra.trainWith',
    `${OPTIONS} -> List (List Num) -> List (List Num) -> <IO> Promise Cebra`,
    'o=>x=>b=>$rt.cebra.train(o,x,b)'
  ],
  ['cebra.embed', 'Cebra -> List (List Num) -> <IO> Promise (List (List Num))', 'm=>x=>$rt.cebra.embed(m,x)'],
  ['cebra.losses', 'Cebra -> List { step : Num, loss : Num }', 'm=>$rt.cebra.losses(m)']
];
