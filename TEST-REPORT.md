# Qoder Token 状态栏（qoder-token-status）v0.6.0 测试报告

## 1. 基本信息

| 项目 | 内容 |
| --- | --- |
| 插件名称 | Token 状态栏（`qoder-token-status`） |
| 版本 | 0.6.0 |
| 测试日期 | 2026-12-21 |
| 测试环境（仅 Windows 实机） | Windows 11 x64；Qoder CN 0.6.11；Node.js v26.15.1；PowerShell 7.7.1（仅支持 7，不再使用 Windows PowerShell 5.1）；Python 3.15.3（仅用于语法解析检查） |
| 测试对象 | `dist/qoder-token-status-0.6.0.zip` |
| 安装包大小 | 300,756 字节 |
| 安装包 SHA-256 | `8669ad618b93ef80d55ced3cccba85163f62b8420e893f9416218394818172f0` |
| macOS 实机验证 | **无（理论适配，未在 macOS 真机运行）** |
| Linux 实机验证 | **无（理论适配，未在 Linux 真机运行）** |

## 2. 测试结论

**Windows 端自动化检查通过；macOS 与 Linux 为理论适配，未经实机验证。**

v0.6.0 在 v0.5.6 基础上新增：

- **Windows 叠加条仅支持 PowerShell 7**：移除 Windows PowerShell 5.1 支持与回退；启动器仅发现并校验 PowerShell 7+ 稳定版（拒绝 5.1 与 `-preview`/`-rc` 等预览版），未安装 PowerShell 7 时跳过叠加条并写入日志；`overlay/overlay.ps1` 自身在 PowerShell < 7 时以退出码 2 结束。
- **最新稳定版依赖 + 面向未来版本的自动适配接口**：新增 `server/adapters.mjs` 运行时适配器注册表（`id / platform / priority / runtime / baseline / detect(ctx) / buildLaunch(ctx, detection)`）：
  - 启动时探测运行时版本：PowerShell 通过 `pwsh -NoProfile -NonInteractive -Command $PSVersionTable.PSVersion`、macOS 通过 `sw_vers -productVersion`、Linux 通过 `python3` 探针读取 Python / PyGObject / GTK / cairo 版本；Node 运行时基线 ≥ 22。
  - 只接受稳定版并校验最低基线：Windows PowerShell 7、macOS 12+、Linux Python ≥ 3.10 与 GTK ≥ 3.24（X11）。
  - 前向兼容：高于基线的更新稳定版本（如 PowerShell 8、macOS 26、Python 3.16、GTK 3.26、Node 27）自动接受并标记 `forward-compatible`；GTK 4 检测结果会提示通过 `registerOverlayAdapter()` 注册未来适配器，Wayland 会话明确拒绝并提示未来 Wayland 适配器。
  - 未来扩展：`registerOverlayAdapter()` 注册更高优先级适配器即可自动接管；`detect` 失败时按优先级依次回退。
