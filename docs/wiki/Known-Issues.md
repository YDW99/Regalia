# 已知问题

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：`upload` 分支 HEAD（`7906f61655c58f008b20f398b606fe54d37302c3`）的静态审查与可复现验证
> **最后核对**：2026-12-05 · 核对方式：见各条「验证」

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

本页记录**当前代码中仍然存在**的问题，每条给出位置、现象与复现方式。

> **口径说明**：本页只写"现在还有"。已修复的问题不在此页——历史见仓库 `PATCH-NOTES.md`。
>
> ⚠️ **核对基准**：本页基于 `upload` 分支 HEAD `7906f616`（2026-12-05，round-110 已落库 / round-111 在途）。上游在该轮次修复了引擎生命周期、选项能力探测、原子写覆盖等一系列问题，因此本页比"初版审查"要短得多。**若你读到本页时 HEAD 已前进，请以仓库为准**。

## 一、许可台账漂移（唯一确定的现存缺陷）

**位置**：`src/main/README.license:73`

台账写着 `java/*.java (16 files`，而实际是 **20** 个 Java 文件；台账里还残留若干早已删除的文件名（如 `HapticHelper.java`、`UciProtocolHandler.java`）。**v13 门禁现在把这个字符串钉住了**（`check("mixed license count updated", …)`），所以这个漂移从「文档瑕疵」升级为「门禁强制维护的错误」。

复算：

```bash
ls src/main/java/com/Regalia/*.java | wc -l        # 20
grep -n 'java/\*.java (16 files' src/main/README.license
```

**为什么重要**：这份台账是证明每个文件许可归属的依据，也是 `LICENSE&NOTICE.zip` 的生成依据。台账与实际文件集不符，归档就是不准的——这不只是文档瑕疵。

**修复方向**：把计数改为脚本复算比对，并在 CI 中加门禁（见 [验证与门禁](Verification)）。

## 二、CI 不构建 APK

**位置**：`.github/workflows/`（当前 **12** 个 workflow）

复算：`ls .github/workflows/*.yml | wc -l`

**没有任何 workflow 产出 APK。** CI 负责扫描（codeql / mobsf / pmd / semgrep / sonarcloud）、代码审查（kimi-review）与元数据同步（summary），但出包是本地/手工流程。

**后果**：CI 全绿**不代表**存在可发布的产物。任何人想验证"这个分支能不能出包"，只能在本地跑一遍完整构建（见 [从源码构建](Building)）。

**修复方向**：新增一个在 `upload` 分支触发的构建 workflow，产出 unsigned APK 供验证。

## 三、Lint 不阻断构建

**位置**：`lint.xml`、`lint-baseline.xml`

仓库配置了 lint 规则，但 `abortOnError` 未设为 true，且存在 `lint-baseline.xml`（首次 `lintVitalRelease` 生成）。

**后果**：Lint 报错不会让构建失败。**不要把"构建通过"当成"静态检查干净"。**

## 四、验证器断言强度不一

**位置**：`verifier/v13/source-checks.py` 等

这是本项目最需要注意的一点：**部分断言验证的是"文本形状"而非"性质"**。

典型例子：断言许可台账中存在字符串 `"java/*.java (16 files"`——而台账确实写着 16，所以断言**通过了**，但它验证的是"这串字符还在"，不是"台账与实际一致"。这类断言在真实缺陷存在时依然绿，在正常重构时反而误报。

**实践建议**：写新门禁时，断言要指向**性质**（文件数、符号是否存在、行为是否正确），而不是文本片段的存在性。仓库里有现成的正面例子——`atomic-file-store-test.py` 用故障注入验证"重命名失败时旧字节保留且不留临时文件"，这才是正确的断言形态。

**这也是上面第一条缺陷能长期存活的原因**：门禁在验证错误的东西。

## 五、桥接面审计线索

