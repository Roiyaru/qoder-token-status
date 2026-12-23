## Qoder Token 状态栏 v0.6.2

进程生命周期与启动保护：插件服务进程随 Qoder 退出自动结束（连同叠加条进程），并延迟拉起叠加条，避免 Qoder 启动阶段资源竞争。

### 修改

- **硬生命周期**：MCP 服务监听 stdin `end/close`、stdout 错误与 `SIGTERM/SIGINT/SIGHUP`，并每 2 秒检查父进程存活（`process.ppid`）；Qoder 关闭后服务进程立即退出，`exit` 钩子同步结束由它拉起的叠加条进程，无需手动关闭或重载。
- **启动保护**：叠加条改为插件服务启动后延迟约 6 秒再拉起（`QODER_TOKEN_STATUS_STARTUP_DELAY_MS` 可调整，默认 6000ms），等待 Qoder 主程序加载完成后再启动叠加层，降低启动瞬间的 CPU / 资源占用。
- **叠加条退出兜底**：叠加条自身的 Qoder 窗口检测与 HTTP 失联退出逻辑保留，服务被强杀时也会自动退出。
- 其余功能与 v0.6.1 一致。

### 验证

- `npm run check`、`npm run smoke` 通过；PowerShell 7 解析通过。
- 模拟父进程关闭 stdin：`qoder-token-usage` 与 `qoder-token-status` 服务均在约 0.3 秒内退出（退出码 0）。

### 安装 / Install

下载下方 `qoder-token-status-0.6.2.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.2.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
