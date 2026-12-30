// 3D views: layers drawn in a scene you can turn, like chart's layers in a plot.
//
//   scene [ points3 .x .y .z stars, path3 .x .y .z orbit ] |> titled "…" ""
//
// A scene is a View, so titled, size and the axis labels work on it, and ui.view shows it in an app.
// Layers: points (one colour, by group, or by a number), paths, surfaces z = f x y, and meshes of
// triangles with a value at each point (colour). isosurface makes a mesh from a 3D grid (grids
// module): the surface where the values cross a level, by marching tetrahedra.
// The runtime turns layers into plain arrays (rt.sceneData); scene-render.ts draws them with three.js.

/** name, type, implementation: added to the builtins (module space) */
export const SPACE_BUILTINS: [string, string, string][] = [
  ['scene', 'List Layer -> View', 'ls=>({$scene:true,layers:ls,o:{}})'],
  [
    'points3',
    '(r -> Num<u>) -> (r -> Num<u>) -> (r -> Num<u>) -> List r -> Layer',
    'x=>y=>z=>rs=>$rt.layer("points3",rs,{x,y,z})'
  ],
  [
    'points3By',
    '(r -> Num<u>) -> (r -> Num<u>) -> (r -> Num<u>) -> (r -> g) -> List r -> Layer',
    'x=>y=>z=>g=>rs=>$rt.layer("points3",rs,{x,y,z,g})'
  ],
  [
    'points3Colored',
    '(r -> Num<u>) -> (r -> Num<u>) -> (r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer',
    'x=>y=>z=>c=>rs=>$rt.layer("points3",rs,{x,y,z,c})'
  ],
  [
    'path3',
    '(r -> Num<u>) -> (r -> Num<u>) -> (r -> Num<u>) -> List r -> Layer',
    'x=>y=>z=>rs=>$rt.layer("path3",rs,{x,y,z})'
  ],
  [
    'surface',
    '(Num<u> -> Num<v> -> Num<w>) -> Num<u> -> Num<u> -> Num<v> -> Num<v> -> Layer',
    'f=>a=>b=>c=>d=>$rt.sp.surface(f,a,b,c,d)'
  ],
  // a mesh: points, triangles (three point numbers, counted from 0) and a value at each point, for colour
  [
    'mesh',
    '{ points : List { x : Num<u>, y : Num<u>, z : Num<u> }, triangles : List { a : Num, b : Num, c : Num }, values : List Num<v> } -> Layer',
    'm=>$rt.layer("mesh",[],{},{m})'
  ],
  [
    'isosurface',
    'Num<v> -> Grid c Num<v> -> { points : List { x : Num, y : Num, z : Num }, triangles : List { a : Num, b : Num, c : Num }, values : List Num<v> }',
    'l=>g=>$rt.sp.iso(l,g)'
  ],
  ['colorLabel', 'Str -> View -> View', 't=>$rt.opt("colorLabel",t)'],
  ['palette', 'Str -> View -> View', 'p=>$rt.opt("palette",p)'],
  // the diameter of points, in screen pixels (by default 3, or 2 for more than 5000 points)
  ['pointSize', 'Num -> View -> View', 's=>$rt.opt("pointSize",s)']
];

export const SPACE_NAMES = SPACE_BUILTINS.map(b => b[0]);

/** runtime: rt.sp (surface sampling, isosurfaces) and rt.sceneData (layers to plain arrays) */
export { SPACE_RUNTIME } from './runtime/text.js';
