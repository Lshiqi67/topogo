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
 const origin=process.env.CUBE_TEST_ORIGIN||'http://127.0.0.1:8787/';
 const b=await page(origin);
 await b.until("!!document.querySelector('#create')?.onclick");await b.js("document.querySelector('#create').click()");
 await b.until("document.querySelector('#status')?.textContent.includes('等待白方')");
 const url=await b.js('location.href');
 const w=await page(url),g=await page(url);
 async function act(page,text){const exp="[...document.querySelectorAll('#actions button')].find(b=>b.textContent==="+JSON.stringify(text)+"&&!b.disabled)";await page.until('!!'+exp);await page.js(exp+'.click()');}
 await act(w,'执白入座');await b.until("document.querySelector('#status').textContent==='黑方行棋'");
 await g.until("document.querySelector('#role').textContent.includes('观战席') && document.querySelector('#status').textContent==='黑方行棋'");
 async function play(page,x,y,z){
 const xy=await page.js("(()=>{const el=document.querySelector('.stage'),r=el.getBoundingClientRect(),sc=Math.min((el.clientWidth-20)/14,(el.clientHeight-26)/14),yaw=.64,t=.42,x="+x+",y="+y+",z="+z+",d=Math.sin(yaw)*x+Math.cos(yaw)*z;return {x:r.left+r.width/2+sc*(Math.cos(yaw)*x-Math.sin(yaw)*z),y:r.top+r.height*.495+sc*(Math.sin(t)*d-Math.cos(t)*y)}})()");
 for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,...xy,button:'left',clickCount:1},page.sessionId);
 }
 await play(b,4,2,4);await w.until("document.querySelector('#status').textContent==='白方行棋'");
 await play(w,3,2,4);await b.until("document.querySelector('#last').textContent.includes('第 2 手')");
 await call('Page.reload',{},b.sessionId);await b.until("document.querySelector('#role')?.textContent.includes('你执黑')");
 await act(b,'停一手');await act(w,'停一手');await act(b,'确认死活');await delay(2100);await act(w,'确认死活');
 await g.until("document.querySelector('#status').textContent.includes('胜')");
 await g.js("document.querySelector('#review').click();document.querySelector('#seek').value=1;document.querySelector('#seek').dispatchEvent(new Event('input'))");
 assert.ok((await g.js("document.querySelector('#last').textContent")).includes('第 1 手'));
 await g.js("document.querySelector('#vary').click()");assert.equal(await g.js("document.querySelector('#status').textContent"),'试下变化');
 const exported=await g.js("(async()=>{let blob;URL.createObjectURL=(b)=>{blob=b;return 'blob:local'};HTMLAnchorElement.prototype.click=()=>{};document.querySelector('#download').click();return await blob.text()})()");
 const parsed=JSON.parse(exported);assert.equal(parsed.result,'白胜 3.75 子');assert.equal(parsed.moves.length,4);
 const archive=await page(origin);
 await archive.until("!!document.querySelector('#file')?.onchange");
 await call('Emulation.setDeviceMetricsOverride',{width:360,height:750,deviceScaleFactor:1,mobile:true},archive.sessionId);
 await archive.js("(()=>{const dt=new DataTransfer();dt.items.add(new File(["+JSON.stringify(exported)+"],'archive.json',{type:'application/json'}));const f=document.querySelector('#file');f.files=dt.files;f.dispatchEvent(new Event('change'))})()");
 await archive.until("document.querySelector('#status').textContent==='棋谱复盘' && document.querySelector('#score-title').textContent.includes('3.75')");
 assert.ok(await archive.js("document.documentElement.scrollWidth<=window.innerWidth"));
 console.log('PASS • three browser contexts • join • pointer moves • refresh • score • replay • variation • export/import • mobile width');
}finally{clearTimeout(timeout);proc.kill();}
