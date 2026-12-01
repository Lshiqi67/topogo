import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {cubeBoard} from '../src/practice-boards.mjs';
import {newRecord,replay} from '../src/training-referee.mjs';
import {auditRound} from './audit.mjs';
import {InferenceClient} from './inference.mjs';
import {encodePosition,pickMove,searchPosition,seeded} from './search.mjs';
import {playTrainingGame} from './selfplay.mjs';

const rootBudget=192,branchBudget=48,seed=510000;
const r4='training-runs/m2-round4',checkpoint=join(r4,'batch2.pt');
const checkpointSha='5aa1e8fd9aa3f9cba6c08bb8aba95158225668b0b27826ed813f921d8933cc73';
const sourceSha={batch1:'dd4d7d40c6943a25ddbbec24a76a501efdbcd832493eb0ae69f4dfd55b4ccae4',
  batch2:'63cde4c45b093ae5bba110f8dad94659d5307472336e473951d87a3e81f0641c'};
const families=['seam-connection','shared-liberties','territory-gate'];
const jsonLines=rows=>rows.map(r=>JSON.stringify(r)+'\n').join('');
const sha=b=>createHash('sha256').update(b).digest('hex');
const original=r=>join(r4,'batch'+r.batch,'records',r.gameId+'.json');
const sourceName=r=>'batch'+r.batch+'-'+r.gameId+'.json';

function chainAt(graph,board,point,chains){
  if(!chains[point]){
    const {stones}=graph.rules.group(board,point);
    const liberties=new Set();
    for(const p of stones)for(const n of graph.neighbors[p])if(!board[n])liberties.add(n);
    const chain={stones,liberties};
    for(const p of stones)chains[p]=chain;
  }
  return chains[point];
}

// Is this point the only neck to an empty pocket bordered entirely by the mover?
// Flood from each still empty adjacent point with the candidate blocked.
function pocketAt(graph,board,point,turn){
  const seen=new Set([point]);
  const areas=[];
  for(const n of graph.neighbors[point]){
    if(board[n]||seen.has(n))continue;
    let enemy=false,friendly=false;
    const region=[n];seen.add(n);
    for(const a of region)for(const b of graph.neighbors[a]){
      if(board[b]===3-turn)enemy=true;
      else if(board[b]===turn)friendly=true;
      else if(!seen.has(b)){seen.add(b);region.push(b);}
    }
    areas.push({size:region.length,ours:friendly&&!enemy,enemy});
  }
  const pocket=areas.find(a=>a.ours&&a.size>=2);
  return pocket&&areas.some(a=>a.enemy)?pocket.size:0;
}

export function tacticalFamilies(graph,row,point,chains=[]){
  const {turn,board}=row,adj=graph.neighbors[point];
  if(board[point]||!row.legal.includes(point))return {};
  const friends=[...new Set(adj.filter(n=>board[n]===turn).map(n=>chainAt(graph,board,n,chains)))];
  const enemies=[...new Set(adj.filter(n=>board[n]===3-turn).map(n=>chainAt(graph,board,n,chains)))];
  const facts={};
  const seamAxes=graph.points[point].map((v,i)=>Math.abs(v)===2?i:-1).filter(i=>i>=0);
  if(seamAxes.length===2&&friends.length>=2&&friends.some(c=>c.liberties.size<=3)){
    const [a,b]=seamAxes;
    const sideA=adj.find(n=>Math.abs(graph.points[n][a])<2&&board[n]===turn);
    const sideB=adj.find(n=>Math.abs(graph.points[n][b])<2&&board[n]===turn);
    if(sideA!==undefined&&sideB!==undefined&&chains[sideA]!==chains[sideB])
      facts['seam-connection']={acrossFaces:[sideA,sideB],friendLiberties:friends.map(c=>c.liberties.size)};
  }
  const weakFriend=friends.find(c=>c.liberties.size<=3&&c.stones.size>=2);
  const weakEnemy=enemies.find(c=>c.liberties.size<=3&&c.stones.size>=2);
  if(weakFriend&&weakEnemy)facts['shared-liberties']={friendlyChain:[...weakFriend.stones],enemyChain:[...weakEnemy.stones],
    friendlyLiberties:[...weakFriend.liberties],enemyLiberties:[...weakEnemy.liberties]};
  if(friends.length&&enemies.every(c=>c.liberties.size>1)&&adj.filter(n=>!board[n]).length>=2){
    const pocket=pocketAt(graph,board,point,turn);
    if(pocket)facts['territory-gate']={enclosedEmptyPoints:pocket};
  }
  return facts;
}

