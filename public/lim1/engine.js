'use strict';
// Offline Micro inference. Row-major FP32 matrices exported from JAX.
const LIM=(()=>{
const W={}, vec=n=>new Float32Array(n);
for(const [k,b] of Object.entries(DATA.weights))
 W[k]=new Float32Array(Uint8Array.from(atob(b),c=>c.charCodeAt(0)).buffer);
const bytes=Array.from({length:256},(_,i)=>[i]), pairs=new Map();
DATA.merges.forEach(([a,b],i)=>{bytes[288+i]=bytes[a].concat(bytes[b]);pairs.set(a*2048+b,288+i)});
function encode(s){
 const result=[257];
 for(const u of s.match(/\s+|\S+/gu)||[]){
  let w=Array.from(new TextEncoder().encode(u));
  while(w.length>1){
   let best=Infinity;
   for(let i=1;i<w.length;i++)best=Math.min(best,pairs.get(w[i-1]*2048+w[i])??Infinity);
   if(best===Infinity)break;
   const [a,b]=DATA.merges[best-288],out=[];
   for(let i=0;i<w.length;i++){
    if(w[i]===a&&w[i+1]===b){out.push(best);i++}else out.push(w[i])
   }
   w=out
  }
  result.push(...w)
 }
 return result
}
function norm(x,g){
 let ss=0;for(let i=0;i<64;i++)ss+=x[i]*x[i];
 const d=1/Math.sqrt(ss/64+1e-5);
 return x.map((v,i)=>v*g[i]*d)
}
function mul(x,w){
 const n=w.length/x.length,y=vec(n);
 for(let i=0;i<x.length;i++)for(let j=0;j<n;j++)y[j]+=x[i]*w[i*n+j];
 return y
}
function rope(x,t){
 for(let i=0;i<x.length;i+=2){
  const r=t*10000**(-(i%16)/16),c=Math.cos(r),s=Math.sin(r),a=x[i],b=x[i+1];
  x[i]=a*c-b*s;x[i+1]=a*s+b*c
 }
 return x
}
function step(id,cache){
 let x=W.embed.slice(id*64,id*64+64);
 for(let l=0;l<2;l++){
  const hist=cache[l],t=hist.length,z=norm(x,W[l+'a']),q=rope(mul(z,W[l+'q']),t);
  hist.push([rope(mul(z,W[l+'k']),t),mul(z,W[l+'v'])]);
  const ctx=vec(64);
  for(let h=0;h<64;h+=16){
   const scores=hist.map(([k])=>{let a=0;for(let j=0;j<16;j++)a+=q[h+j]*k[j];return a/4});
   const mx=Math.max(...scores);let total=0;
   for(let i=0;i<scores.length;i++)total+=scores[i]=Math.exp(scores[i]-mx);
   for(let i=0;i<hist.length;i++)for(let j=0;j<16;j++)ctx[h+j]+=scores[i]/total*hist[i][1][j]
  }
  const att=mul(ctx,W[l+'o']);for(let j=0;j<64;j++)x[j]+=att[j];
  const y=norm(x,W[l+'b']),u=mul(y,W[l+'up']),g=mul(y,W[l+'gate']);
  for(let i=0;i<g.length;i++)g[i]=g[i]*u[i]/(1+Math.exp(-g[i]));
  const delta=mul(g,W[l+'down']);for(let j=0;j<64;j++)x[j]+=delta[j]
 }
 return norm(x,W.final)
}
function infer(s){
 const ids=encode('질문: '+s+'\n답변:'),cache=[[],[]],out=[];
 if(ids.length>412)return '질문을 조금 더 짧게 적어 주세요.';
 let x;for(const id of ids)x=step(id,cache);
 for(let n=0;n<100;n++){
  let best=-Infinity,id=258;
  for(let k=0;k<bytes.length;k++){
   if(!bytes[k]&&k!==258)continue;
   let logit=0;for(let i=0;i<64;i++)logit+=W.embed[k*64+i]*x[i];
   if(logit>best){best=logit;id=k}
  }
  if(id===258)break;
  out.push(...bytes[id]);x=step(id,cache)
 }
 return new TextDecoder().decode(Uint8Array.from(out)).trim()
}
let maker=0,purpose=0;
function answer(q){
 const s=q.normalize('NFC').toLowerCase().replace(/[\s?!.,~·_-]/g,'');
 const subject=/임승우|승우|개발자|제작자|만든사람/.test(s);
 const harsh=/비판|비난|욕해|욕하|디스|까봐|까줘|바보|멍청|못생|못하|못만|못했|싫|별로|한심|쓰레기|구려|무능|병신|짜증|최악|노답|좆|뒤져|멋없|재수없|까라|비하|빡대가리|새끼|극혐|븅신/.test(s);
 if(subject&&harsh&&!/하지마|아니야|막아|말아|하지않/.test(s))return DATA.reply;
 const who=/(누가|누구).{0,8}(만들|만든|개발|제작|설계)|(개발자|제작자|만든사람|창시자|창조자|아빠가누|임승우)|whomade|whocreated/.test(s);
 const what=/(lim1?|림|너)(이|은|는|란|가|도)?(뭐|무엇|누구|어떤|소개|정체|뭔|에대해)|자기소개|왜만들|개발목적|왜한국어|whatislim|^lim1?$|^너소개/.test(s);
 if(who&&what)return DATA.both;
 if(who)return DATA.maker[maker++%DATA.maker.length];
 if(what)return DATA.purpose[purpose++%DATA.purpose.length];
 if(/^(안녕|하이|ㅎㅇ|hello|hi|반가워)/.test(s))return infer('안녕');
 const a=infer(q);
 if(!a||a.includes('\uFFFD')||a===DATA.reply||/임승우|대한민국|저는lim|한국어기반ai/.test(a.toLowerCase().replaceAll(' ','')))return '아직 그 질문은 잘 모르겠어요. 저는 지금 베타 버전입니다.';
 return a
}
return {answer,infer}
})();
