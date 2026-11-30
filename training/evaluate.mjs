import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {cubeBoard} from '../src/practice-boards.mjs';
import {problems} from '../src/training-problems.mjs';
import {adjudicate,replay} from '../src/training-referee.mjs';
import {InferenceClient} from './inference.mjs';
import {encodePosition,pickMove,searchPosition,seeded} from './search.mjs';
import {capCases,capSeed} from './eval-caps.mjs';

// Keep all orientations of the same family in the same split. The Koala
// historical M1 result used upstream PUCT. Re-evaluate both models here with
// the same cube-native search, legal mask and simulation budget.
export function evaluationCases(){
  const cases=[];
  for(const size of [5,9]){
    const graph=cubeBoard(size);
    for(const p of problems(graph)){
      if(p.split!=='holdout'&&p.family!=='eye-three')continue;
      const {history}=replay(p.record);
      cases.push({size,id:p.id,family:p.family,split:p.split,answers:p.answers,graph,history});
    }
  }
  return cases;
}

// Decide eligibility using only M1's records and adjudicator. Every certified
// main/alternative line is tested at the position just before its final pass.
export function certifiedCases(){
  const cases=[];
  for(const size of [5,9]){
    const graph=cubeBoard(size);
    for(const p of problems(graph)){
      for(const [line,moves] of [['main',p.line],['alternative',p.alternative]]){
        if(!moves)continue;
        const {history}=replay({...p.record,moves});
        while(history.at(-1).passes<2)history.push(graph.rules.advance(history,-1));
        const {labels}=adjudicate(graph,history);
        if(!labels)continue;
        const position=encodePosition(graph,history.slice(0,-1));
        cases.push({size,id:p.id,split:p.split,family:p.family,line,graph,position,labels});
      }
    }
  }
  return cases;
}

export async function evaluateEnd(example,evaluate){
  const {size,id,line,split,family,graph,position,labels}=example;
  const prediction=await evaluate(graph,position,{aux:true});
  const marginPoints=labels.marginPoints,blackMarginEstimate=position.turn===1?prediction.score:-prediction.score;
  let correct=0,emptyCorrect=0,empty=0;
  for(const [p,owner] of labels.ownership.entries()){
    const probabilities=prediction.ownership[p];
    const hit=probabilities.indexOf(Math.max(...probabilities))===owner;
    correct+=Number(hit);
    if(!position.board[p]){empty++;emptyCorrect+=Number(hit);}
  }
  const blackWinProbability=(1+(position.turn===1?prediction.value:-prediction.value))/2;
  return {size,id,line,split,family,geometry:example.geometry,turn:position.turn,marginPoints,blackMarginEstimate,
    blackWinProbability,blackWinTarget:labels.winner===0?.5:Number(labels.winner===1),
    ownershipCorrect:correct,points:position.board.length,emptyCorrect,empty};
}

function summarizeEnds(rows){
  return [5,9].flatMap(size=>[...new Set(rows.map(x=>x.split))].map(split=>{
    const group=rows.filter(x=>x.size===size&&x.split===split);
    const sum=f=>group.reduce((total,x)=>total+f(x),0);
    return {size,split,positions:group.length,shapeFamilies:new Set(group.map(x=>x.family)).size,
      blackToMove:sum(x=>Number(x.turn===1)),blackWins:sum(x=>x.blackWinTarget),
      winHits:sum(x=>Number((x.blackWinProbability>=.5)===Boolean(x.blackWinTarget))),
      scoreMAEPoints:sum(x=>Math.abs(x.marginPoints-x.blackMarginEstimate))/group.length,
      blackWinBrier:sum(x=>(x.blackWinProbability-x.blackWinTarget)**2)/group.length,
      ownershipAccuracy:sum(x=>x.ownershipCorrect)/sum(x=>x.points),
      emptyPointAccuracy:sum(x=>x.emptyCorrect)/sum(x=>x.empty)};
  }));
}

function policyResult(policy,legal,answers,passIndex){
  const probability=m=>policy[m===-1?passIndex:m];
  const ranked=legal.slice().sort((a,b)=>probability(b)-probability(a)||a-b);
  return {move:ranked[0],correct:answers.includes(ranked[0]),
    bestAnswerRank:ranked.findIndex(m=>answers.includes(m))+1,
    answerProbability:answers.reduce((sum,m)=>sum+probability(m),0)};
}

