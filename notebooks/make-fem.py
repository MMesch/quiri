"""Write site/content/fem.ipynb: a 3D finite element model of a steel bar, in quiri, with units."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Finite elements: a steel bar, and seismic waves

A **finite element** model cuts a solid into small bricks, describes how each brick resists being stretched and sheared, and solves for the displacements that balance the forces on all of them at once. This notebook writes a complete one in quiri, about a hundred lines: a steel bar 1 m long with a 10 cm square cross-section, clamped at one end. It is loaded twice:

1. **bending**: 10 kN pushing the free end down, compared with beam theory (Euler–Bernoulli and Timoshenko);
2. **torsion**: a torque twisting the free end, compared with Saint-Venant's solution for a square bar;
3. **seismic waves**: then the same bricks in motion, a slice of rock struck below its surface, with the P, S and Rayleigh waves measured against their theory.

Units are checked throughout: stiffness in newtons per metre, forces in newtons, displacements in metres, stresses in pascals. A mistake in a formula's units does not compile. At the end, the bar is shown in 3D, deformed and coloured by stress, in an app.
""")
n.code(r"""
%notes off
import ui
""")
n.md(r"""
## Step 1: the material

Steel: Young's modulus E = 200 GPa (how hard it is to stretch), Poisson's ratio ν = 0.3 (how much it narrows when stretched). Elasticity in 3D uses the two **Lamé constants** made from them, λ and the shear modulus μ:
""")
n.code(r"""
pascal := newton / meter ^ 2
steel := { young = 200 * 10 ^ 9 * pascal, poisson = 0.3 }
lame m := { lambda = m.young * m.poisson / ((1 + m.poisson) * (1 - 2 * m.poisson)), mu = m.young / (2 * (1 + m.poisson)) }
lame steel
""")
n.md(r"""
## Step 2: one brick

The bar is cut into bricks of size hx × hy × hz, each with a node at its eight corners. Inside a brick, the displacement is interpolated from the corners by **shape functions**: on the brick scaled to [−1, 1]³, the one for the corner (sx, sy, sz) is N = (1 + sx ξ)(1 + sy η)(1 + sz ζ) / 8, which is 1 at its own corner and 0 at the other seven. Their gradients come from automatic differentiation of N itself (`gradient`, from the module `calculus`); the factor 2/h turns the scaled brick back into metres, so they are in 1/m:
""")
n.code(r"""
corners := [-1, 1] |> flatMap (\sz -> [-1, 1] |> flatMap (\sy -> [-1, 1] |> map ({ x = it, y = sy, z = sz })))
shape c [x, y, z] := (1 + c.x * x) * (1 + c.y * y) * (1 + c.z * z) / 8
grad h c q := gradient (shape c) [q.x, q.y, q.z] |> (\[gx, gy, gz] -> { x = gx * 2 / h.x, y = gy * 2 / h.y, z = gz * 2 / h.z })
along v p := if p == 0 then v.x else if p == 1 then v.y else v.z
""")
n.md(r"""
The brick's **stiffness** says what force at corner i, direction p, comes from a unit displacement of corner j, direction q. For an isotropic material, in index notation:

K(i p, j q) = ∫ [ λ ∂ₚNᵢ ∂_qNⱼ + μ ∂_qNᵢ ∂ₚNⱼ + μ δₚq ∇Nᵢ · ∇Nⱼ ] dV

integrated exactly by Gauss quadrature at 2 × 2 × 2 points (ξ = ±1/√3). The code is the formula; the units check that λ (Pa) times two gradients (1/m each) times a volume (m³) is a stiffness, N/m:
""")
n.code(r"""
gaussPoints := let g = 1 / sqrt 3 in corners |> map ({ x = .x * g, y = .y * g, z = .z * g })
brickStiffness mat h :=
  let l = lame mat in
  let jac = h.x * h.y * h.z / 8 in
  let dirs = [0, 1, 2] in
  range 0 8 |> flatMap (\i -> dirs |> flatMap (\p -> range 0 8 |> flatMap (\j -> dirs |> map (\q ->
    let ci = nth corners i in
    let cj = nth corners j in
    let k = gaussPoints |> map (\g ->
      let gi = grad h ci g in
      let gj = grad h cj g in
      (l.lambda * along gi p * along gj q + l.mu * along gi q * along gj p
        + (if p == q then l.mu * (gi.x * gj.x + gi.y * gj.y + gi.z * gj.z) else 0 * l.mu)) * jac) |> sum in
    { i = i, p = p, j = j, q = q, value = k }))))
""")
n.code(r"""
oneBrick := brickStiffness steel { x = 0.1 * meter, y = 0.1 * meter, z = 0.1 * meter }
{ entries = length oneBrick, first = (nth oneBrick 0).value, rowSum = oneBrick |> filter (.i == 0 && .p == 0 && .q == 0) |> map (.value) |> sum }
""")
n.md(r"""
576 entries, 24 × 24. A check: moving the whole brick sideways stretches nothing, so the forces it causes add up to zero, and the row sum is zero (up to rounding, against entries of 10⁹ N/m). That is one of the brick's six **rigid motions** (three shifts, three turns) that cost no energy.

## Step 3: the mesh and the whole bar

A box of nx × ny × nz bricks. Nodes are numbered along x first; corner c of brick (ex, ey, ez) is the node at (ex + (c.x + 1)/2, …). Each node has three displacements, so node k's are the unknowns 3k, 3k + 1 and 3k + 2:
""")
n.code(r"""
bar := { length = 1 * meter, width = 0.1 * meter, height = 0.1 * meter }
meshOf b nx ny nz := { nx = nx, ny = ny, nz = nz, size = b, h = { x = b.length / nx, y = b.width / ny, z = b.height / nz } }
nodeId m ix iy iz := ix + (m.nx + 1) * (iy + (m.ny + 1) * iz)
nodesOf m := range 0 (m.nz + 1) |> flatMap (\iz -> range 0 (m.ny + 1) |> flatMap (\iy -> range 0 (m.nx + 1) |> map (\ix ->
  { id = nodeId m ix iy iz, ix = ix, iy = iy, iz = iz, x = ix * m.h.x, y = iy * m.h.y - m.size.width / 2, z = iz * m.h.z - m.size.height / 2 })))
bricksOf m := range 0 m.nz |> flatMap (\ez -> range 0 m.ny |> flatMap (\ey -> range 0 m.nx |> map ({ x = it, y = ey, z = ez })))
cornerNode m e c := nodeId m (e.x + (c.x + 1) / 2) (e.y + (c.y + 1) / 2) (e.z + (c.z + 1) / 2)
""")
n.md(r"""
**Assembly**: every brick adds its 576 entries into the big matrix, at its own nodes' unknowns; where bricks share a node, their entries add up (`sparse` sums repeated entries). The clamped end, x = 0, cannot move: its unknowns are taken out by keeping only a 1 on their diagonal, so the solution there is 0.
""")
n.code(r"""
assembleWith mat m held :=
  let k = brickStiffness mat m.h in
  let n = 3 * (m.nx + 1) * (m.ny + 1) * (m.nz + 1) in
  let entries = bricksOf m |> flatMap (\e -> k |> map ({ row = 3 * cornerNode m e (nth corners .i) + .p, col = 3 * cornerNode m e (nth corners .j) + .q, value = .value })) in
  let free = entries |> filter (not (held .row) && not (held .col)) in
  let ones = range 0 n |> filter held |> map ({ row = it, col = it, value = 1 * newton / meter }) in
  sparse n (append free ones)
assemble m := assembleWith steel m (floor (it / 3) % (m.nx + 1) == 0)
""")
n.md(r"""
The load: a total force spread over the nodes of the free end, x = L, each node taking its share of the end face's area (a corner a quarter of an interior node's share, an edge node half):
""")
n.code(r"""
share m nd := (if nd.iy == 0 || nd.iy == m.ny then 1 else 2) * (if nd.iz == 0 || nd.iz == m.nz then 1 else 2) / (4 * m.ny * m.nz)
endNodes m := nodesOf m |> filter (.ix == m.nx)
loads m f := let ns = nodesOf m in
  vec (range 0 (3 * length ns) |> map (\d ->
    let nd = nth ns (floor (d / 3)) in
    if nd.ix == m.nx then share m nd * along (f nd) (d % 3) else 0 * newton))
""")
n.md(r"""
## Step 4: bending

10 kN downwards at the end. `solveCG` solves K u = f by conjugate gradients; the units say what comes out: newtons divided by newtons per metre, metres.
""")
n.code(r"""
tipLoad := 10000 * newton
down nd := { x = 0 * newton, y = 0 * newton, z = 0 - tipLoad }
solveBending m := solveCG (assemble m) (loads m down)
tipDeflection m u := let us = vlist u in endNodes m |> map (nth us (3 * .id + 2)) |> mean
""")
n.md(r"""
Beam theory for comparison. **Euler–Bernoulli**: a beam's end moves δ = P L³ / (3 E I), with I = b h³ / 12. **Timoshenko** adds the bar's shear, P L / (κ G A), with κ = 5/6 for a rectangle; for this stocky bar (length ten times its height) that adds about 1 %:
""")
n.code(r"""
inertia := bar.width * bar.height ^ 3 / 12
eulerBernoulli := tipLoad * bar.length ^ 3 / (3 * steel.young * inertia)
timoshenko := eulerBernoulli + tipLoad * bar.length / (5 / 6 * (lame steel).mu * bar.width * bar.height)
{ eulerBernoulli = eulerBernoulli as mm, timoshenko = timoshenko as mm }
""")
n.md(r"""
Now the finite element model, on three meshes, each with twice as many bricks along every side:
""")
n.code(r"""
meshes := [meshOf bar 10 1 1, meshOf bar 20 2 2, meshOf bar 40 4 4]
results := meshes |> map (\m -> let u = solveBending m in
  { bricks = m.nx * m.ny * m.nz, unknowns = 3 * length (nodesOf m), tip = 0 - tipDeflection m u })
results |> map ({ bricks = .bricks, unknowns = .unknowns, tip = .tip as mm, ofTimoshenko = .tip / timoshenko })
""")
n.md(r"""
The coarse mesh is far too stiff: with one brick through the height, the end moves only 64 % as far as beam theory says. Refining closes the gap, slowly. This is **shear locking**, the best-known weakness of the simplest brick: its shape functions cannot bend without also shearing, so in bending they resist with the much larger shear stiffness. Engineers use bricks with more nodes, or reduced integration, for exactly this reason; with 640 bricks this model reaches 96 % of beam theory.
""")
n.code(r"""
plot [ named "finite elements" (points .unknowns (.tip / mm) results),
       named "finite elements" (line .unknowns (.tip / mm) results),
       named "Timoshenko" (guide .x .y [{ x = 0, y = timoshenko / mm }, { x = 3200, y = timoshenko / mm }]) ]
  |> titled "Converging, slowly" "tip deflection as the mesh is refined" |> xLabel "unknowns" |> yLabel "tip deflection (mm)" |> yRange 0 2.2
""")
n.md(r"""
## Step 5: torsion

A torque T twists the free end. It is applied as forces around the end face, each perpendicular to its node's position from the axis and proportional to its distance, scaled so that together they make T:
""")
n.code(r"""
torque := 2000 * newton * meter
fine := meshOf bar 40 4 4
spin := let ends = endNodes fine in sum (ends |> map (share fine it * (.y ^ 2 + .z ^ 2)))
around nd := { x = 0 * newton, y = 0 - torque * nd.z / spin, z = torque * nd.y / spin }
fineK := assemble fine
twisted := solveCG fineK (loads fine around)
""")
n.md(r"""
How much does each cross-section turn? For the nodes at one x, the angle that best explains their displacements is θ = Σ (y u_z − z u_y) / Σ (y² + z²). Saint-Venant (1855) solved the twisting of a square bar exactly: the rate of twist is T / (G J), with J = 0.1406 a⁴ for a square of side a (a circle of the same area would have a stiffer J; the corners carry almost no stress).
""")
n.code(r"""
angleAt m u ix := let us = vlist u in
  let ns = nodesOf m |> filter (.ix == ix) in
  sum (ns |> map (.y * nth us (3 * .id + 2) - .z * nth us (3 * .id + 1))) / sum (ns |> map (.y ^ 2 + .z ^ 2))
saintVenant := torque / ((lame steel).mu * 0.1406 * bar.width ^ 4)
middle := (angleAt fine twisted 30 - angleAt fine twisted 10) / (20 * fine.h.x)
{ computed = middle as degree / meter, saintVenant = saintVenant as degree / meter, ratio = middle / saintVenant }
""")
n.md(r"""
The twist rate in the middle of the bar, away from the clamped end (which stops the cross-section from warping), is 5 % below Saint-Venant's: stiff again, for the same reason as before. Along the whole bar:
""")
n.code(r"""
plot [ named "finite elements" (line .x .angle (range 0 41 |> map ({ x = it * fine.h.x / meter, angle = angleAt fine twisted it / degree }))),
       named "Saint-Venant" (curve (saintVenant * it * meter / degree) 0 1) ]
  |> titled "Twisting" "the angle of each cross-section" |> xLabel "x (m)" |> yLabel "angle (degrees)"
""")
n.md(r"""
## Step 6: stress, and the bar in 3D

The strain in a brick, from its corners' displacements, at its centre: ε_pq = ½ Σᵢ (∂_qNᵢ u_ip + ∂ₚNᵢ u_iq); the stress, σ = λ tr ε I + 2 μ ε. Engineers judge whether steel yields by one number made from the six stresses, the **von Mises stress**; mild steel yields at about 250 MPa.
""")
n.code(r"""
centre := { x = 0, y = 0, z = 0 }
vonMises m u e := let us = vlist u in
  let l = lame steel in
  let disp c p = nth us (3 * cornerNode m e c + p) in
  let strain p q = corners |> map (let g = grad m.h it centre in (along g q * disp it p + along g p * disp it q) / 2) |> sum in
  let tr = strain 0 0 + strain 1 1 + strain 2 2 in
  let s p q = 2 * l.mu * strain p q + (if p == q then l.lambda * tr else 0 * l.lambda) in
  sqrt (((s 0 0 - s 1 1) ^ 2 + (s 1 1 - s 2 2) ^ 2 + (s 2 2 - s 0 0) ^ 2) / 2 + 3 * (s 0 1 ^ 2 + s 1 2 ^ 2 + s 2 0 ^ 2))
""")
n.md(r"""
For the picture, the outside faces of the bar: each face of a brick that is on the surface becomes two triangles, at its corners' displaced positions (magnified, since the real displacements are millimetres), coloured by its brick's stress:
""")
n.code(r"""
faces := [ { axis = 0, side = -1 }, { axis = 0, side = 1 }, { axis = 1, side = -1 }, { axis = 1, side = 1 }, { axis = 2, side = -1 }, { axis = 2, side = 1 } ]
onSurface m e f := let i = along e f.axis in let top = if f.axis == 0 then m.nx else if f.axis == 1 then m.ny else m.nz in
  (f.side == -1 && i == 0) || (f.side == 1 && i == top - 1)
faceCorners f := corners |> filter (along it f.axis == f.side)
picture m u scale :=
  let us = vlist u in
  let ns = nodesOf m in
  let quads = bricksOf m |> flatMap (\e -> faces |> filter (onSurface m e) |> map (\f -> { e = e, f = f })) in
  let stress = quads |> map (vonMises m u .e / (10 ^ 6 * pascal)) in
  let place c e = let nd = nth ns (cornerNode m e c) in let k = nd.id in
    { x = (nd.x + scale * nth us (3 * k)) / meter, y = (nd.y + scale * nth us (3 * k + 1)) / meter, z = (nd.z + scale * nth us (3 * k + 2)) / meter } in
  let order f = let cs = faceCorners f in
    let a = nth cs 0 in let b = nth cs 1 in let c = nth cs 2 in let d = nth cs 3 in [a, b, d, c] in
  { points = quads |> flatMap (\q -> order q.f |> map (place it q.e)),
    triangles = range 0 (length quads) |> flatMap ([{ a = 4 * it, b = 4 * it + 1, c = 4 * it + 2 }, { a = 4 * it, b = 4 * it + 2, c = 4 * it + 3 }]),
    values = stress |> flatMap (\s -> [s, s, s, s]) }
""")
n.code(r"""
bent := solveCG fineK (loads fine down)
scene [mesh (picture fine bent 50)] |> titled "Bending, 50 times magnified" "von Mises stress (MPa): highest at the clamped end, top and bottom" |> colorLabel "MPa" |> palette "inferno" |> xLabel "x (m)" |> yLabel "y (m)" |> zLabel "z (m)"
""")
n.md(r"""
The stress is highest at the clamp, on the top and bottom faces, where the bending moment is largest. Beam theory gives σ = M z / I. The model reports each brick's stress at its centre: for the outermost bricks next to the clamp (z = ±37.5 mm, 12.5 mm from it) beam theory says 44 MPa and the model 42; halfway along the bar, 22 against 21. Along the middle line, where bending stretches nothing, the stress falls to the shear alone.

### The app

Both load cases, and the magnification. The two solutions are computed once, above; the app only draws them:
""")
n.code(r"""
type Show = Case Str | Scale Num

barView s :=
  let u = if s.load == "bending" then bent else twisted in
  let pic = picture fine u s.scale in
  ui.page "A steel bar, 1 m"
    [ ui.choose "Load" ["bending", "torsion"] s.load Case,
      ui.slider "Magnified" 1 200 s.scale Scale ]
    [ ui.grid [ ui.stat "Highest stress (MPa)" (fmt 0 (maximum pic.values)), ui.stat "Unknowns" (3 * length (nodesOf fine)) ],
      ui.card (if s.load == "bending" then "10 kN down at the end" else "2 kN m of torque at the end")
        [ui.view (scene [mesh pic] |> colorLabel "von Mises stress (MPa)" |> palette "inferno" |> xLabel "x (m)" |> yLabel "y (m)" |> zLabel "z (m)")] ]

barApp := ui.app { init = { load = "torsion", scale = 60 }, update = \msg s -> (match msg with | Case c -> { s with load = c } | Scale k -> { s with scale = k }), view = barView }
barApp
""")
n.md(r"""
In torsion the stress is highest at the middle of each side and near zero at the corners and along the axis: Saint-Venant's picture, and the reason a square shaft is no stronger in torsion than the circle inside it.
""")
n.md(r"""
## Step 7: seismic waves

The same bricks and the same stiffness, now in motion. A slice of rock 3 km wide and 1.5 km deep, its top a free surface, is struck by a short vertical push 50 m below the surface, as a seismic survey's source does. Newton's law for every node at once is

M ü + K u = f(t)

with M the masses. Giving each node the mass of its share of the bricks around it (a **lumped** mass matrix, diagonal) makes the acceleration a division instead of a linear system, so the **central difference** scheme steps forward in time with one matrix product a step:

u(t + Δt) = 2 u(t) − u(t − Δt) + Δt² M⁻¹ (f(t) − K u(t))

The step must be shorter than the time a wave takes to cross a brick (the Courant–Friedrichs–Lewy condition), here Δt = 4 ms for 50 m bricks.

The rock: ρ = 2500 kg/m³, E = 18.75 GPa, ν = 0.25. Elastic solids carry two kinds of wave, and their speeds follow from the Lamé constants: compression waves (P) at √((λ + 2μ)/ρ) and shear waves (S) at √(μ/ρ). The units check that a modulus over a density is a speed squared:
""")
n.code(r"""
rock := { young = 18.75 * 10 ^ 9 * pascal, poisson = 0.25, density = 2500 * kilogram / meter ^ 3 }
speeds mat := let l = lame mat in { p = sqrt ((l.lambda + 2 * l.mu) / mat.density), s = sqrt (l.mu / mat.density) }
{ p = (speeds rock).p, s = (speeds rock).s }
""")
n.md(r"""
Along a free surface there is a third wave, found by Lord Rayleigh in 1885: it rolls along the surface and fades with depth, and it is what shakes buildings in an earthquake. Its speed c is the root of **Rayleigh's equation**, with ξ = c/v_S and k = v_S/v_P:

(2 − ξ²)² = 4 √(1 − k² ξ²) √(1 − ξ²)

Solved by Newton's method: from a guess x, the next is x − f(x) / f′(x). The derivative f′ is exact, by automatic differentiation, and `settle` runs the steps until the answer stops changing:
""")
n.code(r"""
rayleigh k x := (2 - x ^ 2) ^ 2 - 4 * sqrt (1 - k ^ 2 * x ^ 2) * sqrt (1 - x ^ 2)
newtonStep f x := x - f x / derivative f x
xi := iterate (newtonStep (rayleigh ((speeds rock).s / (speeds rock).p))) 0.9 |> settle 1e-12
{ ratio = xi, rayleigh = xi * (speeds rock).s }
""")
n.md(r"""
0.919 of the shear speed, for ν = 0.25 the textbook value. Now the model. The slice is one brick thick, its sideways (y) displacements held at zero, which makes it **plane strain**: a cut through a solid that extends far in y. 60 × 30 bricks of 50 m:
""")
n.code(r"""
ground := { length = 3000 * meter, width = 50 * meter, height = 1500 * meter }
quake := meshOf ground 60 1 30
groundK := assembleWith rock quake (it % 3 == 1)
groundNodes := nodesOf quake
zero := vec (range 0 (3 * length groundNodes) |> map (\-> 0 * meter))
along3 ns f := matchSize zero (vec (range 0 (3 * length ns) |> map (f (nth ns (floor (it / 3))) (it % 3))))
""")
n.md(r"""
The masses: each brick gives an eighth of its mass to each corner. The source: a **Ricker wavelet**, the standard pulse of seismic modelling, of 4 Hz, pushing down at the node 500 m from the left edge and 50 m deep. And at the left, right and bottom edges, a **sponge**: in the last 400 m, the motion is damped a little each step (Cerjan et al., 1985), so the waves leave the model instead of bouncing back from its edges (the top stays free: it is the ground surface):
""")
n.code(r"""
edge i top := if i == 0 || i == top then 1 else 2
mass := along3 groundNodes (\nd _ -> rock.density * quake.h.x * quake.h.y * quake.h.z / 8 * edge nd.ix quake.nx * edge nd.iy quake.ny * edge nd.iz quake.nz)
sourceX := 500 * meter
atSource := along3 groundNodes (\nd p -> if p == 2 && nd.ix == 10 && nd.iz == quake.nz - 1 then 0.5 else 0)
ricker f0 t0 t := let a = (pi * f0 * (t - t0)) ^ 2 in (1 - 2 * a) * exp (0 - a)
sponge := along3 groundNodes (\nd _ ->
  let d = minimum [nd.ix, quake.nx - nd.ix, nd.iz] in if d >= 8 then 1 else exp (0 - (0.05 * (8 - d)) ^ 2))
""")
n.md(r"""
The time loop. Each step keeps the two last displacements, and records the vertical motion of every node along the surface, as a line of seismometers would; every 25th step (each tenth of a second) it keeps the whole field, for the pictures:
""")
n.code(r"""
dt := 0.004 * second
receivers := groundNodes |> filter (.iy == 0 && .iz == quake.nz)
times v w := vzip (\a b -> a * b) v w
step s k :=
  let t = k * dt in
  let force = (10 ^ 9 * newton * ricker (4 * hertz) (0.3 * second) t) * atSource in
  let accel = vzip (\f mm -> f / mm) (force - mulSparse groundK s.cur) mass in
  let next = times sponge (2 * s.cur - times sponge s.prev + dt ^ 2 * accel) in
  let us = vlist next in
  { prev = s.cur, cur = next,
    trace = append s.trace [receivers |> map ({ x = .x, t = t, uz = nth us (3 * .id + 2) })],
    frames = if k % 25 == 0 then append s.frames [{ t = t, u = next }] else s.frames }
run := range 0 451 |> foldl step { prev = zero, cur = zero, trace = [], frames = [] }
{ steps = length run.trace, frames = length run.frames, unknowns = 3 * length groundNodes }
""")
n.md(r"""
1.8 seconds of shaking, 451 steps. Laid out as a seismologist would, time down and distance across, the surface records show the waves as lines whose slope is their speed. Red is up, blue is down; the dashed lines are the P, S and Rayleigh speeds computed above, starting at the source:
""")
n.code(r"""
gather := run.trace |> flatMap (\row -> row) |> filter ((round (.t / dt)) % 2 == 0)
arrival v x := 0.3 * second + abs (x - sourceX) / v
speedLines name v := named name (line .x .t (range 0 61 |> map ({ x = it * 50 * meter / km, t = arrival v (it * 50 * meter) / second })))
plot [ diverging (.x / km) (.t / second) (.uz / mm) gather,
       speedLines "P" (speeds rock).p, speedLines "S" (speeds rock).s, speedLines "Rayleigh" (xi * (speeds rock).s) ]
  |> titled "A shot gather" "vertical motion along the surface; the source is at 0.5 km" |> xLabel "distance (km)" |> yLabel "time (s)" |> zLabel "mm" |> yRange 0 1.8
""")
n.md(r"""
The strongest band follows the Rayleigh line: the surface wave carries most of the energy along the ground, which is why it does the damage in earthquakes. The P wave arrives first and faint (a vertical push sends little of it along the surface); the S wave rides just ahead of the Rayleigh wave, hard to separate this close to the source.

A number to check: when each seismometer from 0.6 to 1.8 km from the source saw its largest motion, fitted with a straight line. Its slope is the speed of the surface wave:
""")
n.code(r"""
peaks := receivers |> filter (.x - sourceX >= 600 * meter && .x - sourceX <= 1800 * meter) |> map (\nd ->
  let col = run.trace |> map (nth it nd.ix) in
  { x = nd.x, t = (first (sortBy (0 - abs .uz / mm) col)).t })
fitSlope ps := correlation (map .x ps) (map .t ps) * sd (map .t ps) / sd (map .x ps)
{ measured = 1 / fitSlope peaks, rayleigh = xi * (speeds rock).s }
""")
n.md(r"""
The model's surface wave runs 4 % slower than Rayleigh's speed: eight bricks to a wavelength, the grid holds the wave back slightly (**numerical dispersion**), and the error shrinks with smaller bricks.

### The wavefield, in 3D

The slice seen from the front, moved by its displacements (magnified) and coloured by the vertical motion. Turn it to see the surface roll:
""")
n.code(r"""
peak := run.frames |> map (\f -> maximum (map abs (vlist f.u))) |> maximum
wavePicture f magnify :=
  let us = vlist f.u in
  let front = groundNodes |> filter (.iy == 0) in
  let k = magnify * 100 * meter / peak in
  { points = front |> map ({ x = (.x + k * nth us (3 * .id)) / km, y = 0, z = (.z + k * nth us (3 * .id + 2)) / km }),
    triangles = range 0 quake.nz |> flatMap (\j -> range 0 quake.nx |> flatMap (let a = it + (quake.nx + 1) * j in [{ a = a, b = a + 1, c = a + quake.nx + 2 }, { a = a, b = a + quake.nx + 2, c = a + quake.nx + 1 }])),
    values = front |> map (nth us (3 * .id + 2) / mm) }
scene [mesh (wavePicture (nth run.frames 8) 1)] |> palette "coolwarm" |> titled "0.8 s after the push" "displacements magnified; colour: vertical motion" |> colorLabel "mm" |> xLabel "x (km)" |> zLabel "z (km)"
""")
n.md(r"""
The app plays the whole run: move the time and watch the P wave's half circle outrun the S wave, the Rayleigh wave roll along the top, and the sponge swallow what reaches the edges.
""")
n.code(r"""
type Frame = At Num | Magnify Num

waveView s :=
  let f = nth run.frames s.frame in
  ui.page "Seismic waves"
    [ ui.slider "Time (tenths of a second)" 0 (length run.frames - 1) s.frame At,
      ui.slider "Magnified" 0.2 3 s.magnify Magnify ]
    [ ui.grid [ ui.stat "Time (s)" (fmt 2 (f.t / second)), ui.stat "Rayleigh speed (m/s)" (fmt 0 (xi * (speeds rock).s / (meter / second))) ],
      ui.card "A vertical push 50 m down, 4 Hz"
        [ui.view (scene [mesh (wavePicture f s.magnify)] |> palette "coolwarm" |> colorLabel "vertical motion (mm)" |> xLabel "x (km)" |> zLabel "z (km)")] ]

waveApp := ui.app { init = { frame = 6, magnify = 1 }, update = \msg s -> (match msg with | At k -> { s with frame = round k } | Magnify m -> { s with magnify = m }), view = waveView }
waveApp
""")
n.md(r"""
## In short

| step | in quiri | checked |
|---|---|---|
| material | λ and μ from E and ν | in pascals |
| one brick | the stiffness formula in index notation, Gauss quadrature | N/m; rigid motions cost nothing |
| the bar | `sparse` sums the bricks' entries; the clamp keeps 1 on its diagonal | |
| solving | `solveCG (assemble m) (loads m f)` | N divided by N/m is m |
| bending | three meshes against Euler–Bernoulli and Timoshenko | converges from below: shear locking |
| torsion | twist rate against Saint-Venant, J = 0.1406 a⁴ | 5 % stiff |
| stress | von Mises from the strains, on the deformed surface in 3D | MPa |
| seismic waves | central differences with lumped masses; a Ricker source; sponge edges | P, S and Rayleigh speeds; the surface wave against Rayleigh's equation |

The [3D notebook](space.ipynb) has more on scenes: stars, a brain MRI, isosurfaces.
""")
print(n.write(sys.argv[1]), 'cells')
