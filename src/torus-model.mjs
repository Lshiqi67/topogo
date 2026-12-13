import {boards} from './practice-boards.mjs';
import {mesh, boardShape} from './practice-geometry.mjs';

const tau = 2 * Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
const textureWidth = 1024, textureHeight = 512;

// Cut a repeatable strip of growth rings, then bend the fibres along the grain.
// Periodic profiles keep the texture continuous around a curved board.
function makeWood() {
  let seed=173;
  function random(){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  const profile=new Float32Array(textureHeight*4);
  let start=0;
  while(start<profile.length){
    const width=Math.floor(13+random()*46),contrast=7+random()*10,base=random()*8-4;
    for(let i=0;i<width&&start<profile.length;i++){
      const t=i/width;
      const latewood=Math.exp(-125*(t-.85)**2);
      profile[start++]=base+3*Math.sin(t*tau)-latewood*contrast+random()*4-2;
    }
  }
  const warp=new Float32Array(textureHeight),tone=new Float32Array(textureHeight);
  for(let y=0;y<textureHeight;y++){
    const v=tau*y/textureHeight;
    warp[y]=Math.sin(3*v)+.36*Math.cos(9*v)+.1*Math.sin(37*v);
    tone[y]=4*Math.sin(4*v)+2.5*Math.sin(13*v+1.9)+1.2*Math.sin(42*v);
  }
  const texture = new Uint32Array(textureWidth * textureHeight);
  for (let x = 0; x < textureWidth; x++) {
    const u = tau * x / textureWidth;
    const bend=3.5*Math.sin(2*u)+1.8*Math.sin(4*u+.5)+.21*Math.cos(12*u);
    const drift=5*Math.cos(u)+1.5*Math.sin(4*u);
    const ribbon=2.2*Math.sin(3*u);
    for (let y = 0; y < textureHeight; y++) {
      const ring=(y+bend+drift*warp[y])*4;
      const i=Math.floor(ring),fraction=ring-i;
      const grain=profile[i&(profile.length-1)]*(1-fraction)+profile[(i+1)&(profile.length-1)]*fraction;
      // Darker fibres come and go as the cut crosses the rings.
      const value=grain*(.78+.19*warp[y])+tone[y]+ribbon+random()*4-2;
      const r=232+value*.62, g=174+value, b=103+value*.93;
      texture[y*textureWidth+x] = (r|0) | ((g|0)<<8) | ((b|0)<<16);
    }
  }
  return texture;
}

// Sample a studio reflection by the interpolated surface normal. The dark
// stones catch a softbox above them and a warm, much fainter bounce below.
function stoneFinish(dark){
  const colors=new Uint32Array(256*256);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const nx=x/127.5-1,ny=y/127.5-1,nz=Math.sqrt(Math.max(0,1-nx*nx-ny*ny));
    const diffuse=Math.max(0,-.42*nx-.66*ny+.62*nz);
    const rim=(1-nz)**2,sky=Math.max(0,-ny),bounce=Math.max(0,ny);
    const softbox=(nx+.25)**2+2.8*(ny+.38+.15*nx)**2;
    const reflection=Math.exp(-softbox*6),glint=Math.exp(-softbox*40);
    const edge=Math.exp(-((nx-.73)**2+1.5*(ny+.47)**2)*21);
    const windowLight=Math.exp(-((nx+.39)**2+4*(ny+.26+.21*nx)**2)*160);
    const floorLight=bounce**2*(1-rim);
    let r,g,b;
    if(dark){
      const shine=4+diffuse**2*23+reflection*53+glint*89+windowLight*66+edge*46+rim*(18+sky*60);
      r=shine+46*floorLight;
      g=shine+2+sky*5+31*floorLight;
      b=shine+4+sky*11+16*floorLight;
    }else{
      const porcelain=124+diffuse*71+39*nz+reflection*16+glint*22+edge*50+rim*(5+sky*48);
      r=porcelain+10+floorLight*66;
      g=porcelain+9+floorLight*47;
      b=porcelain+8+sky*5+floorLight*27;
    }
    colors[y*256+x]=(Math.min(r,255)|0)|(Math.min(g,255)<<8)|(Math.min(b,255)<<16);
  }
  return colors;
}

