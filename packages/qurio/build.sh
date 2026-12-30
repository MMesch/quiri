#!/usr/bin/env bash
# Build the extension: vendored packages, TypeScript, labextension bundle, assets.
# Needs node and a Python environment with jupyterlab 4.6 (for the labextension builder).
set -euo pipefail
cd "$(dirname "$0")"
[ -f assets/qurio/npm/index.json ] && [ -f assets/qurio/arrow.js ] || node build-vendor.mjs
export JUPYTERLAB_CORE_PACKAGE=${JUPYTERLAB_CORE_PACKAGE:-$(${PYTHON:-python3} -c \
  'import jupyterlab, os; print(os.path.join(os.path.dirname(jupyterlab.__file__), "staging", "package.json"))')}
npm run build
