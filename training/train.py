"""Train the TopoGo network on MCTS visit targets and M1-certified results."""
import argparse
from contextlib import ExitStack
from itertools import permutations, product
import json
import os
from pathlib import Path
import tempfile
import time

import numpy as np
import torch
import torch.nn.functional as F

from model import Engine, FORMAT, file_hash, model_args


def cube_rotations(points, neighbors):
    points = [tuple(p) for p in points]
    index = {p: i for i, p in enumerate(points)}
    adj = list(map(set, neighbors))
    rotations = []
    for axes in permutations(range(3)):
        inversions = sum(a > b for i, a in enumerate(axes) for b in axes[i + 1:])
        parity = (-1) ** inversions
        for signs in product((-1, 1), repeat=3):
            if parity * signs[0] * signs[1] * signs[2] != 1:
                continue
            dest = [index[tuple(s * p[a] for s, a in zip(signs, axes))] for p in points]
            if any({dest[j] for j in adjacent} != adj[dest[i]] for i, adjacent in enumerate(adj)):
                raise ValueError("rotated point ids do not preserve cube adjacency")
            rotations.append(dest)
    if len(set(map(tuple, rotations))) != 24:
        raise ValueError("invalid cube rotations")
    return rotations


def rotate(row, dest):
    def permute(values):
        if len(values) != len(dest):
            raise ValueError("board point count mismatch")
        rotated = [0] * len(values)
        for j, i in enumerate(dest):
            rotated[i] = values[j]
        return rotated

    def move(j):
        if type(j) is not int or not -2 <= j < len(dest):
            raise ValueError("invalid point id")
        return dest[j] if j >= 0 else j

    rotated = {**row, "board": permute(row["board"]), "legal": [move(j) for j in row["legal"]],
               "recent": [move(j) for j in row.get("recent", [])],
               "visits": [[move(j), n] for j, n in row["visits"]]}
    if row.get("ko") is not None:
        rotated["ko"] = move(row["ko"])
    if "move" in row:
        rotated["move"] = move(row["move"])
    if row["ownership"] is not None:
        rotated["ownership"] = permute(row["ownership"])
    return rotated


class Dataset:
    """Only seek offsets stay resident; old rounds can be kept on disk."""

    def __init__(self, path, stack):
        self.stream = stack.enter_context(path.open("rb"))
        entries = []
        named_positions = set()
        while True:
            offset = self.stream.tell()
            line = self.stream.readline()
            if not line:
                break
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("split") in ("holdout", "evaluation", "eval", "diagnostic", "test", "validation"):
                raise ValueError("evaluation or diagnostic samples cannot be used for training")
            flags = [row[k] is not None for k in ("score", "value", "ownership")]
            if len(set(flags)) != 1:
                raise ValueError("partial terminal labels")
            if row.get("targetType") == "terminal-only" and (not flags[0] or row["visits"]):
                raise ValueError("terminal-only rows require certified labels and no policy target")
            if flags[0]:
                owners = row["ownership"]
                n = len(row["board"])
                if len(owners) != n or any(c not in (0, 1, 2) for c in owners):
                    raise ValueError("bad ownership labels")
                area = (owners.count(1) - owners.count(2) - 7.5) * (1 if row["turn"] == 1 else -1)
                if row["score"] != area or row["value"] != int(np.sign(area)):
                    raise ValueError("terminal labels disagree on score, ownership or perspective")
            if "gameId" in row:
                game_id, ply = row["gameId"], row.get("ply")
                if not isinstance(game_id, str) or not game_id or type(ply) is not int or ply < 0:
                    raise ValueError("expected a game id and nonnegative integer ply")
                if (game_id, ply) in named_positions:
                    raise ValueError("duplicate training position within a round")
                named_positions.add((game_id, ply))
                key = (0, game_id, ply)
            else:
                key = (1, "", offset)
            entries.append((key, offset, flags[0]))
        if not entries:
            raise ValueError(f"empty dataset: {path}")
        # Parallel games may finish in different orders. Fixed seeds must
        # sample the same positions from the regular and certified pools.
        entries.sort()
        self.offsets = [offset for _, offset, _ in entries]
        self.certified_offsets = [offset for _, offset, labeled in entries if labeled]
        self.info = {"file": path.name, "sha256": file_hash(path), "positions": len(self.offsets),
                     "labeledPositions": len(self.certified_offsets)}

    def read(self, offset):
        self.stream.seek(offset)
        return json.loads(self.stream.readline())


