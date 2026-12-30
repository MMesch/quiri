# Changelog

All notable changes to quiri are listed here. Versions follow [semantic versioning](https://semver.org);
before 1.0, a minor version may change the language.

## Unreleased

- `last`, the last element of a list (beside `first`; both need a list the checker knows is not empty).
- Notebooks and examples use the language's own tools where they had worked around them: the Z boson fit and
  the finite-element shape gradients by automatic differentiation (`minimize`, `gradient`), Rayleigh's
  equation by Newton steps with exact derivatives, fits through `stats`, and fewer index tricks.
- Faster arithmetic outside loops too: recursive functions such as fib run at 1.2x hand-written JavaScript
  (was 2.3x), a match inside a fold at 0.7x (was 2.0x), record updates at 1.0x (was 1.3x).
- The notebook site no longer carries a prebuilt jupyterlab-mobile: its build downloads the companion
  extensions (jupyterlab-mobile, jupyterlab-reactive) from PyPI once they are published, and works without them.
- JupyterLab's own debugger works with quiri (JupyterLite 0.10 and the server kernel): both kernelspecs say
  `debugger: true`, and variables show their values in its tree.
- Faster arithmetic in loops: a tail loop over plain numbers runs as fast as hand-written JavaScript (was 10x
  slower), fused loops 10% faster, and compiled libraries 23% smaller (small runtime helpers instead of a
  function written out at each use).
- Echoes is harder: the wave underground is no longer shown, recordings carry noise that grows from site to
  site, later sites allow fewer bangs and show no echo map until you dig (read the recording, with a depth
  scale), and stars are stricter. The wave games (Focus, Steer, Duel) are gone; ui.pixels has a `tick` mark.
- `sum (map f xs)` over plain numbers runs a plain copy of its loop: about 4x faster (the benchmark's
  reference is now an indexed JavaScript loop, against which it was 7x slower; it is 1.8x).
- The notebook site runs on JupyterLite 0.10 (alpha): JupyterLab's own debugger works there with quiri.
- Source maps, opt-in: `%sourcemaps on` in a notebook or `quiri build --sourcemap` for an app, and the
  browser's debugger shows the quiri code (breakpoints, stepping, the cell or file by name). Off, they cost
  nothing at run time and 0.3 KB of download. `quiri build --general` now also reaches the built page.
- Modules load on their first import: the runtimes of grids, bayes, gpu, space, ui and tables, and the
  libraries written in quiri (stats, lazy, bayes), a separate file each in the browser. With the help texts
  loaded later too, the browser kernel's download at start is 120 KB gzipped (was 156), a new session starts
  13% faster and takes 0.7 MB (was 2.0).
- The help texts load after the kernel has started, as a separate file: the browser kernel's download at start
  is 147 KB gzipped (was 156).
- `foldl` with a lambda runs as a loop, and functions whose body is a match or a let are written as plain
  statements: the benchmark's match-in-foldl goes from 2.7x to 2.1x hand-written JavaScript.
- `npm run bench` has `--only`, `--case` and `--quick` for focused runs while working.
- Works with jupyterlab-mobile's debugger (tested on a phone viewport): values beside lines read
  `name = value`, and quiri's own value hints step aside where jupyterlab-mobile shows values.
- Smaller compiled libraries (301 to 100 KB; the browser kernel 714 to 506 KB): syntax trees are kept only
  for definitions that can be inlined. The test for a recursive definition, which never fired, now does.

First public version.

### The language
- Hindley–Milner type inference with row-typed records, Koka-style effects declared like types,
  light type classes, laws (proved, tested on random values, or refuted with a counterexample).
- Units and sizes as index types: `Num m/s`, `Vec n a`, `Size n` with size arithmetic.
- Refinement types checked by a small solver, with run-time checks where it cannot prove them.
- Libraries: tables and charts, Arrow and Zarr data, gridded data, Bayesian inference, sparse
  matrices and FEM, optics, lazy sequences, automatic differentiation, 3D views, apps (`ui`).
- A GPU path for apps: a step function in plain quiri runs as WebGPU compute passes, with a CPU
  fallback that gives the same answers.

### Libraries in quiri
- Libraries can be written in quiri and are compiled to JavaScript ahead of time; a notebook
  loads them like built-ins. stats is the first; it is faster than the JavaScript it replaces.
- Outside built apps, `sum (map f xs)` and similar one-stage list pipelines run as one loop.
- A function that calls itself in tail position runs as a loop: no stack overflow on deep recursion.
  A list it builds with `append acc [x]` grows in place: linear time.
- lazy is written in quiri too, on three primitives that only the library can use.
- A debugger for both kernels (the Jupyter Debug Protocol): breakpoints, stepping from definition to
  definition, variables, and values beside lines. Stops are replays, so they also work in JupyterLite.
- The kernels speak jupyterlab-reactive's cell graph protocol: facts about each cell, and which names
  changed after a run, so the notebook can run what a cell needs and what depends on it.
- bayes inference (enumerate, importance, rejection, mh, smc, rmsmc, hmc, evidence, expect,
  probability, resample) is written in quiri; results are the same as before.
- Handlers: a clause that resumes in some branches and stops in others no longer replays; handler state
  lists that only grow are added to in place. Calls with every argument use the uncurried form of any
  definition, not only of the one being defined.
- Faster compiled code: constructor values are one object, constructors are built without a call,
  a function calling itself with every argument skips currying, and arithmetic and comparisons in
  loops take a plain-number path.

### Tools
- `quiri run`, `quiri check`, `quiri build` (a single-page app with its third-party notices).
- `quiri-kernel`: a kernel for any Jupyter server and a JupyterLab extension (editor features,
  renderers for apps and 3D views).
- `jupyterlite-quiri-kernel`: the kernel for JupyterLite, in the browser.
