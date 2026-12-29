import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {serve} from '../sync-service/local.mjs';
import {createSync,newCode,readCode,showCode,keysFor,seal,unseal,deviceName,SYNC_KEY} from '../web/sync.js';
import {project,undoOnto,same} from '../web/syncdoc.js';
import * as core from '../web/core.js';
import {setSchedule,recordCompletion} from '../web/schedule.js';
import {applyLibrary} from '../web/library.js';

const {server,env,url}=await serve();after(()=>server.close());
const MD='# Trip\n- [ ] one\n- [ ] two\n- [ ] three\n- [ ] four';
let time=Date.now()+86400e3;const tick=(ms=1000)=>time+=ms;

function device(name,state){
  const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const d={name,online:true,free:true,infos:[],storage,state:state??start(),
    change(fn){tick();const next=structuredClone(d.state);fn(next);core.validateState(next);d.state=next;d.engine.note();},
    get run(){return d.state.runs[d.state.active];},
    list(title){return d.state.checklists.find(c=>c.title===title);}};
  d.engine=createSync({getState:()=>d.state,adopt:(next,info)=>{core.validateState(next);d.state=next;d.infos.push(info);},canAdopt:()=>d.free,storage,url,now:()=>time,
    request:(u,o)=>{if(!d.online)throw new TypeError('Failed to fetch');return fetch(u,{...o,headers:{...o.headers,origin:'http://localhost:1'}});}});
  return d;
}
function start(){const s=core.newState();s.library.repo='a/b';for(const n of ['Travel','Home'])core.ensureCategory(s,n,{icon:'x'});return s;}
function make(s,title,markdown=MD,category='Travel'){s.draft={title,category,markdown};return core.saveDraft(s);}
const settle=async(...ds)=>{for(let i=0;i<4;i++)for(const d of ds){tick();await d.engine.sync();}};
const equal=(a,b)=>assert.deepEqual(Object.fromEntries([...project(b.state)].sort()),Object.fromEntries([...project(a.state)].sort()));
async function pair(prepare=()=>{}){
  const a=device('iPhone'),b=device('iPad');a.change(prepare);
  const code=newCode();await a.engine.link(code,{name:'iPhone',creator:true});await b.engine.link(code,{name:'iPad'});await settle(a,b);return [a,b,code];
}

