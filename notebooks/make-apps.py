"""Write site/content/apps.ipynb: apps in qurio (the ui module), in a notebook and outside it."""
import sys
from nbtools import NB

n = NB()
n.md("""
# Apps: init, update, view

A notebook is good for working something out. To let someone else explore the result, with buttons and sliders instead of code, you want an app. In qurio an app is three ordinary functions, in the style of the language Elm:

* **init**: the state when the app starts, a value like any other;
* **update**: given a message (what the person did) and the state, the next state;
* **view**: given the state, what to show, including controls that send messages.

Everything about the state is typed and pure, so update can be tested, given laws and explained like any function. Only the drawing is not qurio's: React draws the view. An app shows here in the notebook, and `qurio build` turns the same code into a web page of its own (the end of this notebook).
""")
n.code("""
import ui
import chart
import frames (readCsv)
import stats (mean, sd, correlation)
import units (second)
""")
n.md("""
## Step 1: a counter

The messages are a type of their own, one constructor for each thing the person can do. `update` says what each one does to the state, here a number:
""")
n.code("""
type Msg = Add Num | Reset

update msg n := match msg with
  | Add k -> n + k
  | Reset -> 0
""")
n.md("""
The view is built from functions in `ui`. A control takes the message to send: `ui.button "+1" (Add 1)` sends `Add 1` when tapped, and `ui.slider` sends a message made from the value it is moved to, so it takes a function from a number to a message (`Add` is one). The types check that every control sends a `Msg`.
""")
n.code("""
view n := ui.card "Counter"
  [ ui.stat "The count" n,
    ui.row [ui.button "+1" (Add 1), ui.button "+10" (Add 10), ui.button "Reset" Reset] ]

counter := ui.app { init = 0, update = update, view = view }
counter
""")
n.md("""
Tap the buttons: each tap runs `update`, then `view`, and the card is drawn again. The app keeps its own state; the notebook's values do not change.

Because update is a plain function, what the app does can be checked without tapping anything:
""")
n.code("""
update Reset (update (Add 10) (update (Add 1) 0))
""")
n.md("""
## Step 2: an explorer for real data

A bigger app: the Palmer penguins, filtered by island, species and body mass, with the measurements to compare chosen by name. The state is a record; each message changes one field of it.
""")
n.code("""
all <- readCsv "penguins.csv"
penguins := all |> filter (not (isNaN .bill_length_mm || isNaN .body_mass_g))

type Choice = Island Str | Species Str | MinMass Num | Across Str | Up Str | Rows Bool

start := { island = "All", species = "All", minMass = 2.5, x = "Bill length", y = "Flipper length", rows = false }

choose msg s := match msg with
  | Island v  -> { s with island = v }
  | Species v -> { s with species = v }
  | MinMass v -> { s with minMass = v }
  | Across v  -> { s with x = v }
  | Up v      -> { s with y = v }
  | Rows v    -> { s with rows = v }
""")
n.md("""
The measurement a name stands for, the penguins that pass the filters, and the straight line that fits best. `fit` returns `None` when there are too few penguins: `correlation` and `sd` need at least two values, and the types say so, so the app has to decide what to show then.
""")
n.code("""
measures := ["Bill length", "Bill depth", "Flipper length", "Body mass"]

pick name p := match name with
  | "Bill length"    -> p.bill_length_mm
  | "Bill depth"     -> p.bill_depth_mm
  | "Flipper length" -> p.flipper_length_mm
  | _                -> p.body_mass_g / 1000

unitOf name := if name == "Body mass" then "kg" else "mm"

matches choice v := choice == "All" || choice == v

chosen s := penguins |> filter (matches s.island .island && matches s.species .species && .body_mass_g / 1000 >= s.minMass)

fit xs ys :=
  if length xs > 1 && length ys == length xs then
    let b = correlation xs ys * sd ys / sd xs in
    Some { a = mean ys - b * mean xs, b = b, r = correlation xs ys }
  else None
""")
n.md("""
The view: controls at the side (on a phone they fold under a "Controls" bar), numbers and charts in the middle.
""")
n.code("""
explore s :=
  let ps = chosen s in
  let xs = map (pick s.x) ps in
  let ys = map (pick s.y) ps in
  let dots = chart.pointsBy (pick s.x) (pick s.y) (.species) ps in
  let numbers = match fit xs ys with
    | Some f -> [ ui.stat "Penguins" (length ps), ui.stat "Correlation" (fmt 2 f.r),
                  ui.stat ("Slope (" ++ unitOf s.y ++ " per " ++ unitOf s.x ++ ")") (fmt 2 f.b) ]
    | None   -> [ ui.stat "Penguins" (length ps), ui.note "Too few penguins to fit a line." ] in
  let lines = match fit xs ys with
    | Some f -> [dots, chart.curve (f.a + f.b * it) (minimum xs) (maximum xs)]
    | None   -> [dots] in
  ui.page "Palmer penguins"
    [ ui.choose "Island" ["All", "Biscoe", "Dream", "Torgersen"] s.island Island,
      ui.choose "Species" ["All", "Adelie", "Chinstrap", "Gentoo"] s.species Species,
      ui.slider "Body mass at least (kg)" 2.5 6.5 s.minMass MinMass,
      ui.choose "Across" measures s.x Across,
      ui.choose "Up" measures s.y Up,
      ui.toggle "Show the penguins" s.rows Rows ]
    (concat [
      [ ui.grid numbers,
        ui.card (s.y ++ " against " ++ s.x)
          [ ui.view (chart.plot lines |> chart.xLabel (s.x ++ " (" ++ unitOf s.x ++ ")") |> chart.yLabel (s.y ++ " (" ++ unitOf s.y ++ ")")) ] ],
      if s.rows then [ui.table ps] else [] ])

explorer := ui.app { init = start, update = choose, view = explore }
explorer
""")
n.md("""
## Step 3: talking to the world

So far update only computed the next state. An app also needs things that are not pure computation: a random number, a timer, a file fetched from the web. In qurio such a thing is a **command**: a value that says what to do. With `ui.program`, update returns the next state *and* a command; the app carries the command out and sends what came of it back, as a message.

* `ui.random Rolled`: draw a number between 0 and 1, then send `Rolled` with it;
* `ui.after (1 * second) Tick`: wait, then send `Tick`;
* `ui.fetchText url Got Failed`, `ui.fetchCsv url like Got Failed`, `ui.fetchJson url like Got Failed`: fetch a file (a name in this folder, or a web address) and send `Got` with what came, or `Failed` with why not. The rows of a CSV, or a JSON value, must have the shape of `like` (an example, such as the data loaded at the start); if they do not, `Failed` says what differs;
* `ui.now Time`: read the clock; `ui.batch [c1, c2]`: both; `ui.none`: nothing. `ui.only s` is a state with no command.
""")
n.code("""
type Roll = RollDice | Rolled Num | Auto Bool | Tick

roll msg s := match msg with
  | RollDice -> { state = s, cmd = ui.random Rolled }
  | Rolled r -> ui.only { s with die = 1 + floor (6 * r), rolls = s.rolls + 1 }
  | Auto on  -> { state = { s with auto = on }, cmd = if on then ui.after (1 * second) Tick else ui.none }
  | Tick     -> if s.auto then { state = s, cmd = ui.batch [ui.random Rolled, ui.after (1 * second) Tick] } else ui.only s

dice := ui.program {
  init = { die = 1, rolls = 0, auto = false },
  start = ui.none,
  update = roll,
  view = \\s -> ui.card "Dice"
    [ ui.row [ui.stat "The die" s.die, ui.stat "Rolls" s.rolls],
      ui.row [ui.button "Roll" RollDice],
      ui.toggle "Roll every second" s.auto Auto ] }
dice
""")
n.md("""
update stays a pure function: it does not roll the die, it asks for a roll. So it can still be called and checked like any function, and what it asks for shows as a value:
""")
n.code("""
roll RollDice { die = 1, rolls = 0, auto = false }
""")
n.md("""
`ui.kept "name" app` keeps an app's state in the browser between visits, under that name (a kept state that no longer has the shape of init, because the program changed, is ignored). The built penguins explorer keeps its filters this way.
""")
n.md("""
## What `ui` has

| | |
|---|---|
| `ui.app { init, update, view }` | an app |
| `ui.page title controls content` | a page: controls at the side, content in the middle |
| `ui.card title items`, `ui.grid items`, `ui.row items`, `ui.column items` | grouping and layout |
| `ui.stat label value`, `ui.text s`, `ui.heading s`, `ui.note s` | numbers and words |
| `ui.chart layers`, `ui.view chart` | a chart (from the `chart` module) |
| `ui.table rows` | a table of records (the first 200) |
| `ui.slider label lo hi value toMsg` | a number between lo and hi (with units, if lo and hi have them) |
| `ui.choose label options value toMsg` | one of a few strings (buttons, or a list when there are many) |
| `ui.toggle label on toMsg`, `ui.button label msg`, `ui.textbox label text toMsg` | the other controls |
| `ui.program { init, start, update, view }` | an app whose update returns `{ state, cmd }` |
| `ui.random`, `ui.after`, `ui.now`, `ui.fetchText`, `ui.fetchCsv`, `ui.fetchJson`, `ui.batch`, `ui.none`, `ui.only` | commands |
| `ui.kept name app` | keep the state between visits |

Everything a control sends is a message of the app's type, checked when the code is compiled. An element shown on its own (`ui.card "x" [ui.stat "n" 3]`) is drawn too, without an app around it.

## Outside the notebook

The same code runs from a terminal with the `qurio` command (in the kernel package):

```
qurio run   analysis.qr          run a program and print what it shows
qurio check analysis.qr          check types, units, proofs and laws; print only problems
qurio build penguins.qr          make a web page of the program's app
```

`qurio build` shows the program's `main`, so a program for it ends with `main := ui.app { … }`. The page compiles the program in the browser, reads its data files from the same folder, and needs no server of its own. A program can be split into files: `import measures` reads `measures.qr` next to it, and its names are then `measures.pick` and so on, like a library module's.
""")
print(n.write(sys.argv[1]), 'cells')
