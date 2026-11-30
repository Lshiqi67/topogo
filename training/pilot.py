"""Reproducible paired 98-point self-play pilot. Run from any working directory."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent


def as_json(path, value):
    path.with_suffix(".tmp").write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    path.with_suffix(".tmp").replace(path)


def run(argv, log=None):
    command = list(map(str, argv))
    if log is None:
        subprocess.run(command, cwd=ROOT, check=True)
    else:
        with tempfile.NamedTemporaryFile(dir=log.parent, suffix=".partial", delete=False) as stream:
            partial = Path(stream.name)
            subprocess.run(command, cwd=ROOT, check=True, stdout=stream)
        json.loads(partial.read_text(encoding="utf-8"))
        partial.replace(log)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--koala", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto")
    parser.add_argument("--games", type=int, default=100, help="games per initialization")
    parser.add_argument("--endgames", type=int, default=24, help="included curriculum starts per initialization")
    parser.add_argument("--visits", type=int, default=8)
    parser.add_argument("--eval-visits", type=int, default=32)
    parser.add_argument("--parallel", type=int, default=32)
    parser.add_argument("--max-plies", type=int, default=196)
    parser.add_argument("--steps", type=int, default=160)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--seed", type=int, default=67)
    parser.add_argument("--opening-seed", type=int, default=6701)
    args = parser.parse_args()
    if min(args.games, args.visits, args.eval_visits, args.steps, args.parallel, args.max_plies, args.batch_size) < 1:
        parser.error("counts must be positive")
    if not 0 <= args.endgames <= args.games:
        parser.error("endgames must be between zero and games")
    src = args.koala.resolve()
    checkpoint = src / "results/universal/champion.pt"
    if not checkpoint.is_file():
        parser.error("missing Koala checkout and results/universal/champion.pt")
    out = args.out.resolve()
    config = {k: v for k, v in vars(args).items() if k not in ["koala", "out"]}
    config.update(koala=str(src), python=sys.executable, lr=0.00015, certifiedFraction=0.25,
                  weightSha256=hashlib.sha256(checkpoint.read_bytes()).hexdigest())
    out.mkdir(parents=True, exist_ok=True)
    configuration = out / "pilot-config.json"
    if configuration.exists():
        if config != json.loads(configuration.read_text(encoding="utf-8")):
            parser.error("output belongs to a different configuration; choose a new directory")
    elif any(out.iterdir()):
        parser.error("output already contains other work; choose a new directory")
    else:
        as_json(configuration, config)
    op = out / "openings.json"
    if not op.exists():
        run(["node", "training/openings.mjs", "--out", op, "--size", 5, "--games", args.games,
             "--endgames", args.endgames, "--seed", args.opening_seed])
    for arm in ["koala", "random"]:
        dest = out / (arm + "-games")
        options = ["--koala", src, "--init", arm, "--device", args.device, "--seed", args.seed]
        if not dest.exists():
            # Publish only a complete dataset; a failed attempt stays available for inspection.
            attempt = Path(tempfile.mkdtemp(prefix=arm+"-", dir=out)) / "games"
            run(["node", "training/selfplay.mjs", *options, "--python", sys.executable,
                 "--out", attempt, "--openings", op, "--size", 5, "--games", args.games,
                 "--visits", args.visits, "--parallel", args.parallel, "--max-plies", args.max_plies])
            attempt.rename(dest)
            attempt.parent.rmdir()
        run(["node", "training/audit.mjs", dest, args.visits], out / (arm + "-audit.json"))
        weights = out / (arm + ".pt")
        metrics = out / (arm + "-training.json")
        if not (weights.is_file() and metrics.is_file() and metrics.stat().st_size):
            run([sys.executable, "training/train.py", *options, "--data", dest/"samples.jsonl", "--out", weights,
                 "--steps", args.steps, "--batch-size", args.batch_size, "--lr", config["lr"],
                 "--certified-fraction", config["certifiedFraction"]], metrics)
        run(["node", "training/evaluate.mjs", *options, "--python", sys.executable, "--checkpoint", weights,
             "--visits", args.eval_visits, "--out", out/(arm+"-evaluation.json")])
        print(f"{arm}: saved games, audited samples, checkpoint and independent evaluation", flush=True)
    run(["node", "training/summarize.mjs", out], out / "pilot-report.json")
    print(out, flush=True)


if __name__ == "__main__":
    main()
