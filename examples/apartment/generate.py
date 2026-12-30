"""Write examples/apartment/main.qi: fresh air in a 3-room apartment, in 3D (lattice Boltzmann D3Q19 + a tracer).
The nineteen directions are written out by this script, so that none is mistyped."""
import sys

D = [(0, 0, 0), (1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1),
     (1, 1, 0), (-1, -1, 0), (1, -1, 0), (-1, 1, 0), (1, 0, 1), (-1, 0, -1), (1, 0, -1), (-1, 0, 1),
     (0, 1, 1), (0, -1, -1), (0, 1, -1), (0, -1, 1)]
W = ['1 / 3'] + ['1 / 18'] * 6 + ['1 / 36'] * 12
OPP = [D.index((-a, -b, -c)) for (a, b, c) in D]
F = [f'f{i}' for i in range(19)]
num = lambda v: f'(0 - {-v})' if v < 0 else str(v)

def signed(fields_signs):
    out = ''
    for k, (f, s) in enumerate(fields_signs):
        out += (f'{"" if s > 0 else "0 - "}f.{f}' if k == 0 else f' {"+" if s > 0 else "-"} f.{f}')
    return out

def moment(axis, part):
    terms = [(F[i], D[i][axis]) for i in range(1, 19) if D[i][axis] != 0]
    return terms[:6] if part == 1 else terms[6:]

shifts = '\n'.join(f's{i} := shift {num(D[i][0])} {num(D[i][1])} {num(D[i][2])}' for i in range(1, 19))
keeps = ', '.join(f'k{i} = keep s{i}' for i in range(1, 19))
backs = ', '.join(f'b{i} = back s{i}' for i in range(1, 19))
posts = '\n'.join(f'  let p{i} = collide w.om ({W[i]}) {num(D[i][0])} {num(D[i][1])} {num(D[i][2])} f.f{i} rhoE ux uy uz usq w.kind in' for i in range(19))
news = ',\n'.join(['    f0 = vzip (\\a v -> a * v) w.air p0'] + [f'    f{i} = arrive w.k{i} w.b{i} s{i} p{i} p{OPP[i]}' for i in range(1, 19)])
rest = ', '.join(f'f{i} = vfill cells ({W[i]})' for i in range(19))
refill = ', '.join(f'f{i} = fill ({W[i]}) f.f{i}' for i in range(19))
fieldTypes = ', '.join(f'f{i} : List Num' for i in range(19))
asLists = ', '.join(f'f{i} = vlist f.f{i}' for i in range(19))
asVecs = ', '.join(f'f{i} = matchSize like (vec f.f{i})' for i in range(19))
r1 = ' + '.join(f'f.f{i}' for i in range(0, 7))
r2 = ' + '.join(f'f.f{i}' for i in range(7, 13))
r3 = ' + '.join(f'f.f{i}' for i in range(13, 19))
mom = {}
for a, name in enumerate('xyz'):
    for part in (1, 2):
        mom[f'm{name}{part}'] = signed(moment(a, part))

