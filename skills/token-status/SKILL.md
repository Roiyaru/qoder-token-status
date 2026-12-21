---
name: token-status
description: 显示当前 Qoder 会话的 token 状态栏：轮数与步数、输出速度 tok/s、累计 token、缓存命中率、上下文占用与上下文压缩次数。当用户提到 token 状态、状态栏、当前会话用了多少 token、生成速度、缓存命中、上下文占用、上下文压缩等需求时使用。数据来自本机只读统计，不联网。 / Show the current Qoder session's token status: turns/steps, output speed (tok/s), total tokens, cache hit rate, context usage and context compactions. Use when the user asks about token status, token usage, generation speed, cache hits, context usage or context compactions. Local read-only stats, no network.
---

# Token 状态栏

在 Qoder CN 客户端里实时查看当前会话的 token 状态，样式为一条紧凑的状态栏：
`⟂ 2 轮 265 步 · 56 tok/s   ▤ 46.3M tok · 缓存命中 99%   ◔ 25%`

## 首选路径：客户端内状态栏（应用型插件）

若当前会话可用 MCP 工具 `open_token_status`（服务器 `token-status`），直接调用它。
Qoder 会在对话中渲染状态栏卡片，并每分钟自动读取当前会话的最新数据。
用户说“刷新 token 状态”时再次调用 `open_token_status` 即可。

用户只想看数字时，读取工具返回的 `structuredContent` 并简要汇报：
`turns`（轮）、`steps`（步）、`tokPerSec`、`totalTokens`、`cacheHit`、`contextPercent`。

## 数据口径（汇报时须遵守）

- **轮**：会话中真实用户提问次数（不含工具结果与系统注入消息）。
- **步**：模型请求次数（按响应链统计）。
- **tok/s**：输出 token 本地估算 ÷ 各步响应耗时之和。
- **累计 token**：已完成轮次取 Qoder 应用数据库的 `turn_total_tokens`（真实值）；进行中轮次为本地估算，并按真实上下文比例校准。
- **缓存命中率**：本地估算（上一轮上下文作为可命中缓存 ÷ 累计输入）；转录带真实 usage 时用 `cache_read_input_tokens`。
- **上下文占用 %**：优先取应用数据库的实时快照 `percentage`，缺失时用 本地上下文估算 ÷ 上下文窗口。

汇报估算类数据时带一句“本地估算”。

## 入口

- **主界面底部中间（Windows）**：插件 MCP 服务器启动时会在本机 `127.0.0.1:47821` 提供只读 `/stats` 端点，并拉起一个透明、鼠标穿透的 WPF 叠加条，作为 Qoder 主窗口的附属窗口停靠在其底部居中位置，每 5 秒自动刷新（静止会话直接复用上次活动数据）；仅在显示具体会话时出现（初始主界面无对话及设置等非会话页面隐藏）；不修改 Qoder 安装文件。
- 侧栏 **更多** → **Token 状态栏**：独立视图列出本地已打开项目的会话数据（按分钟刷新，静止会话展示上次活跃快照）
- 会话右侧应用菜单 → **会话 Token**：在对话旁打开状态栏
- 命令 `/token-status`：在对话中显示内联卡片

## 隐私与卸载

全程只读本机 `~/.qoder-cn` 会话转录与 Qoder 应用数据库，不联网、不上传、不写任何文件；无云端依赖，唯一通信是 `127.0.0.1` 回环（叠加窗 ↔ 本地服务）。
卸载 = 移除本插件，无残留。
