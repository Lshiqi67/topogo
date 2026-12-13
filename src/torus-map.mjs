import {boards} from './practice-boards.mjs';

import {makeProjectiveMap} from './projective-map.mjs';

// Each face in an atlas is cut to the same size. Cache the polished wood,
// including its bevel and shadow, across model rotations and pointer moves.
function woodFinish(canvas,mini){
  const plate=canvas.ownerDocument?.createElement('canvas');
  const pad=mini?4:15,depth=mini?1.4:4;
  let cachedWidth,cachedHeight,density;
  return function paint(ctx,x,y,w,h,ratio,disk=false){
    if(!plate){
      ctx.fillStyle='#edbd7d';
      if(disk){ctx.beginPath();ctx.arc(x+w/2,y+h/2,w/2,0,2*Math.PI);ctx.fill();}
      else ctx.fillRect(x,y,w,h);
      return;
    }
    if(w!==cachedWidth||h!==cachedHeight||ratio!==density){
      cachedWidth=w;cachedHeight=h;density=ratio;
      plate.width=Math.ceil((w+2*pad)*ratio);plate.height=Math.ceil((h+2*pad)*ratio);
      const g=plate.getContext('2d');
      g.setTransform(ratio,0,0,ratio,pad*ratio,pad*ratio);
      function outline(offset){
        g.beginPath();
        if(disk)g.arc(w/2,h/2+offset,w/2,0,Math.PI*2);
        else g.roundRect(0,offset,w,h,mini?2:Math.min(6,h*.05));
      }
      outline(depth);
      g.shadowColor='#53280054';g.shadowBlur=(mini?1.8:8)*ratio;g.shadowOffsetY=depth*.6*ratio;
      const edge=g.createLinearGradient(0,0,w,0);
      edge.addColorStop(0,'#8e4b25');edge.addColorStop(.14,'#be773e');edge.addColorStop(1,'#85441f');
      g.fillStyle=edge;g.fill();g.shadowColor='transparent';
      outline(0);g.save();g.clip();
      const wood=g.createLinearGradient(0,0,w*.26,h);
      wood.addColorStop(0,'#f8d59a');wood.addColorStop(.45,'#f2c485');wood.addColorStop(1,'#e3a860');
      g.fillStyle=wood;g.fillRect(0,0,w,h);
      // A deterministic cut: paired early and late wood fibres curve together.
      for(let i=-9;i<h+8;i+=mini?1:1.5){
        const a=2*Math.sin(i*.13)+Math.sin(i*3.86),b=2*Math.cos(i*.04);
        g.beginPath();g.moveTo(0,i+a);
        g.bezierCurveTo(.37*w,i-2*b,.67*w,i+a*1.3+b,w,i+b);
        g.lineWidth=.35+.27*(1+Math.sin(i*1.17));
        g.strokeStyle=i%3===0?'#fff3cb43':'#94421223';g.stroke();
      }
      g.restore();
      outline(0);g.strokeStyle='#9e5d28';g.lineWidth=mini?.8:1.25;g.stroke();
      const shine=g.createLinearGradient(0,0,0,h);
      shine.addColorStop(0,'#fff4ce');shine.addColorStop(1,'#ffde9e88');
      g.clip();g.strokeStyle=shine;g.lineWidth=mini?1.7:3.5;g.stroke();
    }
    ctx.drawImage(plate,x-pad,y-pad,plate.width/ratio,plate.height/ratio);
  };
}