- **跨平台叠加条启动器** `server/overlay.mjs`：按适配器解析结果拉起进程（Windows 仅 PowerShell 7；macOS `/usr/bin/osascript` JXA；Linux `python3`），统一单实例、日志（记录适配器、基线、版本与 `forward-compatible` 标记）与进程生命周期。
- **macOS 12+ 主界面底部叠加条** `overlay/overlay.macos.js`（JXA + Cocoa）：透明、鼠标穿透、非激活 `NSPanel`；`CGWindowListCopyWindowInfo` + `NSWorkspace` 跟踪 Qoder 主窗口与前台状态；实时 3 秒回环 `/stats` 刷新（数据 30 秒无变化后停止实时刷新、保留上次快照并改为 15 秒探活；仅前台可见时请求，非前台取消定时器；任务切换立即拉取一次）；悬停气泡；中英文；深浅主题；启动时自检 macOS ≥ 12。**理论适配，无实机验证。**
- **Linux（X11）主界面底部叠加条** `overlay/overlay.linux.py`（Python 3.10+ + PyGObject GTK 3.24+ + PangoCairo + ctypes X11/Xext）：透明通知窗口、X Shape 鼠标穿透、`_NET_CLIENT_LIST`/`_NET_ACTIVE_WINDOW` 窗口跟踪；实时 3 秒回环 `/stats` 刷新（数据 30 秒无变化后停止实时刷新、保留上次快照并改为 15 秒探活；仅激活可见时请求，非激活取消定时器；任务切换立即拉取一次）；悬停气泡；中英文；深浅主题；Wayland 自动跳过；启动时自检 Python ≥ 3.10 与 GTK ≥ 3.24。**理论适配，无实机验证。**
- **刷新策略与性能控制（`server/refresh-policy.mjs` 为可执行规范，三端脚本镜像）**：
  - 页面合计/列表：每 **60 秒**刷新；页面不可见不轮询；列表快照未变化时只更新时间戳、不重建 DOM，也不重复请求已展开项目的合计。
  - 会话底部实时显示条：每 **3 秒**刷新（`QODER_TOKEN_STATUS_REFRESH_MS`，默认 3000，1000–60000 ms）；服务端 `/stats` 附带 `activityAtMs`（转录 mtime 与数据库 `updated_at` 最大值）；连续 **30 秒**无数据变化（`QODER_TOKEN_STATUS_IDLE_MS`，默认 30000，5000–600000 ms）后停止 3 秒实时刷新并保留上次快照，仅每 **15 秒**探活（`QODER_TOKEN_STATUS_IDLE_PROBE_MS`，默认 15000，5000–300000 ms），检测到新数据立即恢复 3 秒。
  - 显示对应任务组后一次数据：窗口标题或 `sessionId` 变化、或回到 Qoder 前台时立即拉取一次对应会话快照；若会话已静默则只更新这一份数据并保持空闲，不触发 3 秒连刷。Windows 无标题不发 HTTP、未匹配标题仅 15 秒探测一次；非前台/最小化时三端均暂停请求并取消/跳过实时刷新。
  - 其余：窗口跟踪 0.5 秒且仅在几何变化时移动；悬停约 80–100 ms 仅可见时；快照未变化不重绘界面；同会话非强制刷新最短间隔 0.8 秒；连续 3 次失败（活跃约 9 秒）或窗口消失约 15 秒自动退出；静止会话指纹缓存复用。
- **中英双语适配**：新叠加条状态栏文本、悬停说明、日志与文档均支持中 / 英文，随 `/stats` 返回的界面语言自动切换。
- **Linux 路径适配**：应用数据目录支持 `XDG_CONFIG_HOME`；macOS 保持 `~/Library/Application Support/com.qodercn.app.stable`。
- **自适应 UI 补齐（macOS / Linux 理论适配）**：
  - macOS 叠加条：按系统 UI 字体 / `QODER_TOKEN_STATUS_FONT_SCALE` 计算缩放系数（0.78–1.5），字号、条高、图标、圆环、间距、气泡等比缩放；条宽随实测文本自适应，窗口过窄时等比缩小（最低 0.78）并在变宽后恢复；页脚基线默认 32.5pt 可调（不采用需要屏幕录制权限的截屏校准）。
  - Linux 叠加条：读取桌面 GTK 字体族/字号或 `QODER_TOKEN_STATUS_FONT_SCALE` 自适应缩放；窗口宽度自适应同上；新增 **X11 像素页脚自动校准**（`XGetImage` 截取主窗口底部条带并排除叠加条，使用与 Windows 相同的内容带检测算法，连续两次测量一致才应用基线偏移与整体缩放，约 15 秒复检、几何变化立即重检、失败回退默认/上次值；`QODER_TOKEN_STATUS_BOTTOM_OFFSET` 可固定基线并停用自动校准，`QODER_TOKEN_STATUS_LINUX_CALIBRATION=0` 关闭校准）。
  - 中英文适配保持三端完整（共享页面跟随宿主 locale；三叠加条跟随 `/stats.language`，状态文本、悬停气泡、上下文详情、日志均中英切换）。
