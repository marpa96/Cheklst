// What syncs between devices, and how two copies are merged. No network code here.
//
// The app's state is flattened into many small entries ("this item is done", "this note says…").
// Every entry carries a stamp: when it last changed and on which device. To merge, the newest
// stamp wins, entry by entry, so checking different items on two devices keeps both. A deleted
// entry leaves its stamp behind, so an old copy on another device can't bring it back.
//
// Stays on each device: photos, drafts, which checklist is open, scroll position, "Save offline"
// and Settings. Library checklists come from GitHub on every device; only what you add to them syncs.
import {uid,tasks,complete,syncCompletion} from './core.js';
import {MAX_COMPLETIONS,parseRepeat} from './schedule.js';

export const keyOf=(...parts)=>JSON.stringify(parts);
const low=s=>String(s).trim().toLowerCase();
const RUN_KINDS=new Set(['run','st','cnt','tm','calc','fin','touch']);
const LIST_KINDS=new Set(['list','rev','sched','note','cmp',...RUN_KINDS]);

export function hash(text){
  const one=seed=>{let a=0xdeadbeef^seed,b=0x41c6ce57^seed;for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,2654435761);b=Math.imul(b^c,1597334677);}a=Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909);b=Math.imul(b^(b>>>16),2246822507)^Math.imul(a^(a>>>13),3266489909);return (b>>>0).toString(36)+(a>>>0).toString(36);};
  return one(0)+'.'+text.length;
}
const textHashes=new Map(); // checklist text is long and rarely changes
function textHash(t){let h=textHashes.get(t);if(!h){if(textHashes.size>200)textHashes.clear();h=hash(t);textHashes.set(t,h);}return h;}
const canon=v=>v&&typeof v==='object'?Array.isArray(v)?`[${v.map(canon)}]`:`{${Object.keys(v).filter(k=>v[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canon(v[k]))}}`:JSON.stringify(v??null);
export const same=(a,b)=>canon(a)===canon(b);
function valueHash(key,value){
  if(key.startsWith('["rev"'))return 'r'; // a revision never changes once written
  if(key.startsWith('["run"'))return textHash(value.markdown)+hash(canon({...value,markdown:0}));
  return hash(canon(value));
}

// ---------- state → entries ----------
export function project(state){
  const out=new Map(),put=(value,...parts)=>out.set(keyOf(...parts),value);
  put(state.library?.repo??'','repo');
  put(state.categories.map(c=>low(c.name)),'catorder');
  for(const c of state.categories){
    const cat=low(c.name);put({name:c.name,icon:c.icon||''},'cat',cat);
    for(const s of c.subs||[])put(s,'sub',cat,low(s));
    if(c.subs?.length>1)put(c.subs.map(low),'suborder',cat);
  }
  for(const c of state.checklists){
    if(c.source==='device'){
      put({title:c.title,category:c.category,...(c.sub?{sub:c.sub}:{})},'list',c.id);
      for(const r of c.revisions)put(r,'rev',c.id,r.id);
    }
    if(c.schedule!==undefined||c.nextDue)put({...(c.schedule!==undefined?{schedule:c.schedule}:{}),...(c.nextDue?{nextDue:c.nextDue}:{})},'sched',c.id);
    for(const n of c.notes||[])put({text:n.text,updated:n.updated},'note',c.id,n.key);
    for(const at of c.completions||[])put(1,'cmp',c.id,at);
  }
  for(const [id,r] of Object.entries(state.runs)){
    const h=textHash(r.markdown);
    put({markdown:r.markdown,version:r.version??null,started:r.started??null},'run',id);
    for(const [line,v] of Object.entries(r.states))put(v,'st',id,h,line);
    for(const [line,v] of Object.entries(r.counts||{}))put(v,'cnt',id,h,line);
    for(const [line,v] of Object.entries(r.timers||{}))put(v,'tm',id,h,line);
    for(const [name,v] of Object.entries(r.calc||{}))put(v,'calc',id,h,name);
    if(r.completedAt)put({completedAt:r.completedAt,...(r.prevNextDue?{prevNextDue:r.prevNextDue}:{})},'fin',id);
    if(r.touched)put(r.touched,'touch',id);
  }
  return out;
}

