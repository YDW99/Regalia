# Regalia v1.2.4 — round-88 / round-89 交付报告（合并补丁）

- 生成时间：2026-12-01（Asia/Shanghai）
- 基线：`Regalia-v1.2.4-round87-patch.txt`（ZIP 格式，用户改后缀为 `.zip` 后解压；
  49 文件）
- 产物：`Regalia-v1.2.4-round87-88-89-merged-patch.zip`，按仓库目录结构组织，
  **解压即覆盖**。

---

## 1. 三个轮次的定义

| 轮次 | 内容 | 文件数 |
|---|---|---|
| round-87 | 原始增量补丁（业务源码、文档、verifier 规则程序、两个 workflow 的 419/246 行版） | 49 |
| round-88 | 交付链工程 FIX-1~43（覆盖其中 13 个路径） | 13 |
| round-89 | CodeRabbit PR#68 五批复审的采纳项、文档更新、新增本文件 | 见下 |

**合并规则**：以 round-87 补丁包为底 → round-88 的 13 个文件逐路径覆盖 →
round-89 就地修订。同名文件只保留最终版（例如
`.github/workflows/unzip-folder-optimized.yml` 419 → 1203 行，
`verifier/v13/source-gate.py` 584 → 1037 行）。

## 2. round-88 摘要（FIX-1~43）

- 候选树门禁验证 `checkout ⊕ upload.zip` 的同一棵树；`gated.tar` 单文件传输
  保留 `.github/` / `.mobsf` 等隐藏成员；逐成员 sha256 在 `git add` 前校验。
- trusted verifier 只读快照：上传包不能替换实际执行的门禁程序。
- 跨 job `outputs`、`[skip ci]` 移除、分段启用护栏、无 ZIP 的 smoke path、
  `gradlew` 由 commit job 落 `100755`。
- FIX-42：gate 索引由 `checkout tracked ∪ staged` 精确重建，`.gitignore` 不再
  静默丢弃 PR 强制提交的文件；移除 `--exclude=__pycache__`。
- FIX-43：非根 `upload.zip` 在 Initialize 给出可读诊断（CI run #105 的裸
  `OUT_OF_SCOPE`）。
- `release-helper.yml`：分页找基线、SHA-256 绑定自动生成正文、降级 changelog、
  权限下移到 job 级、分类优先级修正。

## 3. round-89 采纳项（CodeRabbit 5 批）

| # | 文件 | 修复 |
|---|---|---|
| 1 | `chess.src/ui.js` | `_clockSpanHtml()` 移到模块顶层（Major，计时对局玩家栏不再 `ReferenceError`） |
| 2 | `chess.html` | 用 `build-chess.py` 确定性重建（两次逐字节一致） |
| 3 | `verifier/v11` 与 `verifier/v13` 的 `source_archive.py` | `BUNDLE_SHA256` → `5cc250253f7122b999795b8523b3017e6dd946749d728493234ce1f84f2e2d36` |
| 4 | `stats.html` | 数字与句点间空白的回合编号 |
| 5 | `stats.html` | 第一列 % PGN 转义行整行跳过 |
| 6 | `stats.html` | 展平与统计解析共用未加引号 FEN |
| 7 | `stats.html` | 去重后为顶层变例生成空替换项 |
| 8 | `stats.html` | 结束标记前保留原始换行分隔符 |
| 9 | `stats.html` | `;` 注释改写为花括号注释；渲染器在括号/走法收集前跳过 `;` / % 注释（Major） |
| 10 | `PgnCacheManager.java` | 覆盖保存刷新独立 LRU 访问时间 |
| 11 | `StatsActivity.java` + `stats.html` | 导入 token 在**消费端**拒绝过期文件读取 |
| 12 | `verifier/v11/source-gate.py` | 移植 v13 严格 fallback 验证器（Major，`throw` 不再被吞） |
| 13 | `verifier/v13/source-gate.py` | FIX-44：诊断变量**缺失定义**也拒绝归一化 |
| 14 | `archive-scan-lzma-test.py` | 失败时 `raise SystemExit(1)` |
| 15 | `perft-test.js` | Chess960 `d2===528` / `d3===12189`（python-chess 1.11.2 独立核验） |
| 16 | `rav-flatten-diff.js` | 负向测试比较正常/变异输出，不再与原始输入比较 |
| 17 | md 文档 | PATCH-NOTES / worklog / BUILDING / round86 报告 / README / PRIVACY / LICENSES |

## 4. 剔除的误报（实测依据）

| 批注 | 判定 |
|---|---|
| `BUNDLE_SHA256` 应改成 `83f4b3f7…` | **误报**。那是 round-86 的旧值；round-87 包的 `chess.html` 实测为 `4e4ae17b9e1b2ec878725801270f13a7d2474bcbdc0c38dd11df6055147ac62b`，与常量一致。改成它是回退。本轮因重建 `chess.html` 才更新为新值 |
| `rav-dedup-test.js` 起始锚点 / `_variationKey` 不存在 | **误报**。`_VARIATION_SKIP_GROUPS`、`_variationKey` 在 `ai-bridge.js` 里分别有 2 / 6 处，脚本 rc=0、11/11 通过 |
| `rav-flatten-diff.js` 的 `_pgnTokenizeBody` 锚点不存在 | **误报**。round-87 基线里存在且 `loadFlattener` 正是用它，脚本 rc=0 |
| 负向变异正则 `c===';'` 不匹配 | **误报**。实测该正则对 `stats.html` 匹配成功 |
| `github` 子串规则过宽 / gradle 目录保护过宽 | 前者已由 round-88 FIX-36 收窄；后者是误报（wrapper 逐字节钉在固定基线，`PR#61` 正因此被拒） |
| `--exclude=src/main/jniLibs` 仍在 | 过时描述；FIX-32 已从实际 tar 命令删除 |
| 03:10 的两条 Major | 已由 round-88 FIX-42 解决，本轮不重复改动 |

## 5. 验证

- 全部 6 个护栏在完整仓库树上绿：archive-scan-lzma 7/7、perft 23/23、
  rav-dedup 11/11、rav-flatten-diff 10/10、eval-persistence 19/19、
  draw-claim-scope 10/10。
- `v11` / `v13` `source-gate.py` 的 fallback 验证器对「块内注入 throw」、
  「删除 / 重复诊断 def」全部返回红；纯措辞更新仍绿。
- 展平器 6 个 round-89 场景 + 基线场景逐项实测；`stats.html` 全部 `<script>`
  `node --check` 通过。
- `python3 build-chess.py` 两次输出逐字节一致。

## 6. 落地顺序（安卓 / 网页上传同样适用）

1. 解压合并补丁 zip，按目录结构覆盖到仓库（`.github/workflows/`、
   `verifier/v11|v13/`、`src/main/assets/` 等路径保持原样）。
2. **规则程序与 workflow 直接提交**（不要放进 `upload.zip`，新 preflight 会
   skip 掉 `verifier/v11|v13/` 与 `.github/`）。
3. 确认仓库里没有非根的 `upload.zip`（FIX-43 会给出可读诊断）。
4. 根目录放一份 `upload.zip` 触发 CI；全链绿后 commit job 落业务文件、
   `gradlew` 变 `100755`、删除根 `upload.zip`，随后自动只读复核再绿一次。

> 远端写操作（提交 / 合并 / 关闭）仍由仓库所有者确认后执行。
