# 六面围棋本地自对弈

M2 在本机生成 98 点棋谱、训练权重，并在 98 点与 386 点棋盘上独立评测。训练页能读取每盘的初始局面和着手。[网页训练棋盘](https://lshiqi67.github.io/topogo/training.html#5)

## 从零复现首轮

环境使用 Node.js 24、Python 3.13、PyTorch 2.6.0、NumPy 2.1.3。GPU 运行使用 CUDA 版 PyTorch，也可以传 `--device cpu`。所用 Koala 提交为 `5402e16d27bee5fedae1679bec4cb67552555ef7`，权重位于该仓库的 `results/universal/champion.pt`。本机的源码和权重已在下面命令所用的目录中。[Koala 上游版本](https://github.com/vonduffen/koala/tree/5402e16d27bee5fedae1679bec4cb67552555ef7)

在 TopoGo 仓库根目录运行，输出路径选择一个新目录。

```powershell
python training/pilot.py --koala ../cube-room/outputs/koala-m1 --out training-runs/new-pilot --device cuda
```

脚本按照同一份起点、相同随机种子、相同模拟预算和训练步数运行 Koala 与随机初始化两组。每组 100 盘含 76 个空盘和 24 个程序生成的收官起点。收官起点由图上的两块区域和散布的单官构成，与评测题库分别生成。每手 8 次 PUCT 模拟，最多 32 盘并行推理；每盘到 196 手或两次争议续弈后仍未结算，会保留实际记录及排除原因。每组执行 160 个优化步骤，每批 32 个样本。两个尺寸的独立棋题每题给 32 次模拟。

目录内的 `pilot-config.json` 固定参数；相同命令可以复用已完成的数据与权重。要试不同的预算请选新目录。可单独运行 `openings.mjs`、`selfplay.mjs`、`audit.mjs`、`train.py` 和 `evaluate.mjs`。

| 文件 | 可检查的内容 |
| --- | --- |
| `koala-games/records/game-0001.json` | 单盘棋谱。在训练网页点「导入棋谱」，用滑块或「下一手」回放。随机组的文件在 `random-games/records` |
| `koala-games/samples.jsonl`、`graphs.json` | 每手原始局面、轮次、近五手、单劫、完整合法着手、访问次数以及裁判给出的终局目标；同目录保存训练图 |
| `koala-games/summary.json`、`koala-audit.json` | 局数、耗时、每小时局数、显存、剔除原因及独立回放核对的结果 |
| `koala.pt`、`koala-training.json` | 网络、优化器、采样器、图编码、训练设置、损失与权重摘要 |
| `koala-evaluation.json` | 固定题集上训练前后的策略、搜索首选、胜负、子差和归属，以及评测时实际加载的权重摘要 |

## 裁判、搜索与梯度

搜索在网页规则上正向落子。树保留停着和每个合法交点，先验保留少量均匀概率，自对弈在根节点加入 Dirichlet 噪声。每手记录根访问次数；网络的策略训练目标是这些计数归一化后的分布。轮次、提子、禁自杀、单劫和双停续弈均可由同一份网页棋谱复算。初始预训练权重的边界距离输入在闭合的六面盘上统一设为零；顶角保留三邻接。新增的停着与显式劫禁输入在 Koala 初始化时权重为零。

训练沿用 Koala 的四个输出头。策略使用交叉熵，胜负使用当前行棋方视角的均方误差，子差使用面积差除以全盘点数后的平滑 L1 损失，逐点归属使用三分类交叉熵。四项权重依次为 1、1、0.5、0.5。导出的 `score` 是当前行棋方视角的**原始面积差**，含黑贴 7.5 点。逐点标签采用绝对颜色，0 公空、1 黑、2 白。子差换算为中国数子法的胜负子数时除以 2。

若双停仍有争议，可恢复行棋。未能裁定的终局，其胜负、子差与归属均写为 JSON 的 `null`，所有真实着手仍可用于策略训练。采样时有 25% 的机会从当前回放窗口的已结算样本中取样，其余按自然分布抽取；窗口没有终局标签时可以单独训练策略。每次采样对棋盘、合法点、劫禁、历史、访问量和归属统一施加 24 种立方体旋转之一。

## 接续一轮训练

新的自对弈和 MCTS 搜索按裁判 v2 处理双停与已证死子。棋谱中的 `refereeVersion` 指定归档时的裁判，审计旧数据时按其原始版本核对。原始末局可另用 v2 复判。[死活判据、实测和复判命令](../experiments/referee-v2.md)

下面以本机的首轮候选为例，生成新起点，用已保存的模型继续自对弈，再混入上一轮样本训练。新一轮使用独立的工作目录。要保留更多历史，按从旧到新的顺序把各轮的 `samples.jsonl` 传给 `--data`。默认使用最近三轮，同时留出 20% 的抽样概率给更早的轮次。

```powershell
node training/openings.mjs --size 5 --games 100 --endgames 24 --seed 6702 --out training-runs/m2-pilot/round2-openings.json
node training/selfplay.mjs --koala ../cube-room/outputs/koala-m1 --checkpoint training-runs/m2-pilot/koala.pt --openings training-runs/m2-pilot/round2-openings.json --out training-runs/m2-pilot/round2-games --games 100 --size 5 --visits 8 --parallel 32 --max-plies 196 --seed 68 --device cuda
node training/audit.mjs training-runs/m2-pilot/round2-games 8
python training/train.py --koala ../cube-room/outputs/koala-m1 --checkpoint training-runs/m2-pilot/koala.pt --data training-runs/m2-pilot/koala-games/samples.jsonl training-runs/m2-pilot/round2-games/samples.jsonl --out training-runs/m2-pilot/round2.pt --steps 160 --batch-size 32 --lr 0.00015 --device cuda
node training/evaluate.mjs --koala ../cube-room/outputs/koala-m1 --baseline training-runs/m2-pilot/koala.pt --checkpoint training-runs/m2-pilot/round2.pt --visits 32 --device cuda --out training-runs/m2-pilot/round2-evaluation.json
```

## 六面 5 × 5 的浏览器权重

网页模型 **cube 4.2** 使用 M2 第四轮第二批的第 992 步检查点。导出器保留策略头、价值头和训练时的图位置编码，以 float32 保存参数。重新导出需要 PyTorch、NumPy 和 wasmtime。在仓库根目录运行以下命令。

```sh
python training/export-web.py training-runs/m2-round4/batch2.pt assets/cube-4.2.js --version "cube 4.2"
node scripts/build.mjs
node --test tests/cube-network.test.mjs
```
