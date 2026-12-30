#!/usr/bin/env bash
# Download the companion JupyterLab extensions the notebook site can include, from PyPI:
#   jupyterlab-mobile    a phone-friendly layout
#   jupyterlab-reactive  re-runs the cells a change reaches
# Neither is needed: quiri works without them, and site/build.sh builds the site with whichever are here.
# Nothing built is kept in this repository: the wheels are fetched at build time.
#
#   bash site/fetch-extensions.sh
#
# One that is not on PyPI (not published yet) or cannot be downloaded (offline) is skipped with a notice.
# To try a local build instead, give site/build.sh its folder or wheel: SITE_EXTENSIONS="path ..." (see there).
# The result: site/_build/ext/*.whl, which site/build.sh picks up.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
ext="$here/_build/ext"
rm -rf "$ext"; mkdir -p "$ext"
for req in jupyterlab-mobile jupyterlab-reactive; do
  if python3 -m pip download --quiet --no-deps --only-binary :all: --dest "$ext" "$req" > "$ext/pip.log" 2>&1; then
    echo "fetch-extensions: $(cd "$ext" && ls -t ./*.whl | head -1 | sed 's|^\./||')"
  else
    echo "fetch-extensions: skipped $req: not on PyPI (or offline)"
  fi
done
rm -f "$ext/pip.log"
