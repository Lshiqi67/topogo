function createCubeGrid(size){
  if(![5,7,9].includes(size))throw Error('每面支持 5、7 或 9 路。');
  const radius=(size-1)/2, points=[], indices=new Map(), faces=[];
  const id=(...p)=>indices.get(p.join());
  for(let axis=0;axis<3;axis++)for(const side of [-1,1]){
    function coord(u,v){
      const p=[0,0,0];
      p[axis]=side*radius;p[(axis+1)%3]=u;p[(axis+2)%3]=v;
      return p;
    }
    const ids=[];
    for(let u=-radius;u<=radius;u++)for(let v=-radius;v<=radius;v++){
      const p=coord(u,v), key=p.join();
      if(!indices.has(key)){indices.set(key,points.length);points.push(p);}
      ids.push(indices.get(key));
    }
    faces.push({axis,side,coord,ids});
  }
  const neighbors=points.map(p=>{
    const result=[];
    for(let axis=0;axis<3;axis++)for(const delta of [-1,1]){
      const q=p.slice();q[axis]+=delta;
      const j=id(...q);if(j!==undefined)result.push(j);
    }
    return result;
  });
  return {points,neighbors,faces,id};
}
const {points,neighbors,faces,id}=createCubeGrid(9);
const initial = new Uint8Array(points.length);
for (const p of [[4,1,4],[4,3,4],[3,2,4]]) initial[id(...p)]=1;
for (const p of [[4,2,4],[4,0,2],[4,2,1]]) initial[id(...p)]=2;
const target = id(4,2,3), prey = id(4,2,4);
function createGoRules(points, neighbors, initial) {
  function group(board,start) {
    const stones = new Set([start]), todo=[start];
    let hasLiberty=false;
    while(todo.length) {
      for (const j of neighbors[todo.pop()]) {
        if (!board[j]) hasLiberty=true;
        else if (board[j]===board[start] && !stones.has(j)) {stones.add(j);todo.push(j);}
      }
    }
    return {stones,hasLiberty};
  }
  const fresh = name => ({board:name==='example' && initial ? initial.slice():new Uint8Array(points.length),turn:1,passes:0,last:-1,taken:0});
  function advance(stack,j) {
    const prev=stack[stack.length-1];
    if(j===-2 && prev.passes===2) return {...prev,passes:0,last:-2,taken:0};
    if(j===-2 || prev.passes>=2) return '请先完成死活确认或恢复对弈。';
    if(j===-1) return {...prev,turn:3-prev.turn,last:-1,passes:prev.passes+1,taken:0};
    if(!Number.isInteger(j)||j<0||j>=points.length)return '交点超出棋盘。';
    if(prev.board[j]) return '这里已有棋子。';
    const board=prev.board.slice();
    board[j]=prev.turn;
    let taken=0;
    for (const n of neighbors[j]) if(board[n]===3-prev.turn) {
      const g=group(board,n);
      if(!g.hasLiberty) for(const k of g.stones){board[k]=0;taken++;}
    }
    if(!group(board,j).hasLiberty) return '这手无气，不能落子。';
    if(stack.length>1 && board.every((v,k)=>v===stack[stack.length-2].board[k])) return '劫争中不能立即回提。';
    return {board,turn:3-prev.turn,passes:0,last:j,taken};
  }
  function countArea(board,dead){
    const live=board.slice(), territory=new Uint8Array(board.length);
    for(const j of dead) live[j]=0;
    const seen=new Uint8Array(board.length), stones=[0,0,0], space=[0,0,0];
    for(let start=0;start<live.length;start++){
      if(live[start]){stones[live[start]]++;continue;}
      if(seen[start])continue;
      const region=[start];
      let border=0;
      seen[start]=1;
      for(let i=0;i<region.length;i++){
        for(const n of neighbors[region[i]]){
          if(live[n]) border|=live[n];
          else if(!seen[n]){seen[n]=1;region.push(n);}
        }
      }
      const owner=border===1||border===2 ? border : 0;
      space[owner]+=region.length;
      for(const j of region) territory[j]=owner;
    }
    // Chinese counting compares each adjusted total to half of the board.
    const black=stones[1]+space[1]+space[0]/2-3.75;
    const white=points.length-black;
    const margin=black-points.length/2;
    const result=margin===0?'和棋':(margin>0?'黑胜 ':'白胜 ')+Math.abs(margin)+' 子';
    return {stones,space,territory,black,white,result};
  }
  return {group, fresh, advance, countArea};
}
const {group, fresh, advance, countArea} = createGoRules(points, neighbors, initial);
export { points, faces, neighbors, group, fresh, advance, countArea, createGoRules, createCubeGrid };