async function selectRoots(){
  const graph=cubeBoard(5),random=seeded(seed),pools=Object.fromEntries(families.map(f=>[f,[]]));
  const sources={};
  for(const batch of [1,2]){
    const dir=join(r4,'batch'+batch),samplesPath=join(dir,'samples.jsonl');
    const info=JSON.parse(await readFile(join(dir,'summary.json'),'utf8'));
    assert.equal(info.config.visits,48);
    sources['batch'+batch]={samplesSha256:sha(await readFile(samplesPath)),config:info.config,games:info.games};
    assert.equal(sources['batch'+batch].samplesSha256,sourceSha['batch'+batch]);
    const games=new Map();
    for await(const line of createInterface({input:createReadStream(samplesPath),crlfDelay:Infinity})){
      if(!line.trim())continue;
      const row=JSON.parse(line);
      assert.equal(row.source,'empty');assert.equal(row.split,'train');
      if(row.ply<20||row.ply>140||row.passes!==0)continue;
      const moves=row.visits.filter(([p,n])=>p>=0&&n>=2).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
      if(moves.length<2)continue;
      const cache=[];
      for(const [move,visits] of moves.slice(0,4)){
        const facts=tacticalFamilies(graph,row,move,cache);
        for(const [family,evidence] of Object.entries(facts)){
          const key=row.gameId+'/'+family+'/'+row.turn;
          const item={batch,gameId:row.gameId,ply:row.ply,turn:row.turn,family,evidence,moves:[move,moves.find(([p])=>p!==move)[0]],
            sourceVisits:[visits,moves.find(([p])=>p!==move)[1]],rank:random()};
          // Uniform reservoir within each game/family/side prevents long games dominating.
          if(!games.has(key)||item.rank<games.get(key).rank)games.set(key,item);
        }
      }
    }
    for(const item of games.values()){item.rank=random();pools[item.family].push(item);}
  }
  for(const candidates of Object.values(pools))candidates.sort((a,b)=>a.rank-b.rank);
  const roots=[],used=new Set();
  // Allocate scarce frame types first, then ensure equal mover colours in each family.
  const order=families.slice().sort((a,b)=>pools[a].length-pools[b].length);
  for(let slot=0;slot<10;slot++)for(const family of order){
    const item=pools[family].find(x=>x.turn===slot%2+1&&!used.has(x.batch+'/'+x.gameId));
    assert.ok(item,'Not enough distinct '+family+' roots for slot '+slot);
    used.add(item.batch+'/'+item.gameId);
    const raw=await readFile(original(item));
    const g=JSON.parse(raw);
    assert.equal(g.source,'empty');assert.equal(g.split,'train');assert.equal(g.openingPlies,0);
    const {rank,...spec}=item;
    const prefix=g.moves.slice(0,item.ply);
    const {history}=replay({...newRecord(5),moves:prefix});
    assert.equal(history.at(-1).turn,item.turn);
    for(const move of item.moves)assert.equal(typeof graph.rules.advance(history,move),'object');
    roots.push({...spec,id:'root-'+String(roots.length+1).padStart(2,'0'),sourceRecordSha256:sha(raw),prefix});
  }
  return {roots,sources,candidatePool:Object.fromEntries(families.map(f=>[f,pools[f].length]))};
}

export async function copyBranchSources(out,roots){
  await mkdir(join(out,'sources'));
  for(const r of roots){
    const raw=await readFile(original(r));
    assert.equal(sha(raw),r.sourceRecordSha256);
    await writeFile(join(out,'sources',sourceName(r)),raw,{flag:'wx'});
  }
}

