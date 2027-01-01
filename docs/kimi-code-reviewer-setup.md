# Kimi Code Reviewer 接入说明（YDW99/Regalia）

> 目标 Action：`howardpen9/kimi-code-reviewer`（社区维护，MIT）；2026-12-19 起钉
> Regalia fork `YDW99/kimi-code-reviewer@792a8cf48624053b8569d56c960286f729e7f9bc`
> （请求超时 1500 s、node:https 绕过 undici 300 s 限额；默认 `reasoning_effort=high` + `max_completion_tokens=131072`，可用 action inputs / 仓库变量切换 low/high/max；其余与上游 `460ade8b` 相同，见 §5 第 9 条）
> 当前落地：**round97 — 选项 A（合规更正）**：保留 **v2**（钉 commit
> `460ade8bd46be58626af4e6242295742b27c86b9`），默认凭据改为
> **Moonshot 开放平台按量付费 key**，**移除 UA shim**
> 本文件取代 round96 的「Kimi Code 会员额度」决策

---

## 0. round97 为什么改回来

round96 把 CI 审查切到 Kimi Code 会员 key，并加了一层把请求
`User-Agent` 伪造成 `the forged official-client UA` 的 shim。官方《Kimi Code 社区倡议》
（2026-12-03 可核实）同时规定了两条：

1. **不伪造或篡改客户端身份信息** —— 「伪造 User-Agent 或使用高风险的
   Agent 不利于平台维护整体服务的稳定性」；不符合规范的使用会先评估，
   再按情节作**暂停访问**处理（收到 `Access terminated`）。
2. **不进行非个人交互式使用** —— 「Kimi Code 订阅仅限个人交互式使用
   场景……通过脚本批量执行、数据标注等非交互式方式使用，超出了正常
   使用范畴」。GitHub Actions 的自动 PR 审查正是脚本批量执行。

所以「删掉 shim」只能解决第 1 条，**会员 key 跑 CI 本身仍可能越界**。
本轮改为开放平台按量付费 key：官方《Kimi 开放平台服务协议》（2026-08-31
生效）许可「以调用接口的形式使用本服务」，并限定「仅供您内部使用或向
最终用户提供服务」；《Kimi Code 社区倡议》也把企业集成与其他开放平台
需求指向开放平台。服务地址 `https://api.moonshot.cn/v1`、认证
`Authorization: Bearer $MOONSHOT_API_KEY` 都是公开契约。官方**没有**
「CI 自动化允许」的逐字条款，本接入的合规依据是上述正向许可，而不是
一条专门为 CI 写的条文。

**保留 v2 升级**：v2 新增的 `base_url` / `model` inputs 才是「让本仓库
具备接 Kimi Code API 能力」的技术基础；v1.0.0 没有这两个 input。换凭据
不等于回退版本。若将来要以**个人交互式**方式用会员额度，改
`base_url` + `model` + Secret 即可，不必改 workflow 结构。

---

## 1. 两种模式与凭据对照

| | A. GitHub Action（当前落地） | B. 自托管 GitHub App |
|---|---|---|
| 端点 | `https://api.moonshot.cn/v1` | 固定 `https://api.moonshot.cn/v1` |
| 凭据 | **Moonshot 开放平台 key** | **Moonshot 开放平台 key** |
| 额度 | 按量付费，独立余额 | 按量付费，独立余额 |
| fork PR | 拿不到 secret，已跳过 | 可以审 |
| 触发 | PR opened/synchronize/reopened/ready_for_review（base = main / upload） | PR 事件 + `@kimi review` |

**两种模式现在用同一种 key**，不再有「会员 key 不能填进 App 模式」的坑。
`uses` 钉的是 **commit hash**，不是移动分支。

### 1.1 创建 Secret 与模型 ID

`platform.moonshot.cn → API Key 管理` 创建 key，在
`Settings → Secrets and variables → Actions` 新建：

