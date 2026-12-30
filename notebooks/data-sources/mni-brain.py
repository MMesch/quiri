"""The MNI ICBM152 2009a brain template as a Zarr v3 store for the 3D notebook.

Source: the T1-weighted average and the grey and white matter probability maps of the ICBM 2009a
nonlinear symmetric template, as shipped in nilearn (nilearn/datasets/data/mni_icbm152_*_tal_nlin_sym_09a
_converted.nii.gz). An average of the MRI scans of 152 healthy adults, registered to each other.
Fonov et al., NeuroImage 47, S102 (2009) and NeuroImage 54, 313 (2011); Collins et al. (1999).

Copyright (C) 1993-2009 Louis Collins, McConnell Brain Imaging Centre, Montreal Neurological Institute,
McGill University. Permission to use, copy, modify, and distribute this software and its documentation
for any purpose and without fee is hereby granted, provided that the above copyright notice appear in
all copies. The authors and McGill University make no representations about the suitability of this
software for any purpose. It is provided "as is" without express or implied warranty.

Processing: 1 mm voxels averaged over blocks of 3 x 3 x 3 (3 mm voxels), stored as bytes (0-255);
coordinates in millimetres in MNI space (x: left to right, y: back to front, z: down to up).
Usage: python3 mni-brain.py <nilearn data folder> <out.zarr>
Then the store is written once more as one JSON file of references with the chunks inlined in base64
(the fsspec/kerchunk reference format, version 1), <out.zarr>.json, which readZarr reads as one file.
"""
import sys, os, json, gzip
import numpy as np, nibabel as nib

src, out = sys.argv[1], sys.argv[2]
B = 3
vols = {}
for name in ['t1', 'gm', 'wm']:
    im = nib.load(os.path.join(src, f'mni_icbm152_{name}_tal_nlin_sym_09a_converted.nii.gz'))
    d = im.get_fdata()
    n = [s // B for s in d.shape]
    d = d[:n[0] * B, :n[1] * B, :n[2] * B].reshape(n[0], B, n[1], B, n[2], B).mean(axis=(1, 3, 5))
    vols[name] = np.clip(np.round(d), 0, 255).astype(np.uint8)
    aff = im.affine
shape = vols['t1'].shape
coords = {a: (aff[i, 3] + aff[i, i] * (np.arange(shape[i]) * B + (B - 1) / 2)).astype(np.float64) for i, a in enumerate('xyz')}
chunk = [16, shape[1], shape[2]]
os.makedirs(out, exist_ok=True)
meta = {}
def array(name, data, dims, chunks, attrs):
    dt = {'uint8': 'uint8', 'float64': 'float64'}[str(data.dtype)]
    m = {'zarr_format': 3, 'node_type': 'array', 'shape': list(data.shape), 'data_type': dt,
         'chunk_grid': {'name': 'regular', 'configuration': {'chunk_shape': chunks}},
         'chunk_key_encoding': {'name': 'default', 'configuration': {'separator': '/'}},
         'fill_value': 0, 'codecs': [{'name': 'bytes', 'configuration': {'endian': 'little'}}, {'name': 'gzip', 'configuration': {'level': 6}}],
         'attributes': attrs, 'dimension_names': dims}
    os.makedirs(os.path.join(out, name), exist_ok=True)
    json.dump(m, open(os.path.join(out, name, 'zarr.json'), 'w'), indent=1)
    meta[name] = m
    nc = [-(-data.shape[i] // chunks[i]) for i in range(data.ndim)]  # chunks along each dimension
    for ix in np.ndindex(*nc):
        sl = tuple(slice(ix[i] * chunks[i], (ix[i] + 1) * chunks[i]) for i in range(data.ndim))
        block = np.zeros(chunks, dtype=data.dtype); part = data[sl]; block[tuple(slice(0, s) for s in part.shape)] = part
        p = os.path.join(out, name, 'c', *map(str, ix)); os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, 'wb').write(gzip.compress(block.tobytes(order='C'), 6))
for a in 'xyz':
    array(a, coords[a], [a], [len(coords[a])], {'units': 'mm'})
array('t1', vols['t1'], ['x', 'y', 'z'], chunk, {'long_name': 'T1-weighted MRI signal, average of 152 adults (0-255)'})
array('gm', vols['gm'], ['x', 'y', 'z'], chunk, {'long_name': 'probability of grey matter (0-255 for 0-1)'})
array('wm', vols['wm'], ['x', 'y', 'z'], chunk, {'long_name': 'probability of white matter (0-255 for 0-1)'})
json.dump({'zarr_format': 3, 'node_type': 'group', 'attributes': {'source': 'MNI ICBM152 2009a nonlinear symmetric template, 3 mm', 'copyright': 'Copyright (C) 1993-2009 Louis Collins, McConnell Brain Imaging Centre, Montreal Neurological Institute, McGill University'},
           'consolidated_metadata': {'kind': 'inline', 'must_understand': False, 'metadata': meta}}, open(os.path.join(out, 'zarr.json'), 'w'), indent=1)
print(shape, {k: (int(v.min()), int(v.max())) for k, v in vols.items()}, {a: (coords[a][0], coords[a][-1]) for a in 'xyz'})

import base64
refs = {}
for root, _, files in sorted(os.walk(out)):
    for f in sorted(files):
        full = os.path.join(root, f); key = os.path.relpath(full, out)
        data = open(full, 'rb').read()
        refs[key] = json.loads(data) if f == 'zarr.json' else 'base64:' + base64.b64encode(data).decode()
json.dump({'version': 1, 'refs': refs}, open(out.rstrip('/') + '.json', 'w'), separators=(',', ':'))
