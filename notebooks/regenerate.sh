#!/usr/bin/env bash
# Write every notebook in notebooks/content from its generator (make-*.py), into its folder (folders.json), then
# fix the links between notebooks, refresh the import cells, the tags of cells that fail on purpose, and the cells
# that show types. The generators are the source: never edit a notebook in content/ by hand.
# Needs the compiler built first (cd packages/quiri && npx tsc), since add-imports reads its lib/.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; c="$here/content"
folder() { python3 -c "import json,sys; print(json.load(open('$here/folders.json'))['folders'].get(sys.argv[1], ''))" "$1"; }
for g in "$here"/make-*.py; do
  name="$(basename "$g" .py)"; name="${name#make-}"
  dir="$c/$(folder "$name")"; mkdir -p "$dir"
  if [ "$name" = proofs ]; then python3 "$g" "$dir" > /dev/null   # writes proofs.ipynb and laws.ipynb
  else python3 "$g" "$dir/$name.ipynb" > /dev/null; fi
done
all=("$c"/*.ipynb "$c"/*/*.ipynb)
python3 "$here/tools/fix-links.py" "${all[@]}" > /dev/null
node "$here/tools/add-imports.mjs" "${all[@]}" > /dev/null
python3 "$here/tools/tag-errors.py" "${all[@]}" > /dev/null
python3 "$here/tools/types-on.py" "$c/intro.ipynb" "$c"/language/{effects,units,proofs,laws,curry-howard}.ipynb > /dev/null
echo "notebooks written: ${#all[@]}"
