const directions=[[1,0],[0,1],[1,1],[1,-1]];

// Unfold a cube edge by rotating its outward step into the adjacent face.
// At a vertex three faces meet, so a line can end there but cannot travel through it.
function cubeLine(face,u,v,du,dv,limit,index){
  let point=face.position(u,v),normal=face.axis;
  const step=face.position(u+du,v+dv).map((n,i)=>n-point[i]);
  const line=[face.id(u,v)];
  while(line.length<5){
    const edge=step.findIndex((d,i)=>Math.abs(point[i]+d)>limit);
    if(edge>=0){
      if(line.length===1)return null; // Another starting face covers this direction.
      step[normal]=-Math.sign(point[normal]);
      step[edge]=0;
      normal=edge;
    }
    point=point.map((n,i)=>n+step[i]);
    line.push(index.get(point.join()));
    if(line.length<5&&point.every(n=>Math.abs(n)===limit))return null;
  }
  return line;
}

export function createGomokuRules(topology){
  const size=topology.points.length,through=Array.from({length:size},()=>[]);
  const indexed=new Set(),lines=[];
  function add(line){
    if(!line||line.includes(-1))return;
    const key=(line[0]<line[4]?line:line.slice().reverse()).join();
    if(indexed.has(key))return;
    indexed.add(key);
    lines.push(line);
    for(const j of line)through[j].push(line);
  }
  if(topology.id==='cube'||topology.id==='projective'){
    const index=new Map(topology.points.map((p,j)=>[p.join(),j]));
    if(topology.id==='projective'){
      for(const [j,p] of topology.points.entries())index.set(p.map(x=>-x).join(),j);
    }
    const limit=(topology.faceSize-1)/2;
    for(const face of topology.faces){
      for(let v=0;v<topology.faceSize;v++)for(let u=0;u<topology.faceSize;u++){
        for(const [du,dv] of directions){
          add(cubeLine(face,u,v,du,dv,limit,index));
          add(cubeLine(face,u,v,-du,-dv,limit,index));
        }
      }
    }
  }else{
    // Keep the five samples in the same unfolded chart. pointId applies the
    // periodic identification, including the reflected row on an odd Möbius lap.
    for(const [u,v,face] of topology.points)for(const [du,dv] of directions){
      add(Array.from({length:5},(_,k)=>topology.pointId(u+k*du,v+k*dv,face)));
    }
  }

  function fresh(){
    return {board:new Uint8Array(size),turn:1,last:-1,result:null,winningPoints:[]};
  }
  function advance(history,j){
    const prev=history.at(-1);
    if(prev.result)return '本局已结束。';
    if(!Number.isInteger(j)||j<0||j>=size)return '请在棋盘交点落子。';
    if(prev.board[j])return '这里已有棋子。';
    const board=prev.board.slice(),side=prev.turn;
    board[j]=side;
    const wins=through[j].filter(line=>line.every(n=>board[n]===side));
    const winningPoints=[...new Set(wins.flat())];
    let result=null;
    if(wins.length)result=side===1?'黑方胜':'白方胜';
    else if(!board.includes(0))result='和棋';
    return {board,turn:3-side,last:j,result,winningPoints};
  }
  return {fresh,advance,lines};
}