// Verify the published files without a model or GPU. auditRound checks all
// continuation targets against the full replay, including ko, resumes and scoring.
export async function auditBranches(out){
  const json=async file=>JSON.parse(await readFile(join(out,file),'utf8'));
  const manifest=await json('roots.json'),{roots,sources}=manifest;
  assert.equal(manifest.seed,seed);
  for(const [name,expected] of Object.entries(sourceSha))assert.equal(sources[name].samplesSha256,expected);
  assert.equal(roots.length,30);
  for(const f of families)for(const turn of [1,2])assert.equal(roots.filter(r=>r.family===f&&r.turn===turn).length,5);
  const continuation=await auditRound(out,branchBudget);
  const saved=await json('summary.json');
  assert.equal(saved.model.checkpointSha256,checkpointSha);
  const rootLines=await readFile(join(out,'root-policy.jsonl'),'utf8');
  const rootRows=rootLines.trimEnd().split('\n').map(s=>JSON.parse(s));
  assert.equal(rootRows.length,roots.length);
  assert.equal(new Set(roots.map(sourceName)).size,roots.length);
  assert.equal(continuation.games,2*roots.length);
  for(const [i,r] of roots.entries()){
    const source=await readFile(join(out,'sources',sourceName(r)));
    assert.equal(sha(source),r.sourceRecordSha256);
    const record=JSON.parse(source);
    assert.equal(record.source,'empty');assert.equal(record.split,'train');
    assert.deepEqual(record.moves.slice(0,r.ply),r.prefix);
    const {graph,history}=replay({...newRecord(5),moves:r.prefix});
    const pos=encodePosition(graph,history),row=rootRows[i];
    assert.equal(row.gameId,r.id);assert.equal(row.family,r.family);assert.equal(row.source,'root-search');
    assert.equal(row.split,'train');assert.equal(row.size,5);
    for(const [key,val] of Object.entries(pos))assert.deepEqual(row[key],val);
    for(const key of ['score','ownership','value'])assert.equal(row[key],null);
    assert.ok(row.visits.every(([,n])=>Number.isInteger(n)&&n>=0));
    assert.equal(row.visits.reduce((a,[,n])=>a+n,0),rootBudget);
    assert.deepEqual([...row.legal].sort((a,b)=>a-b),row.visits.map(([m])=>m).sort((a,b)=>a-b));
    assert.equal(new Map(row.visits).get(row.move),Math.max(...row.visits.map(([,n])=>n)));
    const evidence=tacticalFamilies(graph,row,r.moves[0])[r.family];
    if(r.family==='shared-liberties'){
      // A chain may first be reached from a different stone when other candidates
      // have already populated the cache. Membership, including liberties, is invariant.
      for(const key of ['friendlyChain','enemyChain','friendlyLiberties','enemyLiberties'])
        assert.deepEqual([...evidence[key]].sort((a,b)=>a-b),[...r.evidence[key]].sort((a,b)=>a-b));
    }else assert.deepEqual(evidence,r.evidence);
    assert.equal(new Set(r.moves).size,2);assert.equal(r.moves.length,2);
    for(const [arm,move] of r.moves.entries()){
      const g=await json('records/'+r.id+'-'+(arm+1)+'.json');
      assert.equal(g.seed,seed+i+1);assert.equal(g.branch.arm,arm+1);
      assert.equal(g.split,'train');assert.equal(g.source,'paired-branch');assert.equal(g.family,r.family);
      assert.equal(g.branch.root,r.id);assert.equal(g.branch.sourceRecordSha256,sha(source));
      assert.equal(g.branch.forcedMove,move);
      assert.deepEqual(g.moves.slice(0,g.openingPlies),[...r.prefix,move]);
    }
  }
  const prefixById=new Map(roots.flatMap(r=>r.moves.map((m,i)=>[r.id+'-'+(i+1),r.prefix.length+1])));
  const samples=await readFile(join(out,'samples.jsonl'),'utf8');
  for(const line of samples.trimEnd().split('\n')){
    const row=JSON.parse(line);assert.ok(row.ply>=prefixById.get(row.gameId));
    assert.equal(row.split,'train');assert.equal(row.source,'paired-branch');
  }
  const training=await readFile(join(out,'training.jsonl'),'utf8');
  assert.equal(sha(training),sha(samples+rootLines));
  const rootSimulations=roots.length*rootBudget,continuationSimulations=continuation.samples*branchBudget;
  assert.equal(saved.rootSimulations,rootSimulations);assert.equal(saved.continuationSimulations,continuationSimulations);
  return {...continuation,rootPolicySamples:roots.length,trainingRows:continuation.samples+roots.length,
    uniqueSourceGames:roots.length,rootSimulations,continuationSimulations,totalSimulations:rootSimulations+continuationSimulations,
    trainingSha256:sha(training)};
}

