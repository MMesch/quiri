import { GRID_BUILTINS } from './grids.js';
import { SPACE_BUILTINS } from './space.js';
import { BAYES_BUILTINS, BAYES_PRELUDE } from './bayes.js';
import { LAZY_BUILTINS } from './lazy.js';
import { UI_BUILTINS } from './ui.js';
import { GPU_BUILTINS } from './gpu.js';
import { AD_BUILTINS, AD_MATH } from './ad.js';
import { TABLE_BUILTINS } from './tables.js';
// The prelude: builtins (qurio type + JS implementation), the runtime library ($rt) and prelude
// definitions written in qurio itself.

/** [name, type, JS implementation (may use $rt)] */
export const BUILTINS: [string, string, string][] = [
  // lists (JS arrays)
  ['map', '(a -> <e> b) -> (xs : List a) -> <e> List b where length it == length xs', 'f=>x=>x.map(v=>f(v))'],
  ['filter', '(a -> <e> Bool) -> (xs : List a) -> <e> List a where length it <= length xs', 'f=>x=>x.filter(v=>f(v))'],
  ['foldl', '(b -> a -> <e> b) -> b -> List a -> <e> b', 'f=>z=>x=>{const u=f.u2;return u?x.reduce((a,v)=>u(a,v),z):x.reduce((a,v)=>f(a)(v),z)}'],
  ['flatMap', '(a -> <e> List b) -> List a -> <e> List b', 'f=>x=>x.flatMap(v=>f(v))'],
  ['each', '(a -> <e> Unit) -> List a -> <e> Unit', 'f=>x=>{for(const v of x)f(v)}'],
  ['length', 'List a -> Num where it >= 0', 'x=>x.length'],
  ['sum', 'Additive a => List a -> a', 'x=>x.reduce((a,b)=>a+b,0)'],
  ['range', '(a : Num) -> (b : Num) -> List (Num where it >= a && it < b) where length it >= b - a', 'a=>b=>Array.from({length:Math.max(0,b-a)},(_,i)=>a+i)'],
  ['take', '(n : Num) -> (xs : List a) -> List a where length it <= length xs', 'n=>x=>x.slice(0,n)'],
  ['drop', '(n : Num) -> (xs : List a) -> List a where length it <= length xs', 'n=>x=>x.slice(n)'],
  ['reverse', '(xs : List a) -> List a where length it == length xs', 'x=>[...x].reverse()'],
  ['append', '(xs : List a) -> (ys : List a) -> List a where length it == length xs + length ys', 'a=>b=>a.concat(b)'],
  ['concat', 'List (List a) -> List a', 'x=>[].concat(...x)'],
  ['sortBy', 'Ordered b => (a -> <e> b) -> (xs : List a) -> <e> List a where length it == length xs', 'f=>x=>x.map(v=>[f(v),v]).sort((p,q)=>$rt.ar.lt(p[0],q[0])?-1:$rt.ar.lt(q[0],p[0])?1:0).map(p=>p[1])'],
  ['groupBy', '(a -> <e> b) -> List a -> <e> List { key : b, rows : List a }', 'f=>x=>{const m=new Map;for(const v of x){const k=f(v);m.has(k)?m.get(k).push(v):m.set(k,[v])}return[...m].map(([key,rows])=>({key,rows}))}'],
  ['unique', '(xs : List a) -> List a where length it <= length xs', 'x=>[...new Set(x)]'],
  ['count', '(a -> <e> Bool) -> (xs : List a) -> <e> Num where it >= 0 && it <= length xs', 'f=>x=>x.filter(v=>f(v)).length'],
  ['any', '(a -> <e> Bool) -> List a -> <e> Bool', 'f=>x=>x.some(v=>f(v))'],
  ['all', '(a -> <e> Bool) -> List a -> <e> Bool', 'f=>x=>x.every(v=>f(v))'],
  ['first', '(xs : List a where length xs > 0) -> a', 'x=>x[0]'],
  ['maximum', 'Ordered a => (xs : List a where length xs > 0) -> a', 'x=>x.reduce((a,b)=>typeof a==="number"||typeof a==="string"?(b>a?b:a):($rt.ar.lt(a,b)?b:a))'],
  ['minimum', 'Ordered a => (xs : List a where length xs > 0) -> a', 'x=>x.reduce((a,b)=>typeof a==="number"||typeof a==="string"?(b<a?b:a):($rt.ar.lt(b,a)?b:a))'],
  ['nth', '(xs : List a) -> (i : Num where it >= 0 && it < length xs) -> a', 'xs=>i=>{if(!(Number.isInteger(i)&&i>=0&&i<xs.length))throw new Error("nth: position "+i+" in a list of "+xs.length+" (positions count from 0)");return xs[i]}'], ['head', 'List a -> Opt a', 'x=>x.length?$rt.Some(x[0]):$rt.None'],
  ['find', '(a -> <e> Bool) -> List a -> <e> Opt a', 'f=>x=>{for(const v of x)if(f(v))return $rt.Some(v);return $rt.None}'],
  ['scanl', '(b -> a -> <e> b) -> b -> (xs : List a) -> <e> List b where length it == length xs + 1', 'f=>z=>x=>{const r=[z],u=f.u2;let a=z;for(const v of x){a=u?u(a,v):f(a)(v);r.push(a)}return r}'],
  ['zipWith', '(a -> b -> <e> c) -> (xs : List a) -> (ys : List b) -> <e> List c where length it <= length xs && length it <= length ys', 'f=>a=>b=>{const u=f.u2;return a.slice(0,b.length).map(u?(v,i)=>u(v,b[i]):(v,i)=>f(v)(b[i]))}'],
  ['linspace', '(lo : Num<u>) -> (hi : Num<u> where it >= lo) -> (n : Num where it >= 2) -> List (Num<u> where it >= lo && it <= hi) where length it == n', 'a=>b=>n=>Array.from({length:Math.max(0,Math.floor(n))},(_,i)=>a+(b-a)*i/(n-1))'],
  ['zip', 'List a -> List b -> List { fst : a, snd : b }', 'a=>b=>a.slice(0,b.length).map((fst,i)=>({fst,snd:b[i]}))'],
  // numbers
  ['sqrt', '(x : Num<u^2> where x >= 0) -> Num<u> where it >= 0 && (x > 0 implies it > 0)', 'Math.sqrt'], ['abs', '(x : Num<u>) -> Num<u> where it >= 0 && (it == x || it == 0 - x)', 'Math.abs'], ['round', 'Num -> Num', 'Math.round'],
  ['floor', 'Num -> Num', 'Math.floor'], ['ceil', 'Num -> Num', 'Math.ceil'], ['log', '(x : Num where x > 0) -> Num where (x > 1 implies it > 0) && (x < 1 implies it < 0) && (x >= 1 implies it >= 0)', 'Math.log'],
  ['exp', '(x : Num) -> Num where it > 0 && it >= 1 + x', 'Math.exp'], ['pow', 'Num -> Num -> Num', 'a=>b=>a**b'],
  ['min', '(a : Num<u>) -> (b : Num<u>) -> Num<u> where it <= a && it <= b && (it == a || it == b)', 'a=>b=>Math.min(a,b)'], ['max', '(a : Num<u>) -> (b : Num<u>) -> Num<u> where it >= a && it >= b && (it == a || it == b)', 'a=>b=>Math.max(a,b)'],
  ['sin', 'Num -> Num where it >= 0 - 1 && it <= 1', 'Math.sin'], ['cos', 'Num -> Num where it >= 0 - 1 && it <= 1', 'Math.cos'],
  ['tan', 'Num -> Num', 'Math.tan'], ['atan', 'Num -> Num', 'Math.atan'], ['atan2', 'Num -> Num -> Num', 'y=>x=>Math.atan2(y,x)'],
  ['asin', '(Num where it >= 0 - 1 && it <= 1) -> Num', 'Math.asin'], ['acos', '(Num where it >= 0 - 1 && it <= 1) -> Num', 'Math.acos'],
  ['sinh', 'Num -> Num', 'Math.sinh'], ['cosh', 'Num -> Num where it >= 1', 'Math.cosh'], ['tanh', 'Num -> Num where it > 0 - 1 && it < 1', 'Math.tanh'],
  ['log10', '(Num where it > 0) -> Num', 'Math.log10'], ['pi', 'Num where it > 3.14 && it < 3.15', 'Math.PI'],
  ['isNaN', 'Num<u> -> Bool', 'Number.isNaN'], ['fmt', 'Num -> Num -> Str', 'd=>x=>x.toFixed(d)'],
  // strings and booleans
  ['show', 'a -> Str', 'v=>$rt.show(v)'], ['join', 'Str -> List Str -> Str', 's=>x=>x.join(s)'],
  ['split', 'Str -> Str -> List Str', 's=>x=>x.split(s)'], ['strLen', 'Str -> Num', 's=>s.length'],
  ['parseNum', 'Str -> Num', 'Number'], ['not', 'Bool -> Bool', 'b=>!b'],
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
  ['readArrow', 'Str -> <IO> Promise Js', 'p=>Promise.all([$rt.out.arrow(),$rt.out.readBytes(p)]).then(([A,b])=>$rt.fromArrowTable(A,A.tableFromIPC(b)))'],
  ['writeArrow', 'Str -> a -> <IO> Promise Str', 'p=>v=>$rt.out.arrow().then(A=>{const t=$rt.toArrowTable(A,v),b=A.tableToIPC(t,"file");return $rt.out.writeBytes(p,b).then(()=>"wrote "+p+": "+t.numRows+" rows, "+$rt.arrowLeaves(t.schema.fields)+" columns, "+Math.round(b.length/1024)+" kB (Arrow IPC file)")})'],
  ['toArrow', 'a -> <IO> Promise Js', 'v=>$rt.out.arrow().then(A=>$rt.toArrowTable(A,v))'],
  ['fromArrow', 'Js -> <IO> Promise Js', 't=>$rt.out.arrow().then(A=>$rt.fromArrowTable(A,t))'],
  // optics: Optic One s a focuses on exactly one a inside an s (a lens), Optic Many on any number
  ['lens', '(s -> a) -> Optic k s a', 'f=>$rt.lens(f)'],
  ['andThen', 'Optic k s a -> Optic k a b -> Optic k s b', 'a=>b=>$rt.andThen(a,b)'],
  ['view', 'Optic One s a -> s -> a', 'o=>s=>{const xs=o.list(s);if(!xs.length)throw new Error("view: the optic focuses on nothing here");return xs[0]}'],
  ['set', 'Optic k s a -> a -> s -> s', 'o=>v=>s=>o.over(s,()=>v)'],
  ['over', 'Optic k s a -> (a -> a) -> s -> s', 'o=>f=>s=>o.over(s,x=>f(x))'],
  ['listOf', 'Optic k s a -> s -> List a', 'o=>s=>o.list(s)'],
  ['every', 'Optic Many (List a) a', '$rt.optic(xs=>xs,(xs,g)=>xs.map(x=>g(x)))'],
  ['some', 'Optic Many (Opt a) a', '$rt.optic(o=>o.$==="Some"?[o._[0]]:[],(o,g)=>o.$==="Some"?$rt.Some(g(o._[0])):o)'],
  ['filtered', '(a -> Bool) -> Optic Many a a', 'p=>$rt.optic(x=>p(x)?[x]:[],(x,g)=>p(x)?g(x):x)'],
  ['at', 'Num -> Optic Many (List a) a', 'i=>$rt.optic(xs=>i>=0&&i<xs.length?[xs[i]]:[],(xs,g)=>i>=0&&i<xs.length?xs.map((x,j)=>j===i?g(x):x):xs)'],
  ['both', 'Optic k s a -> Optic j s a -> Optic Many s a', 'a=>b=>$rt.optic(s=>[...a.list(s),...b.list(s)],(s,g)=>b.over(a.over(s,g),g))'],
  // statistics (module stats; mean is defined in the prelude below)
  ['median', '(xs : List Num<u> where length xs > 0) -> Num<u>', 'xs=>{const s=[...xs].sort((a,b)=>a-b),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}'],
  ['variance', '(xs : List Num<u> where length xs > 1) -> Num<u^2> where it >= 0', 'xs=>{const m=xs.reduce((a,b)=>a+b,0)/xs.length;return xs.reduce((a,x)=>a+(x-m)*(x-m),0)/(xs.length-1)}'],
  ['sd', '(xs : List Num<u> where length xs > 1) -> Num<u> where it >= 0', 'xs=>{const m=xs.reduce((a,b)=>a+b,0)/xs.length;return Math.sqrt(xs.reduce((a,x)=>a+(x-m)*(x-m),0)/(xs.length-1))}'],
  ['quantile', '(q : Num where it >= 0 && it <= 1) -> (xs : List Num<u> where length xs > 0) -> Num<u>', 'q=>xs=>{const s=[...xs].sort((a,b)=>a-b),i=q*(s.length-1),lo=Math.floor(i),hi=Math.ceil(i);return s[lo]+(s[hi]-s[lo])*(i-lo)}'],
  ['correlation', '(xs : List Num<u>) -> (ys : List Num<v> where length ys == length xs && length xs > 1) -> Num where it >= 0 - 1 && it <= 1', 'xs=>ys=>{const n=xs.length,mx=xs.reduce((a,b)=>a+b,0)/n,my=ys.reduce((a,b)=>a+b,0)/n;let sxy=0,sxx=0,syy=0;for(let i=0;i<n;i++){const dx=xs[i]-mx,dy=ys[i]-my;sxy+=dx*dy;sxx+=dx*dx;syy+=dy*dy}return Math.max(-1,Math.min(1,sxy/Math.sqrt(sxx*syy)))}'],
  // units: values are stored in SI units; a unit is a constant (3 * km is 3000 meters), and
  // dividing by one gives a plain number in it (d / megaparsec)
  ['meter', 'Num<m> where it > 0', '1'], ['second', 'Num<s> where it > 0', '1'], ['kilogram', 'Num<kg> where it > 0', '1'], ['kelvin', 'Num<K> where it > 0', '1'],
  ['ampere', 'Num<A> where it > 0', '1'], ['mole', 'Num<mol> where it > 0', '1'],
  ['km', 'Num<m> where it > 0', '1e3'], ['cm', 'Num<m> where it > 0', '1e-2'], ['mm', 'Num<m> where it > 0', '1e-3'], ['nm', 'Num<m> where it > 0', '1e-9'], ['micrometer', 'Num<m> where it > 0', '1e-6'], ['angstrom', 'Num<m> where it > 0', '1e-10'], ['gram', 'Num<kg> where it > 0', '1e-3'],
  ['minute', 'Num<s> where it > 0', '60'], ['hour', 'Num<s> where it > 0', '3600'], ['day', 'Num<s> where it > 0', '86400'], ['ms', 'Num<s> where it > 0', '1e-3'], ['microsecond', 'Num<s> where it > 0', '1e-6'], ['ns', 'Num<s> where it > 0', '1e-9'], ['femtosecond', 'Num<s> where it > 0', '1e-15'], ['century', 'Num<s> where it > 0', '3155760000'], ['year', 'Num<s> where it > 0', '31557600'], ['gigayear', 'Num<s> where it > 0', '31557600e9'],
  ['astronomicalUnit', 'Num<m> where it > 0', '149597870700'], ['lightyear', 'Num<m> where it > 0', '9460730472580800'],
  ['parsec', 'Num<m> where it > 0', '3.0856775814913673e16'], ['megaparsec', 'Num<m> where it > 0', '3.0856775814913673e22'],
  ['newton', 'Num<N> where it > 0', '1'], ['joule', 'Num<J> where it > 0', '1'], ['watt', 'Num<W> where it > 0', '1'], ['hertz', 'Num<Hz> where it > 0', '1'], ['coulomb', 'Num<C> where it > 0', '1'], ['volt', 'Num<V> where it > 0', '1'],
  ['eV', 'Num<J> where it > 0', '1.602176634e-19'], ['degree', 'Num where it > 0', 'Math.PI/180'], ['arcsecond', 'Num where it > 0', 'Math.PI/648000'], ['solarMass', 'Num<kg> where it > 0', '1.98841e30'], ['earthMass', 'Num<kg> where it > 0', '5.9722e24'], ['jansky', 'Num<W/(m^2 Hz)> where it > 0', '1e-26'],
  ['speedOfLight', 'Num<m/s> where it > 0', '299792458'], ['planck', 'Num<J s> where it > 0', '6.62607015e-34'], ['hbar', 'Num<J s> where it > 0', '1.054571817e-34'],
  ['boltzmann', 'Num<J/K> where it > 0', '1.380649e-23'], ['gravitation', 'Num<m^3/(kg s^2)> where it > 0', '6.6743e-11'], ['elementaryCharge', 'Num<C> where it > 0', '1.602176634e-19'],
  ['electronMass', 'Num<kg> where it > 0', '9.1093837015e-31'], ['protonMass', 'Num<kg> where it > 0', '1.67262192369e-27'], ['avogadro', 'Num<1/mol> where it > 0', '6.02214076e23'],
  // vectors and matrices: sizes in their types (Vec 3 Num, Matrix m n a); ?k is a size known when the code runs
  ['vec', 'List a -> Vec ?k a', 'x=>x.slice()'],
  ['vlist', 'Vec n a -> List a', 'v=>v.slice()'],
  ['vlength', 'Vec n a -> Num where it >= 0', 'v=>v.length'],
  // sizes in types: a vector whose size the checker knows from a number (vfill 24000 0 : Vec 24000 Num)
  ['vfill', 'Size n -> a -> Vec n a', 'n=>x=>new Array(n).fill(x)'],
  ['vgen', 'Size n -> (Num -> a) -> Vec n a', 'n=>f=>{const r=new Array(n);for(let i=0;i<n;i++)r[i]=f(i);return r}'],
  ['vsize', 'Vec n a -> Size n', 'v=>v.length'],
  ['vmap', '(a -> <e> b) -> Vec n a -> <e> Vec n b', 'f=>v=>v.map(x=>f(x))'],
  ['vzip', '(a -> b -> <e> c) -> Vec n a -> Vec n b -> <e> Vec n c', 'f=>a=>b=>{const u=f.u2;return a.map(u?(x,i)=>u(x,b[i]):(x,i)=>f(x)(b[i]))}'],
  // three and four vectors, element by element (in built apps these fuse into loops, and run on the GPU in gpu.run)
  ['vzip3', '(a -> b -> c -> <e> d) -> Vec n a -> Vec n b -> Vec n c -> <e> Vec n d', 'f=>a=>b=>c=>a.map((x,i)=>f(x)(b[i])(c[i]))'],
  ['vzip4', '(a -> b -> c -> d -> <e> r) -> Vec n a -> Vec n b -> Vec n c -> Vec n d -> <e> Vec n r', 'f=>a=>b=>c=>d=>a.map((x,i)=>f(x)(b[i])(c[i])(d[i]))'],
  ['vappend', 'Vec m a -> Vec n a -> Vec (m + n) a', 'a=>b=>[...a,...b]'],
  ['vcons', 'a -> Vec n a -> Vec (n + 1) a', 'x=>v=>[x,...v]'],
  ['vhead', 'Vec (n + 1) a -> a', 'v=>{if(!v.length)throw new Error("vhead: the vector is empty");return v[0]}'],
  ['vtail', 'Vec (n + 1) a -> Vec n a', 'v=>{if(!v.length)throw new Error("vtail: the vector is empty");return v.slice(1)}'],
  ['dot', 'Vec n Num<u> -> Vec n Num<v> -> Num<u v>', 'a=>b=>a.reduce((s,x,i)=>s+x*b[i],0)'],
  ['norm', 'Normed a => (x : a) -> Num<units a> where it >= 0', 'v=>Math.hypot(...v)'],
  ['matchSize', 'Vec n a -> Vec m b -> Vec n b', 'a=>b=>{if(a.length!==b.length)throw new Error("matchSize: the sizes "+a.length+" and "+b.length+" differ");return b}'],
  ['matrix', 'List (List a) -> Matrix ?r ?c a', 'rs=>$rt.matRows(rs)'],
  ['fromRows', 'List (Vec n a) -> Matrix ?r n a', 'rs=>$rt.matRows(rs)'],
  ['fromColumns', 'List (Vec n a) -> Matrix n ?c a', 'cs=>$rt.matT($rt.matRows(cs))'],
  ['rowsOf', 'Matrix r c a -> List (Vec c a)', 'm=>$rt.matList(m)'],
  ['columnsOf', 'Matrix r c a -> List (Vec r a)', 'm=>$rt.matList($rt.matT(m))'],
  ['transpose', 'Matrix r c a -> Matrix c r a', 'm=>$rt.matT(m)'],
  ['matmul', 'Matrix r k Num<u> -> Matrix k c Num<v> -> Matrix r c Num<u v>', 'a=>b=>$rt.matMul(a,b)'],
  ['mulVec', 'Matrix r c Num<u> -> Vec c Num<v> -> Vec r Num<u v>', 'a=>v=>{const A=$rt.ar,plain=v.every(x=>typeof x==="number")&&a.d.every(x=>typeof x==="number");return $rt.matList(a).map(r=>plain?r.reduce((s,x,i)=>s+x*v[i],0):r.reduce((s,x,i)=>A.add(s,A.mul(x,v[i])),0))}'],
  // complex numbers: 3 + 4i; their parts, size and angle; cis t = cos t + i sin t
  ['complex', 'Num<u> -> Num<u> -> Complex<u>', 're=>im=>$rt.ar.cx(re,im)'], ['re', 'Complex<u> -> Num<u>', 'z=>$rt.ar.re(z)'], ['im', 'Complex<u> -> Num<u>', 'z=>$rt.ar.im(z)'],
  ['conj', 'Complex<u> -> Complex<u>', 'z=>$rt.ar.conj(z)'], ['phase', 'Complex<u> -> Num', 'z=>$rt.ar.phase(z)'], ['cis', 'Num -> Complex', 't=>$rt.ar.cis(t)'],
  ['toComplex', 'Num<u> -> Complex<u>', 'x=>$rt.ar.cx(x,0)'],
  // x as km: a value shown in the unit chosen (check.ts types it); for showing, not for more arithmetic
  ['$as', 'Str -> Num<u> -> Num<u> -> Shown', 'l=>v=>u=>({$shown:true,v,u,l})'],
  ['solve', 'Matrix n n Num<u> -> Vec n Num<v> -> Vec n Num<v/u>', 'a=>b=>$rt.matSolve(a,b)'],
  ['identity', 'Num -> Matrix ?n ?n Num', 'n=>$rt.mat(n,n,Array.from({length:n*n},(_,i)=>i%(n+1)===0?1:0))'],
  ['mmap', '(a -> <e> b) -> Matrix r c a -> <e> Matrix r c b', 'f=>m=>$rt.mat(m.rows,m.cols,m.d.map(x=>f(x)))'],
  ['stack', 'Matrix m c a -> Matrix n c a -> Matrix (m + n) c a', 'a=>b=>$rt.mat(a.rows+b.rows,a.cols,[...a.d,...b.d])'],
  ['hcat', 'Matrix r m a -> Matrix r n a -> Matrix r (m + n) a', 'a=>b=>$rt.matT($rt.mat(a.cols+b.cols,a.rows,[...$rt.matT(a).d,...$rt.matT(b).d]))'],
  ['row', 'Num -> Matrix r c a -> Vec c a', 'i=>m=>$rt.matList(m)[$rt.matIx(i,m.rows,"row")]'],
  ['column', 'Num -> Matrix r c a -> Vec r a', 'j=>m=>$rt.matList($rt.matT(m))[$rt.matIx(j,m.cols,"column")]'],
  ['entry', 'Num -> Num -> Matrix r c a -> a', 'i=>j=>m=>m.d[$rt.matIx(i,m.rows,"row")*m.cols+$rt.matIx(j,m.cols,"column")]'],
  // the matrix of f over two vectors: entry (i, j) is f (rows i) (cols j); its size is theirs
  ['tabulate', 'Vec n a -> Vec m b -> (a -> b -> <e> c) -> <e> Matrix n m c', 'rs=>cs=>f=>$rt.mat(rs.length,cs.length,rs.flatMap(r=>cs.map(c=>f(r)(c))))'],
  // eigenvalues and eigenvectors of a symmetric matrix, smallest first (Jacobi rotations); the vectors have length 1
  ['eigen', 'Matrix n n Num<u> -> List { value : Num<u>, vector : Vec n Num }', 'm=>$rt.eigen(m)'],
  // sparse matrices, for large systems such as finite elements: entries given as row, column, value (repeated entries add up)
  ['sparse', 'Num -> List { row : Num, col : Num, value : Num<u> } -> Sparse Num<u>', 'n=>es=>$rt.sparse(n,es)'],
  ['mulSparse', 'Sparse Num<u> -> Vec n Num<v> -> Vec n Num<u v>', 'a=>v=>$rt.spMul(a,v)'],
  // a solution of A x = b for a symmetric positive definite A, by conjugate gradients (Jacobi-preconditioned)
  ['solveCG', 'Sparse Num<u> -> Vec n Num<v> -> Vec n Num<v/u>', 'a=>b=>$rt.spSolve(a,b)'],
  ['outer', 'Vec m Num<u> -> Vec n Num<v> -> Matrix m n Num<u v>', 'a=>b=>$rt.mat(a.length,b.length,a.flatMap(x=>b.map(y=>x*y)))'],
  // charts: layers from accessors and rows, combined by plot, adjusted by small functions
  ['plot', 'List Layer -> View', 'ls=>$rt.chart(ls)'],
  ['line', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("line",rs,{x,y})'],
  ['points', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("points",rs,{x,y})'],
  ['pointsBy', '(r -> Num<u>) -> (r -> Num<v>) -> (r -> g) -> List r -> Layer', 'x=>y=>g=>rs=>$rt.layer("pointsBy",rs,{x,y,g})'],
  ['steps', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("steps",rs,{x,y})'],
  ['bars', '(r -> x) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("bars",rs,{x,y})'],
  ['errorBars', '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>e=>rs=>$rt.layer("errorBars",rs,{x,y,e})'],
  ['histogram', '(r -> Num<u>) -> List r -> Layer', 'x=>rs=>$rt.layer("histogram",rs,{x})'],
  ['histogramBy', '(r -> Num<u>) -> (r -> g) -> List r -> Layer', 'x=>g=>rs=>$rt.layer("histogramBy",rs,{x,g})'],
  ['curve', '(Num<u> -> Num<v>) -> Num<u> -> Num<u> -> Layer', 'f=>a=>b=>$rt.layer("curve",Array.from({length:240},(_,i)=>a+(b-a)*i/239),{x:v=>v,y:f})'],
  ['tiles', '(r -> Num<u>) -> (r -> Num<v>) -> (r -> g) -> List r -> Layer', 'x=>y=>g=>rs=>$rt.layer("tiles",rs,{x,y,g})'],
  ['heat', '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Num<w>) -> List r -> Layer', 'x=>y=>z=>rs=>$rt.layer("heat",rs,{x,y,z})'],
  ['diverging', '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Num<w>) -> List r -> Layer', 'x=>y=>z=>rs=>$rt.layer("diverging",rs,{x,y,z})'],
  ['shade', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("shade",rs,{x,y})'],
  ['guide', '(r -> Num<u>) -> (r -> Num<v>) -> List r -> Layer', 'x=>y=>rs=>$rt.layer("guide",rs,{x,y})'],
  ['band', 'Num<u> -> Num<u> -> Layer', 'a=>b=>$rt.layer("band",[],{},{lo:a,hi:b})'],
  ['labels', '(r -> Num<u>) -> (r -> Num<v>) -> (r -> Str) -> List r -> Layer', 'x=>y=>t=>rs=>$rt.layer("labels",rs,{x,y,t})'],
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
  ...LAZY_BUILTINS,
  ...UI_BUILTINS,
  ...GPU_BUILTINS,
  ...AD_BUILTINS,
  ...TABLE_BUILTINS,
].map(([n, t, js]) => [n, t, AD_MATH[n] ?? js] as [string, string, string]); // math that also takes dual numbers (ad.ts)

/** Prelude definitions in qurio (compiled when a session starts). */
export const PRELUDE = `
type Opt a = None | Some a
withDefault d o := match o with | None -> d | Some x -> x
class Additive a =
  add : a -> a -> a
  negate : a -> a
  law commutes x y : add x y == add y x
  law negateTwice x : negate (negate x) == x
class Normed a =
  norm : a -> Num<units a>
  law nonNegative x : norm x >= 0
mean : (xs : List Num<u> where length xs > 0) -> Num<u>
mean xs := sum xs / length xs
${BAYES_PRELUDE}`;

/** The runtime library: evaluated once in the page where cells run; returns $rt. */
export const RUNTIME = String.raw`(()=>{
const H=[];
const isObj=v=>v!==null&&typeof v==="object";
const rt={
None:{$:"None"},Some:v=>({$:"Some",_:[v]}),
out:null,
nm:l=>{throw new Error("no match (line "+l+")")},
fail:m=>{throw new Error(m)},
mat:(rows,cols,d)=>({$mat:1,rows,cols,d}),
matRows:rs=>{const c=rs.length?rs[0].length:0;rs.forEach((r,i)=>{if(r.length!==c)throw new Error("matrix: row "+i+" has "+r.length+" entries, row 0 has "+c)});return rt.mat(rs.length,c,rs.flat())},
matList:m=>Array.from({length:m.rows},(_,i)=>m.d.slice(i*m.cols,(i+1)*m.cols)),
matT:m=>rt.mat(m.cols,m.rows,Array.from({length:m.rows*m.cols},(_,k)=>m.d[(k%m.rows)*m.cols+Math.floor(k/m.rows)])),
matMul:(a,b)=>{if(!a.d.every(x=>typeof x==="number")||!b.d.every(x=>typeof x==="number")){const A=rt.ar,d=new Array(a.rows*b.cols).fill(0);for(let i=0;i<a.rows;i++)for(let k=0;k<a.cols;k++){const x=a.d[i*a.cols+k];for(let j=0;j<b.cols;j++)d[i*b.cols+j]=A.add(d[i*b.cols+j],A.mul(x,b.d[k*b.cols+j]))}return rt.mat(a.rows,b.cols,d)}const d=new Array(a.rows*b.cols).fill(0);for(let i=0;i<a.rows;i++)for(let k=0;k<a.cols;k++){const x=a.d[i*a.cols+k];for(let j=0;j<b.cols;j++)d[i*b.cols+j]+=x*b.d[k*b.cols+j]}return rt.mat(a.rows,b.cols,d)},
matIx:(i,n,what)=>{if(!Number.isInteger(i)||i<0||i>=n)throw new Error(what+" "+i+" does not exist: there are "+n+" (counting from 0)");return i},
eigen:m=>{const n=m.rows;if(m.cols!==n)throw new Error("eigen: the matrix must be square, not "+m.rows+" × "+m.cols);
  const a=Array.from({length:n},(_,i)=>Float64Array.from(m.d.slice(i*n,i*n+n)));let scale=0;
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){scale=Math.max(scale,Math.abs(a[i][j]));}
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(Math.abs(a[i][j]-a[j][i])>1e-9*(scale||1))throw new Error("eigen: the matrix must be symmetric (entry "+(i+1)+","+(j+1)+" differs from "+(j+1)+","+(i+1)+")");
  const v=Array.from({length:n},(_,i)=>{const r=new Float64Array(n);r[i]=1;return r});
  for(let sweep=0;sweep<60;sweep++){let off=0;for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)off+=a[i][j]*a[i][j];
    if(off<=1e-30*(scale*scale||1))break;
    for(let p=0;p<n;p++)for(let q=p+1;q<n;q++){const apq=a[p][q];if(Math.abs(apq)<1e-300)continue;
      const th=(a[q][q]-a[p][p])/(2*apq),t=Math.sign(th||1)/(Math.abs(th)+Math.sqrt(th*th+1)),c=1/Math.sqrt(t*t+1),s=t*c;
      for(let k=0;k<n;k++){const akp=a[k][p],akq=a[k][q];a[k][p]=c*akp-s*akq;a[k][q]=s*akp+c*akq}
      for(let k=0;k<n;k++){const apk=a[p][k],aqk=a[q][k];a[p][k]=c*apk-s*aqk;a[q][k]=s*apk+c*aqk}
      for(let k=0;k<n;k++){const vkp=v[k][p],vkq=v[k][q];v[k][p]=c*vkp-s*vkq;v[k][q]=s*vkp+c*vkq}}}
  const out=[];for(let i=0;i<n;i++){const vec=Array.from({length:n},(_,k)=>v[k][i]);let big=0;for(const x of vec)if(Math.abs(x)>Math.abs(big))big=x;
    const sg=big<0?-1:1;out.push({value:a[i][i],vector:vec.map(x=>x*sg)})}
  return out.sort((x,y)=>x.value-y.value)},
matSolve:(a,b)=>{const n=a.rows,m=rt.matList(a).map((r,i)=>[...r,b[i]]);
for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(m[r][c])>Math.abs(m[p][c]))p=r;
if(Math.abs(m[p][c])<1e-300)throw new Error("solve: the matrix is singular (its columns are not independent)");[m[c],m[p]]=[m[p],m[c]];
for(let r=0;r<n;r++)if(r!==c){const f=m[r][c]/m[c][c];for(let k=c;k<=n;k++)m[r][k]-=f*m[c][k]}}
return m.map((r,i)=>r[n]/r[i])},

eq:(a,b)=>{if(a===b)return true;if(a&&a.$dual||b&&b.$dual)return rt.ar.prim(a)===rt.ar.prim(b);if(!isObj(a)||!isObj(b))return a!==a&&b!==b;const ka=Object.keys(a),kb=Object.keys(b);return ka.length===kb.length&&ka.every(k=>rt.eq(a[k],b[k]))},
// Effect handlers. H is the stack of active handlers, innermost last. A clause either answers (mode 1: its value
// is the operation's result), stops the computation (mode 0: its value is the handler's), or is general (mode 2:
// it gets resume, a function, and may call it any number of times, anywhere). A handler with a general clause
// runs its computation so that it can be replayed: every answer from outside its frame is recorded in its log,
// and resume v runs the computation again from the start, answering from the log (printing nothing again), then
// with v, then live. qurio code is pure, so the replayed run takes exactly the same steps.
h:(e,ret,ops,body,ps={})=>{
  if(!Object.values(ops).some(o=>o[0]===2)){const id={},f={e,ops,id,ps};H.push(f);const d=H.length;let v;
    try{v=body()}catch(x){H.length=d-1;if(x&&x.$abort===id)return x.v;throw x}
    H.length=d-1;return ret?ret(v,f.ps):v}
  // a general clause runs here, after the computation has been unwound to this frame: so each resume adds a
  // few stack frames, not the whole depth of the computation
  const run=(log,ps)=>{const id={},f={e,ops,id,ps,log,pos:0,run};H.push(f);const d=H.length;let v;
    try{v=body()}catch(x){H.length=d-1;if(x&&x.$abort===id)return x.v;
      if(x&&x.$op===id){const{fn,arg,log,ps}=x;return fn(arg,(v,u)=>run([...log,v],u?{...ps,...u}:{...ps}),f.ps)}
      throw x}
    H.length=d-1;return ret?ret(v,f.ps):v};
  return run([],ps)},
p:(e,op,x)=>{let i=H.length-1;for(;i>=0;i--)if(H[i].e===e)break;
  if(i<0)throw new Error("unhandled effect "+e);
  for(let j=H.length-1;j>=i;j--){const r=H[j];if(r.log&&r.pos<r.log.length){const v=r.log[r.pos++];rt.rec(j+1,v);return v}}
  const f=H[i],[mode,fn]=f.ops[op];
  if(mode===2)throw{$op:f.id,fn,arg:x,log:f.log.slice(),ps:{...f.ps}};
  let v;if(i===H.length-1){H.length=i;try{v=fn(x,null,f.ps)}finally{H.push(f)}}else{const saved=H.splice(i);try{v=fn(x,null,f.ps)}finally{H.push(...saved)}}
  if(mode===1){rt.rec(i,v);return v}
  throw{$abort:f.id,v}},
rec:(from,v)=>{for(let j=from;j<H.length;j++){const r=H[j];if(r.log){r.log.push(v);r.pos++}}},
io:th=>{for(let j=H.length-1;j>=0;j--){const r=H[j];if(r.log&&r.pos<r.log.length)return r.log[r.pos++]}const v=th();rt.rec(0,v);return v},
op:(e,op)=>x=>rt.p(e,op,x),
hv:(e,r,body)=>rt.h(e,0,Object.fromEntries(Object.keys(r).map(k=>[k,[1,()=>r[k]]])),body),
// numbers: plain from 0.001 to a million (and whole numbers below 1e15), otherwise 2.455e-15, 1.989e30
num:v=>{if(Number.isNaN(v))return"NaN";if(!Number.isFinite(v))return v>0?"Infinity":"-Infinity";const a=Math.abs(v);if(Number.isInteger(v)&&(a<1e6||(a<1e15&&v!==+v.toPrecision(6))))return String(v);if(a===0||(a>=1e-3&&a<1e6))return String(+v.toPrecision(6));const[m,e]=v.toExponential(5).split("e");return String(+m)+"e"+(+e)},
// a unit after a number: u is the unit (a string), { e: u } for the elements of a list, vector or matrix, { f: { k: u } } for a record's fields
unit:(s,u,d)=>typeof u==="string"&&u?(d&&/ /.test(s)?"("+s+")":s)+" "+u:s,
show:(v,d=0,u)=>{
if(isObj(v)&&v.$grid)return rt.g.show(v);
if(isObj(v)&&v.$cmd)return"<command: "+v.d+">";
if(isObj(v)&&v.$app)return"<app>";
if(v===undefined)return"()";
if(typeof v==="number")return rt.unit(rt.num(v),u,0);
if(isObj(v)&&v.$shown){const sc=x=>rt.ar.div(x,v.u),w=v.v,t=Array.isArray(w)?w.map(sc):isObj(w)&&w.$mat?rt.mat(w.rows,w.cols,w.d.map(sc)):sc(w);return rt.show(t,d,Array.isArray(w)||isObj(w)&&w.$mat?{e:v.l}:v.l)}
if(isObj(v)&&v.$cx){const r=rt.ar.prim(v.re),i=rt.ar.prim(v.im),s=i===0?rt.num(r)+" + 0i":(r===0?"":rt.num(r)+(i<0?" - ":" + "))+(r===0&&i<0?"-":"")+rt.num(Math.abs(i))+"i",w=typeof u==="string"&&u;return w?"("+s+") "+u:d&&/ /.test(s)?"("+s+")":s}
if(typeof v==="string")return d?JSON.stringify(v):v;
if(typeof v==="boolean")return String(v);
if(typeof v==="function")return"<fn>";
if(Array.isArray(v)){const n=20,e=u&&u.e,one=typeof e==="string"&&e,s=v.slice(0,n).map(x=>rt.show(x,1,one?undefined:e));if(v.length>n)s.push("… "+(v.length-n)+" more");const t="["+s.join(", ")+"]";return one?t+" "+e:t}
if(isObj(v)&&v.$mat){const n=12,e=u&&u.e,one=typeof e==="string"&&e,rs=rt.matList(v).slice(0,n).map(r=>rt.show(r,1,one?undefined:{e}));if(v.rows>n)rs.push("… "+(v.rows-n)+" more rows");const t=d?"["+rs.join(", ")+"]":"["+rs.join(",\n ")+"]";return one?t+" "+e:t}
if(isObj(v)){if(v.$view)return"<"+v.$view+">";if(v.$dist)return"<"+v.$dist+">";if(v.$seq)return rt.z.show(v);if(v.$dual)return rt.show(rt.ar.prim(v),d);if(v.$plot)return"<chart>";if(v.$sparse)return"<sparse "+v.n+" × "+v.n+", "+v.idx.length+" entries>";if(v.$scene)return"<3D view>";if(v.$optic)return"<optic>";if(v.$layer)return"<"+v.$layer+" layer>";if(typeof v.$==="string"){const a=(v._||[]).map(x=>{const s=rt.show(x,1);return isObj(x)&&x._&&x._.length?"("+s+")":s});return[v.$,...a].join(" ")}
const ks=Object.keys(v),f=u&&u.f||{};return ks.length?"{ "+ks.map(k=>k+" = "+rt.show(v[k],1,f[k])).join(", ")+" }":"{}"}
return String(v)},
plain:r=>isObj(r)&&!Array.isArray(r)&&!r.$&&!r.$cx&&!r.$shown&&!r.$view&&!r.$plot&&!r.$scene&&!r.$sparse&&!r.$layer&&!r.$mat&&!r.$grid,
scalarTree:r=>rt.plain(r)&&Object.values(r).every(x=>x===null||typeof x!=="object"||x.$shown&&!Array.isArray(x.v)||x.$cx||rt.scalarTree(x)),
flatRow:(r,pre="")=>Object.assign({},...Object.entries(r).map(([k,x])=>rt.plain(x)?rt.flatRow(x,pre+k+"."):{[pre+k]:x})),
flat:v=>Array.isArray(v)&&v.length>0&&v.every(rt.scalarTree),
esc:s=>String(s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"})[c]),
table:(rows0,max=10,u)=>{const rows=rows0.map(r=>rt.flatRow(r)),ks=Object.keys(rows[0]),cell=x=>"<td>"+rt.esc(typeof x==="number"?rt.num(x):x&&(x.$shown||x.$cx)?rt.show(x,1):x)+"</td>",sl=Object.fromEntries(ks.map(k=>{const l=rows[0][k]&&rows[0][k].$shown&&typeof rows[0][k].v==="number"?rows[0][k].l:"";return[k,l&&rows.every(r=>r[k]&&r[k].$shown&&r[k].l===l&&typeof r[k].v==="number")?l:""]})),uo=k=>{if(sl[k])return" ("+sl[k]+")";let w=u;for(const p of k.split("."))w=w&&w.f&&w.f[p];return typeof w==="string"&&w?" ("+w+")":""},val=(k,x)=>sl[k]?rt.ar.div(x.v,x.u):x;return"<table class='qurio-table'><thead><tr>"+ks.map(k=>"<th>"+rt.esc(k+uo(k))+"</th>").join("")+"</tr></thead><tbody>"+rows.slice(0,max).map(r=>"<tr>"+ks.map(k=>cell(val(k,r[k]))).join("")+"</tr>").join("")+"</tbody></table><div class='qurio-caption'>"+rows.length+" rows × "+ks.length+" columns"+(rows.length>max?" (first "+max+" shown)":"")+"</div>"},
bundle:(v,u)=>{
if(v===undefined)return null;
if(isObj(v)&&(v.$app||v.$ui)&&rt.appBundle)return rt.appBundle(v);
if(isObj(v)&&v.$view){
if(v.$view==="vega")return{"application/vnd.vegalite.v5+json":JSON.parse(JSON.stringify({$schema:"https://vega.github.io/schema/vega-lite/v5.json",...v.v})),"text/plain":"<chart>"};
if(v.$view==="table")return rt.flat(v.v)?{"text/html":rt.table(v.v,v.v.length),"text/plain":rt.show(v.v)}:{"text/plain":rt.show(v.v)};
return{[v.$view]:v.v,"text/plain":v.v}}
if(isObj(v)&&v.$scene){const d=rt.sp.pack(rt.sceneData(v)),n=d.layers.reduce((s,l)=>s+l.p.length+(l.t?l.t.length:0),0);return{"application/vnd.qurio.scene+json":n>200000&&rt.sceneKeep?{id:rt.sceneKeep(d),n}:d,"text/plain":"<3D view: turn it with a finger or the mouse>"}}
if(isObj(v)&&(v.$plot||v.$layer))return rt.bundle({$view:"vega",v:rt.vl(v.$plot?v:rt.chart([v]))});
if(rt.isCols(v)){const rs=rt.rows(v),cu=u&&u.f?{f:Object.fromEntries(Object.entries(u.f).map(([k,w])=>[k,w&&w.e]))}:undefined;
return{"text/html":rt.table(rs,10,cu).replace(/<\/div>$/," · stored by column</div>"),"text/plain":rt.show(v,0,u)}}
if(rt.flat(v))return{"text/html":rt.table(v,10,u&&u.e),"text/plain":rt.show(v,0,u)};
return{"text/plain":rt.show(v,0,u)}},
grid:text=>{
const rows=[];let row=[],f="",q=false;
for(let i=0;i<text.length;i++){const c=text[i];
if(q){if(c==='"'){if(text[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
else if(c==='"')q=true;else if(c===","){row.push(f);f=""}else if(c==="\n"||c==="\r"){if(c==="\r"&&text[i+1]==="\n")i++;row.push(f);f="";if(row.length>1||row[0]!=="")rows.push(row);row=[]}else f+=c}
if(f!==""||row.length){row.push(f);rows.push(row)}
const[head,...body]=rows,miss=s=>s===""||s==="NA"||s==="NaN"||s==="null";
const numeric=head.map((_,j)=>body.every(r=>miss(r[j]??"")||Number.isFinite(+r[j])));
const missing={};head.forEach((h,j)=>{const n=body.filter(r=>miss(r[j]??"")).length;if(n)missing[h]=n});
const cell=(r,j)=>{const s=r[j]??"";return numeric[j]?(miss(s)?NaN:+s):(miss(s)?"":s)};
return{head,body,missing,cell}},
// a.b.c = v, creating the nested records on the way ("mu1.e" columns become { mu1 = { e } })
put:(o,path,v)=>{const ks=path.split(".");let t=o;for(const k of ks.slice(0,-1))t=t[k]??=({});t[ks[ks.length-1]]=v;return o},
csv:text=>{const g=rt.grid(text);
const out=g.body.map(r=>{const o={};g.head.forEach((h,j)=>rt.put(o,h,g.cell(r,j)));return o});
Object.defineProperty(out,"$missing",{value:g.missing});return out},
csvColumns:text=>{const g=rt.grid(text),o={};g.head.forEach((h,j)=>rt.put(o,h,g.body.map(r=>g.cell(r,j))));return o},
leaves:(o,pre="")=>Object.entries(o).flatMap(([k,v])=>Array.isArray(v)?[[pre+k,v]]:isObj(v)?rt.leaves(v,pre+k+"."):[]),
rows:c=>{const ls=rt.leaves(c),n=ls.length?Math.min(...ls.map(l=>l[1].length)):0;
return Array.from({length:n},(_,i)=>{const o={};for(const[p,v]of ls)rt.put(o,p,v[i]);return o})},
columns:rs=>{const shape=(v,get)=>isObj(v)&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).map(k=>[k,shape(v[k],r=>get(r)[k])])):rs.map(get);
return rs.length?shape(rs[0],r=>r):{}},
isCols:v=>isObj(v)&&!v.$&&!v.$view&&!v.$plot&&!v.$layer&&(()=>{const ls=rt.leaves(v);return ls.length>0&&ls.length===rt.count(v)&&ls.every(l=>l[1].length===ls[0][1].length)})(),
count:o=>Object.values(o).reduce((n,v)=>n+(isObj(v)&&!Array.isArray(v)?rt.count(v):1),0),
named:(f,n)=>(f.$name=n,f),
// ---------------------------------------------------------------- Apache Arrow
// Columns (a record of lists, nested records for struct columns) <-> Arrow tables and IPC files.
fromArrowTable:(A,t)=>{const col=v=>{if(v.type.typeId===A.Type.Struct)return Object.fromEntries(v.type.children.map((c,i)=>[c.name,col(v.getChildAt(i))]));
 const n=v.length,out=new Array(n);const isNum=typeof v.get(0)==="number"||typeof v.get(0)==="bigint";
 for(let i=0;i<n;i++){const x=v.get(i);out[i]=x===null||x===undefined?(isNum?NaN:""):typeof x==="bigint"?Number(x):x}return out};
 return Object.fromEntries(t.schema.fields.map(f=>[f.name,col(t.getChild(f.name))]))},
toArrowTable:(A,v)=>A.tableFromJSON(Array.isArray(v)?v:rt.rows(v)),
arrowLeaves:fs=>fs.reduce((n,f)=>n+(f.type.children&&f.type.children.length&&f.type.typeId===13?rt.arrowLeaves(f.type.children):1),0),
// ---------------------------------------------------------------- optics
// An optic focuses on parts of a value: list gives them, over rewrites them (copying, never mutating).
optic:(list,over)=>({$optic:true,list,over}),
lens:f=>{if(typeof f!=="function"||!f.$name)throw new Error("lens needs a field path, such as lens .mu1.e");const ks=f.$name.split(".");
 const get=s=>ks.reduce((o,k)=>o[k],s),put=(s,v,i)=>i===ks.length?v:{...s,[ks[i]]:put(s[ks[i]],v,i+1)};
 return rt.optic(s=>[get(s)],(s,g)=>put(s,g(get(s)),0))},
andThen:(a,b)=>rt.optic(s=>a.list(s).flatMap(x=>b.list(x)),(s,g)=>a.over(s,x=>b.over(x,g))),
// ---------------------------------------------------------------- charts
// A layer is { $layer, rows, enc: { x, y, ... } (functions), name? }; a chart holds layers and options.
// Defaults: the validated categorical palette in fixed order (blue, orange, aqua, ...), text in neutral
// inks, recessive grid, 2px lines, 8px markers, tooltips on, a legend only when layers are named.
pal:["#257de0","#f47230","#00b894","#f2a600","#ee7fac","#008a17","#6a4ce2","#ec4647"],
ink:"#191919",ink2:"#666666",rule:"#9a9a9a",
layer:(kind,rows,enc,extra)=>({$layer:kind,rows,enc,...extra}),
chart:layers=>({$plot:true,layers,o:{}}),
fn2:(c,u)=>(c.u2=u,c),
sparse:(n,es)=>{const P=rt.ar?rt.ar.prim:x=>x,rows=Array.from({length:n},()=>new Map());
  for(const e of es){const i=e.row,j=e.col;if(!(i>=0&&i<n&&j>=0&&j<n&&Number.isInteger(i)&&Number.isInteger(j)))throw new Error("sparse: entry ("+i+", "+j+") is outside a "+n+" × "+n+" matrix");const m=rows[i];m.set(j,(m.get(j)||0)+P(e.value))}
  const ptr=new Int32Array(n+1);let nnz=0;rows.forEach((m,i)=>{nnz+=m.size;ptr[i+1]=nnz});
  const idx=new Int32Array(nnz),val=new Float64Array(nnz);rows.forEach((m,i)=>{let k=ptr[i];for(const [j,v] of [...m.entries()].sort((a,b)=>a[0]-b[0])){idx[k]=j;val[k]=v;k++}});
  return{$sparse:true,n,ptr,idx,val}},
spMul:(a,v)=>{if(v.length!==a.n)throw new Error("mulSparse: a "+a.n+" × "+a.n+" matrix times a vector of "+v.length);let plain=true;for(let i=0;i<v.length;i++)if(typeof v[i]!=="number"){plain=false;break}
  const x=plain?v:v.map(rt.ar?rt.ar.prim:y=>y),n=a.n,ptr=a.ptr,idx=a.idx,val=a.val,out=new Array(n);
  for(let i=0;i<n;i++){let s=0;for(let k=ptr[i],e=ptr[i+1];k<e;k++)s+=val[k]*x[idx[k]];out[i]=s}return out},
spSolve:(a,b0)=>{const n=a.n;if(b0.length!==n)throw new Error("solveCG: a "+n+" × "+n+" matrix and a vector of "+b0.length);const P=rt.ar?rt.ar.prim:x=>x,b=Float64Array.from(b0,P);
  const d=new Float64Array(n);for(let i=0;i<n;i++)for(let k=a.ptr[i];k<a.ptr[i+1];k++)if(a.idx[k]===i)d[i]=a.val[k];
  for(let i=0;i<n;i++)if(!(d[i]>0))throw new Error("solveCG needs a symmetric positive definite matrix; row "+i+" has the diagonal entry "+d[i]+" (a part of the structure that is not held in place?)");
  const mul=(x,y)=>{for(let i=0;i<n;i++){let s=0;for(let k=a.ptr[i];k<a.ptr[i+1];k++)s+=a.val[k]*x[a.idx[k]];y[i]=s}};
  const x=new Float64Array(n),r=Float64Array.from(b),z=new Float64Array(n),p=new Float64Array(n),q=new Float64Array(n);
  for(let i=0;i<n;i++){z[i]=r[i]/d[i];p[i]=z[i]}let rz=0,bb=0;for(let i=0;i<n;i++){rz+=r[i]*z[i];bb+=b[i]*b[i]}
  if(bb===0)return Array.from(x);const tol=1e-20*bb;let it=0;
  for(;it<20*n;it++){mul(p,q);let pq=0;for(let i=0;i<n;i++)pq+=p[i]*q[i];const al=rz/pq;let rr=0;
    for(let i=0;i<n;i++){x[i]+=al*p[i];r[i]-=al*q[i];rr+=r[i]*r[i]}if(rr<tol)break;
    let rz2=0;for(let i=0;i<n;i++){z[i]=r[i]/d[i];rz2+=r[i]*z[i]}const be=rz2/rz;rz=rz2;for(let i=0;i<n;i++)p[i]=z[i]+be*p[i]}
  if(it>=20*n)throw new Error("solveCG did not converge in "+(20*n)+" steps");
  rt.lastCG={steps:it+1};return Array.from(x)},
opt:(k,v)=>c=>c&&(c.$plot||c.$scene)?{...c,o:{...c.o,[k]:v}}:c,
// log-axis ticks: whole decades over wide ranges, else 1-2-5 or 1-3 steps
logTicks:(lo,hi)=>{if(!(lo>0)||!(hi>lo))return undefined;const d=Math.log10(hi/lo),ms=d>4?[1]:d>2?[1,3]:[1,2,5],out=[];
for(let e=Math.floor(Math.log10(lo));e<=Math.ceil(Math.log10(hi));e++)for(const m of ms){const v=m*10**e;if(v>=lo*0.999&&v<=hi*1.001)out.push(+v.toPrecision(3))}return out},
extent:(ls,ch)=>{let lo=Infinity,hi=-Infinity;for(const l of ls){const f=l.enc&&l.enc[ch];if(!f)continue;for(const r of l.rows){const v=f(r);if(typeof v==="number"&&v>0){if(v<lo)lo=v;if(v>hi)hi=v}}}return[lo,hi]},
wrap:(t,n)=>{const out=[];let line="";for(const w of String(t).split(/\s+/)){if(line&&(line+" "+w).length>n){out.push(line);line=w}else line=line?line+" "+w:w}if(line)out.push(line);return out.length>1?out:out[0]??""},
fieldName:f=>typeof f==="function"&&f.$name?f.$name.split(".").pop():undefined,
vl:c=>{
const o=c.o,ls=c.layers,SERIES=new Set(["line","points","steps","bars","errorBars","curve","histogram","pointsBy","histogramBy"]);
let slot=0;const dom=[],rng=[];
const colorOf=l=>{if(!SERIES.has(l.$layer))return null;const col=rt.pal[Math.min(slot++,7)];if(l.name){dom.push(l.name);rng.push(col)}return col};
const groups=l=>{const gs=[...new Set(l.rows.map(r=>String(l.enc.g(r))))];for(const g of gs){dom.push(g);rng.push(rt.pal[Math.min(slot++,7)])}};
// tiles: ordered categories on one blue ramp, darkest first (steps 650 to 250: all clear 2:1 on white)
const RAMP=["#0f4a96","#2370cd","#519ced","#84b9f3"],GREY="#d4d4d4";
const tileGroups=l=>{const gs=[...new Set(l.rows.map(r=>String(l.enc.g(r))))].sort();gs.forEach((g,i)=>{dom.push(g);rng.push(RAMP[Math.min(i,RAMP.length-1)])})};
const cols=ls.map(l=>{if(/By$/.test(l.$layer)){groups(l);return null}if(l.$layer==="tiles"){tileGroups(l);return null}if(l.$layer==="shade"){if(l.name){dom.push(l.name);rng.push(GREY)}return GREY}return colorOf(l)});
const S={domain:dom,range:rng},LG=dom.length?{title:null,orient:"top",direction:"horizontal",...(dom.length>2?{columns:2}:{})}:null;
const first=ls.find(l=>l.enc&&l.enc.x);
const xt=o.xLabel??(first&&rt.fieldName(first.enc.x)),yt=o.yLabel??(first&&first.enc.y?rt.fieldName(first.enc.y):first&&/histogram/.test(first.$layer)?"count":undefined);
const nominalX=first&&first.rows.length&&typeof first.enc.x(first.rows[0])==="string";
const zeroY=!o.logY&&ls.some(l=>/bars|histogram|steps/.test(l.$layer));
const X={field:"x",type:nominalX?"nominal":"quantitative",title:xt??null,
  scale:nominalX?undefined:{type:o.logX?"log":"linear",...(o.logX?{}:{zero:false}),nice:!o.xRange&&!o.logX,...(o.xRange?{domain:o.xRange}:{})},
  axis:nominalX?{labelAngle:0}:o.logX?{format:"~r",values:rt.logTicks(...(o.xRange??rt.extent(ls,"x")))}:{},...(nominalX?{sort:"-y"}:{})};
const Y={field:"y",type:"quantitative",stack:null,title:yt??null,scale:{type:o.logY?"log":"linear",...(o.logY?{}:{zero:zeroY}),...(o.yRange?{domain:o.yRange}:{})},axis:o.logY?{format:"~r",values:rt.logTicks(...(o.yRange??rt.extent(ls,"y")))}:{}};
const tip=[{field:"x",title:xt||"x",...(nominalX?{}:{format:".4~g"})},{field:"y",title:yt||"y",format:".4~g"}];
// beside a heat map's colour scale, named layers use the stroke channel: one legend for them, not one per layer
const CH=ls.some(l=>/heat|diverging|tiles/.test(l.$layer))?"stroke":"color";
const col=(l,c)=>l.name?{[CH]:{datum:l.name,scale:S,legend:LG}}:{};
const gcol={color:{field:"g",type:"nominal",title:null,scale:S,legend:LG}};
const mk=(l,c,m)=>({...m,...(l.name?{}:{color:c})});
const spec=(l,i)=>{const E=l.enc,R=l.rows,c=cols[i];
switch(l.$layer){
case"line":case"curve":return{data:{values:R.map(r=>({x:E.x(r),y:E.y(r)}))},mark:mk(l,c,{type:"line",strokeWidth:2}),encoding:{x:X,y:Y,tooltip:tip,...col(l,c)}};
case"points":return{data:{values:R.map(r=>({x:E.x(r),y:E.y(r)}))},mark:mk(l,c,{type:"point",filled:true,size:50,opacity:.85}),encoding:{x:X,y:Y,tooltip:tip,...col(l,c)}};
case"pointsBy":{return{data:{values:R.map(r=>({x:E.x(r),y:E.y(r),g:String(E.g(r))}))},mark:{type:"point",filled:true,size:50,opacity:.8},encoding:{x:X,y:Y,...gcol,tooltip:[...tip,{field:"g",title:rt.fieldName(E.g)||"group"}]}}}
case"steps":return{data:{values:R.map(r=>({x:E.x(r),y:E.y(r)})).sort((a,b)=>a.x-b.x)},mark:mk(l,c,{type:"area",interpolate:"step",fillOpacity:ls.filter(q=>q.$layer==="steps").length>1?0:.2,line:{strokeWidth:1.5,...(l.name?{}:{color:c})}}),encoding:{x:X,y:Y,tooltip:tip,...col(l,c)}};
case"bars":{const vs=R.map(r=>({x:E.x(r),y:E.y(r)}));
 if(nominalX)return{data:{values:vs},mark:mk(l,c,{type:"bar",cornerRadiusEnd:4}),encoding:{x:X,y:Y,tooltip:tip,...col(l,c)}};
 const xs=[...new Set(vs.map(v=>v.x))].sort((a,b)=>a-b);let w=Infinity;for(let i=1;i<xs.length;i++)w=Math.min(w,xs[i]-xs[i-1]);if(!isFinite(w))w=1;
 return{data:{values:vs.map(v=>({...v,x0:v.x-w/2,x1:v.x+w/2}))},mark:mk(l,c,{type:"bar",stroke:"#ffffff",strokeWidth:.5}),encoding:{x:{...X,field:"x0",bin:{binned:true}},x2:{field:"x1"},y:Y,tooltip:tip,...col(l,c)}}}
case"histogram":case"histogramBy":{
 return{data:{values:R.map(r=>({x:E.x(r),...(E.g?{g:String(E.g(r))}:{})}))},mark:E.g?{type:"bar",fillOpacity:.12,strokeWidth:1.6}:{type:"bar",stroke:"#ffffff",strokeWidth:.5,...(l.name?{}:{color:c})},
 encoding:{x:{...X,bin:{maxbins:30},scale:undefined},y:{...Y,aggregate:"count",field:undefined,stack:E.g?false:undefined,title:yt??"count"},...(E.g?{...gcol,stroke:{field:"g",type:"nominal",scale:S,legend:LG}}:col(l,c))}}}
case"errorBars":{const vs=R.map(r=>{const y=E.y(r),e=E.e(r);return{x:E.x(r),y,lo:y-e,hi:y+e}});
 return{data:{values:vs},layer:[{mark:mk(l,c,{type:"rule",strokeWidth:1.2}),encoding:{x:X,y:{...Y,field:"lo"},y2:{field:"hi"},...col(l,c)}},
  {mark:mk(l,c,{type:"point",filled:true,size:40,opacity:1}),encoding:{x:X,y:Y,tooltip:[...tip,{field:"hi",title:"+1σ",format:".4~g"},{field:"lo",title:"−1σ",format:".4~g"}],...col(l,c)}}]}}
case"tiles":case"shade":{const step=f=>{const vs=[...new Set(R.map(f))].sort((a,b)=>a-b);let d=Infinity;for(let i=1;i<vs.length;i++)d=Math.min(d,vs[i]-vs[i-1]);return isFinite(d)?d:1};
 const dx=step(E.x),dy=step(E.y),g=l.$layer==="tiles";
 return{data:{values:R.map(r=>({x:E.x(r),y:E.y(r),x0:E.x(r)-dx/2,x1:E.x(r)+dx/2,y0:E.y(r)-dy/2,y1:E.y(r)+dy/2,...(g?{g:String(E.g(r))}:{})}))},
  mark:{type:"rect",...(g||l.name?{}:{color:GREY})},encoding:{x:{...X,field:"x0"},x2:{field:"x1"},y:{...Y,field:"y0"},y2:{field:"y1"},...(g?gcol:col(l,c)),tooltip:[...tip,...(g?[{field:"g",title:rt.fieldName(E.g)||"group"}]:[])]}}}
case"heat":case"diverging":{const step=f=>{const vs=[...new Set(R.map(f))].sort((a,b)=>a-b);let d=Infinity;for(let i=1;i<vs.length;i++)d=Math.min(d,vs[i]-vs[i-1]);return isFinite(d)?d:1};
 // continuous colour: one blue ramp, light to dark; diverging: blue below zero, red above, grey at zero
 const dx=step(E.x),dy=step(E.y),div=l.$layer==="diverging",zt=rt.fieldName(E.z)||"value";
 const vals=R.map(r=>({x:E.x(r),y:E.y(r),z:E.z(r)})).filter(v=>typeof v.z==="number"&&isFinite(v.z)).map(v=>({...v,x0:v.x-dx/2,x1:v.x+dx/2,y0:v.y-dy/2,y1:v.y+dy/2}));
 const m=div?Math.max(...vals.map(v=>Math.abs(v.z)),1e-12):0;
 const scale=div?{domain:[-m,0,m],range:["#338ced","#efefef","#ec4647"]}:{range:["#cce3fd","#84b9f3","#338ced","#1757ac","#0e3d7e"]};
 return{data:{values:vals},mark:{type:"rect"},encoding:{x:{...X,field:"x0",scale:{...X.scale,nice:false,domain:[Math.min(...vals.map(v=>v.x0)),Math.max(...vals.map(v=>v.x1))]}},x2:{field:"x1"},
  y:{...Y,field:"y0",scale:{...Y.scale,nice:false,zero:false,domain:[Math.min(...vals.map(v=>v.y0)),Math.max(...vals.map(v=>v.y1))]}},y2:{field:"y1"},
  color:{field:"z",type:"quantitative",title:o.zLabel??zt,scale,legend:{orient:"bottom",direction:"horizontal",gradientLength:Math.max(120,Math.min(400,(o.width??Math.min(760,(rt.out&&rt.out.chartWidth&&rt.out.chartWidth())||330))-120)),format:".3~g",titleOrient:"left",titleAnchor:"middle"}},
  tooltip:[...tip,{field:"z",title:o.zLabel??zt,format:".4~g"}]}}}
case"guide":return{data:{values:R.map(r=>({x:E.x(r),y:E.y(r)}))},mark:{type:"line",strokeDash:[5,4],strokeWidth:1.5,color:rt.ink2},encoding:{x:X,y:Y}};
case"band":return{data:{values:[{a:l.lo,b:l.hi}]},mark:{type:"rect",color:"#ececec"},encoding:{x:{...X,field:"a"},x2:{field:"b"}}};
case"labels":return{data:{values:R.map(r=>({x:E.x(r),y:E.y(r),t:E.t(r)}))},mark:{type:"text",dy:-7,fontSize:12,fontWeight:600,color:rt.ink},encoding:{x:X,y:Y,text:{field:"t"}}};
case"rules":return{data:{values:R.map(r=>({x:E.x(r),t:E.t(r)}))},layer:[{mark:{type:"rule",strokeDash:[4,3],color:rt.rule}},
  {mark:{type:"text",angle:270,align:"right",baseline:"bottom",dx:-4,dy:-3,y:0,fontSize:11,color:rt.ink2},encoding:{text:{field:"t"}}}],encoding:{x:X}};
}};
const clip=m=>({...m,...(m.mark?{mark:typeof m.mark==="string"?{type:m.mark,clip:true}:{...m.mark,clip:true}}:{}),...(m.layer?{layer:m.layer.map(clip)}:{})});
const layer=ls.map(spec).map(m=>o.xRange||o.yRange?clip(m):m);
// the whole chart (axes included) about o.width wide; long titles wrap instead of widening it
// width: the notebook's output width (a phone screen, give or take), up to 760 px; o.width wins
const fill=!o.width&&!(rt.out&&rt.out.chartFill&&!rt.out.chartFill()),avail=(rt.out&&rt.out.chartWidth&&rt.out.chartWidth())||330,W=o.width??Math.max(260,Math.min(760,avail));
// a map (heat layer) keeps its proportions: one degree is as wide as it is tall, give or take
const geo=l=>/^(lon|longitude)$/i.test(rt.fieldName(l.enc.x)||"")&&/^(lat|latitude)$/i.test(rt.fieldName(l.enc.y)||"");
const hl=ls.find(l=>(l.$layer==="heat"||l.$layer==="diverging")&&geo(l));
const anyHeat=ls.some(l=>l.$layer==="heat"||l.$layer==="diverging");
let H=o.height??Math.round(Math.max(200,Math.min(380,(W-56)*0.62)));
if(hl&&!o.height){const xs=hl.rows.map(hl.enc.x),ys=hl.rows.map(hl.enc.y),sx=Math.max(...xs)-Math.min(...xs),sy=Math.max(...ys)-Math.min(...ys);if(sx>0&&sy>0)H=Math.round(Math.max(120,Math.min(420,(W-56)*sy/sx)))}
return{width:fill?"container":W-56,height:H,...(fill?{autosize:{type:"fit-x",contains:"padding"}}:{}),
 ...(o.title?{title:{text:rt.wrap(o.title,Math.floor((W-44)/8.6)),...(o.subtitle?{subtitle:rt.wrap(o.subtitle,Math.floor((W-44)/6.6))}:{}),anchor:"start",offset:10}}:{}),
 layer,
 config:{font:"system-ui, -apple-system, Segoe UI, Roboto, sans-serif",view:{stroke:"transparent"},
  title:{fontSize:15,fontWeight:600,color:rt.ink,subtitleFontSize:12,subtitleColor:rt.ink2,subtitlePadding:4},
  axis:{labelColor:rt.ink2,titleColor:rt.ink2,titleFontWeight:500,labelFontSize:11,titleFontSize:12,gridColor:"#ececec",domain:false,ticks:false,labelPadding:4,titlePadding:8},
  legend:{labelColor:rt.ink2,labelFontSize:12,symbolStrokeWidth:2,symbolSize:70,labelLimit:320,columnPadding:14},text:{font:"system-ui, sans-serif"}}}},
};
return rt})()`;
