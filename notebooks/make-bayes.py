"""Write site/content/bayes.ipynb: probabilistic programming with effects."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Probabilistic programming: models are code, inference is a handler

A probabilistic model is a program that makes random choices and then says what was observed. Inference answers the question: given the observations, which choices are likely? This notebook builds models in quiri and runs them with five inference methods.

The design follows **monad-bayes**, a Haskell library, and **WebPPL**, a probabilistic language for the web. Their central idea fits quiri's effects exactly: a model only *makes requests* (draw a value, weigh this run), and inference is whatever *handles* those requests. The same model then runs unchanged under exact enumeration, importance sampling, rejection, Metropolis-Hastings or Sequential Monte Carlo.

| | monad-bayes (Haskell) | quiri |
|---|---|---|
| drawing a value | `normal 0 1 :: MonadSample m => m Double` | `Sample (normal 0 1)`, a request of the effect `Sample` |
| weighing a run | `score`, `factor`, `condition` | `Factor`, `observe`, `condition`: requests of the effect `Factor` |
| a model's type | `MonadInfer m => m a` | `\-> <Sample, Factor> a` |
| inference | interpreters: `enumerator`, `weighted`, `mh`, `smc` | handlers: `enumerate`, `importance`, `rejection`, `mh`, `smc` |
| a result | a population of weighted values | `List { p : Num, value : a }`, weights adding up to 1 |

Everything comes from one import:
""")
n.code(r"""
import bayes (*)
import chart (plot, bars, points, line, curve, heat, named, xLabel, yLabel)
import stats (mean)
""")

