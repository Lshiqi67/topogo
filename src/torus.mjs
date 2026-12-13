import {boards,cubeBoard} from './practice-boards.mjs';
import {cubeModel,cubeR5B} from './cube-models.mjs';
import {loadCubeWeights,cubeWorker} from './cube-opponent.mjs';
import {makeModel} from './torus-model.mjs';
import {makeMap} from './torus-map.mjs';
import {searchGoMove} from './go-search.mjs';
import {chooseGomokuMove} from './gomoku-ai.mjs';
import {createComputerWorker} from './ai-worker.mjs';
import {adjudicate} from './training-referee.mjs';
import {setupStoneSound} from './stone-sound.mjs';

const $=id=>document.getElementById(id);
const board=$('board'), sessions=new Map(), shapes=new Map();
const stoneSound=setupStoneSound($('sound'));
const boardNames={cube:'Cube',torus:'Torus',mobius:'Möbius strip','mobius-single':'Möbius strip',sphere:'Sphere',klein:'Klein bottle',projective:'Projective plane'};
let topology,points,rules,coordinate,model,flat,map,history,dead,ending,mode;
let game,storageKey,preferredGame='go',preferredBand='mobius';
let computer=0,aiTask=null;
const playBoards={...boards,cube5:cubeBoard(5)};
const levels={
  easy:{model:cubeModel,visits:24},
  standard:{model:cubeModel,visits:96},
  challenge:{model:cubeR5B,visits:96}
};
let difficulty='standard', activeLevel;
let boardKey,cubeSide=2,cubeError='';
let goTime=1500;
const preferredComputer={go:0,gomoku:0};
const computerPreferenceKey=game=>game==='go'?'topology.practice.computer':'topology.practice.gomoku.computer';
let hover=-1,message='',saveFailed=false,gesture=null,frame=0,score=null;
let pendingMove=-1;
const current=()=>history.at(-1);
const limit=(n,min,max)=>Math.min(max,Math.max(min,n));
const gameOver=()=>Boolean(ending||current().result);
const computerTurn=()=>computer!==0&&!gameOver()&&current().passes!==2&&current().turn===computer;

function cancelComputer(){
  if(!aiTask)return;
  aiTask.worker?.terminate();
  clearTimeout(aiTask.timer);
  aiTask=null;
}
function startComputer(){
  if(!computerTurn()||aiTask)return;
  const task={};
  aiTask=task;
  const recent=history.slice(-24);
  function finish(move){
    if(aiTask!==task)return;
    cancelComputer();
    play(move,true);
  }
  if(boardKey==='cube5'){
    const {model:opponent,visits}=activeLevel;
    cubeError='';
    function fail(reason){
      if(aiTask!==task)return;
      cancelComputer();cubeError=opponent.version+' 无法行棋：'+reason;render();
    }
    message='正在加载 '+opponent.version+'…';render();
    loadCubeWeights(opponent).then(asset=>{
      if(aiTask!==task)return;
      task.worker=cubeWorker();
      task.worker.onmessage=({data})=>data.error?fail(data.error):finish(data.move);
      task.worker.onerror=e=>fail(e.message||'浏览器未能运行模型');
      task.worker.postMessage({asset,visits,moves:history.slice(1).map(s=>s.last)});
      message='';render();
    }).catch(error=>fail(error.message));
    return;
  }
  function fallback(){
    if(aiTask!==task)return;
    task.worker?.terminate();
    task.timer=setTimeout(()=>{
      if(aiTask!==task)return;
      finish(game==='gomoku'?chooseGomokuMove(rules.lines,current(),80):searchGoMove(topology.neighbors,rules,recent,{timeMs:35}));
    },0);
  }
  try{
    task.worker=createComputerWorker(game);
    task.worker.onmessage=e=>finish(e.data);
    task.worker.onerror=fallback;
    task.worker.postMessage(game==='gomoku'?{lines:rules.lines,state:current()}:{points,neighbors:topology.neighbors,history:recent,timeMs:goTime});
  }catch{fallback();}
}

// Undo the player's last move together with any computer reply.
function undoIndex(){
  for(let i=history.length-1;i>0;i--){
    if(!computer||(history[i].last!==-2&&history[i-1].turn!==computer))return i;
  }
  return 0;
}

