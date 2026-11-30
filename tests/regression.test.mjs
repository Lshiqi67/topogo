import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {roomApi,replay} from '../archive/cube-room/room.mjs';
import {points,countArea} from '../src/rules.mjs';
import {points as torusPoints, pointId, neighbors, rules} from '../src/torus-game.mjs';
import {makeModel} from '../src/torus-model.mjs';
import {makeMap} from '../src/torus-map.mjs';
import {boards} from '../src/practice-boards.mjs';
import {bandFrame,boardShape} from '../src/practice-geometry.mjs';
import {chooseGoMove,rankGoMoves} from '../src/go-ai.mjs';
import {searchGoMove} from '../src/go-search.mjs';
import {chooseGomokuMove} from '../src/gomoku-ai.mjs';

test('Gomoku opponent completes or blocks broken fours across every supported seam',()=>{
  for(const b of Object.values(boards).filter(b=>b.gomoku)){
    const line=b.id==='cube'
      ? [[3,2,4],[4,3,4],[4,4,3],[3,4,2],[2,4,1]].map(p=>b.points.findIndex(q=>q.join()===p.join()))
      : b.id==='projective' ? [-2,-1,0,1,2].map(y=>b.pointId(5,y,2))
      : Array.from({length:5},(_,i)=>b.pointId(b.columns-2+i,2+i,0));
    for(const side of [1,2])for(const attacker of [1,2]){
      const s=b.gomoku.fresh();s.turn=side;
      for(const p of line)if(p!==line[2])s.board[p]=attacker;
      const before=s.board.slice();
      const j=chooseGomokuMove(b.gomoku.lines,s);
      assert.deepEqual(s.board,before);
      assert.equal(j,line[2],b.id);
      assert.equal(Boolean(b.gomoku.advance([s],j).result),side===attacker);
    }
  }
});

test('Gomoku opponent wins before blocking and stops after the game ends',()=>{
  const {gomoku,pointId:id}=boards.torus,s=gomoku.fresh();
  for(const x of [-2,-1,1,2]){
    s.board[id(x,3)]=1;s.board[id(x,6)]=2;
  }
  const j=chooseGomokuMove(gomoku.lines,s);
  assert.equal(j,id(0,3));
  assert.equal(chooseGomokuMove(gomoku.lines,gomoku.advance([s],j)),-1);
});

test('Gomoku opponent forces a cross-seam four and then a fork with two distinct winning points',()=>{
  const {gomoku,pointId:id}=boards.torus;
  const s=gomoku.fresh();
  for(const [x,y] of [[-2,4],[-1,4],[1,4],[0,2],[0,3]])s.board[id(x,y)]=1;
  for(const [x,y] of [[-3,4],[8,1],[9,2],[13,7],[13,5]])s.board[id(x,y)]=2;
  const first=chooseGomokuMove(gomoku.lines,s);
  assert.equal(first,id(0,4));
  const four=gomoku.advance([s],first),block=chooseGomokuMove(gomoku.lines,four);
  assert.equal(block,id(2,4));
  const blocked=gomoku.advance([four],block);
  const fork=gomoku.advance([blocked],chooseGomokuMove(gomoku.lines,blocked));
  // Check both ways of meeting the threat against the real victory rules.
  const winning=[];
  for(let j=0;j<fork.board.length;j++)if(!fork.board[j]&&gomoku.advance([{...fork,turn:1}],j).result)winning.push(j);
  assert.ok(winning.length>=2);
  for(const defence of winning){
    const reply=gomoku.advance([fork],defence);
    const end=gomoku.advance([reply],chooseGomokuMove(gomoku.lines,reply));
    assert.equal(end.result,'黑方胜');
  }
});

test('Gomoku opponent preempts a cross-seam open four before it becomes unstoppable',()=>{
  const {gomoku,pointId:id}=boards.torus,s=gomoku.fresh();
  for(const x of [-1,0,1])s.board[id(x,4)]=2;
  s.board[id(8,1)]=s.board[id(11,5)]=1;
  assert.ok([id(-2,4),id(2,4)].includes(chooseGomokuMove(gomoku.lines,s)));
});

test('Go opponent captures and rescues across the actual edges of every practice board',()=>{
  for(const board of Object.values(boards)){
    const {rules,neighbors}=board;
    let victim,liberty;
    if(board.faces){
      const face=board.faces[0],patch=new Set();
      for(let v=0;v<board.faceSize;v++)for(let u=0;u<board.faceSize;u++)patch.add(face.id(u,v));
      victim=face.id(0,2);liberty=neighbors[victim].find(n=>!patch.has(n));
    }else{
      victim=board.pointId(0,2);liberty=board.pointId(-1,2);
    }
    assert.ok(neighbors[victim].includes(liberty),board.id);
    for(const color of [1,2]){
      const s=rules.fresh();
      s.board[victim]=color;
      for(const n of neighbors[victim])if(n!==liberty)s.board[n]=3-color;
      const move=chooseGoMove(neighbors,rules,[s],()=>0);
      assert.equal(move,liberty,board.id);
      assert.equal(rules.advance([s],move).board[victim],color===1?1:0);
    }
  }
});

test('Go opponent chooses a cross-seam double atari over an unrelated single capture',()=>{
  const {rules,neighbors,pointId:id}=boards.torus,s=rules.fresh();
  const fork=id(0,4),prey=[[id(-1,4),id(-2,4),id(-3,4)],[id(0,5),id(0,6),id(0,7)],[id(10,4)]];
  const exits=[id(-4,4),id(0,8),id(11,4)];
  for(const chain of prey)for(const j of chain)s.board[j]=2;
  for(const [i,chain] of prey.entries())for(const j of chain)for(const n of neighbors[j]){
    if(!s.board[n]&&n!==fork&&n!==exits[i])s.board[n]=1;
  }
  assert.equal(chooseGoMove(neighbors,rules,[s],()=>0),fork);
  const attack=rules.advance([s],fork);
  for(const block of exits.slice(0,2)){
    const reply=rules.advance([s,attack],block),history=[s,attack,reply];
    const capture=rules.advance(history,chooseGoMove(neighbors,rules,history,()=>0));
    assert.ok(capture.taken>=3);
  }
});