def sample_round(datasets, rng, certified=False):
    offsets = [d.certified_offsets if certified else d.offsets for d in datasets]
    if not any(offsets):
        offsets = [d.offsets for d in datasets]
    idx = int(rng.integers(sum(len(pool) for pool in offsets)))
    for dataset, pool in zip(datasets, offsets):
        if idx < len(pool):
            return dataset.read(pool[idx])
        idx -= len(pool)
    raise AssertionError("round sampler index out of range")


def loss_terms(net, batch, rows):
    out = net(batch)
    b, actions = batch.legal.shape
    target = np.zeros((b, actions), np.float32)
    policy_rows, valid, values, scores = [], [], [], []
    ownership = np.full((b, actions - 1), -100, dtype=np.int64)
    for i, row in enumerate(rows):
        n = len(row["board"])
        legal = set(row["legal"])
        for move, count in row["visits"]:
            if move not in legal or type(count) is not int or count < 0:
                raise ValueError("visit targets contain an illegal move or invalid count")
            target[i, move] += count  # pass = -1, also in mixed-size padded batches
        total = target[i].sum()
        if row.get("targetType") != "terminal-only":
            if total == 0:
                raise ValueError("position has no search visits")
            target[i] /= total
            policy_rows.append(i)
        if row["value"] is not None:
            valid.append(i)
            values.append(row["value"])
            scores.append(row["score"] / n)
            # Koala ownership order is absolute black / white / neutral.
            ownership[i, :n] = [(x + 2) % 3 for x in row["ownership"]]
    device = batch.x.device
    logits = out["policy_logits"].masked_fill(~batch.legal, -1e9)
    losses = {}
    if policy_rows:
        terms = -(torch.from_numpy(target).to(device) * logits.log_softmax(dim=-1)).sum(-1)
        losses["policy"] = (terms if len(policy_rows) == b else terms[policy_rows]).mean()
    if valid:
        losses["value"] = F.mse_loss(out["value"][valid], torch.tensor(values, device=device, dtype=torch.float32))
        losses["score"] = F.smooth_l1_loss(out["score"][valid], torch.tensor(scores, device=device))
        losses["ownership"] = F.cross_entropy(out["ownership"].transpose(1, 2), torch.from_numpy(ownership).to(device))
    return losses, len(valid)