| Secret | 值 |
|---|---|
| `MOONSHOT_API_KEY` | 开放平台 key（`sk-…`） |

可选：在仓库 Labels 中创建 `no-ai-review` 标签，作为 PR 级退出开关之一；PR 作者也可在描述中单独一行加入 `<!-- no-ai-review -->` 自行退出（见 §5 第 8 条）。

round96 的 `KIMICODE_API_KEY` 已不再被 workflow 消费，可保留或删除。

模型 ID **上线前实测**：

```bash
curl -s https://api.moonshot.cn/v1/models \
  -H "Authorization: Bearer $MOONSHOT_API_KEY" | jq -r '.data[].id'
```

workflow 用 `${{ vars.MOONSHOT_MODEL_ID || 'kimi-k3.1-pro' }}`：
默认值为**官方在架模型**（round-98 D1=a，round-99 C4 同步文档），显式写入
以绕开上游 v2 自带的过时默认值；如实测列表不同，在仓库变量里设
`MOONSHOT_MODEL_ID` 即可，无需改 workflow。裸 `kimi-k2-0905` 从未出现在
官方模型列表，不要把它填回来。
⚠️ 不要把会员档位 ID（`k3` / `kimi-for-coding` / …）填到这里。

---

## 2. 模式 A：GitHub Action（本轮交付）

### 2.1 字段（v2 实际消费）

| Input | 值 | 说明 |
|---|---|---|
| `kimi_api_key` | `${{ secrets.MOONSHOT_API_KEY }}` | 必填，开放平台 key |
| `github_token` | `${{ github.token }}` | 写 PR 评论 / check run |
| `base_url` | `https://api.moonshot.cn/v1` | v2 新增，v1.0.0 不支持 |
| `model` | `${{ vars.MOONSHOT_MODEL_ID \|\| '…' }}` | 显式写，绕开上游默认值 |
| `language` | `zh-CN` | |
| `fail_on` | `never` | 只管审查结论，不管 API 故障 |
| `reasoning_effort` | `${{ vars.KIMI_REVIEW_REASONING_EFFORT \|\| 'high' }}` | `low` / `high` / `max`；默认 `high`；非法值回退 `high` 并输出 Actions warning |
| `max_completion_tokens` | `${{ vars.KIMI_REVIEW_MAX_COMPLETION_TOKENS \|\| '131072' }}` | 包含 reasoning；须为 65536–1048576 整数，非法值回退 `131072` |
| `config_path` | `.kimi-review.yml` | ⚠️ v2 loader 硬编码该文件名，此 input 当前**静默忽略** |

**不再存在** `the removed User-Agent shim step` step 与
`NODE_OPTIONS: --require …/the removed preload script`：客户端身份保持上游原样。

### 2.2 `.kimi-review.yml` 的 schema（v2 已核实）

```yaml
language: zh-CN
review:
  aspects: {bugs, security, performance, style, bestPractices, ...}
  minSeverity: warning
  maxAnnotations: 30
  failOn: never
  auto:            # 仅 App 模式读取
    enabled: true
    onReviewRequest: true
    onOpen: true
    onPush: true
files:
  include: ['**/*']          # v2 支持；本仓库仍只用 exclude
  exclude: [...]
  maxFileSize: 100000
rules:
  - {name, description, filePattern, severity}
```

`files` / `rules` 是**顶层**。`config.model` 只影响 App 模式；Action 模式
的 model 来自 input，所以配置文件里刻意不写 model 是安全的。

### 2.3 按需触发（round97 更正 A02/A03）

上游 `src/github/webhooks.ts` 有**三个**独立触发分支：

| 事件 | 守卫 |
|---|---|
| `pull_request.opened` / `synchronize` | `config.review.auto.enabled` + `onOpen` / `onPush` |
| `pull_request.review_requested` | **只**检查 `config.review.auto.onReviewRequest`，**不检查 `enabled`** |
| `issue_comment.created` | `@kimi review` / `@kimi help` |