test('Go opponent reads a forced chase past the first escape on a wrapped board',()=>{
  const {rules,neighbors,pointId:id}=boards.torus,s=rules.fresh(),history=[s];
  for(const p of [[-2,4],[-1,3],[-1,5],[0,3],[1,3],[2,3],[2,5],[9,4],[10,3],[10,5]])s.board[id(...p)]=1;
  for(const p of [[-1,4],[0,4],[0,6],[10,4]])s.board[id(...p)]=2;
  const anchor=id(-1,4);
  assert.equal(chooseGoMove(neighbors,rules,history,()=>0),id(0,5));
  for(let i=0;i<7&&history.at(-1).board[anchor];i++){
    const state=history.at(-1);
    let j;
    if(state.turn===1)j=chooseGoMove(neighbors,rules,history,()=>0);
    else{
      const liberties=new Set();
      for(const p of rules.group(state.board,anchor).stones)for(const n of neighbors[p])if(!state.board[n])liberties.add(n);
      assert.equal(liberties.size,1);j=[...liberties][0];
    }
    const next=rules.advance(history,j);
    assert.equal(typeof next,'object');
    history.push(next);
  }
  assert.equal(history.at(-1).board[anchor],0);
  assert.ok(history.at(-1).taken>=3);
});

test('Go opponent declines a snapback that would trade two stones for one',()=>{
  const {rules,neighbors,pointId:id}=boards.torus,s=rules.fresh();
  for(const p of [[-1,4],[0,3],[0,5],[2,4]])s.board[id(...p)]=1;
  for(const p of [[0,4],[1,3],[1,5],[2,3],[2,5],[3,4]])s.board[id(...p)]=2;
  const trap=id(1,4),take=rules.advance([s],trap);
  assert.equal(take.taken,1);
  assert.equal(rules.advance([s,take],id(0,4)).taken,2);
  const move=chooseGoMove(neighbors,rules,[s],()=>0);
  assert.ok(move>=0&&move!==trap);
});

test('territorial endgame: close disputed space before removing a prisoner inside a two-eyed wall',()=>{
  const {rules,neighbors,pointId:id,points}=boards.torus;
  for(const turn of [1,2]){
    const s=rules.fresh();s.turn=turn;
    for(const [j,[x]] of points.entries())s.board[j]=x<12?turn:3-turn;
    const eyes=[[2,1],[4,1],[16,1],[18,1]].map(p=>id(...p));
    const gate=id(11,5),prisoner=id(3,6),take=id(4,6);
    for(const j of [...eyes,id(9,5),id(10,5),gate,take])s.board[j]=0;
    s.board[prisoner]=3-turn;
    const before=s.board.slice();
    const ranked=rankGoMoves(neighbors,rules,[s],()=>0,Infinity);
    assert.equal(ranked[0].move,gate);
    assert.ok(ranked.every(m=>!eyes.includes(m.move)));
    let seed=73;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
    const stats={},move=searchGoMove(neighbors,rules,[s],{simulations:96,timeMs:5000,random,stats});
    assert.equal(move,gate);
    assert.equal(stats.simulations,96);assert.ok(stats.depth>=2&&stats.candidates>=2);
    assert.deepEqual(s.board,before);
    const closed=rules.advance([s],gate),captured=rules.advance([s],take);
    const invasion=rules.advance([s,captured],gate);
    const protectedArea=rules.countArea(closed.board,[prisoner]);
    const invadedArea=rules.countArea(invasion.board,[]);
    assert.ok(protectedArea.space[turn]>invadedArea.space[turn]);
  }
});

test('MCTS honors ko on the real board and continues after a pass when behind with open space',()=>{
  const {rules,neighbors,pointId:id}=boards.torus,s=rules.fresh(),victim=id(0,0),attack=id(-1,0);
  s.board[victim]=2;
  for(const n of neighbors[victim])if(n!==attack)s.board[n]=1;
  for(const n of neighbors[attack])if(n!==victim)s.board[n]=2;
  const next=rules.advance([s],attack),history=[s,next];
  const reply=searchGoMove(neighbors,rules,history,{simulations:18});
  assert.notEqual(reply,victim);assert.equal(typeof rules.advance(history,reply),'object');
  const quiet=rules.fresh();quiet.board[id(4,4)]=2;quiet.turn=2;
  const passed=rules.advance([quiet],-1);
  assert.ok(searchGoMove(neighbors,rules,[quiet,passed],{simulations:18})>=0);
  assert.equal(searchGoMove(neighbors,rules,[passed,rules.advance([quiet,passed],-1)]),-1);
});

test('Go opponent respects simple ko, accepts a quiet pass and preserves its input',()=>{
  const {pointId:id,neighbors,rules}=boards.torus;
  const s=rules.fresh(),victim=id(0,0),attack=id(-1,0);
  s.board[victim]=2;
  for(const n of neighbors[victim])if(n!==attack)s.board[n]=1;
  for(const n of neighbors[attack])if(n!==victim)s.board[n]=2;
  const capture=rules.advance([s],attack),history=[s,capture],before=capture.board.slice();
  const reply=chooseGoMove(neighbors,rules,history);
  assert.notEqual(reply,victim);
  assert.equal(typeof rules.advance(history,reply),'object');
  assert.deepEqual(capture.board,before);
  const quiet=rules.advance([rules.fresh()],id(4,4));
  const pass=rules.advance([quiet],-1);
  assert.equal(chooseGoMove(neighbors,rules,[quiet,pass]),-1);
  assert.equal(rules.advance([quiet,pass],-1).passes,2);
});

