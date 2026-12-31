"""Write site/content/effects.ipynb: what effects are, how they combine, and how they relate to monads."""
import sys
from nbtools import NB

n = NB()
n.md(r"""
# Effects: how they combine

The [tour](intro.ipynb) showed effects one at a time: `print` does `IO`, `safeDiv` may `Fail`, `launch` asks the `World` for gravity. Real code does several at once. This notebook answers the questions that come up next:

* What happens to the type when a function does two effects?
* Why does doing a failing thing *twice* not give some doubly-failing type?
* Are effects monads? If so, why is there no `bind`, no `lift`, no monad transformer?
* Does it matter in which order the effects are handled?
* What else can handlers do: keep state, give reproducible random numbers, try every possibility?

One idea per step. You need only the tour.
""")

n.md(r"""
## Step 1: two effects of our own

Two effects, as in the tour. `Fail` stops a computation with a message. `World` answers a question: what is gravity here?
""")
n.code(r"""
effect Fail = Fail : Str -> a
effect World = Gravity : Num where it > 0
""")
n.md(r"""
A function that uses both. Falling from height `h` takes $\sqrt{2h/g}$ seconds, and a negative height is a mistake:
""")
n.code(r"""
fall h := if h < 0 then Fail "below ground" else sqrt (2 * h / Gravity)
""")
n.md(r"""
`fall : Num -> <Fail, World> Num`. The effects **combine as a set**: `fall` may fail, and it asks for gravity. Nobody wrote that down. The compiler found `Fail` and `Gravity` in the body and collected them.

Being a set, the order inside `< >` means nothing: `<Fail, World>` and `<World, Fail>` are the same type. And there is no nesting. One `< >` lists everything a function may do while it runs.
""")

n.md(r"""
## Step 2: effects spread to callers, and that's all

Whoever calls `fall` may do whatever `fall` does. `map` applies it to a list:
""")
n.code(r"""
heights := [1, 20, -3]
""")
n.code(r"""
%type map fall heights
""")
n.md(r"""
`map fall heights : <Fail, World> List Num`. `map` itself only computes, but its type, `(a -> <e> b) -> List a -> <e> List b`, says "I do whatever the function I'm given does". Here `e` is `Fail, World`, so mapping `fall` over a list may fail and asks for gravity.

Still one set, not "a list of things that may fail". Mapping three falls doesn't give three layers of `Fail`.
""")

n.md(r"""
## Step 3: handlers take effects away, one at a time

A handler removes one effect from the set. Here are the two from the tour: `orNone` for `Fail`, and `earth`, which answers every question about gravity with 9.81:
""")
n.code(r"""
orNone := handler
  | return x -> Some x
  | Fail msg -> None

earth := handler
  | Gravity -> resume 9.81
""")
n.md(r"""
`%type` shows what's left after each handler:
""")
n.code(r"""
%type fall 10
%type earth (fall 10)
%type orNone (fall 10)
%type earth (orNone (fall 10))
""")
n.md(r"""
Read it down the list:

| expression | effects left | value |
|---|---|---|
| `fall 10` | `<Fail, World>` | `Num` |
| `earth (…)` | `<Fail>` | `Num` |
| `orNone (…)` | `<World>` | `Opt Num` |
| both | none | `Opt Num` |

Each handler takes its own effect out of the set and leaves the others alone. A set in a signature says exactly which effects a function may have, and no list at all means none. That doesn't keep it apart from other effects: `fall` says `<Fail, World>`, and it can still be used inside code that also prints, whose set takes `fall`'s in. Where a function passes on the effects of a function it is given, a name like `e` carries them: `orNone : (\-> <Fail | e> a) -> <e> Opt a` says that whatever else the computation does, the result still does. Without the `e`, as in `(\-> <Fail> a)`, only computations that do nothing but fail would be accepted, and a parameter written `(a -> b)` takes pure functions only. Only when the set is empty (or holds just `IO`, which the notebook itself handles) can a cell run:
""")
n.code(r"""
earth (orNone (fall 10))
""")

