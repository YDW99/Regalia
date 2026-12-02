# Kimi Code Reviewer 接入说明（YDW99/Regalia）

> 目标 Action：`howardpen9/kimi-code-reviewer`（社区维护，MIT）
> 基线：round94 落地树 → 本文件为 **round95 修订版**
> round95 修订依据：2026-12-02 08:47 CodeRabbit 评审 5 条 + 前一轮额度问题复核

---

## 0. 先纠正上一轮的两个错误

**① 字段名**：上一版回复的 `api-key` / `moonshot-api-key` / `min-severity` /
`max-annotations` / `fail-on` / `config-path` 全是错的。上游的 7 个 input 是
下划线命名：`kimi_api_key`、`github_token`、`base_url`、`model`、`language`、
`fail_on`、`config_path`。

**② 「锁定 v1.0.0 稳妥」不成立**：tag 确实存在（2026-03-03 release），但
「存在」≠「能力匹配」。CodeRabbit 已核对 v1.0.0 的发布 bundle：它只把
`apiKey` 和 `model` 传给客户端，**不读取 `base_url`**。所以：

- 配 `base_url: https://api.kimi.com/coding/v1` 是**静默无效**的，请求仍打
  Moonshot 默认端点 `https://api.moonshot.cn/v1`；
- 配 `KIMICODE_API_KEY` 会 401/404 —— 三套产品（API 开放平台 / Kimi Code /
  会员）的 Key 与余额**互不通用**；
- 更糟的是 v1.0.0 的默认模型 `kimi-k2.5` 与整个 `moonshot-v1` 系列已在
  **2026-08-31 全平台下线**，今天即使换成正确的 Moonshot Key 也只会得到
  404 `model_not_found`。

结论：**当前（round95 之前）配置在任何额度状态下都不会成功调用一次**。
上一轮「Kimi 当月额度耗尽会怎样」的回答前提是错的，见 §6。

### round95 W0 决策记录

| 选项 | 内容 | 采用 |
|---|---|---|
| A | 升级到确认支持 `base_url` 的版本并钉 commit hash，保留 Kimi Code | 否（该 tag 本环境未能核实） |
| B | 暂停 / 移除 workflow | 否（配置修正仍有价值） |
| **C** | **留在 v1.0.0，凭据与模型整体切到 Moonshot 通用 API** | **是** |

C 的理由：不需要任何未经核实的上游产物，且调用链自洽 —— v1.0.0 不读
`base_url` 恰好就打 Moonshot 默认端点，显式 `model: kimi-k3` 绕过已下线的
默认值，Secret 也换成对应的 `MOONSHOT_API_KEY`。上线前仍须用
`GET https://api.moonshot.cn/v1/models` 实测模型 ID 可用。

> ⚠️ 上游 `action.yml` / `dist/index.js` / App 路由原文本轮仍未能直接取到
> （网络策略）。下列字段名与 schema 依据上游 README 的 Action Inputs 表、
> CodeRabbit 的 `raw.githubusercontent.com` 引用与公开版本/模型证据。
> **上线前请对照实际 `action.yml` 复核一次。**

---

## 1. 两种模式怎么选

| | A. GitHub Action（当前落地） | B. 自托管 GitHub App |
|---|---|---|
| 触发 | PR opened / synchronize / reopened / ready_for_review | PR 事件 + 评论 `@kimi review` |
| 服务 | 不用 | 常驻进程 + HTTPS 回调 |
| 凭据 | 1 个 repository secret | App ID + PEM + webhook secret + API key |
| fork PR | 拿不到 secret，已跳过 | 可以审 |
| 计费 | Moonshot 开放平台按量付费 | 同左（取决于填入的 Key） |

---

## 2. 模式 A：GitHub Action

### 2.1 Secret

`Settings → Secrets and variables → Actions → New repository secret`

| Secret 名 | 值 |
|---|---|
| `MOONSHOT_API_KEY` | Moonshot **开放平台**的 `sk-…` |

⛔ 不要填 Kimi Code 的 Key，也不要把会员额度当作 API 余额。

### 2.2 模型

workflow 里显式写 `model: kimi-k3`。上线前实测：

```bash
curl -s -H "Authorization: Bearer $MOONSHOT_API_KEY" \
  https://api.moonshot.cn/v1/models | python3 -m json.tool
```

若 `kimi-k3` 不在列表，换成平台快速开始页当前推荐的 ID（例如
`kimi-k2.7-code-highspeed`），**不要**改回 `kimi-k2.5`。

### 2.3 字段（v1.0.0 实际消费）

| Input | 本仓库值 | 说明 |
|---|---|---|
| `kimi_api_key` | `${{ secrets.MOONSHOT_API_KEY }}` | 必填 |
| `github_token` | `${{ github.token }}` | 写 PR 评论 / check run |
| `model` | `kimi-k3` | **必须显式**，绕开已下线的默认值 |
| `language` | `zh-CN` | |
| `fail_on` | `never` | 只管审查结论，不管 API 故障 |
| `config_path` | `.kimi-review.yml` | |
| ~~`base_url`~~ | **不写** | v1.0.0 不读取，写了也无效 |

