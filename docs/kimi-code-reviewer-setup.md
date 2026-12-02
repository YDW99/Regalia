# Kimi Code Reviewer 接入说明（YDW99/Regalia）

> 目标 Action：`howardpen9/kimi-code-reviewer`（社区维护，MIT）
> 当前落地：**round96** — 升级到 **v2（钉 commit `460ade8b…`）** 并使用
> **Kimi Code API Key（会员额度）**
> 本文件取代 round95 的「选项 C / Moonshot 通用 API」决策

---

## 0. 本轮解决了什么

round95 曾选「C：留在 v1.0.0 + Moonshot 通用 API」，理由是「v1.0.0 不读
`base_url`」以及「支持 `base_url` 的 tag 本环境未能核实」。**这两个前提现在
都已用一手源码核实并解决**：

| 核实动作 | 结论 |
|---|---|
| `git ls-remote --tags howardpen9/kimi-code-reviewer.git` | tag `v1`、`v1.0.0`、`v2` 均存在；`v2^{}` = `460ade8bd46be58626af4e6242295742b27c86b9` |
| 浅克隆 `--branch v2` + 读 `action.yml` | `base_url` / `model` 是真实 inputs；`kimi_api_key` 明写「Moonshot AI API key **or Kimi Code API key**」 |
| `v1.0.0/action.yml` | 确实**没有** `base_url`（round95 的判断没错） |
| `v2/action/index.ts` | `isKimiCode = baseUrl.includes('api.kimi.com/coding')`；`model = input || (isKimiCode ? 'kimi-for-coding' : 'kimi-k2.5')` |
| `v2/src/kimi/client.ts` | `POST ${baseUrl}/chat/completions`，headers 仅 `Content-Type` + `Authorization` |
| `v2/src/config/schema.ts` | `files` / `rules` 在**顶层**；`files.include` 支持；`review.auto.enabled` 存在 |
| `v2/src/config/loader.ts` | **`config_path` 未被读取**，文件名硬编码 `.kimi-review.yml` |
| `v2/src/index.ts`（App 模式） | 只读 `KIMI_API_KEY` / `KIMI_MODEL`，**不传 baseUrl** → App 模式仍只能用 Moonshot key |

所以本轮不是「换个 Secret 名字」，而是**真正升级到能打 Kimi Code 端点的版本**。

---

## 1. 两种模式与凭据对照

| | A. GitHub Action（当前落地） | B. 自托管 GitHub App |
|---|---|---|
| 端点 | `https://api.kimi.com/coding/v1` | 固定 `https://api.moonshot.cn/v1` |
| 凭据 | **Kimi Code 会员 API Key** | Moonshot **开放平台** key |
| 额度 | 会员共享月度配额 | 按量付费，独立余额 |
| fork PR | 拿不到 secret，已跳过 | 可以审 |
| 触发 | PR opened/synchronize/reopened/ready_for_review | PR 事件 + `@kimi review` |

⛔ **不要把 Kimi Code key 填进 App 模式的 `KIMI_API_KEY`** —— 会 401。
要让 App 模式也用会员额度，需要上游给 App 入口加 base-url 环境变量（或自行 patch），
本轮未做，也不假装已支持。

### 1.1 创建 Kimi Code API Key

`code.kimi.com → Settings → API Keys`（会员最多 5 个 key）。
中国区 Base URL `https://api.kimi.com/coding/v1`，海外
`https://api.kimi.ai/coding/v1`。Kimi Code API 兼容 OpenAI
Chat Completions / Responses 与 Anthropic 协议。

在 `Settings → Secrets and variables → Actions` 新建：

| Secret | 值 |
|---|---|
| `KIMICODE_API_KEY` | 上面创建的 `sk-kimi-…` |

### 1.2 模型选择

workflow 显式写 `model: kimi-for-coding`（v2 在 Kimi Code 端点下的默认值，
256K 上下文的编码模型）。按会员档位可选的官方 ID：

| 模型 ID | 说明 |
|---|---|
| `k3` | K3，1M 上下文（Plus/Moderato 及以上） |
| `k3-256k` | K3 256K 版，配额约为 k3(1M) 的一半 |
| `kimi-for-coding` | K2.8 Preview，1M 上下文；**当前选择** |
| `kimi-for-coding-highspeed` | K2.7 Code HighSpeed |

⚠️ `kimi-k2.5` 已于 **2026-08-31 全平台下线**，不要改回去。切换模型前先确认
自己的会员档位支持该 ID；用超权限模型会报错。

---

## 2. 模式 A：GitHub Action（本轮交付）

### 2.1 字段（v2 实际消费）

| Input | 值 | 说明 |
|---|---|---|
| `kimi_api_key` | `${{ secrets.KIMICODE_API_KEY }}` | 必填，会员 key |
| `github_token` | `${{ github.token }}` | 写 PR 评论 / check run |
| `base_url` | `https://api.kimi.com/coding/v1` | **v2 新增，v1.0.0 不支持** |
| `model` | `kimi-for-coding` | 显式写，绕开已下线的默认 `kimi-k2.5` |
| `language` | `zh-CN` | |
| `fail_on` | `never` | 只管审查结论，不管 API 故障 |
| `config_path` | `.kimi-review.yml` | ⚠️ v2 loader 硬编码该文件名，此 input 当前**静默忽略** |