n.md(r"""
## Step 1: a first model

Two fair coins are flipped, and someone tells you at least one came up heads. What is the chance that both did?

`flip 0.5` is a coin: it is `Sample (bernoulli 0.5)`, a request for a random `Bool`. `condition` keeps only the runs where something is true. Code with effects runs as soon as it is reached, and a request with no handler around it is an error. So the model is kept as a computation for later (`\->`), and an inference method runs it inside its handler.
""")
n.code(r"""
twoCoins := \->
  let a = flip 0.5 in
  let b = flip 0.5 in
  condition (a || b);
  a && b ?
""")
n.md(r"""
The type says it all: a computation that draws random values (`Sample`), weighs its runs (`Factor`), and gives a `Bool`. Nothing in it says *how* to draw. `enumerate` goes through every combination of choices and weighs each exactly:
""")
n.code(r"""
enumerate twoCoins
""")
n.md(r"""
One in three, not one in two: of the three equally likely ways to get at least one head, only one has two.

## Step 2: no magic: the same computations, written out by hand

`condition`, `observe` and the inference methods can look like magic. They are not. Underneath they do something simple: **run the model many times, give each run a weight, and average with the weights.** This step does exactly that by hand, with nothing from the `bayes` module, and gets the same answers.

First, random numbers. A computer makes them with a formula: each number comes from the one before (here the Park–Miller generator, divided so they fall between 0 and 1). Starting from the same seed gives the same numbers every time, which is why this notebook always shows the same results. Different seeds give different streams:
""")
n.code(r"""
%notes off
nextRandom s := (s * 16807) % 2147483647
randoms n seed := scanl (\s _ -> nextRandom s) seed (range 0 n) |> drop 1 |> map (it / 2147483647)
randoms 5 987654
""")
n.md(r"""
(`%notes off` hides, from here on, the compiler's notes about checks it leaves until the code runs, such as that a total weight is not zero: they are not this notebook's subject.)
""")
n.md(r"""
**`condition` is a weight of 1 or 0.** Here are 2,000 runs of the two-coin model by hand, each coin with a stream of its own. A random number below 0.5 is heads. Each run gets weight 1 if it satisfies the condition (at least one head) and weight 0 if not:
""")
n.code(r"""
coinRuns := zipWith (\u v ->
  let a = u < 0.5 in
  let b = v < 0.5 in
  { a = a, b = b, weight = if a || b then 1 else 0, bothHeads = a && b }) (randoms 2000 987654) (randoms 2000 123457)
take 6 coinRuns
""")
n.md(r"""
The answer is the weighted share of runs where both came up heads. Runs of weight 0 drop out, so this is "count the allowed runs where both are heads, divide by the allowed runs". That is all `rejection` does:
""")
n.code(r"""
(coinRuns |> filter .bothHeads |> map .weight |> sum) / (coinRuns |> map .weight |> sum)
""")
n.md(r"""
**`observe` is a weight too, but not just 0 or 1.** Take the coin of unknown bias from Step 4 below: 7 heads in 10 throws. A run picks a bias `p` at random (the *prior*: any value between 0 and 1, equally likely). Then it asks how likely 7 heads in 10 are with that `p`: the binomial formula, 120 × p⁷ × (1−p)³ (120 is the number of ways to choose which 7 throws were heads). That number, the **likelihood**, becomes the run's weight. A bias of 0.7 explains 7 heads well and weighs a lot; a bias of 0.1 explains it badly and weighs almost nothing.
""")
n.code(r"""
likelihood p := 120 * p ^ 7 * (1 - p) ^ 3
biasRuns := randoms 3000 24680 |> map ({ p = it, weight = likelihood it })
take 5 biasRuns
""")
n.md(r"""
`observe (binomial 10 p) 7` computes exactly this number. The distribution knows its own formula, and `logDensity` gives its logarithm (weights are kept as logarithms, so that multiplying many small weights does not round to 0):
""")
n.code(r"""
[likelihood 0.6, exp (logDensity (binomial 10 0.6) 7)]
""")
n.md(r"""
The best guess for the bias is the weighted average of the runs' biases. This is what `importance` does, and it lands on the exact answer, 8/12 ≈ 0.667:
""")
n.code(r"""
(biasRuns |> map (.weight * .p) |> sum) / (biasRuns |> map .weight |> sum)
""")
n.md(r"""
The plot shows what happened. Every run is a dot at its bias, as high as its weight. The prior spread the dots evenly from 0 to 1, and the weights shape them into the posterior. That is **Bayes' rule**: *posterior ∝ prior × likelihood*. The ∝ ("in proportion to") is the division by the total weight in the cell above.
""")
n.code(r"""
plot [points .p .weight (take 400 biasRuns)] |> xLabel "bias p drawn by a run" |> yLabel "weight: how likely 7 heads in 10 are"
""")
n.md(r"""
**What a model's code does with the weights.** `observe` and `condition` are requests of one effect, `Factor`, which says "multiply this run's weight by eᵡ", with x a log weight. An inference method is a handler that collects those requests. Here is a handler written in this notebook that does just the collecting: it adds up the log weights of one run, and gives them back next to the run's result. Two observations of 7 heads with p = 0.6 give log 0.215 + log 0.215:
""")
n.code(r"""
weighed := handler (w = 0)
  | return x -> { value = x, logWeight = w }
  | Factor lw -> resume () with w = w + lw

weighed (\-> observe (binomial 10 0.6) 7; observe (binomial 10 0.6) 7; "two observations")
""")
n.md(r"""
`condition false` sends `Factor` with log weight −∞, which is a weight of e^−∞ = 0, so that run counts for nothing. The other request, `Sample d`, says "give me a value drawn from `d`". `importance` answers it by drawing at random, `enumerate` by trying every possible value in turn, running the model once for each.

**Metropolis–Hastings by hand.** Weighing runs drawn from the prior wastes effort when most of them weigh almost nothing, as soon as there are many unknowns or much data. Metropolis–Hastings walks instead. It starts somewhere (here at 0.5), proposes a small random step (up to 0.2 either way), and accepts the step with probability (new weight) / (old weight). A step to a better explanation is always taken, a worse one only sometimes. Over time the walk visits each value of `p` as often as the posterior says. It only ever compares two weights, so the total weight (the division above) is never needed. Each step takes two random numbers, one for the proposal and one to decide; here it is in five lines, as one step of a fold:
""")
n.code(r"""
draws := zipWith (\a b -> { move = 0.4 * (a - 0.5), decide = b }) (randoms 9999 13579) (randoms 9999 97531)
mhStep st d :=
  let proposal = st.p + d.move in
  let ratio = if proposal < 0 || proposal > 1 then 0 else likelihood proposal / likelihood st.p in
  let next = if d.decide < ratio then { st with p = proposal, accepted = st.accepted + 1 } else st in
  { next with step = st.step + 1 }

walk := scanl mhStep { p = 0.5, accepted = 0, step = 0 } draws
plot [line .step .p walk] |> xLabel "step" |> yLabel "p"
""")
n.md(r"""
The walk wanders around 0.67, where the posterior is. After leaving out the first 500 steps (the *burn-in*, before the walk has found its way there), its average is the answer again:
""")
n.code(r"""
mean (drop 500 walk |> map .p)
""")
n.md(r"""
That is all there is to it. The module's `mh` does the same with every `Sample` in a model: it changes one of the drawn values, runs the model again, and accepts or rejects using the total weight of the new run. `smc` runs many walkers side by side and copies the heavy ones. `hmc` uses the slope of the weight to take longer steps in a good direction. The model code stays the same: only the handler changes.

## Step 3: the same model, five ways

Exact enumeration only works when every choice has finitely many outcomes, and it grows with every choice. The other methods draw instead:

* **rejection** runs the model from its prior and keeps only the runs every `condition` allows;
* **importance** runs it from its prior and weighs each run by its observations;
* **mh** (Metropolis-Hastings) walks from run to run, changing one random choice at a time and keeping the change with a probability that makes the walk visit runs as often as the posterior says;
* **smc** (Sequential Monte Carlo) runs many copies, "particles", side by side, and at each observation copies the ones that fit and drops the ones that don't.

All of them take the same model and give the same kind of result. `probability` reads the answer off any of them:
""")
n.code(r"""
methods := [
  { method = "enumerate", p = probability (it) (enumerate twoCoins) },
  { method = "rejection", p = probability (it) (rejection 2000 twoCoins) },
  { method = "importance", p = probability (it) (importance 2000 twoCoins) },
  { method = "mh", p = probability (it) (mh 2000 twoCoins) },
  { method = "smc", p = probability (it) (smc 2000 twoCoins) }
]
plot [bars .method .p methods] |> yLabel "P(both heads | at least one)"
""")
n.md(r"""
The sampling methods land near 1/3, each with its own small error. Random numbers come from a generator that starts from the same seed at every call, so this notebook gives the same numbers every time it runs.

How does one model run under five methods? Each method is a handler for `Sample` and `Factor`. Where it needs to try another value, it runs the model again from the start and answers the earlier requests the same way as before. That is the same replay that lets ordinary handlers resume more than once, and it is correct for the same reason: quiri code is pure, so given the same answers, a run takes exactly the same steps.

## Step 4: a continuous unknown

A coin of unknown bias gives 7 heads in 10 flips. Before seeing them, every bias between 0 and 1 seemed equally likely. Afterwards?

`observe d x` weighs a run by how likely the distribution `d` makes the value `x`: here, how likely 7 heads in 10 are for this run's bias. `chance` draws the bias; its signature promises a number between 0 and 1, which `binomial` needs. The solver cannot prove that a draw keeps the promise, so it is checked whenever `chance` returns:
""")
n.code(r"""
chance : Unit -> <Sample> Num where it >= 0 && it <= 1
chance () := Sample (uniform 0 1)

bias heads :=
  let p = chance () in
  observe (binomial 10 p) heads;
  p ?
""")
n.md(r"""
`bias` is a function of the data. Handing `bias 7` to an inference method delays it for you, as with any handler. A bias is a continuous number, so enumeration is out; Metropolis-Hastings it is:
""")
n.code(r"""
posterior := mh 4000 (bias 7)
expect (it) posterior
""")
n.md(r"""
This model has an exact answer to compare with: the posterior is a beta distribution, `beta 8 4`, whose mean is 8/12 ≈ 0.667. To draw the samples as a curve, `density` counts them in bins of width `w`, and `resample` turns the weighted result into a plain list of values:
""")
n.code(r"""
density w xs := groupBy (floor (it / w) * w + w / 2) xs |> map ({ x = .key, y = length .rows / (length xs * w) })

plot [
  points .x .y (density 0.05 (resample 4000 posterior)) |> named "mh, 4000 steps",
  curve (exp (logDensity (beta 8 4) it)) 0 1 |> named "exact: beta 8 4"
] |> xLabel "bias" |> yLabel "density"
""")

