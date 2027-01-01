# quiri

quiri is a small typed functional language for data and science, in the spirit of PureScript and Elm.
It compiles to JavaScript, so a program runs in the browser or in Node.js with no server behind it.

```
import units (km, minute, hour)

type Shape = Circle Num | Rect Num Num

area s := match s with
  | Circle r -> pi * r ^ 2
  | Rect w h -> w * h

speed : Num<m> -> Num<s> > 0 -> Num<m/s>
speed d t := d / t

sum (map area [Circle 1, Rect 2 3])          -- 9.14159
speed (10 * km) (40 * minute) as km / hour   -- 15 km/hour
```

No type is written for `area`: it is inferred. `speed` says its units, and adding `10 * km + 40 * minute`
is refused with "the units m and s differ". `Num<s> > 0` is a fact the compiler proves where it can
and checks at run time where it can't.

What the language has:

- **Type inference** (Hindley–Milner) with row-typed records and data-frame verbs on them.
- **Effects** in the style of Koka: effects declared like types, handlers as ordinary functions.
- **Units and sizes in types**: `Num<m/s>`, `Vec n Num`, `Size n` with size arithmetic, checked
  at compile time.
- **Refinement types, laws and proofs**: facts proved by a small solver, checked at run time when
  it can't prove them, or tested on random values.
- **Light type classes**, lazy sequences, automatic differentiation (forward and reverse, unit-aware).
- **Modules**: a file beside the notebook is a module; its first line, `module geo (Box, make)`, says
  what it offers, and a type listed without its constructors is abstract. `stats.( sd xs / mean xs )`
  opens a module for one expression. Modules can be published on npm as quiri packages and used with
  `%add quiri-sorted` in a notebook or `quiri add` in a terminal ([PUBLISHING.md](PUBLISHING.md)).
- **Libraries** for tables and plots, Arrow and Zarr data, gridded data, Bayesian inference,
  sparse matrices and FEM, optics, 3D views.
- **Apps** in the Elm style (`ui` module), built to a single page with `quiri build`, with a GPU
  path: a step function written in plain quiri is turned into WebGPU compute passes, with a CPU
  fallback that gives the same answers.

## Getting started

Needs Node 22.

```sh
npm install
npm run build -w quiri    # the compiler, the runtime and the command line
node packages/quiri/bin/quiri.mjs run file.qi                   # run a program, print its values
node packages/quiri/bin/quiri.mjs check examples/wind-tunnel/main.qi   # types, units, proofs, laws
node packages/quiri/bin/quiri.mjs build examples/double-slit/main.qi -o out/double-slit   # an app as a web page
```

(quiri also runs in notebooks, which is how its tutorials are written: there are kernels for Jupyter and
for JupyterLite, in `packages/jupyter` and `packages/jupyterlite`, each with its own README.)

## Demo

Once GitHub Pages is turned on for the repository (Settings > Pages > Source: GitHub Actions), every
push to `main` publishes the demo site:

- the tutorials, as notebooks that run in the browser: https://mmesch.github.io/quiri/
- the example apps: https://mmesch.github.io/quiri/apps/

## Layout

| Folder | What is in it |
|---|---|
| `packages/quiri` | The language: the compiler, the language service, the runtime, the `ui`/`gpu`/`space` renderers and the `quiri` command line. |
| `packages/jupyter`, `packages/jupyterlite` | Notebook kernels: one for Jupyter servers, one that runs in the browser. |
| `packages/jupyterlab` | The JupyterLab extension (editor features, renderers for apps and 3D views), packaged for both kernels. |
| `notebooks` | The tutorials: their generators (`make-*.py`), the generated notebooks and their data (`content/`), and the scripts that made the data files (`data-sources/`). |
| `examples` | Apps written in quiri: double slit, wind tunnel, apartment ventilation, viruses in 3D, echoes (finding a cave by its seismic echoes), penguins. |
| `site` | The build of the demo site. |
| `bench` | Size and speed benchmarks, run in CI against a baseline. |

For the full build (both kernels and the demo site, which also need Python), the tests and the
conventions, see `AGENTS.md`.

## Status

quiri is an experiment, written quickly and tested mostly through its notebooks. The language will
change. Its type system has index types and refinements, not full dependent types; the units and
Curry–Howard notebooks explain what that means next to a proof assistant such as Lean.

## How it was made

quiri was built with the help of AI coding assistants (mostly Claude Opus), under the direction of
its author. `AGENTS.md` holds the working notes for anyone, person or assistant, changing the code.

The simulation apps (wind tunnel, apartment ventilation, echoes) and the virus models are
illustrations at low resolution, made to show the language. They are not validated engineering or
scientific tools.

## License

The code is under the BSD 3-Clause License (see `LICENSE`). The data files in `notebooks/content` (beside the notebooks that read them, in its folders)
have their own licences and sources, listed in `DATA-LICENSES.md`. Bundled third-party code is
listed in `NOTICE`; built apps carry a `THIRD-PARTY-LICENSES.txt`. Security notes are in
`SECURITY.md`.