所以「评论才审」必须在**目标仓库默认分支**的 `.kimi-review.yml` 里
同时设 `review.auto.enabled: false` **和**
`review.auto.onReviewRequest: false`。只设前者仍会被 review_requested 触发。

`src/config/loader.ts` 用 `repos.getContent({path: '.kimi-review.yml'})`
**不指定 ref** → 读默认分支；放在功能分支上的副本不生效，需先合并。
该设置只被 App/webhooks 路径读取，对 Action 模式无害（Action 由 workflow
的 `on:` 决定），但 Action 模式本身仍会自动跑，这是两条不同的路径。

### 2.4 落地顺序

**① 先直推**（`.github/`、`verifier/v11|v13/` 被上传通道结构性跳过）：

```
.github/workflows/kimi-review.yml
.github/README.md
.github/assets/README.license
.github/assets/screenshot.jpg
verifier/v11/{source-gate.py,source_archive.py}
verifier/v13/{source-gate.py,source_archive.py,source-checks.py}
verifier/v1/eval-stale-harness.js     (若本轮有改)
```

**② 删掉根目录旧 `upload.zip`**，换成本轮 `upload.zip`（业务文件 + 台账 + docs）。

**③ 触发全链**。只做一步会重现 `source bundle hash mismatch` 或
`HALF-UPGRADED delivery`。

最省事的替代：直接解压 `Regalia-v1.2.4-round97-patch.zip` 到仓库根覆盖，
但触发 CI 时仍要遵守 ①→②。

### 2.5 与 FUNC-01 的关系（round97 闭环）

round96 把 6 个编译/扫描 workflow 的 `pull_request.branches` 加上 `upload`，
却刻意排除 `kimi-review.yml`，理由是**会员共享月度配额**会被扩大触发面
耗尽。选项 A 改成按量付费后该理由消失，因此本轮把 `upload` 也加进来：

```yaml
on:
  pull_request:
    branches: [main, upload]
```

verifier gate（`unzip-folder-optimized.yml`）本来就对所有 PR 无分支限制
运行，所以这不是唯一保障；但 FUNC-01 的「部分完成」现已闭环。
**未实际创建测试 PR**，因此不声称这些 check-run 已经跑过或绿过。

### 2.6 验证

1. PR 打开/更新（base = main 或 upload）→ Actions 出现 `Kimi Code Review`
2. 日志**没有** `the removed User-Agent shim step`，也没有 `NODE_OPTIONS`
3. Files changed 有 inline annotations，Conversation 有总结评论
4. `verifier_gate` 仍绿（27/38 计数未变）
5. 日志确认 `.kimi-review.yml` 被解析（YAML 解析失败会静默回退默认规则）
6. check 是 success/neutral；**不要**把它加进 branch protection 的 required checks
7. PR 描述含 `<!-- no-ai-review -->` 或带 `no-ai-review` 标签 → `review` 作业在触发时跳过，不发送任何内容（事后追加不追溯，不中止已开始的审查）
8. 审查完成后，review body、check-run 输出与 job summary 末出现「AI 生成内容声明」；若未出现，检查 `Label AI-generated review output` 步骤日志
9. 未配置 `MOONSHOT_API_KEY` → 日志出现 `Kimi Code Review skipped` warning，`Run Kimi Code Review` 被跳过，不产生伪成功审查
10. PR 改动命中 `.env*` / `*.pem` / `*.key` / `*.keystore` / `*.jks` / `*.p12` / `*.pfx` / `id_rsa*` → `Guard — skip review...` 将 `safe=false`，整单跳过并在 job summary 列出命中路径，不向 Moonshot 发送

---

## 3. 模式 B：自托管 GitHub App

### 3.1 权限与 webhook

按 `docs/kimi-code-reviewer-app-manifest.json`（把 `REPLACE-WITH-YOUR-HOST`
换成真实 HTTPS 域名）：Contents **read**（绝不 write）、Pull requests
read & write、Checks read & write、Issues read、Metadata read。
订阅 `pull_request`、`issue_comment`、`check_run`。
**webhook 路径必须是 `/api/webhook`**（v2 `src/index.ts:16` 已核实）。