test('computer self-play can reach scoring on every topology without cycling through multiple kos',()=>{
  for(const board of Object.values(boards)){
    let seed=141;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
    const history=[board.rules.fresh()];
    while(history.at(-1).passes<2 && history.length<board.points.length*3){
      const move=chooseGoMove(board.neighbors,board.rules,history.slice(-24),random);
      const next=board.rules.advance(history,move);
      assert.equal(typeof next,'object',board.id);
      history.push(next);
    }
    assert.equal(history.at(-1).passes,2,board.id);
  }
});

test('gomoku follows straight lines on unfolded cube faces, including diagonals across two folds',()=>{
  const {gomoku,points}=boards.cube;
  const ids=new Map(points.map((p,j)=>[p.join(),j]));
  const cases=[
    [true,[[2,0,4],[3,0,4],[4,0,4],[4,0,3],[4,0,2]]],
    [true,[[2,-2,4],[3,-1,4],[4,0,4],[4,1,3],[4,2,2]]],
    [true,[[3,2,4],[4,3,4],[4,4,3],[3,4,2],[2,4,1]]],
    [true,[[0,0,4],[1,1,4],[2,2,4],[3,3,4],[4,4,4]]],
    [false,[[2,0,4],[3,0,4],[4,0,4],[4,1,4],[4,2,4]]],
    [false,[[2,4,4],[3,4,4],[4,4,4],[4,4,3],[4,4,2]]]
  ];
  for(const [wins,coords] of cases){
    const line=coords.map(p=>ids.get(p.join()));
    // Completing the same line at a seam or either end must give the same result.
    for(const last of line){
      const s=gomoku.fresh();
      for(const j of line)if(j!==last)s.board[j]=1;
      const next=gomoku.advance([s],last);
      assert.equal(next.result,wins?'黑方胜':null,JSON.stringify(coords));
      assert.deepEqual(new Set(next.winningPoints),new Set(wins?line:[]));
    }
  }
});

test('gomoku wraps on both torus axes, reflects the Möbius seam and stops at its boundary',()=>{
  const cases=[
    [boards.torus,true,[[22,4],[23,4],[0,4],[1,4],[2,4]]],
    [boards.torus,true,[[3,8],[3,9],[3,0],[3,1],[3,2]]],
    [boards.torus,true,[[22,8],[23,9],[0,0],[1,1],[2,2]]],
    [boards.torus,true,[[22,2],[23,1],[0,0],[1,9],[2,8]]],
    [boards.mobius,true,[[30,1],[31,1],[0,7],[1,7],[2,7]]],
    [boards.mobius,true,[[30,2],[31,3],[0,4],[1,3],[2,2]]],
    [boards.mobius,false,[[30,2],[31,3],[0,4],[1,5],[2,6]]],
    [boards.mobius,false,[[30,1],[31,1],[0,1],[1,1],[2,1]]],
    [boards.mobius,false,[[5,7],[5,8],[5,0],[5,1],[5,2]]]
  ];
  for(const [board,wins,coords] of cases){
    const s=board.gomoku.fresh(),ids=coords.map(p=>board.pointId(...p));
    s.turn=2;
    for(const j of ids.slice(0,4))s.board[j]=2;
    const next=board.gomoku.advance([s],ids[4]);
    assert.equal(next.result,wins?'白方胜':null,JSON.stringify(coords));
    assert.deepEqual(new Set(next.winningPoints),new Set(wins?ids:[]));
  }
});

test('Klein bottle has 300 four-way intersections, one ordinary seam and one reversing seam',()=>{
  const board=boards.klein,{points,neighbors,pointId:id,columns,rows}=board;
  assert.equal(points.length,300);
  const edges=new Map();
  for(const [j,[u,v]] of points.entries()){
    assert.equal(id(u,v+rows),j);
    assert.equal(id(u-columns,v),id(u,-v));
    assert.equal(id(u+columns,v),id(u,-v));
    assert.equal(id(u+2*columns,v),j);
    assert.equal(new Set(neighbors[j]).size,4);
    const cell=[j,id(u+1,v),id(u+1,v+1),id(u,v+1)];
    for(let k=0;k<4;k++){
      const a=cell[k],b=cell[(k+1)%4],key=[Math.min(a,b),Math.max(a,b)].join();
      assert.ok(neighbors[a].includes(b)&&neighbors[b].includes(a));
      edges.set(key,(edges.get(key)||0)+1);
    }
  }
  assert.equal(edges.size,600);
  assert.ok([...edges.values()].every(n=>n===2));
  assert.ok(neighbors[id(24,1)].includes(id(0,11)));
  assert.ok(!neighbors[id(24,1)].includes(id(0,1)));
  const {surfaces,frames}=boardShape(board),left=new Map(),right=[];
  for(const s of surfaces)for(const vertex of s.geometry.vertices){
    const [u,v]=vertex.slice(6);
    if(u===0)left.set(Math.round(6*v)%(6*rows),vertex);
    if(u===columns)right.push(vertex);
  }
  assert.equal(left.size,6*rows);
  assert.ok(right.length>=6*rows);
  for(const end of right){
    const start=left.get(Math.round(6*(rows-end[7]))%(6*rows));
    for(let axis=0;axis<3;axis++){
      assert.ok(Math.abs(end[axis]-start[axis])<1e-9);
      assert.ok(Math.abs(end[axis+3]+start[axis+3])<1e-9);
    }
  }
  assert.ok(frames.every(f=>f.radius>.1&&f.n.every(Number.isFinite)));
});

