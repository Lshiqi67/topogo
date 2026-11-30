// All distances and liberties use the board graph, including identified seams.
export function rankGoMoves(neighbors, rules, history, random, deadline, width = 14, considerQuiet = false) {
  const {board, turn, passes} = history.at(-1);
  if (passes >= 2) return [];
  const other = 3 - turn;
  const stoneValue = size => 8 + 15 * Math.min(size, 30);
  const groups = Array(board.length);
  const chains = [];
  const distance = [null, new Uint8Array(board.length).fill(7), new Uint8Array(board.length).fill(7)];
  const queues = [null, [], []];
  function chainAt(position, j) {
    const {stones} = rules.group(position, j);
    const liberties = new Set();
    for (const stone of stones) {
      for (const n of neighbors[stone]) if (!position[n]) liberties.add(n);
    }
    return {anchor: j, color: position[j], stones, liberties, eyes: 0};
  }
  for (let j = 0; j < board.length; j++) {
    if (!board[j]) continue;
    queues[board[j]].push(j);
    distance[board[j]][j] = 0;
    if (groups[j]) continue;
    const group = chainAt(board, j);
    chains.push(group);
    for (const stone of group.stones) groups[stone] = group;
  }
  for (const side of [1, 2]) {
    const field = distance[side], queue = queues[side];
    for (let i = 0; i < queue.length; i++) {
      const j = queue[i];
      for (const n of neighbors[j]) {
        if (board[n] || field[n] <= field[j] + 1) continue;
        field[n] = field[j] + 1;
        queue.push(n);
      }
    }
  }

  // Small pockets with a one-color boundary are usually settled. Avoid
  // filling them unless the move helps an adjacent chain in a fight.
  const seen = new Uint8Array(board.length), pocket = new Uint8Array(board.length);
  const contested = new Uint8Array(board.length);
  const eyeOwner = Array(board.length);
  for (let start = 0; start < board.length; start++) {
    if (board[start] || seen[start]) continue;
    const region = [start];
    let border = 0, boundaryChain, oneChain = true;
    seen[start] = 1;
    for (let i = 0; i < region.length; i++) {
      for (const n of neighbors[region[i]]) {
        if (board[n]) {
          border |= board[n];
          if (!boundaryChain) boundaryChain = groups[n];
          else if (boundaryChain !== groups[n]) oneChain = false;
        }
        else if (!seen[n]) { seen[n] = 1; region.push(n); }
      }
    }
    if (region.length <= 12 && (border === 1 || border === 2)) {
      for (const j of region) pocket[j] = 1;
    }
    if (border === 3) for (const j of region) contested[j] = 1;
    // A vital empty region is enclosed by one chain and every point in it
    // touches that chain. Two distinct such regions suffice for its life.
    if (oneChain && boundaryChain && region.every(j => boundaryChain.liberties.has(j))) {
      boundaryChain.eyes++;
      for (const j of region) eyeOwner[j] = boundaryChain;
    }
  }
  // Defer taking a prisoner which cannot make an eye or escape. Require a
  // small closed compartment in which every point touches the same living wall.
  const prisoners = new Set();
  for (const target of chains) {
    if (target.color !== other || target.liberties.size !== 1) continue;
    const wall = neighbors[target.anchor].map(n => groups[n]).find(g => g?.color === turn && g.eyes >= 2);
    if (!wall) continue;
    const region = new Set([target.anchor]);
    let secure = true;
    for (const j of region) {
      if (region.size > 16 || !neighbors[j].some(n => groups[n] === wall)) { secure = false; break; }
      for (const n of neighbors[j]) if (groups[n] !== wall) region.add(n);
    }
    if (secure) prisoners.add(target);
  }
  // A boundary move can turn disputed empty intersections into actual points,
  // or prevent the opponent from doing the same. Inspect only compact regions.
  const marks = new Int32Array(board.length), counted = new Int32Array(board.length), flood = new Int32Array(board.length);
  let generation = 0;
  function boundaryValue(j) {
    if (!contested[j] || distance[turn][j] > 2 || distance[other][j] > 2) return 0;
    let points = 0;
    for (const start of neighbors[j]) {
      if (board[start] || counted[start] === j + 1) continue;
      generation++; marks[j] = generation;
      let count = 1, border = 0;
      marks[start] = generation; flood[0] = start;
      for (let i = 0; i < count; i++) {
        for (const n of neighbors[flood[i]]) {
          if (board[n]) border |= board[n];
          else if (marks[n] !== generation) { marks[n] = generation; flood[count++] = n; }
        }
        if (border === 3 || count > 16) break;
      }
      if (border === 3 || count > 16) continue;
      for (let i = 0; i < count; i++) counted[flood[i]] = j + 1;
      if (border === turn) points += 4.5 * count;
      if (border === other) points += 3.5 * count;
    }
    return points;
  }
  // A capture several intersections away can rescue a chain just as
  // effectively as extending its last liberty.
  const rescues = new Map(), endangered = [];
  function addRescue(j, group) {
    if (!rescues.has(j)) rescues.set(j, new Set());
    rescues.get(j).add(group);
  }
  for (const group of chains) {
    if (group.color !== turn || group.liberties.size !== 1) continue;
    endangered.push(group);
    addRescue(group.liberties.values().next().value, group);
    for (const stone of group.stones) for (const n of neighbors[stone]) {
      const enemy = groups[n];
      if (enemy?.color === other && enemy.liberties.size === 1) addRescue(enemy.liberties.values().next().value, group);
    }
  }
  const largestEndangered = endangered.reduce((n, group) => Math.max(n, group.stones.size), 0);
  const candidates = [];
  for (let j = 0; j < board.length; j++) {
    if (board[j] || eyeOwner[j]?.eyes >= 2) continue;
    const adjacent = new Set(), empty = [];
    for (const n of neighbors[j]) {
      if (board[n]) adjacent.add(groups[n]);
      else empty.push(n);
    }
    let friendly = 0, enemies = 0, tactics = 0;
    const targets = [], friends = [], foes = [];
    for (const group of adjacent) {
      const worth = stoneValue(group.stones.size);
      if (group.color === turn) {
        friendly++; friends.push(group);
        if (group.liberties.size === 2 && group.eyes < 2) tactics += Math.min(22, 0.20 * worth);
      } else {
        enemies++; foes.push(group);
        if (group.liberties.size === 1) tactics += prisoners.has(group) ? 1 : worth;
        if (group.liberties.size === 2 && group.eyes < 2) { tactics += Math.min(58, 0.58 * worth); targets.push(group); }
      }
    }
    for (const group of rescues.get(j) || []) tactics += stoneValue(group.stones.size);
    // A one-point cut or connection matters most when the groups cannot
    // simply reconnect at a second common liberty.
    function separation(adjacentChains) {
      let urgency = 0;
      for (let a = 0; a < adjacentChains.length; a++) for (let b = a + 1; b < adjacentChains.length; b++) {
        const first = adjacentChains[a], second = adjacentChains[b];
        if (first.eyes >= 2 && second.eyes >= 2) continue;
        let alternative = false;
        for (const liberty of first.liberties) {
          if (liberty !== j && second.liberties.has(liberty)) { alternative = true; break; }
        }
        if (!alternative) {
          const weak = Math.min(first.liberties.size, second.liberties.size);
          urgency = Math.max(urgency, (weak <= 3 ? 7 : 3) + Math.min(4, Math.min(first.stones.size, second.stones.size)));
        }
      }
      return urgency;
    }
    let shape = empty.length + separation(friends) + separation(foes) + boundaryValue(j);
    const ownDistance = distance[turn][j], enemyDistance = distance[other][j];
    if (ownDistance >= 2 && ownDistance <= 5) shape += 4;
    if (enemyDistance >= 2 && enemyDistance <= 4) shape += 3;
    if (ownDistance >= 2 && enemyDistance >= 2) shape += 2;
    if (ownDistance >= 3 && enemyDistance >= 3) shape += 2;
    // Prefer closing a gap between friendly flanks on a contested boundary.
    if (ownDistance === 2 && enemyDistance <= 4 && neighbors[j].filter(n => distance[turn][n] === 1).length >= 2) shape += 3;
    if (friendly && !enemies && enemyDistance >= 4 && ownDistance === 1) shape -= 3;
    if (eyeOwner[j]?.color === turn) shape -= 15;
    if (friendly && !enemies) shape -= neighbors[j].length - empty.length;
    if (!empty.length && !enemies) shape -= 30;
    if (pocket[j] && !tactics) shape -= 15;
    shape += random() * 2;
    const deferred = foes.filter(g => prisoners.has(g)).reduce((n,g) => n + g.stones.size, 0);
    candidates.push({j, targets, shape, deferred, priority: tactics + shape});
  }
  candidates.sort((a, b) => b.priority - a.priority);
  // Compare a quiet alternative even if speculative attacks crowd the shortlist.
  if (!passes || considerQuiet) {
    const reserve = Math.max(1, Math.floor(width / 4));
    const quiet = candidates.filter(c => c.shape > 0 && c.priority === c.shape).slice(0, reserve);
    for (const [i, move] of quiet.entries()) {
      const index = candidates.indexOf(move), slot = width - reserve + i;
      if (index > slot) candidates.splice(slot, 0, candidates.splice(index, 1)[0]);
    }
  }

  // In a liberty race the defender can extend or capture a surrounding chain.
  function defenses(position, target) {
    const replies = new Set(target.liberties), visited = new Set();
    for (const stone of target.stones) for (const n of neighbors[stone]) {
      if (position[n] !== 3 - target.color || visited.has(n)) continue;
      const enemy = chainAt(position, n);
      for (const p of enemy.stones) visited.add(p);
      if (enemy.liberties.size === 1) replies.add(enemy.liberties.values().next().value);
    }
    return replies;
  }
  // Read only forcing attacks that put the target in atari. Three liberties,
  // exhaustion of the node budget, or an unresolved fight earns no kill bonus.
  function caught(stack, anchor, attacker, depth, allowance) {
    const state = stack.at(-1);
    if (!state.board[anchor]) return true;
    if (!depth || --allowance.nodes < 0 || performance.now() >= deadline) return false;
    const target = chainAt(state.board, anchor);
    const attacking = state.turn === attacker;
    if (target.liberties.size > (attacking ? 2 : 1)) return false;
    const replies = attacking ? target.liberties : defenses(state.board, target);
    for (const j of replies) {
      const next = rules.advance(stack, j);
      if (typeof next === 'string') continue;
      const capture = caught([state, next], anchor, attacker, depth - 1, allowance);
      if (capture === attacking) return attacking;
    }
    return !attacking;
  }

  // Play out the opponent's answers to a double atari. Both blocks may be
  // saved by the same extension or by taking the stone that separates them.
  function forkGain(prev, next, targets) {
    if (targets.length < 2) return 0;
    const responses = new Set();
    for (const target of targets) {
      for (const j of defenses(next.board, chainAt(next.board, target.anchor))) responses.add(j);
    }
    let worst = Infinity;
    for (const j of responses) {
      if (performance.now() >= deadline) return 0;
      const reply = rules.advance([prev, next], j);
      if (typeof reply === 'string') continue;
      let largest = 0;
      for (const target of targets) {
        const saved = chainAt(reply.board, target.anchor);
        if (saved.liberties.size !== 1) continue;
        const capture = rules.advance([next, reply], saved.liberties.values().next().value);
        if (typeof capture !== 'string') largest = Math.max(largest, capture.taken);
      }
      worst = Math.min(worst, largest - reply.taken);
      if (worst <= 0) return 0;
    }
    return Number.isFinite(worst) ? Math.max(0, worst) : 0;
  }
  const prev = history.at(-1);
  const ranked = [], threshold = passes && !considerQuiet ? 18 : 0;
  let examined = 0;
  for (const {j, targets, shape, deferred, priority} of candidates) {
    if (priority <= 0) break;
    if (passes && !considerQuiet && priority === shape) continue;
    if (examined >= width || (examined && performance.now() >= deadline)) break;
    const next = rules.advance(history, j);
    if (typeof next === 'string') continue;
    if (next.taken && history.some(s => s.turn === next.turn && s.board.every((v, k) => v === next.board[k]))) continue;
    const played = chainAt(next.board, j), stack = [prev, next];
    if (played.liberties.size === 1 && played.stones.size === 1 && next.taken === 1 && history.some(s => s.last === j)) continue;
    examined++;
    const gain = next.taken - deferred;
    let value = shape + (gain > 0 ? stoneValue(gain) : 0);
    let unsafe = false, snapback = 0;
    if (played.liberties.size === 1) {
      const recapture = rules.advance(stack, played.liberties.values().next().value);
      unsafe = typeof recapture !== 'string';
      if (unsafe) {
        const capturingChain = chainAt(recapture.board, recapture.last);
        if (capturingChain.liberties.size === 1) {
          const retake = rules.advance([next,recapture], capturingChain.liberties.values().next().value);
          if (typeof retake !== 'string') snapback = Math.max(0, retake.taken - recapture.taken);
        }
      }
    } else if (played.liberties.size === 2) {
      unsafe = caught(stack, j, other, 14, {nodes: 96});
    }
    // Deduct the stones a legal recapture or a forced chase would actually cost.
    if (snapback > 0) unsafe = false;
    if (snapback && targets.length) value += Math.min(stoneValue(snapback), stoneValue(targets[0].stones.size)) * 0.8;
    if (unsafe) value -= stoneValue(played.stones.size) + 10;
    if (played.liberties.size === 1 && unsafe && !next.taken) value -= 12;

    let exposed = 0;
    for (const group of endangered) {
      if (rescues.get(j)?.has(group)) {
        const joined = played.stones.has(group.anchor);
        const saved = joined ? played : chainAt(next.board, group.anchor);
        if (saved.liberties.size >= 2 && !(joined ? unsafe : caught(stack, group.anchor, other, 12, {nodes: 64}))) {
          value += 0.90 * stoneValue(group.stones.size);
          continue;
        }
      }
      if (!played.stones.has(group.anchor)) exposed = Math.max(exposed, group.stones.size);
    }
    // Passing is worth zero. A distant threat affects the relative choice of
    // moves, but should never make passing look like a way to save that chain.
    const savedElsewhere = largestEndangered - exposed;
    if (savedElsewhere && !unsafe) value += Math.min(12, savedElsewhere * 2);
    if (!unsafe) {
      let attack = 0;
      for (const group of targets) {
        const worth = stoneValue(group.stones.size);
        const trapped = caught(stack, group.anchor, turn, 14, {nodes: 96});
        // Do not treat an atari as profit if the extension gives the enemy
        // a stronger chain. This is particularly costly against large groups.
        if (trapped) attack = Math.max(attack, worth * 0.92);
        else {
          const exit = [...group.liberties].find(p => p !== j);
          const escape = rules.advance(stack, exit);
          if (typeof escape !== 'string') {
            const joined = chainAt(escape.board, group.anchor);
            if (joined.liberties.size >= 4 || joined.stones.size > group.stones.size + 1) value -= 3;
            else attack = Math.max(attack, 2);
          }
        }
      }
      const fork = forkGain(prev, next, targets);
      value += Math.max(attack, fork > 0 ? stoneValue(fork) : 0);
      for (const group of new Set(neighbors[j].map(n => groups[n]))) {
        if (group?.color === turn && group.liberties.size === 2 && played.liberties.size > 2) {
          value += Math.min(16, 0.22 * stoneValue(group.stones.size));
        }
      }
    }
    if (value > threshold) ranked.push({move: j, score: value, state: next});
  }
  return ranked.sort((a,b) => b.score - a.score);
}

export function chooseGoMove(neighbors, rules, history, random = Math.random, budgetMs = 180) {
  return rankGoMoves(neighbors, rules, history, random, performance.now() + budgetMs)[0]?.move ?? -1;
}