### 3.2 私钥与 .env

`GITHUB_PRIVATE_KEY` 要 **PEM 内容**，不是文件路径。`.env` / `.pem` /
`.secrets/` **绝不入库**。

### 3.3 部署（round97 A04：显式加载 .env）

```bash
git clone https://github.com/howardpen9/kimi-code-reviewer.git
cd kimi-code-reviewer && git checkout v2 && npm install
cp /path/to/docs/kimi-code-reviewer-app.env.example .env
# 填 KIMI_API_KEY（开放平台 key）/ GITHUB_APP_ID /
#   GITHUB_PRIVATE_KEY / GITHUB_WEBHOOK_SECRET
set -a; . ./.env; set +a       # 必须！v2 无 dotenv，tsx 不会自动读 .env
npm run dev                    # 生产：npm run build 后常驻 + HTTPS 反代
```

| 评论 | 效果 |
|---|---|
| `@kimi review` | 完整审查 |
| `@kimi help` | 列出命令 |

按需触发配置见 §2.3。

---

## 4. 额度耗尽会怎样

**前提已变**：本轮走 **Moonshot 开放平台按量付费**，不是会员共享池。

- 余额不足 / 配额耗尽 → 充值或等额度刷新即恢复；与会员订阅无关。
- 三类 429 解法不同：配额耗尽型（`exceeded_current_quota_error`）重试
  无意义；速率型（`rate_limit_reached_error`）降并发/等待；
  `engine_overloaded_error` 按 `Retry-After` 退避。先看 `error.type`。
- `401` → key 无效、混用了别的端点，或 Secret 名写错。
- `403 only available for Coding Agents` → 说明又有人把 `base_url` 指回了
  Kimi Code 端点；改回 `https://api.moonshot.cn/v1` 并使用开放平台 key。

对 CI 的影响：review step 失败，但 `continue-on-error: true` 让它变成
**警告，不阻断合并**；`verifier_gate` / SonarCloud / semgrep 照常跑。
前提是你没把 `Kimi Code Review` 加进 required checks。

---

## 5. 风险与合规

1. **代码会发到第三方**：256K 上下文读取 PR 全文件并调用云端 API。
   **round-99 (C3)**：`.kimi-review.yml` 的 `files.exclude` 只收窄逐文件
   审查范围；上游 v2 仍把未过滤的 `fileContents` Map 与原始 diff 放进
   prompt，被排除路径的正文/差异**仍会发出**。披露文件（PRIVACY.md、README、
   本文件、PR 模板、CONTRIBUTING 与 `.kimi-review.yml`）均按此口径，不把
   exclude 当数据边界。workflow 另有 fail-closed 文件名守卫：PR 改动命中
   `.env*` / `*.pem` / `*.key` / `*.keystore` / `*.jks` / `*.p12` / `*.pfx` /
   `id_rsa*` 时整单跳过，不发送；其余被 exclude 的路径仍会发送。Regalia 是
   AGPL v3 + 多许可证混合项目，公开仓库代码本已公开；限制主要在 PR 描述、
   新增内容或私有分支中的个人信息/NDA 材料，启用前确认允许源码出境。
2. **客户端身份**：本轮**不**设置、不伪造 User-Agent。若上游或代理层需要
   自定义 UA，应如实标识本集成（例如 `Regalia-kimi-reviewer/1.0`），
   不得冒充任何官方客户端标识。
3. **会员 key 不用于 CI**：官方把订阅限定为个人交互式使用；自动化审查
   请始终使用开放平台 key。
4. **供应链**：已钉 commit hash，但第三方 Action 仍会拿到 `github_token`。
   升级前重新用 `git ls-remote --tags` 核实并审阅 diff。
