import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replay} from '../src/training-referee.mjs';
import {InferenceClient} from './inference.mjs';
import {arenaStarts,playArenaGame} from './round2-arena.mjs';
import {evaluateCase} from './evaluate.mjs';
import {tacticalManifest} from './round5-diagnostics.mjs';
import {auditColourPairs,canonicalOpenings,priorOpenings} from './round5-arena.mjs';

const out='training-runs/m2-round6/score-search';
const model='training-runs/m2-round5/candidate.pt';
const sha='9a6f5bc97d1a79fa6f59ca0b293c83cfa632964c07c61926c462baf1bc6920ce';
const read=async file=>JSON.parse(await readFile(join(out,file),'utf8'));
const write=(file,data)=>writeFile(join(out,file),JSON.stringify(data,null,2)+'\n');
const name=(pair,color)=>'pair-'+pair+'-'+color+'.json';
const hash=data=>createHash('sha256').update(data).digest('hex');

export function scoreUtility(winValue,marginPoints,weight,scale){
  assert.ok(Number.isFinite(winValue)&&Math.abs(winValue)<=1);
  assert.ok(Number.isFinite(marginPoints)&&weight>=0&&weight<=1&&scale>0);
  return (1-weight)*winValue+weight*Math.tanh(marginPoints/scale);
}

function makeProtocol(){
  const seeds=Array.from({length:20},(_,i)=>6806601+i);
  return {schema:'topogo-score-search-pilot/1',sha,seeds,starts:arenaStarts(seeds).map(g=>g.moves),
    size:5,visits:96,noise:false,temperature:0,scoreWeight:0.05,scale:15,
    nodeUtility:'nonterminal: (1-weight)*V+weight*tanh(scorePoints/scale), both from side to play; adjudicated terminals: exact W/D/L',
    baseline:'same score-only network inference, original V in PUCT',maxDecisions:294,resumes:2,
    recruitment:'20 openings x both colours; no rate-based stopping; independent of weight selection',
    primary:'scored-arm win/loss/unrated, full opening pairs and exact two-sided sweep sign test',
    secondary:'observed <=5 point final margins, original+variant tactical accuracy; no causal comparison conditional on margin',
    tacticsManifestSha256:hash(JSON.stringify(tacticalManifest()))};
}

async function live(options,mode){
  const client=new InferenceClient({koala:process.env.TOPOGO_KOALA??'../cube-room/outputs/koala-m1',
    checkpoint:model,device:process.env.TOPOGO_SCORE_DEVICE??'cuda'});
  try{
    const info=await client.info();
    assert.equal(info.checkpointSha256,sha);
    const baseline=(graph,pos)=>client.evaluate(graph,pos,{aux:'score'});
    const scored=async(graph,pos)=>{
      const f=await baseline(graph,pos);
      return {...f,value:scoreUtility(f.value,f.score,options.scoreWeight,options.scale)};
    };
    if(mode==='play'){
      const games=await Promise.all(arenaStarts(options.seeds).flatMap((start,i)=>[1,2].map(async side=>{
        const rec=await playArenaGame(start,i,side,{baseline:{evaluate:baseline},candidate:{evaluate:scored}});
        await write(name(i+1,side),rec);
        console.log('score trial game',i+1,side,rec.end.status);
        return {pair:i+1,color:side,moves:rec.moves.length,winner:rec.end.labels?.winner??null,
          blackMargin:rec.end.labels?.marginPoints??null,status:rec.end.status};
      })));
      await write('matches.json',{info,stats:client.stats,games});
    }else{
      const manifest=tacticalManifest(),rows=[];
      assert.equal(hash(JSON.stringify(manifest)),options.tacticsManifestSha256);
      for(let i=0;i<manifest.positions.length;i+=24){
        rows.push(...await Promise.all(manifest.positions.slice(i,i+24).map(async c=>{
          const example={...c,...replay(c.record),split:'evaluation',size:5};
          const opts={visits:options.visits,seed:c.searchSeed};
          const [normal,trial]=await Promise.all([baseline,scored].map(f=>evaluateCase(example,f,opts)));
          return {id:c.id,set:c.set,family:c.family,turn:c.turn,record:c.record,searchSeed:c.searchSeed,
            answers:c.answers,normal:normal.search,trial:trial.search};
        })));
      }
      await write('tactics.json',{info,stats:client.stats,rows});
    }
  }finally{await client.close();}
}

