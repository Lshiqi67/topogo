import assert from 'node:assert/strict';
import test from 'node:test';
import {cubeBoard} from '../src/practice-boards.mjs';
import {makeModel} from '../src/torus-model.mjs';
import {makeMap} from '../src/torus-map.mjs';

const board=cubeBoard(5),dead=new Set();
function solid(width,height){
  const ctx={createImageData:(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}),putImageData(){}};
  return makeModel({getContext:()=>ctx,getBoundingClientRect:()=>({width,height})},board);
}

test('5×5 visible crossings keep the same hit before and after drawing the hover stone',()=>{
  const model=solid(450,360),state=board.rules.fresh();
  for(const pose of [{},{yaw:-1.23,tilt:.62,roll:.28,zoom:1.32}]){
    Object.assign(model.camera,pose);
    model.draw(state,dead,-1,false);
    const targets=new Map();
    for(let y=2;y<360;y+=5)for(let x=2;x<450;x+=5){
      const j=model.pick(x,y);
      if(j>=0){
        if(!targets.has(j))targets.set(j,[]);
        targets.get(j).push([x,y]);
      }
    }
    assert.ok(targets.size>=50);
    for(const [j,samples] of targets){
      const point=samples[Math.floor(samples.length/2)];
      model.draw(state,dead,j,false);
      assert.equal(model.pick(...point),j,'hover obscured '+board.coordinate(j));
    }
  }
});

test('5×5 prefers the closest visible crossing on an oblique face',()=>{
  const w=480,h=360,model=solid(w,h),yaw=.68,tilt=.42;
  Object.assign(model.camera,{yaw,tilt,roll:0});
  model.draw(board.rules.fresh(),dead,-1,false);
  // Orthographic projections of the known cube lattice, in CSS pixels.
  const cosine=Math.cos(yaw),sine=Math.sin(yaw),up=Math.sin(tilt),down=Math.cos(tilt);
  const side=4.64,scale=Math.min(w*.94/(side*(cosine+sine)+.53),h*.86/(side*(down+up*(cosine+sine))+.53));
  function project([x,y,z]){
    return [w/2+side/4*scale*(x*cosine-z*sine),h/2+side/4*scale*(up*(x*sine+z*cosine)-y*down)];
  }
  const front=board.points.map((p,id)=>({p,id})).filter(({p})=>p[2]===2);
  for(const sample of [[.48,.47,2],[-.44,.43,2],[.52,1.48,2],[-1.46,-.47,2]]){
    const [x,y]=project(sample);
    const centerX=Math.floor(x)+.5,centerY=Math.floor(y)+.5;
    const expected=front.map(({p,id})=>{
      const [cx,cy]=project(p);
      return {id,d:(centerX-cx)**2+(centerY-cy)**2};
    }).sort((a,b)=>a.d-b.d)[0].id;
    assert.equal(model.pick(x,y),expected);
  }
});

test('5×5 front stones and the silhouette corner are selectable; background stays empty',()=>{
  const w=440,h=360,model=solid(w,h),state=board.rules.fresh();
  Object.assign(model.camera,{yaw:0,tilt:0,roll:0});
  const scale=Math.min(w*.94,h*.86)/(4.64+.53);
  const corner=board.points.findIndex(p=>String(p)==='2,2,2');
  const x=w/2+2.32*scale,y=h/2-2.32*scale;
  model.draw(state,dead,-1,false);
  assert.equal(model.pick(x+4,y-4),corner);
  assert.equal(model.pick(x+18,y-18),-1);
  state.board[corner]=1;
  model.draw(state,dead,-1,false);
  assert.equal(model.pick(x,y),corner);
});

test('5×5 flat chart picks all 150 drawn crossings and their shared edge IDs in both layouts',()=>{
  for(const [width,height] of [[690,420],[360,590]]){
    const wood=[],noop=()=>{};
    const ctx={setTransform:noop,clearRect:noop,createLinearGradient:()=>({addColorStop:noop}),
      fillRect:(...rect)=>wood.push(rect),beginPath:noop,moveTo:noop,lineTo:noop,stroke:noop,
      fillText:noop,arc:noop,fill:noop};
    const flat=makeMap({getContext:()=>ctx,getBoundingClientRect:()=>({width,height})},false,board);
    flat.draw(board.rules.fresh(),dead,null,-1,false);
    assert.equal(wood.length,6);
    for(const [i,[left,top,w]] of wood.entries()){
      const step=w/(5-.04);
      for(let u=0;u<5;u++)for(let v=0;v<5;v++){
        assert.equal(flat.pick(left+(.48+u+.23)*step,top+(.48+v-.19)*step),board.faces[i].id(u,v));
      }
    }
    assert.equal(flat.pick(0,0),-1);
  }
});
