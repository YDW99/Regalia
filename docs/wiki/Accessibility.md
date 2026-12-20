# 无障碍（WCAG 2.1 AA）

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 round-185（2026-12-20，基线 `upload@1891c196`）
> **事实来源**：`src/main/assets/chess.src/`、`src/main/assets/stats.html`、`src/main/java/com/Regalia/`、`verifier/v13/round182-a11y-contrast-test.js`、`verifier/v13/round180-a11y-contract-test.js`、`verifier/runs/round180-a11y-chromium.json`
> **最后核对**：2026-12-20 · 核对方式：round-182 本地实跑 44/44、round-185 契约 38/38 + 源码逐条核对

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

round-180 把 chess 主页面、统计页面与 Android WebView 外壳按 WCAG 2.1 AA 做了一轮定点改造，
并把可静态验证的契约、Chromium + axe 本地证据与无法在本环境验证的真机项分开登记。
**本页中的 Chromium/axe 结果是桌面证据，不是 Android WebView 或 TalkBack 真机通过证明。**

- 静态契约：`verifier/v13/round180-a11y-contract-test.js`（125 条断言，A/B/C/D/E/G）。
- 本地浏览器矩阵：`verifier/v13/round180-a11y-chromium.py`（chess 17 状态 × 深/浅全量 axe；
  412×915 / 915×412 / 1068×711 三视口 + 320×640 重排的 §1.5 布局不变量；stats 7 状态 × 深/浅 + 4 个数据变体；键盘 E2E；2.3.1 采样；1.4.12 注入）。
- 运行记录：`verifier/runs/round180-a11y-chromium.json`（append-only 本地证据）。
- 完整门禁口径与基线见 [验证与门禁](Verification)，既有已知项见 [已知问题](Known-Issues)。

## WCAG 2.1 AA 逐条对照