5. **不叠加硬门禁 / fork PR**：`fail_on: never` + `continue-on-error` 刻意；
   `pull_request` 不暴露 secrets，已用 `if` 跳过，别改 `pull_request_target`。
6. **YAML 解析失败会静默回退默认规则**：改 `.kimi-review.yml` 后看日志。
7. **模型 / tag 随时间变化**：本文件结论基于 2026-12-03 可核实的上游 v2
   源码与官方文档，并于 2026-12-19 复核；升级前重新实测 `/v1/models` 与
   官方条款。
8. **AI 生成内容标识与退出机制（2026-12-19）**：用户协议 §六及《人工智能
   生成合成内容标识办法》要求对生成内容标识。工作流在生成的 PR review
   body、check-run 输出与 job summary 追加显式「AI 生成内容声明」；PR 作者可通过
   `no-ai-review` 标签或描述中的 `<!-- no-ai-review -->` 标记退出，工作流
   在触发时于 checkout 前即跳过（事后追加不追溯）。不要删除或绕过标识步骤。
9. **客户端超时、推理档位与 fork（2026-12-31 更新）**：上游 `460ade8b` 的
   `KimiClient` 把 `fetch` 超时写死为 300 s（`config.timeout ?? 300_000`，已编进
   `action/dist/index.js`）；PR #84 的审查请求用了 47,996 输入 tokens，在 300 s
   整被该超时 abort。现钉 fork
   `YDW99/kimi-code-reviewer@792a8cf48624053b8569d56c960286f729e7f9bc`：
   新增 `action/dist/entry.js` 包装入口，对 `/chat/completions` 请求丢弃上游
   300 s signal，改用 `node:https` 绕过 undici 300 s headersTimeout，并把
   `max_tokens=16384` 改为可配置的 `max_completion_tokens`（默认 131072）与
   `reasoning_effort`（默认 `high`）。两个 action 输入经 fork 校验：effort 只接受
   `low` / `high` / `max`；completion 预算只接受 65536–1048576 的整数；非法值
   警告并回退默认值，不把坏参数发给 API。workflow 用
   `vars.KIMI_REVIEW_REASONING_EFFORT` / `vars.KIMI_REVIEW_MAX_COMPLETION_TOKENS`
   覆盖而不改 pin。K3.1 Pro 始终思考，PR #103 曾在 16,384 tokens 截断并报
   `Failed to parse Kimi response as JSON`。**注意**：官方非流式请求服务端超时为
   900 s；fork 的 1500 s 只是客户端计时器，`max` 只建议用于关键且较小的 PR；
   跑 `max` 前先用 `high` 观察耗时，若接近 900 s 则先拆分 PR 或改流式实现。
   fork 还处理 Moonshot 的瞬时失败：`408/425/429` 以及 `500/502/503/504/529` 响应与 socket/网络错误
   最多重试 7 次，指数退避 + 抖动并尊重 `Retry-After`（单次等待封顶 120 s），
   所有尝试共享 1500 s 总时限；401/403/400 等鉴权/输入错误不重试。这是为了
   吸收 Tier-0「1 并发请求 / 3 RPM」偶发的 `429 Too Many Requests`，避免
   advisory review 在没有人为介入时静默跳过。
   其余请求与上游 bundle 均未改动；升级上游前先确认其是否已提供可配置超时。

---

## 6. 排错速查