test('codes survive being typed badly, and wrong ones are caught',()=>{
  const c=newCode();assert.equal(readCode(showCode(c).toLowerCase()),c);
  assert.throws(()=>readCode(c.slice(0,15)),/isn’t right/);
  const wrong=(c[0]==='A'?'B':'A')+c.slice(1);assert.throws(()=>readCode(wrong),/isn’t right/);
});
test('an iPad is recognised even though it calls itself a Mac',()=>{
  assert.equal(deviceName({userAgent:'Macintosh; Intel Mac OS X',maxTouchPoints:5}),'iPad');
  assert.equal(deviceName({userAgent:'Macintosh; Intel Mac OS X',maxTouchPoints:0}),'Mac');
});
test('the service only ever holds scrambled data',async()=>{
  const [,,code]=await pair(s=>make(s,'Very secret list'));
  const {room,key}=await keysFor(code),stored=await (await env.ROOMS.get(room).fetch('https://room/',{method:'POST',body:JSON.stringify({device:crypto.randomUUID()})})).json();
  assert.equal(stored.peers.length,2);assert.ok(!JSON.stringify(stored).includes('secret'));
  assert.ok(JSON.stringify(await unseal(key,stored.peers[0].device,stored.peers[0].data)).includes('Very secret list'));
  await assert.rejects(unseal((await keysFor(newCode())).key,stored.peers[0].device,stored.peers[0].data));
  assert.equal((await fetch(url+'/v1/sync',{method:'POST',headers:{origin:'https://evil.example'},body:'{}'})).status,403);
});
test('a new device receives everything, and its unused starter categories go away',async()=>{
  const [a,b]=await pair(s=>{const id=make(s,'Trip');core.deleteCategory(s,s.categories.find(c=>c.name==='Home').id);core.openChecklist(s,id,MD);core.setItem(s.runs[id],1,'done');const c=s.checklists[0];core.setNote(c,'k','hello');setSchedule(c,{every:2,unit:'week'});});
  equal(a,b);assert.deepEqual(b.state.categories.map(c=>c.name),['Travel']);
  const c=b.list('Trip');assert.equal(c.notes[0].text,'hello');assert.equal(b.state.runs[c.id].states[1],'done');assert.equal(b.state.active,null,'which list is open stays per device');
});
test('it works the other way round too: code made on the empty device',async()=>{
  const a=device('iPad'),b=device('iPhone');b.change(s=>{make(s,'Mine');s.categories.find(c=>c.name==='Home').icon='🏡';});
  const code=newCode();await a.engine.link(code,{creator:true});await b.engine.link(code);await settle(a,b);
  equal(a,b);assert.ok(a.list('Mine'));assert.equal(a.state.categories.find(c=>c.name==='Home').icon,'🏡');
});
test('two devices with lists of their own keep both',async()=>{
  const a=device('A'),b=device('B');a.change(s=>make(s,'From A'));b.change(s=>make(s,'From B'));
  const code=newCode();await a.engine.link(code,{creator:true});await b.engine.link(code);await settle(a,b);
  equal(a,b);assert.equal(a.state.checklists.length,2);assert.equal(a.state.categories.filter(c=>c.name==='Travel').length,1);
});
test('checking different items while apart keeps both, and finishing together logs once',async()=>{
  const [a,b]=await pair(s=>{const id=make(s,'Trip');core.openChecklist(s,id,MD);});
  const id=a.list('Trip').id;b.change(s=>core.openChecklist(s,id,MD));
  a.online=b.online=false;
  for(const l of [1,2])a.change(s=>core.setItem(s.runs[id],l,'done'));
  for(const l of [3,4])b.change(s=>core.setItem(s.runs[id],l,'done'));
  await settle(a,b);assert.ok(a.engine.status().problem);assert.deepEqual(Object.keys(a.state.runs[id].states),['1','2']);
  a.online=b.online=true;await settle(a,b);
  equal(a,b);assert.equal(Object.keys(a.state.runs[id].states).length,4);assert.ok(core.complete(b.state.runs[id]));
  assert.equal(a.list('Trip').completions.length,1);assert.equal(a.engine.status().problem,'');
});
test('unchecking and restarting reach the other device',async()=>{
  const [a,b]=await pair(s=>{const id=make(s,'Trip');core.openChecklist(s,id,MD);core.setItem(s.runs[id],1,'done');core.setItem(s.runs[id],2,'done');});
  const id=a.list('Trip').id;
  b.change(s=>core.setItem(s.runs[id],1,'done'));await settle(b,a);assert.deepEqual(a.state.runs[id].states,{2:'done'});
  b.change(s=>core.restart(s,id,MD));await settle(b,a);assert.deepEqual(a.state.runs[id].states,{});equal(a,b);
});
test('the text edited on both devices: both versions are kept and you are told',async()=>{
  const [a,b]=await pair(s=>make(s,'Trip'));const id=a.list('Trip').id;
  const edit=(d,md)=>d.change(s=>{s.draft={checklistId:id,title:'Trip',category:'Travel',markdown:md};core.saveDraft(s);});
  edit(a,MD+'\n- [ ] from A');edit(b,MD+'\n- [ ] from B');await settle(a,b);
  equal(a,b);assert.equal(a.list('Trip').revisions.length,3);assert.ok([...a.infos,...b.infos].some(i=>i.conflicts?.includes('Trip')));
});
test('deleting syncs, but never throws away something used after the delete',async()=>{
  const [a,b]=await pair(s=>{make(s,'Gone');make(s,'Kept');});
  const gone=a.list('Gone').id,kept=a.list('Kept').id;
  b.online=false;a.change(s=>core.deleteChecklist(s,gone));a.change(s=>core.deleteChecklist(s,kept));
  b.change(s=>core.setNote(s.checklists.find(c=>c.id===kept),'k','I still use this'));
  b.online=true;await settle(b,a);
  equal(a,b);assert.ok(!b.list('Gone'));assert.equal(a.list('Kept').notes[0].text,'I still use this');
});
test('closing a checklist elsewhere does not lose items checked here afterwards',async()=>{
  const [a,b]=await pair(s=>{const id=make(s,'Trip');core.openChecklist(s,id,MD);core.setItem(s.runs[id],1,'done');});const id=a.list('Trip').id;
  a.change(s=>core.closeRun(s,id));b.change(s=>core.setItem(s.runs[id],2,'done'));await settle(a,b);
  equal(a,b);assert.deepEqual(a.state.runs[id].states,{1:'done',2:'done'});
  a.change(s=>core.closeRun(s,id));await settle(a,b);assert.ok(!b.state.runs[id]);
});
test('library checklists: your notes and progress wait until the checklist is downloaded',async()=>{
  const md='# L\n<!-- repeat: monthly -->\n- [ ] x\n- [ ] y',lib={format:'cheklst-library-v1',categories:['Home'],checklists:[{id:'lib-0123456789abcdef',path:'Home/L.md',title:'L',category:'Home',markdown:md,hash:'h1'}]},id=lib.checklists[0].id;
  const [a,b]=await pair(s=>{applyLibrary(s,lib);core.openChecklist(s,id,md);core.setItem(s.runs[id],2,'done');setSchedule(s.checklists[0],{every:1,unit:'year'});core.setNote(s.checklists[0],'x','note');});
  assert.equal(b.state.checklists.length,0);assert.ok(b.infos.at(-1).waiting);
  b.change(s=>applyLibrary(s,lib));await settle(b,a);
  equal(a,b);const c=b.state.checklists[0];assert.equal(c.schedule.unit,'year','your schedule beats the library default');assert.equal(c.notes[0].text,'note');assert.deepEqual(b.state.runs[id].states,{2:'done'});
});
test('nothing moves while you are busy, and it all arrives after',async()=>{
  const [a,b]=await pair();b.free=false;a.change(s=>make(s,'Later'));await settle(a,b);assert.ok(!b.list('Later'));
  b.free=true;await settle(b);assert.ok(b.list('Later'));
});
test('losing local data never deletes it from the other devices',async()=>{
  const [a,b]=await pair(s=>make(s,'Precious'));b.state=start();b.engine.startOver();await settle(b,a);
  assert.ok(a.list('Precious'));assert.ok(b.list('Precious'));equal(a,b);
});
test('pausing stops syncing, keeps track, and catches up',async()=>{
  const [a,b]=await pair();b.engine.pause(true);b.change(s=>make(s,'While paused'));await settle(b,a);assert.ok(!a.list('While paused'));
  b.engine.pause(false);await settle(b,a);assert.ok(a.list('While paused'));
});
test('data comes back after the service has expired it',async()=>{
  const [a,b,code]=await pair(s=>make(s,'Trip'));env.rooms.delete((await keysFor(code)).room);
  a.change(s=>make(s,'After'));await settle(a,b);assert.ok(b.list('After'));equal(a,b);
});
test('undo after a sync only undoes your own action',async()=>{
  const [a,b]=await pair(s=>{make(s,'One');make(s,'Two');});const before=structuredClone(a.state);
  a.change(s=>core.deleteChecklist(s,s.checklists.find(c=>c.title==='One').id));const later=structuredClone(a.state);
  b.change(s=>make(s,'Three'));await settle(b,a);
  a.change(s=>{const next=undoOnto(s,before,later);for(const k of Object.keys(s))delete s[k];Object.assign(s,next);});await settle(a,b);
  assert.deepEqual(a.state.checklists.map(c=>c.title).sort(),['One','Three','Two']);equal(a,b);
});
test('unlinking removes this device from the service',async()=>{
  const [a,b,code]=await pair();await b.engine.unlink();assert.equal(b.storage.getItem(SYNC_KEY),null);await settle(a);assert.equal(a.engine.status().peers.length,0);
});

