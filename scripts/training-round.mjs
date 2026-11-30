import {readFile} from 'node:fs/promises';
import {reportRound} from '../src/training-referee.mjs';

const file=process.argv[2];
if(!file)throw Error('Usage: node scripts/training-round.mjs records.json');
const records=JSON.parse(await readFile(file,'utf8'));
console.log(JSON.stringify(reportRound(Array.isArray(records)?records:[records])));
