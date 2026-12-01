# 第五轮实验设计与复现

在两份新权重产生前固定训练配比、预选规则和确认赛开局。控制组称为 A（`control`），混合训练组称为 B（`candidate`）。这里的字母只用于区分实验组。确认赛的对手始终是网页所用 cube 4.2 的原始权重。

## 棋盘、数据和预算

- 5×5 指每面每边有五个交点，全盘共 98 点。黑先，黑贴白 7.5 个面积点，使用仓库裁判 v2。
- A 组用 cube 4.2 在空盘下 400 局，每手 48 次 PUCT 模拟，带探索噪声，决策上限 294 手，有争议可续弈两次。保留所有落子策略样本，只有裁定局才提供胜负、分差和逐点归属。随机种子 145003，同时推进最多 128 局。
- B 组的普通自对弈局取自相同的 400 局，按棋局编号从小到大取整盘前缀。把其余两项数据生成花掉的模拟数加进来，选取与 A 组总模拟数最接近的前缀。这个选择只依赖手数。
- B 组从第四轮训练棋谱中找 30 个实战分叉，跨棱连接、共气、封口各 10 个，每类双方执子各半；每盘最多取一个根。根局面用 192 次无噪声搜索形成策略标签；在两个有搜索访问的合法落点上分别续弈至终局，每手 48 次搜索，单根两支使用相同随机种子。分支最终数子为该支后续局面提供监督。根只学深搜策略。
- B 组另用第三轮第一批和 cube 4.2 生成 20 个开局换色共 40 盘训练棋，各方每手 96 次搜索。每个可裁定终局取最后至多 12 个真实决策前的位置，按实际执子方换算胜负与分差；归属按黑、白、中立三类。停着是合法决策，续弈标记不占样本。此来源不拟合落子概率。
- B 组每次抽样按 76% 普通棋、16% 分支与根、8% 跨代终局分配。末项按绝对分差分为 ≤5、(5,25]、(25,90]、>90 四档，各档权重与该档裁定盘数成比例，最多按 6 盘计。空档不参与抽样。权重、逐档实际盘数、各文件哈希见归档的 `prepared/plan.json`。
- 两组从同一父权重与优化器状态（第 992 步）开始，各再做 512 步，每步 32 个局面，AdamW 学习率 0.00006，24 个立方体旋转增强。每次在所选来源内有 25% 概率优先抽裁定样本。继承父模型的数据抽样器状态，启动种子为 145103。四个损失的系数分别为策略 1、胜负 1、归一化分差 0.5、逐点归属 0.5。来源预算按搜索次数匹配，训练步数完全相同。墙钟耗时、独立对局数及终局标签数量可不同。

## 换色对局

共固定 80 个此前评测未使用的四手开局。A、B 各用前 20 个开局与 cube 4.2 换色各下一盘，各 40 盘。按胜局减负局入选，同分看裁定局数，再同分取 A。入选者在另外 60 个开局完成 120 盘确认赛。各方每手 96 次 PUCT、无根噪声、按最大访问量落子。种子、双方颜色、续弈上限和完整晋级约定均在 `arena/protocol.json`。该文件 SHA-256 为 `33ee1241d77c0bc49a74eff9adb31d68571dc1343cd8261ed5d392e8a703cd84`。

分别公布预选和确认。确认赛以开局为单位，双胜与双负做双侧精确符号检验；一胜一负抵消，有未裁定棋局的配对单列。附报执黑、执白、已裁定胜率，以及将全部未裁定计负时的净胜局。确认赛固定下满。旧四轮确认棋谱和新确认棋谱只作诊断或评测。

## 复现

从仓库根目录运行，Node 和 Python 环境、Koala 源代码版本见[训练说明](../../../training/README.md)。将[第四轮记录补档](https://github.com/Lshiqi67/topogo/releases/download/m2-round5/m2-round4-records.zip)解到 `training-runs/m2-round4`，并在此放入[第四轮第二批权重](https://github.com/Lshiqi67/topogo/releases/download/m2-round4/batch2.pt)。跨代对局另需第三轮第一批权重，位置为 `training-runs/m2-round3/batch1.pt`。在新的输出目录保存种子文件，避免覆盖原始实验。

以下 PowerShell 命令可从棋谱重新制备样本并训练两个模型。可从[本轮归档](https://github.com/Lshiqi67/topogo/releases/download/m2-round5/m2-round5.zip)直接取得中间产物并跳到相应步骤。不同硬件、浮点后端与并行调度可能影响搜索，核对存档时请使用发行附件的校验值。

```powershell
$k = '../cube-room/outputs/koala-m1'
$r = 'training-runs/m2-round5'
$b = 'training-runs/m2-round4/batch2.pt'
node training/round5-arena.mjs prepare $r
node training/selfplay.mjs --koala $k --checkpoint $b --out "$r/empty" --games 400 --size 5 --visits 48 --parallel 128 --max-plies 294 --resumes 2 --seed 145003 --device cuda
node training/audit.mjs "$r/empty" 48 | Out-File -Encoding utf8 "$r/empty-audit.json"
node training/round5-branches.mjs $k "$r/branches"
node training/round2-arena.mjs $k training-runs/m2-round3/batch1.pt $b "$r/late-games" "$r/late-seeds.json"
node training/round5-prepare.mjs $r

$train = @('--koala',$k,'--checkpoint',$b,'--steps',512,'--batch-size',32,'--lr',0.00006,'--certified-fraction',0.25,'--seed',145103,'--device','cuda')
python training/train.py @train --data "$r/empty/samples.jsonl" --out "$r/control.pt"
$p = Get-Content "$r/prepared/plan.json" -Raw | ConvertFrom-Json
$inputs = @($p.datasets | ForEach-Object { Join-Path $r $_.file })
$weights = @($p.datasets | ForEach-Object { $_.fraction.ToString('R',[cultureinfo]::InvariantCulture) })
python training/train.py @train --data $inputs --data-fractions $weights --out "$r/candidate.pt"

foreach ($arm in @('control','candidate')) {
  node training/round2-arena.mjs $k $b "$r/$arm.pt" "$r/arena/$arm" "$r/arena/selection-seeds.json"
}
node training/round5-arena.mjs select $r
$winner = (Get-Content "$r/arena/selection.json" -Raw | ConvertFrom-Json).selected
node training/round2-arena.mjs $k $b "$r/$winner.pt" "$r/arena/confirmation" "$r/arena/confirmation-seeds.json"
node training/round5-arena.mjs audit $r
```

`late-seeds.json` 随归档提供，生成方式为用 `training/search.mjs` 的 `seeded(6728031)` 连续抽取 20 个无符号 32 位整数（`Math.floor(random() * 2**32)`）。

终局与战术诊断使用同一批输入对照三份模型，在默认路径运行下列命令。网页测速使用桌面 Edge 和本地导出工具，生成的权重仅加载在临时离线页面中。

```powershell
node training/round5-diagnostics.mjs prepare
foreach ($round in @('r4','r5')) { node training/round5-diagnostics.mjs prepare-ends $round }
foreach ($arm in @('cube42','control','candidate')) {
  node training/round5-diagnostics.mjs tactics $arm
  foreach ($round in @('r4','r5')) { node training/round5-diagnostics.mjs ends $arm $round }
}
node training/round5-diagnostics.mjs summarize
python training/round5-branch-draws.py
python experiments/training/round-5/web-benchmark.py
python experiments/training/round-5/summarize.py
python experiments/training/round-5/package.py
```
