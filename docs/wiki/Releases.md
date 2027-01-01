# 发布索引

> **适用范围**：v1.2.5 (versionCode 10205) · `upload` 分支 @ `63ea27a`
> **事实来源**：仓库 `PATCH-NOTES.md`、`worklog.md`、GitHub Releases
> **最后核对**：2026-12-31 · 核对方式：`curl -s https://api.github.com/repos/YDW99/Regalia/releases`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

本页是**索引**，不是发布日志全文。每一版的完整说明在仓库的 `PATCH-NOTES.md` 与 GitHub Releases。

## 已发布的版本

GitHub Releases 当前有 **18 个** release：

```
v1.2.4  2026-12-22   ← 最新已发布
v1.2.3  2026-11-23
v1.2.2  2026-07-14
v1.2.1  2026-07-14
v1.2.0  2026-07-12
v1.1.2  2026-07-05
v1.1.1  2026-07-05
v1.1.0  2026-07-05
v1.0.9  2026-07-02
v1.0.8  2026-07-02
v1.0.7  2026-06-29
v1.0.6  2026-06-27
v1.0.5  2026-06-27
v1.0.4  2026-06-25
v1.0.3  2026-06-21
v1.0.2  2026-06-19
v1.0.1  2026-06-16
v1.0.0  2026-06-15
```

每个 release 附带 `Regalia-<版本>-release.apk`（如最新一版的 `Regalia-v1.2.4-release.apk`）、`README.zip`、`LICENSE.NOTICE.zip` 与中英双语手册（`Regalia-v<版本>-manual-{zh,en}.html`）。

> ⚠️ **注意版本号的差异**：仓库 `version.properties` 当前是分支开发版 **v1.2.5 / 10205**；GitHub Releases 已发布的最新正式版是 **v1.2.4 / 10204**（tag `v1.2.4` 指向 `main` `a41095b`）。v1.2.5 代码已在 `main`/`upload` 分支，**尚未发布为 Release**，外部下载链接请继续使用 v1.2.4 正式 Release 链接（`PATCH-NOTES.md` 的 round-96 条目里明确写了"1.2.4 APK 重签"属于"未做"事项）。**普通用户请下载 v1.2.4**。

查询命令：

```bash
curl -s https://api.github.com/repos/YDW99/Regalia/releases \
  | python3 -c "import json,sys;[print(r['tag_name'], r['published_at'][:10]) for r in json.load(sys.stdin)]"
```

## 当前开发状态

| 项 | 值 |
|---|---|
| 开发分支 | `upload`（出包分支） |
| `main` 分支 | 与 `upload` 树一致（`main@9838e150` 与 `upload@82773ea0`；round-195/196 已合入 `main`） |
| 开发版本 | v1.2.5 / versionCode 10205 |
| 最新已发布 Release | v1.2.4 / versionCode 10204（tag `v1.2.4`） |
| 最新内部轮次 | **round-197**（round-195/196/197 已合入 `main` 与 `upload`；round-196 提交 `9838e150`，round-197 基线 `82773ea0`（含 PR #119 follow-up 修复）（含 PR #119 follow-up 修复）（含 PR #119 follow-up 修复）（含 PR #119 follow-up 修复））；已合并基线为 round-194b |

分支：

```
main      # 稳定分支
upload    # 实际开发与出包分支
```

## 版本号规则

`version.properties` 是唯一真源：

```
VERSION_MAJOR=1
VERSION_MINOR=2
VERSION_PATCH=5
VERSION_BUILD=125
```

`versionCode = max(VERSION_BUILD, MAJOR*10000 + MINOR*100 + PATCH)` = `max(125, 10205)` = **10205**，保证 versionCode 永不回退。

## 去哪看历史

| 想找什么 | 去哪 |
|---|---|
| 某一轮改了什么 | `PATCH-NOTES.md`（仓库根目录） |
| 开发过程记录 | `worklog.md`（仓库根目录，按轮次倒序） |
| 验证与验收记录 | `verifier/runs/` |
| 下载某版 APK | GitHub Releases |

**这三份都是 append-only 的流水账**——它们会一直增长，这是它们的职责。Wiki 则相反：只描述当前状态，不追加历史。两者互补。

## 相关页面

- [安装与首次启动](Installation) · [从源码构建](Building) · [贡献指南](Contributing)
