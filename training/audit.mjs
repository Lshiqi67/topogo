import assert from 'node:assert/strict';
import {createReadStream} from 'node:fs';
import {readdir,readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replay,adjudicate} from '../src/training-referee.mjs';

export async function auditRound(dir,budget){
  assert.ok(Number.isInteger(budget)&&budget>0,'simulation budget');
  const files=(await readdir(join(dir,'records'))).filter(f=>f.endsWith('.json')).sort();
  assert.ok(files.length,'empty self-play output');
  const games=new Map(),bySource={},certifiedByColor={black:0,white:0,draw:0};
  const graphData=JSON.parse(await readFile(join(dir,'graphs.json'),'utf8'));
  let samples=0,labeledSamples=0;
  for(const file of files){
    const rec=JSON.parse(await readFile(join(dir,'records',file),'utf8'));
    assert.ok(typeof rec.gameId==='string'&&!games.has(rec.gameId),'duplicate or missing game ID');
    // Existing M1/M2 archives predate refereeVersion and used the first referee.
    const {graph,history}=replay(rec),end=adjudicate(graph,history,rec.refereeVersion??1);
    const cert=end.labels!==null;
    assert.deepEqual(rec.end.labels,end.labels,'stored terminal labels disagree with replay');
    assert.deepEqual(rec.end.dead??[],end.dead??[],'stored dead stones disagree with replay');
    assert.equal(rec.end.status,end.status==='playing'?'move-limit':end.status);
    const stored=graphData[String(rec.size)];
    assert.deepEqual(stored.neighbors,graph.neighbors);
    assert.deepEqual(stored.points,graph.points);
    const s=bySource[rec.source]??={games:0,certified:0,moves:0,samples:0,labeledSamples:0,excluded:{}};
    s.games++;s.moves+=rec.moves.filter(i=>i!==-2).length;
    if(cert){s.certified++;certifiedByColor[['draw','black','white'][end.labels.winner]]++;}
    else s.excluded[rec.end.status]=(s.excluded[rec.end.status]??0)+1;
    games.set(rec.gameId,{rec,graph,history,labels:end.labels,seen:new Set()});
  }
  for await(const line of createInterface({input:createReadStream(join(dir,'samples.jsonl')),crlfDelay:Infinity})){
    if(!line.trim())continue;
    const row=JSON.parse(line),entry=games.get(row.gameId);
    assert.ok(entry,'sample has no corresponding game');
    const {rec,graph,history,labels,seen}=entry;
    assert.ok(Number.isInteger(row.ply)&&row.ply>=0&&row.ply<rec.moves.length&&!seen.has(row.ply),'bad/duplicate ply');
    assert.notEqual(rec.moves[row.ply],-2,'resume is not a training action');
    seen.add(row.ply);
    const state=history[row.ply],stack=history.slice(Math.max(0,row.ply-1),row.ply+1);
    const legal=[-1];let ko=-1;
    for(let j=0;j<state.board.length;j++)if(!state.board[j]){
      const next=graph.rules.advance(stack,j);
      if(typeof next!=='string')legal.push(j);
      else if(next.includes('劫'))ko=j;
    }
    assert.equal(row.size,rec.size);
    assert.deepEqual(row.board,[...state.board]);
    assert.equal(row.turn,state.turn);assert.equal(row.passes,state.passes);
    assert.equal(row.ko,ko);assert.equal(row.move,rec.moves[row.ply]);
    assert.deepEqual(row.recent,rec.moves.slice(0,row.ply).filter(m=>m!==-2).slice(-5).reverse());
    assert.deepEqual([...row.legal].sort((a,b)=>a-b),legal);
    const visits=new Map(row.visits);
    assert.equal(visits.size,row.visits.length);
    assert.deepEqual([...visits.keys()].sort((a,b)=>a-b),legal);
    assert.equal(row.visits.reduce((sum,[m,n])=>{
      assert.ok(legal.includes(m)&&Number.isInteger(n)&&n>=0);
      return sum+n;
    },0),budget,'visits do not match search budget');
    assert.ok(visits.get(rec.moves[row.ply])>0,'played action had no search visit');
    samples++;bySource[rec.source].samples++;
    if(labels){
      const sign=row.turn===1?1:-1;
      assert.equal(row.value,labels.winner===0?0:row.turn===labels.winner?1:-1);
      assert.equal(row.score,sign*labels.marginPoints);
      assert.deepEqual(row.ownership,labels.ownership);
      labeledSamples++;bySource[rec.source].labeledSamples++;
    }else{
      assert.equal(row.value,null);assert.equal(row.score,null);assert.equal(row.ownership,null);
    }
  }
  for(const {seen,rec} of games.values())assert.equal(seen.size,rec.moves.slice(rec.openingPlies??0).filter(m=>m!==-2).length,
    rec.gameId+' missing training rows');
  return {games:games.size,samples,labeledSamples,certifiedByColor,bySource};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  console.log(JSON.stringify(await auditRound(process.argv[2],Number(process.argv[3])),null,2));
}