test('Klein bottle captures and five-in-a-row follow the identified edges',()=>{
  const {rules,gomoku,neighbors,pointId:id}=boards.klein;
  const chain=[id(24,1),id(0,11),id(0,0)],liberty=id(24,0),state=rules.fresh();
  for(const j of chain)state.board[j]=2;
  for(const j of chain)for(const n of neighbors[j])if(!chain.includes(n)&&n!==liberty)state.board[n]=1;
  assert.deepEqual(rules.group(state.board,chain[0]).stones,new Set(chain));
  const capture=rules.advance([state],liberty);
  assert.equal(capture.taken,3);
  const area=rules.countArea(capture.board,[]);
  assert.equal(area.black+area.white,300);
  for(const [wins,coords] of [
    [true,[[23,2],[24,1],[0,0],[1,1],[2,2]]],
    [true,[[7,10],[7,11],[7,0],[7,1],[7,2]]],
    [true,[[23,1],[24,1],[0,11],[1,11],[2,11]]],
    [false,[[23,1],[24,1],[0,1],[1,1],[2,1]]]
  ]){
    const s=gomoku.fresh(),line=coords.map(p=>id(...p));
    for(const j of line.slice(0,4))s.board[j]=1;
    const win=gomoku.advance([s],line[4]);
    assert.equal(win.result,wins?'黑方胜':null);
  }
});

test('wire bottle keeps shell crossings, stones and the solid return tube playable in the same view',()=>{
  const board=boards.klein,box={width:480,height:420};
  let pixels;
  const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:image=>{pixels=image.data;}};
  const model=makeModel({...box,getContext:()=>ctx,getBoundingClientRect:()=>box},board);
  const wall=board.pointId(4,1),tube=board.pointId(22,0),s=board.rules.fresh();
  assert.ok(!board.neighbors[wall].includes(tube));
  const draw=(hover=-1)=>model.draw(s,new Set(),hover,false);
  assert.equal(model.camera.cutaway,true);
  model.camera.cutaway=false;
  draw();
  const full=pixels.slice();
  const covered=[];
  for(let y=0;y<box.height;y+=2)for(let x=0;x<box.width;x+=2)if(model.pick(x,y)===wall)covered.push([x,y]);
  model.camera.cutaway=true;draw();
  assert.ok(covered.some(([x,y])=>model.pick(x,y)===wall));
  assert.ok(covered.filter(([x,y])=>model.pick(x,y)===tube).length>30);
  const cut=pixels.slice();
  let holes=0,ink=0,wood=0;
  for(let i=0;i<cut.length;i+=4){
    if(!full[i+3])continue;
    if(!cut[i+3])holes++;
    else if(cut[i+3]<255&&cut[i]<40&&cut[i+1]<40)ink++;
    else if(cut[i]>105&&cut[i]===full[i]&&cut[i+1]===full[i+1]&&cut[i+2]===full[i+2])wood++;
  }
  assert.ok(holes>10000&&ink>1000&&wood>20000);
  draw(wall);assert.notDeepEqual(pixels,cut);
  s.board[wall]=1;draw();assert.notDeepEqual(pixels,cut);
  const withWallStone=pixels.slice();
  s.board[tube]=2;draw();assert.notDeepEqual(pixels,withWallStone);
  assert.ok(covered.some(([x,y])=>model.pick(x,y)===wall));
  assert.ok(covered.some(([x,y])=>model.pick(x,y)===tube));
  const withBothStones=pixels.slice();
  model.camera.cutaway=false;draw();
  model.camera.cutaway=true;draw();
  assert.deepEqual(pixels,withBothStones);
});

test('freestyle gomoku accepts overlines, keeps surrounded stones and ends a full board in a draw',()=>{
  const {gomoku,pointId,points,neighbors}=boards.torus;
  const s=gomoku.fresh(),j=pointId(3,1);
  for(const x of [0,1,2,4,5,6])s.board[pointId(x,1)]=1;
  const victory=gomoku.advance([s],j);
  assert.equal(victory.result,'黑方胜');
  assert.equal(victory.winningPoints.length,7);
  assert.equal(s.board[j],0);
  assert.equal(typeof gomoku.advance([s,victory],j+25),'string');
  const surrounded=gomoku.fresh();
  for(const n of neighbors[j])surrounded.board[n]=2;
  const next=gomoku.advance([surrounded],j);
  assert.equal(next.board[j],1);
  for(const n of neighbors[j])assert.equal(next.board[n],2);
  assert.equal(typeof gomoku.advance([next],j),'string');
  assert.equal(typeof gomoku.advance([next],-1),'string');
  const almostFull=gomoku.fresh();
  for(const [id,[u,v]] of points.entries())almostFull.board[id]=(u+2*v)%4<2?1:2;
  almostFull.board[0]=0;
  assert.equal(gomoku.advance([almostFull],0).result,'和棋');
  assert.equal(boards.sphere.gomoku,undefined);
});

