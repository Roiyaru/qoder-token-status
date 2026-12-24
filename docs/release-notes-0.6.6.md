## Qoder Token 状态栏 v0.6.6

修复叠加条压住原生页脚与其他插件页脚的错位问题：横向改为以原生页脚行左右内容簇之间的空隙为锚点，三端（Windows / macOS / Linux）使用同一套像素算法。

### 问题

- 叠加条按整个 Qoder 窗口宽度居中，没有扣除左侧栏；侧栏展开时内容区中心比窗口中心偏右，叠加条整体偏左，内容较长时左端压住「本地 / 工作区」。
- 显示判定只看底部是否有一行高度合适的文字；其他插件页面（如 Tokenless）居中显示的页脚说明恰好落在同一高度，被误判为聊天页脚，叠加条直接盖在其上。

### 修复

- **页脚空隙锚定（三端）**：在检测到的页脚文字带上做列占用统计并合并成文字簇，叠加条在窗口中线左侧最后一簇（本地/工作区）与右侧第一簇（上下文进度条）之间的空隙居中；空隙须容下整条并两侧各留 16 DIP，否则隐藏。随侧栏开合、窗口宽度与中英文文字宽度自动变化，约每 5 秒复检、几何变化立即重检。
- **非会话页面判定（三端）**：跨过窗口中线且宽度超过 320 DIP 的整段文字视为居中页脚说明，不再显示叠加条；叠加条自身遮出的假空隙（两侧仅 8 DIP）无法满足留白要求，同样被排除。
- **macOS**：新增基于 `CGWindowListCreateImage` 的像素页脚校准（仅截取 Qoder 窗口自身），纵向基线与横向空隙均按 Windows 算法处理；需要「屏幕录制」权限，未授权或截图不可用时退回固定基线与窗口居中。`QODER_TOKEN_STATUS_BOTTOM_OFFSET` 设置后固定垂直基线，横向空隙锚定仍生效。
- **Linux**：X11 像素校准补充横向空隙锚定与非会话页面隐藏；校准不再要求叠加条已显示；页脚行内容峰值阈值由 0.08 调整为 0.02，与 Windows 一致。
- Windows 新增受限的诊断日志（页脚未识别、Qoder 失去前台）。

### 验证

- Windows 实机（2560×1440，125% 缩放）：聊天页识别到空隙 911–1700 px，叠加条落在「qoder」与上下文进度条之间，两侧留白约 148 px / 126 px；切到非会话页面后隐藏。
- 三端算法一致性：`node scripts/footer-gap-test.mjs` 用同一组合成条带（聊天页脚、叠加条在空隙内、无右簇、居中页脚文字、被叠加条分割的居中文字、无内容）分别驱动 C# / JavaScript / Python 实现，6 个场景结果一致。
- `npm run check`、`npm run smoke`、PowerShell 7 语法解析、Python 编译通过。
- macOS / Linux 为理论适配，未在真机验证。

### 安装 / Install

下载下方 `qoder-token-status-0.6.6.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.6.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
