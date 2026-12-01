import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {replay} from '../src/training-referee.mjs';
import {encodePosition,searchPosition,seeded,pickMove} from './search.mjs';
import {tacticalFamilies} from './round5-branches.mjs';
import {InferenceClient} from './inference.mjs';

const run='training-runs/m2-round6', output=join(run,'midgame');
const parent='training-runs/m2-round5/candidate.pt';
const families=['seam-connection','shared-liberties','territory-gate','random'];
const json=async file=>JSON.parse(await readFile(file,'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const save=(name,data)=>writeFile(join(output,name+'.json'),JSON.stringify(data,null,2)+'\n');

async function freeze(){
  const rand=seeded(166711),reservoirs=[];
  for(let pair=1;pair<=60;pair++){
    const color=pair%2+1;
    const filename='pair-'+pair+'-'+color+'.json';
    const bytes=await readFile(join('training-runs/m2-round5/arena/confirmation',filename));
    const rec=JSON.parse(bytes),{graph,history}=replay(rec),best={};
    for(let ply=30;ply<Math.min(106,rec.moves.length);ply++){
      if(history[ply].passes!==0)continue;
      const pos=encodePosition(graph,history.slice(0,ply+1)), seen=new Set(['random']),chains=[];
      for(const point of pos.legal)if(point>=0){
        for(const type of Object.keys(tacticalFamilies(graph,pos,point,chains)))seen.add(type);
      }
      for(const family of seen){
        const key=rand();
        if(!best[family]||key<best[family].key)best[family]={key,ply};
      }
    }
    reservoirs.push({pair,filename,sha256:sha(bytes),rec,best,rank:rand()});
  }
  const used=new Set(),cases=[];
  for(let slot=0;slot<12;slot++)for(const family of families){
    const pool=reservoirs.filter(r=>r.best[family]&&!used.has(r.pair)).sort((a,b)=>a.rank-b.rank);
    assert.ok(pool.length,'not enough distinct opening pairs');
    const item=pool[0],ply=item.best[family].ply;
    used.add(item.pair);
    const {moves,...rest}=item.rec;
    const record={format:rest.format,refereeVersion:rest.refereeVersion,size:5,setup:[],turn:1,moves:moves.slice(0,ply)};
    cases.push({id:cases.length+1,family,source:item.filename,sourceSha256:item.sha256,ply,record});
  }
  await save('positions',{seed:166711,cases});
}
async function predict(name){
  const path=name==='teacher'||name==='parent'?parent:join(run,name+'.pt');
  const budget=name==='teacher'?768:96;
  const client=new InferenceClient({koala:process.env.TOPOGO_KOALA??'../cube-room/outputs/koala-m1',checkpoint:path,device:'cpu'});
  try{
    const bytes=await readFile(join(output,'positions.json'));
    const rows=await Promise.all(JSON.parse(bytes).cases.map(async c=>{
      const random=seeded(166800+c.id),{graph,history}=replay(c.record);
      const result=await searchPosition({graph,history,random,visits:budget,noise:false,evaluate:p=>client.evaluate(graph,p)});
      return {id:c.id,family:c.family,move:pickMove(result.visits,random,0),visits:result.visits};
    }));
    await save(name,{modelSha256:sha(await readFile(path)),positionsSha256:sha(bytes),budget,rows});
  }finally{await client.close();}
}
async function compare(){
  const teacher=await json(join(output,'teacher.json')),summary={};
  for(const name of ['parent','control','candidate']){
    const pred=await json(join(output,name+'.json'));assert.equal(teacher.positionsSha256,pred.positionsSha256);
    summary[name]={};
    for(const category of ['all',...families]){
      let n=0,hits=0,relativeMass=0;
      for(const [i,r] of pred.rows.entries()){
        if(category!=='all'&&category!==r.family)continue;
        const target=teacher.rows[i];assert.equal(r.id,target.id);
        const visits=new Map(target.visits),peak=Math.max(...visits.values());
        n++;hits+=Number(visits.get(r.move)===peak);relativeMass+=visits.get(r.move)/peak;
      }
      summary[name][category]={n,topHits:hits,meanVisitsRelativeToPeak:relativeMass/n};
    }
  }
  await save('summary',summary);
}
await mkdir(output,{recursive:true});
const cmd=process.argv[2];
if(cmd==='freeze')await freeze();
else if(cmd==='summarize')await compare();
else if(['teacher','parent','control','candidate'].includes(cmd))await predict(cmd);
else throw Error('Expected freeze, teacher, parent, control, candidate or summarize');
