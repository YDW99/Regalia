# v1.2.4 round-91 delivery report

> 生成：2026-12-02（Asia/Shanghai）
> 基线：`upload@1de6b424098c0f287ccba43a6ceadd1105b7010e`（617 tracked，round-89 已落库）
> 依据：《Regalia-PR68-Sonar筛选报告》《Regalia-upload-全量代码审查报告v2-修订版》
> 《此后上传 upload.zip 需要注意些什么？.md》
> 本文件按 `verifier/runs/` append-only 惯例随 `upload.zip` 落库。

---

## 0. 一句话结论

本轮把 SonarCloud PR#68 采纳项中**经复核仍成立的 8 条**与 v2 修订版**仍待修 21 条中的 20 条**收口为 33 文件补丁包，并另出 24 成员 `upload.zip`。实施过程中新发现 **2 条 Sonar 误报**（#21、#22）并剔除；`build.gradle` 的 `abortOnError` 因双门禁 effective-form 契约冲突只做 CI 侧半条；APK 重签、`main` / PR #68 冲突、远端写操作明确留给用户确认。

**最关键的工程约束**：`chess.src` → `chess.html` → v11/v13 `BUNDLE_SHA256` → 台账是**一个原子变更**。规则程序必须先直推，再传 `upload.zip`；顺序反了 CI 必红。

---

## 1. 判定表（含本轮新发现的误报）

### 1.1 SonarCloud PR#68（39 条 annotations，本轮处理「采纳」子集）

| 编号 | 位置 | 原筛选 | 本轮复核 | 处置 |
|---|---|---|---|---|
| #21 failure | `chess.src/ui.js:2310` | 采纳（真 bug） | **误报** | **剔除**。`game-logic.js:46` 已有模块级 `let _drawClaimDeclinedHash='';`，`build-chess.py` 先内联该模块再拼 `ui.js`，组合产物只有一个全局声明。PR head 的 annotation 是单文件视角；再补一次声明会触发 `SyntaxError: Identifier has already been declared`（本地 syntax-checks 实测复现）。 |
| #22 warning | `PgnCacheManager.java:703` | 采纳 | **误报** | **剔除**。`PgnCacheManager.java:684-692` 明写：`List.sort()` 是 API 24 的 default method，`minSdk 23` 设备上抛 `NoSuchMethodError`；round-80 曾换过、round-81 改回，S9412 已被项目「accepted as a deliberate false positive」。 |
| #25 / #20 / #5 | `stats.html` 3808/3815/3827 | 采纳 | 真报 | 实施：三条超线性正则改为线性扫描 / 无歧义单字符类正则；差分 16 例 + 400 例模糊测试逐字节一致。 |
| #7 / #30 / #31 / #38 | `stats.html` 3713/3915/3846 | 采纳 | 真报 | 实施：字符类去重 `x`、删未用 `pos`、删未用 `mainMoves`。**#6「删 p2 赋值」仍是误报**（跳步语义），不实施。 |
| #15 failure | `EngineConfigHelper.java:665` | 采纳 | 真报 | 实施：`PREF_LIMIT_ELO` 常量，3 处字面量替换。 |
| 其余 13 条 | — | 剔除 | 复核维持 | 不实施（命名规范 7、`typeof` 4、注释块 1、误报 p2 1）。 |
| 其余 16 条 | — | 排期 | 复核维持 | for-of / optional chain / includes / parseInt / isNaN / 嵌套三元等简化类，优先度 6，本轮不动。 |

> 本轮同时更正上一轮筛选报告：采纳数由 10 → **8**（#21/#22 剔除），且 #21 不再被称为「唯一真 bug」。

### 1.2 v2 修订版仍待修 21 条

