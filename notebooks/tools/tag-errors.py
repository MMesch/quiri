"""Tag the cells that fail on purpose with 'raises-exception', so Run all carries on past them.

A code cell is tagged when the markdown cell before it (with only code cells in between) says
that it fails on purpose. JupyterLab then runs it with stop_on_error off.
"""
import json
import sys

for path in sys.argv[1:]:
    nb = json.load(open(path))
    marked, tagged = False, 0
    for cell in nb['cells']:
        if cell['cell_type'] == 'markdown':
            marked = 'on purpose' in ''.join(cell['source'])
            continue
        tags = [t for t in cell['metadata'].get('tags', []) if t != 'raises-exception']
        if marked:
            tags.append('raises-exception')
            tagged += 1
        if tags:
            cell['metadata']['tags'] = tags
        else:
            cell['metadata'].pop('tags', None)
    json.dump(nb, open(path, 'w'), indent=1, ensure_ascii=False)
    print(path, tagged)
