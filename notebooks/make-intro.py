"""Write site/content/intro.ipynb: a tour of the quiri language."""
import json, sys

cells = []
def md(s): cells.append(("markdown", s.strip("\n")))
def code(s, tags=()): cells.append(("code", s.strip("\n"), list(tags)))
def md(s): cells.append(("markdown", s.strip("\n"), []))

md("""
# A tour of quiri

quiri is a small ML-style language: strongly typed, purely functional, with **row-typed records** and **effects**. Its compiler is about 50 KB (gzipped), runs in this page and turns each cell into JavaScript in a few milliseconds.

Tap **Run** on each cell, from top to bottom (with a keyboard, Shift+Enter). Tap the code to change it, then Run again.

After a cell runs, each definition's value is shown faintly at the end of its line (tap it to see all of it). To follow a cell line by line, use the debugger: on a phone, **Step through** beside a cell's run button; on a computer, JupyterLab's debugger (the bug in the toolbar). It goes into functions too, also into one defined in another cell.

quiri works out the type of everything you define, so you rarely write one. In this tour each definition shows its type underneath: the first line of the first cell, `%types on`, asks for that. Other notebooks hide types to keep the page quiet. There, end a definition with `?` to see its type (`xs := [1, 2, 3] ?`), or tap a name. With `??` it shows the value too.
""")

md("""
## Values

A cell holds items. Each item starts at the left edge; indented lines continue it. `:=` defines a name. A bare expression shows its value.
""")
code("""
g := 9.81
greeting := "hello, " ++ "world"
primes := [2, 3, 5, 7, 11]
g * 2
""")
md("""
Square brackets right after a name pick out part of it: `primes[0]` is the first element (positions count from 0), `primes[1..3]` the elements from position 1 up to but not including 3, `primes[2..]` from 2 to the end. A position outside the list is an error, found by the compiler when it can be. With a space, brackets are a list again: `sum [1, 2]` adds a list. A comparison can be chained, as in maths: `0 < x <= 1`.
""")
code("""
{ first = primes[0], last = primes[4], middle = sum primes[1..3], gBetween0And10 = 0 < g <= 10 }
""")

md("""
## Functions

Parameters come after the name. A call is written with spaces: `square 4`, not `square(4)`. Parentheses only group.
""")
code("""
square x := x * x
hyp a b := sqrt (square a + square b)
hyp 3 4
""")
md("""
A longer definition gets a block: its own names on indented lines, written like the notebook's, and the result on the last line. Those names are local, seen only inside: how far something falls in `t` seconds.
""")
code("""
fallen t :=
  g := 9.81
  half := g / 2
  half * t ^ 2
fallen 3
""")
md("""
`|>` passes a value into the next function, so a computation reads top to bottom. `(it ^ 2 > 20)` is a short function: `it` is the value it is given. Written out, it is `\\n -> n ^ 2 > 20`, an anonymous function with a named parameter.
""")
code("""
range 1 11
  |> filter (it ^ 2 > 20)
  |> map square
  |> sum
""")
md("""
Types are inferred, but you can state one on its own line first. The checker then holds the definition to it.
""")
code("""
fall : Num -> Num
fall t := g * t ^ 2 / 2
map fall [0, 1, 2, 3]
""")
md("""
A function of two arguments can also go between them, in backticks: ``a `max` b`` is `max a b`.
""")
code("""
[7 `max` 3, 7 `min` 3, 2 `hyp` 3]
""")

md("""
## Records

Records have named fields. A function that reads fields asks only for those fields: the `| r` in its type means "and any other fields". So `speed` works on any record with a `vel`.

The velocity is a vector: `vec [3, 4]` has the type `Vec 2 Num`, two numbers. `norm` is its length, so the speed is `norm p.vel`, and its square is `norm p.vel ^ 2`. Vectors add and subtract with `+` and `-`, and a number scales them with `*`.
""")
code("""
speed p := norm p.vel
ball := { name = "ball", mass = 0.45, vel = vec [3, 4] }
speed ball
""")
md("""
`{ r with … }` makes a new record from `r`, and each field says what happens to it: `f = …` changes a field that must be there, `+f = …` adds one that must not be, and `-f` removes one. The types follow along.
""")
code("""
moving := { ball with +speed = speed ball }
stopped := { moving with vel = vec [0, 0], speed = 0 }
{ stopped with name = "resting ball", -mass, -speed }
""")
md("""
Saying which is meant catches typos: changing a field that does not exist is an error, with a suggestion, rather than a silent new field. `{ mass, vel }` is short for `{ mass = mass, vel = vel }`, in patterns too. The momentum is a vector as well, the velocity scaled by the mass. On its own, `mass * vel` could multiply two numbers, so the signature says that `vel` is a vector (of any size `n`):
""")
code("""
momentum : { mass : Num, vel : Vec n Num | r } -> Vec n Num
momentum { mass, vel } := mass * vel
[momentum moving, momentum stopped]
""")

