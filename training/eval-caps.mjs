import {createHash} from 'node:crypto';
import {cubeBoard} from '../src/practice-boards.mjs';
import {adjudicate} from '../src/training-referee.mjs';
import {encodePosition,seeded} from './search.mjs';

export const capSeed=481397;
const family='two-caps-and-belt';

function capBoard(graph,random){
  const size=graph.faceSize,r=(size-1)/2,axis=Math.floor(random()*3),sign=random()<.5?-1:1;
  // Roughen each circular boundary over a random arc. Keep a connected belt
  // and allow a different thickness for each cap on the larger board.
  const caps=[-1,1].map(side=>({side,depth:size===9?Math.floor(random()*2):0,
    phase:random()*Math.PI*2,width:(.18+.45*random())*Math.PI}));
  const region=graph.points.map(p=>{
    const h=p[axis]*sign,angle=Math.atan2(p[(axis+1)%3],p[(axis+2)%3]);
    const i=caps.findIndex(c=>{
      const inArc=Math.cos(angle-c.phase)>Math.cos(c.width);
      return c.side*h>=r-c.depth-Number(inArc);
    });
    return i<0?2:i; // 0,1 are disconnected caps of black stones; 2 is a white belt.
  });
  const board=Uint8Array.from(region,z=>z===2?2:1);
  if(Math.abs(board.reduce((n,color)=>n+(color===1?1:-1),0))<=7.5)return null;
  const ids=Array.from(board.keys());
  for(let i=ids.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];
  }
  for(const zone of [0,1,2]){
    const desired=2+Math.floor(random()*2);let eyes=0;
    for(const p of ids)if(region[p]===zone&&graph.neighbors[p].every(q=>region[q]===zone&&board[q])){
      board[p]=0;if(++eyes===desired)break;
    }
    if(eyes<desired)return null;
  }
  const chains=[0,0,0],seen=new Set();
  for(const p of ids)if(board[p]&&!seen.has(p)){
    for(const q of graph.rules.group(board,p).stones)seen.add(q);
    chains[board[p]]++;
  }
  return chains[1]===2&&chains[2]===1?board:null;
}

// This generator is evaluation-only. All positions pass the same M1
// adjudicator used for labels. Paired boards invert stone colours but retain
// black's komi. Each original geometry has a different pocket/eye placement.
export function capCases(){
  const cases=[];
  for(const size of [5,9]){
    const graph=cubeBoard(size),random=seeded(capSeed+size),shapes=new Set();
    for(let attempt=0;shapes.size<12;attempt++){
      if(attempt>=1000)throw Error('Could not generate certified held-out positions');
      const board=capBoard(graph,random);
      if(!board)continue;
      const fingerprint=createHash('sha256').update(board).digest('hex');
      if(shapes.has(fingerprint))continue;
      const pair=[];
      for(const invert of [false,true]){
        const stones=invert?board.map(color=>color?3-color:0):board;
        const state={...graph.rules.fresh(),board:stones};
        const stack=[state];
        const area=graph.rules.countArea(stones,[]);
        const winner=area.black>area.white?1:2;
        // Alternate winner-to-move and loser-to-move between geometry pairs.
        state.turn=shapes.size%2?winner:3-winner;
        stack.push(graph.rules.advance(stack,-1));
        const position=encodePosition(graph,stack);
        stack.push(graph.rules.advance(stack,-1));
        const {labels}=adjudicate(graph,stack);
        if(!labels||labels.winner!==winner)break;
        pair.push({size,id:'caps-'+shapes.size+'-'+(invert?'inverted':'original'),
          geometry:fingerprint,line:'double-pass',family,split:'auxiliary',graph,position,labels});
      }
      if(pair.length===2&&pair[0].labels.winner!==pair[1].labels.winner){
        shapes.add(fingerprint);cases.push(...pair);
      }
    }
  }
  return cases;
}
