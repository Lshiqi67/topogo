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
 const url=new URL('../peer/hotspot-peer-test.html',import.meta.url).href;
 const a=await page(url),b=await page(url);
 await a.until("!!document.querySelector('#host')?.onclick");await b.until("!!document.querySelector('#guest')?.onclick");
 await a.js("document.querySelector('#host').click()");
 await a.until("document.querySelector('#out').value.startsWith('GO1-O.')");
 const offer=await a.js("document.querySelector('#out').value");
 await b.js("document.querySelector('#guest').click();document.querySelector('#incoming').value="+JSON.stringify(offer)+";document.querySelector('#apply').click()");
 await b.until("document.querySelector('#out').value.startsWith('GO1-A.')");
 const answer=await b.js("document.querySelector('#out').value");
 await a.js("document.querySelector('#incoming').value="+JSON.stringify(answer)+";document.querySelector('#apply').click()");
 for(const p of [a,b])await p.until("!document.querySelector('#probe').hidden");
 for(const p of [a,b]){
   await p.js("document.querySelector('#probe').click()");
   await p.until("document.querySelector('#ack').textContent.includes('双向直连成功')");
 }
 console.log('PASS: two independent file-page sessions with no STUN/TURN exchanged offers and acknowledged test moves in both directions.');
}finally{clearTimeout(timeout);proc.kill();}
