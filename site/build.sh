#!/usr/bin/env bash
# Build the notebook site: the kernel, the notebooks' import cells and tags, then JupyterLite.
# The result is site/_build/app, a static folder any web server can host.
# Needs node 22, and python with jupyterlab 4.6 and jupyterlite-core (see CLAUDE.md).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/.." && pwd)"
bash "$root/build.sh"
node "$root/notebooks/tools/add-imports.mjs" "$root"/notebooks/content/*.ipynb > /dev/null
python3 "$root/notebooks/tools/tag-errors.py" "$root"/notebooks/content/*.ipynb > /dev/null
python3 "$root/notebooks/tools/types-on.py" "$root"/notebooks/content/{intro,effects,units,proofs,laws,curry-howard}.ipynb > /dev/null
work="$here/_build/lite"; app="$here/_build/app"
rm -rf "$work" "$app"; mkdir -p "$work"
cp "$here/jupyter-lite.json" "$work/"
cat > "$work/jupyter_lite_config.json" <<EOF
{
  "LiteBuildConfig": {
    "apps": ["lab"],
    "contents": ["$root/notebooks/content"],
    "output_dir": "$app",
    "no_sourcemaps": true,
    "federated_extensions": [
      "$root/packages/jupyter/qurio_kernel/labextension",
      "$root/packages/jupyterlite/jupyterlite_qurio_kernel/labextension",
      "$here/third_party/jupyterlab_mobile-0.6.0-py3-none-any.whl"
    ]
  }
}
EOF
(cd "$work" && jupyter lite build > "$work/build.log" 2>&1) || { tail -30 "$work/build.log"; exit 1; }
cp "$here/boot.js" "$here/qurio-cells.js" "$here/index.html" "$app/"
# files the site does not need: fewer files to host
rm -f "$app"/build/*.eot "$app"/build/*.ttf "$app/jupyterlite.schema.v0.json" "$app/lab/package.json" "$app/package.json" "$app"/rspack.config*.js "$app/service-worker.js"
rm -rf "$app/doc/tree" "$app/doc/workspaces" "$app/lab/tree" "$app/lab/workspaces"
echo "built site/_build/app: $(find "$app" -type f | wc -l) files"