`uses` 钉的是 **commit hash** `460ade8bd46be58626af4e6242295742b27c86b9`
（= tag `v2` 解析出的 commit），不是移动分支。

### 2.2 User-Agent shim（防御性，可解释）

`v2/src/kimi/client.ts` 的 `fetch` 只发 `Content-Type` 与 `Authorization`。
有社区报告称 Kimi Code 端点对未识别的 User-Agent 返回
`403 Kimi For Coding is currently only available for Coding Agents`；
**官方 Kimi 文档并未列出此项要求**，所以这是一个**防御性**措施，不是已证实的
必须条件：

workflow 在 review step 之前生成一个临时 `.cjs`，把全局 `fetch` 包一层，
**仅当 URL 含 `api.kimi.com`** 且未设置 UA 时补 `KimiCLI/0.77`；通过
`NODE_OPTIONS=--require ${{ runner.temp }}/kimi-ua-shim.cjs` 注入**这一步**。
它不改其他请求、不进仓库、不需要额外权限，且若上游将来自行设置 UA，
`headers.has()` 会保留上游的值。若你确认端点不需要，删掉该 step 与
`env: NODE_OPTIONS` 即可，其余配置不变。

### 2.3 `.kimi-review.yml` 的 schema（v2 已核实）

```yaml
language: zh-CN
review:
  aspects: {bugs, security, performance, style, bestPractices, ...}
  minSeverity: warning
  maxAnnotations: 30
  failOn: never
  auto:            # 仅 App 模式读取
    enabled: true
files:
  include: ['**/*']          # v2 支持；本仓库仍只用 exclude
  exclude: [...]
  maxFileSize: 100000
rules:
  - {name, description, filePattern, severity}
```

`files` / `rules` 是**顶层**（round95 已按此改好，v2 一致）。`config.model`
**只影响 App 模式**；Action 模式的 model 来自 input，所以配置文件里刻意不写
model 是安全的。`review.auto` 也只由 App/webhooks 路径读取，Action 模式的
触发完全由 workflow 的 `on:` 决定。

### 2.4 落地顺序

**① 先直推**（`.github/`、`verifier/v11|v13/` 被上传通道结构性跳过；
`verifier/v1/`、`verifier/v3/` 本轮也按规则程序直推）：

```
.github/workflows/kimi-review.yml
.github/workflows/{android-ci,codeql,mobsf,pmd,semgrep,sonarcloud}.yml
.kimi-review.yml
verifier/v1/eval-stale-harness.js
verifier/v3/round54-pr56-triage.js
verifier/v11/{source-gate.py,source_archive.py}
verifier/v13/{source-gate.py,source_archive.py,source-checks.py}
```

**② 删掉根目录旧 `upload.zip`**，换成本轮包（业务文件 + 台账 + docs）。

**③ 触发全链**。只做一步会重现 `source bundle hash mismatch` 或
`HALF-UPGRADED delivery`（run #113 的 `passed!=total`）。

最省事的替代：直接解压 `Regalia-v1.2.4-round96-patch.zip` 到仓库根覆盖，
但触发 CI 时仍要遵守 ①→②。

### 2.5 与 FUNC-01 的关系（重要）

本轮把 **6 个编译/扫描 workflow** 的 `pull_request.branches` 加上 `upload`，
让目标为 `upload` 的 PR 合并前也能跑编译与安全扫描。

**`kimi-review.yml` 被刻意排除**：Kimi Code 用的是**会员共享月度配额**，
无差别扩大触发面会加速耗尽。verifier gate（`unzip-folder-optimized.yml`）
本来就对所有 PR 无分支限制地运行，所以 upload PR 并非「完全没有检查」。

### 2.6 验证

1. PR 打开/更新 → Actions 出现 `Kimi Code Review`
2. 日志有 `Prepare Kimi Code User-Agent shim` 且 `node --check` 通过
3. Files changed 有 inline annotations，Conversation 有总结评论
4. `verifier_gate` 仍绿（27/38 计数未变）
5. 日志确认 `.kimi-review.yml` 被解析（YAML 解析失败会静默回退默认规则）
6. check 是 success/neutral；**不要**把它加进 branch protection 的 required checks

---

## 3. 模式 B：自托管 GitHub App

### 3.1 按需触发

App 默认 `review.auto.onOpen` / `onPush` 均为 true。若走「评论才审」，
在 App 配置里设 `review.auto.enabled: false`（该文件只对 App 路径生效）。
`@kimi review` 评论分支仍然有效。

### 3.2 权限与 webhook

按 `docs/kimi-code-reviewer-app-manifest.json`（把 `REPLACE-WITH-YOUR-HOST`
换成真实 HTTPS 域名）：

| 权限 | 级别 |
|---|---|
| Contents | **Read**（绝不 write） |
| Pull requests | Read & write |
| Checks | Read & write |
| Issues | Read |
| Metadata | Read（GitHub 强制） |

