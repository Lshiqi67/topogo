import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {cubeBoard} from '../src/practice-boards.mjs';
import {newRecord,replay} from '../src/training-referee.mjs';
import {seeded} from './search.mjs';
import {makeOpenings} from './openings.mjs';

// Vary the global stakes with independently living stones elsewhere. Any
// invasion prefix belongs to the opening and contributes no training target.
function fight(graph,index,random){
  const shapes=[[[0,0],[-1,0],[1,0],[0,1]],[[0,0],[-1,0],[1,0],[0,1],[-1,1]]];
  const invaded=index%3===2,defender=index%2+1,attacker=3-defender;
  for(let attempt=0;attempt<1000;attempt++){
    const f=graph.faces[Math.floor(6*random())], shape=shapes[(index+attempt)%2];
    const turn=Math.floor(random()*4),flip=random()<.5?-1:1;
    function id(x,y){
      x*=flip;for(let i=0;i<turn;i++)[x,y]=[-y,x];return f.id(x+2,y+2);
    }
    const eye=shape.map(([x,y])=>id(x,y)), rectangle=[];
    for(let x=-2;x<=2;x++)for(let y=-1;y<=2;y++)rectangle.push(id(x,y));
    const wall=new Set(rectangle.flatMap(p=>graph.neighbors[p]).filter(p=>!rectangle.includes(p)));
    const state=graph.rules.fresh(),b=state.board;
    const noise=graph.points.map(()=>random()*.8);
    const lateral=[0,1,2].filter(i=>i!==f.axis);
    const slopes=lateral.map(()=>random()-.5);
    const cut=random()*2-1.5;
    graph.points.forEach((p,i)=>{
      const h=p[f.axis]*f.side+slopes.reduce((s,v,j)=>s+v*p[lateral[j]],0)+noise[i];
      b[i]=h>=cut?attacker:defender;
    });
    for(const p of wall)b[p]=attacker;
    for(const p of rectangle)b[p]=defender;
    for(const p of eye)b[p]=0;
    const order=graph.points.map((_,i)=>[random(),i]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
    let valid=true;
    for(const color of [1,2]){
      let k=0;
      for(const p of order)if(!rectangle.includes(p)&&!wall.has(p)&&b[p]===color&&graph.neighbors[p].every(q=>b[q]===color)){
        b[p]=0;if(++k===2)break;
      }
      if(k!==2)valid=false;
    }
    if(!valid)continue;
    const weak=graph.rules.group(b,rectangle.find(p=>b[p]===defender)).stones;
    if(weak.size!==rectangle.length-eye.length)continue;
    // Area scores in two illustrative resolutions bracket the komi. They
    // only select competitive starts; the referee scores actual played games.
    const alive=graph.rules.countArea(b,[]),dead=graph.rules.countArea(b,weak);
    if((alive.black-alive.white)*(dead.black-dead.white)>=0)continue;
    const rec=newRecord(5);
    rec.turn=attacker;rec.setup=Array.from(b.entries()).filter(([,c])=>c);
    if(invaded)rec.moves.push(eye[1+Math.floor(random()*(eye.length-1))]);
    rec.family=shape.length===4?'pyramid-four':'bulky-five';
    rec.source=invaded?'invasion-response':'eye-attack';rec.split='train';
    try{replay(rec);}catch{continue;}
    return rec;
  }
  throw Error('No eligible fight');
}
export function round2Openings(){
  const g=cubeBoard(5),rng=seeded(25702),starts=makeOpenings(5,40,6702,10);
  const pool=makeOpenings(5,120,6703,120).filter(r=>{
    const {history}=replay(r),a=g.rules.countArea(history[0].board,[]);
    return Math.abs(a.black-a.white)<=8;
  });
  if(pool.length<10)throw Error('Insufficient near-komi starts');
  let end=0,empty=0,battle=0;
  return starts.map(r=>{
    if(r.source==='dame-endgame')return {...pool[end++],source:'close-endgame'};
    if(empty++%3===0)return r;
    return fight(g,battle++,rng);
  });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(!process.argv[2])throw Error('Usage: node training/round2-openings.mjs OUTPUT.json');
  await writeFile(process.argv[2],JSON.stringify(round2Openings())+'\n',{flag:'wx'});
}
