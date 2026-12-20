# 已知问题

> **适用范围**：v1.2.4 (versionCode 10204) · 固定审查基线 `a04b7c0` + round-113 工作树
> **事实来源**：当前源码、workflow 与可复现验证；远端和设备状态不由此页推定
> **最后核对**：2026-12-06 · 核对方式：见各条「复算」与验证边界

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

本页只记录**当前仍然存在的限制与审计风险**。已经修复的问题不在此页冒充现存缺陷；历史见仓库 `PATCH-NOTES.md` 与 `worklog.md`。静态检查、host-Java stub、Node fixture 和 GitHub Actions 实跑是不同证据层级，不能互相替代。

## 一、CI 构建 debug APK，但不交付签名 release APK

**位置**：`.github/workflows/`（当前 **<!-- fact:workflow-count -->13<!-- /fact --> 个** workflow）

`android-ci.yml` 的 `debug-package` job 会删除既有标准 debug key 后运行 `assembleDebug`，检查 key 自动重建，定位 `build/outputs/apk/debug/` 下唯一 APK 并调用 `apksigner`。该 job 不上传 debug key 或 APK，也不使用发布签名配置。

**边界**：CI 全绿不代表已经产生可发布的签名 APK，更不代表 release 的 v1/v2/v3 签名、上传证书身份或 HyperOS 设备兼容性已验收。release 仍须按 [从源码构建](Building) 单独构建和验证。

复算：