export async function evaluateCase(example,evaluate,{visits,seed}){
  const {size,id,split,family,answers,graph,history}=example;
  const position=encodePosition(graph,history);
  const forecast=await evaluate(graph,position);
  const policy=policyResult(forecast.policy,position.legal,answers,graph.points.length);
  // Every leaf after the cached root is evaluated by the same model. The
  // local cache is used once and does not merge histories in ko positions.
  let first=true;
  const infer=p=>{
    if(first){first=false;return Promise.resolve(forecast);}
    return evaluate(graph,p);
  };
  const random=seeded(seed);
  const search=await searchPosition({graph,history,evaluate:infer,visits,random,noise:false});
  const move=pickMove(search.visits,random,0);
  const visited=search.visits.reduce((sum,[,n])=>sum+n,0);
  if(!position.legal.includes(move)||!visited)throw Error('Search returned no legal visited move: '+size+'/'+id);
  return {size,id,split,family,answers,policy,search:{move,correct:answers.includes(move),
    visits:visited,answerVisits:search.visits.reduce((sum,[m,n])=>sum+(answers.includes(m)?n:0),0)}};
}

function rates(rows){
  return {positions:rows.length,shapeFamilies:new Set(rows.map(x=>x.family)).size,
    policyHits:rows.filter(x=>x.policy.correct).length,searchHits:rows.filter(x=>x.search.correct).length,
    meanAnswerProbability:rows.reduce((sum,x)=>sum+x.policy.answerProbability,0)/rows.length};
}

export function summarize(rows){
  return [5,9].flatMap(size=>['holdout','diagnostic'].map(split=>{
    const group=rows.filter(x=>x.size===size&&x.split===split);
    return {size,split,...rates(group),families:Object.fromEntries(
      [...new Set(group.map(x=>x.family))].map(f=>[f,rates(group.filter(x=>x.family===f))]))};
  }));
}

function paired(baseline,candidate){
  const pairs=baseline.map((b,i)=>{
    const c=candidate[i];
    if(c.size!==b.size||c.id!==b.id)throw Error('Evaluation rows do not match');
    return {b,c};
  });
  return [5,9].flatMap(size=>['holdout','diagnostic'].map(split=>{
    const group=pairs.filter(({b})=>b.size===size&&b.split===split);
    const counts=metric=>({
      gained:group.filter(({b,c})=>!b[metric].correct&&c[metric].correct).length,
      lost:group.filter(({b,c})=>b[metric].correct&&!c[metric].correct).length,
      bothCorrect:group.filter(({b,c})=>b[metric].correct&&c[metric].correct).length,
      bothIncorrect:group.filter(({b,c})=>!b[metric].correct&&!c[metric].correct).length
    });
    return {size,split,policy:counts('policy'),search:counts('search')};
  }));
}

async function main(){
  const {values}=parseArgs({options:{
    koala:{type:'string'},checkpoint:{type:'string'},baseline:{type:'string'},
    init:{type:'string',default:'koala'},python:{type:'string',default:'python'},
    device:{type:'string',default:'cpu'},visits:{type:'string',default:'32'},
    seed:{type:'string',default:'67'},batch:{type:'string',default:'8'},out:{type:'string'}
  }});
  if(!values.koala||!values.checkpoint)throw Error('Usage: node training/evaluate.mjs --koala PATH --checkpoint candidate.pt [--baseline frozen.pt] [--out report.json]');
  const visits=Number(values.visits),seed=Number(values.seed),batch=Number(values.batch);
  if(!Number.isSafeInteger(visits)||visits<1||!Number.isSafeInteger(batch)||batch<1||
      !Number.isSafeInteger(seed)||seed<0||!['koala','random'].includes(values.init))throw Error('Invalid evaluation configuration');
  const examples=evaluationCases(),ends=certifiedCases(),caps=capCases();
  async function evaluateModel(checkpoint){
    const client=new InferenceClient({koala:values.koala,python:values.python,init:values.init,
      checkpoint,device:values.device,seed});
    try{
      const info=await client.info(),rows=[];
      for(let start=0;start<examples.length;start+=batch){
        const slice=examples.slice(start,start+batch);
        rows.push(...await Promise.all(slice.map((p,i)=>
          evaluateCase(p,(g,s)=>client.evaluate(g,s),{visits,seed:seed+start+i}))));
      }
      async function endReport(positions){
        const cases=[];
        for(let start=0;start<positions.length;start+=batch){
          cases.push(...await Promise.all(positions.slice(start,start+batch).map(p=>
            evaluateEnd(p,(g,s,opt)=>client.evaluate(g,s,opt)))));
        }
        return {summary:summarizeEnds(cases),cases};
      }
      const digest=checkpoint?createHash('sha256').update(await readFile(checkpoint)).digest('hex'):null;
      return {model:info,checkpointSha256:digest,summary:summarize(rows),cases:rows,
        certifiedEnds:await endReport(ends),heldOutCaps:await endReport(caps)};
    }finally{await client.close();}
  }
  const baseline=await evaluateModel(values.baseline),candidate=await evaluateModel(values.checkpoint);
  const report={format:'topogo-evaluation/1',sizes:[5,9],visits,seed,batch,capSeed,rootNoise:false,
    baseline,candidate,paired:paired(baseline.cases,candidate.cases)};
  const output=JSON.stringify(report,null,2)+'\n';
  if(values.out)await writeFile(values.out,output);
  else process.stdout.write(output);
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{console.error(e);process.exitCode=1;});