另设 `continue-on-error: true` 于 review step：额度耗尽、401、404、网络
错误一律降级为警告，**不阻断合并**。

### 2.4 `.kimi-review.yml` 的 schema 层级

**v1.0.0 在顶层读取 `files` 和 `rules`。** 上一版把它们放在 `review:` 下
（照搬了 fork 分支的示例），会被静默丢弃 —— 排除项不生效、8 条定制规则
不进入审查提示。round95 已把两段整体上移一级。

`review:` 下保留 `aspects` / `minSeverity` / `maxAnnotations` / `failOn`。
若将来升级到别的 Action 版本，**schema 可能再变，须重新核对，不得照搬**。

### 2.5 落地顺序

本批次文件按 Regalia 上传通道 preflight 拆两份：

**① 必须先直推**（`.github/`、`verifier/v11|v13/`、隐藏文件均被通道跳过）

```
.github/workflows/kimi-review.yml
.kimi-review.yml
verifier/v11/source-gate.py
verifier/v13/source-gate.py
verifier/v11/source_archive.py
verifier/v13/source_archive.py
```

**② 再走上传通道**（`docs/` 与文档台账）

```
docs/kimi-code-reviewer-setup.md
docs/kimi-code-reviewer-app.env.example
docs/kimi-code-reviewer-app-manifest.json
PATCH-NOTES.md
worklog.md
... 其余业务文件
```

最省事：直接解压 `Regalia-v1.2.4-round95-patch.zip` 到仓库根覆盖，不必管
通道分类；但触发 CI 时仍要遵守「先直推规则程序、再替换根 `upload.zip`」。

### 2.6 验证

1. PR 打开/更新 → Actions 出现 `Kimi Code Review`
2. Files changed 有 inline annotations，Conversation 有总结评论
3. `verifier_gate` 仍绿（本批门禁只做范围登记，check 计数保持 27/38）
4. check 是 success/neutral；**不要**把它加进 branch protection 的 required checks
5. 日志确认 `.kimi-review.yml` 被解析（上游曾出现静默回退默认规则）

---

## 3. 模式 B：自托管 GitHub App

### 3.1 按需触发（round95 K5）

上游 v1.0.0 **默认启用** `onOpen` 与 `onPush`，PR 创建/更新就会调用付费
API。若你选的是「评论才审」，必须在 App 配置里显式关闭自动审查：

```yaml
# App 模式的配置片段（不要写进 Action 模式的 .kimi-review.yml）
review:
  auto:
    enabled: false
```

`@kimi review` 的评论处理分支仍然有效。字段层级请以部署版本的实际
schema 为准。

### 3.2 权限与事件

`Settings → Developer settings → GitHub Apps → New GitHub App`，或按
`docs/kimi-code-reviewer-app-manifest.json`（把 `REPLACE-WITH-YOUR-HOST`
换成真实 HTTPS 域名）：

| 权限 | 级别 |
|---|---|
| Contents | **Read** |
| Pull requests | Read & write |
| Checks | Read & write |
| Issues | Read |
| Metadata | Read（GitHub 强制） |

**绝不授予 `Contents: write`**。订阅 `pull_request`、`issue_comment`、
`check_run`。

### 3.3 Webhook 路径（round95 K3）

manifest 的 `hook_attributes.url` 现为 **`https://<host>/api/webhook`**。
上游服务注册的是 `POST /api/webhook`；上一版写的 `/api/github/webhook`
会 404，PR 事件和 `@kimi review` 都无法启动审查。若你的反向代理保留了
不同前缀，请**同时**配置路径改写，别只替换域名。

### 3.4 私钥（round95 K4）

`GITHUB_PRIVATE_KEY` 需要 **PEM 内容**，不是文件路径。服务把环境变量原值
直接传给 Octokit 的 `privateKey`，参数要求 PEM 文本；写一个
`.secrets/xxx.pem` 路径会导致 App 无法完成认证。

```bash
# 从 GitHub 下载的 .pem 导出为单行（保留字面 \n）
GITHUB_PRIVATE_KEY="$(awk 'BEGIN{ORS="\\n"} {print}' .secrets/regalia-kimi-reviewer.private-key.pem)"
```

`.env` / `.pem` / `.secrets/` **绝不入库**，确认 `.gitignore` 覆盖。
上一版文档里「上游示例接受文件路径」的表述无上游依据，已删除。

### 3.5 部署与命令

```bash
git clone https://github.com/howardpen9/kimi-code-reviewer.git
cd kimi-code-reviewer && npm install
cp /path/to/docs/kimi-code-reviewer-app.env.example .env
# 填 KIMI_API_KEY / GITHUB_APP_ID / GITHUB_PRIVATE_KEY / GITHUB_WEBHOOK_SECRET
npm run dev     # 生产：npm run build 后用进程管理器常驻 + HTTPS 反代
```

| 评论 | 效果 |
|---|---|
| `@kimi review` | 完整审查 |
| `@kimi help` | 列出命令 |

---

