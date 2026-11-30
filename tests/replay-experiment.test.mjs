import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {boards} from '../src/practice-boards.mjs';

const record=JSON.parse(readFileSync(new URL('../experiments/results/v1.0.0-sample.json',import.meta.url),'utf8'));
test('archived comparison games replay to the recorded stops and scores',()=>{
  for(const id of ['torus','projective']){
    const b=boards[id],games=record.games.filter(game=>game.board===id);
    assert.deepEqual(games.map(g=>g.mctsSide),[1,2]);
    assert.equal(games[0].openingLength,12);
    assert.deepEqual(games[0].moves.slice(0,12),games[1].moves.slice(0,12));
    for(const game of games){
      const history=[b.rules.fresh()];
      for(const move of game.moves){
        assert.ok(Number.isInteger(move)&&move>=-1&&move<b.points.length);
        const state=b.rules.advance(history,move);
        assert.equal(typeof state,'object');
        history.push(state);
      }
      const last=history.at(-1);
      assert.equal(game.stop,last.passes===2?'two-passes':'move-cap');
      if(game.stop==='move-cap')assert.equal(history.length,4*b.points.length);
      const area=b.rules.countArea(last.board,[]);
      assert.deepEqual([area.black,area.white],[game.black,game.white]);
    }
  }
});