当前 **<!-- fact:bridge-methods -->105<!-- /fact --> 个** `@JavascriptInterface` 方法声明，按唯一方法名计 **<!-- fact:bridge-method-names -->100<!-- /fact --> 个**（复算：`python3 verifier/v13/wiki-facts.py`）。**口径**：`grep -o` 注解名会得到 128，其中 23 处写在注释里，不是方法。**按 WebView 拆分**：`StockfishNative` **92** 个 + `StatsActivity` **13** 个 = **105** 个声明（来源：CodeRabbit PR #68 实测，与按注解声明逐个复算吻合；**复算命令待补**）。桥接面在扩大 —— 见 [架构](Architecture) 的「桥接面是安全面」。

- 13 个 JS 侧完全未提及
- 5 个被 JS 同名函数遮蔽（`exportEngineSettings`、`importEngineSettings`、`isChess960Mode`、`requestEngineEval`、`scanEngines`）
- `deletePGNCache` 与 JS 实际调用的 `deletePGNCaches` 同义重复
- `shutdown` 无 JS 调用

⚠️ **口径**：`@JavascriptInterface` 方法也可能被 Java 侧内部调用，"JS 无调用点"**只是审计线索，不等于死代码**。核实方式见 [架构](Architecture) 的「跨域契约」。

## 六、构建指纹在文档间漂移

仓库多份文档写着**互相矛盾**的 `chess.html` 指纹（`BUILDING.md`、`LICENSES/README.md`、`PATCH-NOTES.md` 各一份，且多数是旧值）。

**唯一可信来源**是 `verifier/v13/source_archive.py` 里钉住的值，因为它由构建流程校验。

当前 HEAD 的真实值（由 `wiki-facts.py` 复算校验）：

<!-- fact:bundle-sha256 -->220e9cc4d6fc2e094ca045120507f41d245a298cbedf8071f0e2d103f592964c<!-- /fact -->

```bash
sha256sum src/main/assets/chess.html
```

**实践建议**：永远复算，不要引用文档里的历史指纹。这也是 [验证与门禁](Verification) 中 `wiki-facts.py` 要固化的行为。

## 七、文档沉积

仓库根目录 11 个 `.md` 合计 **1,435,708 字节**。其中：

| 文档 | 沉积情况 |
|---|---|
| `README.md` | 610,344 B / 4,315 行；`## Version`（第 376 行）之后约 **3,936 行**是按轮次追加的更新日志 |
| `BUILDING.md` | 315,433 B / 4,068 行；轮次笔记**最新在上**（`round-106` 在第 6 行），通用构建说明被夹在轮次笔记之间 |
| `PRIVACY.md` | 126,652 B / 1,230 行；轮次变更同样**最新在上**（`round-100` 在第 5 行），政策正文在其后 |
| `Manual/*.html` | v1.2.4 中文手册 **259 个标题**（h3 163 + h4 96）中 **8 个带轮次编号**；全文 `round-N` 出现 **210 次** |

**后果**：想查"现在怎么构建"要翻过一千多行历史；想查隐私政策要跳过六百行变更记录。

**修复方向**：把当前内容提到最前，历史按版本归档。这正是本 Wiki 采取的相反方向——**Wiki 只写当前**。

## 八、版本号与发布状态不一致

`version.properties` 是 **v1.2.4 / 10204**，但 GitHub Releases 的最新发布仍是 **v1.2.3**。v1.2.4 的代码在 `upload` 分支上，**尚未发布为 Release**（`PATCH-NOTES.md` 的 round-96 条目把"1.2.4 APK 重签"明确列为未做事项）。

复算：

```bash
grep -E "^VERSION_" version.properties
curl -s https://api.github.com/repos/YDW99/Regalia/releases \
  | python3 -c "import json,sys;print(json.load(sys.stdin)[0]['tag_name'])"   # v1.2.3
```

**普通用户应下载 v1.2.3**。详见 [发布索引](Releases)。


## 九、近期已闭合项与在途项

