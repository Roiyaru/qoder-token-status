## Qoder Token 状态栏 v0.6.4

修复 Windows 叠加条窗口被 Qoder 主窗口遮挡而看不见的问题。

### 修复

- **置顶状态**：叠加条与悬停气泡改由 WPF `Topmost = true` 维护 `WS_EX_TOPMOST`，不再仅依赖 `SetWindowPos(HWND_TOPMOST)` 单次置顶；后者在窗口隐藏/显示切换后可能丢失置顶标志，导致叠加条虽处于 `Visible` 状态却仍被主窗口覆盖。
- **校准阈值**：内容带最小峰值比例由 `0.03` 下调至 `0.02`，降低采样列数变化时的临界失败概率。
- 其余功能与 v0.6.3 一致。

### 验证

- 实机日志：`startup gate: qoder ready` → `calib detected: rowCenterDip=32.6 bandDip=12.8 peak=47~51` → `show overlay`，每 15 秒校准持续通过。
- 窗口扩展样式确认 `WS_EX_TOPMOST` 持续置顶，实机抓屏可见叠加条正常渲染。
- `npm run check`、`npm run smoke`、PowerShell 7 语法解析通过。

### 安装 / Install

下载下方 `qoder-token-status-0.6.4.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.4.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
