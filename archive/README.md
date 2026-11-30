# 六面棋室与通信原型

早期探索同时尝试了本地规则、带观战席的持久化房间，以及两台浏览器手工配对。GitHub Pages 的正式入口是仓库根目录的单人棋室。这里保存早期实现、运行入口和对应的验证办法。

| 原型 | 留存内容 | 怎样复查 |
| --- | --- | --- |
| 六面房间 | [客户端、服务器、SQLite 表和原始测试](cube-room/)。覆盖授权、并发提交同一手、协商悔棋、重连和终局。 | `node --test archive/cube-room/test.mjs`。运行 `node archive/cube-room/server.mjs` 后打开终端显示的本机地址。 |
| 六面离线练习 | [独立 HTML](solo/practice.html)。七手跨棱提子序列可验证刷新恢复、悔棋和连续停手数子。 | [离线浏览器脚本](checks/solo-check.mjs) |
| 两端连通实验 | [手工交换邀请与应答的探测页](peer/hotspot-peer-test.html)，通过数据通道收发测试着手和回执。 | [两会话回执测试](checks/hotspot-probe-check.mjs) |
| 直连对局 | [离线入口](peer/cube-go-peer.html)、[通信逻辑](peer/peer.mjs) 与 [界面](peer/peer.html)。邀请、重配对、终局和导出均可在浏览器内完成。 | [两端完整对局测试](checks/peer-game-check.mjs) |

房间源码取自早期开发库的 Git 快照 `080c4e4156c7cb96609608421720f487ea90d068`。归档时移除了构建脚本中复制原托管平台配置的步骤，并把测试服务器的默认监听地址设为本机。离线练习、直连原型和浏览器脚本来自后续留存的工作文件，入口路径已适配本仓库。运行时创建的房间数据库不属于实验材料。

在装有 Edge 的 Windows 上，执行以下命令可以一次复查四组原型浏览器测试。其他 Chromium 安装位置可用环境变量 `BROWSER_PATH` 指定。脚本使用临时数据库和独立浏览器会话；两端由同一台机器模拟。

```sh
node archive/checks/run.mjs
```
