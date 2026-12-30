// Tables as lists of records, with the verbs of data-frame libraries (dplyr, pandas) where the plain types
// cannot say what comes out: the checker gives these their types from the column named (check.ts,
// tableApp), so a misspelt column or a clash between two tables is found before anything runs.
//
//   summarise .species (\rows -> { n = length rows, mass = mean (map .body_mass_g rows) }) penguins
//       : List { species : Str, n : Num, mass : Num }          one row per species, the key column first
//   tally .island penguins : List { island : Str, n : Num }
//   innerJoin .id people visits : List { id : …, (people's columns), (visits' columns) }
//   describe penguins : a summary of every numeric column (count, missing, mean, sd, min, max)

export const TABLE_BUILTINS: [string, string, string][] = [
  // the types here are placeholders (not functions, so a table in parentheses stays a table): the checker's tableApp gives the real ones
  ['summarise', 'Js -> (List a -> b) -> List c -> d', 'l=>f=>xs=>$rt.t.summarise(l,f,xs)'],
  ['tally', 'Js -> List a -> b', 'l=>xs=>$rt.t.tally(l,xs)'],
  ['innerJoin', 'Js -> List a -> List b -> c', 'l=>xs=>ys=>$rt.t.innerJoin(l,xs,ys)'],
  ['describe', 'List { | r } -> List { column : Str, n : Num, missing : Num, mean : Num, sd : Num, min : Num, max : Num }', 'xs=>$rt.t.describe(xs)'],
];
export const TABLE_NAMES = TABLE_BUILTINS.map(b => b[0]);
/** The verbs whose first argument is a column (.name), typed by the checker. */
export const COLUMN_VERBS = ['summarise', 'tally', 'innerJoin'];

/** attached as $rt.t; no template literals inside */
export const TABLE_RUNTIME = String.raw`(rt=>{
const key=v=>typeof v==="object"&&v!==null?"o:"+rt.show(v,1):typeof v+":"+String(v);
const groups=(l,xs)=>{const m=new Map;for(const r of xs){const v=r[l],k=key(v);let g=m.get(k);if(!g)m.set(k,g={v,rows:[]});g.rows.push(r)}return[...m.values()]};
const t={};
t.summarise=(l,f,xs)=>groups(l,xs).map(g=>Object.assign({[l]:g.v},f(g.rows)));
t.tally=(l,xs)=>groups(l,xs).map(g=>({[l]:g.v,n:g.rows.length}));
t.innerJoin=(l,xs,ys)=>{const idx=new Map;for(const y of ys){const k=key(y[l]);let a=idx.get(k);if(!a)idx.set(k,a=[]);a.push(y)}
  const out=[];for(const x of xs)for(const y of idx.get(key(x[l]))||[])out.push(Object.assign({},x,y));return out};
t.describe=xs=>{if(!xs.length)return[];const out=[];
  for(const c of Object.keys(xs[0])){const vs=xs.map(r=>r[c]);if(!vs.every(v=>typeof v==="number"))continue;
    const ok=vs.filter(v=>!Number.isNaN(v)),n=ok.length,mean=n?ok.reduce((a,b)=>a+b,0)/n:NaN,
      sd=n>1?Math.sqrt(ok.reduce((a,b)=>a+(b-mean)*(b-mean),0)/(n-1)):NaN;
    out.push({column:c,n,missing:vs.length-n,mean,sd,min:n?Math.min(...ok):NaN,max:n?Math.max(...ok):NaN})}
  return out};
return t})`;
