import {cubeBoard} from './practice-boards.mjs';

export const recordFormat='topogo-cube/1';
export const refereeVersion=2;

function components(graph,board){
  const at=new Int16Array(board.length).fill(-1), groups=[];
  for(let i=0;i<board.length;i++){
    if(at[i]>=0)continue;
    const id=groups.length, cells=[i], rim=new Set(), color=board[i];
    at[i]=id;
    for(const p of cells)for(const n of graph.neighbors[p]){
      if(board[n]!==color)rim.add(n);
      else if(at[n]<0){cells.push(n);at[n]=id;}
    }
    groups.push({id,color,cells,rim});
  }
  return {at,groups};
}

// Benson's pass-alive test, restricted to entirely empty eye regions.
function legacySafety(graph,board){
  const {at,groups}=components(graph,board), safe=new Set(), vital=new Set();
  for(const color of [1,2]){
    let chains=groups.filter(g=>g.color===color);
    let eyes=groups.filter(g=>!g.color&&g.rim.size&&[...g.rim].every(n=>board[n]===color));
    const touches=(chain,eye)=>eye.cells.every(n=>chain.rim.has(n));
    for(;;){
      const keep=chains.filter(c=>eyes.filter(e=>touches(c,e)).length>=2);
      if(keep.length===chains.length)break;
      chains=keep;
      const ids=new Set(chains.map(c=>c.id));
      eyes=eyes.filter(e=>[...e.rim].every(n=>ids.has(at[n])));
    }
    for(const c of chains){
      for(const p of c.cells)safe.add(p);
      for(const e of eyes)if(touches(c,e))vital.add(e.id);
    }
  }
  return {at,groups,safe,vital};
}

// Benson regions for one colour include both liberties and opposing stones.
// A chain can use a region as an eye only if it touches EVERY empty point.
// Edges are taken from the surface graph, including at seams and corners.
function eyeRegions(graph,board,color,at){
  const seen=new Uint8Array(board.length),regions=[];
  for(let start=0;start<board.length;start++){
    if(seen[start]||board[start]===color)continue;
    const cells=[start],border=new Set();
    let vitalFor=null,interior=0;
    seen[start]=1;
    for(const p of cells){
      const adjacent=new Set();
      for(const q of graph.neighbors[p]){
        if(board[q]===color){
          adjacent.add(at[q]);border.add(at[q]);
        }else if(!seen[q]){
          cells.push(q);seen[q]=1;
        }
      }
      if(!adjacent.size)interior++;
      if(!board[p]){
        if(vitalFor===null)vitalFor=adjacent;
        else for(const id of vitalFor)if(!adjacent.has(id))vitalFor.delete(id);
      }
    }
    if(border.size&&vitalFor!==null)regions.push({cells,border,vitalFor,interior});
  }
  return regions;
}

function passAlive(graph,board){
  const {at,groups}=components(graph,board);
  const alive=new Uint8Array(board.length),territory=new Uint8Array(board.length);
  for(const color of [1,2]){
    const chains=new Set(groups.filter(g=>g.color===color).map(g=>g.id));
    if(!chains.size)continue;
    let regions=eyeRegions(graph,board,color,at);
    for(;;){
      const eyes=new Uint16Array(groups.length);
      for(const r of regions)for(const id of r.vitalFor)eyes[id]++;
      const removed=[...chains].filter(id=>eyes[id]<2);
      if(!removed.length)break;
      for(const id of removed)chains.delete(id);
      regions=regions.filter(r=>[...r.border].every(id=>chains.has(id)));
    }
    for(const id of chains)for(const p of groups[id].cells)alive[p]=color;
    // At most one point cut off from the living boundary leaves no room for
    // two eyes. Count interior stones as well as interior empty points here.
    for(const r of regions)if(r.interior<=1)for(const p of r.cells)territory[p]=color;
  }
  return {alive,territory,groups};
}

// A deliberately narrow seki certificate: two whole-board chains with exactly
// two shared liberties. Filling either lets the other chain capture immediately.
function mutualLife(graph,state,groups){
  const chains=groups.filter(g=>g.color);
  const empty=groups.filter(g=>!g.color).flatMap(g=>g.cells);
  if(chains.length!==2||chains[0].color===chains[1].color||empty.length!==2)return false;
  if(!chains.every(c=>empty.every(p=>c.rim.has(p))))return false;
  for(const chain of chains)for(const move of empty){
    const initial={...state,passes:0,turn:chain.color};
    const first=graph.rules.advance([initial],move);
    if(typeof first==='string'||first.taken)return false;
    const reply=graph.rules.advance([initial,first],empty.find(p=>p!==move));
    if(typeof reply==='string'||reply.taken!==chain.cells.length+1)return false;
  }
  return true;
}

