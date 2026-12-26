## Qoder Token 状态栏 v0.6.9

优化全屏会话列表页面：将「团队协作」产生的主会话与成员会话聚合为一个带左侧同色竖向色带的协作组，并在主会话顶部显示「多模型协作会话」；同时完善页面英文文案与英文/窄屏自适应样式。

### 改动

- **数据层（`server/stats.mjs`）**：
  - 新增并导出纯函数 `parseTeamContext(extraJson)`：从 `chat_sessions.extra_json` 的 `discussionTeamContext` 安全解析展示字段 `teamId / teamRole / teamName / teamMemberName / teamMemberRole`；仅当 `discussionTeamId` 为非空字符串时返回，未知 `role` 置 `null`（`leader` 准确识别），字符串 `trim` 并截断至 ≤128 字符；`lastUsedAgent.agentId` 匹配 `presentation.members[].id` 取成员名，匹配不到时主会话回退 `presentation` 中 `role=leader` 的成员；不返回 `leaderInstructions`、`memberIds`、agent profile 原始 ID 等内部内容；损坏 JSON、字段缺失或类型错误安全返回 `null`。
  - `readAppDbFrom` 查询 `chat_sessions` 增加 `extra_json`（旧库无该列时自动回退原查询），团队字段写入 `emptyAppDb` / 统计结果；`buildSessionStats` 返回五个团队字段；`listProjectSessions` 的会话摘要带上这些字段（无 App DB 的 fallback 为 `null`）。
  - 列表摘要缓存 fingerprint 与 `getSessionStats` 单会话 fingerprint 均加入团队展示元数据（不把完整 `extra_json` 放入 key），团队信息变化时自动失效重算。
- **页面分组与样式（`app/status.js` / `app/status.html`）**：
  - `renderList()` 在每个项目分组内按非空 `teamId` 聚类：同团队会话抽出并放在该团队首次出现的位置，主会话（`teamRole === "leader"`）排第一，其余成员保持原有相对顺序，普通会话保持原有相对顺序；单会话团队或缺少团队字段的会话按普通单卡片渲染，不套协作组。
  - 协作组使用 `.team-group` 容器包裹主会话、成员会话及各自展开的 `.session-detail`；左侧以 `var(--accent)` 3px 圆角竖向色带贯穿整组，卡片相对色带右缩进 16px，组内卡片间距 8px，组后间距 16px；不影响既有点击/键盘展开、hover/focus 与明细布局。
  - 主会话 `.session-top` 之上新增紧凑协作组标题：中文精确为「多模型协作会话」，英文为「Multi-model collaboration session」；附带团队名与组内会话数（`编程开发 · 3 个会话` / `编程开发 · 3 sessions`，仅翻译会话数，无团队名时只显示会话数）；所有团队字段经 `escapeHtml` 转义防 XSS。
- **英文文案与窄屏自适应（`app/status.js` / `app/status.html`）**：
  - 英文文案统一为自然简洁表达：页头副标题 `Local project sessions · Auto-refresh every minute · Idle sessions reuse their last active data`、免责声明 `All data is estimated locally for reference only. If there are discrepancies, refer to the service provider's backend data.`、页面 `aria-label` 为 `Token status for local project sessions`、明细卡 `Total cache X · Hit rate Y%`、`Input cache X · Hit rate Y%`、`Session summary`、`Times the session context was compacted`；内联卡片英文 `title` 提示同步精简。
  - `≤520px`：`.session-top` 换行，标题与 badge 保持第一行、标题最多两行（`-webkit-line-clamp: 2`），`.session-time` 以 `flex: 0 0 100%; margin-left: 0` 独占第二行；`.team-head` 使用 `flex-wrap: wrap` 与 `row-gap: 2px`，`.team-title` 允许安全换行，`.team-meta` 使用 `flex: 1 1 140px` 在窄屏自动换到下一行完整显示，不再被截断。
  - `≤380px`：`.session .bar` 与 `.session .bar .seg > span` 允许按空格/任意位置换行，避免极窄卡片下第 1 段指标文本横向溢出。
  - 页头 `.panel-head > div` 限制 `max-width: 520px`，使 960px 下英文免责声明自然两行、中文保持单行。
