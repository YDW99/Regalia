# Regalia v1.2.4 round-94 — 代码审查报告 v3 结项交付报告

> 基线：远端 PR#68 head（含 round93），`chess.html` =
> 25,301 LF / 1,557,856 B / `4686d017…b9766`，逐文件校验零差异。
> 规格：`Regalia-round94-任务书.md`（§3 正文编号为唯一基准）。

## 1. 输入核验结论（不照抄报告）

| 项 | 结论 |
|---|---|
| 两套 P1 编号 | §0.2 / §10 用旧编号，§3 用重排编号；本轮全部以 §3 为准 |
| P1-27 `hasStoragePermission` | **语义误判，剔除**。它回答「私有存储是否可用」，不是「权限是否授予」；改成授予检查会制造新 bug |
| §9.1「安全 CI 全部失效」 | **夸大，降级 P2**。PR 路径确实触发；真实缺口只有「直推 upload 且不开 PR」 |
| P1-07 UCI 正则 | 事实成立但零用户可见影响（死数据管线），降级 P3；仍修正为 `(\S+)` |
| P1-06 批次标志「永久」 | 夸大，降级 P2；`resetEngineRuntimeState()` 会清 |
| 8 处定位错误 | 逐个回读真实代码后按实测位置落地（含 P1-28 的 XML 注释、P1-08/09 行号） |
| 99 个 `@JavascriptInterface` | 独立精确计数吻合，**不是误报** |

**40 → 剔除 1 / 降级 2 / 保留 37**。

## 2. 本轮落地范围

- **R94-P0**：P1-14 / 13 / 20 / 05 / 40 / 36 / 39 / 24 / 25 / 17 / 18。
- **R94-P1**：P1-01 / 02 / 03 / 04 / 06 / 33 / 34 / 35 / 37 / 38 / 11 / 12 / 22。
- **R94-P2**：P1-09 / 10 / 15 / 16 / 19 / 21 / 23 / 26 / 29 / 30 / 31 / 32。
- **R94-P3**：P1-07、P1-28 事实纠错、§9.1 六 workflow 补 `upload`、
  §9.3/§9.4 独立行为门禁、v11/v13 三条 RANGE REGISTRATION。

### 2.1 关键设计决定

- **P1-03**：旧实现「重发 `stop` 补偿」在 UCI 语义下无效——`stop` 只
  终止**进行中**的搜索，随后的 `go` 会开启一个全新的、无人停止的搜索。
  改为 `compensateRacedStop()` 返回 boolean，命中即 `return`，并设置
  `STATE_NONE`；另加 `stopArrivedDuringSetup()` 在每个 `go` 前二次检查，
  覆盖 `stopAndWaitForBestmove` / `ucinewgame+isready` 的 1–5s 窗口。
- **P1-40**：`playerColor` 同时驱动 AI 判定、评估条视角与 PGN
  `[White]/[Black]`，不能当相机用。新增纯视图 `boardFlipped`，朝向 =
  `(playerColor==='black') XOR boardFlipped`（4 处渲染 + 2 处动画坐标
  同步）。🔃 改为三选一弹窗，BACK = 取消（不翻转）。
- **P1-11**：自动检测值不再写入手动偏好字段（原本会永久覆盖用户值，
  且跨进程不可恢复）；关闭 autoConfig 时重新下发手动 Threads/Hash；
  导入含显式 threads/hash 时在 `applySettings()` 后重新断言。
- **P1-25**：两张 `HashMap` 的 put 之间存在窗口，结果回调可能拿到
  `exportType=null` 而 NPE，连失败回调一起 NPE。合成一张
  `ConcurrentHashMap<Integer,PendingExport>`，单条记录原子发布。

## 3. UI/UX（§4 硬性要求）

- `game-logic.js` 新增 **25 个 zh/en 成对** i18n 键，`T()` 自动按
  `_lang` 取值并回退 zh；统计页 `onStatsHTMLExported` 用同一套三元文案。