// ---------- entries → state ----------
// Applies {key → value, or undefined for deleted} to `state` in place. Returns the entries that
// have to wait because they belong to a library checklist this device hasn't downloaded yet.
export function applyEntries(state,wins,{finishedAt=()=>Date.now()}={}){
  const held=new Map(),all=[...wins].map(([key,value])=>({key,value,p:JSON.parse(key)}));
  const of=kind=>all.filter(e=>e.p[0]===kind),find=id=>state.checklists.find(c=>c.id===id),cat=k=>state.categories.find(c=>low(c.name)===k);
  const target=e=>{const c=find(e.p[1]);if(!c&&e.value!==undefined&&e.p[1].startsWith('lib-'))held.set(e.key,e.value);return c;};

  for(const e of of('repo'))if(typeof e.value==='string'&&e.value!==state.library.repo){state.library.repo=e.value;state.library.syncedAt=null;}
  for(const e of of('cat'))if(e.value!==undefined){const c=cat(e.p[1]);if(c)Object.assign(c,{name:e.value.name,icon:e.value.icon});else state.categories.push({id:uid(),name:e.value.name,icon:e.value.icon});}
  for(const e of of('sub')){
    const c=cat(e.p[1]);if(!c)continue;
    const i=(c.subs||[]).findIndex(s=>low(s)===e.p[2]);
    if(e.value===undefined){if(i>=0)c.subs.splice(i,1);}else if(i>=0)c.subs[i]=e.value;else(c.subs??=[]).push(e.value);
  }
  for(const e of of('list')){
    const id=e.p[1];let c=find(id);
    if(e.value===undefined){if(c?.source==='device'){state.checklists=state.checklists.filter(x=>x!==c);delete state.runs[id];}continue;}
    if(!c){c={id,source:'device',revisions:[]};state.checklists.push(c);}
    if(c.source!=='device')continue;
    c.title=e.value.title;c.category=e.value.category;if(e.value.sub)c.sub=e.value.sub;else delete c.sub;
  }
  for(const e of of('rev')){
    const c=find(e.p[1]);if(c?.source!=='device')continue;
    const rest=c.revisions.filter(r=>r.id!==e.p[2]);
    c.revisions=e.value===undefined?(rest.length?rest:c.revisions):[...rest,e.value].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)||(a.id<b.id?-1:1));
  }
  state.checklists=state.checklists.filter(c=>c.source!=='device'||c.revisions.length);
  for(const e of of('sched')){const c=target(e);if(!c)continue;delete c.schedule;delete c.nextDue;Object.assign(c,e.value??{});}
  for(const e of of('note')){
    const c=target(e);if(!c)continue;
    const rest=(c.notes||[]).filter(n=>n.key!==e.p[2]);if(e.value!==undefined)rest.push({key:e.p[2],...e.value});
    if(rest.length)c.notes=rest;else delete c.notes;
  }
  for(const e of of('cmp')){
    const c=target(e);if(!c)continue;
    const set=new Set(c.completions||[]);if(e.value===undefined)set.delete(e.p[2]);else set.add(e.p[2]);
    c.completions=[...set].sort().slice(-MAX_COMPLETIONS);
  }

  // Progress. Marks belong to one exact version of the text, so they never land on the wrong item.
  const touched=new Set();
  for(const e of of('run')){
    const c=target(e),id=e.p[1];if(!c)continue;
    if(e.value===undefined){delete state.runs[id];if(state.active===id)state.active=null;continue;}
    const old=state.runs[id];touched.add(id);
    if(old?.markdown===e.value.markdown)Object.assign(old,{version:e.value.version,started:e.value.started});
    else state.runs[id]={version:e.value.version,markdown:e.value.markdown,states:{},position:null,calc:{},started:e.value.started};
  }
  const FIELD={st:'states',cnt:'counts',tm:'timers',calc:'calc'};
  for(const [kind,field] of Object.entries(FIELD))for(const e of of(kind)){
    if(!target(e))continue;
    const r=state.runs[e.p[1]];if(!r||textHash(r.markdown)!==e.p[2])continue;
    touched.add(e.p[1]);
    if(e.value===undefined)delete r[field]?.[e.p[3]];else(r[field]??={})[e.p[3]]=e.value;
  }
  for(const e of of('fin')){if(!target(e))continue;const r=state.runs[e.p[1]];if(!r)continue;touched.add(e.p[1]);delete r.completedAt;delete r.prevNextDue;Object.assign(r,e.value??{});}
  for(const e of of('touch')){if(!target(e))continue;const r=state.runs[e.p[1]];if(r&&e.value!==undefined)r.touched=e.value;}
  for(const id of touched){
    const r=state.runs[id];if(!r)continue;
    const lines=new Set(tasks(r).map(b=>String(b.line)));
    for(const line of Object.keys(r.states))if(!lines.has(line))delete r.states[line];
    // Half the list done here, half there: together that's a finished checklist. Both devices
    // must log it at the same moment, or it would count twice.
    if(complete(r)!==!!r.completedAt)syncCompletion(state,id,new Date(finishedAt(id)));
    const c=find(id);if(c.completions)c.completions=[...new Set(c.completions)].sort().slice(-MAX_COMPLETIONS);
  }

  // Keep categories consistent with the checklists that use them.
  for(const e of of('cat'))if(e.value===undefined){const c=cat(e.p[1]);if(c&&!state.checklists.some(x=>low(x.category)===e.p[1]&&!x.retired))state.categories=state.categories.filter(x=>x!==c);}
  for(const c of state.checklists){
    if(c.retired)continue;
    let k=cat(low(c.category));if(!k){k={id:uid(),name:c.category,icon:''};state.categories.push(k);}
    c.category=k.name;
    if(c.sub){const s=(k.subs||[]).find(s=>low(s)===low(c.sub));if(s)c.sub=s;else(k.subs??=[]).push(c.sub);}
  }
  const arrange=(list,order,name)=>{const at=x=>{const i=order.indexOf(low(name(x)));return i<0?1e9:i;};return [...list].sort((a,b)=>at(a)-at(b)||(at(a)===1e9?(low(name(a))<low(name(b))?-1:1):0));};
  for(const e of of('catorder'))if(Array.isArray(e.value))state.categories=arrange(state.categories,e.value,c=>c.name);
  for(const e of of('suborder')){const c=cat(e.p[1]);if(c?.subs&&Array.isArray(e.value))c.subs=arrange(c.subs,e.value,s=>s);}
  for(const c of state.categories)if(c.subs&&!c.subs.length)delete c.subs;
  if(state.active&&!state.runs[state.active])state.active=null;
  return held;
}

