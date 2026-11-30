import {points,fresh,advance,countArea} from './rules.mjs';
import {createBoard} from './board.mjs';

const $=id=>document.getElementById(id);
const roomId=new URLSearchParams(location.search).get('room');
const route = roomId && /^[0-9a-f]{24}$/.test(roomId) ? '/api/rooms/'+roomId : null;
const color=side=>side===1?'黑方':'白方';
const random=bytes=>Array.from(crypto.getRandomValues(new Uint8Array(bytes)),x=>x.toString(16).padStart(2,'0')).join('');
const recentKey='cube.recent.v1';
function readLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function writeLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{/* Recent rooms are optional. */}}
function credential(id){
  const key='cube.seat.'+id;
  let token=localStorage.getItem(key);
  if(!token){token=random(24);localStorage.setItem(key,token);}
  return token;
}
let room=null, frames=[fresh('example')], cursor=null, branch=null;
let busy=false, connected=false, offlineRecord=false, variations=[], boardView;
let view={state:frames[0],review:{dead:new Set(),confirmed:0},score:null,interactive:false};
const board=createBoard(document.querySelector('.stage'),()=>view,selectPoint);
function notice(text=''){$('notice').textContent=text;}
function button(text,fn,disabled=false,primary=false){
  const b=document.createElement('button');b.textContent=text;b.onclick=fn;b.disabled=disabled;
  if(primary)b.className='primary';$('actions').append(b);
}
function stages(moves){
  const list=[fresh('empty')];
  for(const point of moves){
    if(!Number.isInteger(point)||point< -2||point>=points.length)throw Error('棋谱落点无效。');
    const next=advance(list,point);
    if(typeof next==='string')throw Error(next);
    list.push(next);
  }
  return list;
}
function ply(list,index){return list.slice(1,index+1).filter(frame=>frame.last!==-2).length;}
function remember(){
  if(!route||offlineRecord)return;
  const list=readLocal(recentKey,[]).filter(x=>x.id!==roomId);
  list.unshift({id:roomId,role:room.seat,when:Date.now(),label:room.result||(room.ready?'对弈中':'等待入座')});
  writeLocal(recentKey,list.slice(0,50));
}
function recent(){
  const list=readLocal(recentKey,[]);$('recent').replaceChildren();
  if(!list.length){$('recent').textContent='此设备还没有访问过棋局。';return;}
  for(const r of list){
    const a=document.createElement('a'),s=document.createElement('small');
    a.href='/?room='+encodeURIComponent(r.id);a.textContent='棋室 '+r.id.slice(0,6).toUpperCase();
    s.textContent=(r.role?color(r.role):'观战')+' · '+r.label;a.append(s);$('recent').append(a);
  }
}
function apply(snapshot){
  if(room && snapshot.revision<room.revision)return;
  if(!room || snapshot.revision!==room.revision || snapshot.seat!==room.seat){
    frames=stages(snapshot.moves);
    if(cursor!==null)cursor=Math.min(cursor,frames.length-1);
    if(branch && !samePrefix(branch.prefix,snapshot.moves))branch=null;
    room=snapshot;remember();
  }
  connected=true;render();
}
function samePrefix(prefix,moves){return prefix.length<=moves.length && prefix.every((p,i)=>p===moves[i]);}
async function request(path,token,body){
  const headers={'x-cube-seat':token};
  if(body)headers['content-type']='application/json';
  const response=await fetch(path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(response.status===204)return null;
  const data=await response.json();
  if(!response.ok)throw Object.assign(Error(data.error||'请求失败。'),{status:response.status});
  return data;
}
let reading=false;
async function sync(force=false){
  if(!route||offlineRecord||reading)return;
  reading=true;
  try{
    const data=await request(route+(room&&!force?'?since='+room.revision:''),credential(roomId));
    if(!connected)notice();
    if(data)apply(data);else if(!connected){connected=true;render();}
  }catch(e){connected=false;notice(e.status?e.message:'连接中断，正在重连…');render();}
  finally{reading=false;}
}
async function send(type,extra={}){
  if(busy||!room||!connected||offlineRecord)return;
  busy=true;notice();render();
  try{apply(await request(route,credential(roomId),{type,revision:room.revision,...extra}));}
  catch(e){notice(e.status?e.message:'未收到回执，正在核对棋局。');await sync(true);}
  finally{busy=false;render();}
}
$('create').onclick=async()=>{
  if(busy)return;busy=true;$('create').disabled=true;
  try{
    const id=random(12);await request('/api/rooms/'+id,credential(id),{type:'create'});
    location.assign('/?room='+id);
  }catch(e){notice(e.status?e.message:'建房失败，请检查连接及浏览器存储权限。');busy=false;$('create').disabled=false;}
};
$('invite').onclick=async()=>{
  let origin=location.origin;
  if(['localhost','127.0.0.1'].includes(location.hostname)){
    try{origin=(await (await fetch('/api/invite-origin')).json()).origin||origin;}catch{}
  }
  const link=new URL(location.pathname,origin);link.searchParams.set('room',roomId);
  try{await navigator.clipboard.writeText(link.href);notice('邀请链接已复制。');}
  catch{$('copy-box').hidden=false;$('copy').value=link.href;$('copy').select();}
};
function selectPoint(j){
  if(!view.interactive)return;
  if(branch){
    const stack=boardView.list.slice(0,branch.index+1);
    const next=advance(stack,j);
    if(typeof next==='string'){notice(next);return;}
    branch.line=stack.slice(branch.prefix.length+1).map(s=>s.last).concat(j);
    branch.index++;saveVariation();notice();render();return;
  }
  send(view.state.passes===2?'mark':'play',{point:j});
}
function mainView(){
  let list=frames, index=cursor??frames.length-1;
  if(branch){list=stages(branch.prefix.concat(branch.line));index=branch.index;}
  const state=list[index];
  const atEnd=!branch && index===frames.length-1;
  const review=atEnd?{dead:new Set(room.dead),confirmed:room.confirmed}:{dead:new Set(),confirmed:0};
  const canAct=cursor===null && connected && !!room.seat && room.ready && room.confirmed!==3 && !room.undo && !busy;
  const interactive=branch?state.passes<2:(canAct && (state.passes===2||room.seat===state.turn));
  view={state,review,score:state.passes===2?countArea(state.board,review.dead):null,interactive};
  return {list,index,state};
}
function displayScore(){
  const s=view.score;$('count').hidden=!s;
  if(!s)return;
  $('score-title').textContent=view.review.confirmed===3?s.result:'数子预览';
  $('totals').replaceChildren();
  for(const side of [1,2]){
    const row=document.createElement('tr');
    for(const val of [color(side),s.stones[side],s.space[side],s.space[0]/2,side===1?s.black:s.white]){
      const cell=document.createElement('td');cell.textContent=val;row.append(cell);
    }
    $('totals').append(row);
  }
}
function actions(){
  $('actions').replaceChildren();
  if(cursor!==null || !room || offlineRecord)return;
  const {seat,undo,ready,confirmed}=room, state=frames.at(-1);
  const offer=(label,type,disabled=false,primary=false)=>button(label,()=>send(type),disabled||busy||!connected,primary);
  if(!seat && !ready){offer('执白入座','join',false,true);return;}
  if(!seat || !ready || confirmed===3)return;
  if(undo){
    if(undo!==seat)offer('同意悔棋','accept',false,true);
    offer(undo===seat?'撤回请求':'拒绝悔棋','decline');return;
  }
  if(state.passes===2){
    offer(confirmed&seat?'已确认':'确认死活', 'confirm',!!(confirmed&seat),true);
    offer('恢复对弈','resume');return;
  }
  offer('停一手','pass',seat!==state.turn);
  if(room.moves.length && state.last!==-2)offer('申请悔一手','undo');
}
function render(){
  $('lobby').hidden=!!roomId||offlineRecord;$('room').hidden=!$('lobby').hidden;
  $('room-id').textContent=offlineRecord?'本地棋谱':'棋室 '+(roomId||'').slice(0,6).toUpperCase();
  $('invite').hidden=!route||offlineRecord;
  if(!room){board.draw();return;}
  boardView=mainView();
  const {list,index,state}=boardView, head=frames.at(-1), reviewing=cursor!==null;
  let status=!room.ready?'等待白方入座':color(head.turn)+'行棋';
  if(room.undo)status='等待悔棋答复';
  if(head.passes===2)status=room.result||'双方确认死活';
  $('status').textContent=reviewing?(branch?'试下变化':'棋谱复盘'):status;
  const role=room.seat?'你执'+(room.seat===1?'黑':'白'):'观战席';
  $('role').textContent=offlineRecord?'本地打开的棋谱':role+' · '+(!connected?'正在重连':reviewing?status:!room.ready?'可复制房间链接邀请棋友':head.passes===2&&!room.result?'点选整块死棋，双方确认后结算':room.result?'终局棋谱已保存':'棋谱自动保存');
  $('record').hidden=false;$('locate').hidden=state.last<0;
  const move=state.last===-1?'停一手':state.last===-2?'恢复对弈':'落子';
  $('last').textContent=index?(state.last===-2?'恢复对弈':'第 '+ply(list,index)+' 手 · '+color(3-state.turn)+move)+(state.taken?' · 提 '+state.taken+' 子':''):'初始局面';
  $('timeline').hidden=!reviewing;$('review').hidden=reviewing;$('live').hidden=!reviewing||offlineRecord;
  $('step').textContent=(branch?'变化 · ':'')+'第 '+ply(list,index)+' / '+ply(list,list.length-1)+' 手';
  $('seek').min=branch?branch.prefix.length:0;$('seek').max=list.length-1;$('seek').value=index;
  $('prev').disabled=index<=Number($('seek').min);$('next').disabled=index>=list.length-1;
  $('vary').hidden=!!branch||state.passes>=2;$('exit-var').hidden=$('var-note').hidden=!branch;
  actions();displayScore();board.draw();
}
function go(index){
  if(branch)branch.index=index;else cursor=index;
  notice();render();if(view.state.last>=0)board.locate(view.state.last);
}
$('review').onclick=()=>go(frames.length-1);
$('prev').onclick=()=>go(boardView.index-1);$('next').onclick=()=>go(boardView.index+1);
$('seek').oninput=e=>go(Number(e.target.value));
$('live').onclick=()=>{branch=null;cursor=null;notice();render();};
$('locate').onclick=()=>board.locate(view.state.last);
function saveVariation(){
  const i=variations.findIndex(v=>v.prefix.length===branch.prefix.length && samePrefix(v.prefix,branch.prefix));
  const saved={prefix:branch.prefix.slice(),line:branch.line.slice()};
  if(i<0)variations.push(saved);else variations[i]=saved;
  if(route&&!offlineRecord)writeLocal('cube.variations.'+roomId,variations);
}
$('vary').onclick=()=>{
  const prefix=room.moves.slice(0,cursor), saved=variations.find(v=>v.prefix.length===cursor && samePrefix(prefix,v.prefix));
  const line=saved?saved.line.slice():[];branch={prefix,line,index:cursor+line.length};render();
};
$('exit-var').onclick=()=>{branch=null;render();};
const encode=j=>j===-1?'pass':j===-2?'resume':points[j];
const coordIds=new Map(points.map((p,i)=>[p.join(','),i]));
function decode(p){if(p==='pass')return -1;if(p==='resume')return -2;return Array.isArray(p)?coordIds.get(p.join(',')):undefined;}
$('download').onclick=()=>{
  const data={format:'cube-go/1',size:9,initial:'empty',blackKomiStones:3.75,moves:room.moves.map(encode),dead:room.dead.map(encode),confirmed:room.confirmed,result:room.result,variations:variations.filter(v=>samePrefix(v.prefix,room.moves)).map(v=>({after:v.prefix.length,moves:v.line.map(encode)}))};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='六面围棋-'+(roomId?.slice(0,6)||'复盘')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
};
$('open-file').onclick=()=>$('file').click();
$('file').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    if(file.size>1500000)throw Error();
    const data=JSON.parse(await file.text());
    if(data.format!=='cube-go/1'||data.size!==9||data.initial!=='empty'||data.blackKomiStones!==3.75||!Array.isArray(data.moves)||data.moves.length>12000)throw Error();
    const moves=data.moves.map(decode), stack=stages(moves), end=stack.at(-1), dead=data.dead.map(decode);
    if(![0,1,2,3].includes(data.confirmed)||dead.some(j=>!Number.isInteger(j)||!end.board[j])||((dead.length||data.confirmed)&&end.passes!==2))throw Error();
    const result=data.confirmed===3?countArea(end.board,dead).result:null;
    const lines=(data.variations||[]).map(v=>{
      if(!Number.isInteger(v.after)||v.after<0||v.after>moves.length)throw Error();
      const prefix=moves.slice(0,v.after),line=v.moves.map(decode);stages(prefix.concat(line));return {prefix,line};
    });
    offlineRecord=true;room={seat:0,ready:true,undo:0,moves,dead,confirmed:data.confirmed,result};frames=stack;variations=lines;cursor=stack.length-1;notice();render();
  }catch{notice('无法读取这份棋谱，请选择六面棋室导出的 JSON 文件。');}
  e.target.value='';
};
if(route){
  variations=readLocal('cube.variations.'+roomId,[]);sync();
  setInterval(()=>{if(!document.hidden && !busy && (!room?.result || !connected))sync();},1600);
  window.addEventListener('online',()=>sync(true));document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync(true);});
}else if(roomId){notice('房间地址无效。');}
recent();render();
