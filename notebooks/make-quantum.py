"""Write site/content/quantum.ipynb: Planck's law and the hydrogen spectrum, with real data."""
import sys
from nbtools import NB

n = NB()
n.md("""
# Quantum light

Two measurements started quantum physics. The colours of heat radiation could only be explained, Max Planck found in 1900, if light is emitted in packets of energy hν. And the sharp lines of hydrogen fitted a formula, Niels Bohr showed in 1913, only if the electron's energy comes in levels −R/n².

Both are tested here on real data:

* the spectrum of the **cosmic microwave background**, measured by the FIRAS instrument on NASA's COBE satellite (Fixsen et al. 1996): the most perfect blackbody ever measured, the afterglow of the Big Bang;
* the wavelengths of **hydrogen's strongest lines**, from the NIST Handbook of Basic Atomic Spectroscopic Data.

Two kinds of types guard the physics. **Units** (`Num<K>`, `Num<Hz>`) make sure every formula is dimensionally right: the argument of an exponential has no units, and two laws meant to describe the same quantity come out in the same units. **Refinements** state the rest: temperatures and frequencies are positive, an electron can only fall to a lower level, and when the compiler cannot follow an argument it says so and checks the value instead. [Units and shapes](units.ipynb) explains the units step by step.
""")
n.md("""
## Planck's law

A body at temperature T glows with intensity

B(ν, T) = (2hν³ / c²) · 1 / (exp(hν / kT) − 1)

per unit frequency, area, time and solid angle. The constants h (`planck`), k (`boltzmann`) and c (`speedOfLight`) come from the module `units`, in SI units and with their units in their types. They are exact by definition of the SI since 2019.

The signature says what goes in and what comes out: a temperature in kelvin, a frequency in hertz, and an intensity in watts per square metre per hertz (per steradian, which has no units). It also asks for both to be positive, because the formula divides by exp(hν/kT) − 1, which is zero for ν = 0:
""")
n.code("""
%proofs
radiance : (t : Num<K> where it > 0) -> (nu : Num<Hz> where it > 0) -> Num<W/(m^2 Hz)> where it > 0
radiance t nu := 2 * planck * nu ^ 3 / speedOfLight ^ 2 / (exp (planck * nu / (boltzmann * t)) - 1)
""")
n.md("""
The units were checked before anything was proved. `exp` only accepts a number without units, and hν/kT has none: joule-seconds times 1/s, divided by joules per kelvin times kelvin. Forget the temperature, here for the CMB's brightest frequency, 160 GHz, and the exponent is an energy divided by joules per kelvin: a temperature. **This cell fails on purpose:**
""")
n.code("""
exp (planck * 160e9 * hertz / boltzmann)
""")
n.md("""
In the proofs, the key step is in the type of `exp`: exp x ≥ 1 + x. With x = hν/kT > 0, the denominator is at least x, so positive. That single inequality is the difference between Planck's law and the "ultraviolet catastrophe" of classical physics, below.

## The cosmic microwave background

FIRAS measured the sky's brightness at 43 frequencies, given as wavenumbers (cm⁻¹, waves per centimetre) with intensities in MJy/sr (10⁻²⁰ W m⁻² Hz⁻¹ sr⁻¹) and uncertainties in kJy/sr, a thousand times smaller.

The file holds plain numbers; what they mean is in its documentation. So the table gets its units as soon as it is read, once for each column: a wavenumber of w per centimetre is `w / cm`, an intensity of I MJy/sr is `I * megajansky`. From then on every number carries its units, and the compiler checks each formula that uses them. (Inside, quantities are stored in SI units, so `/ cm` also converts to waves per metre.)
""")
n.code("""
firas <- readCsv "firas.csv" ?

megajansky := 1e6 * jansky
kilojansky := 1e3 * jansky

measured := firas
  |> map ({ wavenumber = .wavenumber / cm, intensity = .intensity * megajansky, sigma = .sigma * kilojansky })
  |> filter (.wavenumber > 0 && .sigma > 0) ?

spectrum : (t : Num<K> where it > 0) -> (w : Num<1/m> where it > 0) -> Num<W/(m^2 Hz)> where it > 0
spectrum t w := radiance t (speedOfLight * w)
""")
n.md("""
The fit has one parameter, the temperature. For each candidate, χ² sums the squared deviations in units of the uncertainties. Intensities are in MJy/sr and uncertainties in kJy/sr, but the units take care of the factor 1000 between them, and the compiler checks that each term has no units left. The filter, after the units, is what lets the compiler prove the divisions by σ and the calls to `spectrum`; `linspace` bounds the temperatures:
""")
n.code("""
%proofs
chi2At : (t : Num<K> where it > 0) -> Num
chi2At t := sum (map (let r = (.intensity - spectrum t .wavenumber) / .sigma in r ^ 2) measured)

coarse := linspace (2.5 * kelvin) (3 * kelvin) 501 |> map (\\t -> { t, chi2 = chi2At t })
fine := linspace (2.72 * kelvin) (2.73 * kelvin) 1001 |> map (\\t -> { t, chi2 = chi2At t })
""")
n.md("""
The coarse scan, in steps of a millikelvin, lands near 2.725 K; the fine one, in steps of 10 μK, pins it down. The fitted temperature is stated with a refinement: positive. The compiler cannot see that a minimum over a list of positive temperatures is positive, so it checks it once, here; every use further down then relies on the fact:
""")
n.code("""
lowest := foldl (\\a b -> if b.chi2 < a.chi2 then b else a) { t = 2.725 * kelvin, chi2 = 1e99 } fine

temperature : Num<K> where it > 0
temperature := lowest.t

kelvins := temperature / kelvin
within := fine |> filter (.chi2 <= lowest.chi2 + 1) |> map (.t / kelvin)
markdown ("**T = " ++ fmt 5 kelvins ++ " K** (statistical range " ++ fmt 5 (foldl min kelvins within) ++ " to " ++ fmt 5 (foldl max kelvins within)
  ++ "), χ² = " ++ fmt 1 lowest.chi2 ++ " for " ++ show (length measured - 1) ++ " degrees of freedom.")
""")
n.md("""
Dividing by `kelvin` gives the temperature as a plain number of kelvins, for printing. The statistical uncertainty is about 10 μK. The published value, 2.725 ± 0.001 K (Fixsen & Mather 2002), carries a larger uncertainty because it is limited by calibrating the instrument's thermometers, not by noise. A χ² close to the number of points means the spectrum is a blackbody to within FIRAS's tiny errors, which is why it is pictured with error bars enlarged 400 times:
""")
n.code("""
model := linspace 1 23 221 |> map (let w = it / cm in { w, intensity = spectrum temperature w })
shown := measured |> map ({ it with new err = 400 * .sigma })

plot [ errorBars (.wavenumber * cm) (.intensity / megajansky) (.err / megajansky) shown |> named "FIRAS (errors ×400)",
       line (.w * cm) (.intensity / megajansky) model |> named ("Planck, T = " ++ fmt 3 kelvins ++ " K") ]
  |> titled "The cosmic microwave background" "COBE / FIRAS, 43 frequencies"
  |> xLabel "wavenumber (cm⁻¹)" |> yLabel "intensity (MJy/sr)"
""")
n.md("""
A chart draws plain numbers, so each axis says its unit: `.wavenumber * cm` is the wavenumber counted per centimetre, `.intensity / megajansky` the intensity in MJy/sr. On that scale the data and the curve are indistinguishable. What is left after subtracting the model is best judged in units of each point's own uncertainty: pure noise scatters around zero, mostly within ±1 and rarely beyond ±2, with no pattern.
""")
n.code("""
pulls := measured |> map ({ w = .wavenumber * cm, pull = (.intensity - spectrum temperature .wavenumber) / .sigma })

plot [ guide .w .pull [{ w = 2, pull = 0 }, { w = 21.6, pull = 0 }], points .w .pull pulls ]
  |> titled "What is left" "data minus Planck curve, in units of each uncertainty"
  |> xLabel "wavenumber (cm⁻¹)" |> yLabel "residual / uncertainty" |> yRange (-3) 3
""")
n.md("""
## The ultraviolet catastrophe

Classical physics predicted the Rayleigh–Jeans law, 2ν²kT/c², which is what Planck's law becomes when hν ≪ kT. Its signature claims that it measures the same thing as Planck's law, and the compiler confirms it: the units of 2ν²kT/c² work out to W/(m² Hz), with no Planck constant involved. It agrees at low frequencies and then grows without limit, so a warm body would radiate infinite energy. Planck's exponential cuts it off:
""")
n.code("""
rayleighJeans : Num<K> -> Num<Hz> -> Num<W/(m^2 Hz)>
rayleighJeans t nu := 2 * nu ^ 2 * boltzmann * t / speedOfLight ^ 2

classical := linspace 1 23 221 |> map (let w = it / cm in { w, intensity = rayleighJeans temperature (speedOfLight * w) })

plot [ line (.w * cm) (.intensity / megajansky) model |> named "Planck (quantum)", line (.w * cm) (.intensity / megajansky) classical |> named "Rayleigh–Jeans (classical)" ]
  |> titled "Why light comes in quanta" ("blackbody at " ++ fmt 3 kelvins ++ " K")
  |> xLabel "wavenumber (cm⁻¹)" |> yLabel "intensity (MJy/sr)" |> yRange 0 600
""")
n.md("""
That the classical law is an upper bound for every temperature and frequency is a law in the language's sense. It follows from the same inequality, exp x ≥ 1 + x, but through products the solver cannot rearrange, so it is tested. The tester draws plain numbers, so the law attaches the units itself (temperatures in kelvin, wavenumbers in cm⁻¹):
""")
n.code("""
law classicalIsAnUpperBound (t : Num where it > 0.1 && it < 1000) (w : Num where it > 0.1 && it < 1000) :
  radiance (t * kelvin) (speedOfLight * w / cm) <= rayleighJeans (t * kelvin) (speedOfLight * w / cm) * (1 + 1e-9)
""")
n.md("""
## Hydrogen

When hydrogen's electron falls from level n₂ to a lower level n₁, it emits light of wavenumber

1/λ = R_H · (1/n₁² − 1/n₂²).

Falls to n₁ = 1 make the Lyman series (ultraviolet), to 2 the Balmer series (visible), to 3 the Paschen series (infrared). Written as one fraction, the bracket is (n₂ − n₁)(n₂ + n₁) / (n₁² n₂²), and in that form the compiler proves it positive, provided the electron really falls:
""")
n.code("""
%proofs
levels : (lower : Num where it >= 1) -> (upper : Num where it > lower) -> Num where it > 0
levels lower upper := (upper - lower) * (upper + lower) / (lower * upper) ^ 2
""")
n.md("""
Written the textbook way, 1 / (lower · lower) − 1 / (upper · upper), the solver could not prove it: that needs comparing two quotients, which it does not do. Choosing the form that makes the reason visible is good writing for the compiler and for readers alike.

The file gives wavelengths in ångström (10⁻¹⁰ m), so, as for FIRAS, the column gets its unit as soon as the table is read. The NIST wavelengths of the Balmer and Paschen lines are measured in air, which slows light by about 0.03 %. Bohr's formula is about vacuum, so those are converted with the standard dispersion formula of air (Peck & Reeder 1972). The formula is empirical and written in micrometres; with units, that is `micrometer / lambda`, a plain number whatever unit λ was given in. The solver cannot bound (1 μm/λ)² away from the formula's poles, so those divisions are checked when the code runs. The index of air is a little more than 1; the signature says so, and that promise is checked on each call too:
""")
n.code("""
nist <- readCsv "hydrogen.csv"
hydrogen := nist |> map ({ lower = .lower, upper = .upper, medium = .medium, wavelength = .wavelength_A * angstrom }) ?

airIndex : (lambda : Num<m> where it > 200 * nm) -> Num where it > 1
airIndex lambda :=
  let s2 = (micrometer / lambda) ^ 2 in
  1 + 0.0000806051 + 0.02480990 / (132.274 - s2) + 0.000174557 / (39.32957 - s2)

seriesName n := if n == 1 then "Lyman" else if n == 2 then "Balmer" else "Paschen"
""")
n.md("""
One filter states what every line must satisfy. From it, and from the promise of `airIndex`, the compiler proves every call to `levels` and to `airIndex`, and the division by the vacuum wavelength. The wavenumber 1/λ comes out per metre:
""")
n.code("""
%proofs
lines := hydrogen
  |> filter (.lower >= 1 && .upper > .lower && .wavelength > 90 * nm)
  |> map (
       let vacuum = if .medium == "air" && .wavelength > 200 * nm then .wavelength * airIndex .wavelength else .wavelength in
       { series = seriesName .lower, n1 = .lower, n2 = .upper, x = levels .lower .upper,
         wavelength = vacuum, wavenumber = 1 / vacuum })
""")
n.md("""
Bohr's formula says the wavenumbers lie on a straight line through the origin when plotted against 1/n₁² − 1/n₂², with slope R_H. Least squares through the origin gives the slope directly: R_H = Σ x·y / Σ x².
""")
n.code("""
rydberg := sum (map (.x * .wavenumber) lines) / sum (map (.x ^ 2) lines)
markdown ("**R_H = " ++ fmt 1 (rydberg * cm) ++ " cm⁻¹** from " ++ show (length lines) ++ " lines.")
""")
n.md("""
R_H is a wavenumber, but in Bohr's picture it is also an energy: the energy needed to free the electron from the ground state, h c R_H. With units, converting is multiplying, and dividing by `eV` gives the energy in electronvolts. The compiler checks that h · c · R_H, with R_H per metre, is an energy, which is what allows dividing it by one:
""")
n.code("""
ionization := planck * speedOfLight * rydberg
markdown ("Ionization energy of hydrogen: **" ++ fmt 3 (ionization / eV) ++ " eV**.")
""")
n.code("""
fit := [{ x = 0, wavenumber = 0 * rydberg }, { x = 1, wavenumber = rydberg }]

plot [ pointsBy .x (.wavenumber * cm) .series lines, guide .x (.wavenumber * cm) fit ]
  |> titled "One constant for every line" "19 hydrogen lines · dashed: R_H (1/n₁² − 1/n₂²)"
  |> xLabel "1/n₁² − 1/n₂²" |> yLabel "wavenumber (cm⁻¹)"
""")
n.md("""
Nineteen lines from three series, spanning ultraviolet to infrared, lie on one line. Up close they do not quite: the deviations are a few parts per million.
""")
n.code("""
deviations := lines |> map ({ it with new ppm = 1000000 * (.wavenumber / (rydberg * .x) - 1) })

plot [ guide (.wavelength / angstrom) .ppm [{ wavelength = 900 * angstrom, ppm = 0 }, { wavelength = 20000 * angstrom, ppm = 0 }], pointsBy (.wavelength / angstrom) .ppm .series deviations ]
  |> titled "Beyond Bohr" "deviation from R_H (1/n₁² − 1/n₂²)"
  |> xLabel "vacuum wavelength (Å)" |> yLabel "deviation (parts per million)" |> logX
""")
n.md("""
Bohr's model ignores relativity. In Dirac's theory each level shifts slightly, most of all the ground state, so the Lyman lines carry the largest correction and pull the fitted slope up. The accepted value for hydrogen, the Rydberg constant corrected for the proton's recoil, is R_H = 109 677.58 cm⁻¹:
""")
n.code("""
accepted := 109677.58 / cm
electronOverProton := 1 / 1836.15267
markdown ("The fit is " ++ fmt 1 (1000000 * (rydberg / accepted - 1)) ++ " ppm above the accepted R_H: fine structure, absent from Bohr's model. Correcting for the proton's recoil gives R∞ = "
  ++ fmt 1 (rydberg * (1 + electronOverProton) * cm) ++ " cm⁻¹, against 109 737.3 cm⁻¹ (CODATA).")
""")
n.md("""
## Laws

Rydberg and Ritz noticed in 1908, before Bohr, that the wavenumber of one line is often the sum of two others: falling from u to m and then from m to l emits the same total as falling from u to l directly. In Bohr's picture that is just energy conservation, and it holds for the formula exactly. The arithmetic is tested for random levels, real numbers included:
""")
n.code("""
law ritzCombination (l : Num where it >= 1 && it < 10) (m : Num where it > l && it < 20) (u : Num where it > m && it < 40) :
  abs (levels l m + levels m u - levels l u) <= 1e-12
""")
n.md("""
## What the types did

* **Units** came with the data: each column got its unit once, where the file was read, and from there the compiler checked every formula's dimensions: the exponent hν/kT has none, the factor 1000 between MJy and kJy is in the units, the classical and the quantum law give the same units, and the Rydberg constant becomes an energy only through h c.
* **Refinements** stated the physics: positive temperatures and frequencies for Planck's law, an electron that only falls for Bohr's. From `exp x ≥ 1 + x` the compiler proved the Planck denominator positive.
* **A stated result**, `temperature : Num<K> where it > 0`, was checked once where it was computed, and then used freely.
* **The form of a formula** decided whether it could be proved: the factored Bohr bracket was proved positive, and the textbook form would not have been.
* **Laws** recorded two general truths, that classical physics overestimates heat radiation and the Ritz combination principle, and tested them.

An electron that rises is not a line in an emission spectrum, and the compiler refuses it before running anything. This last cell fails on purpose:
""")
n.code("""
levels 3 2
""")
n.md("""
Back to the [tour](intro.ipynb), or the other physics notebooks: [particles](particles.ipynb) and [cosmology](cosmology.ipynb).
""")
print(n.write(sys.argv[1]), 'cells')
