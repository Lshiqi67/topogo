export function makeProjectiveMap(canvas,mini,board,paintStone){
  const ctx=canvas.getContext('2d'),dots=board.diskPoints,ids=board.pointIds;
  const curves=board.edges.map(([a,b])=>{
    const p=board.locations[a],q=board.locations[b];
    return [dots[a],board.disk(p.map((c,k)=>(c+q[k])/2)),dots[b]];
  });
  const spacing=dots.map(([x,y],i)=>Math.min(...board.localLinks[i].map(k=>Math.hypot(x-dots[k][0],y-dots[k][1]))));
  let cx=0,cy=0,radius=0,active=-1;
  function draw(state,dead,score,hover,finished){
    const {width,height}=canvas.getBoundingClientRect();
    if(!width||!height)return;
    const density=Math.min(globalThis.devicePixelRatio||1,2);
    const w=Math.round(width*density),h=Math.round(height*density);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    ctx.setTransform(w/width,0,0,h/height,0,0);ctx.clearRect(0,0,width,height);
    cx=width/2;cy=height/2;radius=Math.max(1,Math.min(cx,cy)-(mini?5:28));
    function circle(x,y,r){ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);}
    circle(cx,cy,radius+2);
    const wood=ctx.createLinearGradient(cx-radius,cy-radius,cx+radius,cy+radius);
    wood.addColorStop(0,mini?'#f3ebd7':'#f1d2a1');wood.addColorStop(1,mini?'#d5c6a3':'#d3a16a');
    ctx.fillStyle=wood;ctx.fill();ctx.strokeStyle='#ae834e';ctx.lineWidth=mini?1:3;ctx.stroke();
    ctx.lineWidth=mini?.55:1;ctx.strokeStyle=mini?'#8c8066':'#815e3c';ctx.beginPath();
    for(const [a,m,b] of curves){
      ctx.moveTo(cx+radius*a[0],cy+radius*a[1]);ctx.lineTo(cx+radius*m[0],cy+radius*m[1]);ctx.lineTo(cx+radius*b[0],cy+radius*b[1]);
    }
    ctx.stroke();
    const selected=hover>=0?hover:state.last,pair=board.copies[selected];
    if(pair?.length===2){
      const [a,b]=pair.map(i=>dots[i]);
      ctx.beginPath();ctx.moveTo(cx+radius*a[0],cy+radius*a[1]);ctx.lineTo(cx+radius*b[0],cy+radius*b[1]);
      ctx.setLineDash(mini?[2,2]:[4,6]);ctx.strokeStyle='#267466';ctx.lineWidth=mini?.8:1.2;ctx.stroke();ctx.setLineDash([]);
    }
    for(const [i,[x,y]] of dots.entries()){
      const j=ids[i],xx=cx+radius*x,yy=cy+radius*y,r=.42*radius*spacing[i];
      const color=finished&&dead.has(j)?0:state.board[j],preview=j===hover&&!color&&!finished&&state.passes!==2;
      if(pair?.length===2&&j===selected){
        circle(xx,yy,r+Math.max(mini?.8:2,r*.16));ctx.strokeStyle='#216c60';ctx.lineWidth=mini?1:2;ctx.stroke();
      }
      if(color||preview)paintStone(ctx,mini,state,dead,hover,j,xx,yy,r,color,preview);
      else if(score?.territory[j]){
        ctx.fillStyle=score.territory[j]===1?'#35413b':'#fff9e9';ctx.fillRect(xx-r*.30,yy-r*.30,r*.60,r*.60);
      }else if(board.neighbors[j].length===3||x===0&&y===0){
        circle(xx,yy,Math.max(.65,r*.24));ctx.fillStyle='#835a32';ctx.fill();
      }
      if(!mini&&board.copies[j].length===2){
        const number=board.coordinate(j).slice(-2);
        if((Number(number)-1)%5===0||j===selected){
          ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#e1e9df';ctx.font='12px Consolas, monospace';
          ctx.fillText(number,cx+(radius+20)*x,cy+(radius+20)*y);
        }
      }
    }
  }
  function pick(x,y){
    let nearest=-1,best=Infinity;
    for(const [i,d] of dots.entries()){
      const dist=Math.hypot(x-cx-radius*d[0],y-cy-radius*d[1]);
      if(dist<best&&dist<radius*spacing[i]*.59){best=dist;nearest=i;}
    }
    if(nearest<0)return -1;
    active=nearest;return ids[active];
  }
  function move(j,dx,dy){
    if(ids[active]!==j)active=board.copies[j][0];
    let best=.38,next=active;
    // Continue through the opposite copy if the arrow points off the disk.
    for(const i of [active,...board.copies[j].filter(k=>k!==active)]){
      for(const k of board.localLinks[i]){
        const x=dots[k][0]-dots[i][0],y=dots[k][1]-dots[i][1];
        const along=(x*dx+y*dy)/Math.hypot(x,y);
        if(along>best+.0001){best=along;next=k;}
      }
      if(best>.72)break;
    }
    active=next;return ids[active];
  }
  return {draw,pick,move};
}
