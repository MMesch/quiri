# Data in this repository

The files in `notebooks/content` and `examples/penguins-app` come from public sources. Each keeps its
own terms, which are not the BSD licence of the code. Entries marked **to verify** must be checked
before the repository is made public.

| File | Source | Terms |
|---|---|---|
| `penguins.csv` | Palmer Station penguins, Gorman, Williams & Fraser (2014), via the palmerpenguins R package (Horst, Hill & Gorman) | CC0 1.0 |
| `dimuons.csv` | CMS, *DoubleMu* 2011A dimuon events, CERN Open Data portal | CC0 1.0 (to verify the record) |
| `zmumu.csv` | CMS Z→μμ events, CERN Open Data portal | CC0 1.0 (to verify the record) |
| `union21.csv` | Union2.1 supernova compilation, Supernova Cosmology Project (Suzuki et al. 2012) | Public research data; cite Suzuki et al. 2012 (to verify) |
| `firas.csv` | COBE FIRAS monopole spectrum, Fixsen et al. 1996, NASA LAMBDA | US government work, public domain (to verify) |
| `hydrogen.csv` | NIST Handbook of Basic Atomic Spectroscopic Data | NIST data; public domain in the US, cite NIST (to verify) |
| `gw150914.csv` | LIGO GW150914 strain, LIGO Open Science Center tutorial files, whitened and band-passed by `data-sources/gw150914.py` | CC BY 4.0 (GWOSC); attribution to LIGO/Virgo (to verify) |
| `nearby-stars.csv` | HYG database v4.0, David Nash (astronexus), stars within 20 pc, by `data-sources/nearby-stars.py` | CC BY-SA 4.0; this extract under the same licence |
| `brain.zarr.json` | MNI ICBM152 2009a nonlinear symmetric template (via nilearn), reduced to 3 mm by `data-sources/mni-brain.py` | Permissive McGill licence, copyright notice kept in the script; cite Fonov et al. 2009, 2011 |
| `air2014.csv` | Air temperature, NCEP/NCAR reanalysis, NOAA Physical Sciences Laboratory (apparently the xarray tutorial subset) | NOAA data, public domain (to verify the exact source and subset) |

Data made by the notebooks or apps themselves (simulations, shapes, the virus models' layout) is
part of the code and under its licence. The virus models are simplified illustrations based on
published structures, not structure data.