test('three devices, hundreds of random changes, on and off line: all end up the same',async()=>{
  for(let seed=1;seed<=12;seed++){
    let x=seed*7919;const rnd=n=>{x=(x*1103515245+12345)&0x7fffffff;return (x>>8)%n;},pick=l=>l[rnd(l.length)];
    const [a,b,code]=await pair(s=>{for(const t of ['P','Q'])make(s,t);}),c=device('C');await c.engine.link(code);await settle(a,b,c);
    const ds=[a,b,c];
    const actions=[
      s=>make(s,'N'+rnd(99),MD,pick(s.categories)?.name??'New'),
      s=>{const c=pick(s.checklists);if(c)core.openChecklist(s,c.id,core.latest(c).markdown);},
      ...Array(4).fill(s=>{const id=pick(Object.keys(s.runs));if(id){core.setItem(s.runs[id],1+rnd(4),pick(['done','done','pending']));core.syncCompletion(s,id,new Date(time));}}),
      s=>{const id=pick(Object.keys(s.runs));if(id)core.closeRun(s,id);},
      s=>{const id=pick(Object.keys(s.runs));if(id)core.restart(s,id,core.latest(s.checklists.find(c=>c.id===id)).markdown);},
      s=>{if(s.checklists.length>1&&!rnd(3))core.deleteChecklist(s,pick(s.checklists).id);},
      s=>{const c=pick(s.checklists);if(c){s.draft={checklistId:c.id,title:c.title+rnd(9),category:pick(s.categories)?.name??'New',sub:pick(['','Kitchen','Bath']),markdown:MD+'\n- [ ] '+rnd(50)};core.saveDraft(s);}},
      s=>{const c=pick(s.checklists);if(c)core.setNote(c,'k'+rnd(2),pick(['','hi'+rnd(9)]),new Date(time));},
      s=>{const c=pick(s.checklists);if(c)setSchedule(c,{every:1+rnd(5),unit:'day'});},
      s=>{const c=pick(s.checklists);if(c)recordCompletion(c,new Date(time));},
      s=>{const n='Cat'+rnd(6);if(!s.categories.some(c=>c.name===n))core.addCategory(s,n);},
      s=>{const k=pick(s.categories),n='Cat'+rnd(6);if(k&&!s.categories.some(c=>c.name===n))core.renameCategory(s,k.id,n);},
      s=>{const k=pick(s.categories);if(k&&!rnd(2))core.deleteCategory(s,k.id);},
      s=>{if(s.categories.length>1)core.reorderCategory(s,0,s.categories.length-1);},
    ];
    for(let i=0;i<120;i++){
      const d=pick(ds);d.change(pick(actions));
      if(!rnd(4))d.online=!d.online;
      if(!rnd(3))await pick(ds).engine.sync();
    }
    for(const d of ds)d.online=true;await settle(...ds);
    assert.deepEqual(ds.map(d=>d.engine.status().problem),['','',''],'seed '+seed);
    equal(a,b);equal(a,c);
    const quiet=ds.map(d=>d.storage.getItem(SYNC_KEY).length);await settle(...ds);
    assert.ok(ds.every(d=>!d.engine.status().pending&&!d.engine.status().problem),'and then it goes quiet');assert.ok(quiet.every(Boolean));
  }
});
