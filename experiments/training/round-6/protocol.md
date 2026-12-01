# 第六轮实验方案与复现

本轮只用 98 点（每个面 5×5）的立方体棋盘，黑贴白 7.5 个面积点。使用裁判 v2。共同起点为 R5B，SHA-256 为 `9a6f5bc97d1a79fa6f59ca0b293c83cfa632964c07c61926c462baf1bc6920ce`。程序、参数与评测开局在新权重生成前确定。

## 数据和受控比较

1. 冻结 R5B，从空盘生成 400 盘全新自对弈，每手 48 次 PUCT，开根噪声；最多 294 个决策，争议局最多续弈两次。随机种子 166003，同时推进至多 128 局。对全部棋谱、访问量和裁判标签逐手审计。
2. 从新训练棋谱选择 150 个不同原局的中盘局面，分为跨棱连接、共气、封口和随机中盘。同一模型、同一种子、无根噪声，各做 96 和 384 次搜索。384 次的完整访问分布作为根的策略标签。对至多 12 个首选有分歧的局面，各强制走两种首手；每手 48 次搜索，每种首手续弈三次，配对使用相同的三个种子。这些根不绑定单个分支的最终胜负。所有续弈的真实落子样本也进入共同训练池。
3. A、B 共用全部新数据、R5B 权重、优化器及采样器状态。两组各训练 512 步 × 32 个局面，学习率 0.00006、24 个立方体旋转增强。普通抽样有 25% 概率优先抽已裁定样本。A 按现有方式从三个来源联合抽样。B 保留 A 自然抽到的深搜根，用独立随机种子从其余训练槽随机选出所需数量，替换为当前出现最少的深搜根，平手随机，直至根的抽样总量达到 492/16,384（3.00%）。其他槽的局面和旋转逐个与 A 相同；每一槽的旋转也保留一致。每次替换以一个普通样本换一个只有策略标签的根样本。逐槽记录原始和最终来源、手数及旋转编号。
4. A、B 在 20 个新开局直接换色对弈，B 的净胜局为正则入选，否则取 A。仅入选者对冻结的 R5B 在另 60 个开局换色确认。各方每手 96 次、无根噪声，整组下完后计分。配对统计以开局为单位。原始协议哈希为 `4c2fc8052c988a1ef8eb557f41503f73446915d1f6dea6cad203f1a4326229ef`。
5. 在两份新权重诞生前，从第五轮确认赛中冻结 48 个中盘局面，每个来自独立开局，四类各 12 个。分别比较三个模型在 96 次搜索 下的落点，参考为同一 R5B 在相同局面 768 次搜索的访问分布。并列最多访问均算命中。这里测与固定深搜参考的一致性；全盘棋力单独使用换色实战测量。
6. 同时用 R5B 固定权重单测搜索效用。实验组以 0.95 × 胜负估计 + 0.05 × tanh(轮到行棋一方的预期面积差 / 15) 评价普通叶子，裁定叶子仍用精确胜负。与原搜索换色 20 对，均为 96 次搜索。另测 134 个固定战术局面。协议哈希为 `c3df46d7a10f86c3896daee30f9d3b620f981fae167a58f58c1005e5e2517a5e`。

## 复现入口

从仓库根目录运行。[第五轮发行包](https://github.com/Lshiqi67/topogo/releases/tag/m2-round5)在 `training-runs/` 中解压后提供父权重、上一轮确认棋谱与诊断输入。Koala 固定版本和基础依赖见[训练环境](../../../training/README.md)。完整归档可直接核对已生成数据。重新生成请选没有第六轮结果的工作副本。随机种子和整盘重放能核对存档，跨硬件浮点计算可能使重新运行的搜索出现分歧。

```powershell
$r = 'training-runs/m2-round6'
$k = '../cube-room/outputs/koala-m1'
$b = 'training-runs/m2-round5/candidate.pt'
node training/selfplay.mjs --koala $k --checkpoint $b --out "$r/empty" --games 400 --size 5 --visits 48 --parallel 128 --max-plies 294 --resumes 2 --seed 166003 --device cuda
node training/audit.mjs "$r/empty" 48 | Out-File -Encoding utf8 "$r/empty-audit.json"
node training/round6-roots.mjs run $k
node training/round6-roots.mjs audit
node training/round6-roots.mjs selection
python training/round6-train.py --koala $k
node training/round6-midgame.mjs freeze
foreach ($arm in @('teacher','parent','control','candidate','summarize')) { node training/round6-midgame.mjs $arm }
python experiments/training/round-5/web-benchmark.py --run $r --parent-checkpoint $b --parent-name r5b
```

正式比赛和分差搜索试验各自保存开局、原始棋谱、模型校验值和裁判审计。两份 `prepare` 命令应在训练前运行，以便先冻结评测开局。最终跨轮开局去重会同时检查历史来源，因此还需在 `training-runs/` 解压[第二、三轮归档](https://github.com/Lshiqi67/topogo/releases/tag/m2-round3)和[第四轮补档](https://github.com/Lshiqi67/topogo/releases/download/m2-round5/m2-round4-records.zip)。两类实验可以独立执行。

```powershell
node training/round6-arena.mjs prepare
node training/round6-score-search.mjs prepare
node training/round6-arena.mjs run
node training/round6-arena.mjs audit
node training/round6-arena-ends.mjs
node training/round6-score-search.mjs play
$env:TOPOGO_SCORE_DEVICE = 'cpu'
node training/round6-score-search.mjs tactics
node training/round6-score-search.mjs audit
python experiments/training/round-6/archive.py
python experiments/training/round-6/archive.py --verify training-runs/release-m2-round6/m2-round6.zip
```
