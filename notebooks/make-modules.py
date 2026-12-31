"""Write site/content/modules.ipynb and the module file beside it, sorted.qi: a file of your own as a
module, its module line, an abstract type, qualified types, import lists and local open."""
import os
import sys
from nbtools import NB

SORTED = """-- Sorted lists: a value of type Sorted is sorted, wherever it came from,
-- because only this file can make one.

module sorted (Sorted, fromList, merge, toList)

type Sorted a = Sorted (List a)

-- a helper: not in the module line, so only this file sees it
ordered xs := sortBy (\\x -> x) xs

-- a list, sorted
fromList : List Num -> Sorted Num
fromList xs := Sorted (ordered xs)

-- two sorted lists as one
merge : Sorted Num -> Sorted Num -> Sorted Num
merge (Sorted xs) (Sorted ys) := Sorted (ordered (append xs ys))

-- the elements, smallest first
toList : Sorted a -> List a
toList (Sorted xs) := xs
"""

n = NB()
n.md("""
# Modules: files of your own

A notebook can use code from a file beside it. The file is a **module**: `import sorted` reads `sorted.qi`, and its definitions are then written with the module's name, `sorted.fromList`, like a library's.

This notebook has such a file next to it, [sorted.qi](sorted.qi). It keeps lists in order:

```
""" + SORTED.strip() + """
```

Its first line of code is its **module line**: `module sorted (Sorted, fromList, merge, toList)`. It lists what other code may use. Everything else in the file, here the helper `ordered`, stays inside it.

Ending an import with `?` shows the line and the types of what the module offers:
""")
n.code("""
import sorted ?
""")
n.code("""
a := sorted.fromList [5, 1, 4]
b := sorted.fromList [3, 2]
sorted.toList (sorted.merge a b)
""")
n.md("""
`merge` takes the two lists apart with the pattern `Sorted xs`, and makes the result with the constructor `Sorted`. Inside the file, the constructor is used like any other.

## An abstract type

The module line lists the type `Sorted`, but not its constructor. Other code can name the type and pass its values around, but it can't make one with the constructor, or take one apart. This cell fails on purpose:
""")
n.code("""
sorted.Sorted [3, 1, 2]
""")
n.md("""
So the only way to get a `Sorted` value is `fromList` or `merge`, and both give a sorted list. A function that takes a `sorted.Sorted Num` can count on its order without checking it. Here the three smallest numbers are the first three:
""")
n.code("""
smallest : sorted.Sorted Num -> List Num
smallest s := take 3 (sorted.toList s)

smallest (sorted.merge a b)
""")
n.md("""
The type is written with its module, `sorted.Sorted`. Two modules can each have a type `Box` and a constructor `Box`: they are `geo.Box` and `shop.Box`, and they don't mix.

A module that wants others to use the constructor too lists the type with `(..)`: `module geo (Box(..), area)`. Then `geo.Box 2` and a `match` on `geo.Box` work outside.

## Names without the module's name

An import list brings names in, types included:
""")
n.code("""
import sorted (Sorted, fromList, toList)

largest : Sorted Num -> List Num
largest s := take 2 (reverse (toList s))

largest (fromList [7, 9, 8, 1])
""")
n.md("""
For one formula, a **local open** is shorter. `sorted.( ... )` reads the module's names inside the parentheses, and only there:
""")
n.code("""
sorted.( toList (merge (fromList [10, 30]) (fromList [20])) )
""")
n.md("""
It works for every module, also the built-in ones and the libraries:
""")
n.code("""
import stats
import units

xs := [2, 4, 4, 5]
summary := stats.( { mean = mean xs, sd = sd xs } )
pace := units.( 10 * km / (52 * minute) )
summary
pace
""")
n.md("""
A name defined inside the parentheses, by a `let` or a function's parameter, still means that local value.

## Writing a module

* A file `name.qi` beside the notebook (or the program) is the module `name`.
* Its module line, `module name (...)`, comes first and names the file's own module. It lists values, types (abstract), and types with `(..)` (with their constructors). Every value it lists needs a written signature: the line is the module's contract.
* Without a module line, every definition is offered, as `name.thing`, and nothing is hidden.
* The libraries `stats`, `lazy` and `bayes` are written the same way: each starts with its module line.
""")

out = sys.argv[1]
print(n.write(out), "cells")
with open(os.path.join(os.path.dirname(os.path.abspath(out)), 'sorted.qi'), 'w') as f:
    f.write(SORTED)
