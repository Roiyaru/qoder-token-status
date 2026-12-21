## Qoder Token 状态栏 v0.6.0

本次更新为 Qoder 三端补齐主界面底部叠加条：在已实机验证的 Windows 之外，新增 **macOS** 与 **Linux** 适配（均为**理论适配，标注无实机验证**），统一为“仅最新稳定版依赖 + 面向未来版本的自动适配接口”，保持全程本地只读不联网、完整中英文双语。

### 新增与优化

- **Windows 叠加条仅支持 PowerShell 7**：移除 Windows PowerShell 5.1 支持与回退，未安装 PowerShell 7（`pwsh` 稳定版）时自动跳过叠加条并写入日志；预览版（`-preview`/`-rc` 等）不会被选用。叠加条脚本自身也会拒绝 PowerShell 7 以下版本。
- **最新稳定版依赖 + 未来版本自动适配接口**：新增 `server/adapters.mjs` 运行时适配器注册表（`id / platform / priority / runtime / baseline / detect / buildLaunch`），启动时探测运行时版本，只接受稳定版并校验最低基线（PowerShell 7、macOS 12+、Python ≥ 3.10、GTK ≥ 3.24、Node ≥ 22）；高于基线的更新稳定版本（如 PowerShell 8、Python 3.16、GTK 3.26、macOS 26）自动按前向兼容接受并在日志标记 `forward-compatible`；GTK 4 / 原生 Wayland 等未来运行时可通过 `registerOverlayAdapter()` 注册更高优先级适配器自动接管，无需改动启动器与调用方。
- **macOS 主界面底部叠加条（理论适配，无实机验证）**
  - 使用 macOS 12+ 自带的稳定版 `/usr/bin/osascript`（JXA + Cocoa ObjC 桥接）实现，零第三方依赖、无需 `npm/pip` 安装、不联网。
  - 创建透明、鼠标穿透、不抢焦点的非激活 `NSPanel`（悬浮层级，可跟随所有桌面/全屏空间），停靠在 Qoder 主窗口底部中间。
  - 通过 `CGWindowListCopyWindowInfo` 定位主窗口、`NSWorkspace` 判断前台；Qoder 在前台且主窗口可见时按 3 秒实时读取回环 `/stats`（数据 30 秒无变化后停止实时刷新、保留上次快照并改为 15 秒探活），切到其他应用或最小化时隐藏、暂停请求并取消定时器；任务/会话标题变化时立即拉取一次对应任务快照。无需辅助功能/屏幕录制权限。
  - 悬停说明气泡、深浅主题与中英文文案跟随 `/stats` 数据；自适应 UI：按系统 UI 字体 / `QODER_TOKEN_STATUS_FONT_SCALE` 缩放字号、条高、图标、圆环、间距与气泡，条宽随文本自适应，窗口过窄时等比缩小并在变宽后恢复；页脚基线默认 32.5pt 可调（不采用需要屏幕录制权限的截屏校准）。
- **Linux 主界面底部叠加条（理论适配，无实机验证）**
  - 仅支持 X11 会话；使用系统自带的 Python ≥ 3.10 + PyGObject（GTK ≥ 3.24）+ PangoCairo + `libX11`/`libXext`（ctypes），不执行任何包安装、不联网；低于基线版本或 Wayland 会话自动跳过叠加条并写入原因（内联卡片与侧栏视图照常可用）。
  - 创建透明、无边框、不抢焦点的通知窗口，以 X11 Shape 扩展设置空输入区域实现鼠标穿透；通过 `_NET_CLIENT_LIST`/`WM_CLASS`/`_NET_WM_NAME`/`_NET_ACTIVE_WINDOW` 定位 Qoder 主窗口并在其激活可见时停靠到底部中间。
  - 同样仅在前台可见时按 3 秒实时读取回环 `/stats`（数据 30 秒无变化后停止实时刷新、保留上次快照并改为 15 秒探活），切走/最小化即隐藏、暂停请求并取消定时器；窗口标题变化时立即拉取一次对应任务快照；自适应 UI：读取桌面 GTK 字体族/字号或 `QODER_TOKEN_STATUS_FONT_SCALE` 缩放全部尺寸，条宽自适应并在窗口过窄时等比缩小/变宽恢复，另用 X11 `XGetImage` 截取主窗口底部条带自动校准页脚基线偏移与整体缩放（连续两次测量一致才应用，约 15 秒复检，失败回退默认 32.5；`QODER_TOKEN_STATUS_BOTTOM_OFFSET` 可固定基线并停用自动校准，`QODER_TOKEN_STATUS_LINUX_CALIBRATION=0` 可关闭）；悬停说明气泡、深浅主题与中英文文案跟随 `/stats` 数据。
