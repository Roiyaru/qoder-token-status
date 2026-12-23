## Qoder Token 状态栏 v0.6.3

修复 Windows 主界面底部叠加条在 Qoder CN 0.6.11 上不显示的问题：启动闸门始终超时、页脚校准误判。

### 修复

- **启动闸门**：改为只等待 Qoder 主窗口就绪（可见、未最小化、消息泵未挂起、进程启动 ≥10 秒），不再依赖全宽像素校准与前台状态；叠加条显示前仍由自身校准决定是否显示，未检测到页脚时保持隐藏。
- **页脚校准**：内容带判定阈值与采样列数解耦（`0.08` → `0.03`），避免全宽采样或排除叠加条区域后阈值高于实际内容峰值；同时裁掉窗口右侧 96dip 角落区域，避免新版 Qoder 右下角帮助按钮与页脚文字行纵向重叠导致内容带高度超出阈值而校准失败。
- **macOS**：叠加条补齐心跳上报与启动闸门，与 v0.6.2 服务端巡检 / 启动保护保持一致（理论适配，未实机验证）。
- 其余功能与 v0.6.2 一致。

### 验证

- 用实机截图离线复算校准：`rowCenterDip≈32.7`、`bandDip≈12.8`、峰值 52，与修复前正常日志一致。
- 实机日志：`startup gate: qoder ready` → `timers started`，叠加条进程存活并持续写心跳。
- `npm run check`、`npm run smoke`、PowerShell 7 语法解析通过。

### 安装 / Install

下载下方 `qoder-token-status-0.6.3.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.3.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
