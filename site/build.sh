#!/usr/bin/env bash
# Build the notebook site: the kernel, the notebooks' import cells and tags, then JupyterLite.
# The result is site/_build/app, a static folder any web server can host.
#   bash site/build.sh            the notebook site
#   bash site/build.sh --apps     and the example apps under apps/ (the GitHub Pages site)
# Needs node 22, and python with jupyterlab 4.6 and jupyterlite-core (see AGENTS.md).
# Companion extensions (jupyterlab-mobile, jupyterlab-reactive) are optional: the wheels that
# site/fetch-extensions.sh put in site/_build/ext, and any labextension folders or wheels listed in
# SITE_EXTENSIONS (space-separated paths), are included.
set -euo pipefail
# the site needs JupyterLite 0.10 (JupyterLab's debugger, debug requests); an older one builds a site without them
lite=$(jupyter lite --version 2>/dev/null || echo none)
case "$lite" in 0.10.*) ;; *) echo "jupyterlite-core 0.10 is needed (found $lite): pip install 'jupyterlite-core==0.10.0a1'" >&2; exit 1 ;; esac
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/.." && pwd)"
bash "$root/build.sh"
c="$root/notebooks/content"; nbs=("$c"/*.ipynb "$c"/*/*.ipynb)
python3 "$root/notebooks/tools/fix-links.py" "${nbs[@]}" > /dev/null
node "$root/notebooks/tools/add-imports.mjs" "${nbs[@]}" > /dev/null
python3 "$root/notebooks/tools/tag-errors.py" "${nbs[@]}" > /dev/null
python3 "$root/notebooks/tools/types-on.py" "$c/intro.ipynb" "$c"/language/{effects,units,proofs,laws,curry-howard}.ipynb > /dev/null
work="$here/_build/lite"; app="$here/_build/app"
extra=""
for e in "$here"/_build/ext/*.whl ${SITE_EXTENSIONS:-}; do
  [ -e "$e" ] || continue
  extra="$extra,
      \"$(cd "$(dirname "$e")" && pwd)/$(basename "$e")\""
  echo "site: with $e"
done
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
      "$root/packages/jupyterlab/quiri_jupyterlab/labextension",
      "$root/packages/jupyterlite/jupyterlite_quiri_kernel/labextension"$extra
    ]
  }
}
EOF
(cd "$work" && jupyter lite build > "$work/build.log" 2>&1) || { tail -30 "$work/build.log"; exit 1; }
cp "$here/boot.js" "$here/quiri-cells.js" "$here/index.html" "$app/"
# files the site does not need: fewer files to host
rm -f "$app"/build/*.eot "$app"/build/*.ttf "$app/jupyterlite.schema.v0.json" "$app/lab/package.json" "$app/package.json" "$app"/rspack.config*.js "$app/service-worker.js"
rm -rf "$app/doc/tree" "$app/doc/workspaces" "$app/lab/tree" "$app/lab/workspaces"
# settings schemas: JupyterLite reads only the combined all.json (core) and all_federated.json (extensions);
# the 90 per-plugin copies beside them are never fetched (checked: themes, notebook and extension settings)
find "$app/build/schemas" -mindepth 1 -type f ! -name 'all*.json' -delete
find "$app/build/schemas" -mindepth 1 -type d -empty -delete
n=$(find "$app" -type f | wc -l)
echo "built site/_build/app: $n files"
# the preview host the site was first published on takes at most 512 files
[ "$n" -le 512 ] || { echo "site: $n files, more than the 512 the preview host allows" >&2; exit 1; }

# --apps: every example app, built with quiri build, under apps/<name>/, sharing one copy of the app
# script and its licence notices (apps/quiri-app.js), with an index page
if [ "${1:-}" = "--apps" ]; then
  mkdir -p "$app/apps"
  items=""
  for main in "$root"/examples/*/main.qi; do
    name="$(basename "$(dirname "$main")")"
    node "$root/packages/quiri/bin/quiri.mjs" build "$main" -o "$app/apps/$name" > /dev/null
    mv "$app/apps/$name/quiri-app.js" "$app/apps/quiri-app.js"
    mv "$app/apps/$name/THIRD-PARTY-LICENSES.txt" "$app/apps/THIRD-PARTY-LICENSES.txt"
    sed -i 's#src="quiri-app.js"#src="../quiri-app.js"#' "$app/apps/$name/index.html"
    case "$name" in
      apartment) title="Fresh air in an apartment (3D airflow)" ;;
      double-slit) title="The quantum double slit" ;;
      echoes) title="Echoes: find what is hidden from its echoes" ;;
      penguins-app) title="Palmer penguins" ;;
      viruses) title="Viruses in 3D" ;;
      wind-tunnel) title="Wind tunnel" ;;
      *) title="$name" ;;
    esac
    sed -i "s#<title>[^<]*</title>#<title>$title</title>#" "$app/apps/$name/index.html"
    items="$items<li><a href=\"$name/\">${title:-$name}</a> <span>· <a href=\"https://github.com/mmesch/quiri/tree/main/examples/$name\">source</a></span></li>"
  done
  cat > "$app/apps/index.html" <<HTML
<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>quiri apps</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1f2933}
h1{font-size:1.6rem}li{margin:.5rem 0}span,footer{color:#667}a{color:#1f6feb}</style></head>
<body><h1>quiri apps</h1>
<p>Apps written in <a href="https://github.com/mmesch/quiri">quiri</a> and built with <code>quiri build</code>. Each page compiles its program in your browser; the simulations use the GPU where the browser offers WebGPU.</p>
<ul>$items</ul>
<p><a href="../">The notebooks</a> (JupyterLite, in your browser)</p>
<footer>Third-party software in the apps: <a href="THIRD-PARTY-LICENSES.txt">licences</a>.</footer>
</body></html>
HTML
  echo "built $(ls -d "$app"/apps/*/ | wc -l) apps in site/_build/app/apps"
fi
