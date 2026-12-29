<div align="center">

<img src="docs/icon.png" alt="qoder-token-status icon" width="96" />

# Token 状态栏 · qoder-token-status

**在 Qoder CN 主界面底部中间实时显示当前会话的 Token 状态栏：轮/步、tok/s、首字延迟（TTFT）、累计 token、缓存命中率与上下文占用。**

[简体中文](README.md) · [English](README.en.md)

[![安装插件 · Qoder 官方插件市场](https://img.shields.io/badge/Qoder%20Marketplace-Install%20Plugin-2ea44f?style=for-the-badge)](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.7.1-blue.svg)](dist/qoder-token-status-0.7.1.zip)
[![Platform](https://img.shields.io/badge/Qoder%20CN-Desktop%20%C2%B7%20Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-lightgrey.svg)](#兼容性与已知限制)
[![Local only](https://img.shields.io/badge/network-localhost%20only-success.svg)](#隐私与网络)

<img src="docs/preview-light.png" alt="浅色主题预览" width="640" />
<img src="docs/preview-dark.png" alt="深色主题预览" width="640" />

</div>

---

## 简介

**Qoder Token 状态栏**是一个 Qoder CN 桌面端插件（MCP App），把当前会话的 token 使用情况压缩成一条细状态行：

```text
◔ 2 轮 265 步 · 56 tok/s · 首字 2.6s    ▤ 46.3M tok · 缓存命中 99%    ◑ 25%
```

- **官方插件市场**：[在 Qoder 官方插件市场安装 Token 状态栏](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)（点击即可跳转到市场安装/更新）。
- **主界面底部叠加条（Windows / macOS / Linux）**：不修改 Qoder 安装文件，以独立透明、鼠标穿透的附属窗口停靠在主窗口底部中间，与原生页脚行对齐。Windows 为 PowerShell 7 / WPF 实现（仅支持 PowerShell 7，实机验证）；**macOS 12+（JXA/Cocoa）与 Linux（Python 3.10+ / GTK 3.24+，X11）为理论适配，标注无实机验证**，详见[兼容性与已知限制](#兼容性与已知限制)。三端运行时依赖仅面向最新稳定版，并预留未来版本自动适配接口。
- **对话内卡片 / 侧栏视图**：同一份数据也可以通过 `/token-status`、侧栏“更多”入口或会话右侧应用页打开；侧栏独立视图展示本地已打开项目的会话列表，按分钟刷新，静止会话复用上次活跃数据。
- **全程本地只读**：不联网、不上传、无云端依赖，除 `127.0.0.1` 回环外不发起任何网络通信。

## 功能特性

- **主界面底部状态条（Windows 实机验证；macOS / Linux 理论适配、无实机验证）**
  - **Windows（仅 PowerShell 7 / WPF；不再支持 Windows PowerShell 5.1）**：
    - 透明、鼠标穿透、不抢焦点，不拦截任何点击；作为 Qoder 主窗口的附属窗口随主窗口移动/缩放，随主窗口最小化隐藏，Qoder 退出或插件禁用后自动消失。
    - 仅在正在查看具体会话时显示：初始主界面（无对话）以及设置等非会话页面自动隐藏；进入项目会话或在主界面开始任务后自动出现。
    - 实时数据每 3 秒自动刷新，无需打开任何面板；数据 30 秒无变化后停止 3 秒实时刷新并保留上次快照，仅每 15 秒探活；切换任务/会话或回到前台时立即拉取一次对应任务数据；不在运行的会话直接复用上次数据，不重复解析计算。
    - 声明 Per-Monitor V2 DPI 感知，按系统缩放原生渲染；周期截取主窗口底部条带自动校准垂直位置与整体缩放；横向以页脚行左侧「本地/工作区」与右侧上下文进度条之间的空隙居中（适配侧栏开合、窗口宽度与中英文文字宽度），页脚行中部被整段文字占据的非会话页面（如其他插件的页脚说明）不显示；悬停各分段立即在其上方显示气泡说明。
    - 未安装 PowerShell 7（`pwsh` 稳定版）时自动跳过叠加条并写入日志（仅提示，不阻塞 `/token-status` 与侧栏视图）；预览版（`-preview`/`-rc` 等）不会被选用。
  - **macOS 12+（理论适配，无实机验证）**：
    - 使用 macOS 自带 `osascript -l JavaScript`（JXA + Cocoa ObjC 桥接，macOS 12+ 稳定版内置，无需安装任何第三方依赖），创建透明、鼠标穿透、不抢焦点的非激活 `NSPanel`（悬浮层级、跟随所有桌面/全屏空间），停靠在 Qoder 主窗口底部中间。
    - 通过 `CGWindowListCopyWindowInfo` 读取主窗口位置/可见性，通过 `NSWorkspace` 判断 Qoder 是否在前台；**基础显示不需要辅助功能或屏幕录制权限**（像素页脚校准需要屏幕录制权限，未授权时退回固定基线与窗口居中）。Qoder 在前台且主窗口可见时按 3 秒实时刷新回环 `/stats`（数据 30 秒无变化后停止实时刷新、保留上次快照并改为 15 秒探活）；切到其他应用或最小化时立即隐藏、停止请求并取消刷新定时器。任务/会话标题变化时立即拉取一次对应任务快照。
    - 尝试读取主窗口标题并按标题匹配会话（取决于系统是否授予窗口标题读取权限）；读取不到或匹配不到时回退到最近活跃会话，不依赖标题匹配控制显示。
    - **自适应 UI**：按系统 UI 字体相对 13pt 基线估算缩放系数（可用 `QODER_TOKEN_STATUS_FONT_SCALE` 覆盖，限制 0.78–1.5），字号、条高、图标、圆环、间距与气泡等比缩放；按实测文本宽度自适应条宽，窗口过窄时自动等比缩小（最低 0.78）并在变宽后恢复；Retina 点坐标原生清晰；持有屏幕录制权限时用 `CGWindowListCreateImage`（仅截取 Qoder 窗口自身）按与 Windows 相同的算法校准页脚行垂直位置，并在页脚左右内容簇之间的空隙横向居中（适配侧栏开合、窗口宽度与中英文文字宽度），非会话页面隐藏；未授权或截图不可用时退回固定基线 32.5 pt 与窗口居中（`QODER_TOKEN_STATUS_BOTTOM_OFFSET` 可在 16–64 微调，设置后固定垂直基线）；悬停说明、深浅主题与中英文文案跟随 `/stats` 数据。
  - **Linux（理论适配，无实机验证）**：
    - 仅支持 **X11 会话**。使用系统自带 `python3`（≥ 3.10）+ PyGObject（GTK ≥ 3.24）+ PangoCairo + `libX11`/`libXext`（ctypes），**不执行 pip/npm 安装、不联网**；检测到 Wayland 会话时自动跳过叠加条（Wayland 不支持全局窗口定位与输入穿透），内联卡片与侧栏视图照常可用。
    - 创建透明、无边框、不抢焦点的通知窗口，通过 X11 Shape 扩展设置空输入区实现鼠标穿透；通过 `_NET_CLIENT_LIST`、`WM_CLASS`、`_NET_WM_NAME`、`_NET_ACTIVE_WINDOW` 定位 Qoder 主窗口，在其前台可见时停靠到底部中间。
    - **自适应 UI**：读取桌面 GTK 字体族与字号相对 10pt 基线估算缩放（可用 `QODER_TOKEN_STATUS_FONT_SCALE` 覆盖），字号、条高、图标、圆环、间距与气泡等比缩放；按实测文本宽度自适应条宽，窗口过窄时自动等比缩小（最低 0.78）并在变宽后恢复；**页脚自动校准**（`QODER_TOKEN_STATUS_LINUX_CALIBRATION=0` 可关闭）：在 Qoder 前台可见且未显示气泡时，用 X11 `XGetImage` 截取主窗口底部条带（排除叠加条自身，无需额外权限），按与 Windows 相同的内容带算法检测页脚行位置与字形带高，横向以页脚行左右内容簇之间的空隙居中，页脚行中部被整段文字占据的非会话页面不显示；连续两次测量一致后更新基线偏移与整体缩放（约每 5 秒复检、几何变化立即重检，失败自动回退默认 32.5）；设置 `QODER_TOKEN_STATUS_BOTTOM_OFFSET`（16–64）可固定基线并停用自动校准；悬停说明、深浅主题与中英文文案跟随 `/stats` 数据。
    - 同样仅在 Qoder 为主窗口时按 3 秒实时刷新回环 `/stats`（数据 30 秒无变化后停止实时刷新、保留上次快照并改为 15 秒探活），切走/最小化即隐藏、暂停请求并取消刷新定时器；窗口标题变化时立即拉取一次对应任务快照。
  - **数据刷新频率与性能控制（三端统一，`server/refresh-policy.mjs` 为可执行规范）**：
    - **实时显示条**：会话底部状态条实时数据每 **3 秒**刷新一次（`QODER_TOKEN_STATUS_REFRESH_MS`，默认 `3000`，限制 1000–60000 ms）；窗口/前台状态跟踪每 0.5 秒一次且仅在几何变化时重定位；悬停检测约每 80–100 毫秒读取一次指针坐标，且仅在叠加条可见时执行；快照未变化时不重绘界面。
    - **任务静默停刷**：服务端在 `/stats` 中返回 `activityAtMs`（转录文件 mtime 与会话数据库 `updated_at` 的最大值）。叠加条按快照指纹跟踪变化：连续 **30 秒**无变化（`QODER_TOKEN_STATUS_IDLE_MS`，默认 `30000`，限制 5000–600000 ms）后停止 3 秒实时刷新并继续显示上次快照；之后仅以 **15 秒**低频探活（`QODER_TOKEN_STATUS_IDLE_PROBE_MS`，默认 `15000`，限制 5000–300000 ms），检测到新数据立即恢复 3 秒刷新。
    - **显示对应任务组后一次数据**：切换到另一个任务/会话（窗口标题或 `sessionId` 变化）或回到 Qoder 前台时，立即拉取一次对应会话快照；若该会话已静默则只更新这一份数据并保持空闲，不触发 3 秒连刷。Windows 无标题（初始主界面）时不发 HTTP 请求，非会话页面标题每 15 秒才探测一次。
    - **避免无意义刷新**：叠加条只在 Qoder 为前台应用且主窗口可见时请求数据；切到其他应用、最小化或隐藏时暂停请求并隐藏窗口（macOS / Linux 直接取消刷新定时器；Windows 跳过 HTTP 并在回到前台时立即刷新一次）。
    - **插件界面合计数据**：内联卡片与侧栏项目会话列表每 **60 秒**刷新；页面不可见（`visibilityState !== "visible"`）时跳过轮询；列表快照未变化时只更新时间戳、不重建 DOM，也不重复请求已展开项目的合计数据（项目合计仅在展开或列表变化时刷新）；页面销毁时清理定时器与监听。
    - **服务端缓存与失败退出**：按“转录大小/修改时间 + 会话更新时间 + 上下文快照 + 外观”指纹缓存单会话与列表快照，已静止的会话直接复用上次活跃数据，不重复解析转录或查询数据库；叠加条非强制刷新最短间隔 0.8 秒；连续 3 次读取失败（活跃约 9 秒）或 Qoder 窗口消失超过 15 秒后叠加条自动退出。
- **自适应界面，不锁死某套 UI 尺寸**
  - Windows：声明 Per-Monitor V2 DPI 感知，按系统缩放原生渲染（文字清晰不模糊）；周期性截取主窗口底部条带（避开叠加条自身），检测原生页脚行的位置与内容高度，自动校准叠加条的垂直位置和整体缩放（字体、图标、间距、圆环按比例缩放），适配不同 DPI、界面缩放/字号、主题与布局变化；横向以页脚行左右原生内容簇之间的空隙居中，适配侧栏开合、窗口宽度与中英文文字宽度，页脚行被整段文字占据的非会话页面隐藏；检测不到时回退上次/默认值。
  - macOS / Linux（理论适配）：按系统字体与点/像素坐标原生渲染；字号缩放来自系统/桌面字体或 `QODER_TOKEN_STATUS_FONT_SCALE`，按实测文本宽度自适应条宽、窗口过窄时等比缩小并在变宽后恢复，图标/圆环/间距/气泡同步缩放；Linux 基于 X11 像素探测、macOS 基于 `CGWindowListCreateImage`（需屏幕录制权限）做与 Windows 相同的页脚行校准：纵向基线连续两次一致才应用，横向在页脚左右内容簇之间的空隙居中；均可由环境变量固定垂直基线，macOS 未授权时退回固定基线与窗口居中。
- **即时悬停说明**
  - 鼠标碰到任一分段立即在该分段正上方弹出气泡说明（英文/中文随机，随界面语言切换），不遮挡状态条本身；移出即隐藏。三端叠加条均实现（macOS / Linux 为理论适配）。
- **首字延迟（TTFT）**
  - 状态栏第 1 段追加「首字 X」（英文 `TTFT X`），表示最近一轮从用户提问到首个模型输出的本地估算耗时（<1 秒显示整数 ms，≥1 秒显示一位小数秒，无记录显示 `—`）。
  - 三端叠加条第 1 段悬停气泡采用精简单行文案：有样本时显示「本会话的轮/步/输出速度与首字延迟（本地估算）；最近 X · 平均 Y（N 轮）」，无样本时显示「本会话的轮/步/输出速度与首字延迟（本地估算）；暂无首字记录」（英文对应 `Session turns/steps/speed & TTFT (local estimate); latest X · avg Y (N turns)` / `…; no TTFT samples yet`）；页面内联卡片标题保留详细说明（浏览器原生 `title` 自动换行）。三端叠加条、页面内联卡片与侧栏会话列表同步显示。
- **本地项目会话总览（侧栏独立视图）**
  - 列出本机已打开项目的会话数据：所属项目、会话标题、最近活跃时间（本地系统时区，含日期）、轮数与步数、tok/s、首字延迟（TTFT）、累计 token、缓存命中率与上下文占用；当前会话在列表中高亮标记，按项目分组居中展示。
  - **团队协作会话聚合展示**：同一项目内共享 `discussionTeamContext.discussionTeamId` 的主会话（leader）与成员会话自动聚为一个协作组，置于该团队首次出现的位置；主会话排第一，其余成员与普通会话保持原有相对顺序。协作组左侧以主题强调色（`var(--accent)`）竖向色带贯穿整组卡片及展开明细，主会话顶部显示「多模型协作会话」及团队名与组内会话数（如 `编程开发 · 3 个会话`，英文为 `Multi-model collaboration session` / `编程开发 · 3 sessions`）；单会话团队与缺少团队元数据的旧会话按普通单卡片展示；仅读取展示安全字段（不暴露内部指令、成员 ID 等），字段变化会触发列表与会话缓存刷新。
  - 每个会话行的上下文占用百分比右侧显示当前实际工作模型名称与思考强度（以 Qoder 显示为准）；若任务过程中切换过模型，以最新模型为准并附带「任务过程中曾切换过模型」提示；项目级汇总卡片不显示模型信息。
  - 点击任意项目标题可展开该项目的独立汇总卡片：Token 合计（附总缓存与命中率）、输入 Token（附输入缓存）、输出 Token、请求总次数/总步数、上下文压缩次数，以及平均 / 最大 / 最小 tok/s；每个项目只统计自身的本地会话。
  - 点击任意会话卡片可在其下方展开该会话自己的同类汇总卡片，互不混淆。
  - 界面完整支持中英文：Qoder 界面为英文时自动切换英文 UI（页面、叠加条状态栏与提示），英文文案自动换行不截断、不重叠。
  - **英文文案与窄屏自适应**：完善英文页头说明、免责声明、无障碍标签与明细卡文案（`Total cache X · Hit rate Y%`、`Input cache X · Hit rate Y%`、`Session summary`、`Times the session context was compacted` 等）；`≤520px` 会话头部自动换行（标题与 badge 同行、标题最多两行、`Last active …` 独占下一行），团队协作标题可安全换行、meta 在窄屏自动换到下一行完整显示不截断；`≤380px` 极窄卡片允许指标文本按空格换行，避免横向溢出；页头文本宽度上限 520px，使 960px 下英文免责声明自然两行、中文保持单行。
  - 页面数据每分钟刷新一次，不再按秒轮询；已静止的会话不重新解析转录或查询数据库，直接展示上次活跃时的快照数据。
  - 叠加条（3 秒实时 / 静默 15 秒探活）与内联卡片（1 分钟）的单会话快照同样按“转录大小/修改时间 + 会话更新时间 + 上下文快照 + 外观”指纹缓存，静止会话直接拉取上次活动数据。
- **跟随当前正在查看的会话**
  - Windows：通过 Windows UI Automation 读取主窗口页头的会话标题，按标题匹配应用数据库定位当前显示的会话；切换会话后最多 3 秒同步更新（静默期间约每秒轻量检测标题变化并立即拉取一次）。匹配不到时（初始主界面、设置等非会话页面、新建未命名会话）叠加条隐藏，数据接口回退为最近活跃会话。
  - macOS（理论适配）：通过 `CGWindowListCopyWindowInfo` 尝试读取主窗口标题（无需额外权限；系统未提供标题时跳过标题参数），按标题匹配本地会话，否则回退最近活跃会话；叠加条在 Qoder 为前台且主窗口可见时显示。
  - Linux（理论适配）：通过 X11 `_NET_WM_NAME` 读取窗口标题并按标题匹配，否则回退最近活跃会话；叠加条在 Qoder 主窗口处于激活状态时显示。
- **多种入口**
  - 主界面叠加条（Windows / macOS / Linux；会话视图自动显示）
  - 对话输入 `/token-status` 或让 Agent“打开 token 状态栏”，在对话中渲染内联卡片
  - 侧栏“更多”入口（`Token 状态栏`）：独立视图展示本地项目会话列表与当前会话状态
  - 会话右侧应用菜单（`会话 Token`）：在对话旁打开
- **深色 / 浅色主题**：跟随 Qoder 应用外观切换配色。
- **零第三方依赖**：MCP 服务、页面、叠加条均使用系统自带运行时实现——Node.js 内置模块（含 `node:sqlite`）、Windows PowerShell 7（WPF，仅支持 7，不再支持 5.1）、macOS 12+ 内置 `osascript`（JXA/Cocoa）、Linux 系统 Python 3.10+ + PyGObject（GTK 3.24+）/PangoCairo/X11；无 `npm install`、无 `pip install`，无外部脚本、字体或 CDN 资源。
- **最新稳定版依赖 + 未来版本自动适配**：三端叠加条只选用最新稳定版运行时（PowerShell 7 稳定版、macOS 12+ 稳定版内置 JXA、Python 3.10+ / GTK 3.24+ 稳定版），拒绝预览版与旧版（如 PowerShell 5.1）。启动时由 `server/adapters.mjs` 探测版本，高于当前基线的稳定版本自动按前向兼容接受；未来若需要不同参数或新运行时（如 GTK 4、原生 Wayland、PowerShell 新主版本），只需调用 `registerOverlayAdapter()` 注册更高优先级适配器，无需改动启动器或调用方。

## 状态栏字段与数据口径

| 字段 | 含义 | 来源与口径 |
| --- | --- | --- |
| `2 轮` | 会话中的真实用户提问次数（不含工具结果与系统注入消息） | 会话转录本地解析 |
| `265 步` | 模型请求次数（按响应链统计） | 会话转录本地解析 |
| `56 tok/s` | 输出速度：输出 token 本地估算 ÷ 各步响应耗时 | 本地估算 |
| `首字 2.6s` | 首字延迟（TTFT）：最近一轮从用户提问到首个模型输出的耗时；新轮尚未产出首字时沿用最近一次记录，无记录显示 `—`；悬停第 1 段气泡显示最近一轮与平均（样本轮数） | 本地估算：转录中该轮提问时间戳到首个 assistant 条目时间戳（thinking / text / tool_use 均算，忽略 tool_result 用户消息） |
| `46.3M tok` | 累计消耗 token | **已完成轮次**取应用数据库 `turn_total_tokens` 真实值；**进行中轮次**为本地估算，并按真实上下文占比校准 |
| `缓存命中 99%` | 缓存命中率 | 本地估算（上一轮上下文 ÷ 累计输入）；转录含真实 `usage` 时使用 `cache_read_input_tokens` |
| `◑ 25%` | 上下文窗口占用 | 优先取应用数据库实时快照 `chat_session_context_usage`，缺失时用本地上下文估算 ÷ 上下文窗口；≥80% 变琥珀色，≥95% 变红色 |

> 本地估算的 token 口径：输入按请求前累计上下文计算，输出按内容估算（ASCII ÷ 4、中文 ÷ 1.6，不含系统提示与工具定义）。

## 安装

### 环境要求

- **Qoder CN Desktop**：
  - Windows 10/11：已在 0.6.11 上实机验证。叠加条**仅支持 PowerShell 7**（`pwsh`，稳定版，需要 Windows 桌面运行时自带的 WPF）；不再支持 Windows PowerShell 5.1。未安装 PowerShell 7 时自动跳过叠加条并写入日志。
  - macOS 12+：**理论适配，未在 macOS 实机验证**。MCP App 页面、技能与底部叠加条均为插件内置实现；叠加条使用 macOS 12+ 自带 `/usr/bin/osascript`（JXA + Cocoa 稳定版），无需安装任何依赖、无需辅助功能权限；像素页脚校准需要屏幕录制权限，未授权时自动退回固定基线。
  - Linux（x64/ARM64，X11）：**理论适配，未在 Linux 实机验证**。MCP App 页面与技能可用；底部叠加条需要系统已有的 `python3`（≥ 3.10）、PyGObject（`python3-gi`，GTK ≥ 3.24）、`python3-cairo`（PangoCairo）与 `libX11`/`libXext`（通常随桌面环境预装；插件自身不执行任何安装、不联网）。Wayland 会话自动跳过叠加条；更低版本 Python / GTK 会被启动器拒绝并写入日志。
- Node.js ≥ 22：插件通过 `.mcp.json` 使用 Qoder 内置运行时 `${QODER_NODE_RUNTIME}`，无需额外安装 npm 依赖（使用 Node.js 内置 `node:sqlite` 等最新内置能力；当前开发/验证环境为 Node 26.x 稳定版，适配器对未来稳定主版本自动按前向兼容处理）。

### 方式一：从 Qoder 官方插件市场安装（推荐）

1. 打开 [Qoder 官方插件市场 · Token 状态栏](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)。
2. 点击安装 / 更新；或在 Qoder CN 扩展 / 插件市场中搜索「Token 状态栏」安装。
3. 重启 Qoder 或在 Extensions 视图重载插件，主界面底部状态条会自动出现。

### 方式二：直接导入安装包

1. 下载 [`dist/qoder-token-status-0.7.1.zip`](dist/qoder-token-status-0.7.1.zip)。
2. 在 Qoder CN 的扩展 / 插件管理中以**本地插件 ZIP** 导入并启用（或通过 Qoder 设置中的本地插件安装能力导入）。
3. 重启 Qoder 或在 Extensions 视图重载插件，主界面底部状态条会自动出现（macOS / Linux 为理论适配，若未出现可查看日志，必要时设置 `QODER_TOKEN_STATUS_NO_OVERLAY=1` 仅使用内联卡片与侧栏视图）。

### 方式三：从源码打包

仓库根目录即插件根目录（ZIP 根目录直接包含 `.qoder-plugin/plugin.json`）：

```bash
# macOS / Linux / Git Bash
zip -r qoder-token-status.zip .qoder-plugin .mcp.json package.json README.md LICENSE server app overlay assets skills commands scripts
```

```powershell
# Windows PowerShell
Compress-Archive -Path .qoder-plugin, .mcp.json, package.json, README.md, LICENSE, server, app, overlay, assets, skills, commands, scripts -DestinationPath qoder-token-status.zip
```

将生成的 ZIP 按方式二导入。

### 方式四：手动安装（无安装工具时）

1. 把插件文件复制到 `<QODER_CONFIG_DIR>/plugins/cache/local/qoder-token-status/0.7.1/`。
   其中 `<QODER_CONFIG_DIR>` 在 Qoder CN 下默认为 `~/.qoder-cn`（Windows 为 `%USERPROFILE%\.qoder-cn`，macOS / Linux 为 `~/.qoder-cn`）。
2. 在 `<QODER_CONFIG_DIR>/plugins/installed_plugins_v2.json` 的 `plugins` 对象中登记（保留已有条目）：

```json
{
  "qoder-token-status@local": [
    {
      "scope": "user",
      "installPath": "C:\\Users\\<你>\\.qoder-cn\\plugins\\cache\\local\\qoder-token-status\\0.7.1",
      "version": "0.7.1",
      "installedAt": "2026-01-01T00:00:00.000Z",
      "appRowId": "local:plugin:qoder-token-status",
      "displayName": "Token 状态栏"
    }
  ]
}
```

   macOS / Linux 下 `installPath` 使用实际绝对路径，例如 `/Users/<你>/.qoder-cn/plugins/cache/local/qoder-token-status/0.7.1` 或 `/home/<你>/.qoder-cn/plugins/cache/local/qoder-token-status/0.7.1`。

3. 在 `<QODER_CONFIG_DIR>/settings.json` 的 `enabledPlugins` 中加入 `"qoder-token-status@local": true`。
4. 重启 Qoder 或在 Extensions 视图重载插件。

## 使用

- **主界面底部中间**：进入会话后自动显示（初始主界面无对话时不显示），鼠标悬停各分段查看说明。Windows 已实机验证；macOS / Linux 为理论适配，未经实机验证。
- **对话内卡片**：输入 `/token-status`，或直接对 Agent 说“打开 token 状态栏”“当前会话用了多少 token”；卡片每分钟刷新。
- **侧栏“更多”**：选择 `Token 状态栏` 在独立视图打开本地项目会话列表（含当前会话状态，每分钟刷新；静止会话展示上次活跃数据）。
- **会话右侧应用菜单**：选择 `会话 Token` 在对话旁打开。
- **临时关闭叠加条**：在插件服务启动前设置环境变量 `QODER_TOKEN_STATUS_NO_OVERLAY=1`；或设置 `QODER_TOKEN_STATUS_PORT` 更改本地端点起始端口（默认 `47821`）。
- **调整叠加条刷新频率、缩放与垂直基线（三端生效）**：`QODER_TOKEN_STATUS_REFRESH_MS` 设置叠加条实时刷新间隔毫秒数（默认 `3000`，限制 1000–60000）；`QODER_TOKEN_STATUS_IDLE_MS` 设置任务静默多久后停止实时刷新（默认 `30000`，限制 5000–600000）；`QODER_TOKEN_STATUS_IDLE_PROBE_MS` 设置静默后的探活间隔（默认 `15000`，限制 5000–300000）；`QODER_TOKEN_STATUS_FONT_SCALE` 设置叠加条整体缩放系数（默认自动，限制 0.78–1.5，macOS / Linux 生效）；`QODER_TOKEN_STATUS_BOTTOM_OFFSET` 设置叠加条中心距 Qoder 窗口底部的距离（默认 `32.5`，限制在 16–64 之间，macOS / Linux 生效；设置后固定垂直基线并停用垂直自动校准，横向空隙锚定仍生效）；`QODER_TOKEN_STATUS_LINUX_CALIBRATION=0` 关闭 Linux 页脚像素自动校准。
- **指定 PowerShell 7 路径（Windows）**：`QODER_TOKEN_STATUS_PWSH=<pwsh.exe 完整路径>` 可显式指定 PowerShell 7（仍会校验为 7+ 稳定版）；未设置时自动发现已安装的最高稳定版 PowerShell 7+。Windows PowerShell 5.1 不再支持。
- **指定脚本运行时（macOS / Linux）**：`QODER_TOKEN_STATUS_OSASCRIPT=<osascript 路径>`（默认 `/usr/bin/osascript`）；`QODER_TOKEN_STATUS_PYTHON=<python3 路径>`（默认 `python3`）；`QODER_TOKEN_STATUS_FORCE_X11=1` 允许在 Wayland 会话下强制尝试 X11 叠加条（通常无效，不建议）。
- 叠加条排查日志：系统临时目录下的 `qoder-token-status-overlay.log`（Windows `%TEMP%`，macOS `$TMPDIR`，Linux `$TMPDIR` 或 `/tmp`；自动截断，≤256 KB）。
- 卸载：移除插件后无残留；仅需时手动删除临时目录中的 `qoder-token-status-overlay.log`（macOS / Linux 另外可能残留单实例锁文件 `qoder-token-status-overlay-macos.lock` / `qoder-token-status-overlay-linux.lock`，正常退出会自动清理）。

## 实现原理

```text
Qoder CN Desktop
├─ 会话运行时 ── 写入 ~/.qoder-cn/projects/**/*.jsonl 与 main.sqlite（只读数据源）
├─ 插件 MCP 服务（server/index.mjs，stdio JSON-RPC）
│   ├─ MCP App：open_token_status / open_token_status_global / open_token_status_thread / token_status_snapshot / token_status_sessions
│   ├─ 本地统计：server/stats.mjs（转录解析 + 应用数据库 + 静止会话快照缓存）
│   ├─ 运行时适配：server/adapters.mjs（最新稳定版探测 + 未来版本自动适配接口 + Node 版本基线）
│   ├─ 叠加条启动：server/overlay.mjs（按适配器结果拉起进程、生命周期与诊断日志）
│   └─ 回环 HTTP：127.0.0.1:47821 /stats?title=…（仅本机，无 CORS 头）
├─ MCP App 页面（app/status.html + status.js）── 内联卡片 / 侧栏项目会话列表，每分钟轮询
└─ 主界面叠加条（按适配器选择，均透明、鼠标穿透、不抢焦点、悬停气泡、中英文）
    ├─ Windows：overlay/overlay.ps1（WPF，仅 PowerShell 7 稳定版；已实机验证）
    │    ├─ UI Automation 读取页头会话标题 → /stats?title=…
    │    └─ 像素校准：截取底部条带检测原生页脚行位置/高度 → 校准行高与整体缩放
    ├─ macOS 12+：overlay/overlay.macos.js（JXA/Cocoa，理论适配，无实机验证）
    │    └─ CGWindowList 定位主窗口 + NSWorkspace 前台判断 → /stats?title=…（3 秒实时，静默 30 秒后仅 15 秒探活）
    └─ Linux：overlay/overlay.linux.py（Python 3.10+ + GTK 3.24+ + X11，理论适配，无实机验证）
         └─ _NET_CLIENT_LIST / _NET_ACTIVE_WINDOW 定位主窗口 + X Shape 输入穿透 → /stats?title=…（同上）
```

### 仓库结构

```text
.qoder-plugin/plugin.json   插件清单（名称、版本、作者、许可）
.mcp.json                   声明 token-status MCP 服务器（使用 QODER_NODE_RUNTIME / QODER_PLUGIN_ROOT）
server/index.mjs            MCP 服务器 + 127.0.0.1 /stats 端点
server/stats.mjs            本机只读数据解析与指标计算（转录 JSONL + main.sqlite）
server/adapters.mjs         运行时适配器注册表：最新稳定版探测、前向兼容判断、未来版本注册接口
server/refresh-policy.mjs   刷新策略可执行规范（页面 60 秒 / 叠加条 3 秒 / 静默 30 秒停刷 / 15 秒探活 / 任务切换一次拉取）
server/overlay.mjs          叠加条进程启动器与日志（Windows pwsh 7 / macOS osascript / Linux python3）
app/status.html             状态栏页面结构与内联样式（无外部资源）
app/status.js               MCP App 页面协议、渲染与轮询
overlay/overlay.ps1         主界面底部叠加条（Windows；WPF / UI Automation / 像素自适应校准 / 悬停气泡；仅 PowerShell 7）
overlay/overlay.macos.js    主界面底部叠加条（macOS 12+，JXA/Cocoa；理论适配，无实机验证）
overlay/overlay.linux.py    主界面底部叠加条（Linux X11，Python 3.10+ / GTK 3.24+ / ctypes X11；理论适配，无实机验证）
assets/icon-*.png           插件图标（64 / 128 / 256 / 512 / 1024；256 用于入口工具图标）
skills/token-status/        技能说明（触发词与数据口径）
commands/token-status.md    /token-status 命令
scripts/smoke.mjs           冒烟测试（合成夹具，不读取真实数据）
docs/                       README 预览图、图标与发布说明
dist/                       可直接导入的插件 ZIP（随版本提供）
```

### 关键实现说明

- **MCP Apps 协议**：服务端以 stdio 行分隔 JSON-RPC 提供工具与 `ui://qoder-token-status/*` 资源；入口工具通过 `icons` 字段提供 Base64 PNG 图标；页面通过宿主 `postMessage` 桥接调用仅对 App 可见的 `token_status_snapshot`（当前会话）与 `token_status_sessions`（本地项目会话列表）工具。
- **项目会话列表与静止缓存**：`token_status_sessions` 从应用数据库读取最近未删除的本地会话，关联本机转录文件后按项目分组输出；每个会话记录 `转录大小/修改时间 + 更新时间 + 标题/路径 + 团队展示元数据` 指纹（团队字段安全解析自 `chat_sessions.extra_json.discussionTeamContext`，不把完整 `extra_json` 放入 key），未变化（尤其已静止）的会话直接复用上次计算快照，不重复解析转录或查询数据库。当前会话或 10 分钟内有更新的会话标记为活跃。用户在 Qoder 中移除的会话（`chat_sessions.deleted_at` 非空）会同步从列表、单会话统计与内存缓存（快照/转录）中剔除；团队协作会话仅软删主会话（leader）时，同团队其余成员会话按团队维度连带视为已移除；数据库不可用或列表为空时的转录文件回退同样跳过已移除会话。
- **最新稳定版依赖与未来版本自动适配接口**：`server/adapters.mjs` 维护按平台与优先级排序的运行时适配器注册表。每个适配器声明 `id / platform / priority / runtime / baseline / detect(ctx) / buildLaunch(ctx, detection)`；`detect(ctx)` 在启动时探测运行时版本（PowerShell 通过 `pwsh -NoProfile -NonInteractive -Command $PSVersionTable.PSVersion`、macOS 通过 `sw_vers -productVersion`、Linux 通过 `python3` 探测脚本读取 Python / PyGObject / GTK / cairo 版本），仅接受稳定版本并校验最低基线（PowerShell 7、macOS 12、Python 3.10、GTK 3.24，Node 基线 22）。**前向兼容**：高于基线的更新稳定版本（如 PowerShell 8、macOS 26、Python 3.16、GTK 3.26）自动接受并在日志中标记 `forward-compatible`；预览版非稳定版本一律拒绝。**未来扩展**：当未来运行时需要不同参数或 API（例如 GTK 4、原生 Wayland 协议），只需调用 `registerOverlayAdapter({ id, platform, priority, runtime, detect, buildLaunch })` 注册更高优先级的适配器即可自动接管，启动器与调用方无需修改；`detect` 失败时依次尝试同平台更低优先级的适配器。
- **跨平台叠加条启动**：`server/overlay.mjs` 调用适配器解析结果拉起进程：Windows 仅使用 PowerShell 7（`pwsh`，通过 `-ExecutionPolicy Bypass` 拉起，不修改系统策略；无 PowerShell 7 时跳过并写日志）；macOS 使用 `/usr/bin/osascript -l JavaScript overlay/overlay.macos.js <port> <logPath>`（独立进程组，旧实例退出前新实例等待单实例锁）；Linux 使用 `python3 overlay/overlay.linux.py --port <port> --log <logPath>`（单实例文件锁）。各平台叠加条在回环端点连续 3 次不可达或 Qoder 窗口消失约 15 秒后自行退出。
- **自适应校准与缩放**：
  - Windows：叠加条定期截取主窗口底部条带（排除自身），用亮度中位数估计背景，按内容像素加权定位距底部最近的页脚内容带，得到行中心与字形带高；行中心决定垂直位置，带高（相对 13 DIP 基准）决定整体缩放，几何/DPI 变化时立即重新校准；横向在同一文字带上做列占用统计并合并成文字簇，叠加条在窗口中线左侧最后一簇与右侧第一簇之间的空隙居中（空隙须容下整条并两侧各留 16 DIP），跨过中线且宽度超过 320 DIP 的整段居中文字判定为非会话页脚并隐藏。
  - macOS（理论适配）：按系统 UI 字体 / `QODER_TOKEN_STATUS_FONT_SCALE` 设定整体缩放，条宽随实测文本长度自适应，窗口过窄时等比缩小（≥ 0.78）并在变宽后恢复，图标、圆环、间距、气泡同步缩放；持有屏幕录制权限时用 `CGWindowListCreateImage` 截取底部条带并运行同一套页脚行与空隙算法（纵向基线与横向空隙锚定），未授权时退回可调固定基线（默认 32.5pt）与窗口居中。
  - Linux（理论适配）：读取 GTK 桌面字体族/字号与 `QODER_TOKEN_STATUS_FONT_SCALE` 自适应缩放，窗口宽度自适应同上；另用 X11 `XGetImage` 截取主窗口底部条带（排除叠加条自身）并与 Windows 相同算法检测页脚行中心与字形带高，连续两次一致才应用（约 5 秒复检、几何变化立即重检，失败回退默认/上次值），横向同样在页脚左右内容簇之间的空隙居中，环境变量 `QODER_TOKEN_STATUS_BOTTOM_OFFSET` 可固定基线并停用自动校准。
- **macOS 叠加条（理论适配）**：JXA 通过 ObjC 桥接创建 `NSPanel`（borderless + nonactivating、透明、`ignoresMouseEvents`、悬浮层级、可跟随全屏空间），并用 `CGWindowListCopyWindowInfo` 枚举屏幕上的 Qoder 窗口、`NSWorkspace.sharedWorkspace.frontmostApplication` 判断前台；`NSTimer` 动态重排：活跃 3 秒数据刷新、数据 30 秒无变化后停止实时刷新并改为 15 秒探活、0.5 秒窗口跟踪、80 毫秒悬停检测（仅可见时），非前台时取消刷新定时器；HTTP 通过内置 `/usr/bin/curl --noproxy '*'` 访问回环地址，不读取任何外网。
- **Linux 叠加条（理论适配）**：Python 通过 PyGObject 创建 GTK 3 透明无边框窗口（`NOTIFICATION` 类型、不抢焦点、保持置顶），cairo/Pango 绘制状态条与气泡；ctypes 直接调用 `libX11`/`libXext` 枚举窗口、读取标题/激活状态/指针位置并用 `XShapeCombineRectangles` 将输入区域设为空实现鼠标穿透；`GLib.timeout_add` 单次定时器动态重排：活跃 3 秒数据刷新、静默 30 秒后仅 15 秒探活、0.5 秒窗口跟踪、100 毫秒悬停检测（仅可见时），非激活时取消刷新定时器；仅使用回环 HTTP（`urllib` 禁用代理）。
- **会话定位与刷新策略**：Windows 实时状态下每 3 秒用 UI Automation 读取主窗口页头标题（静默期间约每秒轻量检测标题变化；无标题时不发请求、未匹配标题仅 15 秒探测一次）；macOS / Linux 每 0.5 秒通过窗口属性跟踪标题变化；三种情况下标题或 `sessionId` 变化均立即拉取一次对应任务快照并显示。服务端在 `chat_sessions` 中按标题精确匹配（重名取最近更新）、在 `/stats` 中附带 `activityAtMs`（转录 mtime 与数据库 `updated_at` 最大值），叠加条据此执行“3 秒实时 → 30 秒静默停刷（保留快照） → 15 秒探活 → 有新数据恢复 3 秒”的统一策略（`server/refresh-policy.mjs` 为可执行规范，三端脚本保持一致）；单会话快照按指纹缓存，会话未变化时直接复用上次活动数据，不重复解析转录或查询数据库。

## 隐私与网络

- **无云端依赖**：插件所有代码在本机运行，不发起任何外网或云端请求；页面不加载外部脚本、样式、字体或图片（图标以 Base64 内嵌）；当前会话识别仅使用本机窗口信息（Windows UI Automation、macOS `CGWindowList`、Linux X11 窗口属性）并与本地数据库匹配。
- **仅回环通信**：唯一的网络通信是 `127.0.0.1` 回环 HTTP（叠加条 ↔ 插件本地服务，`/stats` 仅监听回环地址、不返回 CORS 头），属于本机进程间通信，不出本机；macOS 通过 `curl --noproxy '*'`、Linux 通过禁用代理的 `urllib` 访问回环地址，不经过系统代理。
- **只读本机数据**：`~/.qoder-cn/projects/**/*.jsonl`（会话转录）与 Qoder 应用数据库 `main.sqlite`（Windows：`%APPDATA%\com.qodercn.app.stable\main.sqlite`，macOS：`~/Library/Application Support/com.qodercn.app.stable/main.sqlite`，Linux：`$XDG_CONFIG_HOME` 或 `~/.config/com.qodercn.app.stable/main.sqlite`）。不修改任何 Qoder 文件。
- 唯一写入是系统临时目录下的 `qoder-token-status-overlay.log` 诊断日志（自动截断，可随时删除）；macOS / Linux 另有临时目录下的单实例锁文件，退出时自动清理。
- 若后续功能确需联网，只使用 Qoder 公开提供的接口/请求，不抓取或调用未公开的云端接口；当前版本没有任何此类需求。
- 说明：README 中的徽章图片仅用于 GitHub 页面展示，插件运行时不会加载它们。

## 兼容性与已知限制

- **平台支持现状**：
  - **Windows**：底部叠加条已实机验证（仅 PowerShell 7.7 / .NET 11，Qoder CN 0.6.11，125% 缩放）；Windows PowerShell 5.1 已移除且会被显式拒绝。
  - **macOS 12+**：**理论适配，未在 macOS 真机验证**。MCP App 页面、技能与叠加条代码均已实现并通过静态语法检查与适配器判定测试，但未在 macOS 上实际运行 GUI；启动参数格式、窗口层级/位置、`CGWindowListCopyWindowInfo`/`NSWorkspace` 行为、JXA 指针事件、透明渲染与字体缩放系数均需在真机确认。
  - **Linux（X11）**：**理论适配，未在 Linux 真机验证**。代码已实现并通过 Python 语法解析、页脚校准算法合成测试（内容带中心/高度识别）与适配器判定测试，但未在真实桌面环境运行；GTK 3.24+ 透明窗口、X11 窗口枚举与鼠标穿透、X11 像素截取校准、Pango 中文/英文绘制与 Wayland 跳过逻辑均需在真机确认。Linux 需要系统已有的 `python3`（≥ 3.10）、PyGObject（GTK ≥ 3.24）、`python3-cairo`（PangoCairo）与 `libX11`/`libXext`；缺失或版本过低时适配器拒绝拉起并在日志写明原因，内联卡片与侧栏视图仍可用。
- **Wayland**：Linux 叠加条仅支持 X11；Wayland 不支持全局窗口定位与输入穿透，检测到 Wayland 会话时自动跳过叠加条（不会阻塞输入），`/token-status` 内联卡片与侧栏视图照常工作。
- **Windows 叠加条按标题匹配当前会话**：同名会话取最近更新的一个；仅在页头标题匹配到本地会话时显示，初始主界面（无对话）、设置等非会话页面以及未匹配到会话时自动隐藏（数据接口仍回退到最近活跃会话）。macOS / Linux 没有同等的页头标题检测能力：叠加条在 Qoder 为前台应用且主窗口可见时显示，标题仅用于尽量匹配当前会话，匹配不到时显示最近活跃会话，因此设置页等非会话页面可能仍会显示叠加条。
- **macOS / Linux 自适应边界**：macOS 叠加条按系统字体/环境变量/窗口宽度自适应缩放，持有屏幕录制权限时按像素页脚校准（纵向基线 + 横向空隙锚定），未授权时回退固定基线 32.5pt 与窗口居中；Linux 叠加条具备 X11 像素页脚校准（纵向基线 + 横向空隙锚定）与 GTK 字体缩放（Wayland/无 X11 抓取能力时自动回退固定基线 32.5 与窗口居中），但 macOS / Linux 均未在真机验证，仅通过语法解析与同一组合成条带的三端算法一致性测试。macOS / Linux 的叠加条在 Qoder 失去前台时隐藏，切回后立即恢复并刷新。
- `tok/s`、`首字延迟`、`缓存命中率` 与 **进行中轮次** 的 token 为本地估算；完成一轮后以应用数据库记录的真实值为准。
- 上下文占用优先显示应用数据库的实时快照，其刷新时机由 Qoder 决定，可能与右侧原生进度条存在短暂差异。
- 依赖 Qoder CN 0.6.x 的本机转录与数据库结构（已在 0.6.11 验证）；若未来版本调整结构，解析层会在缺字段/缺表时降级为仅转录估算或显示占位符，不会崩溃。
- 叠加条由插件服务以 `-ExecutionPolicy Bypass` 拉起单个 PowerShell 7 进程（仅支持 PowerShell 7 稳定版，不再支持 Windows PowerShell 5.1；不修改系统执行策略）。macOS / Linux 不修改任何系统设置，也不申请额外系统权限。
- 叠加条脚本内部也会自检最低运行时版本（PowerShell `< 7` 退出码 2、macOS `< 12` 跳过、Python `< 3.10` 或 GTK `< 3.24` 跳过），与启动器适配器的探测结果互为兜底。

## 开发与测试

无需安装依赖（Node.js ≥ 22）：

```bash
npm run check   # 语法检查：server（含 adapters.mjs / refresh-policy.mjs）/ app / smoke，以及 overlay/overlay.macos.js (node --check)
npm run smoke   # 冒烟测试：MCP 协议、工具参数、图标 data URL、页面握手与轮询（60 秒、未变化不重建 DOM）、
                # /stats 回环端点与 activityAtMs、TTFT 解析边界与聚合/显示占位（三端接线检查）、
                # overlay.ps1 语法检查（Windows，仅 PowerShell 7）、
                # 运行时适配器（最新稳定版策略、拒绝 PowerShell 5.1/预览版/旧版 Python 与 GTK/GTK 4 提示/
                # Wayland 跳过、前向兼容未来版本、注册更高优先级适配器的未来版本扩展接口）、
                # 刷新策略（叠加条 3 秒实时 / 静默 30 秒停刷 / 15 秒探活 / 任务切换一次拉取）、
                # Linux 叠加条 Python 语法解析与页脚校准算法合成测试（本机有 Python 3 时）以及“仅回环地址”的网络边界扫描
```

冒烟测试全部使用临时合成夹具（虚拟转录与空应用数据目录），不读取真实会话数据。测试用环境变量：`QODER_TOKEN_STATUS_HOME`、`QODER_TOKEN_STATUS_APPDATA`、`QODER_TOKEN_STATUS_PORT`、`QODER_TOKEN_STATUS_NO_OVERLAY`、`QODER_TOKEN_STATUS_PWSH`、`QODER_TOKEN_STATUS_REFRESH_MS`、`QODER_TOKEN_STATUS_IDLE_MS`、`QODER_TOKEN_STATUS_IDLE_PROBE_MS`、`QODER_TOKEN_STATUS_FONT_SCALE`、`QODER_TOKEN_STATUS_BOTTOM_OFFSET`、`QODER_TOKEN_STATUS_LINUX_CALIBRATION`、`QODER_TOKEN_STATUS_OSASCRIPT`、`QODER_TOKEN_STATUS_PYTHON`、`QODER_TOKEN_STATUS_FORCE_X11`。**macOS / Linux 叠加条未做实机 GUI 验证**，版本发布前建议在对应平台补充实机与截图验证。

## 常见问题

**底部没有出现状态条？**
确认插件已启用并重载/重启 Qoder；查看系统临时目录下 `qoder-token-status-overlay.log`（Windows `%TEMP%`，macOS `$TMPDIR`，Linux `$TMPDIR` 或 `/tmp`）是否有 `overlay start` / `show overlay` 或 `overlay skipped` 及原因（如未安装 PowerShell 7、Linux 缺少 GTK 3.24+、Wayland 会话等）。若系统为 Windows 且端口被占用，服务会自动尝试后续端口。Windows 需安装 PowerShell 7 稳定版（Windows PowerShell 5.1 不再支持）；Linux 请确认当前为 X11 会话且系统已安装 Python ≥ 3.10、PyGObject/GTK ≥ 3.24 与 pycairo；Wayland 会话会自动跳过叠加条。可先禁用再启用插件触发重启，或设置 `QODER_TOKEN_STATUS_NO_OVERLAY=1` 仅使用内联卡片与侧栏视图。

**切换会话后数字多久更新？**
叠加条活跃时每 3 秒刷新一次，切换会话后立即拉取一次并最多 3 秒同步到新会话（macOS / Linux 切回 Qoder 前台时立即刷新）；任务数据 30 秒无变化后停止 3 秒实时刷新，仅保留上次快照并每 15 秒探活。插件页面（内联卡片与侧栏项目会话列表）每分钟刷新一次；列表未变化时只更新时间戳、不重建 DOM，也不重复拉取已展开的项目合计。静止会话直接展示上次活跃数据，不重复计算。

**叠加条会不会拖慢 Qoder？**
不会。叠加条只在 Qoder 前台可见时按 3 秒请求回环 `/stats`；数据 30 秒无变化即停止实时刷新并保留上次快照（仅 15 秒低频探活，有新数据再恢复 3 秒）；窗口位置跟踪每 0.5 秒一次且仅在几何变化时移动窗口；悬停检测约每 80–100 毫秒读取一次指针坐标且仅在叠加条可见时执行；快照未变化时不重绘界面；页面每分钟轮询并在不可见时暂停；静止会话复用指纹缓存，不重复解析转录。可用 `QODER_TOKEN_STATUS_REFRESH_MS`、`QODER_TOKEN_STATUS_IDLE_MS`、`QODER_TOKEN_STATUS_IDLE_PROBE_MS` 调整。

**为什么 tok/s 和缓存命中是估算值？**
Qoder 0.5.22+ 的会话转录不再写入 `usage` token 明细，插件在本地按内容估算输出 token 与缓存命中；已完成轮次的累计 token 使用应用数据库的真实 `turn_total_tokens`。

**会影响 Qoder 本身吗？**
不会。插件不修改 Qoder 安装文件与数据库，只读本机数据；叠加条是独立的透明窗口，鼠标穿透且不抢焦点，macOS / Linux 不需要额外系统权限。

**如何卸载？**
Extensions → Installed → `Token 状态栏` → `…` → Delete。插件服务退出后叠加条自动关闭（连续 3 次读取失败或窗口消失约 15 秒后自行退出）；如需清理，删除临时目录中的 `qoder-token-status-overlay.log` 即可，无其他常驻残留。

## 致谢

- Qoder 插件与 MCP Apps 协议及官方 `plugin-creator` 示例（`minimal-mcp-app`）。
- 社区 Qoder Token 生态项目的启发：[qoder-tokens-statis](https://github.com/jpg1024/qoder-tokens-statis)、[token-meter](https://github.com/CuiCuZn/token-meter) 等。
- 本项目为独立实现，未复用上述项目的代码或资源。

## License

[MIT](LICENSE) © 2026 Roiyaru
