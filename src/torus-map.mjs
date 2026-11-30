import {boards} from './practice-boards.mjs';

import {makeProjectiveMap} from './projective-map.mjs';

function paintStone(ctx,mini,state,dead,hover,j,xx,yy,r,color,preview){
  const black=(color||state.turn)===1;
  const fill=ctx.createRadialGradient(xx-r*.33,yy-r*.43,r*.02,xx,yy,r);
  fill.addColorStop(0,black?'#717c78':'#fffefa');fill.addColorStop(.55,black?'#303a36':'#f1f1e7');fill.addColorStop(1,black?'#141b18':'#bec4bb');
  ctx.globalAlpha=preview?.55:1;ctx.fillStyle=fill;ctx.beginPath();ctx.arc(xx,yy,r,0,2*Math.PI);ctx.fill();ctx.globalAlpha=1;
  if(state.winningPoints?.includes(j)){
    ctx.strokeStyle='#eaa539';ctx.lineWidth=mini?1:2;ctx.beginPath();ctx.arc(xx,yy,r*.70,0,2*Math.PI);ctx.stroke();
  }else if(j===state.last||dead.has(j)||j===hover){
    ctx.strokeStyle=black?'#f4d29d':'#8e603c';ctx.lineWidth=mini?1:1.6;ctx.beginPath();
    if(dead.has(j)){
      ctx.moveTo(xx-r*.45,yy-r*.45);ctx.lineTo(xx+r*.45,yy+r*.45);
      ctx.moveTo(xx+r*.45,yy-r*.45);ctx.lineTo(xx-r*.45,yy+r*.45);
    }else{ctx.arc(xx,yy,r*.33,0,2*Math.PI);}
    ctx.stroke();
  }
}

export function makeMap(canvas, mini=false, board=boards.torus){
  if(board.id==='projective')return makeProjectiveMap(canvas,mini,board,paintStone);
  const ctx=canvas.getContext('2d'),faceted=Boolean(board.faces),band=board.id==='mobius'||Boolean(board.paperFaces),sphere=board.id==='sphere';
  const faceMid=(board.faceSize-1)/2;
  let panels=[],vertical=false,activeFace=0;
  function layout(w,h){
    vertical=!mini&&h>w;
    if(faceted){
      const across=board.atlasColumns-Number(vertical),down=board.faces.length/across,pad=mini?3:14;
      const size=board.faceSize,mid=(size-1)/2;
      return board.faces.map((face,i)=>{
        const width=(w-pad*2)/across,height=(h-pad*2)/down;
        const step=Math.min((width-(mini?4:15))/size,(height-(mini?6:32))/size);
        return {id:face.id,nx:size,ny:size,step,name:face.name,
          x:pad+(i%across+.5)*width-mid*step,y:pad+(Math.floor(i/across)+.5)*height-mid*step+(mini?0:7)};
      });
    }
    const nx=vertical?board.rows:board.columns,ny=vertical?board.columns:board.rows;
    const names=board.paperFaces??[''];
    const width=vertical?w/names.length:w,height=vertical?h:h/names.length;
    const labelHeight=board.paperFaces?(mini?14:24):0;
    const step=Math.min((width-(mini?14:50))/nx,(height-labelHeight-(mini?9:66))/ny);
    return names.map((name,face)=>({nx,ny,step,name,
      x:(vertical?face*width:0)+(width-(nx-1)*step)/2,
      y:(vertical?0:face*height)+(height+labelHeight-(ny-1)*step)/2+(mini?0:5),
      id:(x,y)=>vertical?board.pointId(y,x,face):board.pointId(x,y,face)}));
  }
  function draw(state,dead,score,hover,finished){
    const {width,height}=canvas.getBoundingClientRect();
    if(!width||!height)return;
    const ratio=Math.min(globalThis.devicePixelRatio||1,2);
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
      if(!mini){
        const wood=ctx.createLinearGradient(x,y-step,x,y+ny*step);
        wood.addColorStop(0,'#efcf9d');wood.addColorStop(1,'#d9ad78');
        ctx.fillStyle=wood;ctx.fillRect(x-.48*step,y-.48*step,(nx-.04)*step,(ny-.04)*step);
      }
      const bleedX=faceted||band&&vertical?0:.45,bleedY=faceted||band&&!vertical?0:.45;
      ctx.lineWidth=mini?.65:1;ctx.strokeStyle=mini?'#839580':'#805e3c';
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
        ctx.fillStyle=mini?'#435a50':'#eff4ed';ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillText(p.name,x+(nx-1)*step/2,y-step*.55-(mini?8:29));
      }
      if(!mini){
        ctx.font='12px Consolas, monospace';ctx.fillStyle='#e0e8df';ctx.textAlign='center';ctx.textBaseline='middle';
        if(faceted)ctx.fillText(p.name+(sphere?'区':'面'),x+(nx-1)*step/2,y-step*.55-9);
        else{
          for(let i=0;i<nx;i++)ctx.fillText((vertical?board.rowLabel:board.columnLabel)(i),x+i*step,y-step*.52-9);
          for(let i=0;i<ny;i++)ctx.fillText((vertical?board.columnLabel:board.rowLabel)(i),x-step*.58-10,y+i*step);
        }
      }
      for(let v=0;v<ny;v++)for(let u=0;u<nx;u++){
        const j=p.id(u,v),xx=x+u*step,yy=y+v*step,r=step*.40;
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
              ctx.beginPath();ctx.arc(xx,yy,Math.max(.7,step*(sphere?.14:.07)),0,2*Math.PI);ctx.fillStyle=sphere?'#a45f37':'#6d5539';ctx.fill();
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
