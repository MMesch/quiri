# Working on quiri

Notes for anyone changing the code, people and coding assistants alike: commands, architecture,
conventions and pitfalls.

quiri is a typed functional language for notebooks and the browser. It compiles to JavaScript in the
page. The name is always written in lowercase, also at the start of a sentence and in titles.

## Commands

All from the repository root unless noted.

| What | Command |
|---|---|
| Install | `npm install` (workspaces: `packages/quiri`, `packages/jupyter`, `packages/jupyterlite`) |
| Full build (vendor, core, JupyterLab extension + kernel server, JupyterLite kernel) | `npm run build` (= `bash build.sh`) |
| TypeScript only (enough for tests and notebooks) | `npm run tsc -w quiri` (embeds the runtime files, then tsc) |
| Lint and format check / format | `npm run lint` / `npm run format` (ESLint + Prettier; `any` is a warning, everything else an error) |
| Unit tests (134, node:test) and kernel tests (pytest, jupyter_client) | `npm test` |
| The server kernel in a real JupyterLab | `pip install -e packages/jupyterlab -e packages/jupyter` (or a kernel spec with PYTHONPATH), `jupyter lab --LabApp.expose_app_in_browser=True`, then `node packages/jupyter/test/lab-smoke.mjs http://127.0.0.1:8888 x.ipynb` |
| Run all notebooks, check intended failures | `npm run check:notebooks` or `node notebooks/check.mjs notebooks/content/language/units.ipynb` |
| Print every cell's output of one notebook | `node packages/quiri/test/run-notebook-full.mjs notebooks/content/FOLDER/X.ipynb` |
| Regenerate all notebooks from their generators | `bash notebooks/regenerate.sh` (needs tsc first) |
| Type-check an example | `node packages/quiri/bin/quiri.mjs check examples/X/main.qi` |
| Build an app | `node packages/quiri/bin/quiri.mjs build examples/X/main.qi -o out/X` |
| Regenerate the apartment app | `python3 examples/apartment/generate.py examples/apartment/main.qi` |
| Build the site | `npm run site` → `site/_build/app` |
| Serve it like the preview host (512 files, `/a/x7/` path) | `python3 site/test/serve.py 8771 eval sameorigin` (the kernel needs eval) |
| Smoke-test a notebook in headless Chrome | `node site/test/smoke.mjs 8771 units.ipynb` |
| Size and speed against the baseline (after a build) / write a new baseline | `npm run bench` / `npm run bench -- --update` |

While working, run only what the change touches (seconds, not minutes):

| Changed | Quick check |
|---|---|
| compiler or runtime (`packages/quiri/src`) | `npm run tsc -w quiri`, then `node --test --test-name-pattern 'tail loop' packages/quiri/test/*.test.mjs` |
| generated code speed | `npm run bench -- --only speed --case 'tail' --quick` |
| sizes | `npm run bench -- --only size` (sizes of the browser kernel need `npm run build`) |
| one notebook | `node notebooks/check.mjs notebooks/content/language/units.ipynb` |
| the kernels (`packages/jupyter`, `packages/jupyterlite`) | `npm run build`, then `python3 -m pytest -q packages/jupyter/test -k debugger` |

Before calling a change done, the full set: `npm run build`, `npm test`, `npm run lint` (its exit code: it is ESLint and
then Prettier's check, and CI fails on either),
`npm run check:notebooks`, `npm run check:examples` and `npm run bench` (`--update` only on a full run).

**Size and speed only go down.** `bench/run.mjs` measures bundle sizes (exact; +1% fails; what loads at start
and what loads later, apart), generated code
against the same task in JavaScript (median of five fresh processes; +20%), compile time per definition and session startup against a
fixed JavaScript workload (+30%), and a new session's heap (+15%), against `bench/baseline.json`. A change
that makes something worse on purpose updates the baseline in the same commit and says why; a change that
improves something past its threshold updates it too, so the gain is kept. In CI the times only warn. Notebooks or apps that draw: build and look at them in a browser.

## Conventions

- **The notebook generators are the source.** Never edit a notebook in `notebooks/content` by hand: edit
  `notebooks/make-X.py`, run it into its folder (`python3 notebooks/make-X.py notebooks/content/FOLDER/X.ipynb`;
  `make-proofs.py` takes the folder and writes proofs and laws), then the tools that `regenerate.sh` runs
  (fix-links, add-imports, tag-errors, types-on). Commit generator and notebook together. (penguins.ipynb is the
  one hand-written notebook.)
- **Folders.** `notebooks/folders.json` says which folder each notebook is in: `intro.ipynb` at the top (the site
  opens it), then `language`, `analysis`, `science`, `apps`, and where each data file goes. A notebook reads its
  files beside it (JupyterLite looks there first, then at the top; a Jupyter server kernel only there), so a file
  several folders use has a copy in each (penguins.csv). Generators write links by name (`[x](adjoint.ipynb)`);
  `tools/fix-links.py` makes them paths between the folders. A new notebook: add it to folders.json.
- **Cells that fail on purpose** are marked by the words "on purpose" in the markdown cell before
  them; `tag-errors.py` gives them the `raises-exception` tag. Current counts: intro 4, effects 2,
  units 5, proofs 3, laws 3, curry-howard 3, induction 1, grids 2, cosmology 2, quantum 2,
  optics 1, penguins 1, modules 1, all others 0. `check.mjs` fails if any other cell fails.
- Inside generator strings, backslashes are doubled (`\\->`, `\\|\\|` in markdown tables).
- Writing in notebooks and docs: plain, short sentences for newcomers; explain before using a term.
- Apps in `examples/` must give the same answers on the GPU and the CPU (see GPU below).

## Packages

- `packages/quiri` (npm `quiri`): everything about the language. **No Jupyter imports here**, ever;
  CodeMirror (editor.ts) and React/three (renderers) are fine.
- `packages/jupyter` (npm `quiri-jupyter`, PyPI `quiri-kernel`, module `quiri_kernel`): the JupyterLab
  extension's source (language, diagnostics, values beside lines, literate markdown, app and scene renderers; built
  into `packages/jupyterlab`, see below) and the kernel for Jupyter servers: `quiri_kernel/kernel.py` (ipykernel) starts `server/server.mjs` (src/server.ts,
  bundled by build-server.mjs) and talks JSON lines with it. `src/core.ts` is the kernel's core that every
  host shares (requests in: execute, complete, inspect, cells, debug, reactive-*; messages out: stream, display,
  plan, reactive, debug, then a reply), with `src/replies.ts` and `src/debug.ts` under it; no Node, no DOM.