test('dragging moves a front intersection in the screen direction even at or past the poles',()=>{
  const box={width:360,height:300},dead=new Set();
  const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),putImageData(){}};
  for(const board of Object.values(boards)){
    const model=makeModel({...box,getContext:()=>ctx,getBoundingClientRect:()=>box},board);
    const {frames}=boardShape(board),state=board.rules.fresh();
    function centerOf(j){
      model.draw(state,dead,-1,false);
      let count=0,sumX=0,sumY=0;
      for(let y=1;y<box.height;y+=2)for(let x=1;x<box.width;x+=2){
        if(model.pick(x,y)===j){count++;sumX+=x;sumY+=y;}
      }
      assert.ok(count>0,'tracked intersection must be visible');
      return [sumX/count,sumY/count];
    }
    for(const tilt of [0,Math.PI/2,-Math.PI/2,Math.PI]){
      const pose={yaw:.31,tilt,roll:-.15};
      Object.assign(model.camera,pose);
      const depths=frames.map(({p:[x,y,z]})=>
        Math.cos(tilt)*(x*Math.sin(pose.yaw)+z*Math.cos(pose.yaw))+y*Math.sin(tilt));
      // A face-on board can have a whole face at the same depth. Track its centre.
      // Follow one physical spot. The centroid of two antipodal copies is not a spot on the board.
      const single=frames.map((_,i)=>i).filter(i=>!board.copies||board.copies[board.pointIds[i]].length===1);
      const frontDepth=Math.max(...single.map(i=>depths[i]));
      const candidates=single.filter(i=>frontDepth-depths[i]<1e-8);
      const j=candidates.reduce((a,b)=>Math.hypot(...frames[a].p)<=Math.hypot(...frames[b].p)?a:b);
      state.board.fill(0);state.board[j]=1;
      const [startX,startY]=centerOf(j);
      for(const [dx,dy] of [[16,0],[-16,0],[0,16],[0,-16],[12,-12]]){
        Object.assign(model.camera,pose);
        model.rotate(dx,dy);
        const [x,y]=centerOf(j);
        const label=board.id+' tilt='+tilt+' drag='+[dx,dy];
        if(dx)assert.ok((x-startX)*Math.sign(dx)>1,label);
        if(dy)assert.ok((y-startY)*Math.sign(dy)>1,label);
      }
    }
  }
});

test('the projective disk glues opposite equator points into a closed 301-point board',()=>{
  const b=boards.projective,edges=new Map();
  let cells=0;
  for(const patch of b.patches)for(let v=0;v<patch.height;v++)for(let u=0;u<b.faceSize-1;u++){
    cells++;
    const cell=[[u,v],[u+1,v],[u+1,v+1],[u,v+1]].map(uv=>b.pointId(...patch.position(...uv)));
    for(let k=0;k<4;k++){
      const a=cell[k],n=cell[(k+1)%4],key=[Math.min(a,n),Math.max(a,n)].join();
      assert.ok(b.neighbors[a].includes(n)&&b.neighbors[n].includes(a));
      edges.set(key,(edges.get(key)||0)+1);
    }
  }
  assert.deepEqual([b.points.length,edges.size,cells],[301,600,300]);
  assert.ok([...edges.values()].every(n=>n===2));
  assert.equal(b.copies.filter(c=>c.length===1).length,281);
  assert.equal(b.copies.filter(c=>c.length===2).length,20);
  assert.equal(b.neighbors.filter(ns=>ns.length===3).length,4);
  assert.equal(b.neighbors.filter(ns=>ns.length===4).length,297);
  for(const [j,copies] of b.copies.entries()){
    const [x,y,z]=b.points[j];
    assert.equal(j,b.pointId(-x,-y,-z));
    if(copies.length===2){
      assert.equal(y,0);
      const [a,n]=copies.map(i=>b.diskPoints[i]);
      assert.ok(Math.hypot(a[0]+n[0],a[1]+n[1])<1e-10);
    }
  }
});

test('Go liberties, ko and area use a single stone at both ends of a projective diameter',()=>{
  const {rules,pointId:id,neighbors}=boards.projective;
  const east=id(5,0,2),west=id(-5,0,-2),insideEast=id(5,1,2),insideWest=id(-5,1,-2);
  assert.equal(east,west);
  assert.ok(neighbors[east].includes(insideEast)&&neighbors[east].includes(insideWest));
  const placed=rules.advance([rules.fresh()],east);
  assert.match(rules.advance([placed],west),/已有棋子/);
  assert.equal(rules.countArea(placed.board,[]).stones[1],1);
  const s=rules.fresh();
  s.board[east]=2;
  for(const n of neighbors[east])if(n!==insideWest)s.board[n]=1;
  for(const n of neighbors[insideWest])if(n!==west)s.board[n]=2;
  assert.ok(rules.group(s.board,east).hasLiberty);
  const captured=rules.advance([s],insideWest);
  assert.equal(captured.taken,1);
  assert.equal(captured.board[east],0);
  assert.match(rules.advance([s,captured],west),/劫/);
  const area=rules.countArea(captured.board,[]);
  assert.equal(area.black+area.white,301);
});

test('both projective views pick the same equatorial stone at opposite positions',()=>{
  const b=boards.projective,j=b.pointId(5,0,0),box={width:420,height:420},dead=new Set(),state=b.rules.fresh();
  const noop=()=>{};
  const flatContext=new Proxy({createLinearGradient:()=>({addColorStop:noop})},{get:(o,k)=>o[k]??noop});
  const flat=makeMap({getBoundingClientRect:()=>box,getContext:()=>flatContext},false,b);
  flat.draw(state,dead,null,-1,false);
  for(const x of [28,392])assert.equal(flat.pick(x,210),j);
  assert.equal(flat.move(j,1,0),b.pointId(-5,1,0));
  assert.equal(flat.pick(0,0),-1);
  let pixels;
  const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:im=>{pixels=im;}};
  const model=makeModel({getBoundingClientRect:()=>box,getContext:()=>ctx},b);
  Object.assign(model.camera,{yaw:0,roll:0,tilt:Math.PI/2});
  model.draw(state,dead,-1,false);
  const shape=boardShape(b);
  for(const pair of b.copies.filter(c=>c.length===2))for(const i of pair){
    const [x,y,z]=shape.frames[i].p;
    const scale=420*.96/shape.orbitDiameter*shape.focalDistance/(shape.focalDistance-y);
    for(const radius of [1,1.02])assert.equal(model.pick(210+x*radius*scale,210+z*radius*scale),b.pointIds[i]);
  }
  const empty=pixels.data.slice(),sides=[[],[]];
  for(let x=0;x<420;x++)for(let y=190;y<230;y++)if(model.pick(x,y)===j)sides[Number(x>210)].push([x,y]);
  assert.ok(sides.every(side=>side.length>5));
  model.draw(b.rules.advance([state],j),dead,-1,false);
  for(const side of sides)assert.ok(side.some(([x,y])=>{
    const off=4*(Math.floor(y*pixels.height/420)*pixels.width+Math.floor(x*pixels.width/420));
    return model.pick(x,y)===j&&empty[off]-pixels.data[off]>60;
  }));
});

