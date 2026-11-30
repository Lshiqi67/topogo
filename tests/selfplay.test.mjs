import assert from 'node:assert/strict';
import test from 'node:test';
import {cubeBoard} from '../src/practice-boards.mjs';
import {adjudicate,newRecord,replay} from '../src/training-referee.mjs';
import {problems} from '../src/training-problems.mjs';
import {encodePosition,pickMove,searchPosition,seeded} from '../training/search.mjs';
import {playTrainingGame} from '../training/selfplay.mjs';

function legalParity(graph,history){
  const p=encodePosition(graph,history),moves=[];
  for(let j=0;j<p.board.length;j++)if(typeof graph.rules.advance(history,j)!=='string')moves.push(j);
  assert.deepEqual(p.legal,[...moves,-1]);
  return p;
}

test('every legal move remains accessible on random walks, including simple ko and pass',()=>{
  for(const size of [5,7,9]){
    const graph=cubeBoard(size),stack=[graph.rules.fresh()],random=seeded(12345);
    for(let i=0;i<50;i++){
      const {legal}=legalParity(graph,stack);
      const next=graph.rules.advance(stack,legal[Math.floor(random()*legal.length)]);
      stack.push(next);
      if(next.passes===2)stack.push(graph.rules.advance(stack,-2));
    }
    const ko=problems(graph).find(p=>p.id==='ko');
    const game=replay({...ko.record,moves:[ko.line[0]]});
    assert.equal(legalParity(graph,game.history).ko,ko.target);
  }
});

function passModel(graph,position){
  const policy=new Array(position.board.length+1).fill(0);
  policy[policy.length-1]=1;
  return {policy,value:0};
}
test('evaluation openings are rejected before search; training metadata survives generation',async()=>{
  const source='custom-opening',family='enclosure';
  const opening={...newRecord(5),source,family};
  const args={gameId:'split-test',seed:17,visits:1,maxResumes:0,maxPlies:1};
  for(const split of ['holdout','diagnostic','evaluation','auxiliary']){
    await assert.rejects(playTrainingGame({...args,opening:{...opening,split},
      evaluate:()=>assert.fail('held-out opening reached inference')}),/cannot be used for training/);
  }
  for(const start of [opening,{...opening,split:'train'}]){
    const {record,samples}=await playTrainingGame({...args,opening:start,evaluate:passModel});
    for(const row of [record,...samples])assert.deepEqual([row.source,row.family,row.split],[source,family,'train']);
  }
});
test('disputed games resume and keep policy data while withholding every terminal label',async()=>{
  const opening=newRecord(5);
  const {record,samples,resumes}=await playTrainingGame({opening,gameId:'test',seed:40,visits:1,maxResumes:1,
    maxPlies:8,evaluate:passModel});
  assert.deepEqual(record.moves,[-1,-1,-2,-1,-1]);
  assert.equal(resumes,1);assert.equal(record.end.status,'unsettled');
  assert.deepEqual(samples.map(s=>s.ply),[0,1,3,4]);
  assert.ok(samples.every(s=>s.ownership===null&&s.value===null&&s.score===null));
  for(const s of samples){
    assert.deepEqual(s.visits.map(([j])=>j),s.legal);
    assert.equal(s.visits.reduce((a,[,n])=>a+n,0),1);
  }
});

test('training labels use absolute ownership and side-to-play score, only after certification',async()=>{
  const graph=cubeBoard(5),p=problems(graph).find(p=>p.id==='seki');
  const {record,samples}=await playTrainingGame({opening:p.record,gameId:'seki-test',seed:67,visits:1,
    maxResumes:1,maxPlies:12,evaluate:passModel});
  const result=adjudicate(graph,replay(record).history);
  assert.equal(result.status,'seki');
  assert.equal(samples.length,2);
  assert.ok(samples[0].value!==0);assert.equal(samples[0].value,-samples[1].value);
  assert.equal(samples[0].score,result.labels.marginPoints);assert.equal(samples[1].score,-samples[0].score);
  assert.deepEqual(samples[0].ownership,samples[1].ownership);
});

test('PUCT alternates perspective and accumulates exactly the specified number of visits',async()=>{
  const graph=cubeBoard(5),history=[graph.rules.fresh()];
  const good=11,bad=12,random=seeded(5);
  const evaluate=p=>{
    const policy=Array(p.board.length+1).fill(0);
    if(!p.ply){policy[good]=.5;policy[bad]=.5;}
    else policy[p.board.length]=1;
    // Black is favoured in every descendant of the good root move.
    const value=p.ply?(p.board[good]===1?1:-1)*(p.turn===1?1:-1):0;
    return {policy,value};
  };
  const result=await searchPosition({graph,history,evaluate,visits:12,random,noise:false});
  assert.equal(result.visits.reduce((a,[,n])=>a+n,0),12);
  assert.equal(pickMove(result.visits,random,0),good);
  assert.equal(result.visits.length,graph.points.length+1);
});
