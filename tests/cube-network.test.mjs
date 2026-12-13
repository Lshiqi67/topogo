import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {cubeModel,cubeR5B} from '../src/cube-models.mjs';
import {loadCubeWeights} from '../src/cube-opponent.mjs';
import {createCubeNetwork} from '../src/cube-network.mjs';
import {cubeBoard} from '../src/practice-boards.mjs';
import {replay} from '../src/training-referee.mjs';
import {encodePosition} from '../training/search.mjs';

const assets=new Map();
for(const model of [cubeModel,cubeR5B]){
  await import('../assets/'+model.asset);
  const asset=globalThis.topogoCubeWeights;
  assets.set(model,asset);
  test(model.version+' browser policy and value match PyTorch on empty, passed and ko positions',async()=>{
    const graph=cubeBoard(5);
    const infer=await createCubeNetwork(asset,graph);
    const file=model.asset.replace('.js','-reference.json');
    const cases=JSON.parse(readFileSync(new URL(file,import.meta.url)));
    for(const {record,value,policy} of cases){
      const position=encodePosition(graph,replay(record).history);
      const actual=infer(position);
      assert.ok(Math.abs(actual.value-value)<1e-4);
      assert.equal(actual.policy.length,99);
      for(const [i,p] of policy.entries())assert.ok(Math.abs(actual.policy[i]-p)<1e-4);
    }
  });
}

test('model downloads cache independently and a bad payload can be retried',async t=>{
  const requests=[];
  globalThis.document={
    createElement:()=>({remove(){}}),
    getElementById:()=>true,
    head:{append:script=>requests.push(script)}
  };
  t.after(()=>{delete globalThis.document;delete globalThis.topogoCubeWeights;});
  const standard=loadCubeWeights();
  const challenge=loadCubeWeights(cubeR5B);
  assert.equal(loadCubeWeights(cubeModel),standard);
  assert.deepEqual(requests.map(script=>script.src),['./assets/cube-4.2.js','./assets/cube-r5b.js']);
  globalThis.topogoCubeWeights={...assets.get(cubeR5B),weights:'bad'};
  requests[1].onload();
  globalThis.topogoCubeWeights=assets.get(cubeModel);
  requests[0].onload();
  await assert.rejects(challenge,/权重校验失败/);
  assert.equal(await standard,assets.get(cubeModel));
  const retry=loadCubeWeights(cubeR5B);
  globalThis.topogoCubeWeights=assets.get(cubeR5B);
  requests[2].onload();
  assert.equal(await retry,assets.get(cubeR5B));
  assert.equal(loadCubeWeights(),standard);
});
