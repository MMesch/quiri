"""Write site/content/adjoint.ipynb: the adjoint method for differential equations, with seismic tomography."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Adjoints: the gradient of a simulation, and seeing inside the Earth

Seismologists image the inside of the Earth from seismograms, recordings of the ground shaking. They run a simulation of waves through a guessed Earth and compare it with the recordings, then change the guess until the two agree. The guess has thousands to millions of numbers, one wave speed per cell, and the comparison gives a single number: how far apart the simulated and recorded seismograms are. To improve the guess you need the **gradient**, how that number changes with every one of the wave speeds.

Nudging each number in turn and re-running the simulation costs one simulation per number. The **adjoint method** gives the whole gradient for about the cost of two: the simulation itself, and one more, run *backwards in time*, whose source is the misfit at the receivers. The same idea drives weather forecasting (4D-Var), aircraft shape optimisation, and, as the [next notebook](adjoint-nn.ipynb) shows, the training of neural networks.

This notebook builds it in four steps:

1. why a gradient is expensive, and the adjoint idea on a cup of tea cooling, by hand;
2. waves on a line: the forward simulation and its adjoint, checked against automatic differentiation;
3. what one seismogram "sees" in a 2D rock: a sensitivity kernel;
4. **crosshole tomography**: finding two hidden bodies between two boreholes from their seismograms;
5. the same recipe elsewhere: a weather forecast's starting state (4D-Var), and how fast an epidemic spread on each day.
""")
n.code(r"""
%notes off
import calculus (derivative, gradient)
import linalg (*)
""")
n.md(r"""
## Step 1: why a gradient is expensive

A simulation turns **parameters** (wave speeds, a cooling rate, a network's weights) into a result, and a **misfit** J measures how far that result is from measurements: one number, to be made small. To make it smaller you need the **gradient**: for each parameter, how much J changes when that parameter is nudged. There are two obvious ways to get it, and both are slow:

- **Nudge and rerun.** Change one parameter a little, run the simulation again, see how J moved. One extra simulation per parameter, and the answer is only approximate.
- **Carry the slopes along.** Run the simulation once, but next to each number it computes, keep how that number changes with the parameter. That is exact (it is what quiri's `derivative` does), but the extra work is again once per parameter: a million wave speeds, a million slopes for every number in the simulation.

The adjoint method gets all the slopes from one extra simulation, whatever the number of parameters. To see how, it is best to do it by hand on something tiny.

### A cup of tea, three minutes

Tea at 90 °C cools towards a room at 20 °C. Newton's law of cooling says it loses a fraction κ (kappa, the cooling rate) of its difference to the room every minute. Stepped minute by minute:

T<sub>k+1</sub> = T<sub>k</sub> − κ (T<sub>k</sub> − 20)

After three minutes a thermometer reads 60 °C. The misfit is J = ½ (T<sub>3</sub> − 60)², and the question is dJ/dκ: should κ go up or down, and how much does it matter?
""")
n.code(r"""
room := 20
reading := 60
step kappa t := t - kappa * (t - room)
cooling kappa := let t1 = step kappa 90 in let t2 = step kappa t1 in [90, t1, t2, step kappa t2]
misfit kappa := (nth (cooling kappa) 3 - reading) ^ 2 / 2
{ temperatures = cooling 0.1, misfit = misfit 0.1 }
""")
n.md(r"""
With κ = 0.1 the tea is at 71 °C after three minutes, too warm: it should cool faster. By how much does J change with κ?

**Forwards: carry the slope along.** κ touches every step. Differentiate one step with respect to κ: T<sub>k+1</sub> changes because κ changed directly (by −(T<sub>k</sub> − 20)), and because T<sub>k</sub> itself already changed, each degree of it passing on (1 − κ) degrees:

s<sub>k+1</sub> = (1 − κ) s<sub>k</sub> − (T<sub>k</sub> − 20),  where s<sub>k</sub> = dT<sub>k</sub>/dκ and s<sub>0</sub> = 0 (the start does not depend on κ)

At the end, dJ/dκ = (T<sub>3</sub> − 60) · s<sub>3</sub>. In code, one line per minute:
""")
n.code(r"""
forwards kappa :=
  let ts = cooling kappa in
  let s1 = 0 - (nth ts 0 - room) in
  let s2 = (1 - kappa) * s1 - (nth ts 1 - room) in
  let s3 = (1 - kappa) * s2 - (nth ts 2 - room) in
  (nth ts 3 - reading) * s3
forwards 0.1
""")
n.md(r"""
**Backwards: start from the misfit.** Ask the question the other way round. Call λ<sub>k</sub> (lambda) *how much J would change if T<sub>k</sub> were one degree higher*, everything after it following along. Work from the end:

- λ<sub>3</sub>: J = ½ (T<sub>3</sub> − 60)², so λ<sub>3</sub> = T<sub>3</sub> − 60.
- λ<sub>2</sub>: one degree more at minute 2 gives (1 − κ) degrees more at minute 3, each worth λ<sub>3</sub>. So λ<sub>2</sub> = (1 − κ) λ<sub>3</sub>.
- λ<sub>1</sub> = (1 − κ) λ<sub>2</sub>, by the same reasoning.

Now κ. It acts once in each step, pushing T<sub>k+1</sub> by −(T<sub>k</sub> − 20) directly. Each of those pushes is worth λ<sub>k+1</sub>, because λ already accounts for everything that follows. Add them up:

dJ/dκ = λ<sub>1</sub> · (−(T<sub>0</sub> − 20)) + λ<sub>2</sub> · (−(T<sub>1</sub> − 20)) + λ<sub>3</sub> · (−(T<sub>2</sub> − 20))
""")
n.code(r"""
backwards kappa :=
  let ts = cooling kappa in
  let l3 = nth ts 3 - reading in
  let l2 = (1 - kappa) * l3 in
  let l1 = (1 - kappa) * l2 in
  l1 * (0 - (nth ts 0 - room)) + l2 * (0 - (nth ts 1 - room)) + l3 * (0 - (nth ts 2 - room))
{ forwards = forwards 0.1, backwards = backwards 0.1, quirisDerivative = derivative misfit 0.1 }
""")
n.md(r"""
Three ways, one number. Negative: a larger κ would lower the misfit, so the tea should cool faster, as the reading said.

### Why backwards wins

Look at what each way had to know.

- **Forwards**, the slopes s<sub>k</sub> are slopes *with respect to κ*. For another parameter (the room temperature, the starting temperature) they would all have to be computed again. With 30 parameters, 30 runs of slopes.
- **Backwards**, the λ<sub>k</sub> say how J depends on the *state*: nothing in them mentions κ. Once they are known, the slope for any parameter is a sum of products, one per step where that parameter acts. With 30 parameters, still one backward run.

Simulations have few things to measure and many parameters, which is why the backward way is the one used. To see it pay off, give the tea a different cooling rate for each of 30 minutes (the lid was on, then off, the room got warmer). That makes 30 parameters, with a thermometer reading every minute:
""")
n.code(r"""
readings := range 0 31 |> map (\t -> round (10 * (room + 70 * exp (0 - 0.08 * t))) / 10)
temps kappas := zip (range 0 30) kappas |> scanl (\t p -> step p.snd t) 90
misfitAll kappas := zip (temps kappas) readings |> map ((.fst - .snd) ^ 2 / 2) |> sum
overTime ys := zip (range 0 (length ys)) ys |> map ({ t = .fst, y = .snd })
everyMinute := range 0 30 |> map (\-> 0.05)
plot [named "readings" (points .t .y (overTime readings)), named "κ = 0.05 every minute" (line .t .y (overTime (temps everyMinute)))]
  |> xLabel "minutes" |> yLabel "°C"
""")
n.md(r"""
The backward pass for this is the same three-line reasoning in a loop, from minute 30 back to 0. Each minute now has a reading of its own, so λ<sub>k</sub> gets one more part: T<sub>k</sub> also shows up directly in the misfit, worth T<sub>k</sub> − reading<sub>k</sub>.

λ<sub>k</sub> = (1 − κ<sub>k</sub>) λ<sub>k+1</sub> + (T<sub>k</sub> − reading<sub>k</sub>),  dJ/dκ<sub>k</sub> = λ<sub>k+1</sub> · (−(T<sub>k</sub> − 20))

One backward run gives all 30 slopes. Here it is beside quiri's `gradient`:
""")
n.code(r"""
adjointGradient kappas :=
  let ts = temps kappas in
  let back = range 0 31 |> reverse |> foldl (\s k ->
    let residual = nth ts k - nth readings k in
    if k == 30 then { lam = residual, slopes = [] }
    else { lam = (1 - nth kappas k) * s.lam + residual, slopes = [s.lam * (0 - (nth ts k - room))] ++ s.slopes }) { lam = 0, slopes = [] } in
  back.slopes

byHand := adjointGradient everyMinute
plot [named "adjoint, by hand" (bars .t .y (overTime byHand)), named "quiri's gradient" (points .t .y (overTime (gradient misfitAll everyMinute)))]
  |> titled "dJ/dκ for each minute's cooling rate" "one backward pass for all 30" |> xLabel "minute" |> yLabel "slope"
""")
n.md(r"""
The bars and the dots agree. All slopes are negative (the tea should cool faster than 0.05 throughout), largest in the early minutes, whose extra cooling is felt by every reading after them.

### Why it is called "adjoint"

Look again at one backward step: λ<sub>k</sub> = (1 − κ) λ<sub>k+1</sub>. The number (1 − κ) is how a change in T<sub>k</sub> passes on to T<sub>k+1</sub>: the simulation's step, **linearised**. Forwards, changes are multiplied by it going from k to k+1; backwards, the λs are multiplied by it going from k+1 to k.

With one number per step that is the same multiplication. A real simulation has a whole state per step, a vector (the displacement at every cell), and the linearised step is a **matrix** A: a small change δu<sub>k</sub> becomes δu<sub>k+1</sub> = A δu<sub>k</sub>. Going backwards, the λs are multiplied by the **transpose** A<sup>T</sup>, the matrix with rows and columns swapped. The transpose is the matrix that moves things the other way round while keeping every product the same:

λ · (A δu) = (A<sup>T</sup> λ) · δu

For operators (derivatives, differential equations) the transpose is called the **adjoint**, which gives the method its name. The backward run is "the adjoint simulation", and the λs are "the adjoint field". Step 2 shows where this matters: for waves, A multiplies by the wave speed and then takes a second difference, and its adjoint does the same two things in the opposite order.

A second name is more than a curiosity. The λs are exactly the **Lagrange multipliers** of the problem "make J small, subject to the simulation's equations holding at every step". Each λ<sub>k</sub> is the price of the equation at step k: how much the misfit would gain if that equation could be broken a little. That is why the letter is λ, and it is how the method is usually derived in textbooks.

### The recipe

A simulation u<sub>k+1</sub> = F(u<sub>k</sub>, m), with parameters m, and a misfit J = Σ<sub>k</sub> j(u<sub>k</sub>):

1. **Forwards:** run the simulation, keep the states u<sub>k</sub>.
2. **Backwards:** from the last step down, λ<sub>k</sub> = A<sub>k</sub><sup>T</sup> λ<sub>k+1</sub> + ∂j/∂u<sub>k</sub>, where A<sub>k</sub> = ∂F/∂u is the step linearised at u<sub>k</sub>, and ∂j/∂u<sub>k</sub> is the misfit's slope there (the residual, for a sum of squares).
3. **Multiply:** dJ/dm = Σ<sub>k</sub> B<sub>k</sub><sup>T</sup> λ<sub>k+1</sub>, where B<sub>k</sub> = ∂F/∂m says how the parameters push step k.

The tea used exactly this, with A<sub>k</sub> = 1 − κ<sub>k</sub> and B<sub>k</sub> = −(T<sub>k</sub> − 20). The rest of the notebook applies the same three steps to the wave equation.

## Step 2: waves on a line

A string of rock 60 cells long, fixed at both ends. The displacement u obeys the wave equation u<sub>tt</sub> = c² u<sub>xx</sub>, with a wave speed c that changes from cell to cell. We write q = c², the quantity we will look for. In steps of time and space (r = Δt / Δx = 0.5, well inside the stability limit), each step is

u<sub>k+1</sub> = 2u<sub>k</sub> − u<sub>k−1</sub> + r² q ⊙ (L u<sub>k</sub>) + s<sub>k</sub> e<sub>src</sub>

where L is the second difference (u<sub>i−1</sub> − 2u<sub>i</sub> + u<sub>i+1</sub>), ⊙ multiplies cell by cell, and s<sub>k</sub> is a **Ricker wavelet**, the standard pulse of seismic modelling, injected at cell 10. A seismometer at cell 50 records u there. The true rock has a fast layer between cells 26 and 34:
""")
n.code(r"""
n := 60
r := 0.5
steps := 240
lapl := sparse n (range 1 (n - 1) |> flatMap (\i -> [{ row = i, col = i - 1, value = 1 }, { row = i, col = i, value = -2 }, { row = i, col = i + 1, value = 1 }]))
ricker k := let a = (pi * 0.06 * (k - 30)) ^ 2 in (1 - 2 * a) * exp (0 - a)
zero := vec (range 0 n |> map (\-> 0))
spike j := matchSize zero (vec (range 0 n |> map (\i -> if i == j then 1 else 0)))
times v w := vzip (\a b -> a * b) v w
source := spike 10
receiver := spike 50

fields q :=
  let d = vmap (\c -> r * r * c) q in
  range 1 steps |> scanl (\s k -> { prev = s.cur, cur = 2 * s.cur - s.prev + times d (mulSparse lapl s.cur) + ricker k * source }) { prev = zero, cur = zero }
    |> map .cur
record q := fields q |> map (dot receiver)

trueQ := matchSize zero (vec (range 0 n |> map (\i -> if i > 25 && i < 35 then 1.5 else 1)))
flat := matchSize zero (vec (range 0 n |> map (\-> 1)))
observed := record trueQ
plot [named "recorded (true rock)" (line .t .y (overTime observed)), named "simulated (uniform rock)" (line .t .y (overTime (record flat)))]
  |> titled "The seismogram at cell 50" "" |> xLabel "time step" |> yLabel "displacement"
""")
n.md(r"""
The fast layer makes the pulse arrive earlier, and sends back an echo from each of its edges. The whole wavefield, time downwards and distance across, shows this:
""")
n.code(r"""
spaceTime us := range 0 (length us) |> filter (it % 2 == 0) |> flatMap (\k -> zip (range 0 n) (vlist (nth us k)) |> map ({ x = .fst, t = k, u = .snd }))
plot [diverging .x .t .u (spaceTime (fields trueQ))] |> titled "The wavefield in the true rock" "the fast layer is between cells 26 and 34" |> xLabel "cell" |> yLabel "time step"
""")
n.md(r"""
The misfit between a simulation and the recording:

J(q) = ½ Σ<sub>k</sub> (u<sub>k</sub>[50] − d<sub>k</sub>)²

### The adjoint wave equation

Applying the recipe of Step 1 to this simulation, term by term:

- the simulation depends on the two previous steps, so λ<sub>k</sub> collects from the two next ones: 2λ<sub>k+1</sub> − λ<sub>k+2</sub>;
- the term r² q ⊙ (L u<sub>k</sub>) contributes its transpose, L<sup>T</sup>(r² q ⊙ λ<sub>k+1</sub>), and L is symmetric, so L<sup>T</sup> = L;
- the misfit contributes its slope, the residual at the receiver.

λ<sub>k</sub> = 2λ<sub>k+1</sub> − λ<sub>k+2</sub> + L (r² q ⊙ λ<sub>k+1</sub>) + (u<sub>k</sub>[50] − d<sub>k</sub>) e<sub>50</sub>

**This is the wave equation again, run backwards in time, with the residual played into the receiver as its source.** The only change is the order of two operations: the simulation multiplies by q after taking the second difference, the adjoint before. And q enters each step through r² q ⊙ (L u<sub>k</sub>), so

∂J/∂q = Σ<sub>k</sub> λ<sub>k+1</sub> ⊙ r² (L u<sub>k</sub>)

the product, cell by cell and summed over time, of the backward wavefield with the curvature of the forward one.
""")
n.code(r"""
adjoint q :=
  let d = vmap (\c -> r * r * c) q in
  let us = fields q in
  let residual = zip (us |> map (dot receiver)) observed |> map (.fst - .snd) in
  range 0 (length us) |> reverse |> foldl (\s k ->
    { grad = s.grad + times s.l1 (r * r * mulSparse lapl (nth us k)),
      l1 = 2 * s.l1 - s.l2 + mulSparse lapl (times d s.l1) + nth residual k * receiver,
      l2 = s.l1,
      lambdas = s.lambdas ++ [s.l1] }) { grad = zero, l1 = zero, l2 = zero, lambdas = [] }

back := adjoint flat
plot [diverging .x .t .u (spaceTime (reverse back.lambdas))] |> titled "The adjoint wavefield" "it starts at the receiver, at the end, and runs back in time" |> xLabel "cell" |> yLabel "time step"
""")
n.md(r"""
The adjoint field is born at the receiver late in the record, where the recorded and simulated pulses disagree, and travels back towards the source. Where it meets the forward wave, the product above is large: those are the cells the misfit depends on.

Now the check. `gradient` differentiates the misfit by **reverse-mode automatic differentiation**: it records every arithmetic operation of the simulation and walks back over them. Our hand-written adjoint and the automatic one should agree to rounding:
""")
n.code(r"""
misfit q := zip (record q) observed |> map ((.fst - .snd) ^ 2 / 2) |> sum
byHand := vlist back.grad
automatic := gradient (\qs -> misfit (matchSize zero (vec qs))) (vlist flat)
{ cells26to28 = byHand |> drop 26 |> take 3, automatic = automatic |> drop 26 |> take 3,
  largestDifference = zip byHand automatic |> map (abs (.fst - .snd)) |> maximum }
""")
n.md(r"""
They agree to about 10⁻¹³. That is no coincidence: reverse-mode automatic differentiation *is* the adjoint method, applied mechanically to each operation instead of to each time step. Writing the adjoint by hand still pays in practice: it keeps only two wavefields in memory instead of a record of every operation, and it can be run on a different, coarser or faster code than the simulation. A finite-difference estimate, for comparison, needs one extra simulation per cell, 60 here, and millions for a real Earth model:
""")
n.code(r"""
nudge := 0.000001
finiteDifference i := (misfit (flat + nudge * spike i) - misfit flat) / nudge
{ finiteDifference = [finiteDifference 26, finiteDifference 27, finiteDifference 28] }
""")
n.md(r"""
Close, but only to about five digits (the nudge trades rounding against the curvature of the misfit), and at 60 simulations instead of 2.

## Step 3: what one seismogram sees

Now a slab of rock in 2D, 41 × 41 cells, between two boreholes: sources hang in the left one (column 5), seismometers in the right one (column 35). The same scheme with the five-point Laplacian. The hidden truth, which the rest of the notebook tries to find: a slow body (q = 0.6, as in fractured or gas-filled rock) and a fast one (q = 1.4):
""")
n.code(r"""
nx := 41
cells := nx * nx
zero2 := vec (range 0 cells |> map (\-> 0))
onGrid f := matchSize zero2 (vec (range 0 cells |> map (\i -> f (i % nx) (floor (i / nx)))))
inside i := let x = i % nx in let y = floor (i / nx) in x > 0 && x < nx - 1 && y > 0 && y < nx - 1
lapl2 := sparse cells (range 0 cells |> filter inside |> flatMap (\i ->
  [{ row = i, col = i, value = -4 }, { row = i, col = i - 1, value = 1 }, { row = i, col = i + 1, value = 1 }, { row = i, col = i - nx, value = 1 }, { row = i, col = i + nx, value = 1 }]))

blob cx cy rad x y := (x - cx) ^ 2 + (y - cy) ^ 2 < rad ^ 2
truth := onGrid (\x y -> if blob 18 14 5 x y then 0.6 else if blob 24 27 5 x y then 1.4 else 1)
uniform := onGrid (\x y -> 1)
picture v := range 0 cells |> map (\i -> { x = i % nx, y = nx - 1 - floor (i / nx), v = nth (vlist v) i })
boreholes := [{ x = 5, y = 8 }, { x = 5, y = 16 }, { x = 5, y = 24 }, { x = 5, y = 32 }, { x = 35, y = 4 }, { x = 35, y = 37 }]
plot [heat .x .y .v (picture truth), named "source borehole" (path .x .y [{ x = 5, y = 3 }, { x = 5, y = 36 }]), named "seismometers" (path .x .y [{ x = 35, y = 3 }, { x = 35, y = 36 }])]
  |> titled "The hidden rock: q = c²" "slow body upper left, fast body lower right" |> xLabel "x (cells)" |> yLabel "height (cells)" |> zLabel "q"
""")
n.md(r"""
A survey is a set of sources, a **mask** that is 1 at the seismometers and 0 elsewhere, a **window** saying which time steps of the recordings to compare, and the recorded data. Recording with a mask keeps the adjoint simple: the residual is a whole field, zero away from the seismometers, and it goes straight into the backward simulation as its source. One function gives the misfit and its gradient, summed over all the sources:
""")
n.code(r"""
steps2 := 170
fields2 q src :=
  let d = vmap (\c -> r * r * c) q in
  range 1 steps2 |> scanl (\s k -> { prev = s.cur, cur = 2 * s.cur - s.prev + times d (mulSparse lapl2 s.cur) + vmap (\x -> ricker k * x) src }) { prev = zero2, cur = zero2 }
    |> map .cur
survey srcs mask window := { sources = srcs, mask = mask, window = window, data = srcs |> map (\src -> fields2 truth src |> map (times mask)) }

misfitAndGradient sv q :=
  let d = vmap (\c -> r * r * c) q in
  let one src obs =
    let us = fields2 q src in
    let residual = zip (range 0 (length us)) (zip us obs) |> map (\p -> if sv.window p.fst then times sv.mask p.snd.fst - p.snd.snd else zero2) in
    let back = range 0 (length us) |> reverse |> foldl (\s k ->
      { grad = s.grad + times s.l1 (r * r * mulSparse lapl2 (nth us k)),
        l1 = 2 * s.l1 - s.l2 + mulSparse lapl2 (times d s.l1) + nth residual k,
        l2 = s.l1 }) { grad = zero2, l1 = zero2, l2 = zero2 } in
    { misfit = residual |> map (\v -> dot v v / 2) |> sum, grad = back.grad } in
  zip sv.sources sv.data |> map (\p -> one p.fst p.snd)
    |> foldl (\a b -> { misfit = a.misfit + b.misfit, grad = a.grad + b.grad }) { misfit = 0, grad = zero2 }
""")
n.md(r"""
With one source (depth 20) and one seismometer (straight across), the gradient in the uniform starting rock shows where that one seismogram is sensitive. Seismologists call it a **sensitivity kernel**. The window keeps only the direct wave, steps 70 to 115 (30 cells at half a cell per step, after the pulse's start): later, echoes from the walls of our box arrive, each with a kernel of its own. It is far larger in the few cells right at the source and the seismometer, where the waves are strongest, so the picture leaves those out:
""")
n.code(r"""
direct k := k >= 70 && k <= 115
onePair := survey [onGrid (\x y -> if x == 5 && y == 20 then 1 else 0)] (onGrid (\x y -> if x == 35 && y == 20 then 1 else 0)) direct
kernel := (misfitAndGradient onePair uniform).grad
near cx cy x y := (x - cx) ^ 2 + (y - cy) ^ 2 < 10
awayFromEnds := onGrid (\x y -> if near 5 20 x y || near 35 20 x y then 0 else 1)
plot [diverging .x .y .v (picture (times awayFromEnds kernel))] |> titled "Sensitivity of one seismogram" "source at left, seismometer at right, both at depth 20" |> xLabel "x (cells)" |> yLabel "height (cells)"
""")
n.md(r"""
Not a thin ray from source to seismometer, as the simplest tomography assumes, but a fat band around it, about a wavelength wide, in stripes of alternating sign: the first **Fresnel zones**. It is fattest in the middle and pinched at the two ends, where the source and the seismometer sit. This is why it is often called a *banana*. A real pulse has a finite wavelength, so it feels the rock in a whole zone around the ray, and waveform tomography, which uses these kernels, sees finer detail than ray tomography. The large values right at the source and the seismometer would dominate any step taken with this gradient, so the inversion below ignores the gradient near the boreholes, a standard step called **muting**.

## Step 4: crosshole tomography

Now the full survey: four sources down the left borehole, and seismometers all along the right one. Each sees the hidden bodies from a different angle:
""")
n.code(r"""
full := survey ([8, 16, 24, 32] |> map (\y -> onGrid (\x yy -> if x == 5 && yy == y then 1 else 0)))
               (onGrid (\x y -> if x == 35 && y > 3 && y < 37 then 1 else 0)) (\k -> true)
misfitOnly sv q := zip sv.sources sv.data |> map (\p -> zip (fields2 q p.fst) p.snd |> map (\u -> let v = times sv.mask u.fst - u.snd in dot v v / 2) |> sum) |> sum
length full.data
""")
n.md(r"""
The inversion walks downhill, as `minimize` would, but with our own gradient:

1. compute the misfit and its gradient with one forward and one adjoint simulation per source;
2. **mute** the gradient near the boreholes, and smooth it a little (three sweeps of averaging with the neighbours), so it changes the rock in wavelength-sized patches instead of single cells;
3. try a small step against the gradient, fit a parabola through the two misfits and the slope, and take the step at its lowest point (a *line search*).

Fifteen rounds, each three simulations per source:
""")
n.code(r"""
between := onGrid (\x y -> if x > 8 && x < 32 then 1 else 0)
smooth v := v + 0.2 * mulSparse lapl2 v
improve sv s it :=
  let mg = misfitAndGradient sv s.q in
  let g = smooth (smooth (smooth (times between mg.grad))) in
  let big = vlist g |> map abs |> maximum in
  let p = vmap (\x -> 0 - 0.1 * x / big) g in
  let trial = misfitOnly sv (s.q + p) in
  let slope = dot mg.grad p in
  let a = 0 - slope / (2 * (trial - mg.misfit - slope)) in
  let step = if a > 0 && a < 3 then a else 0.5 in
  { q = s.q + vmap (\x -> step * x) p, history = s.history ++ [{ round = it, misfit = mg.misfit }] }
result := range 0 15 |> foldl (improve full) { q = uniform, history = [] }
plot [line .round .misfit result.history] |> logY |> titled "Misfit" "summed over the four sources" |> xLabel "round" |> yLabel "J"
""")
n.md(r"""
The misfit falls by about a hundred times. What did the inversion find?
""")
n.code(r"""
plot [heat .x .y .v (picture result.q)] |> titled "Recovered rock after 15 rounds" "started from uniform rock, q = 1" |> xLabel "x (cells)" |> yLabel "height (cells)" |> zLabel "q"
""")
n.md(r"""
Both bodies, in the right places, with the right signs: slow upper left, fast lower right. Their edges are blurred, and their contrast is weaker than the truth. That is what the data allow: the waves only pass from left to right, so the bodies are sharper across than along the boreholes, and features smaller than a wavelength (about 8 cells here) cannot be resolved. Here is how far each is from the truth, before and after:
""")
n.code(r"""
distance a b := zip (vlist a) (vlist b) |> map ((.fst - .snd) ^ 2) |> sum |> sqrt
{ start = distance uniform truth, recovered = distance result.q truth }
""")
n.md(r"""
## Step 5: the same recipe elsewhere

Nothing above was special to seismology: a simulation, a misfit, a backward pass. Two more examples, from weather forecasting and epidemiology.

### Weather forecasting: 4D-Var

A weather forecast starts from today's state of the atmosphere, and nobody measures it completely: stations, balloons and satellites see parts of it, at various times. **4D-Var**, used at the European Centre for Medium-Range Weather Forecasts since 1997 and by many weather services since, asks which starting state, run forward through the model, best matches all the observations of the last hours. That starting state then starts the forecast. The gradient with respect to the starting state comes from the adjoint of the weather model.

The classic small stand-in for the atmosphere is the **Lorenz system**, three variables that Edward Lorenz derived from a model of convection in 1963, and the first example of chaos. Observations of all three, with errors, every 8 steps over the first 120:
""")
n.code(r"""
dtl := 0.01
lorenz u := let x = nth u 0 in let y = nth u 1 in let z = nth u 2 in [10 * (y - x), x * (28 - z) - y, x * y - 8 / 3 * z]
stepL u := zip u (lorenz u) |> map (.fst + dtl * .snd)
runL n u0 := range 0 n |> scanl (\u _ -> stepL u) u0

realStart := [1.5, -1.2, 24]
reality := runL 800 realStart
observedAt k := k % 8 == 0 && k <= 120
noise k := 0.5 * sin (91.7 * k + 3.1 * k * k)
observations := range 0 121 |> map (\k -> nth reality k |> map (\v -> v + noise k))
mismatch u0 := zip (range 0 121) (runL 120 u0) |> map (\p ->
  if observedAt p.fst then zip p.snd (nth observations p.fst) |> map ((.fst - .snd) ^ 2 / 2) |> sum else 0) |> sum
""")
n.md(r"""
The adjoint of one step u<sub>k+1</sub> = u<sub>k</sub> + Δt f(u<sub>k</sub>) is λ<sub>k</sub> = λ<sub>k+1</sub> + Δt J<sup>T</sup> λ<sub>k+1</sub> + (residual at k, if observed), where J is the matrix of slopes of f (its Jacobian), written out below. The gradient with respect to the starting state is simply λ<sub>0</sub>:
""")
n.code(r"""
plus a b := zip a b |> map (.fst + .snd)
adjointLorenz u0 :=
  let us = runL 120 u0 in
  range 0 121 |> reverse |> foldl (\lam k ->
    let u = nth us k in
    let x = nth u 0 in let y = nth u 1 in let z = nth u 2 in
    let a = nth lam 0 in let b = nth lam 1 in let c = nth lam 2 in
    let back = [a + dtl * (0 - 10 * a + (28 - z) * b + y * c), b + dtl * (10 * a - b + x * c), c + dtl * (0 - x * b - 8 / 3 * c)] in
    let residual = if observedAt k then zip u (nth observations k) |> map (.fst - .snd) else [0, 0, 0] in
    plus back residual) [0, 0, 0]

firstGuess := [2, -0.5, 22]
{ adjoint = adjointLorenz firstGuess, automatic = gradient mismatch firstGuess }
""")
n.md(r"""
The two agree. `minimize` finds the best starting state with the same gradient, computed automatically:
""")
n.code(r"""
analysis := minimize mismatch firstGuess
forecast from := runL 800 from |> map (nth it 0)
overTime2 name ys := named name (line .t .y (zip (range 0 (length ys)) ys |> map ({ t = .fst * dtl, y = .snd })))
plot [ overTime2 "reality" (reality |> map (nth it 0)), overTime2 "from the first guess" (forecast firstGuess), overTime2 "from the 4D-Var analysis" (forecast analysis),
       named "observations" (points .t .y (range 0 121 |> filter observedAt |> map (\k -> { t = k * dtl, y = nth (nth observations k) 0 }))),
       rules .t .name [{ t = 1.2, name = "end of observations" }] ]
  |> titled "Forecasting x of the Lorenz system" "observations up to t = 1.2 (the line), forecast after" |> xLabel "time" |> yLabel "x"
""")
n.md(r"""
The first guess was off by about 1 in each variable, and chaos makes that grow: by t = 2 its forecast has nothing to do with reality. The analysis, fitted to noisy observations, found a starting state within a few hundredths of the real one, and its forecast follows reality for much longer, until chaos separates even that, near t = 5. This is why forecasts are only good for days, however good the model, and why so much effort goes into the starting state.

### An epidemic: how fast did it spread on each day?

In a **SIR model** a population is split into the susceptible S, the infected I and the recovered. Each day a fraction β of the contacts between them passes the infection on, and a fraction γ of the infected recover:

n<sub>k</sub> = β<sub>k</sub> S<sub>k</sub> I<sub>k</sub> (new cases),  S<sub>k+1</sub> = S<sub>k</sub> − n<sub>k</sub>,  I<sub>k+1</sub> = I<sub>k</sub> + n<sub>k</sub> − γ I<sub>k</sub>

When people change their behaviour, β changes, so here there is a separate β<sub>k</sub> for each of the 80 days. That makes 80 unknowns, which is the case the adjoint is made for. The "true" epidemic below has β falling by half between days 30 and 45, as after a lockdown; the reported daily cases have 10% errors. To choose between the many β curves that fit similar data, the misfit also penalises day-to-day jumps (a smoothness penalty):
""")
n.code(r"""
days := 80
gamma := 0.1
trueBeta k := if k < 30 then 0.3 else if k < 45 then 0.3 - 0.15 * (k - 30) / 15 else 0.15
states betas := zip (range 0 days) betas |> scanl (\st p -> let nk = p.snd * st.s * st.i in { s = st.s - nk, i = st.i + nk - gamma * st.i, cases = nk }) { s = 0.999, i = 0.001, cases = 0 }
newCases betas := states betas |> drop 1 |> map .cases
reported := newCases (range 0 days |> map trueBeta) |> map (\c -> c * (1 + 0.1 * sin (7.3 * c * 10000)))
weight := 1000000
jumps bs := zip bs (drop 1 bs) |> map ((.fst - .snd) ^ 2) |> sum
epidemicMisfit bs := weight / 2 * (zip (newCases bs) reported |> map ((.fst - .snd) ^ 2) |> sum) + 1000 * jumps bs
""")
n.md(r"""
The adjoint has two variables per day, λ<sub>S</sub> and λ<sub>I</sub>. Working back through one day, everything that n<sub>k</sub> touches (S falls by it, I rises by it, and it is compared with the report) gathers into one number w<sub>k</sub> = −λ<sub>S,k+1</sub> + λ<sub>I,k+1</sub> + weight · (n<sub>k</sub> − reported<sub>k</sub>), and then:

λ<sub>S,k</sub> = λ<sub>S,k+1</sub> + β<sub>k</sub> I<sub>k</sub> w<sub>k</sub>,  λ<sub>I,k</sub> = (1 − γ) λ<sub>I,k+1</sub> + β<sub>k</sub> S<sub>k</sub> w<sub>k</sub>,  ∂J/∂β<sub>k</sub> = S<sub>k</sub> I<sub>k</sub> w<sub>k</sub> (+ the penalty's slope)
""")
n.code(r"""
adjointEpidemic bs :=
  let sts = states bs in
  let back = range 0 days |> reverse |> foldl (\acc k ->
    let st = nth sts k in
    let b = nth bs k in
    let w = 0 - acc.ls + acc.li + weight * (b * st.s * st.i - nth reported k) in
    { ls = acc.ls + b * st.i * w, li = (1 - gamma) * acc.li + b * st.s * w, grad = [st.s * st.i * w] ++ acc.grad }) { ls = 0, li = 0, grad = [] } in
  let penalty k = 2000 * ((if k > 0 then nth bs k - nth bs (k - 1) else 0) - (if k < days - 1 then nth bs (k + 1) - nth bs k else 0)) in
  zip (range 0 days) back.grad |> map (\p -> p.snd + penalty p.fst)

flatStart := range 0 days |> map (\-> 0.2)
{ largestDifference = zip (adjointEpidemic flatStart) (gradient epidemicMisfit flatStart) |> map (abs (.fst - .snd)) |> maximum }
""")
n.code(r"""
fitted := minimize epidemicMisfit flatStart
plot [ named "true β" (line .day .beta (range 0 days |> map (\k -> { day = k, beta = trueBeta k }))),
       named "recovered from the case counts" (line .day .beta (zip (range 0 days) fitted |> map ({ day = .fst, beta = .snd }))) ]
  |> titled "Transmission rate, day by day" "from 80 daily case counts with 10% errors" |> xLabel "day" |> yLabel "β"
""")
n.md(r"""
The drop and its timing come back from nothing but the case counts. The recovered curve rounds the corners, because of the smoothness penalty, and wobbles a little where the 10% errors in the counts pull it one way or the other. The same calculation, with more compartments and real data, was used to estimate how contact rates changed during the COVID-19 pandemic.

### And many more

The adjoint method appears wherever a simulation has many knobs and one number to optimise:

- **Aircraft and car design**: the drag of a wing, with the shape of its surface (thousands of numbers) as the unknowns. Jameson brought adjoints to aerodynamic design in 1988; design codes now use them routinely.
- **Oceans and ice sheets**: the ECCO project estimates the state of the world's oceans from decades of observations with the adjoint of an ocean model; glaciologists infer the friction under an ice sheet from the speed of its surface.
- **Structures**: topology optimisation, which decides where a bracket or a bridge needs material, follows adjoint sensitivities of the structure's stiffness.
- **Medical imaging**: reconstructing tissue properties from ultrasound or microwave measurements is the same inverse problem as seismic tomography, at a smaller scale.
- **Finance**: banks compute the sensitivities of a portfolio's value to thousands of market prices with adjoint algorithmic differentiation (Giles and Glasserman, *Smoking adjoints*, 2006).
- **Control**: steering a rocket, a robot arm or a chemical process along the best path, the problem in which the method first appeared, around 1960.
- **Machine learning**: training a neural network, the subject of the [next notebook](adjoint-nn.ipynb).

## What carries over to the real Earth

Real **full-waveform inversion** is this notebook scaled up: the elastic wave equation in 3D instead of the acoustic one in 2D, hundreds of millions of cells, thousands of earthquakes or airgun shots, and the same loop of forward simulation, adjoint simulation and gradient step. A few things change on the way:

- **Memory.** The adjoint needs the forward field at every step, in reverse order. Here we kept them all; for big models they are saved at a few checkpoints and recomputed in between, or the forward simulation is run backwards alongside the adjoint.
- **Misfit.** Comparing seismograms sample by sample, as here, has many local minima when the starting model is far off (a pulse matched to the wrong cycle, *cycle skipping*). Practitioners start from low frequencies, or measure travel-time differences by cross-correlation, which gives smoother kernels: the banana without its stripes.
- **Boundaries.** Our rock is a box with rigid walls that echo the waves. Real models absorb them at the edges; the adjoint of the absorbing layer then has to be derived too, by the same recipe.
- **Regularisation.** Smoothing the gradient, as above, is one way to say "prefer smooth rock". It can also be written into the misfit as a penalty, which the adjoint then differentiates along with everything else.

| | cost for N unknowns | accuracy |
|---|---|---|
| finite differences | N + 1 simulations | a few digits |
| forward-mode derivatives | N simulations (carrying a slope) | exact |
| adjoint / reverse mode | 2 simulations | exact |

The adjoint's backward pass is the transpose of the simulation's linearisation, run in reverse. The [next notebook](adjoint-nn.ipynb) shows that training a neural network by *backpropagation* is exactly this, for a different "simulation": the layers of the network.
""")
print(n.write(sys.argv[1]), 'cells')
