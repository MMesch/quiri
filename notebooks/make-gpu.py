"""Write site/content/gpu.ipynb: step functions on the graphics card (WebGPU), from a notebook."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# The graphics card: many small steps at once

Simulations on a grid repeat one step thousands of times: every cell looks at its neighbours and changes a little. A graphics card (GPU) has thousands of small processors made for exactly this: each one takes a cell, and they all work at once.

quiri can run such a step there with no new language to learn. You write the step as ordinary vector arithmetic, and `gpu.run` repeats it:

```
result <- gpu.run 1000 step start
```

The compiler reads the step and, when every part of it is something a GPU can do, turns it into small GPU programs (compute shaders, in WebGPU's language WGSL). The vectors stay in the graphics card's memory for all the steps, and only the result comes back. When the browser has no WebGPU, or the step does something a GPU can't, the same steps run as ordinary JavaScript, with the same result.

What a step may contain, to run on the GPU:

| in the step | example |
|---|---|
| vector arithmetic | `u + 0.2 * v`, `a - b` |
| a function on each element | `vmap (\x -> if x > 1 then 1 else x) u` |
| a function on two vectors, element by element | `vzip (\k v -> k * v) keep u` |
| a sparse matrix times a vector | `mulSparse lap u` |
| numbers that don't change between steps | `dt`, `0.5 * dt` |
| a record of vectors as the state | `{ re = …, im = … }` |

Lists, text and `match` keep a step on the CPU.
""")
n.code(r"""
import gpu
import linalg (*)
import chart (plot, heat, diverging, line, named, titled, xLabel, yLabel, size)
""")
n.md(r"""
## Step 1: which processor is there?

`gpu.processor ()` asks the browser for a graphics card. On a phone or laptop with a recent browser the answer starts with `GPU`; otherwise it says why the CPU is used (everything below still works then, only slower).
""")
n.code(r"""
processor <- gpu.processor ()
processor
""")
n.md(r"""
## Step 2: a grid and its neighbours

A square plate of `side × side` cells, stored as one long vector: cell `i` is at column `i % side`, row `i / side`. The **Laplacian** says how each cell differs from the average of its four neighbours. As a sparse matrix, it has a row per cell: −4 for the cell, 1 for each neighbour inside the plate.
""")
n.code(r"""
%notes off
side := 128
cells := side * side
xOf i := i % side
yOf i := floor (i / side)

-- every vector of the grid has this one's size (matchSize checks it)
like := vec (range 0 cells |> map (\-> 0))

neighbours i := [{ dx = 0 - 1, dy = 0 }, { dx = 1, dy = 0 }, { dx = 0, dy = 0 - 1 }, { dx = 0, dy = 1 }]
  |> filter (xOf i + .dx >= 0 && xOf i + .dx < side && yOf i + .dy >= 0 && yOf i + .dy < side)
  |> map ({ row = i, col = i + .dx + side * .dy, value = 1 })
lap := sparse cells (range 0 cells |> flatMap (\i -> [{ row = i, col = i, value = 0 - 4 }, ..neighbours i]))
""")
n.md(r"""
## Step 3: heat spreading

Start with a hot square in a cold plate. In each step every cell moves a fifth of the way towards its neighbours' average: `u + 0.2 · Laplacian u`. That is the heat equation, one small time step at a time.
""")
n.code(r"""
hotSquare := matchSize like (vec (range 0 cells |> map (\i ->
  if abs (xOf i - 40) < 12 && abs (yOf i - 64) < 12 then 1 else 0)))

heatStep u := u + 0.2 * mulSparse lap u
""")
n.md(r"""
To see a plate, take every second cell in each direction and draw it as coloured tiles:
""")
n.code(r"""
picture title u := plot [ heat .x .y .t (range 0 (side / 2 * side / 2) |> map (\j ->
    let x = 2 * (j % (side / 2)) in let y = 2 * floor (j / (side / 2)) in
    { x = x, y = y, t = nth (vlist u) (x + side * y) })) ]
  |> titled title "" |> size 320 320

picture "Before" hotSquare
""")
n.md(r"""
Now 2000 steps. `<-` waits for them; the cell's output appears when the graphics card is done.
""")
n.code(r"""
warm <- gpu.run 2000 heatStep hotSquare
picture "After 2000 steps" warm
""")
n.md(r"""
The heat spread out and some of it left through the cold edges. The total that's left:
""")
n.code(r"""
{ before = sum (vlist hotSquare), after = sum (vlist warm) }
""")
n.md(r"""
## Step 4: how much faster?

`gpu.benchmark` runs the same steps both ways, and reports the time of each in milliseconds and the largest difference between the two results. The graphics card computes with 32-bit numbers (about 7 significant digits), JavaScript with 64-bit ones (about 16), so the difference is small but not zero.

The speed depends on your device, and on the size of the grid: with few cells, starting the GPU and reading the result back takes longer than the steps themselves. Try `side := 256` in Step 2 (four times as many cells) and run again.
""")
n.code(r"""
timing <- gpu.benchmark 2000 heatStep hotSquare
timing
""")
n.code(r"""
if timing.gpu > 0 then "On the graphics card: " ++ show (round (timing.cpu / timing.gpu * 10) / 10) ++ " times as fast"
else "No graphics card was used: " ++ timing.processor
""")
n.md(r"""
## Step 5: ripples, with a record as the state

Waves need two vectors: the height of the water and how fast it moves. The state is a record of both, and the step changes both:

- the speed changes by the Laplacian of the height (water flows from high to low),
- the height changes by the new speed,
- `damp` takes a little energy out near the edges, so waves don't bounce back.

The step is a definition with an earlier argument already given (`ripple damp`): that works too. Each of its vectors becomes one GPU program, run one after the other in each step.
""")
n.code(r"""
damp := matchSize like (vec (range 0 cells |> map (\i ->
  let e = min (min (xOf i) (side - 1 - xOf i)) (min (yOf i) (side - 1 - yOf i)) in
  if e > 12 then 1 else 0.96 + 0.04 * e / 12)))

ripple keep w :=
  let speed = vzip (\k v -> k * v) keep (w.speed + 0.25 * mulSparse lap w.height) in
  { speed = speed, height = vzip (\k h -> k * h) keep (w.height + speed) }

-- two stones dropped at once
stone cx cy i := exp (0 - ((xOf i - cx) ^ 2 + (yOf i - cy) ^ 2) / 6)
calm := { speed = like, height = matchSize like (vec (range 0 cells |> map (\i -> stone 50 64 i + stone 78 64 i))) }
""")
n.code(r"""
later <- gpu.run 70 (ripple damp) calm
plot [ diverging .x .y .t (range 0 (side / 2 * side / 2) |> map (\j ->
    let x = 2 * (j % (side / 2)) in let y = 2 * floor (j / (side / 2)) in
    { x = x, y = y, t = nth (vlist later.height) (x + side * y) })) ]
  |> titled "Two rings of waves, crossing" "" |> size 320 320
""")
n.md(r"""
Where a crest of one ring meets a crest of the other, the water is twice as high; where a crest meets a trough, it is flat. That is interference, the same as in the [double slit](https://github.com/mmesch/quiri/tree/main/examples/double-slit) app, which runs its wave with `gpu.repeat` (the same thing as a command in an app).

A slice through the middle row, across both stones:
""")
n.code(r"""
plot [ line .x .h (range 0 side |> map (\x -> { x = x, h = nth (vlist later.height) (x + side * 64) })) ]
  |> xLabel "column" |> yLabel "height" |> size 420 220
""")
n.md(r"""
## Step 6: a step that stays on the CPU

A step that works with lists can't go on the graphics card. `gpu.run` still runs it, as ordinary code:
""")
n.code(r"""
counted <- gpu.run 3 (\xs -> map (\x -> x + 1) xs) [1, 2, 3]
counted
""")
n.md(r"""
## In short

| | |
|---|---|
| `x <- gpu.run k step start` | `step` applied `k` times, on the graphics card when it can be |
| `gpu.benchmark k step start` | the same steps both ways: milliseconds each, and the largest difference |
| `gpu.processor ()` | `"GPU: …"` with its name, or `"CPU: …"` with the reason |
| `gpu.repeat k step start done` | in an app: the same, as a command that sends `done result` |

The state is a vector or a record of vectors of one size; the step is vector arithmetic, `vmap`, `vzip` and `mulSparse`. Numbers on the graphics card have about 7 significant digits.
""")
print(n.write(sys.argv[1]), 'cells')