// ---------- stamps ----------
// doc: {key: [time, device, hash]}, hash null when deleted.
const newer=(a,b)=>!b||a[0]>b[0]||(a[0]===b[0]&&a[1]>b[1]);

// Notice what changed on this device since last time and stamp it. Returns true if anything did.
export function noteLocal(m,state,now=Date.now()){
  const live=project(state);let at=null;
  const stamp=()=>at??=m.clock=Math.max(now,m.clock+1);
  for(const [key,value] of live){
    if(key in m.held)continue;
    const h=valueHash(key,value);if(m.doc[key]?.[2]!==h)m.doc[key]=[stamp(),m.tag,h];
  }
  for(const key in m.doc)if(m.doc[key][2]!==null&&!live.has(key)&&!(key in m.held))m.doc[key]=[stamp(),m.tag,null];
  return at!==null;
}

// First stamps when a device is linked. A device with nothing of its own yields to the others.
export function firstStamps(m,state,{creator=false,textOf=()=>null}={}){
  m.fresh=!state.checklists.some(c=>c.source==='device'||c.notes?.length||c.completions?.length||c.nextDue)&&!Object.values(state.runs).some(r=>Object.keys(r.states).length);
  for(const [key,value] of project(state)){
    const [kind,id]=JSON.parse(key);let t=creator?3:2;
    if(m.fresh)t=0;
    else if(RUN_KINDS.has(kind))t=Date.parse(state.runs[id].touched??state.runs[id].started)||2;
    else if(kind==='note')t=Date.parse(value.updated)||2;
    else if(kind==='sched'&&id.startsWith('lib-')&&!value.nextDue&&same(value.schedule,parseRepeat(textOf(id))))t=1; // the library's own default
    m.doc[key]=[t,m.tag,valueHash(key,value)];m.clock=Math.max(m.clock,t);
  }
}

