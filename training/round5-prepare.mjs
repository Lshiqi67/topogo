import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {copyFile, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {replay, adjudicate} from '../src/training-referee.mjs';
import {encodePosition} from './search.mjs';

const run = process.argv[2] ?? 'training-runs/m2-round5';
const path = (...parts) => join(run, ...parts);
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const save = (file, data) => writeFile(file, JSON.stringify(data, null, 2) + '\n');
const bands = ['near', 'small', 'middle', 'extreme'];
const bandOf = margin => bands[[5, 25, 90].filter(limit => Math.abs(margin) > limit).length];
const blank = () => Object.fromEntries([...bands, 'unresolved'].map(key => [key, 0]));
const policy = {empty: .76, branches: .16, late: .08, bandGameCap: 6, decisionsPerEnd: 12};
const readGraphs = async dir => {
  await mkdir(dir, {recursive: true});
  await copyFile(path('empty', 'graphs.json'), join(dir, 'graphs.json'));
};
const hashFile = async file => {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
};

const emptyAudit = await json(path('empty-audit.json'));
const branchAudit = await json(path('branches', 'audit.json'));
const late = await json(path('late-games', 'result.json'));
assert.equal(emptyAudit.games, 400);
assert.equal(branchAudit.games, 60);
assert.equal(late.results.length, 40);
assert.equal(late.visits, 96);
assert.equal(late.candidate, '5aa1e8fd9aa3f9cba6c08bb8aba95158225668b0b27826ed813f921d8933cc73');
assert.equal(late.base, '0f1247b2927e9105c0730e75df2fc1bef9ee6cd5d86c54355d04796acf1228c8');
const lateRows = Object.fromEntries(bands.map(band => [band, []]));
const lateBands = blank();
let lateDecisions = 0;
for (const entry of late.results) {
  const name = 'pair-' + entry.pair + '-' + entry.color;
  const rec = await json(path('late-games', name + '.json'));
  assert.deepEqual(rec.moves.slice(0, 4), late.starts[entry.pair - 1]);
  const {graph, history} = replay(rec);
  const end = adjudicate(graph, history, rec.refereeVersion);
  assert.deepEqual(end.labels, rec.end.labels);
  assert.deepEqual(end.dead ?? [], rec.end.dead ?? []);
  const indices = rec.moves.map((_, i) => i).filter(i => i >= 4 && rec.moves[i] !== -2);
  lateDecisions += indices.length;
  const labels = end.labels;
  if (!labels) { lateBands.unresolved++; continue; }
  const band = bandOf(labels.marginPoints);
  lateBands[band]++;
  for (const ply of indices.slice(-policy.decisionsPerEnd)) {
    const pos = encodePosition(graph, history.slice(0, ply + 1));
    const score = labels.marginPoints * (pos.turn === 1 ? 1 : -1);
    lateRows[band].push({size: 5, gameId: 'late-' + name, split: 'train', source: 'cross-generation',
      family: 'late-end', ...pos, targetType: 'terminal-only', visits: [], score,
      value: Math.sign(score), ownership: labels.ownership});
  }
}
const emptyGames = [];
for (const file of (await readdir(path('empty', 'records'))).filter(f => f.endsWith('.json')).sort()) {
  const rec = await json(path('empty', 'records', file));
  assert.equal(rec.openingPlies, 0);
  emptyGames.push({id: rec.gameId, decisions: rec.moves.filter(m => m !== -2).length,
    band: rec.end.labels ? bandOf(rec.end.labels.marginPoints) : 'unresolved'});
}
const controlSimulations = emptyAudit.samples * 48;
assert.equal(emptyGames.reduce((s, g) => s + g.decisions * 48, 0), controlSimulations);
const otherCost = branchAudit.totalSimulations + lateDecisions * late.visits;
// Match search cost using only complete games in ID order. Selection never uses the result.
let count = 0, emptyCost = 0, bestGap = Infinity;
for (let i = 0, sum = 0; i < emptyGames.length; i++) {
  sum += emptyGames[i].decisions * 48;
  const gap = Math.abs(sum + otherCost - controlSimulations);
  if (gap < bestGap) { bestGap = gap; count = i + 1; emptyCost = sum; }
}
const kept = new Set(emptyGames.slice(0, count).map(g => g.id));
const selected = 'prepared/empty/samples.jsonl';
await readGraphs(path('prepared', 'empty'));
const stream = createWriteStream(path(selected));
let written = 0;
for await (const line of createInterface({input: createReadStream(path('empty', 'samples.jsonl')), crlfDelay: Infinity})) {
  if (line && kept.has(JSON.parse(line).gameId)) {
    if (!stream.write(line + '\n')) await once(stream, 'drain');
    written++;
  }
}
stream.end(); await once(stream, 'finish');
assert.equal(written * 48, emptyCost);
const datasets = [{file: selected, fraction: policy.empty, rows: written},
  {file: 'branches/training.jsonl', fraction: policy.branches, rows: branchAudit.trainingRows}];
const totalBandWeight = bands.reduce((s, b) => s + Math.min(policy.bandGameCap, lateBands[b]), 0);
assert.ok(totalBandWeight > 0);
for (const band of bands) {
  if (!lateRows[band].length) continue;
  const directory = 'prepared/late-' + band;
  await readGraphs(path(directory));
  const file = directory + '/samples.jsonl';
  await writeFile(path(file), lateRows[band].map(r => JSON.stringify(r) + '\n').join(''));
  datasets.push({file, fraction: policy.late * Math.min(policy.bandGameCap, lateBands[band]) / totalBandWeight,
    rows: lateRows[band].length});
}
for (const d of datasets) d.sha256 = await hashFile(path(d.file));
function histogram(games) {
  const h = blank();
  for (const g of games) h[g.band]++;
  return h;
}
const plan = {policy, controlSimulations, candidateSimulations: emptyCost + otherCost,
  matchedEmptySimulations: emptyCost, branchSimulations: branchAudit.totalSimulations,
  lateDecisions, lateSimulations: lateDecisions * late.visits, controlBands: histogram(emptyGames),
  matchedEmptyBands: histogram(emptyGames.slice(0, count)), matchedEmptyIds: [...kept], lateBands, datasets};
await save(path('prepared', 'plan.json'), plan);
console.log(JSON.stringify({...plan, matchedEmptyIds: kept.size}, null, 2));
