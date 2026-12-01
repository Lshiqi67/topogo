import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replay,newRecord,adjudicate} from '../src/training-referee.mjs';
import {InferenceClient} from './inference.mjs';
import {searchPosition,pickMove,seeded} from './search.mjs';

// One four-ply start per seed. Both models play both colours from that start.
const firstSeeds=[18711,21223,34457,49279];
const additionalSeeds=[52721,53479,55163,56369,57493,58711,59833,60343];
export function arenaStarts(seeds=firstSeeds){
  return seeds.map(seed=>{
    const r=newRecord(5),{graph,history}=replay(r),random=seeded(seed);
    while(r.moves.length<4){
      const j=Math.floor(random()*graph.points.length);
      const s=graph.rules.advance(history,j);
      if(typeof s==='string'||s.taken)continue;
      history.push(s);r.moves.push(j);
    }
    return r;
  });
}
export async function playArenaGame(start,index,side,models){
  const rec={...start,moves:[...start.moves]}, {graph,history}=replay(rec);
  let resumes=0,end={status:'move-limit',labels:null};
  for(let ply=0;ply<294;ply++){
    const player=history.at(-1).turn===side?'candidate':'baseline';
    const random=seeded(13007+index*500+ply);
    const result=await searchPosition({graph,history,visits:96,random,noise:false,
      evaluate:p=>models[player].evaluate(graph,p)});
    const m=pickMove(result.visits,random,0),next=graph.rules.advance(history,m);
    if(typeof next==='string')throw Error(next);
    rec.moves.push(m);history.push(next);
    if(next.passes===2){
      end=adjudicate(graph,history);
      if(end.labels||resumes===2||ply===293)break;
      resumes++;rec.moves.push(-2);history.push(graph.rules.advance(history,-2));
      end={status:'move-limit',labels:null};
    }
  }
  const checked=adjudicate(graph,replay(rec).history);
  if(JSON.stringify(checked.labels)!==JSON.stringify(end.labels))throw Error('Arena replay mismatch');
  return {...rec,opening:index+1,candidateColor:side,end};
}
async function main(){
  const [koala,baseline,candidate,out,block='first']=process.argv.slice(2);
  if(!out)throw Error('Usage: node training/round2-arena.mjs KOALA BASE.pt CANDIDATE.pt OUTPUT_DIR [first|additional|seeds.json]');
  let seeds=firstSeeds,offset=0;
  if(block==='additional'){seeds=additionalSeeds;offset=firstSeeds.length;}
  else if(block!=='first'){
    seeds=JSON.parse(await readFile(block,'utf8'));
    if(!Array.isArray(seeds)||!seeds.length||new Set(seeds).size!==seeds.length||
        seeds.some(n=>!Number.isSafeInteger(n)||n<0||n>0xffffffff))throw Error('Expected unique uint32 opening seeds');
  }
  const starts=arenaStarts(seeds);
  await mkdir(out);
  const models=Object.fromEntries(Object.entries({baseline,candidate}).map(([k,checkpoint])=>[k,
    new InferenceClient({koala,checkpoint,device:'cuda'})]));
  const games=[];
  try{
    const [baseInfo,candInfo]=await Promise.all(Object.values(models).map(m=>m.info()));
    await Promise.all(starts.flatMap((start,i)=>[1,2].map(async side=>{
      const game=await playArenaGame(start,offset+i,side,models);games.push(game);
      await writeFile(join(out,'pair-'+game.opening+'-'+side+'.json'),JSON.stringify(game));
      console.log('Completed',game.opening,side,game.end.status,game.end.labels?.winner??'?');
    })));
    games.sort((a,b)=>a.opening-b.opening||a.candidateColor-b.candidateColor);
    const results=games.map(g=>({pair:g.opening,color:g.candidateColor,moves:g.moves.length,
      status:g.end.status,winner:g.end.labels?.winner??null,blackMargin:g.end.labels?.marginPoints??null}));
    await writeFile(join(out,'result.json'),JSON.stringify({base:baseInfo.checkpointSha256,
      candidate:candInfo.checkpointSha256,visits:96,starts:starts.map(r=>r.moves),results},null,2));
  }finally{await Promise.all(Object.values(models).map(m=>m.close()));}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  main().catch(e=>{console.error(e);process.exitCode=1;});