// What gets uploaded: every entry with its stamp and value.
export function bundle(m,state){
  const live=project(state),out={};
  for(const key in m.doc){const [t,tag,h]=m.doc[key];out[key]=h===null?[t,tag]:[t,tag,key in m.held?m.held[key]:live.get(key)];}
  return out;
}

// Library checklists that have arrived since: what was waiting for them can go in now.
export function releaseHeld(m,state){
  const ready=new Map();
  for(const key in m.held){const id=JSON.parse(key)[1];if(state.checklists.some(c=>c.id===id)){ready.set(key,m.held[key]);delete m.held[key];}}
  if(!ready.size)return false;
  applyEntries(state,ready,{finishedAt:id=>finishedAt(m,id)});return true;
}
const finishedAt=(m,id)=>{let t=0;for(const key in m.doc)if(key.startsWith(`["st",${JSON.stringify(id)},`)&&m.doc[key][2]!==null)t=Math.max(t,m.doc[key][0]);return t||Date.now();};

/**
 * Merge another device's entries into `state` and `m` (both changed in place; pass copies).
 * Call noteLocal first. Returns {changed, conflicts:[titles edited on both devices]}.
 */
export function mergeIn(m,state,theirs,now=Date.now()){
  const wins=new Map(),stamps=new Map(),live=project(state);
  for(const key in theirs){
    const [t,tag,value]=theirs[key],gone=theirs[key].length<3,mine=m.doc[key],stamp=[t,tag,gone?null:valueHash(key,value)];
    m.clock=Math.max(m.clock,t);
    if(!newer(stamp,mine))continue;
    stamps.set(key,stamp);
    if(mine?mine[2]!==stamp[2]:!gone)wins.set(key,gone?undefined:value);
  }
  // Closed or deleted over there, but used here after that: keep it, on both devices.
  for(const [key,value] of [...wins]){
    const [kind,id]=JSON.parse(key);if(value!==undefined||!wins.has(key)||!['list','run'].includes(kind))continue;
    const kinds=kind==='list'?LIST_KINDS:RUN_KINDS,when=stamps.get(key)[0];
    const group=[...live.keys()].filter(k=>{const p=JSON.parse(k);return kinds.has(p[0])&&p[1]===id;});
    if(!group.some(k=>m.doc[k]?.[2]!==null&&m.doc[k]?.[0]>when))continue;
    m.clock=Math.max(now,m.clock+1);
    for(const k of group){wins.delete(k);stamps.delete(k);m.doc[k]=[m.clock,m.tag,m.doc[k][2]];}
  }
  // Text edited on both: both versions stay in Revision history, the newest one shows.
  const conflicts=[];
  for(const c of state.checklists)if(c.source==='device'&&!(keyOf('rev',c.id,c.revisions.at(-1).id) in theirs)&&[...wins].some(([k,v])=>v!==undefined&&k.startsWith(`["rev",${JSON.stringify(c.id)},`)))conflicts.push(c.title);
  if(m.fresh){ // Starter categories nobody else has: this device follows the others.
    for(const key of live.keys())if(/^\["(cat|sub)"/.test(key)&&m.doc[key]?.[0]===0&&!(key in theirs)){wins.set(key,undefined);stamps.set(key,[0,m.tag,null]);}
    m.fresh=false;
  }
  for(const [key,stamp] of stamps){m.doc[key]=stamp;delete m.held[key];}
  if(wins.size)for(const [key,value] of applyEntries(state,wins,{finishedAt:id=>finishedAt(m,id)}))m.held[key]=value;
  return {changed:wins.size>0,conflicts};
}

// Undo one action after other devices' changes came in: put back only what that action touched.
export function undoOnto(current,before,after){
  const a=project(before),b=project(after),back=new Map();
  for(const [k,v] of a)if(!b.has(k)||!same(b.get(k),v))back.set(k,v);
  for(const k of b.keys())if(!a.has(k))back.set(k,undefined);
  const next=structuredClone(current);applyEntries(next,back);return next;
}
