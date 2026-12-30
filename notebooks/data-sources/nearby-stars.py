"""Stars within 20 parsecs of the Sun, from the HYG database v4.0 (astronexus/HYG-Database,
hyg/CURRENT/hygdata_v40.csv.gz), which combines the Hipparcos, Yale Bright Star and Gliese catalogues.
HYG is licensed CC BY-SA 4.0 (David Nash, astronexus.com); this extract is shared under the same license.

Kept: stars with a distance up to 20 pc and a colour index. Columns: name (proper name, or the
Gliese/HD/Hipparcos designation), x, y, z (parsecs, equatorial: x towards the vernal equinox, z towards
the north celestial pole), dist (pc), absmag (absolute visual magnitude), ci (B-V colour index), class (the letter of the spectral type,
or white dwarf; unknown when the catalogue has none).
Usage: python3 nearby-stars.py hygdata_v40.csv.gz out.csv
"""
import sys, csv, gzip, re
src, out = sys.argv[1], sys.argv[2]
rows = []
with gzip.open(src, 'rt') as f:
    for r in csv.DictReader(f):
        try:
            d = float(r['dist']); ci = float(r['ci'])
        except ValueError:
            continue
        if d > 20 or d >= 100000:
            continue
        name = r['proper'] or r['gl'].strip() or (('HD ' + r['hd']) if r['hd'] else ('HIP ' + r['hip']) if r['hip'] else 'HYG ' + r['id'])
        sp = r['spect'].strip()
        m = re.search('[OBAFGKM]', sp.upper())
        cls = 'white dwarf' if sp.upper().startswith(('D', 'WD')) else m.group(0) if m else 'unknown'
        rows.append({'name': name, 'x': r['x'], 'y': r['y'], 'z': r['z'], 'dist': r['dist'], 'absmag': r['absmag'], 'ci': r['ci'], 'class': cls})
with open(out, 'w', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
print(len(rows), 'stars')
