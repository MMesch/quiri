"""Write site/content/grids.ipynb: arrays with named dimensions, and Zarr files."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Grids: arrays whose dimensions have names

Weather, climate, images and simulations come as arrays with several dimensions: temperature by month, latitude and longitude. Most code identifies those dimensions by **position**: axis 0, axis 1, axis 2. Python's xarray made a simple observation: the data already has labels, so use them. Average "over months", not "over axis 0".

qurio goes one step further and puts the dimension names in the **type**. Averaging over a dimension the data doesn't have, or lining up two arrays along the wrong dimensions, is caught before anything runs. This notebook works through one real dataset, step by step.

**The data.** Air temperature near the ground over North America, from the NCEP/NCAR reanalysis of NOAA's Physical Sciences Laboratory, on a 2.5° grid. The original has four values a day for 2013–2014; this file holds the monthly means for 2014, computed with xarray from the copy in xarray's tutorial datasets. Temperatures are in kelvin. NCEP Reanalysis data provided by the NOAA PSL, Boulder, Colorado, USA, from [psl.noaa.gov](https://psl.noaa.gov).
""")

n.md(r"""
## Step 1: from a table to a grid

The file is a plain table, one row per month and place:
""")
n.code(r"""
rows <- readCsv "air2014.csv" ?
""")
n.md(r"""
`fromTable` turns it into a grid. The first argument says which columns are the dimensions, the second which one holds the values. Multiplying by `kelvin` gives the values their unit:
""")
n.code(r"""
air := fromTable { month = .month, lat = .lat, lon = .lon } (.air * kelvin) rows ?
air
""")
n.md(r"""
Read the type:

`Grid { lat : Num, lon : Num, month : Num } Num<K>`

* The record lists the **dimensions** by name, each with the type of its coordinates (here all numbers). It's written like a record because it is one: one grid cell's coordinates, `{ lat = 40, lon = 255, month = 1 }`.
* `Num<K>` is the type of the **values**: temperatures in kelvin.
* There is no axis order in the type. Dimensions have names, and the names are all you use.

12 months × 25 latitudes × 53 longitudes: 15,900 temperatures.
""")

n.md(r"""
## Step 2: reduce over a dimension, by name

`reduce .month mean air` averages over the months, for each place. The result has one dimension fewer, and the type says which:
""")
n.code(r"""
annual := reduce .month mean air ?
""")
n.md(r"""
`Grid { lat : Num, lon : Num } Num<K>`: `month` is gone. The values are still in kelvin. A map of the year's mean temperature (dividing by `kelvin` gives plain numbers for the colour scale):
""")
n.code(r"""
plot [heat .at.lon .at.lat (.value / kelvin) (cells annual)]
  |> titled "Mean air temperature, 2014" "NCEP/NCAR reanalysis, 2.5° grid"
  |> xLabel "longitude (°E)" |> yLabel "latitude (°N)" |> zLabel "K"
""")
n.md(r"""
`cells` lists the grid's cells as rows, `{ at = { lat, lon }, value }`, which is what charts take. Cold Arctic in the north, warm Gulf of Mexico and Caribbean in the south, and the Rockies colder than the plains at the same latitude.

Name a dimension the grid doesn't have, and the compiler says so before anything runs. There's no `time` here, only `month`. The next cell fails on purpose:
""")
n.code(r"""
reduce .time mean air
""")
n.md(r"""
With positions instead of names, the classic mistake is `mean(axis=1)` where `axis=0` was meant. It runs, gives an array of a plausible shape, and the numbers are wrong.
""")

n.md(r"""
## Step 3: combine two grids, matched by name

How much warmer or colder than its annual mean is each place in each month? That's `air - annual`. The two grids don't have the same dimensions: `annual` has no `month`. `combine` lines them up **by name**, and uses `annual`'s value for every month (this is called broadcasting):
""")
n.code(r"""
anomaly := combine (-) air annual ?
""")
n.md(r"""
The type says what happened: the result has all three dimensions, and the difference of two temperatures is still in kelvin. January 2014, compared with the year's mean. Blue is colder, red warmer:
""")
n.code(r"""
plot [diverging .at.lon .at.lat (.value / kelvin) (cells (pick .month 1 anomaly))]
  |> titled "January 2014, compared with the year's mean" "temperature difference"
  |> xLabel "longitude (°E)" |> yLabel "latitude (°N)" |> zLabel "K"
""")
n.md(r"""
Every place is colder than its yearly mean in January; the question is by how much. Winter is far stronger over the continent than over the oceans: water holds heat, so the coasts and the Gulf of Mexico barely change, while central Canada is about 21 K colder than its yearly mean.

Matching by name also means the order of the arguments doesn't matter for which values meet: `combine (-) annual air` pairs the same cells (it subtracts the other way round, of course). With positions, broadcasting pairs the *last* axes; if a grid is stored as (longitude, latitude) instead of (latitude, longitude), and both have the same length, the arithmetic silently pairs the wrong cells.

`pick .month 1` chose one month and removed the dimension. `pick` takes the nearest coordinate, so `pick .lat 40` works even if the grid has 40.0 or 39.9.
""")

