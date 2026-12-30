#!/usr/bin/env bash
# Write every notebook in notebooks/content from its generator (make-*.py), then refresh the
# import cells, the tags of cells that fail on purpose, and the cells that show types.
# The generators are the source: never edit a notebook in content/ by hand.
# Needs the compiler built first (cd packages/quiri && npx tsc), since add-imports reads its lib/.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; c="$here/content"
for g in "$here"/make-*.py; do
  name="$(basename "$g" .py)"; name="${name#make-}"
  if [ "$name" = proofs ]; then python3 "$g" "$c" > /dev/null   # writes proofs.ipynb and laws.ipynb
  else python3 "$g" "$c/$name.ipynb" > /dev/null; fi
done
node "$here/tools/add-imports.mjs" "$c"/*.ipynb > /dev/null
python3 "$here/tools/tag-errors.py" "$c"/*.ipynb > /dev/null
python3 "$here/tools/types-on.py" "$c"/{intro,effects,units,proofs,laws,curry-howard}.ipynb > /dev/null
echo "notebooks written: $(ls "$c"/*.ipynb | wc -l)"
