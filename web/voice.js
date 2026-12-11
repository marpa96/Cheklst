// Hands-free mode: a full-screen view that reads each item aloud and listens for
// "done", "skip", "repeat" or "stop". Big buttons do the same when voice isn't available
// (speech recognition needs Siri/dictation on iPhone and isn't in every browser).
import {reduced} from './motion.js';

const SR=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
export const canListen=()=>!!SR;
export const canSpeak=()=>'speechSynthesis' in globalThis;

const WORDS=[
  ['done',/\b(done|check(ed)?|next|yes|yep|got it|finished|complete)\b/],
  ['skip',/\b(skip|later|pass|not now)\b/],
  ['repeat',/\b(repeat|again|what|say that|pardon)\b/],
  ['stop',/\b(stop|exit|close|quit|pause|cancel)\b/],
];
export function command(heard){
  const t=String(heard).toLowerCase();
  for(const [name,re] of WORDS)if(re.test(t))return name;
  return null;
}
// Markdown and symbols read badly aloud.
export const speakable=t=>String(t).replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[*_`#>~|]/g,'').replace(/\s+/g,' ').trim();

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let session=null;

/** read(): {text,label,hue} for the current item, or null when finished. act(cmd): apply 'done' | 'skip'. */
export function startVoice({read,act,onExit}){
  session?.exit();
  const el=document.createElement('div');
  el.className='voice';el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label','Hands-free mode');
  document.body.append(el);
  const app=document.querySelector('.app');app?.setAttribute('inert','');
  requestAnimationFrame(()=>el.classList.add('open'));

  let rec=null,alive=true,speaking=false,heard='',voiceOff=!SR;
  const draw=(item,state)=>{
    el.style.setProperty('--cat',item?.hue??260);
    el.innerHTML=`<button type="button" class="voice-close" data-voice="stop" aria-label="Leave hands-free mode">✕</button>
      <div class="voice-main"><p class="voice-label">${esc(item?.label??'')}</p><p class="voice-text" aria-live="polite">${esc(item?.text??'All done. Nice work.')}</p></div>
      <div class="voice-orb ${state}" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg></div>
      <p class="voice-status" role="status">${voiceOff?'Voice commands aren’t available here. Tap below.':state==='speaking'?'Reading…':state==='listening'?(heard?`Heard “${esc(heard)}”`:'Listening…'):''}</p>
      ${voiceOff?'':'<div class="voice-chips" aria-hidden="true"><span>“done”</span><span>“skip”</span><span>“repeat”</span><span>“stop”</span></div>'}
      <div class="voice-buttons"><button type="button" data-voice="skip">Skip</button><button type="button" data-voice="repeat" aria-label="Read it again">↻</button><button type="button" data-voice="done" class="primary">Done</button></div>`;
  };
  const speak=(text,then)=>{
    stopListening();
    if(!canSpeak()){then?.();return;}
    speechSynthesis.cancel();
    const u=new SpeechSynthesisUtterance(speakable(text));u.rate=1;
    speaking=true;
    let finished=false;
    const finish=()=>{if(finished)return;finished=true;clearTimeout(guard);speaking=false;if(alive)then?.();};
    // iOS sometimes never fires onend; move on after a generous estimate.
    const guard=setTimeout(finish,2500+u.text.length*110);
    u.onend=u.onerror=finish;
    speechSynthesis.speak(u);
  };
  const listen=()=>{
    if(!alive||voiceOff||speaking||rec)return;
    try{
      rec=new SR();rec.lang=navigator.language||'en-US';rec.interimResults=false;rec.continuous=false;rec.maxAlternatives=3;
      rec.onresult=e=>{
        const alts=[...e.results[e.results.length-1]].map(a=>a.transcript);
        heard=alts[0]?.trim()||'';
        const cmd=alts.map(command).find(Boolean);
        if(cmd)run(cmd);else draw(read(),'listening');
      };
      rec.onerror=e=>{if(['not-allowed','service-not-allowed','audio-capture'].includes(e.error)){voiceOff=true;draw(read(),'off');}};
      rec.onend=()=>{rec=null;if(alive&&!speaking&&!voiceOff)setTimeout(listen,250);};
      rec.start();
      draw(read(),'listening');
    }catch{rec=null;}
  };
  function stopListening(){if(rec){const r=rec;rec=null;r.onend=null;try{r.abort();}catch{}}}
  const present=(prefix='')=>{
    heard='';
    const item=read();
    if(!item){draw(null,'done');speak('All done. Nice work.',()=>setTimeout(exit,reduced()?0:700));return;}
    draw(item,'speaking');
    speak(prefix+item.text,listen);
  };
  function run(cmd){
    if(cmd==='stop')return exit();
    if(cmd==='repeat')return present();
    act(cmd);
    present(cmd==='skip'?'Skipped. ':'');
  }
  function exit(){
    if(!alive)return;alive=false;
    stopListening();if(canSpeak())speechSynthesis.cancel();
    el.classList.remove('open');el.classList.add('closing');
    setTimeout(()=>el.remove(),reduced()?0:300);
    app?.removeAttribute('inert');
    document.removeEventListener('keydown',keys,true);
    session=null;onExit?.();
  }
  const keys=e=>{if(e.key==='Escape'){e.preventDefault();exit();}else if(e.key===' '||e.key==='Enter'){if(!e.target.closest?.('button')){e.preventDefault();run('done');}}};
  el.addEventListener('click',e=>{const b=e.target.closest('[data-voice]');if(b)run(b.dataset.voice);});
  document.addEventListener('keydown',keys,true);
  session={exit};
  present();
  return session;
}
