import {readFile,writeFile,appendFile,mkdir,rename} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {cubeBoard} from '../src/practice-boards.mjs';
import {adjudicate,newRecord,refereeVersion,replay} from '../src/training-referee.mjs';
import {InferenceClient} from './inference.mjs';
import {pickMove,searchPosition,seeded} from './search.mjs';

function assertTrainingSplit(opening){
  if(opening.split!=null&&opening.split!=='train')
    throw Error('Opening split '+opening.split+' cannot be used for training.');
}

export async function playTrainingGame({opening,gameId,seed,visits,maxPlies,maxResumes,evaluate}){
  assertTrainingSplit(opening);
  const {graph,history}=replay(opening);
  if(history.at(-1).passes===2)throw Error('Training opening already stopped: '+gameId);
  const source=opening.source??'empty';
  const record={...newRecord(opening.size),setup:opening.setup,turn:opening.turn,moves:[...opening.moves],
    gameId,source,family:opening.family??source,split:'train',seed,openingPlies:opening.moves.length};
  const random=seeded(seed),samples=[];
  let resumes=0,end={status:'move-limit',labels:null};
  for(let decision=0;decision<maxPlies;decision++){
    const result=await searchPosition({graph,history,visits,random,noise:true,evaluate:p=>evaluate(graph,p)});
    const {position}=result;
    // Anneal independently of the record prefix, so course openings of equal
    // length receive the same amount of early position diversity.
    const temp=decision<Math.ceil(graph.points.length/4)?1:.2;
    const move=pickMove(result.visits,random,temp);
    samples.push({size:opening.size,gameId,source,family:record.family,split:record.split,...position,visits:result.visits,move});
    const state=graph.rules.advance(history,move);
    if(typeof state==='string')throw Error('Self-play selected an illegal move: '+state);
    history.push(state);record.moves.push(move);
    if(state.passes===2){
      end=adjudicate(graph,history);
      if(end.labels||resumes>=maxResumes||decision+1===maxPlies)break;
      const resumed=graph.rules.advance(history,-2);
      history.push(resumed);record.moves.push(-2);resumes++;
      end={status:'move-limit',labels:null};
    }
  }
  record.end=end;
  const labels=end.labels;
  for(const row of samples){
    row.value=labels?(labels.winner===0?0:labels.winner===row.turn?1:-1):null;
    row.score=labels?labels.marginPoints*(row.turn===1?1:-1):null;
    row.ownership=labels?.ownership??null;
  }
  return {record,samples,resumes};
}

function argumentsFor(args){
  const names=['out','games','size','visits','parallel','max-plies','openings','seed','device','python',
    'init','checkpoint','resumes','koala'];
  const {values:v}=parseArgs({args,options:Object.fromEntries(names.map(n=>[n,{type:'string'}]))});
  const integer=(key,fallback,min,max)=>{
    const n=Number(v[key]??fallback);
    if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('Invalid --'+key+': '+n);
    return n;
  };
  const size=integer('size',5,5,9);
  if(![5,7,9].includes(size)||!v.out||!v.koala)throw Error('Required: --out DIR --koala PATH; --size is 5, 7 or 9.');
  const count=cubeBoard(size).points.length;
  const options={out:resolve(v.out),size,games:integer('games',100,1,100000),visits:integer('visits',16,1,4096),
    parallel:integer('parallel',16,1,256),maxPlies:integer('max-plies',3*count,1,9000),
    maxResumes:integer('resumes',2,0,100),seed:integer('seed',67,0,2**32-1),openings:v.openings,
    python:v.python??'python',koala:v.koala,init:v.init??'koala',checkpoint:v.checkpoint,device:v.device??'auto'};
  if(!['random','koala'].includes(options.init))throw Error('Invalid --init');
  return options;
}

async function runRound(o){
  const openings=o.openings?JSON.parse(await readFile(o.openings,'utf8')):Array.from({length:o.games},()=>newRecord(o.size));
  if(!Array.isArray(openings)||openings.length!==o.games)throw Error('Number of openings must match --games.');
  for(const record of openings){
    assertTrainingSplit(record);
    if(record.size!==o.size||record.moves.length+o.maxPlies+o.maxResumes>10000)
      throw Error('Opening size or record length exceeds the replay format.');
    replay(record);
  }
  const graph=cubeBoard(o.size);
  await mkdir(dirname(o.out),{recursive:true});
  // Never append one run to a previous dataset. A failed round can be inspected
  // through records/, but only a finished dataset has samples.jsonl and summary.json.
  await mkdir(o.out);
  const records=join(o.out,'records'),partial=join(o.out,'samples.partial');
  await mkdir(records);
  await writeFile(join(o.out,'graphs.json'),JSON.stringify({[o.size]:{points:graph.points,neighbors:graph.neighbors}}));
  await writeFile(partial,'',{flag:'wx'});
  const client=new InferenceClient(o),started=Date.now();
  try{
    const startInfo=await client.info();
    const summary={refereeVersion,games:0,certified:0,samples:0,certifiedSamples:0,resumes:0,reasons:{},bySource:{},
      config:{size:o.size,visits:o.visits,maxPlies:o.maxPlies,maxResumes:o.maxResumes,seed:o.seed,parallel:o.parallel,init:o.init},
      model:startInfo};
    let first=0,saved=Promise.resolve();
    async function save({record,samples,resumes}){
      await writeFile(join(records,record.gameId+'.json'),JSON.stringify(record)+'\n',{flag:'wx'});
      await appendFile(partial,samples.map(s=>JSON.stringify(s)).join('\n')+'\n');
      const source=record.source;
      const part=summary.bySource[source]??={games:0,certified:0,samples:0,certifiedSamples:0};
      summary.games++;part.games++;summary.resumes+=resumes;
      summary.samples+=samples.length;part.samples+=samples.length;
      if(record.end.labels){
        summary.certified++;part.certified++;
        summary.certifiedSamples+=samples.length;part.certifiedSamples+=samples.length;
      }else{
        const reason=record.end.status;
        summary.reasons[reason]=(summary.reasons[reason]??0)+1;
      }
      if(summary.games%10===0||summary.games===o.games)
        console.error('Games '+summary.games+'/'+o.games+'; certified '+summary.certified+'; positions '+summary.samples);
    }
    async function worker(){
      while(first<openings.length){
        const i=first++,gameId='game-'+String(i+1).padStart(4,'0');
        const result=await playTrainingGame({opening:openings[i],gameId,seed:(o.seed+Math.imul(i,2654435761))>>>0,
          visits:o.visits,maxPlies:o.maxPlies,maxResumes:o.maxResumes,evaluate:(g,p)=>client.evaluate(g,p)});
        saved=saved.then(()=>save(result));await saved;
      }
    }
    await Promise.all(Array.from({length:Math.min(o.parallel,o.games)},worker));
    const endInfo=await client.info();
    summary.finalModelInfo=endInfo;
    summary.inference=client.stats;
    summary.elapsedSeconds=(Date.now()-started)/1000;
    summary.gamesPerHour=3600*summary.games/summary.elapsedSeconds;
    summary.excluded=summary.games-summary.certified;
    summary.excludedFraction=summary.excluded/summary.games;
    await client.close();
    await rename(partial,join(o.out,'samples.jsonl'));
    await writeFile(join(o.out,'summary.json'),JSON.stringify(summary,null,2)+'\n');
    console.log(JSON.stringify(summary));
  }catch(error){client.abort();throw error;}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  runRound(argumentsFor(process.argv.slice(2))).catch(err=>{console.error(err);process.exitCode=1;});
}
