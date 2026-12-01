"""Replay the saved optimizer sampler and measure exposure to the branch dataset."""
import json
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import torch

from train import Dataset, sample_round

run = Path("training-runs/m2-round5")
output = run / "branches" / "optimizer-draws.json"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sampler(path):
    return torch.load(path, map_location="cpu", weights_only=True)["samplerState"]


def main():
    metadata = read(run / "candidate-training.json")
    plan = read(run / "prepared" / "plan.json")
    root_ids = [r["id"] for r in read(run / "branches" / "roots.json")["roots"]]
    root_draws = Counter(dict.fromkeys(root_ids, 0))
    arm_draws = Counter()
    distinct = set()
    rng = np.random.default_rng()
    rng.bit_generator.state = sampler(run.parent / "m2-round4" / "batch2.pt")
    source_counts = [0] * len(plan["datasets"])
    with ExitStack() as stack:
        datasets = [Dataset(run / d["file"], stack) for d in plan["datasets"]]
        assert [d.info for d in datasets] == metadata["datasets"]
        for _ in range(metadata["sampled"]):
            index = int(rng.choice(len(datasets), p=metadata["dataFractions"]))
            source_counts[index] += 1
            row = sample_round([datasets[index]], rng, rng.random() < metadata["certifiedFraction"])
            rng.integers(metadata["rotations"])  # One rotation draw for every optimizer sample.
            if row["source"] == "root-search":
                root_draws[row["gameId"]] += 1
            elif row["source"] == "paired-branch":
                arm_draws[row["gameId"]] += 1
                distinct.add((row["gameId"], row["ply"]))
    assert source_counts == metadata["drawsByDataset"]
    assert rng.bit_generator.state == sampler(run / "candidate.pt")
    result = {"schema": "topogo-round5-branch-optimizer-draws/1", "model": metadata["sha256"],
              "optimizerSamplerStateMatched": True, "drawsByDataset": source_counts,
              "rootDraws": sum(root_draws.values()), "distinctRootsDrawn": sum(n > 0 for n in root_draws.values()),
              "rootDrawsById": dict(root_draws), "continuationDraws": sum(arm_draws.values()),
              "distinctContinuationPositions": len(distinct), "continuationDrawsByArm": dict(sorted(arm_draws.items()))}
    output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(result["rootDraws"], "deep root draws;", result["distinctRootsDrawn"], "distinct roots")


if __name__ == "__main__":
    main()
