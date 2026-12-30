// The ui module: apps in the style of Elm. An app is three plain functions:
//
//   init    the state when the app starts
//   update  a message and the state give the next state
//   view    the state gives what to draw: Html m, whose controls send messages of type m
//
//   type Msg = Pick Str | SetMass Num<g>
//   update msg s := match msg
//     Pick x    -> { s with set species = x }
//     SetMass x -> { s with set minMass = x }
//   view s := ui.page "Penguins" [ui.choose "Species" names s.species Pick, …] [ui.chart […]]
//   main := ui.app { init = start, update = update, view = view }
//
// The state and the messages are ordinary typed values, so update can be tested, given laws and
// explained with %why like any function; only the drawing is not qurio's (React draws it: ui-render.ts).
// Elements are plain objects {$ui: kind, …}; what a table or a stat shows is turned into text here, and
// a chart into its Vega-Lite spec, so the renderer needs nothing from the runtime.

export const UI_BUILTINS: [string, string, string][] = [
  ['ui.text', 'Str -> Html m', 't=>({$ui:"text",t})'],
  ['ui.heading', 'Str -> Html m', 't=>({$ui:"heading",t})'],
  ['ui.note', 'Str -> Html m', 't=>({$ui:"note",t})'],
  ['ui.column', 'List (Html m) -> Html m', 'xs=>({$ui:"column",xs})'],
  ['ui.row', 'List (Html m) -> Html m', 'xs=>({$ui:"row",xs})'],
  ['ui.grid', 'List (Html m) -> Html m', 'xs=>({$ui:"grid",xs})'],
  ['ui.card', 'Str -> List (Html m) -> Html m', 't=>xs=>({$ui:"card",t,xs})'],
  ['ui.stat', 'Str -> a -> Html m', 'l=>v=>({$ui:"stat",l,t:$rt.ui.text(v)})'],
  ['ui.chart', 'List Layer -> Html m', 'ls=>({$ui:"chart",spec:$rt.ui.spec($rt.chart(ls))})'],
  [
    'ui.view',
    'View -> Html m',
    'c=>c&&c.$scene?{$ui:"scene",data:$rt.sp.pack($rt.sceneData(c))}:({$ui:"chart",spec:$rt.ui.spec(c)})'
  ],
  ['ui.table', 'List a -> Html m', 'rs=>$rt.ui.table(rs)'],
  [
    'ui.slider',
    'Str -> Num<u> -> Num<u> -> Num<u> -> (Num<u> -> m) -> Html m',
    'l=>lo=>hi=>v=>f=>({$ui:"slider",l,lo,hi,v,f})'
  ],
  ['ui.choose', 'Str -> List Str -> Str -> (Str -> m) -> Html m', 'l=>os=>v=>f=>({$ui:"choose",l,os,v,f})'],
  ['ui.toggle', 'Str -> Bool -> (Bool -> m) -> Html m', 'l=>v=>f=>({$ui:"toggle",l,v,f})'],
  ['ui.button', 'Str -> m -> Html m', 'l=>m=>({$ui:"button",l,m})'],
  ['ui.textbox', 'Str -> Str -> (Str -> m) -> Html m', 'l=>v=>f=>({$ui:"textbox",l,v,f})'],
  // a button that opens a picture from the device (or the camera on a phone), fitted into columns × rows
  // (keeping its shape, centred); the message gets how dark each cell is, 0 to 1, row by row (clear parts count as light)
  // a box of cells in 3D, to turn with a finger: walls (1; the floor is the bottom layer, the ceiling the top one,
  // left out), two kinds of marked cells (2 blue, 3 orange), a glow in the air brighter where glow is higher, and dots
  // a 3D model of named parts to turn with a finger and tap: each part is a shape (sphere, shell, hexagon, pentagon,
  // box, ring6, cylinder, cone, icosahedron, club, boxclub) drawn at each of its instances (position, direction, scale),
  // or a tube along its path; the selected part glows and is labelled; a tap sends the id of the part (or "")
  [
    'ui.model',
    '{ title : Str, parts : List { id : Str, label : Str, colour : Str, shape : Str, size : Num, length : Num, opacity : Num, instances : List { x : Num, y : Num, z : Num, dx : Num, dy : Num, dz : Num, s : Num }, path : List { x : Num, y : Num, z : Num } }, selected : Str, cut : Bool } -> (Str -> m) -> Html m',
    'd=>f=>({$ui:"model",d,f})'
  ],
  [
    'ui.volume',
    '{ columns : Num, rows : Num, layers : Num, cells : List Num, glow : List Num, tint : { red : Num, green : Num, blue : Num }, dots : List { x : Num, y : Num, z : Num } } -> Html m',
    'd=>({$ui:"volume",d})'
  ],
  ['ui.imageInput', 'Str -> Num -> Num -> (List Num -> m) -> Html m', 'l=>c=>r=>f=>({$ui:"imageInput",l,c,r,f})'],
  ['ui.page', 'Str -> List (Html m) -> List (Html m) -> Html m', 't=>side=>xs=>({$ui:"page",t,side,xs})'],
  [
    'ui.app',
    '{ init : s, update : (m -> s -> s), view : (s -> Html m) } -> App',
    'a=>({$app:true,init:a.init,update:a.update,view:a.view})'
  ],
  // an app that talks to the world: update returns the next state and a command (a value that says what to
  // do: fetch a file, wait, read the clock); the app runs the command and sends its result back as a message
  [
    'ui.program',
    '{ init : s, start : Cmd m, update : (m -> s -> { state : s, cmd : Cmd m }), view : (s -> Html m) } -> App',
    'a=>({$app:true,program:true,init:a.init,start:a.start,update:a.update,view:a.view})'
  ],
  ['ui.only', 's -> { state : s, cmd : Cmd m }', 's=>({state:s,cmd:$rt.ui.none})'],
  ['ui.none', 'Cmd m', '$rt.ui.none'],
  ['ui.batch', 'List (Cmd m) -> Cmd m', 'cs=>$rt.ui.batch(cs)'],
  ['ui.after', 'Num<s> -> m -> Cmd m', 't=>m=>$rt.ui.after(t,m)'],
  // the next animation frame (about 60 a second), with the time in seconds: an update that asks again each time animates
  ['ui.nextFrame', '(Num<s> -> m) -> Cmd m', 'f=>$rt.ui.nextFrame(f)'],
  // a grid of numbers drawn as colours (red above zero, blue below, up to range), over a ground map (1 soil, below 1 softer,
  // above 1 rock, 0 a wall), with marks on top; a tap sends its position in cells
  [
    'ui.field',
    '{ columns : Num, values : List Num<u>, range : Num<u>, ground : List Num, marks : List { x : Num, y : Num, kind : Str, label : Str } } -> ({ x : Num, y : Num } -> m) -> Html m',
    'o=>f=>({$ui:"field",o,f})'
  ],
  // a picture made by the program: how red, green and blue each pixel is (0 to 1), row after row, columns wide, with
  // marks on top (as ui.field's); a tap, and a finger dragged across it, send positions in pixels
  [
    'ui.pixels',
    '{ columns : Num, red : List Num, green : List Num, blue : List Num, marks : List { x : Num, y : Num, kind : Str, label : Str } } -> ({ x : Num, y : Num } -> m) -> Html m',
    'o=>f=>({$ui:"pixels",o,f})'
  ],
  ['ui.now', '(Num<s> -> m) -> Cmd m', 'f=>$rt.ui.now(f)'],
  ['ui.random', '(Num -> m) -> Cmd m', 'f=>$rt.ui.random(f)'],
  ['ui.fetchText', 'Str -> (Str -> m) -> (Str -> m) -> Cmd m', 'u=>ok=>no=>$rt.ui.fetch(u,"text",undefined,ok,no)'],
  [
    'ui.fetchCsv',
    'Str -> List r -> (List r -> m) -> (Str -> m) -> Cmd m',
    'u=>like=>ok=>no=>$rt.ui.fetch(u,"csv",like,ok,no)'
  ],
  ['ui.fetchJson', 'Str -> a -> (a -> m) -> (Str -> m) -> Cmd m', 'u=>like=>ok=>no=>$rt.ui.fetch(u,"json",like,ok,no)'],
  // the app's state, kept in the browser between visits (under a name); a kept state that no longer has the
  // shape of init (the program changed) is ignored
  ['ui.kept', 'Str -> App -> App', 'k=>a=>({...a,key:k,conforms:v=>$rt.ui.conforms(v,a.init,"the kept state")})']
];
export const UI_NAMES = UI_BUILTINS.map(b => b[0].slice(3));

/** attached as $rt.ui; no template literals inside */
export { UI_RUNTIME } from './runtime/text.js';
