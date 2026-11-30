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
 const url=new URL('../peer/cube-go-peer.html',import.meta.url).href,a=await page(url),b=await page(url);
 const element=id=>"document.getElementById("+JSON.stringify(id)+")";
 async function click(p,id){await p.js(element(id)+".click()");}
 const txt=(p,id)=>p.js(element(id)+".textContent");
 async function handshake(){
  await a.until("!!document.getElementById('host')?.onclick");
  await click(a,'host');await click(b,'guest');
  await a.until("document.getElementById('out').value.startsWith('CUBE1.O.')");
  const offer=await a.js(element('out')+'.value');
  await b.js(element('incoming')+".value="+JSON.stringify(offer)+";"+element('accept-code')+".click()");
  await b.until("document.getElementById('out').value.startsWith('CUBE1.A.')");
  const answer=await b.js(element('out')+'.value');
  await a.js(element('incoming')+".value="+JSON.stringify(answer)+";"+element('accept-code')+".click()");
  for(const p of [a,b])await p.until("document.getElementById('sync').textContent.startsWith('已直连')");
 }
 async function press(p,name){
  const exp="[...document.querySelectorAll('#actions button')].find(x=>x.textContent==="+JSON.stringify(name)+"&&!x.disabled)";
  await p.until('!!'+exp);await p.js(exp+'.click()');
 }
 async function place(p,x,y,z){
  const xy=await p.js("(()=>{const el=document.querySelector('.stage'),r=el.getBoundingClientRect(),s=Math.min((el.clientWidth-20)/14,(el.clientHeight-26)/14),d=Math.sin(.64)*"+x+"+Math.cos(.64)*"+z+";return {x:r.left+r.width/2+s*(Math.cos(.64)*"+x+"-Math.sin(.64)*"+z+"),y:r.top+r.height*.495+s*(Math.sin(.42)*d-Math.cos(.42)*"+y+")}})()");
  for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,...xy,button:'left',clickCount:1},p.sessionId);
 }
 await handshake();
 const moves=[[4,1,4],[4,2,4],[4,3,4],[4,0,2],[3,2,4],[4,2,1],[4,2,3]];
 for(const [i,pt] of moves.entries()){
  const p=i%2?b:a;await p.until(element('sync')+".textContent.startsWith('已直连')");
  await place(p,...pt);for(const q of [a,b])await q.until(element('step')+".textContent.includes('第 "+(i+1)+" 手')");
 }
 assert.match(await txt(b,'step'),/提 1 子/);
 await press(a,'申请悔一手');await press(b,'同意悔棋');await a.until(element('step')+".textContent.includes('第 6 手')");
 for(const p of [a,b])await call('Page.reload',{},p.sessionId);
 for(const p of [a,b]){await p.until("!!document.querySelector('#saved button')");await p.js("document.querySelector('#saved button').click()");assert.match(await txt(p,'step'),/第 6 手/);}
 await handshake();await place(a,...moves[6]);await b.until(element('step')+".textContent.includes('提 1 子')");
 await press(b,'停一手');await press(a,'停一手');await press(b,'确认死活');
 await a.until("JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('cube.go.peer.v1.')))).state.confirmed===2");
 await press(a,'确认死活');
 await b.until(element('title')+".textContent.includes('胜')");
 for(const p of [a,b]){
   const data=await p.js("(async()=>{let file;URL.createObjectURL=b=>{file=b;return 'blob:local'};HTMLAnchorElement.prototype.click=()=>{};document.getElementById('export').click();return JSON.parse(await file.text());})()");
   assert.equal(data.moves.length,9);assert.equal(data.confirmed,3);assert.ok(data.result);
   await click(p,'review');await p.js("const x=document.getElementById('seek');x.value=2;x.dispatchEvent(new Event('input'))");
   assert.match(await txt(p,'step'),/第 2 手/);
 }
 console.log('PASS: independent offline pages, manual pairing, alternating 7 pointer moves, cross-edge capture, negotiated undo, both reloaded and restored, re-pairing, score, replay and export on both devices.');
}finally{clearTimeout(timeout);proc.kill();}