| 编号 | 处置 |
|---|---|
| P0-1 / P0-2 Critical | 实施：960 下 `_castleSide()` 只认显式 `castle` 标志，标准棋保留 ≥2 列兜底。 |
| P0-4 | 实施：`_pgnFirstGameSplit` 判据去掉 `\|\|_i>=2`。 |
| P0-6 | 实施：`KEY_HASH` / `KEY_MOVE_OVERHEAD` 补下限并计入 `clamped`。 |
| P0-7 | 实施：新增 `_pgnCacheImportEpoch`，`.then` 用代次判定，不再复用会被 `_resetGameUIState()` 清掉的忙标志。 |
| P0-8 | 实施：两处 a1/h1 兜底仅在 `findCastlingRooks` 不可用时生效。 |
| P0-14 | 实施：`sonarcloud.yml` 补 `actions/checkout@v4`（fetch-depth 0）+ `contents: read`。 |
| P0-16 | **部分实施**：`android-ci.yml` 新增 advisory `lint-check` job，让 lint 真正跑起来并上传报告；`build.gradle` 的 `abortOnError false` **未改**（见 §4）。 |
| P0-17 | 实施：`hasWord()` 词边界匹配器替换 8 处 `combined.includes(k)`，保留全部词表（含中文与 2 字母词）。 |
| P1-1 / P1-2 | 实施：`optionsBuilder`、`engineName`、`engineAuthor`、`currentEnginePath` 加 `volatile`。 |
| P1-3 | 实施：`openUrlInBrowser` 的 `startActivity` 包 `runOnUiThread`。 |
| P1-4 | 实施：`MainActivity` / `StatsActivity` 增 `backFallbackGeneration`，陈旧 BACK 兜底不再 `finish()`。 |
| P1-5 | 实施：从 UCI 白名单移除 `setoption` / `position` / `go`（JS 侧唯一 `sendToEngine` 调用是 `'stop'`）。 |
| P1-6 | 实施：`engine_jni.cpp` 的 `LOGE` 不再打印应用私有绝对路径。 |
| P1-7 | 实施：`_setupFEN = fenStr.trim()`。 |
| P1-8 | 实施：导出 PGN / 打开统计页两处 `_bridgeCall(...,undefined,false)`。 |
| P1-13 | 实施：`.gitignore` 补 `*.p12 *.pfx *.pem *.key *.idsig keystore-info.txt regalia-signing.env`。 |
| P2-1 | 实施：`verify-apk.py` 的 `JAVA_HOME` / `apksigner` / `aapt` 默认值改为跟随 runner 的 `$ANDROID_HOME`。 |
| P4-1 | 实施：删主应用 6 条死 i18n 表项（**`stats.html` 有独立同名 `fen_copied` 键并被调用，未动**）。 |
| P4-4 | 实施：`BUILDING.md` 本地复现配方的 `chmod +x gradlew` 移到 `git add` 之前（原配方在 commit 之后才 `git update-index --chmod`，只改索引不改提交树）。**复核更正**：按精确 SHA 先 fetch 再建分支的做法不是本轮改动——`git fetch --no-tags origin <SHA>` 已由 round-87 T-33 落在 `BUILDING.md:152`，本轮只修 chmod 时序。 |

**21 条中未闭环 1 条**：P0-16 的 `abortOnError` 半条（§4）。

### 1.3 配套登记（必须同批）

`.github/workflows/sonarcloud.yml`、`.github/workflows/issue-auto-label.yml`、
`src/main/cpp/engine_jni.cpp` 三条路径不在 v11/v13 `allowed_exact`。本轮在两套
`source-gate.py` 的 `allowed_exact` 各登记一次——这是相对固定基线 `f783179` 的
**范围登记**（文件本就在树里、此前字节未变），不是放宽任何安全检查；`check()`
调用数保持 v11 27 / v13 38。只改文件不同步门禁 → `OUT_OF_SCOPE` 红。

---

## 2. 原子变更与双 pin

```
chess.src/{game-logic,tablebase,ui,ai-bridge}.js
        │  build-chess.py ×2（逐字节一致）
        ▼
src/main/assets/chess.html   25,272 LF 行 / 1,555,779 B
        │  SHA-256
        ▼
ab4b0aea9697a8796bb5ae877bd6570cee4fe8b5b9569683402de52c64cffcd7
        │
        ├── verifier/v11/source_archive.py  BUNDLE_SHA256
        ├── verifier/v13/source_archive.py  BUNDLE_SHA256
        └── 7 份 README.license + PATCH-NOTES / worklog / BUILDING（append-only 留痕）
```

round-89 旧 pin `5cc250253f7122b999795b8523b3017e6dd946749d728493234ce1f84f2e2d36`
保留在历史条目中，绝不回退归档或重打包 `LICENSE&NOTICE.zip`（本轮归档零改动，
v13 `EXPECTED_LICENSE_SHA256` 保持 `6deebe3a…`）。

---

## 3. 验收矩阵（本地实跑）

