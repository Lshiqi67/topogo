import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {cubeBoard} from '../src/practice-boards.mjs';
import {problems} from '../src/training-problems.mjs';
import {adjudicate,replay,validateSetup} from '../src/training-referee.mjs';
import {evaluateCase} from './evaluate.mjs';
import {InferenceClient} from './inference.mjs';
import {seeded} from './search.mjs';

// Preserve the original straight-three pocket and add a separately living black
// region. Build the test solely from geometry and the referee, before inference.
function makePosition(graph,problem,random){
  const [center,left,right]=problem.line;
  const pocket=new Set([...problem.record.setup.filter(([,color])=>color===1).map(([p])=>p),center,left,right]);
  const distance=new Int16Array(graph.points.length).fill(-1),queue=[center];
  distance[center]=0;
  for(const p of queue)for(const q of graph.neighbors[p])if(distance[q]===-1){
    distance[q]=distance[p]+1;
    queue.push(q);
  }
  for(let attempt=0;attempt<100;attempt++){
    const board=new Uint8Array(queue.length).fill(2);
    const rank=queue.map(p=>({p,key:distance[p]+random()*1.8})).sort((a,b)=>b.key-a.key);
    const extra=Math.floor(queue.length/2)-2-Math.floor(random()*5);
    for(const {p} of rank.slice(0,extra))board[p]=1;
    for(const p of pocket)board[p]=1;
    for(const p of [center,left,right])board[p]=0;
    const eyeOrder=queue.map(p=>({p,key:random()})).sort((a,b)=>a.key-b.key);
    for(const color of [1,2]){
      let eyes=0;
      for(const {p} of eyeOrder){
        if(pocket.has(p)||board[p]!==color||!graph.neighbors[p].every(q=>board[q]===color))continue;
        board[p]=0;
        if(++eyes===2)break;
      }
    }
    if(graph.rules.group(board,problem.target).stones.size!==pocket.size-3)continue;
    // A rough boundary can strand a stone away from either pair of eyes.
    try{validateSetup(graph,{board});}catch{continue;}
    const record={...problem.record,setup:Array.from(board.entries()).filter(([,color])=>color),split:'evaluation'};
    function certify(moves){
      const {history}=replay({...record,moves});
      return adjudicate(graph,history).labels;
    }
    const liveLine=[-1,center,-1,-1];
    const live=certify(liveLine);
    if(live?.winner!==1)continue;
    // Follow the M1 capture line. When the narrow referee needs extra cleanup,
    // white connects stones inside its own territory while black passes.
    const killLine=[center,left,right];
    const {history}=replay({...record,moves:killLine});
    if(history.at(-1).board[problem.target]!==0)continue;
    let dead=certify([...killLine,-1,-1]);
    while(!dead){
      const s=history.at(-1);
      const nextPoint=[...pocket].find(p=>!s.board[p]&&graph.neighbors[p].some(q=>s.board[q]===2));
      if(nextPoint===undefined)break;
      for(const m of [-1,nextPoint]){
        const next=graph.rules.advance(history,m);
        if(typeof next==='string')throw Error(next);
        history.push(next);killLine.push(m);
      }
      dead=certify([...killLine,-1,-1]);
    }
    if(dead?.winner===2)return {record,liveMargin:live.marginPoints,killMargin:dead.marginPoints,
      liveLine,killLine:[...killLine,-1,-1]};
  }
  throw Error('Could not certify opposite winners for '+problem.id+' on size '+graph.faceSize);
}

export function closeEyes(seed=918231,sizes=[5,9]){
  const cases=[];
  for(const size of sizes){
    const graph=cubeBoard(size),random=seeded(seed+size);
    for(const problem of problems(graph).filter(p=>p.family==='eye-three'&&p.record.turn===2)){
      const proof=makePosition(graph,problem,random);
      for(const turn of [1,2]){
        const record={...proof.record,turn};
        const originalHistory=replay({...problem.record,turn}).history;
        cases.push({size,graph,...proof,record,turn,history:replay(record).history,originalHistory,
          id:problem.id+'-turn-'+turn,answers:problem.answers,split:'evaluation',family:'close-straight-three'});
      }
    }
  }
  return cases;
}

async function main(){
  const [koala,out,...paths]=process.argv.slice(2);
  if(!out||!paths.length)throw Error('Usage: node training/round2-close-eyes.mjs KOALA RESULT.json CHECKPOINT.pt [...]');
  const cases=closeEyes(),models=[];
  for(const checkpoint of paths){
    const client=new InferenceClient({koala,checkpoint,device:'cuda'});
    try{
      const info=await client.info(),rows=[],originalRows=[];
      for(let i=0;i<cases.length;i+=7){
        for(const original of [false,true]){
          const results=await Promise.all(cases.slice(i,i+7).map((c,k)=>{
            const example=original?{...c,family:'eye-three',history:c.originalHistory}:c;
            return evaluateCase(example,(g,s)=>client.evaluate(g,s),{visits:96,seed:97089+i+k});
          }));
          (original?originalRows:rows).push(...results);
        }
      }
      models.push({checkpoint,sha256:info.checkpointSha256,rows,originalRows});
    }finally{await client.close();}
  }
  const proofs=cases.filter(c=>c.turn===2).map(({id,record,liveMargin,killMargin,liveLine,killLine})=>
    ({id,record,liveMargin,killMargin,liveLine,killLine}));
  await writeFile(out,JSON.stringify({visits:96,positions:proofs,models},null,2)+'\n');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  main().catch(e=>{console.error(e);process.exitCode=1;});
