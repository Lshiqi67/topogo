import test from 'node:test';
import assert from 'node:assert/strict';
import {cubeBoard,boards} from '../src/practice-boards.mjs';
import {boardShape} from '../src/practice-geometry.mjs';
import {problems} from '../src/training-problems.mjs';
import {newRecord,replay,readFight,adjudicate,reportRound} from '../src/training-referee.mjs';

for(const [size,count] of [[5,98],[7,218],[9,386]]){
  const g=cubeBoard(size), fixtures=problems(g), byId=id=>fixtures.find(p=>p.id===id);
  function run(id,moves){
    const p=byId(id);
    return replay({...p.record,moves:moves??p.line}).history;
  }
  test(size+' 路六面训练图、共棱、共角和三维交点一致',()=>{
    const appearances=new Uint8Array(count);
    for(const face of g.faces)for(let u=0;u<size;u++)for(let v=0;v<size;v++){
      const p=face.id(u,v);appearances[p]++;
      assert.deepEqual(g.points[p],face.position(u,v));
      if(u>0)assert.ok(g.neighbors[p].includes(face.id(u-1,v)));
      if(v>0)assert.ok(g.neighbors[p].includes(face.id(u,v-1)));
    }
    assert.equal(g.points.length,count);assert.equal(g.neighbors.filter(ns=>ns.length===3).length,8);
    assert.equal(appearances.filter(n=>n===3).length,8);assert.equal(appearances.filter(n=>n===2).length,12*(size-2));
    for(const [p,ns] of g.neighbors.entries()){
      assert.equal(ns.length,appearances[p]===3?3:4);
      assert.ok(ns.every(n=>g.neighbors[n].includes(p)));
    }
    assert.ok(boardShape(g).frames.every(f=>[...f.p,...f.n,f.radius].every(Number.isFinite)));
    if(size===9){assert.deepEqual(g.points,boards.cube.points);assert.deepEqual(g.neighbors,boards.cube.neighbors);}
  });
  test(size+' 路所有题目都能逐手复现，死活、对杀和跨棱应手可核查',()=>{
    for(const p of fixtures){
      const history=run(p.id);
      assert.equal(history.length,p.line.length+1);
      if(p.family==='eye-three'||p.id==='connect'||p.id==='race'){
        const result=readFight(g,history.slice(0,1),p.target,{depth:7,nodes:800});
        assert.equal(result.status,p.record.turn===2||p.id==='race'?'captured':'alive',p.id);
        assert.ok(p.answers.includes(result.line[0]),p.id);
        if(result.status==='captured')assert.equal(history.at(-1).board[p.target],0);
        if(p.alternative)assert.equal(run(p.id,p.alternative).at(-1).board[p.target],0);
      }
    }
    assert.deepEqual(run('snap').map(s=>s.taken),[0,0,1,2]);
    const ko=byId('ko'),stack=run('ko',[ko.line[0]]);
    assert.match(g.rules.advance(stack,ko.target),/劫/);
    assert.equal(readFight(g,stack,ko.line[0]).status,'ko');
    assert.equal(run('ko').at(-1).taken,1);
    const attack=byId('eye-0-1'),live=run(attack.id);
    const mid=attack.answers[0],eye=g.neighbors[mid].find(n=>!live.at(-1).board[n]);
    assert.match(g.rules.advance(live,eye),/无气/);
    assert.match(g.rules.advance(live,mid),/已有/);
  });
  test(size+' 路数子可由逐点归属还原，争议排除并可续弈',()=>{
    const fence=byId('fence');
    const good=adjudicate(g,run('fence')),small=adjudicate(g,run('fence',fence.alternative));
    for(const res of [good,small,adjudicate(g,run('seki'))]){
      assert.equal(res.labels.ownership.length,count);
      const black=res.labels.ownership.filter(v=>v===1).length,white=res.labels.ownership.filter(v=>v===2).length;
      assert.equal(black-white-7.5,res.labels.marginPoints);
      assert.equal((black-white-7.5)/2,res.labels.blackCountingMargin);
    }
    assert.equal(good.labels.marginPoints-small.labels.marginPoints,2);
    const seki=byId('seki'),start=run('seki',[]);
    assert.equal(readFight(g,start,seki.target).status,'seki');
    assert.equal(adjudicate(g,run('seki')).labels.ownership.filter(v=>!v).length,2);
    const ko=byId('ko'), dispute=run('ko',[ko.line[0],-1,-1]);
    assert.deepEqual(adjudicate(g,dispute),{status:'ko',labels:null});
    assert.equal(g.rules.advance(dispute,-2).passes,0);
    const unclear=run('eye-0-1',[-1,-1]);
    assert.deepEqual(adjudicate(g,unclear),{status:'unsettled',labels:null});
    assert.equal(typeof g.rules.advance(unclear,0),'string');
    const round=reportRound([{...seki.record,moves:seki.line},{...ko.record,moves:[ko.line[0],-1,-1]},newRecord(size)]);
    assert.equal(round.excludedFraction,2/3);assert.deepEqual(round.reasons,{ko:1,playing:1});
  });
}

test('同一棋形的尺寸、先后手和旋转归同组；拒绝越界、无气和非法棋谱',()=>{
  const splits=new Map();
  for(const size of [5,7,9])for(const p of problems(cubeBoard(size))){
    assert.equal(splits.get(p.family)??p.split,p.split);splits.set(p.family,p.split);
  }
  const r=newRecord(5);
  for(const patch of [{size:6},{setup:[[0,1],[0,2]]},{setup:[[1000,1]]},{moves:[98]},{moves:[1,1]},{moves:[-1,-1,0]},{moves:[null]}]){
    assert.throws(()=>replay({...r,...patch}));
  }
  const g=cubeBoard(5);
  assert.throws(()=>replay({...r,setup:[[0,1],...g.neighbors[0].map(n=>[n,2])]}),/无气/);
});

test('六面实战棋谱按坐标导入，停手、恢复、原局标记与训练裁判分别保留',()=>{
  for(const size of [5,9]){
    const {points}=cubeBoard(size);
    const game={
      format:'cube-go/1',size,initial:'empty',blackKomiStones:3.75,
      moves:[points[0],'pass','pass','resume',points[12],'pass','pass'],
      dead:[points[0]],confirmed:3,result:'白胜 '+(points.length/2+3.75)+' 子',
      scoreSource:'manual',computerColor:'white',computerModel:{version:'cube 4.2',visits:96}
    };
    const {graph,history,record}=replay(game);
    assert.deepEqual(record.moves,[0,-1,-1,-2,12,-1,-1]);
    assert.deepEqual(history,replay({...newRecord(size),moves:record.moves}).history);
    assert.deepEqual(record.originalGame,{dead:[0],confirmed:3,result:game.result,scoreSource:'manual',
      computerColor:'white',computerModel:game.computerModel});
    assert.equal(adjudicate(graph,history).labels,null);
    assert.deepEqual(replay(JSON.parse(JSON.stringify(record))).history,history);
    const manual={format:game.format,size,initial:'empty',moves:[points[0]],endReason:'manual',result:null};
    assert.equal(replay(manual).record.originalGame.endReason,'manual');
    for(const patch of [{moves:[[0,0,0]]},{moves:[[...points[0],0]]},{moves:[points[0],points[0]]},
      {moves:['resume']},{dead:[points[1]]},{blackKomiStones:0},{format:'cube-gomoku/1'}]){
      assert.throws(()=>replay({...game,...patch}));
    }
  }
});