n.md(r"""
## Step 5: a regression on real data

Heavier penguins have longer flippers. How many grams per millimetre? The Palmer penguins data (342 birds with both measurements) gives a line with three unknowns: the mass at a flipper length of 200 mm (`a`), the slope (`b`) and the spread around the line (`s`). Each bird is one observation:
""")
n.code(r"""
import frames (readCsv)
penguins <- readCsv "penguins.csv"
birds := filter (not (isNaN .flipper_length_mm || isNaN .body_mass_g)) penguins

spread : Unit -> <Sample> Num where it > 0
spread () := Sample (uniform 1 2000)

massModel birds :=
  let a = Sample (normal 4000 1000) in
  let b = Sample (normal 0 100) in
  let s = spread () in
  each (observe (normal (a + b * (.flipper_length_mm - 200)) s) .body_mass_g) birds;
  { a = a, b = b, s = s } ?
""")
n.md(r"""
For each of its 4,000 steps (plus a burn-in that is not kept), `mh` changes one of the three numbers and runs the model again, 342 observations each time. For continuous draws it takes small random steps whose size it tunes during the burn-in:
""")
n.code(r"""
fit := mh 4000 (massModel birds)
[expect .a fit, expect .b fit, expect .s fit]
""")
n.md(r"""
About 50 g per millimetre of flipper, with birds scattered about 400 g around the line: what a least-squares fit of the same data gives too, because the priors are wide. The posterior also says how sure the slope is:
""")
n.code(r"""
slopes := resample 4000 fit |> map .b
plot [points .x .y (density 0.5 slopes)] |> xLabel "grams per millimetre" |> yLabel "density"
""")

