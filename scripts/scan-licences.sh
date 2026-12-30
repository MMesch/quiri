#!/usr/bin/env bash
# Scan the committed files with ScanCode Toolkit for licences and copyrights, and print a summary.
# Run before a release:   pip install scancode-toolkit && bash scripts/scan-licences.sh
# Expected: BSD-3-Clause for qurio's files; data credits (CC0, CC BY, CC BY-SA, the MNI notice)
# in DATA-LICENSES.md and the notebooks that cite them; the bundled packages' licences in NOTICE.
# Known false positives: "JSON" (the words "license" and ".json" side by side) and low-score "NCSA".
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
git -C "$root" archive HEAD | tar -x -C "$work"
scancode -l -c --info --strip-root -n 2 --timeout 120 --ignore package-lock.json --json-pp "$work.json" "$work" > /dev/null
python3 - "$work.json" <<'PY'
import collections, json, sys
files = [f for f in json.load(open(sys.argv[1]))['files'] if f['type'] == 'file']
by = collections.defaultdict(list)
for f in files:
    e = f.get('detected_license_expression_spdx')
    if e:
        by[e].append(f['path'])
print(f"{len(files)} files scanned")
for e, paths in sorted(by.items(), key=lambda x: -len(x[1])):
    print(f"{len(paths):4}  {e}\n      {', '.join(paths[:6])}{' ...' if len(paths) > 6 else ''}")
holders = sorted({c['copyright'] for f in files for c in f.get('copyrights', [])})
print("copyright statements:")
for h in holders:
    print("   ", h[:110])
PY
rm -rf "$work" "$work.json"
