import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {cubeBoard} from '../src/practice-boards.mjs';
import {problems} from '../src/training-problems.mjs';
import {adjudicate,replay} from '../src/training-referee.mjs';
import {closeTerritoryCases} from './eval-close-territory.mjs';
import {evaluateCase,evaluateEnd} from './evaluate.mjs';
import {InferenceClient} from './inference.mjs';
import {closeEyes} from './round2-close-eyes.mjs';
import {encodePosition,seeded} from './search.mjs';

const run='training-runs/m2-round5',r4='training-runs/m2-round4',out=join(run,'diagnostics');
const sourceDirs={r4:join(r4,'confirmation'),r5:join(run,'arena','confirmation')};
const weights={cube42:join(r4,'batch2.pt'),control:join(run,'control.pt'),candidate:join(run,'candidate.pt')};
const baseSha='5aa1e8fd9aa3f9cba6c08bb8aba95158225668b0b27826ed813f921d8933cc73';
const seeds={rotation:531101,closeEyes:531102,closeTerritory:531103,search:531104};
const graph=cubeBoard(5),visits=96;
const digest=data=>createHash('sha256').update(data).digest('hex');
const read=async file=>JSON.parse(await readFile(file,'utf8'));
const write=(name,data)=>writeFile(join(out,name+'.json'),JSON.stringify(data,null,2)+'\n');
const fingerprint=record=>{
  const {history}=replay(record);
  const p=encodePosition(graph,history);
  return digest(JSON.stringify([p.board,p.turn,p.recent,p.ko,p.passes]));
};

function cubeRotations(){
  const ids=new Map(graph.points.map((p,i)=>[p.join(),i])),maps=[];
  for(const a of [0,1,2])for(const b of [0,1,2]){
    if(a===b)continue;
    const c=3-a-b,axes=[a,b,c],inversions=Number(a>b)+Number(a>c)+Number(b>c);
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
      if(x*y*z*(inversions%2?-1:1)!==1)continue;
      const signs=[x,y,z];
      maps.push(graph.points.map(p=>ids.get(axes.map((axis,i)=>signs[i]*p[axis]).join())));
    }
  }
  assert.equal(maps.length,24);return maps;
}

export function tacticalManifest(){
  const positions=[],seen=new Set(),random=seeded(seeds.rotation);
  const patterns=problems(graph).filter(p=>p.split==='holdout'||p.family==='eye-three');
  function add(set,family,id,record,answers,provenance){
    const inputSha256=fingerprint(record);
    assert.ok(!seen.has(inputSha256),'duplicate case '+set+'/'+id);seen.add(inputSha256);
    const {history}=replay(record),position=encodePosition(graph,history);
    assert.ok(answers.every(m=>position.legal.includes(m)));
    positions.push({set,family,id,record:{...record,split:'evaluation'},answers,turn:position.turn,
      inputSha256,searchSeed:seeds.search+positions.length,provenance});
  }
  for(const p of patterns)add('original',p.family,p.id,p.record,p.answers,{kind:'M1',id:p.id});
  function addGenerated(set,eyeSeed,territorySeed){
    for(const c of closeEyes(eyeSeed,[5])){
      const proof={kind:'competitive-straight-three',seed:eyeSeed,fromWhiteToMove:true,
        liveLine:c.liveLine,killLine:c.killLine,liveMargin:c.liveMargin,killMargin:c.killMargin};
      add(set,c.family,c.id,c.record,c.answers,proof);
    }
    for(const p of closeTerritoryCases(territorySeed).positions){
      add(set,p.family,p.id,p.record,p.answers,{kind:'competitive-territory',seed:territorySeed,geometry:p.geometry});
    }
  }
  addGenerated('original',918231,974615);
  const rotations=cubeRotations();
  for(const p of patterns){
    const order=rotations.map((map,i)=>({map,i,key:random()})).sort((a,b)=>a.key-b.key);
    let chosen=false;
    for(const {map,i} of order){
      const rotate=m=>m<0?m:map[m];
      const r={...p.record,setup:p.record.setup.map(([m,c])=>[rotate(m),c]),moves:p.record.moves.map(rotate)};
      if(seen.has(fingerprint(r)))continue;
      add('variant',p.family,p.id,r,p.answers.map(rotate),{kind:'proper-cube-rotation',original:p.id,rotation:i});
      chosen=true;break;
    }
    assert.ok(chosen,'Could not rotate '+p.id+' to a new position');
  }
  addGenerated('variant',seeds.closeEyes,seeds.closeTerritory);
  return {schema:'topogo-round5-diagnostics-tactics/1',size:5,seeds,visits,rootNoise:false,
    positions,counts:{original:positions.filter(p=>p.set==='original').length,variant:positions.filter(p=>p.set==='variant').length}};
}