| 检查 | 结果 |
|---|---|
| `build-chess.py` 连续两次 | 逐字节一致，25,272 行 / 1,555,779 B |
| `verifier/v13/source-gate.py --base /tmp/r77base` | **38/38 OK**，`OUT_OF_SCOPE` 空 |
| `verifier/v11/source-gate.py --base f783179…` | **27/27 OK**，`OUT_OF_SCOPE` 空 |
| `verifier/v13/source-checks.py` | 24/24 |
| `verifier/v13/syntax-checks.py` | `js_modules=10 inline_scripts=1 python_files=12` OK |
| `verifier/v13/integration-tests.py`（带 `REGALIA_R77_BASE`） | **19/19** |
| `node verifier/v13/rav-flatten-diff.js` | **10/10**（含 FEN 起始编号、`;` 注释换行、非嵌套逐字节不变） |
| 自建差分 `round91/verify.js` | **14/14**：header/终止标记/FEN 三处改写 16 例 + 400 例模糊逐字节一致；60k 未闭合 header 线性扫描 < 1.5 s；P0-4 三例；Chess960 P0-1/2/8 与显式标志回归 |
| Chess960 复现（node vm） | `legalMoves()` 前后 rank1 逐格相同、d1 车仍在；`_castleSide(b1→c1)=null`；`makeMv`/`makeMvInPlace` 同哈希；`mv.to.castle` 仍被采信 |
| 3 个 workflow `yaml.safe_load` | 全部通过 |
| `gradlew` 索引模式 | `100755`（门禁树实跑前已 chmod） |

---

## 4. 明确未闭环 / 留给用户

1. **P0-16 半条**：`build.gradle` 的 `abortOnError false` 未改。v11/v13
   `source-gate.py` 用 `effective_gradle_script()` 把 `build.gradle` 与固定基线的
   **有效形式**逐行比对（注释剥离、字符串保留），只允许 round-83 版本号的
   三处映射；改 `abortOnError` 会让该 check 红。按项目纪律「看到红项别急着放宽
   白名单」，本轮不放宽门禁契约，改为先让 lint 跑起来（advisory job）。
   要让 error 级规则真正阻断构建，需单独一轮做门禁范围登记 + `abortOnError true` +
   把 advisory 改成阻断。
2. **APK 重签**：本轮是源码补丁，`chess.html` 字节已变，1.2.4 APK 仍是旧产物。
   发布链的 APK 构建 + 六连验 + 重签不在本包内。
3. **`main` / PR #68**：`upload.zip` 通道只改当前 push 的分支；`main@a3446ea`
   仍是 round-85 状态、PR #68 为 `dirty`（真实合并冲突）。需用户确认合并/解冲突。
4. **Sonar 简化类 16 条、命名规范 7 条、`typeof` 4 条**：按优先度 6 / 项目风格
   冲突维持不实施。
5. **远端写操作**（合并 PR、推 `main`、发布、改 PR 标题描述）不由本地绿标推导。

---

## 5. 成员清单

### 5.1 补丁包（33 成员，按仓库目录结构，解压即覆盖）

```
.github/workflows/     android-ci.yml, issue-auto-label.yml, sonarcloud.yml
.gitignore
根目录                 BUILDING.md, PATCH-NOTES.md, worklog.md
assets/                README.license
Manual/                README.license
src/main/              README.license
src/main/assets/       chess.html, stats.html, README.license
src/main/assets/chess.src/   README.license, ai-bridge.js, game-logic.js,
                             tablebase.js, ui.js
src/main/cpp/          engine_jni.cpp
src/main/java/com/Regalia/  EngineConfigHelper.java, EngineSettingsHelper.java,
                            JsBridgeGateway.java, MainActivity.java, README.license,
                            StatsActivity.java, StockfishNative.java
verifier/              README.license
verifier/runs/         round91-delivery-report.md（新增，本文件）
verifier/v11/          source-gate.py, source_archive.py
verifier/v13/          source-gate.py, source_archive.py, verify-apk.py
```

### 5.2 `upload.zip`（24 成员）

上表去掉 9 个「必须直推」项：
`.github/workflows/*`（3）、`.gitignore`、`verifier/v11/*`（2）、
`verifier/v13/*`（3）。其余 24 个全部入包，含 `verifier/README.license`
与 `verifier/runs/round91-delivery-report.md`（`PROTECTED_DIR_COMPONENTS` 只含
`.git/.github/gradle`，`verifier/` 与 `verifier/runs/` 可随通道落库，与 round-90 同例）。

**包内绝不含**：`gradlew`、`src/main/jniLibs/`、`.so`、`.jks`/`.keystore`、
`__pycache__`、`local.properties`、非根路径 `upload.zip`、多余顶层目录。
两包互相独立，补丁包不含自身或 `upload.zip`。

---

## 6. 落地顺序（照此执行，否则必红）