- **跨平台叠加条启动器**：`server/overlay.mjs` 调用适配器解析结果拉起进程（Windows 仅 PowerShell 7；macOS `osascript -l JavaScript`；Linux `python3`），统一单实例、进程生命周期、回环端口回退与诊断日志（系统临时目录 `qoder-token-status-overlay.log`，自动截断 ≤256 KB，记录适配器、运行时基线与版本）。
- **数据刷新频率与性能控制（不刷新无意义数据）**：
  - 会话底部实时显示条：实时数据每 **3 秒**刷新（`QODER_TOKEN_STATUS_REFRESH_MS`，默认 3000，1000–60000 ms）；窗口跟踪每 0.5 秒且仅在位置变化时移动；悬停检测约 80–100 ms 仅可见时执行；快照未变化时不重绘界面。
  - 任务静默停刷：服务端 `/stats` 返回 `activityAtMs`（转录 mtime 与数据库 `updated_at` 最大值）；叠加条按快照指纹跟踪，连续 30 秒（`QODER_TOKEN_STATUS_IDLE_MS`，默认 30000，5000–600000 ms）无变化后停止 3 秒实时刷新并保留上次快照，仅以 15 秒（`QODER_TOKEN_STATUS_IDLE_PROBE_MS`，默认 15000，5000–300000 ms）低频探活，检测到新数据立即恢复 3 秒刷新。
  - 显示对应任务组后一次数据：切换到另一任务/会话（窗口标题或 `sessionId` 变化）或回到 Qoder 前台时立即拉取一次对应快照；若会话已静默则只更新这一份数据并保持空闲，不触发 3 秒连刷。Windows 无标题时不发 HTTP、非会话页面标题每 15 秒才探测一次；三端在非前台/最小化时暂停请求并取消刷新定时器。
  - 插件界面合计数：内联卡片与侧栏项目会话列表按 **60 秒**刷新；页面不可见时不轮询；列表快照未变化时只更新时间戳、不重建 DOM，也不重复请求已展开项目的合计（合计仅在展开或列表变化时刷新）。
  - 服务端继续按指纹缓存静止会话快照；叠加条非强制刷新最短间隔 0.8 秒；连续 3 次失败（活跃约 9 秒）或 Qoder 窗口消失约 15 秒后叠加条自行退出。
  - 新增 `server/refresh-policy.mjs` 作为三端与页面的刷新策略可执行规范，冒烟测试覆盖 3 秒/30 秒/15 秒与任务切换状态机。
- **中英双语适配**：新增的 macOS / Linux 叠加条状态栏文本、悬停说明、错误回退与文档均完整支持中文 / 英文，随 `/stats` 返回的界面语言自动切换；README、SKILL、命令说明同步更新中英双语。
- **Linux 路径适配**：应用数据目录支持 `XDG_CONFIG_HOME`（默认 `~/.config/com.qodercn.app.stable`）；macOS 保持 `~/Library/Application Support/com.qodercn.app.stable`。
- **测试补充**：语法检查加入 `server/adapters.mjs`、`server/overlay.mjs` 与 `overlay/overlay.macos.js`；冒烟测试新增三端运行时适配器判定（拒绝 PowerShell 5.1 / 预览版 / 低于基线的 Python 与 GTK、GTK 4 提示、Wayland 跳过、未来稳定版本前向兼容、注册更高优先级适配器的未来版本扩展接口）、Linux 叠加条 Python 语法解析（本机有 Python 3 时）与循环地址网络边界扫描（覆盖全部运行时文件）。

### 已知限制

- macOS / Linux 叠加条为**理论适配，未在对应系统实机运行验证**（仅完成静态语法检查、适配器判定与本机可执行部分的冒烟测试）；窗口层级、透明渲染、鼠标穿透、悬停气泡与页脚对齐需在真机确认。
- Windows 叠加条**仅支持 PowerShell 7 稳定版**，Windows PowerShell 5.1 已移除且会被显式拒绝；未安装 PowerShell 7 时将跳过叠加条（内联卡片与侧栏视图不受影响）。
- macOS 自适应 UI 仅按系统字体/环境变量/窗口宽度缩放，不采用需屏幕录制权限的截屏页脚校准（页脚基线默认 32.5pt 可调）；Linux 具备 X11 像素页脚自动校准与 GTK 字体缩放，Wayland 或抓取失败时回退固定基线；两端均需实机确认。
- Linux 叠加条仅支持 X11；Wayland 会话自动跳过。Linux 缺少 PyGObject/GTK 3/pycairo 时叠加条自动跳过，内联卡片与侧栏视图不受影响。
- macOS / Linux 没有 Windows 的页头标题检测能力：叠加条在 Qoder 前台且主窗口可见时显示，设置页等非会话页面可能仍会显示叠加条；标题仅用于尽量匹配当前会话，匹配不到时显示最近活跃会话。

### 安装 / Install

下载下方的 `qoder-token-status-0.6.0.zip`，在 Qoder CN（Windows / macOS / Linux）的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.0.zip` below and import it as a local plugin ZIP in Qoder CN (Windows / macOS / Linux), then reload the plugin or restart Qoder.
