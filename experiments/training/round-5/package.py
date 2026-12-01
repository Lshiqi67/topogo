"""Build and verify the two data archives for the m2-round5 GitHub release."""

import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import zipfile


REPO = Path(__file__).resolve().parents[3]
ASSETS = {4: "m2-round4-records.zip", 5: "m2-round5.zip"}
GITHUB = "https://github.com/Lshiqi67/topogo"
MANIFEST = "MANIFEST.sha256"
CHUNK = 1024 * 1024


def digest(stream):
    sha = hashlib.sha256()
    while chunk := stream.read(CHUNK):
        sha.update(chunk)
    return sha.hexdigest()


def check_files(run, pattern, expected):
    files = list(run.glob(pattern))
    if len(files) != expected or any(not f.is_file() or not f.stat().st_size for f in files):
        raise ValueError(f"{run.name}/{pattern}: expected {expected} non-empty files, found {len(files)}")


def collect(run, number):
    if number == 4:
        published = json.loads((REPO / "experiments/results/m2-round4.json").read_text(encoding="utf-8"))
        for name in ("batch1", "batch2"):
            check_files(run, f"{name}/records/game-*.json", 100)
            for filename in ("graphs.json", "samples.jsonl", "summary.json"):
                check_files(run, f"{name}/{filename}", 1)
        for batch in published["batches"]:
            name = f"batch{batch['stage']}"
            with (run / name / "samples.jsonl").open("rb") as stream:
                if digest(stream) != batch["dataHashes"][-1]:
                    raise ValueError(f"{name}: sample hash differs from the fourth-round report")
        for name, count in (("batch1-arena", 40), ("batch2-arena", 40), ("confirmation", 60)):
            check_files(run, f"{name}/pair-*.json", count)
            check_files(run, f"{name}/result.json", 1)
        results = {f"batch{b['stage']}-arena": b["selection"] for b in published["batches"]}
        results["confirmation"] = published["confirmation"]
        for name, expected in results.items():
            saved = json.loads((run / name / "result.json").read_text(encoding="utf-8"))
            if saved["results"] != expected["results"]:
                raise ValueError(f"{name}: game outcomes differ from the fourth-round report")
    else:
        for pattern, count in (
            ("empty/records/game-*.json", 400),
            ("branches/records/root-*.json", 60), ("branches/sources/*.json", 30),
            ("late-games/pair-*.json", 40), ("arena/control/pair-*.json", 40),
            ("arena/candidate/pair-*.json", 40), ("arena/confirmation/pair-*.json", 120),
            ("control.pt", 1), ("candidate.pt", 1),
        ):
            check_files(run, pattern, count)
        for name in ("control-training.json", "candidate-training.json", "empty-audit.json",
                     "empty/summary.json", "empty/samples.jsonl", "empty/graphs.json",
                     "branches/roots.json", "branches/training.jsonl", "branches/audit.json", "branches/optimizer-draws.json",
                     "prepared/plan.json", "late-seeds.json", "late-games/result.json", "arena/audit.json",
                     "arena/confirmation/result.json", "arena/selection.json", "arena/protocol.json",
                     "diagnostics/summary.json", "diagnostics/README.md", "web-benchmark.json"):
            check_files(run, name, 1)
        plan = json.loads((run / "prepared/plan.json").read_text(encoding="utf-8"))
        for dataset in plan["datasets"]:
            with (run / dataset["file"]).open("rb") as stream:
                if digest(stream) != dataset["sha256"]:
                    raise ValueError(f"Prepared dataset changed: {dataset['file']}")
        bench = json.loads((run / "web-benchmark.json").read_text(encoding="utf-8"))
        for name in ("control", "candidate"):
            trained = json.loads((run / (name + "-training.json")).read_text(encoding="utf-8"))
            with (run / (name + ".pt")).open("rb") as stream:
                if not (digest(stream) == trained["sha256"] == bench["models"][name]["checkpointSha256"]):
                    raise ValueError(f"{name}: checkpoint mismatch in training log or benchmark export")

    files = {}
    for path in run.rglob("*"):
        if not path.is_file():
            continue
        key = path.relative_to(run).as_posix()
        if key in {"ARCHIVE.txt", MANIFEST} or key.startswith("koala/"):
            continue
        if number == 4 and key in {"batch1.pt", "batch2.pt", "publish-commit.json",
                                   "publish-tree.json", "release-notes.md"}:
            continue
        if path.suffix not in {".json", ".jsonl", ".pt", ".mjs", ".py", ".ps1", ".md", ".txt", ".log"}:
            raise ValueError(f"Unexpected file in run directory: {key}")
        if path.suffix == ".pt" and key not in {"candidate.pt", "control.pt"}:
            raise ValueError(f"Unexpected extra checkpoint: {key}")
        files[key] = path
    if number == 5:
        for name in ("LICENSE", "NOTICE"):
            files[f"koala/{name}"] = REPO / "assets" / "koala" / name
    return files


