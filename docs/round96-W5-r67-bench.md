# W5 回归：`r67-bench.js` 全量串行计时（原始记录）

> round96 / W5 · **只测量，不优化；不引用任何历史提速数字**
> 顺序：W1/W2/W3 全部落地后串行跑，符合规划书 §6 W5 的「先 ROB-02 异步化
> 改善交互响应，再谈 profiler」。ROB-02 改的是 UI 线程 SAF 写入，不参与本
> 基准的 PGN 解析器路径，因此**不把本表包装成吞吐量提升**。

## 环境

```
日期        2026-12-02 17:58 CST (Asia/Shanghai, UTC+8)
系统        Linux 6.6.69-cube.guest.3.3.1.2-gb0027f4cd117 x86_64
Node        v24.21.0
命令        node verifier/runs/r67-bench.js   （工作目录 = 仓库根）
模式        串行；每个 case 由父进程 spawn 独立 child，硬超时 BOUND_MS*3
阈值        BOUND_MS = 1000ms（round67-audit.md §T8：历史最坏 ~294ms，留 >3x 余量）
```

## 前置门禁

```
ok: twin _pgnFirstGameSplit bodies byte-identical (1284 chars)
ok: monotonic-cache scanner block extracted verbatim from stats.html
```

**这一条是 W1-1 + VER-02 原子修复的直接验收**：修之前 twin 前置门禁因
「字节不等 + 旧错误条件断言」退出，性能根本没被测量（PERF-01 被剔除为伪任务
的原因）。修完后门禁放行，才有了下面 12 个 case 的真实计时。

## 原始计时（未经四舍五入，逐行照抄 stdout）

```
bench split: 100k space-blank pairs, no [: 15.1ms (bound 1000ms)
bench split: 1M newlines: 64.2ms (bound 1000ms)
bench split: 10MB single line: 0.4ms (bound 1000ms)
bench split: 50k real games: 29.4ms (bound 1000ms)
bench scan: [Event x x200000 (no ]): 37.0ms (bound 1000ms)
bench scan: [Event x\n x200000 + ]: 42.0ms (bound 1000ms)
bench scan: [A x200000 + \n + 1M spaces + ]: 20.7ms (bound 1000ms)
bench scan: quote-heavy x200000: 27.3ms (bound 1000ms)
bench scan: [FEN + 10MB spaces (no ]): 158.2ms (bound 1000ms)
bench scan: 10MB single-line mixed tags: 128.8ms (bound 1000ms)
```

> 注：harness 头部另有两个非计时 `ok:` 行（twin / scanner 提取），
> 上面 10 行是带 `ms` 的计时 case；`R67-BENCH OK` 为总结行。

```
R67-BENCH OK
exit code = 0
```

最坏 case：`[FEN + 10MB spaces (no ])` **158.2ms**，占阈值 15.8%，
headroom 6.3×；无 case 接近 1000ms 边界，无 case 触发 child 硬超时 / SIGKILL。

## 结论与边界

- 线性化解析器（两个字节相同的 twin）在本环境、本输入规模下**满足 1000ms
  时间上界**，无二次回归迹象。
- 这是**单次、单环境、串行**测量，不是统计分布；不同机器 / Node 版本 /
  负载下数值会变，不做跨轮百分比比较。
- 本次测量**不代表** UI 交互响应、SAF 导出耗时或引擎搜索性能；ROB-02 的
  收益需要真机 ANR / 掉帧 instrumentation 才能量化。
- 规划书 W5 要求「发布原始计时 + 环境 + 阈值」，本文件即为该交付物；
  **不引用 round67/round93 的历史提速数字**。