| 现象 | 排查 |
|---|---|
| `401` | key 无效 / Secret 名写错 / 端点与 key 不匹配 |
| `429 Too Many Requests` | fork 已自动退避重试（最多 7 次、120 s 间隔封顶）；仍失败时多为并发/配额持续超限，检查 `Retry-After`、账号限额或其他并行 Kimi 调用 |
| `403 only available for Coding Agents` | `base_url` 又指到了 Kimi Code 端点 |
| `404 model_not_found` | 用 `GET /v1/models` 核对 `MOONSHOT_MODEL_ID` |
| 自定义规则/排除没生效 | `files`/`rules` 必须在顶层；确认 loader 读的是 `.kimi-review.yml` |
| `config_path` 换了路径没生效 | v2 loader 硬编码文件名，此 input 当前被忽略 |
| Webhook 404 | 路径必须是 `/api/webhook` |
| App 认证失败 | `GITHUB_PRIVATE_KEY` 必须是 PEM 内容 |
| 模式 B 仍自动审查 | 同时设 `enabled: false` 与 `onReviewRequest: false`，且合并到默认分支 |
| `npm run dev` 起不来 / 报缺环境变量 | 忘了 `set -a; . ./.env; set +a` |
| check 完全不出现 | base 分支 / draft / fork PR / workflow 是否直推 |
| PR 没有触发 review | 目标分支不在 `[main, upload]`、draft、fork PR，或触发时 PR 带 `no-ai-review` 标签 / 描述含 `<!-- no-ai-review -->`（事后追加不追溯） |
| Job 变绿但没有审查结果 | 看是否出现 `Kimi Code Review skipped` warning（`MOONSHOT_API_KEY` 未配置） |
| review 评论缺少 AI 生成声明 | 查看 `Label AI-generated review output` 步骤；该步骤失败不会让 check 变红 |
| PR 改了 `.env` / 证书 / 密钥文件导致没有 review | 命中 `Guard — skip review...`，查看 job summary 列出的路径；需要时走人工审查 |
| `verifier_gate` OUT_OF_SCOPE | 直推包里的规则程序没落地 |

---

## 7. 回滚

把 `.github/workflows/kimi-review.yml` 换回 round95 版本（v1.0.0 +
`MOONSHOT_API_KEY`）即可；**不要**恢复 round96 的 UA shim 或会员 key。
`PATCH-NOTES.md` / `worklog.md` 条目是 append-only 历史，保留不影响门禁。
**禁止** `git reset --hard` / `git clean -fdx` / `git restore .`。

## 8. round98 合规依据（官方一手原文，核实于 2026-12-03；2026-12-19 复核）

以下为**官方明文**；引用时不要把「工程建议」写成「条款」。