test('sphere charts form a closed quadrangulation with eight three-way junctions',()=>{
  const {points,neighbors,faces,faceSize}=boards.sphere;
  const edgeUses=new Map();
  for(const face of faces){
    for(let v=0;v<faceSize;v++)for(let u=0;u<faceSize;u++){
      assert.deepEqual(face.position(u,v).map(n=>n||0),points[face.id(u,v)].map(n=>n||0));
      if(u===faceSize-1||v===faceSize-1)continue;
      const cell=[face.id(u,v),face.id(u+1,v),face.id(u+1,v+1),face.id(u,v+1)];
      for(let k=0;k<4;k++){
        const a=cell[k],b=cell[(k+1)%4],key=[Math.min(a,b),Math.max(a,b)].join();
        edgeUses.set(key,(edgeUses.get(key)||0)+1);
        assert.ok(neighbors[a].includes(b)&&neighbors[b].includes(a));
      }
    }
  }
  assert.equal(points.length,302);
  assert.equal(edgeUses.size,600);
  assert.ok([...edgeUses.values()].every(n=>n===2));
  assert.equal(points.length-edgeUses.size+faces.length*(faceSize-1)**2,2);
  assert.equal(neighbors.filter(ns=>ns.length===3).length,8);
  assert.equal(neighbors.filter(ns=>ns.length===4).length,294);
});

test('sphere captures, ko and scoring continue across patch boundaries',()=>{
  const {faces,faceSize,neighbors,rules}=boards.sphere,face=faces[0];
  const patch=new Set();
  for(let u=0;u<faceSize;u++)for(let v=0;v<faceSize;v++)patch.add(face.id(u,v));
  const victim=face.id(0,2),lastLiberty=neighbors[victim].find(n=>!patch.has(n));
  assert.notEqual(lastLiberty,undefined);
  const s=rules.fresh();
  s.board[victim]=2;
  for(const n of neighbors[victim])if(n!==lastLiberty)s.board[n]=1;
  for(const n of neighbors[lastLiberty])if(n!==victim)s.board[n]=2;
  const capture=rules.advance([s],lastLiberty);
  assert.equal(capture.taken,1);
  assert.equal(capture.board[victim],0);
  assert.match(rules.advance([s,capture],victim),/劫/);
  const score=rules.countArea(capture.board,new Set());
  assert.equal(score.territory[victim],1);
  assert.equal(score.black+score.white,302);
});

test('rotating the globe exposes the opposite point and occludes stones on the far side',()=>{
  const box={width:480,height:360},board=boards.sphere;
  let pixels;
  const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:image=>{pixels=image.data;}};
  const model=makeModel({...box,getContext:()=>ctx,getBoundingClientRect:()=>box},board);
  const state=board.rules.fresh(),dead=new Set();
  Object.assign(model.camera,{yaw:0,tilt:0});
  model.draw(state,dead,-1,false);
  const front=model.pick(240,180);
  assert.equal(board.points[front][2],10);
  assert.equal(model.pick(5,5),-1);
  model.camera.yaw=Math.PI;
  model.draw(state,dead,-1,false);
  assert.equal(board.points[model.pick(240,180)][2],-10);
  const empty=pixels.slice();
  state.board[front]=1;model.draw(state,dead,-1,false);
  assert.deepEqual(pixels,empty);
});

test('Möbius grid has reflected seam neighbours, one boundary, and no wrap across the width',()=>{
  const {columns,rows,points,pointId,neighbors}=boards.mobius;
  assert.equal(points.length,288);
  const boundary=new Set();
  for(const [j,[u,v]] of points.entries()){
    const edge=v===0||v===rows-1;
    if(edge)boundary.add(j);
    assert.equal(new Set(neighbors[j]).size,edge?3:4);
    for(const n of neighbors[j])assert.ok(neighbors[n].includes(j));
    assert.equal(pointId(u+columns,v),pointId(u,rows-1-v));
    assert.equal(pointId(u-2*columns,v),j);
  }
  // Walking forwards along one edge visits both long sides before returning.
  const walk=new Set(Array.from({length:2*columns},(_,u)=>pointId(u,0)));
  assert.deepEqual(walk,boundary);
  assert.ok(!neighbors[pointId(0,0)].includes(pointId(0,rows-1)));
  for(let v=0;v<rows;v++){
    const start=bandFrame(0,rows-1-v),end=bandFrame(2*Math.PI,v);
    for(let k=0;k<3;k++){
      assert.ok(Math.abs(start.p[k]-end.p[k])<1e-10);
      assert.ok(Math.abs(start.n[k]+end.n[k])<1e-10);
    }
  }
});

test('capture, suicide, ko and area on a reversed Möbius seam',()=>{
  const {pointId:id,neighbors,rules}=boards.mobius;
  const start=rules.fresh(),black=id(31,8),white=id(0,0);
  start.board[white]=2;
  for(const j of neighbors[white])if(j!==black)start.board[j]=1;
  for(const j of neighbors[black])if(j!==white)start.board[j]=2;
  const captured=rules.advance([start],black);
  assert.equal(captured.taken,1);
  assert.equal(captured.board[white],0);
  assert.match(rules.advance([start,captured],white),/劫/);

  const surrounded=rules.fresh();
  for(const j of neighbors[white])surrounded.board[j]=2;
  assert.match(rules.advance([surrounded],white),/无气/);

  const position=rules.fresh(),j=id(0,2),k=id(31,6);
  position.board[j]=position.board[k]=2;
  for(const n of [...neighbors[j],...neighbors[k]])if(n!==j&&n!==k)position.board[n]=1;
  position.board[id(16,4)]=2;
  const group=rules.group(position.board,j).stones;
  assert.deepEqual(group,new Set([j,k]));
  const score=rules.countArea(position.board,group);
  assert.equal(score.space[1],2);
  assert.equal(score.territory[j],1);
  assert.equal(score.territory[k],1);
  assert.equal(score.black+score.white,288);
});

