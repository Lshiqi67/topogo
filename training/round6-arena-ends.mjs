// Compare all three frozen networks on the same R6 confirmation end positions.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {adjudicate,replay} from '../src/training-referee.mjs';
import {cubeBoard} from '../src/practice-boards.mjs';
import {evaluateEnd} from './evaluate.mjs';
import {InferenceClient} from './inference.mjs';
import {encodePosition} from './search.mjs';
import {marginBand,terminalMetrics} from './round5-diagnostics.mjs';

const run=resolve(process.argv[2]??'training-runs/m2-round6'),arena=join(run,'arena');
const dir=join(arena,'confirmation'),out=join(arena,'terminal');
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const write=(f,o)=>{
  const path=join(out,f+'.json');
  writeFileSync(path+'.partial',JSON.stringify(o,null,2)+'\n');renameSync(path+'.partial',path);
};
while(!existsSync(join(arena,'audit.json')))await delay(3000);
const audit=read(join(arena,'audit.json')),source=readFileSync(join(dir,'result.json'));
assert.equal(hash(source),audit.confirmation.resultSha256);
const list=JSON.parse(source).results,cases=[],excluded=[];
const graph=cubeBoard(5);
for(const r of list){
  const id='pair-'+r.pair+'-'+r.color,raw=readFileSync(join(dir,id+'.json')),g=JSON.parse(raw);
  const {history}=replay(g),{labels}=adjudicate(graph,history);
  assert.deepEqual(g.end.labels,labels);
  if(!labels){excluded.push({id,reason:g.end.status});continue;}
  assert.equal(labels.winner,r.winner);assert.deepEqual(g.moves.slice(-2),[-1,-1]);
  const position=encodePosition(graph,history.slice(0,-1));assert.equal(position.passes,1);
  cases.push({id,position,labels,recordSha256:hash(raw)});
}
mkdirSync(out,{recursive:true});
write('inputs',{sourceSha256:hash(source),cases,excluded});
const summary={games:list.length,rated:cases.length,excluded,referee:2,models:{}};
const koala=process.env.TOPOGO_KOALA??'../cube-room/outputs/koala-m1';
const weights={r5b:join(dirname(run),'m2-round5','candidate.pt'),control:join(run,'control.pt'),candidate:join(run,'candidate.pt')};
for(const [arm,checkpoint] of Object.entries(weights)){
  const client=new InferenceClient({koala,checkpoint,device:'cpu'});
  try{
    const model=await client.info(),rows=[];
    assert.equal(model.checkpointSha256,hash(readFileSync(checkpoint)));
    for(let i=0;i<cases.length;i+=32){
      rows.push(...await Promise.all(cases.slice(i,i+32).map(async c=>{
        let owners;
        const evaluate=async(g,p,options)=>{
          const pred=await client.evaluate(g,p,options);
          owners=pred.ownership.map(prob=>prob.indexOf(Math.max(...prob)));return pred;
        };
        const result=await evaluateEnd({...c,graph,size:5,split:'confirmation',family:'actual-end'},evaluate);
        assert.equal(result.emptyCorrect,c.labels.ownership.filter((o,j)=>!c.position.board[j]&&owners[j]===o).length);
        return {...result,predictedOwnership:owners};
      })));
    }
    const groups={all:terminalMetrics(rows),strata:{}};
    for(const band of ['le5','gt5-le25','gt25-le90','gt90'])
      groups.strata[band]=terminalMetrics(rows.filter(r=>marginBand(r.marginPoints)===band));
    summary.models[arm]={checkpointSha256:model.checkpointSha256,...groups};
    write(arm,{model,inputSha256:hash(readFileSync(join(out,'inputs.json'))),rows,groups});
  }finally{await client.close();}
}
write('summary',summary);console.log(JSON.stringify(summary));
