"""Write site/content/adjoint-nn.ipynb: backpropagation as the adjoint method, residual networks and neural ODEs."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Backpropagation is the adjoint method

The [previous notebook](adjoint.ipynb) found the gradient of a wave simulation in three steps. Run the simulation forward and keep its states. Run a second simulation backwards in time, the **adjoint**, with the misfit's slope as its source. Multiply the two. Training a neural network uses exactly the same three steps, under another name: **backpropagation**.

This notebook shows that they are one method, in code you can check:

1. a neural network is a simulation whose time steps are its layers;
2. backpropagation, written by hand, is its adjoint, and agrees with automatic differentiation to rounding;
3. training it to fit a curve;
4. **residual networks** are time-stepped differential equations, and a **neural ODE** learns a differential equation from data, with the adjoint of the previous notebook doing the learning.

Everything is written with plain lists, so no step is hidden in a library.
""")
n.code(r"""
%notes off
import calculus (gradient)
""")
n.md(r"""
## Step 1: a network is a simulation

A simulation steps a state forward in time: u<sub>k+1</sub> = F(u<sub>k</sub>, m). A feed-forward network steps its **activations** forward through its layers:

h<sub>k+1</sub> = σ(W<sub>k</sub> h<sub>k</sub> + b<sub>k</sub>)

where W<sub>k</sub> is a matrix of weights, b<sub>k</sub> a vector of biases, and σ a squashing function applied to each entry (here tanh; the last layer leaves it out). Side by side:

| simulation | network |
|---|---|
| state u<sub>k</sub> | activations h<sub>k</sub> |
| time step k | layer k |
| parameters m (wave speed in each cell) | weights and biases |
| misfit against the seismograms | loss against the training data |
| adjoint field λ<sub>k</sub> | the "deltas" of backpropagation |
| adjoint source: the residual at the receivers | the slope of the loss at the output |

The differences are small. A network has few "time steps" (three here, hundreds in big ones) but a large state. Each layer has its own parameters, where the rock's wave speed is the same at every time step. And the "data" is a whole set of inputs, each run through separately, with their losses added up.

A matrix is a list of rows. These four helpers are all the linear algebra the notebook needs:
""")
n.code(r"""
times w h := w |> map (\row -> zip row h |> map (.fst * .snd) |> sum)
timesT w g := range 0 (length (first w)) |> map (\j -> zip w g |> map (nth .fst j * .snd) |> sum)
plus a b := zip a b |> map (.fst + .snd)
minus a b := zip a b |> map (.fst - .snd)
scale c a := a |> map (c * it)
{ w = times [[1, 2], [3, 4]] [1, 1], wT = timesT [[1, 2], [3, 4]] [1, 1] }
""")
n.md(r"""
`times w h` is W h; `timesT w g` is W<sup>T</sup> g, the transpose, which the backward pass needs.

## Step 2: a small network

One input, two hidden layers of 16, one output: 321 numbers in all. The optimiser will treat them as one flat list; `unpack` cuts that list into layers, and `flatten` puts layer-shaped gradients back into one list. `run` is the forward simulation. Like the wave simulation, it keeps every intermediate state, because the backward pass will need them:
""")
n.code(r"""
shapes := [{ rows = 16, cols = 1, last = false }, { rows = 16, cols = 16, last = false }, { rows = 1, cols = 16, last = true }]
unpack shs ps := shs |> scanl (\acc sh -> { off = acc.off + acc.size, size = sh.rows * sh.cols + sh.rows, sh = sh }) { off = 0, size = 0, sh = first shs }
  |> drop 1 |> map (\p -> let mine = ps |> drop p.off |> take p.size in
    { w = range 0 p.sh.rows |> map (\i -> mine |> drop (i * p.sh.cols) |> take p.sh.cols), b = mine |> drop (p.sh.rows * p.sh.cols), last = p.sh.last })
flatten grads := grads |> flatMap (\g -> flatMap (\r -> r) g.w ++ g.b)

run layers x := layers |> scanl (\st l ->
    let z = plus (times l.w st.out) l.b in { input = st.out, z = z, out = if l.last then z else map tanh z })
  { input = x, z = x, out = x } |> drop 1
predict layers x := first (last (run layers [x])).out

count := shapes |> map (.rows * .cols + .rows) |> sum
start := range 0 count |> map (\i -> 0.5 * sin (12.9898 * i + 78.233 * i * i))
count
""")
n.md(r"""
The starting weights are spread between −0.5 and 0.5 by a fixed formula, so every run of the notebook starts from the same network. The task: learn the curve y = sin 3x + 0.3x on [−1, 1], from 41 points. The loss is the sum of squared errors, the same form as the seismic misfit:
""")
n.code(r"""
xs := range 0 41 |> map (\i -> i / 20 - 1)
target x := sin (3 * x) + 0.3 * x
loss ps := let layers = unpack shapes ps in xs |> map (\x -> (predict layers x - target x) ^ 2 / 2) |> sum
loss start
""")
n.md(r"""
## Step 3: backpropagation is the adjoint

Apply the adjoint recipe to one layer, h<sub>k+1</sub> = σ(z<sub>k</sub>) with z<sub>k</sub> = W<sub>k</sub> h<sub>k</sub> + b<sub>k</sub>. Let δ<sub>k+1</sub> be how much the loss changes per unit change of h<sub>k+1</sub>, as λ was in the wave equation. Going back through the layer:

- through σ: each entry scales by σ′(z<sub>k</sub>) = 1 − tanh² z<sub>k</sub>, giving g<sub>k</sub> = δ<sub>k+1</sub> ⊙ σ′(z<sub>k</sub>);
- through W<sub>k</sub>: the transpose, δ<sub>k</sub> = W<sub>k</sub><sup>T</sup> g<sub>k</sub>;
- and the parameters: ∂loss/∂W<sub>k</sub> = g<sub>k</sub> h<sub>k</sub><sup>T</sup> (each weight's slope is its row's g times its column's input), and ∂loss/∂b<sub>k</sub> = g<sub>k</sub>.

It starts at the output with δ = prediction − target, the slope of the loss, just as the adjoint wave started at the receiver with the residual. Written out:
""")
n.code(r"""
backward layers steps top :=
  zip layers steps |> reverse |> foldl (\s p ->
    let g = if p.fst.last then s.delta else zip s.delta p.snd.z |> map (.fst * (1 - tanh .snd ^ 2)) in
    { delta = timesT p.fst.w g, grads = [{ w = g |> map (\gi -> p.snd.input |> map (gi * it)), b = g }] ++ s.grads })
  { delta = top, grads = [] }

backprop ps :=
  let layers = unpack shapes ps in
  let one x = let steps = run layers [x] in backward layers steps [first (last steps).out - target x] in
  xs |> map (\x -> flatten (one x).grads) |> foldl plus (range 0 count |> map (\-> 0))
""")
n.md(r"""
`backward` is the adjoint of `run`: the layers in reverse, the transposed matrices, the stored activations. For the whole data set the gradients of the 41 points add up, the way the seismic gradient added up over the four sources.

The check, against quiri's reverse-mode `gradient`:
""")
n.code(r"""
byHand := backprop start
automatic := gradient loss start
{ first3 = take 3 byHand, automatic = take 3 automatic, largestDifference = zip byHand automatic |> map (abs (.fst - .snd)) |> maximum }
""")
n.md(r"""
Equal to rounding. As in the previous notebook, that is not a coincidence but the same computation: reverse-mode automatic differentiation is the adjoint method applied to each arithmetic operation, and backpropagation is the adjoint method applied to each layer. Backpropagation has a history of its own. The method appeared in control theory in the early 1960s, as a way to find the gradient of a rocket's trajectory with respect to its steering (Kelley, Bryson). Linnainmaa described reverse-mode differentiation in 1970, and Werbos applied it to networks in 1974. Rumelhart, Hinton and Williams made it widely known in 1986, and LeCun derived it from a Lagrangian in 1988, the same derivation as the adjoint method.

## Step 4: training

With the gradient, the network can learn. **Adam** is the usual optimiser: it steps against the gradient, smoothing it over recent steps (the first moment m) and scaling each parameter's step by the typical size of its gradient (the second moment v), so that steep and shallow directions both make progress. 1500 steps:
""")
n.code(r"""
adam grad lossOf s it :=
  let g = grad s.p in
  let m = zip s.m g |> map (0.9 * .fst + 0.1 * .snd) in
  let v = zip s.v g |> map (0.999 * .fst + 0.001 * .snd ^ 2) in
  let c1 = 1 - 0.9 ^ (it + 1) in
  let c2 = 1 - 0.999 ^ (it + 1) in
  { p = zip s.p (zip m v) |> map (\q -> q.fst - 0.01 * (q.snd.fst / c1) / (sqrt (q.snd.snd / c2) + 0.00000001)),
    m = m, v = v, history = if it % 25 == 0 then s.history ++ [{ step = it, loss = lossOf s.p }] else s.history }
fresh ps := { p = ps, m = scale 0 ps, v = scale 0 ps, history = [] }

trained := range 0 1500 |> foldl (adam backprop loss) (fresh start)
plot [line .step .loss trained.history] |> logY |> titled "Training loss" "" |> xLabel "Adam step" |> yLabel "loss"
""")
n.code(r"""
fine := range 0 201 |> map (\i -> i / 100 - 1)
learnedNet := unpack shapes trained.p
plot [ named "training points" (points .x .y (xs |> map ({ x = it, y = target it }))),
       named "network" (line .x .y (fine |> map ({ x = it, y = predict learnedNet it }))) ]
  |> titled "What the network learned" "y = sin 3x + 0.3x, from 41 points" |> xLabel "x" |> yLabel "y"
""")
n.md(r"""
## Step 5: residual networks are time steps

Deep networks train better when each layer *adds* to its input instead of replacing it:

h<sub>k+1</sub> = h<sub>k</sub> + f(h<sub>k</sub>, θ<sub>k</sub>)

These are **residual networks** (He et al., 2015), the design behind most deep networks since. Put a step size Δt in front of f and this is Euler's method for the differential equation

dh/dt = f(h, θ)

the same scheme as the tea in the previous notebook. A **neural ODE** (Chen et al., 2018) takes the idea literally: a small network f *is* the right-hand side of a differential equation, the same at every step, and training fits the differential equation to data. Backpropagation through the steps is then the adjoint method of the previous notebook, in its original setting.

The data: a damped oscillator (a pendulum with friction), its position x and velocity v, observed every 0.1 s for 10 s. The network f has 2 inputs, 16 hidden units and 2 outputs, and does not know it is looking at an oscillator:
""")
n.code(r"""
dt := 0.1
truth t := [exp (0 - 0.1 * t) * cos t, exp (0 - 0.1 * t) * (0 - sin t - 0.1 * cos t)]
observed := range 0 101 |> map (\k -> truth (k * dt))
odeShapes := [{ rows = 16, cols = 2, last = false }, { rows = 2, cols = 16, last = true }]
f layers h := (last (run layers h)).out
trajectory layers n h0 := range 0 n |> scanl (\h _ -> plus h (scale dt (f layers h))) h0
odeLoss ps := zip (trajectory (unpack odeShapes ps) 100 (first observed)) observed |> map (\p -> minus p.fst p.snd |> map (it ^ 2 / 2) |> sum) |> sum
odeStart := range 0 82 |> map (\i -> 0.3 * sin (12.9898 * i + 78.233 * i * i))
odeLoss odeStart
""")
n.md(r"""
The adjoint of h<sub>k+1</sub> = h<sub>k</sub> + Δt f(h<sub>k</sub>), by the recipe:

λ<sub>k</sub> = λ<sub>k+1</sub> + (∂f/∂h)<sup>T</sup> (Δt λ<sub>k+1</sub>) + (h<sub>k</sub> − d<sub>k</sub>)

and the middle term, the transpose of the network's slope applied to a vector, is exactly what `backward` computes: it is backpropagation through f, starting from Δt λ<sub>k+1</sub>. It also returns f's parameter gradients for that step. The parameters are the same at every step, so their gradients add up over time, as the rock's did:
""")
n.code(r"""
odeGradient ps :=
  let layers = unpack odeShapes ps in
  let hs = trajectory layers 100 (first observed) in
  let start = { lam = minus (last hs) (last observed), grad = ps |> map (\-> 0) } in
  let back = range 0 100 |> reverse |> foldl (\s k ->
    let h = nth hs k in
    let b = backward layers (run layers h) (scale dt s.lam) in
    { lam = plus (plus s.lam b.delta) (minus h (nth observed k)), grad = plus s.grad (flatten b.grads) }) start in
  back.grad

{ largestDifference = zip (odeGradient odeStart) (gradient odeLoss odeStart) |> map (abs (.fst - .snd)) |> maximum }
""")
n.md(r"""
Backpropagation inside the adjoint, and again equal to automatic differentiation. Now training, with the same Adam:
""")
n.code(r"""
learned := range 0 600 |> foldl (adam odeGradient odeLoss) (fresh odeStart)
plot [line .step .loss learned.history] |> logY |> titled "Neural ODE training loss" "" |> xLabel "Adam step" |> yLabel "loss"
""")
n.md(r"""
The network learned the *law* of motion, not just the 100 points: run the learned equation twice as long as the data, into time it never saw, and compare it with the real oscillator:
""")
n.code(r"""
odeNet := unpack odeShapes learned.p
longRun := trajectory odeNet 200 (first observed)
phase hs := hs |> map (\h -> { x = first h, v = nth h 1 })
plot [ named "real oscillator, 0–20 s" (path .x .v (phase (range 0 201 |> map (\k -> truth (k * dt))))),
       named "learned equation, 0–20 s" (path .x .v (phase longRun)),
       named "training data, 0–10 s" (points .x .v (phase observed)) ]
  |> titled "Position against velocity" "the learned equation continues the spiral past the data" |> xLabel "position x" |> yLabel "velocity v"
""")
n.md(r"""
The inner turns of the spiral, from 10 to 20 s, were never in the data. The learned equation follows them because it learned a right-hand side f(h) that behaves like the true one (for the velocity, −1.01x − 0.2v) in the region the data covered. Far outside that region it knows nothing: a network is only trustworthy where it has seen data.

## What each side learned from the other

The two fields met late, and each had solved problems the other still had.

- **Memory.** The backward pass needs every forward state. Seismologists and weather forecasters, whose simulations do not fit in memory, developed **checkpointing**: keep a few states and recompute the rest during the backward pass. Deep learning adopted it as *gradient checkpointing*. Neural ODEs go further: they solve the forward equation backwards alongside the adjoint, so memory no longer grows with the number of steps.
- **Discretise, then differentiate, or the reverse?** Here, as in the previous notebook, we took the adjoint of the *discrete* steps, so the gradient is exact for the code that runs. The classical adjoint method often differentiates the differential equation first and discretises the adjoint equation separately. That is simpler to derive, but gives a gradient that only approximately matches the simulation. The neural ODE paper used the continuous form; later work (ANODE, 2019) found that its gradients can be inaccurate, and that the discrete form is more reliable.
- **Automatic differentiation.** Deep learning made reverse-mode differentiation routine: frameworks apply it to any program. Simulation codes now use the same tools to get adjoints without deriving them by hand (*differentiable physics*). The first notebook's check showed why this works: the hand-written and the automatic adjoint are the same computation.
- **Mixing them.** Once a simulation and a network both have adjoints, they can be chained: a network that suggests Earth models, scored by a wave simulation, all trained by one backward pass through both. Physics-informed networks, learned closures in climate models and learned regularisers in tomography are built this way.

In one line: a gradient of one number with respect to many inputs is computed backwards, through the transpose of each step. The steps can be time steps, layers, or single arithmetic operations.
""")
print(n.write(sys.argv[1]), 'cells')
