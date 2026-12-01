import assert from 'node:assert/strict';
import test from 'node:test';
import {scoreUtility} from '../training/round6-score-search.mjs';

test('score utility respects side to move, scaling and the disabled setting',()=>{
  for(const v of [-1,-.8,0,.2,1])for(const margin of [-105.5,-.5,.5,90.5]){
    const mixed=scoreUtility(v,margin,.05,15);
    assert.ok(Math.abs(mixed)<=1);
    assert.ok(Math.abs(mixed+scoreUtility(-v,-margin,.05,15))<1e-12);
    assert.equal(scoreUtility(v,margin,0,15),v);
    assert.ok(scoreUtility(v,margin+1,.05,15)>mixed);
  }
  assert.throws(()=>scoreUtility(0,NaN,.05,15));
});