n.md(r"""
## Step 4: why `twice` doesn't nest

Here is the question that puzzles most people who know monads. `twice f x` applies `f` twice:
""")
n.code(r"""
twice f x := f (f x)
""")
n.md(r"""
`twice : (a -> <e> a) -> a -> <e> a`. If `f` may fail, `twice f` may fail. Not "fail, twice wrapped", just fail. Try it with a function that halves even numbers and fails on odd ones:
""")
n.code(r"""
halve x := if x % 2 == 0 then x / 2 else Fail "odd"

[orNone (twice halve 12), orNone (twice halve 6)]
""")
n.md(r"""
12 → 6 → 3 works. 6 → 3 → fail stops at the second step.

The reason: **an effect describes what happens while the code runs. It isn't wrapped around the result.** `halve 12` *is* the number 6. Its type, `<Fail> Num`, adds that it might never get there. Halving twice is still a computation that gives a number or stops along the way, so its type is the same.

Compare a type that *is* a wrapper: `Opt`. Here is the same halving, returning `None` for odd numbers instead of failing:
""")
n.code(r"""
halveOpt x := if x % 2 == 0 then Some (x / 2) else None
""")
n.md(r"""
`halveOpt : Num -> Opt Num`. The result is a box that may be empty. Now `twice` no longer fits, because the second call would get a box where it expects a number. The next cell fails on purpose:
""")
n.code(r"""
twice halveOpt 12
""")
n.md(r"""
"expected `Num -> Num`, found `Num -> Opt Num`". To chain functions returning `Opt`, you open the box yourself: if there is a value, pass it on; if not, stay empty. That helper is called `andThen` (Haskell calls it `>>=`, "bind"):
""")
n.code(r"""
thenOpt f o := match o with
  | Some x -> f x
  | None -> None

twiceOpt f x := thenOpt f (f x)

[twiceOpt halveOpt 12, twiceOpt halveOpt 6]
""")
n.md(r"""
Same results, but you had to write the plumbing, and you'd need it again for every function that chains `Opt`s.
""")

n.md(r"""
## Step 5: are effects monads?

Underneath, yes. "May fail" is the same idea as `Opt`. "Asks for gravity" is a function waiting for a number (the *reader* monad). Printing is the `IO` monad. Each effect has a monad behind it, and a handler says what it means, for example by turning `<Fail> a` into `Opt a`, as `orNone` does.

The difference is who writes the plumbing:

| | monads (Haskell, PureScript) | effects (quiri, Koka) |
|---|---|---|
| a function that may fail | `Num -> Maybe Num` | `Num -> <Fail> Num` |
| using its result | `x <- halve n` or `>>=` | just use it: `halve (halve n)` |
| doing it twice | needs `>>=` | `twice halve` |
| meaning chosen | by the type you return | by the handler you run it in |

With effects you write the code as if nothing could go wrong, and the language does the binding for you. The type still records everything that can happen, so nothing is hidden from the reader.

That is also why there is no nesting. `Opt (Opt Num)` exists because boxes can hold boxes. An effect set has nothing to nest. The one place nesting appears is when you *delay* code without running it. A computation that, when run, gives back another computation:
""")
n.code(r"""
%type \-> \-> fall 1
""")
n.md(r"""
`\-> \-> <Fail, World> Num`: two delays, two `\->`. That's honest nesting. Nothing has happened yet, and running it twice is up to you.
""")

