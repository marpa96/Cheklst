// Runs the real worker.js on this Mac for tests, with Node's SQLite standing in for Cloudflare's.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import worker,{Room} from './worker.js';
export function localEnv(){
  const rooms=new Map();
  const make=()=>{const db=new DatabaseSync(':memory:'),storage={alarm:null,sql:{exec:(q,...v)=>{const rows=db.prepare(q).all(...v);return {toArray:()=>rows};}},setAlarm:async t=>{storage.alarm=t;},deleteAll:async()=>{db.exec('DROP TABLE IF EXISTS devices');}};const room=new Room({storage});room.storage=storage;return room;};
  return {rooms,ROOMS:{idFromName:n=>n,get:n=>{if(!rooms.has(n))rooms.set(n,make());return {fetch:(u,o)=>rooms.get(n).fetch(new Request(u,o))};}}};
}
export function serve(port=0,env=localEnv()){
  const server=http.createServer(async(req,res)=>{const parts=[];for await(const c of req)parts.push(c);
    const r=await worker.fetch(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Buffer.concat(parts)}:{})}),env);
    res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));});
  return new Promise(ok=>server.listen(port,'127.0.0.1',()=>ok({server,env,url:'http://127.0.0.1:'+server.address().port})));
}