async function prepareEnds(block){
  const dir=sourceDirs[block];assert.ok(dir);
  const raw=await readFile(join(dir,'result.json')),results=JSON.parse(raw).results;
  const cases=[],excluded=[];
  for(const r of results){
    const id='pair-'+r.pair+'-'+r.color;
    const recordRaw=await readFile(join(dir,id+'.json')),record=JSON.parse(recordRaw);
    assert.equal(record.refereeVersion,2);
    const {history}=replay(record),verdict=adjudicate(graph,history);
    assert.deepEqual(verdict.labels,record.end.labels);assert.equal(verdict.labels?.winner??null,r.winner);
    if(r.winner===null){excluded.push({id,status:r.status,recordSha256:digest(recordRaw)});continue;}
    assert.deepEqual(record.moves.slice(-2),[-1,-1]);assert.equal(r.blackMargin,verdict.labels.marginPoints);
    const position=encodePosition(graph,history.slice(0,-1));assert.equal(position.passes,1);
    cases.push({id,recordSha256:digest(recordRaw),position,labels:verdict.labels});
  }
  await write('positions-'+block,{schema:'topogo-round5-diagnostics-ends/1',block,
    sourceResultSha256:digest(raw),total:results.length,excluded,cases});
}

const strata=['le5','gt5-le25','gt25-le90','gt90'];
export function marginBand(margin){
  const n=Math.abs(margin);
  return n<=5?strata[0]:n<=25?strata[1]:n<=90?strata[2]:strata[3];
}
export function terminalMetrics(rows){
  const count=rows.length,sum=f=>rows.reduce((a,r)=>a+f(r),0);
  const empty=sum(r=>r.empty),emptyCorrect=sum(r=>r.emptyCorrect);
  const wins=sum(r=>Number((r.blackWinProbability>=.5)===Boolean(r.blackWinTarget)));
  return {count,scoreMAE:count?sum(r=>Math.abs(r.marginPoints-r.blackMarginEstimate))/count:null,
    scoreBiasBlack:count?sum(r=>r.blackMarginEstimate-r.marginPoints)/count:null,
    winnerHits:wins,winnerAccuracy:count?wins/count:null,emptyCorrect,empty,emptyAccuracy:empty?emptyCorrect/empty:null};
}
function terminalGroups(rows){
  return {all:terminalMetrics(rows),strata:Object.fromEntries(strata.map(s=>[s,terminalMetrics(rows.filter(r=>marginBand(r.marginPoints)===s))]))};
}
function tacticalGroups(rows){
  const hits=a=>({count:a.length,priorHits:a.filter(p=>p.policy.correct).length,searchHits:a.filter(p=>p.search.correct).length});
  return Object.fromEntries(['original','variant'].map(set=>{
    const group=rows.filter(p=>p.set===set);
    const families=[...new Set(group.map(p=>p.family))];
    return [set,{all:hits(group),families:Object.fromEntries(families.map(f=>{
      const subset=group.filter(p=>p.family===f);
      return [f,{...hits(subset),black:hits(subset.filter(p=>p.turn===1)),white:hits(subset.filter(p=>p.turn===2))}];
    }))}];
  }));
}

