const tau=2*Math.PI;
const unit=v=>{const length=Math.hypot(...v);return v.map(c=>c/length);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

export function mesh(slices,bands,vertex,reverse=false){
  const vertices=[],indices=[];
  for(let v=0;v<=bands;v++)for(let u=0;u<=slices;u++)vertices.push(vertex(u/slices,v/bands));
  for(let v=0;v<bands;v++)for(let u=0;u<slices;u++){
    const a=v*(slices+1)+u,b=a+slices+1;
    if(reverse)indices.push(a,a+1,b,a+1,b+1,b);
    else indices.push(a,b,a+1,a+1,b,b+1);
  }
  return {vertices,indices,projected:new Float64Array(vertices.length*6)};
}

function torusFrame(u,v){
  const cu=Math.cos(u),su=Math.sin(u),cv=Math.cos(v),sv=Math.sin(v),ring=2.45+.94*cv;
  return {p:[ring*cu,.94*sv,ring*su],n:[cv*cu,sv,cv*su],a:[-su,0,cu],b:[-sv*cu,cv,-sv*su],
    radius:Math.min(.238,ring*tau/24*.43)};
}
const bandRadius=2.92, spacing=.42, halfThickness=.062;
export function bandFrame(u,row){
  // Let the ribbon turn a little faster along the open side. Both the twist
  // and its derivative must still match at the reflected seam.
  const cu=Math.cos(u),su=Math.sin(u),twist=u*.5+.06*su,rate=.5+.06*cu;
  const cv=Math.cos(twist),sv=Math.sin(twist);
  const w=(row-4)*spacing,ring=bandRadius+w*cv;
  const along=[-ring*su-rate*w*sv*cu,rate*w*cv,ring*cu-rate*w*sv*su];
  const a=unit(along),b=[cv*cu,sv,cv*su];
  return {p:[ring*cu,w*sv,ring*su],a,b,n:cross(b,a),radius:.43*Math.min(spacing,Math.hypot(...along)*tau/32)};
}
function chart(geometry,cols,rows,pointId,rim=false){
  const ids=new Int16Array((cols+1)*(rows+1));
  for(let v=0;v<=rows;v++)for(let u=0;u<=cols;u++)ids[v*(cols+1)+u]=pointId(u,v);
  return {geometry,ids,stride:cols+1,rim};
}
function torusShape(board){
  const {columns,rows,pointId}=board;
  const geometry=mesh(144,60,(s,t)=>{
    const {p,n}=torusFrame(tau*s,tau*t);
    return [...p,...n,s*columns,t*rows];
  });
  return {surfaces:[chart(geometry,columns,rows,pointId)],frames:board.points.map(([u,v])=>torusFrame(tau*u/columns,tau*v/rows)),
    home:{yaw:.39,tilt:.57,zoom:1}};
}
function bandShape(board){
  const {columns,rows,pointId}=board,surfaces=[];
  const min=-.42,max=rows-1+.42;
  // The two skins meet with reversed transverse coordinates and opposite normals after one circuit.
  for(const side of [1,-1]){
    const sheet=mesh(224,20,(s,t)=>{
      const row=min+(max-min)*t,{p,n}=bandFrame(tau*s,row);
      return [...p.map((c,k)=>c+side*halfThickness*n[k]),...n.map(c=>c*side),columns*s,row];
    },side<0);
    const skin=chart(sheet,columns,rows-1,(u,v)=>pointId(u,v,side<0?1:0));
    // Carry the fibres through one circuit onto the reversed underside.
    skin.woodUV=sheet.vertices.map(v=>[v[6]*32,(side>0?v[7]:rows-1-v[7])*54]);
    surfaces.push(skin);
  }
  for(const edge of [-1,1]){
    const rim=mesh(224,8,(s,t)=>{
      const row=edge===1?max:min,{p,n,b}=bandFrame(tau*s,row);
      const angle=(t-.5)*Math.PI,normal=n.map((c,k)=>Math.sin(angle)*c+edge*Math.cos(angle)*b[k]);
      return [...p.map((c,k)=>c+halfThickness*normal[k]),...normal,s*columns,t];
    },edge===1);
    surfaces.push(chart(rim,0,0,()=>-1,true));
  }
  const frames=board.points.map(([u,v,face])=>{
    const f=bandFrame(tau*u/columns,v);
    if(face===1){
      f.b=f.b.map(c=>-c);
      f.n=f.n.map(c=>-c);
    }
    if(board.paperFaces)f.p=f.p.map((c,k)=>c+halfThickness*f.n[k]);
    return f;
  });
  return {surfaces,frames,doubleSidedStones:!board.paperFaces,
    home:{yaw:-.76,tilt:.59,roll:.015,zoom:1}};
}
// Successive circular sections run up the belly, around the handle and back
// through the wall. The last circle meets the first with its row order reversed.
// Each section gives the board column, centre (x,y), radius and section angle.
const kleinSections=[
  [0,0,-2.57,1.02,0],[1.3,0,-2.30,1.42,0],[3.1,0,-1.20,1.61,0],
  [5,-.05,.06,1.65,7],[6.45,-.51,.98,1.35,26],[7.75,-1.04,1.58,.97,16],
  [8.75,-1.15,2.15,.85,0],[10.4,-.90,3.08,.81,-30],[12.05,-.23,3.75,.80,-60],
  [13.7,.70,4,.79,-90],[15.35,1.63,3.75,.79,-120],[17,2.30,3.08,.78,-150],
  [18.65,2.55,2.15,.77,-180],[19.7,2.26,1.22,.76,-210],[20.8,1.53,.42,.76,-226],[21.8,.66,-.37,.75,-219],
  [22.85,.17,-1.10,.74,-194],[23.85,.02,-1.94,.72,-183],[24.48,0,-2.43,.80,-180],
  [25,0,-2.57,1.02,-180]
];
function sectionSlope(i,k){
  const prev=kleinSections[i-1],next=kleinSections[i+1];
  if(!prev||!next)return k===3?.42:0;
  return (next[k]-prev[k])/(next[0]-prev[0]);
}
function kleinSection(u){
  const i=kleinSections.findIndex((_,j)=>j+1<kleinSections.length&&u<=kleinSections[j+1][0]);
  const left=kleinSections[i],right=kleinSections[i+1],span=right[0]-left[0],t=(u-left[0])/span;
  const value=[],slope=[];
  for(let k=1;k<=4;k++){
    const a=left[k],b=right[k],m=sectionSlope(i,k)*span,n=sectionSlope(i+1,k)*span;
    const c=3*(b-a)-2*m-n,d=2*(a-b)+m+n;
    value.push(a+t*(m+t*(c+t*d)));
    slope.push((m+t*(2*c+3*t*d))/span);
  }
  return {value,slope};
}
function kleinShape(board){
  const {columns,rows,pointId}=board,sections=new Map();
  const bodyEnd=8;
  function frame(u,v){
    if(!sections.has(u))sections.set(u,kleinSection(u));
    const {value:[x,y,r,angle],slope:[dx,dy,dr,da]}=sections.get(u);
    const ca=Math.cos(angle*tau/360),sa=Math.sin(angle*tau/360);
    const sv=Math.sin(v*tau/rows),cv=Math.cos(v*tau/rows),bend=r*sv*da*tau/360;
    // Bow the handle slightly towards the viewer. At both joins the offset
    // and its derivative vanish, so the mouth still closes smoothly.
    const phase=u>bodyEnd?Math.PI*(u-bodyEnd)/(columns-bodyEnd):0;
    const z=.62*Math.sin(phase)**2,dz=.62*Math.sin(2*phase)*Math.PI/(columns-bodyEnd);
    const p=[x+r*sv*ca,y+r*sv*sa,z+r*cv];
    const du=[dx+dr*sv*ca-bend*sa,dy+dr*sv*sa+bend*ca,dz+dr*cv];
    const b=[cv*ca,cv*sa,-sv],perpendicular=cross(b,du),spacing=Math.hypot(...perpendicular);
    const n=unit(perpendicular),a=cross(n,b);
    const radius=.42*Math.min(spacing,r*tau/rows*spacing/Math.hypot(...du),.58);
    return {p,n,a,b,radius};
  }
  // Keep each complete ring of the neck, including the return tube inside the body.
  function patch(u0,u1){
    const geometry=mesh((u1-u0)*6,rows*6,(s,t)=>{
      const u=u0+(u1-u0)*s,v=rows*t,{p,n}=frame(u,v);
      return [...p,...n,u,v];
    });
    return {...chart(geometry,columns,rows,pointId),backLight:new Float32Array(geometry.vertices.length),belly:u0===0};
  }
  const surfaces=[patch(0,bodyEnd),patch(bodyEnd,columns)];
  const frames=board.points.map(([u,v])=>frame(u,v));
  const wirePoints=board.points.flatMap(([u],j)=>u<=bodyEnd?[j]:[]);
  return {surfaces,frames,wirePoints,doubleSidedStones:true,focalDistance:15,
    home:{yaw:.28,tilt:-.50,roll:-1.38,zoom:1,cutaway:true,projection:'perspective'}};
}
function cubeShape(board){
  const span=board.faceSize-1,radius=span/2,spacing=4.64/span;
  const frames=board.points.map(p=>{
    const n=unit(p.map(c=>Math.abs(c)===radius?Math.sign(c):0));
    const a=unit(cross(n,Math.abs(n[1])<.85?[0,1,0]:[1,0,0])),b=cross(a,n);
    return {p:p.map(c=>c*spacing),n,a,b,radius:.235*8/span};
  });
  const surfaces=board.faces.map(face=>{
    const geometry=mesh(1,1,(s,t)=>{
      const n=[0,0,0];n[face.axis]=face.side;
      return [...face.position(span*s,span*t).map(c=>c*spacing),...n,span*s,span*t];
    });
    // Grain follows the same layer of the wooden block around all four sides.
    const woodUV=geometry.vertices.map(([x,y,z])=>face.axis===1?[x*104,z*112]:[(x-z)*104,y*112]);
    return {...chart(geometry,span,span,face.id),woodUV};
  });
  return {surfaces,frames,home:{yaw:.64,tilt:.42,zoom:1}};
}
export function boardShape(board){
  return {torus:torusShape,mobius:bandShape,'mobius-single':bandShape,cube:cubeShape,sphere:sphereShape,klein:kleinShape,projective:projectiveShape}[board.id](board);
}

function projectiveShape(board){
  const radius=3.5,rise=1.65,span=board.faceSize-1;
  function cap([x,z]){
    const p=[radius*x,rise*(1-x*x-z*z)-rise/2,radius*z];
    const n=unit([2*rise*x/radius,1,2*rise*z/radius]);
    return {p,n};
  }
  const frames=board.diskPoints.map((d,i)=>{
    const {p,n}=cap(d),a=unit(cross(n,[0,0,1])),b=cross(a,n);
    const spacing=Math.min(...board.localLinks[i].map(k=>Math.hypot(...d.map((c,j)=>c-board.diskPoints[k][j]))));
    return {p,n,a,b,radius:.42*radius*spacing};
  });
  const surfaces=board.patches.map(({height,position})=>{
    const geometry=mesh(span*6,height*6,(s,t)=>{
      const u=s*span,v=t*height,{p,n}=cap(board.disk(position(u,v)));
      return [...p,...n,u,v];
    });
    const woodUV=geometry.vertices.map(([x,,z])=>[x*112,z*88]);
    return {...chart(geometry,span,height,(u,v)=>board.visualId(position(u,v))),
      woodUV,backLight:new Float32Array(geometry.vertices.length)};
  });
  const rimIds=[];
  for(const [i,[x,z]] of board.diskPoints.entries()){
    if(board.locations[i][1]===0)rimIds[(Math.round(Math.atan2(z,x)*40/tau)+40)%40]=i;
  }
  const rim=mesh(200,12,(s,t)=>{
    const c=Math.cos(tau*s),d=Math.sin(tau*s),h=Math.cos(tau*t),y=Math.sin(tau*t);
    const r=radius+.066+.074*h;
    return [r*c,-rise/2-.035+.074*y,r*d,h*c,y,h*d,40*s,t];
  });
  surfaces.push(chart(rim,40,0,u=>rimIds[u%40],true));
  return {frames,surfaces,pointIds:board.pointIds,doubleSidedStones:true,focalDistance:38,
    orbitDiameter:2*Math.hypot(radius+.18,rise/2+.12),orbitDepth:.65*rise,
    home:{yaw:.22,tilt:1.03,roll:-.07,zoom:1}};
}

function sphereShape(board){
  const radius=3.2,span=board.faceSize-1;
  const normals=board.points.map(unit);
  const frames=normals.map((n,j)=>{
    const a=unit(cross(n,Math.abs(n[1])<.85?[0,1,0]:[1,0,0])),b=cross(a,n);
    // Limit the footprint where the projected grid cells narrow.
    const nearest=Math.min(...board.neighbors[j].map(id=>Math.hypot(...n.map((c,k)=>c-normals[id][k]))));
    return {p:n.map(c=>radius*c),n,a,b,radius:.42*radius*nearest};
  });
  const surfaces=board.faces.map(face=>{
    const geometry=mesh(span*6,span*6,(s,t)=>{
      const u=span*s,v=span*t,n=unit(face.position(u,v));
      return [...n.map(c=>radius*c),...n,u,v];
    });
    const woodUV=geometry.vertices.map(([x,y,z])=>[x*115+z*82,y*102]);
    return {...chart(geometry,span,span,face.id),woodUV};
  });
  return {surfaces,frames,home:{yaw:.32,tilt:.35,zoom:1}};
}

