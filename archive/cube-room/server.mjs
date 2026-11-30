import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {fileURLToPath} from 'node:url';
import './build.mjs';
import {resolve} from 'node:path';
const {default:worker}=await import('./dist/server/index.js');
const root=fileURLToPath(new URL('.',import.meta.url));
const data=process.env.CUBE_DATA || resolve(root,'data');
mkdirSync(data,{recursive:true});
const db=new DatabaseSync(resolve(data,'rooms.sqlite'));
db.exec('PRAGMA journal_mode=WAL');
db.exec(readFileSync(new URL('./migrations/0000_rooms.sql',import.meta.url),'utf8'));
const DB={prepare(sql){
  const stmt=db.prepare(sql);
  return {bind(...args){return {first:()=>stmt.get(...args),run:()=>({meta:stmt.run(...args)})};}};
}};
const addresses=Object.entries(networkInterfaces()).sort(([a],[b])=>Number(/wi-fi|ethernet|wlan|以太网/i.test(b))-Number(/wi-fi|ethernet|wlan|以太网/i.test(a))).flatMap(([,items])=>items.filter(i=>!i.internal&&i.family==='IPv4').map(i=>i.address));
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/api/invite-origin'){
      res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({origin:addresses.length?'http://'+addresses[0]+':'+server.address().port:null}));return;
    }
    let size=0;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>2048){res.writeHead(413).end();return;}chunks.push(chunk);}
    const body=chunks.length?Buffer.concat(chunks):undefined;
    const out=await worker.fetch(new Request(url,{method:req.method,headers:req.headers,body}),{DB});
    res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()));
  }catch(error){console.error(error);if(!res.headersSent)res.writeHead(500);res.end();}
});
server.listen(Number(process.env.PORT||8787),process.env.HOST||'127.0.0.1',()=>{
  const port=server.address().port;
  console.log('六面棋室  http://localhost:'+port);
  for(const addr of addresses)console.log('局域网    http://'+addr+':'+port);
});
