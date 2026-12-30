"""Write site/content/optics.ipynb: optics on nested data, rows and columns; Apache Arrow in and out."""
import sys
from nbtools import NB

n = NB()
n.md("""
# Optics and Arrow: calibrating muons

An **optic** is a path into a value, made into a value itself: you can name it, compose it, and use it to read, replace or transform whatever it points at, without rebuilding the records around it by hand. **Apache Arrow** is the column format that pandas, Polars, R, DuckDB and Spark share; quiri reads and writes it, and its nested columns (Arrow *structs*) are quiri's nested records.

The task: take the 10,583 Z-boson candidates from the [particles notebook](particles.ipynb), correct every muon's momentum by the calibration that notebook's fit suggests, check the result, and hand it back as an Arrow file that Python can open.
""")
n.md("""
## Reading Arrow

CMS publishes these events as a CSV whose dotted headers (`mu1.pt`, `mu2.eta`, …) nest into two records per event: transverse momentum `pt`, pseudorapidity `eta`, azimuth `phi` and charge `q`. The first step stores them as an Arrow IPC file, `mu1` and `mu2` becoming struct columns; the file appears in the Files panel. Reading it back, the file's schema becomes the type:
""")
n.code("""
csvColumns <- readColumns "zmumu.csv"
writeArrow "zmumu.arrow" csvColumns
""")
n.code("""
zEvents <- readArrow "zmumu.arrow" ?
""")
n.md("""
Loaded by column: one list per Arrow column, nested like the structs. For one event at a time, `rows` turns it into a list of records:
""")
n.code("""
events := rows zEvents
ev := match events with | [e, ..rest] -> e
""")
n.md("""
## Lenses

`lens .mu1.pt` is the path to the first muon's transverse momentum. `view` reads through it, `set` replaces, `over` transforms; nothing is modified in place, each returns a new record:
""")
n.code("""
pt := lens .mu1.pt ?
{ read = view pt ev, replaced = view pt (set pt 50 ev), doubled = view pt (over pt (2 * it) ev) }
""")
n.md("""
The type of `pt` says what it needs: any record with a field `mu1` that has a field `pt`, whatever else either holds. The `k` in `Optic k` is the number of things it points at, which matters below.

## The laws a lens obeys

A lens is only trustworthy if reading and writing agree. The three classical laws: reading what you just wrote gives it back; writing back what you read changes nothing; writing twice is the same as writing the last value. They are laws in quiri's sense, tested on random nested records:
""")
n.code("""
law viewAfterSet (e : { mu1 : { pt : Num, eta : Num }, mu2 : { pt : Num } }) (v : Num) :
  view pt (set pt v e) == v

law setWhatYouView (e : { mu1 : { pt : Num, eta : Num }, mu2 : { pt : Num } }) :
  set pt (view pt e) e == e

law setTwice (e : { mu1 : { pt : Num, eta : Num }, mu2 : { pt : Num } }) (a : Num) (b : Num) :
  set pt b (set pt a e) == set pt b e
""")
n.md("""
## Traversals: many targets at once

`both` joins two paths into one that points at both muons; `>>` composes, so `muons >> lens .pt` reaches both momenta. `every` steps into every element of a list, and `filtered` keeps only the targets that pass a test (here a row expression, the muon's charge):
""")
n.code("""
muons := both (lens .mu1) (lens .mu2) ?

momenta := every >> muons >> lens .pt
positive := every >> muons >> filtered (.q > 0) >> lens .pt

{ inFirstEvent = listOf (muons >> lens .pt) ev, allMuons = length (listOf momenta events), positiveMuons = length (listOf positive events) }
""")
n.md("""
A lens points at exactly one thing, a traversal at any number. The type records which: `muons` is an `Optic Many`, so `view`, which needs exactly one target, refuses it at compile time (the last cell shows the message), while `listOf`, `set` and `over` take both kinds.

## Calibrating the momentum scale

The particles notebook fitted the Z peak at M = 90.90 GeV, 0.32 % below the world average of 91.19 GeV: the 2011 momentum calibration was slightly off. A calibration multiplies every muon's transverse momentum by a common factor. With a traversal that is one line, whatever the nesting:
""")
n.code("""
scale := 91.1876 / 90.90
calibrated := over momenta (it * scale) events
""")
n.md("""
To see the effect, the pair masses before and after (the four-vector functions are the ones from the particles notebook):
""")
n.code("""
%proofs
muonMass := 0.10566
fourVector mu := {
  e = sqrt ((mu.pt * cosh mu.eta) ^ 2 + muonMass ^ 2),
  px = mu.pt * cos mu.phi, py = mu.pt * sin mu.phi, pz = mu.pt * sinh mu.eta }
plus a b := { e = a.e + b.e, px = a.px + b.px, py = a.py + b.py, pz = a.pz + b.pz }
pairMass ev := let p = plus (fourVector ev.mu1) (fourVector ev.mu2) in sqrt (max 0 (p.e ^ 2 - p.px ^ 2 - p.py ^ 2 - p.pz ^ 2))
""")
n.code("""
before := map pairMass events
after := map pairMass calibrated

median xs := let s = sortBy (it) xs in withDefault 0 (head (drop (floor (length s / 2)) s))
-- the compiler cannot know a median is non-zero, so the division below is checked when it runs
markdown ("Median pair mass: " ++ fmt 3 (median before) ++ " GeV before, " ++ fmt 3 (median after) ++ " GeV after, a ratio of " ++ fmt 5 (median after / median before)
  ++ " for a momentum scale of " ++ fmt 5 scale ++ ".")
""")
n.md("""
With both momenta multiplied by s, every pair mass grows by s as well (exactly, apart from the muon's tiny rest mass), so the whole peak moves onto the world average:
""")
n.code("""
bins ms := ms |> filter (it >= 80 && it < 100) |> groupBy (floor (it * 2) / 2) |> map ({ mass = .key + 0.25, events = length .rows }) |> sortBy .mass

plot [ steps .mass .events (bins before) |> named "measured",
       steps .mass .events (bins after) |> named "calibrated",
       rules .mass .name [{ mass = 91.1876, name = "Z, world average" }] ]
  |> titled "A momentum-scale calibration" "both muons' pT × 1.0032"
  |> xLabel "μμ invariant mass (GeV)" |> yLabel "events per 0.5 GeV"
""")
n.md("""
## The same optic on columns

Optics do not care whether the data are rows or columns. On the column form, `muons >> lens .pt` points at two whole columns, so the calibration maps over two lists instead of copying 10,583 records. The results are identical:
""")
n.code("""
calibratedColumns := over (muons >> lens .pt) (map (it * scale)) zEvents
rows calibratedColumns == calibrated
""")
n.md("""
## Back to Arrow

`writeArrow` saves the calibrated columns as an Arrow IPC file, nested records as structs. It appears in the Files panel, ready to download, or to open in Python with `pyarrow.ipc.open_file` or `pandas.read_feather`:
""")
n.code("""
writeArrow "zmumu-calibrated.arrow" calibratedColumns
""")
n.code("""
again <- readArrow "zmumu-calibrated.arrow"
take 3 (view (lens .mu1.pt) again)
""")
n.md("""
For JavaScript libraries that speak Arrow (Arquero, DuckDB-Wasm, Perspective), `toArrow` gives an Arrow JS table, and `fromArrow` brings one back with its types.

## Optional values

`some` points at the value inside `Some` and at nothing in `None`, so updates skip missing results without a `match`:
""")
n.code("""
fits := [Some { mass = 90.90, width = 2.50 }, None, Some { mass = 90.86, width = 2.47 }]
{ masses = listOf (every >> some >> lens .mass) fits, corrected = listOf (every >> some >> lens .mass) (over (every >> some >> lens .mass) (it * scale) fits) }
""")
n.md("""
## What the types did

* An optic's **type follows its path**: `lens .mu1.pt` works on any record with that path, and nothing else type-checks.
* The **number of targets is in the type**, so reading one value through a path that may hold many is caught before running.
* The **lens laws** were stated and tested, so the optics can be trusted like any other part of the analysis.
* **Arrow schemas became types**: struct columns turned into nested records, and every file quiri wrote reads back with the type it was written with.

A traversal handed to `view` is refused, with a suggestion. This last cell fails on purpose:
""")
n.code("""
view momenta events
""")
print(n.write(sys.argv[1]), 'cells')