const spindle=mesh(28,14,(s,t)=>{
  const latitude=(t-.5)*Math.PI, equator=Math.cos(latitude);
  return [equator*Math.cos(tau*s),equator*Math.sin(tau*s),Math.sin(latitude)];
});
// Stone vertices additionally carry the normal's y and z components.
spindle.projected=new Float64Array(spindle.vertices.length*8);
const finishes=[null,stoneFinish(true),stoneFinish(false)];
let woodTexture;
function stoneAt(j, stoneVertices, shape){
  if(stoneVertices.has(j))return stoneVertices.get(j);
  const f=shape.frames[j], radius=f.radius;
  const thick=radius*(shape.doubleSidedStones?.81:.49);
  const lift=shape.doubleSidedStones?0:.66;
  const vertices=spindle.vertices.map(([x,y,z])=>{
    // A pair of gently convex caps, with a narrower waist near the edge.
    const p=[], n=[],profile=.8*z+.2*z*z*z, slope=.8+.6*z*z;
    for(let k=0;k<3;k++){
      p[k]=f.p[k]+radius*(x*f.a[k]+y*f.b[k])+thick*(profile+lift)*f.n[k];
      n[k]=x*f.a[k]+y*f.b[k]+z*radius/(thick*slope)*f.n[k];
    }
    const length=Math.hypot(...n);
    return [...p,...n.map(value=>value/length),x,z];
  });
  stoneVertices.set(j,vertices);
  return vertices;
}

