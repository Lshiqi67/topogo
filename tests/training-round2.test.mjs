import assert from 'node:assert/strict';
import test from 'node:test';
import {adjudicate,replay} from '../src/training-referee.mjs';
import {round2Openings} from '../training/round2-openings.mjs';
import {arenaStarts} from '../training/round2-arena.mjs';
import {closeEyes} from '../training/round2-close-eyes.mjs';

test('round two reproduces the planned mix of legal unsolved training starts',()=>{
  const starts=round2Openings();
  assert.deepEqual(starts,round2Openings());
  const counts={};
  for(const r of starts){
    const {graph,history}=replay(r);
    assert.equal(history.at(-1).passes,0);
    assert.equal(r.moves.length,r.source==='invasion-response'?1:0);
    if(r.source==='close-endgame'){
      const area=graph.rules.countArea(history[0].board,[]);
      assert.ok(Math.abs(area.black-area.white)<=8);
    }
    counts[r.source]=(counts[r.source]??0)+1;
  }
  assert.deepEqual(counts,{empty:10,'eye-attack':14,'invasion-response':6,'close-endgame':10});
  const first=arenaStarts();
  assert.equal(new Set(first.map(r=>r.moves.join())).size,4);
  for(const r of first){
    const {history}=replay(r);
    assert.equal(r.moves.length,4);
    assert.equal(history.at(-1).board.filter(Boolean).length,4);
  }
});

test('the two recorded resolutions of each competitive straight three certify opposite winners',()=>{
  const cases=closeEyes();
  assert.equal(cases.length,28);
  for(const c of cases.filter(x=>x.turn===2)){
    assert.equal(c.record.split,'evaluation');
    for(const [moves,margin,expected] of [[c.liveLine,c.liveMargin,1],[c.killLine,c.killMargin,2]]){
      const {graph,history}=replay({...c.record,moves});
      const {labels}=adjudicate(graph,history);
      assert.equal(labels.winner,expected);
      assert.equal(labels.marginPoints,margin);
    }
    assert.deepEqual(c.liveLine.slice(0,2),[-1,c.answers[0]]);
    assert.equal(c.killLine[0],c.answers[0]);
  }
});
