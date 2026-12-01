"""Export the public match ledger and matched-opening win-rate interval."""
import json
from pathlib import Path
import shutil

import numpy as np


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


report = Path(__file__).resolve().parent
run = report.parents[2] / "training-runs" / "m2-round5"
arena = run / "arena"
audit = read(arena / "audit.json")
matches = {}
for stage in ("control", "candidate", "confirmation"):
    data = read(arena / stage / "result.json")
    matches[stage] = {"base": data["base"], "candidate": data["candidate"],
                      "openingPrefixes": data["starts"], "games": data["results"]}

# Resample independent openings, retaining their colour pairs and unresolved games.
rows = matches["confirmation"]["games"]
pairs = sorted({r["pair"] for r in rows})
totals = []
for pair in pairs:
    games = [r for r in rows if r["pair"] == pair]
    assert sorted(g["color"] for g in games) == [1, 2]
    totals.append([sum(g["color"] == g["winner"] for g in games),
                   sum(g["winner"] in (1, 2) for g in games)])
rng = np.random.default_rng(514770)
draws = np.asarray(totals)[rng.integers(len(pairs), size=(20000, len(pairs)))].sum(axis=1)
rates = draws[draws[:, 1] > 0]
interval = np.quantile(rates[:, 0] / rates[:, 1], [.025, .975]).tolist()
result = {"board": "98-point 5x5 cube", "referee": 2, "visits": 96, "audit": audit,
          "confirmationDecidedWinRateInterval": {"method": "paired-opening percentile bootstrap",
              "seed": 514770, "draws": len(draws), "confidence": 0.95, "interval": interval},
          "matchResults": matches, "training": {arm: read(run / (arm + "-training.json"))
              for arm in ("control", "candidate")},
          "diagnostics": read(run / "diagnostics" / "summary.json")}
(report / "results.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
for color, name in [(1, "black"), (2, "white")]:
    shutil.copyfile(arena / "confirmation" / f"pair-1-{color}.json", report / f"first-opening-{name}.json")
print("95% paired opening interval:", *interval)