n.md(r"""
## Step 6: different effects compose for free

With monads, combining "may fail" with "reads a setting" needs a third construction: a *monad transformer* stack, `ReaderT Env Maybe`, plus `lift` to reach the inner monad, plus a decision about which goes on the outside. Every library has to agree on the stack.

With effects there is nothing to build. `fall` already does both. Add a third effect, a log of notes, and nothing about the first two changes:
""")
n.code(r"""
effect Log = Note : Str -> Unit

fallLogged h := Note ("falling from " ++ show h); fall h
""")
n.md(r"""
`fallLogged : Num -> <Log, Fail, World> Num`. A handler for `Log` that prints each note, then continues with `resume ()`:
""")
n.code(r"""
printNotes := handler
  | Note msg -> print ("note: " ++ msg); resume ()
""")
n.md(r"""
Its type, `(\-> <Log, IO | e> a) -> <IO | e> a`, says: give me a computation that logs (and maybe more), and I'll give you one that prints instead (and still does the rest). Now stack all three handlers. The type checker makes sure every effect is handled by someone:
""")
n.code(r"""
earth (printNotes (orNone (fallLogged 5)))
""")
n.md(r"""
No `lift`, no transformer stack. Each handler picks out its own effect by name, wherever it sits in the set.
""")

n.md(r"""
## Step 7: where the handler goes matters

The handlers don't care about each other's order. **Where a handler is placed** still changes the meaning, and the types show it. Back to `map fall heights`, with a negative height in the list. Put `orNone` *around* the whole map:
""")
n.code(r"""
earth (orNone (map fall heights))
""")
n.md(r"""
`None`: one failure stops everything, so the answer is "no list". Now put `orNone` *inside*, around each fall:
""")
n.code(r"""
earth (map (\h -> orNone (fall h)) heights)
""")
n.md(r"""
Three answers, one of them `None`. The first has type `Opt (List Num)`, the second `List (Opt Num)`. Same pieces, different meaning, and the type says which one you have.
""")

n.md(r"""
## Step 8: a handler can do effects too

A handler clause is ordinary code, so it can do effects of its own. `printNotes` printed. This handler answers the question "what is gravity?" by failing, for code that should never ask:
""")
n.code(r"""
noPlanet := handler
  | Gravity -> Fail "no planet chosen"
""")
n.md(r"""
`noPlanet : (\-> <World, Fail | e> a) -> <Fail | e> a`: it takes `World` away and adds a `Fail` of its own. Whoever catches that failure must sit *outside* `noPlanet`. Put `orNone` outside, and the failure is caught:
""")
n.code(r"""
orNone (noPlanet (fall 10))
""")
n.md(r"""
Now swap them, with `orNone` inside. The failure comes from `noPlanet`'s clause, which runs where `noPlanet` stands, outside the `orNone`. So nothing catches it. The type shows this before anything runs:
""")
n.code(r"""
%type noPlanet (orNone (fall 10))
""")
n.md(r"""
`<Fail> Opt Num`: a `Fail` is still left over. Running it is an error, which the compiler reports before the code starts. The next cell fails on purpose:
""")
n.code(r"""
noPlanet (orNone (fall 10))
""")
n.md(r"""
Same two handlers, swapped: one order handles everything, the other leaves an effect unhandled, and the types show the difference.
""")

n.md(r"""
# Part 2: handlers that do more

So far each clause did one of two things: answer and continue (`resume v` as its last step), or stop (no `resume`, so its value becomes the handler's result, like `orNone`'s `None`). Two more abilities open up much more:

* a handler can **keep state** between operations;
* a clause can use `resume` **anywhere**: more than once, or with work left after it.

## Step 9: a handler that keeps state

`handler (s = start)` gives the handler a variable `s`, visible in every clause. `resume v with s = e` continues the computation with `v` *and* a new value for `s`. Here is a counter: an effect with two operations, `Get` and `Put`, and a handler that keeps the number:
""")
n.code(r"""
effect State =
  | Get : Unit -> Num
  | Put : Num -> Unit

counter start := handler (s = start)
  | return x -> { value = x, final = s }
  | Get _ -> resume s
  | Put n -> resume () with s = n

tick _ := Put (Get () + 1)
""")
n.md(r"""
`counter : Num -> (\-> <State | e> a) -> <e> { final : Num, value : a }`: start from a number, run a computation that uses `State`, and get its value together with the final count. The code that ticks never sees where the number lives:
""")
n.code(r"""
counter 10 (tick (); tick (); Get () * 100)
""")

