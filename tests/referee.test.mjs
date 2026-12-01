import test from 'node:test';
import assert from 'node:assert/strict';
import {cubeBoard} from '../src/practice-boards.mjs';
import {problems} from '../src/training-problems.mjs';
import {newRecord,replay,readFight,adjudicate} from '../src/training-referee.mjs';
import {playTrainingGame} from '../training/selfplay.mjs';
import {createGoRules} from '../src/rules.mjs';

for(const size of [5,7,9])test(size+' 路跨棱死子可先提或留在盘上，交换黑白均得到同一逐点归属',()=>{
  const graph=cubeBoard(size),p=problems(graph).find(p=>p.id==='prisoner');
  for(const owner of [1,2]){
    const rec={...p.record,turn:owner,setup:p.record.setup.map(([j,c])=>[j,owner===1?c:3-c])};
    const {history}=replay({...rec,moves:p.line}),board=history.at(-1).board,before=board.slice();
    assert.equal(adjudicate(graph,history,1).status,'unsettled');
    const result=adjudicate(graph,history);
    assert.deepEqual(result.dead,[p.target]);
    assert.equal(result.labels.ownership[p.target],owner);
    assert.equal(readFight(graph,history,p.target).status,'dead');
    const defender=replay({...rec,turn:3-owner}).history;
    assert.match(graph.rules.advance(defender,p.alternative[0]),/无气/);
    const played=replay({...rec,moves:p.alternative}).history;
    assert.equal(played[1].taken,1);
    assert.deepEqual(result.labels,adjudicate(graph,played,1).labels);
    assert.deepEqual(board,before);
    assert.equal(board[p.target],3-owner);
    assert.equal(adjudicate(graph,history.slice(0,-1)).status,'playing');
  }
});

test('小块活空的内部点上限适用于整个区域，大块争空与可抢活的直三仍未定',()=>{
  const graph=cubeBoard(9),face=graph.faces[0];
  for(const width of [3,4]){ // 1 or 4 points away from the pass-alive boundary.
    const board=new Uint8Array(graph.points.length).fill(1);
    for(const i of [2,6])board[graph.faces[1].id(i,i)]=0;
    for(let x=2;x<2+width;x++)for(let y=2;y<2+width;y++)board[face.id(x,y)]=0;
    const rec={...newRecord(9),setup:Array.from(board.entries()).filter(([,v])=>v),moves:[-1,-1]};
    const {history}=replay(rec);
    assert.equal(adjudicate(graph,history).status,width===3?'settled':'unsettled');
    assert.equal(readFight(graph,history,face.id(0,0)).status,'alive');
  }
  const eye=problems(graph).find(p=>p.id==='eye-0-1');
  assert.equal(adjudicate(graph,replay({...eye.record,moves:[-1,-1]}).history).status,'unsettled');
  const ko=problems(graph).find(p=>p.id==='ko');
  const history=replay({...ko.record,moves:[ko.line[0],-1,-1]}).history;
  assert.equal(readFight(graph,history,ko.line[0]).status,'ko');
  assert.throws(()=>adjudicate(graph,history,42),/版本/);
});

test('自对弈在已证死子局面双停即结算，样本标记提净后的绝对归属',async()=>{
  const graph=cubeBoard(5),p=problems(graph).find(p=>p.id==='prisoner');
  const opening={...p.record};
  const {record,samples,resumes}=await playTrainingGame({opening,gameId:'prisoner',seed:40,
    visits:1,maxResumes:1,maxPlies:8,evaluate:(_g,position)=>{
      const policy=Array(position.board.length+1).fill(0);policy[position.board.length]=1;
      return {policy,value:0};
    }});
  assert.equal(record.refereeVersion,2);assert.equal(resumes,0);
  assert.deepEqual(record.moves,[-1,-1]);assert.deepEqual(record.end.dead,[p.target]);
  assert.equal(samples.length,2);
  for(const s of samples){
    assert.equal(s.board[p.target],2);assert.equal(s.ownership[p.target],1);
    assert.equal(s.score,record.end.labels.marginPoints*(s.turn===1?1:-1));
  }
});

test('八顶点立方体上穷举合法摆法和对方连续着手，已证活棋均不可被提',()=>{
  const points=Array.from({length:8},(_,i)=>i);
  const neighbors=points.map(i=>[i^1,i^2,i^4]);
  const rules=createGoRules(points,neighbors),graph={points,neighbors,rules};
  const memo=new Map();
  // The defender always passes. Every attack adds one permanent attacking
  // stone, so this oracle has no cycles and uses neither eyes nor flood-fill
  // territory classification.
  function canCapture(board,attacker){
    const key=attacker+':'+board.join('');
    if(memo.has(key))return memo.get(key);
    let reachable=0;
    for(const p of points)if(!board[p]){
      const next=rules.advance([{...rules.fresh(),board,turn:attacker}],p);
      if(typeof next==='string')continue;
      for(const j of points)if(board[j]&&!next.board[j])reachable|=1<<j;
      reachable|=canCapture(next.board,attacker);
    }
    memo.set(key,reachable);return reachable;
  }
  let liveChecks=0,deadChecks=0;
  for(let code=0;code<3**points.length;code++){
    const board=Uint8Array.from(points,i=>Math.floor(code/3**i)%3);
    if(points.some(i=>board[i]&&!rules.group(board,i).hasLiberty))continue;
    const state={...rules.fresh(),board};
    for(const i of points)if(board[i]){
      const status=readFight(graph,[state],i,{depth:0}).status;
      if(status!=='alive'&&status!=='dead')continue;
      const captured=Boolean(canCapture(board,3-board[i])&(1<<i));
      if(status==='alive'){assert.equal(captured,false);liveChecks++;}
      else{assert.equal(captured,true);deadChecks++;}
    }
  }
  assert.ok(liveChecks>0&&deadChecks>0);
});