src = rf'''-- Fresh air in a 3-room apartment, in 3D.
--
-- Air comes in through vents above every window (blue) and is drawn out at the ceiling of the kitchen and of both
-- bathrooms (orange). How does fresh air find its way through the rooms, the hall and the gaps under the doors?
--
-- The air is computed with the lattice Boltzmann method, in 3D: each cell (25 cm on a side) holds nineteen numbers,
-- how much air moves in each of nineteen directions (still, the six sides and the twelve edges of a cube). Each step
-- the air in every cell settles a little towards the mix it would have at rest at its density and speed, then moves
-- one cell along its direction, bouncing back from walls. At a vent the air is made to blow in; at an exhaust its
-- pressure is held at the outside value, so air is drawn out there.
--
-- Along with the air goes a share of fresh air in each cell: 1 as it comes in, 0 for the stale air the apartment
-- starts with. It is carried by the flow (and spreads a little), which shows where the fresh air goes.
--
-- (This file is written by scripts/gen-apartment.py.)
import ui
import gpu
import linalg (*)

-- ---------------------------------------------------------------- the apartment: 12 m × 8 m × 2.5 m
cols := 48           -- west to east, 25 cm each
rows := 32           -- north to south
layers := 12         -- floor, ten layers of air (2.5 m), ceiling
cells := cols * rows * layers
metres := 0.25
cpuSteps := 2        -- steps per frame on the CPU; on the graphics card (gpu.repeat) ten times as many
gpuSteps := 20
inflow := 0.06       -- how fast air blows in at a vent, in cells per step (at 100%)

like := vfill cells 0   -- the checker knows cells (cols * rows * layers): Vec 18432 Num
xOf i := i % cols
yOf i := floor (i / cols) % rows
zOf i := floor (i / (cols * rows))
at x y z := ((x + cols) % cols) + cols * (((y + rows) % rows) + rows * ((z + layers) % layers))

-- moving everything one cell along (dx, dy, dz), as a sparse matrix
shift dx dy dz := sparse cells (range 0 cells |> map (\i -> {{ row = i, col = at (xOf i - dx) (yOf i - dy) (zOf i - dz), value = 1 }}))
{shifts}

-- the plan (x across, y down the page, z up), in cells:
--   north: living room (x 1-20), kitchen (22-30), bedroom 1 (32-46), from y 1 to 12
--   the hall: y 14-17, and the entrance (x 32-46, y 19-30)
--   south: bedroom 2 (x 1-15), bathroom 1 (17-23), bathroom 2 (25-30), from y 19 to 30
inRange a lo hi := a >= lo && a <= hi
doorNorth x := inRange x 14 17 || inRange x 24 27 || inRange x 36 39
doorSouth x := inRange x 6 9 || inRange x 18 21 || inRange x 26 29
-- a door: open (2 m high), or closed with a gap underneath (one cell: much more than a real gap, but it shows the way)
throughDoor open z := if open then z <= 8 else z == 1

solidAt open x y z :=
  z == 0 || z == layers - 1 || x == 0 || x == cols - 1 || y == 0 || y == rows - 1
  || (y == 13 && (doorNorth x == false || throughDoor open z == false))
  || (y == 18 && x <= 31 && (doorSouth x == false || throughDoor open z == false))
  || (y < 13 && (x == 21 || x == 31))
  || (y > 18 && (x == 16 || x == 24 || x == 31))

-- vents above the windows, at the ceiling, blowing into the room: north windows blow south, the south one north
windowNorth x := inRange x 4 7 || inRange x 13 16 || inRange x 24 27 || inRange x 37 40
inletAt x y z := z == 10 && ((y == 1 && windowNorth x) || (y == rows - 2 && inRange x 6 9))
-- exhausts at the ceiling of the kitchen and the two bathrooms
outletAt x y z := z == 10 && ((inRange x 28 29 && inRange y 2 3) || (inRange x 19 20 && inRange y 27 28) || (inRange x 27 28 && inRange y 27 28))

cellsOf f := vgen cells (\i -> f (xOf i) (yOf i) (zOf i))
-- 0 air, 1 a vent blowing in, 2 an exhaust
kind := cellsOf (\x y z -> if inletAt x y z then 1 else if outletAt x y z then 2 else 0)
-- which way a vent blows (across the page: y)
blowY := cellsOf (\x y z -> if inletAt x y z then (if y == 1 then 1 else 0 - 1) else 0)
noBlow := like
vents := length (range 0 cells |> filter (\i -> nth (vlist kind) i == 1))

-- the rooms, for the shares of fresh air
roomNames := ["Living room", "Kitchen", "Bedroom 1", "Hall", "Bedroom 2", "Bathroom 1", "Bathroom 2"]
roomAt x y :=
  if y <= 12 then (if x <= 20 then 1 else if x <= 30 then 2 else 3)
  else if y <= 17 || x >= 32 then 4
  else if x <= 15 then 5 else if x <= 23 then 6 else 7

-- ---------------------------------------------------------------- the world the step needs
worldOf open q :=
  let solid = cellsOf (\x y z -> if solidAt open x y z then 1 else 0) in
  let air = vmap (\s -> 1 - s) solid in
  let keep sh = vzip (\a n -> a * n) air (mulSparse sh air) in
  let back sh = vzip (\a n -> a * (1 - n)) air (mulSparse sh air) in
  {{ om = 1 / 0.54, q = q, air = air, solid = solid, kind = kind, vinX = noBlow, vinY = blowY, vinZ = noBlow,
    {keeps},
    {backs} }}

-- ---------------------------------------------------------------- one step
-- collision: settle towards the mix of air at rest (at a vent or an exhaust, all the way)
collide om wt cx cy cz f rhoE ux uy uz usq kd :=
  vzip3 (\fi e k -> fi + (if k > 0.5 then 1 else om) * (e - fi)) f
    (vzip3 (\r cu u2 -> wt * r * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * u2)) rhoE (vzip3 (\a b c -> cx * a + cy * b + cz * c) ux uy uz) usq) kd

-- streaming: from the neighbour where it is air (keep), else bounced back from the wall (back)
arrive keep back sh post opposite := vzip (\k v -> k * v) keep (mulSparse sh post) + vzip (\b v -> b * v) back opposite

-- the speed along one axis, from the momentum (in two parts) and the density (three), or a vent's
speedOf q m1 m2 r1 r2 r3 kd vin := vzip4 (\m r k v -> if k > 0.5 && k < 1.5 then q * inflow * v else m / max r 0.0001) (matchSize like m1 + m2) (matchSize like r1 + r2 + r3) kd vin

-- the fresh air carried along one axis (from upstream: the side the air comes from), and spreading a little;
-- next to a wall, the wall's side counts as the cell itself
neighbour k n c := vzip3 (\kk nn cc -> kk * nn + (1 - kk) * cc) k n c
carried c u kPlus sPlus kMinus sMinus :=
  vzip4 (\cc cp cm uu -> (0 - (if uu > 0 then uu * (cc - cm) else uu * (cp - cc))) + 0.01 * (cp + cm - 2 * cc))
    c (neighbour kPlus (mulSparse sPlus c) c) (neighbour kMinus (mulSparse sMinus c) c) u

step w f :=
  let r1 = matchSize like {r1} in
  let r2 = matchSize like {r2} in
  let r3 = matchSize like {r3} in
  let mx1 = matchSize like {mom['mx1']} in
  let mx2 = matchSize like {mom['mx2']} in
  let my1 = matchSize like {mom['my1']} in
  let my2 = matchSize like {mom['my2']} in
  let mz1 = matchSize like {mom['mz1']} in
  let mz2 = matchSize like {mom['mz2']} in
  let ux = speedOf w.q mx1 mx2 r1 r2 r3 w.kind w.vinX in
  let uy = speedOf w.q my1 my2 r1 r2 r3 w.kind w.vinY in
  let uz = speedOf w.q mz1 mz2 r1 r2 r3 w.kind w.vinZ in
  -- the density: at an exhaust, the outside air's
  let rhoE = vzip (\r k -> if k > 1.5 then 1 else r) (matchSize like r1 + r2 + r3) w.kind in
  let usq = vzip3 (\a b c -> a * a + b * b + c * c) ux uy uz in
{posts}
  let ax = carried f.c ux w.k2 s2 w.k1 s1 in
  let ay = carried f.c uy w.k4 s4 w.k3 s3 in
  let az = carried f.c uz w.k6 s6 w.k5 s5 in
  {{
{news},
    c = vzip3 (\cc dc k -> if k > 0.5 && k < 1.5 then 1 else max 0 (min 1 (cc + dc))) f.c (vzip3 (\a b d -> a + b + d) ax ay az) w.kind }}

-- still, stale air everywhere
stale := {{ {rest}, c = like }}

-- where a wall was and now there is air (a door opened): still, stale air, to start with
refill was now f :=
  let fill wt v = vzip3 (\a b x -> if a > 0.5 && b < 0.5 then wt else x) was now v in
  {{ {refill}, c = vzip3 (\a b x -> if a > 0.5 && b < 0.5 then 0 else x) was now f.c }}

-- ---------------------------------------------------------------- what the app shows
-- the speed of the air, here on the CPU, for the smoke
speeds f :=
  let r = matchSize like {r1} + {r2} + {r3} in
  let over m = vzip (\a b -> a / max b 0.0001) m r in
  {{ x = over (matchSize like {mom['mx1']} + {mom['mx2']}),
    y = over (matchSize like {mom['my1']} + {mom['my2']}),
    z = over (matchSize like {mom['mz1']} + {mom['mz2']}) }}

rooms := cellsOf (\x y z -> roomAt x y)
roomCount k w := sum (vlist (vzip (\r a -> if r == k then a else 0) rooms w.air))
shareIn k w c := sum (vlist (vzip3 (\r a v -> if r == k then a * v else 0) rooms w.air c)) / max 1 (roomCount k w)

type Msg = Frame Num<s> | Processor Str
  | Stepped Num {{ {fieldTypes}, c : List Num }}
  | Doors Str | Airflow Num | Look Str | Smoke Bool | Height Num | Again

asLists f := {{ {asLists}, c = vlist f.c }}
asVecs f := {{ {asVecs}, c = matchSize like (vec f.c) }}

airCells := sum (vlist (cellsOf (\x y z -> if solidAt true x y z then 0 else 1)))

start := let w = worldOf true 1 in
  {{ flow = stale, world = w, open = true, q = 1, look = "Fresh air", smoke = true, height = 6,
    dots = [], steps = 0, frames = 0, gen = 0, perFrame = cpuSteps, processor = "", shares = roomNames |> map (\-> 0), unstable = false }}

-- smoke: puffs let go at the vents, carried by the air, gone at an exhaust or after a while
seedAt i := {{ x = xOf i + 0.5, y = yOf i + 0.5, z = zOf i + 0.5 }}
ventCells := range 0 cells |> filter (\i -> nth (vlist kind) i == 1)
carry u s dots :=
  let moved = dots |> map (\d -> let i = at (floor d.x) (floor d.y) (floor d.z) in
      {{ x = d.x + nth (vlist u.x) i * s.perFrame, y = d.y + nth (vlist u.y) i * s.perFrame, z = d.z + nth (vlist u.z) i * s.perFrame, age = d.age + 1 }}) in
  let kept = moved |> filter (\d -> d.age < 1500 && nth (vlist s.world.solid) (at (floor d.x) (floor d.y) (floor d.z)) < 0.5
      && nth (vlist kind) (at (floor d.x) (floor d.y) (floor d.z)) < 1.5) in
  let every = max 1 (round (3 / s.perFrame)) in
  let fresh = if s.frames % every == 0 then ventCells |> filter (\i -> (i + s.frames) % 2 == 0) |> map (\i ->
      let p = seedAt i in {{ x = p.x + 0.3 * sin (s.frames * 1.7 + i), y = p.y, z = p.z - 0.2, age = 0 }}) else [] in
  take 1600 (append fresh kept)

stepped s f :=
  let total = sum (vlist f.f0) in
  if total != total then {{ start with unstable = true, perFrame = s.perFrame, processor = s.processor, gen = s.gen + 1 }}
  else
    let u = speeds f in
    {{ s with flow = f, steps = s.steps + s.perFrame, frames = s.frames + 1,
      shares = if s.frames % 6 == 0 then range 1 8 |> map (\k -> shareIn k s.world f.c) else s.shares,
      dots = if s.smoke then carry u s s.dots else [] }}

update msg s := match msg with
  | Frame t -> {{ state = s, cmd = gpu.repeat s.perFrame (step s.world) s.flow (\f -> Stepped s.gen (asLists f)) }}
  | Stepped g f -> {{ state = if g == s.gen then stepped s (asVecs f) else s, cmd = ui.nextFrame Frame }}
  | Processor p -> ui.only {{ s with processor = p, perFrame = if nth (split ":" p) 0 == "GPU" then gpuSteps else cpuSteps }}
  | Doors d -> let open = d == "Open" in let w = worldOf open s.q in
      ui.only {{ s with open = open, world = w, flow = refill s.world.solid w.solid s.flow, gen = s.gen + 1 }}
  | Airflow pct -> ui.only {{ s with q = pct / 100, world = {{ s.world with q = pct / 100 }}, gen = s.gen + 1 }}
  | Look l -> ui.only {{ s with look = l }}
  | Smoke on -> ui.only {{ s with smoke = on, dots = [] }}
  | Height h -> ui.only {{ s with height = h }}
  | Again -> ui.only {{ s with flow = stale, steps = 0, dots = [], gen = s.gen + 1, shares = roomNames |> map (\-> 0), unstable = false }}

-- ---------------------------------------------------------------- the pictures
codes s := vlist (vzip (\sd k -> if sd > 0.5 then 1 else if k > 1.5 then 3 else if k > 0.5 then 2 else 0) s.world.solid kind)

volume s := let fresh = s.look == "Fresh air" in
  {{ columns = cols, rows = rows, layers = layers, cells = codes s,
    glow = if fresh then vlist s.flow.c else vlist (vmap (\v -> 1 - v) s.flow.c),
    tint = if fresh then {{ red = 0.35, green = 0.95, blue = 1 }} else {{ red = 1, green = 0.55, blue = 0.2 }},
    dots = s.dots |> map (\d -> {{ x = d.x, y = d.y, z = d.z }}) }}

-- a slice across the apartment, at one height, seen from above
slice s :=
  let z = s.height in
  let at2 j = j + cols * rows * z in
  let solid = vlist s.world.solid in let c = vlist s.flow.c in let k = vlist kind in
  let shade f g h = range 0 (cols * rows) |> map (\j -> let i = at2 j in
      if nth solid i > 0.5 then 0.82 else if nth k i > 1.5 then f else if nth k i > 0.5 then g else h (nth c i)) in
  {{ columns = cols, marks = [],
    red = shade 1 0.3 (\v -> 0.05 + 0.5 * v),
    green = shade 0.6 0.55 (\v -> 0.07 + 0.88 * v),
    blue = shade 0.2 1 (\v -> 0.15 + 0.85 * v) }}

percent v := show (round (v * 100)) ++ "%"
airChanges s := s.steps * vents * inflow * s.q / airCells
realMinutes s := airChanges s * airCells * metres ^ 3 / (vents / 4 * 30 * s.q) * 60

view s := ui.column [
  ui.heading "Fresh air in a 3-room apartment",
  ui.note "Fresh air (cyan) comes in above every window (blue) and leaves at the ceiling of the kitchen and both bathrooms (orange). Turn the apartment with a finger; white dots are smoke from the vents.",
  ui.volume (volume s),
  ui.text (if s.unstable then "The flow became unstable and started again."
    else "Air changes so far: " ++ show (round (airChanges s * 10) / 10) ++ ". With 30 m³ an hour at each window vent, a real apartment would take about "
      ++ show (round (realMinutes s)) ++ " minutes for this." ++ (if s.processor == "" then "" else " The air is computed on the " ++ (if s.perFrame == gpuSteps then "graphics card." else "CPU (slowly: a browser with WebGPU is much faster)."))),
  ui.table (range 0 7 |> map (\k -> {{ room = nth roomNames k, fresh = percent (nth s.shares k) }})),
  ui.choose "Doors" ["Open", "Closed"] (if s.open then "Open" else "Closed") Doors,
  ui.slider "Airflow (%)" 50 150 (s.q * 100) Airflow,
  ui.row [ ui.choose "Show" ["Fresh air", "Stale air"] s.look Look, ui.toggle "Smoke" s.smoke Smoke, ui.button "Start again with stale air" Again ],
  ui.slider "A slice from above, at this height (cells of 25 cm)" 1 10 s.height Height,
  ui.pixels (slice s) (\p -> Look s.look),
  ui.note "The rooms: living room, kitchen and bedroom 1 along the north side (top of the slice); the hall across the middle and the entrance on the east; bedroom 2 and the two bathrooms along the south. Closed doors keep a gap underneath (here one cell, 25 cm: much more than a real one, but it shows the way the air takes). Time runs much faster than in a real apartment; the percentages are the share of fresh air in each room. An illustration on a coarse grid, not a ventilation design tool." ]

main := ui.program {{ init = start, start = ui.batch [gpu.status Processor, ui.nextFrame Frame], update = update, view = view }}
'''
open(sys.argv[1], 'w').write(src)
print('written', sys.argv[1], len(src.splitlines()), 'lines')
