import {cubeBoard} from './practice-boards.mjs';
import {searchPosition,pickMove} from '../training/search.mjs';
import {createCubeNetwork} from './cube-network.mjs';

self.onmessage=async({data})=>{
  try{
    const graph=cubeBoard(5),history=[graph.rules.fresh()];
    for(const move of data.moves){
      const next=graph.rules.advance(history,move);
      if(typeof next==='string')throw Error(next);
      history.push(next);
    }
    const evaluate=await createCubeNetwork(data.asset,graph);
    const result=await searchPosition({graph,history,evaluate,visits:96});
    self.postMessage({move:pickMove(result.visits,Math.random,0)});
  }catch(error){self.postMessage({error:error.message});}
};
