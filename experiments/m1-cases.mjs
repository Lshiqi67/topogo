import {cubeBoard} from '../src/practice-boards.mjs';
import {problems} from '../src/training-problems.mjs';
import {searchGoMove} from '../src/go-search.mjs';
import {replay} from '../src/training-referee.mjs';

const cases=[];
for(const size of [5,7,9]){
  const graph=cubeBoard(size);
  const edges=graph.neighbors.flatMap((ns,i)=>ns.filter(j=>i<j).map(j=>[i,j]));
  for(const p of problems(graph)){
    if(p.split!=='holdout'&&!(size===9&&p.family==='eye-three'))continue;
    const {history}=replay(p.record);
    let seed=67;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const stats={};
    const old=searchGoMove(graph.neighbors,graph.rules,history,{simulations:32,timeMs:Infinity,random,stats});
    cases.push({size,id:p.id,split:p.split,family:p.family,answers:p.answers,old,visits:stats.simulations??0,
      turn:p.record.turn,colors:[...history[0].board],edges});
  }
}
console.log(JSON.stringify(cases));
