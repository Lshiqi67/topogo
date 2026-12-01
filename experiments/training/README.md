# 六面围棋模型训练档案

本目录按轮次索引 98 点六面棋盘的模型、训练报告和实战记录。棋谱可导入[六面训练棋盘](https://lshiqi67.github.io/topogo/training.html#5)逐手复盘。

| 轮次 | 实验 | 报告与数据 |
| --- | --- | --- |
| M2 第六轮 | 98 点六面盘，比较深搜根 3% 配额与自然抽样。自然抽样组对第五轮 B **67 胜、50 负、3 盘未裁定**，棋力优势尚待确认。另测小幅分差搜索 | [完整报告](round-6/report.md) · [逐局赛果](round-6/results.json) · [训练权重与原始记录](https://github.com/Lshiqi67/topogo/releases/tag/m2-round6) |
| M2 第五轮 | 从 cube 4.2 续训，比较纯空盘与混合训练。混合组在 60 个独立开局上换色挑战 cube 4.2，取得 **80 胜、36 负、4 盘未裁定** | [实验报告与逐局结果](round-5/report.md) · [完整训练记录、两组候选权重及评测棋谱](https://github.com/Lshiqi67/topogo/releases/download/m2-round5/m2-round5.zip) |
| M2 第四轮 | 两批各 100 盘空盘自对弈。第二批第 992 步模型以 41 胜、18 负、1 盘未裁定胜过第三轮第一批，网页模型命名为 **cube 4.2** | [报告](../m2-round4.md) · [逐局结果](../results/m2-round4.json) · [两批权重](https://github.com/Lshiqi67/topogo/releases/tag/m2-round4) · [200 盘训练与 140 盘评测记录补档](https://github.com/Lshiqi67/topogo/releases/download/m2-round5/m2-round4-records.zip) |
| M2 第三轮 | 全部从空盘开始，两批各 100 盘。两份候选与第二轮常规组共下 120 盘换色实战 | [报告](../m2-round3.md) · [逐局结果](../results/m2-round3.json) · [权重、棋谱、训练数据](https://github.com/Lshiqi67/topogo/releases/download/m2-round3/m2-round3.zip) |
| M2 第二轮 | 常规组和专项组各下 40 盘，比较两种开局分布，另有 48 盘换色实战 | [报告](../m2-round2.md) · [逐局结果](../results/m2-round2.json) · [权重、棋谱、训练数据](https://github.com/Lshiqi67/topogo/releases/download/m2-round3/m2-round2.zip) |
| M2 首轮 | Koala 初始化与随机初始化各下 100 盘，比较两份候选的留出题表现 | [报告](../m2.md) · [模型指标](../results/m2-pilot.json) · [权重、棋谱、训练数据](https://github.com/Lshiqi67/topogo/releases/download/m2-pilot-1/m2-pilot.zip) |

## 训练基线与裁判

- M1 定义六面盘的交点编号、公共棱角、棋谱格式、裁判和首批棋题。报告给出不同尺寸上的基线，便于复核棋谱与终局标签。[M1 报告](../m1.md) · [基线数据](../results/m1-cube.json)
- 裁判 v2 对原第三轮 200 盘训练棋和 120 盘评测棋逐盘复判，并单列新判清的死子和胜差。[裁判报告](../referee-v2.md) · [逐盘复判](../results/referee-v2.json)
- 训练环境、依赖及浏览器权重导出见[运行说明](../../training/README.md)。第二、三轮之间的选模依据见[两轮对照](../m2-rounds-2-3.md)。

## 下载与复盘

第五轮压缩包和第四轮补档在仓库的 `training-runs/` 中解压，分别生成 `m2-round5/`、`m2-round4/`。同一发布中的 `SHA256SUMS.txt` 可校验两个下载包，每个包内另有逐文件清单 `MANIFEST.sha256`。第四轮权重单独保存在第四轮发布中。复现第五轮时，使用其中的 `batch2.pt` 作为 cube 4.2 起点。[压缩包校验值](https://github.com/Lshiqi67/topogo/releases/download/m2-round5/SHA256SUMS.txt) · [cube 4.2 权重](https://github.com/Lshiqi67/topogo/releases/download/m2-round4/batch2.pt)

下载两个 ZIP 和校验文件到同一文件夹后，从仓库根目录运行以下命令。脚本先逐一校验包内文件，再核对两个压缩包的 SHA-256。[打包与校验脚本](round-5/package.py)

```sh
python experiments/training/round-5/package.py --verify --out path/to/downloads
```