n.md(r"""
## Step 4: other reductions, other dimensions

Average over longitude instead, and you have temperature by latitude and month: the seasons, from the tropics to the Arctic.
""")
n.code(r"""
zonal := reduce .lon mean air ?

plot [heat .at.month .at.lat (.value / kelvin) (cells zonal)]
  |> titled "Seasons by latitude, 2014" "mean over longitude"
  |> xLabel "month" |> yLabel "latitude (°N)" |> zLabel "K"
""")
n.md(r"""
Pick two places, and you have their seasons as time series. Denver (40°N, 105°W, which is 255°E) is far inland; Miami (25°N, 80°W, so 280°E) is by the sea:
""")
n.code(r"""
place lat lon := cells (pick .lat lat (pick .lon lon air)) ?

plot [ line .at.month (.value / kelvin) (place 40 255) |> named "Denver",
       line .at.month (.value / kelvin) (place 25 280) |> named "Miami" ]
  |> titled "Monthly mean air temperature, 2014" "inland and by the sea" |> xLabel "month" |> yLabel "K"
""")
n.md(r"""
`place : Num -> Num -> List { at : { month : Num }, value : Num<K> }`. After picking a latitude and a longitude, only `month` is left, and the type knows it.

A function can work on **any** grid that has a month dimension, whatever its others are:
""")
n.code(r"""
seasonalRange g := combine (-) (reduce .month maximum g) (reduce .month minimum g) ?

plot [heat .at.lon .at.lat (.value / kelvin) (cells (seasonalRange air))]
  |> titled "Warmest month minus coldest month, 2014" "the range of the seasons" |> xLabel "longitude (°E)" |> yLabel "latitude (°N)" |> zLabel "K"
""")
n.md(r"""
Its type: `Grid { month : a | r } Num<u> -> Grid { | r } Num<u>`. Give it a grid with a `month` dimension and any others (`| r`, "the rest"), in any unit `u`, and you get a grid with the others only, in the same unit. A grid without `month` is refused. The map shows the same thing as the time series, everywhere at once: a range of up to 46 K in northern Canada, under 2 K over the Caribbean. (Denver's range is 23 K, Miami's 8 K.)
""")

n.md(r"""
## Step 5: Zarr files

**Zarr** is a file format for large arrays, used by xarray and across climate and Earth science. An array is cut into **chunks**, each stored as its own small compressed file. A program reading part of the array fetches only the chunks it needs. That suits a browser: a notebook can open a large dataset on a web server and download a few chunks of it.

`writeZarr` stores grids as a Zarr store, one chunk per month here. It's a folder, `air2014.zarr`, which you'll see in the file browser:
""")
n.code(r"""
writeZarr "air2014.zarr" { air = air }
""")
n.md(r"""
`readZarr` opens a store without reading its values, only the description and the coordinates. The type comes from the file: dimension names, coordinate types, and the unit (stored as the array's `units` attribute):
""")
n.code(r"""
stored <- readZarr "air2014.zarr" ??
""")
n.md(r"""
`Stored { … } Num<K>`: a grid still in its file. `select` and `pick` work on it directly and still read nothing; they only narrow down what will be read. `load` reads, and says how much:
""")
n.code(r"""
july <- load (pick .month 7 stored.air) ??
""")
n.md(r"""
One chunk out of twelve: July only. Choosing places instead of months reads every chunk, because each chunk holds a whole month:
""")
n.code(r"""
west <- load (select .lon (it < 240) stored.air) ??
""")
n.md(r"""
How a store is chunked decides what's cheap to read. Here a map of one month is cheap, and the history of one place is not.

A stored grid can't be used as if it were in memory. Forgetting `load` is a type error, not a slow surprise. The next cell fails on purpose:
""")
n.code(r"""
reduce .month mean stored.air
""")
n.md(r"""
`readZarr` reads stores written by xarray and zarr-python, in the Zarr v3 and v2 formats, from this notebook's files or from a web address. Web servers have to allow it, as many cloud data stores do. Two limits for now: chunks must be uncompressed or gzip/zlib compressed (Python's zarr defaults, blosc and zstd, can't be read yet), and coordinates are numbers.

## In short

| you write | the type | it means |
|---|---|---|
| `fromTable { month = .month, lat = .lat } .air rows` | `Grid { lat : Num, month : Num } Num` | a table becomes a grid; the record names the dimensions |
| `reduce .month mean g` | `month` removed | aggregate over a dimension, by name |
| `reduce .time mean g` | error | a dimension the grid doesn't have |
| `combine (-) g annual` | the dimensions of both | matched by name; missing ones are broadcast |
| `pick .lat 40 g` | `lat` removed | the nearest coordinate |
| `select .lon (it < 240) g` | same dimensions | keep the coordinates that pass |
| `cells g` | `List { at : …, value : … }` | rows for charts and tables |
| `readZarr "x.zarr"` | `Stored { … } …` | a grid still in its file |
| `load (pick .month 7 s)` | `Grid { … } …` | read only the chunks needed |
""")
print(n.write(sys.argv[1]), 'cells')
