import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {cubeBoard} from '../src/practice-boards.mjs';
import {newRecord, adjudicate} from '../src/training-referee.mjs';

function distances(graph,start){
  const dist=new Int16Array(graph.points.length).fill(-1),todo=[start];dist[start]=0;
  for(const p of todo)for(const n of graph.neighbors[p])if(dist[n]<0){
    dist[n]=dist[p]+1;todo.push(n);
  }
  return dist;
}
function endgame(graph,random){
  const n=graph.points.length;
  for(let attempt=0;attempt<100;attempt++){
    // Split by graph distance from two random, well-separated points. Shared
    // boundaries therefore vary independently of the M1 teaching positions.
    const first=distances(graph,Math.floor(random()*n));
    const far=Array.from(first.keys()).filter(i=>first[i]>=graph.faceSize);
    const second=distances(graph,far[Math.floor(random()*far.length)]);
    const tie=random()<0.5?1:2;
    const board=Uint8Array.from(first,(d,i)=>d<second[i]?1:d>second[i]?2:tie);
    const ids=Array.from(board.keys());
    for(let i=n-1;i>0;i--){const j=Math.floor(random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
    for(const color of [1,2]){
      let eyes=0;
      for(const p of ids)if(board[p]===color&&graph.neighbors[p].every(q=>board[q]===color)){
        board[p]=0;if(++eyes===3)break;
      }
    }
    const closed={...graph.rules.fresh(),board,passes:2};
    if(!adjudicate(graph,[closed]).labels)continue;
    const want=1+Math.floor(random()*3),dame=[];
    for(const p of ids){
      if(!board[p]||!graph.neighbors[p].every(q=>board[q]))continue;
      const colors=new Set(graph.neighbors[p].map(q=>board[q]));
      if(colors.size===2){
        board[p]=0;dame.push(p);if(dame.length===want)break;
      }
    }
    if(dame.length!==want)continue;
    // Certify that the generated starting position admits a legal cleanup.
    const turn=random()<.5?1:2,initialState={...graph.rules.fresh(),board,turn};
    const stack=[initialState];
    for(const p of dame){
      const next=graph.rules.advance(stack,p);
      if(typeof next==='string'||next.taken)break;
      stack.push(next);
    }
    if(stack.length!==dame.length+1)continue;
    for(let k=0;k<2;k++)stack.push(graph.rules.advance(stack,-1));
    if(!adjudicate(graph,stack).labels)continue;
    const record=newRecord(graph.faceSize);
    record.setup=Array.from(board.entries()).filter(([,color])=>color);
    record.turn=turn;record.source='dame-endgame';record.family='voronoi-dame';
    return record;
  }
  throw Error('无法生成可在填完单官后结算的收官起点。');
}

export function makeOpenings(size,games,seed,endgames){
  if(!Number.isSafeInteger(games)||games<1||!Number.isInteger(endgames)||endgames<0||endgames>games||
     !Number.isSafeInteger(seed))throw Error('局数、收官起点数或随机种子无效。');
  const graph=cubeBoard(size),starts=[];
  let rng=seed>>>0;
  const random=()=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<games;i++){
    const isEndgame=Math.floor((i+1)*endgames/games)>Math.floor(i*endgames/games);
    starts.push(isEndgame?endgame(graph,random):{...newRecord(size),source:'empty',family:'empty'});
  }
  return starts;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {values}=parseArgs({options:{size:{type:'string',default:'5'},games:{type:'string',default:'100'},
    endgames:{type:'string',default:'24'},seed:{type:'string',default:'6701'},out:{type:'string'}}});
  const json=JSON.stringify(makeOpenings(+values.size,+values.games,+values.seed,+values.endgames));
  if(values.out)await writeFile(values.out,json+'\n',{flag:'wx'});else console.log(json);
}