- `packages/jupyterlab` (PyPI `quiri-jupyterlab`, module `quiri_jupyterlab`): no source of its own, only the built
  JupyterLab extension (`outputDir` of packages/jupyter) and its Python packaging, so that both kernels can require
  it and no file belongs to two packages (pip deletes shared files on upgrade). Its version is read from the built
  extension's package.json. For a dev JupyterLab: `pip install -e packages/jupyterlab -e packages/jupyter`.
- `packages/jupyterlite` (npm and PyPI `jupyterlite-quiri-kernel`, requires `quiri-jupyterlab`): the in-browser kernel. Separate because
  `@jupyterlite/services` does not exist in a regular JupyterLab. `kernel.ts` turns Jupyter messages into core
  requests for a host (`host.ts`): `PageHost` (the session in the page, compiled code in a hidden same-origin
  page, `realm.ts`; it loads `setup.ts`, and with it the compiler, by dynamic import when it starts) or
  `WorkerHost` (the session in a Web Worker, `worker.ts`, bundled by `build-assets.mjs` with esbuild into
  `static/quiri/worker/`; files go to the page by message, since only it reaches JupyterLab's contents; each
  request carries the notebook's chart width; a large 3D view's data travels with its display and the page
  keeps it under its id). `startHost` falls back to the page when a worker doesn't say hello within 8 s. Two
  kernelspecs: `quiri` (the worker) and `quiri-page` ("quiri (in page)"); a site's `jupyter-lite.json` option
  `"quiriHost": "page"` swaps them (`quiri` in the page, `quiri-worker` beside it). Kernel info says which:
  `quiri_host`. Apps made in the worker run there (`quiri/src/app-remote.ts` `serveApps`: state, update, view,
  commands and their timers) and are drawn by the page (`ui-render.ts` `RemoteApp`, found through `REMOTE_APPS` in
  apps.ts, which the WorkerHost fills from app displays): a view tree travels as data, each function in it as
  `{$h: n}`, which the page turns into a stub whose call sends `{$call: n, args}` back. One tree in flight per app:
  the page says `drawn` after its next frame (or 100 ms), and the worker sends only the newest state meanwhile, so
  a slow page never builds a queue. A `ui.kept` state is stored by the page (the worker has no localStorage).
  Fields and pictures (`ui.field`, `ui.pixels`) of such an app are drawn in the worker where the browser can hand a
  canvas over: the worker numbers them in each tree (`placeGrids`, `$slot`), the page's `OffscreenGrid` transfers
  its canvas (`transferControlToOffscreen`) and reports its width (ResizeObserver), and from then on the worker
  draws there (`draw.ts` `drawGrid`, shared with the page's own Field and Pixels, loaded in the worker with the
  first canvas) and sends only `{ columns, rows, offscreen }`. A 1024x512 field animated through the worker left
  the page's main thread 33% free with gaps up to 164 ms before, 91-93% free with gaps up to 44 ms after.
  Stop: JupyterLite's interrupt only cancels the cells waiting, so index.ts wraps `IKernelClient.interrupt` to call
  `QuiriKernel.interrupt` too. The core's `interrupt` request sets `session.interrupt()` (a run stops before its
  next item, seen when it breathes; `test/stop.test.mjs`). The worker host waits 1.5 s (`STOP_MS`); if the run is
  still going (one long item), it terminates the worker, answers the run with Interrupted, starts a new worker and
  runs again, quietly and in the notebook's order, the cells that had run (`history`), after the notebook's cells
  and jupyterlab-reactive's comm. Breakpoints and open apps don't survive that. The page host can only stop between
  items. The server kernel has no Stop yet.
  Tests: `site/test/worker-host.mjs PORT [quiri|quiri-page]` (long run, Stop, files, completion, an app's buttons and
  command, a 60 fps field animation with bounded heap); `mobile-debugger.mjs` and `KERNEL=... smoke.mjs` take
  either kernel.