function tally(rows){
  return {wins:rows.filter(r=>r.winner===r.color).length,losses:rows.filter(r=>r.winner===3-r.color).length,
    unrated:rows.filter(r=>r.winner===null).length};
}

async function audit(options){
  const {games,info}=await read('matches.json'),{rows,info:tacticsModel}=await read('tactics.json');
  assert.equal(info.checkpointSha256,sha);assert.equal(tacticsModel.checkpointSha256,sha);
  const {positions}=tacticalManifest();
  assert.equal(games.length,40);assert.equal(rows.length,134);
  for(const [i,r] of rows.entries()){
    assert.equal(r.id,positions[i].id);assert.deepEqual(r.record,positions[i].record);
    assert.deepEqual(r.answers,positions[i].answers);assert.equal(r.set,positions[i].set);
    for(const search of [r.trial,r.normal]){
      assert.equal(search.visits,96);assert.equal(search.correct,r.answers.includes(search.move));
      const {graph,history}=replay(r.record);assert.notEqual(typeof graph.rules.advance(history,search.move),'string');
    }
  }
  await write('result.json',{base:sha,candidate:sha,starts:options.starts,visits:options.visits,results:games});
  const match=auditColourPairs({dir:out,arm:'score-aware',base:sha,challenger:sha,starts:options.starts});
  const older=JSON.parse(await readFile('training-runs/m2-round5/arena/protocol.json','utf8')).sets;
  const current=(await read('../arena/protocol.json')).sets;
  const past=[...priorOpenings(),...older.selection.starts,...older.confirmation.starts,...current.direct.starts,...current.confirmation.starts];
  const canonical=canonicalOpenings(),prior=new Set(past.map(canonical)),held=options.starts.map(canonical);
  assert.equal(new Set(held).size,20);assert.ok(held.every(op=>!prior.has(op)));
  const margins=games.filter(g=>g.winner!==null).map(g=>g.blackMargin*(g.color===1?1:-1)).sort((a,b)=>a-b);
  const middle=Math.floor(margins.length/2);
  const tactics=sub=>({count:sub.length,baseline:sub.filter(r=>r.normal.correct).length,
    trial:sub.filter(r=>r.trial.correct).length,gained:sub.filter(r=>r.trial.correct&&!r.normal.correct).length,
    lost:sub.filter(r=>!r.trial.correct&&r.normal.correct).length});
  const summary={protocolSha256:hash(await readFile(join(out,'protocol.json'))),match,
    openingsChecked:past.length,scoreSearchUniqueUnder48Symmetries:held.length,
    close:tally(games.filter(r=>r.blackMargin!==null&&Math.abs(r.blackMargin)<=5)),
    meanScoredArmMargin:margins.length?margins.reduce((a,b)=>a+b,0)/margins.length:null,
    medianScoredArmMargin:margins.length?(margins[middle]+margins[Math.floor((margins.length-1)/2)])/2:null,
    tactics:Object.fromEntries(['original','variant'].map(set=>{
      const sub=rows.filter(r=>r.set===set);
      return [set,{all:tactics(sub),whiteStraightThree:tactics(sub.filter(r=>r.family==='eye-three'&&r.turn===2)),
        families:Object.fromEntries([...new Set(sub.map(r=>r.family))].map(f=>[f,tactics(sub.filter(r=>r.family===f))]))}];
    }))};
  await write('audit.json',summary);
  console.log(JSON.stringify(summary,null,2));
}
async function main(){
  const mode=process.argv[2];
  if(mode==='prepare'){
    await mkdir(out,{recursive:true});
    await writeFile(join(out,'protocol.json'),JSON.stringify(makeProtocol(),null,2)+'\n',{flag:'wx'});
  }else{
    const options=await read('protocol.json');assert.deepEqual(options,makeProtocol());
    if(mode==='play'||mode==='tactics')await live(options,mode);
    else if(mode==='audit')await audit(options);
    else throw Error('Usage: node training/round6-score-search.mjs prepare|play|tactics|audit');
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  main().catch(e=>{console.error(e);process.exitCode=1;});
