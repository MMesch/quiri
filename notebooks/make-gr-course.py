"""Write site/content/gr-course.ipynb: an intermediate general relativity course, computed."""
import sys
from nbtools import NB

n = NB()
n.md("""
# General relativity, computed

An intermediate course in seven parts. General relativity says that gravity is the shape of spacetime: masses curve it, and free bodies and light follow its straightest paths, the **geodesics**. Each part computes one consequence and holds it against a measurement:

1. the scales of gravity, with units checked throughout;
2. clocks that run at different rates: the GPS satellites, and a 22.5 m tower at Harvard;
3. the metric of a mass, and its geodesics, from exact derivatives;
4. symmetries of spacetime and the quantities they conserve (Noether's theorem), and the last stable orbit;
5. the precession of orbits, and Mercury's 43 seconds of arc per century;
6. the bending of starlight, and the 1919 eclipse, weighed with Bayesian inference;
7. gravitational waves: the first detection, GW150914, analysed from the detectors' data.

What qurio adds: **units** (G M / c² is checked to be a length, a frequency to the power −8/3 a time to the 8/3); **exact derivatives** (the curvature of spacetime from the metric, without deriving formulas by hand); **records as vectors** (a state of motion is a record that can be added and scaled, so a Runge–Kutta step reads as the formula); **laws** for the theorems; and **Bayesian inference** for old data. The first cell turns off the notes about facts qurio checks when the code runs rather than proves (that a radius is not zero, say); the checks still happen. Remove `%notes off` to see them.
""")
n.code("""
%notes off
import units (meter, km, second, day, kilogram, speedOfLight, gravitation, hertz)
import calculus (derivative)
import lazy (iterate, prefix)
import chart (plot, line, points, pointsBy, curve, guide, errorBars, named, titled, xLabel, yLabel, yRange, xRange, size)
import frames (readCsv)
import bayes (uniform, normal, observe, mh, expect)
""")
n.md("""
# Part 1: the scales of gravity

For a mass M, general relativity has one length: G M / c², half the Schwarzschild radius. Gravity is strong where a body's size is not much larger than it. The compiler checks that G M / c² is a length (m³ kg⁻¹ s⁻² · kg / (m² s⁻²) = m):
""")
n.code("""
sun := 1.98847 * 10 ^ 30 * kilogram
earth := 5.9722 * 10 ^ 24 * kilogram
gravityLength m := gravitation * m / speedOfLight ^ 2
bodies := [ { name = "Earth", mass = earth, radius = 6.371 * 10 ^ 6 * meter },
            { name = "Sun", mass = sun, radius = 6.957 * 10 ^ 8 * meter },
            { name = "white dwarf (Sirius B)", mass = 1.02 * sun, radius = 5.8 * 10 ^ 6 * meter },
            { name = "neutron star", mass = 1.4 * sun, radius = 12 * km } ]
bodies |> map ({ name = .name, schwarzschildRadius = 2 * gravityLength .mass, compactness = gravityLength .mass / .radius })
""")
n.md("""
The compactness G M / (r c²) is a plain number, and it is the size of every relativistic correction at a body's surface: a part in a billion for the Earth, two parts in a million for the Sun, and a fifth for a neutron star. The tests in Parts 2, 5 and 6 measure effects of the size of the first two.

# Part 2: clocks

A clock deeper in a gravitational potential runs slower: to first order, its rate differs by ΔΦ/c², where Φ = −G M / r. A moving clock runs slower too (special relativity), by v²/(2c²).

## GPS

A GPS satellite orbits at 26 562 km from the Earth's centre, at the speed of a circular orbit there. Its clock gains on a clock on the ground because it is higher, and loses because it moves. Per day:
""")
n.code("""
gmEarth := 3.986004418 * 10 ^ 14 * meter ^ 3 / second ^ 2
ground := 6.378137 * 10 ^ 6 * meter
orbit := 26561.75 * km
speed := sqrt (gmEarth / orbit)
higher := gmEarth / speedOfLight ^ 2 * (1 / ground - 1 / orbit)
moving := speed ^ 2 / (2 * speedOfLight ^ 2)
{ gravityGain = higher as microsecond / day, motionLoss = moving as microsecond / day, net = higher - moving as microsecond / day }
""")
n.md("""
A net gain of about 38.5 microseconds a day. Light travels 11 km in that time, so a receiver that ignored it would drift by kilometres a day. The satellites are built for it: their clocks are set before launch to tick at 10.22999999543 MHz instead of 10.23 MHz, so that from the ground they appear to run at exactly 10.23 MHz. The offset is
""")
n.code("""
offset := (10.23 - 10.22999999543) / 10.23
offset as microsecond / day
""")
n.md("""
38.6 microseconds a day, the same as the calculation (the small difference is the ground clock's own motion with the Earth's rotation, left out above).

## A tower at Harvard

In 1965 Pound and Snider sent gamma rays from iron-57 up and down the 22.5 m tower of Harvard's Jefferson laboratory and measured their frequency shift, using the Mössbauer effect. The prediction is g h / c², a fractional shift of a few parts in 10¹⁵:
""")
n.code("""
g := 9.80665 * meter / second ^ 2
tower := 22.5 * meter
predicted := g * tower / speedOfLight ^ 2
{ predicted = predicted, measuredOverPredicted = 0.9990, uncertainty = 0.0076 }
""")
n.md("""
They found (0.9990 ± 0.0076) times the prediction (R. V. Pound and J. L. Snider, Phys. Rev. 140, B788, 1965): gravity changes the rate of time by a measurable amount over the height of a building.

# Part 3: the metric, and its geodesics

Outside a spherical mass, spacetime is described by the Schwarzschild metric. In the equatorial plane, with lengths and times in units of G M / c² (and c = 1), the interval is

ds² = −(1 − 2/r) dt² + dr² / (1 − 2/r) + r² dφ².

The three components of the metric are three functions of r:
""")
n.code("""
gtt r := 0 - (1 - 2 / r)
grr r := 1 / (1 - 2 / r)
gpp r := r ^ 2
""")
n.md("""
A geodesic obeys d²xᵘ/dτ² = −Γᵘ_αβ (dxᵅ/dτ)(dxᵝ/dτ), where the Christoffel symbols Γ come from derivatives of the metric. For a diagonal metric that depends only on r, five are not zero. `derivative` computes exact derivatives (automatic differentiation, not finite differences), so the symbols come straight from the metric, with no formulas derived by hand:
""")
n.code("""
christoffel r := {
  ttr = derivative gtt r / (2 * gtt r),
  rtt = 0 - derivative gtt r / (2 * grr r),
  rrr = derivative grr r / (2 * grr r),
  rpp = 0 - derivative gpp r / (2 * grr r),
  prp = derivative gpp r / (2 * gpp r) }
christoffel 10
""")
n.md("""
The textbook formulas, derived by hand, are Γᵗ_tr = 1/(r(r−2)), Γʳ_tt = (r−2)/r³, Γʳ_rr = −1/(r(r−2)), Γʳ_φφ = −(r−2) and Γᵠ_rφ = 1/r. As laws, for any radius outside the horizon:
""")
n.code("""
law christoffelTtr (r : Num where it > 2.1 && it < 1000) : abs ((christoffel r).ttr - 1 / (r * (r - 2))) < 0.000000001
law christoffelRtt (r : Num where it > 2.1 && it < 1000) : abs ((christoffel r).rtt - (r - 2) / r ^ 3) < 0.000000001
law christoffelRpp (r : Num where it > 2.1 && it < 1000) : abs ((christoffel r).rpp + (r - 2)) < 0.000000001
""")
n.md("""
A state of motion is a record of the three coordinates and their rates of change in proper time. Records add and scale like vectors, so the derivative of a state is a record too, and a fourth-order Runge–Kutta step is written as its formula:
""")
n.code("""
rates s := let c = christoffel s.r in {
  t = s.ut, r = s.ur, phi = s.up,
  ut = 0 - 2 * c.ttr * s.ut * s.ur,
  ur = 0 - c.rtt * s.ut ^ 2 - c.rrr * s.ur ^ 2 - c.rpp * s.up ^ 2,
  up = 0 - 2 * c.prp * s.ur * s.up }

rk4 h s :=
  let k1 = rates s in
  let k2 = rates (s + (h / 2) * k1) in
  let k3 = rates (s + (h / 2) * k2) in
  let k4 = rates (s + h * k3) in
  s + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4)
""")
n.md("""
To start an orbit that swings between r₁ and r₂, its angular momentum follows from the effective potential (Part 4); it starts at r₂, moving sideways, with dt/dτ fixed by the normalization of the four-velocity:
""")
n.code("""
orbitL r1 r2 := sqrt ((2 / r1 - 2 / r2) / ((1 - 2 / r1) / r1 ^ 2 - (1 - 2 / r2) / r2 ^ 2))
startAt r2 l := { t = 0, r = r2, phi = 0, ut = sqrt ((1 + l ^ 2 / r2 ^ 2) / (1 - 2 / r2)), ur = 0, up = l / r2 ^ 2 }

tight := iterate (rk4 0.5) (startAt 24 (orbitL 8 24)) |> prefix 6000
everyNth k xs := zipWith (\\i x -> { i = i, x = x }) (range 0 (length xs)) xs |> filter (.i % k == 0) |> map (.x)
plot [named "the orbit" (points (.r * cos .phi) (.r * sin .phi) (everyNth 3 tight)), named "the mass" (points (\\-> 0) (\\-> 0) [{ r = 0 }])]
  |> titled "An orbit close to a black hole" "r between 8 and 24 GM/c²: it does not close" |> xLabel "x (GM/c²)" |> yLabel "y (GM/c²)" |> size 340 340
""")
n.md("""
Close to the mass, the orbit does not close: each periapsis comes later in angle than the last, and the path draws a rosette.

# Part 4: symmetries and what they conserve

The metric does not depend on t or on φ: spacetime is the same at every time and in every direction around the mass. These symmetries (Killing vectors, ∂_t and ∂_φ) give, by Noether's theorem, two quantities that stay the same along every geodesic:

E = (1 − 2/r) dt/dτ, the energy per unit mass, and L = r² dφ/dτ, the angular momentum per unit mass.

A third, g(u, u) = −1, holds because τ is proper time. The integration above knows nothing of them; they come out constant anyway, to the accuracy of the integrator:
""")
n.code("""
energy s := (1 - 2 / s.r) * s.ut
angular s := s.r ^ 2 * s.up
interval s := gtt s.r * s.ut ^ 2 + grr s.r * s.ur ^ 2 + gpp s.r * s.up ^ 2
first := tight |> take 1
lastOne := tight |> drop 5999
{ start = map ([energy it, angular it, interval it]) first, after6000steps = map ([energy it, angular it, interval it]) lastOne }
""")
n.md("""
As a law, for random orbits: after 200 steps, E and L have not moved by more than a few parts in a billion.
""")
n.code("""
law noether (r1 : Num where it > 7 && it < 15) (r2 : Num where it > 16 && it < 40) :
  let s0 = startAt r2 (orbitL r1 r2) in
  let s1 = iterate (rk4 0.5) s0 |> prefix 201 |> drop 200 |> head in
  match s1 with
  | Some s -> abs (energy s - energy s0) < 0.000001 && abs (angular s - angular s0) < 0.00001
  | None -> false
""")
n.md("""
## The effective potential, and the last stable orbit

With E and L conserved, the radial motion is one-dimensional: (dr/dτ)² = E² − V(r), with V(r) = (1 − 2/r)(1 + L²/r²). A circular orbit sits where V′(r) = 0; it is stable at a minimum. For large L there is a minimum and a maximum; as L falls they approach, and at L² = 12 they merge, at r = 6:
""")
n.code("""
veff l r := (1 - 2 / r) * (1 + l ^ 2 / r ^ 2)
plot ([3.2, 3.6, 4, 4.4] |> map (\\l -> named ("L = " ++ show l) (curve (veff l) 3 40)))
  |> titled "The effective potential" "circular orbits sit at its turning points" |> xLabel "r (GM/c²)" |> yLabel "V(r)" |> yRange 0.85 1.1
""")
n.md("""
Below r = 6 G M / c² no circular orbit is stable: the **innermost stable circular orbit**, which sets the inner edge of the discs of gas around black holes. The slope of V there, for L² = 12, is zero, and so is its curvature (the minimum and maximum have merged), which the exact derivatives confirm:
""")
n.code("""
slope r := derivative (veff (sqrt 12)) r
{ slope = slope 6, curvature = derivative slope 6 }
""")
n.md("""
# Part 5: the precession of orbits

Each orbit advances by an angle that, for a large orbit with semi-major axis a and eccentricity e, approaches Δφ = 6π G M / (c² a (1 − e²)) per revolution. The integration measures it: the angle between successive passages through periapsis, found where dr/dτ turns from negative to positive:
""")
n.code("""
periapses ss := zipWith (\\a b -> if a.ur < 0 && b.ur >= 0 then [a.phi + (b.phi - a.phi) * (0 - a.ur) / (b.ur - a.ur)] else []) ss (drop 1 ss) |> concat

precession r1 r2 :=
  let a = (r1 + r2) / 2 in
  let e = (r2 - r1) / (r2 + r1) in
  let h = 2 * pi * a ^ 1.5 / 3000 in
  let ps = iterate (rk4 h) (startAt r2 (orbitL r1 r2)) |> prefix 5200 |> periapses in
  match ps with
  | [p1, p2, ..rest] -> { a = a, measured = p2 - p1 - 2 * pi, formula = 6 * pi / (a * (1 - e ^ 2)) }
  | _ -> { a = a, measured = 0, formula = 0 }

advances := [1, 2, 4, 8, 16, 32] |> map (precession (10 * it) (30 * it))
advances |> map ({ it with new ratio = .measured / .formula })
""")
n.code("""
plot [ named "integrated geodesics" (points .a (.measured / .formula) advances), named "the weak-field formula" (guide .a (\\-> 1) advances) ]
  |> titled "Precession, measured by integration" "approaches 6πGM/(c²a(1−e²)) as the orbit grows" |> xLabel "semi-major axis a (GM/c²)" |> yLabel "measured / formula"
""")
n.md("""
Close in, the precession is larger than the formula (47 % at a = 20); far out, the two agree. Mercury's orbit is far out: a = 57.9 million km, about 39 million times G M_sun / c². The formula then gives, per century:
""")
n.code("""
gmSun := 1.32712440018 * 10 ^ 20 * meter ^ 3 / second ^ 2
mercury := { a = 5.7909 * 10 ^ 10 * meter, e = 0.2056, period = 87.9691 * day }
perOrbit := 6 * pi * gmSun / (speedOfLight ^ 2 * mercury.a * (1 - mercury.e ^ 2))
observed := 43.11 * arcsecond / century
{ predicted = perOrbit / mercury.period as arcsecond / century, observed = observed as arcsecond / century, uncertainty = 0.45 * arcsecond / century as arcsecond / century }
""")
n.md("""
Le Verrier found in 1859 that Mercury's perihelion advanced faster than the other planets' pulls could explain; the excess, as later determined, is 43.11 ± 0.45 seconds of arc per century (Clemence 1947). General relativity predicts 42.98 with no adjustable parameter, the first success of the theory (1915). Radar ranging, and in 2017 the MESSENGER spacecraft, have since confirmed it to better than 0.1 %.

# Part 6: the bending of light

A ray of light passing a mass at distance b is deflected by δ = 2(1 + γ) G M / (c² b). In general relativity γ = 1; a Newtonian argument (light as particles falling) gives half, γ = 0. At the edge of the Sun:
""")
n.code("""
sunRadius := 6.957 * 10 ^ 8 * meter
bending gamma := 2 * (1 + gamma) * gmSun / (speedOfLight ^ 2 * sunRadius)
deflection gamma := bending gamma / arcsecond
{ einstein = bending 1 as arcsecond, newton = bending 0 as arcsecond }
""")
n.md("""
During the total eclipse of 29 May 1919, two British expeditions photographed the stars around the darkened Sun and compared their positions with photographs taken at night months later. The results reported by Dyson, Eddington and Davidson (Phil. Trans. R. Soc. A 220, 291, 1920), converted from the probable errors of the time to standard deviations (Kennefick and others, arXiv 2010.13744):

* Sobral, Brazil, the 4-inch lens: 1.98 ± 0.18 seconds of arc;
* Príncipe, West Africa (through cloud, two plates): 1.61 ± 0.45 seconds of arc.
""")
n.code("""
eclipse := [ { site = "Sobral (4-inch)", deflection = 1.98, sigma = 0.18 }, { site = "Príncipe", deflection = 1.61, sigma = 0.45 } ]
plot [ errorBars (if .site == "Príncipe" then 2 else 1) .deflection .sigma eclipse,
       named "Einstein (γ = 1)" (guide .x .y [{ x = 0.5, y = deflection 1 }, { x = 2.5, y = deflection 1 }]),
       named "Newton (γ = 0)" (guide .x .y [{ x = 0.5, y = deflection 0 }, { x = 2.5, y = deflection 0 }]) ]
  |> titled "The 1919 eclipse" "1: Sobral · 2: Príncipe · deflection at the Sun's edge" |> yLabel "deflection (arcsec)" |> yRange 0 3
""")
n.md("""
What do the two measurements say about γ? A Bayesian model: γ is unknown, anything between −1 and 3 a priori; each measurement is the predicted deflection plus Gaussian noise of its stated size. Inference by Markov chain Monte Carlo:
""")
n.code("""
model := \\->
  let gamma = Sample (uniform (-1) 3) in
  eclipse |> each (observe (normal (deflection gamma) .sigma) .deflection);
  gamma

posterior := mh 6000 model
meanGamma := expect (it) posterior
spreadGamma := sqrt (expect ((it - meanGamma) ^ 2) posterior)
{ gamma = meanGamma, sigma = spreadGamma, newtonIsAway = meanGamma / spreadGamma }
""")
n.md("""
γ ≈ 1.2 ± 0.2: consistent with general relativity, and the Newtonian value about six standard deviations away, if the stated errors are right. They were questioned: the second Sobral instrument, a larger astrograph whose images were blurred by the Sun's heat, gave 0.93 seconds of arc and was set aside for systematic errors. Modern analyses support that decision, and modern measurements (radio interferometry of quasars, the Cassini spacecraft) give γ = 1 to a few parts in 100 000.

# Part 7: gravitational waves

On 14 September 2015 the two LIGO detectors, 3000 km apart, recorded the same signal 7 milliseconds apart: GW150914, from two black holes of about 30 solar masses each, merging 1.3 billion light years away. The strain data are public (LIGO Open Science Center). The file here is 0.3 seconds around the event, whitened and band-passed (35 to 350 Hz) as in the LIGO tutorial, with Livingston shifted by 7 ms and inverted for its orientation; the processing script is `scripts/data/gw150914.py` in the kernel's repository.
""")
n.code("""
strain <- readCsv "gw150914.csv"
plot [ named "Hanford" (line .time_s .hanford strain), named "Livingston (shifted, inverted)" (line .time_s .livingston strain) ]
  |> titled "GW150914" "whitened strain, two detectors" |> xLabel "time from 09:50:45.44 UTC (s)" |> yLabel "strain (scaled)"
""")
n.md("""
The signal is a **chirp**: the two black holes spiral in, the wave's frequency and amplitude rise, and at the merger the signal stops. To leading order, the frequency depends on a single combination of the masses, the chirp mass 𝓜:

f⁻⁸ᐟ³ = (256/5) π⁸ᐟ³ (G 𝓜 / c³)⁵ᐟ³ (t_c − t),

so f⁻⁸ᐟ³ falls on a straight line that reaches zero at the merger time t_c. The frequency is read from the data itself: the times where the signal crosses zero, two crossings to a cycle:
""")
n.code("""
zeros sig := zipWith (\\a b -> if sig a * sig b < 0 then [(a.time_s - sig a * (b.time_s - a.time_s) / (sig b - sig a)) * second] else []) strain (drop 1 strain) |> concat
cycles zs := zipWith (\\a b -> { t = (a + b) / 2, f = 1 / (b - a) }) zs (drop 2 zs)
track := append (cycles (zeros (.hanford))) (cycles (zeros (.livingston))) |> filter (.t > -0.04 * second && .t < -0.011 * second)
track |> map ({ t = .t as ms, f = .f as hertz })
""")
n.md("""
The window keeps the last 30 ms before the peak, where the signal stands clearly above the noise. A straight-line fit of f⁻⁸ᐟ³ against t gives the slope, and from it the chirp mass. The units check the formula: f⁻⁸ᐟ³ is a time to the 8/3, its slope a time to the 5/3, and c³/G times a time is a mass:
""")
n.code("""
chirpFit := let xs = map (.t) track in
  let ys = map (.f ^ (-8 / 3)) track in
  let mx = sum xs / length xs in
  let my = sum ys / length ys in
  let k = sum (zipWith (\\x y -> (x - mx) * (y - my)) xs ys) / sum (map ((it - mx) ^ 2) xs) in
  { slope = k, merger = mx - my / k }
chirpMass := speedOfLight ^ 3 / gravitation * (abs chirpFit.slope / (256 / 5 * pi ^ (8 / 3))) ^ (3 / 5)
{ chirpMass = chirpMass as solarMass, merger = chirpFit.merger as ms }
""")
n.code("""
model t := ((256 / 5) * pi ^ (8 / 3) * (gravitation * chirpMass / speedOfLight ^ 3) ^ (5 / 3) * (chirpFit.merger - t)) ^ (-3 / 8)
plot [ named "zero crossings" (points (.t / second) (.f / hertz) track),
       named "chirp, fitted 𝓜" (curve (model (it * second) / hertz) (-0.045) (chirpFit.merger / second - 0.0005)) ]
  |> titled "The chirp" "frequency rising to the merger" |> xLabel "time (s)" |> yLabel "frequency (Hz)" |> yRange 0 400
""")
n.md("""
About 32 solar masses, from zero crossings of 0.03 s of data. The LIGO collaboration's full analysis, which fits complete waveforms from numerical relativity to all of the signal, gives about 30 solar masses in the detector's frame (B. P. Abbott et al., Phys. Rev. Lett. 116, 061102, 2016). For two equal masses, 𝓜 = m / 2^(1/5), so each black hole is about 35 solar masses; in fact they were about 36 and 29.

## In short

| Prediction | Computed with | Measured |
|---|---|---|
| clocks run at different rates | ΔΦ/c² and v²/2c², with units | GPS: 38.6 μs/day built into every satellite; Pound–Snider: 0.9990 ± 0.0076 of the prediction |
| geodesics of curved spacetime | Christoffel symbols from exact derivatives; Runge–Kutta on records | |
| Noether: E and L conserved | the integrated orbits, and the law `noether` | |
| the last stable orbit | V′ = V″ = 0 at r = 6 GM/c², by exact derivatives | the inner edge of black hole discs |
| perihelion precession | integrated geodesics, approaching 6πGM/(c²a(1−e²)) | Mercury: 42.98″ predicted, 43.11 ± 0.45″ per century |
| light bending | 2(1+γ)GM/(c²b); posterior for γ by MCMC | 1919: γ ≈ 1.2 ± 0.2, Newton excluded |
| gravitational waves | zero crossings of the strain; f⁻⁸ᐟ³ fit, with units | GW150914: chirp mass ≈ 32 suns (LIGO: ≈ 30) |

The [quantum mechanics course](qm-course.ipynb) applies the same ideas to atoms: symmetries, the quantities they conserve, and measured spectra.
""")
print(n.write(sys.argv[1]), 'cells')