md("""
## Variants and matching

`type` declares the forms a value can take; `match` takes them apart. The checker knows every form, and `Opt` (`None` or `Some x`) stands in for null.
""")
code("""
type Shape = Circle Num | Rect Num Num | Square Num

area s := match s with
  | Circle r -> 3.14159 * r ^ 2
  | Rect w h -> w * h
  | Square a -> a ^ 2

shapes := [Circle 1, Rect 2 3, Square 2]
map area shapes
""")
code("""
firstBig := find (area it > 5) shapes
withDefault (Square 0) firstBig
""")

md("""
## Lists of records are tables

A list of flat records is shown as a table. `groupBy`, `sortBy`, `map` and `filter` do the rest.
""")
code("""
planets := [
  { name = "Mercury", au = 0.39, moons = 0 },
  { name = "Venus", au = 0.72, moons = 0 },
  { name = "Earth", au = 1, moons = 1 },
  { name = "Mars", au = 1.52, moons = 2 },
  { name = "Jupiter", au = 5.2, moons = 95 } ]
planets
  |> map { it with +years = fmt 2 (pow .au 1.5) }
  |> sortBy (0 - .moons)
""")
md("""
`years` uses Kepler's third law: a year lasts *a*<sup>3/2</sup> Earth years for a distance of *a* AU.

`.moons` means "the row's moons". On its own, as in `map .name`, `.moons` is the function `\\p -> p.moons`. Parentheses passed where a function is expected make the whole group a function of the row: `(0 - .moons)` is `\\p -> 0 - p.moons`. Every `.field` inside belongs to that row, however deeply nested, and `it` is the row itself, which is how the `map` above adds a field to it. So these two lines mean the same:
""")
code("""
planets |> filter (.moons > 0 && .au < 2) |> map .name
planets |> filter (.moons > 0 && .au < 2) |> map .name
""")
md("""
A field of the whole table is its **column**: `planets.moons` is the list of every planet's moons, a `List Num` (the same as `map .moons planets`). Column by column, a summary reads like the question:
""")
code("""
{ moons = sum planets.moons, farthest = maximum planets.au }
""")
md("""
To look inside a pipeline, tap a `|>`: the bubble shows what flows into it. To keep a look in the code, put `?` after a step to see its type there, or `??` to see the value that passes, as it runs. Nothing else changes, so the marks can stay while you work and go when you are done:
""")
code("""
planets |> filter (.moons > 0) ? |> map .name ?? |> length
""")
md("""
**Numbers in the text.** These planets have {{ sum planets.moons }} moons between them, and the farthest is {{ withDefault "" (head (sortBy (0 - .au) planets).name) }}. Those words are not typed in: a markdown cell can hold `{{ expression }}`, and the notebook shows its value there, again whenever the cells it uses run. (Only values: an expression with effects is refused.) Hover over a value to see the expression.
""")
md("""
The long form is still needed when a function works with two rows at once, a row of one table inside a function over another: then the rows need names, `\\p ->` and `\\q ->`.
""")
md("""
## Modules

Everything so far is in the **core**, which is always there: numbers and the everyday functions on them (`sqrt`, `exp`, `log`, `sin`, `cos`, `pi`, …), lists, text, records, `Opt`, printing. The rest of the library lives in **modules**, and a notebook says which ones it uses, so a reader can tell where each name comes from:

| module | for |
|---|---|
| `maths` | beyond the everyday functions: `gamma`, `erf`, `factorial`, `choose`, `log1p`, `hypot`, `clamp`, `mod`, `tau` … |
| `stats` | `mean`, `median`, `sd`, `quantile`, `correlation` … |
| `frames` | tables from files: `readCsv`, `readColumns`, `rows`, `columns`, Apache Arrow |
| `chart` | `plot` and its layers, titles, axes |
| `units` | units of measure and physical constants |
| `linalg` | vectors and matrices with their sizes in their types |
| `optics` | lenses and traversals for nested data |
| `tables` | lists of records as data frames: `summarise`, `tally`, `innerJoin`, `describe` |

`import stats` makes the module available as `stats`, so its functions are written `stats.mean`; `import stats (mean, sd)` also brings those two names in as they are, and `import chart (*)` brings in all of a module's names. A name that is in a module but not imported gets an error that says which import it needs.

An import says nothing when it runs. End it with `?`, as with any definition, to see what it brings in and the types:
""")
code("""
import stats ?
import chart (*)
""")
code("""
stats.median planets.moons
""")
md("""
`maths` also offers the core's everyday functions under its name, so `maths.( gamma 0.5 ^ 2 + sqrt 2 )` reads as one formula from one place: inside `maths.( … )` every name of the module is at hand without its prefix.
""")
code("""
import maths
maths.( gamma 0.5 ^ 2 + sqrt 2 )
""")
md("""
## Charts

Charts are values too. `plot` takes a list of layers: `curve` draws a function, while `line`, `points`, `bars` and others draw rows, naming the axes with accessors such as `.share` (short for `\\r -> r.share`). Titles, labels and log scales are added with small functions.
""")
code("""
logistic t := 1 / (1 + exp (5 - t))
plot [curve logistic 0 10] |> titled "Logistic growth" "" |> xLabel "t" |> yLabel "share"
""")