- `ui-interactions.js` 新增共享 `.dov[role=dialog]` 弹窗框架：
  `aria-modal`、`aria-label=T(key)`、`z-index:10000`、`.btn/.btn-p/.btn-s`、
  `HapticManager.fire('BUTTON_PRESS')`；背板点击与 BACK 共用
  `_r94DialogDismiss()`，**永远执行消极选择**。
- `handleBackPress()` 在 exit-confirm 之后注册该弹窗，逐级链不回退。
- 新增回执覆盖 §4.3 全表（导入失败详情、引擎未就绪已保存、统计页
  导出、写入失败、PGN 回滚、PGN 未送达、桥接缺失、翻转三选一、
  autoConfig 确认、看门狗终止、批次重入、权限请求失败、FGS 延迟）。

## 4. 原子变更链

`chess.src/` 改动 → `build-chess.py` **两次重建逐字节一致** →
`chess.html` = 25,637 LF / 1,576,201 B / `250d21cb2ff0149747eddb7d5555b0670a3679dd150f711bf7f1fd01776af433`
→ v11 + v13 `source_archive.py` `BUNDLE_SHA256` → 7 份 `README.license`
→ `PATCH-NOTES.md` + `worklog.md` + 本报告 → 三个 zip 同批次。

**落地顺序（沿用 round93）**：先直推 `Regalia-round94-direct-push.zip`
（含 v11/v13 脚本与 `.github/` 文件——上传通道 preflight 会结构性跳过
它们，放进 `upload.zip` 等于白传），再替换根 `upload.zip`。两者必须
同批次，否则复现 04:43 CodeRabbit Major 的 pin/bundle 不一致。

## 5. 验证

| 项 | 结果 |
|---|---|
| `build-chess.py` ×2 | 逐字节一致 |
| 拼接 JS `node --check` | OK（1,473,273 chars） |
| 10 个模块 + stats.html 内联 script | 全部 OK |
| 20 个 Java 括号平衡 / 13 个 py 编译 / YAML+XML 解析 | 全部 OK |
| `round94-contract-checks.py` | **23/23** |
| 跨域契约双向差集 | 空（iface=100，含新增 `ackMainBackHandledForGeneration`） |
| 台账 `.java`/`.js` 名集合 ⊇ 真实文件集合 | 成立 |
| 通道 preflight | skipped=0 / rejected=0 |
| 落地模拟（直推 + upload） | 零漂移 |
| v11/v13 `source-gate.py` check 计数 | 保持 27/38（仅范围登记） |

## 6. 如实说明的取舍与未做项

- **未去掉 `unzip-folder-optimized.yml` 的 `on.push.paths`**：它是
  FIX-5 / FIX-11 的防循环设计（bot 自动提交靠 `zip_exists` 守卫），
  去掉会让「无 upload.zip 的二次 push」也进 commit job。§9.1 的真实
  缺口（直推 upload 不触发安全 CI）已由 6 个 workflow 补分支闭合，
  此项留待单独验证的流程轮。
- **P1-27 只做语义澄清**（`hasStoragePermission` 的契约注释 +
  `requestStoragePermission` 的 UI 线程编组），**未**改成授予检查、
  **未**停用遗留桥接方法——那是 P5 清理项。
- §9.3 / §9.4 的行为断言以**独立脚本**交付，未改动
  `source-checks.py` / `source-gate.py` 的现有断言，因此
  24/24 与 38/38 计数不受影响。
- v11/v13 的三条 RANGE REGISTRATION 是相对 fixed base f783179 的
  范围登记（与 round-91 同类），**不是安全放宽**。
- **未做**：APK 重签、`abortOnError` 翻转、`main`/PR#68 冲突、
  引擎二进制下载任务、§12 已验证无问题的项。
- 门禁 v13 38/38、v11 27/27、integration 19/19 等需在**真实 CI**
  复跑确认；本轮本地验证为静态 + 行为断言，不谎称已跑完整 CI battery。
