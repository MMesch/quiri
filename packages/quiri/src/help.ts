// The help texts: %help, and what Shift+Tab shows for operators and keywords.
export const HELP = `quiri: an ML-style language with row-typed records and effects, compiled to JavaScript.

Syntax (part of the language, not library functions)
  xs = [1, 2, 3]                       a definition (its type is shown);  f x y = x * y + 1   a function
  f : Num -> Num                        a signature, on its own line before the definition
  xs = [1, 2, 3] ?   xs = … ??        ? at the end shows the type; ?? the value too (a load, name <- readCsv "f", shows nothing unless asked)
  rows |> filter p ? |> map f ?? |> sum ? or ?? after any step (or inside parentheses): its type, or its value as it passes (a spy)
  (in the editor) each definition's value shows faintly beside its line (%values off hides them; tap one for all of it);
  the step button on a cell runs it one definition at a time; tapping a |> shows what flows into it
  \\x -> x + 1   \\{ x, y } -> x * y   \\-> work ()   functions; \\-> e ignores its argument: a computation run later, with (), or map (\\-> 0) xs
  map (it * 2) xs   filter (.mass > 1) rows   short functions: it is the value, .mass its field
  if c then a else b    match o with | Some x -> x | None -> 0    let x = 1 in x + 1
  f x =            a block: local names on indented lines, then the result
    s = x + 1
    s * s
  type Shape = Circle Num | Rect Num Num        effect State = Get : Num | Put : Num -> Unit   (an effect and its operations)
  orNone = handler | return x -> Some x | Fail m -> None    a handler: a function (\\-> <Fail | e> a) -> <e> Opt a
  counter = handler (s = 0) | Get -> resume s | Put n -> resume () with s = n    a handler that keeps state
  handler | flip _ -> append (resume true) (resume false)    resume anywhere, even twice: runs the rest again (by replay)
  orNone (safeDiv 1 0)   earth = handler | Gravity -> resume 9.81   earth (launch 10)   using a handler: a call (its argument is delayed for you)
  penguins <- readCsv "penguins.csv"    wait for a Promise; data gets its type from its value
  import stats   import stats (mean, sd)   import stats as s   import units (*)     a library module
  import js "simple-statistics" as ss pure     a JS/TS package, typed from its .d.ts
  import geo   geo.make 1   geo.Box 2     your file geo.qi as a module: its names, types and constructors as geo.x
  module geo (Box(..), Shape, make)     (first line of geo.qi) what the file offers; Shape alone is abstract: no constructors outside
  stats.( sd xs / mean xs )             a local open: the module's names, unqualified, inside the parentheses
  %add quiri-sorted@0.1                 a quiri package from npm (quiri.json beside the notebook); then import its modules
  law name (x : Num) : x * x >= 0       a law: proved, or tested on random values
  proof name (xs : List Num) : a == b   an equation you prove step by step, by cases (induction): see induction.ipynb
  class Shape a =                       a class: methods (one per line) and laws that every instance must pass
    area : a -> Num
    law positive x : area x >= 0
  Figure is Shape =                     an instance: the methods for one type; the class's laws are checked for it
    area f = match f with | Circle r -> 3.14 * r ^ 2 | Rect w h -> abs (w * h)
  fmap g c, toList c                  any container (List, Opt, Vec n, your own: T is Mappable / T is Foldable); f a in a type
    is a container f of a's: fmap : (a -> b) -> f a -> f b where f is Mappable
  total : List a -> a where a is Additive   classes after the type (Additive a => … too); x + x gives any Additive type,
    x + 1 a number; a class method in a function used at one type runs that type's instance directly
Vectors: vec [3, 4] : Vec 2 Num; u + v, u - v, 2 * v, v / 2, sum vs; norm v, norm v ^ 2, dot u v (records of numbers add and scale too)
  norm : a -> Num<units a> where a is Normed measures numbers (norm x = abs x), vectors, matrices, records whose fields share units,
    and your own types (T is Normed = norm t = …); units a, in any type, are the units of a's numbers; abs is for numbers only
Lists: [1, 2, 3], xs[0] (from 0), xs[1..3] (1 and 2), xs[2..], xs[..2]; m[i, j], m[i, ..] (a row), m[.., j]; "text"[0..2]
Records: { x = 1, y = 2 }, r.x, { r with x = 5 } (change), { r with +z = 3 } (add), { r with -z } (remove), { r with x = 5, +w = 1, -z }
Tables: a list of records; rs.name is its column (map .name rs), so stats.median planets.moons
Rows: .x is \\r -> r.x (map .name rs); parentheses passed as a function make one: filter (.z > 0 && .sigma > 0) sne,
  each (print (.name ++ ": " ++ show .moons)) rs, map { it with +f = .a * 2 } rs   (it: the whole row)
Effects in types: Str -> <IO> Unit prints; an arrow with no <...> has no effects (a parameter (a -> b) takes pure
  functions only); <Fail | e>: Fail and whatever e stands for (the effects of a function passed in, as in map);
  \\-> <E> a: a computation for later (Unit -> <E> a); effects combine as a set: <Fail, World>; %type shows them

Core (always there): numbers (sqrt exp log pow abs min max floor round sin cos … pi fmt), lists (map filter foldl
  flatMap each length sum range take drop reverse append concat sortBy groupBy unique count any all first last maximum
  minimum head find scanl zipWith zip linspace), vectors (vec norm dot),
  x as km: a quantity shown in a unit you choose (checked to be the same kind; for showing, written last),
  complex numbers (3 + 4i : Complex; re im conj abs phase cis toComplex complex; Complex<m> carries units), text (show split join strLen parseNum), Opt and withDefault, print,
  display, table html markdown, readText, require, toJs fromJs
Modules (import them):
  stats   mean median variance sd quantile correlation
  frames  readCsv parseCsv readColumns rows columns readArrow writeArrow toArrow fromArrow
  chart   plot [line .x .y rs, points, steps, bars, errorBars .x .y .err rs, histogram .x rs, curve f lo hi, band lo hi, heat/diverging .x .y .z rs,
          labels, rules, tiles, shade, guide] |> titled "title" "subtitle" |> xLabel "…" |> logX ; layer |> named "fit"
  units   meter km megaparsec eV speedOfLight planck boltzmann …: Num<m/s^2>; values are SI, so 3 * km, d / megaparsec
          + - and comparisons need the same units; * / ^2 combine them; exp, log, sin need none
  linalg  Matrix m n a, Vec (n + 1) a: matrix matmul mulVec transpose solve outer identity matchSize vhead vtail …
  optics  lens .mu1.e, every, both a b, filtered p, some, at i; compose with >>; view, listOf, set, over
  grids   Grid { lat : Num, lon : Num, month : Num } Num<K>: fromTable gridOf cells values mapGrid; reduce .month mean g,
          select .lon p g, pick .lat 40 g, coords .lat g; combine (-) a b (matched by name); readZarr writeZarr load
  bayes   models: Sample (normal 0 1), flip 0.5, observe (binomial 10 p) 7, condition b  :  \\-> <Sample, Factor> a
          inference: enumerate m, importance n m, rejection n m, mh n m, smc n m, evidence n m -> List { p, value }
          reading results: expect f r, probability p r, resample n r; bernoulli binomial categorical uniformDraw poisson
          uniform normal beta gamma exponential logDensity
  lazy    Seq a, computed as far as needed: iterate f x, unfold, naturals, mapSeq, filterSeq, scanSeq, zipSeq;
          prefix n s, takeWhile p s, firstWhere p s, settle 1e-12 s (the first value that stops changing)
  tables  summarise .species (\\rows -> { n = length rows }) t, tally .island t, innerJoin .id a b, describe t
  space   3D views to turn: scene [points3 .x .y .z rs, path3, surface f x0 x1 y0 y1, mesh m, isosurface level grid] |> palette "inferno"
  ui      apps: ui.app { init, update, view } with ui.page, ui.slider, ui.choose, ui.stat, ui.view, ui.card …; ui.program for commands
  maths   beyond the core's sqrt, exp, log, sin …: maths.gamma, lgamma, digamma, beta, erf, erfc, factorial, choose, gcd, lcm,
          log1p, expm1, log2, cbrt, asinh, acosh, atanh, hypot, clamp lo hi x, lerp a b t, mod a b, sign, trunc, frac,
          radians, degrees, tau, e; maths.( gamma 0.5 + sqrt 2 ) for a formula from one place
  calculus  exact derivatives of any quiri function: derivative f x : Num<v/u> for f : Num<u> -> Num<v>;
          derivative (derivative f) x; gradient f [x, y]; minimize f [x0, y0] (BFGS)
Facts in types: (d : Num != 0), (p : 0 < Num <= 1), (xs : List Num where length xs > 0); bounds on the type, anything else after where
Finding things: %help MODULE lists a module, each function with its type and what it does (%help chart); %help NAME one function;
  %find TYPE the functions of every module that fit a type (%find View -> View: the options of charts and scenes);
  in the editor, after |> the suggestions are the functions that take what flows in
Magics: %types off|on   %units on|off   %notes on|off   %type EXPR   %why NAME (how a value was computed)   %js ITEM   %proofs CODE   %trust (what is proved, checked when it runs, only tested)   %env   %stats   %reset   %help`;