md("""
## Effects

Most functions only compute: given the same arguments, they give the same result and do nothing else. A function that does something more, such as printing, failing, or reading a setting, says so in its type, between `< >`, just before the result. That list is its **effects**:
""")
code("""
%type print
""")
md("""
`print : a -> <IO> Unit` reads: give it anything, and it returns nothing useful (`Unit`), but calling it does `IO`, printing. A type without `< >`, like `square : Num -> Num`, belongs to a function that does nothing but compute.

You can declare effects of your own, the way `type` declares a type: `effect` names the effect and lists its **operations**, the requests code can make with it: to fail, to read gravity, to record a note. Like constructors, operations are capitalized, and each says what it is given and what result it gets back. Here is a way to fail, an effect `Fail` with one operation, also called `Fail`, that takes a message:
""")
code("""
effect Fail = Fail : Str -> a
safeDiv a b := if b == 0 then Fail "division by zero" else a / b
""")
md("""
`Fail : Str -> <Fail> a` is an ordinary function, whose type says that calling it does `Fail`. Every function that calls it says so too: `safeDiv : Num -> Num -> <Fail> Num`, it may fail. It cannot run on its own, because nothing has said yet what failing means. A **handler** says so. `handler` writes one, with a clause for the normal result (`return`) and one for each operation. A handler takes the request apart the way `match` takes apart a value, so the clauses look like `match` arms. This one turns a result into `Some` result, and a failure into `None`:
""")
code("""
orNone := handler
  | return x -> Some x
  | Fail msg -> None
""")
md("""
A handler is an ordinary function. Its type reads:

`orNone : (\\-> <Fail | e> a) -> <e> Opt a`

* The argument, `\\-> <Fail | e> a`, is a **computation for later**: code that has not run yet, and when it runs may fail, may do other things too (`| e`, "and whatever `e` is"), and gives an `a`.
* The result, `<e> Opt a`: an `Opt a`, still doing those other things (`<e>`), but no longer failing.

An arrow with no list has no effects: a signature `square : Num -> Num` promises that `square` never fails or prints. A function that may fail can still be used next to code that prints, or anything else: the caller's list takes its effects in, and you never write `| e` to allow that. A name like `e` appears only to say *the same* other effects here and there, like `a` in `List a -> a`: here, whatever else the computation does, the result still does.

Why a computation for later, and not just a value? Because the handler has to be in place *while* the code runs: by the time a plain value reached `orNone`, the failure would already have happened. Since the type asks for a computation for later, quiri delays the argument for you: `orNone (safeDiv 1 0)` hands `safeDiv 1 0` over without running it, and the handler runs it. (Written out, a computation for later is `\\-> e`, short for `\\() -> e`: a function that takes no real argument. You need it only to keep one in a name, like `job := \\-> safeDiv 1 0`.)
""")
code("""
[orNone (safeDiv 1 4), orNone (safeDiv 1 0)]
""")
md("""
### Effects of functions passed in

`twice f x` applies `f` twice. What effects does it have? Whatever `f` has, and its type says exactly that:
""")
code("""
twice f x := f (f x)
""")
md("""
`twice : (a -> <e> a) -> a -> <e> a`. The `e` is an **effect variable**: like the type variable `a`, it stands for whatever fits. If `f` fails, `twice f` fails; if `f` only computes, so does `twice f`:
""")
code("""
twice square 3
[orNone (twice (safeDiv 100) 4), orNone (twice (safeDiv 100) 0)]
""")
md("""
Note that `twice` of something that may fail may still only fail: effects are not wrapped around values the way `Opt` is, so they do not nest. The [effects notebook](effects.ipynb) explains why, and how different effects combine.

A handler handles only its own effect. Here the computation both prints and fails; `orNone` handles the failing, and the printing is left to the notebook: `IO` is the one effect a cell may leave unhandled.
""")
code("""
orNone (print "dividing"; safeDiv 1 0)
""")
md("""
### Effects that answer questions

An effect can also provide a **value**. Below, `Gravity` is read like a variable, but whoever handles `World` decides what it is. None of these functions passes gravity along, yet each one's type shows that it needs it (`<World>`). `where it > 0` promises that gravity is positive, which makes the divisions safe (more on that in the proofs notebook).
""")
code("""
effect World = Gravity : Num > 0

flightTime v := 2 * v / Gravity
peak v := v ^ 2 / (2 * Gravity)
launch v := { seconds = flightTime v, metres = peak v }
""")
md("""
Only the outermost call chooses the planet, with a handler. A clause that ends with `resume v` continues the computation with `v` as the result of the request. `planet g` answers every request for gravity with `g`. Its signature asks for a positive `g`, so its answer keeps `Gravity`'s promise; without it, the compiler would check each answer when the code runs:
""")
code("""
planet : (g : Num > 0) -> (\\-> <World | e> a) -> <e> a
planet g := handler
  | Gravity -> resume g

[planet 9.81 (launch 10), planet 1.62 (launch 10), planet 3.71 (launch 10)]
""")
md("""
A clause can do more than answer. This one says each time gravity is asked for. Its type, `(\\-> <World, IO | e> a) -> <IO | e> a`, shows that it takes `World` away and leaves `IO`, because its clause prints:
""")
code("""
noisyEarth := handler
  | Gravity -> print "gravity asked for"; resume 9.81

noisyEarth (launch 10)
""")
md("""
It says so twice, because `launch` reads gravity twice: once in `flightTime` and once in `peak`. A handler like this is a quick way to trace what code asks for, without changing the code.

For one function a plain parameter would be simpler; effects pay off when a setting has to reach code several calls deep. And printing is just an effect like the others:
""")
code("""
each (print (.name ++ ": " ++ show .moons ++ " moons")) (take 3 planets)
""")

