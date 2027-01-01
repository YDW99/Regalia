# 许可

> **适用范围**：v1.2.5 (versionCode 10205) · `upload` 分支 @ `0482ea3`
> **事实来源**：`LICENSE`、`NOTICE`、`NOTICE-DroidFish`、`AUTHORS-stockfish`、`LICENSES/README.md`、`src/main/**/README.license`
> **最后核对**：2026-12-22 · 核对方式：`ls LICENSES/ && cat LICENSES/README.md`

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
| `libc++_shared.so`（Android NDK C++ 运行时） | Apache-2.0 **WITH LLVM Exception** | `LICENSE-Apache v2.0` / `NOTICE` 第 4 条 |
| Gradle wrapper（`gradle/wrapper/`、`gradlew`、`gradlew.bat`） | **Apache-2.0**（**不含** LLVM Exception） | `LICENSE-Apache v2.0` / `NOTICE-gradle` / `NOTICE` 第 5 条 |
| 应用图标 | AI 生成 / AGPL v3 | — |

⚠️ 两行 Apache-2.0 **不是同一份许可文本的同一种用法**：`libc++_shared.so` 随 APK 分发，适用 Apache-2.0 **加 LLVM Exception**；Gradle wrapper 只是**构建期工具，不进 APK**（`NOTICE` 第 5 条明确写了「Gradle is a build-time tool only and is NOT distributed inside the APK」），适用**不带 LLVM Exception**的 Apache-2.0。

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
| `NOTICE-gradle` | Gradle wrapper 声明；NDK 运行时的 LLVM Exception 见根 `NOTICE` |
| `AUTHORS-stockfish` | Stockfish 作者列表 |
| `LICENSE&NOTICE.zip` | 维护者人工更新的权威归档（2026-12-22 更新；58,601 B / SHA-256 `3af9ebd9…`）；其中 NOTICE 现与当前根 `NOTICE` 逐字节一致 |

## 逐文件台账

每个源码目录带一份 `README.license`，登记该目录每个文件的许可分类。仓库当前共 **<!-- fact:license-ledger-count -->15<!-- /fact --> 份**：

```
.github/README.license
.github/assets/README.license
Manual/README.license
assets/README.license
config/README.license
docs/README.license
docs/wiki/README.license
lib/arm64-v8a/README.license
src/main/README.license
src/main/assets/README.license
src/main/assets/chess.src/README.license
src/main/cpp/README.license
src/main/java/com/Regalia/README.license
src/main/res/README.license
verifier/README.license
```

**新增文件必须同时更新对应台账**，否则归档时无法证明其许可归属。`python3 verifier/v13/wiki-ledger.py` 会核对 `docs/` 与 `docs/wiki/` 两份台账与实际文件一一对应。

### 台账里的旧文件数不是缺陷

`src/main/README.license` 是**只追加的历史台账**：每条记录写的是「当时的版本号 + 当时的文件数」。其中 `java/*.java (16 files` 属于 v1.2.3 round-77 条目、`(15 files` 属于 round-71 条目 —— 它们是历史记录，不是当前声明，v13 门禁也**有意钉住**这两个字符串（`Round-71 historical license counts retained`）。台账顶部写明「本行是唯一的「当前值」指针」。

所以**不要**拿这些历史计数去和今天的 21 个文件比对，那是把历史当现状。真正要保证的是**每个现存文件都有许可归属记录** —— 实测 21 个 `src/main/java/com/Regalia/*.java` **全部**已在 `src/main/java/com/Regalia/README.license` 中登记；另有 10 个已删除文件的名字留在历史条目里，属正常。

当前值由门禁守住：`python3 verifier/v13/wiki-ledger.py` 核对台账顶部的 bundle 指针（SHA-256 / 字节 / 行数）与真实 `chess.html` 一致。

### round-192 许可核对（2026-12-22）

round-192 核对时 `LICENSE&NOTICE.zip` 保持原字节；同日随后维护者人工更新许可归档（见下节）。各台账顶部当前 bundle 指针已同步为 `f022ddb1…`（34,545 LF / 2,116,312 B），Java 数量仍为 21 个（7 AGPL v3 / 14 GPL v3）。

### post-round-192 许可归档人工更新（2026-12-22）

维护者人工更新了 `LICENSE&NOTICE.zip`：当前 **58,601 B / SHA-256 `3af9ebd9a1c340b0f077546c9415e31286488a399216cee7dcd37b6d2f4feb01`**，共 10 个 ZIP 条目（9 个文件 + `LICENSE&NOTICE/` 目录项），全部通用标志位为 `0x0800`，CRC 全部通过。与上一版相比仅 `LICENSE&NOTICE/NOTICE` 变化（10,679 → 16,621 B，SHA-256 `93828372…`），现与当前根 `NOTICE` 逐字节一致；其余 8 个成员与目录项未变。`verifier/v13/source-gate.py` 的 `EXPECTED_LICENSE_SHA256` 已追随新字节，旧 pin `6deebe3a…` 仅作历史注释保留；15 份 `README.license` 与各文件许可分类不变；v13 source-gate 行数更新为 1,204 后，`docs/wiki/Verification.md` 的对应事实标记已同步。

## 商标

"Regalia" **仅作为项目名**使用，不主张任何商标权。任何人可以 fork 并改名自己的版本。

## 第三方组件

- **DroidFish** — 引擎管理、棋规、PGN 解析、UI 模式（Copyright © Peter Österlund, GPL v3）
- **Stockfish** — 棋引擎（Copyright © T. Romstad, M. Costalba, J. Kiiski, G. Linscott, GPL v3）
- **Lichess Tablebase API** — 公共残局库查询接口
- **lichess-org/chess-openings** — ECO 开局分类数据（CC0）

## 相关页面

- [安全姿态](Security-Posture) · [验证与门禁](Verification) · [首页](Home)
