import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {cubeBoard} from '../src/practice-boards.mjs';
import {problems} from '../src/training-problems.mjs';
import {adjudicate,newRecord,replay} from '../src/training-referee.mjs';
import {evaluateCase,evaluateEnd} from './evaluate.mjs';
import {InferenceClient} from './inference.mjs';
import {encodePosition,seeded} from './search.mjs';

function recordFor(board,turn){
  const record=newRecord(5);
  record.setup=Array.from(board.entries()).filter(([,color])=>color);
  return {...record,turn,split:'evaluation'};
}

function finish(record,moves){
  const {graph,history}=replay({...record,moves:[...record.moves,...moves,-1,-1]});
  const {labels}=adjudicate(graph,history);
  if(!labels)return null;
  return {graph,history,labels,position:encodePosition(graph,history.slice(0,-1))};
}

export function closeTerritoryCases(seed=974615){
  const graph=cubeBoard(5),random=seeded(seed);
  const original=problems(graph).find(p=>p.id==='fence');
  const template=replay(original.record).history[0].board;
  const [gate,,capture]=original.line,inside=original.alternative[2];
  const protectedPoints=new Set([original.target]);
  for(const [p,color] of template.entries())if(!color||p===original.target){
    protectedPoints.add(p);
    for(const q of graph.neighbors[p])protectedPoints.add(q);
  }
  const positions=[],ends=[],seen=new Set();
  for(let attempt=0;seen.size<12;attempt++){
    if(attempt>=3000)throw Error('Could not generate enough certified close endgames');
    const board=template.slice();
    // Move ten distant boundary stones from white to black to shift the
    // certified reference margins by 20 points, preserving the local gate.
    for(let i=0;i<10;i++){
      const choices=Array.from(board.keys()).filter(p=>board[p]===2&&!protectedPoints.has(p)&&
        graph.neighbors[p].some(q=>board[q]===1));
      if(!choices.length)break;
      board[choices[Math.floor(random()*choices.length)]]=1;
    }
    const fingerprint=board.join('');
    if(seen.has(fingerprint))continue;
    const black=recordFor(board,1);
    let closed,invaded;
    try{
      closed=finish(black,[gate,-1,capture]);
      invaded=finish(black,[capture,gate,inside]);
    }catch{continue;} // Changing a boundary can leave a starting stone without liberties.
    if(closed?.labels.marginPoints!==0.5||invaded?.labels.marginPoints!==-1.5)continue;
    const white={...black,moves:[capture]};
    const missed=finish(white,[-1,gate]);
    if(missed?.labels.marginPoints!==closed.labels.marginPoints)continue;

    // Remove one ordinary black boundary stone from the settled position.
    // Either player can now win by taking the last shared point.
    const settled=closed.history.at(-1).board;
    const points=Array.from(settled.keys()).filter(p=>settled[p]===1&&!protectedPoints.has(p)&&
      graph.neighbors[p].some(q=>settled[q]===1)&&graph.neighbors[p].some(q=>settled[q]===2));
    const turn=seen.size%2+1;
    let last;
    while(points.length){
      const [point]=points.splice(Math.floor(random()*points.length),1);
      const open=settled.slice();open[point]=0;
      const record=recordFor(open,turn);
      let won,lost;
      try{won=finish(record,[point]);lost=finish(record,[-1,point]);}catch{continue;}
      const ownMargin=turn===1?.5:-1.5,opponentMargin=turn===1?-1.5:.5;
      if(won?.labels.marginPoints===ownMargin&&lost?.labels.marginPoints===opponentMargin&&
          won.history.at(-3).taken===0&&lost.history.at(-3).taken===0){
        last={record,point};break;
      }
    }
    if(!last)continue;
    const geometry=seen.size+1;
    for(const [family,record,answer] of [['seal',black,gate],['enter',white,gate],['last-dame',last.record,last.point]]){
      const {history}=replay(record);
      positions.push({size:5,id:family+'-'+geometry,geometry,family,split:'evaluation',
        graph,history,record,answers:[answer]});
    }
    for(const [line,result] of [['seal',closed],['enter',invaded]]){
      ends.push({size:5,id:line+'-end-'+geometry,geometry,line,split:'evaluation',
        family:'close-territory',graph,position:result.position,labels:result.labels});
    }
    seen.add(fingerprint);
  }
  return {positions,ends};
}

async function main(){
  const [koala,out,...checkpoints]=process.argv.slice(2);
  if(!out||!checkpoints.length)throw Error('Usage: node training/eval-close-territory.mjs KOALA OUTPUT.json CHECKPOINT.pt [...]');
  const {positions,ends}=closeTerritoryCases(),models=[];
  for(const checkpoint of checkpoints){
    const client=new InferenceClient({koala,checkpoint,device:'cuda'});
    try{
      const info=await client.info();
      const rows=await Promise.all(positions.map((p,i)=>
        evaluateCase(p,(g,s)=>client.evaluate(g,s),{visits:96,seed:38731+i})));
      const margins=await Promise.all(ends.map(p=>evaluateEnd(p,(g,s,o)=>client.evaluate(g,s,o))));
      models.push({checkpoint,sha256:info.checkpointSha256,rows,margins});
    }finally{await client.close();}
  }
  const records=positions.map(({id,record,answers})=>({id,record,answers}));
  await writeFile(out,JSON.stringify({seed:974615,visits:96,records,models},null,2)+'\n');
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  main().catch(e=>{console.error(e);process.exitCode=1;});