md("""
## JavaScript and TypeScript libraries

Beyond the modules, `import js` loads a JavaScript package and types it from its TypeScript declarations (`.d.ts`), with no TypeScript compiler in the page. `pure` promises that its functions have no effects.
""")
code("""
import js "simple-statistics" as ss pure ?
""")
code("""
%type ss.median
""")
code("""
masses := [5.97, 0.642, 4.87, 0.330, 1898]
{ median = ss.median masses, mean = ss.mean masses }
""")

md("""
## One function, several types

Some functions work on more than one type. `+` adds numbers (with the same units), vectors, matrices and records of numbers; `sum` adds up a list of any of them; `<`, `maximum` and `sortBy` order numbers or text. The types say so with a **class** after them: `sum : List a -> a where a is Additive` reads "for any type `a` that can be added". Functions you write get classes too when they need them: `bigger` compares, so it works for anything `Ordered`, and `plus a b := a + b` would add numbers, vectors or records alike. As soon as something makes a value a number (`x + 1`, `x * 2`), the type says `Num`. In the same way `++` joins text and lists (class `Combine`, with `empty` for "nothing yet"), so `concatAll xs := foldl (\\acc x -> acc ++ x) empty xs` joins a list of texts or a list of lists. You can write the class in a signature yourself, the same way (`Additive a => …` works too):
""")
code("""
bigger a b := if a > b then a else b ?
[sum [vec [1, 2], vec [3, 4]], vec [1, 2] + vec [10, 20]]
""")
code("""
[bigger 3 4, maximum [2, 7, 1]]
""")
md("""
### Your own classes, with laws

A **class** names a few methods that several types can have, and the **laws** they must obey. Below, a shape has an area and a name, and an area is never negative. Each method's type mentions `a`, the type the class is about:
""")
code("""
class Shaped a =
  area2 : a -> Num
  label : a -> Str
  law nonNegative x : area2 x >= 0
""")
md("""
An **instance** gives the methods for one type, written `Shape is Shaped =`, the same words as `where a is Shaped` in a type. When it is defined, every law of the class is proved or tested on random values of that type, so a wrong instance is caught where it is written rather than where it is used. (`Shape` is the type from *Variants and matching*.) This first try fails on purpose:
""")
code("""
Shape is Shaped =
  area2 s := area s
  label s := match s with | Circle r -> "circle" | Rect w h -> "rectangle" | Square a -> "square"
""")
md("""
The law fails, and the message names a value that breaks it: a rectangle with one negative side, whose area is negative. Nothing in the type stops that, so the check found a real gap, and either the area or the type should change. Here the area takes the absolute value, and the law holds:
""")
code("""
Shape is Shaped =
  area2 s := abs (area s)
  label s := match s with | Circle r -> "circle" | Rect w h -> "rectangle" | Square a -> "square"
""")
md("""
A function that uses the methods works for every type in the class. Which instance runs is decided by the type, and each type has at most one, so it is never in doubt:
""")
code("""
describe s := label s ++ " of area " ++ fmt 1 (area2 s)
map describe shapes
""")
md("""
Classes follow PureScript and Haskell, with three differences. Laws are checked, not just written down; there is one instance per type, found from the type's name alone; and `+`, `*` and units stay with the type checker, so `2 * v` keeps the vector's units right. A type of your own can join `Additive` too, with `add` and `negate`, and then `+`, `-` and `sum` work on it.

### Containers: one map for lists, options and vectors

A class can also be about a type that holds values, like `List`, `Opt` or `Vec 3`. In `fmap : (a -> b) -> f a -> f b where f is Mappable`, the `f` stands for such a container, so `f a` is "an `f` of `a`s". `fmap` changes every value inside and keeps the container; `toList` (class `Foldable`) lists the values inside. A function written with them works for every container:
""")
code("""
total xs := sum (toList xs)
[fmap (\\x -> x * 2) [1, 2, 3], toList (fmap (\\x -> x + 1) (Some 4)), [total (vec [1, 2, 3]), total (Some 5)]]
""")

