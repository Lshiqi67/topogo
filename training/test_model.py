"""Run with: python training/test_model.py --koala /path/to/koala"""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

import numpy as np
import torch

from model import Engine
from train import Dataset, cube_rotations, rotate, run, sample_round


class ModelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        source = """import {cubeBoard} from './src/practice-boards.mjs';
const sizes=[5,7]; console.log(JSON.stringify(Object.fromEntries(sizes.map(n=>{
 const {points,neighbors}=cubeBoard(n);return [n,{points,neighbors}];}))));"""
        cls.graphs = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", source], cwd=Path(__file__).resolve().parents[1]))

    def args(self, **opts):
        return argparse.Namespace(**{**dict(koala=KOALA, checkpoint=None, init="koala", seed=67, device="cpu",
                                            steps=1, batch_size=2, lr=.0002, recent_rounds=3, old_fraction=.2,
                                            certified_fraction=.25),
                                     **opts})

    def row(self, size=5):
        n = len(self.graphs[str(size)]["points"])
        # Black to play after one white pass; index 1 is hypothetically ko-banned.
        return dict(size=size, ply=4, turn=1, board=[1]+[0]*(n-1), passes=1, ko=1, recent=[-1, 0],
                    legal=[-1, *range(2, n)], visits=[[-1, 1], [2, 2]], move=2,
                    value=1, score=n-7.5, ownership=[1]*n)

    def test_sampling_independent_of_game_completion_order(self):
        with tempfile.TemporaryDirectory() as root:
            row = self.row()
            rows = [{**row, "gameId": game, "ply": ply} for game in ("b", "a") for ply in (1, 0)]
            rows[0].update(value=None, ownership=None, score=None)
            sequences = []
            path = Path(root)/"round.jsonl"
            for order in (rows, list(reversed(rows))):
                path.write_text("\n".join(map(json.dumps, order)))
                with ExitStack() as stack:
                    data = Dataset(path, stack)
                    rng = np.random.default_rng(67)
                    picks = [sample_round([data], rng, certified=i%2==0) for i in range(40)]
                    sequences.append([(s["gameId"], s["ply"]) for s in picks])
            self.assertEqual(*sequences)
            for split in ("evaluation", "diagnostic", "holdout"):
                path.write_text(json.dumps({**row, "split": split}))
                with ExitStack() as stack, self.assertRaises(ValueError):
                    Dataset(path, stack)

    def test_rotations_and_encoding(self):
        row = self.row()
        graph = self.graphs["5"]
        rotations = cube_rotations(graph["points"], graph["neighbors"])
        for r in rotations:
            after = rotate(row, r)
            self.assertEqual(after["board"][r[0]], 1)
            self.assertEqual(after["visits"], [[-1, 1], [r[2], 2]])
            self.assertEqual(after["move"], r[2])
            self.assertEqual(after["recent"], [-1, r[0]])
            self.assertEqual(after["ko"], r[1])
        engine = Engine(self.args())
        for size in (5, 7):
            engine.register(size, self.graphs[str(size)]["neighbors"])
        batch = engine.encode([5, 7], [row, self.row(7)])
        self.assertEqual(batch.x.shape, (2, 218, 44))
        self.assertEqual(batch.x[0, :, 22].sum(), 0)  # closed surface
        self.assertEqual(batch.x[0, :98, 42].sum(), 98)
        self.assertEqual(batch.x[0, 1, 43], 1)
        self.assertEqual(batch.legal[0, 1], False)
        self.assertEqual(batch.legal[0, 98], False)  # padded, not pass
        self.assertEqual(batch.legal[0, -1], True)

        # Extended features have zero input weights at initialization; the
        # adapted network must exactly preserve all four upstream outputs.
        from tilinggo.nn.model import NetConfig, TilingGoNet
        champion = torch.load(KOALA/"results/universal/champion.pt", weights_only=True)
        original = TilingGoNet(NetConfig(**champion["cfg"])).eval()
        original.load_state_dict(champion["state_dict"])
        with torch.inference_mode():
            adapted = engine.net(batch)
            batch.x = batch.x[:, :, :42]
            baseline = original(batch)
        for head in ("policy_logits", "score", "value", "ownership"):
            torch.testing.assert_close(adapted[head], baseline[head])
        answer = engine.infer(5, [row], auxiliary=True)[0]
        score_only = engine.infer(5, [row], auxiliary="score")[0]
        self.assertEqual(set(score_only), {"policy", "value", "score"})
        for name in score_only:
            np.testing.assert_allclose(score_only[name], answer[name], atol=1e-6)
        self.assertEqual(answer["policy"][:2], [0., 0.])
        self.assertAlmostEqual(sum(answer["policy"]), 1., places=5)
        self.assertEqual(np.asarray(answer["ownership"]).shape, (98, 3))
        np.testing.assert_allclose(np.sum(answer["ownership"], axis=1), 1., atol=1e-5)

    def test_train_reload_and_mask_unknown(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            data, out = root/"samples.jsonl", root/"weights.pt"
            (root/"graphs.json").write_text(json.dumps(self.graphs))
            row = self.row()
            data.write_text(json.dumps(row)+"\n")
            args = self.args(data=[data], out=out)
            result = run(args)
            self.assertEqual(result["sampledTerminalLabels"], 2)
            self.assertEqual(set(result["loss"]), {"policy", "score", "value", "ownership"})
            args.checkpoint = out
            model = Engine(args)
            model.register(5, self.graphs["5"]["neighbors"])
            self.assertEqual(model.info()["trainingSteps"], 1)
            guess = model.infer(5, [row])[0]["policy"]
            self.assertTrue(np.isfinite(guess).all())
            data.write_text(json.dumps({**row, "value": None, "score": None, "ownership": None})+"\n")
            resumed = run(args)
            self.assertEqual(resumed["totalSteps"], 2)
            self.assertEqual(resumed["sampledTerminalLabels"], 0)
            self.assertEqual(set(resumed["loss"]), {"policy"})

    def test_terminal_only_replay(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            (root/"graphs.json").write_text(json.dumps(self.graphs))
            data = root/"samples.jsonl"
            row = {**self.row(), "targetType": "terminal-only", "visits": []}
            data.write_text(json.dumps(row) + "\n")
            args = self.args(data=[data], data_fractions=[1.], out=root/"weights.pt")
            result = run(args)
            self.assertEqual(result["drawsByDataset"], [2])
            self.assertEqual(result["sampledPolicyTargets"], 0)
            self.assertEqual(set(result["loss"]), {"score", "value", "ownership"})
            data.write_text(json.dumps({**row, "visits": [[-1, 5]]}) + "\n")
            with self.assertRaisesRegex(ValueError, "no policy target"):
                run(args)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--koala", type=Path, required=True)
    KOALA = parser.parse_args().koala.resolve()
    unittest.main(argv=["test_model"])