function diagnosticReport(report,blocks){
  const arms=Object.keys(weights),models=report.models;
  const name={cube42:'cube 4.2',control:'空盘对照',candidate:'混合训练'};
  const suites={original:'历史题',variant:'固定种子变形题'};
  const shape={'eye-three':'直三（全局胜负已定）','shared-liberties':'共气对杀','seam-connection':'跨棱接应',
    'territory-gate':'围空取舍','close-straight-three':'直三（局部死活改变全局胜负）',
    seal:'封口',enter:'侵入','last-dame':'末单官'};
  const bins={all:'全部',le5:'≤5','gt5-le25':'(5, 25]','gt25-le90':'(25, 90]',gt90:'>90'};
  const lines=['# 第五轮战术与终盘诊断','',
    '三只模型在相同的 5×5 六面棋盘局面上接受评测。完整起始棋盘、正确着点、搜索种子、逐题结果和终盘归属预测均在本目录。','',
    '## 战术选择','',
    '每题运行 96 次 PUCT 模拟，关闭根噪声，按最高访问数选着。同题、同种子比较三个模型。表中每格依次给出策略首选和搜索首选的命中数。','',
    '每套 67 题。变形集中 17 题用立方体正旋转改变原题方向，另 50 题重新生成远处布局并复核参考变化。两套题共用题型，逐盘输入去重。表内同一几何形状的黑白先手和一题的不同方向相互关联。',''];
  for(const [set,title] of Object.entries(suites)){
    lines.push('### '+title,'','| 题型 | 题数 | '+arms.map(a=>name[a]).join(' | ')+' |','|---|---:|---:|---:|---:|');
    const groups=arms.map(a=>models[a].tactics[set]);
    for(const f of ['all',...Object.keys(shape)]){
      const cells=groups.map(g=>f==='all'?g.all:g.families[f]);
      lines.push('| '+(shape[f]??'全部')+' | '+cells[0].count+' | '+cells.map(c=>c.priorHits+' / '+c.searchHits).join(' | ')+' |');
    }
    lines.push('');
  }
  lines.push('## 已裁定的实盘终局','',
    '从完整棋谱重放至最后一次停手前，直接读取三个网络输出。胜负头预测赢家，分差头估计黑方含贴目的面积差，归属头预测当时所有空点的归属。终盘按实际分差绝对值分档。空点命中率按点汇总，胜负命中按局计数。','',
    '未裁定棋局计入排除数。每行的三个模型使用完全相同的对局、空点及裁判标签。','');
  for(const [block,title] of [['r4','第四轮确认赛'],['r5','第五轮确认赛']]){
    const source=blocks[block];
    lines.push('### '+title,'',source.total+' 局中有 '+source.cases.length+' 局获裁定，排除 '+source.excluded.length+' 局。','',
      '| 分差（点） | 局数 | 模型 | 分差绝对误差均值（点） | 胜负命中 | 空点归属命中 |','|---|---:|---|---:|---:|---:|');
    for(const key of ['all',...strata])for(const arm of arms){
      const g=models[arm][block],v=key==='all'?g.all:g.strata[key];
      lines.push('| '+bins[key]+' | '+v.count+' | '+name[arm]+' | '+(v.scoreMAE?.toFixed(2)??'—')+
        ' | '+v.winnerHits+'/'+v.count+' | '+v.emptyCorrect+'/'+v.empty+' |');
    }
    lines.push('');
  }
  lines.push('每一局是终盘指标的一个观察值。第五轮同开局的换色对局共享前四手。胜负由终局裁判给定，分差误差与空点归属准确率分别反映对局面差距和地域的判断。','',
    '从仓库根目录运行 `node training/round5-diagnostics.mjs summarize` 可校验逐例记录并重建本表。完整比较及各档分差偏差保存在 `summary.json`。','');
  return lines.join('\n');
}

async function predictions(mode,arm,block){
  assert.ok(weights[arm]);assert.ok(mode==='tactics'||sourceDirs[block]);
  const name=mode==='tactics'?'tactics':'positions-'+block;
  const bytes=await readFile(join(out,name+'.json')),data=JSON.parse(bytes),rows=[];
  const client=new InferenceClient({koala:process.env.TOPOGO_KOALA??'../cube-room/outputs/koala-m1',
    device:process.env.TOPOGO_DIAGNOSTIC_DEVICE??'cpu',checkpoint:weights[arm]});
  try{
    const model=await client.info(),expected=digest(await readFile(weights[arm]));
    assert.equal(model.checkpointSha256,expected);if(arm==='cube42')assert.equal(expected,baseSha);
    const cases=mode==='tactics'?data.positions:data.cases;
    for(let i=0;i<cases.length;i+=32){
      const group=await Promise.all(cases.slice(i,i+32).map(async c=>{
        if(mode==='tactics'){
          const example={...c,split:'evaluation',size:5,graph,history:replay(c.record).history};
          const r=await evaluateCase(example,(g,p)=>client.evaluate(g,p),{visits,seed:c.searchSeed});
          return {...r,set:c.set,turn:c.turn,inputSha256:c.inputSha256};
        }
        let ownership;
        const infer=async(g,p,o)=>{
          const pred=await client.evaluate(g,p,o);
          ownership=pred.ownership.map(prob=>prob.indexOf(Math.max(...prob)));return pred;
        };
        const example={...c,split:'confirmation',family:'actual-end',size:5,graph};
        return {...await evaluateEnd(example,infer),predictedOwnership:ownership};
      }));
      rows.push(...group);
    }
    const summary=mode==='tactics'?tacticalGroups(rows):terminalGroups(rows);
    await write(arm+'-'+(mode==='tactics'?mode:block),{arm,mode,block:mode==='tactics'?null:block,
      model,inputSha256:digest(bytes),inference:client.stats,summary,rows});
    console.log(arm,mode,block??'',rows.length,'positions');
  }finally{await client.close();}
}

