// Cheklst sync service (Cloudflare Worker + Durable Object).
// Holds the latest encrypted snapshot from each of your devices and hands it to the others.
// It never sees the sync code or the key, so it can't read any of it. Unused data is deleted
// after 30 days.
const ORIGINS=[/^https:\/\/marpa96\.github\.io$/,/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const MAX_BYTES=1_800_000,MAX_DEVICES=6,KEEP_MS=30*24*60*60*1000;
const ID=/^[0-9a-f-]{36}$/;

const reply=(value,status,cors)=>new Response(value===null?null:JSON.stringify(value),{status,headers:{...cors,'content-type':'application/json','cache-control':'no-store'}});

export default {
  async fetch(request,env){
    const origin=request.headers.get('origin')??'',allowed=ORIGINS.some(o=>o.test(origin));
    const cors=allowed?{'access-control-allow-origin':origin,'access-control-allow-methods':'POST','access-control-allow-headers':'authorization, content-type','access-control-max-age':'86400',vary:'Origin'}:{vary:'Origin'};
    if(!allowed)return reply({error:'Not allowed'},403,cors);
    if(request.method==='OPTIONS')return reply(null,204,cors);
    if(new URL(request.url).pathname!=='/v1/sync'||request.method!=='POST')return reply({error:'Not found'},404,cors);
    const room=request.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    if(!room)return reply({error:'Missing room'},401,cors);
    if(Number(request.headers.get('content-length')??0)>MAX_BYTES)return reply({error:'Too large'},413,cors);
    const text=await request.text();if(text.length>MAX_BYTES)return reply({error:'Too large'},413,cors);
    let body;try{body=JSON.parse(text);}catch{return reply({error:'Bad request'},400,cors);}
    if(!body||!ID.test(body.device)||(body.data!==undefined&&typeof body.data!=='string'))return reply({error:'Bad request'},400,cors);
    const answer=await env.ROOMS.get(env.ROOMS.idFromName(room)).fetch('https://room/',{method:'POST',body:text});
    return new Response(answer.body,{status:answer.status,headers:{...cors,'content-type':'application/json','cache-control':'no-store'}});
  }
};

export class Room{
  constructor(ctx){this.ctx=ctx;this.sql=ctx.storage.sql;this.table();}
  table(){this.sql.exec('CREATE TABLE IF NOT EXISTS devices (device TEXT PRIMARY KEY, rev INTEGER NOT NULL, updated INTEGER NOT NULL, seen INTEGER NOT NULL, data TEXT NOT NULL)');}
  async fetch(request){
    const {device,data,known={},leave}=await request.json(),now=Date.now(),sql=this.sql;
    this.table();
    if(leave){sql.exec('DELETE FROM devices WHERE device=?',device);return Response.json({now,stored:false,peers:[]});}
    const mine=sql.exec('SELECT rev FROM devices WHERE device=?',device).toArray()[0];
    if(data!==undefined){
      // Revisions follow the clock, so they never repeat even if the room expired and restarted.
      sql.exec('INSERT INTO devices (device,rev,updated,seen,data) VALUES (?,?,?,?,?) ON CONFLICT(device) DO UPDATE SET rev=excluded.rev,updated=excluded.updated,seen=excluded.seen,data=excluded.data',device,Math.max(now,(mine?.rev??0)+1),now,now,data);
      sql.exec('DELETE FROM devices WHERE device NOT IN (SELECT device FROM devices ORDER BY seen DESC LIMIT ?)',MAX_DEVICES);
    }else if(mine)sql.exec('UPDATE devices SET seen=? WHERE device=?',now,device);
    const peers=sql.exec('SELECT device,rev,updated,seen,data FROM devices WHERE device<>?',device).toArray().map(p=>known?.[p.device]===p.rev?{device:p.device,rev:p.rev,updated:p.updated,seen:p.seen}:{...p});
    if(data!==undefined||!mine)await this.ctx.storage.setAlarm(now+KEEP_MS);
    return Response.json({now,stored:data!==undefined||!!mine,peers});
  }
  async alarm(){
    const last=this.sql.exec('SELECT MAX(seen) AS seen FROM devices').toArray()[0]?.seen??0;
    if(last+KEEP_MS>Date.now())await this.ctx.storage.setAlarm(last+KEEP_MS);else await this.ctx.storage.deleteAll();
  }
}
