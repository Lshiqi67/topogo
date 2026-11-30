import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const proc=spawn(process.env.BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless','--disable-gpu','--disable-background-networking','--no-first-run','--remote-debugging-pipe','--user-data-dir='+mkdtempSync(join(tmpdir(),'cube-browser-'))],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
let seq=0,buffer='',waits=new Map();
proc.stdio[4].on('data',chunk=>{buffer+=chunk.toString();let idx;while((idx=buffer.indexOf('\0'))>=0){const msg=JSON.parse(buffer.slice(0,idx));buffer=buffer.slice(idx+1);if(msg.id){const [yes,no]=waits.get(msg.id)??[];if(yes){waits.delete(msg.id);msg.error?no(Error(JSON.stringify(msg.error))):yes(msg.result);}}}});
const call=(method,params={},sessionId)=>new Promise((yes,no)=>{const id=++seq;waits.set(id,[yes,no]);proc.stdio[3].write(JSON.stringify({method,params,id,sessionId})+'\0');});
const delay=t=>new Promise(r=>setTimeout(r,t));
async function page(url){
 const {browserContextId}=await call('Target.createBrowserContext');
 const {targetId}=await call('Target.createTarget',{url,browserContextId});
 const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
 const js=async expression=>{const res=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description);return res.result.value;};
 const until=async expr=>{for(let i=0;i<80;i++){try{if(await js(expr))return;}catch{}await delay(150);}throw Error('timeout: '+expr+' '+await js('document.body.innerText'));};
 return {js,until,sessionId};
}
const timeout=setTimeout(()=>{proc.kill();process.exit(2);},90000);
try{
 const p=await page(new URL('../solo/practice.html',import.meta.url).href);
 await p.until("!!document.querySelector('[data-action=undo]')?.onclick");
 const turn=()=>p.js("document.querySelector('.turn strong').textContent");
 const moves=()=>p.js("JSON.parse(localStorage.getItem('cube.practice.solo'))?.moves||[]");
 const click=sel=>p.js("document.querySelector("+JSON.stringify(sel)+").click()");
 await call('Network.enable',{},p.sessionId);
 await call('Network.emulateNetworkConditions',{offline:true,latency:0,uploadThroughput:0,downloadThroughput:0},p.sessionId);
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},p.sessionId);
 const place=async(x,y,z)=>{
  const xy=await p.js("(()=>{const el=document.querySelector('.stage'),r=el.getBoundingClientRect(),s=Math.min((el.clientWidth-20)/14,(el.clientHeight-26)/14),d=Math.sin(.64)*"+x+"+Math.cos(.64)*"+z+";return {x:r.left+r.width/2+s*(Math.cos(.64)*"+x+"-Math.sin(.64)*"+z+"),y:r.top+r.height*.495+s*(Math.sin(.42)*d-Math.cos(.42)*"+y+")}})()");
  for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,...xy,button:'left',clickCount:1},p.sessionId);
 };
 assert.equal(await turn(),'黑方行棋');
 const line=[[4,1,4],[4,2,4],[4,3,4],[4,0,2],[3,2,4],[4,2,1],[4,2,3]];
 for(const [i,point] of line.entries()){await place(...point);assert.equal(await turn(),i%2?'黑方行棋':'白方行棋');}
 assert.match(await p.js("document.querySelector('.hint').textContent"),/提走 1 子/);
 await place(...line[6]);assert.equal((await moves()).length,7);assert.equal(await turn(),'白方行棋');
 await call('Page.reload',{},p.sessionId);await p.until("document.querySelector('.turn strong')?.textContent==='白方行棋'");
 await click('[data-action=undo]');assert.equal((await moves()).length,6);assert.equal(await turn(),'黑方行棋');
 await click('[data-action=pass]');await click('[data-action=pass]');await click('[data-confirm="1"]');await click('[data-confirm="2"]');
 assert.match(await p.js("document.querySelector('.score h3').textContent"),/终局/);
 assert.ok(await p.js("document.documentElement.scrollWidth<=window.innerWidth"));
 console.log('PASS offline local file: 7 alternating taps, occupied point, cross-edge capture, reload, undo, double pass, score, mobile layout');
}finally{clearTimeout(timeout);proc.kill();}