| 准则 | 级别 | 基线判定 | round-180 目标 | 任务 / 证据 |
|---|---|---|---|---|
| 1.1.1 非文本内容 | A | 缺口（棋子、图标、图表无替代文本） | 达标 | A02、A08、D10 |
| 1.2.1–1.2.5 时基媒体 | A | 不适用（无音视频） | — | — |
| 1.3.1 信息与关系 | A | 缺口（棋盘 grid 无 row；stats 无地标） | 达标 | A01、A03、D01 |
| 1.3.2 有意义的顺序 | A | 待核 | 达标（DOM 顺序 = 视觉顺序） | F02 |
| 1.3.3 感官特征 | A | 待核（提示文案依赖颜色 / 位置） | 达标（上一步角标、aria-label、文字提示） | C09、B08 |
| 1.3.4 方向 | AA | 达标（`screenOrientation="unspecified"`） | 保持 | 不改 Manifest 方向 |
| 1.3.5 识别输入目的 | AA | 部分（无 autocomplete） | 判不适用并登记（单页棋局，无身份/地址/支付表单） | A04 标签已补；见「已知例外」 |
| 1.4.1 颜色的使用 | A | 缺口（上一步、将军、落点、控制图仅用颜色） | 达标（圆点描边、吃子环、last 角标、图形符号） | C09 |
| 1.4.2 音频控制 | A | 不适用（无音视频） | — | — |
| 1.4.3 对比度（最小） | AA | 缺口（深 2–4 / 浅 29–44；stats 174 / 211） | 达标（token 调整，见下表） | C01–C07、D06–D09；F02 双主题 axe |
| 1.4.4 调整文本大小 | AA | 缺口（`setTextZoom(100)`、缩放关闭） | 达标（系统 fontScale 同步到 WebView） | E01；E02 页面内四档默认不做（见「未做/降级」） |
| 1.4.5 文本图像 | AA | 不适用 | — | — |
| 1.4.10 重排 | AA | 待核（320 CSS px） | 达标（三视口布局不变量；320 宽按同一响应式栈检查） | F02 |
| 1.4.11 非文本对比度 | AA | 缺口（白子 1.14、落点 1.22、焦点环 1.04） | 达标（白子描边、落点描边、双环焦点） | B07、C08、C09 |
| 1.4.12 文本间距 | AA | 未测 | 达标（注入 1.5 行高 / .12em 字距 / .16em 词距后无裁切） | C10、F02 |
| 1.4.13 悬停或焦点内容 | AA | 待核（`title` 提示） | 达标（补充可见文本/aria-label，不依赖悬停才能完成任务） | F02 |
| 2.1.1 键盘 | A | 缺口（stats 走法不可达；摆棋 / 开关 / 对话框） | 达标 | A02、A06、A07、B01、B02、B04、D03、D04、D05 |
| 2.1.2 无键盘陷阱 | A | 缺口（render 型对话框无 Esc / 圈闭） | 达标 | B01、B02、D04 |
| 2.1.4 字符快捷键 | A | 待核 | 达标（无全局单字符快捷键，见 B08 结论） | B08 |
| 2.2.1 计时可调 | A | 达标（默认不限时）；风险：返回兜底 250ms | 达标（默认不限时；返回兜底 800ms） | E06 |
| 2.2.2 暂停、停止、隐藏 | A | 达标（`prefers-reduced-motion`） | 保持（无限动画可被系统减弱动效关闭） | B08 |
| 2.3.1 三次闪烁 | A | 待核（落子震动） | 达标（采样未超过每秒 3 次闪烁） | B08、F02 |
| 2.4.1 绕过区块 | A | 缺口（无 skip link） | 达标（chess / stats 均有跳过链接） | B06、D01 |
| 2.4.2 网页标题 | A | 达标（`index.html.tpl:43`、`stats.html:49`） | 保持 | — |
| 2.4.3 焦点顺序 | A | 缺口（重绘丢焦点、复盘可聚焦被遮层） | 达标 | B02、B03、B05 |
| 2.4.4 链接目的 | A | 待核（关于页外链） | 达标（链接文本/aria-label 说明目的地） | F02 |
| 2.4.5 多种途径 | AA | 不适用（单页流程） | — | — |
| 2.4.6 标题与标签 | AA | 缺口（标签错误） | 达标（可见标签与可访问名一致） | A04、D10 |
| 2.4.7 焦点可见 | AA | 缺口（无 `:focus-visible`） | 达标（双环焦点 + 棋盘格 `::after` 内环） | B07、D02 |
| 2.5.1 指针手势 | A | 待核（长按稳定化为单指） | 达标（长按走单指路径，不要求多指手势） | F02 |
| 2.5.2 指针取消 | A | 达标（`onclick` 在抬起触发） | 保持 | — |
| 2.5.3 标签包含名称 | AA | 缺口（`aria-label` 覆盖可见 label） | 达标（可访问名包含可见文本） | A04、A06 |
| 2.5.4 运动触发 | A | 不适用 | — | — |
| 3.1.1 页面语言 | A | chess 达标；stats 缺口 | 达标（`lang="zh-CN"` 并随语言切换同步） | D01 |
| 3.1.2 局部语言 | AA | 待核（英文棋谱术语） | 判不适用并说明：SAN、FEN、PGN 标签属于国际通用棋谱记法/专名，不逐词翻译 | 本页登记 |
| 3.2.1 获得焦点时 | A | 达标 | 保持（不在聚焦时强制换页） | — |
| 3.2.2 输入时 | A | 缺口（`onchange` 触发重绘丢焦点） | 达标（焦点按键恢复） | B03 |
| 3.2.3 一致导航 | AA | 不适用（单页） | — | — |
| 3.2.4 一致标识 | AA | 待核 | 达标（同功能控件使用一致名称/图标语义） | F02 |
| 3.3.1 错误识别 | A | 部分（摆棋错误列表、导入 toast） | 达标（文本错误列表 + 状态区播报） | A05、D10 |
| 3.3.2 标签或说明 | A | 缺口（两个下拉框、`prompt()`） | 达标（下拉框 aria-label；粘贴 PGN 改页内对话框） | A04、D05 |
| 3.3.3 错误建议 | AA | 待核 | 达标（错误信息给出可执行的修正提示；见「已知例外」边界） | 本页登记 |
| 3.3.4 错误预防 | AA | 达标（清空 / 重置有确认与撤销） | 保持 | — |
| 4.1.1 解析 | A | 缺口（grid 结构、标签配平风险） | 达标（8 role=row + 64 role=gridcell、div 配平断言） | A01、F01 |
| 4.1.2 名称、角色、值 | A | 缺口（开关、走法、格子） | 达标（switch/option/gridcell/aria-selected、paneTitle） | A02、A06、A07、D03、E05 |
| 4.1.3 状态消息 | AA | 缺口（toast、加载、提示） | 达标（`role=status` / `aria-live=polite`） | A05、D10 |

## Token 与颜色变更登记表

