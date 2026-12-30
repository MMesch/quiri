"""Teaching notebooks show every type: put %types on at the top of their first code cell (idempotent)."""
import json, sys
for path in sys.argv[1:]:
    nb = json.load(open(path))
    cell = next(c for c in nb['cells'] if c['cell_type'] == 'code')
    src = ''.join(cell['source'])
    if not src.startswith('%types on'):
        cell['source'] = ('%types on\n' + src).splitlines(True)
        json.dump(nb, open(path, 'w'), indent=1, ensure_ascii=False)
    print(path)
