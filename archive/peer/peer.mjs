import {points,fresh,countArea} from '../cube-room/rules.mjs';
import {createBoard} from '../cube-room/board.mjs';
import {newRoom,replay,applyAction} from '../cube-room/room.mjs';

const $=id=>document.getElementById(id);
const bytes=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
const validId=id=>typeof id==='string' && /^[a-f0-9]{24}$/.test(id);
const nameOf=side=>side===1?'黑方':'白方';
const keyPrefix='cube.go.peer.v1.';
const seatKey=side=>side===1?'black':'white';
let doc=null,game=null,frames=[fresh('example')],cursor=null,link=null;
let phase='offline',pending=false,timer=0,message='',selectedId=null;
let view={state:frames[0],review:{dead:new Set(),confirmed:0},score:null,interactive:false};
const board=createBoard(document.querySelector('.stage'),()=>view,j=>{
  if(view.interactive)act(view.state.passes===2?'mark':'play',j);
});

function blank(){
  const s=newRoom('black');s.white='white';return s;
}
function validate(s){
  if(!s || !Number.isSafeInteger(s.revision)||s.revision<0||!Array.isArray(s.moves)||s.moves.length>s.revision
    ||s.moves.some(j=>!Number.isInteger(j)||j< -2||j>=points.length))throw Error('棋谱数据无效。');
  const stack=replay(s.moves),last=stack.at(-1);
  if(!Array.isArray(s.dead)||s.dead.length>points.length||s.dead.some(j=>!Number.isInteger(j)||!last.board[j])
    ||![0,1,2,3].includes(s.confirmed)||![0,1,2].includes(s.undo)
    ||((s.dead.length||s.confirmed)&&last.passes!==2))throw Error('终局数据无效。');
  const result=s.confirmed===3?countArea(last.board,s.dead).result:null;
  if(s.result!==result)throw Error('终局结果与盘面不符。');
  return stack;
}
function wire(s){
  const {revision,moves,dead,confirmed,undo,result}=s;
  return {revision,moves,dead,confirmed,undo,result};
}
function readSaved(id){
  try{return JSON.parse(localStorage.getItem(keyPrefix+id));}catch{return null;}
}
function save(){
  const previous=readSaved(doc.id);
  if(previous && (previous.state.revision>game.revision ||
    (previous.state.revision===game.revision && JSON.stringify(previous.state)!==JSON.stringify(wire(game)))))throw Error('此局在另一个页面有较新的记录，请回到首页重新打开。');
  doc={id:doc.id,side:doc.side,state:wire(game),time:Date.now()};
  try{localStorage.setItem(keyPrefix+doc.id,JSON.stringify(doc));$('storage-error').hidden=true;}
  catch{$('storage-error').hidden=false;}
}
function loadDoc(entry){
  if(!validId(entry?.id)||![1,2].includes(entry.side))throw Error('这份本地棋谱无法读取。');
  frames=validate(entry.state);game={...blank(),...wire(entry.state)};
  doc=entry;cursor=null;selectedId=entry.id;
}
function savedList(){
  const box=$('saved');box.replaceChildren();
  try{
    const records=Object.keys(localStorage).filter(s=>s.startsWith(keyPrefix)).map(k=>readSaved(k.slice(keyPrefix.length))).filter(Boolean);
    for(const entry of records.sort((a,b)=>b.time-a.time)){
      const button=document.createElement('button');
      button.textContent=nameOf(entry.side)+' · '+entry.id.slice(0,6).toUpperCase()+' · '+(entry.state.result||entry.state.moves.filter(j=>j!==-2).length+' 手');
      button.onclick=()=>{try{loadDoc(entry);message='';render();}catch(e){say(e.message);}};box.append(button);
    }
    if(!records.length)box.textContent='完成连接后，棋局会保存在此设备。';
  }catch{box.textContent='此浏览器无法读取本机棋谱。';}
}
function say(s){message=s;$('notice').textContent=s;}
function resetTimer(callback,ms){clearTimeout(timer);timer=setTimeout(callback,ms);}
function closeLink(note=''){
  const old=link;link=null;clearTimeout(timer);pending=false;phase='offline';
  if(old){old.pc.close();}
  $('out').value=$('incoming').value='';message=note;render();
}
function home(){
  if(link?.dc?.readyState==='open'&&!game?.result && !confirm('离开会断开本次连接。双方可从本机棋谱重新连接续下。'))return;
  doc=null;game=null;frames=[fresh('example')];selectedId=null;cursor=null;closeLink();savedList();
}
function disableOnError(error){closeLink(error.message||'连接出错，请重新交换邀请和应答。');}
function showTip(s){$('tip').textContent=s;}
const actionTypes=new Set(['play','pass','mark','confirm','resume','undo','accept','decline']);
function commit(side,action){
  if(!action || !actionTypes.has(action.type))throw Error('未知的棋局操作。');
  const candidate=structuredCopy(game);
  applyAction(candidate,seatKey(side),action);
  candidate.revision++;
  const previous=game;game=candidate;
  try{save();}catch(e){game=previous;throw e;}
  frames=replay(game.moves);if(cursor!==null)cursor=Math.min(cursor,frames.length-1);
}
function structuredCopy(s){return {...s,moves:s.moves.slice(),dead:s.dead.slice()};}
function transmit(l,packet){
  if(l!==link||l.dc?.readyState!=='open')throw Error('数据通道已断开，请重新连接。');
  l.dc.send(JSON.stringify(packet));
}
function awaitReceipt(){
  pending=true;resetTimer(()=>closeLink('未收到对方回执。请重新连接此局，以黑方保存的局面核对双方棋谱。'),25000);
}
function sendPosition(l){
  // Chunk long records so that every data-channel message stays small on mobile.
  const state=wire(game), moves=state.moves;
  transmit(l,{op:'begin',id:doc.id,state:{...state,moves:[]},count:moves.length});
  for(let i=0;i<moves.length;i+=1000)transmit(l,{op:'moves',moves:moves.slice(i,i+1000)});
  transmit(l,{op:'end'});awaitReceipt();
}
function sendAction(l,side,action){
  commit(side,action);transmit(l,{op:'commit',action,side});awaitReceipt();
}
function act(type,point){
  if(phase!=='live'||pending||cursor!==null||!link)return;
  const a={revision:game.revision,type,...(point===undefined?{}:{point})};
  try{
    message='';
    if(doc.side===1)sendAction(link,1,a);
    else{transmit(link,{op:'request',action:a});awaitReceipt();}
  }catch(e){say(e.message);}
  render();
}
function receive(l,m){
  if(l.host){
    if(m.op==='ack' && m.revision===game.revision){
      clearTimeout(timer);pending=false;phase='live';render();return;
    }
    if(m.op!=='request')return;
    try{
      if(phase!=='live'||pending)throw Error('双方正在核对局面，请稍后再试。');
      sendAction(l,2,m.action);
    }catch(e){transmit(l,{op:'reject',reason:e.message});}
  }else{
    if(phase==='sync'){
      if(m.op==='begin'&&m.id===doc.id&&Number.isSafeInteger(m.count)&&m.count>=0&&m.count<=100000){
        l.snapshot={...m.state,moves:[]};l.expected=m.count;return;
      }
      if(m.op==='moves'&&l.snapshot&&Array.isArray(m.moves)&&m.moves.length<=1000
        &&l.snapshot.moves.length+m.moves.length<=l.expected){l.snapshot.moves.push(...m.moves);return;}
      if(m.op!=='end'||!l.snapshot||l.snapshot.moves.length!==l.expected)throw Error('初始棋谱未能完整同步。');
      const next=l.snapshot;l.snapshot=null;
      const stack=validate(next);
      if(next.revision<game.revision || (next.revision===game.revision && JSON.stringify(wire(next))!==JSON.stringify(wire(game))))throw Error('双方本机棋谱有冲突，已保留原记录。');
      game={...blank(),...wire(next)};frames=stack;save();phase='live';
    }else if(m.op==='commit' && phase==='live' && [1,2].includes(m.side)){
      commit(m.side,m.action);
    }else if(m.op==='reject'){
      clearTimeout(timer);pending=false;say(String(m.reason).slice(0,160));render();return;
    }else return;
    clearTimeout(timer);pending=false;transmit(l,{op:'ack',revision:game.revision});
  }
  render();
}
function watch(l,dc){
  if(l.dc||dc.label!=='cube-go-1'){dc.close();return;}
  l.dc=dc;
  dc.onopen=()=>{
    if(l!==link)return;
    phase='sync';message='';showTip('已建立直连，正在同步棋谱…');
    try{
      if(l.host){save();sendPosition(l);}else resetTimer(()=>closeLink('等待黑方棋谱超时，请重连。'),25000);
      render();
    }catch(e){disableOnError(e);}
  };
  dc.onmessage=e=>{
    if(l!==link)return;
    try{if(typeof e.data!=='string'||e.data.length>32768)throw Error('收到的数据超出限制。');receive(l,JSON.parse(e.data));}
    catch(err){disableOnError(err);}
  };
  dc.onclose=()=>{if(l===link)closeLink('对方已断开。棋谱可在本机复盘，双方重新交换连接信息即可续下。');};
  dc.onerror=()=>{if(l===link)closeLink('直连中断，请重新连接。');};
}

