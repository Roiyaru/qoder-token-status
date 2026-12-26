---
name: token-status
description: 显示当前 Qoder 会话的 token 状态栏：轮数与步数、输出速度 tok/s、首字延迟（TTFT）、累计 token、缓存命中率、上下文占用与上下文压缩次数。当用户提到 token 状态、状态栏、当前会话用了多少 token、生成速度、首字延迟、缓存命中、上下文占用、上下文压缩等需求时使用。数据来自本机只读统计，不联网。 / Show the current Qoder session's token status: turns/steps, output speed (tok/s), time to first token (TTFT), total tokens, cache hit rate, context usage and context compactions. Use when the user asks about token status, token usage, generation speed, time to first token, cache hits, context usage or context compactions. Local read-only stats, no network.
---

# Token 状态栏

在 Qoder CN 客户端里实时查看当前会话的 token 状态，样式为一条紧凑的状态栏：
`⟂ 2 轮 265 步 · 56 tok/s · 首字 2.6s   ▤ 46.3M tok · 缓存命中 99%   ◔ 25%`

## 首选路径：客户端内状态栏（应用型插件）

若当前会话可用 MCP 工具 `open_token_status`（服务器 `token-status`），直接调用它。
Qoder 会在对话中渲染状态栏卡片，并每分钟自动读取当前会话的最新数据。
用户说“刷新 token 状态”时再次调用 `open_token_status` 即可。

用户只想看数字时，读取工具返回的 `structuredContent` 并简要汇报：
`turns`（轮）、`steps`（步）、`tokPerSec`、`ttftMs`（首字延迟，最近一轮）、`ttftAvgMs`、`ttftSamples`、`totalTokens`、`cacheHit`、`contextPercent`。

## 数据口径（汇报时须遵守）

- **轮**：会话中真实用户提问次数（不含工具结果与系统注入消息）。
- **步**：模型请求次数（按响应链统计）。
- **tok/s**：输出 token 本地估算 ÷ 各步响应耗时之和。
- **首字延迟（TTFT）**：最近一轮从用户提问到首个模型输出的耗时（本地估算），来源为该轮转录提问时间戳到首个 assistant 条目时间戳；无记录显示 `—`，气泡显示最近一轮与平均（样本轮数）。
- **累计 token**：已完成轮次取 Qoder 应用数据库的 `turn_total_tokens`（真实值）；进行中轮次为本地估算，并按真实上下文比例校准。
- **缓存命中率**：本地估算（上一轮上下文作为可命中缓存 ÷ 累计输入）；转录带真实 usage 时用 `cache_read_input_tokens`。
- **上下文占用 %**：优先取应用数据库的实时快照 `percentage`，缺失时用 本地上下文估算 ÷ 上下文窗口。

汇报估算类数据时带一句“本地估算”。

## 入口

- **主界面底部中间（Windows / macOS / Linux）**：插件 MCP 服务器启动时会在本机 `127.0.0.1:47821` 提供只读 `/stats` 端点，并通过 `server/adapters.mjs` 探测最新稳定版运行时后拉起透明、鼠标穿透、不抢焦点的叠加条，停靠在 Qoder 主窗口底部居中。会话底部实时显示条按 **3 秒**刷新（仅 Qoder 前台可见时请求数据，隐藏/切走时暂停并取消定时器）；任务静默 **30 秒**无数据变化后停止实时刷新、保留上次快照并改为 **15 秒**探活，有新数据立即恢复 3 秒；切换到其他任务/会话或回到前台时立即拉取一次对应任务组快照（已静默会话只更新这一份数据）。不修改 Qoder 安装文件。
  - Windows：仅 PowerShell 7 / WPF（不再支持 Windows PowerShell 5.1）；已实机验证。未安装 PowerShell 7 时自动跳过叠加条。
  - macOS 12+：内置 `osascript`（JXA/Cocoa）；**理论适配，无实机验证**。自适应 UI：按系统字体 / `QODER_TOKEN_STATUS_FONT_SCALE` 缩放字号、条高、图标、圆环、间距与气泡，按窗口宽度等比缩小/恢复，页脚基线可调（默认 32.5pt）。
  - Linux（X11）：系统 Python ≥ 3.10 + GTK ≥ 3.24（PyGObject）/PangoCairo/X11；**理论适配，无实机验证**；Wayland 自动跳过叠加条。自适应 UI：按桌面 GTK 字体 / `QODER_TOKEN_STATUS_FONT_SCALE` 缩放，窗口宽度自适应，并用 X11 `XGetImage` 像素探测自动校准页脚基线偏移与整体缩放（连续两次一致才应用，可用 `QODER_TOKEN_STATUS_BOTTOM_OFFSET` 固定或 `QODER_TOKEN_STATUS_LINUX_CALIBRATION=0` 关闭）。
  - 三端适配器仅面向最新稳定版依赖，并预留 `registerOverlayAdapter()` 未来版本自动适配接口；刷新策略以 `server/refresh-policy.mjs` 为可执行规范。
- 侧栏 **更多** → **Token 状态栏**：独立视图列出本地已打开项目的会话数据（合计/列表**按分钟刷新**；列表未变化只更新时间戳不重建 DOM；静止会话展示上次活跃快照）
- 会话右侧应用菜单 → **会话 Token**：在对话旁打开状态栏
- 命令 `/token-status`：在对话中显示内联卡片

## 隐私与卸载

全程只读本机 `~/.qoder-cn` 会话转录与 Qoder 应用数据库，不联网、不上传、不修改任何 Qoder 文件；无云端依赖，唯一通信是 `127.0.0.1` 回环（叠加窗 ↔ 本地服务）。临时目录仅写入诊断日志（自动截断）。
卸载 = 移除本插件，无残留。
