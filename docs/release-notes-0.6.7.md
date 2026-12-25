## Qoder Token 状态栏 v0.6.7

修复 v0.6.6 中叠加条可能被推到右侧、盖住上下文进度条并随后保持隐藏的问题。

### 问题

- 某次测量没有识别到右侧内容簇（上下文进度条）时，空隙右界回退为截图条带右缘，叠加条被推到右侧并盖住右簇；之后右簇始终落在叠加条自身的排除区内无法被检测到，叠加条无法自纠，页脚判定随后失败并保持隐藏。
- 叠加条已隐藏时仍以其窗口矩形作为排除区，干扰重新测量。

### 修复

- **右侧无簇时按窗口中线镜像左缘作为右界（三端）**：右簇缺失或被叠加条遮挡时，右界取 `2 × 窗口中线 − 左簇右缘`，叠加条回到窗口中线附近，右簇重新可见后下一轮测量即恢复空隙锚定。
- 叠加条隐藏时不再设置排除区。
- Windows 校准失败日志补充具体原因（无内容带 / 行中心或带高越界 / 空隙过窄及其数值）。

### 验证

- 新增合成场景「右簇被错位叠加条遮挡」，三端（C# / JavaScript / Python）结果一致，共 7 个场景：`npm run test:footer-gap`。
- Windows 实机：错位实例叠加条位于 x=1523–2016 并压住右簇（1695–1794）；修复后重启识别到空隙 910–1699，叠加条位于 x=1049–1542，两侧留白约 139 / 157 px。
- `npm run check`、`npm run smoke`、PowerShell 7 语法解析、Python 编译通过。macOS / Linux 仍为理论适配。

### 安装 / Install

下载下方 `qoder-token-status-0.6.7.zip`，在 Qoder CN 的扩展 / 插件管理中以本地插件 ZIP 导入并启用，然后重载插件或重启 Qoder。
Download `qoder-token-status-0.6.7.zip` and import it as a local plugin ZIP in Qoder CN, then reload the plugin or restart Qoder.