- **测试补充**：语法检查覆盖 `server/refresh-policy.mjs`（及其他 server 模块）、`overlay/overlay.macos.js`；冒烟测试新增刷新策略状态机（3 秒实时 / 30 秒静默停刷 / 15 秒探活 / 恢复 / 任务切换一次拉取 / 参数钳制）、`/stats` 的 `activityAtMs`、列表未变化不重建 DOM 且不重复请求项目合计、Linux 页脚校准算法合成数据验证（内容带中心 41.5、高度 12 识别）。

| 测试领域 | 结果 |
| --- | --- |
| 静态语法检查（`npm run check`：`server/index.mjs`、`server/stats.mjs`、`server/overlay.mjs`、`server/adapters.mjs`、`server/refresh-policy.mjs`、`app/status.js`、`scripts/smoke.mjs`、`overlay/overlay.macos.js`） | 通过 |
| 协议与页面冒烟测试（`npm run smoke`，含运行时适配器、刷新策略与前向兼容测试） | 通过 |
| Linux 叠加条 Python 语法解析（`ast.parse`） | 通过 |
| 安装包解压自检（`check` + `smoke`） | 通过 |
| macOS 真机 GUI / 行为验证 | **未执行**（理论适配） |
| Linux 真机 GUI / 行为验证 | **未执行**（理论适配） |

## 3. 自动化测试

### 3.1 语法检查

执行 `npm run check`，校验 `server/index.mjs`、`server/stats.mjs`、`server/overlay.mjs`、`server/adapters.mjs`、`server/refresh-policy.mjs`、`app/status.js`、`scripts/smoke.mjs`，并用 `node --check` 对 `overlay/overlay.macos.js`（JXA 脚本）做 JavaScript 语法解析。结果：**通过**。

### 3.2 冒烟测试

执行 `npm run smoke`（合成夹具，不读取真实用户会话数据），覆盖并通过：

| 测试项 | 结果 |
| --- | --- |
| 运行时适配器 — Windows：PowerShell 7.7.1 接受并生成 `overlay.ps1` 启动参数 | 通过 |
| 运行时适配器 — Windows：PowerShell 5.1 拒绝且不再回退到 `powershell.exe` | 通过 |
| 运行时适配器 — Windows：`-preview` 预览版拒绝、PowerShell 8.0.0 稳定版前向兼容接受 | 通过 |
| 运行时适配器 — macOS：macOS 12.7.6 接受、26.1 前向兼容、11.7 拒绝、自定义 `QODER_TOKEN_STATUS_OSASCRIPT` | 通过 |
| 运行时适配器 — Linux：Python 3.12 + GTK 3.24 接受；Python 3.16 / GTK 3.26 前向兼容；Python 3.9 / GTK 3.22 拒绝 | 通过 |
| 运行时适配器 — Linux：仅 GTK 4 时拒绝并提示注册未来 GTK 4 适配器；Wayland 拒绝、`QODER_TOKEN_STATUS_FORCE_X11=1` 放行；无 DISPLAY 拒绝 | 通过 |
| 未来版本自动适配接口：注册更高优先级适配器后自动接管启动命令；未知平台返回未适配 | 通过 |
| Node 运行时：当前 Node 26.15.1 满足 ≥ 22 基线；18 拒绝；22 接受；27 标记前向兼容 | 通过 |
| 刷新策略（`server/refresh-policy.mjs`）：默认页面 60 秒 / 叠加条 3 秒 / 静默 30 秒 / 探活 15 秒；环境变量越界钳制 | 通过 |
| 刷新策略状态机：首次活动会话 3 秒；29 秒未变化仍 3 秒；静默满 30 秒停止实时刷新转 15 秒探活；探活未变化保持空闲；新数据恢复 3 秒 | 通过 |
| 任务切换：切到已静默会话仅一次快照并保持空闲（不连刷）；切到活跃会话回到 3 秒；`statsSignature` 随字段变化 | 通过 |
| `/stats` 返回 `activityAtMs` 与 `lastActivityAt`（合成转录 mtime 驱动） | 通过 |
| 页面刷新：60 秒间隔；列表快照未变化时只更新时间戳，不重建 DOM，也不重复请求已展开项目合计 | 通过 |
| MCP 工具/资源列表与握手（`open_token_status`、global/thread 入口、`token_status_snapshot`、`token_status_sessions`、`token_status_project`） | 通过 |
| 参数校验与错误处理（`sessionId`、`limit`、`projectKey` 非法值） | 通过 |
| 转录解析与指标夹具（轮、步、tok/s、累计 token、缓存命中、上下文占用、单步最大/最小速度、压缩次数） | 通过 |
| 模型信息：解析模型显示名、思考强度、任务中切换模型检测 | 通过 |
| 单会话快照缓存与项目会话列表缓存（静止会话复用上次活跃数据，变化后重算） | 通过 |
| 项目独立汇总：仅统计本项目会话、`输入 + 输出 = 总 Token`、压缩次数累加、不同项目独立 | 通过 |
| 页面握手、首次渲染、深色/浅色切换、错误态、60 秒轮询、隐藏暂停与恢复 | 通过 |
| 全屏列表渲染：项目/会话展开、汇总卡片字段与描述、HTML 转义 | 通过 |
| 会话行模型展示与英文 locale 切换 | 通过 |
| 页面销毁清理（定时器、请求、事件监听） | 通过 |
| `overlay/overlay.ps1` 在 PowerShell 7（pwsh）下语法解析（Windows；不再在 PowerShell 5.1 下运行） | 通过 |
| Linux 叠加条 Python 语法解析与 `analyze_footer_rows` 页脚校准算法合成测试 | 通过 |
| macOS 叠加条 JXA 语法解析（`node --check`；未在 macOS 运行） | 通过 |
| 仅回环地址静态扫描（`server/index.mjs`、`server/stats.mjs`、`server/overlay.mjs`、`server/adapters.mjs`、`app/status.html`、`app/status.js`、`overlay/overlay.ps1`、`overlay/overlay.macos.js`、`overlay/overlay.linux.py`） | 通过 |

