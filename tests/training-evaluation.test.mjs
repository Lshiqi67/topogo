import test from 'node:test';
import assert from 'node:assert/strict';
import {capCases} from '../training/eval-caps.mjs';
import {certifiedCases,evaluationCases,evaluateEnd} from '../training/evaluate.mjs';

test('independent cube evaluation keeps first-move and certified-end suites separate',()=>{
  for(const size of [5,9]){
    const official=evaluationCases().filter(p=>p.size===size);
    assert.equal(official.filter(p=>p.split==='diagnostic').length,14);
    const holdout=official.filter(p=>p.split==='holdout');
    assert.equal(holdout.length,3);
    assert.equal(new Set(holdout.map(p=>p.family)).size,3);
    for(const p of certifiedCases().filter(p=>p.size===size)){
      assert.equal(p.position.passes,1);
      assert.ok(p.position.legal.includes(-1));
      assert.equal(p.labels.ownership.length,p.position.board.length);
    }
  }
});

test('held-out caps match the referee, preserve black komi on inversion, and balance both turn and winner',async()=>{
  const all=capCases();
  for(const size of [5,9]){
    const subset=all.filter(p=>p.size===size);
    assert.equal(subset.length,24);
    assert.equal(new Set(subset.map(p=>p.geometry)).size,12);
    assert.equal(subset.filter(p=>p.labels.winner===1).length,12);
    assert.equal(subset.filter(p=>p.position.turn===1).length,12);
    assert.equal(subset.filter(p=>p.position.turn===p.labels.winner).length,12);
    for(let i=0;i<subset.length;i+=2){
      const [a,b]=subset.slice(i,i+2);
      assert.equal(a.geometry,b.geometry);
      assert.equal(a.labels.marginPoints+b.labels.marginPoints,-15);
      assert.deepEqual(a.position.board.map(v=>v?3-v:0),b.position.board);
    }
    for(const p of subset.slice(0,2)){
      const mock=async()=>({
        score:p.labels.marginPoints*(p.position.turn===1?1:-1),
        value:p.labels.winner===p.position.turn?1:-1,
        ownership:p.labels.ownership.map(c=>[0,1,2].map(i=>Number(i===c)))
      });
      const row=await evaluateEnd(p,mock);
      assert.equal(row.marginPoints,row.blackMarginEstimate);
      assert.equal(row.ownershipCorrect,row.points);
      assert.equal(row.emptyCorrect,row.empty);
      assert.equal(row.blackWinProbability,row.blackWinTarget);
    }
  }
});
