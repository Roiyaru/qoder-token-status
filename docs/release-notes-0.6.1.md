## Qoder Token 状态栏 v0.6.1

本次更新为 Windows 主界面底部叠加条的稳定性修复，重点解决 Qoder 主进程周期性卡死（无响应 60–77 秒）问题。

### 根因

- `overlay/overlay.ps1` 通过跨进程 `UIAutomation` 读取 Qoder 主窗口文本（会话标题），在 Qoder 主窗口消息泵繁忙时会互相等待直到超时，直接阻塞 Qoder 主进程事件循环；Windows WER 报告显示 `AppHangXProcB1` 等待 `pwsh.exe`。
- 叠加层窗口通过 `WindowInteropHelper.Owner = QoderHwnd` 设置为 Qoder 主窗口的跨进程 owned window，进一步放大跨进程窗口消息同步等待风险。
- 定时器内使用同步 `WebClient.DownloadString` 请求本地 `/stats`，超时期间阻塞叠加层 UI 线程。
- 单实例互斥等待最长 30 秒，旧实例失联退出期间新实例排队并反复记录 `another overlay instance is active; exit`。

### 修复

- **移除跨进程 UI Automation**：不再加载 `UIAutomationClient` / `UIAutomationTypes`，不再跨进程读取 Qoder 窗口文本；叠加层直接向本地 `/stats` 请求最近活跃会话。
- **移除跨进程 Owner**：不再设置 `Owner = QoderHwnd`，叠加层与气泡改为 `HWND_TOPMOST` 无激活工具窗口，并仅当 Qoder 位于前台时显示；切到其他应用立即隐藏。
- **异步 HTTP**：使用 `HttpClient`（禁用代理）异步拉取 `/stats`，2 秒取消；`DispatcherTimer` 轮询完成任务，不再同步阻塞下载。
- **会话页面判断**：继续使用页脚像素校准（`Get-FooterCalibration`）判断是否处于会话页面，校准成功才显示状态条，非会话页面/设置页隐藏。
- **单实例与退出**：互斥量等待由约 30 秒缩短为约 4 秒；请求失败后定时器切到 1 秒重试，连续 3 次失败立即退出，避免多实例堆积。
- **打包与发布**：新增 `scripts/package.mjs`，`npm run package` 生成 `dist/qoder-token-status-0.6.1.zip` 与 `dist/SHA256SUMS.txt`。

### 验证

- `npm run check` 通过；`npm run smoke` 通过；PowerShell 7 解析 `overlay.ps1` 通过。
- 已在本机 Windows 替换旧叠加层进程（旧 PID 5524）并启动新版叠加层验证：页脚校准成功、状态条正常显示、CPU 占用稳定、日志无异常。
- 说明：macOS / Linux 叠加条仍为理论适配，无实机测试；本次修复仅涉及 Windows `overlay.ps1`。

### 安装 / Install

下载下方的 `qoder-token-status-0.6.1.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.1.zip` below and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
