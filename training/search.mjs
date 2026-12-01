import {adjudicate} from '../src/training-referee.mjs';

export function seeded(seed){
  let state=seed>>>0;
  return ()=>{
    state=(state+0x6d2b79f5)>>>0;
    let x=Math.imul(state^state>>>15,state|1);
    x^=x+Math.imul(x^x>>>7,x|61);
    return ((x^x>>>14)>>>0)/4294967296;
  };
}

// For an empty point, placing a stone is non-suicidal iff it touches an empty
// point, connects to a chain with other liberties, or captures an enemy chain.
// Verify the sole possible simple-ko recapture through the webpage referee.
export function chainLiberties(graph,board){
  const seen=new Uint8Array(board.length),libs=new Uint16Array(board.length);
  for(let p=0;p<board.length;p++){
    if(!board[p]||seen[p])continue;
    const stones=[p],liberties=new Set();
    seen[p]=1;
    for(const stone of stones)for(const n of graph.neighbors[stone]){
      if(!board[n])liberties.add(n);
      else if(!seen[n]&&board[n]===board[p]){seen[n]=1;stones.push(n);}
    }
    for(const stone of stones)libs[stone]=liberties.size;
  }
  return libs;
}

export function encodePosition(graph,history){
  const state=history.at(-1), {board,turn,passes}=state;
  if(passes===2)throw Error('Requesting a policy for a stopped game.');
  const libs=chainLiberties(graph,board);
  let ko=-1;
  if(state.taken===1&&history.length>=2){
    const p=history.at(-2).board.findIndex((v,j)=>v&&!board[j]);
    if(p>=0&&String(graph.rules.advance(history,p)).includes('劫'))ko=p;
  }
  const legal=[];
  for(let p=0;p<board.length;p++){
    if(board[p]||p===ko)continue;
    if(graph.neighbors[p].some(n=>!board[n]||(board[n]===turn?libs[n]>1:libs[n]===1)))legal.push(p);
  }
  legal.push(-1);
  const recent=[];
  for(let i=history.length-1;i>0&&recent.length<5;i--)if(history[i].last!==-2)recent.push(history[i].last);
  return {board:[...board],turn,legal,recent,passes,ply:history.length-1,ko};
}

function gamma(shape,random){
  if(shape<1)return gamma(shape+1,random)*Math.pow(Math.max(Number.MIN_VALUE,random()),1/shape);
  const d=shape-1/3,c=1/Math.sqrt(9*d);
  for(;;){
    const u=Math.max(Number.MIN_VALUE,random());
    const x=Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*random()),v=(1+c*x)**3;
    if(v<=0)continue;
    const accept=random();
    if(accept<1-.0331*x**4||Math.log(accept)<.5*x*x+d*(1-v+Math.log(v)))return d*v;
  }
}

function expand(position,{policy,value},noise,random){
  if(!Array.isArray(policy)||policy.length!==position.board.length+1||!Number.isFinite(value)||Math.abs(value)>1.00001)
    throw Error('Invalid policy/value from model.');
  const {legal}=position,n=legal.length;
  const priors=legal.map(move=>policy[move===-1?position.board.length:move]);
  if(priors.some(p=>!Number.isFinite(p)||p<0))throw Error('Invalid legal-move prior.');
  const total=priors.reduce((a,b)=>a+b,0);
  const dirichlet=noise?legal.map(()=>gamma(10/n,random)):null;
  const norm=dirichlet?.reduce((a,b)=>a+b,0);
  const edges=legal.map((move,i)=>{
    // The uniform mixture gives every legal point some probability even if a
    // model trained on a different graph numerically underflows on that move.
    let prior=total ? .98*priors[i]/total+.02/n : 1/n;
    if(noise)prior=.75*prior+.25*dirichlet[i]/norm;
    return {move,prior,visits:0,total:0,child:null};
  });
  return {edges,value,visits:0};
}

function selectEdge(node,random){
  const coeff=1.5*Math.sqrt(1+node.visits);
  let best=-Infinity,winner=null,ties=0;
  for(const edge of node.edges){
    const q=edge.visits?edge.total/edge.visits:node.value;
    const priority=q+coeff*edge.prior/(1+edge.visits);
    if(priority>best){best=priority;winner=edge;ties=1;}
    else if(priority===best&&random()<1/++ties)winner=edge;
  }
  return winner;
}

export function pickMove(visits,random,temperature=1){
  const positive=visits.filter(([,n])=>n>0);
  if(!positive.length)throw Error('No visited legal moves.');
  const max=Math.max(...positive.map(([,n])=>n));
  if(temperature===0){
    const options=positive.filter(([,n])=>n===max);
    return options[Math.floor(random()*options.length)][0];
  }
  if(!(temperature>0))throw Error('Invalid move temperature.');
  const weights=positive.map(([,n])=>(n/max)**(1/temperature));
  let ticket=random()*weights.reduce((a,b)=>a+b);
  for(let i=0;i<weights.length;i++){ticket-=weights[i];if(ticket<=0)return positive[i][0];}
  return positive.at(-1)[0];
}

// value and edge.total use the side-to-play and the parent perspective,
// respectively. A resume changes neither the player nor the backup sign.
export async function searchPosition({graph,history,evaluate,visits,random=seeded(67),noise=false}){
  if(!Number.isInteger(visits)||visits<1)throw Error('visits must be a positive integer.');
  const position=encodePosition(graph,history);
  const root=expand(position,await evaluate(position),noise,random);
  for(let i=0;i<visits;i++){
    const stack=history.slice(),path=[];
    let node=root,value;
    for(;;){
      const edge=selectEdge(node,random);
      path.push([node,edge]);
      const next=graph.rules.advance(stack,edge.move);
      if(typeof next==='string')throw Error('Search disagrees with the referee: '+next);
      stack.push(next);
      if(next.passes===2){
        const {labels}=adjudicate(graph,stack);
        if(labels){
          value=labels.winner===0?0:labels.winner===next.turn?1:-1;
          break;
        }
        // A disputed double pass cannot yield a terminal reward.
        stack.push(graph.rules.advance(stack,-2));
      }
      if(!edge.child){
        const childPosition=encodePosition(graph,stack);
        edge.child=expand(childPosition,await evaluate(childPosition),false,random);
        value=edge.child.value;break;
      }
      node=edge.child;
    }
    for(let j=path.length-1;j>=0;j--){
      const [parent,edge]=path[j];
      value=-value;parent.visits++;edge.visits++;edge.total+=value;
    }
  }
  return {position,visits:root.edges.map(e=>[e.move,e.visits]),rootValue:root.value};
}