async function summarize(){
  const report={schema:'topogo-round5-diagnostics/1',marginBins:strata,models:{}};
  let baseline;
  for(const arm of Object.keys(weights)){
    const [t,r4ends,r5ends]=await Promise.all(['tactics','r4','r5'].map(n=>read(join(out,arm+'-'+n+'.json'))));
    report.models[arm]={sha256:t.model.checkpointSha256,tactics:tacticalGroups(t.rows),r4:r4ends.summary,r5:r5ends.summary,
      allEnds:terminalGroups([...r4ends.rows,...r5ends.rows])};
    for(const [name,data] of [['tactics',t],['positions-r4',r4ends],['positions-r5',r5ends]]){
      const bytes=await readFile(join(out,name+'.json')),manifest=JSON.parse(bytes);
      assert.equal(data.inputSha256,digest(bytes));
      assert.equal(data.model.checkpointSha256,t.model.checkpointSha256);
      const cases=manifest.positions??manifest.cases;
      assert.equal(cases.length,data.rows.length);
      for(const [i,c] of cases.entries()){
        const r=data.rows[i];assert.equal(r.id,c.id);
        if(name==='tactics'){
          assert.equal(r.inputSha256,c.inputSha256);assert.equal(r.set,c.set);
          assert.equal(r.turn,c.turn);assert.equal(r.family,c.family);assert.deepEqual(r.answers,c.answers);
          assert.equal(r.search.visits,visits);
          const legal=encodePosition(graph,replay(c.record).history).legal;
          for(const choice of [r.search,r.policy]){assert.ok(legal.includes(choice.move));assert.equal(choice.correct,c.answers.includes(choice.move));}
        }else{
          const {position,labels}=c;
          assert.equal(r.marginPoints,labels.marginPoints);
          assert.equal(r.blackWinTarget,Number(labels.winner===1));assert.ok([1,2].includes(labels.winner));
          assert.equal(r.predictedOwnership.length,position.board.length);
          assert.ok(r.predictedOwnership.every(v=>[0,1,2].includes(v)));
          const empty=position.board.map((color,p)=>color===0?p:-1).filter(p=>p>=0);
          assert.equal(r.empty,empty.length);
          assert.equal(r.emptyCorrect,empty.filter(p=>r.predictedOwnership[p]===labels.ownership[p]).length);
          assert.equal(r.ownershipCorrect,r.predictedOwnership.filter((v,p)=>v===labels.ownership[p]).length);
        }
      }
      if(name!=='tactics')assert.deepEqual(data.summary,terminalGroups(data.rows));
    }
    if(arm==='cube42')baseline=t.rows;
    else{
      report.models[arm].pairedTactics=Object.fromEntries(['original','variant'].map(set=>{
        const entries=t.rows.filter(r=>r.set===set),old=baseline.filter(r=>r.set===set);
        const categories={bothHit:0,bothMiss:0,gained:0,lost:0};
        for(const [i,c] of entries.entries()){
          assert.equal(c.inputSha256,old[i].inputSha256);
          const b=old[i].search.correct;
          categories[c.search.correct?b?'bothHit':'gained':b?'lost':'bothMiss']++;
        }
        return [set,categories];
      }));
    }
  }
  await write('summary',report);
  const blocks={r4:await read(join(out,'positions-r4.json')),r5:await read(join(out,'positions-r5.json'))};
  await writeFile(join(out,'README.md'),diagnosticReport(report,blocks));
}

async function main(){
  const [op,arm,block]=process.argv.slice(2);
  await mkdir(out,{recursive:true});
  if(op==='prepare')await write('tactics',tacticalManifest());
  else if(op==='prepare-ends')await prepareEnds(arm);
  else if(op==='summarize')await summarize();
  else if(['tactics','ends'].includes(op))await predictions(op,arm,block);
  else throw Error('Usage: node training/round5-diagnostics.mjs prepare | prepare-ends r4|r5 | tactics ARM | ends ARM r4|r5 | summarize');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e);process.exitCode=1;});