async function run(koala,out){
  const {roots,sources,candidatePool}=await selectRoots();
  assert.equal(sha(await readFile(checkpoint)),checkpointSha);
  await mkdir(out);await mkdir(join(out,'records'));
  const graph=cubeBoard(5);
  const put=(name,obj)=>writeFile(join(out,name),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
  await put('roots.json',{seed,sources,candidatePool,roots});
  await copyBranchSources(out,roots);
  await put('graphs.json',{'5':{points:graph.points,neighbors:graph.neighbors}});
  const client=new InferenceClient({koala,checkpoint,device:'cuda'});
  const evaluate=(g,p)=>client.evaluate(g,p);
  let start=Date.now();
  try{
    const model=await client.info();assert.equal(model.checkpointSha256,checkpointSha);
    const rootRows=await Promise.all(roots.map(async (r,i)=>{
      const opening={...newRecord(5),moves:r.prefix};
      const random=seeded(seed+1000+i);
      const {history}=replay(opening);
      const s=await searchPosition({graph,history,visits:rootBudget,random,noise:false,evaluate:p=>evaluate(graph,p)});
      return {size:5,gameId:r.id,source:'root-search',family:r.family,split:'train',...s.position,visits:s.visits,
        move:pickMove(s.visits,random,0),value:null,score:null,ownership:null};
    }));
    await writeFile(join(out,'root-policy.jsonl'),jsonLines(rootRows),{flag:'wx'});
    console.log('Selected',roots.length,'roots; deep root search complete.');
    const games=await Promise.all(roots.flatMap((r,i)=>r.moves.map(async (move,side)=>{
      const opening={...newRecord(5),split:'train',source:'paired-branch',family:r.family,moves:[...r.prefix,move]};
      // Matched random seed in both arms; temperature and noise follow the ordinary training generator.
      const params={opening,gameId:r.id+'-'+(side+1),seed:seed+i+1,visits:branchBudget,maxPlies:294,
        maxResumes:2,evaluate};
      const game=await playTrainingGame(params);
      game.record.branch={root:r.id,arm:side+1,forcedMove:move,sourceRecordSha256:r.sourceRecordSha256};
      await writeFile(join(out,'records',game.record.gameId+'.json'),JSON.stringify(game.record)+'\n',{flag:'wx'});
      return game;
    })));
    const rows=games.flatMap(g=>g.samples),lines=jsonLines(rows),info=await client.info();
    assert.equal(info.checkpointSha256,checkpointSha);
    await writeFile(join(out,'samples.jsonl'),lines,{flag:'wx'});
    await writeFile(join(out,'training.jsonl'),lines+jsonLines(rootRows),{flag:'wx'});
    const comparisons=roots.map((r,i)=>{
      const arms=games.slice(2*i,2*i+2).map(({record,samples})=>({game:record.gameId,move:record.branch.forcedMove,
        decisions:samples.length,status:record.end.status,margin:record.end.labels?.marginPoints??null,
        winner:record.end.labels?.winner??null}));
      const comparable=arms.every(a=>a.winner!==null);
      return {root:r.id,family:r.family,turn:r.turn,arms,
        oppositeWinners:comparable?arms[0].winner!==arms[1].winner:null};
    });
    const continuationSimulations=rows.length*branchBudget,rootSimulations=rootRows.length*rootBudget;
    await put('summary.json',{schema:'topogo-round5-branches/1',seed,model,rootBudget,branchBudget,maxPlies:294,
      maxResumes:2,roots:roots.length,games:games.length,resumes:games.reduce((s,g)=>s+g.resumes,0),
      samples:rows.length,rootPolicySamples:rootRows.length,certified:games.filter(g=>g.record.end.labels).length,
      rootSimulations,continuationSimulations,totalSimulations:rootSimulations+continuationSimulations,
      elapsedSeconds:(Date.now()-start)/1000,inference:client.stats,comparisons});
    const audit=await auditBranches(out);
    await put('audit.partial',audit);
    await rename(join(out,'audit.partial'),join(out,'audit.json'));
    console.log('Audited',audit.games,'games;',audit.samples,'continuation rows;',rootRows.length,'deep root rows.');
  }finally{await client.close();}
}
async function auditSelection(out){
  const manifest=JSON.parse(await readFile(join(out,'roots.json'),'utf8'));
  const actual=await selectRoots();
  assert.deepEqual(manifest,{seed,...actual});
  console.log('Reproduced',actual.roots.length,'root selections from both R4 self-play files.');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [koala,out]=process.argv.slice(2);
  if(!koala||!out)throw Error('Usage: node training/round5-branches.mjs KOALA NEW_OUTPUT');
  const action=koala==='--audit'?auditBranches(out).then(a=>console.log(JSON.stringify(a,null,2))):
    koala==='--audit-sources'?auditSelection(out):run(koala,out);
  action.catch(e=>{console.error(e);process.exitCode=1;});
}