统一口径：只改明度，不改色相与用途；所有 chess token 都可通过
`html[data-a11y-contrast="off"]` 回退到 round-179 取值。round-182（F3 闭环）在
主页面顶栏和 `stats.html` 顶栏加入可见的「高对比度」开关（`id="btnContrast"`，
`role="switch"` + `aria-checked`，默认开启；round-186 起图标为 `◒`，主页面按钮位于语言按钮左侧的 `hdr-top-actions` 并共用 `hdr-btn-lg` 尺寸）；开关读写共享偏好键
`Regalia_a11y_contrast`（`on`/`off`），并同步 `documentElement.dataset.a11yContrast`。
目标比值为 WCAG 相对亮度公式自算，落地后由本地 F02 axe 矩阵复测。

### chess（`index.html.tpl` / `ui.js` / `game-logic.js`）

| 编号 | token / 选择器 | 现状（round-179） | round-180 目标 | 目标比值 / 说明 |
|---|---|---|---|---|
| C01 | 深色 `--muted` | `#a08050`（on `#341e15` 4.24） | `#b99a6e` | on `#221015` 6.86 / on `#341e15` 5.89 |
| C02 | 浅色 `--muted` | `#6a6a76`（4.05 / 3.68 / 3.83） | `#5b5b66` | 5.09 / 4.63 / 4.81 |
| C03 | 提示 / 空态文字 | `#64748b`（深 3.82 / 浅 3.61） | `var(--text-dim)` | 6.86 / 5.09 |
| C04 | `--btn-g-bg` | `#229954`（白字 3.65） | `#1e874a` | 白字 4.55 |
| C05 | 浅色 `--ok` 与认输三色 | `--ok #4ade80` 1.32；认输 `#e57373` 1.93 | `--ok:#17693a`；`--resign-fg:#8a1f14`、`--resign-bg:rgba(160,40,24,.10)`、`--resign-bd:rgba(160,40,24,.55)` | 5.12 / 6.0 |
| C06 | 王字立绘与摆棋白方棋子按钮 | 浅 `#e8e8f0` 1.08–1.79；深黑王 1.07 | 浅 `--king-w-color:#3a3528`；深色黑王加金底片 `#c79b4e` | 9.28 / 8.45 / 6.68 |
| C07 | 深格坐标标签 `LBL_DARK` | `#f0dcb0`（3.77） | `#fff6e0` | 4.72 |
| C08 | 棋盘白子描边 | 白子 on 浅格 1.14 | `-webkit-text-stroke:1px #3a2a10` + `paint-order:stroke fill` | 描边对浅格 9.92 |
| C09 | 落点圆点 / 吃子环 / 上一步高亮 | 圆点 2.91 / 1.22；高亮 1.01 / 1.51 | 圆点不透明度 0.9 + `1.5px #1a0a0a` 描边；吃子环同步强化；高亮加 `::after` 小三角角标 | 非颜色线索 + 对比度强化 |
| B07 | 焦点双环 | 无 `:focus-visible` | `--focus-outer:#ffd966` / `--focus-inner:#1a0a0a`；`.sq:focus-visible::after` 内嵌双环 | 外环/内环至少一环 ≥3:1 |
| C11 | 回退块 + 可见开关（round-182） | — | `html[data-a11y-contrast="off"]` 恢复上述原值；顶栏「◒ 高对比度」`role="switch"` 在运行时切换 `on`/`off`，可见文本同步显示 `(开)/(关)` | 默认 `on`；`aria-checked` 与 `dataset.a11yContrast` 同步，偏好持久化并跨页同步 |

### stats（`stats.html`）

| 编号 | token / 选择器 | 现状（round-179） | round-180 目标 | 目标比值 / 说明 |
|---|---|---|---|---|
| D06 | 深色 `--comment` / `--muted` / `--variation` | `#1a3a8a` 1.61 / `#a08050` / `#666` | `#8fb3e6` / `#b99a6e` / `#a9a9b8` | 7.80 / 6.33 / 7.24 |
| D07 | 浅色 `--muted` / `--accent` / `--accent2` / `--comment` | `#6a6a76` 4.05 / `#4a4a52` 4.20 / — / — | `#2e2e38` / `#3a3a42` / `#143a5c` / `#1c456b` | 10.21 / 8.56 / 8.92 / 7.55（对卡片；对银底见方案 §R180-D07） |
| D08 | `.stat-item` / `.value.white` / `.value.black` / `.fen-panel` / `.fen-copy` | 半透明叠底与硬编码颜色 | 主题变量化，深/浅各一套不透明底色与文字色 | F02 42+5+5+4+4 节点清零 |
| D09 | PGN 棋子符号与热力图 | 暗底亮字；棋子符号复用棋盘色 | PGN 棋子 token 深 `#8a8aa0` / 浅 `#5c5c74`；热力图改亮底深字（`.heat-cell` + `--heat-fg/--heat-coord`）；保留 `html[data-a11y-contrast="off"]` 回退 | 64 格最小比值 ≥4.5；**本轮最大视觉变化**，见 [已知问题](Known-Issues) / PATCH-NOTES |

