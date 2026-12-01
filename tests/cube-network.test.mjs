import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import '../assets/cube-4.2.js';
import {createCubeNetwork} from '../src/cube-network.mjs';
import {cubeBoard} from '../src/practice-boards.mjs';
import {replay} from '../src/training-referee.mjs';
import {encodePosition} from '../training/search.mjs';

test('cube 4.2 browser policy and value match PyTorch on empty, passed and ko positions',async()=>{
  const graph=cubeBoard(5);
  const infer=await createCubeNetwork(globalThis.topogoCubeWeights,graph);
  const cases=JSON.parse(readFileSync(new URL('cube-4.2-reference.json',import.meta.url)));
  for(const {record,value,policy} of cases){
    const position=encodePosition(graph,replay(record).history);
    const actual=infer(position);
    assert.ok(Math.abs(actual.value-value)<1e-4);
    assert.equal(actual.policy.length,99);
    for(const [i,p] of policy.entries())assert.ok(Math.abs(actual.policy[i]-p)<1e-4);
  }
});
