import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {cubeBoard} from '../src/practice-boards.mjs';
import {newRecord, replay} from '../src/training-referee.mjs';
import {auditRound} from './audit.mjs';
import {InferenceClient} from './inference.mjs';
import {tacticalFamilies} from './round5-branches.mjs';
import {encodePosition, pickMove, searchPosition, seeded} from './search.mjs';
import {playTrainingGame} from './selfplay.mjs';

const seed=650713, shallow=96, deep=384, continuation=48;
const checkpoint='training-runs/m2-round5/candidate.pt';
const parentHash='9a6f5bc97d1a79fa6f59ca0b293c83cfa632964c07c61926c462baf1bc6920ce';
const run=process.env.TOPOGO_RUN6??'training-runs/m2-round6';
const out=join(run,'roots'), graph=cubeBoard(5);
const families={'seam-connection':38,'shared-liberties':38,'territory-gate':38,'random-midgame':36};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const gid=n=>'game-'+String(n).padStart(4,'0');
const json=async file=>JSON.parse(await readFile(file,'utf8'));
const persist=(file,x)=>writeFile(join(out,file),JSON.stringify(x,null,2)+'\n');
const lines=rows=>rows.map(x=>JSON.stringify(x)+'\n').join('');
const jsonl=async file=>(await readFile(join(out,file),'utf8')).trimEnd().split('\n').map(x=>JSON.parse(x));

async function sourceGames(dir,number,wait){
  const names=Array.from({length:number},(_,i)=>gid(i+1));
  const file=id=>join(dir,'records',id+'.json');
  while(!names.every(id=>existsSync(file(id)))){
    if(!wait)throw Error('Missing source games');
    await delay(5000);
  }
  const entries=new Map();
  for(const id of names){
    let raw=await readFile(file(id));
    if(!raw.length&&wait){await delay(500);raw=await readFile(file(id));}
    const record=JSON.parse(raw);
    assert.equal(record.gameId,id);assert.equal(record.size,5);
    assert.equal(record.source,'empty');assert.equal(record.split,'train');assert.equal(record.openingPlies,0);
    entries.set(id,{record,sha256:digest(raw),rows:[]});
  }
  // The generator appends complete games and renames its JSONL at end of run.
  // Snapshot only through the last newline, then check the whole requested prefix of games arrived.
  for(;;){
    const final=join(dir,'samples.jsonl'),partial=join(dir,'samples.partial');
    let data;
    try{data=await readFile(existsSync(final)?final:partial,'utf8');}
    catch(error){if(error.code!=='ENOENT'||!existsSync(final))throw error;data=await readFile(final,'utf8');}
    for(const item of entries.values())item.rows=[];
    for(const line of data.slice(0,data.lastIndexOf('\n')).split('\n')){
      if(!line)continue;
      const row=JSON.parse(line);entries.get(row.gameId)?.rows.push(row);
    }
    if([...entries.values()].every(x=>x.rows.length===x.record.moves.filter(m=>m!==-2).length))return entries;
    if(!wait||existsSync(final))throw Error('Source samples incomplete');
    await delay(2500);
  }
}

