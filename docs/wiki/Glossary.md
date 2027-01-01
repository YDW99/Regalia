# 术语表

> **适用范围**：v1.2.5 (versionCode 10205) · `upload` 分支 @ `7906f616`
> **事实来源**：仓库 `UBIQUITOUS_LANGUAGE.md`（**394 行**，14 节，**零轮次噪音**）
> **最后核对**：2026-12-05 · 核对方式：`grep -n "^## " UBIQUITOUS_LANGUAGE.md`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

仓库的 `UBIQUITOUS_LANGUAGE.md` 是全仓库**最干净的长文档**——394 行、14 节、没有任何轮次追加内容。本页摘录其中最常用的术语，完整版见仓库原件。

## 核心术语

| 术语 | 含义 | 注意 |
|---|---|---|
| **Square** | 一个格子，如 e4 = `{row:4, col:4}` | 不要用 out-of-domain 的 "cell" |
| **row / col** | **内部**坐标，0–7，自上而下、自左而右 | 实现术语 |
| **rank / file** | **界面/领域**坐标，rank 1–8 自下而上，file a–h | 领域术语。**row/col 与 rank/file 不可混用** |
| **Piece** | 六种棋子之一：King / Queen / Rook / Bishop / Knight / Pawn | Knight 记作 `N`（不是马 H） |
| **SP-ID** | Chess960 起始位置的编号（0–959） | 仅 Chess960 有效 |
| **Shredder-FEN** | 编码易位权的 FEN 变体（按文件字母） | 与 X-FEN 不同 |
| **UCI** | 引擎通信协议（Universal Chess Interface） | 见 [引擎集成](Engine-Integration) |
| **Ponder** | 在对手思考时同时搜索下一手 | |
| **MultiPV** | 同时输出多条分析变例（1–8） | |
| **WDL** | Win / Draw / Loss 概率 | |
| **NAG** | Numeric Annotation Glyph，数字注解（$1–$19） | 1994 PGN 规范 §10 |
| **RAV** | Recursive Annotation Variation，PGN 变例 | |
| **Syzygy** | 残局库格式（tablebase） | 本项目查 Lichess 公共接口 |
| **ECO** | 开局分类编码系统 | 500+ 条目 |
| **FEN** | Forsyth–Edwards Notation，局面描述 | |
| **SAN** | Standard Algebraic Notation，走法记法 | |
| **TC / TimeControl** | PGN 中的计时头标签 | |

## 仓库专有概念

| 术语 | 含义 |
|---|---|
| **Round-N** | 内部开发轮次编号（round-56 … **round-152**；round-152 为本地修复工作树）。**仅出现在历史文档与注释里**，Wiki 正文不使用 |
| **bundle** | `chess.html`——由 `build-chess.py` 把 <!-- fact:js-module-count -->12<!-- /fact --> 个 JS 模块拼进模板生成的产物 |
| **dirty** | JS 侧持久化标志：内存态已改但尚未确认落盘 |
| **atomic write** | 原子写：临时文件 → fsync → rename → fsync 目录（`AtomicFileStore`） |
| **bridge** | Java ⇄ JS 的 `@JavascriptInterface` 通信面 |

## 完整术语表

仓库原件覆盖 14 个领域：棋子、走法与规则、记法系统、Chess960、引擎与 UCI、PGN 与注解、残局库、开局分类、UI 与交互、状态与持久化、领域模型总览、歧义汇总、示例对话、缩略语速查。

```bash
cat UBIQUITOUS_LANGUAGE.md
```

## 相关页面

- [架构](Architecture) · [引擎集成](Engine-Integration) · [使用手册索引](Manual-Index)