### 补充登记（D03 / F02 incomplete）

#### round-182（F3 可见设置开关）

- **入口**：主页面顶栏（`ui.js` `_renderHeader`）与 `stats.html` 顶栏均渲染
  `#btnContrast`，`type="button"`、`role="switch"`、`aria-checked="true|false"`、
  `aria-label` 本地化为「高对比度 / High contrast」，按钮可见文本含 `◒` 与状态 `(开)/(关)`（round-186 起；主页面位于语言按钮左侧）。
- **运行时契约**：初始化与切换都会写 `document.documentElement.dataset.a11yContrast`
  为 `"on"` 或 `"off"`；关闭时命中 round-180 的 `html[data-a11y-contrast="off"]` 回退块。
  两种主题（`data-theme="dark"|"light"`）下回退块均保留。
- **持久化 / 跨页同步**：键 `Regalia_a11y_contrast`，值仅接受 `on`/`off`（非法值按默认 `on`）。
  主页面双写 `localStorage` 与 `AndroidBridge.persistentSetSync`（SharedPreferences
  `RegaliaEngine` / `kv_` 前缀），`stats.html` 双写 `localStorage` 与
  `AndroidBridge.setA11yContrastPref`；两页读取时优先原生 SharedPreferences，其次
  `localStorage`，并回填 `localStorage`。`MainActivity.onResume` 调用页面
  `_syncA11yContrastFromStore()`；两页同时监听 `visibilitychange`、`storage`、`focus`。
- **回归断言**：`verifier/v13/round182-a11y-contrast-test.js`（round-186 后 53 条：主页面 A01–A24、
  统计页 B01–B15、Java 桥接 C01–C05，round-186 增补 `◒`/`hdr-top-actions` 同排几何、双语与统计页同步断言），覆盖默认 ON、切换 off/on、`aria-checked`、
  `dataset.a11yContrast`、`localStorage`/SharedPreferences 双写、原生优先于陈旧
  `localStorage`、跨页同步入口及 `StatsActivity` 的 `@JavascriptInterface` 方法。

#### round-186（高对比度图标与顶栏布局）
- 主页面 `#btnContrast` 的可见图标由 `◐` 改为 `◒`，移入 `.hdr-top-actions` 中语言按钮左侧，与语言按钮统一 `hdr-btn-lg`（同高、同字号/内边距/圆角、44px 最小触控目标、`white-space:nowrap`）；`.hdr-top-actions` 使用 `display:flex;align-items:center;gap:6px;flex-shrink:0`。`stats.html` 顶部按钮同步 `◒`，位置与统计工具栏不变。Chromium 在 360×800、800×360、465×1035 中英文模式验证同排、不溢出且无横向滚动。

#### round-185（统计页 Toast 对齐）
- 统计页切换高对比度时调用 `_showStatsToast(T(on?'contrast_on':'contrast_off'))`，新增双语 key `contrast_on` / `contrast_off`；Toast 使用固定 `_statsToast` id，连续切换会移除旧 banner/timer 而不是叠加。该通知为 `role="status"` 的自动消失提示，不注册模态层、不拦截返回键；主页面原有的对比度 Toast 与无障碍语义保持不变。

- **FEN 芯片语义**：`#fenChip` 位于 `.pgn-display[role=listbox]` 内，必须是 listbox 允许的子角色，因此实现为 `role="option"` + `aria-selected` + `data-move-idx="fen"`，与主线/变着共享 roving tabindex 与方向键模型（`aria-label` 同时包含可见 FEN 文本，满足 2.5.3 标签包含名称）。这样 `aria-required-children` 为 0，且 FEN 起始局面是走法列表的第一个键盘可达项。
- **axe incomplete 登记**：`color-contrast` incomplete 全部来自棋盘格/棋子的 CSS 渐变背景（64 个坐标 + 当前局面 17 个棋子 + h1 + 4 个顶栏按钮 = 86）；深色 86 ≤ 审计基线 87，浅色 86 ≤ 基线 105；其余状态与数据变体的 incomplete 计数保存在 `verifier/runs/round180-a11y-chromium.json`，未将其误报为 violations=0 的通过项，而是逐项登记为“无法自动判定，需人工/真机复核”的残留。

