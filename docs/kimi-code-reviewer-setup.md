# Kimi Code Reviewer 接入说明（YDW99/Regalia）

> 目标 Action：`howardpen9/kimi-code-reviewer`（社区维护，MIT）
> 基线：round94 落地树（`chess.html` = `250d21cb…`）
> 本批次只新增 AI 审查配置与门禁范围登记，**不改业务代码、不动 bundle、
> 不动双 pin、不动 `version.properties`、不动签名材料**。

---

## 0. 先纠正上一轮的字段名

上一轮回复里我写的是 `api-key` / `moonshot-api-key` / `min-severity` /
`max-annotations` / `fail-on` / `config-path`，**这些是错的**。
按上游 README 的「Action Inputs」表，正确字段是下划线命名，共 7 个：

| Input | 必填 | 默认 | 说明 |
|---|---|---|---|
| `kimi_api_key` | 是 | — | Moonshot 或 Kimi Code 的 API key |
| `github_token` | 否 | `${{ github.token }}` | 调 GitHub API |
| `base_url` | 否 | `https://api.moonshot.cn/v1` | 填 `https://api.kimi.com/coding/v1` 切到 Kimi Code |
| `model` | 否 | `kimi-k2.5` | base_url 指向 Kimi Code 时自动变 `kimi-for-coding` |
| `language` | 否 | `en` | `en` / `zh-TW` / `zh-CN` / `ja` / `ko` |
| `fail_on` | 否 | `critical` | `critical` / `warning` / `never` |
| `config_path` | 否 | `.kimi-review.yml` | 仓库级规则文件 |

本批次交付的 `kimi-review.yml` 已按上表校准。
仍建议上线前对照 `action.yml` 原文核一次（网络策略本轮未能直接取到该文件）。

---

## 1. 两种模式怎么选

| | A. GitHub Action（推荐先上） | B. 自托管 GitHub App |
|---|---|---|
| 触发 | PR opened / synchronize / reopened / ready_for_review | PR 事件 + PR 里评论 `@kimi review` |
| 要部署服务吗 | 不用 | 要，常驻进程 + HTTPS 回调 |
| 凭据 | 1 个 repository secret | App ID + PEM 私钥 + webhook secret + API key |
| fork PR | 拿不到 secret，已跳过 | 可以审（App 用自己的 installation token） |
| 适合 | 先跑通、观察意见质量 | 按需触发、要审外部贡献 |

**建议**：先用 A 观察 1–2 周，确认误报率可接受后再决定要不要上 B。
两者可以同时存在，但会重复审查同一 PR，建议二选一。

---

## 2. 模式 A：GitHub Action 落地步骤

### 2.1 申请 API Key

二选一：

- **Kimi Code API（推荐，代码任务优化）**
  `code.kimi.com → Settings → API Keys`，端点 `https://api.kimi.com/coding/v1`，
  模型 `kimi-for-coding`。
- **Moonshot 通用 API**
  `platform.moonshot.cn`，端点 `https://api.moonshot.cn/v1`，模型 `kimi-k2.5`。

> 两套 API 是分开的，key 不通用。国内/海外端点不同（Kimi Code 海外为
> `https://api.kimi.ai/coding/v1`），按账号区域选。

### 2.2 添加 Secret

`Settings → Secrets and variables → Actions → New repository secret`

| Secret 名 | 值 |
|---|---|
| `KIMICODE_API_KEY` | Kimi Code 的 `sk-…` |

若改用 Moonshot 通用 API，则建 `MOONSHOT_API_KEY`，并同步把 workflow 里的
`kimi_api_key`、`base_url`、补上 `model: kimi-k2.5`。

### 2.3 落地 9 个文件（顺序很重要）

本批次文件按 Regalia 的上传通道 preflight 拆成两份：

**① 必须先直推（4 个）** — `Regalia-kimi-reviewer-直推包.zip`

```
.github/workflows/kimi-review.yml       # .github/ 被通道结构性跳过
.kimi-review.yml                       # 隐藏文件，按 FIX-12 教训一并直推
verifier/v11/source-gate.py            # verifier/v11/ 是 trusted 路径，被跳过
verifier/v13/source-gate.py            # 同上
```

**② 再走上传通道（5 个）** — `Regalia-kimi-reviewer-上传通道包.zip`

```
docs/kimi-code-reviewer-setup.md
docs/kimi-code-reviewer-app.env.example
docs/kimi-code-reviewer-app-manifest.json
PATCH-NOTES.md
worklog.md
```

**或者最省事**：直接用 `Regalia-kimi-reviewer-增量补丁.zip`（9 个成员，
全是仓库相对路径），解压到仓库根覆盖即可，不用管通道分类。

