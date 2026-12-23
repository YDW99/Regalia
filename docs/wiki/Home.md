# Regalia

> **适用范围**：v1.2.5 (versionCode 10205) · `upload` 分支 @ `7906f616`
> **事实来源**：`https://github.com/YDW99/Regalia` · `upload` 分支 HEAD
> **最后核对**：2026-12-05 · 核对方式：见各页「事实来源」

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## Regalia 是什么

一个**离线优先**的 Android 独立国际象棋应用：与本地 Stockfish 19 对弈、复盘分析、探索开局。

- **完全离线可用**：对局、复盘、PGN 导入导出、PGN 缓存、引擎配置全部本地完成。
- **唯一的网络出口**：可选的 Lichess 残局库查询（`tablebase.lichess.ovh`，仅 7 子及以下局面，证书固定**仅在 Android 7.0 / API 24 及以上、pin 未过期（expiration 2028-12-31）的 release 构建中由平台 pin-set 强制**；API 23 设备或 pin 过期后走系统信任存储，没有平台级固定；**debug 构建仍可经 `debug-overrides` 信任锚绕过固定**（`overridePins` 默认 true），不要把 release 的保证套到调试包上）。它有**两条触发路径**——显式点击查询按钮，以及 **AI 难度为 7 且局面 ≤7 子、缓存未命中时，AI 走子前的自动探测**（**没有独立的用户开关**；判定用的是**有效等级**：Elo 限制关闭即视为 7 档，即使上一次显式选择的是 1–6 级；启用 Elo 限制但 Elo 与 1–6 档预设都不匹配时显示 ⚙️，有效等级为 8，不自动探测。派发时优先使用**待确认等级**：界面刚选中 1–7 级、Java 设置回调尚未返回时即按该待确认等级判定，因此从 1 级切到 7 级后即使回调未返回，七子局面缓存未命中也可能触发自动探测（前提是原生强度已成功读取）；要停用它必须让**有效等级不为 7**，并注意后续修改配置可能重新启用查询）。所谓「离线自动禁用」是**失败计数触发的临时禁用**，不是发请求前的联网检测；判定规则见 [常见故障](Troubleshooting) 的「残局库」。
- **无账号、无埋点、无广告 SDK**：不收集任何个人数据。完整口径见仓库的 [PRIVACY.md](https://github.com/YDW99/Regalia/blob/upload/PRIVACY.md)。
- **AI 辅助开发的原创作品**：仓库描述明确写着 "all the original codes are AI-generated"。

## 三条阅读路线

| 你是谁 | 从这里开始 |
|---|---|
| 只想装来用 | [安装与首次启动](Installation) → [使用手册索引](Manual-Index) → [常见故障](Troubleshooting) |
| 想改代码 | [架构](Architecture) → [代码地图](Code-Map) → [从源码构建](Building) → [验证与门禁](Verification) → [贡献指南](Contributing) |
| 想评估或审计 | [安全姿态](Security-Posture) → [许可](License) → [已知问题](Known-Issues) → [验证与门禁](Verification) |

## 快速事实

| 项 | 值 |
|---|---|
| 当前版本 | v<!-- fact:version-name -->1.2.5<!-- /fact -->，versionCode `<!-- fact:version-code -->10205<!-- /fact -->`（`version.properties`：MAJOR=1 MINOR=2 PATCH=5 BUILD=125） |
| 最低系统 | Android 6.0（API 23） |
| 目标 / 编译 SDK | API 35（Android 15） |
| 支持架构 | 仅 `arm64-v8a` |
| 引擎 | Stockfish 19 arm64-universal（**二进制不在仓库内**，需另行下载） |
| 许可 | 组合作品：应用层 AGPL v3 + DroidFish 衍生与引擎 GPL v3 |
| 仓库 | <https://github.com/YDW99/Regalia> |
| 源码获取 | <https://github.com/YDW99/Regalia> |

| 当前开发轮次 | **round-151 为固定审查基线**；**round-152 为本地修复工作树** —— 去误报后的全量审查修复，未执行远端写操作 |

## 这个 Wiki 是什么，不是什么

**是**：描述系统**当前是什么样**、为什么这样、以及要改它该动哪里。

**不是**：变更日志。历史上每一轮的改动记录在仓库的 `worklog.md`、`PATCH-NOTES.md` 与 git 历史里——那些是**随时间只增不改**的流水账，与 Wiki 的职责相反。

具体到本项目，这条区分很重要：仓库根目录 11 个 `.md` 合计 **1,673,741 字节**（round-152 最终工作树复核）。其中 `README.md` 614,838 B / 4,349 行，`## Version`（第 410 行）之后约 **3,939 行**是按轮次追加的更新日志；`BUILDING.md` 344,085 B / 4,559 行、`PRIVACY.md` 140,175 B / 1,418 行，两者的轮次笔记都是**最新在上**（`round-120` 在第 6 行、`round-122` 在第 1 行）。如果把 Wiki 也写成追加式，它会变成同一病灶的第二份拷贝。

## 关于本页数据的说明

本页表格中的版本号、系统要求、架构等均为**当前值**。其余页面若出现会随版本变化的数字，一律附「复算命令」，你可以自己验证，而不必相信文档。

若某页与仓库实际状态不符，请以**仓库为准**并提 Issue——Wiki 页面的每页顶部都标明了「最后核对」日期，超过一个版本未复核的页面应视为待确认。

## 相关页面

- [架构](Architecture) · [代码地图](Code-Map) · [从源码构建](Building)
- [安全姿态](Security-Posture) · [许可](License) · [已知问题](Known-Issues)
- [术语表](Glossary) · [发布索引](Releases)

---

*Regalia 仅作为开源项目名称使用，不主张商标权。*
