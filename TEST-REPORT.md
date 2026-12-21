# Qoder Token 状态栏（qoder-token-status）v0.5.6 测试报告

## 1. 基本信息

| 项目 | 内容 |
| --- | --- |
| 插件名称 | Token 状态栏（`qoder-token-status`） |
| 版本 | 0.5.6 |
| 测试日期 | 2026-12-21 |
| 测试环境 | Windows 11 x64；Qoder CN 0.6.11；Node.js v26.15.1；PowerShell 7.7.1 与 Windows PowerShell 5.1；显示缩放 125%（DPI 120） |
| 测试对象 | `dist/qoder-token-status-0.5.6.zip` |
| 安装包大小 | 231,423 字节 |
| 安装包 SHA-256 | `b60eb7c8ce242e9a84bf2007c674189ab012dfd7bc49c9d1868c3e1a04780df0` |
| 高清图标 | `docs/icon-1024.png`（1024×1024，32bpp ARGB PNG，76,227 字节） |
| 图标 SHA-256 | `23a68adf2f25ccb67ca262010cf3088df0b9672892e280822fbdc35311a172e7` |

## 2. 测试结论

**通过。** 语法检查、冒烟测试、安装包解压自检、真实数据模型解析验证、中英文页面渲染检查均通过。v0.5.6 在 v0.5.5 基础上新增：

- 每个会话行的上下文占用百分比右侧显示当前实际工作模型名称与思考强度（如 `DeepSeek-V4.1-Flash-1214 高`），不含闪电图标；
- 模型显示名以 Qoder 客户端显示为准（读取 Qoder 本地模型目录 `byok_model_capability_metadata` / `byok_model_profiles` 与界面文案缓存 `dynamic-texts.json`）；
- 思考强度按会话运行时配置、模型偏好与模型能力列表解析，并随界面语言本地化（高/High、最大/Max、超高/Extra High、中/Medium、低/Low 等）；
- 任务过程中切换过模型时，以最新实际工作模型为准并附带「任务过程中曾切换过模型 / Model switched during this task」提示，不记录切换次数与明细；
- 项目级汇总卡片不显示模型信息，仅在单会话数据行展示；
- 中英文界面完整适配，英文自动换行不截断不重叠。

| 测试领域 | 结果 |
| --- | --- |
| 静态语法检查（`npm run check`） | 通过 |
| 协议与页面冒烟测试（`npm run smoke`） | 通过 |
| 安装包解压自检（`check` + `smoke`） | 通过 |
| 真实本地数据模型解析验证 | 通过 |
| 中文 / 英文页面渲染与自适应检查（无头浏览器） | 通过 |

## 3. 自动化测试

### 3.1 语法检查

执行 `npm run check`，校验 `server/index.mjs`、`server/stats.mjs`、`app/status.js`、`scripts/smoke.mjs` 语法。结果：**通过**。

### 3.2 冒烟测试

执行 `npm run smoke`（合成夹具，不读取真实用户会话数据），覆盖并通过：

| 测试项 | 结果 |
| --- | --- |
| MCP 工具/资源列表与握手（`open_token_status`、global/thread 入口、`token_status_snapshot`、`token_status_sessions`、`token_status_project`） | 通过 |
| 参数校验与错误处理（`sessionId`、`limit`、`projectKey` 非法值） | 通过 |
| 转录解析与指标夹具（轮、步、tok/s、累计 token、缓存命中、上下文占用、单步最大/最小速度、压缩次数） | 通过 |
| 模型信息：解析模型显示名、思考强度、任务中切换模型检测（`modelSwitched: true`）、未切换为 `false` | 通过 |
| 单会话快照缓存与项目会话列表缓存（静止会话复用上次活跃数据，变化后重算） | 通过 |
| 项目独立汇总：仅统计本项目会话、`输入 + 输出 = 总 Token`、压缩次数累加、不同项目独立 | 通过 |
| 页面握手、首次渲染、深色/浅色切换、错误态、60 秒轮询、隐藏暂停与恢复 | 通过 |
| 全屏列表渲染：项目/会话展开、汇总卡片字段与描述、HTML 转义 | 通过 |
| 会话行模型展示：模型名 + 思考强度 + 切换提示；不含闪电图标；项目合计卡片无模型字段 | 通过 |
| 时间用词统一为“最近活跃 YYYY-MM-DD HH:MM:SS”，页头“更新于”带日期 | 通过 |
| 英文 locale 切换：标题、免责声明、列表、徽章、汇总卡片、模型强度与切换提示全部英文且不残留中文 UI 标签 | 通过 |
| 页面销毁清理（定时器、请求、事件监听） | 通过 |
| `overlay/overlay.ps1` 在 PowerShell 7 与 Windows PowerShell 5.1 下语法解析 | 通过 |
| 仅回环地址静态扫描（运行时代码不引用非回环网络地址） | 通过 |