> ⚠️ 本批次**不覆盖**你根目录已有的 `upload.zip`（那是 round94 的 32 成员包）。
> 两个批次要按顺序：先落地 round94，再叠本批次。
> 若想合并成一次上传，把本批 5 个通道成员追加进 round94 的 upload.zip 后
> 重新打包即可，直推 4 个仍必须单独推。

### 2.4 为什么 `.kimi-review.yml` 也走直推

`unzip-folder-optimized.yml` 的 FIX-12 记录过：`actions/upload-artifact@v4`
自 2024-09-02 起默认排除隐藏文件/文件夹，曾导致 `.github/` 整个目录在跨 job
传输时被静默丢弃。虽然现在已改成上传单一 `gated.tar`，但 `.kimi-review.yml`
是**唯一决定审查范围的文件**，一旦被跳过就会静默回退到默认规则（把
`chess.html`、`README.license` 全喂给模型）。把它和 `.github/` 一起直推最稳。

### 2.5 验证

1. 打开/更新 PR#68 → Actions 页出现 `Kimi Code Review`
2. PR 的 **Files changed** 出现 inline annotations，Conversation 出现总结评论
   （含 0–100 评分、severity 计数、token/成本估算）
3. `verifier_gate` 仍绿 —— 本批次已给 v11/v13 做 5 条 RANGE REGISTRATION
4. 确认 `Kimi Code Review` 这个 check 是 `success/neutral`，**不阻断**合并

---

## 3. 模式 B：自托管 GitHub App

### 3.1 什么时候用

想要「PR 里评论 `@kimi review` 才审」、或需要审 fork PR 时用。
App 与账号/安装归部署者所有，仓库里只放配置模板。

### 3.2 创建 GitHub App

`Settings → Developer settings → GitHub Apps → New GitHub App`

可按 `docs/kimi-code-reviewer-app-manifest.json` 填（把
`REPLACE-WITH-YOUR-HOST` 换成真实 HTTPS 域名），或手工设置：

| 权限 | 级别 | 用途 |
|---|---|---|
| Contents | **Read** | 读 PR head 的源码 |
| Pull requests | Read & write | 写 review 与 inline 评论 |
| Checks | Read & write | 写 check run、支持 Re-run |
| Issues | Read | 接收 PR 对话里的 `@kimi` 评论 |
| Metadata | Read | GitHub 强制要求，自动授予 |

**绝不授予 `Contents: write`**。审查工具只该读代码，不该改代码。

订阅事件：`pull_request`、`issue_comment`、`check_run`
（对应 `pull_request.opened` / `synchronize` / `review_requested` /
`issue_comment.created`）。

创建后：`Private keys → Generate a private key` 下载 `.pem`；
`Webhook secret` 用 `openssl rand -hex 32` 生成；
`Install App` 只勾选 `YDW99/Regalia`。

### 3.3 部署服务

```bash
git clone https://github.com/howardpen9/kimi-code-reviewer.git
cd kimi-code-reviewer
npm install
cp /path/to/docs/kimi-code-reviewer-app.env.example .env
# 编辑 .env：填入 KIMI_API_KEY / GITHUB_APP_ID / GITHUB_PRIVATE_KEY /
#           GITHUB_WEBHOOK_SECRET / PORT / LOG_LEVEL
npm run dev        # 本地
# 生产：npm run build 后用进程管理器常驻，前置 HTTPS 反向代理
```

上游脚本：`npm run dev` / `test` / `build` / `build:action` / `lint`。

要点：

- `.env` 与 `.pem` **绝不入库**；确认 `.gitignore` 覆盖 `.env`、`.secrets/`、`*.pem`
- Webhook URL 必须公网 HTTPS，且签名校验开启（secret 两边一致）
- 私钥可内联成单行（保留 `\n` 转义），但放文件更稳妥
- 日志里不要打印 PEM / token / webhook payload

### 3.4 命令

| 评论 | 效果 |
|---|---|
| `@kimi review` | 对当前 PR 跑完整审查 |
| `@kimi help` | 列出可用命令 |

---

## 4. 与现有 CI 的关系（不会打架）

| 现有 | 关系 |
|---|---|
| `verifier_gate`（v11/v13 source-gate） | 独立 job；新增 5 条 RANGE REGISTRATION 只是范围登记，`check()` 计数保持 27/38 |
| `SonarCloud` / `semgrep` / `pmd` / `mobsf` / `codeql` | 各自独立，静态规则与 AI 意见互补 |
| `unzip-folder-optimized.yml` | 直推 `.github/workflows/kimi-review.yml` 不触发它（`on.push.paths` 只含 `upload.zip` 与自身），**无提交循环** |
| round94 给 6 个安全 workflow 补的 `push.branches: upload` | 直推时会正常触发这些检查，属预期 |

