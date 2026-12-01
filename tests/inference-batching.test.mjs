import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {InferenceClient} from '../training/inference.mjs';

test('leaves arriving during inference are batched by board and output type; close drains them',async()=>{
  const client=Object.create(InferenceClient.prototype);
  Object.assign(client,{groups:new Map(),seen:new Set(),stats:{positions:0,batches:0,maxBatch:0},
    pending:[],exited:Promise.resolve(0),child:{stdin:{end(){}}}});
  const first=Promise.withResolvers(),requests=[];
  client.send=async request=>{
    requests.push(request);
    if(request.op==='close')return {};
    if(requests.length===1)await first.promise;
    return {outputs:request.positions.map(position=>[request.size,request.aux,position])};
  };
  const graph={faceSize:5,neighbors:[]},other={faceSize:9,neighbors:[]};
  const leading=client.evaluate(graph,0);
  await nextTurn();
  const pending=[client.evaluate(graph,1),client.evaluate(graph,2),client.evaluate(other,3),
    client.evaluate(graph,4,{aux:true})];
  await nextTurn();
  assert.equal(requests.length,1);
  const closed=client.close();
  await assert.rejects(client.evaluate(graph,5),/closing/);
  first.resolve();
  assert.deepEqual(await leading,[5,false,0]);
  assert.deepEqual(await Promise.all(pending),[[5,false,1],[5,false,2],[9,false,3],[5,true,4]]);
  await closed;
  assert.deepEqual(requests.map(r=>r.positions??r.op),[[0],[1,2],[3],[4],'close']);
  assert.equal(requests.filter(r=>r.neighbors).length,2);
});