n.md(r"""
## Step 10: random numbers you can reproduce

The same idea gives random numbers that come out the same every time you run the notebook. The effect asks for a number between 0 and 1. The handler keeps a *seed* and moves it on with each draw. This uses the "minimal standard" generator of Park and Miller: multiply by 16807 and keep the remainder after dividing by 2³¹ − 1:
""")
n.code(r"""
effect Random = Draw : Unit -> Num

seeded seed := handler (s = seed)
  | Draw _ -> resume (s / 2147483647) with s = 16807 * s % 2147483647
""")
n.md(r"""
A classic Monte Carlo estimate of π: throw points into the unit square, and count how many land inside the quarter circle. That fraction approaches π/4.
""")
n.code(r"""
inside _ := let x = Draw () in let y = Draw () in x ^ 2 + y ^ 2 < 1

estimatePi : (n : Num where it > 0) -> <Random> Num
estimatePi n := 4 * length (filter inside (range 0 n)) / n
""")
n.md(r"""
`estimatePi : … -> <Random> Num`: the type says it uses random numbers, and nothing in it says where they come from. That is the handler's job. The same seed gives the same estimate, and another seed gives another:
""")
n.code(r"""
[seeded 42 (estimatePi 20000), seeded 42 (estimatePi 20000), seeded 7 (estimatePi 20000)]
""")
n.md(r"""
A reader can rerun this and get your numbers exactly, or swap the seed to see how much the answer moves. Nothing had to pass a random generator from function to function.
""")

n.md(r"""
## Step 11: a trace next to the result

A handler can also *collect*. Here `Note` records a line, and the handler keeps the lines and returns them with the result. That's a record of what the computation did, which a reader can check:
""")
n.code(r"""
effect Log = Note : Str -> Unit

traced := handler (log = [])
  | return x -> { value = x, log = log }
  | Note m -> resume () with log = append log [m]
""")
n.code(r"""
stopping v := Note ("speed " ++ show v ++ " m/s"); let d = v ^ 2 / (2 * 7) in Note ("braking distance " ++ fmt 1 d ++ " m"); d

traced (map stopping [10, 20, 30])
""")
n.md(r"""
Earlier, `printNotes` handled the same `Log` effect by printing. The code that writes notes doesn't change: the handler decides whether they're printed, collected, or ignored.
""")

n.md(r"""
## Step 12: now the order of handlers changes the result

With state, the order of two handlers changes the *answer*, not just the type. A computation ticks and then fails. Put the counter *inside* `orNone`: the failure throws the counter away with everything else:
""")
n.code(r"""
orNone (counter 0 (tick (); Fail "stop"))
""")
n.md(r"""
Put the counter *outside*: `orNone` catches the failure inside it, and the tick that happened before is kept:
""")
n.code(r"""
counter 0 (orNone (tick (); Fail "stop"))
""")
n.md(r"""
`None` versus `{ value = None, final = 1 }`. When a computation fails, are its changes rolled back? That's often hard to see in other languages. Here you choose it by where you put the handler, and the types (`Opt …` versus `{ value : Opt …, … }`) show which you chose.
""")

