"""Write site/content/cosmology.ipynb: supernovae, general relativity, an accelerating universe."""
import sys
from nbtools import NB

n = NB()
n.md("""
# Is the expansion accelerating?

A type Ia supernova is a white dwarf that explodes when it grows too heavy, always with nearly the same peak brightness. How bright one looks therefore tells how far away it is, and its redshift z tells how much the universe has stretched while the light was on its way. In 1998 two teams compared the two and found distant supernovae fainter than expected: the expansion of the universe is speeding up (Nobel Prize in Physics, 2011).

The data are the Union2.1 compilation of the Supernova Cosmology Project (Suzuki et al. 2012): 580 supernovae, each with its redshift z, distance modulus μ = 5 log₁₀(d_L / 10 pc) and uncertainty σ.

What the language does here: a **value effect** carries the cosmological parameters, **refinements** state the conditions general relativity puts on them, and the compiler proves those conditions or says plainly that it checks them while the code runs.
""")
n.code("""
sne <- readCsv "union21.csv" ?
""")
n.md("""
## The Hubble diagram

Nearby, distance grows in proportion to redshift (Hubble's law), a straight line on these axes. Farther out the points bend away from it, and the shape of that bend is the history of the expansion.
""")
n.code("""
plot [errorBars .z .mu .sigma sne]
  |> titled "The Hubble diagram" "580 type Ia supernovae · Union2.1"
  |> xLabel "redshift z" |> yLabel "distance modulus μ" |> logX
""")
n.md("""
## The Friedmann equation

General relativity applied to a universe that is the same everywhere gives one equation for the expansion rate H at redshift z:

H(z)² = H₀² [ Ωm (1 + z)³ + Ωk (1 + z)² + ΩΛ ],  with Ωk = 1 − Ωm − ΩΛ.

Matter thins out as the volume grows, hence (1 + z)³; dark energy ΩΛ stays constant; Ωk measures the curvature of space. Light reaching us has travelled the comoving distance χ = ∫₀^z dz′ / E(z′), where E = H / H₀ and distances are in units of the Hubble distance c / H₀. In a flat universe (Ωk = 0) the luminosity distance is d_L = (1 + z) χ.

We start with a flat universe, the case the cosmic microwave background favours. Its one parameter Ωm is a value effect: the functions below read `OmegaM` like a variable, and whoever runs them chooses its value. The effect's type says what is physical: some matter, but no more than the whole budget.
""")
n.code("""
%proofs
effect Flat = OmegaM : Num where it > 0 && it <= 1 ?

expansion : (z : Num where it >= 0) -> <Flat> Num where it > 0
expansion z := sqrt (OmegaM * (1 + z) ^ 3 + 1 - OmegaM)
""")
n.md("""
From 0 < Ωm ≤ 1 and z ≥ 0 the compiler proves the square root's argument non-negative and the expansion rate positive. Every division by E below relies on that second fact.

Whoever runs these functions chooses Ωm, with a handler. `flat om` answers every `OmegaM` with `om`. Its signature passes the promise on: it only takes a physical Ωm, so the answer it gives keeps the effect's promise.
""")
n.code("""
%proofs
flat : (om : Num where it > 0 && it <= 1) -> (\\-> <Flat | e> a) -> <e> a
flat om := handler
  | OmegaM -> resume om
""")
n.md("""
## Integrating along the light's path

Simpson's rule on each interval between consecutive redshifts, then running sums. The parameter's type `List (Num where it >= 0)` promises that every redshift is non-negative, which is what each `expansion` call inside needs:
""")
n.code("""
%proofs
comoving : (zs : List (Num where it >= 0)) -> <Flat> List Num
comoving zs :=
  zipWith (\\a b -> (b - a) / 6 * (1 / expansion a + 4 / expansion ((a + b) / 2) + 1 / expansion b)) zs (drop 1 zs)
    |> scanl (+) 0
""")
n.md("""
A caller has to keep that promise. Here the supernovae are filtered to positive redshifts and uncertainties, sorted, and a zero put in front. The compiler follows the facts through the filter, the accessor and the list literal:
""")
n.code("""
%proofs
sorted := sne |> filter (.z > 0 && .sigma > 0) |> sortBy .z
redshifts := append [0] sorted.z
check := flat 0.3 (comoving redshifts)
""")
n.md("""
## Fitting

The model is μ = 5 log₁₀ d_L + M. The offset M combines the supernovae's true brightness with H₀, and it does not depend on the shape of the expansion, so for each candidate universe it is fitted directly: it is the weighted mean of the residuals.

Two facts here are beyond the solver: that every distance is positive (each is a running sum of positive steps, which takes induction to prove), and that a sum of positive weights is positive. The compiler says so, and checks both whenever the code runs:
""")
n.code("""
fitOffset ds :=
  let rows = zipWith (\\s d -> { w = 1 / s.sigma ^ 2, r = s.mu - 5 * log10 d }) sorted ds in
  let offset = sum (map (.w * .r) rows) / sum rows.w in
  { offset, chi2 = sum (map (.w * (.r - offset) ^ 2) rows) }

fitFlat : (om : Num where it > 0 && it <= 1) -> { offset : Num, chi2 : Num }
fitFlat om :=
  let chi = flat om (comoving redshifts) in
  fitOffset (zipWith (\\s c -> (1 + s.z) * c) sorted (drop 1 chi))
""")
n.md("""
Scan Ωm from 0.05 to 1 in steps of 0.01. Each value comes from `linspace`, whose type bounds its elements, so the promise 0 < Ωm ≤ 1 that `fitFlat` and `flat` ask for is proved rather than checked:
""")
n.code("""
%proofs
scan := linspace 0.05 1 96 |> map ({ omegaM = it, fit = fitFlat it })
best := foldl (\\a g -> if g.fit.chi2 < a.fit.chi2 then g else a) { omegaM = 0.3, fit = { offset = 0, chi2 = 1e99 } } scan
""")
n.md("""
The best value is used below wherever a physical Ωm is required, so its range is stated once. The compiler cannot follow a minimum through a list, so this is checked when it is computed; from then on it is a known fact:
""")
n.code("""
omegaMatter : Num where it > 0 && it <= 1
omegaMatter := best.omegaM
""")
n.code("""
near := scan |> filter (.fit.chi2 < best.fit.chi2 + 1) |> map .omegaM
markdown ("**Ωm = " ++ fmt 2 omegaMatter ++ "** (68 % range " ++ fmt 2 (foldl min omegaMatter near) ++ " to " ++ fmt 2 (foldl max omegaMatter near)
  ++ "), so ΩΛ = " ++ fmt 2 (1 - omegaMatter) ++ ". χ² = " ++ fmt 0 best.fit.chi2 ++ " for " ++ show (length sorted - 2) ++ " degrees of freedom.")
""")
n.md("""
About 28 % matter and 72 % dark energy. The χ² close to the number of supernovae says the model describes the data to within their stated uncertainties.

## Accelerating?

The clearest picture compares everything with an **empty** universe, which neither speeds up nor slows down: d_L = z (1 + z/2). A decelerating universe puts distant supernovae closer, so brighter, than that; an accelerating one puts them farther. Below, the supernovae are averaged in bins of redshift and shown relative to the empty universe, with two flat models: the fit, and a universe of matter only (Ωm = 1).
""")
n.code("""
empty : (z : Num where it > 0) -> Num
empty z := 5 * log10 (z * (1 + z / 2))

modelCurve : (om : Num where it > 0 && it <= 1) -> List { z : Num, dmu : Num }
modelCurve om :=
  let grid = linspace 0 1.5 151 in
  let chi = flat om (comoving grid) in
  zipWith (\\z c -> { z, dmu = 5 * log10 ((1 + z) * c) - empty z }) (linspace 0.01 1.5 150) (drop 1 chi)

binned offset :=
  sorted
    |> map ({ it with new w = 1 / (.sigma * .sigma), new dmu = .mu - offset - empty .z, new bin = floor (log10 .z * 5) })
    |> groupBy .bin
    |> map (\\g -> let w = sum (map .w g.rows) in
         { z = sum (map (.w * .z) g.rows) / w, dmu = sum (map (.w * .dmu) g.rows) / w, err = 1 / sqrt w })
""")
n.code("""
plot [ guide .z .dmu [{ z = 0.01, dmu = 0 }, { z = 1.5, dmu = 0 }],
       errorBars .z .dmu .err (binned best.fit.offset) |> named "data",
       line .z .dmu (modelCurve omegaMatter) |> named ("flat, Ωm = " ++ fmt 2 omegaMatter),
       line .z .dmu (modelCurve 1) |> named "matter only" ]
  |> titled "Fainter than an empty universe" "binned supernovae · dashed line: empty universe"
  |> xLabel "redshift z" |> yLabel "Δμ, relative to empty (mag)" |> logX
""")
n.md("""
The compiler's notes above are the same two gaps as before, a positive distance and a positive sum of weights; everything else in these functions is proved, including that every redshift passed to `empty` is positive.

Distant supernovae lie *above* the dashed line: fainter, so farther away, than even an empty universe allows. Matter alone would pull them well below it. Something is pushing the expansion faster: dark energy.

## Curvature: matter and dark energy separately

Dropping the assumption of flatness, Ωm and ΩΛ become two free parameters. Not every pair describes a universe with a Big Bang: if E² turns negative at some redshift, the expansion would have bounced there, and that light never existed. So `rateSquared` decides whether a universe is physical, and `rate` is positive in every branch, which is all the divisions need:
""")
n.code("""
%proofs
rateSquared om ol z := om * (1 + z) ^ 3 + (1 - om - ol) * (1 + z) ^ 2 + ol

rate : Num -> Num -> Num -> Num where it > 0
rate om ol z := let e2 = rateSquared om ol z in if e2 > 0 then sqrt e2 else 1

curved : Num -> Num -> Num
curved k chi := if k > 0 then sinh (sqrt k * chi) / sqrt k else if k < 0 then sin (sqrt (0 - k) * chi) / sqrt (0 - k) else chi
""")
n.md("""
`curved` is where curvature enters: open space (Ωk > 0) stretches distances with sinh, closed space (Ωk < 0) folds them with sin. Each branch proves its own square root and division from the branch's condition.

The fit returns `None` for a universe without a Big Bang, checking E² at every redshift and midpoint the integral uses, and for a closed universe so small that the light would have gone around it:
""")
n.code("""
fitCurved om ol :=
  let mids = zipWith (\\a b -> (a + b) / 2) redshifts (drop 1 redshifts) in
  if all (rateSquared om ol it > 0) (append redshifts mids) then
    let chi = zipWith (\\a b -> (b - a) / 6 * (1 / rate om ol a + 4 / rate om ol ((a + b) / 2) + 1 / rate om ol b)) redshifts (drop 1 redshifts)
      |> scanl (+) 0 in
    let ds = zipWith (\\s c -> (1 + s.z) * curved (1 - om - ol) c) sorted (drop 1 chi) in
    if all (it > 0) ds then Some (fitOffset ds) else None
  else None

plane := linspace 0 1 41 |> flatMap (\\om -> linspace 0 1.6 41 |> map ({ omegaM = om, omegaL = it, fit = fitCurved om it }))
""")
n.md("""
Regions where χ² is within 2.30, 6.18 and 11.83 of its minimum hold 68 %, 95 % and 99.7 % of the probability for two parameters (1σ, 2σ, 3σ):
""")
n.code("""
chi2s := plane |> flatMap (match .fit with | Some f -> [f.chi2] | None -> [])
lowest := foldl min 1e9 chi2s
level c := if c < lowest + 2.30 then "1σ" else if c < lowest + 6.18 then "2σ" else if c < lowest + 11.83 then "3σ" else "outside"
regions := plane |> flatMap (match .fit with | Some f -> [{ it with new level = level f.chi2 }] | None -> []) |> filter (.level != "outside")
bounced := plane |> filter (match .fit with | None -> true | Some f -> false)

plot [ tiles .omegaM .omegaL .level regions,
       shade .omegaM .omegaL bounced |> named "no Big Bang",
       guide .omegaM .omegaL [{ omegaM = 0, omegaL = 1 }, { omegaM = 1, omegaL = 0 }],
       guide .omegaM .omegaL [{ omegaM = 0, omegaL = 0 }, { omegaM = 1, omegaL = 0.5 }],
       labels .omegaM .omegaL .text [{ omegaM = 0.12, omegaL = 0.97, text = "flat" }, { omegaM = 0.78, omegaL = 0.56, text = "accelerating ↑" }] ]
  |> titled "Matter and dark energy" "supernovae alone · 41 × 41 universes"
  |> xLabel "Ωm (matter)" |> yLabel "ΩΛ (dark energy)" |> size 330 300
""")
n.md("""
The supernovae alone rule out a universe without dark energy (ΩΛ = 0 lies outside 3σ), and the allowed band sits almost entirely above the line q₀ = Ωm/2 − ΩΛ = 0, the boundary between deceleration and acceleration. Its long axis runs along the direction the supernovae cannot resolve; measurements of the cosmic microwave background cross it near the flat line.

## Age and deceleration

Two numbers follow from the flat fit. The deceleration parameter q₀ = Ωm/2 − ΩΛ is negative for an accelerating universe. The age is t₀ = (1/H₀) ∫₀¹ √a / √(Ωm + ΩΛ a³) da, with a = 1/(1 + z) the size of the universe relative to today. The integrand's refinement bounds a, from which the compiler proves both square roots; the integral runs over a `linspace` from 0 to 1, whose bounds are exactly what each call needs:
""")
n.code("""
%proofs
ageIntegrand : (a : Num where it >= 0 && it <= 1) -> <Flat> Num
ageIntegrand a := sqrt a / sqrt (OmegaM + (1 - OmegaM) * a ^ 3)

grid := linspace 0 1 201

ageIntegral : (om : Num where it > 0 && it <= 1) -> Num
ageIntegral om :=
  flat om (sum (zipWith (\\a b -> (b - a) / 6 * (ageIntegrand a + 4 * ageIntegrand ((a + b) / 2) + ageIntegrand b)) grid (drop 1 grid)))
""")
n.md("""
H₀ is not fitted here: the supernovae's distance scale in Union2.1 assumes H₀ = 70 km/s/Mpc.

That unit, kilometres per second per megaparsec, is where cosmology's best-known slip hides. 1/H₀ is a time, but in s · Mpc / km, and turning it into years needs the factor 977.79, which code usually carries as an unexplained number. With units in the types there is no such number. Values are stored in SI units, a unit is a constant (`km` is 1000 metres, `megaparsec` 3.086 × 10²² metres), and so H₀ is written the way it is quoted. Its type works out to `Num<1/s>`, because a kilometre per megaparsec is a ratio of two lengths. Dividing by a unit gives a plain number in that unit:
""")
n.code("""
hubbleConstant := 70 * km / second / megaparsec ?
hubbleTime := 1 / hubbleConstant
hubbleDistance := speedOfLight / hubbleConstant
""")
n.code("""
markdown ("1/H₀ = " ++ fmt 2 (hubbleTime / gigayear) ++ " billion years; the Hubble distance c/H₀ = " ++ fmt 0 (hubbleDistance / megaparsec) ++ " Mpc, the unit of the distances above.")
""")
n.md("""
The age is the Hubble time times the integral, and the type checks that it is a time before it is printed in billions of years:
""")
n.code("""
age := hubbleTime * ageIntegral omegaMatter
markdown ("q₀ = " ++ fmt 2 (omegaMatter / 2 - (1 - omegaMatter)) ++ " (negative: accelerating). Age of the universe: **" ++ fmt 1 (age / gigayear) ++ " billion years**.")
""")
n.md("""
Mixing up the units is now an error, not a wrong number. `fmt` formats a plain number, so a quantity has to be divided by the unit it is to be shown in, and the right one: a time divided by a megaparsec is not a plain number. **This cell fails on purpose:**
""")
n.code("""
fmt 1 (age / megaparsec)
""")
n.md("""
The age agrees with the 13.8 billion years from the cosmic microwave background, a completely independent measurement. A universe of matter alone would be only 2/3 of the Hubble time, 9.3 billion years, younger than its oldest stars.

## Laws

Two properties any flat universe must have. Close by, every model reduces to Hubble's law d_L ≈ z, with corrections of order z². And distance grows with redshift: farther is fainter. They are tested on random universes and redshifts:
""")
n.code("""
flatDistance : (om : Num where it > 0 && it <= 1) -> (z : Num where it >= 0) -> Num
flatDistance om z := (1 + z) * withDefault 0 (head (reverse (flat om (comoving (linspace 0 z 101)))))

law hubbleLawNearby (om : Num where it > 0 && it <= 1) (z : Num where it > 0 && it < 0.01) :
  abs (flatDistance om z - z) < z ^ 2

law fartherIsFainter (om : Num where it > 0 && it <= 1) (z : Num where it > 0 && it < 1.5) (dz : Num where it > 0.001 && it < 0.5) :
  flatDistance om (z + dz) > flatDistance om z
""")
n.md("""
## What the types did

* The **value effect** `Flat` let every function read Ωm without passing it along, and its type `0 < Ωm ≤ 1` turned "physical universe" into a fact the compiler uses: the expansion rate is positive, so every division by it is safe.
* **List refinements** carried "redshifts are non-negative" from a filter in one cell into an integral in another.
* **Branches** in `curved` and `rate` proved each square root under exactly the condition where it applies, and the general fit returned `None`, rather than a number, for universes without a Big Bang.
* What could not be proved, that distances and weight sums are positive, was said plainly and checked on every run.
* **Units** replaced the conversion factor 977.79 with H₀ written as it is quoted, in km/s/Mpc: the Hubble time came out as a time, and printing it in the wrong unit was refused.

A universe with more than everything in matter is refused before anything runs. This last cell fails on purpose:
""")
n.code("""
flat 1.5 (expansion 1)
""")
n.md("""
Next: [quantum.ipynb](quantum.ipynb), where Planck's law fits the afterglow of the Big Bang and the hydrogen spectrum gives the Rydberg constant.
""")
print(n.write(sys.argv[1]), 'cells')
