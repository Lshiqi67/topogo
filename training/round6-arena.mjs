// Run from the repo root. Prepare before any experimental weights exist.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {arenaStarts} from './round2-arena.mjs';
import {priorOpenings,canonicalOpenings,auditColourPairs} from './round5-arena.mjs';
import {seeded} from './search.mjs';

const run=resolve(process.argv[3]??'training-runs/m2-round6'),arena=join(run,'arena');
const prior=join(dirname(run),'m2-round5'),koala=process.env.TOPOGO_KOALA??'../cube-room/outputs/koala-m1';
const baseline=join(prior,'candidate.pt');
const baseHash='9a6f5bc97d1a79fa6f59ca0b293c83cfa632964c07c61926c462baf1bc6920ce';
const protocolHash='4c2fc8052c988a1ef8eb557f41503f73446915d1f6dea6cad203f1a4326229ef';
const json=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const digest=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
const file=name=>join(arena,name+'.json');
const put=(name,o)=>{
  writeFileSync(file(name)+'.partial',JSON.stringify(o,null,2)+'\n');renameSync(file(name)+'.partial',file(name));
};
const moves=seeds=>arenaStarts(seeds).map(x=>x.moves);
const canon=canonicalOpenings();

function oldSets(){
  const r5=json(join(prior,'arena','protocol.json'));
  return [...priorOpenings(),...r5.sets.selection.starts,...r5.sets.confirmation.starts];
}

function prepare(){
  mkdirSync(arena,{recursive:true});
  const earlier=oldSets(),used=new Set(earlier.map(canon));
  assert.equal(earlier.length,172);
  // Cross-generation training used separately generated random openings.
  for(const m of json(join(prior,'late-games','result.json')).starts)used.add(canon(m));
  const seed=2026120106,random=seeded(seed),sets={};
  for(const [name,size] of [['direct',20],['confirmation',60]]){
    const seeds=[],starts=[];
    while(seeds.length<size){
      const s=Math.floor(random()*2**32),[prefix]=moves([s]),c=canon(prefix);
      if(used.has(c))continue;
      used.add(c);seeds.push(s);starts.push(prefix);
    }
    put(name+'-seeds',seeds);
    sets[name]={seeds,starts,seedFileSha256:digest(file(name+'-seeds'))};
  }
  const protocol={round:6,baseline:baseHash,seed,sets,boardPoints:98,komi:7.5,visits:96,noise:false,
    selection:'B (candidate) vs A (control), 20 new openings each played with both colours. Select B iff its wins exceed its losses, otherwise A.',
    confirmation:'Selected vs frozen R5B in 60 disjoint new opening pairs; all 120 played.',
    randomness:'Four legal noncapturing random moves; per decision seeded(13007 + 500 * openingIndex + decisionIndex); no search noise, visit-count argmax.',
    rules:'Referee v2; 294 real decisions after opening; at most 2 dispute restarts. Unresolved reported separately.',
    statistics:'Primary paired two-sided sign test of sweep versus swept among fully adjudicated pairs. Secondary decided win rate and percentile 95% CI resampling entire openings 20000 times with seed 672601.',
    openingAudit:'No trained or earlier evaluation four-move prefix may coincide with a chosen opening under any of the 48 cube symmetries.'};
  if(existsSync(file('protocol')))assert.deepEqual(json(file('protocol')),protocol);
  put('protocol',protocol);
  console.log(digest(file('protocol')));
}

function verifyProtocol(){
  assert.equal(digest(file('protocol')),protocolHash);
  assert.equal(digest(baseline),baseHash);
  const p=json(file('protocol'));
  for(const [name,set] of Object.entries(p.sets)){
    assert.equal(digest(file(name+'-seeds')),set.seedFileSha256);
    assert.deepEqual(moves(set.seeds),set.starts);
  }
  return p;
}

