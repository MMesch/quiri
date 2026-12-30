# quiri

quiri is a small typed functional language for notebooks and the browser, in the spirit of
PureScript and Elm. It compiles to JavaScript inside the page, so a notebook runs with no server:
the compiler, the kernel and the notebooks all load as static files.

What the language has:

- **Type inference** (Hindley–Milner) with row-typed records and data-frame verbs on them.
- **Effects** in the style of Koka: effects declared like types, handlers as ordinary functions.
- **Units and sizes in types**: `Num m/s`, `Vec n Num`, `Size n` with size arithmetic, checked
  at compile time.
- **Refinement types, laws and proofs**: facts proved by a small solver, checked at run time when
  it can't prove them, or tested on random values.
- **Light type classes**, lazy sequences, automatic differentiation (forward and reverse, unit-aware).
- **Libraries** for tables and plots, Arrow and Zarr data, gridded data, Bayesian inference,
  sparse matrices and FEM, optics, 3D views.
- **Apps** in the Elm style (`ui` module), built to a single page with `quiri build`, with a GPU
  path: a step function written in plain quiri is turned into WebGPU compute passes, with a CPU
  fallback that gives the same answers.

quiri itself does not depend on Jupyter: the compiler, the runtime and the command line work alone.
For notebooks there is a kernel for any Jupyter server (JupyterLab, Notebook, VS Code), which runs
quiri in Node.js, and one for [JupyterLite](https://jupyterlite.readthedocs.io), which runs it in the
browser. The notebook site uses JupyterLite. It can include two companion extensions, jupyterlab-mobile (a
phone-friendly layout) and jupyterlab-reactive (re-runs the cells a change reaches): the site build
downloads them from PyPI once they are published there, and builds without them until then.

## Demo

Once GitHub Pages is turned on for the repository (Settings > Pages > Source: GitHub Actions), every
push to `main` publishes the demo site:

- the notebooks, in JupyterLite: https://mmesch.github.io/quiri/
- the example apps: https://mmesch.github.io/quiri/apps/

Build the same site locally with `bash site/build.sh --apps` (into `site/_build/app`).

## Layout

| Folder | What is in it |
|---|---|
| `packages/quiri` | `quiri` on npm: the compiler, the language service, the runtime, the `ui`/`gpu`/`space` renderers and the `quiri` command line. No Jupyter code. |
| `packages/jupyter` | `quiri-kernel` on PyPI (`quiri-jupyter` on npm): the kernel for Jupyter servers (Python with ipykernel, running quiri in Node.js) and the JupyterLab extension (the editor features and the renderers for apps and 3D views). |
| `packages/jupyterlite` | `jupyterlite-quiri-kernel`: the kernel for JupyterLite, which runs quiri in the browser. |
| `notebooks` | The notebook generators (`make-*.py`), the generated notebooks and their data (`content/`), and the scripts that made the data files (`data-sources/`). |
| `examples` | Apps written in quiri: double slit, wind tunnel, apartment ventilation, viruses in 3D, echoes (finding a cave by its seismic echoes), penguins. |
| `site` | Everything that turns the notebooks into the static notebook site. |

## Getting started

Needs Node 22 and Python 3.11+ with JupyterLab 4.6 (`pip install "jupyterlab>=4.6,<4.7" "jupyterlite-core==0.10.0a1"`; JupyterLite 0.10 is what lets debuggers work in the browser).

```sh
npm install
npm run build          # vendored packages, compiler, both kernels and the JupyterLab extension
npm test               # unit tests and the Jupyter kernel tests
npm run check:notebooks  # run every notebook; only the cells meant to fail may fail
```

Run or build a quiri program from the command line:

```sh
node packages/quiri/bin/quiri.mjs run file.qi
node packages/quiri/bin/quiri.mjs check examples/wind-tunnel/main.qi
node packages/quiri/bin/quiri.mjs build examples/double-slit/main.qi -o out/double-slit
```

Use quiri in Jupyter (after the build; needs Node.js 18 or later where the kernel runs):

```sh
pip install ./packages/jupyter     # the kernel spec and the JupyterLab extension
jupyter lab
```

In a Jupyter server, interactive apps and 3D views show a note instead: they run in the browser, in
JupyterLite or as an app built with `quiri build`. Everything else (values, tables, charts, errors,
completion, types on hover) works as in JupyterLite.

Build the notebook site into `site/_build/app` and serve it locally:

```sh
npm run site
python3 site/test/serve.py 8771 eval sameorigin   # then open http://127.0.0.1:8771/
```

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

The code is under the BSD 3-Clause License (see `LICENSE`). The data files in `notebooks/content`
have their own licences and sources, listed in `DATA-LICENSES.md`. Bundled third-party code is
listed in `NOTICE`; built apps carry a `THIRD-PARTY-LICENSES.txt`. Security notes are in
`SECURITY.md`.