function signalCode(l,desc){
  return ['CUBE1',desc.type==='offer'?'O':'A',doc.id,l.nonce,btoa(desc.sdp)].join('.');
}
function decodeCode(expected){
  const text=$('incoming').value.replace(/\s+/g,'');
  const parts=text.split('.');
  if(text.length>100000||parts.length!==5||parts[0]!=='CUBE1'||parts[1]!==expected||!validId(parts[2])||!validId(parts[3]))
    throw Error('请粘贴直连棋室生成的完整'+(expected==='O'?'邀请':'应答')+'。');
  let sdp;try{sdp=atob(parts[4]);}catch{throw Error('连接信息不完整，请重新复制。');}
  if(!/^m=application /m.test(sdp)||/^m=(audio|video) /m.test(sdp))throw Error('这段信息不是棋室数据通道。');
  return {id:parts[2],nonce:parts[3],desc:{type:expected==='O'?'offer':'answer',sdp}};
}
async function publish(l,desc){
  await l.pc.setLocalDescription(desc);
  if(l.pc.iceGatheringState!=='complete')await new Promise(resolve=>{
    const finish=()=>{clearTimeout(t);l.pc.removeEventListener('icegatheringstatechange',check);resolve();};
    const check=()=>{if(l.pc.iceGatheringState==='complete')finish();};
    const t=setTimeout(finish,10000);l.pc.addEventListener('icegatheringstatechange',check);check();
  });
  if(link!==l)return;
  if(!/^a=candidate:/m.test(l.pc.localDescription.sdp))throw Error('未收集到连接地址。可以重新邀请，或由双方勾选 STUN 后再试。');
  $('out').value=signalCode(l,l.pc.localDescription);
  $('out-label').textContent=l.host?'复制邀请，通过微信发给朋友':'复制应答，通过微信发回给执黑方';
  $('copy').textContent='复制整段';$('outbox').hidden=false;
  $('inbox').hidden=!l.host;
  showTip(l.host?'保留此页，等待朋友发回应答。':'请将应答发回，双方随后回到棋室页面。');
}
async function start(host){
  if(link)return;
  if(!window.RTCPeerConnection){say('此浏览器无法建立 WebRTC 连接。请在系统浏览器打开文件，或改用电脑版。');return;}
  let l;
  try{
    const pc=new RTCPeerConnection({iceServers:$('stun').checked?[{urls:'stun:stun.cloudflare.com:3478'}]:[]});
    l={pc,host,nonce:host?bytes():null};link=l;phase='signal';cursor=null;message='';
    $('outbox').hidden=true;$('inbox').hidden=host;$('incoming').value='';
    $('in-label').textContent=host?'粘贴朋友发回的应答':'粘贴执黑方发来的邀请';
    $('accept-code').textContent=host?'连接朋友':'生成应答';
    pc.oniceconnectionstatechange=()=>{
      if(l!==link)return;
      if(pc.iceConnectionState==='failed'){closeLink('此次未能直连。请交换新的邀请和应答，或双方启用 STUN 后重试。');return;}
      render();
    };
    pc.ondatachannel=e=>{if(l===link && !host)watch(l,e.channel);else e.channel.close();};
    if(host && !doc)loadDoc({id:bytes(),side:1,state:wire(blank())});
    showTip(host?'正在生成邀请…':'等待粘贴邀请。');render();
    if(host){watch(l,pc.createDataChannel('cube-go-1'));await publish(l,await pc.createOffer());}
  }catch(e){if(l===link)disableOnError(e);else if(!l)say(e.message);}
}
$('host').onclick=()=>start(true);$('guest').onclick=()=>start(false);
$('accept-code').onclick=async()=>{
  const l=link;if(!l)return;
  $('accept-code').disabled=true;
  try{
    const packet=decodeCode(l.host?'A':'O');
    if((selectedId && selectedId!==packet.id)||(l.host && packet.nonce!==l.nonce))throw Error('连接信息属于另一局或上一次邀请，请核对后重新粘贴。');
    if(!l.host){
      const prior=readSaved(packet.id);
      if(prior?.side===1)throw Error('此浏览器已保存本局的黑方座位，请用另一台设备加入。');
      l.nonce=packet.nonce;
      loadDoc(prior||{id:packet.id,side:2,state:wire(blank())});
    }
    await l.pc.setRemoteDescription(packet.desc);
    if(l!==link)return;
    message='';$('inbox').hidden=true;
    if(!l.host)await publish(l,await l.pc.createAnswer());
    if(l===link && phase==='signal'){
      if(l.host)showTip('正在连接朋友…');
      resetTimer(()=>{if(l===link && phase==='signal')showTip('尚未连通。请确认黑方已粘贴应答，并让双方回到页面。仍未连接可取消后重新邀请。');},45000);
    }
    render();
  }catch(e){
    if(l===link){if(l.pc.remoteDescription)disableOnError(e);else say(e.message);}
  }finally{$('accept-code').disabled=false;}
};
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('out').value);$('copy').textContent='已复制';}
  catch{$('out').focus();$('out').select();$('copy').textContent='已选中，请复制';}
};
$('cancel').onclick=()=>closeLink('可以重新生成连接信息。');
$('home').onclick=home;
function render(){
  const waiting=phase==='signal'||phase==='sync';
  const live=phase==='live' && link?.pc.iceConnectionState!=='disconnected';
  const reviewing=cursor!==null;
  const head=frames.at(-1),index=cursor??frames.length-1,state=frames[index];
  const scoreMode=state.passes===2;
  const atHead=!!game && index===frames.length-1;
  const review={dead:new Set(atHead?game.dead:[]),confirmed:atHead?game.confirmed:0};
  const score=scoreMode?countArea(state.board,review.dead):null;
  const playable=!!doc && !reviewing && live && !pending && !game.result && !game.undo;
  view={state,review,score,interactive:!!playable&&(scoreMode||state.turn===doc.side)};
  $('title').textContent=reviewing?'棋谱复盘':!doc?'邀友对弈':game.result|| (head.passes===2?'确认死活':nameOf(head.turn)+'行棋');
  $('sub').textContent=doc?'棋室 '+doc.id.slice(0,6).toUpperCase()+' · 你执'+(doc.side===1?'黑':'白'):'双方各自打开此文件，通过微信交换邀请和应答。';
  $('setup').hidden=waiting || live || phase==='live' || !!game?.result;
  $('host').hidden=doc?.side===2;$('guest').hidden=doc?.side===1;
  $('host').textContent=doc?'重新邀请白方':'执黑邀请';
  $('guest').textContent=doc?'粘贴黑方的新邀请':'执白加入';
  $('signal').hidden=!waiting;$('history').hidden=!!doc||waiting;$('game').hidden=!game||waiting;
  $('notice').textContent=message;$('home').hidden=!doc||waiting;
  $('locate').hidden=state.last<0 || !doc || waiting;
  if(game){
    $('sync').textContent=pending?'正在核对本手…':live?'已直连 · 棋谱保存在双方设备':phase==='live'?'网络暂时中断，正在等待恢复':'未连接 · 可复盘或导出棋谱';
    $('actions').replaceChildren();
    const add=(label,type,disabled=false)=>{
      const b=document.createElement('button');b.textContent=label;b.disabled=!live||pending||disabled;
      b.onclick=()=>act(type);$('actions').append(b);
    };
    if(!reviewing && !game.result && live){
      if(game.undo){
        if(game.undo!==doc.side)add('同意悔棋','accept');
        add(game.undo===doc.side?'撤回悔棋请求':'拒绝悔棋','decline');
      }else if(head.passes===2){
        add(game.confirmed&doc.side?'已确认':'确认死活','confirm',!!(game.confirmed&doc.side));add('恢复对弈','resume');
      }else{
        add('停一手','pass',doc.side!==head.turn);
        if(game.moves.length && head.last!==-2)add('申请悔一手','undo');
      }
    }
    $('step').textContent=index===0?'初始局面':state.last===-2?'恢复对弈':'第 '+game.moves.slice(0,index).filter(j=>j!==-2).length+' 手 · '+nameOf(3-state.turn)+(state.last===-1?'停一手':'落子')+(state.taken?' · 提 '+state.taken+' 子':'');
    $('seek').hidden=$('back').hidden=!reviewing;$('review').hidden=reviewing;
    $('seek').max=frames.length-1;$('seek').value=index;
    $('count').hidden=!score;
    if(score){
      $('score-title').textContent=review.confirmed===3?score.result:'数子预览';$('totals').replaceChildren();
      for(const side of [1,2]){
        const row=document.createElement('tr');
        for(const v of [nameOf(side),score.stones[side],score.space[side],score.space[0]/2,side===1?score.black:score.white]){
          const c=document.createElement('td');c.textContent=v;row.append(c);
        }
        $('totals').append(row);
      }
    }
  }
  board.draw();
}
$('review').onclick=()=>{cursor=frames.length-1;render();};
$('back').onclick=()=>{cursor=null;render();};
$('seek').oninput=()=>{cursor=Number($('seek').value);render();board.locate(view.state.last);};
$('locate').onclick=()=>board.locate(view.state.last);
$('export').onclick=()=>{
  const encode=j=>j===-1?'pass':j===-2?'resume':points[j];
  const data={format:'cube-go/1',size:9,initial:'empty',blackKomiStones:3.75,moves:game.moves.map(encode),
    dead:game.dead.map(encode),confirmed:game.confirmed,result:game.result,variations:[]};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='六面围棋-'+doc.id.slice(0,6)+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
};
window.addEventListener('storage',e=>{
  if(doc && e.key===keyPrefix+doc.id && e.newValue){
    const newer=readSaved(doc.id);
    if(newer?.state?.revision>game.revision){closeLink();loadDoc(newer);message='已载入本机另一页面保存的最新棋谱。';render();}
  }else if(!doc)savedList();
});
savedList();render();
