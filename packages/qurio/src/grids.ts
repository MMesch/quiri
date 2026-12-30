// Grids: multidimensional arrays whose dimensions have names, like xarray's DataArray.
//
//   temp : Grid { lat : Num, lon : Num, time : Num } Num<K>
//
// The record in the type lists the dimensions and the type of each one's coordinates; the second
// argument is the type of the values. Operations name a dimension with an accessor (.time), and the
// checker turns that label into an ordinary type: reduce .time removes `time` from the record, so a
// dimension that does not exist is a type error. combine lines two grids up by name and broadcasts
// over the dimensions only one of them has.
//
// Zarr: writeZarr stores grids as a Zarr v3 group (one array per variable and per coordinate, with
// dimension_names and consolidated metadata, as xarray writes them). readZarr opens a Zarr v3 or v2
// store and gives Stored grids: their coordinates are read, their values are not. select and pick
// narrow a Stored grid without reading anything; load reads only the chunks the selection touches.
// Chunks may be uncompressed or gzip/zlib compressed (the browser decompresses them).

/** name, type, implementation: added to the builtins (module grids) */
export const GRID_BUILTINS: [string, string, string][] = [
  ['gridOf', 'r -> (c -> <e> a) -> <e> Grid c a', 'r=>f=>$rt.g.gridOf(r,f)'],
  ['fromTable', '(row -> c) -> (row -> a) -> List row -> Grid c a', 's=>v=>rs=>$rt.g.fromTable(s,v,rs)'],
  ['cells', 'Grid c a -> List { at : c, value : a }', 'g=>$rt.g.cells(g)'],
  ['values', 'Grid c a -> List a', 'g=>$rt.g.need(g).data.slice()'],
  ['sizes', 'Grid c a -> List { dim : Str, size : Num }', 'g=>g.dims.map(d=>({dim:d,size:g.coords[d].length}))'],
  ['mapGrid', '(a -> <e> b) -> Grid c a -> <e> Grid c b', 'f=>g=>$rt.g.mapGrid(f,g)'],
  ['combine', '(a -> b -> <e> d) -> Grid c a -> Grid c b -> <e> Grid c d', 'f=>a=>b=>$rt.g.combine(f,a,b)'],
  ['reduce', '(r -> t) -> (List a -> <e> b) -> Grid c a -> <e> Grid c b', 'd=>f=>g=>$rt.g.reduce(d,f,g)'],
  ['select', '(r -> t) -> (t -> <e> Bool) -> Grid c a -> <e> Grid c a', 'd=>p=>g=>$rt.g.select(d,p,g)'],
  ['pick', '(r -> t) -> t -> Grid c a -> Grid c a', 'd=>v=>g=>$rt.g.pick(d,v,g)'],
  ['coords', '(r -> t) -> Grid c a -> List t', 'd=>g=>$rt.g.coordsOf(d,g)'],
  ['load', 'Stored c a -> <IO> Promise (Grid c a)', 'g=>$rt.g.load(g)'],
  ['readZarr', 'Str -> <IO> Promise Js', 'p=>$rt.g.readZarr(p)'],
  ['writeZarr', 'Str -> r -> <IO> Promise Str', 'p=>r=>$rt.g.writeZarr(p,r)'],
  // the checker wraps each grid given to writeZarr with its unit, taken from its type (a name no program can write)
  ['$unitsAttr', 'Str -> a -> a', 'u=>g=>g&&g.$grid?Object.assign({},g,{units:u}):g']
];

/** the grid functions whose first argument names a dimension (.time) */
export const DIMENSION_FNS = ['reduce', 'select', 'pick', 'coords'];

/** Units in Zarr attributes (CF conventions) that map onto SI units in types, value unchanged. */
export const CF_UNITS: Record<string, string> = {
  K: 'K',
  degK: 'K',
  kelvin: 'K',
  Kelvin: 'K',
  m: 'm',
  meter: 'm',
  metre: 'm',
  s: 's',
  kg: 'kg',
  'm s-1': 'm/s',
  'm/s': 'm/s',
  'm s**-1': 'm/s',
  Pa: 'Pa',
  'kg m-2': 'kg/m^2',
  'W m-2': 'W/m^2',
  'W/m^2': 'W/m^2',
  'kg m-3': 'kg/m^3'
};

/** The runtime: rt.g (evaluated in the page with the rest of the runtime). No template literals here. */
export { GRID_RUNTIME } from './runtime/text.js';
