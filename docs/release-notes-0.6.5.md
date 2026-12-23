## Qoder Token 状态栏 v0.6.5

修复切换会话后叠加条数据更新滞后、短时间停留在上一个会话的问题。

### 修复

- **快速切换信号**：Qoder 渲染日志中的 `ChatSession` 事件在切换会话后约 0.4 秒即落盘，而 Local Storage 的 `lastRoute.v1` 写入约有 5 秒延迟；插件服务新增渲染日志快速路径，优先读取当前会话 ID 并校验会话文件存在，信号不可用时回退 `lastRoute.v1`。
- **即时拉取**：Windows 叠加条的切换指纹纳入最新 `renderer.log` 的大小与修改时间，事件落盘后立即触发一次 `/stats`；路由变化触发的请求若正在传输则保留旧指纹并在下个周期重试，避免丢失切换信号。
- 其余功能与 v0.6.4 一致。

### 验证

- 实测点击切换会话：`renderer.log` 事件在约 0.4 秒内出现，`lastRoute.v1` 约 5.1 秒后才写入；新逻辑在事件出现后即返回新会话。
- 夹具验证：渲染日志 hint 优先于旧 `lastRoute`，日志缺失或格式不符时回退 `lastRoute` 正常。
- `npm run check`、`npm run smoke`、PowerShell 7 语法解析通过。

### 安装 / Install

下载下方 `qoder-token-status-0.6.5.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.5.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
