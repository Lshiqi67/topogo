"""Export the 98-point match network. Requires torch, numpy and wasmtime."""
import argparse
import base64
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from wasmtime import wat2wasm

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("checkpoint", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--version", required=True)
args = parser.parse_args()
ck = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
assert ck["format"] == "topogo-m2/1" and ck["cfg"] == {"in_dim": 44, "hidden": 96, "blocks": 8}
data = bytearray()
offsets = {}


def append(name, tensor):
    offsets[name] = len(data) // 4
    data.extend(np.ascontiguousarray(tensor, dtype="<f4").tobytes())


append("pe", ck["geometry"]["5"]["pe"])
for name, tensor in ck["state_dict"].items():
    if name.startswith(("ownership_head.", "score_head.", "reply_node.")):
        continue
    a = tensor.numpy()
    if a.ndim == 2 and a.shape[0] > 1:
        out, inputs = a.shape
        assert out % 16 == 0
        a = a.reshape(out // 16, 16, inputs).transpose(0, 2, 1)
    append(name, a)


def b64(data):
    return base64.b64encode(data).decode("ascii")


asset = {"version": args.version, "steps": ck["steps"], "checkpointSha256": hashlib.sha256(args.checkpoint.read_bytes()).hexdigest(),
         "offsets": offsets, "kernel": b64(wat2wasm(Path(__file__).with_name("web-linear.wat").read_text())),
         "weights": b64(data)}
args.output.write_text("// TopoGo inference weights derived from Koala. See assets/koala/NOTICE and LICENSE.\n"
                       + "globalThis.topogoCubeWeights=" + json.dumps(asset, separators=(",", ":")) + ";\n",
                       encoding="utf-8", newline="\n")