- **round-181 补充**：棋盘格子键盘模型委托 `_a11yStep`（方向键、Home、End 统一处理）；走法列表 roving 跳过 `.mvar`、`aria-disabled` 与无点击处理项，`aria-selected` 始终只有一项为 `true`；`castle-ring` 改为 `aria-hidden="true"` 装饰节点，易位提示并入格子 `aria-label`。无障碍颜色与空/选中/合法/易位状态均本地化。

## B08 书面结论（快捷键 / 计时 / 动效 / 闪烁）

- **2.1.4 字符快捷键**：全 bundle 无全局单字符快捷键。方向键 / Home / End 只在焦点位于
  `#board-grid .sq` 格子内时生效；Esc 只在存在 `.dov[role="dialog"][aria-modal="true"]` 时映射到
  `handleBackPress()`；Tab / Shift+Tab 的圈闭只在模态框内生效。根层无单键动作。
- **2.2.1 计时可调**：新局与摆棋开始对局的计时默认值为「不限时」
  （`dlgTimeControl.type='off'`、`_setupStartCfg.type='off'`）；返回键兜底 `BACK_FALLBACK_MS=800`
  （MainActivity / StatsActivity 共用 800ms 常量），让读屏有足够播报时间。
- **2.2.2 暂停、停止、隐藏**：无限 CSS 动画（`.castle-ring` 1.5s、`.in-check` 1.2s 等）
  已由 `@media (prefers-reduced-motion: reduce)` 关闭；系统减弱动效开启时不做持续动画。
- **2.3.1 三次闪烁**：落子震动由 Web Animations 短暂驱动；F02 在 1 秒窗口采样确认
  没有超过 3 次闪烁/秒。该采样是本地 Chromium 证据，真机仍需 H 组复核。

## E08 forceDark 策略登记

`MainActivity` 保持 `FORCE_DARK_OFF`（`WebSettingsCompat.setForceDark` 的兼容路径），页面自带
深/浅两套 CSS token，不依赖系统强制暗化，也不引入 `androidx.webkit` 依赖。

- API 33+ 上 WebView 的 forceDark 相关旧 API 已被平台标记弃用；现有代码通过反射/兼容分支
  在「两者都没有」时保持 no-op，不崩溃（见 `MainActivity.java:477-509` 的注释与降级记录）。
- 零依赖约束下不新增 `androidx.webkit`；若未来引入依赖，再改为
  `setAlgorithmicDarkeningAllowed(false)` 的统一入口。
- 评估标准：系统暗色模式下 chess / stats 页面颜色由页面自身主题决定；axe 矩阵在深/浅主题
  各跑一遍，不以系统强制反色作为达标路径（该行为在 Android 12+ WebView 上无法用桌面 Chromium 复现，H 组真机复核）。

## 未做 / 降级与已知例外

| 项 | 处置 | 理由 / 后续 |
|---|---|---|
| R180-E02 页面内「文字大小」四档 | **默认不做** | 方案列为可选；系统 fontScale 已通过 E01 同步到 `textZoom`。如需应用内四档，后续单独立项并补四档裁切测试。 |
| R180-E03 `WebChromeClient` 原生对话框 | **不做** | D05 已用页内对话框替换 `prompt()`，页面不再调用原生 JS 对话框，避免原生/DOM 两套交互。 |
| 3.1.2 局部语言（英文棋谱术语） | **判不适用** | SAN/FEN/PGN 标签是通用棋谱记法，不构成需要逐词翻译的自然语言段落。 |
| 3.3.3 错误建议 | **登记边界** | 摆棋错误与导入失败已给可见文本/toast；引擎底层错误原文不直接暴露给用户，仅提供可执行提示（见 round-176/179 日志脱敏）。 |
| 1.3.5 输入目的 | **判不适用** | 无用户身份/地址/支付表单；文本输入仅用于 PGN/FEN/标签编辑，已有可见 label 与 aria-label。 |
| `display:contents` 行在旧 WebView 无障碍树 | **待真机（H04）** | Chromium 84 是否保留 `role=row` 节点需旧设备验证；现代 Chromium 由 axe/AT 语义检查覆盖。 |
| `inert` 在旧 WebView 退化 | **已写退化路径，待真机（H04）** | Chromium 84–101 使用 `aria-hidden` + 移除 tabindex + skip link 不输出的退化组合；真机确认读屏不进入被遮主界面。 |
| D09 热力图亮底深字 | **已按默认取值实施** | 视觉变化最大；不接受时可用顶栏 round-182「高对比度」开关关闭（`html[data-a11y-contrast="off"]` 回退），并在下次发布决策中单列。 |
| 真机 TalkBack / 200% 字号 / 硬件键盘 / 旧 WebView | **未验证（H01–H04）** | 本环境无 Android 真机/模拟器、TalkBack 或旧 WebView；不得用桌面 Chromium 结果替代。核实路径见下表。 |

