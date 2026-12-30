"""Write site/content/calculus.ipynb: exact derivatives, lazy sequences, fits, and how a result was computed."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Calculus: exact derivatives of any function

qurio can take the derivative of any function you write: a formula, a function that calls other functions, one with `if`s and `match`es, a whole statistical model. The answer is exact, not an estimate from nearby values. This is **automatic differentiation**, a technique from functional programming: because qurio code is pure, running a function on a number that also carries "how fast it changes" gives the derivative along with the value.

This notebook uses it for physics with units, root finding, sums that run until they stop changing, and fitting a line to data. At the end, `%why` shows how a result was computed, step by step.
""")
n.code(r"""
import calculus (derivative, gradient, minimize)
import lazy (iterate, mapSeq, scanSeq, settle)
import units (meter, second)
import frames (readCsv)
import stats (mean)
""")
n.md(r"""
## Step 1: exact, not estimated

The usual way to get a derivative numerically is to nudge the input a little and see how the output moves. That gives an approximation, with an error that depends on the size of the nudge. `derivative` gives the exact slope. The cube's slope at 2 is 12; here is how far each answer is from it:
""")
n.code(r"""
cube x := x ^ 3
nudge := 0.00000001
[derivative cube 2 - 12, (cube (2 + nudge) - cube 2) / nudge - 12]
""")
n.md(r"""
## Step 2: derivatives keep their units

A stone falls from 100 m. Its height is in metres, time in seconds. The derivative of height with respect to time is a speed, in metres per second, and the type says so, because `derivative` has the type `(Num<u> -> Num<v>) -> Num<u> -> Num<v/u>`. Taking the derivative twice gives an acceleration:
""")
n.code(r"""
g := 9.81 * meter / second ^ 2
height t := 100 * meter - g * t ^ 2 / 2

speed t := derivative height t ?
acceleration t := derivative (derivative height) t ?
{ speed = speed (2 * second), acceleration = acceleration (2 * second) }
""")
n.md(r"""
After 2 s its speed is -19.62 m/s (negative: it is falling) and its acceleration -9.81 m/s², as it should be. Values are kept in SI units, so these numbers are metres and seconds.

## How it works: numbers that carry their own slope

**Forward mode.** Take a number and attach a second part that says how fast it changes: write it `v + dε`, where `ε` is a quantity so small that `ε² = 0`. Feed `2 + 1ε` to the cube:

(2 + ε)³ = 8 + 12ε + 6ε² + ε³ = 8 + 12ε

The `ε` part, 12, is the derivative at 2, and nothing was approximated: the terms that vanished were exactly zero. Every rule of differentiation falls out of the same arithmetic. Adding adds the slopes; multiplying gives the product rule, (a + bε)(c + dε) = ac + (ad + bc)ε; and a function such as `sin` follows the chain rule, sin(a + bε) = sin a + (cos a)·bε.

These "dual numbers" are easy to write in qurio as records, which shows there is no magic:
""")
n.code(r"""
dual v d := { v = v, d = d }
times x y := dual (x.v * y.v) (x.v * y.d + x.d * y.v)
dualCube x := times x (times x x)
dualCube (dual 2 1)
""")
n.md(r"""
qurio does this inside every arithmetic operation of every function, so you never write it. Each `+`, `*` or `sqrt` checks whether its inputs are plain numbers (then it does the usual arithmetic, at full speed) or numbers with a slope (then it follows the rules above). `derivative f x` runs `f` on `x + 1ε` and reads off the `ε` part. A derivative of a derivative attaches a second, separate `ε`, so the two never get mixed up.

**Reverse mode.** Forward mode follows one input at a time: for a function of many numbers, it needs one run per number. Reverse mode gets all the slopes from one run. While the function runs, each operation is written on a list, a "tape", with its local slopes. Then a single pass backwards over the tape applies the chain rule from the result towards the inputs. For `a * b + sin a` at a = 2, b = 3:

| on the tape | local slopes | going back: how much the result moves per unit of it |
|---|---|---|
| `t1 = a * b = 6` | ∂t1/∂a = b = 3, ∂t1/∂b = a = 2 | 1 |
| `t2 = sin a = 0.909` | ∂t2/∂a = cos 2 = −0.416 | 1 |
| `y = t1 + t2` | 1 and 1 | 1 |

So ∂y/∂a = 1·3 + 1·(−0.416) = 2.584 and ∂y/∂b = 1·2 = 2, both from one pass:
""")
n.code(r"""
gradient (match it with | [a, b] -> a * b + sin a | _ -> 0) [2, 3]
""")
n.md(r"""
qurio uses each where it is cheap: `derivative` (one input) uses forward mode; `gradient`, `minimize` and the `hmc` method of the bayes notebook (many inputs, one result) use reverse mode; a gradient inside a derivative goes forward, with all its slopes carried at once.

## Step 3: Newton's method, run until it settles

Newton's method finds where a function is zero: from a guess `x`, it jumps to where the tangent line crosses zero, `x - f x / derivative f x`, and repeats. How many times? Until the answer stops changing.

`iterate` makes the endless sequence of guesses, a **lazy sequence**: it is computed only as far as something asks. `settle` asks until two guesses in a row differ by less than a tolerance. Neither needs a made-up step limit:
""")
n.code(r"""
newton f x0 := iterate (it - f it / derivative f it) x0 |> settle 0.000000000001

newton (it ^ 2 - 2) 1
""")
n.md(r"""
That is √2. The note is honest: nothing proves the tangent is never flat, so the division is checked as it runs.

The same few lines solve Kepler's equation, which gives a planet's position along its orbit at a given time. For an orbit of eccentricity `e`, the "eccentric anomaly" `E` satisfies `E - e sin E = M`, where `M` grows evenly with time. For Earth's orbit (e = 0.0167), one radian after perihelion:
""")
n.code(r"""
kepler e m := newton (it - e * sin it - m) m
kepler 0.0167 1.0
""")
n.md(r"""
## Step 4: a sum that stops when it has converged

The number e is the sum 1 + 1 + 1/2 + 1/6 + 1/24 + …, each term the previous one divided by the next whole number. As a lazy sequence: the terms, their running sums (`scanSeq`), and the first sum that no longer changes:
""")
n.code(r"""
terms := iterate ({ k = .k + 1, term = .term / (.k + 1) }) { k = 0, term = 1 }
terms |> mapSeq .term |> scanSeq (+) 0 |> settle 0.000000000000001
""")

