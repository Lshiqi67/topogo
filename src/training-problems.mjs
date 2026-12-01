import {newRecord} from './training-referee.mjs';

// All rotations, starting colours and sizes of one shape stay in the same split.
export function problems(graph){
  const size=graph.faceSize,r=(size-1)/2, index=new Map(graph.points.map((p,i)=>[p.join(),i]));
  const at=(x,y,z)=>index.get([x,y,z].join());
  const blank=()=>new Uint8Array(graph.points.length);
  const result=[];
  function add(id,family,split,title,note,board,turn,line,target,answers=[line[0]]){
    const record=newRecord(size);
    record.turn=turn;record.setup=Array.from(board.entries()).filter(([,v])=>v);
    result.push({id,family,split,title,note,record,line,target,answers});
  }
  // Place the eye on any face, or unfold the front/right seam into a strip.
  for(let layout=0;layout<7;layout++){
    const edge=layout===6;
    const pos=(u,v)=>edge?(u<=0?at(r+u,v,r):at(r,v,r-u)):graph.faces[layout].id(u+r,v+r);
    const b=blank().fill(2);
    for(let u=-2;u<=2;u++)for(let v=-1;v<=1;v++)b[pos(u,v)]=1;
    for(let u=-1;u<=1;u++)b[pos(u,0)]=0;
    // Two faraway true eyes anchor the surrounding white chain.
    const eyes=[];
    for(let j=0;j<b.length&&eyes.length<2;j++)if(b[j]===2&&graph.neighbors[j].every(n=>b[n]===2)&&eyes.every(p=>!graph.neighbors[j].includes(p))){
      eyes.push(j);b[j]=0;
    }
    const where=edge?'跨棱':graph.faces[layout].name+'面';
    for(const turn of [1,2]){
      const kill=turn===2;
      add('eye-'+layout+'-'+turn,'eye-three','diagnostic',where+'直三 · '+(kill?'白先破眼':'黑先做活'),
        kill?'白点中央。演示黑应在端点，白收紧最后一气，提走黑块。':'黑占中央，左右两端各成一眼。白无法在任一眼内落子。',
        b,turn,kill?[pos(0,0),pos(-1,0),pos(1,0)]:[pos(0,0)],pos(-2,0));
      if(kill){
        const p=result.at(-1);
        p.lineNames=['黑应在端点','黑脱先后反提'];
        p.alternative=[pos(0,0),-1,pos(-1,0),pos(1,0),pos(-1,0),pos(0,0),pos(-1,0)];
      }
    }
  }
  const halves=()=>Uint8Array.from(graph.points,([x])=>x<=0?1:2);
  const a=at(0,-1,r),b=at(0,1,r),extra=at(-r,0,0);
  const race=halves();for(const j of [a,b,extra])race[j]=0;
  add('race','shared-liberties','holdout','共气对杀 · 黑先','黑有一口独气和两口共气，白只有两口共气。黑紧任一共气，白无法收黑的独气，黑再紧另一口提白。',
    race,1,[a,-1,b],at(1,0,r),[a,b]);
  const mutual=halves();mutual[a]=mutual[b]=0;
  add('seki','two-shared-seki','diagnostic','双活 · 谁先填气谁被提','双方各有两口共气。双方停手可核对公空。试下任一共气，对方再占另一点即可提走先动的一方。',
    mutual,1,[-1,-1],at(1,0,r));

  // A one-liberty black stone on the right face can connect over the seam to
  // the independently alive black chain on the front face.
  const edge=blank().fill(2), seam=at(r,0,r), isolated=at(r,0,r-1);
  for(let x=-r;x<=r;x++)for(let y=-r;y<=r;y++)edge[at(x,y,r)]=1;
  edge[at(-1,-1,r)]=edge[at(-1,1,r)]=0;edge[seam]=0;edge[isolated]=1;
  edge[at(-1,-1,-r)]=edge[at(-1,1,-r)]=0;
  add('connect','seam-connection','holdout','跨棱接应 · 黑先','右面黑一子只剩棱上一气。补在共用交点，黑子便与前面有两眼的大块连通。',
    edge,1,[seam],isolated);

  // Compare two complete variations with the same dead stone eventually removed.
  const fence=Uint8Array.from(graph.points,([x])=>x<0?1:2);
  const gate=at(0,0,r),inside=at(-1,0,r),prey=at(-r,0,-1),take=at(-r,0,0);
  fence[at(0,1,r)]=1;fence[gate]=fence[inside]=fence[take]=0;fence[prey]=2;
  for(const y of [-1,1]){fence[at(-r,y,r)]=0;fence[at(r,y,-r)]=0;}
  add('fence','territory-gate','holdout','围空取舍 · 封口还是提子','黑先封前面缺口，左面的白死子仍可随后收掉。若先提，白抢占缺口。比较两条变化的黑白面积差。',
    fence,1,[gate,-1,take,-1,-1],prey);
  result.at(-1).alternative=[take,gate,inside,-1,-1];
  result.at(-1).lineNames=['先封口','先提子'];

  const pocket=halves(),prisoner=at(-r,0,r),liberty=at(-r+1,0,r);
  pocket[prisoner]=2;
  for(const p of [liberty,at(-r,-1,0),at(r,-1,0),at(r,1,0)])pocket[p]=0;
  add('prisoner','invaded-eye','diagnostic','跨棱死子 · 双停数子',
    '棱上的白子只剩一气。比较双方直接停手和黑棋先提再停手，两条变化数出相同的面积差。',
    pocket,1,[-1,-1],prisoner);
  result.at(-1).alternative=[liberty,-1,-1];
  result.at(-1).lineNames=['双停，自动标死','先提净再数子'];

  // Local single-stone sacrifice. Away from the setup both players can play elsewhere.
  const ko=blank(), center=at(0,0,r), north=at(0,1,r);
  ko[center]=2;
  for(const j of graph.neighbors[center])if(j!==north)ko[j]=1;
  for(const j of graph.neighbors[north])if(j!==center)ko[j]=2;
  add('ko','simple-ko','diagnostic','单劫 · 提后须找劫材','黑提白一子后，白不能立即回提。在别处找劫材并得到应手之后，白才可回提。',
    ko,1,[north,at(-r,-r,-r),at(r,r,-r),center],center);
  const snap=blank(),bait=at(0,0,r),reply=at(1,0,r),partner=at(2,0,r);
  for(const j of graph.neighbors[bait])if(j!==reply)snap[j]=2;
  for(const j of graph.neighbors[reply])if(j!==bait&&j!==partner)snap[j]=1;
  for(const j of graph.neighbors[partner])if(j!==reply)snap[j]=1;
  snap[partner]=2;
  add('snap','snapback','diagnostic','扑与倒扑 · 提一还二','黑扑入，白若提走这一子，黑即可原处反提两子。由于提后盘面不同，这手反提合法。',
    snap,1,[bait,reply,bait],partner);
  return result;
}
