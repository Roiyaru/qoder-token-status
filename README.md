<div align="center">

<img src="docs/icon.png" alt="qoder-token-status icon" width="96" />

# Token 状态栏 · qoder-token-status

**在 Qoder CN 主界面底部中间实时显示当前会话的 Token 状态栏：轮/步、tok/s、累计 token、缓存命中率与上下文占用。**

[简体中文](README.md) · [English](README.en.md)

[![安装插件 · Qoder 官方插件市场](https://img.shields.io/badge/Qoder%20Marketplace-Install%20Plugin-2ea44f?style=for-the-badge)](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.5.6-blue.svg)](dist/qoder-token-status-0.5.6.zip)
[![Platform](https://img.shields.io/badge/Qoder%20CN-Desktop%20%C2%B7%20Windows-lightgrey.svg)](#兼容性与已知限制)
[![Local only](https://img.shields.io/badge/network-localhost%20only-success.svg)](#隐私与网络)

<img src="docs/preview-light.png" alt="浅色主题预览" width="640" />
<img src="docs/preview-dark.png" alt="深色主题预览" width="640" />

</div>

---

## 简介

**Qoder Token 状态栏**是一个 Qoder CN 桌面端插件（MCP App），把当前会话的 token 使用情况压缩成一条细状态行：

```text
◔ 2 轮 265 步 · 56 tok/s    ▤ 46.3M tok · 缓存命中 99%    ◑ 25%
```

- **官方插件市场**：[在 Qoder 官方插件市场安装 Token 状态栏](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)（点击即可跳转到市场安装/更新）。
- **主界面底部叠加条（Windows）**：不修改 Qoder 安装文件，以独立透明、鼠标穿透的附属窗口停靠在主窗口底部中间，与原生页脚行对齐。
- **对话内卡片 / 侧栏视图**：同一份数据也可以通过 `/token-status`、侧栏“更多”入口或会话右侧应用页打开；侧栏独立视图展示本地已打开项目的会话列表，按分钟刷新，静止会话复用上次活跃数据。
- **全程本地只读**：不联网、不上传、无云端依赖，除 `127.0.0.1` 回环外不发起任何网络通信。

## 功能特性

- **主界面底部状态条（Windows）**
  - 透明、鼠标穿透、不抢焦点，不拦截任何点击；作为 Qoder 主窗口的附属窗口随主窗口移动/缩放，随主窗口最小化隐藏，Qoder 退出或插件禁用后自动消失。
  - 仅在正在查看具体会话时显示：初始主界面（无对话）以及设置等非会话页面自动隐藏；进入项目会话或在主界面开始任务后自动出现。
  - 每 5 秒自动刷新，无需打开任何面板；不在运行的会话直接复用上次数据，不重复解析计算。
- **自适应界面，不锁死某套 UI 尺寸**
  - 声明 Per-Monitor V2 DPI 感知，按系统缩放原生渲染（文字清晰不模糊）。
  - 周期性截取主窗口底部条带（避开叠加条自身），检测原生页脚行的位置与内容高度，自动校准叠加条的垂直位置和整体缩放（字体、图标、间距、圆环按比例缩放），适配不同 DPI、界面缩放/字号、主题与布局变化；检测不到时回退上次/默认值。
- **即时悬停说明**
  - 鼠标碰到任一分段立即在该分段正上方弹出与原生页脚同款的气泡说明，不遮挡状态条本身；移出即隐藏。
- **本地项目会话总览（侧栏独立视图）**
  - 列出本机已打开项目的会话数据：所属项目、会话标题、最近活跃时间（本地系统时区，含日期）、轮数与步数、tok/s、累计 token、缓存命中率与上下文占用；当前会话在列表中高亮标记，按项目分组居中展示。
  - 每个会话行的上下文占用百分比右侧显示当前实际工作模型名称与思考强度（以 Qoder 显示为准）；若任务过程中切换过模型，以最新模型为准并附带「任务过程中曾切换过模型」提示；项目级汇总卡片不显示模型信息。
  - 点击任意项目标题可展开该项目的独立汇总卡片：Token 合计（附总缓存与命中率）、输入 Token（附输入缓存）、输出 Token、请求总次数/总步数、上下文压缩次数，以及平均 / 最大 / 最小 tok/s；每个项目只统计自身的本地会话。
  - 点击任意会话卡片可在其下方展开该会话自己的同类汇总卡片，互不混淆。
  - 界面完整支持中英文：Qoder 界面为英文时自动切换英文 UI（页面、叠加条状态栏与提示），英文文案自动换行不截断、不重叠。
  - 页面数据每分钟刷新一次，不再按秒轮询；已静止的会话不重新解析转录或查询数据库，直接展示上次活跃时的快照数据。
  - 叠加条（5 秒）与内联卡片（1 分钟）的单会话快照同样按“转录大小/修改时间 + 会话更新时间 + 上下文快照 + 外观”指纹缓存，静止会话直接拉取上次活动数据。
- **跟随当前正在查看的会话**
  - 通过 Windows UI Automation 读取主窗口页头的会话标题，按标题匹配应用数据库定位当前显示的会话；切换会话后 5 秒内同步更新。匹配不到时（初始主界面、设置等非会话页面、新建未命名会话）叠加条隐藏，数据接口回退为最近活跃会话。
- **多种入口**
  - 主界面叠加条（会话视图自动显示）
  - 对话输入 `/token-status` 或让 Agent“打开 token 状态栏”，在对话中渲染内联卡片
  - 侧栏“更多”入口（`Token 状态栏`）：独立视图展示本地项目会话列表与当前会话状态
  - 会话右侧应用菜单（`会话 Token`）：在对话旁打开
- **深色 / 浅色主题**：跟随 Qoder 应用外观切换配色。
- **零第三方依赖**：MCP 服务、页面、叠加条均为原生 Node.js / PowerShell / WPF 实现，无 `npm install`，无外部脚本、字体或 CDN 资源。

## 状态栏字段与数据口径

| 字段 | 含义 | 来源与口径 |
| --- | --- | --- |
| `2 轮` | 会话中的真实用户提问次数（不含工具结果与系统注入消息） | 会话转录本地解析 |
| `265 步` | 模型请求次数（按响应链统计） | 会话转录本地解析 |
| `56 tok/s` | 输出速度：输出 token 本地估算 ÷ 各步响应耗时 | 本地估算 |
| `46.3M tok` | 累计消耗 token | **已完成轮次**取应用数据库 `turn_total_tokens` 真实值；**进行中轮次**为本地估算，并按真实上下文占比校准 |
| `缓存命中 99%` | 缓存命中率 | 本地估算（上一轮上下文 ÷ 累计输入）；转录含真实 `usage` 时使用 `cache_read_input_tokens` |
| `◑ 25%` | 上下文窗口占用 | 优先取应用数据库实时快照 `chat_session_context_usage`，缺失时用本地上下文估算 ÷ 上下文窗口；≥80% 变琥珀色，≥95% 变红色 |

> 本地估算的 token 口径：输入按请求前累计上下文计算，输出按内容估算（ASCII ÷ 4、中文 ÷ 1.6，不含系统提示与工具定义）。

## 安装

### 环境要求

- **Qoder CN Desktop**（Windows 10/11；已在 0.6.11 上验证）。叠加条优先使用 **PowerShell 7**（`pwsh`，推荐，需要 Windows 桌面运行时自带的 WPF），未安装时自动回退到系统自带的 **Windows PowerShell 5.1**。
- macOS / Linux：MCP App 页面与技能可用，底部叠加条自动跳过（仅 Windows）。
- Node.js ≥ 22：插件通过 `.mcp.json` 使用 Qoder 内置运行时 `${QODER_NODE_RUNTIME}`，无需额外安装依赖。

### 方式一：从 Qoder 官方插件市场安装（推荐）

1. 打开 [Qoder 官方插件市场 · Token 状态栏](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)。
2. 点击安装 / 更新；或在 Qoder CN 扩展 / 插件市场中搜索「Token 状态栏」安装。
3. 重启 Qoder 或在 Extensions 视图重载插件，主界面底部状态条会自动出现。

### 方式二：直接导入安装包

1. 下载 [`dist/qoder-token-status-0.5.6.zip`](dist/qoder-token-status-0.5.6.zip)。
2. 在 Qoder CN 的扩展 / 插件管理中以**本地插件 ZIP** 导入并启用（或通过 Qoder 设置中的本地插件安装能力导入）。
3. 重启 Qoder 或在 Extensions 视图重载插件，主界面底部状态条会自动出现。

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

1. 把插件文件复制到 `<QODER_CONFIG_DIR>/plugins/cache/local/qoder-token-status/0.4.1/`。
   其中 `<QODER_CONFIG_DIR>` 在 Qoder CN 下默认为 `~/.qoder-cn`（Windows 为 `%USERPROFILE%\.qoder-cn`）。
2. 在 `<QODER_CONFIG_DIR>/plugins/installed_plugins_v2.json` 的 `plugins` 对象中登记（保留已有条目）：

```json
{
  "qoder-token-status@local": [
    {
      "scope": "user",
      "installPath": "C:\\Users\\<你>\\.qoder-cn\\plugins\\cache\\local\\qoder-token-status\\0.4.1",
      "version": "0.4.1",
      "installedAt": "2026-01-01T00:00:00.000Z",
      "appRowId": "local:plugin:qoder-token-status",
      "displayName": "Token 状态栏"
    }
  ]
}
```

3. 在 `<QODER_CONFIG_DIR>/settings.json` 的 `enabledPlugins` 中加入 `"qoder-token-status@local": true`。
4. 重启 Qoder 或在 Extensions 视图重载插件。

## 使用

- **主界面底部中间**：进入会话后自动显示（初始主界面无对话时不显示），鼠标悬停各分段查看说明。
- **对话内卡片**：输入 `/token-status`，或直接对 Agent 说“打开 token 状态栏”“当前会话用了多少 token”；卡片每分钟刷新。
- **侧栏“更多”**：选择 `Token 状态栏` 在独立视图打开本地项目会话列表（含当前会话状态，每分钟刷新；静止会话展示上次活跃数据）。
- **会话右侧应用菜单**：选择 `会话 Token` 在对话旁打开。
- **临时关闭叠加条**：在插件服务启动前设置环境变量 `QODER_TOKEN_STATUS_NO_OVERLAY=1`；或设置 `QODER_TOKEN_STATUS_PORT` 更改本地端点起始端口（默认 `47821`）。
- **指定/禁用 PowerShell 7**：`QODER_TOKEN_STATUS_PWSH=<pwsh.exe 完整路径>` 可显式指定 PowerShell 7；`QODER_TOKEN_STATUS_NO_PWSH=1` 强制使用 Windows PowerShell 5.1。
- 叠加条排查日志：`%TEMP%\qoder-token-status-overlay.log`（自动截断，≤256 KB）。

## 实现原理

```text
Qoder CN Desktop
├─ 会话运行时 ── 写入 ~/.qoder-cn/projects/**/*.jsonl 与 main.sqlite（只读数据源）
├─ 插件 MCP 服务（server/index.mjs，stdio JSON-RPC）
│   ├─ MCP App：open_token_status / open_token_status_global / open_token_status_thread / token_status_snapshot / token_status_sessions
│   ├─ 本地统计：server/stats.mjs（转录解析 + 应用数据库 + 静止会话快照缓存）
│   └─ 回环 HTTP：127.0.0.1:47821 /stats?title=…（仅本机，无 CORS 头）
├─ MCP App 页面（app/status.html + status.js）── 内联卡片 / 侧栏项目会话列表，每分钟轮询
└─ 主界面叠加条（overlay/overlay.ps1，Windows WPF，PowerShell 7 优先 / 5.1 回退）
    ├─ UI Automation 读取页头会话标题 → /stats?title=…
    ├─ 像素校准：截取底部条带检测原生页脚行位置/高度 → 校准行高与整体缩放
    └─ 透明、穿透、附属窗口；悬停气泡即时弹出
```

### 仓库结构

```text
.qoder-plugin/plugin.json   插件清单（名称、版本、作者、许可）
.mcp.json                   声明 token-status MCP 服务器（使用 QODER_NODE_RUNTIME / QODER_PLUGIN_ROOT）
server/index.mjs            MCP 服务器 + 127.0.0.1 /stats 端点 + 叠加条拉起与日志
server/stats.mjs            本机只读数据解析与指标计算（转录 JSONL + main.sqlite）
app/status.html             状态栏页面结构与内联样式（无外部资源）
app/status.js               MCP App 页面协议、渲染与轮询
overlay/overlay.ps1         主界面底部叠加条（WPF / UI Automation / 像素自适应校准 / 悬停气泡；兼容 PowerShell 7 与 5.1）
assets/icon-*.png           插件图标（64 / 128 / 256 / 512 / 1024；256 用于入口工具图标）
skills/token-status/        技能说明（触发词与数据口径）
commands/token-status.md    /token-status 命令
scripts/smoke.mjs           冒烟测试（合成夹具，不读取真实数据）
docs/                       README 预览图与图标
dist/                       可直接导入的插件 ZIP（随版本提供）
```

### 关键实现说明

- **MCP Apps 协议**：服务端以 stdio 行分隔 JSON-RPC 提供工具与 `ui://qoder-token-status/*` 资源；入口工具通过 `icons` 字段提供 Base64 PNG 图标；页面通过宿主 `postMessage` 桥接调用仅对 App 可见的 `token_status_snapshot`（当前会话）与 `token_status_sessions`（本地项目会话列表）工具。
- **项目会话列表与静止缓存**：`token_status_sessions` 从应用数据库读取最近未删除的本地会话，关联本机转录文件后按项目分组输出；每个会话记录 `转录大小/修改时间 + 更新时间 + 标题/路径` 指纹，未变化（尤其已静止）的会话直接复用上次计算快照，不重复解析转录或查询数据库。当前会话或 10 分钟内有更新的会话标记为活跃。
- **自适应校准**：叠加条定期截取主窗口底部条带（排除自身），用亮度中位数估计背景，按内容像素加权定位距底部最近的页脚内容带，得到行中心与字形带高；行中心决定垂直位置，带高（相对 13 DIP 基准）决定整体缩放，几何/DPI 变化时立即重新校准。
- **会话定位**：叠加条每 5 秒用 UI Automation 读取主窗口页头标题，携带 `title` 请求本地 `/stats`；服务端在 `chat_sessions` 中按标题精确匹配（重名取最近更新）并实时计算该会话指标；标题缺失或无匹配时回退最近活跃会话。单会话快照按指纹缓存，会话未变化（不在运行）时直接复用上次活动数据，不重复解析转录或查询数据库。

## 隐私与网络

- **无云端依赖**：插件所有代码在本机运行，不发起任何外网或云端请求；页面不加载外部脚本、样式、字体或图片（图标以 Base64 内嵌）；当前会话识别使用本机 Windows UI Automation 读取窗口标题并与本地数据库匹配。
- **仅回环通信**：唯一的网络通信是 `127.0.0.1` 回环 HTTP（叠加条 ↔ 插件本地服务，`/stats` 仅监听回环地址、不返回 CORS 头），属于本机进程间通信，不出本机。
- **只读本机数据**：`~/.qoder-cn/projects/**/*.jsonl`（会话转录）与 Qoder 应用数据库 `main.sqlite`（Windows：`%APPDATA%\com.qodercn.app.stable\main.sqlite`，macOS：`~/Library/Application Support/com.qodercn.app.stable/main.sqlite`，Linux：`~/.config/com.qodercn.app.stable/main.sqlite`）。不修改任何 Qoder 文件。
- 唯一写入是 `%TEMP%\qoder-token-status-overlay.log` 诊断日志（自动截断，可随时删除）。
- 若后续功能确需联网，只使用 Qoder 公开提供的接口/请求，不抓取或调用未公开的云端接口；当前版本没有任何此类需求。
- 说明：README 中的徽章图片仅用于 GitHub 页面展示，插件运行时不会加载它们。

## 兼容性与已知限制

- 底部叠加条目前仅支持 **Windows**；其他平台自动跳过叠加条，仍可使用 `/token-status` 内联卡片与侧栏视图。
- 叠加条通过会话标题匹配当前会话：同名会话取最近更新的一个；仅在页头标题匹配到本地会话时显示，初始主界面（无对话）、设置等非会话页面以及未匹配到会话时自动隐藏（数据接口仍回退到最近活跃会话）。
- `tok/s`、`缓存命中率` 与 **进行中轮次** 的 token 为本地估算；完成一轮后以应用数据库记录的真实值为准。
- 上下文占用优先显示应用数据库的实时快照，其刷新时机由 Qoder 决定，可能与右侧原生进度条存在短暂差异。
- 叠加条在 PowerShell 7.7（.NET 11）与 Windows PowerShell 5.1 上均已验证；若系统没有 PowerShell 7 则自动使用 5.1。
- 依赖 Qoder CN 0.6.x 的本机转录与数据库结构（已在 0.6.11 验证）；若未来版本调整结构，解析层会在缺字段/缺表时降级为仅转录估算或显示占位符，不会崩溃。
- 叠加条由插件服务通过 `-ExecutionPolicy Bypass` 拉起单个 PowerShell 进程：优先 PowerShell 7（`pwsh`），未安装时回退 Windows PowerShell 5.1；不修改系统执行策略。

## 开发与测试

无需安装依赖（Node.js ≥ 22）：

```bash
npm run check   # 语法检查：server / app / smoke
npm run smoke   # 冒烟测试：MCP 协议、工具参数、图标 data URL、页面握手与轮询、/stats 回环端点、
                # overlay.ps1 语法检查（Windows）以及“仅回环地址”的网络边界扫描
```

冒烟测试全部使用临时合成夹具（虚拟转录与空应用数据目录），不读取真实会话数据。测试用环境变量：`QODER_TOKEN_STATUS_HOME`、`QODER_TOKEN_STATUS_APPDATA`、`QODER_TOKEN_STATUS_PORT`、`QODER_TOKEN_STATUS_NO_OVERLAY`、`QODER_TOKEN_STATUS_PWSH`、`QODER_TOKEN_STATUS_NO_PWSH`。

## 常见问题

**底部没有出现状态条？**
确认插件已启用并重载/重启 Qoder；查看 `%TEMP%\qoder-token-status-overlay.log` 是否有 `overlay start` / `show overlay`。若系统为 Windows 且端口被占用，服务会自动尝试后续端口。可先禁用再启用插件触发重启。

**切换会话后数字多久更新？**
叠加条每 5 秒刷新一次，切换后最多 5 秒同步到新会话；插件页面（内联卡片与侧栏项目会话列表）每分钟刷新一次。静止会话直接展示上次活跃数据，不重复计算。

**为什么 tok/s 和缓存命中是估算值？**
Qoder 0.5.22+ 的会话转录不再写入 `usage` token 明细，插件在本地按内容估算输出 token 与缓存命中；已完成轮次的累计 token 使用应用数据库的真实 `turn_total_tokens`。

**会影响 Qoder 本身吗？**
不会。插件不修改 Qoder 安装文件与数据库，只读本机数据；叠加条是独立的附属窗口，鼠标穿透且不抢焦点。

**如何卸载？**
Extensions → Installed → `Token 状态栏` → `…` → Delete。插件服务退出后叠加条自动关闭；如需清理日志，删除 `%TEMP%\qoder-token-status-overlay.log` 即可，无其他残留。

## 致谢

- Qoder 插件与 MCP Apps 协议及官方 `plugin-creator` 示例（`minimal-mcp-app`）。
- 社区 Qoder Token 生态项目的启发：[qoder-tokens-statis](https://github.com/jpg1024/qoder-tokens-statis)、[token-meter](https://github.com/CuiCuZn/token-meter) 等。
- 本项目为独立实现，未复用上述项目的代码或资源。

## License

[MIT](LICENSE) © 2026 Roiyaru