test('a stone on the strip can be seen and picked from either side',()=>{
  const box={width:580,height:430},board=boards.mobius;
  let pixels;
  const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:image=>{pixels=image.data;}};
  const model=makeModel({...box,getContext:()=>ctx,getBoundingClientRect:()=>box},board);
  const j=board.pointId(0,4);
  for(const side of [-1,1]){
    model.camera.tilt=side*Math.PI/2;
    const state=board.rules.fresh();
    model.draw(state,new Set(),-1,false);
    const empty=pixels.slice();
    state.board[j]=1;
    model.draw(state,new Set(),-1,false);
    let visibleStonePixels=0;
    for(let p=0;p<pixels.length;p+=4){
      if(empty[p]-pixels[p]>50&&model.pick((p/4)%box.width,Math.floor(p/4/box.width))===j)visibleStonePixels++;
    }
    assert.ok(visibleStonePixels>30);
  }
});

test('paper faces have independent intersections and join across the reversed seam',()=>{
  const board=boards['mobius-single'],{pointId:id,neighbors,rules,gomoku}=board;
  assert.equal(board.points.length,576);
  for(const [j,[u,v,f]] of board.points.entries()){
    assert.equal(id(u,v,f),j);
    assert.equal(id(u+32,v,f),id(u,8-v,1-f));
    assert.equal(id(u-64,v,f),j);
    assert.equal(neighbors[j].length,4-Number(v===0||v===8));
    assert.ok(!neighbors[j].includes(id(u,v,1-f)));
    for(const k of neighbors[j])assert.ok(neighbors[k].includes(j));
  }
  const front=id(0,0,0),back=id(0,0,1),across=id(31,8,1);
  const start=rules.fresh(),black=rules.advance([start],front);
  assert.equal(black.board[back],0);
  const white=rules.advance([start,black],back);
  assert.equal(white.board[front],1);
  assert.equal(white.board[back],2);
  const surrounded=rules.fresh();
  surrounded.board[front]=surrounded.board[back]=2;
  for(const n of neighbors[front])if(n!==across)surrounded.board[n]=1;
  assert.ok(rules.group(surrounded.board,front).hasLiberty);
  const captured=rules.advance([surrounded],across);
  assert.equal(captured.taken,1);
  assert.equal(captured.board[front],0);
  assert.equal(captured.board[back],2);
  const score=rules.countArea(captured.board,[]);
  assert.equal(score.black+score.white,576);
  for(const face of [0,1]){
    const line=gomoku.fresh();
    for(const [u,v] of [[30,2],[31,3],[32,4],[33,5]])line.board[id(u,v,face)]=1;
    assert.equal(gomoku.advance([line],id(2,2,face)).result,null);
    assert.equal(gomoku.advance([line],id(2,2,1-face)).result,'黑方胜');
  }
});

test('the 3D strip picks the visible paper face and occludes stones, previews and territory on the reverse',()=>{
  const board=boards['mobius-single'],box={width:440,height:340};
  let pixels;
  const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:image=>{pixels=image.data;}};
  const model=makeModel({...box,getContext:()=>ctx,getBoundingClientRect:()=>box},board);
  const dead=new Set();
  for(const face of [0,1]){
    model.camera.tilt=(face===0?-1:1)*Math.PI/2;
    const visible=board.pointId(1,4,face),hidden=board.pointId(1,4,1-face),state=board.rules.fresh();
    model.draw(state,dead,-1,false);
    const empty=pixels.slice();
    const hits=new Set();
    for(let y=0;y<box.height;y+=2)for(let x=0;x<box.width;x+=2)hits.add(model.pick(x,y));
    assert.ok(hits.has(visible));
    assert.ok(!hits.has(hidden));
    for(const j of [hidden,visible]){
      const territory=new Uint8Array(board.points.length);
      territory[j]=1;
      model.draw(state,dead,-1,false,{territory});
      assert.equal(pixels.some((v,i)=>v!==empty[i]),j===visible);
      model.draw(state,dead,j,false);
      assert.equal(pixels.some((v,i)=>v!==empty[i]),j===visible);
    }
    state.board[hidden]=2;
    model.draw(state,dead,-1,false);
    assert.deepEqual(pixels,empty);
    state.board[visible]=1;
    model.draw(state,dead,-1,false);
    assert.ok(pixels.some((v,i)=>v!==empty[i]));
  }
});

test('3D picking resolves the front surface from either side and leaves the torus hole empty',()=>{
  const box={width:480,height:360};
  const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),putImageData(){}};
  const canvas={...box,getContext:()=>ctx,getBoundingClientRect:()=>box};
  const model=makeModel(canvas), state=rules.fresh();
  model.camera.yaw=0;
  for(const side of [1,-1]){
    model.camera.tilt=side*Math.PI/2;
    model.draw(state,new Set(),-1,false);
    assert.equal(model.pick(240,180),-1);
    const visible=new Set();
    for(let y=0;y<360;y+=3)for(let x=0;x<480;x+=3)visible.add(model.pick(x,y));
    assert.ok(visible.has(pointId(0,side*2)));
    assert.ok(!visible.has(pointId(0,-side*2)));
    const j=pointId(0,side*2);
    state.board[j]=1;
    model.draw(state,new Set(),-1,false);
    assert.equal(model.pick(240,180),-1);
    // A switch to the flat renderer may have resized the shared canvas.
    canvas.width=1920;model.draw(state,new Set(),-1,false);
    assert.equal(canvas.width,480);
  }
});

