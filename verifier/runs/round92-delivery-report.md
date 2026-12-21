# Regalia v1.2.4 round-92 — 交付报告（CodeRabbit PR#68 复审收口）

> 基线：round91 定稿落地树（CI `3c68280` + `Regalia-v1.2.4-round91-patch.zip`）。
> 输入：两封 CodeRabbit 评审邮件（02:46 的 3 条、03:36 的 5 条），以及
> PR #68 的 SonarCloud 可靠性问题视图（页面为 SPA 骨架、API 被 robots 拒绝，
> 问题清单以仓库内归档的 39 条 check-run annotations 快照为准）。

## 1. 输入与口径

- 用户给的 SonarCloud 链接筛的是 `RELIABILITY` + `BLOCKER,HIGH,MEDIUM` +
  `OPEN,CONFIRMED`。该页面只返回 `Loading SonarQube Cloud...`，
  `/api/issues/search` 被 robots 协议拒绝；因此**没有**拿到服务端实时列表。
- 代用证据：`/data/workspace/sonar_pr68_all_annotations.json`（39 条，
  与 PR 页面 Sonar bot 的 "39 New issues" 计数一致）+ 已归档的
  `Regalia-PR68-Sonar筛选报告.md` + `Regalia-upload-全量代码审查报告v2-修订版.md`。
  39 条中：2 `failure`、37 `warning`；大多为 maintainability 简化类。
- round91 已把其中 8 条仍成立者落地、2 条判误报剔除、13 条明确剔除、
  16 条降级排期。本轮**不**为了"清榜"去改 16 条简化类（理由见 §5）。

## 2. 两封评审逐条处置（8/8 实施）

| # | 来源 | 级别 | 判定 | 实施 |
|---|---|---|---|---|
| R92-01 | 02:46 `android-ci.yml` | Minor 功能正确性 | 真报。`settings.gradle` 无 `:app` 子项目，AGP 应用在根项目 | `path: app/build/reports/...` → `build/reports/...` |
| R92-02 | 02:46 `issue-auto-label.yml` | Minor 功能正确性 | 真报。词边界后 `Crashes`/`Documentation`/`Icons`/`Building`/`Engines` 失配 | 显式 `FORMS` 词形映射；`ai`/`ui`/`ux`/`ci`/`ndk` 不在映射，保持严格整词 |
| R92-03 | 02:46 `sonarcloud.yml` | **Major 稳定性** | 真报。round-91 checkout 让 20 个 Java 源可见，但 job 不构建、无字节码 | 显式 `-Dsonar.exclusions=**/*.java`；Java 分析留给独立构建轮 |
| R92-04 | 03:36 `ai-bridge.js` / `game-logic.js` | **Major 数据完整性** | 真报（见 §3） | `_uciToSAN()` 记录 castle side 并写入 `mv.to.castle`；**不**恢复 960 目的地兜底 |
| R92-05 | 03:36 `stats.html` | Minor 性能 | 真报。同行 N 个短标签每次重扫同一换行 → O(N²) | 逐字符扫到当前 `]` 或 `\n`，保留跨行标签拒绝，整体线性 |
| R92-06 | 03:36 `StatsActivity.java` | Minor 稳定性 | 真报。UI 线程上的 `ActivityNotFoundException` 逃出外层 catch | 启动与异常处理整体移入 `runOnUiThread` Runnable |
| R92-07 | 03:36 `round91-delivery-report.md:40` / `PATCH-NOTES.md:491` | Minor 文档正确性 | 真报。GFM 代码跨度内 `\|\|` 仍会分列 | 两处转义为 `\|\|` |
| R92-08 | 03:36 `round91-delivery-report.md:181` | Minor 文档正确性 | 真报。`git ls-tree` 缺 tree-ish，管道吞失败 | 改 `git ls-tree -r --name-only HEAD > file` 再 `! grep -qi ...`，并写明 `set -o pipefail` 等价式 |

## 3. R92-04 的复现与修法（最关键）