### 3.3 安装包自检

将 `dist/qoder-token-status-0.6.0.zip` 解压到全新临时目录后复测：

| 检查项 | 结果 |
| --- | --- |
| 根目录直接包含 `.qoder-plugin/plugin.json`、`.mcp.json`、`server/`（含 `adapters.mjs`、`overlay.mjs`、`refresh-policy.mjs`）、`app/`、`overlay/`（含 `overlay.ps1`、`overlay.macos.js`、`overlay.linux.py`）、`skills/`、`commands/`、`assets/`、`scripts/`、`README.md`、`README.en.md`、`LICENSE`、`package.json` | 通过 |
| 清单名称 `qoder-token-status`、版本 `0.6.0`，`description` 英文 / `descriptionZh` 中文 | 通过 |
| 解压目录内 `npm run check` 与 `npm run smoke` | 通过 |
| 图标 1024×1024、32bpp ARGB PNG（≤100 KB） | 通过 |

## 4. 平台验证状态

| 平台 | 状态 | 说明 |
| --- | --- | --- |
| Windows 10/11 | 已实机验证（v0.5.6 真机 + v0.6.0 回归 check/smoke 与 PS7 语法解析） | 底部叠加条、页面、MCP 服务均可用；v0.6.0 将 Windows 启动逻辑迁移到 `server/adapters.mjs` + `server/overlay.mjs`，**仅支持 PowerShell 7 稳定版**并在本机成功探测到 PowerShell 7.7.1；Windows PowerShell 5.1 被拒绝。刷新策略（3 秒实时 / 30 秒静默停刷 / 15 秒探活 / 任务切换一次拉取 / 非前台不请求）已在 `overlay.ps1` 中同步修改并通过 PowerShell 7 语法解析；本轮未做 Windows 真机点击回归。 |
| macOS 12+ | **理论适配，无实机验证** | 仅完成 `node --check` 语法解析与适配器判定测试；JXA 运行时、Cocoa 窗口层级/透明度、`CGWindowList`/`NSWorkspace` 取值、`NSTask` + `curl` 回环请求、悬停指针换算、页脚基线与中英文文案均未在真机运行确认。 |
| Linux（X11） | **理论适配，无实机验证** | 仅完成 Python 语法解析、页脚校准算法合成测试与适配器判定测试；GTK 3.24+ 透明窗口、X Shape 鼠标穿透、`_NET_*` 窗口跟踪、X11 `XGetImage` 像素截取校准、Pango 中文/英文绘制、悬停气泡、Wayland 跳过逻辑均未在真机运行确认。 |