function koBlocked(graph,history){
  const s=history.at(-1);
  if(s.taken!==1||history.length<2)return false;
  const removed=history.at(-2).board.findIndex((v,i)=>v&&!s.board[i]);
  return removed>=0&&String(graph.rules.advance(history,removed)).includes('劫');
}

// Full legal replies including tenuki (pass). Unknown branches cannot prove a
// loss. A ko-dependent capture is deliberately withheld from definite results.
export function readFight(graph,history,target,{depth=6,nodes=3200}={}){
  const root=history.at(-1),color=root.board[target];
  if(!color)return {status:'unknown',line:[]};
  if(root.passes===2?terminalKo(graph,history):koBlocked(graph,history))return {status:'ko',line:[]};
  const proof=passAlive(graph,root.board);
  if(proof.alive[target])return {status:'alive',line:[]};
  if(proof.territory[target]===3-color)return {status:'dead',line:[]};
  if(root.passes===2)history=[...history,graph.rules.advance(history,-2)];
  let remaining=nodes;
  function solve(stack,left,analysis){
    const s=stack.at(-1);
    if(koBlocked(graph,stack))return {status:'ko',line:[]};
    if(s.board[target]!==color)return {status:'captured',line:[]};
    if(--remaining<0)return {status:'unknown',line:[]};
    const {alive,groups}=analysis??passAlive(graph,s.board);
    if(alive[target])return {status:'alive',line:[]};
    if(mutualLife(graph,s,groups))return {status:'seki',line:[]};
    if(!left||s.passes===2)return {status:'unknown',line:[]};
    const goal=s.turn===color?'alive':'captured', other=goal==='alive'?'captured':'alive';
    const chain=groups.find(g=>g.cells.includes(target));
    const moves=[...new Set([...chain.rim,...s.board.keys()])].filter(j=>!s.board[j]);
    moves.push(-1);
    let best=null, uncertain=false, ko=false;
    for(const move of moves){
      if(remaining<0)return {status:'unknown',line:[]};
      const next=graph.rules.advance(stack,move);
      if(typeof next==='string'){if(next.includes('劫'))ko=true;continue;}
      const r=solve([...stack,next],left-1);
      const line=[move,...r.line];
      if(r.status===goal)return {status:goal,line};
      if(r.status==='ko')ko=true;
      if(r.status!==other)uncertain=true;
      else if(!best||line.length>best.length)best=line;
    }
    if(uncertain||ko||!best)return {status:ko?'ko':'unknown',line:[]};
    return {status:other,line:best};
  }
  return solve(history,depth,proof);
}

function terminalKo(graph,history){
  let end=history.length-1;
  while(end>0&&history[end].last===-1)end--;
  return koBlocked(graph,history.slice(0,end+1));
}

export function adjudicate(graph,history,version=refereeVersion){
  if(version!==1&&version!==refereeVersion)throw Error('未知的训练裁判版本。');
  const last=history.at(-1);
  if(last.passes!==2)return {status:'playing',labels:null};
  if(terminalKo(graph,history))return {status:'ko',labels:null};
  const dead=[];
  let seki;
  if(version===1){
    const {groups,safe,vital}=legacySafety(graph,last.board);
    seki=mutualLife(graph,last,groups);
    if(!seki&&!groups.every(g=>g.color?safe.has(g.cells[0]):vital.has(g.id)))
      return {status:'unsettled',labels:null};
  }else{
    const {alive,territory,groups}=passAlive(graph,last.board);
    seki=mutualLife(graph,last,groups);
    if(!seki)for(let p=0;p<last.board.length;p++){
      if(alive[p])continue;
      if(!territory[p])return {status:'unsettled',labels:null};
      if(last.board[p])dead.push(p);
    }
  }
  const score=graph.rules.countArea(last.board,dead);
  const ownership=Array.from(last.board,(v,i)=>v||score.territory[i]);
  for(const p of dead)ownership[p]=score.territory[p];
  const marginPoints=ownership.reduce((a,v)=>a+(v===1?1:v===2?-1:0),-7.5);
  if(marginPoints!==score.black-score.white)throw Error('逐点归属与数子不一致。');
  const winner=marginPoints>0?1:marginPoints<0?2:0;
  return {status:seki?'seki':'settled',labels:{ownership,winner,marginPoints,blackCountingMargin:marginPoints/2},
    ...(dead.length?{dead}: {})};
}

