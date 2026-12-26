## Qoder Token 状态栏 v0.6.8

新增「首字延迟（TTFT）」指标：显示最近一轮从用户提问到首个模型输出的本地估算耗时，并同步到三端底部叠加条、页面内联卡片与侧栏会话列表。

### 改动

- **指标解析与聚合（`server/stats.mjs`）**：
  - 每轮记录 `ttftMs`：该轮首个有效时间戳的真实 assistant 条目（thinking / text / tool_use 均算）与前一条人类提问时间戳之差（毫秒，取整）；无效时间戳、早于提问时间或 `tool_result` 用户消息忽略；`isMeta` / `isApiErrorMessage` 合成/错误条目不计入并继续等待后续真实 assistant；始终未产出 assistant 时保持 `null`。
  - 增量解析（`feedLine` 续扫 + `snapshotScan`）与整文件解析结果完全一致，`turnsList` 克隆保留字段。
  - `buildSessionStats` 返回 `ttftMs`（最近一轮有记录的值；当前新轮尚未产出首字时沿用最近一次）、`ttftAvgMs`（有记录轮次平均值，四舍五入整数 ms）与 `ttftSamples`（有记录轮次数）；无记录时 `ttftMs=null`、`ttftAvgMs=null`、`ttftSamples=0`。
  - 会话列表摘要带上三个字段；`getProjectStats` 按各会话 `ttftSamples` 加权平均并返回 `ttftAvgMs` 与 `ttftSamples`。原有轮/步、token、速度（tok/s）与 genMs 口径不变。
- **显示（三端底部叠加条 + 页面内联/全屏状态条）**：
  - 不新增第 4 段或新图标，首字延迟追加到第 1 段：中文 `X 轮 Y 步 · Z tok/s · 首字 T`，英文 `X turns Y steps · Z tok/s · TTFT T`。
  - 统一格式：空/非法/负数显示 `—`；<1000 ms 显示整数 ms（如 `850ms`）；≥1000 ms 显示一位小数秒（如 `2.6s`、`15.5s`、`65.0s`）。
  - 第 1 段悬停气泡/标题补充首字说明：页面内联卡片标题保留详细说明（「最近一轮从提问到首个模型输出的耗时（本地估算）」，有样本附加最近一轮与平均轮数）；三端叠加条采用精简单行气泡（不改现有单行布局/换行）：中文有样本 `本会话的轮/步/输出速度与首字延迟（本地估算）；最近 2.6s · 平均 3.1s（4 轮）`、无样本 `…；暂无首字记录`；英文有样本 `Session turns/steps/speed & TTFT (local estimate); latest 2.6s · avg 3.1s (4 turns)`、无样本 `…; no TTFT samples yet`。
  - `app/status.html`、`app/status.js`（内联卡片、`barHTML` 列表会话条、标题气泡）；`overlay/overlay.ps1`（`Format-Latency`、第 1 段文案、气泡、签名）；`overlay/overlay.macos.js`（`formatLatencyMs`、`buildViewData`）；`overlay/overlay.linux.py`（`format_latency_ms`、`build_view_data`）；`server/refresh-policy.mjs` 与三端签名字段同步加入 `ttftMs`、`ttftAvgMs`、`ttftSamples`，使首字更新能触发重绘。
  - `server/index.mjs`：中/英文摘要加入 `首字 X` / `TTFT X`，`open_token_status` 工具描述补充首字延迟/TTFT 说明。
- **发布打包与测试隔离**：
  - `scripts/package.mjs` 打包时跳过 `__pycache__` 目录与 `.pyc` 文件，发布 ZIP 不再混入构建机字节码。
  - `scripts/smoke.mjs` 与 `scripts/footer-gap-test.mjs` 的 Python 检查片段禁用字节码写入（`sys.dont_write_bytecode = True`），运行测试不再生成 `__pycache__`。

### 口径

- 首字延迟为**本地估算**：取会话转录中该轮用户提问时间戳到首个真实 assistant 条目时间戳的差值。
- 同一轮多个 assistant 条目（哪怕时间戳相同）只记录首次；早于提问时间或非法时间戳被忽略并等待后续条目；`isMeta` / `isApiErrorMessage` 合成或错误条目不计入并继续等待后续真实 assistant；`tool_result` 用户消息和 attachment 等无关条目不会重置首字。
- 当前新轮已提问但尚无 assistant 输出时，展示值沿用最近一次已记录的首字延迟，平均值样本数不增加。
- 项目级首字平均按各会话样本数加权平均。

### 验证

- `npm run check`：通过（语法检查覆盖 server / app / smoke / overlay.macos.js）。
- `npm run smoke`：通过。覆盖：夹具断言 `ttftMs=2000`、`ttftAvgMs=1750`、`ttftSamples=2`，追加第 3 轮后 `ttftMs=2000`、`ttftAvgMs=1833`、`ttftSamples=3`，Demo-Project 汇总 `ttftAvgMs=1833`、Other-Project 汇总 `ttftAvgMs=1750`；无 assistant 的挂起会话回退最近已记录值且不新增样本；解析边界（无/非法时间戳、负向时间差、同轮多条 assistant、tool_result、attachment、`isMeta`/`isApiErrorMessage` 合成条目跳过、增量与整文件解析 `deepEqual`）；`statsSignature` 对 TTFT 字段敏感；页面内联/列表与英文切换、空值/亚秒级占位；三端叠加条 TTFT 字段、格式函数与中英文精简气泡文案接线；PowerShell 7 语法解析、Linux Python 语法解析与延迟格式检查。
- `npm run test:footer-gap`：三端页脚空隙算法 7 个合成场景结果一致（首字延迟复用第 1 段，不新增分段/图标）。
- 叠加条气泡宽度实测（WPF `FormattedText`，Segoe UI/微软雅黑 12 DIP；含 18 DIP 左右内边距与 2 DIP 边框）：中文有样本文本 425 DIP / 气泡约 445 DIP（旧文案约 870 DIP），英文有样本文本 421 DIP / 气泡约 441 DIP（旧文案 1142 DIP / 约 1162 DIP）；无样本中文约 366 DIP、英文约 397 DIP。已消除窄窗口溢出风险。
- 发布打包：`npm run package` 跳过了 `overlay/__pycache__` 与 `.pyc`，ZIP 仅含 26 个源文件；测试运行后工作区不再生成 `overlay/__pycache__/`。ZIP 校验以 `dist/SHA256SUMS.txt` 为准。
- 真实近期转录只读抽查（仅输出数值，不打印会话内容）：最近更新会话 1 轮 / 1 个样本，`ttftMs=1770`、`ttftAvgMs=1770`；本机其余 7 个转录样本值在 1.9s–29.7s 之间，空转录返回 0 样本且不报错。
- 风险说明：macOS / Linux 叠加条仍为理论适配（未在真机验证 GUI 渲染与气泡宽度），仅完成静态接线、语法与格式函数检查。

### 安装 / Install

下载下方 `qoder-token-status-0.6.8.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.8.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
