// Photos on checklist items, kept on this device in IndexedDB (localStorage is far too small).
// Each photo is saved twice: a full image (max 1600px) and a small square thumbnail.
// Thumbnails are loaded into memory at startup so the list can render without waiting.

const DB='cheklst-photos',STORE='photos';
export const PHOTO_LIMIT=6; // per item
let dbp;
const index=new Map(); // "checklistId|key" -> [{id,created,thumb:objectURL}]
const slot=(cid,key)=>`${cid}|${key}`;

function db(){
  dbp??=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:'id'});
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  return dbp;
}
async function tx(mode,fn){
  const d=await db();
  return new Promise((resolve,reject)=>{
    const t=d.transaction(STORE,mode),store=t.objectStore(STORE);let out;
    Promise.resolve(fn(store)).then(v=>{out=v;});
    t.oncomplete=()=>resolve(out);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||new Error('Photo storage failed.'));
  });
}
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});

// Load every thumbnail; drop photos whose checklist no longer exists.
export async function loadPhotos(liveIds){
  if(!('indexedDB' in globalThis))return;
  const all=await tx('readonly',s=>req(s.getAll()));
  const orphans=[];
  index.clear();
  for(const p of all.sort((a,b)=>a.created-b.created)){
    if(liveIds&&!liveIds.has(p.checklistId)){orphans.push(p.id);continue;}
    const k=slot(p.checklistId,p.key);
    if(!index.has(k))index.set(k,[]);
    index.get(k).push({id:p.id,created:p.created,thumb:URL.createObjectURL(p.thumb)});
  }
  if(orphans.length)await tx('readwrite',s=>orphans.forEach(id=>s.delete(id)));
}
export const photosFor=(cid,key)=>index.get(slot(cid,key))||[];

// Shrink a picked image. iPhone photos are 12MP+; nobody needs that for "which filter".
async function shrink(file,max,square=false){
  const bmp=await createImageBitmap(file);
  let sw=bmp.width,sh=bmp.height,sx=0,sy=0;
  if(square){const m=Math.min(sw,sh);sx=(sw-m)/2;sy=(sh-m)/2;sw=sh=m;}
  const scale=Math.min(1,max/Math.max(sw,sh)),w=Math.round(sw*scale),h=Math.round(sh*scale);
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  canvas.getContext('2d').drawImage(bmp,sx,sy,sw,sh,0,0,w,h);bmp.close?.();
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Could not read that image.')),'image/jpeg',square?.75:.82));
}

export async function addPhoto(cid,key,file){
  if(photosFor(cid,key).length>=PHOTO_LIMIT)throw new Error(`An item can hold ${PHOTO_LIMIT} photos.`);
  const [full,thumb]=await Promise.all([shrink(file,1600),shrink(file,240,true)]);
  return putPhoto({id:crypto.randomUUID(),checklistId:cid,key,created:Date.now(),full,thumb});
}
async function putPhoto(p){
  await tx('readwrite',s=>s.put(p));
  const k=slot(p.checklistId,p.key);
  if(!index.has(k))index.set(k,[]);
  index.get(k).push({id:p.id,created:p.created,thumb:URL.createObjectURL(p.thumb)});
  index.get(k).sort((a,b)=>a.created-b.created);
  return p.id;
}
export async function fullPhoto(id){const p=await tx('readonly',s=>req(s.get(id)));return p?URL.createObjectURL(p.full):null;}

// Delete and hand back the record, so the caller can offer Undo.
export async function removePhoto(id){
  const p=await tx('readonly',s=>req(s.get(id)));if(!p)return null;
  await tx('readwrite',s=>s.delete(id));
  const k=slot(p.checklistId,p.key),list=index.get(k)||[],i=list.findIndex(x=>x.id===id);
  if(i>=0){URL.revokeObjectURL(list[i].thumb);list.splice(i,1);}
  return p;
}
export const restorePhoto=p=>putPhoto(p);

// Copies of every photo follow a checklist that gets copied.
export async function copyPhotos(fromId,toId){
  const all=await tx('readonly',s=>req(s.getAll()));
  for(const p of all.filter(p=>p.checklistId===fromId))await putPhoto({...p,id:crypto.randomUUID(),checklistId:toId});
}

// ---------- backup ----------
const toData=b=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(b);});
function fromData(url){
  const m=typeof url==='string'&&url.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if(!m)throw new Error('Bad photo in backup.');
  const bin=atob(m[2]),bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return new Blob([bytes],{type:m[1]});
}
export async function exportPhotos(){
  if(!('indexedDB' in globalThis))return [];
  const all=await tx('readonly',s=>req(s.getAll()));
  return Promise.all(all.map(async p=>({id:p.id,checklistId:p.checklistId,key:p.key,created:p.created,full:await toData(p.full),thumb:await toData(p.thumb)})));
}
export async function importPhotos(list){
  if(!Array.isArray(list))return 0;
  await tx('readwrite',s=>s.clear());
  for(const u of index.values())u.forEach(x=>URL.revokeObjectURL(x.thumb));
  index.clear();
  let n=0;
  for(const p of list){
    if(typeof p?.id!=='string'||typeof p.checklistId!=='string'||typeof p.key!=='string')continue;
    await putPhoto({id:p.id,checklistId:p.checklistId,key:p.key,created:Number(p.created)||Date.now(),full:await fromData(p.full),thumb:await fromData(p.thumb)});n++;
  }
  return n;
}