md("""
## Under the hood

`%why name` shows how a value was computed, step by step, down to the data read in (tapping a name shows the first step). A definition run again with unchanged code and inputs keeps its value instead of computing it again. `%js` shows the JavaScript for an item. Arithmetic goes through small helpers (`$ar.add`): for plain numbers they do the plain JavaScript operation, and they also carry derivatives, so any function can be differentiated (see the calculus notebook). `%stats` shows how long the session's compiles took. Other commands: `%type`, `%env`, `%reset`, `%help`.
""")
code("""
%js
hyp a b := sqrt (square a + square b)
""")
code("""
%stats
""")
md("""
## Facts in types

A type can also say *which* values are allowed. A bound goes on the type itself: `Num != 0`, `Num > 0`, or `0 < Num <= 1` for a number between 0 and 1, as in maths. Anything else takes a `where` and the word `it` for the value: a list `where length it > 0`. The compiler proves these facts where it can, and checks them when the code runs where it cannot:
""")
code("""
%type stats.mean
""")
md("""
## When something is wrong

Errors name the place and suggest a fix. These three cells fail on purpose. Each carries the tag `raises-exception`, which tells *Run all* that the error is expected, so it carries on past them:
""")
code("""
speed { velocity = vec [1, 2] }
""")
code("""
sum ["a", "b"]
""")
code("""
safeDiv 1 0
""")