**为什么必须改 `source-gate.py`**：该门禁拿候选树和 fixed base `f783179`
比对，白名单是早于这些路径就定死的。新增 `.github/workflows/kimi-review.yml`、
`.kimi-review.yml` 和 `docs/*` 若不登记，PR 上的 `verifier_gate` 会直接判
`OUT_OF_SCOPE` 变红 —— 就是你在 run #113 里见过的 "HALF-UPGRADED delivery"
那类问题（规则程序来自 checkout、业务文件来自 zip，代际不一致）。

---

## 5. 严重级别与评分

| 级别 | 含义 |
|---|---|
| `critical` | 合并前必须修（bug、安全漏洞、数据丢失） |
| `warning` | 应修（性能、不良实践） |
| `suggestion` | 建议改善（可读性、可维护性） |
| `nitpick` | 可选（风格、格式） |

每次审查给 0–100 分：90–100 优秀 / 70–89 良好 / 50–69 待改进 / <50 问题显著。
本批次 `minSeverity: warning` + `maxAnnotations: 30` 是为了先降噪。

**成本**：README 估算首次 PR 审查约 $0.01–0.02，同 PR 后续 push 命中前缀缓存
约 $0.003–0.01（缓存价 $0.10/M vs 标准 $0.39/M）。Regalia 的 `chess.html`
1.5 MB 是生成物，已排除，否则每次都会白烧一大笔 token。

---

## 6. 风险与合规（请先读完再开）

1. **代码会发到第三方**：该 Action 以 256K 上下文读取 PR 全文件并调用
   Moonshot/Kimi 的云端 API。Regalia 是 AGPL v3 + 多许可证混合项目，
   启用前请确认团队允许源码出境；`exclude` 已尽量收敛到业务源码。
2. **供应链**：`@v1.0.0` 是已确认存在的 release tag，但 README 的示例里还
   出现过 `@v2`（未证实）。上线前执行
   `git ls-remote --tags https://github.com/howardpen9/kimi-code-reviewer.git`
   核实，并优先钉到 **commit hash**。第三方 Action 会拿到 `github_token`。
3. **不要叠加硬门禁**：`fail_on: never` 是刻意的。若改成 `critical`，
   Kimi + SonarCloud QG + verifier_gate 三重拦截会让 PR 极难通过。
4. **fork PR**：`pull_request` 不暴露 secrets，已用 `if` 跳过。别改用
   `pull_request_target`（会把可写 token 交给不可信代码）；要审 fork PR 请上 App 模式。
5. **YAML 解析失败会静默回退默认规则**：上游自测 PR #1 就出现过
   "Failed to parse Kimi response" 与配置回退。改 `.kimi-review.yml` 后，
   请在 Actions 日志确认 "config parsed"，别只看 check 是绿的。
6. **AI 意见不是权威**：与 round94 代码审查报告 v3 的教训一致 —— 先看
   `file:line` 是否真实命中、是否语义误判，再决定是否改代码。

---

## 7. 排错速查

| 现象 | 排查 |
|---|---|
| `401 Unauthorized` | Secret 名/值错，或把 Moonshot key 填给了 Kimi Code 端点 |
| `404 model not found` | `model` 写成了旧 ID；`kimi-k2-0905` 已下线，用 `kimi-k2.5` / `kimi-for-coding` |
| check 完全不出现 | ① PR 目标是 `main` 吗 ② 是不是 draft / fork PR ③ workflow 是否直推到位 |
| 审查了 `chess.html` / 台账 | `.kimi-review.yml` 没落地或被回退到默认，确认 `config_path` 与文件都在 |
| `verifier_gate` 报 OUT_OF_SCOPE | v11/v13 的 5 条 RANGE REGISTRATION 没直推 |
| 评论里一堆风格意见 | 把 `style` 关掉、`minSeverity` 提到 `warning` / `critical` |
| 自定义规则没生效 / 排除没起作用 | 上游 README 示例把 `files` / `rules` 放在 `review:` 下；若 `action.yml` 实际读顶层，把这两段整体上移一级后重跑，并在日志确认 "config parsed" |
| 输出无法结构化 | 上游已知偶发（PR #1），重跑一次；持续出现就降级为只跑静态门禁 |

---

## 8. 回滚

删掉 `.github/workflows/kimi-review.yml`、`.kimi-review.yml` 与 `docs/kimi-*`，
把 v11/v13 `source-gate.py` 的 5 条登记行撤回即可。`PATCH-NOTES.md` /
`worklog.md` 的条目是 append-only 历史，保留不影响任何门禁。
**禁止** `git reset --hard` / `git clean -fdx` / `git restore .`。
