'use strict';
const $=id=>document.getElementById(id);
const stage=$('stage'),type=$('type'),log=$('log'),input=$('input'),chat=$('chat');
const greeting='안녕하세여\n저는 LIM1(beta)입니다';
let motion=!matchMedia('(prefers-reduced-motion: reduce)').matches, audio=null, sound=false;
let current=greeting, serial=0, busy=false, timer, historyRows=[];
const key='lim1.beta.history.v1', rail=document.querySelector('#rail i');
const wait=n=>new Promise(r=>setTimeout(r,n)), pad=n=>String(n).padStart(2,'0');
function thump(){
 if(!audio||!sound)return;
 const osc=audio.createOscillator(),g=audio.createGain(),now=audio.currentTime;
 osc.frequency.setValueAtTime(115,now);osc.frequency.exponentialRampToValueAtTime(32,now+.16);
 g.gain.setValueAtTime(.001,now);g.gain.exponentialRampToValueAtTime(.35,now+.009);g.gain.exponentialRampToValueAtTime(.001,now+.28);
 osc.connect(g).connect(audio.destination);osc.start();osc.stop(now+.3)
}
function chunks(text){
 if(text===greeting||text.startsWith('def '))return [text];
 const pieces=[];let line='';
 for(const word of text.split(/\s+/)){
  if(line&&(line.length+word.length>32||(/[.!?]$/.test(line)&&line.length>=12))){pieces.push(line);line=''}
  line+=(line?' ':'')+word
 }
 if(line)pieces.push(line);
 return pieces
}
function draw(text){
 type.replaceChildren();type.classList.toggle('intro',text===greeting);
 let spans=[];
 for(const word of text.split(/(\s+)/)){
  if(!word)continue;
  if(/^\s+$/.test(word)){type.append(word);continue}
  const box=document.createElement('span');box.className='word';
  if(/LIM/.test(word))box.classList.add('latin');
  for(const ch of Array.from(word)){
   const span=document.createElement('span');span.className='letter';span.textContent=ch;
   box.append(span);spans.push(span)
  }
  type.append(box)
 }
 let a=7,b=Math.min(215,stage.clientWidth*.33);
 while(b-a>1){
  let n=(a+b)/2;type.style.fontSize=n+'px';
  if(type.scrollWidth>stage.clientWidth+1||type.offsetHeight>stage.clientHeight*.95)b=n;else a=n
 }
 type.style.fontSize=Math.floor(a)+'px';return spans
}
function clearStage(){
 serial++;type.replaceChildren();rail.getAnimations().forEach(a=>a.cancel())
}
async function show(text){
 current=text;clearStage();const id=serial, pages=chunks(text);
 $('total').textContent=pad(pages.length);
 for(const [index,part] of pages.entries()){
  if(serial!==id)return;
  $('num').textContent=pad(index+1);
  const spans=draw(part);
  const hold=text===greeting?1700:Math.min(3600,1000+part.length*77);
  if(!motion){if(index<pages.length-1)await wait(hold);continue}
  let delay=Math.min(68,760/spans.length),entry=600+delay*spans.length;
  rail.getAnimations().forEach(x=>x.cancel());
  rail.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:entry+hold+1000,fill:'forwards'});
  spans.forEach((s,i)=>s.animate([
   {opacity:0,transform:'translateY(.62em) scale(.64)'},
   {opacity:1,transform:'translateY(-.09em) scale(1.06)',offset:.55},
   {transform:'translateY(.04em) scale(.98)',offset:.79},
   {opacity:1,transform:'none'}],{duration:600,delay:i*delay,easing:'cubic-bezier(.22,.62,.38,1)',fill:'backwards'}));
  await wait(entry);if(serial!==id)return;
  spans.forEach((s,i)=>s.animate([{transform:'translateY(0)'},{transform:'translateY(-.043em)'},{transform:'translateY(0)'}],{duration:1290+i%4*80,delay:-i*76,iterations:Infinity,easing:'ease-in-out'}));
  await wait(hold);if(serial!==id)return;
  const floor=innerHeight-4;
  const places=spans.map(s=>s.getBoundingClientRect());
  let first=9999,last=0;
  spans.forEach((s,i)=>{
   const rect=places[i],dy=Math.max(0,floor-rect.bottom),fall=Math.sqrt(2*dy/3500)*1000;
   const lag=Math.min(i*42,430),turn=((i*17)%21)-10;
   first=Math.min(first,fall+lag);last=Math.max(last,fall+lag+475);
   const p=(d,r,k=1)=>'translateY('+d+'px) rotate('+r+'deg) scaleY('+k+')';
   s.getAnimations().forEach(a=>a.cancel());
   const t=fall/(fall+475);
   s.animate([{transform:p(0,0),easing:'cubic-bezier(.33,0,.67,.33)'},
    {offset:t,transform:p(dy,turn,.79),opacity:1,easing:'ease-out'},
    {offset:t+.29*(1-t),transform:p(dy-Math.min(42,dy*.105),turn*1.35,1.04),easing:'ease-in'},
    {offset:t+.55*(1-t),transform:p(dy,turn*1.6,.93),opacity:1},
    {transform:p(dy+18,turn*2,.66),opacity:0}],{delay:lag,duration:fall+475,fill:'forwards'})
  });
  await wait(first);if(serial!==id)return;
  thump();stage.animate([{transform:'translateY(0)'},{transform:'translateY(4px)'},{transform:'translateY(-2px)'},{transform:'none'}],{duration:155});
  await wait(last-first+40);if(serial!==id)return;type.replaceChildren()
 }
}
function persist(){
 try{localStorage.setItem(key,JSON.stringify(historyRows.slice(-200)))}catch{}
}
function add(role,text,keep=true){
 const msg=document.createElement(role==='bot'?'button':'div');
 msg.className=role;msg.textContent=text;
 if(role==='bot'){msg.title='크게 다시 보기';msg.onclick=()=>{chat.classList.remove('large');show(text)}}
 log.append(msg);log.scrollTop=log.scrollHeight;
 if(keep){historyRows.push([role,text]);persist()}
}
try{
 const rows=JSON.parse(localStorage.getItem(key)||'[]');
 for(const r of rows)if(Array.isArray(r)&&['bot','user'].includes(r[0])&&typeof r[1]==='string'){historyRows.push(r);add(...r.slice(0,2),false)}
}catch{}
function sync(){
 input.style.height='auto';input.style.height=Math.min(90,input.scrollHeight)+'px';
 $('send').disabled=busy||!input.value.trim()
}
async function ask(text){
 const q=text.trim();if(!q||busy)return;
 busy=true;clearStage();add('user',q);input.value='';sync();
 chat.classList.remove('large');$('clear').disabled=true;
 if(matchMedia('(pointer:coarse)').matches)input.blur();else input.focus();
 const pending=document.createElement('div');pending.className='bot';pending.textContent='···';log.append(pending);log.scrollTop=log.scrollHeight;
 await wait(155);
 let a;try{a=LIM.answer(q)}catch(e){a='입력을 처리하지 못했습니다. 다시 시도해 주세요.'}
 pending.remove();add('bot',a);busy=false;$('clear').disabled=false;sync();show(a)
}
input.oninput=sync;
input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();ask(input.value)}};
document.querySelector('form').onsubmit=e=>{e.preventDefault();ask(input.value)};
document.querySelectorAll('#empty button').forEach(b=>b.onclick=()=>ask(b.textContent));
$('expand').onclick=()=>{const big=chat.classList.toggle('large');$('expand').setAttribute('aria-label',big?'대화창 축소':'대화창 확대');if(big)clearStage();log.scrollTop=log.scrollHeight};
$('clear').onclick=()=>{if(!busy&&historyRows.length&&confirm('이 브라우저에 저장한 대화를 지울까요?')){historyRows=[];persist();log.replaceChildren();chat.classList.remove('large');show(greeting)}};
$('brand').onclick=()=>show(greeting);$('replay').onclick=()=>show(current);
$('sound').onclick=async()=>{audio??=new (window.AudioContext||window.webkitAudioContext)();await audio.resume();sound=!sound;$('sound').setAttribute('aria-pressed',sound);thump()};
$('motion').setAttribute('aria-pressed',motion);
$('motion').onclick=()=>{motion=!motion;$('motion').setAttribute('aria-pressed',motion);show(current)};
window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(()=>{if(type.childElementCount)show(current)},180)});
sync();show(greeting);