## 真机验证记录（H 组）

> 状态：**全部未验证**。原因：本环境无 Android 设备/模拟器、无 TalkBack、无蓝牙硬件键盘、无最低支持 WebView（Chromium 84）旧包。
> 以下为每项的核实路径，供下一次具备设备时执行并回填本表。

| 编号 | 项目 | 状态 | 核实路径 |
|---|---|---|---|
| R180-H01 | TalkBack 真机：棋盘朗读、摆棋、15 类对话框、复盘、统计页、`accessibilityPaneTitle`、`setFilterTouchesWhenObscured` | **未验证**（无设备/TalkBack） | 在 Android 真机开启 TalkBack → 依次打开新局、关于、导入、认输、保存 PGN、升变、棋谱库、引擎配置、文件浏览、castling-r94、setup-start、partial-eval 等 15 类对话框；检查焦点首落点、Tab/滑动不逃逸、Esc/返回关闭与焦点归还；确认进入 WebView 播报「Chess board / 棋盘」与「Statistics / 统计」；记录 `setFilterTouchesWhenObscured` 是否影响触摸探索（受影响则改为 `onResume` 动态设置）。 |
| R180-H02 | 系统字号 200% 与显示大小 | **未验证**（无设备） | 真机设置 → 字体大小 200% / 显示大小最大 → 截 17 个 chess 状态与 stats 7 状态的截图，确认 `.pbar`、`.card`、`.mlist`、`#eval-disp` 无裁切；必要时复跑 C10 文字间距注入。 |
| R180-H03 | 硬件键盘：Tab / 方向键 / Enter / Esc 全流程 | **未验证**（无蓝牙键盘/模拟器） | 连接蓝牙键盘或使用支持硬件键盘的模拟器：首 Tab 到 skip link → Enter 进棋盘 → 四朝向方向键 → Enter 走子 → 15 类对话框 Tab 圈闭 / Esc 关闭 / 焦点归还 → 复盘焦点隔离 → stats 走法 roving / 对话框 / Backspace 保护。 |
| R180-H04 | 最低支持 WebView（Chromium 84）：`display:contents` 行、`inert` 退化路径、降级页 | **未验证**（无旧 WebView 包/旧设备） | 在 Android 7–10 旧设备（Chromium 84 左右 WebView）安装 release 包：用无障碍检查器确认 `role=row` 是否保留或需改包裹层；开启复盘后确认 TalkBack 不进入 `.hdr/.main`；触发 WebView 加载失败确认降级页「重试/Retry」按钮可聚焦、可点击并 `recreate()`。 |

回填规则：每一行只有拿到真机/模拟器证据后，才把状态从「未验证」改为「已验证」并附设备、Android 版本、WebView 版本、截图/日志与日期；禁止把 `round180-a11y-chromium.json` 的桌面结果写成真机通过。

## 本地证据与复现

```bash
# 静态契约（A/B/C/D/E/G，125 条断言）
node verifier/v13/round180-a11y-contract-test.js

# 本地 Chromium + axe（axe 不进仓库，需本地 axe.min.js）
REGALIA_AXE_MIN_JS=/path/to/axe.min.js python3 verifier/v13/round180-a11y-chromium.py
JAVA_HOME=<jdk17> python3 verifier/v13/round114-run-all.py --include-chromium

# 三个 wiki 门禁
python3 verifier/v13/wiki-facts.py && python3 verifier/v13/wiki-links.py && python3 verifier/v13/wiki-ledger.py
```

- `round180-a11y-chromium.py` 缺 Playwright / Chromium / `REGALIA_AXE_MIN_JS` 时以退出码 78 明确跳过，不伪造通过。
- 详细 axe 明细、布局不变量、文字间距、闪烁采样与键盘 E2E 结果见 `verifier/runs/round180-a11y-chromium.json`。
- 本页的 token 比值是源码/自算口径，F02 的 axe 0 violations 是本地 Chromium 口径；真机结论仍以 H 组回填为准。
