// Round 5 protocol. Call prepare before either candidate's results exist.
// Use round2-arena.mjs with the generated seed files for the actual games.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {replay,adjudicate} from '../src/training-referee.mjs';
import {cubeBoard} from '../src/practice-boards.mjs';
import {arenaStarts} from './round2-arena.mjs';
import {seeded} from './search.mjs';

const base='5aa1e8fd9aa3f9cba6c08bb8aba95158225668b0b27826ed813f921d8933cc73';
// Fixed immediately after preparing the seeds, before either checkpoint existed.
const protocolSha256='33ee1241d77c0bc49a74eff9adb31d68571dc1343cd8261ed5d392e8a703cd84';
const arms=['control','candidate'];
const run=resolve(process.argv[3]??'training-runs/m2-round5'),arena=join(run,'arena');
const results=fileURLToPath(new URL('../experiments/results/',import.meta.url));
const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const write=(name,data)=>writeFileSync(join(arena,name+'.json'),JSON.stringify(data,null,2)+'\n');
const moves=seeds=>arenaStarts(seeds).map(r=>r.moves);
const seedFile=block=>join(arena,block+'-seeds.json');
const keys=starts=>starts.map(x=>x.join(','));

export function priorOpenings(){
  const r2=read(join(results,'m2-round2.json')),r3=read(join(results,'m2-round3.json')),r4=read(join(results,'m2-round4.json'));
  return [...r2.settings.arenaStarts,...moves(r3.settings.arenaSeeds),...moves(r4.selectionSeeds),...moves(r4.confirmationSeeds)];
}

function prepare(){
  mkdirSync(arena,{recursive:true});
  const prior=priorOpenings(),used=new Set(keys(prior));
  assert.equal(prior.length,92);assert.equal(used.size,92);
  const seed=2026120105,random=seeded(seed),sets={};
  for(const [block,n] of [['selection',20],['confirmation',60]]){
    const list=[];
    while(list.length<n){
      const candidateSeed=Math.floor(random()*2**32),[key]=keys(moves([candidateSeed]));
      if(!used.has(key)){used.add(key);list.push(candidateSeed);}
    }
    write(block+'-seeds',list);
    sets[block]={seeds:list,starts:moves(list),seedFileSha256:hash(seedFile(block))};
  }
  write('protocol',{version:1,base,arms,seed,sets,priorOpeningsChecked:prior.length,
    rule:'98-point cube; four legal non-capturing opening moves; swap colours in each pair',
    refereeVersion:2,visitsPerDecision:96,noise:false,temperature:0,maxDecisionsAfterOpening:294,maxDisputeResumes:2,
    selectionRule:'Descending wins minus losses, then number of adjudicated games, then prefer control.',
    confirmationRule:'Only selected arm against cube 4.2; separate 60 opening pairs. No interim stopping.',
    primaryStatistic:'Counts by colour and opening; two-sided exact paired sign test of sweeps versus lost-both on fully adjudicated pairs. Unrated games reported separately.',
    seedPolicy:'Compare the ordered four-move prefixes to all previous evaluation sets before accepting; audit against the actual self-play openings before reporting.',
    searchRandomness:'seeded(13007 + 500 * zeroBasedOpeningIndex + zeroBasedDecisionIndex), identical between colours and screening arms.'});
}

function tally(rows){
  return {win:rows.filter(r=>r.color===r.winner).length,loss:rows.filter(r=>3-r.color===r.winner).length,
    draw:rows.filter(r=>r.winner===0).length,unrated:rows.filter(r=>r.winner===null).length};
}

function signP(won,lost){
  const n=won+lost;
  let binomial=1,tail=1;
  for(let k=1;k<=Math.min(won,lost);k++){
    binomial*=((n-k+1)/k);tail+=binomial;
  }
  return Math.min(1,2*tail/2**n);
}

function checkMatch(folder,arm,block){
  const protocol=read(join(arena,'protocol.json')),dir=join(arena,folder),r=read(join(dir,'result.json'));
  assert.equal(hash(join(arena,'protocol.json')),protocolSha256);
  assert.equal(hash(seedFile(block)),protocol.sets[block].seedFileSha256);
  assert.deepEqual(r.starts,moves(read(seedFile(block))));assert.deepEqual(r.starts,protocol.sets[block].starts);
  return auditColourPairs({dir,arm,base,challenger:hash(join(run,arm+'.pt')),starts:r.starts});
}