function select(entries){
  const pools=Object.entries(families).flatMap(([family,count])=>[1,2].map(turn=>({family,turn,count:count/2,items:[]})));
  for(const [id,{record,sha256,rows}] of entries){
    const rng=seeded(seed+Number(id.slice(5))), reservoir=new Map();
    function consider(family,row,move){
      const key=family+'/'+row.turn,rank=rng();
      if(!reservoir.has(key)||rank<reservoir.get(key).rank)reservoir.set(key,{family,rank,sourceGame:id,
        turn:row.turn,ply:row.ply,tacticalMove:move,sourceRecordSha256:sha256,prefix:record.moves.slice(0,row.ply)});
    }
    for(const row of rows.sort((a,b)=>a.ply-b.ply)){
      if(row.ply<24||row.ply>115||row.passes!==0||row.legal.length<3)continue;
      consider('random-midgame',row,null);
      const top=row.visits.filter(([p,n])=>p>=0&&n>=2).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
      if(top.length<2)continue;
      const cache=[];
      for(const [p] of top.slice(0,4))for(const family of Object.keys(tacticalFamilies(graph,row,p,cache)))consider(family,row,p);
    }
    for(const pool of pools){
      const item=reservoir.get(pool.family+'/'+pool.turn);
      if(item)pool.items.push({...item,rank:rng()});
    }
  }
  const poolSizes=Object.fromEntries(pools.map(p=>[p.family+'/'+p.turn,p.items.length]));
  const roots=[],taken=new Set();
  for(const pool of pools.sort((a,b)=>a.items.length-b.items.length)){
    const choices=pool.items.sort((a,b)=>a.rank-b.rank).filter(r=>!taken.has(r.sourceGame)).slice(0,pool.count);
    if(choices.length!==pool.count)return {roots:[],poolSizes};
    for(const {rank,...r} of choices){
      taken.add(r.sourceGame);
      roots.push({...r,id:'r6-root-'+String(roots.length+1).padStart(3,'0')});
    }
  }
  return {roots,poolSizes};
}

async function selectFrom(dir,wait){
  for(let n=180;n<=400;n+=20){
    const selection=select(await sourceGames(dir,n,wait));
    if(selection.roots.length===150)return {seed,sourceGamePrefix:n,...selection};
  }
  throw Error('Insufficient distinct sources for registered quotas');
}

// Disagreements are selected before looking at continuation outcomes. Prefer outright different
// unique best moves, then break ties by a fixed seeded draw. Cycle families to cover each where possible.
function chooseDisagreements(searches){
  const random=seeded(seed+7000);
  const pools=Object.keys(families).map(family=>searches.filter(s=>
    s.family===family&&s.quick.move!==s.teacher.move).map(s=>({s,rank:random(),
      tied:s.quick.tiedBest>1||s.teacher.tiedBest>1})).sort((a,b)=>a.tied-b.tied||a.rank-b.rank));
  const choices=[];
  while(choices.length<12&&pools.some(p=>p.length))for(const pool of pools){
    if(choices.length<12&&pool.length)choices.push(pool.shift().s);
  }
  return choices;
}

async function searchRoots(roots,evaluate){
  return Promise.all(roots.map(async (r,i)=>{
    const {history}=replay({...newRecord(5),moves:r.prefix});
    async function search(visits){
      const result=await searchPosition({graph,history,visits,random:seeded(seed+i),noise:false,
        evaluate:p=>evaluate(graph,p)});
      const move=pickMove(result.visits,seeded(seed+3000+i),0);
      const best=Math.max(...result.visits.map(([,n])=>n));
      return {move,visits:result.visits,tiedBest:result.visits.filter(([,n])=>n===best).length};
    }
    // Both runs use the same search seed and the same tie breaker.
    const quick=await search(shallow),teacher=await search(deep);
    return {root:r.id,turn:r.turn,family:r.family,quick,teacher};
  }));
}

function branchId(root,arm,repeat){return root+'-'+arm+'-'+repeat;}
function branchSeed(id,repeat){return seed+10000+10*Number(id.slice(-3))+repeat;}

