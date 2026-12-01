import {cubeBoard} from './practice-boards.mjs';
import {makeModel} from './torus-model.mjs';
import {makeMap} from './torus-map.mjs';
import {newRecord,replay,readFight,adjudicate,validateSetup} from './training-referee.mjs';
import {problems} from './training-problems.mjs';

const $=id=>document.getElementById(id), canvas=$('board'), dead=new Set();
let graph,model,map,bank,puzzle,record,history,cursor,hover=-1,view='solid',frame=0,score=null;
let message='',drag=null,manual=false,recordName='';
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
  try{localStorage.setItem(key(record.size),JSON.stringify({record,cursor,view,manual,recordName,puzzle:puzzle?.id,line:$('line').value}));}
  catch{message='浏览器无法保存，导出棋谱可保留这次变化。';}
}
function render(){
  const s=current(),end=s.passes===2;
  $('scene').classList.toggle('flat',view==='flat');
  for(const mode of ['flat','solid'])$(mode).setAttribute('aria-pressed',String(view===mode));
  for(const btn of document.querySelectorAll('[data-size]'))btn.setAttribute('aria-pressed',String(+btn.dataset.size===record.size));
  $('summary').textContent='每面 '+record.size+' × '+record.size+' · 全盘 '+graph.points.length+' 个交点 · 黑贴 3.75 子';
  $('position-title').textContent=puzzle?.title||recordName||'自由摆棋';
  $('note').textContent=puzzle?.note||(recordName?'拖动棋盘下方的进度条复盘，也可从当前手数继续试下。':'点击交点试下，或选择摆子工具设置起始局面。');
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
  }
  $('notice').textContent=message;
  repaint();
}
function install(raw,position=0){
  const parsed=replay(raw,{draft:true});
  record={...newRecord(raw.size),setup:raw.setup.map(p=>p.slice()),turn:raw.turn,moves:raw.moves.slice()};
  history=parsed.history;cursor=Math.min(history.length-1,Math.max(0,Number.isInteger(position)?position:0));hover=-1;
}
function boardSize(size){
  graph=cubeBoard(size);model=makeModel(canvas,graph);map=makeMap(canvas,false,graph);bank=problems(graph);
  $('problem').replaceChildren(new Option('自由摆棋',''),...bank.map(p=>new Option(p.title,p.id)));
  puzzle=null;manual=false;recordName='';view='solid';message='';$('tool').value='play';$('line').value='main';
  install(newRecord(size));
  try{
    const data=JSON.parse(localStorage.getItem(key(size)));
    if(data?.record?.size===size){
      install(data.record,data.cursor);puzzle=bank.find(p=>p.id===data.puzzle)??null;manual=Boolean(data.manual);
      recordName=typeof data.recordName==='string'?data.recordName:'';
      view=data.view==='flat'?'flat':'solid';$('line').value=data.line==='alt'?'alt':'main';
    }
  }catch{message='本机棋谱无法读取，已打开空盘。';}
  render();
}
function replaceOK(){return !manual||confirm('替换当前训练局面？可先取消并导出棋谱。');}
function loadProblem(id){
  if(!replaceOK()){render();return;}
  puzzle=bank.find(p=>p.id===id)??null;
  install(puzzle?.record??newRecord(graph.faceSize));
  manual=false;recordName='';message='';$('tool').value='play';$('line').value='main';
  if(puzzle)view='flat';
  save();render();
}
function jump(i){
  cursor=i;hover=-1;message='';$('tool').value='play';save();render();
}
function move(point){
  if(setupMode()&&point>=0){
    const s=current();
    if(record.moves.length&&!confirm('以当前画面为新起点摆棋？这会清除本条着手记录。'))return;
    const board=s.board.slice();board[point]=Number($('tool').value);
    const raw=newRecord(record.size);raw.setup=Array.from(board.entries()).filter(([,v])=>v);
    raw.turn=record.moves.length?s.turn:record.turn;
    install(raw);puzzle=null;recordName='';manual=true;message='';save();render();return;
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
  if(cursor<record.moves.length&&manual&&!confirm('从这一手另走，会替换后续变化。继续？'))return;
  record.moves.splice(cursor,record.moves.length-cursor,point);
  history=[...stack,next];manual=true;jump(cursor+1);
}
for(const btn of document.querySelectorAll('[data-size]'))btn.onclick=()=>{
  const size=Number(btn.dataset.size);if(size===record.size)return;
  save();boardSize(size);window.history.replaceState(null,'','#'+size);
};
for(const mode of ['flat','solid'])$(mode).onclick=()=>{view=mode;hover=-1;save();render();};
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
  install(raw);puzzle=null;recordName='';manual=true;save();render();
};
$('pass').onclick=()=>move(-1);$('resume').onclick=()=>move(-2);
$('import').onclick=()=>$('file').click();
$('file').onchange=async()=>{
  const file=$('file').files[0];$('file').value='';if(!file)return;
  try{
    if(file.size>2*1024*1024)throw Error('棋谱超过 2 MB。');
    const raw=JSON.parse(await file.text());replay(raw);
    if(raw.size===record.size&&!replaceOK())return;
    if(raw.size!==record.size){
      const original=record.size;save();boardSize(raw.size);
      if(!replaceOK()){boardSize(original);return;}
    }
    install(raw);manual=true;puzzle=null;recordName=file.name.replace(/\.json$/i,'')||'导入棋谱';$('tool').value='play';view='flat';
    window.history.replaceState(null,'','#'+record.size);
    message='已导入 '+record.moves.length+' 手，终局标签将按实际着手重新计算。';save();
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
const requested=Number(location.hash.slice(1));
boardSize([5,7,9].includes(requested)?requested:5);
new ResizeObserver(repaint).observe(canvas);
