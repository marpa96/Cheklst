// Sync between your own devices: codes, encryption and talking to the sync service.
// Each device uploads one scrambled snapshot and reads the others'. The service can't read any
// of it: the key comes from the sync code, which never leaves your devices.
// How two copies are merged is in syncdoc.js.
import {noteLocal,firstStamps,bundle,mergeIn,releaseHeld,hash} from './syncdoc.js';

export const SYNC_URL='https://cheklst-sync.flitechek.workers.dev';
export const SYNC_KEY='cheklst.sync.v1';

// ---------- sync code: 15 random characters + 1 check character ----------
const ALPHABET='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const checkChar=s=>ALPHABET[[...s].reduce((n,c,i)=>(n+ALPHABET.indexOf(c)*(2*i+1))%32,0)];
export function newCode(){const s=[...crypto.getRandomValues(new Uint8Array(15))].map(b=>ALPHABET[b%32]).join('');return s+checkChar(s);}
export function readCode(text){
  const s=String(text).toUpperCase().replace(/[\s-]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1');
  if(s.length!==16||[...s].some(c=>!ALPHABET.includes(c))||checkChar(s.slice(0,15))!==s[15])throw new Error('That code isn’t right. Check it against the other device and try again.');
  return s;
}
export const showCode=code=>code.match(/.{4}/g).join('-');
export function deviceName(nav=globalThis.navigator){
  const ua=nav?.userAgent??'';
  if(/iPad/.test(ua)||(/Macintosh/.test(ua)&&nav.maxTouchPoints>1))return 'iPad'; // iPads call themselves Macs
  return /iPhone/.test(ua)?'iPhone':/Android/.test(ua)?'Android':/Macintosh/.test(ua)?'Mac':/Windows/.test(ua)?'PC':'Other device';
}

// ---------- encryption ----------
const bytes=s=>new TextEncoder().encode(s);
const toBase64=b=>{let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s);};
const fromBase64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const pipe=async(data,through)=>new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(through)).arrayBuffer());
export async function keysFor(code){
  const root=await crypto.subtle.importKey('raw',bytes(code),'HKDF',false,['deriveBits','deriveKey']);
  const params=info=>({name:'HKDF',hash:'SHA-256',salt:bytes('cheklst-sync-v1'),info:bytes(info)});
  const room=new Uint8Array(await crypto.subtle.deriveBits(params('room'),root,256));
  return {room:[...room].map(b=>b.toString(16).padStart(2,'0')).join(''),key:await crypto.subtle.deriveKey(params('content'),root,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])};
}
export async function seal(key,device,value){
  const small=await pipe(bytes(JSON.stringify(value)),new CompressionStream('gzip'));
  const iv=crypto.getRandomValues(new Uint8Array(12)),body=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(device)},key,small));
  const all=new Uint8Array(12+body.length);all.set(iv);all.set(body,12);return toBase64(all);
}
export async function unseal(key,device,text){
  const all=fromBase64(text),small=await crypto.subtle.decrypt({name:'AES-GCM',iv:all.subarray(0,12),additionalData:bytes(device)},key,all.subarray(12));
  return JSON.parse(new TextDecoder().decode(await pipe(small,new DecompressionStream('gzip'))));
}

/**
 * The engine. The app supplies:
 *   getState()          the live state, or null when it must not be touched
 *   adopt(next,info)    save `next` as the state and redraw; throws if it can't be saved
 *   canAdopt()          false while you're typing, dragging or in a sheet
 *   textOf(id)          a library checklist's text, if known
 *   onStatus()          something worth redrawing in Settings changed
 */