async function generate(koala){
  assert.equal(digest(await readFile(checkpoint)),parentHash);
  const selection=await selectFrom(join(run,'empty'),true);
  const {roots}=selection;
  await mkdir(out,{recursive:true});await mkdir(join(out,'records'),{recursive:true});
  await persist('roots.json',selection);
  await persist('graphs.json',{'5':{neighbors:graph.neighbors,points:graph.points}});
  const client=new InferenceClient({koala,checkpoint,device:'cuda'}),started=Date.now();
  try{
    const model=await client.info();assert.equal(model.checkpointSha256,parentHash);
    const evaluate=(g,p)=>client.evaluate(g,p);
    const searches=await searchRoots(roots,evaluate);
    await persist('searches.json',searches);
    const rootRows=roots.map((r,i)=>{
      const {history}=replay({...newRecord(5),moves:r.prefix});
      const {visits,move}=searches[i].teacher;
      return {size:5,gameId:r.id,split:'train',source:'root-search',family:r.family,...encodePosition(graph,history),
        visits,move,value:null,ownership:null,score:null};
    });
    await writeFile(join(out,'training.jsonl'),lines(rootRows));
    const chosen=chooseDisagreements(searches),jobs=[];
    console.log('Auditable roots:',roots.length,'; disagreements:',searches.filter(s=>s.quick.move!==s.teacher.move).length,
      '; selected:',chosen.length);
    assert.ok(chosen.length,'No distinct moves for continuation');
    for(const s of chosen){
      const r=roots.find(r=>r.id===s.root);
      for(let repeat=1;repeat<=3;repeat++)for(const arm of ['quick','teacher']){
        const gameId=branchId(r.id,arm,repeat),move=s[arm].move,rngSeed=branchSeed(r.id,repeat);
        const opening={...newRecord(5),split:'train',source:'paired-branch',family:r.family,moves:[...r.prefix,move]};
        jobs.push((async()=>{
          const game=await playTrainingGame({opening,gameId,seed:rngSeed,visits:continuation,maxPlies:294,maxResumes:2,evaluate});
          game.record.branch={root:r.id,arm,repeat,forcedMove:move};
          await writeFile(join(out,'records',gameId+'.json'),JSON.stringify(game.record)+'\n');
          return game.samples;
        })());
      }
    }
    const rows=(await Promise.all(jobs)).flat();
    await writeFile(join(out,'samples.jsonl'),lines(rows));
    await persist('run.json',{seed,shallow,deep,continuation,model,roots:roots.length,chosen:chosen.map(s=>s.root),
      elapsedSeconds:(Date.now()-started)/1000,inference:client.stats});
  }finally{await client.close();}
  await persist('audit.partial',await audit());
  await rename(join(out,'audit.partial'),join(out,'audit.json'));
  console.log('Completed round-six root and continuation audit.');
}

