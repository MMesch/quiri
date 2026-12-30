// Lazy sequences: possibly endless, computed only as far as something asks. Each element is computed once
// and kept (the functions are pure, so a kept element is the right one). For series, iterations and
// "repeat until it settles" without a made-up step limit:
//
//   iterate (\x -> (x + 2 / x) / 2) 1 |> settle 1e-12          -- √2 by Newton's method
//   naturals |> mapSeq (\k -> 1 / (k + 1) ^ 2) |> scanSeq (+) 0 |> prefix 5
//
// The functions passed in take no effects: an endless sequence that printed or failed as it went would
// do so at unpredictable times.

export const LAZY_BUILTINS: [string, string, string][] = [
  ['iterate', '(a -> a) -> a -> Seq a', 'f=>x=>$rt.z.iterate(f,x)'],
  ['unfold', '(b -> Opt { value : a, next : b }) -> b -> Seq a', 'f=>s=>$rt.z.unfold(f,s)'],
  ['naturals', 'Seq Num', '$rt.z.iterate(n=>n+1,0)'],
  ['mapSeq', '(a -> b) -> Seq a -> Seq b', 'f=>s=>$rt.z.map(f,s)'],
  ['filterSeq', '(a -> Bool) -> Seq a -> Seq a', 'p=>s=>$rt.z.filter(p,s)'],
  ['scanSeq', '(b -> a -> b) -> b -> Seq a -> Seq b', 'f=>b=>s=>$rt.z.scan(f,b,s)'],
  ['zipSeq', '(a -> b -> c) -> Seq a -> Seq b -> Seq c', 'f=>a=>b=>$rt.z.zip(f,a,b)'],
  ['prefix', '(n : Num where it >= 0) -> Seq a -> List a', 'n=>s=>$rt.z.prefix(n,s)'],
  ['takeWhile', '(a -> Bool) -> Seq a -> List a', 'p=>s=>$rt.z.takeWhile(p,s)'],
  ['firstWhere', '(a -> Bool) -> Seq a -> a', 'p=>s=>$rt.z.firstWhere(p,s)'],
  ['settle', '(Num<u> where it > 0) -> Seq Num<u> -> Num<u>', 'tol=>s=>$rt.z.settle(tol,s)'],
];
export const LAZY_NAMES = LAZY_BUILTINS.map(b => b[0]);

/** attached as $rt.z; no template literals inside */
export const LAZY_RUNTIME = String.raw`(rt=>{
const LIMIT=1000000;
// a node: {$seq:true, f: () => null | [head, tailNode]}, forced at most once
const node=f=>{let done=false,v;return{$seq:true,force:()=>{if(!done){v=f();done=true;f=null}return v}}};
const z={};
z.iterate=(f,x)=>node(()=>[x,z.iterate(f,f(x))]);
z.unfold=(f,s)=>node(()=>{const o=f(s);return o.$==="None"?null:[o._[0].value,z.unfold(f,o._[0].next)]});
z.map=(f,s)=>node(()=>{const c=s.force();return c&&[f(c[0]),z.map(f,c[1])]});
z.filter=(p,s)=>node(()=>{let c=s.force(),n=0;while(c&&!p(c[0])){if(++n>LIMIT)throw new Error("filterSeq: no element passed the test in "+LIMIT+" steps");c=c[1].force()}return c&&[c[0],z.filter(p,c[1])]});
z.scan=(f,b,s)=>node(()=>[b,node(()=>{const c=s.force();return c?z.scan(f,f(b)(c[0]),c[1]).force():null})]);
z.zip=(f,a,b)=>node(()=>{const x=a.force(),y=b.force();return x&&y&&[f(x[0])(y[0]),z.zip(f,x[1],y[1])]});
z.prefix=(n,s)=>{const out=[];let c=s.force();while(c&&out.length<n){out.push(c[0]);if(out.length<n)c=c[1].force()}return out};
z.takeWhile=(p,s)=>{const out=[];let c=s.force();while(c&&p(c[0])){out.push(c[0]);if(out.length>LIMIT)throw new Error("takeWhile: still going after "+LIMIT+" elements");c=c[1].force()}return out};
z.firstWhere=(p,s)=>{let c=s.force(),n=0;while(c){if(p(c[0]))return c[0];if(++n>LIMIT)throw new Error("firstWhere: no element passed the test in "+LIMIT+" steps");c=c[1].force()}throw new Error("firstWhere: the sequence ended and no element passed the test")};
z.settle=(tol,s)=>{let c=s.force(),n=0;if(!c)throw new Error("settle: the sequence is empty");let prev=c[0];c=c[1].force();
  while(c){const x=c[0];if(Math.abs(x-prev)<tol)return x;if(++n>LIMIT)throw new Error("settle: still changing by more than "+tol+" after "+LIMIT+" steps");prev=x;c=c[1].force()}
  throw new Error("settle: the sequence ended before it settled")};
z.show=s=>{try{const xs=[];let c=s.force();while(c&&xs.length<6){xs.push(c[0]);if(xs.length<6)c=c[1].force();else break}
  return "<sequence: "+xs.slice(0,5).map(x=>rt.show(x,1)).join(", ")+(xs.length>5||c&&xs.length===5?", …":"")+">"}catch(e){return "<sequence>"}};
return z})`;
