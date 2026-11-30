import { points, faces } from './rules.mjs';
export function createBoard(stage,getView,play){
  const canvas=stage.querySelector('canvas'), ctx=canvas.getContext('2d');
  let yaw=.64, tilt=.42, visible=[], projected=[], hover=-1, gesture=null;
  const wood=document.createElement('canvas');wood.width=wood.height=400;
  const w=wood.getContext('2d'), base=w.createLinearGradient(0,0,400,330);
  base.addColorStop(0,'#ebce95');base.addColorStop(.55,'#e2b97b');base.addColorStop(1,'#dab078');
  w.fillStyle=base;w.fillRect(0,0,400,400);
  for(let i=0;i<132;i++){
    const y=i*3.2+2*Math.sin(i*7);
    w.beginPath();w.moveTo(0,y);
    w.bezierCurveTo(110,y+12*Math.sin(i*.09),270,y-9*Math.cos(i*.035),400,y+5*Math.sin(i*.05));
    w.strokeStyle=i%3?'rgba(114,69,26,.047)':'rgba(255,239,190,.20)';
    w.lineWidth=.5+(i%4)*.33;w.stroke();
  }
  for(let i=0;i<=8;i++){
    w.beginPath();w.moveTo(i*50,0);w.lineTo(i*50,400);w.moveTo(0,i*50);w.lineTo(400,i*50);
    w.strokeStyle='#6f5535';w.lineWidth=1.3;w.stroke();
  }
  for(const [u,v] of [[2,2],[2,6],[4,4],[6,2],[6,6]]){
    w.fillStyle='#594630';w.beginPath();w.arc(u*50,v*50,3.1,0,2*Math.PI);w.fill();
  }
  let scale, cx, cy;
  function project(p){
    const [x,y,z]=p, depth=Math.sin(yaw)*x+Math.cos(yaw)*z;
    return {x:cx+scale*(Math.cos(yaw)*x-Math.sin(yaw)*z),y:cy+scale*(Math.sin(tilt)*depth-Math.cos(tilt)*y),z:Math.cos(tilt)*depth+Math.sin(tilt)*y};
  }
  function draw(){
    const width=stage.clientWidth,height=stage.clientHeight;
    if(!width||!height) return;
    const dpr=Math.min(2.5,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    }
    ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);ctx.clearRect(0,0,width,height);
    scale=Math.min((width-20)/14,(height-26)/14);cx=width*.5;cy=height*.495;
    const camera=[Math.cos(tilt)*Math.sin(yaw),Math.sin(tilt),Math.cos(tilt)*Math.cos(yaw)];
    projected=points.map(project);
    const shadowY=Math.max(...projected.map(p=>p.y))+3;
    ctx.save();ctx.translate(cx,shadowY);ctx.scale(1,.1);
    const shade=ctx.createRadialGradient(0,0,0,0,0,scale*4.7);
    shade.addColorStop(0,'rgba(59,44,24,.18)');shade.addColorStop(1,'rgba(59,44,24,0)');
    ctx.fillStyle=shade;ctx.fillRect(-scale*5,-scale*5,scale*10,scale*10);ctx.restore();
    const ids=new Set();
    for(const f of faces){
      if(camera[f.axis]*f.side<=.001) continue;
      const a=project(f.coord(-4,-4)),b=project(f.coord(4,-4)),c=project(f.coord(-4,4));
      ctx.save();ctx.transform((b.x-a.x)/400,(b.y-a.y)/400,(c.x-a.x)/400,(c.y-a.y)/400,a.x,a.y);
      ctx.drawImage(wood,0,0);
      ctx.fillStyle='rgba(88,54,20,'+([.22,.01,.065][f.axis]+(f.side<0?.07:0))+')';ctx.fillRect(0,0,400,400);
      ctx.strokeStyle='#735b39';ctx.lineWidth=1.3;ctx.strokeRect(0,0,400,400);ctx.restore();
      f.ids.forEach(j=>ids.add(j));
    }
    visible=[...ids].sort((a,b)=>projected[a].z-projected[b].z);
    const { state:s, review, score, interactive }=getView();
    const final=review.confirmed===3;
    for(const j of visible){
      const p=projected[j], dead=s.passes===2 && review.dead.has(j);
      const color=dead && final?0:s.board[j], ghost=interactive && j===hover&&!color&&s.passes<2;
      if(interactive && j===hover && !final && (s.passes<2 || color)){
        ctx.beginPath();ctx.arc(p.x,p.y,scale*.43,0,2*Math.PI);ctx.strokeStyle='#116b58';ctx.lineWidth=2.25;ctx.stroke();
      }
      if(score && !color && score.territory[j]){
        const size=scale*.29;
        ctx.fillStyle=score.territory[j]===1?'#222a24':'#fffaf0';ctx.strokeStyle='#7a6546';ctx.lineWidth=.8;
        ctx.fillRect(p.x-size/2,p.y-size/2,size,size);ctx.strokeRect(p.x-size/2,p.y-size/2,size,size);
      }
      if(!color&&!ghost) continue;
      const r=scale*.394, black=(color||s.turn)===1;
      const fill=ctx.createRadialGradient(p.x-r*.36,p.y-r*.47,r*.04,p.x,p.y,r);
      fill.addColorStop(0,black?'#747b75':'#fffcf4');fill.addColorStop(.54,black?'#2c322f':'#eeeae0');fill.addColorStop(1,black?'#101613':'#c4beae');
      ctx.save();ctx.globalAlpha=ghost?.46:1;
      ctx.shadowColor='#422b1a70';ctx.shadowBlur=r*.24;ctx.shadowOffsetY=r*.19;
      ctx.fillStyle=fill;ctx.beginPath();ctx.arc(p.x,p.y,r,0,2*Math.PI);ctx.fill();ctx.restore();
      if(dead){
        const d=r*.48;
        ctx.strokeStyle=black?'#ffdfad':'#813728';ctx.lineWidth=2;
        ctx.beginPath();ctx.moveTo(p.x-d,p.y-d);ctx.lineTo(p.x+d,p.y+d);
        ctx.moveTo(p.x+d,p.y-d);ctx.lineTo(p.x-d,p.y+d);ctx.stroke();
      }
      if(j===s.last){ctx.beginPath();ctx.arc(p.x,p.y,r*.32,0,2*Math.PI);ctx.strokeStyle=black?'#cbd3c9':'#626c61';ctx.lineWidth=1.2;ctx.stroke();}
    }
  }
  function pick(e){
    const r=canvas.getBoundingClientRect(), x=e.clientX-r.left,y=e.clientY-r.top;
    let best=-1,dist=scale*.50;
    for(let k=visible.length-1;k>=0;k--){
      const j=visible[k],p=projected[j],d=Math.hypot(x-p.x,y-p.y);
      if(d<dist){best=j;dist=d;}
    }
    return best;
  }
  function rotate(dx,dy){yaw-=dx;tilt=Math.min(1.55,Math.max(-1.55,tilt+dy));hover=-1;draw();}
  stage.onpointerdown=e=>{
    if(gesture || e.button!==0)return;
    stage.setPointerCapture(e.pointerId);gesture={id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,drag:false};
  };
  stage.onpointermove=e=>{
    if(!gesture){hover=pick(e);draw();return;}
    if(gesture.id!==e.pointerId)return;
    if(Math.hypot(e.clientX-gesture.startX,e.clientY-gesture.startY)>5)gesture.drag=true;
    if(gesture.drag)rotate((e.clientX-gesture.x)*.009,(e.clientY-gesture.y)*.009);
    gesture.x=e.clientX;gesture.y=e.clientY;
  };
  stage.onpointerup=e=>{
    if(gesture?.id!==e.pointerId)return;
    const dragged=gesture.drag;gesture=null;
    if(dragged)return;
    const j=pick(e);if(j>=0)play(j);
  };
  stage.onlostpointercapture=stage.onpointercancel=()=>{gesture=null;};
  stage.onpointerleave=()=>{if(!gesture){hover=-1;draw();}};
  stage.onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();if(hover>=0)play(hover);return;}
    const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(!dir)return;e.preventDefault();
    if(e.shiftKey){rotate(dir[0]*.18,dir[1]*.18);return;}
    if(hover<0){hover=visible.reduce((a,b)=>Math.hypot(projected[a].x-cx,projected[a].y-cy)<Math.hypot(projected[b].x-cx,projected[b].y-cy)?a:b);draw();return;}
    const p=projected[hover];let best=Infinity, next=hover;
    for(const j of visible){
      const dx=projected[j].x-p.x,dy=projected[j].y-p.y;
      const along=dx*dir[0]+dy*dir[1], across=Math.abs(dx*dir[1]-dy*dir[0]);
      if(along>1 && across<=along && along+across*2<best){best=along+across*2;next=j;}
    }
    hover=next;draw();
  };

  new ResizeObserver(draw).observe(stage);
  return {draw,locate(j){
    if(j<0 || !points[j])return;
    const [x,y,z]=points[j];
    yaw=Math.atan2(x,z);
    tilt=Math.max(-1.55,Math.min(1.55,Math.atan2(y,Math.hypot(x,z))));
    hover=-1;draw();
  }};
}
