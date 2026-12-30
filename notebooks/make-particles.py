"""Write site/content/particles.ipynb: the CMS dimuon spectrum."""
import sys
from nbtools import NB

n = NB()
n.md("""
# The dimuon spectrum

In 2011 the CMS detector at CERN's Large Hadron Collider recorded collisions in which two muons flew out. Many of those muon pairs are what is left of a single heavier particle that lived far too briefly to be seen. The pair still remembers its parent: the pair's **invariant mass** equals the parent's mass. Count how often each mass occurs, and particles appear as peaks.

The data are 40,000 events picked at random from CMS's public *DoubleMu 2011A* sample (CERN Open Data portal). Energies and momenta are in GeV, with the speed of light set to 1.

Along the way: what types, refinements and laws contribute to an analysis like this.

## The data, by column

The file has one column per quantity and muon: `mu1.e, mu1.px, mu1.py, mu1.pz, mu1.q`, then the same for `mu2`. A dot in a column name nests, so each muon becomes a record of its own. `readColumns` keeps the data as columns: one list of 40,000 numbers per quantity, compact and quick to scan.
""")
n.code("""
cols <- readColumns "dimuons.csv" ?
""")
n.md("""
Whole columns combine at once. The two muons come from a neutral particle, so their charges should cancel in every event:
""")
n.code("""
count (it != 0) (zipWith (+) cols.mu1.q cols.mu2.q)
""")
n.md("""
For physics, one event at a time is more natural. `rows` turns the columns into a list of events, and its type follows from the columns' type: each event has an `mu1` and an `mu2` record.
""")
n.code("""
events := rows cols ?
""")
n.md("""
## Four-vectors

A particle's energy and momentum form a four-vector (E, pₓ, p_y, p_z). Each muon record already is one, with its charge as an extra field. Records of numbers add field by field, so the four-vector of a pair is simply `mu1 + mu2` (the charges add up too, to the pair's total charge). The spacetime product below only needs the four momentum fields, and its inferred type says exactly that, so it works for muons, photons or protons alike.
""")
n.code("""
dot a b := a.e * b.e - a.px * b.px - a.py * b.py - a.pz * b.pz
""")
n.md("""
The invariant mass is the length of the total four-vector in spacetime: m² = p·p, with the minus signs of special relativity. Taking the square root needs m² ≥ 0. Does it follow?
""")
n.code("""
%proofs
massOf p := sqrt (dot p p)
""")
n.md("""
It does not: a four-vector can be *spacelike*, with m² < 0. A real pair of particles never is, but measured momenta are rounded, and the solver is right not to assume physics it has not been told. So the fact becomes part of `massOf`'s type, `dot p p >= 0` for its four-vector `p`, and it is checked wherever `massOf` is used. How often would that check fail on real data?
""")
n.code("""
squares := map (let p = .mu1 + .mu2 in dot p p) events
count (it < 0) squares
""")
n.md("""
We decide explicitly: rounding errors below zero count as zero. `max`'s type says its result is at least each of its arguments, which is all the proof needs:
""")
n.code("""
%proofs
mass p := sqrt (max 0 (dot p p))
""")
n.md("""
The mass of every event. Inside parentheses, `.mu1` means "this event's `mu1`", so `(mass (.mu1 + .mu2))` is a function of the event, the same as `\\ev -> mass (ev.mu1 + ev.mu2)`:
""")
n.code("""
masses := map (mass (.mu1 + .mu2)) events
""")
n.md("""
## A histogram with logarithmic bins

The masses span almost three orders of magnitude, so the bins grow by a constant factor. The signature states what the bins need: a positive lower edge, an upper edge above it, at least one bin. From those facts the compiler proves that every logarithm, division and bin width is well defined (`log (hi / lo)` is not zero because `hi / lo > 1`):
""")
n.code("""
%proofs
logHistogram : (lo : Num where it > 0) -> (hi : Num where it > lo) -> (n : Num where it >= 1) -> List Num -> List { mass : Num, events : Num, perGeV : Num }
logHistogram lo hi n xs :=
  let width = log (hi / lo) / n in
  let index x = if x > lo then floor (log (x / lo) / width) else -1 in
  xs
    |> map index
    |> filter (it >= 0 && it < n)
    |> groupBy (it)
    |> map (
         let a = lo * exp (.key * width) in
         { mass = a * exp (width / 2), events = length .rows, perGeV = length .rows / (a * (exp width - 1)) })
    |> sortBy .mass
""")
n.code("""
spectrum := logHistogram 0.25 150 150 masses
""")
n.md("""
## The spectrum

A chart is a list of layers. Each layer names what goes on the axes with accessors (`.mass` is short for `\\b -> b.mass`) and the rows to draw; small functions then add a title, axis labels or log scales. Colours, fonts, grid and tooltips come with good defaults. The peak labels sit just above the highest bin near each known particle.
""")
n.code("""
known := [
  { name = "η", mass = 0.548 }, { name = "ω", mass = 0.78 }, { name = "φ", mass = 1.02 },
  { name = "J/ψ", mass = 3.097 }, { name = "ψ′", mass = 3.686 }, { name = "Υ", mass = 9.8 }, { name = "Z", mass = 91.19 } ]

labelHeight p := 1.7 * foldl (\\best b -> if abs (b.mass - p.mass) < 0.05 * p.mass then max best b.perGeV else best) 0 spectrum
peaks := known |> map ({ it with new y = labelHeight it }) |> filter (.y > 0)

plot [ steps .mass .perGeV spectrum, labels .mass .y .name peaks ]
  |> titled "Muon pairs at CMS, 2011" "40,000 events · CERN Open Data"
  |> xLabel "μμ invariant mass (GeV)" |> yLabel "events per GeV"
  |> logX |> logY
""")
n.md("""
Every peak is a particle, found here without any physics input beyond special relativity: the η, ρ, ω and φ mesons near 1 GeV, the J/ψ and ψ′ (charm and anticharm quarks, discovered in 1974), the Υ family (bottom quarks, 1977), and the Z boson at 91 GeV (1983). Between the peaks lies a smooth continuum of muon pairs produced directly.

## Three upsilons

Zooming in near 10 GeV, the Υ peak splits into three: the bound states of a bottom quark and its antiquark in their ground state and two excited states, like a hydrogen atom made of heavy quarks.
""")
n.code("""
%proofs
linearHistogram : (lo : Num) -> (hi : Num where it > lo) -> (n : Num where it >= 1) -> List Num -> List { mass : Num, events : Num, err : Num }
linearHistogram lo hi n xs :=
  let width = (hi - lo) / n in
  xs
    |> filter (it >= lo && it < hi)
    |> groupBy (floor ((it - lo) / width))
    |> map ({ mass = lo + (.key + 0.5) * width, events = length .rows, err = sqrt (length .rows) })
    |> sortBy .mass
""")
n.code("""
upsilons := [{ name = "Υ(1S)", mass = 9.460 }, { name = "Υ(2S)", mass = 10.023 }, { name = "Υ(3S)", mass = 10.355 }]

plot [ bars .mass .events (linearHistogram 8.5 11.5 60 masses), rules .mass .name upsilons ]
  |> titled "The Υ family" "muon pairs between 8.5 and 11.5 GeV"
  |> xLabel "μμ invariant mass (GeV)" |> yLabel "events per 50 MeV"
""")
n.md("""
## Weighing the Z boson

A second sample has 10,583 events selected near the Z. Here each muon (`mu1`, `mu2` again) is given in the detector's own coordinates: transverse momentum p_T, pseudorapidity η and azimuth φ. Turning those into a four-vector uses cos, sin and the hyperbolic functions, and the energy needs another square root. This time the compiler proves it valid, because `cosh` is at least 1 and squares are never negative:
""")
n.code("""
zEvents <- readCsv "zmumu.csv"
""")
n.code("""
%proofs
muonMass := 0.10566
fromDetector mu := {
  e = sqrt ((mu.pt * cosh mu.eta) ^ 2 + muonMass ^ 2),
  px = mu.pt * cos mu.phi, py = mu.pt * sin mu.phi, pz = mu.pt * sinh mu.eta }
zMasses := map (mass (fromDetector .mu1 + fromDetector .mu2)) zEvents
zBins := linearHistogram 70 110 80 zMasses
""")
n.md("""
The line shape of a short-lived particle is a relativistic Breit–Wigner curve. Its denominator, (m² − M²)² + M²Γ², must not vanish. A width that is zero or negative is unphysical, so rather than ask every caller to prove the parameters positive, the function handles that case itself; in the other branch the compiler proves the denominator positive and the result non-negative:
""")
n.code("""
%proofs
breitWigner : Num -> Num -> Num -> Num where it >= 0
breitWigner mz width m :=
  if mz > 0 && width > 0 then
    let d = m ^ 2 - mz ^ 2 in
    (mz * width) ^ 2 / (d ^ 2 + (mz * width) ^ 2)
  else 0
""")
n.md("""
The detector measures each muon's momentum to about a percent, which blurs the peak by a couple of GeV, more than the Z's natural width Γ = 2.495 GeV (measured precisely at the LEP collider). So the model is the Breit–Wigner curve smeared by a Gaussian of unknown width σ, the detector resolution. We fit the Z mass M and σ, with Γ fixed. The Gaussian guards against a zero width the same way:
""")
n.code("""
%proofs
gaussian : Num -> Num -> Num where it >= 0
gaussian sigma t := if sigma > 0 then exp (-(t ^ 2) / (2 * sigma ^ 2)) else 0

zWidth := 2.4952
offsets := linspace (-3) 3 25
smeared mz sigma m := sum (map (gaussian 1 it * breitWigner mz zWidth (m + it * sigma)) offsets)
""")
n.md("""
Below the peak there is a tail: a muon that radiates a photon on its way out loses energy, and the pair's mass comes out low. The simple model has no such tail, so the fit uses the window from 84 to 98 GeV, with a background that may slope. For each candidate M and σ, the normalisation and the background's two coefficients solve a 3×3 linear system, here by Cramer's rule, which divides by the determinant. The guard `det != 0` is exactly the proof those divisions need:
""")
n.code("""
fitAt mz sigma :=
  let rows = zBins
    |> filter (.mass > 84 && .mass < 98)
    |> map ({ f = smeared mz sigma .mass, x = .mass - 91, y = .events, w = 1 / max 1 .events }) in
  let total g = sum (map g rows) in
  let a11 = total (.w * .f * .f) in let a12 = total (.w * .f) in let a13 = total (.w * .f * .x) in
  let a22 = total .w in let a23 = total (.w * .x) in let a33 = total (.w * .x * .x) in
  let v1 = total (.w * .f * .y) in let v2 = total (.w * .y) in let v3 = total (.w * .x * .y) in
  let det = a11 * (a22 * a33 - a23 * a23) - a12 * (a12 * a33 - a23 * a13) + a13 * (a12 * a23 - a22 * a13) in
  if det != 0 then
    let norm = (v1 * (a22 * a33 - a23 * a23) - a12 * (v2 * a33 - a23 * v3) + a13 * (v2 * a23 - a22 * v3)) / det in
    let c0 = (a11 * (v2 * a33 - a23 * v3) - v1 * (a12 * a33 - a23 * a13) + a13 * (a12 * v3 - v2 * a13)) / det in
    let c1 = (a11 * (a22 * v3 - v2 * a23) - a12 * (a12 * v3 - v2 * a13) + v1 * (a12 * a23 - a22 * a13)) / det in
    Some { mz, sigma, norm, c0, c1, dof = length rows - 5,
           chi2 = total (let res = .y - norm * .f - c0 - c1 * .x in .w * res ^ 2) }
  else None

fits := linspace 90 92 41 |> flatMap (\\mz -> linspace 0.5 3 26 |> flatMap (\\s ->
  match fitAt mz s with | Some f -> [f] | None -> []))

best := match fits with
  | [] -> None
  | [f, ..rest] -> Some (foldl (\\a g -> if g.chi2 < a.chi2 then g else a) f rest)
""")
n.code("""
match best with
  | None -> markdown "no fit"
  | Some f -> markdown ("**M = " ++ fmt 2 f.mz ++ " GeV**, detector resolution σ = " ++ fmt 1 f.sigma ++ " GeV, χ² = " ++ fmt 0 f.chi2 ++ " for " ++ show f.dof ++ " degrees of freedom. The world average is M = 91.19 GeV.")
""")
n.md("""
The fit describes the window well (χ² close to the number of degrees of freedom), and the mass lands within 0.3 % of the world average. A full analysis calibrates the muon momenta at that level, which this simple fit does not. Below 84 GeV the data rise above the curve: that is the radiation tail, physics the model leaves out.
""")
n.code("""
model f m := f.norm * smeared f.mz f.sigma m + f.c0 + f.c1 * (m - 91)

zChart f :=
  plot [ band 84 98, errorBars .mass .events .err zBins |> named "data", curve (model f) 84 98 |> named "fit" ]
    |> titled "The Z boson" "10,583 events · fit window 84–98 GeV shaded"
    |> xLabel "μμ invariant mass (GeV)" |> yLabel "events per 0.5 GeV"

match best with | Some f -> zChart f | None -> markdown "no fit"
""")
n.md("""
## Laws of special relativity

Invariant mass is called invariant because every observer agrees on it. A boost along the beam with velocity β changes energy and momentum but not m². The speed limit −1 < β < 1 is a refinement, and from it the compiler proves that the Lorentz factor's square root and division are safe: (1 − β)(1 + β) is a product of two positive numbers.
""")
n.code("""
%proofs
boost : (beta : Num where it > -1 && it < 1) -> { e : Num, px : Num, py : Num, pz : Num } -> { e : Num, px : Num, py : Num, pz : Num }
boost beta p :=
  let gamma = 1 / sqrt ((1 - beta) * (1 + beta)) in
  { p with e = gamma * (p.e - beta * p.pz), pz = gamma * (p.pz - beta * p.e) }
""")
n.md("""
The invariance itself is a law about all velocities and all four-vectors. Floating-point arithmetic is not exact, and its rounding errors grow with γ² as the velocity nears the speed of light, so the law allows a relative error of 10⁻⁹ γ². Proving it would need the algebra of products, which the solver does not do; it is tested on random velocities and momenta instead:
""")
n.code("""
law massIsInvariant (beta : Num where it > -1 && it < 1) (p : { e : Num, px : Num, py : Num, pz : Num }) :
  let gamma2 = 1 / ((1 - beta) * (1 + beta)) in
  abs (dot (boost beta p) (boost beta p) - dot p p) <= 1e-9 * gamma2 * (1 + p.e ^ 2 + p.px ^ 2 + p.py ^ 2 + p.pz ^ 2)

law gammaAtLeastOne (beta : Num where it > -1 && it < 1) :
  1 / sqrt ((1 - beta) * (1 + beta)) >= 1
""")
n.md("""
## What the types did

* **Records** let one set of functions handle four-vectors from any source, whether the CSV's nested columns or the detector coordinates. The data moved between columns and rows without losing their types.
* **Refinements** marked exactly the places where physics enters the mathematics: the square root of m², the speed limit, a positive width or resolution. Some were proved (energies from detector coordinates, the Lorentz factor's square root, every logarithm in the histogram). The one that could not be proved, m² ≥ 0 for measured data, was a real question about real data, and counting answered it.
* **Laws** stated the principle behind the analysis, Lorentz invariance, and checked the code against it.

Next: [cosmology.ipynb](cosmology.ipynb) uses general relativity and supernovae to show that the expansion of the universe is accelerating.
""")

print(n.write(sys.argv[1]), 'cells')
