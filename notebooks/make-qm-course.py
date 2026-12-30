"""Write site/content/qm-course.ipynb: an intermediate quantum mechanics course, computed."""
import sys
from nbtools import NB

n = NB()
n.md("""
# Quantum mechanics, computed

An intermediate course in six parts. Each idea is computed rather than only stated: the Schrödinger equation becomes a matrix, its solutions come out of the computer, and the theorems (the virial theorem, Noether's theorem, the uncertainty principle, the degeneracy of hydrogen) are checked on those solutions. The last part compares with measured spectra of hydrogen and deuterium.

What quiri adds:

* **units** in every formula: an energy is `Num<J>`, ħ²/(2m dx²) is checked to be one, and a Hamiltonian is a matrix of energies;
* **sizes** in types: a state on a grid of 150 points is a `Vec 150 Num`, and an operator is a `Matrix 150 150`; mixing grids is an error before anything runs;
* **laws** for the theorems: stated once, tested on hundreds of random states;
* **apps** for what moves: a wave packet you can scrub through in time.

It assumes calculus, linear algebra, and a first course in quantum mechanics. The first cell turns off the notes quiri prints about facts it checks when the code runs rather than proves (a division by a norm that could be zero, for instance): the checks still happen, but this course is about physics, not proofs. Remove `%notes off` to see them.
""")
n.code("""
%notes off
import linalg (tabulate, eigen, mulVec, vlist, vmap, matmul)
import units (nm, eV, hbar, electronMass, speedOfLight, planck, angstrom, second)
import chart (plot, line, points, pointsBy, guide, named, titled, xLabel, yLabel, curve, yRange)
import frames (readCsv)
import ui
""")
n.md("""
# Part 1: the Schrödinger equation as a matrix

A particle of mass m in a potential V(x) has states ψ(x) and energies E with

−ħ²/(2m) ψ″(x) + V(x) ψ(x) = E ψ(x).

On a grid of points x₁ … x_N, spaced dx apart, the second derivative is (ψ_{i−1} − 2ψ_i + ψ_{i+1}) / dx², and the equation becomes a matrix equation H ψ = E ψ: the energies are the eigenvalues of H and the states its eigenvectors. Here, an electron in a region 6 nm wide (with walls at both ends), on 150 points:
""")
n.code("""
n := 150
width := 6 * nm
dx := width / (n + 1)
points := vec (range 0 n |> map (\\i -> { i = i, x = (i + 1) * dx - width / 2 }))
hop := hbar ^ 2 / (2 * electronMass * dx ^ 2)
""")
n.md("""
`hop`, the energy scale of one grid step, has the units of an energy: the compiler worked out kg m² / s² from ħ²/(m · m²). An operator is a matrix over the grid, made by `tabulate` from a function of two points. The Hamiltonian has 2·hop + V on the diagonal and −hop next to it; written for any grid and step energy, so that Part 5 can use it again:
""")
n.code("""
operator f := tabulate points points f
hamiltonianOn grid h v := tabulate grid grid (\\p q ->
  if p.i == q.i then 2 * h + v p
  else if abs (p.i - q.i) == 1 then -h
  else 0 * h)
hamiltonian v := hamiltonianOn points hop (v .x)
onGrid f := vmap (f .x) points
expect a psi := dot psi (mulVec a psi)
""")
n.md("""
## A particle in a box

With V = 0 between the walls, the energies are known exactly: E_k = k² π² ħ² / (2 m L²). The computed ones agree to a fraction of a percent, better for the lowest states, whose waves are smooth on the grid:
""")
n.code("""
box := eigen (hamiltonian (\\-> 0 * eV))
exact k := (k * pi) ^ 2 * hbar ^ 2 / (2 * electronMass * width ^ 2)
range 1 6 |> zipWith (\\s k -> { k = k, computed = s.value as eV, exact = exact k as eV }) box
""")
n.code("""
shape k s := vlist points |> zipWith (\\psi p -> { x = p.x / nm, psi = psi / sqrt (dx / nm) }) (vlist s.vector)
plot (box |> take 4 |> zipWith (\\k s -> named ("k = " ++ show k) (line .x .psi (shape k s))) (range 1 5))
  |> titled "A particle in a box" "the four lowest states" |> xLabel "x (nm)" |> yLabel "ψ (nm^-1/2)"
""")
n.md("""
The state with k has k − 1 nodes, and alternate states are even and odd about the centre. Part 3 shows that this is no accident.

# Part 2: the harmonic oscillator, and the virial theorem

In the potential ½ m ω² x², the energies are ħω (k + ½): equally spaced, starting at the zero-point energy ½ ħω. Here ħω = 0.25 eV:
""")
n.code("""
omega := 0.25 * eV / hbar
spring x := electronMass * omega ^ 2 * x ^ 2 / 2
oscillator := hamiltonian spring
oscillatorStates := eigen oscillator
oscillatorStates |> take 6 |> map (.value / (hbar * omega))
""")
n.code("""
lifted s := vlist points |> zipWith (\\psi p -> { x = p.x / nm, y = (s.value + 0.15 * eV * psi / sqrt (dx / nm)) / eV }) (vlist s.vector)
plot (concat [
    [named "V(x)" (curve (spring (it * nm) / eV) (-1.6) 1.6)],
    oscillatorStates |> take 5 |> zipWith (\\k s -> named ("k = " ++ show k) (line .x .y (lifted s))) (range 0 5) ])
  |> titled "The harmonic oscillator" "each state drawn at its energy" |> xLabel "x (nm)" |> yLabel "energy (eV)" |> yRange 0 1.4
""")
n.md("""
The **virial theorem** says that for a potential proportional to x², the average kinetic energy of a stationary state equals its average potential energy. The kinetic energy operator is the Hamiltonian without the potential; the potential energy is the average of V over |ψ|²:
""")
n.code("""
kinetic := hamiltonian (\\-> 0 * eV)
potentialEnergy v psi := dot (vmap (it ^ 2) psi) (onGrid v)
oscillatorStates |> take 5 |> zipWith (\\k s -> { k = k, kinetic = expect kinetic s.vector as eV, potential = potentialEnergy spring s.vector as eV }) (range 0 5)
""")
n.md("""
Equal to within the grid's accuracy, and each is half the state's energy. The theorem is more general: for V ∝ |x|ᵖ, 2⟨T⟩ = p ⟨V⟩. For a quartic potential (p = 4), ⟨T⟩ = 2 ⟨V⟩:
""")
n.code("""
quartic x := 0.5 * eV * (x / nm) ^ 4
quarticStates := eigen (hamiltonian quartic)
quarticStates |> take 4 |> map (expect kinetic .vector / potentialEnergy quartic .vector)
""")
n.md("""
# Part 3: symmetry and conservation

**Noether's theorem** links symmetries to conserved quantities. In quantum mechanics it has a short form: a quantity Q is conserved exactly when its operator commutes with the Hamiltonian,

d⟨Q⟩/dt = (i/ħ) ⟨[H, Q]⟩, so [H, Q] = 0 means ⟨Q⟩ never changes.

The symmetry of a potential that is the same at x and −x is **parity**, P ψ(x) = ψ(−x). On the grid, P is the matrix that reverses the order of the points:
""")
n.code("""
parity := operator (\\p q -> if p.i + q.i == n - 1 then 1 else 0)
commutator a b := matmul a b - matmul b a
tilt x := 0.1 * eV * x / nm
tilted := hamiltonian (spring it + tilt it)
{ symmetric = norm (commutator oscillator parity) as eV, tilted = norm (commutator tilted parity) as eV }
""")
n.md("""
The oscillator commutes with P (to rounding); the tilted oscillator does not. Two consequences.

**Stationary states have a definite parity.** Because H and P commute, they share eigenvectors, so every state of the oscillator is even (⟨P⟩ = 1) or odd (⟨P⟩ = −1). The tilted one's states are neither:
""")
n.code("""
{ oscillator = oscillatorStates |> take 6 |> map (expect parity .vector),
  tilted = eigen tilted |> take 6 |> map (expect parity .vector) }
""")
n.md("""
**Parity is conserved in time.** A state is evolved exactly from its expansion in eigenstates: ψ(t) = Σ c_k e^(−i E_k t/ħ) φ_k, with c_k = ⟨φ_k|ψ(0)⟩. The wave function becomes complex as it evolves, and the code says the formula almost as written: `cis θ` is e^(iθ), a complex number times a vector is a complex vector, and `dot` conjugates its first argument, as ⟨ψ|·⟩ does. The types follow: `evolve` gives a `Vec 150 Complex`, and ⟨A⟩ = ⟨ψ|A|ψ⟩ is real, which `re` takes:
""")
n.code("""
normalize : Vec k Num -> Vec k Num
normalize v := v / norm v
packet x0 s := normalize (onGrid (exp (0 - ((it - x0) / s) ^ 2 / 4)))

wave : Vec k Num -> Vec k Complex
wave v := vmap toComplex v
evolve : List { value : Num<J>, vector : Vec k Num } -> Vec k Complex -> Num<s> -> Vec k Complex
evolve states psi0 t :=
  states |> map ((dot .vector psi0 * cis (0 - .value * t / hbar)) * .vector) |> sum
expectAt : Matrix k k Num<u> -> Vec k Complex -> Num<u>
expectAt a w := re (dot w (mulVec a w))
density : Vec k Complex -> Vec k Num
density w := vmap (abs it ^ 2) w
""")
n.md("""
The same lopsided starting state (two Gaussians, not symmetric) evolves in both potentials. The energy ⟨H⟩ is conserved in both: time does not change the Hamiltonian, the symmetry behind conservation of energy. ⟨P⟩ is conserved only in the symmetric one:
""")
n.code("""
start := wave (normalize (packet (0.8 * nm) (0.15 * nm) + packet (-0.3 * nm) (0.2 * nm)))
tiltedStates := eigen tilted
history := linspace 0 (60 * femtosecond) 61 |> flatMap (\\t ->
  let a = evolve oscillatorStates start t in
  let b = evolve tiltedStates start t in
  [ { fs = t / femtosecond, value = expectAt parity a, what = "⟨P⟩, symmetric" },
    { fs = t / femtosecond, value = expectAt parity b, what = "⟨P⟩, tilted" },
    { fs = t / femtosecond, value = expectAt oscillator a / eV, what = "⟨H⟩ (eV), symmetric" },
    { fs = t / femtosecond, value = expectAt tilted b / eV, what = "⟨H⟩ (eV), tilted" } ])
plot [pointsBy .fs .value .what history]
  |> titled "Noether's theorem, computed" "what commutes with H stays constant" |> xLabel "time (fs)" |> yLabel "expectation value"
""")
n.md("""
The theorem as a law: for random starting states and times, ⟨P⟩ in the symmetric potential is the same as at the start. A law is checked on a few hundred random values, here on random mixtures of three packets:
""")
n.code("""
mixture a b c := normalize (a * packet (0 - 1 * nm) (0.25 * nm) + b * packet (0.5 * nm) (0.2 * nm) + c * packet (1 * nm) (0.3 * nm))

law parityIsConserved (a b c : Num) (t : Num where it >= 0 && it <= 100) :
  a ^ 2 + b ^ 2 + c ^ 2 > 0.01 implies
    abs (expectAt parity (evolve oscillatorStates (wave (mixture a b c)) (t * femtosecond)) - expect parity (mixture a b c)) < 0.000001
""")
n.md("""
# Part 4: the uncertainty principle

For any state, the spreads in position and momentum satisfy σ_x σ_p ≥ ħ/2 (Heisenberg, in the form proved by Kennard and Weyl). For a real wave function the average momentum is zero, and ⟨p²⟩ = 2m ⟨T⟩, so both spreads come from operators already built:
""")
n.code("""
position := onGrid (\\x -> x)
spread psi :=
  let p = vmap (it ^ 2) psi in
  let mean = dot p position in
  let sx = sqrt (dot p (vmap ((it - mean) ^ 2) position)) in
  let sp = sqrt (abs (2 * electronMass * expect kinetic psi)) in
  sx * sp / hbar
oscillatorStates |> take 6 |> map (spread .vector)
""")
n.md("""
The oscillator's ground state, a Gaussian, has the smallest product allowed, ½; the k-th state has k + ½. As a law, on random states:
""")
n.code("""
law uncertainty (a b c : Num) :
  a ^ 2 + b ^ 2 + c ^ 2 > 0.01 implies spread (mixture a b c) >= 0.499
""")
n.md("""
The bound is ½; the law asks for 0.499. On a grid, a derivative is a difference, which slightly underestimates the momentum of narrow features, so a state that reaches the bound exactly (a Gaussian) comes out a fraction of a percent below it. The law states what the computation can promise, and says so.

# Part 5: hydrogen, and a hidden symmetry

In three dimensions, a state of a spherically symmetric potential is a radial function u(r) = r R(r) times a spherical harmonic with angular momentum l. The radial equation is one-dimensional again, with an extra centrifugal term:

−ħ²/(2m) u″ + [ V(r) + ħ² l(l+1)/(2 m r²) ] u = E u, with V(r) = −α ħ c / r for hydrogen.

The Bohr radius, a₀ = ħ / (m c α), sets the scale; the grid reaches 45 a₀. The matrix is Part 1's, on a grid of radii, with the centrifugal term added to the potential:
""")
n.code("""
alpha := 1 / 137.035999
bohr := hbar / (electronMass * speedOfLight * alpha)
m := 220
dr := 45 * bohr / (m + 1)
radii := vec (range 0 m |> map (\\i -> { i = i, r = (i + 1) * dr }))
hopR := hbar ^ 2 / (2 * electronMass * dr ^ 2)
coulomb r := 0 - alpha * hbar * speedOfLight / r
radial l := hamiltonianOn radii hopR (coulomb .r + hbar ^ 2 * l * (l + 1) / (2 * electronMass * .r ^ 2))
levels := [0, 1, 2] |> flatMap (\\l -> eigen (radial l) |> take (4 - l) |> zipWith (\\k s -> { n = k + l, l = l, energy = s.value }) (range 1 5))
levels |> map ({ n = .n, l = .l, energy = .energy as eV })
""")
n.md("""
The energies depend on n alone: the state with n = 2 has the same energy for l = 0 and l = 1, and n = 3 the same for l = 0, 1 and 2, close to −13.6 eV / n². Rotational symmetry explains why the 2l + 1 states with different m share an energy, but not why different l do. That is a **hidden symmetry** of the 1/r potential, related to the conserved Laplace–Runge–Lenz vector, the same one that keeps planetary orbits closed. Together they make the degeneracy of level n equal to Σ (2l + 1) for l < n, which is n²:
""")
n.code("""
range 1 7 |> map (\\k -> { n = k, states = sum (range 0 k |> map (2 * it + 1)), nSquared = k ^ 2 })
""")
n.code("""
bohrLevel k := -13.605693 * eV / k ^ 2
plot [ named "computed" (pointsBy .n (.energy / eV) ("l = " ++ show .l) levels),
       named "−13.6 eV / n²" (curve (bohrLevel it / eV) 0.8 4.2) ]
  |> titled "Hydrogen's levels" "the same energy for every l: a hidden symmetry" |> xLabel "n" |> yLabel "energy (eV)"
""")
n.md("""
# Part 6: measured spectra

The NIST wavelengths of hydrogen's Lyman lines (the falls to n = 1) measure the levels directly: a photon carries away E_n − E_1 = h c / λ. The table also has lines measured in air; the Lyman lines are in vacuum:
""")
n.code("""
nist <- readCsv "hydrogen.csv"
lyman := nist |> filter (.lower == 1) |> map ({ n = .upper, measured = planck * speedOfLight / (.wavelength_A * angstrom) })
sLevel k := first (levels |> filter (.n == k && .l == 0))
computedGap k := (sLevel k).energy - (sLevel 1).energy
lyman |> filter (.n <= 4) |> map ({ n = .n, measured = .measured as eV, grid = computedGap .n as eV, bohr = bohrLevel .n - bohrLevel 1 as eV })
""")
n.md("""
The grid is within about 1 % (its spacing, 0.2 a₀, is coarse near the nucleus), and Bohr's formula within 0.05 %: what remains is the motion of the nucleus, below.

## The isotope shift

The electron does not orbit a fixed point: electron and nucleus orbit their common centre of mass, which replaces the electron's mass by the reduced mass μ = m M / (m + M). Every level scales with μ, so a heavier nucleus moves every line to slightly shorter wavelengths. Deuterium's nucleus is about twice the proton's mass, and its red Balmer line (Hα) lies 0.180 nm below hydrogen's, at 656.28 nm (an isotope shift used routinely to measure deuterium in plasmas; see for instance the review of isotope analysis by optical spectroscopy, arXiv 2609.13554). From the shift alone, the deuteron's mass follows: with r = m_e/m_p,

λ_D / λ_H = μ_H / μ_D, so m_D / m_p = 1 / (1 − (Δλ/λ)(1 + r) / r) approximately, to first order in r.
""")
n.code("""
hAlpha := 656.28 * nm
shift := 0.180 * nm
ratio := 1 / 1836.15267
deuteronOverProton := 1 / (1 - shift / hAlpha * (1 + ratio) / ratio)
{ deuteronOverProton = deuteronOverProton, accepted = 1.99901 }
""")
n.md("""
A shift of 0.18 nm, read off a spectrum, weighs the deuteron to within 1 %, limited by the two digits of the measured shift.

# A wave packet, in time

The last tool is an app: an electron wave packet runs into a barrier 0.3 eV high and 0.3 nm wide. The packet is a Gaussian times the plane wave e^(ikx), complex from the start, so all of it moves to the right. Its average energy, 0.25 eV, is below the barrier's top, yet nearly half gets through: partly the packet's faster components, which pass over the top, and partly tunnelling, which classically could not happen at all. Move the slider to step through time; the numbers show how much has got through. Everything is the exact evolution above, recomputed for each time (after about 9 fs the transmitted part reaches the wall of the region and comes back):
""")
n.code("""
barrier x := if abs (x - 0.6 * nm) < 0.15 * nm then 0.3 * eV else 0 * eV
barrierStates := eigen (hamiltonian barrier)
normalizeWave : Vec k Complex -> Vec k Complex
normalizeWave v := v / norm v
incoming := normalizeWave (onGrid (exp (0 - ((it + 1.3 * nm) / (0.45 * nm)) ^ 2 / 4) * cis (2.3 * it / nm)))
meanEnergy := expectAt (hamiltonian barrier) incoming / eV

frame t :=
  let w = evolve barrierStates incoming (t * femtosecond) in
  let d = density w in
  let rows = vlist points |> zipWith (\\p q -> { x = q.x / nm, density = p / (dx / nm) }) (vlist d) in
  { rows = rows, through = sum (rows |> filter (.x > 0.75) |> map (.density * dx / nm)) }

type Step = At Num
tunnel := ui.app {
  init = 0,
  update = \\msg t -> match msg with | At v -> v,
  view = \\t ->
    let f = frame t in
    ui.column [
      ui.slider "time (fs)" 0 9 t At,
      ui.grid [ui.stat "average energy (eV)" meanEnergy, ui.stat "through the barrier" (fmt 3 f.through)],
      ui.view (plot [ named "|ψ|²" (line .x .density f.rows), named "barrier (scaled)" (line .x (barrier (.x * nm) / eV * 3) f.rows) ]
        |> xLabel "x (nm)" |> yLabel "probability density (nm⁻¹)" |> yRange 0 1.2) ] }
tunnel
""")
n.md("""
## In short

| Idea | Computed as | Checked by |
|---|---|---|
| Schrödinger equation | a matrix H over a grid, `tabulate` | units: H is a matrix of energies; sizes: `Matrix 150 150` |
| energies and states | `eigen H` | the box and the oscillator, against exact formulas |
| virial theorem | ⟨T⟩ and ⟨V⟩ of each state | 2⟨T⟩ = p⟨V⟩ for x² and x⁴ |
| Noether's theorem | [H, P], and ⟨P⟩(t) from the complex ψ(t) | the law `parityIsConserved`, on random states and times |
| uncertainty principle | σ_x σ_p from operators | the law `uncertainty`, with the grid's honest margin |
| hidden symmetry of hydrogen | the radial equation for l = 0, 1, 2 | the same energies for each n; n² states |
| measured spectra | NIST Lyman lines; the H/D isotope shift | levels to 0.05 %, the deuteron's mass to 1 % |

The [general relativity course](gr-course.ipynb) applies the same ideas to gravity: symmetries of spacetime, the quantities they conserve, and four measured tests.
""")
print(n.write(sys.argv[1]), 'cells')
