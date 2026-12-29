## Qoder Token 状态栏 v0.7.1

修复团队协作会话移除后成员会话仍残留显示的问题：Qoder 删除团队协作会话时只软删主会话（leader），同团队未标删的成员会话现在按团队维度连带视为已移除。

### 改动

- **数据层（`server/stats.mjs`）**：
  - 新增 `collectRemovedSessions(db)`：汇总自身 `deleted_at` 非空的会话，并通过 `chat_sessions.extra_json` 的 `discussionTeamContext`（`discussionTeamId` / `role`）识别已删除的主会话（`leader`），将其同团队内未标删的成员会话一并视为已移除；旧版数据库缺少 `deleted_at` / `extra_json` 列时自动回退既有查询。
  - `listProjectSessions` 在主查询、当前会话补录、数据库回退路径统一跳过已移除集合（含连带成员会话），并清理对应 `snapshotCache` / `sessionStatsCache` / `transcriptCache` 条目。
  - 新增 `isTeamLeaderRemoved(db, team)`：`getSessionStats` 对成员会话检查同团队主会话是否已删除，已移除时清理缓存并返回空会话，叠加条与内联卡片随之隐藏。
- **测试（`scripts/smoke.mjs`）**：合成 App DB 新增断言——仅删除主会话（`deleted_at` 只落在 leader）时，未标删的成员会话从列表消失、数据库回退不复活、单会话统计返回空。
- **文档**：`README.md` / `README.en.md` 补充团队协作会话连带移除与回退过滤说明。
- **版本**：`package.json`、`.qoder-plugin/plugin.json`、`server/index.mjs`、`app/status.js`、`overlay/overlay.ps1` 统一升至 `0.7.1`；`README.md` / `README.en.md` 版本徽章、下载与安装示例同步为 `0.7.1`。

### 行为口径

- 会话被移除的判定：自身 `chat_sessions.deleted_at` 非空，或所属团队协作会话的主会话（`discussionTeamContext.role=leader`）已删除。
- 移除后不再出现在侧栏会话列表、项目汇总、单会话统计与三端叠加条；内存快照与转录缓存同步清理。
- 插件保持只读、不修改 Qoder 数据库、不联网。

### 验证

- `npm run check`：通过。
- `npm run smoke`：通过（新增 removed-team 场景覆盖）。
- `npm run test:footer-gap`：通过。
- 真实本机数据库只读抽查：主会话 `d961c48c` 已删除后，同团队成员会话 `f76c914b`（新增首字延迟 TTFT 功能）与 `1c3bbdf0`（审查 TTFT 改动）不在会话列表，`getSessionStats` 返回 `sessionId=null`。
- 发布打包：`npm run package` 生成 `dist/qoder-token-status-0.7.1.zip`（26 个源文件，330.5 KB，sha256 `39946a7fdd283b7c846a22fdc76f1c7591fc076393954e91f2a8a69c23dc7049`），`dist/SHA256SUMS.txt` 已同步；ZIP 内不含 `__pycache__` / `.pyc`。

### 安装 / Install

下载下方 `qoder-token-status-0.7.1.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.7.1.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