| 主题 | 官方原文（节选） | 来源 |
|---|---|---|
| 禁伪造客户端身份 | 「不伪造或篡改客户端身份信息……伪造 User-Agent 或使用高风险的 Agent 不利于平台维护整体服务的稳定性。」违规「先评估情况，再根据情节进行**暂停访问**等处理。你会收到 `Access terminated` 报错」 | 《Kimi Code 社区倡议》 https://www.kimi.com/code/docs/kimi-code/community-guidelines.html |
| 订阅限个人交互式 | 「Kimi Code 订阅仅限个人交互式使用场景。通过脚本批量执行、数据标注等非交互式方式使用，超出了正常使用范畴。」 | 同上 |
| 开放平台正面授权 | 「本服务主要适用于您作为开发者使用我们提供的应用程序编程接口（API）或其他开发者工具，**开发面向组织内部或终端用户的产品及服务**的使用场景。」 | 《Kimi 开放平台服务协议》更新 2026-08-24 / 生效 2026-08-31 https://platform.moonshot.cn/docs/agreement |
| Key 保密 | 「不要在客户端代码、公开仓库或日志中暴露」；「不得……将账号擅自转让、出借、出租或提供给他人使用」 | 开放平台《API 概述》 https://platform.moonshot.cn/docs/api/ 、服务协议 |
| 内容用于优化 | 「您授予我们一项免费的使用权，以在法律允许的范围内将您输入输出之内容及反馈用于模型服务优化。」（中文帮助中心另称「不会被用于训练」，**两处口径冲突，保守取协议层**） | 服务协议； https://www.kimi.com/help/kimi-api/api-data-security |
| 数据境内 | 「我们将您的个人信息存储于中华人民共和国境内。除非取得您的单独同意……不会向境外提供」 | 开放平台隐私政策 5.1 http://platform.moonshot.cn/docs/agreement/userprivacy |
| 两类 API 不通用 | 「Kimi Code API 与本平台提供的 API 服务相互独立，不通用」 | https://platform.kimi.com/docs/guide/product-plans |
| 模型在架 | `kimi-k3.1-pro` / `kimi-k3` 在架；`kimi-k2.5`、`kimi-k2-0905-preview` 已下线；`kimi-k2.6` / `kimi-k2.7-code` 预计 2026-12 月底全面下线 | https://platform.moonshot.cn/docs/pricing/chat-v1 |
| 速率 | Tier0：并发 1 / RPM 3 / TPD 150 万；Tier1（累计充值 ¥50）：并发 15 / RPM 100；超额返回 429 并带 `X-RateLimit-*` | https://platform.moonshot.cn/docs/pricing/limits |
| AI 生成内容标识 | 「我们默认对所有生成内容添加显式与隐式标识」「您承诺并同意，不得违反法律法规规定和本协议，以任何方式移除、遮挡、篡改、隐藏或试图规避本服务默认添加的任何显式或隐式标识」 | 《Kimi 用户服务协议》§六（生效 2026-08-31） |
| 输入含个人信息/商业信息 | 「若您的输入中涉及个人信息，请您确保您已经取得相关个人信息主体的知情同意……若您的输入中涉及商业信息（尤其涉及商业秘密），请您确保您有权处理相应的商业信息，同时，请在上传前进行必要的脱敏处理」 | 《Kimi 用户服务协议》§四.2（生效 2026-08-31） |
| 自动化脚本限制 | 「通过编写或使用任何自动化脚本、程序、工具（包括但不限于机器人、爬虫、定时任务等）来模拟人工操作，以实现自动、批量使用我们的产品或服务」；该条位于消费端《用户服务协议》，开放平台接口调用由《开放平台服务协议》正向许可 | 《Kimi 用户服务协议》§四.6(5)；《Kimi 开放平台服务协议》§三.1 |

**round-99 (CodeRabbit C2) — concurrency 口径**：`kimi-review.yml` 的
`concurrency.group` 按 PR 分组，只保证**同一个 PR** 的多次 `synchronize`
串行（`cancel-in-progress` 仍保留）。PR 68 与 PR 69 同时更新属于不同组，
**可以并发**调用同一个 API key。GitHub 不提供账户级并发组，所以本配置
**不实现**上表 Tier0「并发 1」的账户级保证；跨 PR 并发请升级 Tier1 或
确保账户额度充足。不要把该注释读成全局速率控制。
| 价格 | `kimi-k3.1-pro` 输入 ¥13/MTok、输出 ¥68/MTok、缓存命中 ¥1.30/MTok | https://platform.moonshot.cn/docs/pricing/chat-k3 |

**未能核实**：`GET /v1/models` 无独立官方文档页；裸 `kimi-k2-0905` 从未出现在官方模型列表；官方无「CI 自动化允许」的逐字条款（只有上面的正面授权；2026-12-19 复核仍无）。上线前必须实调 `curl -s https://api.moonshot.cn/v1/models -H "Authorization: Bearer $MOONSHOT_API_KEY"` 确认所选 ID 可用。

### 8.1 合规判定（分层）

- Kimi Code 订阅禁令：已合规（不用会员 key、不伪造 UA、不非交互式消耗订阅）。
- 开放平台协议：未见违规（用途落在「面向组织内部的产品及服务」正面授权内；key 走 Secret；无共享/转售）。
- 仓库治理：round98 补齐模型 ID、最小权限、concurrency、内容过滤、第三方处理披露与静态防回归断言。
- 2026-12-19 加固：AI 生成内容显式标识、PR 级退出（`no-ai-review` 标签 / 描述标记）、凭证类文件名 fail-closed 守卫、缺 Secret 时的非阻断 warning 预检；未改变权限、触发或凭据。

### 8.2 触发范围与覆盖矩阵（K-10）

`on.pull_request.branches` 过滤 **base** 分支；按 head 过滤只能在 job 级用 `github.head_ref`。

