#!/usr/bin/env bash
# A JupyterLite test site for the browser tests in site/test (debug-lite, jupyterlab-debugger, mobile-debugger, worker-host):
# quiri's two extensions from this checkout, any further extensions given (labextension folders or wheels, such
# as jupyterlab-mobile's), a test notebook quiri.ipynb and a module file geo.qi. Build quiri first (npm run build).
#   bash site/test/build-test-site.sh OUT [EXTENSION...]
#   python3 -m http.server 8811 -d OUT &   node site/test/jupyterlab-debugger.mjs 8811
# Needs python with jupyterlab 4.6 and jupyterlite-core 0.10 (the debuggers need 0.10).
set -euo pipefail
# the site needs JupyterLite 0.10 (JupyterLab's debugger, debug requests); an older one builds a site without them
lite=$(jupyter lite --version 2>/dev/null || echo none)
case "$lite" in 0.10.*) ;; *) echo "jupyterlite-core 0.10 is needed (found $lite): pip install 'jupyterlite-core==0.10.0a1'" >&2; exit 1 ;; esac
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"
out="$(realpath -m "$1")"; shift
work="$(mktemp -d)"
exts="\"$root/packages/jupyterlite/jupyterlite_quiri_kernel/labextension\", \"$root/packages/jupyterlab/quiri_jupyterlab/labextension\""
for k in "$@"; do exts="$exts, \"$(realpath "$k")\""; done
mkdir -p "$work/content"
python3 - "$work/content/quiri.ipynb" <<'PY'
import json, sys
cells = ["x := 2", "y := x * 10", "z := y + 1", "print (show z)", "w := 5"]
json.dump({"nbformat": 4, "nbformat_minor": 5,
           "metadata": {"kernelspec": {"name": "quiri", "display_name": "quiri", "language": "quiri"}},
           "cells": [{"cell_type": "code", "id": f"c{i + 1}", "metadata": {}, "execution_count": None,
                      "outputs": [], "source": s} for i, s in enumerate(cells)]}, open(sys.argv[1], "w"), indent=1)
PY
# a module file beside the notebook (worker-host.mjs imports it)
printf 'module geo (area)\narea : Num -> Num\narea r := r * r * 3\n' > "$work/content/geo.qi"
cat > "$work/jupyter-lite.json" <<JSON
{ "jupyter-lite-schema-version": 0, "jupyter-config-data": { "exposeAppInBrowser": true } }
JSON
cat > "$work/jupyter_lite_config.json" <<JSON
{ "LiteBuildConfig": { "apps": ["lab"], "contents": ["$work/content"], "output_dir": "$out",
  "no_sourcemaps": true, "federated_extensions": [$exts] } }
JSON
rm -rf "$out"
(cd "$work" && jupyter lite build > build.log 2>&1) || { tail -30 "$work/build.log"; exit 1; }
# jupyter lite build may leave the site's settings out of its output: put them back
python3 - "$out" <<'PY'
import json, os, sys
for p in [os.path.join(sys.argv[1], 'jupyter-lite.json'), os.path.join(sys.argv[1], 'lab', 'jupyter-lite.json')]:
    if os.path.exists(p):
        d = json.load(open(p)); d.setdefault('jupyter-config-data', {})['exposeAppInBrowser'] = True
        json.dump(d, open(p, 'w'), indent=1)
PY
echo "built $out"