n.md(r"""
## Step 5: fitting a line by following the gradient

How does a penguin's mass depend on its flipper length? A straight line through the data, mass = `a` + `b` × (flipper − 200 mm), fits best where the average squared distance of the birds from the line is smallest. That average is the `loss` of a line `[a, b]`:
""")
n.code(r"""
penguins <- readCsv "penguins.csv"
birds := filter (not (isNaN .flipper_length_mm || isNaN .body_mass_g)) penguins

loss line := match line with
  | [a, b] -> mean (map ((.body_mass_g - (a + b * (.flipper_length_mm - 200))) ^ 2) birds)
  | _ -> 0
""")
n.md(r"""
`minimize` walks downhill from a starting line, using the exact gradient of the loss to choose each step (the BFGS method, which also learns the curvature as it goes). The gradient comes from **reverse mode**: one run of `loss` records each operation, and one pass back over that record gives the slope in every direction at once, however many numbers the line has:
""")
n.code(r"""
best := minimize loss [4000, 0]
best
""")
n.md(r"""
About 4156 g at 200 mm, and 49.7 g more for each millimetre of flipper: the least-squares line, which the probabilistic notebook ([bayes.ipynb](bayes.ipynb)) also finds as the centre of its posterior. At the minimum the gradient is zero, up to rounding:
""")
n.code(r"""
gradient loss best
""")

n.md(r"""
## Step 6: how was that computed?

Every value in a notebook was computed from code and other values. Because qurio code is pure, that is the whole story: there is no hidden state that could have changed it. `%why` prints the story of a value, down to the data that was read in. Tapping a name shows its first step.
""")
n.code(r"""
%why best
""")
n.md(r"""
Purity has one more consequence you may have noticed when running a cell again: a definition whose code and inputs have not changed keeps its value instead of computing it again. When that saves noticeable time, the cell says so.

## In short

| you write | you get |
|---|---|
| `derivative f x` | the exact slope of `f` at `x`, in the right units: `Num<v/u>` for `f : Num<u> -> Num<v>` |
| `derivative (derivative f) x` | the second derivative |
| `gradient f [x, y]`, `minimize f [x0, y0]` | all partial derivatives at once; the lowest point near a start |
| `iterate f x`, `naturals`, `unfold` | lazy sequences, computed only as far as needed |
| `mapSeq`, `filterSeq`, `scanSeq`, `zipSeq` | sequences from sequences |
| `prefix n s`, `takeWhile p s`, `firstWhere p s`, `settle tol s` | plain values from a sequence |
| `%why name` | how a value was computed, step by step |
""")
print(n.write(sys.argv[1]), 'cells')