1. **先直推 9 个规则/配置文件**（不要放进 `upload.zip`）：
   `verifier/v11/source-gate.py`、`verifier/v11/source_archive.py`、
   `verifier/v13/source-gate.py`、`verifier/v13/source_archive.py`、
   `verifier/v13/verify-apk.py`、`.github/workflows/sonarcloud.yml`、
   `.github/workflows/android-ci.yml`、`.github/workflows/issue-auto-label.yml`、
   `.gitignore`。
   > 其中 v11/v13 `source_archive.py` 必须是**已同步新 `BUNDLE_SHA256`** 的版本，
   > 否则新 `chess.html` 会被旧 pin 判红。顺序反了 → CI 用「旧 pin + 新 bundle」必红。
2. 确认仓库中**无**非根路径 `upload.zip`；`.github` 前导点不能丢；用「Upload files」
   而非粘贴文本；包别拖进 `verifier/`；顶层不要多套一层文件夹。
3. 根目录放一份 `upload.zip` → 触发全链 → 绿 → bot 自动提交 → 自动只读复核再绿一次。
4. 落库核对：**先** `git ls-tree -r --name-only HEAD > /tmp/r92_tree.txt`
   （必须带 tree-ish `HEAD`；用重定向而非管道，避免 `grep` 吞掉
   `git ls-tree` 自身的失败），**再** `! grep -qi 'upload\.zip' /tmp/r92_tree.txt`
   为空；等价写法 `set -o pipefail` 后
   `git ls-tree -r --name-only HEAD | grep -i upload.zip` 无匹配。
   `gradlew` index `100755`、无 `__pycache__`、6 个 check-runs 全 success、
   `BUNDLE_SHA256` 与 `chess.html` 一致（本轮应等于 §2 的新哈希）。
5. **只想再验证一次** → `Run workflow`（`confirm_overwrite=false`）走只读 smoke，
   不传 zip；`unzip_and_commit=skipped` 是设计内。
6. 远端写操作仍需你确认。

**回滚**：补丁包只覆盖 33 个文件，逐文件 `git diff` 可核；
`LICENSE&NOTICE.zip`、`gradlew`、`version.properties`、引擎二进制与签名材料
本轮零改动。禁止 `git reset --hard` / `git clean -fdx` / `git restore .`。


---

## 附录 A：CI run #113 回归勘误（交付后补记）

`https://github.com/YDW99/Regalia/actions/runs/46719083722/job/142899225711`
（commit `3c68280`，run #113）失败。在**真实 CI 树**上复现得到的确切
输出不是注解里猜测的「护栏 passed!=total 半升级」，而是：

```
OUT_OF_SCOPE .github/ISSUE_TEMPLATE/bug_report.yml
OUT_OF_SCOPE .github/ISSUE_TEMPLATE/feature_request.yml
AssertionError: no out-of-scope repository changes against fixed base
```

同时 `rav-flatten-diff.js`（CI 已有的 11 测试版）报
`FAIL a "}" inside a ";" comment cannot leak its text as moves (round-90)`、
`passed=10 total=11`。

**三个根因，全部是交付方基线选择错误**：

1. round91 的 `verifier/v11|v13/source-gate.py` 由本地 `1de6b42` 派生，
   该基线早于 round90 补丁包；round91 只加了 3 条新路径登记，把
   round90 已登记的 2 条 ISSUE_TEMPLATE 路径丢掉了。用户直推后白名单
   回退 → `OUT_OF_SCOPE`。**已在两套门禁补回**，27/38 checks 不变。
2. `stats.html` 同样以旧基线生成，覆盖时回退了 round90 已落库的
   R90-01（`; ` 注释逐字输出 + 换行）与 R90-02（导入失效移到 `if(text)`
   提交点），使 `}` 注入哨兵失败。**已改以 CI 树 `3c68280` 为基线重建**，
   round90 修复与 round91 的 Sonar 改动同时在场。
3. `PATCH-NOTES.md` / `worklog.md` 曾以旧基线整体替换，会回退 round90
   台账。**已改为在 CI 版上置顶 / 尾追加**，历史正文零改动。

**关于那条「HALF-UPGRADED」注解**：FIX-45 的 `run_guard` 对任何失败都会
输出该通用提示，本次真实失败是 `OUT_OF_SCOPE` 与 `}` 注入哨兵，
**不是**「规则程序没直推」——用户其实已直推 9 个规则文件中的 7 个。
注解具有误导性，不作为诊断依据。

**修复后的落地动作**：直推 2 个修正版 `source-gate.py` → **替换根目录
`upload.zip` 为本轮重出的包**（旧的 36 成员 / 1,507,831 B 包必须丢弃）
→ Re-run。两项缺一不可。

本地在「CI 真实树 + 直推 2 + 新 upload.zip」上复跑：
v13 38/38、v11 27/27、`rav-flatten-diff` 11/11、source-checks 24/24、
syntax-checks OK、integration 19/19。
