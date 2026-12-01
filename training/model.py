"""Koala graph-network adapter for the TopoGo referee and JSON-lines inference."""
import argparse
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import torch


FORMAT = "topogo-m2/1"


def model_args(parser):
    parser.add_argument("--koala", type=Path, required=True, help="local upstream Koala checkout")
    parser.add_argument("--checkpoint", type=Path, help="TopoGo M2 checkpoint")
    parser.add_argument("--init", choices=["koala", "random"], default="koala")
    parser.add_argument("--seed", type=int, default=67)
    parser.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto")
    return parser


def file_hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class Engine:
    def __init__(self, args):
        checkout = args.koala.resolve()
        if not (checkout / "tilinggo/nn/model.py").is_file():
            raise ValueError("--koala must point to a local Koala source checkout")
        sys.path.insert(0, str(checkout))
        from tilinggo.nn import encoding
        from tilinggo.nn.model import NetConfig, TilingGoNet
        self.encoding = encoding
        self.boards = {}
        self.device = ("cuda" if torch.cuda.is_available() else "cpu") if args.device == "auto" else args.device
        torch.set_num_threads(2)
        torch.manual_seed(args.seed)
        self.checkpoint = None
        self.checkpoint_sha = None
        if args.checkpoint:
            self.checkpoint = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
            self.checkpoint_sha = file_hash(args.checkpoint)
            if self.checkpoint.get("format") != FORMAT:
                raise ValueError("unsupported TopoGo checkpoint")
            cfg = NetConfig(**self.checkpoint["cfg"])
            self.net = TilingGoNet(cfg)
            self.net.load_state_dict(self.checkpoint["state_dict"])
            self.origin = self.checkpoint["origin"]
        else:
            source = checkout / "results/universal/champion.pt"
            # Both starting points use the same shape. Only the Koala arm copies weights.
            champion = torch.load(source, map_location="cpu", weights_only=True)
            cfg = NetConfig(**{**champion["cfg"], "in_dim": encoding.FEATURE_DIM + 2})
            self.net = TilingGoNet(cfg)
            if args.init == "koala":
                weights = champion["state_dict"]
                base = weights["input.0.weight"]
                weights["input.0.weight"] = torch.nn.functional.pad(base, (0, 2))
                self.net.load_state_dict(weights)
            revision = subprocess.run(["git", "-C", str(checkout), "rev-parse", "HEAD"],
                                      text=True, capture_output=True, check=False)
            self.origin = {"init": args.init, "seed": args.seed, "upstream": revision.stdout.strip(),
                           "koalaSha256": file_hash(source) if args.init == "koala" else None}
        self.cfg = asdict(cfg)
        self.net.to(self.device).eval()

    def info(self):
        return {"format": FORMAT, "device": self.device, "torch": str(torch.__version__),
                "numpy": np.__version__, "origin": self.origin, "config": self.cfg,
                "checkpointSha256": self.checkpoint_sha,
                "peakGpuAllocatedBytes": torch.cuda.max_memory_allocated() if self.device == "cuda" else 0,
                "peakGpuReservedBytes": torch.cuda.max_memory_reserved() if self.device == "cuda" else 0,
                "trainingSteps": self.checkpoint["steps"] if self.checkpoint else 0}

    def register(self, size, neighbors=None):
        from tilinggo.rules.gostate import Board
        from tilinggo.tilings.boardgraph import BoardGraph

        if size not in (5, 7, 9):
            raise ValueError("unsupported cube size")
        if neighbors is None:
            if size not in self.boards:
                raise ValueError("first request for a size must provide neighbors")
            return
        n = 6 * (size - 1) ** 2 + 2
        if len(neighbors) != n or sum(len(a) == 3 for a in neighbors) != 8:
            raise ValueError("invalid cube edges")
        for p, adjacent in enumerate(neighbors):
            if len(adjacent) not in (3, 4) or len(set(adjacent)) != len(adjacent):
                raise ValueError("invalid vertex degree")
            if any(type(q) is not int or not 0 <= q < n or q == p or p not in neighbors[q] for q in adjacent):
                raise ValueError("invalid undirected edge")
        edges = np.asarray(sorted((p, q) for p, ns in enumerate(neighbors) for q in ns if p < q),
                           dtype=np.int32)
        if size in self.boards:
            if not np.array_equal(self.boards[size].graph.edges, edges):
                raise ValueError("inconsistent point ordering for cube size")
            return

        class ClosedCube(BoardGraph):
            def distance_to_boundary(self):
                return np.zeros(self.num_nodes, dtype=np.float32)

        graph = ClosedCube(f"topogo-cube-{size}", n, edges, np.zeros((n, 2), np.float32))
        self.boards[size] = Board(graph, komi=7.5)
        # Repeated Laplacian eigenvalues admit different orthonormal bases on
        # different BLAS installations. Use the training basis when available.
        if self.checkpoint and str(size) in self.checkpoint["geometry"]:
            saved = self.checkpoint["geometry"][str(size)]
            if not np.array_equal(saved["edges"].numpy(), edges):
                raise ValueError("checkpoint point ordering differs from input")
            self.encoding.static_board(graph).pe[:] = saved["pe"].numpy()

    def geometry(self):
        return {str(size): {"edges": torch.from_numpy(board.graph.edges.copy()),
                            "pe": torch.from_numpy(self.encoding.static_board(board.graph).pe.copy())}
                for size, board in self.boards.items()}

    def encode(self, sizes, positions):
        from tilinggo.rules.gostate import GoState
        states, recent = [], []
        for size, p in zip(sizes, positions, strict=True):
            board = self.boards[size]
            colors = np.asarray(p["board"])
            turn = p["turn"]
            if colors.shape != (board.n,) or not np.isin(colors, (0, 1, 2)).all() or turn not in (1, 2):
                raise ValueError("invalid board or side to move")
            legal = p["legal"]
            if -1 not in legal or any(type(j) is not int or not -1 <= j < board.n for j in legal):
                raise ValueError("legal actions must include pass and in-range moves")
            mask = np.zeros(board.n + 1, dtype=bool)
            mask[legal] = True  # -1 indexes the pass slot
            if np.any(mask[:-1] & (colors != 0)):
                raise ValueError("occupied point marked legal")
            state = GoState(board, colors.astype(np.int8), to_move=turn, pass_count=p.get("passes", 0),
                            move_num=p.get("ply", 0))
            # The upstream encoder requests legal_moves twice. Supply the M1
            # referee's mask both times, including its exact simple-ko history.
            state._legal_cache = mask
            states.append(state)
            recent.append(p.get("recent", []))
        batch = self.encoding.encode_states(states, recent)
        b, n, _ = batch.x.shape
        extra = torch.zeros((b, n, 2), dtype=torch.float32)
        for i, (state, p) in enumerate(zip(states, positions)):
            extra[i, :state.board.n, 0] = state.pass_count
            ko = p.get("ko")
            if ko is not None and ko != -1:
                if type(ko) is not int or not 0 <= ko < state.board.n or state._legal_cache[ko]:
                    raise ValueError("ko point disagrees with legal mask")
                extra[i, ko, 1] = 1
        batch.x = torch.cat((batch.x, extra), dim=-1)
        return batch.to(self.device)

    @torch.inference_mode()
    def infer(self, size, positions, auxiliary=False):
        if not positions:
            return []
        batch = self.encode([size] * len(positions), positions)
        if auxiliary == "score":
            # The arena needs only one more scalar per leaf. Skip both nodewise
            # auxiliary heads and transfer only the policy, value and score.
            from tilinggo.nn.model import _masked_global
            net = self.net
            h = net.input(batch.x)
            for block in net.blocks:
                h = block(h, batch.nbr_index, batch.nbr_mask, batch.node_mask)
            h = net.final_norm(h)
            g = _masked_global(h, batch.node_mask)
            out = {"policy_logits": torch.cat([net.policy_node(h).squeeze(-1), net.pass_head(g)], dim=1),
                   "value": torch.tanh(net.value_head(g)).squeeze(-1),
                   "score": net.score_head(g).squeeze(-1)}
        else:
            out = self.net(batch)
        policy = out["policy_logits"].masked_fill(~batch.legal, -torch.inf).softmax(-1).cpu().tolist()
        values = out["value"].cpu().tolist()
        rows = [{"policy": pi, "value": v} for pi, v in zip(policy, values)]
        if auxiliary:
            scores = (out["score"] * self.boards[size].n).cpu().tolist()
            for row, score in zip(rows, scores):
                row["score"] = score
        if auxiliary is True:
            # Send probabilities in TopoGo order: neutral, black, white.
            owners = out["ownership"][:, :, [2, 0, 1]].softmax(-1).cpu().tolist()
            for row, ownership in zip(rows, owners):
                row["ownership"] = ownership
        return rows


def serve():
    args = model_args(argparse.ArgumentParser(description=__doc__)).parse_args()
    engine = Engine(args)
    for line in sys.stdin:
        try:
            request = json.loads(line)
            op = request["op"]
            if op == "close":
                print('{"closed":true}', flush=True)
                return
            if op == "info":
                response = engine.info()
            elif op == "infer":
                engine.register(request["size"], request.get("neighbors"))
                response = {"outputs": engine.infer(request["size"], request["positions"], request.get("aux", False))}
            else:
                raise ValueError("unknown op")
            if "id" in request:
                response["id"] = request["id"]
            print(json.dumps(response, separators=(",", ":"), allow_nan=False), flush=True)
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            print(json.dumps({"error": str(exc)}), flush=True)


if __name__ == "__main__":
    serve()