n.md(r"""
Two more methods suit this model better than `mh`, which changes one number at a time:

* **hmc** (Hamiltonian Monte Carlo) moves all three numbers at once, steered by the slope of the model's log density. That slope comes from differentiating the model itself, the same automatic differentiation the [calculus notebook](calculus.ipynb) uses: the model is ordinary quiri code, so nothing had to be written twice.
* **rmsmc** (resample-move SMC, from monad-bayes) is `smc` whose particles also take Metropolis-Hastings steps after each observation. Plain `smc` does badly here: its particles keep the slopes they drew at the start, and after 342 observations only a few of those survive. The moves keep them spread over the slopes that still fit.

All three should agree on the slope and on how sure it is:
""")
n.code(r"""
slope post := let m = expect .b post in { mean = m, sd = sqrt (expect ((.b - m) ^ 2) post) }
[
  { method = "mh", b = slope fit },
  { method = "hmc", b = slope (hmc 300 (massModel birds)) },
  { method = "rmsmc", b = slope (rmsmc 50 1 (massModel birds)) }
]
""")
n.md(r"""
They agree, within the noise of each method: a slope near 49.7 g/mm, give or take about 1.5. For a straight line with normal scatter there is also a textbook answer: least squares gives a standard error of 1.52 g/mm for the slope.
""")

