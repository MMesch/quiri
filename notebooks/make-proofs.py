"""Write site/content/proofs.ipynb and laws.ipynb: facts in types, and laws."""
import json, sys, os

def notebook(cells):
    def src(s):
        lines = s.split("\n")
        return [l + "\n" for l in lines[:-1]] + [lines[-1]]
    return {
        "cells": [
            {"cell_type": "markdown", "metadata": {}, "source": src(s)} if t == "md"
            else {"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": src(s)}
            for t, s in cells
        ],
        "metadata": {
            "kernelspec": {"display_name": "quiri", "language": "quiri", "name": "quiri"},
            "language_info": {"name": "quiri", "file_extension": ".quiri"},
        },
        "nbformat": 4, "nbformat_minor": 5,
    }

class NB:
    def __init__(self): self.cells = []
    def md(self, s): self.cells.append(("md", s.strip("\n")))
    def code(self, s): self.cells.append(("code", s.strip("\n")))

# ------------------------------------------------------------------ proofs
p = NB()
p.md("""
# Facts in types: how quiri checks what code assumes

Every program relies on things being true without saying so. A division assumes the divisor is not zero. An average assumes the list is not empty. A square root assumes its argument is not negative. In most languages nobody checks: in JavaScript `1 / 0` is `Infinity`, the mean of an empty list is `NaN`, and the wrong number travels on, quietly, into a table or a chart.

quiri writes each of these assumptions down and tries to show that it holds every time the code runs. This notebook goes through how that works, one step at a time. It needs no background in logic or proofs: if you can read an `if`, you can follow it.
""")
p.md("""
## Three words

* A **fact** is a statement about values that is either true or false: `b != 0`, `length xs > 0`, `x >= 0`.
* An **obligation** is a fact that one particular place in the code needs. Obligations are not guesses: each operation declares what it needs. `/` declares that its divisor must not be zero, `sqrt` that its argument must not be negative, `mean` that its list must not be empty. Wherever the code uses one of them, the compiler writes down the obligation.
* A **proof** shows that an obligation holds on *every* run, whatever the inputs, not only for the inputs you happened to try.

For each obligation, there are three outcomes:

| shown as | means | what quiri does |
|---|---|---|
| `✓` proved | it holds on every run | nothing: no check, no cost |
| `→` asked for | inside a function, it depends on what the function is given | makes it part of the function's type, so each caller has to show it |
| `✗` not proved | it might fail for some input | adds a check that runs with the code and stops it, with a clear message, if the fact is false |
| an error | it fails on every run | refuses the code before it runs |

"Not proved" does not mean wrong. Usually it means the compiler does not have the information to be sure. You can explore first, and prove later.

Writing `%proofs` on the first line of a cell shows every obligation in it, its outcome and the reasons. The rest of this notebook uses it everywhere.
""")
p.md("""
## Step 1: a single obligation

Here is the simplest function with an obligation:
""")
p.code("""
%proofs
ratio a b := a / b
""")
p.md("""
The output, line by line:

* `→ b != 0` is the obligation, and its mark: asked for.
* `divisor of '/', line 2` says where it comes from: the divisor of the `/` on line 2 of the cell (line 1 is `%proofs`).
* The last line is the outcome: the type of `ratio` now asks for it.

The compiler asks: *could `b` be zero here?* Inside `ratio`, nothing rules it out. But the answer depends only on what `ratio` is given, so the question can be passed on to whoever calls it. It becomes part of the type, the first line of the output:

```
ratio : (a : Num) -> (b : Num where it != 0) -> Num where it == a / b
```

Read it from left to right: a number `a`, then a number `b` *where it is not zero*, and a number back, *where it equals `a / b`*. Nobody wrote this type; it was worked out from the code. The first fact is what `ratio` needs. The second is what it computes: for a short formula like this, the type says it, so other code can use it.
""")
p.md("""
## Step 2: the question moves to each call

Now every call has to show that its second number is not zero. Here that is plain arithmetic:
""")
p.code("""
%proofs
ratio 6 3
""")
p.md("""
With zero, the fact is false on every run, so the code is refused before it runs. **This cell fails on purpose.** Without the fact in the type, the answer would be a silent `Infinity`:
""")
p.code("""
ratio 1 0
""")
p.md("""
## Step 3: giving the compiler a fact

The fix is to handle zero in the code. Inside the `else` branch, the compiler knows that the condition `b == 0` was false, which is the same as `b != 0`:
""")
p.code("""
%proofs
safeRatio a b := if b == 0 then 0 else a / b
""")
p.md("""
Now the mark is `✓`, and the reason is `using not (b == 0) (the 'else' branch on line 2)`. The fact was shown once, for every call there will ever be, so `safeRatio`'s type asks for nothing: any two numbers will do.

This is the whole idea. The compiler collects what it **knows** at each point (from conditions, patterns, types and signatures) and uses it to show what each point **needs**.
""")
p.md("""
## Step 4: how the compiler decides

To decide, a small solver that runs in this page asks one question:

> Is there any value for which everything known is true, and the obligation is false?

Such a value is a **counterexample**. If there cannot be one, the obligation is proved. If every value is one, the code always fails. Otherwise, the answer depends on the input, and a check is added.

Three functions that differ only in their numbers:
""")
p.code("""
%proofs
g y := if y > 0 then 1 / y else 0
h y := if y > 3 then 1 / (y - 1) else 0
k y := if y > 3 then 1 / (y - 4) else 0
""")
p.md("""
For each one, what the `if` makes known, what the division needs, and the solver's answer:

* **`g`**: known `y > 0`, needed `y != 0`. No counterexample: a positive number is never zero. `✓`
* **`h`**: known `y > 3`, needed `y - 1 != 0`. No counterexample: if `y > 3`, then `y - 1 > 2`. `✓`
* **`k`**: known `y > 3`, needed `y - 4 != 0`. Counterexample: `y = 4`. So `k`'s type asks for it, with the condition that leads there: `(Num where it > 3 implies it != 4)`, "a number that, if it is above 3, is not 4".

The solver works with exact fractions, not floating-point numbers, so there is no rounding to worry about in its reasoning.
""")
p.md("""
## Step 5: when it always fails, and when nobody can be asked

Outside a function there is nobody to pass a question on to. If what is known makes the obligation false on every run, running the code is pointless, and quiri says so before anything runs. **This cell fails on purpose:**
""")
p.code("""
%proofs
zero := 3 - 3
1 / zero
""")
p.md("""
## Step 6: a fact in a signature is a contract

A signature can ask for a fact. `Num where it != 0` reads "a number, where it is not zero"; `it` stands for the value itself:
""")
p.code("""
%proofs
invert : (Num where it != 0) -> Num
invert x := 1 / x
""")
p.md("""
A signature with a fact works from both sides, like a contract:

* **inside** the function, the fact is known: the division is proved `using the signature of 'invert'`.
* **at every call**, the fact becomes an obligation for the caller, who has to show that the argument is not zero.

Each caller here can show it, each in its own way:
""")
p.code("""
%proofs
spread x := invert (x ^ 2 + 1)
[invert 4, spread 3]
""")
p.md("""
* `invert 4`: `4 != 0` is plain arithmetic (`by arithmetic alone`).
* `spread x`: whatever `x` is, `x ^ 2` is not negative, so `x ^ 2 + 1` is at least 1 (`a square is never negative`).

A caller that knows nothing about its argument cannot show it, but it can ask in turn. `passOn` passes `invert`'s question on: its own type asks for a number that is not zero, and `passOn 2` shows it:
""")
p.code("""
%proofs
passOn y := invert y
passOn 2
""")
p.md("""
## Step 7: a promise about the result

A signature can also promise something about what the function returns, after the last arrow. Inside, the compiler has to show the promise; outside, callers can rely on it:
""")
p.code("""
%proofs
grow : (Num where it > 0) -> Num where it > 0
grow x := x * 2 + 1
shrink : (Num where it > 0) -> Num where it > 0
shrink x := x - 1
[grow 3, shrink 3]
""")
p.md("""
`grow` keeps its promise: a positive number, doubled, plus one, is positive. `shrink` may break its promise: for `x = 0.5`, `x - 1` is `-0.5`. So the promise is checked each time `shrink` returns; `shrink 3` returns 2, which passes.

## Step 7b: a written signature is the contract

Without a signature, a function's type says everything the compiler worked out. Writing one is how you choose what the type says, and a written signature always wins. If it asks for less than the body needs, the body keeps a check, and the list suggests what the signature could ask for:
""")
p.code("""
%proofs
divide : Num -> Num -> Num
divide a b := a / b
""")
p.md("""
A signature can also say less on purpose: `Num -> Num -> Num where it >= 0` would promise a sign without giving away the formula, so the body could change without changing the contract.
""")
p.md("""
## Step 8: the library states its facts too

The library's functions come with facts in their types. `exp` promises a positive result; `sqrt` asks for an argument that is not negative and promises one back:
""")
p.code("""
%type exp
""")
p.code("""
%type sqrt
""")
p.md("""
So `1 + exp (0 - t)` is never zero, and `a ^ 2 + b ^ 2` is a valid argument for `sqrt`, without any extra code:
""")
p.code("""
%proofs
logistic t := 1 / (1 + exp (0 - t))
hyp a b := sqrt (a ^ 2 + b ^ 2)
""")
p.md("""
## Step 9: lists that are not empty

`mean` divides by the length of its list, so it asks for a list that is not empty. Here the fact names the parameter, `xs`, instead of `it`:
""")
p.code("""
%type mean
""")
p.md("""
The compiler knows the length of a list written out, and the types of the list functions say what they do to lengths: `map` keeps the length, `filter` may shrink it to nothing. So these are proved:
""")
p.code("""
%proofs
nums := [4, 8, 15, 16, 23, 42]
doubled := map (it * 2) nums
[mean nums, mean doubled, maximum doubled]
""")
p.md("""
The reasons read like a short argument: `'nums' has 6 elements`, and `the type of 'map'` says `doubled` has as many.

Data counts as well. After a file is loaded, the number of its rows is a fact:
""")
p.code("""
penguins <- readCsv "penguins.csv"
""")
p.code("""
%proofs
mean penguins.year
""")
p.md("""
After a `filter`, though, the compiler cannot know whether any rows are left: the condition might remove all of them. So the mean is checked when the code runs; here there are heavy penguins, and it passes:
""")
p.code("""
%proofs
heavy := filter (.body_mass_g > 5500) penguins
mean heavy.body_mass_g
""")
p.md("""
You can also state a fact yourself, with the same `where` as in types: `(e : T where P)`. It is proved if it can be, otherwise checked once, right there, and known from then on. One stated fact, then everything after it is proved:

""")
p.code("""
%proofs
masses := heavy.body_mass_g
n := (length masses : Num where it > 0)
[sum masses / n, mean masses]
""")
p.md("""
Or say what should happen for an empty list, which turns the check into a proof:
""")
p.code("""
%proofs
average xs := if length xs == 0 then 0 else mean xs
average heavy.body_mass_g
""")
p.md("""
## Step 10: recursion, and proof by induction

`total` adds up the sizes of numbers, so it promises a result that is not negative:
""")
p.code("""
%proofs
total : (xs : List Num) -> Num where it >= 0
total xs := match xs with
  | [] -> 0
  | [x, ..rest] -> abs x + total rest
""")
p.md("""
To keep the promise, the compiler looks at each case of the `match`:

1. **An empty list** gives `0`, and `0 >= 0`.
2. **A list with a first element `x`** gives `abs x + total rest`. `abs x` is not negative (the type of `abs` says so). And `total rest` is not negative, because `total` promises it.

The second step uses the promise being proved. That is allowed because `rest` is shorter than `xs`: the promise holds for the empty list, so it holds for lists of one element, so for lists of two, and so on, like a row of dominoes. This is called a **proof by induction**, and the reason says so: `using the signature of 'total' for the recursive call`.

One thing is assumed here rather than shown: that the function finishes. A function that never returns never returns a wrong value, so the proof says nothing about it. Step 13 shows how quiri checks that separately.

Patterns give facts as well. In the last arm below, the earlier arms did not match, so the list has at least two elements, and `rest` at least one, which `maximum` needs:
""")
p.code("""
%proofs
largest xs := match xs with
  | [] -> 0
  | [x] -> x
  | [x, ..rest] -> max x (maximum rest)
""")
p.md("""
## Step 11: effects that promise facts

An effect is a value that the code asks for and a handler provides. Its declaration can carry a fact, and every handler has to provide it. Here gravity is positive, so dividing by it is safe. For the square root, the compiler works out that a number that is not negative, divided by a positive one, is not negative. The handler's answer has to keep the promise too: the list below shows `9.81 > 0` proved for `earth`:
""")
p.code("""
%proofs
effect World = Gravity : Num where it > 0
fallTime : (Num where it >= 0) -> <World> Num
fallTime h := sqrt (2 * h / Gravity)
earth := handler
  | Gravity -> resume 9.81
earth (fallTime 20)
""")
p.md("""
## Step 12: giving the solver a fact

Sometimes the same fact is needed in several places. `have` states it once: it is proved if it can be, or else checked when the code runs, once. After `in`, the solver knows it. Here `half` needs a positive number twice. Without `have`, each call would be checked on its own; with it, both calls are proved from the one fact (`using the fact stated on line 4`):
""")
p.code("""
%proofs
half : (n : Num where it > 0) -> Num where it > 0
half n := n / 2
both : Num -> Num
both x :=
  have x > 0 in
  half x + half (x * 3)
""")
p.md("""
## Step 13: does it finish?

A function that calls itself finishes if each call gets a **smaller** value, so that the calls cannot go on forever. quiri checks two kinds of smaller:

* **a part of the value**: `rest` in `[x, ..rest]`, or the parts of a constructor such as `Node l v r`. A list or tree has only so many parts.
* **a number at least 1 less, while it is 0 or more**: `fib (n - 1)` in the `else` of `if n < 2`, where `n` is at least 2.

`%trust` (next step) lists the functions where it could not see a smaller value. `count` below is one of them, and rightly so: `count (-1) 0` would count down forever, because `n == 0` never comes. `down` stops at `n <= 0`, so it always finishes:
""")
p.code("""
fib n := if n < 2 then n else fib (n - 1) + fib (n - 2)
count n acc := if n == 0 then acc else count (n - 1) (acc + n)
down n acc := if n <= 0 then acc else down (n - 1) (acc + n)
len xs := match xs with
  | [] -> 0
  | [x, ..rest] -> 1 + len rest
""")
p.md("""
## Step 14: what this notebook rests on

`%trust` sums up the notebook so far: the facts that are not proved and are checked each time the code runs, the laws that were only tested, the functions that may not finish, and what is proved. The parts worth a second look come first. When you change a signature so that it asks for more, or promises less, than before, the cell says so too, and names the cells that relied on the old one.
""")
p.code("""
%trust
""")
p.md("""
## What the solver knows, and what it does not

It knows:

* arithmetic with `+`, `-`, and multiplication and division by numbers, exactly
* facts from `if`, `&&`, `||`, `implies`, `match` patterns and guards
* the facts in the types of library functions (`length`, `map`, `filter`, `abs`, `exp`, `sqrt`, …) and in your own signatures
* the facts in the types worked out for functions without signatures: what they ask for, and the formula they compute (`logistic` above)
* the signs of products and quotients (`x * x >= 0` and `x ^ 2 >= 0`; positive divided by positive is positive)
* facts about each element of a list: every number in `filter (it > 0) xs` is positive, and `List (Num where it >= 0)` says it of a parameter or a result

It also checks that a function calling itself does so on a smaller value (Step 13), and it accepts facts you state with `have` (Step 12).

It does not know:

* that a function finishes, beyond the two kinds of smaller value in Step 13
* floating-point details: it reasons about exact numbers, without rounding, `NaN` or `Infinity`
* most facts about multiplying two unknowns, beyond their signs
* anything about sums of lists, or how a mean compares with its elements

Where it falls short, nothing breaks: inside a function the fact goes into its type, elsewhere it is checked when the code runs, and the note tells you so.

## Compared with a proof assistant

A proof assistant such as Lean, Coq or Isabelle can state and prove facts about anything a program does, and nothing in it is left to a check at run time. The price is work: the programmer writes the statements, and proofs where the automation does not find them. quiri makes the opposite choice:

| | quiri | Lean |
|---|---|---|
| which facts | comparisons of numbers and lengths, with `+`, `-`, multiples, `&&`, `\\|\\|` and `implies`, about values and elements of lists | any statement, about any values, functions or data |
| who proves them | a solver for linear arithmetic, automatically | you, helped by automation (`omega` decides the same linear arithmetic; `simp`, `decide`, Mathlib's tactics go further) |
| when no proof is found | a check when the code runs, with a note | the program is not accepted |
| numbers | exact numbers; floating-point rounding is not modelled | usually proved about exact numbers too; proofs about floating point are possible but laborious |
| trust | the compiler's solver and verifier | a small kernel that re-checks every proof |

So a `✓` in quiri means: this fact holds on every run, as far as exact arithmetic goes, and the compiler's reasoning about it is right. A theorem in Lean means: this statement holds, checked by a kernel small enough to inspect. [Curry–Howard](curry-howard.ipynb) shows the idea both rest on, and how far quiri's types take it.

## In short

| you see | it means | cost when the code runs |
|---|---|---|
| `✓` with reasons | holds on every run, for the reasons given | none |
| `→` and a fact in the type | each caller has to show it | none inside; at each call, what that call cannot prove |
| `✗ … checked when the code runs` | holds on this run, or the cell stops and says which fact failed | one comparison each time |
| an error before running | would fail on every run | the code does not run |

A proof is about every run; a check is about this run. Both beat a silent `NaN`.

Next: [laws.ipynb](laws.ipynb) states rules that should always hold, and proves or tests them.

## When a check fails

The last cell asks for the mean of an empty selection, and **fails on purpose**. The filter leaves no numbers, so the check on `mean`'s obligation stops the cell instead of returning `NaN`:
""")
p.code("""
mean (filter (it > 100) [1, 2, 3])
""")

