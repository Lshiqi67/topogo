import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

// One Python process owns the weights. Leaves submitted by different games in
// the same event-loop turn share a forward pass on their common board size.
export class InferenceClient{
  constructor({python='python',koala,checkpoint,init='koala',device='auto',seed=67}){
    if(!koala)throw Error('Pass --koala with the path to the upstream Koala checkout.');
    const args=[fileURLToPath(new URL('model.py',import.meta.url)),'--koala',koala,'--init',init,
      '--device',device,'--seed',String(seed)];
    if(checkpoint)args.push('--checkpoint',checkpoint);
    this.child=spawn(python,['-u',...args],{stdio:['pipe','pipe','inherit'],windowsHide:true});
    this.pending=[];this.groups=new Map();this.seen=new Set();this.timer=null;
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
    return new Promise((resolve,reject)=>{
      const key=graph.faceSize+'-'+aux;
      if(!this.groups.has(key))this.groups.set(key,{graph,aux,items:[]});
      this.groups.get(key).items.push({position,resolve,reject});
      if(!this.timer)this.timer=setImmediate(()=>this.flush());
    });
  }
  flush(){
    this.timer=null;
    const groups=this.groups;this.groups=new Map();
    for(const {graph,aux,items} of groups.values()){
      const size=graph.faceSize;
      const request={op:'infer',size,aux,positions:items.map(i=>i.position)};
      if(!this.seen.has(size)){request.neighbors=graph.neighbors;this.seen.add(size);}
      this.stats.batches++;this.stats.positions+=items.length;
      this.stats.maxBatch=Math.max(this.stats.maxBatch,items.length);
      this.send(request).then(({outputs})=>{
        if(outputs?.length!==items.length)throw Error('Model returned the wrong batch size.');
        items.forEach((item,i)=>item.resolve(outputs[i]));
      }).catch(error=>items.forEach(item=>item.reject(error)));
    }
  }
  async close(){
    if(this.error)return this.exited;
    try{await this.send({op:'close'});}
    finally{this.child.stdin.end();}
    return this.exited;
  }
  abort(){this.child.kill();}
}
