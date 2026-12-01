import assert from 'node:assert/strict';
import test from 'node:test';
import {closeTerritoryCases} from '../training/eval-close-territory.mjs';
import {adjudicate,replay} from '../src/training-referee.mjs';

test('every close territory test has two certified continuations with opposite winners',()=>{
  const {positions,ends}=closeTerritoryCases();
  assert.equal(positions.length,36);
  assert.equal(ends.length,24);
  assert.equal(new Set(positions.filter(p=>p.family==='seal').map(p=>JSON.stringify(p.record.setup))).size,12);
  for(let i=0;i<positions.length;i+=3){
    const [seal,entry,dame]=positions.slice(i,i+3);
    const gate=seal.answers[0],capture=entry.record.moves[0],point=dame.answers[0];
    assert.equal(gate,entry.answers[0]);
    const inner=seal.graph.neighbors[gate].find(j=>!seal.history[0].board[j]);
    for(const [position,winLine,lossLine] of [
      [seal,[gate,-1,capture],[capture,gate,inner]],
      [entry,[gate,inner],[-1,gate]],
      [dame,[point],[-1,point]]
    ]){
      const {record}=position;
      assert.equal(record.split,'evaluation');
      const turn=position.history.at(-1).turn;
      for(const [line,winner] of [[winLine,turn],[lossLine,3-turn]]){
        const {graph,history}=replay({...record,moves:[...record.moves,...line,-1,-1]});
        const {labels}=adjudicate(graph,history);
        assert.equal(labels.winner,winner);
        assert.ok([.5,-1.5].includes(labels.marginPoints));
      }
    }
  }
});
