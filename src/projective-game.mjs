import {createGoRules} from './rules.mjs';

// Take the upper half of a subdivided cube. Only antipodes on its equator
// occur twice on the display. Game rules work on their shared point IDs.
const limit=5,span=2*limit,points=[],locations=[],pointIds=[],duplicates=[];
function flipped([x,y,z]){return y<0||(y===0&&(z<0||(z===0&&x<0)));}
for(let y=0;y<=limit;y++)for(let z=-limit;z<=limit;z++)for(let x=-limit;x<=limit;x++){
  if(Math.max(Math.abs(x),y,Math.abs(z))!==limit)continue;
  const p=[x,y,z];
  (flipped(p)?duplicates:points).push(p);
}
locations.push(...points,...duplicates);
const visualIndex=new Map(locations.map((p,i)=>[p.join(),i]));
function pointId(x,y,z){
  return visualIndex.get((flipped([x,y,z])?[-x,-y,-z]:[x,y,z]).join());
}
const copies=points.map(()=>[]),localLinks=locations.map(()=>[]),links=points.map(()=>new Set()),edges=[];
for(const [i,p] of locations.entries()){
  const j=pointId(...p);
  pointIds.push(j);copies[j].push(i);
  for(let axis=0;axis<3;axis++){
    const q=p.slice();q[axis]++;
    const k=visualIndex.get(q.join());
    if(k===undefined)continue;
    const n=pointId(...q);
    edges.push([i,k]);localLinks[i].push(k);localLinks[k].push(i);
    links[j].add(n);links[n].add(j);
  }
}
const neighbors=links.map(set=>[...set]);
const faces=[];
for(let axis=0;axis<3;axis++)for(const side of [-1,1]){
  const position=(u,v)=>{
    const p=[0,0,0];p[axis]=side*limit;p[(axis+1)%3]=u-limit;p[(axis+2)%3]=v-limit;
    return p;
  };
  faces.push({axis,position,id:(u,v)=>pointId(...position(u,v))});
}
const patches=[{height:span,position:(u,v)=>[u-limit,limit,v-limit]}];
for(const [c,s] of [[1,0],[0,1],[-1,0],[0,-1]]){
  patches.push({height:limit,position:(u,v)=>[c*limit-s*(u-limit),v,s*limit+c*(u-limit)]});
}
// Equidistant polar projection of the upper hemisphere, with equally spaced
// angular samples along each cube edge. The disk and wooden cap share this chart.
function disk([x,y,z]){
  const tangent=t=>Math.tan(t*Math.PI/(4*limit));
  const X=tangent(x),Y=tangent(y),Z=tangent(z),h=Math.hypot(X,Z);
  if(h===0)return [0,0];
  const r=Math.atan2(h,Y)*2/Math.PI;
  return [r*X/h,r*Z/h];
}
const diskPoints=locations.map(disk);
const equator=points.map((p,id)=>({p,id})).filter(({p})=>p[1]===0)
  .sort((a,b)=>Math.atan2(a.p[2],a.p[0])-Math.atan2(b.p[2],b.p[0]));
const labels=points.map(([x,y,z])=>'('+[x,y,z].join(', ')+')');
for(const [i,{id}] of equator.entries())labels[id]='赤道 '+String(i+1).padStart(2,'0');
export const projective={
  id:'projective',title:'实射影平面围棋',symbol:'ℝP²',size:'301 点 · 20 对赤道点',faceSize:span+1,
  points,neighbors,faces,patches,pointId,locations,pointIds,copies,localLinks,edges,disk,diskPoints,
  visualId:p=>visualIndex.get(p.join()),coordinate:j=>labels[j],keyboardStart:pointId(0,limit,0),
  rules:createGoRules(points,neighbors),storageKey:'projective.practice.cube10.v1',
  note:'赤道上正对的两个位置共用一颗棋子，两侧一起数气。',
  flatNote:'选中赤道交点，可见直径另一端的同一点。',
  description:'弧形木盘表示一个半球。赤道上 40 个位置两两配对，连同内部 281 个交点，共 301 点。赤道处的棋子在两个位置同时显示，提子、悔棋和数子都按一颗计算。',
};