function paintStone(ctx,mini,state,dead,hover,j,xx,yy,r,color,preview){
  const black=(color||state.turn)===1;
  if(!preview){
    const shadow=ctx.createRadialGradient(xx,yy,r*.65,xx+r*.12,yy+r*.21,r*1.23);
    shadow.addColorStop(0,'#371b0be0');shadow.addColorStop(.56,'#35160565');shadow.addColorStop(1,'#47220c00');
    ctx.fillStyle=shadow;
    ctx.beginPath();ctx.arc(xx+r*.12,yy+r*.21,r*1.23,0,2*Math.PI);ctx.fill();
  }
  const fill=ctx.createRadialGradient(xx-r*.31,yy-r*.47,0,xx,yy,r);
  fill.addColorStop(0,black?'#848991':'#ffffff');
  fill.addColorStop(.23,black?'#3d4148':'#fffefa');
  fill.addColorStop(.52,black?'#17191d':'#f5f4ef');
  fill.addColorStop(.83,black?'#050607':'#dedad0');
  fill.addColorStop(.95,black?'#1e1b1a':'#bdb6ab');
  fill.addColorStop(1,black?'#0b0909':'#a39a8d');
  ctx.globalAlpha=preview?.55:1;ctx.fillStyle=fill;ctx.beginPath();ctx.arc(xx,yy,r,0,2*Math.PI);ctx.fill();ctx.globalAlpha=1;
  if(!mini&&!preview){
    // A reflected softbox, separate from the diffuse shading under the glaze.
    const reflection=ctx.createRadialGradient(0,0,0,0,0,1);
    reflection.addColorStop(0,black?'#ffffffab':'#fff');reflection.addColorStop(1,'#ffffff00');
    ctx.save();ctx.translate(xx-r*.31,yy-r*.48);ctx.rotate(-.48);ctx.scale(.45*r,.22*r);
    ctx.fillStyle=reflection;ctx.beginPath();ctx.arc(0,0,1,0,Math.PI*2);ctx.fill();ctx.restore();
  }
  if(state.winningPoints?.includes(j)){
    ctx.strokeStyle='#eaa539';ctx.lineWidth=mini?1:2;ctx.beginPath();ctx.arc(xx,yy,r*.70,0,2*Math.PI);ctx.stroke();
  }else if(j===state.last||dead.has(j)||j===hover){
    ctx.strokeStyle=black?'#ffdfae':'#405f51';ctx.lineWidth=mini?1.1:Math.max(1.55,r*.125);ctx.beginPath();
    if(dead.has(j)){
      ctx.moveTo(xx-r*.45,yy-r*.45);ctx.lineTo(xx+r*.45,yy+r*.45);
      ctx.moveTo(xx+r*.45,yy-r*.45);ctx.lineTo(xx-r*.45,yy+r*.45);
    }else{ctx.arc(xx,yy,r*.37,0,2*Math.PI);}
    ctx.stroke();
  }
}