test('four neighbours per torus intersection and a single chain across both seams',()=>{
  assert.equal(torusPoints.length,240);
  for(const [j,adjacent] of neighbors.entries()){
    assert.equal(new Set(adjacent).size,4);
    for(const n of adjacent)assert.ok(neighbors[n].includes(j));
  }
  const state=rules.fresh(), corner=pointId(0,0);
  const chain=[corner,pointId(-1,0),pointId(0,-1),pointId(-1,-1)];
  for(const j of chain)state.board[j]=2;
  const liberty=pointId(1,0);
  for(const j of chain)for(const n of neighbors[j]){
    if(!chain.includes(n)&&n!==liberty)state.board[n]=1;
  }
  assert.deepEqual(rules.group(state.board,corner).stones,new Set(chain));
  const next=rules.advance([state],liberty);
  assert.equal(next.taken,4);
  for(const j of chain)assert.equal(next.board[j],0);
  const score=rules.countArea(next.board,[]);
  assert.equal(score.territory[corner],1);
  assert.equal(score.black+score.white,240);
});

test('ko across the torus seam, suicide, and area split across opposite edges',()=>{
  const s=rules.fresh(), victim=pointId(0,0), attack=pointId(-1,0);
  s.board[victim]=2;
  for(const j of neighbors[victim])if(j!==attack)s.board[j]=1;
  for(const j of neighbors[attack])if(j!==victim)s.board[j]=2;
  const next=rules.advance([s],attack);
  assert.equal(next.taken,1);
  assert.match(rules.advance([s,next],victim),/劫/);
  const lone=rules.fresh();
  for(const j of neighbors[victim])lone.board[j]=2;
  assert.match(rules.advance([lone],victim),/无气/);
  const area=rules.fresh();
  for(let y=0;y<10;y++){area.board[pointId(1,y)]=1;area.board[pointId(22,y)]=2;}
  assert.equal(rules.countArea(area.board,[]).space[0],220);
  const deadWhite=rules.group(area.board,pointId(22,0)).stones;
  const scored=rules.countArea(area.board,deadWhite);
  assert.equal(scored.stones[2],0);
  assert.equal(scored.space[1],230);
  assert.equal(scored.black,236.25);
});

test('two seats, spectator, conflicting requests, cross-edge capture, consent, reconnect and final record',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../archive/cube-room/migrations/0000_rooms.sql',import.meta.url),'utf8'));
  const adapter={prepare(sql){const s=db.prepare(sql);return {bind(...args){return {first:()=>s.get(...args),run:()=>({meta:s.run(...args)})};}};}};
  const black='a'.repeat(48),white='b'.repeat(48),guest='c'.repeat(48),id='1'.repeat(24);
  const url='https://example.test/api/rooms/'+id;
  async function call(who,input,suffix=''){
    const req=new Request(url+suffix,{method:input?'POST':'GET',headers:{'content-type':'application/json','x-cube-seat':who},body:input&&JSON.stringify(input)});
    const r=await roomApi(req,adapter);
    return {status:r.status,data:r.status===204?null:await r.json()};
  }
  let snapshot=(await call(black,{type:'create'})).data;
  async function act(who,type,extras={}){
    const r=await call(who,{type,revision:snapshot.revision,...extras});
    assert.equal(r.status,200,r.data?.error);snapshot=r.data;
  }
  await act(white,'join');
  assert.equal(snapshot.seat,2);
  assert.equal((await call(guest)).data.seat,0);
  assert.equal((await call(guest,{type:'pass',revision:snapshot.revision})).status,403);
  assert.equal((await call(white,{type:'pass',revision:snapshot.revision})).status,409);
  const pt=(...p)=>points.findIndex(x=>x.join()===p.join());
  const moves=[[4,1,4],[4,2,4],[4,3,4],[4,0,2],[3,2,4],[4,2,1],[4,2,3]].map(p=>pt(...p));
  const input={type:'play',point:moves[0],revision:snapshot.revision};
  const results=await Promise.all([call(black,input),call(black,input)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  snapshot=(await call(black)).data;
  for(let i=1;i<moves.length;i++)await act(i%2?white:black,'play',{point:moves[i]});
  assert.equal(replay(snapshot.moves).at(-1).taken,1);
  await act(black,'undo');
  assert.equal((await call(black,{type:'accept',revision:snapshot.revision})).status,409);
  await act(white,'decline');
  await act(black,'undo');await act(white,'accept');
  assert.equal(replay(snapshot.moves).at(-1).board[moves[1]],2);
  await act(black,'play',{point:moves[6]});
  await act(white,'pass');await act(black,'pass');
  await act(white,'confirm');await act(black,'mark',{point:moves[0]});
  assert.equal(snapshot.confirmed,0);
  await act(white,'resume');
  assert.equal(replay(snapshot.moves).at(-1).turn,2);assert.deepEqual(snapshot.dead,[]);
  await act(white,'pass');await act(black,'pass');await act(black,'mark',{point:moves[5]});
  await act(black,'confirm');await act(white,'confirm');
  const stored=(await call(guest)).data;
  assert.equal(stored.result,countArea(replay(stored.moves).at(-1).board,stored.dead).result);
  assert.equal((await call(black)).data.seat,1);
  assert.equal((await call(guest,undefined,'?since='+stored.revision)).status,204);
  assert.equal((await call(black,{type:'resume',revision:snapshot.revision})).status,409);
  assert.ok(!('black' in stored)&&!('white' in stored));
  db.close();
});
