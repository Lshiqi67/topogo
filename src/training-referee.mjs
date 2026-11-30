import {cubeBoard} from './practice-boards.mjs';

export const recordFormat='topogo-cube/1';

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
function safety(graph,board){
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
  let remaining=nodes;
  function solve(stack,left){
    const s=stack.at(-1);
    if(koBlocked(graph,stack))return {status:'ko',line:[]};
    if(s.board[target]!==color)return {status:'captured',line:[]};
    if(--remaining<0)return {status:'unknown',line:[]};
    const {safe,groups}=safety(graph,s.board);
    if(safe.has(target))return {status:'alive',line:[]};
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
  return solve(history,depth);
}

export function adjudicate(graph,history){
  const last=history.at(-1);
  if(last.passes!==2)return {status:'playing',labels:null};
  let end=history.length-1;
  while(end>0&&history[end].last===-1)end--;
  if(koBlocked(graph,history.slice(0,end+1)))return {status:'ko',labels:null};
  const {groups,safe,vital}=safety(graph,last.board);
  const seki=mutualLife(graph,last,groups);
  if(!seki&&!groups.every(g=>g.color?safe.has(g.cells[0]):vital.has(g.id))){
    return {status:'unsettled',labels:null};
  }
  const score=graph.rules.countArea(last.board,[]);
  const ownership=Array.from(last.board,(v,i)=>v||score.territory[i]);
  const marginPoints=ownership.reduce((a,v)=>a+(v===1?1:v===2?-1:0),-7.5);
  if(marginPoints!==score.black-score.white)throw Error('逐点归属与数子不一致。');
  const winner=marginPoints>0?1:marginPoints<0?2:0;
  return {status:seki?'seki':'settled',labels:{ownership,winner,marginPoints,blackCountingMargin:marginPoints/2}};
}

export function newRecord(size){
  return {format:recordFormat,size,turn:1,setup:[],moves:[]};
}

export function validateSetup(graph,state){
  const seen=new Set();
  for(let i=0;i<state.board.length;i++)if(state.board[i]&&!seen.has(i)){
    const group=graph.rules.group(state.board,i);
    if(!group.hasLiberty)throw Error('起始局面有无气棋块，请先修改摆子。');
    for(const p of group.stones)seen.add(p);
  }
}

export function replay(record,{draft=false}={}){
  if(record?.format!==recordFormat||![5,7,9].includes(record.size))throw Error('需要六面训练棋谱 topogo-cube/1。');
  const graph=cubeBoard(record.size), state=graph.rules.fresh();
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
  return {graph,history};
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
