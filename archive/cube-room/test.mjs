import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {roomApi,replay} from './room.mjs';
import {points,countArea} from './rules.mjs';

test('two seats, spectator, conflicting requests, cross-edge capture, consent, reconnect and final record',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./migrations/0000_rooms.sql',import.meta.url),'utf8'));
  const adapter={prepare(sql){const s=db.prepare(sql);return {bind(...args){return {first:()=>s.get(...args),run:()=>({meta:s.run(...args)})};}};}};
  const black='a'.repeat(48),white='b'.repeat(48),guest='c'.repeat(48),id='1'.repeat(24);
  const url='https://example.test/api/rooms/'+id;
  async function call(who,input,suffix=''){
    const req=new Request(url+suffix,{method:input?'POST':'GET',headers:{'content-type':'application/json','x-cube-seat':who},body:input&&JSON.stringify(input)});
    const r=await roomApi(req,adapter);
    return {status:r.status,data:r.status===204?null:await r.json()};
  }
  let snapshot=(await call(black,{type:'create'})).data;
  async function act(who,type,extras={}){
    const r=await call(who,{type,revision:snapshot.revision,...extras});
    assert.equal(r.status,200,r.data?.error);snapshot=r.data;
  }
  await act(white,'join');
  assert.equal(snapshot.seat,2);
  assert.equal((await call(guest)).data.seat,0);
  assert.equal((await call(guest,{type:'pass',revision:snapshot.revision})).status,403);
  assert.equal((await call(white,{type:'pass',revision:snapshot.revision})).status,409);
  const pt=(...p)=>points.findIndex(x=>x.join()===p.join());
  const moves=[[4,1,4],[4,2,4],[4,3,4],[4,0,2],[3,2,4],[4,2,1],[4,2,3]].map(p=>pt(...p));
  const input={type:'play',point:moves[0],revision:snapshot.revision};
  const results=await Promise.all([call(black,input),call(black,input)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  snapshot=(await call(black)).data;
  for(let i=1;i<moves.length;i++)await act(i%2?white:black,'play',{point:moves[i]});
  assert.equal(replay(snapshot.moves).at(-1).taken,1);
  await act(black,'undo');
  assert.equal((await call(black,{type:'accept',revision:snapshot.revision})).status,409);
  await act(white,'decline');
  await act(black,'undo');await act(white,'accept');
  assert.equal(replay(snapshot.moves).at(-1).board[moves[1]],2);
  await act(black,'play',{point:moves[6]});
  await act(white,'pass');await act(black,'pass');
  await act(white,'confirm');await act(black,'mark',{point:moves[0]});
  assert.equal(snapshot.confirmed,0);
  await act(white,'resume');
  assert.equal(replay(snapshot.moves).at(-1).turn,2);assert.deepEqual(snapshot.dead,[]);
  await act(white,'pass');await act(black,'pass');await act(black,'mark',{point:moves[5]});
  await act(black,'confirm');await act(white,'confirm');
  const stored=(await call(guest)).data;
  assert.equal(stored.result,countArea(replay(stored.moves).at(-1).board,stored.dead).result);
  assert.equal((await call(black)).data.seat,1);
  assert.equal((await call(guest,undefined,'?since='+stored.revision)).status,204);
  assert.equal((await call(black,{type:'resume',revision:snapshot.revision})).status,409);
  assert.ok(!('black' in stored)&&!('white' in stored));
  db.close();
});