export function newRecord(size){
  return {format:recordFormat,refereeVersion,size,turn:1,setup:[],moves:[]};
}

export function validateSetup(graph,state){
  const seen=new Set();
  for(let i=0;i<state.board.length;i++)if(state.board[i]&&!seen.has(i)){
    const group=graph.rules.group(state.board,i);
    if(!group.hasLiberty)throw Error('起始局面有无气棋块，请先修改摆子。');
    for(const p of group.stones)seen.add(p);
  }
}

// The playing room uses 3D coordinates, while training records use point IDs.
// Preserve the original scoring separately from the training referee's verdict.
function fromPlayingRoom(game,graph){
  if(game.initial!=='empty'||(game.blackKomiStones!==undefined&&game.blackKomiStones!==3.75))
    throw Error('只支持从空盘开始、黑贴 3.75 子的六面围棋棋谱。');
  if(!Array.isArray(game.moves)||game.moves.length>10000)throw Error('着手记录缺失或过长。');
  const ids=new Map(graph.points.map((point,id)=>[point.join(),id]));
  function pointId(point){
    if(Array.isArray(point)&&point.length===3&&point.every(Number.isInteger))return ids.get(point.join());
  }
  const record=newRecord(game.size);
  record.moves=game.moves.map((move,i)=>{
    if(move==='pass')return -1;
    if(move==='resume')return -2;
    const id=pointId(move);
    if(id===undefined)throw Error('第 '+(i+1)+' 手的坐标不在棋盘上。');
    return id;
  });
  const dead=game.dead??[];
  if(!Array.isArray(dead)||dead.length>graph.points.length)throw Error('死子标记有误。');
  record.originalGame={dead:dead.map(pointId)};
  for(const field of ['computerColor','computerModel','endReason','confirmed','result','scoreSource']){
    if(Object.hasOwn(game,field))record.originalGame[field]=game[field];
  }
  return record;
}

export function replay(raw,{draft=false}={}){
  if(![recordFormat,'cube-go/1'].includes(raw?.format)||![5,7,9].includes(raw.size))
    throw Error('请使用六面围棋或六面训练棋谱。');
  const graph=cubeBoard(raw.size), state=graph.rules.fresh();
  const record=raw.format==='cube-go/1'?fromPlayingRoom(raw,graph):raw;
  if(![1,2].includes(record.turn)||!Array.isArray(record.setup)||!Array.isArray(record.moves))throw Error('棋谱缺少初始局面或行棋记录。');
  if(record.moves.length>10000||record.setup.length>graph.points.length)throw Error('棋谱长度超出范围。');
  state.turn=record.turn;
  for(const pair of record.setup){
    if(!Array.isArray(pair)||pair.length!==2)throw Error('摆子格式有误。');
    const [p,color]=pair;
    if(!Number.isInteger(p)||p<0||p>=state.board.length||state.board[p]||![1,2].includes(color))throw Error('初始棋子有误。');
    state.board[p]=color;
  }
  if(!draft||record.moves.length)validateSetup(graph,state);
  const history=[state];
  for(const [i,move] of record.moves.entries()){
    if(!Number.isInteger(move))throw Error('着手必须是交点编号。');
    const next=graph.rules.advance(history,move);
    if(typeof next==='string')throw Error('第 '+(i+1)+' 手：'+next);
    history.push(next);
  }
  if(record.originalGame){
    const {dead,confirmed}=record.originalGame, last=history.at(-1);
    if(!Array.isArray(dead)||dead.some(id=>!Number.isInteger(id)||!last.board[id])||
       new Set(dead).size!==dead.length||((dead.length||confirmed)&&last.passes!==2))
      throw Error('原局死子标记或终局状态与着手不符。');
  }
  return {graph,history,record};
}

export function reportRound(records){
  const reasons={},games=[];
  let excluded=0;
  for(const record of records){
    const {graph,history}=replay(record), result=adjudicate(graph,history);
    if(!result.labels){excluded++;reasons[result.status]=(reasons[result.status]??0)+1;}
    games.push(result);
  }
  return {games,total:games.length,excluded,excludedFraction:games.length?excluded/games.length:0,reasons};
}
