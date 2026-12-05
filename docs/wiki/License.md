# 许可

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：`LICENSE`、`NOTICE`、`NOTICE-DroidFish`、`AUTHORS-stockfish`、`LICENSES/README.md`、`src/main/**/README.license`
> **最后核对**：2026-12-05 · 核对方式：`ls LICENSES/ && cat LICENSES/README.md`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

Regalia 是**双许可组合作品**：原创应用层 AGPL v3，DroidFish 衍生代码与 Stockfish 引擎 GPL v3。逐文件归属记录在各目录的 `README.license` 台账里。

## 许可矩阵

| 组件 | 许可 | 文件 |
|---|---|---|
| 原创应用层（UI、WebView、服务、构建脚本） | AGPL v3 | `LICENSE-AGPL v3` / `LICENSE` |
| DroidFish 衍生（引擎管理、棋规、PGN 解析、UI 模式） | GPL v3 | `LICENSE-GPL v3` |
| Stockfish 19 引擎二进制 | GPL v3 | `LICENSE-GPL v3` |
| ECO 开局数据 | CC0（数据）/ AGPL v3（代码） | `src/main/assets/chess.src/eco-data.js` |
| `libc++_shared.so`、Gradle wrapper | Apache-2.0 WITH LLVM Exception | `LICENSE-Apache v2.0` |
| 应用图标 | AI 生成 / AGPL v3 | — |

按 GPL v3 第 13 条，这些许可可组合使用，各组件保留原始许可。由于 AGPL v3 的网络交互条款（第 13 条）更严格，其义务实际上覆盖整个组合作品——通过网络访问该作品的用户仍有权取得源码。

## 法务文件索引

完整索引见仓库的 `LICENSES/README.md`。要点：

| 文件 | 内容 |
|---|---|
| `LICENSE` | AGPL v3 全文（GitHub 识别为主许可） |
| `LICENSE-AGPL v3` | 与 `LICENSE` 逐字节相同 |
| `LICENSE-GPL v3` | GPL v3 全文 |
| `LICENSE-Apache v2.0` | Apache-2.0 全文 + LLVM Exception 附录 |
| `NOTICE` | 组合作品声明、逐文件 GPL/AGPL 分类、第三方署名 |
| `NOTICE-DroidFish` | 逐文件 DroidFish 衍生映射 |
| `NOTICE-gradle` | Gradle / NDK 运行时声明 |
| `AUTHORS-stockfish` | Stockfish 作者列表 |
| `LICENSE&NOTICE.zip` | 合并归档，供分发时整体携带 |

## 逐文件台账

每个源码目录带一份 `README.license`，登记该目录每个文件的许可分类：

```
src/main/README.license
src/main/java/com/Regalia/README.license
src/main/assets/README.license
src/main/assets/chess.src/README.license
src/main/cpp/README.license
src/main/res/README.license
.github/README.license
Manual/README.license
assets/README.license
LICENSES/README.md
```

**新增文件必须同时更新对应台账**，否则归档时无法证明其许可归属。

### ⚠️ 已知漂移

`src/main/README.license:40` 仍写着 `java/*.java (16 files`，而实际是 **20** 个 Java 文件；台账中另外还残留若干已删除文件名。

复算：

```bash
ls src/main/java/com/Regalia/*.java | wc -l        # 20
grep -n 'java/\*.java (16 files' src/main/README.license
```

这是**许可合规面的实际缺陷**，不只是文档瑕疵——台账是证明每个文件许可归属的依据。修复方式见 [验证与门禁](Verification) 的门禁设计。

## 商标

"Regalia" **仅作为项目名**使用，不主张任何商标权。任何人可以 fork 并改名自己的版本。

## 第三方组件

- **DroidFish** — 引擎管理、棋规、PGN 解析、UI 模式（Copyright © Peter Österlund, GPL v3）
- **Stockfish** — 棋引擎（Copyright © T. Romstad, M. Costalba, J. Kiiski, G. Linscott, GPL v3）
- **Lichess Tablebase API** — 公共残局库查询接口
- **lichess-org/chess-openings** — ECO 开局分类数据（CC0）

## 相关页面

- [安全姿态](Security-Posture) · [验证与门禁](Verification) · [首页](Home)