export function makeModel(canvas, board=boards.torus) {
  const ctx=canvas.getContext('2d'), wood=woodTexture??=makeWood();
  const shape=boardShape(board), {surfaces,frames}=shape, stoneVertices=new Map();
  const focal=shape.focalDistance;
  const pointIds=shape.pointIds;
  let paired=-1;
  const isBand=board.id==='mobius'||board.paperFaces, isCube=board.id==='cube', isSphere=board.id==='sphere';
  const smallCube=isCube&&board.faceSize===5;
  const mid=(board.faceSize-1)/2;
  let offsetX=0,offsetY=0;
  let image, depths, hits, centers=[], scale, matrix, pixelRatio=1, territory;
  const shadowScale=new Float32Array(frames.length);
  const home={roll:-.15,...shape.home,panX:0,panY:0};
  const camera={...home};
  function reset() { Object.assign(camera,home); }
  function axes(){
    const c=Math.cos(camera.yaw), s=Math.sin(camera.yaw), h=Math.sin(camera.tilt), k=Math.cos(camera.tilt);
    const a=Math.cos(camera.roll), b=Math.sin(camera.roll);
    return [a*c-b*h*s,b*k,-a*s-b*h*c,b*c+a*h*s,-a*k,-b*s+a*h*c,k*s,h,k*c];
  }
  function rotate(dx,dy){
    const distance=Math.hypot(dx,dy);
    if(!distance)return;
    const ux=dx/distance,uy=dy/distance,angle=distance*.009;
    const cos=Math.cos(angle),sin=Math.sin(angle),view=axes();
    // Rotate towards the drag in screen coordinates. Each column is a world axis
    // expressed in screen-right, screen-down and towards-viewer components.
    for(let col=0;col<3;col++){
      const depth=view[6+col],along=ux*view[col]+uy*view[3+col];
      const delta=(cos-1)*along+sin*depth;
      view[col]+=ux*delta;
      view[3+col]+=uy*delta;
      view[6+col]=cos*depth-sin*along;
    }
    const horizontal=Math.hypot(view[6],view[8]);
    camera.tilt=Math.atan2(view[7],horizontal);
    if(horizontal>1e-12){
      camera.yaw=Math.atan2(view[6],view[8]);
      camera.roll=Math.atan2(view[1],-view[4]);
    }else{
      // At a pole only the combined in-plane angle is observable.
      camera.yaw=0;
      camera.roll=Math.atan2(view[3],view[0]);
    }
  }
  function transform(x,y,z) {
    return [matrix[0]*x+matrix[1]*y+matrix[2]*z,matrix[3]*x+matrix[4]*y+matrix[5]*z,
      matrix[6]*x+matrix[7]*y+matrix[8]*z];
  }
  function viewPoint(p){
    const [x,y,z]=transform(...p);
    const lens=focal?focal/(focal-z):1;
    return [x*lens,y*lens,z];
  }
  function project(p){
    const [x,y,z]=viewPoint(p);
    return [offsetX+x*scale,offsetY+y*scale,z];
  }
  function blendPixel(offset,r,g,b,alpha){
    const data=image.data,i=4*offset;
    const under=(1-alpha)*data[i+3]/255,total=alpha+under;
    data[i]=(r*alpha+data[i]*under)/total;
    data[i+1]=(g*alpha+data[i+1]*under)/total;
    data[i+2]=(b*alpha+data[i+2]*under)/total;
    data[i+3]=255*total;
  }

  // Surface, stone and hit buffer use the same projection and camera-space depth.
  function triangles(geometry, material, id, marker, chart) {
    const stride=geometry===spindle?8:6, data=geometry.projected, indices=geometry.indices, width=image.width, height=image.height;
    const pixels=new Uint32Array(image.data.buffer);
    const wire=camera.cutaway&&chart?.belly;
    // On the small cube the coarse cells can be strongly skewed on screen.
    // Remember the visible face; pick its nearest *projected* crossing on demand.
    const faceHit=smallCube&&material===0?centers.length+surfaces.indexOf(chart):-1;
    for(let k=0;k<indices.length;k+=3){
      const a=indices[k]*stride,b=indices[k+1]*stride,c=indices[k+2]*stride;
      const ax=data[a],ay=data[a+1],bx=data[b],by=data[b+1],cx=data[c],cy=data[c+1];
      const dx=bx-ax,dy=by-ay,ex=cx-ax,ey=cy-ay,det=dx*ey-dy*ex;
      if(Math.abs(det)<.005||(det>0&&!chart?.backLight))continue;
      const back=det>0?chart.backLight:null;
      const grain=chart?.woodUV,ga=grain?.[indices[k]],gb=grain?.[indices[k+1]],gc=grain?.[indices[k+2]];
      const qa=focal?1/(focal-data[a+2]):1,qb=focal?1/(focal-data[b+2]):1,qc=focal?1/(focal-data[c+2]):1;
      const la=back?back[indices[k]]:data[a+3],lb=back?back[indices[k+1]]:data[b+3],lc=back?back[indices[k+2]]:data[c+3];
      const left=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5)), right=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)-.5));
      const top=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5)), bottom=Math.min(height-1,Math.floor(Math.max(ay,by,cy)-.5));
      const du=ey/det,dv=-dy/det;
      // Pixel distance to each family of grid curves keeps fine lines legible at grazing angles.
      function pixelSpacing(attr){
        const ab=data[b+attr]-data[a+attr],ac=data[c+attr]-data[a+attr];
        return Math.abs(det)/Math.max(.00001,Math.hypot(ab*ey-ac*dy,ac*dx-ab*ex));
      }
      const spacingU=material===0?pixelSpacing(4):0,spacingV=material===0?pixelSpacing(5):0;
      for(let y=top;y<=bottom;y++){
        let t=((left+.5-ax)*ey-(y+.5-ay)*ex)/det;
        let v=(dx*(y+.5-ay)-dy*(left+.5-ax))/det;
        for(let x=left;x<=right;x++,t+=du,v+=dv){
          if(t<-.00001||v<-.00001||t+v>1.00001)continue;
          let w=1-t-v,wb=t,wc=v;
          if(focal){
            const sum=w*qa+t*qb+v*qc;
            w=w*qa/sum;wb=t*qb/sum;wc=v*qc/sum;
          }
          const off=y*width+x, z=w*data[a+2]+wb*data[b+2]+wc*data[c+2];
          if(z<=depths[off])continue;
          // A translucent hover stone is an overlay. It must not occlude the
          // underlying crossing when the next mouse event tests the same pixel.
          if(!wire&&marker!==3)depths[off]=z;
          const light=w*la+wb*lb+wc*lc;
          const u=w*data[a+4]+wb*data[b+4]+wc*data[c+4], row=w*data[a+5]+wb*data[b+5]+wc*data[c+5];
          let r,g,blue;
          if(material===0){
            const col=Math.round(u), line=Math.round(row);
            const point=chart.ids[line*chart.stride+col];
            const logical=pointIds?pointIds[point]:point;
            const gapU=Math.abs(u-col),gapV=Math.abs(row-line);
            const grid=Math.max(clamp(.50+.56*pixelRatio-gapU*spacingU,0,1)*Math.min(1,spacingU/4),
              clamp(.50+.56*pixelRatio-gapV*spacingV,0,1)*Math.min(1,spacingV/4));
            const cubeStar=(col===mid&&line===mid)||(mid===4&&(col===2||col===6)&&(line===2||line===6));
            const starPoint=pointIds?board.neighbors[logical].length===3||board.points[logical][0]===0&&board.points[logical][2]===0:
              board.star?board.star(col,line):!isSphere && (isBand ? col%8===0 && line===4 : isCube ? cubeStar : col%6===0&&line%5===0);
            const star=starPoint&&gapU*gapU+gapV*gapV<.0058;
            if(wire){
              const owner=territory&&gapU<.14&&gapV<.14&&territory[point];
              if(owner){
                const shade=owner===1?43:238;
                blendPixel(off,shade,shade+3,shade-4,.95);
              }else if(star||grid>0){
                const strength=back ? .53 : .93;
                blendPixel(off,17,23,21,strength*(star?1:grid));
              }
              continue;
            }
            const tx=Math.floor((grain?w*ga[0]+wb*gb[0]+wc*gc[0]:u*64)+.5)&(textureWidth-1);
            const ty=Math.floor((grain?w*ga[1]+wb*gb[1]+wc*gc[1]:row*64)+.5)&(textureHeight-1);
            const color=wood[ty*textureWidth+tx];
            const ink=star ? .97 : grid*.81;
            let shade=light;
            // Narrow polished bevels run along the shared edges of the cube.
            if(isCube){
              const edge=Math.min(u,row,mid*2-u,mid*2-row)*4.64/(mid*2);
              if(edge<.07)shade+=.26*(1-edge/.07);
            }else if(isBand){
              // A fine buffed edge around the flat part of the ribbon.
              const margin=Math.min(row,board.rows-1-row)+.42;
              if(margin<.10)shade+=.19*(1-margin/.10);
            }
            // Measure contact in view space so the shadow foreshortens with
            // the face and stays attached to its stone when rotating.
            if(shadowScale[point]){
              const center=centers[point],factor=shadowScale[point];
              const sx=(x+.5-center[0])*factor,sy=(y+.5-center[1])*factor;
              const sz=(z-center[2])/frames[point].radius;
              const distance=sx*sx+sy*sy+sz*sz;
              const cast=distance-.34*sx-.49*sy+.18*sz;
              const contact=clamp(1.55-distance,0,1), penumbra=clamp(1.32-cast,0,1);
              shade*=1-.41*contact*contact-.36*penumbra*penumbra;
            }
            const varnish=Math.max(0,shade-1),warm=Math.max(0,.91-shade)*shade*2;
            r=((color&255)*shade-117*varnish+24*warm)*(1-ink)+48*shade*ink;
            g=(((color>>8)&255)*shade+42*varnish-16*warm)*(1-ink)+29*shade*ink;
            blue=((color>>16)*shade+146*varnish-27*warm)*(1-ink)+16*shade*ink;
            if(paired>=0&&logical===paired){
              const ring=gapU*gapU+gapV*gapV;
              if(ring>.17&&ring<.25){r=38*light;g=113*light;blue=100*light;}
            }
            if((isSphere||pointIds) && gapU*gapU+gapV*gapV<.0225 && board.neighbors[logical].length===3){
              r=169*light;g=91*light;blue=44*light;
            }
            hits[off]=faceHit>=0?faceHit:gapU*gapU+gapV*gapV<.56**2?point:-1;
            if(territory && gapU<.14 && gapV<.14 && territory[logical]){
              const shade=territory[logical]===1?43:238;
              r=shade*light;g=(shade+3)*light;blue=(shade-4)*light;
            }
          }else if(material===4){
            const mark=Math.round(u),gap=Math.abs(u-mark);
            const inlay=pointIds?Math.abs(row-.25)<.085||gap<(mark%5===0?.07:.025):Math.abs(row-.5)<.09;
            const gleam=Math.max(0,light-.90);
            r=(inlay?252:123)*light+gleam*90;
            g=(inlay?189:62)*light+gleam*104;
            blue=(inlay?97:29)*light+gleam*84;
            hits[off]=pointIds&&gap<.46?chart.ids[mark]:-1;
          }else{
            const pole=shape.doubleSidedStones?Math.abs(row):row;
            const dark=material===1, rim=marker && pole>.905 && pole<.963;
            const cross=marker===2 && pole>.7 && (Math.abs(Math.abs(u)-Math.sqrt(Math.max(0,1-row*row)/2))<.10);
            const nx=light,ny=w*data[a+6]+wb*data[b+6]+wc*data[c+6],nz=w*data[a+7]+wb*data[b+7]+wc*data[c+7];
            const length=128/Math.sqrt(nx*nx+ny*ny+nz*nz);
            const sx=clamp(128+nx*length,0,255)|0,sy=clamp(128+ny*length,0,255)|0;
            const color=finishes[material][sy*256+sx];
            r=color&255;g=(color>>8)&255;blue=color>>16;
            if(rim||cross){ r=dark?234:102; g=dark?188:62; blue=dark?106:29; }
            if(marker===4 && pole>.74 && pole<.87){r=234;g=165;blue=57;}
            if(marker===3){
              blendPixel(off,r,g,blue,.48);
              continue;
            }
            hits[off]=id;
          }
          pixels[off]=0xff000000|(Math.min(255,blue)<<16)|(Math.min(255,g)<<8)|Math.min(255,r);
        }
      }
    }
  }
  function drawStone(j,color,marker){
    const vertices=stoneAt(j,stoneVertices,shape);
    for(let i=0;i<vertices.length;i++){
      const [px,py,pz,wx,wy,wz,x,z]=vertices[i];
      const [nx,ny,nz]=transform(wx,wy,wz);
      spindle.projected.set([...project([px,py,pz]),nx,x,z,ny,nz],i*8);
    }
    triangles(spindle,color,j,marker);
  }
  function woodLight(nx,ny,nz,x,y){
    // Two broad light sources and a long, soft highlight of satin varnish.
    const diffuse=Math.max(0,(-.55*nx-.7*ny+.49*nz+.34)/1.34);
    const rim=Math.max(0,.86*nx-.46*ny+.22*nz);
    const gloss=Math.max(0,-.29*nx-.36*ny+.886*nz)**24;
    const edge=(1-Math.abs(nz))**3;
    return .53+.54*diffuse+.19*rim**3+.18*gloss+edge*(.15-.06*ny)
      -.08*(x-offsetX)/image.width-.12*(y-offsetY)/image.height;
  }
  function markWireIntersections(){
    // Give the visible crossings a small click target. The spaces between
    // them keep the underlying neck's hit or stay empty.
    const {width,height}=image;
    for(const j of shape.wirePoints.sort((a,b)=>centers[a][2]-centers[b][2])){
      const [cx,cy,z]=centers[j],ix=Math.floor(cx),iy=Math.floor(cy);
      if(ix<0||ix>=width||iy<0||iy>=height)continue;
      const center=iy*width+ix;
      if(hits[center]!==j&&depths[center]>z+.04)continue;
      const radius=clamp(frames[j].radius*scale*focal/(focal-z)*.75,3.5*pixelRatio,8*pixelRatio);
      const left=Math.max(0,Math.floor(cx-radius)),right=Math.min(width-1,Math.ceil(cx+radius));
      const top=Math.max(0,Math.floor(cy-radius)),bottom=Math.min(height-1,Math.ceil(cy+radius));
      for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
        const off=y*width+x;
        if((x+.5-cx)**2+(y+.5-cy)**2<=radius*radius&&depths[off]<=z+.04)hits[off]=j;
      }
    }
  }
  function shadeContacts(){
    // Short screen-space shadows separate the folded neck from the wall
    // immediately behind it, even when both carry the same wood and grid.
    const {width,height}=image,pixels=new Uint32Array(image.data.buffer);
    const step=Math.max(1,Math.round(scale*.058)),far=step*2;
    const left=-step,above=-width*step,diagonal=left+above;
    for(let y=far;y<height;y++)for(let x=far;x<width;x++){
      const i=y*width+x,z=depths[i];
      if(z===-Infinity)continue;
      const near=Math.max(depths[i+left],depths[i+above],depths[i+diagonal])-z;
      const wide=depths[i+2*diagonal]-z;
      const shade=1-.17*clamp((near-.11)*2,0,1)-.10*clamp((wide-.22)*1.5,0,1);
      if(shade===1)continue;
      const color=pixels[i];
      pixels[i]=0xff000000|(((color>>16&255)*shade)<<16)|(((color>>8&255)*shade)<<8)|((color&255)*shade)|0;
    }
  }
  function draw(state,dead,hover,finished,score) {
    territory=score?.territory;
    const selected=hover>=0?hover:state.last;
    paired=pointIds&&board.copies[selected]?.length===2?selected:-1;
    const box=canvas.getBoundingClientRect();
    // Supersample the silhouette on low-density displays. A raw image buffer
    // without a display keeps its native pixel coordinates.
    const displayRatio=globalThis.devicePixelRatio?Math.max(1.35,globalThis.devicePixelRatio):1;
    const dpr=focal?Math.min(displayRatio,2,Math.sqrt(1800000/Math.max(1,box.width*box.height)))
      :Math.min(displayRatio,1.65,1500/box.width);
    pixelRatio=dpr;
    const width=Math.max(1,Math.round(box.width*dpr)),height=Math.max(1,Math.round(box.height*dpr));
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    if(!image || image.width!==width || image.height!==height){
      image=ctx.createImageData(width,height);depths=new Float32Array(width*height);hits=new Int16Array(width*height);
    }
    image.data.fill(0);depths.fill(-Infinity);hits.fill(-1);
    matrix=axes();
    // Fit the rotated silhouette, including the off-centre outline of the twisted strip.
    let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
    if(!shape.orbitDiameter)for(const f of frames){
      const [x,y]=viewPoint(f.p);
      xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);
    }
    const fitHeight=focal?Math.max(height*.65,height-48*dpr):height*.86;
    scale=shape.orbitDiameter?Math.min(width*.96,height*.96)/shape.orbitDiameter*camera.zoom:
      Math.min(width*.94/(xmax-xmin+.53),fitHeight/(ymax-ymin+.53))*camera.zoom;
    // Place the pivot behind the playable side of a shallow cap, including when flipped.
    const [pivotX,pivotY]=shape.orbitDiameter?viewPoint([0,-shape.orbitDepth*matrix[7],0]):[(xmax+xmin)/2,(ymax+ymin)/2];
    offsetX=width*(.5+camera.panX)-scale*pivotX;
    offsetY=height*(.50+camera.panY)-scale*pivotY-(focal&&!shape.orbitDiameter?8*dpr:0);
    centers=frames.map((f,i)=>{
      const center=project(f.p),id=pointIds?pointIds[i]:i;
      const lens=focal?focal/(focal-center[2]):1;
      shadowScale[i]=state.board[id]&&!(finished&&dead.has(id))?1/(f.radius*scale*lens):0;
      return center;
    });
    let wireChart;
    for(const chart of surfaces){
      const surface=chart.geometry;
      for(let i=0;i<surface.vertices.length;i++){
        const [x,y,z,nx,ny,nz,u,v]=surface.vertices[i], n=transform(nx,ny,nz);
        const p=project([x,y,z]);
        // A curved surface receives less ambient light inside the bend.
        const cavity=board.id==='torus'?.86+.14*Math.cos(v*tau/board.rows):
          isBand?1-.25*Math.max(0,-(x*nx+z*nz)/Math.hypot(x,z)):1;
        const light=woodLight(n[0],n[1],n[2],p[0],p[1]);
        if(chart.backLight){
          chart.backLight[i]=woodLight(-n[0],-n[1],-n[2],p[0],p[1]);
        }
        surface.projected.set([...p,light*cavity,u,v],i*6);
      }
      if(camera.cutaway&&chart.belly)wireChart=chart;
      else triangles(surface,chart.rim?4:0,-1,false,chart);
    }
    for(let j=0;j<frames.length;j++){
      const id=pointIds?pointIds[j]:j;
      if(!state.board[id]||(finished&&dead.has(id)))continue;
      const marker=state.winningPoints?.includes(id)?4:dead.has(id)?2:id===state.last?1:0;
      drawStone(j,state.board[id],marker);
    }
    if(focal||isBand)shadeContacts();
    if(wireChart)markWireIntersections();
    if(hover>=0 && !state.board[hover] && !finished && state.passes!==2){
      if(pointIds){for(const j of board.copies[hover])drawStone(j,state.turn,3);}
      else drawStone(hover,state.turn,3);
    }
    if(wireChart)triangles(wireChart.geometry,0,-1,false,wireChart);
    ctx.putImageData(image,0,0);
  }
  function pick(x,y) {
    if(!image)return -1;
    const box=canvas.getBoundingClientRect(), px=Math.floor(x*image.width/box.width),py=Math.floor(y*image.height/box.height);
    if(px<0||py<0||px>=image.width||py>=image.height)return -1;
    const j=hits[py*image.width+px];
    if(smallCube){
      if(j>=0&&j<centers.length)return j; // Clicked the stone itself.
      // Off the board allow a small margin around visible edge and corner points.
      let nearest=-1,distance=j<0?(9*pixelRatio)**2:Infinity;
      for(const [i,face] of board.faces.entries()){
        if(j<0?matrix[6+face.axis]*face.side<=1e-6:j!==centers.length+i)continue;
        for(const id of surfaces[i].ids){
          const [cx,cy]=centers[id],ix=Math.floor(cx),iy=Math.floor(cy);
          if(ix<0||iy<0||ix>=image.width||iy>=image.height)continue;
          const covering=hits[iy*image.width+ix];
          if(covering>=0&&covering<centers.length&&covering!==id)continue;
          const d=(px+.5-cx)**2+(py+.5-cy)**2;
          if(d<distance){distance=d;nearest=id;}
        }
      }
      return nearest;
    }
    if(j<0)return -1;
    const [cx,cy,cz]=centers[j], ix=Math.round(cx),iy=Math.round(cy);
    if(ix<0||iy<0||ix>=image.width||iy>=image.height)return -1;
    // A nearby visible patch can wrap around an occluded intersection at a silhouette.
    if(depths[iy*image.width+ix]-cz>.34)return -1;
    return pointIds?pointIds[j]:j;
  }
  return {draw,pick,camera,reset,rotate};
}
