"""Usage: python experiments/m1-baseline.py /path/to/koala [result.json]"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch

repo = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(repo))
from tilinggo.nn.model import NetConfig, TilingGoNet
from tilinggo.rules.gostate import Board, GoState
from tilinggo.search.evaluators import NetEvaluator
from tilinggo.search.mcts import MCTS, MCTSConfig
from tilinggo.tilings.boardgraph import BoardGraph


class ClosedCube(BoardGraph):
    def distance_to_boundary(self):
        return np.zeros(self.num_nodes, dtype=np.float32)


def main():
    torch.set_num_threads(2)
    checkpoint = repo / "results/universal/champion.pt"
    weights = torch.load(checkpoint, map_location="cpu", weights_only=True)
    net = TilingGoNet(NetConfig(**weights["cfg"]))
    net.load_state_dict(weights["state_dict"])
    engine = MCTS(NetEvaluator(net), MCTSConfig(num_simulations=32, dirichlet_eps=0),
                  np.random.default_rng(67))
    cases = json.loads(subprocess.check_output(["node", str(Path(__file__).with_name("m1-cases.mjs"))]))
    boards, rows = {}, []
    for case in cases:
        n = len(case["colors"])
        colors = np.array(case.pop("colors"), dtype=np.int8)
        edges = np.array(case.pop("edges"), dtype=np.int32)
        if n not in boards:
            graph = ClosedCube(f"cube{n}", n, edges, np.zeros((n, 2), np.float32))
            boards[n] = Board(graph, komi=7.5)
        board = boards[n]
        key = 0
        for p in np.flatnonzero(colors):
            key ^= board.zobrist(p, colors[p])
        state = GoState(board, colors=colors, to_move=case["turn"], stone_hash=key)
        root = engine.run(state)
        move = engine.select_move(root, temperature=0)
        case["koala"] = int(move) if move != n else -1
        rows.append(case)
    result = dict(upstream=subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip(),
                  sha256=hashlib.sha256(checkpoint.read_bytes()).hexdigest(), simulations=32,
                  torch=str(torch.__version__), numpy=np.__version__, cases=rows)
    output = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(output, encoding="utf-8")
    else:
        print(output)


if __name__ == "__main__":
    main()