round-91 (P0-1/P0-2) 把 `_castleSide()` 改成「Chess960 只认显式
`mv.castle` / `mv.to.castle`」，这是对的；但 `ai-bridge.js` 的
`_uciToSAN()` 在 2367–2378 行把 Stockfish 的 Chess960
「王吃自家车」记法（如 `e1h1`）改写目的地为 col 6 / col 2 后，
2399 行构造 `mv` 时**没有**附带 castle 标志。同一文件 `uciToCoords()`
（PHASE 71）早已把标志写进 `result.to`；`_uciToSAN()` 是漏网路径。
结果：`makeMv()` 只把王移到 g1/c1，车留在 h1/a1，棋盘状态与规则分叉。

修法：新增 `_uciCastle`，在目的地改写分支记录 `'kingside'` /
`'queenside'`，构造 `mv` 后写入 `mv.to.castle`。**不**恢复 960 的
目的地列兜底 —— 那会把 `f1g1` 这种普通一步王步重新误判为易位。
标准棋保留原有 ≥2 列兜底，行为不变。

## 4. 原子变更链

`chess.src/ai-bridge.js` → `build-chess.py` 两次重建逐字节一致 →
`chess.html` = 25,283 LF / 1,556,490 B /
SHA-256 `e85fa2cb535e65777d36f14f907208d159c0e9b9093868e1c21e0427659c2dc4` →
v11/v13 `source_archive.py` `BUNDLE_SHA256` → 7 份 `README.license` 台账 →
`PATCH-NOTES.md` 置顶 + `worklog.md` 尾追加。旧 round-91 pin
`ab4b0aea9697a8796bb5ae877bd6570cee4fe8b5b9569683402de52c64cffcd7` 留在上方作为历史（append-only）。

## 5. 明确不做（避免扩大改动面）

- **16 条 Sonar 简化类**（for-of / optional chain / includes / parseInt /
  isNaN / 嵌套三元 / merge if）：全部是 maintainability，不在用户链接的
  RELIABILITY 筛选内；其中 6 条在 `chess.src/`，会再触发一次
  `chess.html` 全链重建 + 双 pin + 台账 + APK 重签。按优先度 6 维持排期，
  留待独立的「简化轮」与 APK 重建合并处理。
- **13 条明确剔除 / 2 条误报**：复核结论不变（详见归档筛选报告）。
- `build.gradle` `abortOnError false`：v11/v13 用 effective-form 逐行比对
  固定基线，单独改会必红，需专门的门禁契约轮。
- 1.2.4 APK 重签、`main` / PR #68 冲突：发布链与人工确认项，不在源码包。
- SonarCloud Java 分析：本轮以 `sonar.exclusions` 保证 job 不失败；恢复
  Java 分析需要新增构建步骤 + `sonar.java.binaries`，属独立轮次。

## 6. 落地顺序（照此执行）

1. **先直推** `Regalia-round92-direct-push.zip` 的 5 个文件：3 个
   workflow（`.github/workflows/*`）+ `verifier/v11/source_archive.py` +
   `verifier/v13/source_archive.py`。这些路径被上传通道的 preflight
   结构性跳过，放进 `upload.zip` 会「白传」。
   > 其中两个 `source_archive.py` 必须是**已同步新 `BUNDLE_SHA256`** 的版本，
   > 否则新 `chess.html` 会被旧 pin 判红。顺序反了必红。
2. 删除仓库根目录现存的 `upload.zip`，放入本轮 **24 成员** `upload.zip`。
3. 触发全链 → 绿 → bot 自动提交 → 自动只读复核再绿一次。
4. 落库核对：`git ls-tree -r --name-only HEAD > /tmp/r92_tree.txt`（带
   tree-ish、不用管道吞失败）→ `! grep -qi 'upload\.zip' /tmp/r92_tree.txt`；
   `BUNDLE_SHA256` 与 `chess.html` 一致。
5. 远端写操作仍需你确认。

## 7. 验收

见包外 `Regalia-round92-完善方案.md` 的验收表：v13 38/38、v11 27/27、
`rav-flatten-diff` 11/11、source-checks 24/24、syntax-checks OK、
integration 19/19、自建回归 N/N；通道 preflight skipped=0 / rejected=0；
落地模拟「直推 5 + upload.zip 24」与已验证树零漂移。
