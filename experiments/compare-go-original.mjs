import {boards} from '../src/practice-boards.mjs';
import {searchGoMove} from '../src/go-search.mjs';
import {chooseGoMove as previous} from './baselines/go-before-mcts.mjs';

const simulations=Number(process.argv[2]||32);
const ids=process.argv.slice(3);
const rng=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
for(const b of ids.length?ids.map(id=>boards[id]):Object.values(boards)){
  const initial=[b.rules.fresh()], setup=rng(81083);
  while(initial.length<13){
    const trial=b.rules.advance(initial,Math.floor(setup()*b.points.length));
    if(typeof trial!=='string')initial.push(trial);
  }
  for(const color of [1,2]){
    const h=initial.slice(), random=[null,rng(99521),rng(55131)];
    while(h.at(-1).passes<2&&h.length<4*b.points.length){
      const {turn}=h.at(-1),stack=h.slice(-24);
      const j=turn===color?searchGoMove(b.neighbors,b.rules,stack,{simulations,random:random[turn]}):previous(b.neighbors,b.rules,stack,random[turn]);
      const s=b.rules.advance(stack,j);if(typeof s==='string')throw Error(s);h.push(s);
    }
    const s=h.at(-1),area=b.rules.countArea(s.board,[]);
    console.log(b.id,'MCTS',color,'moves',h.length-1,'passes',s.passes,'margin for MCTS',((color===1?1:-1)*(area.black-area.white)).toFixed(1));
  }
}
