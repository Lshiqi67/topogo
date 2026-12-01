import assert from 'node:assert/strict';
import test from 'node:test';
import {cubeBoard} from '../src/practice-boards.mjs';
import {problems} from '../src/training-problems.mjs';
import {replay} from '../src/training-referee.mjs';
import {encodePosition} from '../training/search.mjs';
import {tacticalFamilies} from '../training/round5-branches.mjs';

const graph=cubeBoard(5);

test('extracts weak chains and seam connections from cube reference problems',()=>{
  for(const id of ['connect','race']){
    const problem=problems(graph).find(p=>p.id===id);
    const row=encodePosition(graph,replay(problem.record).history),point=problem.answers[0];
    const facts=tacticalFamilies(graph,row,point);
    if(id==='connect'){
      const sides=facts['seam-connection'].acrossFaces;
      assert.equal(sides.length,2);
      assert.ok(sides.every(p=>graph.neighbors[point].includes(p)));
      assert.ok(sides.every(p=>Math.abs(graph.points[p][0])!==2||Math.abs(graph.points[p][2])!==2));
    }else{
      const race=facts['shared-liberties'];
      assert.equal(race.friendlyLiberties.length,3);
      assert.equal(race.enemyLiberties.length,2);
      for(const liberties of [race.friendlyLiberties,race.enemyLiberties])assert.ok(liberties.includes(point));
    }
    assert.deepEqual(tacticalFamilies(graph,{...row,legal:[]},point),{});
  }
});

test('gate detects a two-point pocket and rejects a leaking boundary',()=>{
  const at=(x,y,z)=>graph.points.findIndex(p=>p[0]===x&&p[1]===y&&p[2]===z);
  const gate=at(0,0,2),pocket=[at(1,0,2),at(1,1,2)];
  const board=Array(graph.points.length).fill(0);
  for(const p of pocket)for(const q of graph.neighbors[p])if(q!==gate&&!pocket.includes(q))board[q]=1;
  board[at(-1,0,-2)]=2;
  const row={turn:1,board,legal:[gate]};
  assert.deepEqual(tacticalFamilies(graph,row,gate)['territory-gate'],{enclosedEmptyPoints:2});
  board[at(1,-1,2)]=0;
  assert.equal(tacticalFamilies(graph,row,gate)['territory-gate'],undefined);
});
