# Changelog

All notable changes to quiri are listed here. Versions follow [semantic versioning](https://semver.org);
before 1.0, a minor version may change the language.

## Unreleased

- **Definitions are written with `=`**: `x = 1`, `f x y = x * y`, and block lines `s = p * p` under a definition.
  `:=` is no longer accepted; it stops with a message saying what to write. To move a notebook or a `.qi` file over,
  replace every `:=` with `=` (nothing else in quiri uses `:=`). `=` was already the sign in `let x = 1 in`, records and
  type heads; comparing stays `==`, and a stray `=` in an expression now says so.
- Reactivity: a cell that starts with a setting line (`%notes off`, `%types off`, …) or `%proofs` now tells
  jupyterlab-reactive the names it uses and defines, so running it first runs the cells it needs, imports
  included. Before, such a cell was reported as using nothing, and running it alone could fail with
  "unknown name … (it is defined in the 1st code cell above, which has not run yet)".

## 0.1.0 (2027-01-01)

The first public version.

### The language

- Hindley–Milner type inference with row-typed records, Koka-style effects declared like types and
  handled by ordinary functions, light type classes.
- Units and sizes as index types: `Num<m/s>`, `Vec n a`, `Size n` with size arithmetic, checked at compile
  time.
- Refinement types (`Num where it > 0`) checked by a small solver, with a run-time check where it cannot
  prove them; laws, proved, tested on random values, or refuted with a counterexample.
- What a notebook rests on, made visible (ideas taken from Anthropic's Rattle, at quiri's size): a fact the
  solver could not prove says what it knew (conditions by their text: `it knew: y > 1 (the condition on line
  3)`); `%trust` lists the facts checked when the code runs, the laws only tested, the functions that may not
  finish and what is proved; a signature changed to ask more or promise less is pointed out, with the cells
  that relied on it; `have x > 0 in ...` gives the solver a fact, proved or checked once; a function that calls
  itself is checked for a smaller value at each call (a part of a list or constructor, or a number at least 1
  less while not negative); `close tol a b` compares two ways of computing the same thing in laws.
- Automatic differentiation, forward and reverse and aware of units: `derivative`, `gradient`, and
  `minimize` (BFGS).
- Libraries: tables and charts, Arrow and Zarr data, gridded data, Bayesian inference, linear algebra with
  sparse matrices, optics, lazy sequences, statistics, 3D views, and apps in the Elm style (`ui`).
- A GPU path for apps: a step function written in plain quiri runs as WebGPU compute passes, with a CPU
  fallback that gives the same answers.
- Libraries can be written in quiri itself (stats, lazy and Bayesian inference are), compiled ahead of time
  and loaded on their module's first import.
- Modules: a file `geo.qi` beside a notebook or program is the module `geo`. Its definitions are seen
  outside only as `geo.name`, its types and constructors as `geo.Box`, also in type annotations and
  patterns, so two modules may each have a `Box`. A first line `module geo (Box(..), Shape, make)` lists
  what it offers (values need written signatures); a type listed without `(..)` is abstract, so only the
  module can make or take apart its values. Import lists take types and constructors
  (`import geo (Shape, make)`), and `stats.( sd xs / mean xs )` opens a module for one expression.
  Libraries take the same module line. See the modules notebook.
- quiri packages: modules written in quiri and published on npm, with a `quiri.json` that lists them.
  `%add quiri-sorted` in a notebook or `quiri add quiri-sorted` in a terminal pins one in the quiri.json beside
  it; `import sorted` then finds it in a folder on disk (`file:`), in `node_modules`, or on the npm CDN.
  `quiri new sorted` makes a package to publish. See PUBLISHING.md.
- Tail calls of a function to itself are loops in built apps and `quiri run` too (they could overflow the
  stack there).
- A long cell gives the page a turn between its items (once it has held the thread for 50 ms), so outputs
  appear as they come and the page answers in the meantime.
- quiri's own stepper (the "Step through this cell" button and its bar) is gone: stepping is the debugger's,
  jupyterlab-mobile's Step on phones and JupyterLab's debugger on desktop.
- The debugger steps into functions: while it is on, code is compiled to record each function entered and
  each line reached, and a cell with breakpoints is recorded as it runs. Next, Into and Out then walk the
  recording, also into a function given to `map` or `foldl`, into a function from another cell, and through
  tail loops, with the call stack and each frame's locals in Variables. Functions defined before the
  debugger was turned on are compiled again so that Into reaches them too. A recording stops at 20,000
  steps (the run goes on). The kernel announces `supportedSteps: ["next", "stepIn", "stepOut"]`.

- In JupyterLite, quiri runs in a Web Worker: the page stays free while a cell runs, so it scrolls and draws
  during a long computation. Apps run in the worker and are drawn by the page (controls, commands and
  animations at full frame rate). Files beside the notebook, the debugger, jupyterlab-reactive and 3D views
  work as before. Fields and pictures are drawn in the worker too (OffscreenCanvas), so even a large animated
  field leaves the page free. The kernel "quiri (in page)" runs it in the page instead, and where a worker can't start,
  it runs there by itself; a site can make the page the default (`"quiriHost": "page"` in jupyter-lite.json).
- Sliders bound to names: `t := slider 0 9 3` shows a slider under the cell. Moving it writes the new number
  into the cell, runs it again, and the cells that use `t` follow (with jupyterlab-reactive). The notebook keeps
  the number when saved.
- Fixed: in a JupyterLite site served directly (GitHub Pages), the first chart made the page stop answering and
  use gigabytes of memory: JupyterLab's Vega renderer stored a PNG copy of the chart in the output, which drew it
  again, without end. quiri's charts are now drawn without that copy.
- Fixed: the check while typing no longer flags `maths.( … )` or `module.name` right after `import module` in the
  same cell.
- quiri's JupyterLab extension is its own Python package, `quiri-jupyterlab`, which both kernels require:
  `pip install jupyterlite-quiri-kernel` now brings the editor features and the renderers for apps and 3D views
  with it. The first release publishes `jupyterlite-quiri-kernel` and `quiri-jupyterlab`; `quiri-kernel` follows.
- A `maths` module for what goes beyond the core's everyday functions: `gamma`, `lgamma`, `digamma`, `beta`, `erf`,
  `erfc` (about 15 digits), `factorial`, `choose`, `gcd`, `lcm`, `log1p`, `expm1`, `log2`, `cbrt`, `asinh`, `acosh`,
  `atanh`, `hypot`, `clamp`, `lerp`, `mod`, `sign`, `trunc`, `frac`, `radians`, `degrees`, `tau`, `e`. They carry units
  and facts (`maths.mod : (a : Num<u>) -> (b : Num<u> > 0) -> 0 <= Num<u> < b`) and derivatives go through them.
  `sqrt`, `exp`, `sin`, `pi` and the rest stay in the core and are also `maths.exp`, so `maths.( gamma 0.5 + sqrt 2 )`
  reads as one formula. Written as a library over primitives: nothing of it loads until `import maths`.
- `%help NAME` finds library functions before their module is imported, and lists every module that has the name
  (`%help gamma`: the maths function and the bayes distribution). Facts on named parameters print short:
  `(b : Num > 0)`, `-1 <= Num <= 1`.
- Libraries are smaller: their help lines load with the help texts instead of at start, and the syntax trees kept for
  inlining leave out source positions and skip wrappers of primitives (compiled libraries -7%, with maths added).
- Type lines no longer repeat a definition's formula: `square x := x * x` shows `square : Num -> Num`, not
  `square : (x : Num) -> Num where it == x * x`. The prover still knows and uses the formula; what a function asks
  for still shows, in the short form (`ratio : Num -> (Num != 0) -> Num`). Written signatures show as written.
- Running a quiri notebook no longer counts as editing it: while its code and text are as they were when it was
  opened or saved, it counts as saved, so closing it after a run asks nothing (the new outputs aren't saved; on a
  JupyterLite site a saved copy would also stay in the browser in place of the published notebook). A real edit asks
  as before. Setting: quiri, "Running a notebook is not editing it" (`quiri-jupyter:clean`, `runningIsNotEditing`).
- Fixed on phones: charts over many values (the cebra notebook's spike heat map) failed with "the computation went
  too deep". The chart code found the smallest and largest value with `Math.min(...values)`, which puts every value on
  the stack, and phones and Web Workers have small stacks; loops now (`rt.lo`, `rt.hi`). `npm run check:notebooks`
  runs every notebook with a 100 KB stack, and a test draws a heat map of 300000 cells.
- The block pass is one forward pass over the lines (30% faster; the same trees on all 531 sources).
- How was this computed? (jupyterlab-mobile's How tab): a call opens straight onto its inside, a block's locals are
  named steps (`w = 2  := v * 2`), a function's block shows on one line (`w := v * 2, then w`), and an opened node
  comes back as the answer's root, which jupyterlab-mobile needs to show its children. Checked in a phone viewport
  by a new browser test, together with the type popup, long press to edit and ✓.
- Blocks: a definition's own names on indented lines, the result last, written like the notebook's:
  `hyp p q :=` / `  s := p * p + q * q` / `  sqrt s`. Locals can be functions (`sq y := y * y`) or patterns
  (`{ x, y } := p`), blocks nest, and they work inside a lambda. A block without its result line is an error that
  says so. `let x = e in body` stays for one-liners. Notebooks, examples and libraries use blocks (432 lets
  rewritten; every cell parses to the same tree as before).
- The type of a name (a tap, Shift+Tab) in a cell that has not run now shows even when the cell uses names from
  cells above that have not run either: those are checked first, on a copy, without running anything.
- Bracket indexing and slices: `xs[i]`, `xs[a..b]` (up to, not including, b), `xs[a..]`, `xs[..b]`, nested `xs[i][j]`;
  vectors and text alike; matrices `m[i, j]`, a row `m[i, ..]`, a column `m[.., j]`. Brackets attached to a name index
  it; with a space they are a list (`sum [1, 2]`). Every position is proved in range or checked when the code runs,
  with messages as written (`length pts[1]`); `xs[-1]` is an error pointing to `last`. New built-ins `slice`, `vat`,
  `vslice`, `charAt`, `substring`.
- Bounds on types: `Num > 0`, `0 < Num <= 1`, `Num != 0`, `List (Num >= 0)`, `Num<m> > 2 * meter`; types print in
  this form too. `where` stays for any other condition and for equalities. A unit is written attached (`Num<m>`), a
  bound with a space (`Num < 3`).
- Comparisons chain when they order one way: `0 < x <= 1` means `0 < x && x <= 1`.
- Notebooks, examples and libraries use the new forms.
- The site opens its start notebook without the Launcher flashing first (it was shown for about 250 ms), and a
  `?path=` in the address now opens that notebook (the intro used to open in front of it).
- The notebooks are in folders: `intro.ipynb` at the top, then `language`, `analysis`, `science` and `apps`
  (`notebooks/folders.json`), each with the data files it reads; links between notebooks are rewritten to paths
  between the folders (`tools/fix-links.py`).
- How a value was computed, as a tree opened one level at a time: the debug request `derivation` (announced as
  `derivation: true` in the kernel info, answered also without a debug session). A value opens into its definition's
  steps with their values and the notebook values it used; a call of a notebook function opens into that function's
  steps with the same arguments (only the outermost call of a recursive function is traced, so each level shows its
  own values). Pure code is worked out again in a snapshot; values read from outside are not run again. For a long
  press on a value in jupyterlab-mobile; `derive.ts`, loaded on the first request.
- The `cebra` module: CEBRA embeddings (Schneider, Lee and Mathis, Nature 2023) trained in the notebook, with the
  reference model (offset10), InfoNCE loss and sampling: `cebra.train` (CEBRA-Time), `cebra.trainWith` (CEBRA-Behavior),
  `cebra.embed`, `cebra.losses`, `cebra.defaults`. On a graphics card (WebGPU or WebGL) it trains with TensorFlow.js,
  bundled as a kernel asset (`tf.js`, 265 KB gzipped, loaded on the first training); otherwise in plain JavaScript with
  the backward pass written out. Notebook **cebra.ipynb**: simulated place cells, CEBRA-Time and CEBRA-Behavior
  against PCA, decoding position on held-out data.
- Two notebooks: **adjoint.ipynb** (the adjoint method: a cooling cup, the 1D wave equation checked against
  reverse-mode differentiation, a sensitivity kernel, crosshole seismic tomography, 4D-Var on the Lorenz system and an
  epidemic's daily transmission rate) and **adjoint-nn.ipynb** (backpropagation as the adjoint method, training with
  Adam, residual networks and a neural ODE learning an oscillator).
- Gradients go through `mulSparse` and `outer` (before, `mulSparse` silently dropped the slopes, giving wrong
  gradients); the entries of a sparse matrix and `solveCG` now refuse derivatives with an error instead.
- `path x y rows`: a line through the rows in their order (trajectories, loops); `line` still sorts by x.
- Instances read type first, like the classes in a type: `Shape is Shaped =` (then the methods), matching
  `where a is Shaped`. `instance Shaped Shape =` gives an error with the new spelling; messages say `Shape is Shaped`.
- Record updates have one form: `{ r with x = 5, +w = 1, -z }` changes `x` (it must be there), adds `w` (it must not
  be) and removes `z` (it must be there), each checked on the line where it is written. `-x, +x = "a"` gives a field a
  value of another type. `new`, `set` and `without` are gone, with errors that give the new spelling; a record update
  passed as a function is a row function without parentheses: `map { it with +years = pow .au 1.5 } planets`.
- Step through works on cells that start with a magic (`%proofs`), a blank line or a comment: a breakpoint on a line
  that runs nothing moves to the next item's first line (and the reply says where it went).
- Step through on another cell while one is paused starts there: a cell with a breakpoint of its own takes the pause
  over (the cells re-run because they use the paused one still leave it alone).
- **The debugger shows the values a line works out.** Stepping through `range 1 11 |> filter (…) |> map square |>
  sum` stops at each stage with its value, in Variables under the stage's text (`|> filter (it ^ 2 > 20) = [5, …]`)
  and beside its line, and the last stop is the cell's result (`|> sum = 355`) instead of an end with nothing shown.
  The rule is general, not for pipelines only: the left side of an operator, the arguments of a call, then the
  result (`a + b + c` shows the partial sums; a definition's own value is left to its name at the next stop).
  Next at the end of a function returns to the caller (it no longer walks through every call `map` makes), Out
  stops at the value the call gave, the caller's line is the stage it is working on, and values beside lines show
  inside a function's cell too.
- **Less to load at start.** The JupyterLite kernel's page side loads 26 KB at start instead of 133 KB (it took its
  constants from a module that pulled in the language service; they are in `constants.ts` now). A session loads
  imports (libraries, files, JavaScript packages) and written-out proofs when first needed: 326 KB at start instead of
  350 KB. The compiler core no longer includes the UI, 3D and Bayes tables for the names its import hints need
  (`builtin-names.ts`, checked against the tables by a test). The benchmark now counts a worker's static chunks as
  loaded at start.
- **Higher-kinded types: `Mappable` and `Foldable`.** A type variable can take arguments: `f a` is a container `f`
  of `a`s. `fmap : (a -> <e> b) -> f a -> <e> f b where f is Mappable` maps over lists, options, vectors and your own
  types (`instance Mappable Pair = fmap g (Pair x y) := …`, checked against identity and composition); `toList`
  (`Foldable`) lists the values inside. Functions using them are generic: `total xs := sum (toList xs)` is
  `f a -> a where f is Foldable, a is Additive`. Variables that take arguments are named f, g, h.
- **`++` is a class, `Combine`**: it joins text, lists and types of your own (`instance Combine T = concatenate …,
  empty …`), with `empty` as the neutral value; instances are checked against associativity and `empty` changing
  nothing. Functions using it are generic (`concatAll : List a -> a where a is Combine`); `empty` in them is the
  caller's type's (a copy made per type, now in notebooks too).
- **Proofs for any type**: laws over an `Additive` type variable are proved with its arithmetic (`x - y + y == x`,
  `double (x + y) == double x + double y`), and over a `Combine` one with its laws (`(x ++ y) ++ z == x ++ (y ++ z)`,
  `x ++ empty == x`, named as the reason). `Additive` checks instances for associativity and `x + y - y == x` too,
  which these proofs rely on. A law over a `Combine` type is tested on text.
- Class methods from polymorphic functions in notebooks go through the per-type copies as well: the new benchmark
  case runs at 0.72x JS (it was 8.3x).
- **Classes read after the type, and are inferred**: `sum : List a -> a where a is Additive` (after a fact, with a
  comma: `(x : a) -> a where it == x + x, a is Additive`); `Additive a => …` is still accepted. `x + x`, `a + b` now
  give any `Additive` type (numbers, vectors, matrices, records), comparisons any `Ordered` one; anything that makes a
  value a number (`x + 1`, `x * 2`) keeps `Num`. Type variables are not named like the signature's parameters. A
  function written for numbers and given a vector says how to accept both.
- **Class methods called from polymorphic functions are fast**: notebooks remember the instance per type (8.3x JS ->
  about 2x JS in the new benchmark case); `quiri run`/`build` compile a copy of such a function per type that calls
  the instance directly (3 s -> 0.12 s for 30 million calls, the same as a direct call).
- **An arrow written without effects now means none.** `chain : (b -> c) -> (a -> b) -> a -> c` takes pure functions
  only and prints as written; to pass effects through, write `<e>` (`(a -> <e> b) -> a -> <e> b`, as `map` does). A
  signature is a promise for its own function too: `half : Num -> Num` over a body that may fail is an error asking for
  `<Fail>`. A function with exactly `<Fail>` still combines with code that does more (its own closed rows are opened
  where it is used). This closes a hole: built-ins such as `vgen`, `over`, the chart layers and the UI callbacks
  took functions that may fail and dropped the effect from the type (a crash when the code ran); `vgen` and `over` now
  pass effects through, the others take pure functions only. `<>` still means pure. Giving a pure-only parameter a
  function that may fail says so, with the fix.
- In a cell paused in the debugger, quiri's own values beside lines stay hidden: at the first stop they showed the values
  of the last full run (lines below the pause included) until jupyterlab-mobile's first value came, then vanished.
- Stepping through a cell whose names other cells use works again: those cells (re-run by the notebook as soon as the
  paused cell has run) no longer take over the debugger. Before, a pause on `square` in intro jumped to `square`'s
  calls from other cells (x = 5, 6, 7 …) and the highlight stopped following Next.
- The site's notebooks scroll smoothly: they build every cell once, in idle moments after opening (JupyterLab's
  windowing mode `defer`), instead of rendering cells again each time they come on screen (`contentVisibility`).
  At phone speed a fast scroll through intro went from about 15 to 60 frames a second, and the page no longer grows
  under the finger as cells get their real size; the first heading shows about 0.5 s later.
- `%type`, `%js` and `%why` cells take part in reactivity: running `%type stats.mean` first runs the cell that
  imports `stats` (it said the name was not defined before), and they run again when what they show changes.
- Scrolling no longer lights the kernel indicator: markdown drawn again as it scrolls into view takes its `{{ }}`
  values from those already known (until code runs), and the editor's own requests to the in-browser kernel (values
  beside lines, problems as you type) are answered without a busy state.
- The kernel indicator no longer blinks after a notebook opens: a `{{ expr }}` in markdown whose value was not
  known yet kept asking the kernel for it again, several times a second, until the cells had run.
- A restarted kernel no longer loses the notebook's order: it reopens jupyterlab-reactive's connection itself, so
  the cell graph and the reruns come back, and until the order is known a cell sees every definition that has run
  (no false "defined further down").
- Stop works in JupyterLite: a run stops before its next definition or expression. A single long computation
  stops too: after a second and a half the worker is started again, and the cells that had run are run again,
  so their names are back.

### Speed and size

- Compiled code runs within about 1.0 to 1.8 times hand-written JavaScript on the benchmark in `bench/`: a
  tail-recursive loop over numbers 1.0x, recursion (fib) 1.2x, record updates 1.0x, a fused `sum (map f xs)`
  1.8x, a match inside a fold faster than the JavaScript `reduce`. Functions that call themselves in tail
  position run as loops, with no stack overflow.
- The browser kernel downloads about 120 KB (gzipped) when it starts, in the page or in its worker; JupyterLab
  itself loads only 44 KB of it, the compiler comes with the kernel. Module runtimes, libraries and help texts
  load when first needed. A new session takes 0.7 MB of memory.
- `npm run bench` checks size, speed, compile time and memory against a baseline on every change.

### Tools

- Values beside lines, errors, proof lists and source maps count lines from the top of the cell also when it
  starts with a `%` line (they were one line off). Beside a line, the value appears alone (`a := x   1`), with
  the name kept for the full view.
- `quiri build --title`; without it, a page takes its title from the app's `ui.page` or first `ui.heading`.
- `quiri run`, `quiri check`, `quiri build` (a single-page app with its third-party notices);
  `--sourcemap` lets the browser's debugger show the quiri code (opt-in, and free when off).
- `quiri-kernel`: a kernel for any Jupyter server, and a JupyterLab extension with editor features (types
  on hover, problems as you type, values beside lines, `{{ expr }}` in markdown) and renderers for apps and 3D views.
- `jupyterlite-quiri-kernel`: the kernel for JupyterLite, which runs quiri in the browser with no server.
- Both kernels speak the Jupyter Debug Protocol (breakpoints, stepping, variables, values beside lines; it
  works with JupyterLab's own debugger and with jupyterlab-mobile's) and jupyterlab-reactive's cell graph
  protocol (which cells a change reaches).

### Notebooks and examples

- 21 tutorial notebooks, from a first tour to units, effects, proofs and the Curry–Howard correspondence, and
  physics with real data: particle physics (CMS), cosmology (supernovae), quantum mechanics, general
  relativity (orbits, GPS, gravitational waves), finite elements and seismic waves.
- Example apps: the double slit, a wind tunnel, apartment ventilation, viruses in 3D, Echoes (finding a cave
  by its seismic echoes), penguins.
- A demo site built with JupyterLite 0.10; it includes the companion extensions jupyterlab-mobile and
  jupyterlab-reactive when they are available.
