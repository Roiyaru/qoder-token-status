# Qoder Token 状态栏（qoder-token-status）v0.5.5 测试报告

## 1. 基本信息

| 项目 | 内容 |
| --- | --- |
| 插件名称 | Token 状态栏（`qoder-token-status`） |
| 版本 | 0.5.5 |
| 测试日期 | 2026-12-21 |
| 测试环境 | Windows 11 x64；Qoder CN 0.6.11；Node.js v26.15.1；PowerShell 7.7.1 与 Windows PowerShell 5.1；显示缩放 125%（DPI 120） |
| 测试对象 | `dist/qoder-token-status-0.5.5.zip` |
| 安装包大小 | 228,636 字节 |
| 安装包 SHA-256 | `6a094887c2bcf98830ddbf7060cd60595dfad5d7851fde5039dc6a1c94b97c6c` |
| 高清图标 | `docs/icon-1024.png`（1024×1024，32bpp ARGB PNG，76,227 字节） |
| 图标 SHA-256 | `23a68adf2f25ccb67ca262010cf3088df0b9672892e280822fbdc35311a172e7` |

## 2. 测试结论

**通过。** 静检、冒烟测试、安装包解压自检、真实数据验证、英文页面渲染检查均通过，无阻断或严重缺陷。v0.5.5 主要变更：

- 侧栏插件页面优化为本地项目会话总览（移除顶部当前会话卡片、页面居中）；
- 点击项目标题展开该项目独立汇总，点击任意会话卡片展开该会话自身汇总；
- 新增「上下文压缩次数」模块（项目与会话汇总均含，附描述）；
- 汇总卡片展示 Token 合计/输入/输出（含缓存）、请求次数/步数、平均/最大/最小 tok/s，输出卡片仅说明“模型生成的输出 token”；
- 时间用词统一为“最近活跃”，时间带完整日期并按系统本地时区显示；
- 页面顶部新增数据来源免责声明；
- 页面每分钟刷新、隐藏暂停；叠加条 5 秒刷新；静止会话指纹缓存复用上次活跃数据；
- 修复插件服务重启后叠加条消失（互斥量未释放导致新实例退出）；
- 完整中英文界面，跟随 Qoder 界面语言切换，英文 UI 自适应换行不截断不重叠。

| 测试领域 | 结果 |
| --- | --- |
| 静态语法检查（`npm run check`） | 通过 |
| 协议与页面冒烟测试（`npm run smoke`） | 通过 |
| 安装包解压自检（`check` + `smoke`） | 通过 |
| 真实本地数据与语言检测验证 | 通过 |
| 英文页面渲染与自适应检查（无头浏览器） | 通过 |

## 3. 自动化测试

### 3.1 语法检查

执行 `npm run check`，校验 `server/index.mjs`、`server/stats.mjs`、`app/status.js`、`scripts/smoke.mjs` 语法。结果：**通过**。

### 3.2 冒烟测试

执行 `npm run smoke`（全部使用临时合成夹具，不读取真实用户会话数据），覆盖并通过：

| 测试项 | 结果 |
| --- | --- |
| MCP 工具/资源列表与握手（`open_token_status`、global/thread 入口、`token_status_snapshot`、`token_status_sessions`、`token_status_project`） | 通过 |
| 参数校验与错误处理（含 `sessionId`、`limit`、`projectKey` 非法值） | 通过 |
| 转录解析与指标夹具（轮、步、tok/s、累计 token、缓存命中、上下文占用、单步最大/最小速度、压缩次数） | 通过 |
| 单会话快照缓存：首次计算、未变化复用上次数据（`cached: true` 且 `updatedAt` 不变）、变化后重算 | 通过 |
| 项目会话列表：项目分组、活跃/未活跃、`limit`、静止会话缓存、其他会话变化不影响静止会话 | 通过 |
| 项目独立汇总：仅统计该项目会话、`输入 + 输出 = 总 Token`、压缩次数累加、不同项目独立 | 通过 |
| 页面握手、首次渲染、深色/浅色切换、错误态 | 通过 |
| 页面轮询 60,000 ms、隐藏暂停、恢复可见后刷新 | 通过 |
| 全屏列表渲染：项目/会话展开、汇总卡片字段与描述、HTML 转义 | 通过 |
| 输出卡片无“输出缓存”文案，显示“模型生成的输出 token” | 通过 |
| 时间用词统一为“最近活跃 YYYY-MM-DD HH:MM:SS”，页头“更新于”带日期 | 通过 |
| 英文 locale 切换：页面标题、免责声明、列表、徽章、汇总卡片全部切换英文且中文 UI 标签消失 | 通过 |
| 页面销毁清理（定时器、请求、事件监听） | 通过 |
| `overlay/overlay.ps1` 在 PowerShell 7 与 Windows PowerShell 5.1 下语法解析 | 通过 |
| 仅回环地址静态扫描（运行时代码不引用非回环网络地址） | 通过 |

