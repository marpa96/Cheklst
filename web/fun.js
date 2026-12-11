// Small moments of delight: sounds, sparks, milestone pops and friendlier words.
import {reduced} from './motion.js';

// ---------- words ----------
// Picks from a list with a seed, so a line stays put across re-renders instead of flickering.
function seeded(list,seed){
  let x=2166136261;for(const ch of String(seed)){x^=ch.codePointAt(0);x=Math.imul(x,16777619);}
  return list[(x>>>0)%list.length];
}
const FINISH=['All done.','Nailed it.','Done and dusted.','That’s a wrap.','Every last one.','Clean sweep.','Look at you go.','Checked, checked, checked.'];
export const finishTitle=seed=>seeded(FINISH,seed);

const MOOD={
  morning:['Fresh start. Let’s knock some out.','Coffee first, then lists.','A good day to get things done.','Small wins add up.'],
  afternoon:['Keep the momentum going.','Halfway through the day already.','One more thing off the list?','Plenty of day left.'],
  evening:['Wind it down, wrap it up.','A few more and you’re free.','Evening reset time.','Finish strong.'],
  night:['Night owl mode.','Quick one before bed?','The quiet hours are good for this.','Tomorrow-you will thank you.'],
};
// One line under the greeting: what needs you, or a mood line for the time of day.
export function subline({phaseName,running,due,today=new Date()}){
  const overdue=due.filter(d=>d.info.tone==='overdue').length,dueNow=due.length;
  if(running&&dueNow)return `${running} going, ${dueNow} due. You’ve got this.`;
  if(overdue)return overdue===1?'One thing’s overdue. Quick win?':`${overdue} things are overdue. Pick one.`;
  if(dueNow)return dueNow===1?'One thing due. Easy.':`${dueNow} things due. One at a time.`;
  if(running)return running===1?'Pick up where you left off.':`${running} lists on the go.`;
  return seeded(MOOD[phaseName]||MOOD.morning,today.toDateString());
}

// "in 14 min", "in 1 hr 5 min", "over 3 days"
export function took(started,ended){
  const ms=new Date(ended)-new Date(started);
  if(!(ms>0))return '';
  const min=Math.round(ms/60000);
  if(min<1)return 'in under a minute';
  if(min<60)return `in ${min} min`;
  const h=Math.floor(min/60),m=min%60;
  if(h<24)return `in ${h} hr${m?` ${m} min`:''}`;
  const d=Math.round(h/24);return `over ${d} day${d===1?'':'s'}`;
}

// A pop-up word at the moments that matter: halfway, and the final stretch.
export function milestone(before,after,total){
  if(total<4||after<=before||after>=total)return null;
  const left=total-after;
  if(before*2<total&&after*2>=total)return 'Halfway there';
  if(left===1)return 'Last one!';
  if(left===3&&total>=8)return 'Three to go';
  return null;
}
export function pop(text){
  const el=document.createElement('div');
  el.className='milestone-pop';el.setAttribute('role','status');el.textContent=text;
  document.body.append(el);
  setTimeout(()=>el.remove(),reduced()?1200:1700);
}

// ---------- spark ----------
// A few dots burst from the checkbox when you tick it.
export function spark(el){
  if(!el||reduced())return;
  const r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
  for(let i=0;i<8;i++){
    const d=document.createElement('span');d.className='spark';d.setAttribute('aria-hidden','true');
    d.style.left=`${cx}px`;d.style.top=`${cy}px`;
    document.body.append(d);
    const a=i/8*Math.PI*2+Math.random()*.4,dist=18+Math.random()*14;
    d.animate([{transform:'translate(-50%,-50%) scale(1)',opacity:1},{transform:`translate(calc(-50% + ${Math.cos(a)*dist}px),calc(-50% + ${Math.sin(a)*dist}px)) scale(.2)`,opacity:0}],{duration:480,easing:'cubic-bezier(.2,.8,.3,1)'}).finished.then(()=>d.remove(),()=>d.remove());
  }
}

// ---------- sound ----------
// Off by default. A soft tick that climbs a pentatonic scale as the list fills up,
// and a short arpeggio when it's finished.
const SOUND_KEY='cheklst.sound.v1';
export function soundEnabled(){try{return localStorage.getItem(SOUND_KEY)==='on';}catch{return false;}}
export function setSoundEnabled(on){try{localStorage.setItem(SOUND_KEY,on?'on':'off');}catch{}if(on)chime(0,1);}
let ctx;
function context(){
  ctx??=new (window.AudioContext||window.webkitAudioContext)();
  if(ctx.state==='suspended')ctx.resume?.();
  return ctx;
}
const SCALE=[0,2,4,7,9]; // major pentatonic: anything you play sounds nice
const freq=step=>523.25*2**((SCALE[step%5]+12*Math.floor(step/5))/12); // from C5
function note(f,at,{len=.18,vol=.12,type='sine'}={}){
  const a=context(),o=a.createOscillator(),g=a.createGain(),t=a.currentTime+at;
  o.type=type;o.frequency.value=f;
  g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(vol,t+.008);g.gain.exponentialRampToValueAtTime(.0008,t+len);
  o.connect(g).connect(a.destination);o.start(t);o.stop(t+len+.02);
}
export function chime(done,total){
  if(!soundEnabled())return;
  try{const step=Math.round(Math.min(1,done/Math.max(1,total))*9);note(freq(step),0);note(freq(step)*2,0,{vol:.03,len:.1});}catch{}
}
export function fanfare(){
  if(!soundEnabled())return;
  try{[0,2,4,5,7].forEach((s,i)=>note(freq(s),i*.085,{len:i===4?.7:.22,vol:i===4?.14:.1,type:'triangle'}));}catch{}
}
