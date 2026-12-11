// Keep the screen on while a checklist is open, so it doesn't lock mid-task
// (cooking, packing, wet hands). The browser drops the lock whenever the app
// is hidden, so it's asked for again on return.
const KEY='cheklst.awake.v1';
let lock=null,want=false;

export function awakeEnabled(){try{return localStorage.getItem(KEY)!=='off';}catch{return true;}}
export function setAwakeEnabled(on){try{localStorage.setItem(KEY,on?'on':'off');}catch{}keepAwake(want);}
export const awakeSupported=()=>'wakeLock' in navigator;

export async function keepAwake(on){
  want=on;
  const should=on&&awakeEnabled()&&!document.hidden&&awakeSupported();
  if(should&&!lock){
    try{lock=await navigator.wakeLock.request('screen');lock.addEventListener('release',()=>{lock=null;});}catch{lock=null;}
    if(!want&&lock){lock.release().catch(()=>{});lock=null;} // turned off while we waited
  }else if(!should&&lock){const l=lock;lock=null;l.release().catch(()=>{});}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)keepAwake(want);});
