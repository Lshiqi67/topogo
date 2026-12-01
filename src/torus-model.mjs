import {boards} from './practice-boards.mjs';
import {mesh, boardShape} from './practice-geometry.mjs';

const tau = 2 * Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
const textureWidth = 1024, textureHeight = 512;

// Wood grain flows continuously through both periodic texture seams.
function makeWood() {
  const texture = new Uint32Array(textureWidth * textureHeight);
  for (let x = 0; x < textureWidth; x++) {
    const u = tau * x / textureWidth;
    const bend = .34 * Math.sin(2*u) + .16 * Math.sin(5*u + .4);
    for (let y = 0; y < textureHeight; y++) {
      const v = tau * y / textureHeight;
      const phase = v + .047 * Math.sin(v*3 + 2*u) + bend * .075;
      const grain = 4*Math.sin(phase*27) + 2*Math.sin(phase*119 + Math.sin(u*3))
        + 4*Math.sin(phase*9 + 2*Math.sin(v + u)) - 6*Math.pow(.5+.5*Math.sin(phase*58),12);
      const r=223+grain, g=175+grain, b=112+grain;
      texture[y*textureWidth+x] = (r|0) | ((g|0)<<8) | ((b|0)<<16);
    }
  }
  return texture;
}

const spindle=mesh(20,10,(s,t)=>{
  const latitude=(t-.5)*Math.PI, equator=Math.cos(latitude);
  return [equator*Math.cos(tau*s),equator*Math.sin(tau*s),Math.sin(latitude)];
});
let woodTexture;
function stoneAt(j, stoneVertices, shape){
  if(stoneVertices.has(j))return stoneVertices.get(j);
  const f=shape.frames[j], radius=f.radius;
  const thick=radius*(shape.doubleSidedStones?.78:.43);
  const lift=shape.doubleSidedStones?0:.68;
  const vertices=spindle.vertices.map(([x,y,z])=>{
    const p=[], n=[];
    for(let k=0;k<3;k++){
      p[k]=f.p[k]+radius*(x*f.a[k]+y*f.b[k])+thick*(z+lift)*f.n[k];
      n[k]=x*f.a[k]+y*f.b[k]+z*radius/thick*f.n[k];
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
    const stride=6, data=geometry.projected, indices=geometry.indices, width=image.width, height=image.height;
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
            const grid=Math.max(clamp(.55+.48*pixelRatio-gapU*spacingU,0,1)*Math.min(1,spacingU/4),
              clamp(.55+.48*pixelRatio-gapV*spacingV,0,1)*Math.min(1,spacingV/4));
            const cubeStar=(col===mid&&line===mid)||(mid===4&&(col===2||col===6)&&(line===2||line===6));
            const starPoint=pointIds?board.neighbors[logical].length===3||board.points[logical][0]===0&&board.points[logical][2]===0:
              board.star?board.star(col,line):!isSphere && (isBand ? col%8===0 && line===4 : isCube ? cubeStar : col%6===0&&line%5===0);
            const star=starPoint&&gapU*gapU+gapV*gapV<.005;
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
            const ink=star ? .85 : grid*.75;
            r=((color&255)*(1-ink)+82*ink)*light;
            g=(((color>>8)&255)*(1-ink)+55*ink)*light;
            blue=((color>>16)*(1-ink)+35*ink)*light;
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
            const inlay=pointIds?Math.abs(row-.25)<.085||gap<(mark%5===0?.07:.025):Math.abs(row-.5)<.12;
            r=(inlay?228:122)*light;g=(inlay?182:85)*light;blue=(inlay?102:49)*light;
            hits[off]=pointIds&&gap<.46?chart.ids[mark]:-1;
          }else{
            const pole=shape.doubleSidedStones?Math.abs(row):row;
            const dark=material===1, rim=marker && pole>.905 && pole<.963;
            const cross=marker===2 && pole>.7 && (Math.abs(Math.abs(u)-Math.sqrt(Math.max(0,1-row*row)/2))<.10);
            r=dark?16+light*54:135+light*112; g=dark?23+light*52:142+light*108; blue=dark?24+light*50:133+light*109;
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
      const diffuse=Math.max(0,-.39*nx-.60*ny+.70*nz);
      const shine=Math.pow(Math.max(0,-.25*nx-.44*ny+.863*nz),23);
      spindle.projected.set([...project([px,py,pz]),.14+.75*diffuse+.78*shine,x,z],i*6);
    }
    triangles(spindle,color,j,marker);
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
    const box=canvas.getBoundingClientRect(),displayRatio=globalThis.devicePixelRatio||1;
    const dpr=focal?Math.min(Math.max(1.35,displayRatio),2,Math.sqrt(1800000/Math.max(1,box.width*box.height)))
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
    centers=frames.map(f=>project(f.p));
    let wireChart;
    for(const chart of surfaces){
      const surface=chart.geometry;
      for(let i=0;i<surface.vertices.length;i++){
        const [x,y,z,nx,ny,nz,u,v]=surface.vertices[i], n=transform(nx,ny,nz);
        const diffuse=Math.max(0,-.43*n[0]-.64*n[1]+.63*n[2]);
        const cavity=board.id==='torus'?.91+.09*Math.cos(v*tau/board.rows):1;
        const gloss=.10*Math.pow(Math.max(0,-.22*n[0]-.35*n[1]+.91*n[2]),15);
        if(chart.backLight){
          const diffuseBack=Math.max(0,.43*n[0]+.64*n[1]-.63*n[2]);
          const glossBack=.10*Math.pow(Math.max(0,.22*n[0]+.35*n[1]-.91*n[2]),15);
          chart.backLight[i]=.65+.49*diffuseBack+glossBack;
        }
        surface.projected.set([...project([x,y,z]),(.65+.49*diffuse+gloss)*cavity,u,v],i*6);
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
    if(focal)shadeContacts();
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