export function auditColourPairs({dir,arm,base,challenger,starts}){
  const r=read(join(dir,'result.json'));
  assert.deepEqual(r.starts,starts);
  assert.equal(r.base,base);assert.equal(r.candidate,challenger);assert.equal(r.visits,96);
  assert.equal(r.results.length,2*r.starts.length);
  const pairs={swept:0,split:0,lostBoth:0,incomplete:0},reasons={};
  for(const [index,start] of r.starts.entries()){
    const rows=r.results.filter(row=>row.pair===index+1);
    assert.deepEqual(rows.map(row=>row.color).sort(),[1,2]);
    for(const row of rows){
      const rec=read(join(dir,'pair-'+row.pair+'-'+row.color+'.json'));
      assert.equal(rec.size,5);assert.equal(rec.refereeVersion,2);assert.equal(rec.turn,1);assert.deepEqual(rec.setup,[]);
      assert.deepEqual(rec.moves.slice(0,4),start);assert.equal(rec.opening,index+1);assert.equal(rec.candidateColor,row.color);
      assert.equal(rec.moves.length,row.moves);assert.equal(rec.end.status,row.status);
      const {graph,history}=replay(rec),end=adjudicate(graph,history);
      assert.deepEqual(end.labels,rec.end.labels);
      assert.deepEqual(end.dead??[],rec.end.dead??[]);
      assert.equal(end.labels?.winner??null,row.winner);
      assert.equal(end.labels?.marginPoints??null,row.blackMargin);
      const resumes=rec.moves.filter(m=>m===-2).length,decisions=rec.moves.length-4-resumes;
      assert.ok(decisions<=294&&resumes<=2);
      if(row.status==='move-limit'){assert.equal(decisions,294);assert.equal(row.winner,null);}
      else assert.equal(end.status,row.status);
      reasons[row.status]=(reasons[row.status]??0)+1;
    }
    const t=tally(rows);
    assert.equal(t.draw,0); // half-point komi
    const type=t.unrated?'incomplete':t.win===2?'swept':t.loss===2?'lostBoth':'split';
    pairs[type]++;
  }
  assert.equal(readdirSync(dir).filter(f=>/^pair-\d+-[12]\.json$/.test(f)).length,r.results.length);
  const all=tally(r.results);
  return {arm,candidate:r.candidate,base,gameCount:r.results.length,all,black:tally(r.results.filter(r=>r.color===1)),
    white:tally(r.results.filter(r=>r.color===2)),pairs,net:all.win-all.loss,decided:r.results.length-all.unrated,
    decidedWinRate:all.win+all.loss?all.win/(all.win+all.loss):null,
    pairedSignP:signP(pairs.swept,pairs.lostBoth),netIfAllUnratedLost:all.win-all.loss-all.unrated,reasons,resultSha256:hash(join(dir,'result.json'))};
}

function selection(){
  const rank=arms.map(arm=>checkMatch(arm,arm,'selection'));
  rank.sort((a,b)=>b.net-a.net||b.decided-a.decided||arms.indexOf(a.arm)-arms.indexOf(b.arm));
  return {selected:rank[0].arm,ranking:rank};
}

// Rotating a cube can reproduce an opening used by augmentation. Include
// reflections as a stronger secondary check; keep the chronological move order.
export function canonicalOpenings(){
  const {points}=cubeBoard(5),ids=new Map(points.map((p,i)=>[p.join(),i])),maps=[];
  for(const a of [0,1,2])for(const b of [0,1,2]){
    if(a===b)continue;
    const c=3-a-b;
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1])
      maps.push(points.map(p=>ids.get([x*p[a],y*p[b],z*p[c]].join())));
  }
  return prefix=>maps.map(map=>prefix.map(move=>move<0?move:map[move]).join(',')).sort()[0];
}

function auditOpenings(){
  const past=keys(priorOpenings()),heldOut=[...keys(moves(read(seedFile('selection')))),...keys(moves(read(seedFile('confirmation'))))];
  assert.equal(new Set([...past,...heldOut]).size,past.length+80);
  const trainPrefixes=new Set(),training={};
  for(const [name,dir] of [['freshEmpty',join(run,'empty','records')],['r4A',join(run,'../m2-round4/batch1/records')],['r4B',join(run,'../m2-round4/batch2/records')]]){
    const names=readdirSync(dir).filter(f=>f.endsWith('.json'));
    for(const file of names)trainPrefixes.add(read(join(dir,file)).moves.slice(0,4).join(','));
    training[name]=names.length;
  }
  assert.deepEqual(training,{freshEmpty:400,r4A:100,r4B:100});
  const branchDir=join(run,'branches','records');
  const branches=readdirSync(branchDir).filter(f=>/^root-\d+-[12]\.json$/.test(f));
  assert.equal(branches.length,60);
  for(const file of branches){
    const prefix=read(join(branchDir,file)).moves.slice(0,4).join(',');
    assert.ok(trainPrefixes.has(prefix),file+' must contain an audited training prefix');
  }
  training.branchContinuations=branches.length;
  const late=read(join(run,'late-games','result.json'));
  assert.deepEqual(late.starts,moves(read(join(run,'late-seeds.json'))));
  assert.equal(late.starts.length,20);assert.equal(late.results.length,40);
  for(const row of late.results){
    const rec=read(join(run,'late-games','pair-'+row.pair+'-'+row.color+'.json'));
    const prefix=rec.moves.slice(0,4);
    assert.deepEqual(prefix,late.starts[row.pair-1]);trainPrefixes.add(prefix.join(','));
  }
  training.terminalAuxiliary=late.results.length;
  assert.ok(heldOut.every(key=>!trainPrefixes.has(key)));
  const canonical=canonicalOpenings();
  const transform=key=>canonical(key.split(',').map(Number));
  const previous=new Set([...past,...trainPrefixes].map(transform));
  const heldShapes=heldOut.map(transform);
  const symmetryAudit={transforms:48,distinctHeldOut:new Set(heldShapes).size,
    overlapsWithTrainingOrEarlierArenas:heldShapes.filter(k=>previous.has(k)).length};
  return {trainingRecordsChecked:training,priorArenaOpeningsChecked:past.length,overlappingPrefixes:0,symmetryAudit};
}

function audit(){
  const choice=selection();
  assert.deepEqual(read(join(arena,'selection.json')),choice);
  const confirmation=checkMatch('confirmation',choice.selected,'confirmation');
  write('audit',{protocolSha256,choice,confirmation,
    replayedGames:choice.ranking.reduce((n,r)=>n+r.gameCount,confirmation.gameCount),...auditOpenings()});
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)switch(process.argv[2]){
  case 'prepare': prepare();break;
  case 'select': {const choice=selection();write('selection',choice);console.log(choice.selected);break;}
  case 'openings': console.log(JSON.stringify(auditOpenings(),null,2));break;
  case 'audit': audit();break;
  default: throw Error('Usage: node training/round5-arena.mjs prepare|select|openings|audit [RUN_DIR]');
}