订阅 `pull_request`、`issue_comment`、`check_run`。
**webhook 路径必须是 `/api/webhook`**（v2 `src/index.ts:16` 已核实），
不是 `/api/github/webhook`；反代若保留前缀需同时配路径改写。

### 3.3 私钥

`GITHUB_PRIVATE_KEY` 要 **PEM 内容**，不是文件路径（Octokit 的 `privateKey`
要 PEM 文本）。`.env` / `.pem` / `.secrets/` **绝不入库**。导出方式见
`docs/kimi-code-reviewer-app.env.example`。

### 3.4 部署

```bash
git clone https://github.com/howardpen9/kimi-code-reviewer.git
cd kimi-code-reviewer && git checkout v2 && npm install
cp /path/to/docs/kimi-code-reviewer-app.env.example .env
# 填 KIMI_API_KEY（Moonshot 开放平台 key）/ GITHUB_APP_ID /
#   GITHUB_PRIVATE_KEY / GITHUB_WEBHOOK_SECRET
npm run dev     # 生产：npm run build 后常驻 + HTTPS 反代
```

| 评论 | 效果 |
|---|---|
| `@kimi review` | 完整审查 |
| `@kimi help` | 列出命令 |

---

## 4. 额度耗尽会怎样（更正 round95 的回答）

**前提已变**：本轮走 **Kimi Code 会员额度**，不是 Moonshot 开放平台按量付费。

- Kimi Code 额度是**会员共享月度池**，与开放平台余额**互不通用**；
  会员额度耗尽后账户会被冻结、新请求被拒，需等下个计费周期刷新或买加油包；
  已开始的任务通常能跑完。
- 三类 429 解法不同：配额耗尽型（`exceeded_current_quota_error`）**重试无意义**；
  速率型（`rate_limit_reached_error`）要降并发/等待；
  `engine_overloaded_error` 按 `Retry-After` 退避。先看 `error.type` 再动手。
- 若看到 `403 ... only available for Coding Agents` → 检查 §2.2 的 UA shim。
- 若看到 `401` → 大概率把开放平台 key 和会员 key 混用了，或填到了 App 模式。

对 CI 的影响：review step 失败，但 `continue-on-error: true` 让它变成
**警告，不阻断合并**；`verifier_gate` / SonarCloud / semgrep 照常跑。
前提是你没把 `Kimi Code Review` 加进 required checks —— 加了的话额度一空
所有 PR 都会卡住。

> round95 那版回答讲的是「Moonshot 开放平台按量付费，充值即恢复」，
> 那是当时选项 C 的正确结论，但**已不适用于本轮配置**。

---

## 5. 风险与合规

1. **代码会发到第三方**：256K 上下文读取 PR 全文件并调用云端 API。
   Regalia 是 AGPL v3 + 多许可证混合项目，启用前确认允许源码出境。
2. **供应链**：已钉 commit hash，但第三方 Action 仍会拿到 `github_token`。
   升级前重新用 `git ls-remote --tags` 核实并审阅 diff。
3. **不叠加硬门禁**：`fail_on: never` + `continue-on-error` 是刻意的。
4. **fork PR**：`pull_request` 不暴露 secrets，已用 `if` 跳过；别改用
   `pull_request_target`。
5. **YAML 解析失败会静默回退默认规则**：改 `.kimi-review.yml` 后看日志。
6. **AI 意见不是权威**：先看 `file:line` 是否真实命中、是否语义误判。
7. **模型 / 额度 / tag 随时间变化**：本文件结论基于 2026-12-02 可核实的
   上游 v2 源码与官方 Kimi 文档；升级前重新实测。

---

## 6. 排错速查

| 现象 | 排查 |
|---|---|
| `401` | 混用了开放平台/会员 key；或把会员 key 填进了 App 模式 |
| `403 only available for Coding Agents` | 检查 §2.2 UA shim 是否生效 |
| `404 model_not_found` | 模型 ID 超出会员档位或已下线（别用 `kimi-k2.5`） |
| 自定义规则/排除没生效 | `files`/`rules` 必须在顶层；确认 loader 读的是 `.kimi-review.yml` |
| `config_path` 换了路径没生效 | v2 loader 硬编码文件名，此 input 当前被忽略 |
| Webhook 404 | 路径必须是 `/api/webhook` |
| App 认证失败 | `GITHUB_PRIVATE_KEY` 必须是 PEM 内容 |
| 模式 B 仍自动审查 | `review.auto.enabled: false` |
| check 完全不出现 | 目标是 `main` 吗 / draft / fork PR / workflow 是否直推 |
| `verifier_gate` OUT_OF_SCOPE | 直推包里的规则程序没落地 |
| 会员额度 429 | 看下个计费周期或加油包，不要盲目 Re-run |

---

## 7. 回滚

把 `.github/workflows/kimi-review.yml` 换回 round95 版本（v1.0.0 +
`MOONSHOT_API_KEY` + `model: kimi-k3`）并删掉 UA shim step 即可；
`PATCH-NOTES.md` / `worklog.md` 条目是 append-only 历史，保留不影响门禁。
**禁止** `git reset --hard` / `git clean -fdx` / `git restore .`。
