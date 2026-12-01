"""Paired continuation training: replace a fixed quota of ordinary draws by deep root targets."""
from argparse import ArgumentParser, Namespace
from collections import Counter
from contextlib import ExitStack
import json
from pathlib import Path

import numpy as np
import torch

from model import file_hash
from train import Dataset, run, sample_round

PARENT_SHA = "9a6f5bc97d1a79fa6f59ca0b293c83cfa632964c07c61926c462baf1bc6920ce"
STEPS, BATCH = 512, 32
SAMPLES = STEPS * BATCH
QUOTA = round(.03 * SAMPLES)
SEED = 166103


def save(path, data):
    temp = path.with_suffix(".partial")
    temp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def simulate(inputs, checkpoint, roots):
    natural = np.random.default_rng()
    natural.bit_generator.state = torch.load(checkpoint, map_location="cpu", weights_only=True)["samplerState"]
    sequence = []
    with ExitStack() as stack:
        datasets = [Dataset(p, stack) for p in inputs]
        for i in range(SAMPLES):
            row = sample_round(datasets, natural, natural.random() < .25)
            sequence.append((row["gameId"], row["ply"], int(natural.integers(24))))
    natural_counts = Counter(game for game, _, _ in sequence if game in roots)
    ordinary = [i for i, (game, _, _) in enumerate(sequence) if game not in roots]
    extra = QUOTA - natural_counts.total()
    assert 0 <= extra <= len(ordinary)
    allocation = np.random.default_rng(SEED)
    slots = sorted(allocation.choice(ordinary, size=extra, replace=False).tolist())
    counts = Counter({key: natural_counts[key] for key in sorted(roots)})
    replacements = {}
    for index in slots:
        minimum = min(counts.values())
        tied = [key for key, count in counts.items() if count == minimum]
        choice = tied[int(allocation.integers(len(tied)))]
        replacements[index] = choice
        counts[choice] += 1
    assert counts.total() == QUOTA and min(counts.values()) >= 1
    return sequence, replacements


def train_arm(arm, args, sequence, replacements, roots, result_dir):
    position = 0
    draws = Counter()
    distinct_roots = Counter()
    with (result_dir / (arm + "-draws.jsonl")).open("w", encoding="utf-8", newline="\n") as trace:
        def select(row, rotation):
            nonlocal position
            game, ply = row["gameId"], row["ply"]
            assert sequence[position] == (game, ply, rotation)
            if arm == "candidate" and position in replacements:
                row = roots[replacements[position]]
            chosen = row["gameId"]
            draws[row["source"]] += 1
            if chosen in roots:
                distinct_roots[chosen] += 1
            trace.write(json.dumps([position, game, ply, chosen, row["ply"], rotation], separators=(",", ":")) + "\n")
            position += 1
            return row
        metrics = run(args, select)
    assert position == SAMPLES
    save(result_dir / (arm + "-training.json"), {**metrics, "sampledSources": draws,
         "deepRootDraws": distinct_roots.total(), "distinctDeepRoots": len(distinct_roots),
         "drawCountsByDeepRoot": distinct_roots})


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--koala", type=Path, default=Path("../cube-room/outputs/koala-m1"))
    parser.add_argument("--run", type=Path, default=Path("training-runs/m2-round6"))
    opts = parser.parse_args()
    r = opts.run
    parent = r.parent/"m2-round5/candidate.pt"
    assert file_hash(parent) == PARENT_SHA
    root_file = r/"roots/training.jsonl"
    inputs = [r/"empty/samples.jsonl", r/"roots/samples.jsonl", root_file]
    rows = [json.loads(s) for s in root_file.read_text(encoding="utf-8").splitlines() if s]
    roots = {row["gameId"]: row for row in rows}
    assert len(roots) == len(rows) == 150 and all(sum(n for _, n in row["visits"]) == 384 for row in rows)
    assert all(row["value"] is None for row in rows)
    assert json.loads((r/"empty-audit.json").read_text(encoding="utf-8-sig"))["games"] == 400
    assert (r/"roots/audit.json").is_file()
    sequence, replacements = simulate(inputs, parent, roots)
    save(r/"sampler-plan.json", {"parent": PARENT_SHA, "steps": STEPS, "batch": BATCH,
         "samplingFraction": .03, "quota": QUOTA, "seed": SEED, "certifiedFraction": .25,
         "replacements": replacements, "inputs": {p.relative_to(r).as_posix(): file_hash(p) for p in inputs}})
    for arm in ("control", "candidate"):
        args = Namespace(koala=opts.koala, checkpoint=parent, data=inputs, init="koala", steps=STEPS,
                         batch_size=BATCH, recent_rounds=3, lr=.00006, old_fraction=.2, certified_fraction=.25,
                         seed=SEED, device="cuda", out=r/(arm+".pt"))
        train_arm(arm, args, sequence, replacements, roots, r)
        print("Completed", arm, flush=True)


if __name__ == "__main__":
    main()
