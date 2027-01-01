# Data in this repository

The data files in `notebooks/content` (beside the notebooks that read them, in its folders) and `examples/penguins-app` come from public sources. Each
keeps its own terms, which are not the BSD licence of the code. Anyone who copies a file should keep
its credit below.

| File | Source | Terms |
|---|---|---|
| `penguins.csv` | Palmer Station Antarctica LTER, Gorman, Williams & Fraser (2014), *PLoS ONE* 9(3): e90081, via the [palmerpenguins](https://allisonhorst.github.io/palmerpenguins/) package (Horst, Hill & Gorman 2020) | CC0 1.0 |
| `dimuons.csv` | CMS Collaboration, events with two muons from 2011 (DoubleMu 2011A), Thomas McCauley, [CERN Open Data record 5201](https://opendata.cern.ch/record/5201) | CC0 1.0. Neither CMS nor CERN endorses this work. |
| `zmumu.csv` | CMS Collaboration, Z to two muons from 2011, Thomas McCauley, [CERN Open Data record 5208](https://opendata.cern.ch/record/5208) | CC0 1.0. Neither CMS nor CERN endorses this work. |
| `gw150914.csv` | LIGO Hanford and Livingston strain around GW150914, from the Gravitational Wave Open Science Center tutorial files. **Changed:** whitened and band-passed by `notebooks/data-sources/gw150914.py`. | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Acknowledgement below. |
| `nearby-stars.csv` | Stars within 20 parsecs, extracted from the [HYG database v4.0](https://github.com/astronexus/HYG-Database) by David Nash (astronexus.com), by `notebooks/data-sources/nearby-stars.py` | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); this extract is shared under the same licence |
| `brain.zarr.json` | MNI ICBM152 2009a nonlinear symmetric template (Fonov et al., *NeuroImage* 47, S102, 2009 and 54, 313, 2011; Collins et al. 1999), reduced to 3 mm by `notebooks/data-sources/mni-brain.py` | Permissive licence of McGill University; its copyright notice is kept inside the file and in the script |
| `hydrogen.csv` | A few wavelengths and intensities of hydrogen lines from the NIST Atomic Spectra Database (NIST Standard Reference Database 78) and the NIST Handbook of Basic Atomic Spectroscopic Data | © U.S. Secretary of Commerce on behalf of the United States of America. All rights reserved. (NIST Standard Reference Data.) |
| `firas.csv` | COBE FIRAS monopole spectrum, Fixsen et al. 1996, *ApJ* 473, 576, from NASA's LAMBDA archive | US government work, public domain in the US |
| `union21.csv` | Union2.1 supernova compilation, Supernova Cosmology Project ([supernova.lbl.gov/union](https://supernova.lbl.gov/union)), Suzuki et al. 2012, *ApJ* 746, 85 | Published for others' cosmology fits; no licence stated. Cite Suzuki et al. 2012. |
| `air2014.csv` | Air temperature at the 0.995 sigma level, NCEP/NCAR Reanalysis 1, NOAA Physical Sciences Laboratory, via the xarray tutorial dataset `air_temperature` ([pydata/xarray-data](https://github.com/pydata/xarray-data)): the 2014 monthly means, made by `notebooks/data-sources/air2014.py` (reproduces the file exactly) | Public domain, no use restrictions. Acknowledgement below. |

## Acknowledgements the sources ask for

- **GWOSC:** This research has made use of data or software obtained from the Gravitational Wave
  Open Science Center (gwosc.org), a service of the LIGO Scientific Collaboration, the Virgo
  Collaboration, and KAGRA.
- **NOAA PSL:** NCEP Reanalysis data provided by the NOAA PSL, Boulder, Colorado, USA, from their
  website at https://psl.noaa.gov.
- **CERN Open Data:** please cite the DOI shown on each record page when publishing work that uses
  the CMS files.

Data made by the notebooks or apps themselves (simulations, shapes, the layout of the virus models)
is part of the code and under its licence. The virus models are simplified illustrations drawn from
published dimensions, not structure data.