def run(args, transform_sample=None):
    if args.steps <= 0 or args.batch_size <= 0 or args.lr <= 0 or args.recent_rounds < 1:
        raise ValueError("steps, batch size, learning rate and recent-round count must be positive")
    if not 0 < args.old_fraction < 1:
        raise ValueError("old-fraction must be between 0 and 1")
    if not 0 <= args.certified_fraction <= 1:
        raise ValueError("certified-fraction must be between 0 and 1")
    if len(set(p.resolve() for p in args.data)) != len(args.data):
        raise ValueError("duplicate dataset")
    fractions = getattr(args, "data_fractions", None)
    if fractions is not None and (len(fractions) != len(args.data) or min(fractions) <= 0
                                  or not np.isclose(sum(fractions), 1, atol=1e-9, rtol=0)):
        raise ValueError("one positive sampling fraction per dataset is required, summing to one")
    engine = Engine(args)
    opt = torch.optim.AdamW(engine.net.parameters(), lr=args.lr, weight_decay=1e-4)
    rng = np.random.default_rng(args.seed)
    previous = engine.checkpoint
    initial_steps = previous["steps"] if previous else 0
    if previous:
        opt.load_state_dict(previous["optimizer"])
        for group in opt.param_groups:
            group["lr"] = args.lr
        rng.bit_generator.state = previous["samplerState"]
    losses_sum, counts = {}, {}
    labeled = 0
    draws = [0] * len(args.data)
    start = time.perf_counter()
    if engine.device == "cuda":
        torch.cuda.reset_peak_memory_stats()
    with ExitStack() as stack:
        datasets, rotations = [], {}
        for path in args.data:
            graphs = json.loads(path.with_name("graphs.json").read_text(encoding="utf-8-sig"))
            for key, g in graphs.items():
                size = int(key)
                engine.register(size, g["neighbors"])
                candidate = cube_rotations(g["points"], g["neighbors"])
                if size in rotations and rotations[size] != candidate:
                    raise ValueError("rounds disagree on point ordering")
                rotations[size] = candidate
            datasets.append(Dataset(path, stack))
        old, recent = datasets[:-args.recent_rounds], datasets[-args.recent_rounds:]
        engine.net.train()
        for _ in range(args.steps):
            rows = []
            for _ in range(args.batch_size):
                if fractions is None:
                    pool = old if old and rng.random() < args.old_fraction else recent
                else:
                    index = int(rng.choice(len(datasets), p=fractions))
                    draws[index] += 1
                    pool = [datasets[index]]
                row = sample_round(pool, rng, rng.random() < args.certified_fraction)
                rotation = int(rng.integers(24))
                if transform_sample is not None:
                    row = transform_sample(row, rotation)
                rows.append(rotate(row, rotations[row["size"]][rotation]))
            batch = engine.encode([r["size"] for r in rows], rows)
            losses, certified = loss_terms(engine.net, batch, rows)
            weights = {"policy": 1., "value": 1., "score": .5, "ownership": .5}
            loss = sum(weights[name] * v for name, v in losses.items())
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(engine.net.parameters(), 1., error_if_nonfinite=True)
            opt.step()
            labeled += certified
            for name, v in losses.items():
                count = sum(r.get("targetType") != "terminal-only" for r in rows) if name == "policy" else certified
                losses_sum[name] = losses_sum.get(name, 0.) + float(v.detach()) * count
                counts[name] = counts.get(name, 0) + count
    metrics = {"steps": args.steps, "totalSteps": initial_steps + args.steps, "batchSize": args.batch_size,
               "seed": args.seed, "lr": args.lr, "device": engine.device, "torch": str(torch.__version__),
               "numpy": np.__version__, "origin": engine.origin, "sampled": args.steps * args.batch_size,
               "sampledTerminalLabels": labeled, "datasets": [d.info for d in datasets], "rotations": 24,
               "recentRounds": args.recent_rounds, "oldFraction": args.old_fraction,
               "certifiedFraction": args.certified_fraction,
               "dataFractions": fractions, "drawsByDataset": draws if fractions is not None else None,
               "sampledPolicyTargets": counts.get("policy", 0),
               "loss": {name: total / counts[name] for name, total in losses_sum.items()},
               "seconds": time.perf_counter() - start,
               "peakGpuAllocatedBytes": torch.cuda.max_memory_allocated() if engine.device == "cuda" else 0,
               "peakGpuReservedBytes": torch.cuda.max_memory_reserved() if engine.device == "cuda" else 0}
    geometry = {**(previous["geometry"] if previous else {}), **engine.geometry()}
    checkpoint = {"format": FORMAT, "cfg": engine.cfg, "origin": engine.origin, "steps": metrics["totalSteps"],
                  "state_dict": engine.net.state_dict(), "optimizer": opt.state_dict(), "metrics": metrics,
                  "samplerState": rng.bit_generator.state, "geometry": geometry}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=args.out.parent, suffix=".pt", delete=False) as stream:
        temp = Path(stream.name)
    try:
        torch.save(checkpoint, temp)
        check = torch.load(temp, map_location="cpu", weights_only=True)
        engine.net.load_state_dict(check["state_dict"], strict=True)
        os.replace(temp, args.out)
    finally:
        temp.unlink(missing_ok=True)
    return {**metrics, "checkpoint": str(args.out), "sha256": file_hash(args.out)}


if __name__ == "__main__":
    parser = model_args(argparse.ArgumentParser(description=__doc__))
    parser.add_argument("--data", type=Path, nargs="+", required=True, help="samples.jsonl, oldest round first")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--data-fractions", type=float, nargs="+", help="fixed sampling probabilities in dataset order")
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--steps", type=int, default=64)
    parser.add_argument("--lr", type=float, default=0.0002)
    parser.add_argument("--recent-rounds", type=int, default=3)
    parser.add_argument("--old-fraction", type=float, default=.2)
    parser.add_argument("--certified-fraction", type=float, default=.25,
                        help="probability of requesting a certified sample within the chosen replay window")
    print(json.dumps(run(parser.parse_args()), ensure_ascii=True, allow_nan=False))
