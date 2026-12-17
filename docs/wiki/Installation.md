# 安装与首次启动

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：仓库 `README.md` 的 Download / Requirements 章节、`Manual/Regalia-v1.2.4-manual-zh.html`
> **最后核对**：2026-12-05 · 核对方式：`grep -n -A20 "## Download" README.md`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

从 [GitHub Releases](https://github.com/YDW99/Regalia/releases) 下载 APK → 允许"安装未知来源应用" → 安装。仅支持 arm64 设备，Android 6.0 以上。

## 系统要求

| 项 | 要求 |
|---|---|
| 系统版本 | Android 6.0（API 23）及以上 |
| 架构 | **仅 arm64-v8a**（`abiFilters 'arm64-v8a'`） |
| 存储 | 约 200 MB |

x86 / x86_64 模拟器与老旧 32 位设备无法安装。

## 下载与安装

1. 打开 <https://github.com/YDW99/Regalia/releases>
2. 下载 `Regalia-<版本>-release.apk`
3. 在系统设置里允许来自该来源的应用安装（"未知来源"权限）
4. 安装

### 首次启动

- 应用**不需要注册、不需要登录**。
- **引擎二进制就在 APK 里**：`src/main/jniLibs/` 被打包为 `lib/arm64-v8a/libstockfish.so`（约 100 MB）。**安装时**由系统完成提取——`AndroidManifest.xml` 的 `android:extractNativeLibs="true"` 配合 `build.gradle` 的 `useLegacyPackaging true`，使 `.so` 以压缩形式存放在 APK 内、由系统在**安装期**解压到应用私有 native 库目录。
- 运行期还有一条**兜底路径**：若 native 库目录里找不到可执行文件，`StockfishNative.resolveEngineBinary()` 会**直接从 APK 的 zip 里解出引擎**（第 4 优先级）。所以「引擎在 APK 里」是常态，「运行期再解压」只是备份路径。
- **首次启动需要一点时间**，主要花在**引擎初始化与 UCI 握手**（拉起进程 → `uci` / `isready` → 等待 `readyok`），而不是解压。
- 引擎就绪后会显示前台服务通知（引擎保活）。

### 关于签名证书变更（重要）

v1.2.3 round-21 起，发布签名密钥已更换，**证书指纹与早期版本不同**。Android 不允许跨签名证书原地升级。

- **正常升级**：直接安装新版本即可，无需任何操作。
- **只有当安装器明确报"签名不匹配"**：才需要先卸载旧版再装新版。

⚠️ **卸载会删除应用的全部本地数据**——存档、PGN 缓存、设置。**卸载前请先导出**（PGN / 设置文件）。日常升级**不需要**卸载。

### 已知兼容性

小米 HyperOS 3 的兼容性已做静态核验（SDK / arm64-v8a ABI / 非 debuggable release）。**不支持 16 KB 页设备**：固定的官方 `libstockfish.so`（Stockfish sf_19）有两个 PT_LOAD 段不满足 16 KB 同余，引擎在 16 KB 页设备上无法加载；本项目因此**不上架 Google Play**。上述兼容性结论**仅限 4 KB 页设备**。APK 采用 v1+v2+v3 签名。

## 功能一览

| 分类 | 能力 |
|---|---|
| 对局 | 与 Stockfish 19 对弈：6 个 Elo 预设（1320–3190，即 Stockfish 声明的 UCI_Elo 范围，1 级取最小值、6 级取最大值、中间等分）、全强度模式（Lv.7，关闭限制 Elo、沿用已保存的 Skill Level——仅当 Skill Level 为 20 时才是全强度）与自定义配置（⚙️，含 Skill Level）——后两者都不是 Elo 预设；Ponder 预判（对手思考时同时思考） |
| 变体 | **Chess960 /  Fischer 随机棋**：960 种起始位置、正确的王车易位规则、SP-ID 选择器、Shredder-FEN |
| 计时 | 5 种模式：Untimed（不计时）/ Sudden Death / Fischer Increment / Bronstein Delay / US Delay；低时间警告；按 FIDE 6.9 处理读秒 |
| 分析 | 复盘模式、评估趋势图、逐手评估、走法分类（精彩/好/ blunder）、MultiPV 1–8 线 |
| 残局 | Syzygy 残局库查询（7 子及以下，需网络） |
| 数据 | 标准化 PGN 导入导出（1994 PGN 规范、七标签阵容、NAG、`[%csl]`/`[%cal]`）、PGN 缓存管理 |
| 开局 | ECO 开局分类（500+），可搜索、按类别筛选、推荐书着 |
| 界面 | 中英双语（跟随系统）、浅色/深色主题、横竖屏自适应、棋盘防抖、触觉反馈、个性化棋子动画与音效 |

## 隐私

不收集任何个人数据，无账号、无埋点、无广告 SDK。完全离线可用。唯一的网络出口是可选的残局库查询。

> ⚠️ **残局库有两条触发路径**：显式点击查询按钮；**以及** 有效 AI 等级为 7、局面 ≤7 子且缓存未命中时的自动探测。后者不经过单独确认，判定用的是**有效等级**：Elo 限制关闭即视为 7 档（与上一次显式选择的等级无关），启用 Elo 限制但 Elo 与 1–6 档预设都不匹配时显示 ⚙️、有效等级为 8、不自动探测；派发时还会优先使用**待确认等级**（界面刚选中 1–7 级而 Java 设置回调尚未返回时即按该等级判定，例如从 1 级切到 7 级、回调未返回时七子局面缓存未命中仍可能发请求；前提是原生强度已成功读取）——如果你不希望发生任何网络请求，请让有效等级保持不为 7，并注意后续修改配置可能重新启用查询。

完整口径见仓库的 [PRIVACY.md](https://github.com/YDW99/Regalia/blob/upload/PRIVACY.md)。

## 相关页面

- [使用手册索引](Manual-Index) · [常见故障](Troubleshooting)
- [架构](Architecture) · [安全姿态](Security-Posture)