md("""
Next:

* [effects.ipynb](effects.ipynb): how effects combine, why they don't nest, and how they relate to monads
* [proofs.ipynb](proofs.ipynb): facts in types, and how the compiler proves them
* [laws.ipynb](laws.ipynb): stating what should always be true, proved or tested
* [induction.ipynb](induction.ipynb): proofs you write, step by step, by induction (statements as types, proofs as programs)
* [curry-howard.ipynb](curry-howard.ipynb): Curry–Howard: every type is a statement and every program a proof (and, or, not, and what cannot be proved)
* [modules.ipynb](modules.ipynb): files of your own as modules: what a file offers, types only its own code can make, and names from a module in one formula
* [units.ipynb](units.ipynb): units of measure (`Num<m/s>`) and the sizes of vectors and matrices (`Matrix 342 2`) in types
* [grids.ipynb](grids.ipynb): arrays with named dimensions (like xarray), maps of real temperature data, and Zarr files
* [bayes.ipynb](bayes.ipynb): probabilistic models as code with effects, and inference as handlers (exact, importance, rejection, Metropolis-Hastings, Sequential Monte Carlo, Hamiltonian Monte Carlo)
* [calculus.ipynb](calculus.ipynb): exact derivatives of any function (with units), Newton's method and sums with lazy sequences, fitting by gradient, and how a result was computed
* [penguins.ipynb](penguins.ipynb): a real data set, Palmer penguin measurements typed straight from the CSV
* [apps.ipynb](apps.ipynb): apps with buttons, sliders and charts (init, update, view), here and as web pages of their own with `quiri build`
* [space.ipynb](space.ipynb): 3D views you can turn, with apps on the stars within 20 parsecs and a brain MRI (isosurfaces from a Zarr store)
* [gpu.ipynb](gpu.ipynb): steps of a simulation on the graphics card (WebGPU), with heat spreading and crossing ripples, timed against the CPU
* [fem.ipynb](fem.ipynb): a finite element model of a steel bar in about a hundred lines, with units, against beam theory and Saint-Venant, shown in 3D
* [adjoint.ipynb](adjoint.ipynb): the adjoint method, the gradient of a simulation in two runs, used to image two hidden bodies between boreholes (seismic tomography)
* [adjoint-nn.ipynb](adjoint-nn.ipynb): backpropagation is the adjoint method: a network trained by hand-written backpropagation, and a neural ODE that learns an oscillator's law of motion
* [cebra.ipynb](cebra.ipynb): CEBRA (Mathis lab, EPFL) embeddings of simulated place cells, trained in the notebook, against PCA
* [optics.ipynb](optics.ipynb): optics (paths into nested data, as values) and Apache Arrow files, calibrating muon momenta
* two courses, computed: [qm-course.ipynb](qm-course.ipynb) (quantum mechanics: operators as matrices, Noether's theorem, the uncertainty principle, hydrogen's hidden symmetry, a tunnelling app) and [gr-course.ipynb](gr-course.ipynb) (general relativity: GPS clocks, geodesics from exact derivatives, conserved quantities, Mercury, the 1919 eclipse, GW150914)
* physics with real data: [particles.ipynb](particles.ipynb) (the CMS dimuon spectrum and the Z boson), [cosmology.ipynb](cosmology.ipynb) (supernovae and the accelerating universe), [quantum.ipynb](quantum.ipynb) (Planck's law and hydrogen)
""")

def src(s):
    lines = s.split("\n")
    return [l + "\n" for l in lines[:-1]] + [lines[-1]]

nb = {
    "cells": [
        ({"cell_type": "markdown", "metadata": {}, "source": src(s)} if t == "markdown"
         else {"cell_type": "code", "execution_count": None, "metadata": {"tags": tg} if tg else {}, "outputs": [], "source": src(s)})
        for t, s, tg in cells
    ],
    "metadata": {
        "kernelspec": {"display_name": "quiri", "language": "quiri", "name": "quiri"},
        "language_info": {"name": "quiri", "file_extension": ".quiri"},
    },
    "nbformat": 4, "nbformat_minor": 5,
}
json.dump(nb, open(sys.argv[1], "w"), indent=1, ensure_ascii=False)
print(len(cells), "cells")
