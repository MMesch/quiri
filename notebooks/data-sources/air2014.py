"""air2014.csv: monthly mean air temperature over North America in 2014, for the grids notebook.

Source: the xarray tutorial dataset "air_temperature" (https://github.com/pydata/xarray-data,
air_temperature.nc), which is a subset of the NCEP/NCAR Reanalysis 1 of the NOAA Physical Sciences
Laboratory: air temperature at the 0.995 sigma level, four values a day for 2013-2014, on a 2.5 degree
grid from 15N to 75N and 200E to 330E. NOAA data: public domain, no use restrictions.
Acknowledgement: NCEP Reanalysis data provided by the NOAA PSL, Boulder, Colorado, USA, from their
website at https://psl.noaa.gov.

Processing: the 2014 values averaged by month, rounded to 0.01 K. Running this on that file gives
air2014.csv exactly (checked 2026-12-30: all 15,900 values equal).

Usage: python3 air2014.py air_temperature.nc air2014.csv   (needs xarray and netCDF4)
"""
import csv
import sys

import xarray as xr

src, out = sys.argv[1], sys.argv[2]
air = xr.open_dataset(src).air.sel(time=slice("2014-01-01", "2014-12-31"))
monthly = air.groupby("time.month").mean("time")
with open(out, "w", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["month", "lat", "lon", "air"])
    for month in monthly.month.values:
        for lat in monthly.lat.values:
            for lon in monthly.lon.values:
                v = float(monthly.sel(month=month, lat=lat, lon=lon).values)
                w.writerow([int(month), f"{lat:g}", f"{lon:g}", f"{v:.2f}"])
print("written", out)
