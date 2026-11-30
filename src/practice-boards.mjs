import * as cube from './rules.mjs';
import * as torus from './torus-game.mjs';
import {sphere} from './sphere-game.mjs';
import {projective} from './projective-game.mjs';
import {createGomokuRules} from './gomoku.mjs';

const columns=32, rows=9;
function bandId(u,v){
  if(v<0||v>=rows)return -1;
  const lap=Math.floor(u/columns);
  const row=lap%2===0?v:rows-1-v;
  return row*columns+(u-lap*columns);
}
const points=Array.from({length:columns*rows},(_,j)=>[j%columns,Math.floor(j/columns)]);
function bandNeighbors(grid,id){
  return grid.map(([u,v,face])=>[id(u-1,v,face),id(u+1,v,face),id(u,v-1,face),id(u,v+1,face)].filter(j=>j>=0));
}
const neighbors=bandNeighbors(points,bandId);
const band={
  id:'mobius',title:'莫比乌斯带围棋',symbol:'Möbius',size:'32 × 9',columns,rows,points,neighbors,
  pointId:bandId,rules:cube.createGoRules(points,neighbors),
  columnLabel:u=>String(u+1),rowLabel:v=>torus.letters[v],
  coordinate:j=>(points[j][0]+1)+'·'+torus.letters[points[j][1]],
  note:'左右两端反向相接，1·A 与 32·J 相邻。',
  description:'沿长度设 32 列，沿带宽设 9 排。两端扭转半圈接合，A 排接 J 排，E 排接 E 排。边缘交点有三个邻点，内部交点有四个。从带面另一侧看也能看到同一颗棋子。',
  storageKey:'mobius.practice.32x9.v1'
};
function paperPointId(u,v,face=0){
  const j=bandId(u,v);
  if(j<0)return -1;
  const crossesOddSeams=Math.floor(u/columns)%2!==0;
  return j+(crossesOddSeams?1-face:face)*points.length;
}
const paperFaces=['正面','反面'];
const paperPoints=paperFaces.flatMap((_,face)=>points.map(([u,v])=>[u,v,face]));
const paperNeighbors=bandNeighbors(paperPoints,paperPointId);
const paperBand={
  ...band,id:'mobius-single',title:'莫比乌斯带双面围棋',size:'2 面 × 32 × 9',paperFaces,points:paperPoints,
  pointId:paperPointId,neighbors:paperNeighbors,rules:cube.createGoRules(paperPoints,paperNeighbors),
  coordinate:j=>paperFaces[paperPoints[j][2]]+' '+band.coordinate(j%points.length),
  note:'正反面分别落子。正面 32·A 跨过接缝，接到反面 1·J。',
  flatNote:'两张图分别表示纸条正反面。选中接缝旁的交点，青圈会标出另一面相邻的点。',
  description:'纸条两面各画 32 × 9 个交点，共 576 点。同一位置的正反面可以分别放一颗棋子。沿带长跨过接缝时换面，行序反转；绕两圈回到起点。两条长边都是棋盘边界。',
  storageKey:'mobius.paper.practice.32x9x2.v1'
};
function kleinBoard(){
  const columns=25,rows=12;
  const wrap=(n,period)=>((n%period)+period)%period;
  function pointId(u,v){
    const lap=Math.floor(u/columns);
    return wrap(lap%2===0?v:-v,rows)*columns+wrap(u,columns);
  }
  const points=Array.from({length:columns*rows},(_,j)=>[j%columns,Math.floor(j/columns)]);
  const neighbors=points.map(([u,v])=>[pointId(u-1,v),pointId(u+1,v),pointId(u,v-1),pointId(u,v+1)]);
  return {id:'klein',title:'克莱因瓶围棋',symbol:'K²',size:'25 × 12',columns,rows,points,neighbors,pointId,
    rules:cube.createGoRules(points,neighbors),columnLabel:u=>String(u+1),rowLabel:v=>torus.letters[v],
    coordinate:j=>(points[j][0]+1)+'·'+torus.letters[points[j][1]],
    star:(u,v)=>u%5===0&&v%6===0,
    note:'上下同向相接，左右反向相接。25·B 与 1·M 相邻。',
    flatNote:'边缘交点的青色圆环标出另一端的邻点。',
    description:'沿瓶身 25 列，绕管周 12 排，共 300 个交点，每点有四个邻点。瓶颈穿过瓶壁处，两层各自连通。「剖面」保留瓶身的黑色棋线和棋子，以及整段木质瓶颈。点击线框交点可在瓶身落子，透过网格可在瓶颈落子。展开视图可选择全部交点。',
    storageKey:'klein.practice.25x12.v1'};
}
const faceNames=['左','右','下','上','后','前'];
export function cubeBoard(size,grid=cube.createCubeGrid(size)){
  const mid=(size-1)/2,index=new Map(grid.points.map((p,j)=>[p.join(),j]));
  const faces=grid.faces.map(({axis,side,coord},i)=>{
    const position=(u,v)=>coord(side===1?mid-u:u-mid,v-mid);
    return {axis,side,name:faceNames[i],position,id:(u,v)=>index.get(position(u,v).join())};
  });
  return {id:'cube',title:'六面围棋',symbol:'Cube',size:'6 面 × '+size+' × '+size,faces,faceSize:size,
    atlasColumns:3,points:grid.points,neighbors:grid.neighbors,rules:grid.fresh?grid:cube.createGoRules(grid.points,grid.neighbors),
    coordinate:j=>'('+grid.points[j].join(', ')+')',note:'相接的棱与角共用交点。',
    description:'每面 '+size+' × '+size+'，棱和角上的交点由相邻面共用，全盘共有 '+grid.points.length+' 点。在分面图中，同一棱上的一颗棋子会出现在相邻两面。',
    storageKey:size===9?'cube.practice.solo':'cube.practice.'+size};
}
export const boards={
  cube:cubeBoard(9,cube),
  torus:{id:'torus',title:'环面围棋',symbol:'S¹ × S¹',size:'24 × 10',...torus,
    columnLabel:u=>torus.letters[u],rowLabel:v=>String(v+1),
    note:'左右相接，上下相接。',description:'24 列、10 排，两组对边分别首尾相接。全部 240 个交点都有四个邻点。',storageKey:'torus.practice.24x10.v1'},
  mobius:band,'mobius-single':paperBand,sphere,klein:kleinBoard(),projective
};
for(const board of [boards.cube,boards.torus,band,paperBand,boards.klein,projective])board.gomoku=createGomokuRules(board);
