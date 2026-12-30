"""Write site/content/units.ipynb: units of measure and sizes of vectors and matrices, in types."""
import sys
from nbtools import NB

n = NB()
n.md("""
# Units and shapes: types that measure

Two mistakes are common in scientific code, and neither announces itself.

* **Mixing units.** Kilometres added to miles, an energy in joules passed where electronvolts were meant. The program runs and prints a number; the number is wrong. In 1999 NASA lost the Mars Climate Orbiter because one program reported impulse in pound-force seconds and the next read it as newton seconds.
* **Mixing shapes.** Two lists of measurements that should match but do not, a matrix multiplied the wrong way round. At best the program stops deep inside a calculation; at worst it quietly uses the wrong rows.

quiri puts both into types, so the compiler checks them before anything runs. As with the rest of its types, you rarely have to write them: the compiler works them out. This notebook goes slowly, one idea per step. It assumes you have seen the [tour](intro.ipynb), and nothing about units in types.
""")
n.md("""
# Part 1: units

## Step 1: a number with a unit

Every number is stored in SI units: metres, seconds, kilograms, kelvin. A unit is simply a constant, from the module `units` (imported at the top): `km` is 1000 metres, `hour` is 3600 seconds. So a quantity is written the way it is spoken, a number times a unit:
""")
n.code("""
distance := 42.195 * km
duration := 2 * hour + 1 * minute + 9 * second
""")
n.md("""
The types under the cell read "a number in metres" and "a number in seconds": `Num<m>`, `Num<s>`. The unit is part of the type, like `List` or `Str`.

A result with units prints with its units after it, in SI: `distance` alone shows `42195 m`. To see it in another unit, write `as` and the unit: the compiler checks that the unit is the same kind of quantity, and the unit is named as you wrote it. `as` is for showing, so it comes last; to compute on, divide by the unit instead, which leaves a plain number (and `%units off` hides the units after numbers):
""")
n.code("""
{ inMetres = distance, inKm = distance as km, time = duration as minute, ratio = distance / km }
""")
n.md("""
## Step 2: units combine

Dividing a distance by a time gives a speed. The compiler does the same with the units:
""")
n.code("""
speed := distance / duration
speed as km / hour
""")
n.md("""
`speed` is in metres per second, `Num<m/s>`. `km / hour` is itself a speed (1000 metres per 3600 seconds), so `as km / hour` shows the speed in kilometres per hour: about 20.9. `distance as second` would be refused: a length is not a time.

## Step 3: the rules

These are all the rules the compiler uses:

| operation | the units must | example |
|---|---|---|
| `a + b`, `a - b`, `a < b`, `a == b` | be the same | `1 * km + 300 * meter` |
| `a * b` | (anything) multiply | metres times metres: m^2 |
| `a / b` | (anything) divide | metres per second: m/s |
| `a ^ 2` | (anything) multiply by themselves | the exponent must be a number written out |
| `sqrt a` | have even powers, which are halved | `sqrt` of m^2 is m |
| `exp`, `log`, `sin`, `cos`, … | be none at all | `exp (2 * hour / hour)` |

One small exception: `0` fits any unit, so `x > 0` and `x == 0` work for every quantity. Every other number written without a unit has none.

## Step 4: a mistake

Adding a distance to a time makes no sense, and the compiler says so before anything runs. **This cell fails on purpose:**
""")
n.code("""
distance + duration
""")
n.md("""
The message names the operation (`'+'`), the side (`right of`) and the two units that disagree.

## Step 5: units are inferred

A function that does arithmetic gets units in its type without being told. Kinetic energy is half the mass times the speed squared:
""")
n.code("""
kinetic m v := m * v ^ 2 / 2
""")
n.md("""
`kinetic : Num<u> -> Num<v> -> Num<u v^2>` reads: for any units `u` and `v`, give a number in `u` and one in `v`, and get one in u·v². The letters `u`, `v` are unit variables, just as `a`, `b` are type variables in `List a`. With a mass in kilograms and a speed in metres per second, the result is in kg m²/s², which is a joule:
""")
n.code("""
%type kinetic (70 * kilogram) speed
""")
n.code("""
kinetic (70 * kilogram) speed / joule
""")
n.md("""
## Step 6: stating units in a signature

Sometimes the inferred type is more general than the idea. Here is the time to fall a height h, √(2h/g):
""")
n.code("""
g := 9.81 * meter / second ^ 2
fallTime h := sqrt (2 * h / g)
""")
n.md("""
The type `Num<u^2 m/s^2> -> Num<u>` is correct: if the height is in u²·m/s², the time is in u. It is just not how anyone thinks about falling. A signature says what is meant, and the compiler checks that the definition agrees:
""")
n.code("""
fallTimeFrom : (Num<m> where it >= 0) -> Num<s>
fallTimeFrom h := sqrt (2 * h / g)

fallTimeFrom (20 * meter) / second
""")
n.md("""
A signature with units is documentation that cannot go out of date: if someone changes the formula so that it no longer gives seconds for metres, the cell stops compiling. Units and facts combine: `Num<m> where it >= 0` is a height that is not negative, and with it the compiler proves the square root safe, where the first version had to check it when it runs (the note under its cell).

## Step 7: functions that need plain numbers

`exp`, `log` and the trigonometric functions only make sense for plain numbers: e to the power of three metres means nothing. A physical formula gets there by dividing quantities of the same kind. In the Boltzmann factor exp(−E/kT), an energy is divided by an energy, and the compiler checks that it is:
""")
n.code("""
gap := 1.1 * eV
exp (0 - gap / (boltzmann * 300 * kelvin))
""")
n.md("""
That is the fraction of electrons with enough thermal energy to cross silicon's band gap at room temperature: about 3 × 10⁻¹⁹. With the temperature forgotten, `gap / boltzmann` is a temperature, and `exp` refuses it. The [quantum notebook](quantum.ipynb) shows that case with Planck's law.

## Step 8: data gets its units where it enters

A CSV file holds plain numbers; its column names only hint at units. Multiplying by a unit at the point where data enters the calculation states the unit once, and from there on the compiler follows it. The penguin measurements are in grams and millimetres:
""")
n.code("""
penguins <- readCsv "penguins.csv"
measured := penguins |> filter (not (isNaN .body_mass_g) && not (isNaN .flipper_length_mm))
masses := map (.body_mass_g * gram) measured
flippers := map (.flipper_length_mm * mm) measured
""")
n.code("""
[mean masses / kilogram, mean flippers / cm]
""")
n.md("""
An average penguin here weighs 4.2 kg and has 20 cm flippers.

## How units are checked

A unit is a list of powers of the seven SI base units: a joule is kg¹ m² s⁻², written `kg m^2/s^2`, or `J` for short (the types also know `N`, `W`, `Pa`, `Hz`, `C` and `V`). Multiplying adds the powers, dividing subtracts them, `sqrt` halves them.

So when the compiler has to make two units agree, it solves a small system of linear equations over these powers. In Step 6, 2h/g has the unit of h times s²/m, and `sqrt` needs that to be some unit u squared: u² = (unit of h) · s²/m. Solving for the unit of h gave the type `Num<u^2 m/s^2> -> Num<u>`. Such equations either have a solution or clearly have none, and the solution found is the most general one. That is why units never need to be written down, and why a mismatch is reported with both units side by side.

The types of the built-in functions say what they do to units. `sqrt` takes a unit squared and returns the unit:
""")
n.code("""
%type sqrt
""")
n.md("""
# Part 2: shapes

## Step 9: a vector with a size

A list can have any length. A **vector** carries its length in its type:
""")
n.code("""
v := vec [1, 2, 3]
""")
n.md("""
`Vec 3 Num` reads "a vector of 3 numbers". Functions on vectors say in their types which sizes must agree. The dot product needs two vectors of the same size, and units may differ:
""")
n.code("""
%type dot
""")
n.code("""
dot v (vec [4, 5, 6])
""")
n.md("""
Vectors of different sizes are refused before anything runs. **This cell fails on purpose:**
""")
n.code("""
dot v (vec [1, 2])
""")
n.md("""
## Step 10: sizes with arithmetic

A size in a type can be a sum. Joining two vectors adds their sizes, and taking the tail of a vector needs at least one element:
""")
n.code("""
%type vappend
""")
n.code("""
%type vtail
""")
n.code("""
vappend v (vec [4, 5])
""")
n.md("""
`Vec (n + 1) a` in the type of `vtail` asks for a vector with one element more than some n. A vector of size 0 is not of that form, since no whole number n gives n + 1 = 0, so `vtail (vec [])` is refused before running. The compiler checks sizes the way it checks units: by solving small linear equations, here over whole numbers.

## Step 11: sizes from data

What about a vector made from data, whose length the compiler cannot know while checking the code? It gets an **unknown size**, written `?1`. Once the cell has run, the length is known, and from then on it is a fixed number in every later cell:
""")
n.code("""
mass := vec masses
flipper := vec flippers
""")
n.md("""
Both are `Vec 342 ...`: 342 penguins had both measurements. Because they come from the same rows, they have the same size, and they can be combined. A selection of rows is a different size, and combining it with the full vector is an error, caught at once.

## Step 12: unknown sizes inside a function

Inside a function, there is no data yet. Two vectors made from two lists have two unknown sizes, `?1` and `?2`, and the compiler cannot assume they are equal. **This cell fails on purpose:**
""")
n.code("""
similarity xs ys := dot (vec xs) (vec ys)
""")
n.md("""
When the code knows something the compiler cannot see, here that both lists come from the same rows, `matchSize a b` says so. It checks at run time that `b` has the size of `a`, and gives `b` back with `a`'s size in its type. It is the vector version of the runtime checks in [facts in types](proofs.ipynb): what cannot be proved is checked, visibly:
""")
n.code("""
similarity xs ys :=
  let a = vec xs in
  dot a (matchSize a (vec ys))

similarity [1, 2, 3] [4, 5, 6]
""")
n.md("""
## Step 13: sizes the compiler can work out

Often the size is not hidden in data at all: it is a number in the code. A grid of 240 × 100 cells has 24,000 values, and the compiler can work that out from the definitions. A **`Size n`** is a number whose value the type knows. Where a function asks for a `Size`, a number the compiler can work out (a literal, or a name defined from literals with `+`, `-`, `*` and `/`) becomes the size in the type:
""")
n.code("""
cols := 240
rows := 100
cells := cols * rows
grid := vfill cells 0
wave := vgen cells (\\i -> sin (i / 40))
""")
n.md("""
Both are `Vec 24000 Num`, so `grid + wave` needs no `matchSize`. `vfill n x` repeats `x`; `vgen n f` computes `f 0`, `f 1` … `f (n - 1)`; `vsize v` gives a vector's size back as a `Size`. Sizes add, subtract and scale by known numbers, and the types follow:
""")
n.code("""
(vsize wave + 1)?
""")
n.md("""
A function can take a size as an argument and use it in its result type. `pad m v` adds `m` zeros to the end of `v`. Its signature says the result has `n + m` elements; `vfill m 0` has `m` and `vappend` adds the sizes, so the body agrees:
""")
n.code("""
pad : Size m -> Vec n Num -> Vec (n + m) Num
pad m v := vappend v (vfill m 0)

(pad 3 (vec [1, 2]))?
""")
n.md("""
A body that does not give what the signature says is refused, with the two sizes named. **This cell fails on purpose:**
""")
n.code("""
shorter : Size n -> Vec n Num
shorter k := vfill (k - 1) 0
""")
n.md("""
A number the compiler cannot work out, such as the length of a list read from a file, still works: its size is an unknown size, `?1`, as in Step 11. Arithmetic that is not a sum, a difference or a multiple, like `vsize a * vsize b`, gives a plain number.

## Step 14: matrices

A matrix has two sizes, rows and columns. Multiplying an m × n matrix by an n × k one gives m × k: the inner sizes must agree, and the types say so:
""")
n.code("""
%type matmul
""")
n.md("""
A straight-line fit shows the sizes at work. Predict a penguin's mass from its flipper length, mass ≈ a + b · flipper. The design matrix has one row per penguin and two columns: a column of ones (for a) and the flipper lengths in millimetres (for b). Its type, `Matrix 342 2 Num`, is known as soon as it is written, because `fromColumns` was given two columns:
""")
n.code("""
ones := vmap (\\-> 1) flipper
design := fromColumns [ones, vmap (it / mm) flipper]
""")
n.md("""
Least squares solves the normal equations (XᵀX) c = Xᵀy. Each step's type shows its shape, and its units: Xᵀ X is 2 × 2 and plain, Xᵀ y is a vector of 2 masses:
""")
n.code("""
normal := matmul (transpose design) design
right := mulVec (transpose design) mass
coefficients := solve normal right
""")
n.md("""
`solve` takes a matrix in some unit u and a vector in v, and returns v/u: here plain and kilograms, so the coefficients are masses. The intercept is in kilograms and the slope in kilograms per millimetre of flipper:
""")
n.code("""
intercept := vhead coefficients
slope := vhead (vtail coefficients)
markdown ("mass ≈ " ++ fmt 2 (intercept / kilogram) ++ " kg + " ++ fmt 1 (slope / gram) ++ " g per mm of flipper")
""")
n.md("""
`vhead (vtail coefficients)` takes the second entry. It needs a vector with at least two elements, which `Vec 2` is, so it is accepted without a check.

Written the wrong way round, Xᵀ y as X y, the sizes do not fit: a 342 × 2 matrix needs a vector of 2. **This cell fails on purpose:**
""")
n.code("""
mulVec design mass
""")
n.md("""
The same steps, as a function for any number of rows and columns. The signature states the shapes and units, and the compiler checks the body against it:
""")
n.code("""
lstsq : Matrix n k Num -> Vec n Num<v> -> Vec k Num<v>
lstsq x y := solve (matmul (transpose x) x) (mulVec (transpose x) y)
""")
n.code("""
line := { a = intercept, b = slope }
plot [ points (.flipper_length_mm) (.body_mass_g) measured,
       guide .x .y [{ x = 170, y = (line.a + 170 * line.b) / gram }, { x = 235, y = (line.a + 235 * line.b) / gram }] ]
  |> titled "Mass and flipper length" "342 penguins, least-squares line"
  |> xLabel "flipper length (mm)" |> yLabel "body mass (g)"
""")
n.md("""
## Complex numbers, with units

`2i` is an imaginary number, and `3 + 4i` has the type `Complex`. Complex numbers carry units like any other number. An AC circuit's impedance is Z = R + iωL: a 50 Ω resistor in series with a 20 mH coil, at 1 kHz. quiri has no ohm or henry, so they are written from volts, amperes and seconds; the type comes out as `Complex<V/A>`, and `abs` and `phase` give the size and the angle:
""")
n.code("""
ohm := volt / ampere
henry := volt * second / ampere
omega := 2 * pi * 1000 * hertz
impedance := 50 * ohm + 1i * omega * (20 * 0.001 * henry)
current := 230 * volt / impedance
{ impedance = impedance / ohm, size = abs impedance / ohm, angleDegrees = phase impedance * 180 / pi, current = abs current / ampere }
""")
n.md("""
Adding a voltage to the impedance would be refused, just as for real numbers. A real number does not silently become complex: `toComplex x` converts one, and `re`, `im` and `conj` take a complex number apart. The [quantum mechanics course](qm-course.ipynb) uses complex vectors for wave functions in time.

## How shapes are checked

A size in a type is a whole number, a size variable (`n`, `m`), an unknown size (`?1`), or a sum of them, with whole-number multiples. A `Size n` connects a number in the program to a size in a type. When two sizes have to agree, the compiler solves the equation, as with units. An unknown size is like a name for a number that only the running code will know: it is equal to itself and nothing else, until the cell that made it has run and the number is filled in.

What the types do not do:

* sizes that come from **multiplying** two unknown sizes, as in reshaping a 2 × 3 matrix into a 3 × 2 one, are beyond this system; `matchSize` and the run-time checks cover them.
* the size of a **selection** (a `filter`) is unknown until it has run.
* a type can depend on a number only when the compiler can work it out, or when the number is itself a `Size`; it cannot depend on any value at all.

### Compared with fully dependent types

`Vec n a` and `Size n` are a small part of what **dependent types** allow, in languages and proof assistants such as Lean, Agda, Idris or Coq. There, a type can depend on any value, and the type checker computes with the program's own functions to compare types:

| | quiri | Lean |
|---|---|---|
| what a size can be | a whole number, size variables, sums and whole multiples of them | any term of type `Nat`, computed with any function |
| how two sizes are compared | solving linear equations, automatically | by computing both sides; when that is not enough, by a proof you write (`n + 0 = n` holds by computation, `0 + n = n` needs a short proof) |
| a size from data | an unknown size, checked when the code runs (`matchSize`) | a value with a proof about it, or a pair of a size and a vector (an existential) |
| types that depend on other values | refinements (`Num where it > 0`), checked by a solver or when the code runs | any statement, such as "this list is sorted", proved before running |
| what you write | almost nothing: sizes are inferred | the types, and proofs where the checker cannot find them itself (with tactics such as `omega` for linear arithmetic, and a large library, Mathlib) |

The trade is deliberate. Because quiri's sizes are linear arithmetic, the compiler can always decide whether two sizes are equal, infer them without signatures, and fall back to a check at run time where it cannot know. Fully dependent types can say much more, but type checking then needs annotations, and sometimes proofs, from the programmer. The [Curry–Howard](curry-howard.ipynb) notebook says what that extra power is for.

## In short

| you write | the type | it means |
|---|---|---|
| `3 * km` | `Num<m>` | a length, stored in metres |
| `d as km` | `Shown` | d shown in kilometres, for reading |
| `d / km` | `Num` | a plain number of kilometres |
| `vec [1, 2, 3]` | `Vec 3 Num` | three numbers |
| `vec rows` (in a function) | `Vec ?1 Num` | a size known when the code runs |
| `matrix [[1, 2], [3, 4]]` | `Matrix 2 2 Num` | 2 rows, 2 columns |
| `matchSize a b` | `b` with `a`'s size | checked when the code runs |
| `vfill cells 0` (`cells := 240 * 100`) | `Vec 24000 Num` | a size the compiler worked out |
| `vgen n f`, `vsize v` | `Vec n a`, `Size n` | sizes from numbers, and back |
| `pad : Size m -> Vec n Num -> Vec (n + m) Num` | | a size as an argument |
| `50 * ohm + 1i * omega * coil` | `Complex<V/A>` | a complex impedance |
| `%units on` / `off` | | show or hide unit variables in types |

Units and sizes are checked before anything runs, inferred where they are not written, and cost nothing when the code runs: they exist only in the types. The [quantum](quantum.ipynb) and [cosmology](cosmology.ipynb) notebooks use them on real data.
""")
print(n.write(sys.argv[1]), 'cells')
