import {createGoRules} from './rules.mjs';
import {rankGoMoves} from './go-ai.mjs';
import {searchGoMove} from './go-search.mjs';
import {chooseGomokuMove} from './gomoku-ai.mjs';

// Embed just the active game's engine. No network fetch is needed on file://.
export function createComputerWorker(game) {
  const script = game === 'gomoku' ? [
    chooseGomokuMove.toString(),
    'onmessage = ({data}) => postMessage(chooseGomokuMove(data.lines, data.state));'
  ] : [
    createGoRules.toString(), rankGoMoves.toString(), searchGoMove.toString(),
    'onmessage = ({data: {points, neighbors, history, timeMs}}) => {',
    '  const rules = createGoRules(points, neighbors);',
    '  postMessage(searchGoMove(neighbors, rules, history, {timeMs}));',
    '};'
  ];
  const url = URL.createObjectURL(new Blob([script.join('\n')], {type: 'text/javascript'}));
  try { return new Worker(url); }
  finally { URL.revokeObjectURL(url); }
}