## 4. 与现有 CI 的关系

| 现有 | 关系 |
|---|---|
| `verifier_gate`（v11/v13 source-gate） | 独立 job；新增约束不增加 check 计数，27/38 不变 |
| `SonarCloud` / `semgrep` / `pmd` / `mobsf` / `codeql` | 各自独立 |
| `unzip-folder-optimized.yml` | 直推 workflow 不触发它（`on.push.paths` 只含 `upload.zip` 与自身），无提交循环 |

**为什么必须改 `source-gate.py`**：该门禁拿候选树和 fixed base 比对，白名单
早于新增路径就定死；不登记会直接判 `OUT_OF_SCOPE` 变红（run #113 的
`HALF-UPGRADED delivery` 类问题）。

---

## 5. 严重级别与成本

`critical` / `warning` / `suggestion` / `nitpick`；每次审查给 0–100 分。
本批 `minSeverity: warning` + `maxAnnotations: 30` 用于降噪。

Regalia 的 `chess.html` 是 1.5 MB 生成物，已排除；否则每次都会白烧 token。
前缀缓存只是便宜（$0.10/M vs 标准 $0.39/M），不是免费。

---

## 6. 额度耗尽会怎样（更正上一轮）

**前提已变**：本批走 **Moonshot 开放平台按量付费**，与 Kimi 会员月度额度池
**完全独立**。会员额度耗尽、Kimi Code 冻结，都不影响这个 Action。

开放平台余额不足时：

- 返回 `429` + `error.type: exceeded_current_quota_error`（或 `403`
  insufficient balance）；**充值后立即恢复**，不需要等按月刷新；
- `rate_limit_reached_error`（并发/RPM/TPM/TPD）要降并发或等待，
  `engine_overloaded_error` 要按 `Retry-After` 退避；三类 429 解法相反，
  先看 `error.type` 再动手；
- 因 429 中断的请求不扣费；但额度类错误**重试没有意义**，别 Re-run。

对 CI 的影响：review step 失败（或上游回退为失败评论），但
`continue-on-error: true` 让它变成警告，**不阻断合并**；`verifier_gate` /
SonarCloud / semgrep 照常跑、照常绿。前提是你没把 `Kimi Code Review`
加进 required checks —— 加了的话额度一空所有 PR 都会卡住。

> 若将来切回 **选项 A（Kimi Code / 会员）**：额度是会员共享月度池，
> 耗尽后账户冻结、新请求被拒，需等下个计费周期刷新或买加油包；
> 已开始的任务能跑完。CLI/第三方工具与本 Action 共用同一配额。

---

## 7. 风险与合规

1. **代码会发到第三方**：256K 上下文读取 PR 全文件并调用云端 API。
   Regalia 是 AGPL v3 + 多许可证混合项目，启用前确认团队允许源码出境；
   `exclude` 已尽量收敛到业务源码。
2. **供应链**：`@v1.0.0` 是已确认存在的 tag，但第三方 Action 会拿到
   `github_token`。上线前 `git ls-remote --tags …` 核实，并优先钉 commit hash。
3. **不叠加硬门禁**：`fail_on: never` + `continue-on-error` 是刻意的。
4. **fork PR**：`pull_request` 不暴露 secrets，已用 `if` 跳过；别改用
   `pull_request_target`。
5. **YAML 解析失败会静默回退默认规则**：改 `.kimi-review.yml` 后请在日志
   确认配置被解析。
6. **AI 意见不是权威**：先看 `file:line` 是否真实命中、是否语义误判。
7. **额度 / 模型 / tag 三者都会随时间变化**：本文件的结论基于 2026-12-02
   可核实的公开信息，升级前重新实测。

---

## 8. 排错速查

| 现象 | 排查 |
|---|---|
| `401` / `404 permission denied` | Key 产品/区域不匹配；或填了 Kimi Code Key |
| `404 model_not_found` | 默认 `kimi-k2.5` 已下线；显式 `model` 并 `/v1/models` 实测 |
| 自定义规则/排除没生效 | `files`/`rules` 必须在**顶层**（v1.0.0）；确认 `config_path` |
| Webhook 404 | 路径必须是 `/api/webhook`，或配反代改写 |
| App 认证失败 | `GITHUB_PRIVATE_KEY` 必须是 PEM 内容，不是路径 |
| 模式 B 仍自动审查 | 加 `review.auto.enabled: false` |
| check 完全不出现 | 目标是 `main` 吗 / draft / fork PR / workflow 是否直推 |
| `verifier_gate` OUT_OF_SCOPE | 直推包里的规则程序没落地 |
| 余额不足 429 | `exceeded_current_quota_error` → 充值，不要重试 |

---

## 9. 回滚

删掉 `.github/workflows/kimi-review.yml`、`.kimi-review.yml`、`docs/kimi-*`，
撤回 v11/v13 `source-gate.py` 的登记行即可。`PATCH-NOTES.md` / `worklog.md`
的条目是 append-only 历史，保留不影响门禁。
**禁止** `git reset --hard` / `git clean -fdx` / `git restore .`。
