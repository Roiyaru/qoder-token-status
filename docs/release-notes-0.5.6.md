## Qoder Token 状态栏 v0.5.6

本次更新在单个会话数据行中展示模型名称与思考强度，并完整支持中英文。

### 新增与优化

- **会话行显示模型与思考强度**：在每个本地项目会话的上下文占用百分比右侧，显示当前实际工作模型名称与思考强度（如 `DeepSeek-V4.1-Flash-1214 高`），样式对齐 Qoder 模型选择器，不包含闪电图标。
- **以 Qoder 实际显示为准**：模型显示名优先读取 Qoder 本地模型目录与界面文案缓存（`dynamic-texts.json` / BYOK 模型元数据），与 Qoder 客户端显示保持一致；思考强度从会话运行时配置、模型偏好与模型能力列表解析（`high` → 高 / High、`max` → 最大 / Max、`xhigh` → 超高 / Extra High、`medium` → 中 / Medium、`low` → 低 / Low 等）。
- **最新工作模型与切换提示**：若任务过程中切换过模型，始终以最新实际工作模型为准，并在后方附带「任务过程中曾切换过模型」提示；不记录切换次数与每次切换的模型明细。
- **仅在单会话数据中展示**：顶部项目汇总卡片不展示模型信息，避免跨会话汇总产生额外统计开销。
- **完整中英文**：模型信息、思考强度标签、切换提示均随 Qoder 界面语言切换中文 / 英文；英文界面自动换行，不截断、不重叠。

### 安装 / Install

下载下方的 `qoder-token-status-0.5.6.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.5.6.zip` below and import it as a local plugin ZIP in Qoder CN.
