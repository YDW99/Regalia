# 贡献指南

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：仓库 `CONTRIBUTING-zh.md`（**482 行**）、`CONTRIBUTING-en.md`
> **最后核对**：2026-12-05 · 核对方式：`grep -n "^## " CONTRIBUTING-zh.md`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

本页只给**最短路径**。完整规范见仓库的 [CONTRIBUTING-zh.md](https://github.com/YDW99/Regalia/blob/upload/CONTRIBUTING-zh.md)（中文）/ [CONTRIBUTING-en.md](https://github.com/YDW99/Regalia/blob/upload/CONTRIBUTING-en.md)（English）。

## 许可要求（提交前必读）

1. 应用层的所有贡献以 **AGPL v3** 授权。
2. 对 DroidFish 衍生代码或 Stockfish 的修改仍保持 **GPL v3**。
3. **新增文件必须同时更新所在目录的 `README.license` 许可台账**——这是硬性要求，台账是证明许可归属的依据。

## 最短流程

```bash
# 1. Fork 并克隆
git clone https://github.com/<你的账号>/Regalia.git

# 2. 建分支
git checkout -b feature/你的主题

# 3. 改代码（引擎相关见 Engine-Integration，位置见 Code-Map）

# 4. 重建 bundle —— 这一步不能省
python3 build-chess.py

# 5. 本地验证
./gradlew assembleRelease

# 6. 提交并开 PR
git commit -m "type(scope): 简短描述"
git push origin feature/你的主题
```

## Commit 规范

`type(scope): 描述`，type 为必填：

`feat` / `fix` / `docs` / `perf` / `refactor` / `test` / `chore` / `build` / `ci` / `style`

scope 可选，用于指明影响范围（`engine`、`ui`、`pgn`、`build` 等）。

## 提交前自查

- [ ] `python3 build-chess.py` 已运行，且**两次构建逐字节一致**
- [ ] `git diff` 中没有意外改动的生成物
- [ ] 新增/修改的文件的许可台账已更新
- [ ] 注释描述的是**当前行为**，不是历史状态（见下方）
- [ ] `./gradlew assembleRelease` 通过，**且 APK 的 sha256 / mtime 确实变了**（Gradle 可能「假成功」——从上一轮复制工作树后任务会被判为 up-to-date）
- [ ] 在**真机**上验证过（尤其小米 HyperOS 3）

## 写代码时的两条硬规矩

### 1. 注释必须描述当前行为

仓库里大量注释是"考古"——写着 "round-56 NEW"、"已在 round-44 修复"这类历史状态。这类注释会误导读者，也会在重构后变成谎言。

✅ 写：`// 清空脏标志；仅在持久化成功后执行`
❌ 不写：`// round-77 修复：以前这里不会清脏`

历史信息应该去 `PATCH-NOTES.md`。

### 2. 状态要有唯一所有者

新增或修改状态前，先确认**谁写、谁读**。历史上多数严重缺陷来自"两个写入者、两个真值"。详见 [架构](Architecture) 的「状态所有权」。

## PR 流程

仓库使用 PR 模板（中英双语各一份）：<https://github.com/YDW99/Regalia/blob/upload/.github/PULL_REQUEST_TEMPLATE-zh.md>

审查重点通常是：

1. 改动是否引入了第二个状态所有者
2. 桥接两侧的契约是否仍然对齐（方法名、参数个数、载荷类型）
3. 验证器断言是否指向**性质**而非文本片段

## 相关页面

- [从源码构建](Building) · [架构](Architecture) · [代码地图](Code-Map)
- [验证与门禁](Verification) · [许可](License) · [已知问题](Known-Issues)
