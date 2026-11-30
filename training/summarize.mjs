import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

const dir=process.argv[2];
if(!dir)throw Error('Usage: node training/summarize.mjs RUN_DIRECTORY');
const json=async file=>JSON.parse((await readFile(join(dir,file),'utf8')).replace(/^\uFEFF/,''));
const digest=async file=>createHash('sha256').update(await readFile(join(dir,file))).digest('hex');
const report={format:'topogo-m2-pilot/1',openingsSha256:await digest('openings.json'),arms:{}};
for(const arm of ['koala','random']){
  const games=await json(arm+'-games/summary.json'),audit=await json(arm+'-audit.json');
  const trained=await json(arm+'-training.json'),evaluation=await json(arm+'-evaluation.json');
  const weights=await digest(arm+'.pt');
  if(trained.sha256!==weights||weights!==evaluation.candidate.checkpointSha256||
    weights!==evaluation.candidate.model.checkpointSha256)throw Error('Training/evaluation model mismatch: '+arm);
  if(audit.samples!==games.samples||audit.games!==games.games||audit.labeledSamples!==games.certifiedSamples)
    throw Error('Self-play and audit totals differ: '+arm);
  const summary=side=>({moves:side.summary,certifiedEnds:side.certifiedEnds.summary,heldOutCaps:side.heldOutCaps.summary});
  const {checkpoint,...training}=trained;
  report.arms[arm]={selfplay:games,audit,training,evaluation:{size:evaluation.sizes,visits:evaluation.visits,
    seed:evaluation.seed,capSeed:evaluation.capSeed,before:summary(evaluation.baseline),after:summary(evaluation.candidate),paired:evaluation.paired}};
}
console.log(JSON.stringify(report,null,2));