### 3.3 安装包自检

将 `dist/qoder-token-status-0.5.6.zip` 解压到全新临时目录后复测：

| 检查项 | 结果 |
| --- | --- |
| 根目录直接包含 `.qoder-plugin/plugin.json`、`.mcp.json`、`server/`、`app/`、`overlay/`、`skills/`、`commands/`、`assets/`、`scripts/`、`README.md`、`LICENSE`、`package.json` | 通过 |
| 清单名称 `qoder-token-status`、版本 `0.5.6`，`description` 英文 / `descriptionZh` 中文 | 通过 |
| 解压目录内 `npm run check` 与 `npm run smoke` | 通过 |
| 图标 1024×1024、32bpp ARGB PNG，76,227 字节（≤100 KB） | 通过 |

## 4. 真实数据与渲染验证

| 验证项 | 结果 |
| --- | --- |
| 本机真实数据会话模型解析 | 通过：当前会话解析为 `DeepSeek-V4.1-Flash-1214`，思考强度 `high`，检测到任务中切换过模型（`modelSwitched: true`）；历史会话解析为 `DeepSeek-Flash` |
| 界面语言检测：真实环境默认识别为 `zh`；模拟 `loop.language = en` 识别为 `en` | 通过 |
| 中文页面渲染检查（无头浏览器）：会话行在上下文百分比后显示模型名 + 「高」+「任务过程中曾切换过模型」胶囊标签；无闪电图标；项目汇总卡片不显示模型 | 通过 |
| 英文页面渲染检查（无头浏览器）：`DeepSeek-V4.1-Flash-1214 High` + `Model switched during this task`；卡片与列表自动换行，无截断、无重叠 | 通过 |
| 叠加条与页面稳定显示（项目汇总、会话自身汇总、压缩次数、时间格式、免责声明） | 通过 |

## 5. 已知限制与未覆盖项

- 主窗口底部叠加条仅支持 Windows；macOS / Linux 自动跳过叠加条，仍可使用 `/token-status` 内联卡片与侧栏视图。
- 思考强度优先取会话运行时配置与模型偏好；本地数据未记录时回退到模型能力列表中的首个强度（如 `high`），极少数自定义 BYOK 模型可能无法准确还原用户手动选择的强度。
- 模型显示名依赖 Qoder 本地模型目录与界面文案缓存；无法解析时按模型标识格式化显示。
- 本轮实机验证为单显示器 125% 缩放环境；英文界面已通过无头浏览器核对，未在英文版 Qoder 客户端逐屏实机点击。
- `tok/s`、缓存命中率、输入/输出拆分、进行中轮次 token 与上下文压缩判断为本地估算/只读解析；已完成轮次总量采用应用数据库真实值。
- 所有统计均在本地只读完成，网络通信仅限 `127.0.0.1` 回环地址，无云端依赖。

## 6. 上架产物清单

| 产物 | 路径 | 说明 |
| --- | --- | --- |
| 插件安装包 | `dist/qoder-token-status-0.5.6.zip` | 231,423 字节，根目录直接包含 `.qoder-plugin/plugin.json` |
| 发布说明 | `docs/release-notes-0.5.6.md` | GitHub Release v0.5.6 使用，列出本次全部修改内容 |
| 高清图标 | `docs/icon-1024.png` | 1024×1024 PNG，76,227 字节（≤100 KB） |
| 图标副本 | `assets/icon-1024.png`、`docs/icon.png` | 与 `docs/icon-1024.png` 一致 |
| 测试报告 | `TEST-REPORT.md` | 本文件 |
