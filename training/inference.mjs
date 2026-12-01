import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

// One Python process owns the weights. Collect leaves from other games while
// it is running the previous batch, keeping each game's search sequential.
export class InferenceClient{
  constructor({python='python',koala,checkpoint,init='koala',device='auto',seed=67}){
    if(!koala)throw Error('Pass --koala with the path to the upstream Koala checkout.');
    const args=[fileURLToPath(new URL('model.py',import.meta.url)),'--koala',koala,'--init',init,
      '--device',device,'--seed',String(seed)];
    if(checkpoint)args.push('--checkpoint',checkpoint);
    this.child=spawn(python,['-u',...args],{stdio:['pipe','pipe','inherit'],windowsHide:true});
    this.pending=[];this.groups=new Map();this.seen=new Set();this.flushWork=null;
    this.stats={batches:0,positions:0,maxBatch:0};
    const fail=error=>{
      this.error=error;
      for(const {reject} of this.pending.splice(0))reject(error);
    };
    this.child.on('error',fail);
    this.child.stdin.on('error',fail);
    this.exited=new Promise(resolve=>this.child.once('close',code=>{
      fail(Error('Model process ended, exit code '+code));resolve(code);
    }));
    const lines=createInterface({input:this.child.stdout});
    lines.on('line',line=>{
      const request=this.pending.shift();
      if(!request)return;
      try{
        const result=JSON.parse(line);
        if(result.error)throw Error('Model: '+result.error);
        request.resolve(result);
      }catch(error){request.reject(error);}
    });
  }
  send(data){
    if(this.error)return Promise.reject(this.error);
    return new Promise((resolve,reject)=>{
      this.pending.push({resolve,reject});
      this.child.stdin.write(JSON.stringify(data)+'\n');
    });
  }
  info(){return this.send({op:'info'});}
  evaluate(graph,position,{aux=false}={}){
    if(this.error)return Promise.reject(this.error);
    if(this.closing)return Promise.reject(Error('Model is closing.'));
    return new Promise((resolve,reject)=>{
      const key=graph.faceSize+'-'+aux;
      if(!this.groups.has(key))this.groups.set(key,{graph,aux,items:[]});
      this.groups.get(key).items.push({position,resolve,reject});
      this.flushWork??=this.flush();
    });
  }
  async flush(){
    try{
      while(this.groups.size){
        await new Promise(resolve=>setImmediate(resolve));
        const groups=this.groups;this.groups=new Map();
        await Promise.all([...groups.values()].map(group=>this.inferGroup(group)));
      }
    }finally{this.flushWork=null;}
  }
  async inferGroup({graph,aux,items}){
    try{
      const size=graph.faceSize;
      const request={op:'infer',size,aux,positions:items.map(i=>i.position)};
      if(!this.seen.has(size)){request.neighbors=graph.neighbors;this.seen.add(size);}
      this.stats.batches++;this.stats.positions+=items.length;
      this.stats.maxBatch=Math.max(this.stats.maxBatch,items.length);
      const {outputs}=await this.send(request);
      if(outputs?.length!==items.length)throw Error('Model returned the wrong batch size.');
      items.forEach((item,i)=>item.resolve(outputs[i]));
    }catch(error){items.forEach(item=>item.reject(error));}
  }
  async close(){
    if(this.closing)return this.exited;
    this.closing=true;
    await this.flushWork;
    if(this.error)return this.exited;
    try{await this.send({op:'close'});}
    finally{this.child.stdin.end();}
    return this.exited;
  }
  abort(){this.child.kill();}
}
