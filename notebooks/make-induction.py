"""Write site/content/induction.ipynb: proofs you write, step by step (equations, by induction)."""
import sys
from nbtools import NB

n = NB()
n.md("""
# Proofs you write: equations, step by step

The [proofs](proofs.ipynb) and [laws](laws.ipynb) notebooks let the compiler find proofs by itself: facts about numbers and lengths, which a solver decides. Some true statements are out of its reach. The [laws](laws.ipynb) notebook ends with one: that the sum of two lists put together is the sum of the first plus the sum of the second. The solver knows nothing about sums of lists, so the law can only be *tested*, on a few hundred random lists:
""")
n.code("""
law sumOfAppend (xs ys : List Num) : sum (append xs ys) == sum xs + sum ys
""")
n.md("""
A test makes a law believable; it doesn't prove it. Here you write the proof, and the compiler checks it: every step, one at a time.

## Statements as types, proofs as programs

In languages with **dependent types** (Agda, Lean, Idris, Coq) a type can speak of values. A statement such as "for every list `xs` and `ys`, `sum (append xs ys)` equals `sum xs + sum ys`" is then a type, and a proof of it is a program of that type: give it any `xs` and `ys`, and it produces a value that shows the equation holds (the [Curry–Howard](curry-howard.ipynb) notebook explains how a value can show a fact). Checking the proof is type checking the program.

quiri already has types that speak of values: `(xs : List a) -> List a where length it == length xs` says something about every list. A `proof` goes further: its statement is an equation for every value of its parameters, and its body is a program by cases, whose recursion is a proof by induction. It reads as a chain of equal terms, the way you would write it on paper.

## Step 1: a proof by cases

`xs` is either the empty list `[]`, or a first element `x` followed by the rest of the list, `[x, ..rest]`. A proof by cases proves the equation for each:
""")
n.code("""
proof sumOfAppend (xs ys : List Num) : sum (append xs ys) == sum xs + sum ys
  | [] ->
      sum (append [] ys)
      == sum ys
      == sum [] + sum ys
  | [x, ..rest] ->
      sum (append [x, ..rest] ys)
      == sum [x, ..append rest ys]
      == x + sum (append rest ys)
      == x + (sum rest + sum ys)
      == sum [x, ..rest] + sum ys
""")
n.md("""
The compiler says why each step follows. Every step uses exactly one thing:

* **a definition**, unfolded once: `append [] ys` is `ys`, and `append [x, ..rest] ys` is `[x, ..append rest ys]`; `sum []` is `0`, and `sum [x, ..rest]` is `x + sum rest`. The library's `sum`, `length`, `append`, `map` and `reverse` are known by such equations, and so is every function of your own written with a `match`;
* **arithmetic**: `0 + sum ys` is `sum ys`, and `x + (a + b)` is `(x + a) + b`;
* **the induction hypothesis**: in the case `[x, ..rest]`, the statement itself, for `rest`. The step `x + sum (append rest ys) == x + (sum rest + sum ys)` uses it;
* **a proof above**, which the next steps show.

Using the statement while proving it is not circular, because it is used only for `rest`, which is shorter than `xs`. The case `[]` holds; so does the case of one element, which uses it for `[]`; then two elements, and so on: every list. Read as a program, the case `[x, ..rest]` calls the proof itself on `rest`, a recursive call on a smaller list, which is why such a program finishes.

## Step 2: a step that does not follow

A step that skips too much, or is wrong, is caught where it is. This proof, about lengths, jumps two steps at once in the case `[x, ..rest]`, so it fails on purpose:
""")
n.code("""
proof lengthOfAppend (xs ys : List Num) : length (append xs ys) == length xs + length ys
  | [] -> length (append [] ys) == length ys == length [] + length ys
  | [x, ..rest] ->
      length (append [x, ..rest] ys)
      == 1 + length (append rest ys)
      == 1 + (length rest + length ys)
      == length [x, ..rest] + length ys
""")
n.md("""
The message names the step and what one step may do. `append [x, ..rest] ys` must first become `[x, ..append rest ys]`; only then does the definition of `length` apply. With that step in between, the proof holds:
""")
n.code("""
proof lengthOfAppend (xs ys : List Num) : length (append xs ys) == length xs + length ys
  | [] -> length (append [] ys) == length ys == length [] + length ys
  | [x, ..rest] ->
      length (append [x, ..rest] ys)
      == length [x, ..append rest ys]
      == 1 + length (append rest ys)
      == 1 + (length rest + length ys)
      == length [x, ..rest] + length ys
""")
n.md("""
Asking for each step on its own is what makes a proof readable: a reader can check each line, as the compiler did. It is also why a proof written by someone else, or by an AI, needs no trust: if it is accepted, every line follows from the one before.

## Step 3: proofs build on proofs

That reversing a list twice gives back the list takes four small proofs, each using the ones before it. First, that appending the empty list changes nothing, and that appending is associative:
""")
n.code("""
proof appendNil (xs : List Num) : append xs [] == xs
  | [] -> append [] [] == []
  | [x, ..rest] ->
      append [x, ..rest] []
      == [x, ..append rest []]
      == [x, ..rest]

proof appendAssoc (xs ys zs : List Num) : append (append xs ys) zs == append xs (append ys zs)
  | [] -> append (append [] ys) zs == append ys zs == append [] (append ys zs)
  | [x, ..rest] ->
      append (append [x, ..rest] ys) zs
      == append [x, ..append rest ys] zs
      == [x, ..append (append rest ys) zs]
      == [x, ..append rest (append ys zs)]
      == append [x, ..rest] (append ys zs)
""")
n.md("""
Then how `reverse` (defined by `reverse [x, ..rest] = append (reverse rest) [x]`) treats two lists put together. The case `[]` uses `appendNil`, and the case `[x, ..rest]` uses `appendAssoc`:
""")
n.code("""
proof reverseAppend (xs ys : List Num) : reverse (append xs ys) == append (reverse ys) (reverse xs)
  | [] ->
      reverse (append [] ys)
      == reverse ys
      == append (reverse ys) []
      == append (reverse ys) (reverse [])
  | [x, ..rest] ->
      reverse (append [x, ..rest] ys)
      == reverse [x, ..append rest ys]
      == append (reverse (append rest ys)) [x]
      == append (append (reverse ys) (reverse rest)) [x]
      == append (reverse ys) (append (reverse rest) [x])
      == append (reverse ys) (reverse [x, ..rest])

proof reverseTwice (xs : List Num) : reverse (reverse xs) == xs
  | [] -> reverse (reverse []) == reverse [] == []
  | [x, ..rest] ->
      reverse (reverse [x, ..rest])
      == reverse (append (reverse rest) [x])
      == append (reverse [x]) (reverse (reverse rest))
      == append (reverse [x]) rest
      == append (append (reverse []) [x]) rest
      == append (append [] [x]) rest
      == append [x] rest
      == [x, ..append [] rest]
      == [x, ..rest]
""")
n.md("""
## Step 4: a faster program, proved to compute the same

`reverse` as defined above appends at every step, which is slow for long lists. The usual fast version moves elements one by one onto an accumulator. It is a different program, and the question is whether it computes the same thing for every list:
""")
n.code("""
revOnto xs acc := match xs with
  | [] -> acc
  | [x, ..rest] -> revOnto rest [x, ..acc]

fastReverse xs := revOnto xs []

fastReverse [1, 2, 3, 4]
""")
n.md("""
The proof needs a statement about `revOnto` with any accumulator. In the case `[x, ..rest]`, the induction hypothesis is used with the accumulator `[x, ..acc]`: the hypothesis holds for `rest` and *every* value of the other parameters, so it can be used with a different one.
""")
n.code("""
proof revOntoIsReverse (xs acc : List Num) : revOnto xs acc == append (reverse xs) acc
  | [] -> revOnto [] acc == acc == append [] acc == append (reverse []) acc
  | [x, ..rest] ->
      revOnto [x, ..rest] acc
      == revOnto rest [x, ..acc]
      == append (reverse rest) [x, ..acc]
      == append (reverse rest) [x, ..append [] acc]
      == append (reverse rest) (append [x] acc)
      == append (append (reverse rest) [x]) acc
      == append (reverse [x, ..rest]) acc
""")
n.md("""
A proof without cases is a single chain, from one side of the equation to the other:
""")
n.code("""
proof fastReverseIsReverse (xs : List Num) :
  fastReverse xs
  == revOnto xs []
  == append (reverse xs) []
  == reverse xs
""")
n.md("""
Now `fastReverse` can replace `reverse` anywhere, with a proof rather than a test that they agree.

## Step 5: your own types

Induction works on any type of your own with constructors. A tree is a leaf, or a node with a tree on each side; mirroring swaps the sides. In the case of a node, the induction hypothesis holds for both subtrees, `l` and `r`:
""")
n.code("""
type Tree = Leaf | Node Tree Num Tree

mirror t := match t with
  | Leaf -> Leaf
  | Node l v r -> Node (mirror r) v (mirror l)

size t := match t with
  | Leaf -> 0
  | Node l v r -> size l + 1 + size r

proof mirrorTwice (t : Tree) : mirror (mirror t) == t
  | Leaf -> mirror (mirror Leaf) == mirror Leaf == Leaf
  | Node l v r ->
      mirror (mirror (Node l v r))
      == mirror (Node (mirror r) v (mirror l))
      == Node (mirror (mirror l)) v (mirror (mirror r))
      == Node l v (mirror (mirror r))
      == Node l v r

proof sizeMirror (t : Tree) : size (mirror t) == size t
  | Leaf -> size (mirror Leaf) == size Leaf
  | Node l v r ->
      size (mirror (Node l v r))
      == size (Node (mirror r) v (mirror l))
      == size (mirror r) + 1 + size (mirror l)
      == size r + 1 + size l
      == size (Node l v r)
""")
n.md("""
## What a proof may use, and what it may not

A step may unfold a definition once, in either direction, use the induction hypothesis or a proof above, and do arithmetic; and it may do one such thing on each side of the step. Arithmetic is exact: sums, differences and products of numbers and terms, and division by a number. Some definitions are not used, because their equations would not be safe:

* **a function that might not finish**: one that calls itself on something other than a part of what it matches. `f x := f x + 1` would give `f x == f x + 1`, and from it `0 == 1`. A function that calls itself only on `rest`, or on the parts of a constructor, finishes, so its equations are safe;
* **a case that overlaps an earlier one**: in `match xs with | [x] -> 1 | [x, ..rest] -> 2`, the second case holds only for lists of two or more, not for every list `[x, ..rest]`;
* **cases with conditions** (`| x if x > 0 -> …`).

These proofs are deliberately narrow: each is an equation, a chain of steps that the verifier checks one at a time, by induction over lists or your own types. In a proof assistant such as Lean, a statement can be any proposition (an inequality, "for every … there is …", a property of a function), induction works over every inductive type with any statement as the hypothesis, and the proof is a program whose type is the statement, re-checked by a small kernel. The [Curry–Howard](curry-howard.ipynb) notebook compares the two in more detail.

As in the rest of quiri, numbers are reasoned about exactly, without rounding: a proof about `x + (y + z) == (x + y) + z` is a proof about numbers, which floating point follows only approximately.

## In short

| | |
|---|---|
| `proof name (xs ys : List Num) : a == b` | the statement: an equation for every value of the parameters |
| `\\| [] -> a0 == … == b0` | a case: a chain of equal terms for that form of the first list parameter |
| `\\| [x, ..rest] -> …` | the case that may use the induction hypothesis, for `rest` |
| `\\| Node l v r -> …` | cases of your own type: the hypothesis holds for its parts of the same type |
| `proof name (xs : List Num) : a == t1 == … == b` | a proof without cases: one chain |
| `[x, ..rest]` | a list with first element `x`, also in ordinary code |

A proof is checked when its cell runs and can be used by every proof after it. Each line of the output says what justified that step.

Next: [curry-howard.ipynb](curry-howard.ipynb) shows why a proof can be a program at all, with ordinary types: every type is a statement, and every program a proof of it.
""")
print(n.write(sys.argv[1]), 'cells')