| 情形 | base | head | 覆盖 | 备注 |
|---|---|---|---|---|
| PR #68 | main | upload | ✔ 靠 `main` 命中 | 实测 `main` 分支**缺** `kimi-review.yml`（404），`upload` 有 |
| 合入 upload 的 PR | upload | 任意 | ✔ 靠 `upload` 命中 | round97 FUNC-01 |
| head=upload、base 为其他分支 | 其他 | upload | ✘ | D7=a 保持 `[main, upload]`，不扩 |
| fork PR | main/upload | fork | 触发但跳过 | `fork-notice` 显式说明；**禁止**改 `pull_request_target` |
| draft PR | main/upload | 任意 | 跳过 | `ready_for_review` 已含 |
| opt-out PR | main/upload | 任意 | 跳过 | 触发时带 `no-ai-review` 标签，或描述含 `<!-- no-ai-review -->`（2026-12-19；事后追加不追溯） |
| 凭证路径 PR | main/upload | 任意 | 跳过 | 命中 `.env*` / `*.pem` / `*.key` / `*.keystore` / `*.jks` / `*.p12` / `*.pfx` / `id_rsa*`（2026-12-19 fail-closed 守卫） |
| PR `dirty` 有合并冲突 | — | — | 条件性 | `pull_request` 依赖 merge ref；冲突可能抑制 check run，需解冲突后复验 |

**上线排查顺序**：① 确认 `main` 与 `upload` 两端 workflow 同 SHA → ② 看 check runs 是否出现 `Kimi Code Review` → ③ 再看 fork/draft → ④ 再看 PR 冲突状态。

### 8.3 运维与成本

- 充值至 Tier1 并配余额告警；**Tier0 的账户级并发 1 无法**靠 `concurrency` 保证（`concurrency.group` 只保证**同一个 PR** 串行，跨 PR 可以并发，见 §8 的 round-99 C2 更正）——跨 PR 并发请升级 Tier1，或使用账户级队列 / 确保额度充足；仍建议保留告警。
- key 每 90 天轮换、人员变动即轮换；泄漏先在控制台删除 key 再清日志。
- 不要用 `ACTIONS_STEP_DEBUG` 跑 PR 触发的 workflow；调试日志会放大含源码的 prompt 落盘面。
- 设月预算上限；稳定系统提示前缀可命中上下文缓存（约 1/10 输入价）。
- App 模式（`src/index.ts`）**只**读 `KIMI_API_KEY` / `KIMI_MODEL` 且不传 `baseUrl`，因此只支持开放平台 endpoint；v2 不支持会员 key。

### 8.4 防回归静态断言

`kimi-review.yml` 不得出现 UA 伪造字面量、`NODE_OPTIONS`、`api.kimi.com`、`pull_request_target`；必须保留 `fail_on: never`、`continue-on-error: true`、顶层 `contents: read`、job 内 `pull-requests: write` + `checks: write`、`branches: [main, upload]`。

2026-12-19 追加：必须保留 `Label AI-generated review output` 步骤（显式「AI 生成内容声明」）、`no-ai-review` 标签/`<!-- no-ai-review -->` 描述标记的跳过条件、`Guard — skip review if PR touches credential-bearing files` 的 fail-closed 守卫，以及 `MOONSHOT_API_KEY` 缺失时的 `Kimi Code Review skipped` warning 预检（不阻断合并）。

2026-12-31 追加（配置要求，当前未纳入自动静态断言，由人工审查核对，不作为门禁）：`reasoning_effort` 与 `max_completion_tokens` 应保留在 `with:` 中并分别默认 `high` 与 `131072`，允许由 `KIMI_REVIEW_REASONING_EFFORT` / `KIMI_REVIEW_MAX_COMPLETION_TOKENS` 仓库变量覆盖；fork pin 应为完整 40 位 SHA，不得退回 `410fe32` 的 `low` / `65536` 配置。