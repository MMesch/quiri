// The gpu module: a step function repeated on the graphics card.
//
//   gpu.repeat k step state done
//
// is a command (ui.program) that applies step k times to state and sends `done result`. In a built app, when
// step is a function of vectors made of arithmetic, vzip and vmap with lambdas, and sparse matrix products (the
// code that fuses into loops), the compiler (codegen.ts, gpuPlan) turns each vector it computes into a WebGPU
// compute shader in WGSL. The k steps then run on the GPU one after another, with the vectors staying in GPU
// memory, and only the result is read back (as 32-bit floats). Without WebGPU, or for any other step function,
// the same command runs step k times in JavaScript: the result is the same, up to rounding.

export const GPU_BUILTINS: [string, string, string][] = [
  ['gpu.repeat', 'Num -> (a -> a) -> a -> (a -> m) -> Cmd m', 'k=>f=>x=>h=>$rt.gpu.repeat(null,k,x,h,f)'],
  // in a notebook: the same, as a Promise to wait for (result <- gpu.run 1000 step start)
  ['gpu.run', 'Num -> (a -> a) -> a -> <IO> Promise a', 'k=>f=>x=>$rt.gpu.run(null,k,x,f)'],
  // the same steps on both, timed (milliseconds), and the largest difference between their results
  [
    'gpu.benchmark',
    'Num -> (a -> a) -> a -> <IO> Promise { processor : Str, gpu : Num, cpu : Num, difference : Num }',
    'k=>f=>x=>$rt.gpu.benchmark(null,k,x,f)'
  ],
  // what runs the steps, to wait for in a notebook: "GPU: …" with the adapter's name, or "CPU: …" with the reason
  [
    'gpu.processor',
    'Unit -> <IO> Promise Str',
    '()=>$rt.gpu.device().then(d=>d?"GPU: "+$rt.gpu.info:"CPU: "+$rt.gpu.why())'
  ],
  // what runs the steps: "GPU: …" with the adapter's name, or "CPU: …" with the reason
  ['gpu.status', '(Str -> m) -> Cmd m', 'h=>$rt.gpu.status(h)']
];
export const GPU_NAMES = GPU_BUILTINS.map(b => b[0].slice(4));

/** runtime: rt.gpu (the device, buffers kept on the GPU, shaders, the command) */
export { GPU_RUNTIME } from './runtime/text.js';
