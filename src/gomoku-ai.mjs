// The rules supply the actual five-point windows, including folded diagonals.
// Keep this function self-contained so it can also run in the offline worker.
export function chooseGomokuMove(lines, state, budgetMs = 1000) {
  if (state.result) return -1;
  const deadline = performance.now() + budgetMs;
  const board = state.board.slice(), size = board.length;
  const through = Array.from({length: size}, () => []);
  lines.forEach((line, id) => { for (const j of line) through[j].push(id); });
  if (!board.some(Boolean)) {
    const reach = Math.max(...through.map(ids => ids.length));
    const openings = through.map((ids, j) => ids.length === reach ? j : -1).filter(j => j >= 0);
    return openings[Math.floor(Math.random() * openings.length)];
  }

  // A window's code is blackCount + 6 * whiteCount. Cache its contribution to
  // every move on that window, so a search ply updates only the affected lines.
  const weights = [0, 5, 54, 1100, 60000, 0];
  const values = [0, 2, 26, 290, 3800, 0];
  const blackWeight = new Int32Array(36), whiteWeight = new Int32Array(36);
  const lineValue = new Int32Array(36);
  for (let n = 1; n <= 5; n++) {
    blackWeight[n] = whiteWeight[n * 6] = weights[n];
    lineValue[n] = values[n]; lineValue[n * 6] = -values[n];
  }
  const codes = new Uint8Array(lines.length);
  const potential = [null, new Int32Array(size), new Int32Array(size)];
  // Two independent xor components make an exactly representable 53-bit key.
  let seed = 9812357, hashLo = 0, hashHi = 0, evaluation = 0;
  function nextBits() {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return seed >>> 0;
  }
  const keysLo = Uint32Array.from({length: size * 2}, nextBits);
  const keysHi = Uint32Array.from({length: size * 2}, () => nextBits() & 0x1fffff);
  function change(j, side, place) {
    board[j] = place ? side : 0;
    const key = j + (side - 1) * size;
    hashLo ^= keysLo[key]; hashHi ^= keysHi[key];
    const step = (side === 1 ? 1 : 6) * (place ? 1 : -1);
    for (const id of through[j]) {
      const before = codes[id], after = before + step;
      codes[id] = after;
      evaluation += lineValue[after] - lineValue[before];
      const black = blackWeight[after] - blackWeight[before];
      const white = whiteWeight[after] - whiteWeight[before];
      for (const p of lines[id]) {
        potential[1][p] += black; potential[2][p] += white;
      }
    }
  }
  for (let j = 0; j < size; j++) if (board[j]) change(j, board[j], true);

  // Two windows completing at the same empty point are only one threat.
  function winningReplies(j, side) {
    let first = -1;
    const three = side === 1 ? 3 : 18;
    for (const id of through[j]) {
      if (codes[id] !== three) continue;
      for (const p of lines[id]) {
        if (p === j || board[p]) continue;
        if (first >= 0 && p !== first) return 2;
        first = p;
      }
    }
    return first < 0 ? 0 : 1;
  }
  const mate = 10000000;
  function moves(side, forcingOnly = false, bestOnly = false) {
    const own = potential[side], enemy = potential[3 - side];
    const choices = [], blocks = [];
    let fork = -1, bestPoint = -1, bestOrder = -1;
    for (let j = 0; j < size; j++) {
      if (board[j]) continue;
      const a = own[j], b = enemy[j];
      if (a >= weights[4]) return {list: [j], result: mate};
      if (b >= weights[4]) blocks.push(j);
      if (a >= 2 * weights[3] && winningReplies(j, side) === 2) fork = j;
      if (forcingOnly ? a < weights[3] : !(a || b)) continue;
      // Order attacking and defensive forks above isolated closed fours.
      let order = Math.max(a, b * 0.94) + 0.35 * Math.min(a, b);
      if (!forcingOnly && b >= 2 * weights[3] && winningReplies(j, 3 - side) === 2) order += 15000;
      if (bestOnly) {
        if (order > bestOrder) { bestOrder = order; bestPoint = j; }
      } else choices.push({j, order});
    }
    if (blocks.length) return {list: blocks, forced: true, result: blocks.length > 1 ? -mate : 0};
    if (fork >= 0) return {list: [fork], result: mate - 2};
    if (bestOnly && bestPoint >= 0) return {list: [bestPoint]};
    choices.sort((a, b) => b.order - a.order);
    if (!choices.length && !forcingOnly) {
      const empty = board.indexOf(0);
      return {list: empty < 0 ? [] : [empty]};
    }
    return {list: choices.map(c => c.j)};
  }

  const root = moves(state.turn);
  if (root.result || root.list.length <= 1) return root.list[0] ?? -1;
  // Prove continuous-four sequences first. After a single four the defender
  // has exactly one legal saving reply, even when the line crosses a seam.
  const proofDeadline = Math.min(deadline, performance.now() + budgetMs * 0.18);
  function forceWin(side, remaining) {
    if (performance.now() >= proofDeadline) return -1;
    const attack = moves(side, true);
    if (attack.result) return attack.result > 0 ? attack.list[0] : -1;
    if (!remaining) return -1;
    for (const j of attack.list) {
      if (performance.now() >= proofDeadline) break;
      if (!winningReplies(j, side)) continue;
      change(j, side, true);
      const defence = moves(3 - side, true);
      let wins = defence.result < 0;
      if (!defence.result && defence.forced) {
        const block = defence.list[0];
        change(block, 3 - side, true);
        wins = forceWin(side, remaining - 1) >= 0;
        change(block, 3 - side, false);
      }
      change(j, side, false);
      if (wins) return j;
    }
    return -1;
  }
  const kill = forceWin(state.turn, 6);
  if (kill >= 0) return kill;

  const table = new Map(), timeout = Symbol('timeout');
  let best = root.list[0];
  function search(side, depth, alpha, beta, ply) {
    if (performance.now() >= deadline) throw timeout;
    const key = hashHi * 0x100000000 + (hashLo >>> 0);
    const saved = table.get(key);
    if (saved && depth > 0 && saved.depth >= depth) {
      if (saved.bound === 'exact' || (saved.bound === 'lower' && saved.value >= beta) ||
          (saved.bound === 'upper' && saved.value <= alpha)) return saved.value;
    }
    const options = moves(side, false, depth <= 0);
    if (options.result) return options.result - Math.sign(options.result) * ply;
    if (!options.list.length) return 0;
    // Extend forced blocks at the horizon, to see the end of a forcing line.
    if (depth <= 0 && (!options.forced || depth <= -6)) {
      return (side === 1 ? evaluation : -evaluation) + Math.min(3000, potential[side][options.list[0]]) / 6;
    }
    const list = options.list.slice(0, ply === 0 ? 22 : 12);
    const preferred = ply === 0 ? best : saved?.move;
    const index = list.indexOf(preferred);
    if (index > 0) { list.splice(index, 1); list.unshift(preferred); }
    let value = -Infinity, move = list[0];
    const originalAlpha = alpha;
    for (const j of list) {
      change(j, side, true);
      const score = -search(3 - side, depth - 1, -beta, -alpha, ply + 1);
      change(j, side, false);
      if (score > value) { value = score; move = j; }
      alpha = Math.max(alpha, value);
      if (alpha >= beta) break;
    }
    if (depth > 0) table.set(key, {depth, move, value, bound: value >= beta ? 'lower' : value <= originalAlpha ? 'upper' : 'exact'});
    return value;
  }
  // Only commit a fully searched iteration. On timeout the private search
  // board is discarded, leaving the player's position untouched.
  const rootKey = hashHi * 0x100000000 + (hashLo >>> 0);
  try {
    for (let depth = 1; depth <= 8; depth++) {
      const value = search(state.turn, depth, -Infinity, Infinity, 0);
      best = table.get(rootKey).move;
      if (Math.abs(value) > mate / 2) break;
    }
  } catch (error) { if (error !== timeout) throw error; }
  return best;
}
