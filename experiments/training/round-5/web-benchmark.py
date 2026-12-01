"""Time the shipped 98-point Web Worker offline. Requires torch, numpy, wasmtime and playwright."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
from statistics import median
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright


REPO = Path(__file__).resolve().parents[3]
TURNS = (("black", 0), ("white", 16), ("black", 36), ("white", 56), ("black", 80), ("white", 98))
RUN_MOVE = """async ({name, moves}) => {
  const {workerSource,asset} = window.models[name];
  const start = performance.now();
  const url = URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  try {
    return await new Promise((resolve,reject) => {
      const timeout = setTimeout(() => reject(new Error('Worker timed out')), 120000);
      worker.onmessage = ({data}) => {
        clearTimeout(timeout);
        if (data.error) reject(new Error(data.error));
        else resolve({move:data.move, elapsedMs:performance.now()-start});
      };
      worker.onerror = error => { clearTimeout(timeout); reject(new Error(error.message)); };
      worker.postMessage({asset,moves});
    });
  } finally { worker.terminate(); }
}"""


def asset_json(file):
    value = file.read_text(encoding="utf-8").split("globalThis.topogoCubeWeights=", 1)[1]
    return json.loads(value.strip().removesuffix(";"))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_positions():
    positions = []
    for color, ply in TURNS:
        filename = f"m2-round4-confirmation-09-{color}.json"
        source = (REPO / "experiments/results" / filename).read_bytes()
        record = json.loads(source)
        assert record["size"] == 5 and not record["setup"] and len(record["moves"]) > ply
        positions.append({"source": filename, "sourceSha256": sha(source),
                          "ply": ply, "moves": record["moves"][:ply]})
    return positions


def stage_models(page, checkpoints, temp):
    html = (REPO / "index.html").read_text(encoding="utf-8")
    worker = re.search(r'<script type="text/plain" id="cube-worker-source">(.*?)</script>', html, re.S)[1]
    registry = (REPO / "src/cube-model-version.mjs").read_text(encoding="utf-8").strip().removeprefix("export ")
    assert worker.count(registry) == 1 and "history,evaluate,visits:96" in worker
    release = asset_json(REPO / "assets/cube-4.2.js")
    metadata = {}
    for name, ck in checkpoints.items():
        base = sha(ck.read_bytes()) == release["checkpointSha256"]
        round_label = ck.parent.name.replace("m2-round", "M2 R")
        version = "cube 4.2" if base else f"{round_label} {name}"
        export = temp / (name + ".js")
        subprocess.run([sys.executable, str(REPO / "training/export-web.py"), str(ck), str(export),
                        "--version", version], check=True)
        asset = asset_json(export)
        if base and asset != release:
            raise ValueError("Re-exported cube 4.2 differs from the deployed asset")
        assert asset["checkpointSha256"] == sha(ck.read_bytes()) and asset["kernel"] == release["kernel"]
        registry_entry = {k: asset[k] for k in ("version", "steps", "checkpointSha256")}
        registry_entry["asset"] = export.name
        source = worker if base else worker.replace(registry, "const cubeModel=" + json.dumps(registry_entry) + ";")
        (temp / (name + "-worker.js")).write_text(source, encoding="utf-8")
        page.evaluate("([name,model]) => {window.models[name]=model}", [name, {"asset": asset, "workerSource": source}])
        metadata[name] = {**registry_entry, "exportBytes": export.stat().st_size,
                          "exportSha256": sha(export.read_bytes()), "workerSha256": sha(source.encode())}
    return metadata


def cpu_name():
    if os.name == "nt":
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as key:
            return winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
    return platform.processor() or platform.machine()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, default=REPO / "training-runs/m2-round5")
    parser.add_argument("--channel", default="msedge", help="Playwright desktop Chromium channel")
    parser.add_argument("--background", default="unspecified", help="other work running on this machine")
    parser.add_argument("--parent-checkpoint", type=Path, help="override the baseline weights")
    parser.add_argument("--parent-name", default="cube42", help="baseline label in the results")
    args = parser.parse_args()
    run = args.run.resolve()
    if args.parent_name in ("control", "candidate"):
        parser.error("choose a baseline name distinct from the two candidates")
    names = (args.parent_name, "control", "candidate")
    checkpoints = {args.parent_name: args.parent_checkpoint or run.parent/"m2-round4/batch2.pt",
                   "control": run/"control.pt", "candidate": run/"candidate.pt"}
    positions = read_positions()
    with tempfile.TemporaryDirectory(dir=run.parent) as temp, sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel, headless=True)
        try:
            page = browser.new_page(offline=True)
            page.evaluate("window.models={}")
            models = stage_models(page, checkpoints, Path(temp))
            warmups, timed = [], []
            for i, position in enumerate([positions[0], *positions]):
                order = names if i == 0 else names[(i-1)%3:] + names[:(i-1)%3]
                for name in order:
                    trial = page.evaluate(RUN_MOVE, {"name": name, "moves": position["moves"]})
                    if not isinstance(trial["move"], int) or not -1 <= trial["move"] < 98:
                        raise ValueError(f"{name}: invalid worker reply {trial}")
                    row = {"model": name, "position": max(0, i-1), **trial}
                    (timed if i else warmups).append(row)
                    print(f"{name:9s} ply {position['ply']:2d}: {trial['elapsedMs']:.0f} ms", flush=True)
            result = {"schema": "topogo-offline-web-benchmark/1",
                      "environment": {"channel": args.channel, "browserVersion": browser.version,
                                      "userAgent": page.evaluate("navigator.userAgent"), "offline": True,
                                      "headless": True, "platform": platform.platform(), "cpu": cpu_name(),
                                      "logicalCpus": os.cpu_count(), "background": args.background},
                      "method": {"visits": 96, "boardSize": 5, "points": 98,
                                 "clock": "performance.now() from new blob worker to receipt of move",
                                 "includes": "worker creation, asset message, history replay, WASM initialization and PUCT",
                                 "excludes": "asset download, page loading, UI rendering",
                                 "schedule": "one warm-up per model, then rotate arm order across six matched positions"},
                      "models": models, "positions": positions, "warmups": warmups, "timed": timed,
                      "medianMs": {m: median(row["elapsedMs"] for row in timed if row["model"] == m) for m in names}}
        finally:
            browser.close()
    (run / "web-benchmark.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(result["medianMs"])


if __name__ == "__main__":
    main()