- Both kernels speak jupyterlab-reactive's cell graph protocol (comm `jupyterlab_reactive`; `Reactive` in
  `src/replies.ts`): facts per cell from `cellFacts` (names.ts: defines, free names used, effectful when it
  binds with <- or calls a built-in with IO, global for % settings and instances; a setting line or `%proofs` keeps
  the rest of the cell's facts), naming rule `page`,
  and a run report after each run (names whose value or printed type changed, from the cell records'
  `vals` and `types`). While that comm is open the session does not plan (`selfPlanning` false) and the
  old run-plan messages (`jupyter.run_plan`, jupyterlab-mobile) are not sent.
  The page order comes only from the notebook's cell list (`setCells`, through that comm, or `%order`/`%cells`):
  until then `session.pageKnown` is false and the order is the order cells ran in, so a cell sees every other cell's
  definitions and nothing is said to be "further down" (cells.ts `above`, `below`, `laterHint`). jupyterlab-reactive
  opens its comm when the notebook connects, not after a kernel restart or change, so the JupyterLite kernel opens it
  itself 1.5 s after starting if the page has not (`offerReactive`, as its PROTOCOL.md allows; through `handleComm`
  with the last request's header, since JupyterLite routes kernel messages by the parent's session); the page adopts
  it and sends the cells. An open with no cells leaves the page order alone. After a restart this works; after a
  kernel change the page has no target on the new connection (jupyterlab-reactive#4). JupyterLite's BaseKernel never
  answers `comm_info_request`, so the kernel does (`replyCommInfo`). Instant replies (debug, comm info) are followed
  by an idle only, no busy, so frequent requests don't make the kernel indicator flash.
- Both kernels speak the Jupyter Debug Protocol (`src/debug.ts`, shared): breakpoints, `inlineValues`
  (jupyterlab-mobile's custom request: values beside lines, from the session's line values; also without a
  debug session, announced as `inline_values` in the kernel info), and stops as a replay of a recording.
  While attached (`session.setTracing(true)`, which also compiles again the notebook's functions defined so
  far, in `env` and in their cell's delta, since later cells start from the deltas), codegen's `GenEnv.steps`
  mode wraps each function body in `$rt.st.f(name, cell, line, locals, body)` and puts `$rt.st.l(cell, line,
  locals)` before each let, branch and match arm (tail loops stay loops, with one line event per round;
  fusion, gpu calls, uncurried calls and statement bodies are off in this mode). A cell with breakpoints is
  recorded (`startRecording`, cap 20000 events, the run goes on) and runs to the end; the debugger then stops
  at the first event on a breakpoint, and Next / Into / Out / Continue walk the events (`walk` in debug.ts),
  the call stack is the open frames and Variables each frame's locals (`LOCALS` + depth). Without a recording
  (no breakpoints) stops go item by item. `supportedSteps: ['next', 'stepIn', 'stepOut']`. Tests:
  `test/debugger.test.mjs` (needs packages/jupyter built). Paths are
  ipykernel's (`murmur2`, seed 3339675911). JupyterLite's BaseKernel drops `debug_request`, so the lite
  kernel catches it in `handleMessage` and sends busy, reply and idle itself; the server kernel overrides
  ipykernel's `do_debug_request` and `kernel_info`. JupyterLab's own debugger shows its bug button only
  when the kernelspec has `metadata.debugger: true` (kernel_info is not enough), and its variable tree shows
  a value only for Python type names, so for `clientID: "jupyterlab"` numbers are typed int/float, booleans
  bool, and other types are left out. JupyterLite ships that debugger from 0.10. Tests:
  `site/test/debug-lite.mjs` (the protocol in JupyterLite; these browser tests run on a site from
  `site/test/build-test-site.sh OUT [EXTENSION...]`, with `site/test/cdp.mjs` as their Chrome client),
  `site/test/jupyterlab-debugger.mjs` (JupyterLab's
  debugger UI on a 0.10 site; headless Chrome needs focus emulation, or JupyterLab never has a current
  notebook), `site/test/mobile-debugger.mjs PORT [quiri|quiri-page|xpython]` (jupyterlab-mobile's debugger in a phone
  viewport with touch events: Step through beside a cell, breakpoints, Next, Into, Out, Variables; and its values
  beside lines at desktop size) and `test_debugger` (server).
  `derivation` (custom, kernel-neutral; `derivation: true` in the kernel info): how a value was computed, a level at a
  time. Arguments: a place (source.path or code, line, column from 1), a name, or a node id of an earlier reply;
  reply `{ root?, nodes }`, each node `{ id, label, value, kind, code?, expandable, source?: { path, cellId, line } }`.
  A call with nothing else to show opens straight onto its inside (its parameters, then its steps; the step carries the
  function's place), a block's local is a step named by it (`w = 2`, code `= v * 2`), and a `{ node }` answer
  carries the opened node as `root` too (jupyterlab-mobile needs one, #26). Browser test: `site/test/mobile-how.mjs PORT`
  (type popup, How tab, types inside functions and in cells not run, long press and ✓).
  quiri answers from `derive.ts` (dynamic import): it works a definition out again with codegen's `trace` in a snapshot
  (as `%why` does), a call with its arguments under another name (so recursion calls the untraced original and only
  the outermost call is recorded), and leaves out steps the compiler fused away. Tests: `test/derive.test.mjs`.
  `inlineValues` text is the value alone, as is fullText, with the defined name in `name`: the line itself starts with
  the name (`a = x`), so `a = 1` beside it said the name twice. jupyterlab-mobile's spec leaves the text to the kernel.
  Where jupyterlab-mobile shows values in a cell (`.jpm-dbg-value`), quiri's own hints hide (CSS `:has`).
- Sliders bound to names: a whole definition `t = slider 0 9 3` with plain numbers (session `sliderOf`) also displays
  `BIND_MIME` (apps.ts) with name, min, max and value; `slider lo hi v` itself is just v. The extension's
  `bind-plugin.ts` draws it; on release it writes the number into the cell's own text (`withValue`, so the saved
  notebook keeps it) and runs that cell with `NotebookActions.runCells` (the selection stays); the cells that use the
  name follow through jupyterlab-reactive. Test: `site/test/bind.mjs PORT [KERNEL]` on a test site with
  jupyterlab-reactive. `site/test/reactive.mjs PORT [KERNEL]` (same site): running only a cell that
  uses an imported name runs the import first (markdown cells between; `CELLS=file.json RUN=i` runs other cells).
- Running is not editing (`clean-plugin.ts`, setting `quiri-jupyter:clean` in `schema/clean.json`): a quiri notebook
  whose cells' types and sources match the fingerprint taken when it was opened, saved or reloaded is set back to
  clean when outputs or execution counts make it dirty. Test: `site/test/clean.mjs PORT`.
- Charts and JupyterLab's Vega renderer (`chart-plugin.ts`): after drawing, that renderer writes a PNG copy into the
  output (`model.setData`), which renders it again; in a JupyterLite site served as it is (GitHub Pages, `python3 -m
  http.server`) this never ended: the page stopped answering and grew by gigabytes in seconds at the intro's first
  chart. (Through `serve.py`, as on the artifact host, the PNG fails and nothing happens, which hid it.) The plugin
  wraps the Vega factory whenever it is added (the Vega plugin may register after this one) and hands it, for quiri's
  charts (Vega-Lite with text `<chart>`), a view of the output that says a PNG is there. Test plainly served sites
  with `SMOKE_PLAIN=1 node site/test/smoke.mjs PORT NB` after `python3 -m http.server PORT -d site/_build/app`.
- Apps and scenes are registered in `apps.ts` maps kept on `globalThis`, because the kernel and the
  renderer come from different bundles. The server kernel cannot share them: it shows a note instead.
- In a regular JupyterLab a chart that fills its container makes the output grow without end, so the
  server kernel sets `chartFill: false` (fixed width, `QUIRI_CHART_WIDTH`, default 640).

## Architecture (packages/quiri/src)

- `syntax.ts` lexer and parser → AST; `types.ts` types, unification helpers.
- `check.ts` type checker: HM inference, row records, effects (an arrow written without a row is pure, `<Fail>` exactly
  Fail; a function's own closed rows are opened where it is used or called, `openOwn`/`openRow` in types.ts, so pure and
  exact functions still combine with more effects; rows inside parameters stay closed), index types (units and sizes),
  refinements via `solver.ts`/`verify.ts`, type classes, exhaustiveness.
- `codegen.ts` JS code generation, including the GPU planner (`gpuCall`/`gpuPlan`/`gpuPlanOf`).
- `inline.ts` whole-program specialisation for built apps (`spec`).
- `prelude.ts` BUILTINS (types of built-ins) and the quiri-source prelude; imports `UI_BUILTINS`
  (ui.ts) and `GPU_BUILTINS` (gpu.ts).
- `runtime/*.js` the runtimes (core `rt`, ad, gpu, ui, space, bayes, lazy, tables, grids): plain
  JavaScript, one expression per file, evaluated in the session's realm. `embed-runtime.mjs` turns
  them into string constants (generated, not committed; edit the .js files): core, ad and lazy in
  `runtime/text.ts`, evaluated at session start; grids, bayes, gpu, space, ui and tables in
  `runtime/text-<name>.ts` each, loaded with a dynamic import the first time their module is imported
  (`Session.loadRuntimes`, `MODULE_RUNTIMES`: space needs grids, ui needs grids and space). In the browser
  build each is its own file. Built-in JavaScript may use these runtimes inside function bodies; one that
  reads one as it is defined (`$rt.ui.none`) is defined on import (`READS_LATER_RUNTIME`). A module's names
  are usable only after `import`, so nothing reaches a runtime before it is loaded.
- `libs/<name>/` the libraries written in quiri: `*.qi` source and `lib.json` (`module`, `about`,
  optional `after: [...]`). `compile-libs.mjs` (part of `npm run tsc`) compiles them after tsc into
  generated files (`src/libs/*.ts` and `lib/libs/*.js`, not committed): `index` (module, about, exported
  names: what a session knows before an import; their help lines are in `docs` (`libs/docs.ts`), which only the help
  texts import), `files` (module -> dynamic import) and
  `lib-<module>` (each definition's JavaScript, signatures as written, tree, arity). A library loads on its
  module's first import (`Session.loadLibraries`): its definitions, helpers included, go into `libScope`
  (the core's names as at the end of init), apart from the notebook's names; each import puts the exported
  ones under `module.name` (`exposeLibrary`). `%find` and `%help MODULE` load libraries first, so they find
  functions not imported yet. Nothing is compiled when a notebook starts. A library whose first item is a
  module line (`module stats (mean, sd, ...)`) exports exactly what it lists (each needs a signature;
  libraries can't export types yet); without one, exported = has a written signature, and definitions
  without one are helpers. stats, lazy and bayes have module lines. A compiled definition keeps its syntax tree
  only when the session could inline it (plain parameters, not recursive, at most 30 nodes); the rest
  carry just their JavaScript and arity (this took compiled.js from 301 to 100 KB). So far: stats, lazy, bayes (its inference;
  the distributions stay built in, and a library may add to a module that has built-in members).
- What the code rests on (verify.ts, session.ts, trust.ts): an unproved obligation carries `known` (the reasons of
  the facts the solver had, from `prove`, only when it fails; conditions and guards say their text, `said`).
  `session.trust` keeps per definition and law what is proved, checked at run time, only tested, and whether a
  self-recursive function ends; `%trust` reports it (`trust.ts` `trustReport`, a file loaded only when asked for). `contractChange` (trust.ts, loaded
  only when a signature's text changed; the verifier just keeps the pair, `changed`, and lends its solver through
  `parts`) compares a
  definition's previous written signature (the state above a rerun cell has none, so `runCell` hands the cell's
  last ones over as `verifier.previous`) with its new one, only when the text differs: arguments asking more,
  results promising less (a note naming the cells that use it). `have c in e` is parsed as
  `let _ = (true : Bool where c) in e`, a stated fact (stated facts see the names in scope). Termination: for a
  definition that calls itself, `smallerParts` (names bound by its parameter patterns and by matches on a parameter
  or a part) and `selfCall` at each call in appTerm (a part, or a number at least 1 less while the parameter is 0 or
  more); a use as a value or with too few arguments counts as unknown; `verifier.total`. `close tol a b`
  (rt.close): equality up to a relative tolerance, deep. Tests: `test/trust.test.mjs`.
- `generators.ts` random values for testing laws; `help.ts` the help texts; `errors.ts` reading
  thrown values (`messageOf`, `stackOf`, `atOf`): use these instead of `catch (e: any)`.
- `modules.ts` library modules (what `import` brings in), `resolveModules` (`geo.make` -> the module's
  name, `geo.Box` in types and patterns, local open `geo.( ... )`); `names.ts` free names per cell;
  `docs.ts` the help texts (`%help`). `docs.ts` and `help.ts` are loaded only through `helptexts.ts` (a dynamic
  import the session starts after init: a separate file in the browser build, 9 KB gzipped off the start).
  Never import them statically; read them with `helpTexts()` (undefined until they arrive) or await
  `loadHelpTexts()`.
- `session.ts` a notebook session: cells, running and checking items, loading module runtimes on import. Parts of the class live in their own files as functions taking the session first
  (`fn(ses, ...)`); the session keeps a one-line delegate for those others call:
  `cells.ts` the reactive cell graph (which cells a change reaches, the state each sees),
  `laws.ts` type class instances and laws, `imports.ts` modules, files, compiled libraries and
  JavaScript packages, `magics.ts` the % commands, `assist.ts` editor support (completion, help,
  hover, inline values, diagnostics). `editor.ts` is the CodeMirror language mode.
  Session fields are not `private`, because these files read them; treat them as internal.
- `ui.ts` / `ui-render.ts` Elm-style apps drawn by React; `volume-render.ts` (`ui.volume`),
  `model-render.ts` (`ui.model`), space (3D views, three.js).
- `cebra.ts` the cebra module's built-ins; its runtime `runtime/cebra.js` has two engines for one network: TensorFlow.js
  (`assets/quiri/tf.js`, bundled by `build-vendor.mjs` with a `util` shim; the session loads it through `io.tfUrl`,
  like Arrow) when WebGPU or WebGL run on a real graphics card, and plain JavaScript with a hand-written backward pass
  otherwise and in Node (TensorFlow.js's own CPU backend was about ten times slower: 380 ms for one convolution's
  gradient). Software graphics (SwiftShader) count as no card; `globalThis.quiriCebraEngine = 'gpu'|'cpu'` forces one.
  Both engines gave the same loss (4.11476 and 4.11484) on the notebook's data. Long training breathes and sees Stop
  through `rt.out.breathe` and `rt.out.stopped`. Model values have the opaque type `Cebra`.
- `maths.ts` and `libs/maths` the maths module: a library (`maths.qi`, each export a wrapper of a primitive in its
  lib.json) over `runtime/maths.js` (Lanczos gamma, series and continued-fraction erf, digamma; each one-argument
  function lifted with `rt.ar.lift` so derivatives go through). A module's `core` field (MODULES) lists core names it
  also offers: the session copies them to `maths.exp` instead of moving them, and help, %find and import listings
  leave the copies out.
- `gpu.ts` the GPU built-ins; its runtime (`rt.gpu`: device, buffer pool, resident results, error
  scope) is `runtime/gpu.js`.
- `bin/quiri.mjs` the command line: run, check, build (`--sourcemap`, `--general` reach the page as
  `window.QUIRI`).
- Source maps (opt-in: `%sourcemaps on` in a notebook, `quiri build --sourcemap`): codegen writes a comment
  `/*@line:col*/` before each call, name and operator (GenEnv `marks`; never before code that starts with `{`),
  and `sourcemap.ts` (a dynamic import, loaded only then) replaces them with an inline version 3 map and a
  `sourceURL` (`quiri/cell-<id>.qi`, a module file by its name, a built app's `main.qi`). The engine puts two
  lines before a `new Function` body; the map skips them. Off, nothing of this is in the generated code.

A possible further split
of `packages/quiri`: compiler (syntax…inline, no DOM), runtime, ui (ui, gpu,
volume, model, space renderers), `libs/*`. The seams are the imports named above: the prelude's
UI_BUILTINS/GPU_BUILTINS and the session's module runtimes (RUNTIME_FILES).

## File modules

A file `geo.qi` beside the notebook (read with the session's `readFile`) is the module `geo`
(`imports.ts` `loadModuleFile`). Its items run in the session while `checker.modulePrefix` is `geo`, then
everything they added under bare names is put back as it was (`capture`/`restore`), keeping only the
qualified copies: `geo.make` (values; generated code captured its helpers when it was defined) and, for
types and constructors, `geo.Box`, registered qualified from the start (`types`, `ctors` with `tag`, and
`typeNames` mapping the bare name to the qualified one while the file loads). The checker rewrites every
constructor in a pattern or expression to its tag, so values carry `{ $: "geo.Box" }` and missing-case
notes and codegen see one name. A first item `module geo (...)` (`moduleLine`) lists what is exported:
listed values (with a signature in the file), types (abstract: their constructors get `hidden: 'geo'`, and
the checker refuses them outside the module; `MODULES.geo.hidden` gives `resolveModules` the error that
names the module's functions) and `Type(..)`. Types a module line doesn't list are `privateTypes`. Import
lists take a module's types (into `typeNames`) and constructors. Definitions in a file come in order, as
in a notebook: a helper is defined before its use. The modules notebook shows it with `sorted.qi`.

## quiri packages

`packages.ts` (a dynamic import: loaded only when a module is neither built in nor a file beside the notebook,
or on `%add`): a package is an npm package with a `quiri.json` (`name`, `version`, `modules`: module ->
.qi file, `dependencies`). The notebook's own `quiri.json` lists the packages it uses; `%add` adds one for the
session and saves it there when the host can write files. A package's module is loaded by `loadModuleFile`
exactly like a file module (its source from the package). Files come from `file:<folder>`, then
`node_modules/<name>/` (through `readFile`), then `ses.npmCdn` (jsDelivr; tests point it at a local server).
The CLI's `quiri add` and `quiri new` are in `bin/packages-cli.mjs`; the CLI lets a `file:` package's `.qi`
and `quiri.json` be read outside the program's folder. PUBLISHING.md is the authors' guide.
Not done yet: precompiled packages, an index, version resolution between packages.

## Type system rules worth knowing

- Indexing (`xs[i]`, `xs[a..b]`, `m[i, j]`, `m[i, ..]`): the parser makes an `index` node only when `[` touches the
  name (`attached()`); the checker (`indexed`) turns it into a call of `nth`, `slice`, `vat`, `vslice`, `charAt`,
  `substring`, `entry`, `row` or `column` by the indexed type, in place, wrapped in `let $ixN = …` unless the target is
  a plain name; `indexText` keeps what `$ixN` stands for, for messages, and `showExpr` prints `nth xs i` as `xs[i]`.
  Codegen and the verifier never see `index`. Bounds checks run through `$rt.ix`/`$rt.cut`.
- Blocks (`f x =` then indented `s = …` lines, then the result) are a token pass before parsing, `blockLets`
  (syntax.ts): `s = v` becomes `let s = v` with a virtual `in` where the next line at the same indentation starts.
  Only under a definition line or a line ending in `= : -> in then else (`, never under `X is C =`, class, instance, type
  or effect heads, whose indented lines are their own definitions, and never for a line inside a `{` opened on or below
  the line it sits under (a record's fields). Codegen, checker and verifier only see `let`.
- Definitions are written with `=` (`x = 1`, `f x y = …`); `defHead` (syntax.ts) says whether a line starts one: a name
  or a pattern, then only names, constructors, literals, brackets, commas and `..` before an `=` at depth 0 (so `x == y`,
  `let x = 1 in x` and `resume k with s = 1` are not). `:=` is no longer accepted: `blockLets` stops at it with a message
  saying what to write. A stray `=` in an expression gets the hint "to compare, write ==" (`compareHint`).
- Bounds on types (`0 < Num <= 1`, `Num > 0`) are parsed in `typeInner` (`boundBefore`, `boundAfter`) into the same
  `tref` as `where it …`; `boundedType` (types.ts) prints facts back in this form. `Num<m>` needs the `<` attached.
  Chained comparisons (`a < b <= c`) become `a < b && b <= c` in the parser (the middle cloned).

- Units and sizes are index types: `Num<m/s>`, `Vec n a`, `Matrix r c`, `Size n`.
- `Size n` unifies with `Num` by dropping the index; the `Num` must then have no unit.
- A number passed where a `Size` is expected becomes the size index when it is static (a literal,
  or a constant defined from literals with + - * / %, tracked in `Checker.constants`); otherwise
  it is an unknown size (a fresh skolem).
- Size ± Size or ± a known number gives a Size; Size × known number scales it; other arithmetic
  with a Size gives Num.
- `vfill : Size n -> a -> Vec n a`, `vgen : Size n -> (Num -> a) -> Vec n a`,
  `vsize : Vec n a -> Size n`. `matchSize a b` forces equal sizes (also passed through on GPU).
- These are index types and refinements, not full dependent types. Don't claim otherwise.

## GPU path

- `gpu.repeat n step state toMsg`, `gpu.run`, `gpu.benchmark`, `gpu.processor`, `gpu.status`.
- The planner turns a step function into WGSL passes: lets become passes, records hold structure;
  it handles vzip/vmap/vzip3/vzip4 lambdas, if→select, math, `^` (squares specialised), mulSparse
  as an inline CSR loop, matchSize. It inlines the program's helpers; scalar leaves become uniforms.
- Uniforms are packed into one `var<uniform> u: array<vec4<f32>, N>` (`u[k>>2][k&3]`, always touch
  `u[0]`). A sparse matrix is one u32 buffer `[io, vo, ptr(n+1), idx, val bits]`.
- At most 8 storage buffers per pass (`maxStorageBuffersPerShaderStage`): big sums must be split.
  The runtime checks this and falls back to the CPU.
- The planner refuses a step when a local name shadows a global or a lambda parameter would be
  captured on substitution: rename.
- Test WebGPU headless: Chrome with `--enable-unsafe-webgpu --enable-features=Vulkan
  --use-angle=swiftshader --use-webgpu-adapter=swiftshader` on an http://127.0.0.1 page.
  `globalThis.$quirigpu` exposes `check(k)` and `stats`. See `examples/test/probe-gpu.mjs`; for the CPU
  fallback on a phone-sized page without a GPU, `examples/test/probe-cpu.mjs`.
  Known agreement GPU vs CPU: double slit ~1e-8, wind tunnel 7e-7, apartment 2.8e-7.

## Moving a library from JavaScript to quiri

Write it in `src/libs/<name>/`, remove its BUILTINS entries, runtime code and DOCS lines, check that
`npm test` and the notebooks pass, and compare speed with the old version (a session timing each
function on a million values). Code generation outside built apps: a one-stage list pipeline
(`sum (map f xs)`, also over `zip xs ys`) becomes one loop, with plain-number arithmetic inlined in the
loop body and everything else through `$ar` (so derivatives still work). Write library code so the
pipeline is visible (`sum (map f (zip xs ys))`, not a `let` for the zip). stats went from slower to
faster than its old JavaScript this way (variance 28 -> 8 ms, correlation 59 -> 37 ms on 1e6 values).

A function that calls itself in tail position (the branches of if and match, the body of let) compiles
to a loop (codegen `tailLoop`), in notebooks, `quiri run` and built apps alike: no stack overflow, and
functions made in a round keep that round's values.

Which libraries stay JavaScript, and why (checked 2026-12-30):
- tables: reflection over field names (`r[l]`, grouping by any key, record merging); the checker types
  these verbs by special rule.
- optics: `lens .a.b` builds a setter from a field path; the combinators would need an exported raw
  constructor that breaks the One/Many guarantee.
What would change this: a way to talk about field names that the type system can check.

bayes moved once handlers became fast enough (libs/bayes): every method is a few handlers for Sample and
Factor over the model, on primitives in lib.json (random numbers, reading a distribution, hide/reveal to
keep draws of different types in one trace, merge). Against its old JavaScript (best of 16 runs) the
results are identical, except hmc's last bits (it sums draws and factors in another order); times:
importance, mhMass, hmc, evidence equal; enumerate, rmsmc, smc, mh on 16 draws 1.15-1.25x; mh on one
draw 1.45x (9 against 6 ms). `node test/bench-bayes.mjs` measures them.

Building lists: in a tail loop (above), a parameter used only as `append acc ys` in the call of itself
(or an `if` choosing between that and `acc`), or returned as it is, is copied once and then added to in
place (codegen `builders`): linear time. A library's own primitives go in its lib.json (`primitives`:
name -> type and JavaScript): known to the checker only while the library compiles, so no notebook can
call them. lazy (libs/lazy) is written this way on three primitives (delaySeq, uncons, stop); against its old
JavaScript (best of 15 runs): mapSeq 1.7x faster, takeWhile, firstWhere and settle equal, prefix,
filterSeq and scanSeq 1.1-1.25x slower.

What made compiled quiri fast (all outside built apps too):
- constructor values keep their fields in the object, `{ $: "Some", _0: x }` (one allocation, not an
  object plus an array); a full constructor application is built in place, without a call (the
  session passes `ctorArity`, since effect operations are capitalised too)
- a definition with two or more simple parameters has one uncurried body (`f$u`) and a curried
  wrapper; its calls of itself with every argument go to `f$u` (no partial application per call)
- everywhere, + - * / < > <= >= == go through small runtime helpers (`$ar.nadd` …, ad.js): plain numbers in
  place, anything else on to `$ar`; the engine inlines them (not the general `$ar.add`), and the code stays
  short (an arrow function written out at each use was 3x slower and 23% larger). First only in loops; using
  them in every function took recursion (fib) from 2.3x to 1.2x JavaScript and a match in a fold from 2.0x
  to 0.7x
- a tail loop whose parameters stay plain numbers (built from literals and themselves with + - * /, and used
  in arithmetic) gets a plain copy, entered when one check before the loop finds them numbers (codegen
  `plainParams`): within 1.0-1.4x of hand-written JavaScript. Dual numbers take the general loop. Only made
  when the copy is under 3000 characters and at most 75% of the general body (arithmetic dominates)
- runtime code that reads constructor fields uses `v._0`, `v._1` (or `rt.ctorArgs(v)`)
- a call of another definition with every argument uses its uncurried form (`f.u(a, b)`; the session
  keeps `arities`); `length`, `nth` and checks the prover left are done in place unless the user
  defined the name again (GenEnv `builtin`)
- a handler clause that resumes in some branches
  and stops in others is mode 3 (the stopping branches return `$rt.stops(v)`), not a replayed general
  clause; a state list that starts as `[]` and is only ever `append`ed to in updates is pushed to
- `sum` over a list or range whose map stages are plain arithmetic on the element (+ - * /, ^ with a
  number written in the code) gets a plain copy of its loop with its own total (`plainSum`), run while each
  element is a plain number (checked before any stage runs); at the first that is not, the general loop takes
  over from that element. A total kept apart from the general loop's stays unboxed: 4x faster
- `foldl` with a lambda becomes a loop with the lambda's body in it, also with no map or filter before it: the
  builtin's call of the function is one call site shared by all of a session's folds, which the engine cannot
  specialise
- a function whose body is a match or a let is written as statements (`x=>{const $0=x;if(…){return …}}`,
  `bodyStmts`), not as a function made and called inside it; not while %why traces
- measure with the best of many runs: single timings here vary by 20-30%

## Pitfalls

- `+` on record fields defaults to Num: pin vector fields with `matchSize like`.
- Never `Math.max(...xs)`, `Math.min(...xs)` or `push(...xs)` over data in runtime or library code: every value
  goes on the stack, and phones and workers overflow at some thousands. Use `rt.lo`/`rt.hi` or a loop.
  `check:notebooks` runs with `--stack-size=100` to catch this.
- Lists are arrays: `[y, ..rest]` in a pattern and `[x, ..xs]` in an expression copy the list, so a
  recursion that walks or builds a long list that way is quadratic. Use map, filter, foldl, sum
  (fused into loops) or range where you can.
- Definitions are in page order in notebooks; in apps a name must be defined before a value uses it.
- Don't leave headless Chrome processes running after a browser test.
- `build-vendor.mjs` needs network access to npm (simple-statistics, apache-arrow).
- The preview host of the site allows 512 files; the build removes unneeded files (among them the 90
  per-plugin settings schemas: JupyterLite reads only `all.json` and `all_federated.json`) and fails above
  512 (452 with both extensions). Module runtimes, libraries and help texts are files of their own in the kernel.
- The companion extensions jupyterlab-mobile and jupyterlab-reactive are not in this repository, built or
  otherwise: `site/fetch-extensions.sh` downloads their wheels from PyPI into `site/_build/ext` (skipped while
  they are not published) and `site/build.sh` includes them; `SITE_EXTENSIONS="path ..."` adds local
  labextension folders or wheels. The site works without them.
- The site is built with JupyterLite 0.10 (alpha, pinned exactly: `jupyterlite-core==0.10.0a1`; `site/build.sh` and
  `build-test-site.sh` stop with any other version, since a 0.8 build silently lacks JupyterLab's debugger), which routes
  debug requests, ships JupyterLab's debugger and gives xeus-python real pauses. Its JupyterLab renders only
  the cells on screen, so `site/test/smoke.mjs` counts cells, runs and errors from the notebook model, not
  the page; and like every headless test here it needs focus emulation, or `notebook:run-all-cells` may find
  no current notebook.