> 本节只列**状态变化**，不写历史流水账（历史见仓库 `PATCH-NOTES.md` / `worklog.md`）。

**round-107 的 4 项「基线不可达」阻塞已全部闭合**（round-109 落地）：B-04（fallback 归一化器 `def` 顺序 fail-open）· 7.6（v11/v13 共享机制抽取到 `verifier/v11/_gate_common.py`）· R-06（v11 对纯模式变更失明）· R-07a（v11 禁止材料判定对齐 v13 FIX-34）。根因是固定基线 `f783179…` **不是任何 ref 的祖先**，但 `git fetch origin <sha>` 可取 —— 自此「本地跑真门禁」成为可能。

**round-110 又堵掉两个归一化器 fail-open**（均经实测复现）：跨行普通字符串（Groovy 解析失败）会被 `_group_statements` 并成合法形式；双引号里未转义的 `$5`（Groovy 报 "illegal string body character after dollar sign"）会被原样复制。两者都在 `_gate_common.py` 里修 —— round-109 抽取的收益：**一次修改 v11 与 v13 同时生效**。

**round-111（R-07b）在途**：v11 现在也会消费 `REGALIA_STAGE_MANIFEST` 并断言「staged 路径必须都在门禁索引里」（fail-closed，防未来的 `--exclude` 漂移）。门禁侧已直推；`.github/workflows/unzip-folder-optimized.yml` 的对应改动**待手动上传**（GitHub App 无 `workflows: write`）。

**两类外部审查意见的既定判定**（不要为它们触发交付链）：
- **PMD `AvoidCatchingThrowable`** —— 全仓 **205 处**，round-107 `10.1 已判定不改；round-110/111 各被报一次，均判「不值得采纳」。
- **CodeQL「Uncontrolled data used in path expression」** —— **误报**：路径来自 App 自身常量（`getExportPath()` / 固定 Downloads 路径）或经 `PgnCacheManager.sanitizeName()` 净化，且该 taint 在 round-108 之前就存在。

## 如何汇报新问题

发现新缺陷时，请提供：

1. **位置**：`file:line`
2. **触发序列**：从用户操作到错误结果的完整步骤
3. **违反的不变量**：违反哪条设计约束
4. **验证方式**：可执行的复现命令或步骤

这四项能显著缩短确认时间，也是本项目审查一直采用的格式。

## 附：已在本轮核对中确认修复的问题

以下问题在当前 HEAD 上**已不复现**，列此是为了避免重复排查（历史见 `PATCH-NOTES.md` round-94 / round-96）：

- 引擎在用户退出后被"复活"——已加代际令牌守卫（`StockfishNative.java` 约 2081 行）
- 一次握手超时永久杀死自动恢复——`cleanupFailedEngine()` 不再设置 `shutdownRequested`（约 3683 行）
- setup 窗口内到达的 `stop` 被丢弃——已加 `stopArrivedDuringSetup()` 二次检查（约 487 行）
- 选项能力集为空时误判为"支持"——`engineSupportsOption()` 现返回 false（约 4165 行）
- 引擎未就绪时设置写入被静默丢弃——18 处 `_bridgeCall` 已全部显式传 `requireEngine=false`（`ai-bridge.js`）
- 设置导入失败被报成成功——JS 侧已兼容对象与字符串两种载荷（`ai-bridge.js:4318`）
- 写入绕过原子写——`FileIoHelper.writeToFileInternal` 已改用 `AtomicFileStore.writeUtf8`（约 202 行）
- 翻转棋盘导致引擎替玩家走棋——`flipBoard()` 已改为弹出模式对话框（`ui-interactions.js:896`）
- `Skill Level 0` 被 `||20` 变成最强——已改为先 `parseInt` 再钳制

## 相关页面

- [架构](Architecture) · [验证与门禁](Verification) · [代码地图](Code-Map)
- [安全姿态](Security-Posture) · [常见故障](Troubleshooting) · [许可](License)