### 3.3 安装包自检

将 `dist/qoder-token-status-0.5.5.zip` 解压到全新临时目录后复测：

| 检查项 | 结果 |
| --- | --- |
| 根目录直接包含 `.qoder-plugin/plugin.json`、`.mcp.json`、`server/`、`app/`、`overlay/`、`skills/`、`commands/`、`assets/`、`scripts/`、`README.md`、`LICENSE`、`package.json` | 通过 |
| 清单名称 `qoder-token-status`、版本 `0.5.5`，`description` 英文 / `descriptionZh` 中文 | 通过 |
| 解压目录内 `npm run check` 与 `npm run smoke` | 通过 |
| 图标 1024×1024、32bpp ARGB PNG，76,227 字节（≤100 KB） | 通过 |

## 4. 真实数据与渲染验证

| 验证项 | 结果 |
| --- | --- |
| 本机真实数据调用 `listProjectSessions` / `getProjectStats` / `getSessionStats` | 通过；输入 + 输出 = 总 Token，压缩字段存在（当前本地数据为 0），项目汇总与缓存命中正常 |
| 界面语言检测：真实环境默认识别为 `zh`；模拟 Qoder `loop.language = en` 识别为 `en`；`QODER_TOKEN_STATUS_LANG` 覆盖生效 | 通过 |
| 英文页面渲染检查（无头浏览器，1440×1100，深色）：标题、免责声明、项目/会话汇总卡片、压缩次数卡片、状态标签、时间格式 | 通过；副文案自动换行，无截断、无重叠 |
| 中文页面渲染检查：顶部无当前会话卡片、列表居中、汇总卡片样式一致 | 通过 |
| 叠加条修复：清理卡死旧进程后新叠加条正常启动并显示；旧实例断开后 3 次失败即退出、新实例最长等待 30 秒接手（逻辑检查 + PowerShell 语法解析通过） | 通过 |

## 5. 已知限制与未覆盖项

- 主窗口底部叠加条仅支持 Windows；macOS / Linux 自动跳过叠加条，仍可使用 `/token-status` 内联卡片与侧栏视图。
- 本轮实机验证为单显示器 125% 缩放环境；多显示器混合 DPI、150% / 200% 缩放、高对比度模式未逐项实机验证。
- 英文界面已通过无头浏览器渲染核对，未在英文版 Qoder 客户端中逐屏实机点击验证。
- `tok/s`、缓存命中率、输入/输出拆分与进行中轮次的 token 为本地估算；已完成轮次总量采用应用数据库真实值。
- 上下文压缩次数依赖应用数据库 `chat_session_messages.is_compaction_boundary` 字段（当前 Qoder CN 0.6.11 存在），旧版本缺失时降级为 0。
- 所有统计均在本地只读完成，网络通信仅限 `127.0.0.1` 回环地址，无云端依赖。

## 6. 上架产物清单

| 产物 | 路径 | 说明 |
| --- | --- | --- |
| 插件安装包 | `dist/qoder-token-status-0.5.5.zip` | 228,636 字节，根目录直接包含 `.qoder-plugin/plugin.json` |
| 发布说明 | `docs/release-notes-0.5.5.md` | GitHub Release v0.5.5 使用，列出本次全部修改内容 |
| 高清图标 | `docs/icon-1024.png` | 1024×1024 PNG，76,227 字节（≤100 KB） |
| 图标副本 | `assets/icon-1024.png`、`docs/icon.png` | 与 `docs/icon-1024.png` 一致 |
| 测试报告 | `TEST-REPORT.md` | 本文件 |