async function audit(){
  const manifest=await json(join(out,'roots.json')), {roots}=manifest;
  assert.equal(manifest.seed,seed);assert.equal(roots.length,150);assert.equal(new Set(roots.map(r=>r.sourceGame)).size,150);
  const searches=await json(join(out,'searches.json')),meta=await json(join(out,'run.json'));
  assert.equal(meta.model.checkpointSha256,parentHash);assert.equal(searches.length,roots.length);
  const rows=await jsonl('training.jsonl');assert.equal(rows.length,roots.length);
  const familyStats={};
  for(const f of Object.keys(families))for(const turn of [1,2])
    assert.equal(roots.filter(r=>r.family===f&&r.turn===turn).length,families[f]/2);
  for(const [i,r] of roots.entries()){
    const source=await readFile(join(run,'empty','records',r.sourceGame+'.json'));
    const record=JSON.parse(source);assert.equal(digest(source),r.sourceRecordSha256);
    assert.equal(record.source,'empty');assert.equal(record.split,'train');assert.deepEqual(r.prefix,record.moves.slice(0,r.ply));
    const pos=encodePosition(graph,replay({...newRecord(5),moves:r.prefix}).history);
    const row=rows[i],s=searches[i];assert.equal(row.turn,r.turn);assert.equal(s.root,r.id);assert.equal(s.turn,r.turn);
    assert.equal(s.family,r.family);assert.equal(row.gameId,r.id);
    assert.equal(row.source,'root-search');assert.equal(row.split,'train');assert.equal(row.size,5);assert.equal(row.family,r.family);
    for(const k of ['value','score','ownership'])assert.equal(row[k],null);
    for(const [k,v] of Object.entries(pos))assert.deepEqual(row[k],v);
    if(r.tacticalMove!==null)assert.ok(tacticalFamilies(graph,pos,r.tacticalMove)[r.family]);
    for(const [result,budget] of [[s.quick,shallow],[s.teacher,deep]]){
      assert.equal(result.visits.reduce((a,[,n])=>a+n,0),budget);
      assert.ok(result.visits.every(([,n])=>Number.isInteger(n)&&n>=0));
      assert.deepEqual(result.visits.map(([m])=>m).sort((a,b)=>a-b),[...pos.legal].sort((a,b)=>a-b));
      assert.equal(result.move,pickMove(result.visits,seeded(seed+3000+i),0));
      const best=Math.max(...result.visits.map(([,n])=>n));
      assert.equal(result.tiedBest,result.visits.filter(([,n])=>n===best).length);
    }
    assert.deepEqual(row.visits,s.teacher.visits);assert.equal(row.move,s.teacher.move);
    const item=familyStats[r.family]??={roots:0,different:0,strictDifferent:0};item.roots++;
    if(s.quick.move!==s.teacher.move){item.different++;if(s.quick.tiedBest===1&&s.teacher.tiedBest===1)item.strictDifferent++;}
  }
  const choices=chooseDisagreements(searches);
  assert.deepEqual(meta.chosen,choices.map(s=>s.root));
  const checked=await auditRound(out,continuation);assert.equal(checked.games,choices.length*6);
  const pairs=[];
  for(const s of choices){
    const r=roots.find(r=>r.id===s.root);
    for(let repeat=1;repeat<=3;repeat++){
      const pair={root:r.id,turn:r.turn,family:r.family,repeat};
      for(const arm of ['quick','teacher']){
        const id=branchId(r.id,arm,repeat),g=await json(join(out,'records',id+'.json'));
        assert.equal(g.gameId,id);assert.equal(g.seed,branchSeed(r.id,repeat));
        assert.deepEqual(g.branch,{root:r.id,arm,repeat,forcedMove:s[arm].move});
        assert.equal(g.openingPlies,r.prefix.length+1);
        assert.deepEqual(g.moves.slice(0,g.openingPlies),[...r.prefix,s[arm].move]);
        const labels=g.end.labels;pair[arm]={status:g.end.status,won:labels?labels.winner===r.turn:null,
          moverMargin:labels?labels.marginPoints*(r.turn===1?1:-1):null};
      }
      pairs.push(pair);
    }
  }
  const distinguished=searches.filter(s=>s.quick.move!==s.teacher.move).length;
  const complete=pairs.filter(p=>p.quick.won!==null&&p.teacher.won!==null);
  return {...checked,rootRows:rows.length,rootSearches:rows.length*2,shallow,deep,continuation,disagreements:distinguished,
    familyStats,selectedRoots:choices.length,pairedRepeats:pairs.length,completePairs:complete.length,
    teacherOnlyWins:complete.filter(p=>p.teacher.won&&!p.quick.won).length,
    quickOnlyWins:complete.filter(p=>p.quick.won&&!p.teacher.won).length,
    teacherMinusQuickMarginMean:complete.length?complete.reduce((a,p)=>a+p.teacher.moverMargin-p.quick.moverMargin,0)/complete.length:null,
    pairs,rootSimulations:rows.length*(shallow+deep),continuationSimulations:checked.samples*continuation,
    trainingSha256:digest(await readFile(join(out,'training.jsonl'))),samplesSha256:digest(await readFile(join(out,'samples.jsonl')))};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [mode,argument]=process.argv.slice(2);
  if(mode==='run')await generate(argument??'../cube-room/outputs/koala-m1');
  else if(mode==='audit')assert.deepEqual(await audit(),await json(join(out,'audit.json')));
  else if(mode==='selection'){
    const reproduced=await selectFrom(join(run,'empty'),false);
    assert.deepEqual(reproduced,await json(join(out,'roots.json')));
  }else if(mode==='preview'){
    const m=await selectFrom(argument,false);console.log(JSON.stringify({prefix:m.sourceGamePrefix,count:m.roots.length,pools:m.poolSizes}));
  }else throw Error('Usage: node training/round6-roots.mjs run [KOALA] | audit | selection | preview EMPTY_DIR');
}