# ------------------------------------------------------------------ laws
l = NB()
l.md("""
# Laws: rules that should always hold

A test checks one example that you chose: converting 100 °C to Fahrenheit and back gives 100. A **law** states the rule for every value at once: converting *any* temperature there and back gives the same temperature.

quiri handles a law in up to three steps:

1. It tries to **prove** it, with the solver from [facts in types](proofs.ipynb). A proof covers every value.
2. If it cannot, it **tests** the law on 300 random values.
3. If one of them breaks the law, it **shrinks** that value to the simplest one that still breaks it, and shows it.

So each law ends in one of three results:

| result | means |
|---|---|
| `proved` | true for every value (that meets the law's conditions) |
| `not proved; held for 300 random values` | probably true, but not certain |
| `fails for x = …` | false, and here is a value that shows it |
""")
l.md("""
## Writing a law

A law is written `law name parameters : statement`.

* The **parameters** are like a function's: the law means "for every choice of these".
* The **statement** is something that is true or false, such as `x + y == y + x`.

## Step 1: from an example to a law

Two conversions, and one example you might check by hand:
""")
l.code("""
fahrenheit c := c * 9 / 5 + 32
celsius f := (f - 32) * 5 / 9
celsius (fahrenheit 100)
""")
l.md("""
The law says the same for every `c`:
""")
l.code("""
law roundTrip c : celsius (fahrenheit c) == c
""")
l.md("""
`proved by arithmetic alone`. The solver substitutes the definitions and simplifies exactly: `((c × 9/5 + 32) − 32) × 5/9` is `c`. No value was tried; none needed to be.
""")
l.md("""
## Step 2: a law catches a typo

Here is the same conversion with a typo, 23 instead of 32. **This cell fails on purpose:**
""")
l.code("""
celsiusTypo f := (f - 23) * 5 / 9
law roundTripTypo c : celsiusTypo (fahrenheit c) == c
""")
l.md("""
The solver could not prove the law (it is false), so quiri tested it. The first random value that broke it was probably something like `37.25`. Then it **shrank** it: it tried simpler values (whole numbers before fractions, small before large) and kept any that still broke the law. It ended at `c = 0`: 0 °C is 32 °F, and `celsiusTypo 32` is 5, not 0. The simplest failing value is usually the quickest to understand.
""")
l.md("""
## Step 3: reading a proof

A proved law says what the proof used. Some need only arithmetic, some a fact about squares, some the type of a library function (`abs x + abs y` is at least `abs (x + y)`, which the type of `abs` states):
""")
l.code("""
law plusCommutes x y : x + y == y + x
law squareNonNegative x : x * x >= 0
law triangle x y :
  abs (x + y) <= abs x + abs y
""")
l.md("""
## Step 4: parameters with types

Parameters without a type are numbers. A type in parentheses says what else a parameter ranges over, such as lists. The types of the list functions say what they do to lengths, so these are proved:
""")
l.code("""
law reverseKeepsLength (xs : List Num) :
  length (reverse xs) == length xs
law appendAddsLengths (xs ys : List Num) :
  length (append xs ys) == length xs + length ys
""")
l.md("""
A list that is the same reversed? Not in general. **This cell fails on purpose**, and shrinking finds the shortest list that shows it, two different elements:
""")
l.code("""
law reverseIsSelf (xs : List Num) : reverse xs == xs
""")
l.md("""
## Step 5: conditions

Many rules hold only for some values. "Half of a number is smaller than the number" sounds right, but **this cell fails on purpose**:
""")
l.code("""
law halfIsSmaller x : x / 2 < x
""")
l.md("""
Half of 0 is 0, not smaller; the rule only holds for positive numbers. There are two ways to say so.

**A condition on the parameter.** `(x : Num where it > 0)` limits the law to positive numbers, and the solver uses that fact:
""")
l.code("""
law halfIsSmallerPositive (x : Num where it > 0) : x / 2 < x
""")
l.md("""
**`implies` in the statement.** `A implies B` reads "if A, then B". Values for which `A` is false do not count against the law. Here, `clamp` limits `x` to the range from `lo` to `hi`, which only makes sense when `lo <= hi`:
""")
l.code("""
clamp lo hi x := max lo (min hi x)
law clampStaysInRange lo hi x :
  lo <= hi implies
    (clamp lo hi x >= lo && clamp lo hi x <= hi)
""")
l.md("""
A condition may name earlier parameters. If `x` lies between `l` and `h`, its distance from `l` is less than the whole range:
""")
l.code("""
law insideRange l (h : Num where it > l) (x : Num where it > l && it < h) :
  x - l < h - l
""")
l.md("""
## Step 6: how it is written matters to the solver

A refined parameter can make a law about your own code provable. A kinetic energy is not negative when the mass is positive; the solver knows that a square is not negative, and works out the sign of the product:
""")
l.code("""
energy m v := m * (v * v) / 2
law energyNonNegative (m : Num where it > 0) v :
  energy m v >= 0
""")
l.md("""
Written as `m * v * v`, the same formula reads as `(m * v) * v`, and the sign of `m * v` depends on `v`. The law is just as true, but the solver cannot see it, so it is tested instead:
""")
l.code("""
energy2 m v := m * v * v / 2
law energyNonNegative2 (m : Num where it > 0) v :
  energy2 m v >= 0
""")
l.md("""
## Step 7: tested, not proved

The solver knows nothing about the sum of a list, or how a mean compares with its elements. These laws can only be tested. Three hundred passing cases make a law believable, but they are not a proof: a proof covers every case. The [induction](induction.ipynb) notebook proves the first one, with a proof you write step by step.
""")
l.code("""
law sumOfAppend (xs ys : List Num) :
  sum (append xs ys) == sum xs + sum ys
law meanInRange (xs : List Num) :
  length xs > 0 implies
    (minimum xs <= mean xs && mean xs <= maximum xs)
""")
l.md("""
A condition on each element of a list, `List (Num where it >= 0)`, is respected by the tester: every list it draws has only numbers that are not negative.
""")
l.code("""
law sumNotNegative (xs : List (Num where it >= 0)) : sum xs >= 0
""")
l.md("""
## Step 8: two ways of computing the same thing

A law can compare a quick version of a function with a simple one that is easy to believe. With numbers that are not whole, the two usually differ in the last digits, because the computer rounds at each step. `close tol a b` says they are equal up to a small relative difference `tol`, in every number, also inside lists and records. The same kind of law checks that a computation on the GPU gives the answers of the plain one.
""")
l.code("""
meanSimple xs := sum xs / length xs
meanRunning xs := foldl (\\m x -> m + x / length xs) 0 xs
law sameMean (xs : List Num where length it > 0) :
  close 1e-9 (meanRunning xs) (meanSimple xs)
""")
l.md("""
## How the random values are chosen

* Numbers are whole numbers and simple fractions (halves and quarters). Simple fractions avoid rounding errors that would hide real failures, or invent false ones.
* They start small and grow during the 300 tests, so a failure is often found among small values first.
* Common troublemakers come up often: 0, 1, −1, ½.
* Lists have up to eight elements, and are sometimes empty.
* A number whose condition gives bounds, such as `(z : Num where it > 0 && it < 0.01)`, is drawn inside them, even when the bounds name earlier parameters (`it > l`).
* Values that do not meet a law's conditions are skipped, and do not count among the 300.

## In short

| result | what to do |
|---|---|
| `proved` | nothing: it holds for every value |
| `held for 300 random values` | trust it as much as tests deserve; a proof may come from rewriting it, or from a signature with a fact |
| `fails for …` | the counterexample is real: fix the code, or add the condition the rule needs |

Laws and facts in types work together: a law proved here is a rule a reader no longer has to take on trust.
""")

out = sys.argv[1]
json.dump(notebook(p.cells), open(os.path.join(out, "proofs.ipynb"), "w"), indent=1, ensure_ascii=False)
json.dump(notebook(l.cells), open(os.path.join(out, "laws.ipynb"), "w"), indent=1, ensure_ascii=False)
print(len(p.cells), len(l.cells))
