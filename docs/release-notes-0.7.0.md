## Qoder Token 状态栏 v0.7.0

插件会话列表、单会话统计与内存缓存跟随 Qoder 的会话删除操作：用户在 Qoder 中移除会话后，插件侧同步剔除，不再残留显示。

### 改动

- **数据层（`server/stats.mjs`）**：
  - `listProjectSessions`：独立查询 `chat_sessions` 中 `deleted_at` 非空的会话 ID 集合；主查询仍按 `deleted_at is null` 取最近会话；数据库不可用或结果为空触发转录文件回退时同样跳过已移除会话，避免已删会话被重新列出。
  - 同步清理已移除会话对应的内存缓存条目：列表摘要 `snapshotCache`、单会话 `sessionStatsCache` 与转录解析 `transcriptCache`。
  - `getSessionStats`：单会话查询附带 `deleted_at`（旧库缺少该列时自动回退既有查询）；会话已被移除时清理快照与转录缓存，并返回空会话，叠加条与内联卡片随之隐藏。
- **测试（`scripts/smoke.mjs`）**：合成 App DB 用例新增断言——移除会话从列表消失、单会话统计返回空、全部会话被移除时数据库回退路径不复活已删会话。
- **文档**：`README.md` 补充已移除会话同步剔除与回退路径过滤说明。
- **版本**：`package.json`、`.qoder-plugin/plugin.json`、`server/index.mjs`、`app/status.js`、`overlay/overlay.ps1` 统一升至 `0.7.0`；`README.md` / `README.en.md` 版本徽章、下载与安装示例同步为 `0.7.0`。

### 行为口径

- 以 Qoder 应用数据库 `chat_sessions.deleted_at` 作为删除依据：非空即视为已在程序中移除。
- 移除后不再出现在侧栏会话列表、项目汇总、单会话统计与三端叠加条；持久化层仅为内存缓存，已删会话条目即时清理。
- 插件对 Qoder 本地数据保持只读，不修改数据库，不联网。

### 验证

- `npm run check`：通过。
- `npm run smoke`：通过（新增 removed-session list/single-session filtering 覆盖）。
- `npm run test:footer-gap`：通过。
- 真实本机数据库只读抽查：已删除会话（`deleted_at` 非空）不在会话列表，`getSessionStats` 返回 `sessionId=null`。
- 发布打包：`npm run package` 生成 `dist/qoder-token-status-0.7.0.zip`（26 个源文件，329.7 KB，sha256 `3e879e00678f71d4eba2cea9bd9a0a8120a8f5d22b98e912907a79f8c76123b1`），`dist/SHA256SUMS.txt` 已同步；ZIP 内不含 `__pycache__` / `.pyc`。

### 安装 / Install

下载下方 `qoder-token-status-0.7.0.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.7.0.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
