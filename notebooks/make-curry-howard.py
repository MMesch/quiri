"""Write site/content/curry-howard.ipynb: propositions as types, programs as proofs (after proofs and induction)."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Curry–Howard: every type is a statement, every program a proof

The [proofs](proofs.ipynb) notebook let the compiler prove facts about values, and [induction](induction.ipynb) let you write proofs step by step. Both rest on one old observation, found by Haskell Curry in the 1930s and William Howard in 1969, and now the basis of proof assistants like Lean, Coq and Agda:

> **A type is a statement. A program of that type is a proof of it. Checking the program's type is checking the proof.**

This notebook shows the correspondence with ordinary quiri types, before any facts about numbers: the plain logic of *and*, *or*, *if … then*, *true*, *false* and *not*. Nothing new is added to the language. Every proof below is a function, and the type checker is the proof checker.
""")
n.md(r"""
## What "evidence" means here

In school logic a statement is simply true or false. Here a statement counts as true when you can **show** it, by handing over something that demonstrates it. That something is called the **evidence**.

A train ticket is a good picture. "I have a seat on the 9:00 train to Paris" is shown by the ticket: give it to the conductor and the claim is settled. Without a ticket, nothing shows it.

For types, the evidence is simply **a value of the type**. The type `Num` says "there is a number", and `3` shows it. A record type says "there is something with these fields", and a record that has them shows it. Here is the ticket as a type and a value; the compiler checks that the value really fits the type, as a conductor checks the ticket:
""")
n.code(r"""
seat : { train : Str, car : Num, place : Num }
seat := { train = "9:00 to Paris", car = 7, place = 42 }
""")
n.md(r"""
So **proving a statement means writing a value of its type**, and the type checker confirms the proof. A type that has no values at all is a statement that can never be shown; Step 5 makes one.

Statements like `Num` are easy: you just write a value. Logic starts with type variables. A letter such as `a` stands for a statement we know nothing about, so its evidence can't be made from nothing. A program can only pass on, combine or take apart evidence it is given. That is why every proof below is a function: it says what you can show *if* you are handed evidence for something else.

## Step 1: implication is a function

Read a type variable such as `a` as a statement that may be true or false: "it rains", "the street is wet". A value of type `a` is the evidence that `a` holds, as above.

A function of type `a -> b` turns any evidence for `a` into evidence for `b`. That is exactly what **"if a, then b"** means. So the arrow is implication, and a function is a proof of one.

The simplest true statement of this kind is "if a, then a". Its proof hands back the evidence it is given:
""")
n.code(r"""
identity : a -> a
identity x := x
""")
n.md(r"""
Two more. "If a, then (if b, then a)": having `a`, extra evidence for `b` changes nothing. And the chain rule of logic, the **syllogism**: if b implies c, and a implies b, then a implies c. Its proof is function composition:
""")
n.code(r"""
konst : a -> b -> a
konst x y := x

chain : (b -> c) -> (a -> b) -> a -> c
chain f g x := f (g x)
""")
n.md(r"""
Below each definition the compiler prints the type it checked, which is the statement proved. The letters may come out renamed: `a`, `b` and `c` are only names.

`chain`'s printed type also has an `<e>` that the signature doesn't. In quiri a function's type says which **effects** calling it may have, such as failing or printing (the [effects](effects.ipynb) notebook explains them). An arrow written without effects, as in `chain`'s signature, means "with any effects": `chain` will take a function that may fail as readily as one that can't. It does nothing itself, but it calls `f` and `g`, so calling `chain` does whatever they do. `<e>` names that unknown set of effects, as `a` names an unknown type, and the printed type shows it passing through: if `f` and `g` may do *e*, so may `chain f g x`.

For logic the pure reading is the one that matters: a proof that may fail halfway proves nothing. To accept only functions with **no effects at all**, write `<>` after the arrow. Given a function that may fail, `pureChain` is refused:
""")
n.code(r"""
pureChain : (b -> <> c) -> (a -> <> b) -> a -> c
pureChain f g x := f (g x)
""")
n.md(r"""
**Using** an implication is calling the function. The rule logicians call *modus ponens* ("from a, and a implies b, conclude b") is function application:
""")
n.code(r"""
modusPonens : (a -> b) -> a -> b
modusPonens f x := f x
""")
n.md(r"""
## Step 2: a signature is a claim, and the compiler holds you to it

A type variable in a signature means **any type at all**: `a -> b` claims "from any a, I can give you any b", whatever a and b are. That is a false statement (it would mean everything follows from everything), so no honest program has that type. Try to cheat by handing back the argument, and the compiler refuses. **This cell fails on purpose:**
""")
n.code(r"""
anything : a -> b
anything x := x
""")
n.md(r"""
The definition does have a type, `a -> a`, but that is a smaller claim than the signature makes: it only works when a and b are the same. A proof of a weaker statement is not a proof of a stronger one.

The same happens when a proof uses something about one particular type. "From any a, an a" cannot be proved by adding 1, because that only works for numbers (**this cell fails on purpose too**):
""")
n.code(r"""
sameThing : a -> a
sameThing x := x + 1
""")
n.md(r"""
## Step 3: *and* is a pair

Evidence for "a and b" is evidence for a together with evidence for b: a record with both. Given it, either half follows; and "and" can be turned around:
""")
n.code(r"""
first : { left : a, right : b } -> a
first p := p.left

turnAround : { left : a, right : b } -> { left : b, right : a }
turnAround p := { left = p.right, right = p.left }
""")
n.md(r"""
Here is the theorem the correspondence is named for, in a way. "If a and b, then c" says the same as "if a, then (if b, then c)". The two directions of that equivalence are the programs called `uncurry` and `curry`, after Haskell Curry:
""")
n.code(r"""
uncurry : (a -> b -> c) -> { left : a, right : b } -> c
uncurry f p := f p.left p.right

curry : ({ left : a, right : b } -> c) -> a -> b -> c
curry f x y := f { left = x, right = y }
""")
n.md(r"""
Proofs are programs, so they run. Given evidence, they compute evidence. Here a two-argument function is turned into one that takes a pair, and back:
""")
n.code(r"""
area w h := w * h
byPair := uncurry area
{ pair = byPair { left = 3, right = 4 }, back = curry byPair 3 4 }
""")
n.md(r"""
## Step 4: *or* is a choice

Evidence for "a or b" is evidence for one of the two, together with which one it is. That is a type with two constructors. quiri has none built in for this, so here it is:
""")
n.code(r"""
type Or a b = Left a | Right b

orTurnAround : Or a b -> Or b a
orTurnAround e := match e with
  | Left x -> Right x
  | Right y -> Left y
""")
n.md(r"""
**Using** an "or" means handling both cases, which is what a `match` does. The compiler checks that no case is missing, so a proof cannot forget one. Logicians call this *proof by cases*: if a implies c, and b implies c, then "a or b" implies c:
""")
n.code(r"""
byCases : (a -> c) -> (b -> c) -> Or a b -> c
byCases f g e := match e with
  | Left x -> f x
  | Right y -> g y
""")
n.md(r"""
"And" and "or" combine as in school algebra, where `×` distributes over `+`: "a and (b or c)" implies "(a and b) or (a and c)". The proof takes the choice apart and puts it together again:
""")
n.code(r"""
distribute : { left : a, right : Or b c } -> Or { left : a, right : b } { left : a, right : c }
distribute p := match p.right with
  | Left y -> Left { left = p.left, right = y }
  | Right z -> Right { left = p.left, right = z }
""")
n.md(r"""
The resemblance to algebra is not an accident. Count the values of a type: a pair of a and b has (values of a) × (values of b), and an `Or a b` has (values of a) + (values of b). So records are also called **product types** and types like `Or` **sum types**, and laws such as `a × (b + c) = a × b + a × c` hold for types too, as the program above shows.

## Step 5: *true*, *false* and *not*

**True** is a statement with evidence that costs nothing. Any type with a value will do; `()` is the simplest. **False** is a statement with no evidence at all: a type that has no values. Here is one: to make a `Never`, you would already need a `Never`, so no value of it can ever be made.
""")
n.code(r"""
type Never = Never Never
""")
n.md(r"""
From false, anything follows (logicians say *ex falso quodlibet*). The proof is a function that can never be called, because nobody can give it a `Never`:
""")
n.code(r"""
fromFalse : Never -> a
fromFalse n := match n with
  | Never m -> fromFalse m
""")
n.md(r"""
**Not a** means "a leads to a contradiction": `a -> Never`. With that, two classic theorems have short proofs. If a holds, then "not a" cannot hold. And if a implies b, then "not b" implies "not a" (the *contrapositive*):
""")
n.code(r"""
notNot : a -> (a -> Never) -> Never
notNot x notX := notX x

contrapositive : (a -> b) -> (b -> Never) -> a -> Never
contrapositive f notB x := notB (f x)
""")
n.md(r"""
## Step 6: what cannot be proved this way

Some statements of classical logic have no program. The best known is the **law of the excluded middle**: "a or not a", for every a. As a type, `Or a (a -> Never)`. A program of that type would have to decide, for any statement whatever, which half holds, and hand over the evidence. There is no general way to do that, and so no program. Trying `Left` needs an `a` out of nothing, and trying `Right` needs a refutation of any a. **This cell fails on purpose:**
""")
n.code(r"""
excludedMiddle : Or a (a -> Never)
excludedMiddle := Left 0
""")
n.md(r"""
The logic of programs is **constructive**: proving "a or b" means saying which one, with evidence. What it can prove is "not not (a or not a)", the statement that excluded middle can never be refuted. The proof is short but clever: given a refutation `k`, it offers `Right`, and if that answer is ever used with an `a`, it goes back and answers `Left` with that `a` instead:
""")
n.code(r"""
notNotExcludedMiddle : (Or a (a -> Never) -> Never) -> Never
notNotExcludedMiddle k := k (Right (\x -> k (Left x)))
""")
n.md(r"""
## Step 7: the honest catch, and why proofs check for a smaller case

There is one way to write a program of any type: let it call itself forever. quiri's types accept this one, because a type says what a function returns *if* it returns:
""")
n.code(r"""
loop : a -> b
loop x := loop x
""")
n.md(r"""
Its type claims everything follows from everything, but `loop` never produces evidence: calling it runs forever. A program that never finishes proves nothing. Proof assistants refuse such definitions by checking that every recursive call is on a smaller piece of the input, so every proof finishes. (Do not run `loop 1`: it never stops.)

That is the check you met in the [induction](induction.ipynb) notebook. In a `proof`, the induction hypothesis may only be used for `rest`, which is shorter than `xs`. Seen through Curry–Howard, a proof by induction is a recursive function, and the induction hypothesis is its recursive call, allowed only on a smaller list so that the function finishes. The proofs there are programs too, of types that speak of values ("for every xs and ys, this equation holds"), which is what dependent types add.

## How far this goes: what a proof assistant like Lean adds

Everything above is **propositional logic**: statements built from *and*, *or*, *not* and *if … then*, about statements left open (the type variables). That is as far as ordinary types go. The statements mathematics is made of speak about values: "for every whole number n, n + 0 = n", "this list is sorted", "there is a prime larger than n". To write those as types, a type must be able to mention values. That is what **dependent types** do, in languages such as Lean, Agda, Coq and Idris:

| | quiri's types | Lean |
|---|---|---|
| "for every statement a" | a type variable | `∀ (a : Prop)` |
| "for every number n" | not a type; a `proof` or a `law` states it (see [induction](induction.ipynb), [laws](laws.ipynb)) | `∀ (n : Nat), n + 0 = n`, a type like any other |
| "there is an x with …" | not expressible | `∃ x, …`: a pair of a value and a proof about it |
| equality | `==` is a function that returns a `Bool` | `a = b` is a type; its values are proofs, such as `rfl` |
| sizes in types | `Vec n a`, `Size n`: linear arithmetic, solved automatically (see [units and sizes](units.ipynb)) | any value, compared by computing with your own functions |
| programs that never finish | accepted (Step 7), except in `proof` | every definition must be shown to finish, or marked `partial` and kept out of proofs |
| excluded middle | not provable (Step 6) | not provable in the constructive core either; available as an axiom (`Classical.em`) for classical proofs |
| who checks a proof | the type checker, the solver and the verifier, all part of the compiler | a small kernel that re-checks every proof term, so a bug elsewhere cannot make a false proof pass |
| what you write | rarely a type; the compiler infers them | the statements, and proofs where the automation (`simp`, `omega`, `decide` …) does not find one |

In Lean, then, the proofs of the [induction](induction.ipynb) notebook would be ordinary functions whose types are the equations: `xs ++ [] = xs` is a type, and a proof of it is a recursive function on `xs` that returns evidence of equality. The library Mathlib proves a large part of undergraduate and research mathematics this way.

quiri takes a different trade. It keeps types that are inferred and checked automatically, adds the pieces of dependency that scientific code needs most (sizes and units in types, facts in refinements), and lets a solver prove what it can and check the rest when the code runs. It cannot express most of mathematics as types; it can check everyday numerical code without asking you to write proofs.

## The dictionary

| Logic | Types | Programs |
|---|---|---|
| statement a | type `a` | |
| proof of a | value of type `a` | a program that computes it |
| if a then b | `a -> b` | a function |
| using an implication (modus ponens) | applying a function | `f x` |
| a and b | `{ left : a, right : b }` | a record (a product) |
| a or b | `Or a b` | a choice of constructor (a sum) |
| proof by cases | `match` with every case | the compiler checks none is missing |
| true | `()` | the value `()` |
| false | `Never`, a type with no values | none exists |
| not a | `a -> Never` | |
| for every statement a | a type variable in a signature | the compiler holds it fixed |
| proof by induction | recursion on a smaller piece | the recursive call is the hypothesis |
| checking a proof | type checking | |

Next: the [proofs](proofs.ipynb) and [laws](laws.ipynb) notebooks go back to statements about values, which the compiler proves with a solver; the [induction](induction.ipynb) notebook to proofs you write.
""")
print(n.write(sys.argv[1]), 'cells')