- **版本**：`package.json`、`.qoder-plugin/plugin.json`、`server/index.mjs`、`app/status.js`、`overlay/overlay.ps1` 统一升至 `0.6.9`；`README.md` / `README.en.md` 补充团队协作会话分组、左侧色带与标题说明，并同步 0.6.9 下载与安装示例。

### 数据来源

- `main.sqlite` → `chat_sessions.extra_json` 的 `discussionTeamContext`（`discussionTeamId`、`role`、`presentation.name`、`presentation.members[]`）与 `extra_json.lastUsedAgent.agentId`。
- 仅读取本机文件（只读），不联网、不修改 Qoder 数据；页面仅展示安全字段，项目/会话汇总数据口径不变（仍包含所有会话）。

### 验证

- `npm run check`：通过。
- `npm run smoke`：通过。新增覆盖：`parseTeamContext` 的 leader/member 解析、`lastUsedAgent` 匹配成员名、leader 回退、缺失 presentation、损坏 JSON/非法类型、超长值截断、未知 role、不返回内部字段；合成 App DB 的 `listProjectSessions` / `getSessionStats` 团队字段、fallback `null` 与团队元数据变化触发缓存失效；页面团队聚类（leader 置顶、成员相对顺序、普通会话顺序不变）、`.team-group` 左侧 3px `var(--accent)` 色带 CSS、主会话标题位于 `.session-top` 之前、meta 文案、点击/键盘展开明细仍位于协作组内、英文标题与 `sessions` 计数、teamId/teamName XSS 转义、单会话团队不套组；英文新文案断言（页头副标题、免责声明、`aria-label`、`Hit rate`、`Session summary`、`Times the session context was compacted`）与英文自适应 CSS 关键规则（`.panel-head > div` 520px、`.team-head` 换行、`.team-title` 可换行、`.team-meta` 140px basis、`≤520px` 会话头两行规则、`≤380px` 指标换行规则）。
- `npm run test:footer-gap`：通过，三端 7 个合成场景一致。
- Edge headless 视觉与 DOM 测量（本地预览 harness，`lang=en` 检查 960 / 640 / 560 / 480 / 360 / 320，`lang=zh` 检查 360 / 960，另检查 480–960 的 `expand=all`）：所有宽度 `horizontalOverflow=false`、`offenders=0`；360/320 下 `.session-time` 独占第二行且 team meta 完整不截断；960 英文免责声明 2 行（520px），中文 1 行（483px）；展开明细与色带在各宽度下位于组内且无溢出。
- 真实本机 DB 只读抽查：共 8 个会话，其中 3 个团队会话返回同一 `teamId`（`1fa6893b…`）、`teamName=编程开发`；主会话 `d961c48c` 为 `leader` / `Qoder · lan`，成员会话 `f76c914b` 为 `member` / `软件开发专家团 · 全栈工程师`，`1c3bbdf0` 为 `member` / `软件开发专家团 · 代码审查员`，与 `presentation.members` 对应一致；其余普通会话团队字段均为 `null`。
- 发布打包：`npm run package` 生成 `dist/qoder-token-status-0.6.9.zip`（26 个源文件，329.0 KB，sha256 `669df3a3443941865e677ea6070214fdd6ce4e40b8e4fbe1cb1a25ddb0f20a43`），`dist/SHA256SUMS.txt` 已同步；ZIP 内不含 `__pycache__` / `.pyc`。
- 未验证风险：已使用本地预览 harness + Edge headless 完成 320–960px 截图与 DOM 测量，但未在真实 Qoder 应用窗口（不同宿主字体/缩放）中做像素级验收。

### 安装 / Install

下载下方 `qoder-token-status-0.6.9.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.9.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