def archive_note(number):
    baseline = f"{GITHUB}/releases/download/m2-round4/batch2.pt"
    if number == 4:
        body = ("The batch1 and batch2 directories contain all 200 self-play records, graphs,\n"
                "samples and summaries. The two selection arenas and confirmation contain\n"
                "140 game records. The original checkpoints are in the m2-round4 release.\n"
                f"Original report: {GITHUB}/blob/m2-round4/experiments/m2-round4.md\n")
    else:
        body = ("empty/ contains 400 fresh games. branches/ includes the 30 source games,\n"
                "60 continuations, root searches, training data and audit. late-games/\n"
                "contains 40 training games. prepared/ contains derived training inputs.\n"
                "arena/ contains the separate 80 selection and 120 confirmation games.\n"
                "control.pt and candidate.pt are the two trained checkpoints.\n"
                "Obtain m2-round4-records.zip from the same release for branch selection.\n"
                f"Report, commands and source: {GITHUB}/blob/m2-round5/experiments/training/round-5/report.md\n")
    return (f"TopoGo M2 round {number}. Extract under training-runs/ in the repository.\n\n"
            + body + f"cube 4.2 baseline: {baseline}\n"
            + "MANIFEST.sha256 lists SHA-256 digests relative to this directory.\n").encode("utf-8")


def entry(name):
    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    return info


def verify(path, number):
    folder = f"m2-round{number}/"
    with zipfile.ZipFile(path) as archive:
        manifest = archive.read(folder + MANIFEST).decode("utf-8")
        entries = archive.namelist()
        listed = [line.split("  ", 1) for line in manifest.splitlines()]
        members = [folder + name for _, name in listed]
        if len(entries) != len(set(entries)) or sorted(entries) != sorted(members + [folder + MANIFEST]):
            raise ValueError(f"{path.name}: archive contents differ from manifest")
        for (expected, _), member in zip(listed, members):
            with archive.open(member) as stream:
                if digest(stream) != expected:
                    raise ValueError(f"{path.name}: SHA-256 mismatch for {member}")


def build(runs, out, number):
    run = runs / f"m2-round{number}"
    files = collect(run, number)
    target = out / ASSETS[number]
    with tempfile.TemporaryDirectory(dir=out) as staging:
        temp = Path(staging) / target.name
        hashes = {}
        with zipfile.ZipFile(temp, "w") as archive:
            note = archive_note(number)
            archive.writestr(entry(run.name + "/ARCHIVE.txt"), note)
            hashes["ARCHIVE.txt"] = hashlib.sha256(note).hexdigest()
            for name, path in sorted(files.items()):
                sha = hashlib.sha256()
                with path.open("rb") as source, archive.open(entry(run.name + "/" + name), "w") as dest:
                    while chunk := source.read(CHUNK):
                        sha.update(chunk)
                        dest.write(chunk)
                hashes[name] = sha.hexdigest()
            manifest = "".join(f"{value}  {name}\n" for name, value in sorted(hashes.items()))
            archive.writestr(entry(f"{run.name}/{MANIFEST}"), manifest.encode("utf-8"))
        verify(temp, number)
        temp.replace(target)
    print(f"{target.name}: verified {len(hashes)} files")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=Path, default=REPO / "training-runs")
    parser.add_argument("--out", type=Path, help="output directory (default: RUNS/release-m2-round5)")
    parser.add_argument("--round", type=int, choices=(4, 5), help="build one archive (default: both)")
    parser.add_argument("--verify", action="store_true", help="check both published ZIPs and SHA256SUMS.txt")
    args = parser.parse_args()
    runs = args.runs.resolve()
    out = (args.out or (runs / "release-m2-round5")).resolve()
    numbers = (args.round,) if args.round else tuple(ASSETS)
    if args.verify and args.round:
        parser.error("--verify checks both archives together")
    for number in ASSETS:
        if out.is_relative_to(runs / f"m2-round{number}"):
            parser.error("output must be outside both source directories")
    out.mkdir(parents=True, exist_ok=True)
    for number in numbers:
        if args.verify:
            verify(out / ASSETS[number], number)
        else:
            build(runs, out, number)
    if all((out / name).is_file() for name in ASSETS.values()):
        lines = []
        for name in ASSETS.values():
            with (out / name).open("rb") as stream:
                lines.append(f"{digest(stream)}  {name}\n")
        checksum = out / "SHA256SUMS.txt"
        contents = "".join(lines).encode("ascii")
        if args.verify:
            if contents != checksum.read_bytes():
                raise ValueError("SHA256SUMS.txt differs from the ZIP contents")
            print("Both archive hashes and every archived file verified.")
        else:
            with tempfile.TemporaryDirectory(dir=out) as staging:
                checked = Path(staging) / checksum.name
                checked.write_bytes(contents)
                checked.replace(checksum)
        print(contents.decode("ascii"), end="")


if __name__ == "__main__":
    main()
