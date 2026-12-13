import {cubeBoard} from './practice-boards.mjs';
import {makeModel} from './torus-model.mjs';
import {makeMap} from './torus-map.mjs';
import {newRecord,replay,readFight,adjudicate,validateSetup} from './training-referee.mjs';
import {problems} from './training-problems.mjs';
import {setupStoneSound} from './stone-sound.mjs';

const $=id=>document.getElementById(id), canvas=$('board'), dead=new Set();
const stoneSound=setupStoneSound($('sound'));
let graph,model,map,bank,puzzle,record,history,cursor,hover=-1,view='solid',frame=0,score=null;
let message='',drag=null,manual=false,recordName='';
let reviewing=false,original=null;
const current=()=>history[cursor];
const setupMode=()=>['0','1','2'].includes($('tool').value);
const key=size=>'topogo.training.v1.'+size;
const names={alive:'已证活',dead:'已证死，在对方已活棋块围住的空内',captured:'可强制提走',ko:'涉及劫争',seki:'双活',unknown:'预算内未定'};
const advice={unsettled:'有未定棋块或尚可争夺的空点。请恢复行棋，把争议下清。',ko:'单劫尚未解决。请恢复行棋。'};

function paint(){
  frame=0;
  if(view==='flat')map.draw(current(),dead,score,hover,false);
  else model.draw(current(),dead,hover,false,score);
  const j=hover>=0?hover:current().last;
  $('point').textContent=j>=0?'交点 '+j+' · '+graph.coordinate(j)+' · '+(['空','黑','白'][current().board[j]]):view==='flat'?'棱与角在相邻面共用':'拖动旋转 · 点击交点';
}
function repaint(){if(!frame)frame=requestAnimationFrame(paint);}
function save(){
  // Opening a game from the playing room must not overwrite a training draft.
  try{
    const storage=reviewing?sessionStorage:localStorage;
    storage.setItem(key(record.size),JSON.stringify({record,cursor,view,manual,recordName,original,puzzle:puzzle?.id,line:$('line').value}));
  }
  catch{message='浏览器无法保存，导出棋谱可保留这次变化。';}
}
function describeGame(game){
  if(!game)return '';
  const details=['原局'];
  if(game.computerColor==='white'||game.computerColor==='black'){
    const version=game.computerModel?.version;
    const opponent=typeof version==='string'?version:'电脑';
    details.push(opponent+(game.computerColor==='white'?' 执白':' 执黑'));
  }
  if(game.endReason==='manual')details.push('手动结束');
  else if(game.confirmed===3&&typeof game.result==='string'){
    details.push(game.result);
    if(game.scoreSource==='manual')details.push('人工确认');
    if(game.scoreSource==='referee')details.push('裁判核实');
  }else details.push('未定胜负');
  if(game.dead.length)details.push('标死 '+game.dead.length+' 子');
  return details.join(' · ');
}
function render(){
  const s=current(),end=s.passes===2;
  $('scene').classList.toggle('flat',view==='flat');
  for(const mode of ['flat','solid'])$(mode).setAttribute('aria-pressed',String(view===mode));
  for(const btn of document.querySelectorAll('[data-size]'))btn.setAttribute('aria-pressed',String(+btn.dataset.size===record.size));
  $('summary').textContent='每面 '+record.size+' × '+record.size+' · 全盘 '+graph.points.length+' 个交点 · 黑贴 3.75 子';
  $('position-title').textContent=original?'试下变化':puzzle?.title||recordName||'自由摆棋';
  $('record-info').textContent=describeGame(record.originalGame);
  $('record-info').hidden=!record.originalGame;
  $('return-record').hidden=!original&&!reviewing;
  $('return-record').lastChild.textContent=original?'回到原谱':'返回训练';
  $('note').textContent=puzzle?.note||(recordName?'拖动进度条逐手复盘。试下后可回到原谱。':'点击交点试下，或选择摆子工具设置起始局面。');
  if(original)$('note').textContent='正在试下。点击「回到原谱」可返回第 '+original.cursor+' 手。';
  $('problem').value=puzzle?.id??'';
  $('reference').disabled=!puzzle;
  $('line-row').hidden=!puzzle?.alternative;
  if(puzzle?.lineNames)puzzle.lineNames.forEach((name,i)=>{$('line').options[i].textContent=name;});
  $('scrub').max=history.length-1;$('scrub').value=cursor;
  $('prev').disabled=cursor===0;$('next').disabled=cursor===history.length-1;
  $('scrub').disabled=history.length===1;
  $('step').textContent='第 '+cursor+' / '+(history.length-1)+' 手 · '+(end?'双方已停':s.turn===1?'黑方行棋':'白方行棋')+(s.taken?' · 提 '+s.taken+' 子':'');
  $('pass').hidden=end;$('pass').disabled=setupMode();$('resume').hidden=!end;
  $('side').value=String(record.turn);$('turn-row').hidden=!setupMode();
  $('count').hidden=!end;
  score=null;dead.clear();
  if(end){
    const result=adjudicate(graph,history.slice(0,cursor+1));
    if(result.labels){
      for(const p of result.dead??[])dead.add(p);
      score=graph.rules.countArea(s.board,dead);
      const prisoners=dead.size?'叉号标出 '+dead.size+' 颗已证死子，已从数子中移除。':'';
      $('count-text').textContent=(result.status==='seki'?'双活。':'')+score.result+'。'+prisoners+'面积差（黑减白，含贴点）'+result.labels.marginPoints+' 点。空点小方块表示黑空或白空，公空 '+score.space[0]+' 点。';
    }else $('count-text').textContent=advice[result.status]+' 本局暂不生成终局标签。';
    if(record.originalGame)$('count-text').textContent='训练裁判复核 · '+$('count-text').textContent;
  }
  $('notice').textContent=message;
  repaint();
}
function useReplay(parsed,position){
  const raw=parsed.record;
  record={...newRecord(raw.size),setup:raw.setup.map(p=>p.slice()),turn:raw.turn,moves:raw.moves.slice()};
  if(raw.originalGame)record.originalGame=raw.originalGame;
  history=parsed.history;cursor=Math.min(history.length-1,Math.max(0,Number.isInteger(position)?position:0));hover=-1;
}
function install(raw,position=0){
  useReplay(replay(raw,{draft:true}),position);
}
function configureBoard(size){
  graph=cubeBoard(size);model=makeModel(canvas,graph);map=makeMap(canvas,false,graph);bank=problems(graph);
  $('problem').replaceChildren(new Option('自由摆棋',''),...bank.map(p=>new Option(p.title,p.id)));
  original=null;puzzle=null;manual=false;recordName='';view='solid';message='';$('tool').value='play';$('line').value='main';
}
function updateAddress(){
  window.history.replaceState(null,'','#'+(reviewing?'review-':'')+record.size);
}
function boardSize(size,review=false){
  configureBoard(size);
  reviewing=review;
  try{
    const storage=reviewing?sessionStorage:localStorage;
    const data=JSON.parse(storage.getItem(key(size)));
    if(data?.record?.size===size){
      if(data.original?.record?.size===size){
        replay(data.original.record);
        original=data.original;
      }
      install(data.record,data.cursor);puzzle=bank.find(p=>p.id===data.puzzle)??null;manual=Boolean(data.manual);
      recordName=typeof data.recordName==='string'?data.recordName:'';
      view=data.view==='flat'?'flat':'solid';$('line').value=data.line==='alt'?'alt':'main';
    }else install(newRecord(size));
  }catch{
    original=null;install(newRecord(size));
    message='本机棋谱无法读取，已打开空盘。';
  }
  render();
}
function replaceOK(){return !manual||confirm('替换当前训练局面？可先取消并导出棋谱。');}
function loadProblem(id){
  if(!replaceOK()){render();return;}
  puzzle=bank.find(p=>p.id===id)??null;
  install(puzzle?.record??newRecord(graph.faceSize));
  original=null;manual=false;recordName='';message='';$('tool').value='play';$('line').value='main';
  if(puzzle)view='flat';
  save();render();
}
function jump(i){
  cursor=i;hover=-1;message='';$('tool').value='play';save();render();
}
function beginVariation(){
  if(!recordName||original)return;
  original={record,cursor,name:recordName,manual};
  record={...record,moves:record.moves.slice()};
  delete record.originalGame;
}
function changeSetup(raw){
  beginVariation();
  install(raw);puzzle=null;recordName='';manual=true;message='';save();render();
}
function move(point){
  if(setupMode()&&point>=0){
    const s=current();
    if(record.moves.length&&(!recordName||original)&&!confirm('以当前画面为新起点摆棋？这会清除本条着手记录。'))return;
    const board=s.board.slice();board[point]=Number($('tool').value);
    const raw=newRecord(record.size);raw.setup=Array.from(board.entries()).filter(([,v])=>v);
    raw.turn=record.moves.length?s.turn:record.turn;
    changeSetup(raw);if(board[point])stoneSound(board[point]);return;
  }
  if($('tool').value==='read'&&point>=0){
    try{validateSetup(graph,history[0]);}catch(e){message=e.message;render();return;}
    if(!current().board[point]){message='请选择一颗已有棋子。';render();return;}
    const stack=history.slice(0,cursor+1);
    const r=readFight(graph,stack,point,{depth:7,nodes:800});
    message='交点 '+point+' 的棋块：'+names[r.status]+(r.line.length?'。参考着点 '+r.line.map(i=>i<0?'停':i).join(' → '):'')+'。';
    render();return;
  }
  if(point!==-2&&current().passes!==2&&cursor===0){
    try{validateSetup(graph,history[0]);}catch(e){message=e.message;render();return;}
  }
  const stack=history.slice(0,cursor+1), next=graph.rules.advance(stack,point);
  if(typeof next==='string'){message=next;render();return;}
  if(cursor<record.moves.length&&record.moves[cursor]===point){jump(cursor+1);return;}
  if(recordName&&!original)beginVariation();
  else if(cursor<record.moves.length&&manual&&!confirm('从这一手另走，会替换后续变化。继续？'))return;
  record.moves.splice(cursor,record.moves.length-cursor,point);
  if(point>=0)stoneSound(next.board[point]);
  history=[...stack,next];manual=true;jump(cursor+1);
}
for(const btn of document.querySelectorAll('[data-size]'))btn.onclick=()=>{
  const size=Number(btn.dataset.size);if(size===record.size)return;
  save();boardSize(size);updateAddress();
};
$('return-record').onclick=()=>{
  if(original){
    install(original.record,original.cursor);
    recordName=original.name;manual=original.manual;original=null;
    $('tool').value='play';message='';save();render();
  }else if(reviewing&&replaceOK()){
    boardSize(record.size);updateAddress();
  }
};
for(const mode of ['flat','solid'])$(mode).onclick=()=>{view=mode;hover=-1;save();render();};
$('reset').onclick=()=>{model.reset();hover=-1;repaint();};
canvas.addEventListener('wheel',event=>{
  if(view!=='solid')return;
  event.preventDefault();
  model.camera.zoom=Math.min(2.5,Math.max(.7,model.camera.zoom*Math.exp(-Math.sign(event.deltaY)*.085)));
  hover=-1;repaint();
},{passive:false});
$('blank').onclick=()=>loadProblem('');
$('problem').onchange=()=>loadProblem($('problem').value);
function reference(){
  if(!puzzle||!replaceOK()){render();return;}
  const line=$('line').value==='alt'&&puzzle.alternative?puzzle.alternative:puzzle.line;
  install({...puzzle.record,moves:line});manual=false;$('tool').value='play';
  message='已载入 '+line.length+' 手参考变化。点击「下一手」查看。';save();render();
}
$('reference').onclick=reference;$('line').onchange=reference;
$('prev').onclick=()=>jump(cursor-1);$('next').onclick=()=>jump(cursor+1);
$('scrub').oninput=()=>jump(Number($('scrub').value));
$('tool').onchange=()=>{message='';render();};
$('side').onchange=()=>{
  if(record.moves.length&&!confirm('将当前局面设为新起点并指定先后手？')){render();return;}
  const raw=newRecord(record.size);raw.turn=Number($('side').value);raw.setup=Array.from(current().board.entries()).filter(([,v])=>v);
  changeSetup(raw);
};
$('pass').onclick=()=>move(-1);$('resume').onclick=()=>move(-2);
$('import').onclick=()=>$('file').click();
function openRecord(parsed,name,fromLink=false){
  useReplay(parsed,fromLink?parsed.record.moves.length:0);
  original=null;puzzle=null;recordName=name;manual=!fromLink;
  $('tool').value='play';view='flat';
  message=fromLink?'':'已导入 '+record.moves.length+' 手，终局标签将按实际着手重新计算。';
  save();updateAddress();
}
$('file').onchange=async()=>{
  const file=$('file').files[0];$('file').value='';if(!file)return;
  try{
    if(file.size>2*1024*1024)throw Error('棋谱超过 2 MB。');
    const parsed=replay(JSON.parse(await file.text()));
    const size=parsed.record.size;
    if(size===record.size&&!replaceOK())return;
    if(size!==record.size){
      const previousSize=record.size, wasReviewing=reviewing;
      save();boardSize(size);
      if(!replaceOK()){boardSize(previousSize,wasReviewing);return;}
    }
    openRecord(parsed,file.name.replace(/\.json$/i,'')||'导入棋谱');
  }catch(e){message='导入失败。'+e.message;}
  render();
};
$('export').onclick=()=>{
  try{validateSetup(graph,history[0]);}catch(e){message=e.message;render();return;}
  const end=adjudicate(graph,history);
  const s=current(),frame={ply:cursor,turn:s.turn,passes:s.passes,last:s.last,taken:s.taken,board:[...s.board]};
  const url=URL.createObjectURL(new Blob([JSON.stringify({...record,frame,end})],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='六面训练-'+record.size+'路.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),500);
};
function pick(e){
  const rect=canvas.getBoundingClientRect();
  return (view==='flat'?map:model).pick(e.clientX-rect.left,e.clientY-rect.top);
}
canvas.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false};
};
canvas.onpointermove=e=>{
  if(!drag){hover=pick(e);repaint();return;}
  if(e.pointerId!==drag.id)return;
  if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)>5)drag.moved=true;
  if(drag.moved&&view==='solid'){model.rotate(e.clientX-drag.x,e.clientY-drag.y);hover=-1;repaint();}
  drag.x=e.clientX;drag.y=e.clientY;
};
canvas.onpointerup=e=>{
  if(!drag||drag.id!==e.pointerId)return;
  const click=!drag.moved;drag=null;
  if(click){const p=pick(e);if(p>=0){hover=p;move(p);}}
};
canvas.onpointercancel=canvas.onlostpointercapture=()=>{drag=null;};
canvas.onpointerleave=()=>{hover=-1;repaint();};
canvas.onkeydown=e=>{
  const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if(dir){e.preventDefault();view='flat';render();paint();hover=map.move(Math.max(0,hover),...dir);repaint();}
  else if((e.key==='Enter'||e.key===' ')&&hover>=0){e.preventDefault();move(hover);}
};
function openBoard(){
  const hash=location.hash.slice(1);
  if(hash.startsWith('review=')){
    try{
      const parsed=replay(JSON.parse(decodeURIComponent(hash.slice(7))));
      reviewing=true;
      configureBoard(parsed.record.size);
      openRecord(parsed,'实战复盘',true);
    }catch(error){
      boardSize(5);updateAddress();
      message='复盘失败。'+error.message;
    }
    render();return;
  }
  const review=hash.startsWith('review-');
  const size=Number(review?hash.slice(7):hash);
  boardSize([5,7,9].includes(size)?size:5,review);
}
openBoard();
window.addEventListener('hashchange',openBoard);
new ResizeObserver(repaint).observe(canvas);
