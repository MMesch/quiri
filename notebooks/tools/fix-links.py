"""Turn links to notebooks by name, as the generators write them ([the adjoint notebook](adjoint.ipynb)), into paths
from each notebook's folder to the other's (../science/adjoint.ipynb), using notebooks/folders.json.
Links that already have a folder in them are left alone, so running this twice changes nothing.

    python3 notebooks/tools/fix-links.py notebooks/content/intro.ipynb notebooks/content/*/*.ipynb
"""
import json
import os
import re
import sys

here = os.path.dirname(os.path.abspath(__file__))
folders = json.load(open(os.path.join(here, '..', 'folders.json')))['folders']
LINK = re.compile(r'\]\(([a-z0-9-]+)\.ipynb(#[^)]*)?\)')

for path in sys.argv[1:]:
    name = os.path.basename(path)[: -len('.ipynb')]
    here_folder = folders.get(name, '')

    def target(m):
        other = m.group(1)
        if other not in folders:
            return m.group(0)
        rel = os.path.relpath(os.path.join(folders[other], other + '.ipynb'), here_folder or '.')
        return f']({rel}{m.group(2) or ""})'

    nb = json.load(open(path))
    changed = 0
    for c in nb['cells']:
        if c['cell_type'] != 'markdown':
            continue
        src = ''.join(c['source']) if isinstance(c['source'], list) else c['source']
        new = LINK.sub(target, src)
        if new != src:
            changed += 1
            lines = new.split('\n')
            c['source'] = [l + '\n' for l in lines[:-1]] + [lines[-1]]
    if changed:
        json.dump(nb, open(path, 'w'), indent=1, ensure_ascii=False)
    print(name, changed)
