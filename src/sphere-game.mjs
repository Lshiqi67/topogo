import {createGoRules} from './rules.mjs';

// Each face of a rhombic dodecahedron spans two axial tips and two cube corners.
// Integer lattice coordinates identify shared edges before projecting them onto S².
const intervals=5;
const points=[], faces=[], labels=[], links=[], index=new Map();
const directions=[['左','右'],['下','上'],['后','前']];
for(let i=0;i<3;i++){
  const j=(i+1)%3,k=(i+2)%3;
  for(const a of [-1,1])for(const b of [-1,1]){
    const name=directions[i][Number(a>0)]+directions[j][Number(b>0)];
    const ids=[];
    function position(u,v){
      const p=[0,0,0];
      p[i]=a*(2*intervals-u-v);
      p[j]=b*(u+v);
      p[k]=a*b*(u-v);
      return p;
    }
    const id=(u,v)=>ids[v*(intervals+1)+u];
    for(let v=0;v<=intervals;v++)for(let u=0;u<=intervals;u++){
      const p=position(u,v),key=p.join();
      if(!index.has(key)){
        index.set(key,points.length);points.push(p);links.push(new Set());
        labels.push(name+'·'+'ABCDEF'[u]+(v+1));
      }
      const point=index.get(key);
      ids.push(point);
      const previous=[];
      if(u>0)previous.push(id(u-1,v));
      if(v>0)previous.push(id(u,v-1));
      for(const n of previous){links[point].add(n);links[n].add(point);}
    }
    faces.push({id,name,position});
  }
}
const neighbors=links.map(set=>[...set]);
export const sphere={
  id:'sphere',title:'球面围棋',symbol:'S²',size:'302 点 · 12 分区',
  points,neighbors,faces,faceSize:intervals+1,atlasColumns:4,
  rules:createGoRules(points,neighbors),coordinate:j=>labels[j],
  note:'铜色标记处有三个邻点，其余各点有四个。',
  flatNote:'共边上的棋子会出现在相邻分区，只计一子。',
  description:'球面由十二块菱形网格拼成，每区有 6 × 6 个交点。相邻分区共用边上的交点，跨区相连的棋块一起数气。铜色标记标出八个三邻点。分区图按 A–F 从左往右、1–6 从上往下读坐标。',
  storageKey:'sphere.practice.rhombic5.v1'
};
