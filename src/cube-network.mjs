import {cubeModel} from './cube-model-version.mjs';
import {chainLiberties} from '../training/search.mjs';

// Match the 44 input features and saved Laplacian basis of training/model.py.
// Only the policy and value heads are needed for PUCT.
export async function createCubeNetwork(asset,graph){
  if(asset.version!==cubeModel.version||asset.checkpointSha256!==cubeModel.checkpointSha256||asset.steps!==cubeModel.steps||graph.points.length!==98)
    throw Error('模型版本或棋盘不匹配');
  const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const {instance}=await WebAssembly.instantiate(decode(asset.kernel));
  const {memory,linear}=instance.exports;
  const weights=decode(asset.weights),offset=asset.offsets,n=98,h=96;
  const needed=weights.length+4*n*(44+2*h+4*h+2*h);
  if(memory.buffer.byteLength<needed)memory.grow(Math.ceil((needed-memory.buffer.byteLength)/65536));
  new Uint8Array(memory.buffer).set(weights);
  const mem=new Float32Array(memory.buffer);
  let next=weights.length/4;
  function reserve(length){
    const view=mem.subarray(next,next+length);next+=length;return view;
  }
  const x=reserve(n*44),hidden=reserve(n*h),delta=reserve(n*h),z=reserve(n*4*h),wide=reserve(n*2*h);
  const pool=new Float32Array(h);
  const neighbors=graph.neighbors.map(a=>[...a].sort((a,b)=>a-b));
  function dense(name,input,output,rows,ins,outs){
    linear(input.byteOffset,offset[name+'.weight']*4,offset[name+'.bias']*4,output.byteOffset,rows,ins,outs);
  }
  function relu(a){for(let i=0;i<a.length;i++)if(a[i]<0)a[i]=0;}
  function norm(a,width,name){
    const w=offset[name+'.weight'],b=offset[name+'.bias'];
    for(let row=0;row<a.length;row+=width){
      let sum=0,ss=0;
      for(let j=0;j<width;j++){const v=a[row+j];sum+=v;ss+=v*v;}
      const mean=sum/width,scale=1/Math.sqrt(Math.max(0,ss/width-mean*mean)+1e-5);
      for(let j=0;j<width;j++)a[row+j]=(a[row+j]-mean)*scale*mem[w+j]+mem[b+j];
    }
  }
  function meanPool(){
    pool.fill(0);
    for(let i=0;i<n;i++)for(let j=0;j<h;j++)pool[j]+=hidden[i*h+j];
    for(let j=0;j<h;j++)pool[j]/=n;
  }
  function scalar(name,values){
    const w=offset[name+'.weight'];let v=mem[offset[name+'.bias']];
    for(let j=0;j<h;j++)v+=values[j]*mem[w+j];
    return v;
  }
  return pos=>{
    x.fill(0);
    const liberties=chainLiberties(graph,pos.board);
    for(let i=0;i<n;i++){
      const k=i*44,color=pos.board[i];
      x[k+(color===pos.turn?0:color?1:2)]=1;
      if(color)x[k+3+Math.min(5,liberties[i]-1)]=1;
      x[k+15+neighbors[i].length-3]=1;
      x.set(mem.subarray(offset.pe+i*16,offset.pe+i*16+16),k+23);
      x[k+39]=.5;x[k+40]=pos.ply/n;x[k+41]=pos.turn===1?1:-1;
      x[k+42]=pos.passes;x[k+43]=Number(pos.ko===i);
    }
    pos.recent.forEach((p,j)=>{if(p>=0)x[p*44+9+j]=1;});
    for(const p of pos.legal)if(p>=0)x[p*44+14]=1;
    dense('input.0',x,delta,n,44,h);relu(delta);
    dense('input.2',delta,hidden,n,h,h);
    for(let block=0;block<8;block++){
      meanPool();
      for(let i=0;i<n;i++){
        const start=i*h*4,adj=neighbors[i];
        z.set(hidden.subarray(i*h,(i+1)*h),start);
        z.set(pool,start+3*h);
        for(let j=0;j<h;j++){
          let sum=0,max=-Infinity;
          for(const p of adj){const v=hidden[p*h+j];sum+=v;max=Math.max(max,v);}
          z[start+h+j]=sum/adj.length;z[start+2*h+j]=max;
        }
      }
      const prefix='blocks.'+block;
      norm(z,4*h,prefix+'.norm');
      dense(prefix+'.mlp.0',z,wide,n,4*h,2*h);relu(wide);
      dense(prefix+'.mlp.2',wide,delta,n,2*h,h);
      for(let i=0;i<hidden.length;i++)hidden[i]+=delta[i];
    }
    norm(hidden,h,'final_norm');meanPool();
    const logits=pos.legal.map(p=>p<0?scalar('pass_head',pool):scalar('policy_node',hidden.subarray(p*h,(p+1)*h)));
    const max=Math.max(...logits),exp=logits.map(v=>Math.exp(v-max)),sum=exp.reduce((a,b)=>a+b,0);
    const policy=Array(n+1).fill(0);
    pos.legal.forEach((p,j)=>{policy[p<0?n:p]=exp[j]/sum;});
    delta.set(pool);
    const valueHidden=wide.subarray(0,h);
    dense('value_head.0',delta,valueHidden,1,h,h);relu(valueHidden);
    return {policy,value:Math.tanh(scalar('value_head.2',valueHidden))};
  };
}
