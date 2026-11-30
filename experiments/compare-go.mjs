import {readFile, writeFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {boards} from '../src/practice-boards.mjs';
import {searchGoMove} from '../src/go-search.mjs';
import {chooseGoMove as heuristic} from './baselines/go-before-mcts.mjs';

// Keep the historical opening, colour-specific random streams, history window and move cap.
const {values,positionals}=parseArgs({allowPositionals:true,options:{
  simulations:{type:'string',default:'32'},out:{type:'string'}
}});
const simulations=Number(values.simulations);
if(!Number.isSafeInteger(simulations)||simulations<1)throw Error('Expected --simulations to be a positive integer.');
const ids=positionals.length?positionals:['torus'];
for(const id of ids)if(!Object.hasOwn(boards,id))throw Error('Unknown board: '+id);
function rng(seed){
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
}
const page=await readFile(new URL('../src/torus.html',import.meta.url),'utf8');
const report={webVersion:page.match(/class="site-version">([^<]+)/)[1],node:process.version,platform:process.platform,
  simulations,mctsTimeMs:1500,heuristicBudgetMs:180,setupSeed:81083,blackSeed:99521,whiteSeed:55131,games:[]};
for(const id of ids){
  const board=boards[id],opening=[board.rules.fresh()],setup=rng(report.setupSeed);
  while(opening.length<13){
    const trial=board.rules.advance(opening,Math.floor(setup()*board.points.length));
    if(typeof trial!=='string')opening.push(trial);
  }
  for(const mctsSide of [1,2]){
    const history=opening.slice(),random=[null,rng(report.blackSeed),rng(report.whiteSeed)];
    while(history.at(-1).passes<2&&history.length<4*board.points.length){
      const {turn}=history.at(-1),stack=history.slice(-24);
      const move=turn===mctsSide
        ?searchGoMove(board.neighbors,board.rules,stack,{simulations,timeMs:report.mctsTimeMs,random:random[turn]})
        :heuristic(board.neighbors,board.rules,stack,random[turn],report.heuristicBudgetMs);
      const next=board.rules.advance(stack,move);
      if(typeof next==='string')throw Error(next);
      history.push(next);
    }
    const last=history.at(-1),area=board.rules.countArea(last.board,[]);
    report.games.push({board:id,mctsSide,openingLength:12,moves:history.slice(1).map(s=>s.last),
      stop:last.passes===2?'two-passes':'move-cap',black:area.black,white:area.white});
  }
}
const json=JSON.stringify(report,null,2)+'\n';
if(values.out)await writeFile(values.out,json);else process.stdout.write(json);
