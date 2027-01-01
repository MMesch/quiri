"""Write site/content/cebra.ipynb: CEBRA embeddings of simulated place cells, trained in the notebook."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# CEBRA: the shape of neural activity

A recording of 40 neurons is a point in a 40-dimensional space that moves as the animal behaves. Most of those dimensions are noise. The activity that matters often lies on a simple shape: a line for a position on a track, a ring for a direction the head points to. **CEBRA** (Schneider, Lee and Mathis, *Nature* 2023, from Mackenzie Mathis's lab at EPFL) finds such shapes. It trains a small network to map each moment of a recording to a point on a sphere, so that moments that belong together end up close and the others far apart.

"Belong together" is the choice you make:

- **CEBRA-Time** uses no labels: moments close in time belong together. The shape comes from the neurons alone.
- **CEBRA-Behavior** uses what the animal did: moments with similar behaviour belong together. You then test whether the neurons carry that behaviour.

quiri's `cebra` module trains both, in the notebook, with the same network, loss and sampling as the reference implementation. With WebGPU or WebGL the training runs on the graphics card (TensorFlow.js); otherwise, as on this page's build machine, in plain JavaScript. The backward pass is written out in the module, the adjoint method of the [adjoint notebooks](adjoint-nn.ipynb).
""")
n.code(r"""
%notes off
import cebra
import linalg (*)
""")
n.md(r"""
## Step 1: a rat on a track

The data here is simulated, so we know the answer. A rat runs back and forth along a 1.6 m track, one lap every 200 time steps (a time step is a short bin, 25 ms in a real recording). Its hippocampus has **place cells**: each fires when the rat is at one place on the track. As in real rats, each also prefers one running direction: 20 cells fire on the way out, 20 on the way back. Each time step, each cell fires a random number of spikes (Poisson) around its current rate.

A random number here comes from a fixed formula of the time step and the cell, so the notebook gives the same data every time:
""")
n.code(r"""
steps := 2400
lap := 200
position t := let x = t % lap in if x < lap / 2 then 1.6 * x / (lap / 2) else 1.6 * (2 - x / (lap / 2))
outward t := t % lap < lap / 2
uniform t j := let v = sin (12.9898 * t + 78.233 * j) * 43758.5453 in v - floor v
poissonFrom lam u k p s := if u <= s || k > 30 then k else poissonFrom lam u (k + 1) (p * lam / (k + 1)) (s + p * lam / (k + 1))
poisson lam u := poissonFrom lam u 0 (exp (0 - lam)) (exp (0 - lam))

cells := range 0 40 |> map (\j -> { centre = 0.08 * (j % 20) + 0.02, out = j < 20 })
rate cell t := 0.02 + (if cell.out == outward t then 1.5 * exp (0 - (position t - cell.centre) ^ 2 / (2 * 0.08 ^ 2)) else 0)
recording := range 0 steps |> map (\t -> zip (range 0 40) cells |> map (\p -> poisson (rate p.snd t) (uniform t p.fst)))
behaviour := range 0 steps |> map (\t -> [position t, if outward t then 1 else 0])

spikes := range 0 400 |> flatMap (\t -> zip (range 0 40) (nth recording t) |> map ({ t = t, neuron = .fst, count = .snd }))
plot [heat .t .neuron .count spikes] |> titled "Spike counts, the first two laps" "cells 0–19 fire on the way out, 20–39 on the way back" |> xLabel "time step" |> yLabel "cell" |> zLabel "spikes"
""")
n.md(r"""
Sorted by their place on the track, the cells make diagonal stripes: the rat's position, read from the brain. A real recording is not sorted, and its cells are not this tidy. The question is whether a method finds the structure without being told how to sort.

The first three quarters of the recording train each method; the last quarter tests it:
""")
n.code(r"""
split := 1800
training := take split recording
testTimes := range split steps |> filter (it % 3 == 0)
bin t := let p = position t in if p < 0.4 then "0.0–0.4 m" else if p < 0.8 then "0.4–0.8 m" else if p < 1.2 then "0.8–1.2 m" else "1.2–1.6 m"
picture title pts := plot [pointsBy .a .b .place (range 0 steps |> filter (it % 4 == 0) |> map (\t -> { a = nth (nth pts t) 0, b = nth (nth pts t) 1, place = bin t }))]
  |> titled title "each dot one moment, coloured by where the rat was" |> xLabel "dimension 1" |> yLabel "dimension 2"
""")
n.md(r"""
## Step 2: the classic way, principal components

**Principal component analysis** (PCA) keeps the directions in which the activity varies most: the eigenvectors of the 40 × 40 covariance matrix with the largest eigenvalues. It is linear, fast, and needs no training:
""")
n.code(r"""
meanRate := range 0 40 |> map (\j -> (training |> map (nth it j) |> sum) / split)
centred := recording |> map (\row -> zip row meanRate |> map (.fst - .snd))
ids := vec (range 0 40)
covariance := tabulate ids ids (\a b -> (take split centred |> map (\row -> nth row a * nth row b) |> sum) / split)
top3 := eigen covariance |> reverse |> take 3 |> map (\e -> vlist e.vector)
pca := centred |> map (\row -> top3 |> map (\v -> zip row v |> map (.fst * .snd) |> sum))
picture "PCA: the first two components" pca
""")
n.md(r"""
The positions are all there, but folded over each other: the two running directions use different cells, and a straight projection cannot untangle them.

## Step 3: CEBRA-Time, without labels

The network sees a window of 10 time steps around each moment. Training shows it a batch of moments, each with a **positive**, the moment 10 steps later, and **negatives**, moments drawn at random. It learns to put each moment next to its positive and away from the negatives. 300 rounds of 128:
""")
n.code(r"""
settings := { cebra.defaults with steps = 300, batch = 128, units = 16 }
timeModel <- cebra.train settings training
timeModel
""")
n.code(r"""
timePoints <- cebra.embed timeModel recording
picture "CEBRA-Time: no labels" timePoints
""")
n.md(r"""
Without being told anything about the rat, the network laid the moments out by position. Each place gets its own stretch, because moments 10 steps apart are at nearby places. The printed model says which engine trained it and how long it took.

## Step 4: CEBRA-Behavior, with position and direction

Now the positive of a moment is a moment with similar behaviour, anywhere in the recording: the same place, the same direction. The behaviour for each moment is its position and whether the rat runs out (1) or back (0):
""")
n.code(r"""
behaviourModel <- cebra.trainWith settings training (take split behaviour)
behaviourPoints <- cebra.embed behaviourModel recording
picture "CEBRA-Behavior: position and direction" behaviourPoints
""")
n.md(r"""
The track appears as a smooth line through the colours, with the two directions apart. This is the picture in the CEBRA paper's figure of a rat's hippocampus, here from a simulation.

## Step 5: does the shape carry the position?

A picture can flatter. A number: for each moment of the **test quarter**, which no model saw, find the 5 training moments nearest in the embedding and average their positions (k-nearest-neighbour decoding). The mean error, in metres:
""")
n.code(r"""
decode pts t := range 0 split |> sortBy (\j -> zip (nth pts t) (nth pts j) |> map ((.fst - .snd) ^ 2) |> sum) |> take 5 |> map position |> sum |> (\s -> s / 5)
error pts := (testTimes |> map (\t -> abs (decode pts t - position t)) |> sum) / length testTimes
{ pca = error pca, cebraTime = error timePoints, cebraBehavior = error behaviourPoints, guessingTheMiddle = (testTimes |> map (\t -> abs (0.8 - position t)) |> sum) / length testTimes }
""")
n.md(r"""
Both CEBRA embeddings give the position back to within a few centimetres on a 1.6 m track; PCA is several times worse, because it folds the two directions together. CEBRA-Time does as well as CEBRA-Behavior, here even a little better, without any labels: the position was there in the neurons, for a method that can find a curved shape. (In this simulation position and time are tied together by the regular laps, which helps CEBRA-Time; real runs are less regular.)

Be careful with CEBRA-Behavior on real data: a network trained with a label finds *some* structure that follows the label even in noise. The CEBRA paper therefore checks embeddings against shuffled labels, and tests decoding on data left out of training, as here.

## How it learns

Each round computes the **InfoNCE** loss: for each moment, how much more similar it is to its positive than to the negatives, with similarity the dot product of the two points on the sphere:

loss = mean over moments of ( −⟨f(x), f(x⁺)⟩ / τ + log Σ<sub>j</sub> exp(⟨f(x), f(x⁻<sub>j</sub>)⟩ / τ) )

where τ, the temperature, sets how sharply near and far are told apart. With all points in the same place, the loss is the logarithm of the number of negatives, log 128 ≈ 4.85; it falls as the network separates them:
""")
n.code(r"""
plot [named "CEBRA-Time" (line .step .loss (cebra.losses timeModel)), named "CEBRA-Behavior" (line .step .loss (cebra.losses behaviourModel)),
      named "all points together (log 128)" (line .step .loss [{ step = 0, loss = log 128 }, { step = 299, loss = log 128 }])]
  |> titled "InfoNCE loss during training" "" |> xLabel "round" |> yLabel "loss"
""")
n.md(r"""
The gradient of this loss with respect to the network's roughly 5000 weights comes from one backward pass through the network per moment, backpropagation, which is the adjoint method of the [adjoint notebooks](adjoint.ipynb).

## Using it on your own recordings

| | |
|---|---|
| `cebra.train settings recording` | CEBRA-Time: rows are time steps, columns neurons (spike counts, or calcium signals) |
| `cebra.trainWith settings recording behaviour` | CEBRA-Behavior: one row of numbers per time step beside the recording (a position, a speed, a direction as 0 or 1) |
| `cebra.embed model recording` | one point per time step, of the recording it was trained on or a new one with the same neurons |
| `cebra.losses model` | the loss during training |
| `cebra.defaults` | 3 dimensions, 1000 rounds of 256, positives 10 steps apart, temperature 1, 32 units, learning rate 0.003 |

Change a setting with the record update of the [intro](intro.ipynb): `{ cebra.defaults with dims = 8, steps = 3000 }`. A recording from a file: `rows <- readCsv "neurons.csv"`, then a list of rows of numbers.

What the module does not do yet, compared with the Python package: the other model shapes (longer windows, models without time context), discrete labels, several sessions or animals in one embedding, and saving a trained model.
""")
print(n.write(sys.argv[1]), 'cells')