```bash
python3 - <<'PY'
from pathlib import Path
import yaml  # 需要 PyYAML；无该依赖时改用 `ls .github/workflows/*.yml | wc -l` 复算
for p in sorted(Path('.github/workflows').glob('*.yml')):
    yaml.safe_load(p.read_text())
print(len(list(Path('.github/workflows').glob('*.yml'))))
PY
```

## 二、Lint 已阻断，但静态通过不等于设备验收

**位置**：`build.gradle`、`lint.xml`、`lint-baseline.xml`、`.github/workflows/android-ci.yml`

当前 `abortOnError true`、`checkReleaseBuilds true`，`NewApi` 为 error，required lint job 不再 `continue-on-error`。API 23–25 的振动回退仍保留；JavaScript 豁免只落在实际配置本地 WebView 的方法上，配套导航限制和 file/content/universal-file access 禁止项。

**仍须注意**：0 error 不等于 0 warning；lint、本地 debug 构建和 apksigner 静态验签不能证明 Android 生命周期、引擎并发与恢复、SAF、TalkBack、断电持久化或 HyperOS 真机行为。上述项目需要模拟器或物理设备证据，并应记录 Android／HyperOS 版本与测试步骤。

## 三、验证器断言强度仍需逐条审查

**位置**：`verifier/v11/`、`verifier/v13/`

历史断言中仍有“检查精确文本形状”的形态，不能一概等同于行为验证。许可计数是一个已经修正的例子：round-71/round-77 的 15/16 只作为历史条目保留；当前值由两套 source-gate 按真实 `src/main/java/com/Regalia/*.java` 文件集动态计算，`source-checks.py` 独立核对顶部指针。当前为 <!-- fact:java-files -->20<!-- /fact --> 个顶层 Java 文件，不再把当前值钉成 16。

**实践建议**：新增门禁优先验证文件集、状态机、故障注入和真实脚本行为。`atomic-file-store-test.py`、round-112 固定基线 A/B、round-113 评估契约与 workflow fixture 属于行为证据；仅匹配字符串存在的检查仍需说明其覆盖边界。

## 四、桥接面审计是持续任务

当前共有 **<!-- fact:bridge-methods -->103<!-- /fact --> 个** `@JavascriptInterface` 方法声明，按唯一方法名计 **<!-- fact:bridge-method-names -->97<!-- /fact --> 个**。主对页 `StockfishNative` 为 **<!-- fact:bridge-methods-stockfish -->88<!-- /fact -->** 个，统计页 `StatsActivity` 为 **<!-- fact:bridge-methods-stats -->15<!-- /fact -->** 个；复算：`python3 verifier/v13/wiki-facts.py`。

**口径**：直接 `grep -o` 会把注释里的注解名也计入，不能当作方法声明数。JS 没有调用点也只是审计线索——方法可能由 Java 内部调用或供未来页面使用，不据此直接删除。任何新增桥接方法都应复核输入校验、线程、持久化与页面暴露范围，见 [架构](Architecture) 的「跨域契约」。**round-184 更新**：本轮对全仓 JS/HTML/verifier/assets 复核确认零引用后，删除了 `StockfishNative` 中 6 个桥接方法（`requestMultiPV`/`getMultiPVResult`/`isAutoConfig`/`deletePGNCache`/`getPGNCacheTags`/`setHapticEnabled`）与只写字段 `_lastMultiPVJson`，声明数由 109 收敛到 103（`StockfishNative` 94→88，`StatsActivity` 15 不变）；`isAutoConfigEnabled` 回调与仍在用的 `deletePGNCaches` 等保留。

## 五、构建指纹必须复算，历史文档值不是当前指针

根文档和轮次记录保存了许多历史 `chess.html` 指纹。它们用于追溯当时交付，不应被复制成当前值。当前生成物的 SHA-256 为：

<!-- fact:bundle-sha256 -->1663b4e6dd69988e1ccfb6af933ae969f267ac23c7c8be8c370c8ae9212adf25<!-- /fact -->

```bash
sha256sum src/main/assets/chess.html
python3 verifier/v13/wiki-facts.py
python3 verifier/v13/wiki-ledger.py
```

修改权威 `chess.src/` 后必须由 `build-chess.py` 重建，并同时刷新许可台账与验证器中的当前指针；不得直接手改 `chess.html`，也不得用旧 APK 或旧 ZIP 证明新源码状态。

## 六、长文档包含大量历史记录

`README.md`、`BUILDING.md`、`PRIVACY.md`、`PATCH-NOTES.md` 和验证器索引保留了较长的逐轮历史。具体字节数、行数和轮次位置会持续变化，本页不再沉积一组无法自动复算的数字。

**使用方式**：当前操作先读文件前置的通用说明与 [Wiki](Home)；历史记录用于追溯，不应覆盖当前构建、隐私或安全边界。更新日志保持由上至下从新到旧，新增条目不得把旧事实改写成当前事实。**例外**：仓库根 `README.md` 的轮次记录是**按轮次追加**（最旧在上、最新在下），与 `Home.md` 第 48 行的说明一致；`PATCH-NOTES.md` 的逐条记录按 append-only 约定追加到文件末尾（最新在下）；`verifier/README.md` 同样保留按轮追加的验证器索引；本页其余文档一律从新到旧。

## 七、version.properties 不是 Release 发布证明

`version.properties` 声明源码版本 **v1.2.4 / 10204**，但它不能证明某个 GitHub Release 已创建、某 APK 已上传或某分支已推送。Release 列表和 workflow run 是随时间变化的远端状态，必须在需要时单独查询并注明查询时间。

本地生成的 APK 同样不等于已发布。远端写操作前必须展示变更并取得明确授权；不得根据历史授权自动 push、merge、发布或修改 PR。

## 八、恢复快照的重复局面计数已改为逐 ply 重放（round-124 落地）

**位置**：`src/main/assets/chess.src/ui.js` 的 `_recoveryDecodeState()` / `_recoveryReplayCounts()`，以及 `game-logic.js` 的 `_positionKey()` / `cloneS()`

round-124 起，恢复**不再**用快照里保存的 `restored.hash` 播种 `posCount`：快照自带的计数一律不信任，改为从初始局面**逐 ply 重放** `moveRecords`，用 `_positionKey()`（棋子＋行棋方＋绑具体王车的易位权＋仅合法时计入的 EP，139 字符定宽键）重建当前局面与每个历史前缀的计数。重放无法完成时**不再静默重置为 1**，而是清空计数并置 `repetitionUnknown`（三次申领与五次自动判和同时停用，并给出中英提示）；该标志随 `cloneS()` 传播，只有开新局或成功重建历史时才清除。

**仍然存在的限制**：Zobrist 哈希本身仍未在恢复时重算（`syncHash()` 只在落子路径上调用），因此跨版本快照的 `hash` 字段仍可能与当前规则不一致——但它**不再参与重复局面判定**，请勿再用它重建 `posCount`（round-117 记录的「先 `syncHash(restored)` 再用重算后的键重建」这一修复方向已作废）。

**来源**：PR #68 CodeRabbit 评审（round-117 分诊条目 A-5 → round-124 规则包 B7/N03 落地；第五批评审 B5-21 指出本节未同步）。

## 防回归说明：本轮已闭合的旧文档结论

以下旧结论已不再成立，保留此清单是为了防止从旧报告复制回来：

- “当前许可计数被钉成 16”——已改为真实文件集动态计数，历史 15/16 与当前指针分离。
- “Lint 不阻断构建”——已改为阻断；本轮 API 23–25 与 WebView lint 错误已修复或作最窄局部豁免。
- “没有任何 workflow 构建 APK”——已有 debug-package；仍没有由该 job 交付的签名 release APK。
- “publish-wiki 无 paths 过滤”——实际仅由 `docs/wiki/**` 和该 workflow 自身触发，另有手动入口。
- “wiki 门禁不在 verifier 电池中”——三个 wiki 门禁已接入电池；电池当前为 35 个顶层检查项，见 [验证与门禁](Verification)。
- “手动 issue 编号可直接 parseInt”——现在要求非空十进制正整数且为安全整数，并在任何 `issues.get` 前失败。
- “AI 摘要直接经 shell 发布”——现在由 API 发布，使用 1200 字上限的单段纯文本净化；空输出不评论，链接、提及、HTML 与 Markdown 被中和。
- “fork 评论 403 会丢失通知”——403 回退到 job summary，非 403 错误仍然失败。

## 如何汇报新问题

发现新缺陷时，请提供：

1. **位置**：`file:line` 或可定位的符号；
2. **触发序列**：从用户操作到错误结果的完整步骤；
3. **违反的不变量**：违反哪条设计约束；
4. **验证方式**：可执行的复现命令或步骤，以及证据层级（源码、Node、host-Java、模拟器、真机或 Actions）。

## 附：此前已确认修复、不要重复排查的项目

以下仅作防回归索引，具体实现以当前源码为准：

- 引擎退出后被旧回调复活、握手超时阻断恢复、选项能力为空误判支持。
- setup 窗口丢失 stop —— **仅部分覆盖**：`startPonder()` 派发前已复查停止请求，**round-123 起写完 `go ponder` 后还会按 `_lastStopSeq` 补发 stop**（R123-04），所以落在「最后一次检查」与「dispatch」之间的 stop 已被外层补偿接住；**round-124 起** `sendUciCommand()` 在写入边界内按 `_lastStopSeq` 取消被 stop 覆盖的 `go`（CR-6/B23），这条丢失 stop 的路径已闭合；其它取消交错（丢弃标记规则、`setoption`→`isready` 非原子对）仍未解决，详见 [引擎集成](Engine-Integration)，不要把取消竞态当作已全部解决。
- 引擎未就绪时设置静默丢弃、设置导入失败误报成功、写入绕过原子发布。
- 翻转棋盘导致引擎替玩家走棋、`Skill Level 0` 被默认值表达式覆盖。
- round-112 的 PGN 重命名、引擎错误表面、SAF 中英反馈、缓存上限、导出清理、进度快照与选项批处理问题。
- round-113 已验证的 White-POV 分差／mate 契约、黑先统计映射、workflow 超时与上述公开输出安全问题。

## 相关页面

- [架构](Architecture) · [验证与门禁](Verification) · [代码地图](Code-Map)
- [安全姿态](Security-Posture) · [常见故障](Troubleshooting) · [许可](License)
