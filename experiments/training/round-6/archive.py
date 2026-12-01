"""Export the round-six ledger and build a verified archive including every raw experiment file."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import shutil
import zipfile


HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
RUN = REPO / "training-runs/m2-round6"
OUT = RUN.parent / "release-m2-round6"
ZIP = OUT / "m2-round6.zip"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha(stream):
    return hashlib.file_digest(stream, "sha256").hexdigest()


def checksum(path):
    with path.open("rb") as stream:
        return sha(stream)


def trace_audit():
    plan = read(RUN/"sampler-plan.json")
    meta = {name: read(RUN/(name+"-training.json")) for name in ("control", "candidate")}
    for name, data in meta.items():
        assert data["sha256"] == checksum(RUN/(name+".pt"))
    root_ids = {json.loads(s)["gameId"] for s in (RUN/"roots/training.jsonl").read_text().splitlines() if s}
    counts = {name: Counter() for name in meta}
    swapped = 0
    with (RUN/"control-draws.jsonl").open() as af, (RUN/"candidate-draws.jsonl").open() as bf:
        for i, (a_raw, b_raw) in enumerate(zip(af, bf, strict=True)):
            a, b = json.loads(a_raw), json.loads(b_raw)
            assert i == a[0] == b[0] and a[:3] == b[:3] and a[-1] == b[-1] and a[1:3] == a[3:5]
            if str(i) in plan["replacements"]:
                assert a[3] not in root_ids and b[3] in root_ids and b[3] == plan["replacements"][str(i)]
                swapped += 1
            else:
                assert a == b
            for arm, row in [("control", a), ("candidate", b)]:
                if row[3] in root_ids:
                    counts[arm][row[3]] += 1
    assert i + 1 == 16384 and swapped == len(plan["replacements"])
    for arm, count in counts.items():
        assert dict(count) == meta[arm]["drawCountsByDeepRoot"]
    assert counts["candidate"].total() == plan["quota"] and len(counts["candidate"]) == len(root_ids) == 150
    return {"slotsPerArm": i+1, "samePositionAndRotation": i+1-swapped, "replaced": swapped,
            "rootDraws": {name: d.total() for name, d in counts.items()},
            "distinctRoots": {name: len(d) for name, d in counts.items()}}


def ledger():
    data = {"samplingAudit": trace_audit()}
    for key, path in {"empty":"empty-audit","roots":"roots/audit","arena":"arena/audit",
                      "terminal":"arena/terminal/summary","midgame":"midgame/summary",
                      "scoreSearch":"score-search/audit","web":"web-benchmark"}.items():
        data[key] = read(RUN/(path+".json"))
    for stage, expected in [("direct", 40), ("confirmation", 120)]:
        folder = RUN/"arena"/stage
        results = read(folder/"result.json")
        assert len(results["results"]) == len(list(folder.glob("pair-*.json"))) == expected
        data[stage+"Games"] = results
    data["scoreGames"] = read(RUN/"score-search/matches.json")
    data["weights"] = {arm: read(RUN/(arm+"-training.json"))["sha256"] for arm in ("control","candidate")}
    for c, color in [(1,"black"),(2,"white")]:
        shutil.copyfile(RUN/"arena/confirmation"/f"pair-1-{c}.json",HERE/f"first-opening-{color}.json")
    (HERE/"results.json").write_text(json.dumps(data, indent=2)+"\n", encoding="utf-8", newline="\n")


def verify(path):
    prefix = RUN.name+"/"
    with zipfile.ZipFile(path) as z:
        lines = z.read(prefix+"MANIFEST.sha256").decode("utf-8").splitlines()
        expected = {prefix+name: h for h, name in (s.split("  ",1) for s in lines)}
        assert len(lines)+1 == len(z.namelist()) and set(z.namelist()) == set(expected)|{prefix+"MANIFEST.sha256"}
        for name, h in expected.items():
            with z.open(name) as stream:
                assert h == sha(stream), name


def build():
    ledger()
    OUT.mkdir(exist_ok=True)
    files = {f.relative_to(RUN).as_posix(): f for f in RUN.rglob("*") if f.is_file()}
    assert all(p.suffix in {".json",".pt",".jsonl",".log",".md",".txt"} for p in files.values())
    for f in ["NOTICE","LICENSE"]:
        files["koala/"+f] = REPO/"assets/koala"/f
    prefix = RUN.name+"/"
    tmp = ZIP.with_suffix(".partial")
    lines = []
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for name, f in sorted(files.items()):
            z.write(f, prefix+name)
            lines.append(checksum(f)+"  "+name+"\n")
        z.writestr(prefix+"MANIFEST.sha256","".join(lines).encode("utf-8"))
    verify(tmp)
    tmp.replace(ZIP)
    (OUT/"SHA256SUMS.txt").write_text(checksum(ZIP)+"  "+ZIP.name+"\n", encoding="ascii", newline="\n")
    print(len(files), "files;", ZIP.stat().st_size, "bytes;", checksum(ZIP))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify",type=Path,help="verify the file manifest in a downloaded ZIP")
    args = parser.parse_args()
    if args.verify:
        verify(args.verify)
        print("All file hashes verified.", checksum(args.verify))
    else:
        build()
