import assert from 'node:assert/strict';
import test from 'node:test';
import {marginBand,tacticalManifest,terminalMetrics} from '../training/round5-diagnostics.mjs';

test('diagnostic positions are fixed, legal, disjoint and equally allocated across the two collections',()=>{
  const a=tacticalManifest(),b=tacticalManifest();
  assert.deepEqual(a,b);
  assert.deepEqual(a.counts,{original:67,variant:67});
  assert.equal(new Set(a.positions.map(p=>p.inputSha256)).size,134);
  const ids=set=>a.positions.filter(p=>p.set===set).map(p=>p.family+'/'+p.id).sort();
  assert.deepEqual(ids('original'),ids('variant'));
  assert.ok(a.positions.every(p=>p.record.split==='evaluation'&&p.record.size===5));
  assert.equal(a.positions.filter(p=>p.provenance.kind==='proper-cube-rotation').length,17);
});
test('terminal diagnostics keep the published margin boundaries and pool empty-point accuracy by point',()=>{
  assert.deepEqual([-5,5.5,25,-25.5,90,-90.5].map(marginBand),['le5','gt5-le25','gt5-le25','gt25-le90','gt25-le90','gt90']);
  const rows=[{marginPoints:2.5,blackMarginEstimate:1.5,blackWinProbability:.7,blackWinTarget:1,emptyCorrect:7,empty:8},
    {marginPoints:-1.5,blackMarginEstimate:2.5,blackWinProbability:.6,blackWinTarget:0,emptyCorrect:2,empty:2}];
  const metrics=terminalMetrics(rows);
  assert.equal(metrics.scoreMAE,2.5);
  assert.equal(metrics.winnerHits,1);
  assert.equal(metrics.emptyAccuracy,.9);
  assert.equal(terminalMetrics([]).scoreMAE,null);
});
