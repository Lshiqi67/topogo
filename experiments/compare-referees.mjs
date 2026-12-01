import assert from 'node:assert/strict';
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {adjudicate,replay} from '../src/training-referee.mjs';

// Independent scoring check: resume and physically take the marked prisoners.
// A cooperative cleanup line checks the area calculation; the pass-alive
// proof in the referee, not cooperation, establishes that the stones are dead.
function cleanup(graph,history,result){
  const stack=[...history,graph.rules.advance(history,-2)],line=[-2];
  const prisoners=new Set(result.dead??[]);
  while(prisoners.size){
    const s=stack.at(-1);
    let move=-1,next,approach;
    for(const p of prisoners){
      if(s.board[p]===s.turn)continue;
      for(const q of graph.neighbors[p]){
        if(s.board[q]||result.labels.ownership[q]!==s.turn)continue;
        const trial=graph.rules.advance(stack,q);
        if(typeof trial==='string')continue;
        if(!trial.taken){approach??={move:q,next:trial};continue;}
        if(trial.board[p])continue;
        let removed=0;
        for(const stone of prisoners)if(s.board[stone]&&!trial.board[stone])removed++;
        if(removed!==trial.taken)continue;
        move=q;next=trial;break;
      }
      if(next)break;
    }
    if(!next&&approach)({move,next}=approach);
    if(!next){
      if(s.passes)return null;
      next=graph.rules.advance(stack,-1);
    }
    stack.push(next);line.push(move);
    for(const p of prisoners)if(!next.board[p])prisoners.delete(p);
  }
  while(stack.at(-1).passes<2){stack.push(graph.rules.advance(stack,-1));line.push(-1);}
  const board=stack.at(-1).board,score=graph.rules.countArea(board,[]);
  assert.deepEqual(Array.from(board,(v,i)=>v||score.territory[i]),result.labels.ownership);
  assert.equal(score.black-score.white,result.labels.marginPoints);
  return line;
}

const [root,out]=process.argv.slice(2);
if(!root)throw Error('Usage: node experiments/compare-referees.mjs training-runs/m2-round3 [report.json]');
const report={versions:[1,2],batches:[]};
for(const dir of ['batch1/records','batch2/records','batch1-arena','batch2-arena']){
  const counts={games:0,previouslyRated:0,newlyRated:0,stillDisputed:0,moveLimit:0};
  const changed=[];
  const files=(await readdir(join(root,dir))).filter(f=>/^(game|pair)-.*\.json$/.test(f)).sort();
  assert.ok(files.length,'Missing games in '+dir);
  for(const file of files){
    const rec=JSON.parse(await readFile(join(root,dir,file),'utf8'));
    const {graph,history}=replay(rec),old=adjudicate(graph,history,1),now=adjudicate(graph,history,2);
    assert.deepEqual(old.labels,rec.end.labels);
    assert.equal(old.status==='playing'?'move-limit':old.status,rec.end.status);
    counts.games++;
    if(old.labels){
      assert.deepEqual(now.labels,old.labels);counts.previouslyRated++;
    }else if(now.labels){
      assert.equal(old.status,'unsettled');counts.newlyRated++;
      changed.push({file,dead:now.dead??[],winner:now.labels.winner,marginPoints:now.labels.marginPoints,
        cleanup:cleanup(graph,history,now)});
    }else if(old.status==='playing'){
      assert.equal(now.status,'playing');counts.moveLimit++;
    }else counts.stillDisputed++;
  }
  report.batches.push({dir,...counts,changed});
}
const json=JSON.stringify(report,null,2)+'\n';
if(out)await writeFile(out,json);else process.stdout.write(json);