n.md(r"""
## Step 13: resume twice, to try every possibility

`resume` is an ordinary function inside a clause, so a clause can call it twice. This handler answers "true or false?" with *both*, and collects the results of each:
""")
n.code(r"""
effect Choose = Flip : Unit -> Bool

allResults := handler
  | return x -> [x]
  | Flip _ -> append (resume true) (resume false)
""")
n.code(r"""
allResults ({ first = Flip (), second = Flip () })
""")
n.md(r"""
Two flips, four outcomes. The code that flips is written as if there were one answer; the handler runs the rest of it once for each.

The same trick computes probabilities exactly. A coin that comes up true with probability `q` is answered both ways, and each branch's results are weighted by its chance:
""")
n.code(r"""
effect Coin = Coin : Num -> Bool

enumerate := handler
  | return x -> [{ p = 1, value = x }]
  | Coin q -> append (map ({ it with p = q * .p }) (resume true)) (map ({ it with p = (1 - q) * .p }) (resume false))

chance v outcomes := sum (map .p (filter (.value == v) outcomes))
""")
n.md(r"""
How many heads in three fair tosses? The model is one line, and the distribution comes out exactly, with no sampling:
""")
n.code(r"""
heads := enumerate (length (filter (it) [Coin 0.5, Coin 0.5, Coin 0.5]))

map (chance it heads) [0, 1, 2, 3]
""")

n.md(r"""
## Step 14: search

Resuming once per item in a list, plus `Fail` to throw away dead ends, gives backtracking search. `Pick xs` answers with each element of `xs` in turn. `guard c` fails unless `c` holds:
""")
n.code(r"""
effect Pick = Pick : List a -> a

solutions := handler
  | return x -> [x]
  | Pick xs -> concat (map (resume it) xs)

failAsEmpty := handler
  | return x -> [x]
  | Fail _ -> []

guard c := if c then () else Fail "no"
""")
n.md(r"""
Right triangles with whole-number sides up to 20, written as the question itself: pick a, b and c, and keep those where a² + b² = c²:
""")
n.code(r"""
triangles n := concat (solutions (failAsEmpty (let a = Pick (range 1 n) in
  let b = Pick (range a n) in
  let c = Pick (range b n) in
  guard (a ^ 2 + b ^ 2 == c ^ 2);
  { a = a, b = b, c = c })))

triangles 21
""")

n.md(r"""
## Step 15: how it runs, and what it costs

A clause that only answers or stops compiles to a plain JavaScript call, so `counter`, `seeded` and `traced` cost almost nothing, however often they're used.

A clause that uses `resume` any other way needs "the rest of the computation" as something it can call. quiri gets it by **replay**. The handler records every answer the computation receives. To resume, it runs the computation again from the start, feeds back the recorded answers, then continues with the new one. Printing during replay is skipped, so nothing appears twice:
""")
n.code(r"""
allResults (print "choosing"; let x = Flip () in print ("got " ++ show x); x)
""")
n.md(r"""
"choosing" appears once, although the computation ran twice. Replay is only correct because quiri functions are pure: given the same answers, a computation takes exactly the same steps. That's a guarantee the type system already gives.

The cost: each resume reruns the computation up to that point. That's fine for choices, probabilities and searches of notebook size, and for up to about a thousand resumes in a row. To collect a long stream of values, keep them in the handler (Step 11) instead of using `append [x] (resume ())`. One caution: a JavaScript function with `IO` called inside such a computation is called again on replay.

## In short

| you write | the type | it means |
|---|---|---|
| `Fail "…"` and `Gravity` in one function | `<Fail, World>` | effects combine as a set; order and repetition don't matter |
| `map f xs` | `<e> List b` | a function passed in brings its effects along |
| `orNone (e)` | `Fail` removed | a handler takes its own effect away, leaves the rest; its argument is delayed for you, because its type asks for `\-> …` |
| `twice halve 12` | `<Fail> Num` | effects describe running code, not boxes, so they don't nest |
| `\-> \-> e` | `\-> \-> <E> a` | nesting appears only when code is delayed |
| handler outside vs inside `map` | `Opt (List a)` vs `List (Opt a)` | placement chooses the meaning |
| `handler (s = 0)`, `resume v with s = e` | | a handler that keeps state |
| `resume` twice, or with work after it | | try every possibility; runs by replay |
| `%type e` | `<E> t` | the effects an expression still has |
""")
print(n.write(sys.argv[1]), 'cells')