function openingAudit(){
  const p=verifyProtocol(),old=oldSets(),held=[...p.sets.direct.starts,...p.sets.confirmation.starts].map(canon);
  const excluded=new Set(old.map(canon)),counts={};
  const scoreExperiment=Array.from({length:20},(_,i)=>6806601+i);
  assert.deepEqual(json(join(run,'score-search','protocol.json')).seeds,scoreExperiment);
  for(const m of moves(scoreExperiment))excluded.add(canon(m));
  function scan(path,predicate,expected){
    const files=readdirSync(path).filter(predicate);
    if(expected!==undefined)assert.equal(files.length,expected);
    for(const f of files){
      const r=json(join(path,f));
      if(!r.setup?.length&&r.moves.length>=4)excluded.add(canon(r.moves.slice(0,4)));
    }
    counts[path.slice(dirname(run).length+1).replaceAll('\\','/')]=files.length;
  }
  // Root and continuation records from R6 are full-game prefixes of these R6 empty starts.
  scan(join(run,'empty','records'),s=>s.endsWith('.json'),400);
  const roots=json(join(run,'roots','roots.json')).roots,byRoot=new Map();
  for(const r of roots){
    const source=join(run,'empty','records',r.sourceGame+'.json');
    assert.equal(digest(source),r.sourceRecordSha256);
    assert.deepEqual(r.prefix,json(source).moves.slice(0,r.ply));
    byRoot.set(r.id,r.prefix.slice(0,4));
  }
  assert.equal(byRoot.size,150);
  const branchDir=join(run,'roots','records');
  const branches=readdirSync(branchDir).filter(s=>s.endsWith('.json'));
  for(const f of branches){
    const branch=json(join(branchDir,f));
    assert.deepEqual(branch.moves.slice(0,4),byRoot.get(branch.branch.root));
  }
  for(const round of [2,3,4,5]){
    const path=join(dirname(run),'m2-round'+round);
    for(const name of readdirSync(path)){
      const records=join(path,name,'records');
      if(existsSync(records))scan(records,s=>s.endsWith('.json'));
    }
  }
  scan(join(prior,'late-games'),s=>/^pair-\d+-[12]\.json$/.test(s),40);
  assert.equal(new Set(held).size,80);
  const overlaps=held.filter(c=>excluded.has(c)).length;assert.equal(overlaps,0);
  return {historicalArenaPrefixes:old.length,scoreExperimentPrefixes:scoreExperiment.length,
    trainingRecordCounts:counts,sourceRoots:byRoot.size,pairedContinuations:branches.length,
    transforms:48,distinctHeldOutPrefixes:held.length,overlaps};
}

function summary(stage,arm){
  const protocol=verifyProtocol(),dir=join(arena,stage),r=json(join(dir,'result.json'));
  const base=stage==='direct'?digest(join(run,'control.pt')):baseHash;
  const s=auditColourPairs({dir,arm,base,challenger:digest(join(run,arm+'.pt')),starts:protocol.sets[stage].starts});
  const pairs=Array.from({length:r.starts.length},(_,i)=>{
    const t=r.results.filter(g=>g.pair===i+1);
    return [t.filter(g=>g.color===g.winner).length,t.filter(g=>[1,2].includes(g.winner)).length];
  });
  const rates=[],random=seeded(672601);
  for(let b=0;b<20000;b++){
    let w=0,d=0;
    for(let i=0;i<pairs.length;i++){
      const [a,n]=pairs[Math.floor(random()*pairs.length)];w+=a;d+=n;
    }
    if(d)rates.push(w/d);
  }
  rates.sort((a,b)=>a-b);
  const q=p=>{
    const x=(rates.length-1)*p,i=Math.floor(x);
    return rates[i]+(rates[Math.ceil(x)]-rates[i])*(x-i);
  };
  return {...s,pairedOpeningBootstrap95:rates.length?[q(.025),q(.975)]:null};
}

function play(stage,base,arm){
  if(existsSync(join(arena,stage,'result.json')))return;
  const args=['training/round2-arena.mjs',koala,base,join(run,arm+'.pt'),join(arena,stage),file(stage+'-seeds')];
  const res=spawnSync(process.execPath,args,{encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});
  writeFileSync(join(arena,stage+'.log'),(res.stdout??'')+(res.stderr??''));
  if(res.error)throw res.error;
  assert.equal(res.status,0,'arena failed; inspect '+stage+'.log');
}

function choose(){
  const direct=summary('direct','candidate');
  return {selected:direct.net>0?'candidate':'control',direct};
}
function audit(){
  const choice=choose();assert.deepEqual(json(file('selection')),choice);
  const confirmation=summary('confirmation',choice.selected);
  put('audit',{protocolSha256:protocolHash,replayedGames:choice.direct.gameCount+confirmation.gameCount,
    choice,confirmation,openingAudit:openingAudit()});
}
switch(process.argv[2]){
  case 'prepare':prepare();break;
  case 'audit':audit();break;
  case 'openings':console.log(JSON.stringify(openingAudit(),null,2));break;
  case 'run':{
    verifyProtocol();
    while(!['control','candidate'].every(a=>existsSync(join(run,a+'.pt'))))await delay(3000);
    play('direct',join(run,'control.pt'),'candidate');
    const choice=choose();put('selection',choice);
    play('confirmation',baseline,choice.selected);audit();break;
  }
  default:throw Error('Usage: node training/round6-arena.mjs prepare|run|openings|audit [RUN_DIR]');
}