n.md(r"""
## Step 6: a hidden Markov model

A system is in one of three states, -1, 0 or 1, and mostly stays where it is (with probability 0.8 at each step). You never see the state, only a noisy measurement of it, normal around the state with spread 1. Given 16 measurements, which state was it in, and when?

`step` takes the path so far (latest state first) and one measurement: it draws the next state, observes the measurement, and adds the state to the path. `hmm` folds it over all the measurements. The measurements below are made up for the example:
""")
n.code(r"""
states := [-1, 0, 1]
move s := categorical (map (if it == s then 0.8 else 0.1) states) states

step path y :=
  let s = Sample (match head path with | None -> uniformDraw states | Some prev -> move prev) in
  observe (normal s 1) y;
  append [s] path

hmm ys := reverse (foldl step [] ys) ?

measured := [0.9, 0.8, 0.7, 0, -0.025, 5, 2, 0.1, 0, 0.13, 0.45, 6, 0.2, 0.3, -1, -1]
""")
n.md(r"""
Every state is one of three, so the first six measurements can still be enumerated exactly: 3⁶ = 729 paths. The three most likely:
""")
n.code(r"""
exact := enumerate (hmm (take 6 measured))
sortBy (0 - .p) exact |> take 3
""")
n.md(r"""
For 16 measurements there are 43 million paths. This is where Sequential Monte Carlo shines: an observation arrives at each step, and the particles that explain it badly are dropped right there, instead of being carried to the end. First a check against the exact answer, the chance that the sixth state is 1:
""")
n.code(r"""
lastIs s path := head (reverse path) == Some s
[probability (lastIs 1) exact, probability (lastIs 1) (smc 1000 (hmm (take 6 measured)))]
""")
n.md(r"""
Then all 16 measurements. Each square shows how likely each state is at each time. The path stays in state 1 almost throughout, held there by the jumps to 5 and 6, and moves to -1 for the last two measurements:
""")
n.code(r"""
paths := smc 1000 (hmm measured)
stateAt t s path := head (drop t path) == Some s
rows := flatMap (\t -> map (\s -> { t = t, state = s, p = probability (stateAt t s) paths }) states) (range 0 16)
plot [heat .t .state .p rows] |> xLabel "time" |> yLabel "state"
""")

n.md(r"""
## Step 7: which model explains the data better?

Ten flips give nine heads. Is the coin fair, or of unknown bias? The **evidence** of a model is how likely it made the data, averaged over its random choices. `evidence` estimates its logarithm with Sequential Monte Carlo, the way monad-bayes's `smc` reports the model evidence along with the particles:
""")
n.code(r"""
fair heads := observe (binomial 10 0.5) heads
unknown heads := observe (binomial 10 (chance ())) heads
[evidence 2000 (fair 9), evidence 2000 (unknown 9)]
""")
n.md(r"""
Exactly, the two are log(10/1024) ≈ -4.63 and log(1/11) ≈ -2.40. The difference, about 2.2, means the data are about 9 times more likely under "unknown bias" than under "fair": that ratio is the Bayes factor.

## In short

| you write | it means |
|---|---|
| `Sample (normal 0 1)`, `flip 0.5` | a random choice: a request of the effect `Sample` |
| `observe d x` | weigh this run by how likely `d` makes `x` (multiply its weight by the likelihood) |
| `condition b` | keep only runs where `b` is true (a weight of 1 or 0) |
| `\-> …` or a function `model data` | a model: `<Sample, Factor>` in its type |
| `enumerate m` | exact, for finitely many choices |
| `rejection n m`, `importance n m` | draws from the prior, kept or weighed |
| `mh n m` | Metropolis-Hastings over the run's random choices |
| `smc n m`, `evidence n m` | particles resampled at each observation; the log evidence |
| `rmsmc n k m` | smc with `k` Metropolis-Hastings moves per particle after each resampling |
| `hmc n m` | Hamiltonian Monte Carlo, for models whose draws are all continuous |
| `expect f r`, `probability p r`, `resample n r` | reading a result: an average, a chance, plain samples |

Distributions: `bernoulli`, `binomial`, `categorical`, `uniformDraw`, `poisson`, `uniform`, `normal`, `beta`, `gamma`, `exponential`; `logDensity d x` gives a log density.

What is not here yet: monad-bayes also has particle-marginal Metropolis-Hastings, which runs SMC inside each step of MH. It fits the same design: inference is a handler built from the same pieces.
""")
print(n.write(sys.argv[1]), 'cells')