export const OPERATOR_HELP: Record<string, string> = {
  '+': 'a -> a -> a where a is Additive  (numbers with the same units, vectors, matrices, records of numbers, types with an instance)',
  '-': 'a -> a -> a where a is Additive  (like +)',
  '*': 'Num<u> -> Num<v> -> Num<u v>  (units multiply); a number times a vector, matrix or record scales it',
  '/': 'Num<u> -> Num<v> -> Num<u/v>  (units divide); a vector, matrix or record divided by a number',
  '%': 'Num<u> -> Num<u> -> Num<u>  (remainder)',
  '^': 'Num<u> -> Num -> Num<u^n>  (a power; a literal exponent scales the units)',
  '++': 'a -> a -> a where a is Combine  (joins text, lists, and your own types with T is Combine = concatenate …, empty …)',
  '==': 'a -> a -> Bool',
  '!=': 'a -> a -> Bool',
  '<': 'a -> a -> Bool where a is Ordered  (numbers with the same units, text)',
  '>': 'a -> a -> Bool where a is Ordered',
  '<=': 'a -> a -> Bool where a is Ordered',
  '>=': 'a -> a -> Bool where a is Ordered',
  '&&': 'Bool -> Bool -> Bool  (and)',
  '||': 'Bool -> Bool -> Bool  (or)',
  '|>': 'x |> f is f x: pass a value on to a function',
  '>>': 'optic composition: lens .a >> lens .b',
  '=': 'name = value defines a name (f x = … a function); in a record { a = 1 } it gives a field; to compare, write ==',
  '<-': 'name <- promise: waits for a file or a load, then defines the name',
  '->': 'in a function \\x -> body, a type a -> b, or a match arm',
  '\\->':
    'a computation for later: \\-> e (short for \\() -> e) runs e when called; a handler delays its argument for you'
};

