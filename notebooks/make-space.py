"""Write site/content/space.ipynb: 3D views and apps, with nearby stars and a brain MRI."""
import sys
from nbtools import NB

n = NB()
n.md("""
# 3D views: the stars next door, and a brain

The module `space` draws in three dimensions. A **scene** holds layers, as a chart's `plot` does: points, paths, surfaces and meshes of triangles. Drag it to turn it, pinch or scroll to zoom; it turns slowly by itself until you touch it.

This notebook builds up to two apps on real data:

1. the **1497 stars within 20 parsecs** of the Sun, from the HYG catalogue (Hipparcos, Yale and Gliese combined);
2. a **brain MRI**: the MNI ICBM152 template, the average of the scans of 152 healthy adults that brain imaging uses as its common map. From it, quiri computes the surfaces of the head, the grey matter and the white matter, and measures their volumes.
""")
n.code("""
%notes off
import ui
""")
n.md("""
## Step 1: a path in space

The Lorenz system is three equations for a point moving in space, a simple model of convection in the atmosphere. Its path never repeats and never settles: the first example of chaos (Edward Lorenz, 1963). A Runge–Kutta step works on records directly, so the code is the textbook formula:
""")
n.code("""
lorenz p := { x = 10 * (p.y - p.x), y = p.x * (28 - p.z) - p.y, z = p.x * p.y - 8 / 3 * p.z }
step dt p :=
  let k1 = lorenz p in
  let k2 = lorenz (p + dt / 2 * k1) in
  let k3 = lorenz (p + dt / 2 * k2) in
  let k4 = lorenz (p + dt * k3) in
  p + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
path := scanl (\\p _ -> step 0.01 p) { x = 1, y = 1, z = 1 } (range 0 6000)
scene [path3 .x .y .z path] |> titled "The Lorenz attractor" "6000 steps of Runge–Kutta from (1, 1, 1)"
""")
n.md("""
`path3 .x .y .z path` reads as `line .x .y path` does in a chart: one accessor per axis, then the rows. The point circles one of two centres, jumps to the other at moments no one can predict far ahead, and traces the butterfly.

## Step 2: a surface

`surface f x0 x1 y0 y1` draws the heights z = f x y over a rectangle, coloured by height. Here two masses dent a sheet, the picture often used for gravity: the potential −1/r₁ − 1/r₂, cut off near each mass:
""")
n.code("""
well x y := 0 - 1 / max 0.35 (sqrt ((x + 1) ^ 2 + y ^ 2)) - 0.6 / max 0.35 (sqrt ((x - 1.2) ^ 2 + y ^ 2))
scene [surface well (-3) 3 (-2.5) 2.5] |> titled "Two masses" "the potential of a heavy and a light mass" |> colorLabel "potential"
""")
n.md("""
The heights are scaled to fit the box (a surface's height is usually a different quantity from its x and y); the other layers keep their true proportions.

## Step 3: the stars within 20 parsecs

The catalogue gives each star's position in parsecs (one parsec is 3.26 light years), with x towards the point in the sky where the Sun crosses the equator in March, and z towards the celestial north pole. `class` is the letter of its spectral type, from hot blue O and B stars to cool red M dwarfs:
""")
n.code("""
stars <- readCsv "nearby-stars.csv"
stars |> take 5
""")
n.code("""
stars |> tally .class
""")
n.md("""
Nearly half are red dwarfs (M), too faint to see without a telescope even this close; only a few dozen are visible to the naked eye. Points coloured by class:
""")
n.code("""
scene [points3By .x .y .z .class stars] |> titled "Our neighbourhood" "every star within 20 parsecs, by spectral class" |> xLabel "x (pc)" |> yLabel "y (pc)" |> zLabel "z (pc)"
""")
n.md("""
The ball is filled evenly: at this scale the Galaxy's disk is far thicker than 20 parsecs, so the stars show no structure. (Counting them does: there are fewer far away than an even fill predicts, because the faintest distant dwarfs are missing from the catalogues.)

Units: the positions are numbers of parsecs in the file, and `parsec` from `units` makes them distances. The nearest stars, measured in light years:
""")
n.code("""
nearest := stars |> filter (.dist > 0) |> sortBy .dist |> take 6
nearest |> map ({ name = .name, distance = .dist * parsec as lightyear, class = .class })
""")
n.md("""
Proxima Centauri at 4.2 light years, then α Centauri A and B, then Barnard's Star. A star's colour comes from its temperature, and the catalogue's colour index B−V (blue minus visual brightness) measures it. `palette "bv"` turns the index into the colour the star would have to the eye:
""")
n.code("""
scene [points3Colored .x .y .z .ci stars] |> palette "bv" |> titled "True colours" "the colour index B−V as the colour of a star" |> colorLabel "B−V"
""")
n.md("""
### The app

An app makes the scene something to explore: the radius around the Sun, one class of star or all, and the brightest and nearest of those shown. The update is a plain function, as in the apps notebook; the view builds a scene like the ones above:
""")
n.code("""
type Msg = Radius Num | Class Str | Colours Str

classes := ["all", "A", "F", "G", "K", "M", "white dwarf"]

update msg s := match msg with
  | Radius r -> { s with radius = r }
  | Class c -> { s with cls = c }
  | Colours c -> { s with colours = c }

view s :=
  let shown = stars |> filter (.dist <= s.radius && (s.cls == "all" || .class == s.cls)) in
  let layer = if s.colours == "class" then points3By .x .y .z .class shown else points3Colored .x .y .z .ci shown in
  let brightest = shown |> filter (.dist > 0) |> sortBy .absmag |> map (.name) |> head |> withDefault "none" in
  ui.page "Stars near the Sun"
    [ ui.slider "Within (parsecs)" 2 20 s.radius Radius,
      ui.choose "Spectral class" classes s.cls Class,
      ui.choose "Colour by" ["class", "true colour"] s.colours Colours ]
    [ ui.grid [ ui.stat "Stars" (length shown), ui.stat "Light years across" (fmt 0 (2 * s.radius * 3.2616)), ui.stat "Most luminous" brightest ],
      ui.card "In 3D" [ui.view (scene [layer] |> palette (if s.colours == "class" then "viridis" else "bv") |> xLabel "x (pc)" |> yLabel "y (pc)" |> zLabel "z (pc)")] ]


neighbourhood := ui.app { init = { radius = 8, cls = "all", colours = "true colour" }, update = update, view = view }
neighbourhood
""")
n.md("""
Move the radius down to 3 parsecs and only a handful remain: the Sun, the α Centauri system, Barnard's Star, Wolf 359, Lalande 21185, Sirius and a few red dwarfs. Pick `A`: the white-hot stars are rare but luminous, Sirius, Vega, Altair and Fomalhaut among them.

## Step 4: a brain MRI

The template is a **Zarr store**, compressed chunks of the arrays (see the grids notebook), here inlined in one JSON file of references (the kerchunk format that xarray and fsspec read, with the chunks written into it). Reading it gives three grids over the same 3 mm voxels, in the MNI coordinates of brain imaging (millimetres; x from left to right, y from back to front, z from bottom to top):

* `t1`: the T1-weighted MRI signal, bright for fat and white matter, dark for fluid;
* `gm` and `wm`: for each voxel, the probability that it is grey or white matter (stored as 0 to 255).
""")
n.code("""
stored <- readZarr "brain.zarr.json" ??
""")
n.code("""
t1 <- load stored.t1
""")
n.md("""
One slice first, as a 2D map: `pick` takes the plane z = 11 mm, just above the eyes:
""")
n.code("""
plot [heat .at.x .at.y .value (cells (pick .z 11 t1))] |> titled "An axial slice" "z = 11 mm: T1 signal" |> xLabel "x (mm)" |> yLabel "y (mm)" |> zLabel "T1"
""")
n.md("""
The bright ring is the scalp's fat, the grey band inside it the cortex, the bright core the white matter, the dark centre the fluid-filled ventricles.

`isosurface level grid` finds the surface where the values cross a level, by **marching tetrahedra**: each cube of eight neighbouring voxels is cut into six tetrahedra, and where the level falls between a tetrahedron's corners, one or two triangles go through it, their corners placed on the edges by linear interpolation. Its type, `Num<v> -> Grid c Num<v> -> { points, triangles, values }`, is the same record a mesh is drawn from. At a low level, the surface is the skin:
""")
n.code("""
head := isosurface 40 t1
{ points = length head.points, triangles = length head.triangles }
""")
n.code("""
scene [mesh head] |> titled "The average head" "T1 signal 40: the skin of 152 adults, averaged" |> xLabel "x (mm)" |> yLabel "y (mm)" |> zLabel "z (mm)"
""")
n.md("""
An average of 152 people has no one's face: the features blur into a smooth, symmetric head. Inside it, the white matter: where it is more likely than not, `wm > 127.5`:
""")
n.code("""
wm <- load stored.wm
gm <- load stored.gm
white := isosurface 127.5 wm
scene [named "white matter" (mesh white)] |> titled "White matter" "the brain's wiring: where white matter is more likely than not"
""")
n.md("""
### Volumes, with units

The probabilities measure volumes too. Each voxel is 3 mm on a side; its expected volume of grey matter is its probability times 27 mm³. Summed over the grid:
""")
n.code("""
litre := 0.001 * meter ^ 3
voxel := (3 * mm) ^ 3
tissue g := sum (map (it / 255) (values g)) * voxel
{ grey = tissue gm as litre, white = tissue wm as litre, brain = tissue gm + tissue wm as litre }
""")
n.md("""
About 1 litre of grey matter and 0.7 of white, 1.7 litres together. An adult's brain tissue is more like 1.1 to 1.3 litres, and the difference is a known property of this map, not an error in the sum: MNI space is larger than real brains. The first MNI templates were made by scaling each scan to fit the 1988 Talairach atlas, and every template since has been registered to those, so brains fitted to MNI space come out consistently larger (Lancaster et al., Human Brain Mapping 28, 1194, 2007; a 2026 study on bioRxiv finds the MNI152 brain larger than every one of the individual brains it compared). Studies that measure volumes in MNI space correct for it with each scan's scaling factor. `voxel` is a `Num<m^3>`, so `as litre` is checked to be a volume.

### The app

A tissue and a level to draw it at. Each change computes the isosurface again, in a fraction of a second:
""")
n.code("""
type Tissue = Pick Str | Level Num

tissues := ["skin (T1)", "grey matter", "white matter"]

gridFor name := if name == "grey matter" then gm else if name == "white matter" then wm else t1

pickTissue msg s := match msg with
  | Pick t -> { s with tissue = t, level = if t == "skin (T1)" then 40 else 127.5 }
  | Level l -> { s with level = l }

brainView s :=
  let g = gridFor s.tissue in
  let surf = isosurface s.level g in
  let inside = length (filter (it >= s.level) (values g)) * voxel in
  ui.page "Brain MRI"
    [ ui.choose "Tissue" tissues s.tissue Pick,
      ui.slider "Level" 10 250 s.level Level ]
    [ ui.grid [ ui.stat "Triangles" (length surf.triangles), ui.stat "Volume inside (litres)" (fmt 2 (inside / litre)) ],
      ui.card s.tissue [ui.view (scene [named s.tissue (mesh surf)] |> xLabel "x (mm)" |> yLabel "y (mm)" |> zLabel "z (mm)")] ]

brainApp := ui.app { init = { tissue = "white matter", level = 127.5 }, update = pickTissue, view = brainView }
brainApp
""")
n.md("""
Raise the level for grey matter and the surface shrinks to where the cortex is most certain; lower it for the skin and the surface swells out into the air around the head (the scanner's noise). The volume inside follows the surface.

## In short

| you write | you get |
|---|---|
| `scene [layer, …]` | a 3D view to turn and zoom; `titled`, `xLabel`, `palette`, `colorLabel` adjust it |
| `points3 .x .y .z rows`, `points3By … .group rows`, `points3Colored … .value rows` | points: one colour, by group, by a number |
| `path3 .x .y .z rows` | a path through the points |
| `surface f x0 x1 y0 y1` | the heights z = f x y |
| `mesh { points, triangles, values }` | triangles, coloured by the values at their corners |
| `isosurface level grid` | the mesh where a 3D grid crosses a level |
| `ui.view (scene …)` | the same scene in an app; it keeps the camera where you left it |

The [FEM notebook](fem.ipynb) computes how a steel beam bends and twists, and shows the result in 3D.

**Data.** Stars: the HYG database v4.0 by David Nash (astronexus.com), CC BY-SA 4.0; the extract `nearby-stars.csv` is shared under the same license (`scripts/data/nearby-stars.py`). Brain: the MNI ICBM152 2009a nonlinear symmetric template (Fonov et al., NeuroImage 54, 313, 2011; Collins et al., 1999), averaged to 3 mm voxels (`scripts/data/mni-brain.py`). Copyright (C) 1993–2009 Louis Collins, McConnell Brain Imaging Centre, Montreal Neurological Institute, McGill University.
""")
print(n.write(sys.argv[1]), 'cells')