function persist(){
  const data={mode,camera:{...model.camera}};
  // Replace the previous draft on completion or restart. The live history is
  // still available to export until the player leaves the game.
  if(!gameOver()&&history.length>1){
    data.moves=history.slice(1).map(s=>s.last);
    if(game==='go'){
      data.dead=[...dead];
      if(topology.id==='cube')Object.assign(data,{yaw:model.camera.yaw,tilt:model.camera.tilt});
    }
  }
  sessions.set(storageKey,data);
  try{localStorage.setItem(storageKey,JSON.stringify(data));saveFailed=false;}
  catch{saveFailed=true;}
}
function restore(){
  let data=sessions.get(storageKey);
  if(!data){
    try{
      data=JSON.parse(localStorage.getItem(storageKey));
      if(!data&&!computer&&game==='go'&&boardKey==='cube'){
        const old=JSON.parse(localStorage.getItem('cube.practice'))?.privateContent;
        if(old)data={moves:old.moves?.empty,...old.adjudication?.empty,yaw:old.yaw,tilt:old.tilt};
      }
    }catch{return;}
  }
  if(!data)return;
  const moves=data.moves??[];
  if(!Array.isArray(moves))return;
  const states=[rules.fresh()];
  for(const move of moves){
    if(!Number.isInteger(move)||move< -2||move>=points.length)return;
    const next=rules.advance(states,move);
    if(typeof next==='string')return;
    states.push(next);
  }
  history=states;
  if(data.manualEnd===true&&!current().result)ending='manual';
  else if(current().passes===2){
    for(const j of Array.isArray(data.dead)?data.dead:[]){
      if(Number.isInteger(j)&&current().board[j]&&!dead.has(j)){
        for(const member of rules.group(current().board,j).stones)dead.add(member);
      }
    }
    if(data.finished===true||data.confirmed===3)ending='scored';
  }
  mode=data.mode==='flat'?'flat':'solid';
  const c=data.camera??{yaw:data.yaw,tilt:data.tilt,zoom:1};
  // Restore the moves above, but frame older orthographic saves with the new lens.
  if(model.camera.projection&&c.projection!==model.camera.projection)return;
  if(c&&Number.isFinite(c.yaw)&&Number.isFinite(c.tilt)&&Number.isFinite(c.zoom)){
    model.camera.yaw=c.yaw%(2*Math.PI);model.camera.tilt=c.tilt%(2*Math.PI);
    if(Number.isFinite(c.roll))model.camera.roll=c.roll%(2*Math.PI);
    if(topology.id==='klein')model.camera.cutaway=c.cutaway===true;
    model.camera.zoom=limit(c.zoom,.7,2.5);
    model.camera.panX=Number.isFinite(c.panX)?limit(c.panX,-.9,.9):0;
    model.camera.panY=Number.isFinite(c.panY)?limit(c.panY,-.9,.9):0;
  }
}
function selectBoard(id){
  if(!Object.hasOwn(playBoards,id))return;
  const nextGame=playBoards[id].gomoku?preferredGame:'go';
  const smallCube=id==='cube5';
  const nextComputer=smallCube?cubeSide:preferredComputer[nextGame];
  const nextLevel=smallCube&&nextComputer?levels[difficulty]:null;
  if(boardKey===id&&game===nextGame&&computer===nextComputer&&activeLevel===nextLevel)return;
  cancelComputer();
  if(topology)persist();
  boardKey=id;topology=playBoards[id];game=nextGame;computer=nextComputer;cubeError='';
  activeLevel=nextLevel;
  ({points,coordinate}=topology);
  const gomoku=game==='gomoku';
  storageKey=topology.storageKey+(gomoku?'.gomoku.v1':'');
  if(computer)storageKey+='.ai.'+(computer===1?'black':'white');
  if(activeLevel){
    storageKey+='.'+activeLevel.model.version.replace(' ','-');
    if(difficulty==='easy')storageKey+='.easy';
  }
  rules=gomoku?topology.gomoku:topology.rules;
  if(!shapes.has(id))shapes.set(id,makeModel(board,topology));
  model=shapes.get(id);model.reset();flat=makeMap(board,false,topology);map=makeMap($('map'),true,topology);
  history=[rules.fresh()];dead=new Set();ending=null;mode='solid';message='';hover=-1;clearGesture();
  restore();
  $('title').textContent=gomoku?topology.title.replace('围棋','五子棋'):topology.title;
  document.body.dataset.board=topology.id;
  $('symbol').textContent=boardNames[topology.id];
  $('symbol').title=topology.symbol;
  $('cube-controls').hidden=topology.id!=='cube';
  $('training-link').hidden=topology.id!=='cube';
  $('cube-version').hidden=!activeLevel;
  $('cube-version').textContent=levels[difficulty].model.version;
  $('cube-promo-version').textContent=levels[difficulty].model.version;
  $('difficulty-control').hidden=!activeLevel;
  $('difficulty').value=difficulty;
  $('cube-sides').hidden=!smallCube;$('cube-challenge').hidden=smallCube;
  for(const btn of document.querySelectorAll('[data-size]'))btn.setAttribute('aria-pressed',String(btn.dataset.size===id));
  for(const btn of document.querySelectorAll('[data-side]'))btn.setAttribute('aria-pressed',String(Number(btn.dataset.side)===computer));
  $('opponent-control').hidden=smallCube;
  document.title=$('title').textContent+' · 拓扑棋室';
  const isBand=id==='mobius'||Boolean(topology.paperFaces);
  $('band-settings').hidden=$('band-mode').hidden=!isBand;
  if(isBand)preferredBand=id;
  for(const btn of document.querySelectorAll('[data-band-mode]'))btn.setAttribute('aria-pressed',String(btn.dataset.bandMode===id));
  $('map').classList.toggle('paper-faces',Boolean(topology.paperFaces));
  $('map').classList.toggle('projective-map',id==='projective');
  $('game-switch').hidden=!topology.gomoku;
  $('fixed-game').hidden=Boolean(topology.gomoku);
  for(const btn of document.querySelectorAll('[data-game]'))btn.setAttribute('aria-pressed',String(btn.dataset.game===game));
  $('go-rules').hidden=gomoku;$('gomoku-rules').hidden=!gomoku;
  $('opponent').value=String(computer);
  $('go-time-control').hidden=smallCube||gomoku||!computer;
  $('go-time').value=String(goTime);
  if(gomoku)$('line-rule').textContent={
    cube:'跨棱时，把相邻两面沿棱摊平后沿原方向续接。顶角可以作为连线端点，走到顶角即停止延伸。',
    torus:'两个方向都首尾相接，横线、竖线和斜线都可跨过对应接缝。',
    mobius:'左右两端反向接合。斜线越过接缝后按镜像方向续接，带子的长边是边界。',
    'mobius-single':'越过纸条接缝后，连线延续到另一面。斜线按镜像方向延伸。',
    klein:'上下接缝沿原方向续接，左右接缝按镜像方向续接。瓶颈与瓶壁相交处的两层分别判定连线。',
    projective:'沿网格横、竖或斜向连五。跨赤道从对面继续，配对的赤道位置只算一颗。铜色三邻点只作连线端点。'
  }[id];
  $('dimensions').textContent=topology.size.includes('点')?'':topology.size;
  $('mini-coord').textContent=points.length+' 点';
  $('topology-note').textContent=topology.note;$('board-rules').textContent=topology.description;
  $('flat-name').textContent=id==='projective'?'圆盘':id==='sphere'?'分区':topology.id==='cube'?'分面':'展开';
  const mapLabel='打开'+$('flat').textContent;
  $('open-map').title=mapLabel;$('open-map').setAttribute('aria-label',mapLabel);
  for(const btn of document.querySelectorAll('[data-board]'))btn.setAttribute('aria-pressed',String(btn.dataset.board===(isBand?'mobius':topology.id)));
  try{
    localStorage.setItem('topology.practice.active',id);
    if(isBand)localStorage.setItem('topology.practice.mobiusMode',id);
  }catch{}
  render();startComputer();
}
function draw(){
  frame=0;
  const finished=gameOver();
  if(mode==='solid')model.draw(current(),dead,hover,finished,score);
  else flat.draw(current(),dead,score,hover,finished);
  map.draw(current(),dead,score,topology.id==='projective'?hover:-1,finished);
  let label=hover<0?'':coordinate(hover);
  if(hover>=0&&game==='go'&&current().board[hover]){
    const {stones}=rules.group(current().board,hover);
    const liberties=new Set();
    for(const stone of stones){
      for(const neighbor of topology.neighbors[stone]){
        if(!current().board[neighbor])liberties.add(neighbor);
      }
    }
    label+=' · '+stones.size+' 子 '+liberties.size+' 气';
  }else if(pendingMove>=0){
    label+=' · 再点确认';
  }
  $('cursor-label').textContent=label;
  $('zoom').value=Math.round(model.camera.zoom*100)+'%';
  $('minus').disabled=model.camera.zoom<=.7;$('plus').disabled=model.camera.zoom>=2.5;
}
function repaint(){if(!frame)frame=requestAnimationFrame(draw);}
function scoreSource(){
  if(topology.id==='cube'){
    const result=adjudicate(topology,history);
    const autoDead=result.dead??[];
    if(result.labels&&autoDead.length===dead.size&&autoDead.every(point=>dead.has(point)))return 'referee';
  }
  return 'manual';
}
function render(){
  pendingMove=-1;
  const s=current(),gomoku=game==='gomoku',manualEnd=ending==='manual',finished=gameOver();
  const counting=s.passes===2&&!manualEnd;
  score=counting?rules.countArea(s.board,dead):null;
  $('scene').classList.toggle('flat',mode==='flat');
  $('scene').classList.toggle('projective',topology.id==='projective');
  $('scene').classList.toggle('wire-bottle',mode==='solid'&&topology.id==='klein'&&model.camera.cutaway);
  $('bottle-views').hidden=topology.id!=='klein'||mode!=='solid';
  $('cutaway').setAttribute('aria-pressed',String(Boolean(model.camera.cutaway)));
  $('whole').setAttribute('aria-pressed',String(!model.camera.cutaway));
  for(const view of ['solid','flat'])$(view).setAttribute('aria-pressed',String(view===mode));
  board.setAttribute('aria-label',$('title').textContent+'，拖动旋转，点击落子。方向键在平面图选点，回车落子。');
  $('export').disabled=history.length===1&&!manualEnd;
  $('review').hidden=topology.id!=='cube'||gomoku||history.length===1;
  $('end-game').hidden=finished;
  const touch=matchMedia('(pointer: coarse)').matches;
  $('gestures').hidden=mode==='flat';
  $('flat-guide').textContent=mode==='flat'?(topology.flatNote??topology.note):'';
  $('scale-guide').textContent=touch?'双指缩放':'滚轮缩放';
  const color=s.turn===1?'黑':'白';
  const finalResult=s.result??(ending==='scored'?score.result:'对局已结束');
  const onBoard=$('board-turn');
  onBoard.textContent=finished?finalResult:counting?'死活确认':computerTurn()?'电脑执'+color+' · 思考中':computer?'轮到你执'+color:color+'方行棋';
  if(cubeError&&computerTurn())onBoard.textContent='等待重试';
  onBoard.dataset.state=finished||counting?'scoring':computerTurn()?'waiting':s.turn===1?'black':'white';
  $('retry-model').hidden=!cubeError||!computerTurn();
  const stoneSide=gomoku&&finished?3-s.turn:s.turn;
  $('turn-stone').className='stone '+(stoneSide===1?'black':'white');
  $('turn-stone').hidden=manualEnd||counting||s.result==='和棋';
  const count=history.slice(1).filter(item=>item.last!==-2).length;
  $('move').textContent='已行 '+count+' 手'+(s.last>=0?' · 上手 '+coordinate(s.last):'');
  $('quick-ai').hidden=boardKey==='cube5'||Boolean(computer)||counting||finished;
  $('captures').hidden=gomoku;
  if(!gomoku){
    const captures=[0,0,0];
    for(const item of history)captures[3-item.turn]+=item.taken;
    $('black-captures').textContent=captures[1];$('white-captures').textContent=captures[2];
  }
  $('undo').hidden=counting||manualEnd;$('undo').disabled=manualEnd||!undoIndex();
  $('pass').disabled=computerTurn();
  $('pass').hidden=gomoku||counting||manualEnd;$('resume').hidden=$('finish').hidden=!counting||finished;
  $('score').hidden=!counting;
  if(counting){
    const source=scoreSource()==='referee'?'裁判已核实':finished?'人工确认':'暂估';
    $('score').textContent=source+' · 贴子后，黑 '+score.black+' 子，白 '+score.white+' 子。已标死子 '+dead.size+' 颗。';
  }
  let text=s.taken?'上手提走 '+s.taken+' 颗棋子。':'';
  if(s.passes===1)text='上手已停。再停一手进入数子。';
  if(counting)text=finished?'本局已结束，可在平面图查看围空。':'点棋块标记死子，再点可取消。';
  if(gomoku&&finished)text=s.winningPoints.length?'金圈标出获胜连线。':'棋盘已满。';
  if(computerTurn())text='电脑正在选点，你可以旋转棋盘或切换视图。';
  if(manualEnd)text='本局已手动结束，未判胜负。可导出棋谱或新开一局。';
  $('message').textContent=((computerTurn()&&cubeError)||message||text)+(saveFailed?' 浏览器未能保存本局。':'');
  repaint();
}
function changeView(view){
  mode=view;hover=-1;clearGesture();message='';persist();render();
}
function play(j,byComputer=false){
  const s=current();
  if(gameOver()||computerTurn()!==byComputer)return;
  message='';
  if(s.passes===2 && j>=0){
    if(!s.board[j])return;
    const remove=dead.has(j);
    for(const n of rules.group(s.board,j).stones){if(remove)dead.delete(n);else dead.add(n);}
  }else{
    const next=rules.advance(history,j);
    if(typeof next==='string'){message=next;render();return;}
    history.push(next);
    if(j>=0)stoneSound(s.turn);
    if(game==='go'&&topology.id==='cube'&&next.passes===2){
      const result=adjudicate(topology,history);
      for(const p of result.dead??[])dead.add(p);
      message=result.labels?'裁判已核实终局。可复核死子后确认结果。':'裁判还有未定之处。可恢复行棋，或手动确认死活。';
    }
  }
  hover=-1;persist();render();startComputer();
}
function pick(e){
  const rect=board.getBoundingClientRect();
  return (mode==='solid'?model:flat).pick(e.clientX-rect.left,e.clientY-rect.top);
}
function zoom(factor){
  model.camera.zoom=limit(model.camera.zoom*factor,.7,2.5);hover=-1;pendingMove=-1;persist();repaint();
}
$('solid').onclick=()=>changeView('solid');$('flat').onclick=$('open-map').onclick=()=>changeView('flat');
$('minus').onclick=()=>zoom(1/1.15);$('plus').onclick=()=>zoom(1.15);
$('reset').onclick=()=>{model.reset();hover=-1;persist();render();};
for(const view of ['cutaway','whole'])$(view).onclick=()=>{
  model.camera.cutaway=view==='cutaway';hover=-1;persist();render();
};
$('undo').onclick=()=>{
  const index=undoIndex();
  if(!index||current().passes===2||ending==='manual')return;
  cancelComputer();history.length=index;message='';hover=-1;persist();render();
};
$('pass').onclick=()=>play(-1);
$('resume').onclick=()=>{dead.clear();play(-2);};
$('finish').onclick=()=>{
  if(gameOver()||current().passes!==2)return;
  ending='scored';message='';hover=-1;persist();render();
};
$('end-game').onclick=()=>{
  if(gameOver()||!confirm('确定结束本局？本局不判胜负，结束后仍可在当前页面导出棋谱。'))return;
  cancelComputer();
  ending='manual';dead.clear();cubeError='';message='';hover=-1;
  persist();render();
};
$('new').onclick=()=>{
  if(history.length>1&&!confirm('确定新开一局？如需保留这盘棋，请先取消并选择「导出棋谱」。'))return;
  cancelComputer();history=[rules.fresh()];dead.clear();ending=null;cubeError='';model.reset();changeView('solid');startComputer();
};
function gameRecord(){
  const size=topology.faceSize??[topology.columns,topology.rows];
  const data={format:topology.id+'-'+game+(topology.paperFaces?'/2':'/1'),size,initial:'empty',
    moves:history.slice(1).map(s=>s.last===-1?'pass':s.last===-2?'resume':points[s.last])};
  if(topology.paperFaces)data.faces=topology.paperFaces;
  if(game==='gomoku')Object.assign(data,{variant:'freestyle',result:current().result,winningPoints:current().winningPoints.map(j=>points[j])});
  else Object.assign(data,{blackKomiStones:3.75,dead:[...dead].map(j=>points[j]),confirmed:ending==='scored'?3:0,result:ending==='scored'?score.result:null,variations:[]});
  if(ending==='manual')data.endReason='manual';
  if(ending==='scored')data.scoreSource=scoreSource();
  if(computer)data.computerColor=computer===1?'black':'white';
  if(activeLevel){
    const {version,steps,checkpointSha256}=activeLevel.model;
    data.computerModel={version,steps,checkpointSha256,visits:activeLevel.visits};
  }
  return data;
}
$('review').onclick=()=>{
  const record=encodeURIComponent(JSON.stringify(gameRecord()));
  window.open('./training.html#review='+record,'_blank','noopener');
};
$('export').onclick=()=>{
  const data=gameRecord();
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=$('title').textContent+'-'+(computer?'人机对弈':'单人练习')+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
};
function focusBoard(on){
  document.body.classList.toggle('focused',on);
  $('focus').title=on?'退出放大':'放大棋盘';
  $('focus').setAttribute('aria-label',$('focus').title);
  $('focus').setAttribute('aria-pressed',String(on));
  $('focus').querySelector('path').setAttribute('d',on?'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5':'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5');
  hover=-1;render();
}
$('help').onclick=()=>$('rules-dialog').showModal();
$('confirm-move').onchange=()=>{
  try{localStorage.setItem('topology.practice.confirm',String($('confirm-move').checked));}catch{}
  pendingMove=-1;hover=-1;repaint();
};
$('focus').onclick=()=>focusBoard(!document.body.classList.contains('focused'));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('focused'))focusBoard(false);});
function navigate(id){
  selectBoard(id);
  try{window.history.replaceState(null,'','#'+id);}catch{}
}
for(const btn of document.querySelectorAll('[data-board],[data-band-mode],[data-size]'))btn.onclick=()=>{
  navigate(btn.dataset.size??btn.dataset.bandMode??(btn.dataset.board==='mobius'?preferredBand:btn.dataset.board));
};
function selectCubeSide(side){
  cubeSide=side;
  try{localStorage.setItem('topology.practice.cube5.side',String(side));}catch{}
  navigate('cube5');
}
$('cube-challenge').onclick=()=>selectCubeSide(cubeSide||2);
$('difficulty').onchange=()=>{
  difficulty=$('difficulty').value;
  try{localStorage.setItem('topology.practice.cube5.difficulty',difficulty);}catch{}
  selectBoard('cube5');
};
for(const btn of document.querySelectorAll('[data-side]'))btn.onclick=()=>selectCubeSide(Number(btn.dataset.side));
$('retry-model').onclick=startComputer;
for(const btn of document.querySelectorAll('[data-game]'))btn.onclick=()=>{
  preferredGame=btn.dataset.game;
  try{localStorage.setItem('topology.practice.game',preferredGame);}catch{}
  selectBoard(topology.id);
};
function selectOpponent(side){
  preferredComputer[game]=side;
  try{localStorage.setItem(computerPreferenceKey(game),String(side));}catch{}
  selectBoard(boardKey);
}
$('opponent').onchange=()=>selectOpponent(Number($('opponent').value));
$('quick-ai').onclick=()=>selectOpponent(2);
$('go-time').onchange=()=>{
  goTime=Number($('go-time').value);
  try{localStorage.setItem('topology.practice.go.time',String(goTime));}catch{}
  cancelComputer();startComputer();
};
board.addEventListener('wheel',e=>{
  if(mode!=='solid')return;
  e.preventDefault();zoom(Math.exp(-Math.sign(e.deltaY)*.085));
},{passive:false});
const pointers=new Map();
function clearGesture(){
  clearTimeout(gesture?.hold);
  pointers.clear();gesture=null;board.classList.remove('drag');
}
function pair(){
  const [a,b]=pointers.values();
  return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
}
function pan(dx,dy){
  model.camera.panX=limit(model.camera.panX+dx/board.clientWidth,-.9,.9);
  model.camera.panY=limit(model.camera.panY+dy/board.clientHeight,-.9,.9);
}
board.onpointerdown=e=>{
  if(e.button!==0||pointers.size>=2)return;
  board.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===2){clearTimeout(gesture.hold);gesture.drag=true;return;}
  gesture={sx:e.clientX,sy:e.clientY,drag:false};
  if(e.pointerType==='touch'&&game==='go'){
    const point=pick(e);
    if(point>=0&&current().board[point]){
      gesture.hold=setTimeout(()=>{
        gesture.inspect=true;pendingMove=-1;hover=point;repaint();
      },400);
    }
  }
};
board.onpointermove=e=>{
  if(!pointers.has(e.pointerId)){
    if(gesture||e.pointerType==='touch')return;
    const j=pick(e);if(hover!==j){pendingMove=-1;hover=j;repaint();}
    return;
  }
  const previous=pointers.get(e.pointerId),before=pointers.size===2?pair():null;
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(Math.hypot(e.clientX-gesture.sx,e.clientY-gesture.sy)>6){
    gesture.drag=true;clearTimeout(gesture.hold);pendingMove=-1;
  }
  if(!gesture.drag||mode!=='solid')return;
  if(before){
    const after=pair();model.camera.zoom=limit(model.camera.zoom*after.d/before.d,.7,2.5);pan(after.x-before.x,after.y-before.y);
  }else if(e.shiftKey){pan(e.clientX-previous.x,e.clientY-previous.y);}
  else{model.rotate(e.clientX-previous.x,e.clientY-previous.y);}
  board.classList.add('drag');hover=-1;repaint();
};
board.onpointerup=e=>{
  if(!pointers.delete(e.pointerId)||pointers.size)return;
  const drag=gesture.drag||Math.hypot(e.clientX-gesture.sx,e.clientY-gesture.sy)>6;
  const inspected=gesture.inspect;
  clearGesture();
  if(drag){persist();return;}
  if(inspected)return;
  const j=pick(e);
  if(j<0){hover=-1;pendingMove=-1;repaint();return;}
  if(e.pointerType==='touch'&&$('confirm-move').checked&&j!==pendingMove
    &&!gameOver()&&!computerTurn()&&current().passes!==2&&!current().board[j]){
    pendingMove=j;hover=j;repaint();return;
  }
  play(j);
};
board.onpointercancel=board.onlostpointercapture=e=>{
  if(pointers.has(e.pointerId)){clearGesture();hover=-1;repaint();}
};
board.onpointerleave=e=>{
  if(e.pointerType!=='touch'&&!gesture&&hover!==-1){hover=-1;pendingMove=-1;repaint();}
};
board.onkeydown=e=>{
  if(e.key==='Enter'||e.key===' '){e.preventDefault();if(hover>=0)play(hover);return;}
  const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if(!dir)return;
  e.preventDefault();
  const from=hover>=0?hover:current().last>=0?current().last:(topology.keyboardStart??0);
  if(mode!=='flat')changeView('flat');
  // Lay out the flat chart before the first keyboard step after changing views.
  if(frame){cancelAnimationFrame(frame);draw();}
  pendingMove=-1;hover=flat.move(from,...dir);
  board.setAttribute('aria-label','展开棋盘，已选 '+coordinate(hover)+'。方向键选点，回车落子。');repaint();
};
const initialBoard=()=>{
  const hash=location.hash.slice(1);
  if(Object.hasOwn(playBoards,hash))return hash;
  if(location.pathname.endsWith('/torus')||location.pathname.endsWith('/torus-go.html'))return 'torus';
  if(location.pathname.endsWith('/mobius'))return preferredBand;
  if(location.pathname.endsWith('/mobius-single'))return 'mobius-single';
  if(location.pathname.endsWith('/sphere'))return 'sphere';
  if(location.pathname.endsWith('/klein'))return 'klein';
  if(location.pathname.endsWith('/projective'))return 'projective';
  try{const last=localStorage.getItem('topology.practice.active');if(Object.hasOwn(playBoards,last))return last;}catch{}
  return 'mobius';
};
window.addEventListener('hashchange',()=>selectBoard(initialBoard()));
try{
  $('confirm-move').checked=localStorage.getItem('topology.practice.confirm')==='true';
  const level=localStorage.getItem('topology.practice.cube5.difficulty');
  if(Object.hasOwn(levels,level))difficulty=level;
  const side=localStorage.getItem('topology.practice.cube5.side');
  if(['0','1','2'].includes(side))cubeSide=Number(side);
  const savedTime=Number(localStorage.getItem('topology.practice.go.time'));
  if([500,1500,4000].includes(savedTime))goTime=savedTime;
  for(const kind of ['go','gomoku']){
    const savedComputer=Number(localStorage.getItem(computerPreferenceKey(kind)));
    if(savedComputer===1||savedComputer===2)preferredComputer[kind]=savedComputer;
  }
  if(localStorage.getItem('topology.practice.game')==='gomoku')preferredGame='gomoku';
  if(localStorage.getItem('topology.practice.mobiusMode')==='mobius-single')preferredBand='mobius-single';
}catch{}
selectBoard(initialBoard());
const resize=new ResizeObserver(repaint);
resize.observe($('scene'));
resize.observe($('map'));
