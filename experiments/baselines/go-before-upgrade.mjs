// All distances and liberties use the board graph, including identified seams.
export function chooseGoMove(neighbors, rules, history, random = Math.random) {
  const {board, turn, passes} = history.at(-1);
  const groups = Array(board.length);
  const distance = new Uint16Array(board.length).fill(65535);
  const queue = [];
  for (let j = 0; j < board.length; j++) {
    if (!board[j]) continue;
    queue.push(j);
    distance[j] = 0;
    if (groups[j]) continue;
    const {stones} = rules.group(board, j);
    const liberties = new Set();
    const group = {color: board[j], stones, liberties};
    for (const stone of stones) {
      groups[stone] = group;
      for (const n of neighbors[stone]) if (!board[n]) liberties.add(n);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const j = queue[i];
    for (const n of neighbors[j]) {
      if (distance[n] <= distance[j] + 1) continue;
      distance[n] = distance[j] + 1;
      queue.push(n);
    }
  }

  // Small pockets with a one-color boundary are usually settled. Avoid
  // filling them unless the move helps an adjacent chain in a fight.
  const seen = new Uint8Array(board.length), pocket = new Uint8Array(board.length);
  for (let start = 0; start < board.length; start++) {
    if (board[start] || seen[start]) continue;
    const region = [start];
    let border = 0;
    seen[start] = 1;
    for (let i = 0; i < region.length; i++) {
      for (const n of neighbors[region[i]]) {
        if (board[n]) border |= board[n];
        else if (!seen[n]) { seen[n] = 1; region.push(n); }
      }
    }
    if (region.length <= 12 && (border === 1 || border === 2)) {
      for (const j of region) pocket[j] = 1;
    }
  }
  const candidates = [];
  for (let j = 0; j < board.length; j++) {
    if (board[j]) continue;
    const adjacent = new Set(), empty = [];
    for (const n of neighbors[j]) {
      if (board[n]) adjacent.add(groups[n]);
      else empty.push(n);
    }
    let friendly = 0, enemies = 0, tactics = 0;
    for (const group of adjacent) {
      const size = Math.min(group.stones.size, 12);
      if (group.color === turn) {
        friendly++;
        if (group.liberties.size === 1) tactics += 24 + 8 * size;
      } else {
        enemies++;
        if (group.liberties.size === 1) tactics += 30 + 10 * size;
        if (group.liberties.size === 2) tactics += 5 + size;
      }
    }
    let shape = empty.length + (friendly > 1 ? 3 : 0) + (enemies > 1 ? 3 : 0);
    // Prefer a loose extension over crowding our stones or playing in an eye.
    if (distance[j] === 2 || distance[j] === 3) shape += 4;
    if (friendly && !enemies) shape -= neighbors[j].length - empty.length;
    if (!empty.length && !enemies) shape -= 30;
    if (pocket[j] && !tactics) shape -= 15;
    candidates.push({j, tactics, score: tactics + shape + random() * 2});
  }
  candidates.sort((a, b) => b.score - a.score);

  // Read the strongest candidates. An immediate legal recapture can undo a
  // tempting rescue or capture. Keep the previous position for the ko check.
  let bestMove = -1, bestScore = passes ? 22 : 0;
  for (const {j, tactics, score} of candidates) {
    if (score <= bestScore) break;
    if (passes && !tactics) continue;
    const next = rules.advance(history, j);
    if (typeof next === 'string') continue;
    // A legal cycle of several kos can otherwise monopolize every AI turn.
    if (next.taken && history.some(s => s.turn === next.turn && s.board.every((v, k) => v === next.board[k]))) continue;
    const {stones} = rules.group(next.board, j);
    const liberties = new Set();
    for (const stone of stones) {
      for (const n of neighbors[stone]) if (!next.board[n]) liberties.add(n);
    }
    let value = score;
    if (liberties.size === 1) {
      // When several kos are open, tenuki instead of chasing the same
      // single-stone exchange while other parts of the board repeat.
      if (stones.size === 1 && next.taken === 1 && history.some(s => s.last === j)) continue;
      const reply = rules.advance([history.at(-1), next], liberties.values().next().value);
      if (typeof reply !== 'string' && !reply.board[j]) {
        value -= 36 + 12 * Math.min(reply.taken, 12);
      }
    }
    if (value > bestScore) { bestScore = value; bestMove = j; }
  }
  return bestMove;
}