export function createSync({getState,adopt,canAdopt=()=>true,textOf,onStatus=()=>{},storage=localStorage,url=SYNC_URL,request=(...a)=>fetch(...a),now=()=>Date.now()}){
  let keys=null,keysCode=null,busy=null,again=false,problem='';
  const load=()=>{try{return JSON.parse(storage.getItem(SYNC_KEY));}catch{return null;}};
  const save=m=>storage.setItem(SYNC_KEY,JSON.stringify(m));
  const fingerprint=m=>hash(JSON.stringify(m.doc)+m.name);
  const post=(room,body)=>request(url.replace(/\/$/,'')+'/v1/sync',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+room},body:JSON.stringify(body),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)});

  // Stamp what changed here. Runs right after every change, so stamps say when you really did it.
  function note(m=load()){
    const state=getState();if(!m||!state)return null;
    let dirty=false;
    if(Object.keys(m.held).length&&canAdopt()){const next=structuredClone(state);if(releaseHeld(m,next)){adopt(next,{});dirty=true;}}
    if(noteLocal(m,getState(),now())||dirty)save(m);
    return m;
  }
  function link(code,{name=deviceName(),creator=false}={}){
    const device=crypto.randomUUID(),m={code,device,tag:device.slice(0,8),name,paused:false,clock:0,doc:{},held:{},peers:{},acked:null,lastContact:null,fresh:false};
    firstStamps(m,getState(),{creator,textOf});save(m);problem='';onStatus();return sync();
  }
  async function exchange(){
    let m=note();if(!m||m.paused)return;
    if(keysCode!==m.code){keys=await keysFor(m.code);keysCode=m.code;}
    const {room,key}=keys,device=m.device,sent=fingerprint(m),body={device,known:Object.fromEntries(Object.entries(m.peers).map(([id,p])=>[id,p.rev]))};
    if(sent!==m.acked)body.data=await seal(key,device,{v:1,name:m.name,entries:bundle(m,getState())});
    const response=await post(room,body);
    if(response.status===413)throw new Error('There’s too much to sync. Delete checklists you no longer need.');
    if(!response.ok)throw new Error(`The sync service answered ${response.status}.`);
    const reply=await response.json(),opened=[];
    for(const p of reply.peers)opened.push([p,p.data?await unseal(key,p.device,p.data):null]);
    // You may have kept going while that was in flight, so look again before merging.
    m=note();if(!m||m.device!==device||m.paused)return;
    const at=now(),local=t=>at-(reply.now-t),peers={};
    m.lastContact=at;m.acked=reply.stored?(body.data?sent:m.acked):null;
    if(!reply.stored)again=true; // it had expired: upload again
    for(const [p,msg] of opened){
      const old=m.peers[p.device],peer={rev:old?.rev??0,name:msg?.name??old?.name??'Other device',seenAt:local(p.seen)};
      if(!msg)peer.rev=p.rev;
      else if(msg.v!==1)throw new Error('Another device has a newer Cheklst. Close and reopen the app here to update.');
      else if(canAdopt()){
        const next=structuredClone(getState()),copy=structuredClone(m),result=mergeIn(copy,next,msg.entries,at);
        if(result.changed)adopt(next,{from:peer.name,conflicts:result.conflicts,waiting:Object.keys(copy.held).length>0});
        m=copy;noteLocal(m,getState(),at);peer.rev=p.rev;
      }
      peers[p.device]=peer;
    }
    m.peers=peers;save(m);problem='';
    if(fingerprint(m)!==m.acked)again=true;
  }
  // One exchange at a time; anything that happens meanwhile gets another straight after.
  function sync(){
    if(busy){again=true;return busy;}
    busy=(async()=>{let turns=0;do{again=false;try{await exchange();}catch(e){problem=/abort|timeout|fetch|network|load failed/i.test(`${e.name} ${e.message}`)?'Can’t reach the sync service.':e.name==='OperationError'?'Another device’s data couldn’t be read.':e.message;}}while(again&&!problem&&++turns<6);})().finally(()=>{busy=null;onStatus();});
    return busy;
  }
  function pause(on){const m=load();if(!m)return;m.paused=on;save(m);problem='';onStatus();if(!on)sync();}
  async function unlink(){
    const m=load();storage.removeItem(SYNC_KEY);problem='';onStatus();
    if(m)try{await post((await keysFor(m.code)).room,{device:m.device,leave:true});}catch{/* It expires by itself. */}
  }
  // The app's own data was cleared but the link survived: follow the other devices again
  // instead of reporting everything as deleted.
  function startOver(){const m=load();if(m){Object.assign(m,{doc:{},held:{},clock:0,peers:{},acked:null});firstStamps(m,getState(),{textOf});save(m);}}
  function status(){
    const m=load();if(!m)return {on:false};
    return {on:true,paused:m.paused,code:m.code,name:m.name,problem,pending:fingerprint(m)!==m.acked,lastContact:m.lastContact,peers:Object.values(m.peers).sort((a,b)=>b.seenAt-a.seenAt)};
  }
  return {sync,note:()=>{note();},link,unlink,pause,startOver,status};
}
