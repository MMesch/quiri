import { GRID_BUILTINS } from './grids.js';
import { SPACE_BUILTINS } from './space.js';
import { BAYES_BUILTINS, BAYES_PRELUDE } from './bayes.js';
import { UI_BUILTINS } from './ui.js';
import { GPU_BUILTINS } from './gpu.js';
import { CEBRA_BUILTINS } from './cebra.js';
import { AD_BUILTINS, AD_MATH } from './ad.js';
import { TABLE_BUILTINS } from './tables.js';
// The prelude: builtins (quiri type + JS implementation), the runtime library ($rt) and prelude
// definitions written in quiri itself.

/** [name, type, JS implementation (may use $rt)] */
export const BUILTINS: [string, string, string][] = [
  // lists (JS arrays)
  ['map', '(a -> <e> b) -> (xs : List a) -> <e> List b where length it == length xs', 'f=>x=>x.map(v=>f(v))'],
  ['filter', '(a -> <e> Bool) -> (xs : List a) -> <e> List a where length it <= length xs', 'f=>x=>x.filter(v=>f(v))'],
  [
    'foldl',
    '(b -> a -> <e> b) -> b -> List a -> <e> b',
    'f=>z=>x=>{const u=f.u2;return u?x.reduce((a,v)=>u(a,v),z):x.reduce((a,v)=>f(a)(v),z)}'
  ],
  ['flatMap', '(a -> <e> List b) -> List a -> <e> List b', 'f=>x=>x.flatMap(v=>f(v))'],
  ['each', '(a -> <e> Unit) -> List a -> <e> Unit', 'f=>x=>{for(const v of x)f(v)}'],
  ['length', 'List a -> Num where it >= 0', 'x=>x.length'],
  ['sum', 'Additive a => List a -> a', 'x=>x.reduce((a,b)=>a+b,0)'],
  [
    'range',
    '(a : Num) -> (b : Num) -> List (Num where it >= a && it < b) where length it >= b - a',
    'a=>b=>Array.from({length:Math.max(0,b-a)},(_,i)=>a+i)'
  ],
  // the parts of a list from position a up to (not including) b: xs[a..b]; positions outside the list are an error
  [
    'slice',
    '(a : Num) -> (b : Num) -> (xs : List x where a >= 0 && a <= b && b <= length xs) -> List x where length it == b - a',
    'a=>b=>x=>$rt.cut(a,b,x,"a list of")'
  ],
  ['take', '(n : Num) -> (xs : List a) -> List a where length it <= length xs', 'n=>x=>x.slice(0,n)'],
  ['drop', '(n : Num) -> (xs : List a) -> List a where length it <= length xs', 'n=>x=>x.slice(n)'],
  ['reverse', '(xs : List a) -> List a where length it == length xs', 'x=>[...x].reverse()'],
  ['append', '(xs : List a) -> (ys : List a) -> List a where length it == length xs + length ys', 'a=>b=>a.concat(b)'],
  ['concat', 'List (List a) -> List a', 'x=>[].concat(...x)'],
  [
    'sortBy',
    'Ordered b => (a -> <e> b) -> (xs : List a) -> <e> List a where length it == length xs',
    'f=>x=>x.map(v=>[f(v),v]).sort((p,q)=>$rt.ar.lt(p[0],q[0])?-1:$rt.ar.lt(q[0],p[0])?1:0).map(p=>p[1])'
  ],
  [
    'groupBy',
    '(a -> <e> b) -> List a -> <e> List { key : b, rows : List a }',
    'f=>x=>{const m=new Map;for(const v of x){const k=f(v);m.has(k)?m.get(k).push(v):m.set(k,[v])}return[...m].map(([key,rows])=>({key,rows}))}'
  ],
  ['unique', '(xs : List a) -> List a where length it <= length xs', 'x=>[...new Set(x)]'],
  [
    'count',
    '(a -> <e> Bool) -> (xs : List a) -> <e> Num where it >= 0 && it <= length xs',
    'f=>x=>x.filter(v=>f(v)).length'
  ],
  ['any', '(a -> <e> Bool) -> List a -> <e> Bool', 'f=>x=>x.some(v=>f(v))'],
  ['all', '(a -> <e> Bool) -> List a -> <e> Bool', 'f=>x=>x.every(v=>f(v))'],
  ['first', '(xs : List a where length xs > 0) -> a', 'x=>x[0]'],
  ['last', '(xs : List a where length xs > 0) -> a', 'x=>x[x.length-1]'],
  [
    'maximum',
    'Ordered a => (xs : List a where length xs > 0) -> a',
    'x=>x.reduce((a,b)=>typeof a==="number"||typeof a==="string"?(b>a?b:a):($rt.ar.lt(a,b)?b:a))'
  ],
  [
    'minimum',
    'Ordered a => (xs : List a where length xs > 0) -> a',
    'x=>x.reduce((a,b)=>typeof a==="number"||typeof a==="string"?(b<a?b:a):($rt.ar.lt(b,a)?b:a))'
  ],
  [
    'nth',
    '(xs : List a) -> (i : Num where it >= 0 && it < length xs) -> a',
    'xs=>i=>{if(!(Number.isInteger(i)&&i>=0&&i<xs.length))throw new Error("nth: position "+i+" in a list of "+xs.length+" (positions count from 0)");return xs[i]}'
  ],
  ['head', 'List a -> Opt a', 'x=>x.length?$rt.Some(x[0]):$rt.None'],
  [
    'find',
    '(a -> <e> Bool) -> List a -> <e> Opt a',
    'f=>x=>{for(const v of x)if(f(v))return $rt.Some(v);return $rt.None}'
  ],
  [
    'scanl',
    '(b -> a -> <e> b) -> b -> (xs : List a) -> <e> List b where length it == length xs + 1',
    'f=>z=>x=>{const r=[z],u=f.u2;let a=z;for(const v of x){a=u?u(a,v):f(a)(v);r.push(a)}return r}'
  ],
  [
    'zipWith',
    '(a -> b -> <e> c) -> (xs : List a) -> (ys : List b) -> <e> List c where length it <= length xs && length it <= length ys',
    'f=>a=>b=>{const u=f.u2;return a.slice(0,b.length).map(u?(v,i)=>u(v,b[i]):(v,i)=>f(v)(b[i]))}'
  ],
  [
    'linspace',
    '(lo : Num<u>) -> (hi : Num<u> where it >= lo) -> (n : Num where it >= 2) -> List (Num<u> where it >= lo && it <= hi) where length it == n',
    'a=>b=>n=>Array.from({length:Math.max(0,Math.floor(n))},(_,i)=>a+(b-a)*i/(n-1))'
  ],
  ['zip', 'List a -> List b -> List { fst : a, snd : b }', 'a=>b=>a.slice(0,b.length).map((fst,i)=>({fst,snd:b[i]}))'],
  // numbers
  ['sqrt', '(x : Num<u^2> where x >= 0) -> Num<u> where it >= 0 && (x > 0 implies it > 0)', 'Math.sqrt'],
  ['abs', '(x : Num<u>) -> Num<u> where it >= 0 && (it == x || it == 0 - x)', 'Math.abs'],
  // a number set by a slider: `t := slider 0 9 3` is 3, and its cell shows a slider that writes the number back into
  // the cell and runs it again (the session shows it: sliderOf)
  ['slider', 'Num<u> -> Num<u> -> Num<u> -> Num<u>', 'lo=>hi=>v=>v'],
  // equal up to a relative tolerance in every number (through lists, records, ...): for laws that compare two ways
  // of computing the same thing with floating point (a fast version against a simple one, the GPU against the CPU)
  ['close', 'Num -> a -> a -> Bool', 'tol=>a=>b=>$rt.close(tol,a,b)'],
  ['round', 'Num -> Num', 'Math.round'],
  ['floor', 'Num -> Num', 'Math.floor'],
  ['ceil', 'Num -> Num', 'Math.ceil'],
  [
    'log',
    '(x : Num where x > 0) -> Num where (x > 1 implies it > 0) && (x < 1 implies it < 0) && (x >= 1 implies it >= 0)',
    'Math.log'
  ],
  ['exp', '(x : Num) -> Num where it > 0 && it >= 1 + x', 'Math.exp'],
  ['pow', 'Num -> Num -> Num', 'a=>b=>a**b'],
  [
    'min',
    '(a : Num<u>) -> (b : Num<u>) -> Num<u> where it <= a && it <= b && (it == a || it == b)',
    'a=>b=>Math.min(a,b)'
  ],
  [
    'max',
    '(a : Num<u>) -> (b : Num<u>) -> Num<u> where it >= a && it >= b && (it == a || it == b)',
    'a=>b=>Math.max(a,b)'
  ],
  ['sin', 'Num -> Num where it >= 0 - 1 && it <= 1', 'Math.sin'],
  ['cos', 'Num -> Num where it >= 0 - 1 && it <= 1', 'Math.cos'],
  ['tan', 'Num -> Num', 'Math.tan'],
  ['atan', 'Num -> Num', 'Math.atan'],
  ['atan2', 'Num -> Num -> Num', 'y=>x=>Math.atan2(y,x)'],
  ['asin', '(Num where it >= 0 - 1 && it <= 1) -> Num', 'Math.asin'],
  ['acos', '(Num where it >= 0 - 1 && it <= 1) -> Num', 'Math.acos'],
  ['sinh', 'Num -> Num', 'Math.sinh'],
  ['cosh', 'Num -> Num where it >= 1', 'Math.cosh'],
  ['tanh', 'Num -> Num where it > 0 - 1 && it < 1', 'Math.tanh'],
  ['log10', '(Num where it > 0) -> Num', 'Math.log10'],
  ['pi', 'Num where it > 3.14 && it < 3.15', 'Math.PI'],
  ['isNaN', 'Num<u> -> Bool', 'Number.isNaN'],
  ['fmt', 'Num -> Num -> Str', 'd=>x=>x.toFixed(d)'],
  // strings and booleans
  ['show', 'a -> Str', 'v=>$rt.show(v)'],
  ['join', 'Str -> List Str -> Str', 's=>x=>x.join(s)'],
  ['split', 'Str -> Str -> List Str', 's=>x=>x.split(s)'],
  ['strLen', 'Str -> Num where it >= 0', 's=>s.length'],
  [
    'charAt',
    '(s : Str) -> (i : Num where it >= 0 && it < strLen s) -> Str',
    's=>i=>s[$rt.ix(i,s,"a text of")]'
  ],
  [
    'substring',
    '(a : Num) -> (b : Num) -> (s : Str where a >= 0 && a <= b && b <= strLen s) -> Str',
    'a=>b=>s=>$rt.cut(a,b,s,"a text of")'
  ],

  ['parseNum', 'Str -> Num', 'Number'],
  ['not', 'Bool -> Bool', 'b=>!b'],
  ['require', 'Bool -> Str -> Unit', 'b=>m=>{if(!b)throw new Error(m)}'],
  // the host (IO)
  ['print', 'a -> <IO> Unit', 'v=>$rt.io(()=>{$rt.out.print(v)})'],
  ['display', 'View -> <IO> Unit', 'v=>$rt.io(()=>{$rt.out.display(v)})'],
  ['readText', 'Str -> <IO> Promise Str', 'p=>$rt.io(()=>$rt.out.read(p))'],
  ['readCsv', 'Str -> <IO> Promise Js', 'p=>$rt.out.read(p).then($rt.csv)'],
  ['parseCsv', 'Str -> Js', 's=>$rt.csv(s)'],
  ['fromJs', 'Js -> a', 'v=>v'],
  ['toJs', 'a -> Js', 'v=>v'],
  // views
  ['html', 'Str -> View', 's=>({$view:"text/html",v:s})'],
  ['markdown', 'Str -> View', 's=>({$view:"text/markdown",v:s})'],
  ['vegaLite', 'a -> View', 's=>({$view:"vega",v:s})'],
  ['table', 'List a -> View', 'x=>({$view:"table",v:x})'],
  // data by column: a record of lists ("mu1.e" headers nest), and the typed conversions
  ['readColumns', 'Str -> <IO> Promise Js', 'p=>$rt.out.read(p).then($rt.csvColumns)'],
  ['rows', 'Js -> Js', 'c=>$rt.rows(c)'],
  ['columns', 'Js -> Js', 'r=>$rt.columns(r)'],
  // Apache Arrow: IPC files and JS tables; nested records are struct columns
  [
    'readArrow',
    'Str -> <IO> Promise Js',
    'p=>Promise.all([$rt.out.arrow(),$rt.out.readBytes(p)]).then(([A,b])=>$rt.fromArrowTable(A,A.tableFromIPC(b)))'
  ],
  [
    'writeArrow',
    'Str -> a -> <IO> Promise Str',
    'p=>v=>$rt.out.arrow().then(A=>{const t=$rt.toArrowTable(A,v),b=A.tableToIPC(t,"file");return $rt.out.writeBytes(p,b).then(()=>"wrote "+p+": "+t.numRows+" rows, "+$rt.arrowLeaves(t.schema.fields)+" columns, "+Math.round(b.length/1024)+" kB (Arrow IPC file)")})'
  ],
  ['toArrow', 'a -> <IO> Promise Js', 'v=>$rt.out.arrow().then(A=>$rt.toArrowTable(A,v))'],
  ['fromArrow', 'Js -> <IO> Promise Js', 't=>$rt.out.arrow().then(A=>$rt.fromArrowTable(A,t))'],
  // optics: Optic One s a focuses on exactly one a inside an s (a lens), Optic Many on any number
  ['lens', '(s -> a) -> Optic k s a', 'f=>$rt.lens(f)'],
  ['andThen', 'Optic k s a -> Optic k a b -> Optic k s b', 'a=>b=>$rt.andThen(a,b)'],
  [
    'view',
    'Optic One s a -> s -> a',
    'o=>s=>{const xs=o.list(s);if(!xs.length)throw new Error("view: the optic focuses on nothing here");return xs[0]}'
  ],
  ['set', 'Optic k s a -> a -> s -> s', 'o=>v=>s=>o.over(s,()=>v)'],
  ['over', 'Optic k s a -> (a -> <e> a) -> s -> <e> s', 'o=>f=>s=>o.over(s,x=>f(x))'],
  ['listOf', 'Optic k s a -> s -> List a', 'o=>s=>o.list(s)'],
  ['every', 'Optic Many (List a) a', '$rt.optic(xs=>xs,(xs,g)=>xs.map(x=>g(x)))'],
  ['some', 'Optic Many (Opt a) a', '$rt.optic(o=>o.$==="Some"?[o._0]:[],(o,g)=>o.$==="Some"?$rt.Some(g(o._0)):o)'],
  ['filtered', '(a -> Bool) -> Optic Many a a', 'p=>$rt.optic(x=>p(x)?[x]:[],(x,g)=>p(x)?g(x):x)'],
  [
    'at',
    'Num -> Optic Many (List a) a',
    'i=>$rt.optic(xs=>i>=0&&i<xs.length?[xs[i]]:[],(xs,g)=>i>=0&&i<xs.length?xs.map((x,j)=>j===i?g(x):x):xs)'
  ],
  [
    'both',
    'Optic k s a -> Optic j s a -> Optic Many s a',
    'a=>b=>$rt.optic(s=>[...a.list(s),...b.list(s)],(s,g)=>b.over(a.over(s,g),g))'
  ],
  // statistics: the stats library, written in quiri (libs/stats)
  // units: values are stored in SI units; a unit is a constant (3 * km is 3000 meters), and
  // dividing by one gives a plain number in it (d / megaparsec)
  ['meter', 'Num<m> where it > 0', '1'],
  ['second', 'Num<s> where it > 0', '1'],
  ['kilogram', 'Num<kg> where it > 0', '1'],
  ['kelvin', 'Num<K> where it > 0', '1'],
  ['ampere', 'Num<A> where it > 0', '1'],
  ['mole', 'Num<mol> where it > 0', '1'],
  ['km', 'Num<m> where it > 0', '1e3'],
  ['cm', 'Num<m> where it > 0', '1e-2'],
  ['mm', 'Num<m> where it > 0', '1e-3'],
  ['nm', 'Num<m> where it > 0', '1e-9'],
  ['micrometer', 'Num<m> where it > 0', '1e-6'],
  ['angstrom', 'Num<m> where it > 0', '1e-10'],
  ['gram', 'Num<kg> where it > 0', '1e-3'],
  ['minute', 'Num<s> where it > 0', '60'],
  ['hour', 'Num<s> where it > 0', '3600'],
  ['day', 'Num<s> where it > 0', '86400'],
  ['ms', 'Num<s> where it > 0', '1e-3'],
  ['microsecond', 'Num<s> where it > 0', '1e-6'],
  ['ns', 'Num<s> where it > 0', '1e-9'],
  ['femtosecond', 'Num<s> where it > 0', '1e-15'],
  ['century', 'Num<s> where it > 0', '3155760000'],
  ['year', 'Num<s> where it > 0', '31557600'],
  ['gigayear', 'Num<s> where it > 0', '31557600e9'],
  ['astronomicalUnit', 'Num<m> where it > 0', '149597870700'],
  ['lightyear', 'Num<m> where it > 0', '9460730472580800'],
  ['parsec', 'Num<m> where it > 0', '3.0856775814913673e16'],
  ['megaparsec', 'Num<m> where it > 0', '3.0856775814913673e22'],
  ['newton', 'Num<N> where it > 0', '1'],
  ['joule', 'Num<J> where it > 0', '1'],
  ['watt', 'Num<W> where it > 0', '1'],
  ['hertz', 'Num<Hz> where it > 0', '1'],
  ['coulomb', 'Num<C> where it > 0', '1'],
  ['volt', 'Num<V> where it > 0', '1'],
  ['eV', 'Num<J> where it > 0', '1.602176634e-19'],
  ['degree', 'Num where it > 0', 'Math.PI/180'],
  ['arcsecond', 'Num where it > 0', 'Math.PI/648000'],
  ['solarMass', 'Num<kg> where it > 0', '1.98841e30'],
  ['earthMass', 'Num<kg> where it > 0', '5.9722e24'],
  ['jansky', 'Num<W/(m^2 Hz)> where it > 0', '1e-26'],
  ['speedOfLight', 'Num<m/s> where it > 0', '299792458'],
  ['planck', 'Num<J s> where it > 0', '6.62607015e-34'],
  ['hbar', 'Num<J s> where it > 0', '1.054571817e-34'],
  ['boltzmann', 'Num<J/K> where it > 0', '1.380649e-23'],
  ['gravitation', 'Num<m^3/(kg s^2)> where it > 0', '6.6743e-11'],
  ['elementaryCharge', 'Num<C> where it > 0', '1.602176634e-19'],
  ['electronMass', 'Num<kg> where it > 0', '9.1093837015e-31'],
  ['protonMass', 'Num<kg> where it > 0', '1.67262192369e-27'],
  ['avogadro', 'Num<1/mol> where it > 0', '6.02214076e23'],
  // vectors and matrices: sizes in their types (Vec 3 Num, Matrix m n a); ?k is a size known when the code runs
  ['vec', 'List a -> Vec ?k a', 'x=>x.slice()'],
  ['vlist', 'Vec n a -> List a', 'v=>v.slice()'],
  ['vlength', 'Vec n a -> Num where it >= 0', 'v=>v.length'],
  [
    'vat',
    '(v : Vec n a) -> (i : Num where it >= 0 && it < vlength v) -> a',
    'v=>i=>v[$rt.ix(i,v,"a vector of")]'
  ],
  [
    'vslice',
    '(a : Num) -> (b : Num) -> (v : Vec n x where a >= 0 && a <= b && b <= vlength v) -> Vec ?k x',
    'a=>b=>v=>$rt.cut(a,b,v,"a vector of")'
  ],

  // sizes in types: a vector whose size the checker knows from a number (vfill 24000 0 : Vec 24000 Num)
  ['vfill', 'Size n -> a -> Vec n a', 'n=>x=>new Array(n).fill(x)'],
  [
    'vgen',
    'Size n -> (Num -> <e> a) -> <e> Vec n a',
    'n=>f=>{const r=new Array(n);for(let i=0;i<n;i++)r[i]=f(i);return r}'
  ],
  ['vsize', 'Vec n a -> Size n', 'v=>v.length'],
  ['vmap', '(a -> <e> b) -> Vec n a -> <e> Vec n b', 'f=>v=>v.map(x=>f(x))'],
  [
    'vzip',
    '(a -> b -> <e> c) -> Vec n a -> Vec n b -> <e> Vec n c',
    'f=>a=>b=>{const u=f.u2;return a.map(u?(x,i)=>u(x,b[i]):(x,i)=>f(x)(b[i]))}'
  ],
  // three and four vectors, element by element (in built apps these fuse into loops, and run on the GPU in gpu.run)
  [
    'vzip3',
    '(a -> b -> c -> <e> d) -> Vec n a -> Vec n b -> Vec n c -> <e> Vec n d',
    'f=>a=>b=>c=>a.map((x,i)=>f(x)(b[i])(c[i]))'
  ],
  [
    'vzip4',
    '(a -> b -> c -> d -> <e> r) -> Vec n a -> Vec n b -> Vec n c -> Vec n d -> <e> Vec n r',
    'f=>a=>b=>c=>d=>a.map((x,i)=>f(x)(b[i])(c[i])(d[i]))'
  ],
  ['vappend', 'Vec m a -> Vec n a -> Vec (m + n) a', 'a=>b=>[...a,...b]'],
  ['vcons', 'a -> Vec n a -> Vec (n + 1) a', 'x=>v=>[x,...v]'],
  ['vhead', 'Vec (n + 1) a -> a', 'v=>{if(!v.length)throw new Error("vhead: the vector is empty");return v[0]}'],
  [
    'vtail',
    'Vec (n + 1) a -> Vec n a',
    'v=>{if(!v.length)throw new Error("vtail: the vector is empty");return v.slice(1)}'
  ],
  ['dot', 'Vec n Num<u> -> Vec n Num<v> -> Num<u v>', 'a=>b=>a.reduce((s,x,i)=>s+x*b[i],0)'],
  ['norm', 'Normed a => (x : a) -> Num<units a> where it >= 0', 'v=>Math.hypot(...v)'],
  [
    'matchSize',
    'Vec n a -> Vec m b -> Vec n b',
    'a=>b=>{if(a.length!==b.length)throw new Error("matchSize: the sizes "+a.length+" and "+b.length+" differ");return b}'
  ],
  ['matrix', 'List (List a) -> Matrix ?r ?c a', 'rs=>$rt.matRows(rs)'],
  ['fromRows', 'List (Vec n a) -> Matrix ?r n a', 'rs=>$rt.matRows(rs)'],
  ['fromColumns', 'List (Vec n a) -> Matrix n ?c a', 'cs=>$rt.matT($rt.matRows(cs))'],
  ['rowsOf', 'Matrix r c a -> List (Vec c a)', 'm=>$rt.matList(m)'],
  ['columnsOf', 'Matrix r c a -> List (Vec r a)', 'm=>$rt.matList($rt.matT(m))'],
  ['transpose', 'Matrix r c a -> Matrix c r a', 'm=>$rt.matT(m)'],
  ['matmul', 'Matrix r k Num<u> -> Matrix k c Num<v> -> Matrix r c Num<u v>', 'a=>b=>$rt.matMul(a,b)'],
  [
    'mulVec',
    'Matrix r c Num<u> -> Vec c Num<v> -> Vec r Num<u v>',
    'a=>v=>{const A=$rt.ar,plain=v.every(x=>typeof x==="number")&&a.d.every(x=>typeof x==="number");return $rt.matList(a).map(r=>plain?r.reduce((s,x,i)=>s+x*v[i],0):r.reduce((s,x,i)=>A.add(s,A.mul(x,v[i])),0))}'
  ],
  // complex numbers: 3 + 4i; their parts, size and angle; cis t = cos t + i sin t
  ['complex', 'Num<u> -> Num<u> -> Complex<u>', 're=>im=>$rt.ar.cx(re,im)'],
  ['re', 'Complex<u> -> Num<u>', 'z=>$rt.ar.re(z)'],
  ['im', 'Complex<u> -> Num<u>', 'z=>$rt.ar.im(z)'],
  ['conj', 'Complex<u> -> Complex<u>', 'z=>$rt.ar.conj(z)'],
  ['phase', 'Complex<u> -> Num', 'z=>$rt.ar.phase(z)'],
  ['cis', 'Num -> Complex', 't=>$rt.ar.cis(t)'],
  ['toComplex', 'Num<u> -> Complex<u>', 'x=>$rt.ar.cx(x,0)'],
  // x as km: a value shown in the unit chosen (check.ts types it); for showing, not for more arithmetic
  ['$as', 'Str -> Num<u> -> Num<u> -> Shown', 'l=>v=>u=>({$shown:true,v,u,l})'],
  ['solve', 'Matrix n n Num<u> -> Vec n Num<v> -> Vec n Num<v/u>', 'a=>b=>$rt.matSolve(a,b)'],
  ['identity', 'Num -> Matrix ?n ?n Num', 'n=>$rt.mat(n,n,Array.from({length:n*n},(_,i)=>i%(n+1)===0?1:0))'],
  ['mmap', '(a -> <e> b) -> Matrix r c a -> <e> Matrix r c b', 'f=>m=>$rt.mat(m.rows,m.cols,m.d.map(x=>f(x)))'],
  [
    'stack',
    'Matrix m c a -> Matrix n c a -> Matrix (m + n) c a',
    'a=>b=>$rt.mat(a.rows+b.rows,a.cols,[...a.d,...b.d])'
  ],
  [
    'hcat',
    'Matrix r m a -> Matrix r n a -> Matrix r (m + n) a',
    'a=>b=>$rt.matT($rt.mat(a.cols+b.cols,a.rows,[...$rt.matT(a).d,...$rt.matT(b).d]))'
  ],
  ['row', 'Num -> Matrix r c a -> Vec c a', 'i=>m=>$rt.matList(m)[$rt.matIx(i,m.rows,"row")]'],
  ['column', 'Num -> Matrix r c a -> Vec r a', 'j=>m=>$rt.matList($rt.matT(m))[$rt.matIx(j,m.cols,"column")]'],
  [
    'entry',
    'Num -> Num -> Matrix r c a -> a',
    'i=>j=>m=>m.d[$rt.matIx(i,m.rows,"row")*m.cols+$rt.matIx(j,m.cols,"column")]'
  ],
  // the matrix of f over two vectors: entry (i, j) is f (rows i) (cols j); its size is theirs
  [
    'tabulate',
    'Vec n a -> Vec m b -> (a -> b -> <e> c) -> <e> Matrix n m c',
    'rs=>cs=>f=>$rt.mat(rs.length,cs.length,rs.flatMap(r=>cs.map(c=>f(r)(c))))'
  ],
  // eigenvalues and eigenvectors of a symmetric matrix, smallest first (Jacobi rotations); the vectors have length 1
  ['eigen', 'Matrix n n Num<u> -> List { value : Num<u>, vector : Vec n Num }', 'm=>$rt.eigen(m)'],
  // sparse matrices, for large systems such as finite elements: entries given as row, column, value (repeated entries add up)
  ['sparse', 'Num -> List { row : Num, col : Num, value : Num<u> } -> Sparse Num<u>', 'n=>es=>$rt.sparse(n,es)'],
  ['mulSparse', 'Sparse Num<u> -> Vec n Num<v> -> Vec n Num<u v>', 'a=>v=>$rt.spMul(a,v)'],
  // a solution of A x = b for a symmetric positive definite A, by conjugate gradients (Jacobi-preconditioned)
  ['solveCG', 'Sparse Num<u> -> Vec n Num<v> -> Vec n Num<v/u>', 'a=>b=>$rt.spSolve(a,b)'],
  [
    'outer',
    'Vec m Num<u> -> Vec n Num<v> -> Matrix m n Num<u v>',
    'a=>b=>{const A=$rt.ar,plain=a.every(x=>typeof x==="number")&&b.every(x=>typeof x==="number");return $rt.mat(a.length,b.length,a.flatMap(x=>b.map(y=>plain?x*y:A.mul(x,y))))}'
  ],
  // charts: layers from accessors and rows, combined by plot, adjusted by small functions
  ['plot', 'List Layer -> View', 'ls=>$rt.chart(ls)'],
  ['line', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("line",rs,{x,y})'],
  ['path', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("path",rs,{x,y})'],
  ['points', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("points",rs,{x,y})'],
  [
    'pointsBy',
    '(r -> Num<u>) -> (r -> Num<v>) -> (r -> g) -> List r -> Layer',
    'x=>y=>g=>rs=>$rt.layer("pointsBy",rs,{x,y,g})'
  ],
  ['steps', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("steps",rs,{x,y})'],
  ['bars', '(r -> x) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("bars",rs,{x,y})'],
  [
    'errorBars',
    '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Num<v>) -> List r -> Layer',
    'x=>y=>e=>rs=>$rt.layer("errorBars",rs,{x,y,e})'
  ],
  ['histogram', '(r -> Num<u>) -> List r -> Layer', 'x=>rs=>$rt.layer("histogram",rs,{x})'],
  ['histogramBy', '(r -> Num<u>) -> (r -> g) -> List r -> Layer', 'x=>g=>rs=>$rt.layer("histogramBy",rs,{x,g})'],
  [
    'curve',
    '(Num<u> -> Num<v>) -> Num<u> -> Num<u> -> Layer',
    'f=>a=>b=>$rt.layer("curve",Array.from({length:240},(_,i)=>a+(b-a)*i/239),{x:v=>v,y:f})'
  ],
  [
    'tiles',
    '(r -> Num<u>) -> (r -> Num<v>) -> (r -> g) -> List r -> Layer',
    'x=>y=>g=>rs=>$rt.layer("tiles",rs,{x,y,g})'
  ],
  [
    'heat',
    '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Num<w>) -> List r -> Layer',
    'x=>y=>z=>rs=>$rt.layer("heat",rs,{x,y,z})'
  ],
  [
    'diverging',
    '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Num<w>) -> List r -> Layer',
    'x=>y=>z=>rs=>$rt.layer("diverging",rs,{x,y,z})'
  ],
  ['shade', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("shade",rs,{x,y})'],
  ['guide', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("guide",rs,{x,y})'],
  ['band', 'Num<u> -> Num<u> -> Layer', 'a=>b=>$rt.layer("band",[],{},{lo:a,hi:b})'],
  [
    'labels',
    '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Str) -> List r -> Layer',
    'x=>y=>t=>rs=>$rt.layer("labels",rs,{x,y,t})'
  ],
  ['rules', '(r -> Num<u>) -> (r -> Str) -> List r -> Layer', 'x=>t=>rs=>$rt.layer("rules",rs,{x,t})'],
  ['named', 'Str -> Layer -> Layer', 'n=>l=>({...l,name:n})'],
  ['titled', 'Str -> Str -> View -> View', 't=>u=>c=>$rt.opt("subtitle",u||undefined)($rt.opt("title",t)(c))'],
  ['xLabel', 'Str -> View -> View', 't=>$rt.opt("xLabel",t)'],
  ['zLabel', 'Str -> View -> View', 't=>$rt.opt("zLabel",t)'],
  ['yLabel', 'Str -> View -> View', 't=>$rt.opt("yLabel",t)'],
  ['logX', 'View -> View', 'c=>$rt.opt("logX",true)(c)'],
  ['logY', 'View -> View', 'c=>$rt.opt("logY",true)(c)'],
  ['xRange', 'Num<u> -> Num<u> -> View -> View', 'a=>b=>$rt.opt("xRange",[a,b])'],
  ['yRange', 'Num<u> -> Num<u> -> View -> View', 'a=>b=>$rt.opt("yRange",[a,b])'],
  ['size', 'Num -> Num -> View -> View', 'w=>h=>c=>$rt.opt("height",h)($rt.opt("width",w)(c))'],
  ...GRID_BUILTINS,
  ...SPACE_BUILTINS,
  ...BAYES_BUILTINS,
  ...UI_BUILTINS,
  ...GPU_BUILTINS,
  ...CEBRA_BUILTINS,
  ...AD_BUILTINS,
  ...TABLE_BUILTINS
].map(([n, t, js]) => [n, t, AD_MATH[n] ?? js] as [string, string, string]); // math that also takes dual numbers (ad.ts)

/** Prelude definitions in quiri (compiled when a session starts). */
export const PRELUDE = `
type Opt a = None | Some a
withDefault d o := match o with | None -> d | Some x -> x
class Additive a =
  add : a -> a -> a
  negate : a -> a
  law commutes x y : add x y == add y x
  law associative x y z : add (add x y) z == add x (add y z)
  law negateUndoes x y : add (add x y) (negate y) == x
  law negateTwice x : negate (negate x) == x
class Normed a =
  norm : a -> Num<units a>
  law nonNegative x : norm x >= 0
class Combine a =
  concatenate : a -> a -> a
  empty : a
  law associative x y z : concatenate (concatenate x y) z == concatenate x (concatenate y z)
  law emptyLeft x : concatenate empty x == x
  law emptyRight x : concatenate x empty == x
class Mappable f =
  fmap : (a -> <e> b) -> f a -> <e> f b
  law identity xs : fmap (\\x -> x) xs == xs
  law composes xs : fmap (\\x -> x * 2) (fmap (\\x -> x + 1) xs) == fmap (\\x -> (x + 1) * 2) xs
class Foldable f =
  toList : f a -> List a
${BAYES_PRELUDE}`;

/** The runtime library: evaluated once in the page where cells run; returns $rt. */
export { RUNTIME } from './runtime/text.js';