export const KEYWORD_HELP: Record<string, string> = {
  if: 'if c then a else b: a when c holds, b otherwise (both of the same type)',
  then: 'part of if c then a else b',
  else: 'part of if c then a else b',
  match: 'match e with | pattern -> result | …: the first pattern that fits',
  with: 'part of match e with …, { r with x = 1 } (a record with x changed), or resume v with s = e',
  let: 'let x = e in body: a local name, in one line; over several lines write x = e on its own line, then the body below it',
  have: 'have x > 0 in body: a fact the solver proves (or checks once when the code runs) and then knows in body',
  in: 'part of let x = e in body (and have fact in body)',
  handler: 'handler | return x -> … | op x -> … resume v: a function that handles an effect',
  resume: 'resume v: continue the handled computation, with v as the answer of the operation',
  class:
    'class C a = methods (one per line, like area : a -> Num) and laws: a family of types that share these methods',
  is: 'T is C = the methods of class C for the type T, one per line; the laws of C are proved or tested for T (in a type: where a is C)',
  effect: 'effect E = Op : T | Other : T2 declares an effect and its operations, like a type and its constructors',
  import:
    'import m, import m as a, import m (x, y), import m (*): use a library module, or your file m.qi beside the notebook',
  module:
    'module m (x, T, U(..)) (first line of m.qi): what the file offers; values need signatures; T without (..) is abstract',
  as: 'import m as a: refer to the module m as a',
  where: 'where …: a fact about a value (a refinement), checked by the compiler or when the code runs',
  law: 'law name (x : T) : fact: a property the compiler proves or tests',
  proof:
    'proof name (xs : List Num) : a == b, then steps a == … == b (by cases | [] -> … | [x, ..rest] -> …): an equation proved step by step, each step checked',
  implies: 'a implies b: if a then b (in facts and laws)',
  type: 'type T = A | B x: a new type with constructors',
  it: 'it: the value a fact is about, the whole row in a row expression, or the value in a short function: map (it * 2) xs'
};
