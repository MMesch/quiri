#!/usr/bin/env bash
# Build everything: the qurio package (vendored packages, compiler, app script), then the Jupyter
# packages (the JupyterLab extension and kernel server, and the JupyterLite kernel).
# Needs Node 22, and Python with JupyterLab 4.6 for the extension builder.
set -euo pipefail
cd "$(dirname "$0")"
q=packages/qurio
[ -f $q/assets/qurio/npm/index.json ] && [ -f $q/assets/qurio/arrow.js ] || (cd $q && node build-vendor.mjs)
export JUPYTERLAB_CORE_PACKAGE=${JUPYTERLAB_CORE_PACKAGE:-$(${PYTHON:-python3} -c \
  'import jupyterlab, os; print(os.path.join(os.path.dirname(jupyterlab.__file__), "staging", "package.json"))')}
npm run build --workspace qurio
npm run build --workspace qurio-jupyter
npm run build --workspace jupyterlite-qurio-kernel
