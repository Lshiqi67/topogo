import {rankGoMoves} from './go-ai.mjs';

// PUCT (Monte Carlo tree search with move priors). All values stored on nodes
// use Black's perspective. Selection reverses exploitation at White nodes.
export function searchGoMove(neighbors, rules, history, options = {}) {
  const {timeMs = 1500, simulations = Math.min(6000, timeMs * 2), random = Math.random, stats} = options;
  const deadline = performance.now() + timeMs;
  const initial = history.at(-1), size = neighbors.length;
  if (initial.passes >= 2) return -1;
  const stack = history.slice(-24);
  const queue = new Int32Array(size), seen = new Uint8Array(size);
  const libertySeen = new Int32Array(size);
  const fields = [null, new Uint8Array(size), new Uint8Array(size)];
  const strength = new Float32Array(size), layerA = new Float32Array(size), layerB = new Float32Array(size);
  const influence = [1, 0.86, 0.63, 0.39, 0.20, 0.08, 0.03, 0];
  // Estimate unsettled positions by chain safety and both sides' reach.
  // A lone stone influences a neighborhood, even on an edgeless surface.
  function estimate(state) {
    const board = state.board;
    seen.fill(0); libertySeen.fill(-1); strength.fill(0);
    let value = -7.5;
    for (let j = 0; j < size; j++) {
      const color = board[j];
      if (!color || seen[j]) continue;
      queue[0] = j; seen[j] = 1;
      let count = 1, libs = 0;
      for (let i = 0; i < count; i++) {
        for (const n of neighbors[queue[i]]) {
          if (!board[n] && libertySeen[n] !== j) { libertySeen[n] = j; libs++; }
          if (board[n] === color && !seen[n]) { seen[n] = 1; queue[count++] = n; }
        }
      }
      // Count healthy stones, and discount a chain that can be removed in sente.
      let worth = count;
      if (libs === 1) worth -= (state.turn === color ? 0.63 : 1.6) * count + 1;
      else if (libs === 2) worth -= 0.32 * count + 0.6;
      else if (libs === 3) worth -= 0.10 * count;
      value += color === 1 ? worth : -worth;
      const safety = libs === 1 ? 0.20 : libs === 2 ? 0.55 : libs === 3 ? 0.85 : 1;
      for (let i = 0; i < count; i++) strength[queue[i]] = color === 1 ? safety : -safety;
    }
    for (const side of [1, 2]) {
      const field = fields[side];
      field.fill(7);
      let count = 0;
      for (let j = 0; j < size; j++) if (board[j] === side) { field[j] = 0; queue[count++] = j; }
      for (let i = 0; i < count; i++) {
        const j = queue[i], distance = field[j] + 1;
        for (const n of neighbors[j]) {
          if (!board[n] && distance < field[n]) { field[n] = distance; queue[count++] = n; }
        }
      }
    }
    // Diffuse influence from living stones. Several supporting directions
    // exert more control than the same distance to a single isolated stone.
    let field = layerA, next = layerB;
    field.set(strength);
    for (let step = 0; step < 4; step++) {
      for (let j = 0; j < size; j++) {
        if (board[j]) { next[j] = strength[j]; continue; }
        let sum = 0;
        for (const n of neighbors[j]) sum += field[n];
        next[j] = 0.94 * sum / neighbors[j].length;
      }
      [field,next] = [next,field];
    }
    for (let start = 0; start < size; start++) {
      if (seen[start]) continue;
      queue[0] = start; seen[start] = 1;
      let count = 1, border = 0, stability = 1, radius = 0, projected = 0;
      for (let i = 0; i < count; i++) {
        const j = queue[i], black = fields[1][j], white = fields[2][j];
        radius = Math.max(radius, Math.min(black, white));
        projected += 0.67 * field[j] + 0.33 * (influence[black] - influence[white]);
        for (const n of neighbors[j]) {
          if (board[n]) { border |= board[n]; stability = Math.min(stability, Math.abs(strength[n])); }
          else if (!seen[n]) { seen[n] = 1; queue[count++] = n; }
        }
      }
      // Count compact enclosed space by area. Open frameworks and large
      // invadable regions retain only the probabilistic influence estimate.
      if ((border === 1 || border === 2) && count <= size / 4 && radius <= 4) {
        const confidence = stability / Math.max(1, radius - 1);
        value += confidence * count * (border === 1 ? 1 : -1) + (1 - confidence) * projected;
      } else value += projected;
    }
    return value;
  }
  function areaMargin(state) {
    const area = rules.countArea(state.board, []);
    return area.black - area.white;
  }
  // All simulated moves go through the same replay rules as a click, with
  // the actual preceding boards available for ko and cycle checks.
  function candidates(width) {
    const s = stack.at(-1);
    const acceptPass = s.passes === 1 && (s.turn === 1 ? 1 : -1) * areaMargin(s) >= 0;
    const choices = acceptPass ? [] : rankGoMoves(neighbors, rules, stack.slice(-24), random, deadline, width, s.passes === 1);
    if (!choices.length) choices.push({move: -1, state: rules.advance(stack, -1), score: 0});
    return choices;
  }
  const base = estimate(initial);
  function reward(state) {
    if (state.passes === 2) return Math.sign(areaMargin(state));
    const score = estimate(state);
    // Center most of the value on the starting position to distinguish good
    // continuations even in a game where one player already leads by a lot.
    return 0.85 * Math.tanh((score - base) / 10) + 0.15 * Math.tanh(score / 24);
  }
  function node(choice, prior) {
    return {move: choice.move, state: choice.state, prior, visits: 0, total: 0, children: null};
  }
  function expand(parent, width) {
    const moves = candidates(width);
    const best = moves[0].score, temperature = Math.max(3.0, best * 0.17);
    let sum = 0;
    const children = moves.slice(0, width).map(choice => {
      const prior = Math.exp((choice.score - best) / temperature);
      sum += prior;
      return node(choice, prior);
    });
    for (const child of children) child.prior /= sum;
    parent.children = children;
  }
  function select(parent) {
    const sign = parent.state.turn === 1 ? 1 : -1;
    const exploration = 1.3 * Math.sqrt(parent.visits + 1);
    const parentMean = parent.visits ? parent.total / parent.visits : 0;
    let best = null, bestScore = -Infinity;
    for (const child of parent.children) {
      const mean = child.visits ? child.total / child.visits : parentMean;
      const score = sign * mean + exploration * child.prior / (1 + child.visits);
      if (score > bestScore) { bestScore = score; best = child; }
    }
    return best;
  }
  function sampleMove(moves) {
    const best = moves[0].score, temperature = Math.max(2.2, best * 0.12);
    const weights = moves.map(c => Math.exp((c.score - best) / temperature));
    let draw = random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < moves.length; i++) {
      draw -= weights[i];
      if (draw <= 0) return moves[i];
    }
    return moves[0];
  }
  const root = node({move: -1, state: initial}, 1);
  expand(root, 14);
  const rootLength = stack.length;
  let depth = 0;
  if (root.children.length > 1) {
    for (let iteration = 0; iteration < simulations && performance.now() < deadline; iteration++) {
      let current = root;
      const path = [root];
      while (current.children) {
        current = select(current);
        path.push(current); stack.push(current.state);
        if (!current.children && current.visits && current.state.passes < 2) expand(current, 7);
      }
      depth = Math.max(depth, path.length - 1);
      const leafValue = reward(current.state);
      // Sample tactical continuations and evaluate the truncated rollout. Full
      // random endgames on 240–576 points consume the budget and add noise.
      for (let ply = 0; ply < 4 && stack.at(-1).passes < 2 && performance.now() < deadline; ply++) {
        stack.push(sampleMove(candidates(5)).state);
      }
      const end = stack.at(-1);
      const value = end.passes === 2 ? reward(end) : 0.32 * leafValue + 0.68 * reward(end);
      for (const ancestor of path) { ancestor.visits++; ancestor.total += value; }
      stack.length = rootLength;
    }
  }
  if (stats) Object.assign(stats, {simulations: root.visits, depth, candidates: root.children.length});
  return root.children.reduce((best, child) => child.visits > best.visits ? child : best).move;
}