export function makeMap(canvas, mini=false, board=boards.torus){
  const paintWood=woodFinish(canvas,mini);
  if(board.id==='projective')return makeProjectiveMap(canvas,mini,board,paintStone,paintWood);
  const ctx=canvas.getContext('2d'),faceted=Boolean(board.faces),band=board.id==='mobius'||Boolean(board.paperFaces),sphere=board.id==='sphere';
  const faceMid=(board.faceSize-1)/2;
  let panels=[],vertical=false,activeFace=0;
  function layout(w,h){
    vertical=!mini&&h>w;
    if(faceted){
      const across=board.atlasColumns-Number(vertical),down=board.faces.length/across,pad=mini?3:14;
      const size=board.faceSize,mid=(size-1)/2;
      const width=(w-pad*2)/across,height=(h-pad*2)/down;
      const step=Math.max(1,Math.min((width-(mini?4:15))/size,(height-(mini?6:32))/size));
      return board.faces.map((face,i)=>{
        return {id:face.id,nx:size,ny:size,step,name:face.name,
          x:pad+(i%across+.5)*width-mid*step,y:pad+(Math.floor(i/across)+.5)*height-mid*step+(mini?0:7)};
      });
    }
    const nx=vertical?board.rows:board.columns,ny=vertical?board.columns:board.rows;
    const names=board.paperFaces??[''];
    const width=vertical?w/names.length:w,height=vertical?h:h/names.length;
    const labelHeight=board.paperFaces?(mini?14:24):0;
    const step=Math.max(1,Math.min((width-(mini?14:48))/nx,(height-labelHeight-(mini?9:46))/ny));
    return names.map((name,face)=>({nx,ny,step,name,
      x:(vertical?face*width:0)+(width-(nx-1)*step)/2,
      y:(vertical?0:face*height)+(height+labelHeight-(ny-1)*step)/2+(mini?0:5),
      id:(x,y)=>vertical?board.pointId(y,x,face):board.pointId(x,y,face)}));
  }
  function draw(state,dead,score,hover,finished){
    const {width,height}=canvas.getBoundingClientRect();
    if(!width||!height)return;
    const ratio=mini?2:Math.min(globalThis.devicePixelRatio||1,2);
    if(canvas.width!==Math.round(width*ratio)||canvas.height!==Math.round(height*ratio)){
      canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    }
    ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    ctx.clearRect(0,0,width,height);
    panels=layout(width,height);
    const seamPartners=[];
    if(hover>=0&&(band||board.id==='klein')){
      const [u,v,face]=board.points[hover];
      if(u===0)seamPartners.push(board.pointId(-1,v,face));
      if(u===board.columns-1)seamPartners.push(board.pointId(u+1,v,face));
      if(board.id==='klein'&&(v===0||v===board.rows-1))
        seamPartners.push(board.pointId(u,v===0?-1:v+1));
    }
    for(const p of panels){
      const {x,y,nx,ny,step}=p;
      paintWood(ctx,x-.48*step,y-.48*step,(nx-.04)*step,(ny-.04)*step,ratio);
      const bleedX=faceted||band&&vertical?0:.45,bleedY=faceted||band&&!vertical?0:.45;
      ctx.lineWidth=mini?.78:1.05;ctx.strokeStyle=mini?'#65411fd6':'#412b1c';
      ctx.beginPath();
      for(let col=0;col<nx;col++){
        ctx.moveTo(x+col*step,y-bleedY*step);ctx.lineTo(x+col*step,y+(ny-1+bleedY)*step);
      }
      for(let row=0;row<ny;row++){
        ctx.moveTo(x-bleedX*step,y+row*step);ctx.lineTo(x+(nx-1+bleedX)*step,y+row*step);
      }
      ctx.stroke();
      if(board.paperFaces){
        ctx.font=mini?'11px sans-serif':'bold 14px sans-serif';
        ctx.fillStyle='#4e3929';ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillText(p.name,x+(nx-1)*step/2,y-step*.55-(mini?8:29));
      }
      if(!mini){
        ctx.font='12px Consolas, monospace';ctx.fillStyle='#534438';ctx.textAlign='center';ctx.textBaseline='middle';
        if(faceted)ctx.fillText(p.name+(sphere?'区':'面'),x+(nx-1)*step/2,y-step*.55-9);
        else{
          const [col,row]=board.points[hover]??[];
          const fontSize=Math.max(9,Math.min(12,Math.floor(step*(vertical?.9:.77))));
          ctx.font=fontSize+'px Consolas, monospace';
          for(let i=0;i<nx;i++){
            ctx.fillStyle=i===(vertical?row:col)?'#405f51':'#534438';
            ctx.fillText((vertical?board.rowLabel:board.columnLabel)(i),x+i*step,y-step*.52-9);
          }
          for(let i=0;i<ny;i++){
            ctx.fillStyle=i===(vertical?col:row)?'#405f51':'#534438';
            ctx.fillText((vertical?board.columnLabel:board.rowLabel)(i),x-step*.58-10,y+i*step);
          }
        }
      }
      for(let v=0;v<ny;v++)for(let u=0;u<nx;u++){
        const j=p.id(u,v),xx=x+u*step,yy=y+v*step,r=step*.45;
        const color=finished&&dead.has(j)?0:state.board[j],preview=j===hover&&!color&&!finished&&state.passes!==2;
        if(seamPartners.includes(j)&&!mini){
          ctx.beginPath();ctx.arc(xx,yy,r*1.15,0,Math.PI*2);ctx.strokeStyle='#246c68';ctx.lineWidth=2;ctx.stroke();
        }
        if(!color&&!preview){
          if(score?.territory[j]){
            ctx.fillStyle=score.territory[j]===1?'#35413b':'#fff9e9';
            ctx.fillRect(xx-step*.13,yy-step*.13,step*.26,step*.26);
          }else{
            const [col,row]=board.points[j];
            const cubeStar=(u===faceMid&&v===faceMid)||(faceMid===4&&(u===2||u===6)&&(v===2||v===6));
            const star=board.star?board.star(col,row):sphere?board.neighbors[j].length===3:faceted?cubeStar:band?col%8===0&&row===4:col%6===0&&row%5===0;
            if(star){
              ctx.beginPath();ctx.arc(xx,yy,Math.max(mini?1.18:1.6,step*(sphere?.14:.08)),0,2*Math.PI);ctx.fillStyle=sphere?'#a3482b':'#372414';ctx.fill();
            }
          }
          continue;
        }
        paintStone(ctx,mini,state,dead,hover,j,xx,yy,r,color,preview);
      }
    }
  }
  function pick(x,y){
    for(const [i,p] of panels.entries()){
      const u=Math.round((x-p.x)/p.step),v=Math.round((y-p.y)/p.step);
      if(u>=0&&v>=0&&u<p.nx&&v<p.ny){activeFace=i;return p.id(u,v);}
    }
    return -1;
  }
  function move(j,dx,dy){
    if(!faceted){
      const [u,v,face]=board.points[j];
      const next=board.pointId(u+(vertical?dy:dx),v+(vertical?dx:dy),face);
      return next<0?j:next;
    }
    const count=board.faces.length,size=board.faceSize;
    const across=board.atlasColumns-Number(vertical),down=count/across;
    for(let offset=0;offset<count;offset++){
      const face=(activeFace+offset)%count;
      for(let y=0;y<size;y++)for(let x=0;x<size;x++){
        if(board.faces[face].id(x,y)!==j)continue;
        const xx=(face%across*size+x+dx+across*size)%(across*size);
        const yy=(Math.floor(face/across)*size+y+dy+down*size)%(down*size);
        activeFace=Math.floor(yy/size)*across+Math.floor(xx/size);
        return board.faces[activeFace].id(xx%size,yy%size);
      }
    }
    return j;
  }
  return {draw,pick,move};
}