## 5. 已知限制与未覆盖项

- Windows 叠加条**仅支持 PowerShell 7 稳定版**；未安装 PowerShell 7 或仅安装预览版时自动跳过叠加条并写入日志；`/token-status` 内联卡片与侧栏视图不受影响。
- 运行时版本基线：PowerShell 7、macOS 12+、Python ≥ 3.10、GTK ≥ 3.24（X11）、Node ≥ 22；高于基线的更新稳定版本自动按前向兼容接受，预览版与更低版本被拒绝。
- 刷新策略默认值：插件页面合计/列表 60 秒；叠加条实时 3 秒（`QODER_TOKEN_STATUS_REFRESH_MS`）；任务静默 30 秒停止实时刷新（`QODER_TOKEN_STATUS_IDLE_MS`）；静默后仅 15 秒探活（`QODER_TOKEN_STATUS_IDLE_PROBE_MS`）。静默期间如任务在同一会话中恢复，需等待下一次探活（最多约 15 秒）才会重新进入 3 秒刷新；切换任务/会话与回到前台立即拉取一次。macOS / Linux 定时器重排与等待行为仅在代码与策略层验证，未实机运行。
- macOS / Linux 叠加条未在真机运行；如无法显示，叠加条会自动跳过或退出，`/token-status` 内联卡片与侧栏视图不受影响；可设置 `QODER_TOKEN_STATUS_NO_OVERLAY=1` 显式关闭叠加条。
- macOS 自适应 UI 为系统字体/环境变量/窗口宽度缩放 + 可调基线，不采用需屏幕录制权限的截屏校准；Linux 自适应 UI 含 X11 像素页脚校准与 GTK 字体缩放（Wayland/无抓取能力时回退固定基线 32.5）；两者字体缩放、像素校准与布局重排均未在真机运行，仅在代码与合成算法测试层面验证。
- Linux 叠加条仅支持 X11；Wayland 会话自动跳过。Linux 需系统已有 `python3`（≥ 3.10）、PyGObject（GTK ≥ 3.24）、`python3-cairo`（PangoCairo）与 `libX11`/`libXext`。
- macOS / Linux 没有 Windows 的页头标题检测能力，设置页等非会话页面可能仍显示叠加条；标题仅用于尽量匹配当前会话，匹配不到时显示最近活跃会话。
- macOS / Linux 叠加条在 Qoder 失去前台时隐藏，切回后立即恢复并刷新。
- Windows 端本轮未重新执行真机逐屏点击与无头浏览器渲染检查；v0.6.0 未修改页面 HTML/CSS 结构，但更新了 Windows 叠加条的刷新调度逻辑（已通过 PowerShell 7 语法解析与策略模块测试，尚未真机回归）。
- `tok/s`、缓存命中率、输入/输出拆分、进行中轮次 token 与上下文压缩判断为本地估算/只读解析；已完成轮次总量采用应用数据库真实值。
- 所有统计均在本地只读完成，网络通信仅限 `127.0.0.1` 回环地址，无云端依赖。

## 6. 上架产物清单

| 产物 | 路径 | 说明 |
| --- | --- | --- |
| 插件安装包 | `dist/qoder-token-status-0.6.0.zip` | 300,756 字节，根目录直接包含 `.qoder-plugin/plugin.json` |
| 发布说明 | `docs/release-notes-0.6.0.md` | GitHub Release v0.6.0 使用，列出本次全部修改内容与理论适配标注 |
| 高清图标 | `docs/icon-1024.png` | 1024×1024 PNG（沿用现有图标，未改动） |
| 测试报告 | `TEST-REPORT.md` | 本文件 |
