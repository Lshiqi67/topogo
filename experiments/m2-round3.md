# M2 第三轮 · 200 盘空盘自对弈

98 点六面棋盘上完成了两批各 100 盘空盘自对弈，两批棋谱和全部 120 盘换色实战都已逐手重放。两份候选均在对第二轮常规组的实战中取得正战绩。第一批适合优先试下，第二批在 98 点盘的两项面积差评测中误差较小。

[两轮实验设计与结论](m2-rounds-2-3.md) · [下载第三轮权重、全部棋谱与训练数据](https://github.com/Lshiqi67/topogo/releases/download/m2-round3/m2-round3.zip)

| 训练阶段 | 用来下这 100 盘的模型 | 训练出的模型 | 可结算对局 | 策略样本 | 有终局标签的样本 |
| --- | --- | --- | ---: | ---: | ---: |
| 第一批 | 第二轮常规组，第 320 步 | 第 480 步 | 71/100 | 13,720 | 8,317 |
| 第二批 | 第一批新模型，第 480 步 | 第 640 步 | 66/100 | 15,012 | 8,537 |
| 合计 | | | 137/200 | 28,732 | 16,854 |

未能结算的 63 盘中，50 盘达到 196 手的上限，13 盘在争议续弈结束时仍无法裁定。自对弈中已结算的棋里，黑方胜 48 盘、白方胜 89 盘。每盘双方用相同权重。

## 对第二轮常规组的实战

| 候选 | 胜 | 负 | 未裁定 | 执黑（胜/负/未裁定） | 执白（胜/负/未裁定） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 第一批 | 34 | 21 | 5 | 20/9/1 | 14/12/4 |
| 第二批 | 30 | 21 | 9 | 15/9/6 | 15/12/3 |

以开局为单位，第一批有 8 个开局换色双胜、16 个各胜一盘、2 个双负、4 个含未裁定局。第二批相应为 7、10、4、9 个。两个候选的负局数相同，第一批多 4 胜、少 4 盘未裁定。两批尚未直接交手，无法据此确定两者对战的胜率。逐局的颜色、胜者和面积差见[结构化结果](results/m2-round3.json)。

## 围空与死活

| 评测 | 第二轮常规组 | 第一批 | 第二批 |
| --- | ---: | ---: | ---: |
| 98 点，封口 / 侵入 / 最后一个单官，各 12 题 | 12 / 12 / 12 | 12 / 12 / 12 | 12 / 12 / 12 |
| 98 点，24 个近贴点终局的胜方预测 | 24/24 | 24/24 | 24/24 |
| 98 点，近贴点终局面积差平均绝对误差 | 3.46 点 | 5.24 点 | 2.87 点 |
| 98 点，原有 24 个保留终局面积差平均绝对误差 | 21.37 点 | 22.23 点 | 20.64 点 |
| 98 点，原有保留终局空点归属正确率 | 100% | 98.8% | 95.3% |
| 386 点，原有 24 个保留终局面积差平均绝对误差 | 34.69 点 | 36.53 点 | 38.32 点 |
| 98 点，原直三黑先做活，每题 32 次搜索 | 5/7 | 1/7 | 5/7 |
| 386 点，原直三黑先做活，每题 32 次搜索 | 7/7 | 5/7 | 4/7 |

三份权重在 98 和 386 点的原有三道保留题上均为 3/3，原直三白先破眼均为 0/7。原直三的外围形势可参阅[第二轮报告](m2-round2.md)。本轮直接训练和整盘实战限于 98 点盘。第二批在 98 点盘估分改善，同时空点归属正确率降低。在已有 386 点保留终局上，两批的估分均有退步。近贴点首着测试全部满分，未能分辨模型优劣。

## 模型权重和复盘

将本页的第三轮存档解压到仓库的 `training-runs/`，即可在 `m2-round3/` 子目录下找到两份权重。

| 检查点 | SHA-256 |
| --- | --- |
| 第二轮常规组 | `ec0659d82474db50a810acf995c0634d6b90afb46baf3b7a0cc18ef5370b042d` |
| 第一批 `batch1.pt` | `0f1247b2927e9105c0730e75df2fc1bef9ee6cd5d86c54355d04796acf1228c8` |
| 第二批 `batch2.pt` | `96cc7cf97096c1941e081ef4b11ef11ceee6aef8e5c58ff54d7c30e6605e0a08` |

两份示例都由空盘下到可结算终局，均为黑胜 0.5 个面积点，即黑胜四分之一子。可在六面训练棋盘中导入查看。[第一批第 20 盘，98 手](results/m2-round3-batch1-game-0020.json) · [第二批第 6 盘，117 手](results/m2-round3-batch2-game-0006.json)

## 数据与复现

两批均用 98 点六面棋盘，黑先，初始摆子为空，预设着手数为零。每手做 16 次 PUCT 模拟并在根节点加入噪声，50 盘并行。每局最多 196 次行棋决策，双停有争议时最多续弈两次。独立审计逐手核对棋盘、轮次、落点、合法着、访问次数与终局标签。未能结算的棋局保留策略样本，胜负、黑白面积差和逐点归属标签留空。

训练起点是第二轮常规组第 320 步权重。每批训练 160 步，批量 32，学习率 0.0001，沿用检查点内的优化器和采样器状态。第一批的全部样本来自本批 100 盘。第二批由第一批新模型下满 100 盘，梯度更新时以 75% 概率取第二批、25% 概率回放第一批。每次选中批次后，以 25% 概率优先取有终局标签的样本，其余按该批的自然分布抽取。

整盘评测使用 30 个新开局，各有四手合法开局着。每个候选与固定的第二轮常规组各执黑白一次，每候选共 60 盘，每手 96 次搜索，关闭根噪声，按访问次数选着。最多 294 次行棋决策、两次争议续弈。每对棋谱检查了相同的四手前缀；这些前缀与本轮 200 盘训练棋谱的前四手以及第二轮评测使用的前缀逐一比对。两个候选分别与同一个基准交手。

近贴点棋题采用 12 种外围布局，每种分别检验封口、侵入和最后一个单官，使用 96 次搜索。封口和侵入取自同一局部缺口的两种行棋时机，最后一个单官独立选在双方活棋边界。每题的参考变化与对照变化均由裁判核实，黑胜 0.5 点和白胜 1.5 点两种结果相差 2 个面积点。这 36 题的分数是参考首着命中数。每一布局的封口与侵入终局另取最后一手停着前的局面，合计 24 例，计算黑方含贴点的面积差平均绝对误差。另外保留以往两种棋盘尺寸各 24 个终局的面积差测试，便于跨轮比较。

以下 PowerShell 命令在仓库根目录运行，选择新的输出目录。两批实际产物保存在 `training-runs/m2-round3/`。

```powershell
$koalaDir = '../cube-room/outputs/koala-m1'
$parentModel = 'training-runs/m2-round2/control.pt'
$runDir = 'training-runs/m2-round3-repeat'
New-Item -ItemType Directory -Path $runDir
node --input-type=module -e "import fs from 'node:fs'; import {seeded} from './training/search.mjs'; const rng=seeded(331903); fs.writeFileSync(process.argv[1],JSON.stringify(Array.from({length:30},()=>Math.floor(rng()*2**32))),{flag:'wx'});" "$runDir/arena-seeds.json"

$sourceModel = $parentModel
foreach ($stage in 1,2) {
  $dataDir = "$runDir/batch$stage"
  $seed = 70100 + $stage
  node training/selfplay.mjs --koala $koalaDir --checkpoint $sourceModel --out $dataDir --games 100 --size 5 --visits 16 --parallel 50 --max-plies 196 --resumes 2 --seed $seed --device cuda
  node training/audit.mjs $dataDir 16
  $dataFiles = @("$runDir/batch1/samples.jsonl")
  if ($stage -eq 2) { $dataFiles += "$runDir/batch2/samples.jsonl" }
  $candidate = "$runDir/batch$stage.pt"
  python training/train.py --koala $koalaDir --checkpoint $sourceModel --data @dataFiles --recent-rounds 1 --old-fraction 0.25 --certified-fraction 0.25 --steps 160 --batch-size 32 --lr 0.0001 --seed $seed --device cuda --out $candidate
  node training/round2-arena.mjs $koalaDir $parentModel $candidate "$runDir/batch$stage-arena" "$runDir/arena-seeds.json"
  node training/evaluate.mjs --koala $koalaDir --baseline $parentModel --checkpoint $candidate --seed 67 --visits 32 --device cuda --out "$runDir/batch$stage-eval.json"
  $sourceModel = $candidate
}
node training/eval-close-territory.mjs $koalaDir "$runDir/close-territory.json" $parentModel "$runDir/batch1.pt" "$runDir/batch2.pt"
```
