# Qoder Token 状态栏 - 主界面底部叠加层 (Windows PowerShell 7 / WPF)
# 依赖策略：仅支持最新稳定版 PowerShell 7 (pwsh)；不再支持 Windows PowerShell 5.1。
# 由 server/adapters.mjs 的 win32-pwsh7-wpf 适配器探测版本后拉起；未来 PowerShell 主版本
# 若保持兼容将自动被识别为前向兼容。
# 不修改 Qoder 安装文件：创建一个透明的、鼠标穿透的附属窗口，作为 Qoder 主窗口
# 的 owned window 停靠在主窗口底部中间，每 3 秒从插件的本地 HTTP 端点读取数据
# （数据 30 秒无变化后停止实时刷新并保留上次快照，仅每 15 秒探活）。
# 仅在当前显示的是具体会话（页头标题可匹配到本地会话，含在主界面发起的任务）时
# 才显示；初始主界面（无对话）与设置等非会话页面隐藏。
# 悬停各段时在段上方显示与原生页脚一致的气泡说明（鼠标穿透，轮询光标位置实现）。
# 自适应：通过截取主窗口底部区域、检测原生页脚行的位置与高度，动态校准叠加条的
# 垂直位置和整体缩放（适配不同 DPI、界面缩放/字号、主题与布局变化）；横向以页脚行
# 左右原生内容簇之间的空隙居中（适配侧栏开合、窗口宽度与中英文文字宽度），
# 页脚行中部被整段文字占据的非会话页面（如其他插件的页脚说明）不显示。
param(
  [int]$Port = 47821,
  [string]$StatsUrl = "",
  [string]$LogPath = "",
  [int]$ServerPid = 0
)

$ErrorActionPreference = "Stop"
if (-not $StatsUrl) { $StatsUrl = "http://127.0.0.1:$Port/stats" }
$script:LogPath = $LogPath
function Write-Dbg([string]$msg) {
  if (-not $script:LogPath) { return }
  try {
    if ((Test-Path -LiteralPath $script:LogPath) -and ((Get-Item -LiteralPath $script:LogPath).Length -gt 200KB)) { return }
    Add-Content -LiteralPath $script:LogPath -Value ("[{0:HH:mm:ss.fff}] {1}" -f (Get-Date), $msg) -Encoding UTF8
  } catch { }
}

if ($PSVersionTable.PSVersion.Major -lt 7) {
  Write-Dbg ("unsupported PowerShell " + $PSVersionTable.PSVersion.ToString() + "; PowerShell 7+ (stable) is required")
  exit 2
}

# 刷新策略（与 server/refresh-policy.mjs 及 macOS / Linux 叠加条保持一致）：
# 实时刷新 3 秒；数据 30 秒无变化后停止 3 秒实时刷新（保留上次快照），仅每 15 秒探活；
# 切换任务/会话标题后立即拉取一次对应会话快照。均可通过环境变量调整。
function Get-EnvNumber([string]$name, [double]$default, [double]$min, [double]$max) {
  $raw = [Environment]::GetEnvironmentVariable($name)
  if (-not [string]::IsNullOrWhiteSpace($raw)) {
    $value = 0.0
    if ([double]::TryParse($raw, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$value)) {
      if ($value -lt $min) { $value = $min }
      if ($value -gt $max) { $value = $max }
      return $value
    }
  }
  return $default
}
$script:RefreshMs = [int](Get-EnvNumber "QODER_TOKEN_STATUS_REFRESH_MS" 3000 1000 60000)
$script:IdleMs = [int](Get-EnvNumber "QODER_TOKEN_STATUS_IDLE_MS" 30000 5000 600000)
$script:IdleProbeMs = [int](Get-EnvNumber "QODER_TOKEN_STATUS_IDLE_PROBE_MS" 15000 5000 300000)

$script:Lang = "zh"
function T([string]$zh, [string]$en) {
  if ($script:Lang -eq "en") { return $en }
  return $zh
}

# 插件更新/重载时旧的叠加窗可能还在退出过程中（最长约 15 秒检测到服务断开后退出），
# 新实例等待接手单实例互斥量。旧实例若仍连着同端口的新服务不会因请求失败退出，
# 改为版本握手：/stats 返回 serverVersion，与脚本版本不一致的旧实例自行退出。
# 等待窗口放宽到约 20 秒，覆盖旧实例静默探活（15 秒）才发现版本差异的情况。
$script:ScriptVersion = "0.6.8"
$mutex = New-Object System.Threading.Mutex($false, "Local\QoderTokenStatusOverlay_v1")
$acquired = $false
for ($i = 0; $i -lt 80 -and -not $acquired; $i++) {
  try { $acquired = $mutex.WaitOne(250) } catch [System.Threading.AbandonedMutexException] { $acquired = $true }
}
if (-not $acquired) { Write-Dbg "another overlay instance is active; exit"; exit 0 }
Write-Dbg ("overlay start port=$Port pid=$PID server=$ServerPid ps=" + $PSVersionTable.PSVersion.ToString())

# 在创建任何窗口前声明 Per-Monitor V2 DPI 感知：Win32 坐标统一为物理像素，
# 文字按系统缩放原生渲染（清晰不模糊）。
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class QtsDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
'@
try { [void][QtsDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { }

Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase, System.Drawing
# 说明：不再使用跨进程 UI Automation 读取会话标题。跨进程 UIA 调用会阻塞
# Qoder 主窗口消息泵（曾造成主进程事件循环 60+ 秒卡死），改为直接向本地
# 状态服务请求最近活跃会话，并通过页脚像素校准判断当前是否处于会话页面。

Add-Type @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class QtsNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X, Y; }
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int idx);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int idx, IntPtr val);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr hWnd);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] public static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);

  public static uint WindowPid(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid); return pid;
  }

  // 句柄在进程启动时打开并持有：进程退出后句柄仍可查询退出码，不受 pid 复用影响
  public static bool ProcessAlive(IntPtr h) {
    if (h == IntPtr.Zero) return true;
    uint code;
    if (!GetExitCodeProcess(h, out code)) return true;
    return code == 259; // STILL_ACTIVE
  }

  public static IntPtr FindQoderWindow() {
    IntPtr best = IntPtr.Zero;
    long bestArea = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == 0) return true;
      string name;
      try { name = Process.GetProcessById((int)pid).ProcessName; } catch { return true; }
      if (!name.StartsWith("Qoder", StringComparison.OrdinalIgnoreCase)) return true;
      var cn = new StringBuilder(128);
      GetClassName(h, cn, 128);
      if (!cn.ToString().StartsWith("Chrome_WidgetWin")) return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      long area = (long)(r.Right - r.Left) * (long)(r.Bottom - r.Top);
      if (area > bestArea) { bestArea = area; best = h; }
      return true;
    }, IntPtr.Zero);
    return best;
  }
}

// 分析截取的底部条带（BGRA 位图），找出距底部最近、且有足够内容的横向内容带
// （即原生页脚行），再在该带的行范围内统计列占用、合并成文字簇，得到以窗口中线
// 为界左侧最后一簇的右缘与右侧第一簇的左缘（叠加条的横向锚定空隙）。
// 返回 false 表示没有找到可信的内容带，或该行是整段居中文字（非聊天页脚）。
public static class QtsCalib {
  public static bool Analyze(byte[] data, int w, int h, int stride, int stepX, int excludeX0, int excludeX1, int midX, double dipScale, out double bandCenterY, out double bandHeight, out double peakScore, out int gapL, out int gapR) {
    bandCenterY = 0; bandHeight = 0; peakScore = 0; gapL = -1; gapR = -1;
    int maxCols = (w + stepX - 1) / stepX + 1;
    int[] xs = new int[maxCols];
    int cntX = 0;
    for (int x = 0; x < w; x += stepX) {
      if (x >= excludeX0 && x <= excludeX1) continue;
      xs[cntX++] = x;
    }
    if (cntX < 8 || h < 8) return false;

    int[] lum = new int[cntX * h];
    int k = 0;
    for (int y = 0; y < h; y++) {
      int row = y * stride;
      for (int i = 0; i < cntX; i++) {
        int off = row + xs[i] * 4;
        int b = data[off], g = data[off + 1], r = data[off + 2];
        lum[k++] = (r * 30 + g * 59 + b * 11) / 100;
      }
    }
    int[] sorted = (int[])lum.Clone();
    Array.Sort(sorted);
    int bg = sorted[sorted.Length / 2];

    double[] scores = new double[h];
    double maxScore = 0;
    for (int y = 0; y < h; y++) {
      int baseIdx = y * cntX;
      int c = 0;
      for (int i = 0; i < cntX; i++) {
        int d = lum[baseIdx + i] - bg;
        if (d < 0) d = -d;
        if (d > 26) c++;
      }
      scores[y] = c;
      if (c > maxScore) maxScore = c;
    }
    if (maxScore < 6) return false;

    // 强阈值用于可靠地定位内容带（过滤整行边框线/分隔线），再用低阈值向上下扩展到
    // 字形抗锯齿边缘，得到准确的内容带高度（用于自适应字号缩放）。
    double thr = Math.Max(3.0, cntX * 0.025);
    double lowThr = Math.Max(1.5, cntX * 0.006);
    // 内容带判定与采样列数解耦：全宽采样或排除叠加条区域后，原生页脚文字列数基本不变
    double minPeak = Math.Max(8.0, cntX * 0.02);
    double bestOffset = 1e12;
    double bestCenter = -1;
    double bestHeight = 0;
    double bestPeak = 0;
    int bestLo = 0;
    int bestHi = 0;
    int yHi = h - 1;
    while (yHi >= 0) {
      if (scores[yHi] < thr) { yHi--; continue; }
      int yLo = yHi;
      while (yLo - 1 >= 0 && scores[yLo - 1] >= thr) yLo--;
      double peak = 0;
      for (int yy = yLo; yy <= yHi; yy++) if (scores[yy] > peak) peak = scores[yy];
      if (peak >= minPeak) {
        int eLo = yLo, eHi = yHi;
        while (eLo - 1 >= 0 && scores[eLo - 1] >= lowThr) eLo--;
        while (eHi + 1 < h && scores[eHi + 1] >= lowThr) eHi++;
        double bh = eHi - eLo + 1;
        // 过滤细线（分隔线/边框）和过高的内容块
        if (bh >= 4 && bh <= 70) {
          // 用各行内容像素数加权求中心，偏向文字主体而不是较高的图标外框
          double sumW = 0, sumYS = 0;
          for (int yy = eLo; yy <= eHi; yy++) { sumW += scores[yy]; sumYS += yy * scores[yy]; }
          double center = sumW > 0 ? sumYS / sumW : (eLo + eHi) / 2.0;
          double offset = (h - 1) - center;
          if (offset < bestOffset) {
            bestOffset = offset;
            bestCenter = center;
            bestHeight = bh;
            bestPeak = peak;
            bestLo = eLo;
            bestHi = eHi;
          }
        }
      }
      yHi = yLo - 1;
    }
    if (bestCenter < 0) return false;
    bandCenterY = bestCenter;
    bandHeight = bestHeight;
    peakScore = bestPeak;

    // 列占用：内容带任一行出现文字像素即视为占用；间距小于 mergeGap 的占用段并入同一簇。
    // 间距阈值介于词内间隔（约 20 DIP）与原生页脚左右簇到叠加条的留白之间。
    int mergeGap = (int)Math.Round(32.0 * dipScale);
    int maxSpan = (int)Math.Round(320.0 * dipScale);
    bool[] occ = new bool[cntX];
    for (int i = 0; i < cntX; i++) {
      for (int yy = bestLo; yy <= bestHi; yy++) {
        int d = lum[yy * cntX + i] - bg;
        if (d < 0) d = -d;
        if (d > 26) { occ[i] = true; break; }
      }
    }
    int bestL = -1;
    int bestR = -1;
    int i0 = 0;
    while (i0 < cntX) {
      while (i0 < cntX && !occ[i0]) i0++;
      if (i0 >= cntX) break;
      int i1 = i0;
      while (i1 + 1 < cntX) {
        int j = i1 + 1;
        while (j < cntX && !occ[j]) j++;
        if (j >= cntX || xs[j] - xs[i1] > mergeGap) break;
        i1 = j;
      }
      int cL = xs[i0];
      int cR = xs[i1];
      if (cR < midX) {
        if (cR > bestL) bestL = cR;
      } else if (cL > midX) {
        if (bestR < 0 || cL < bestR) bestR = cL;
      } else {
        // 跨过窗口中线的簇：窄的视为左侧簇（长工作区名），宽的是整段居中文字
        if (cR - cL > maxSpan) return false;
        bestL = cR;
      }
      i0 = i1 + 1;
    }
    if (bestL < 0) return false;
    gapL = bestL;
    // 右侧无簇时按窗口中线镜像左缘作为右界；若回退到条带右缘，叠加条会被推到右侧盖住右簇，
    // 之后右簇始终落在排除区内，无法再被检测到
    gapR = bestR < 0 ? Math.Min(w, 2 * midX - bestL) : bestR;
    return true;
  }
}
'@

# ---------- 配色（浅色 / 深色；深色与原生页脚文字/气泡一致） ----------
$script:Palettes = @{
  light = @{ fg = "#757575"; icon = "#828282"; track = "#E6E6E6"; fill = "#3D3D3D"; warn = "#B26A09"; danger = "#C0392F"; tipBg = "#FFFFFF"; tipBorder = "#D9D9D9"; tipFg = "#333333" }
  dark  = @{ fg = "#B3BAB4"; icon = "#9FA8A1"; track = "#3B423D"; fill = "#D9E0DA"; warn = "#E0A04A"; danger = "#F07167"; tipBg = "#171717"; tipBorder = "#343935"; tipFg = "#B3BAB4" }
}
$script:Brushes = @{}
function Get-Brush([string]$key, [string]$hex) {
  $id = "$key|$hex"
  if (-not $script:Brushes.ContainsKey($id)) {
    $color = [System.Windows.Media.ColorConverter]::ConvertFromString($hex)
    $brush = [System.Windows.Media.SolidColorBrush]::new($color)
    $brush.Freeze()
    $script:Brushes[$id] = $brush
  }
  return $script:Brushes[$id]
}

# ---------- 构建界面（以 13px 为基准设计，整体缩放由 RootScale 自适应） ----------
$script:TextBlocks = @()
$script:IconPaths = @()
$script:RingTrack = $null
$script:RingFillPath = $null
$script:Text1 = $null
$script:Text2 = $null
$script:Text3 = $null
$script:TipBorder = $null
$script:TipText = $null
$script:Segments = @()
$script:Appearance = "dark"
$script:FailCount = 0
$script:HasStats = $false
$script:QoderHwnd = [IntPtr]::Zero
$script:LastQoderSeen = [DateTime]::Now
$script:RowCenterDip = 32.5
$script:FontFactor = 1.0
$script:GapLeft = -1
$script:GapRight = -1
$script:CalibNext = [DateTime]::MinValue
$script:CalibLogs = 0
$script:CalibPending = $null
$script:FooterDetected = $false
$script:FetchTask = $null
$script:FetchCts = $null
$script:FetchStarted = [DateTime]::UtcNow
$script:Http = $null
if (-not $script:Http) {
  try {
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $script:Http = [System.Net.Http.HttpClient]::new($handler)
  } catch {
    $script:Http = [System.Net.Http.HttpClient]::new()
  }
  $script:Http.Timeout = [TimeSpan]::FromSeconds(5)
}
$script:LastGeomKey = ""
$script:LastStatsSig = $null
$script:LastSessionId = $null
$script:LastChangeAt = [DateTime]::UtcNow
$script:LastUiKey = $null
$script:IsIdle = $false
$script:WasForeground = $false
$script:HoverLogs = 0
$script:TipCtxDetail = ""
$script:TtftText = "—"
$script:TtftAvgText = "—"
$script:TtftSamples = 0
# SetWindowPos 节流：仅在位置变化或重新显示时重设置顶，避免 5Hz 无意义的 Z 序变更
$script:LastPosKey = ""
$script:NeedTopmost = $true
# 切换任务的即时拉取信号：渲染进程的 ChatSession 事件立即写入渲染日志，而 Local Storage
# 路由写入有约 5 秒延迟；只需轻量 stat 文件指纹，变化即拉一次 /stats
$script:RouteDir = [System.IO.Path]::Combine($env:APPDATA, "com.qodercn.app.stable", "Local Storage", "leveldb")
$script:LogsDir = [System.IO.Path]::Combine($env:APPDATA, "com.qodercn.app.stable", "logs")
$script:RouteStamp = ""
# 心跳：服务端巡检据此判断实例存活，丢失后自动补拉起
$script:HeartbeatPath = [System.IO.Path]::Combine($env:TEMP, "qoder-token-status-overlay.hb")
$script:NextHeartbeat = [DateTime]::MinValue
# 硬生命周期绑定：服务进程或 Qoder 主进程任一退出立即自杀（句柄监视，1 秒一次）
$script:ServerProcHandle = [IntPtr]::Zero
$script:QoderProcHandle = [IntPtr]::Zero
$script:NextLiveness = [DateTime]::MinValue
if ($ServerPid -gt 0) {
  $script:ServerProcHandle = [QtsNative]::OpenProcess(0x1000, $false, [uint32]$ServerPid)  # PROCESS_QUERY_LIMITED_INFORMATION
}
function Get-RouteStamp {
  try {
    $count = 0
    $max = [long]0
    foreach ($f in [System.IO.Directory]::GetFiles($script:RouteDir)) {
      if ($f.EndsWith(".ldb") -or $f.EndsWith(".log")) {
        $count++
        $t = [System.IO.File]::GetLastWriteTimeUtc($f).Ticks
        if ($t -gt $max) { $max = $t }
      }
    }
    $logPart = ""
    try {
      $logLeaf = ""
      foreach ($d in [System.IO.Directory]::GetDirectories($script:LogsDir)) {
        $leaf = [System.IO.Path]::GetFileName($d)
        if ([string]::CompareOrdinal($leaf, $logLeaf) -gt 0) { $logLeaf = $leaf }
      }
      if ($logLeaf) {
        $lf = [System.IO.Path]::Combine($script:LogsDir, $logLeaf, "renderer.log")
        if ([System.IO.File]::Exists($lf)) {
          $li = [System.IO.FileInfo]::new($lf)
          $logPart = "$logLeaf|$($li.Length)|$($li.LastWriteTimeUtc.Ticks)"
        }
      }
    } catch { }
    return "$count|$max|$logPart"
  } catch {
    return ""
  }
}

function New-IconPath([string]$data, [double]$strokeWidth) {
  $path = [System.Windows.Shapes.Path]::new()
  if ([string]::IsNullOrEmpty($data)) { $path.Data = [System.Windows.Media.Geometry]::Empty }
  else { $path.Data = [System.Windows.Media.Geometry]::Parse($data) }
  $path.StrokeThickness = $strokeWidth
  $path.StrokeStartLineCap = [System.Windows.Media.PenLineCap]::Round
  $path.StrokeEndLineCap = [System.Windows.Media.PenLineCap]::Round
  $path.StrokeLineJoin = [System.Windows.Media.PenLineJoin]::Round
  $script:IconPaths += $path
  return $path
}

function New-Icon([string]$data, [double]$size) {
  $canvas = [System.Windows.Controls.Canvas]::new()
  $canvas.Width = 24
  $canvas.Height = 24
  $path = New-IconPath $data 1.8
  [void]$canvas.Children.Add($path)
  $viewbox = [System.Windows.Controls.Viewbox]::new()
  $viewbox.Width = $size
  $viewbox.Height = $size
  $viewbox.Child = $canvas
  $viewbox.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  return $viewbox
}

function New-StatText([string]$text) {
  $tb = [System.Windows.Controls.TextBlock]::new()
  $tb.Text = $text
  $tb.FontFamily = [System.Windows.Media.FontFamily]::new("Segoe UI, Microsoft YaHei UI, Microsoft YaHei, PingFang SC")
  $tb.FontSize = 13
  $tb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $script:TextBlocks += $tb
  return $tb
}

$gaugeData = "M12,14 L16,10 M3.34,19 A10,10 0 1 1 20.66,19"
$databaseData = "M3,5 A9,3 0 1 0 21,5 A9,3 0 1 0 3,5 M3,5 L3,19 A9,3 0 0 0 21,19 L21,5 M3,12 A9,3 0 0 0 21,12"

$root = [System.Windows.Controls.StackPanel]::new()
$root.Orientation = [System.Windows.Controls.Orientation]::Horizontal
$root.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
$root.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
$root.Margin = [System.Windows.Thickness]::new(2, 1, 2, 1)
$script:RootScale = [System.Windows.Media.ScaleTransform]::new(1.0, 1.0)
$root.LayoutTransform = $script:RootScale

function New-Segment {
  $seg = [System.Windows.Controls.StackPanel]::new()
  $seg.Orientation = [System.Windows.Controls.Orientation]::Horizontal
  $seg.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  return $seg
}

# 段 1：仪表盘 + 轮/步/tok/s
$seg1 = New-Segment
$seg1.Margin = [System.Windows.Thickness]::new(0, 0, 22, 0)
$icon1 = New-Icon $gaugeData 14
$icon1.Margin = [System.Windows.Thickness]::new(0, 0, 5, 0)
[void]$seg1.Children.Add($icon1)
$script:Text1 = New-StatText (T "— 轮 — 步 · — tok/s · 首字 —" "— turns — steps · — tok/s · TTFT —")
[void]$seg1.Children.Add($script:Text1)
[void]$root.Children.Add($seg1)

# 段 2：数据库 + 累计 token / 缓存命中
$seg2 = New-Segment
$seg2.Margin = [System.Windows.Thickness]::new(0, 0, 22, 0)
$icon2 = New-Icon $databaseData 14
$icon2.Margin = [System.Windows.Thickness]::new(0, 0, 5, 0)
[void]$seg2.Children.Add($icon2)
$script:Text2 = New-StatText (T "— tok · 缓存命中 —" "— tok · cache hit —")
[void]$seg2.Children.Add($script:Text2)
[void]$root.Children.Add($seg2)

# 段 3：环形进度 + 上下文占用
$seg3 = New-Segment
$ringGrid = [System.Windows.Controls.Grid]::new()
$ringGrid.Width = 16
$ringGrid.Height = 16
$ringGrid.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
$ringGrid.Margin = [System.Windows.Thickness]::new(0, 0, 5, 0)
$ringCanvas = [System.Windows.Controls.Canvas]::new()
$ringCanvas.Width = 16
$ringCanvas.Height = 16
$script:RingTrack = [System.Windows.Shapes.Ellipse]::new()
$script:RingTrack.Width = 13
$script:RingTrack.Height = 13
$script:RingTrack.StrokeThickness = 2
[System.Windows.Controls.Canvas]::SetLeft($script:RingTrack, 1.5)
[System.Windows.Controls.Canvas]::SetTop($script:RingTrack, 1.5)
[void]$ringCanvas.Children.Add($script:RingTrack)
$script:RingFillPath = New-IconPath "" 2
[void]$ringCanvas.Children.Add($script:RingFillPath)
[void]$ringGrid.Children.Add($ringCanvas)
[void]$seg3.Children.Add($ringGrid)
$script:Text3 = New-StatText "—"
[void]$seg3.Children.Add($script:Text3)
[void]$root.Children.Add($seg3)

$script:Segments = @($seg1, $seg2, $seg3)

$win = [System.Windows.Window]::new()
$win.WindowStyle = [System.Windows.WindowStyle]::None
$win.AllowsTransparency = $true
$win.Background = [System.Windows.Media.Brushes]::Transparent
$win.ShowInTaskbar = $false
$win.ShowActivated = $false
# 由 WPF 维护置顶状态：仅靠 SetWindowPos 单次置顶在窗口隐藏/显示切换后可能丢失 WS_EX_TOPMOST
$win.Topmost = $true
$win.ResizeMode = [System.Windows.ResizeMode]::NoResize
$win.SizeToContent = [System.Windows.SizeToContent]::WidthAndHeight
$win.Focusable = $false
$win.IsHitTestVisible = $false
$win.Left = -10000
$win.Top = -10000
$win.Content = $root

# ---------- 悬停说明气泡（与原生页脚一致：深色圆角框 + 细边框；显式尺寸避免定位时被遮挡） ----------
$script:TipBorder = [System.Windows.Controls.Border]::new()
$script:TipBorder.CornerRadius = [System.Windows.CornerRadius]::new(6)
$script:TipBorder.BorderThickness = [System.Windows.Thickness]::new(1)
$script:TipBorder.Padding = [System.Windows.Thickness]::new(9, 5, 9, 6)
$script:TipText = [System.Windows.Controls.TextBlock]::new()
$script:TipText.FontFamily = [System.Windows.Media.FontFamily]::new("Segoe UI, Microsoft YaHei UI, Microsoft YaHei, PingFang SC")
$script:TipText.FontSize = 12
$script:TipText.Text = ""
$script:TipBorder.Child = $script:TipText

$tipWin = [System.Windows.Window]::new()
$tipWin.WindowStyle = [System.Windows.WindowStyle]::None
$tipWin.AllowsTransparency = $true
$tipWin.Background = [System.Windows.Media.Brushes]::Transparent
$tipWin.ShowInTaskbar = $false
$tipWin.ShowActivated = $false
$tipWin.Topmost = $true
$tipWin.ResizeMode = [System.Windows.ResizeMode]::NoResize
$tipWin.SizeToContent = [System.Windows.SizeToContent]::Manual
$tipWin.Width = 10
$tipWin.Height = 10
$tipWin.Focusable = $false
$tipWin.IsHitTestVisible = $false
$tipWin.Left = -10000
$tipWin.Top = -10000
$tipWin.Content = $script:TipBorder

$script:OverlayHwnd = [IntPtr]::Zero
$script:TooltipHwnd = [IntPtr]::Zero
$script:Visible = $false
$script:TipShown = $false
$script:HoverSeg = 0
$script:HoverX0 = 0
$script:HoverX1 = 0

function Show-Overlay {
  if (-not $script:Visible) {
    $win.Visibility = [System.Windows.Visibility]::Visible
    $script:Visible = $true
    $script:NeedTopmost = $true
    Write-Dbg "show overlay"
  }
}
function Hide-Overlay {
  if ($script:Visible) {
    $win.Visibility = [System.Windows.Visibility]::Hidden
    $script:Visible = $false
    $script:NeedTopmost = $true
    Write-Dbg "hide overlay"
  }
  Hide-Tooltip
}
function Show-Tooltip {
  if (-not $script:TipShown -and $script:TooltipHwnd -ne [IntPtr]::Zero) {
    $tipWin.Visibility = [System.Windows.Visibility]::Visible
    $script:TipShown = $true
    Write-Dbg "tooltip shown seg=$($script:HoverSeg)"
  }
}
function Hide-Tooltip {
  if ($script:TipShown) {
    $tipWin.Visibility = [System.Windows.Visibility]::Hidden
    $script:TipShown = $false
  }
  $script:HoverSeg = 0
}

# ---------- 主题 ----------
function Apply-Appearance([string]$appearance, [double]$pct) {
  if ($appearance -ne "light" -and $appearance -ne "dark") { $appearance = "dark" }
  $script:Appearance = $appearance
  $p = $script:Palettes[$appearance]
  $fg = Get-Brush "fg" $p.fg
  $icon = Get-Brush "icon" $p.icon
  foreach ($tb in $script:TextBlocks) { $tb.Foreground = $fg }
  foreach ($path in $script:IconPaths) { $path.Stroke = $icon }
  $script:RingTrack.Stroke = Get-Brush "track" $p.track
  if ($pct -ge 0.95) { $script:RingFillPath.Stroke = Get-Brush "danger" $p.danger }
  elseif ($pct -ge 0.8) { $script:RingFillPath.Stroke = Get-Brush "warn" $p.warn }
  else { $script:RingFillPath.Stroke = Get-Brush "fill" $p.fill }
  $script:TipBorder.Background = Get-Brush "tipBg" $p.tipBg
  $script:TipBorder.BorderBrush = Get-Brush "tipBorder" $p.tipBorder
  $script:TipText.Foreground = Get-Brush "tipFg" $p.tipFg
}

function Get-ArcGeometry([double]$pct) {
  if ($pct -le 0.004) { return [System.Windows.Media.Geometry]::Empty }
  $r = 6.5
  $cx = 8.0
  $cy = 8.0
  $top = [System.Windows.Point]::new($cx, $cy - $r)
  $bottom = [System.Windows.Point]::new($cx, $cy + $r)
  $size = [System.Windows.Size]::new($r, $r)
  $geo = [System.Windows.Media.PathGeometry]::new()
  $fig = [System.Windows.Media.PathFigure]::new()
  $fig.StartPoint = $top
  if ($pct -ge 0.999) {
    $arc1 = [System.Windows.Media.ArcSegment]::new($bottom, $size, 0, $false, [System.Windows.Media.SweepDirection]::Clockwise, $true)
    $arc2 = [System.Windows.Media.ArcSegment]::new($top, $size, 0, $false, [System.Windows.Media.SweepDirection]::Clockwise, $true)
    [void]$fig.Segments.Add($arc1)
    [void]$fig.Segments.Add($arc2)
  } else {
    $theta = $pct * 2.0 * [Math]::PI
    $end = [System.Windows.Point]::new($cx + $r * [Math]::Sin($theta), $cy - $r * [Math]::Cos($theta))
    $arc = [System.Windows.Media.ArcSegment]::new($end, $size, 0, ($theta -gt [Math]::PI), [System.Windows.Media.SweepDirection]::Clockwise, $true)
    [void]$fig.Segments.Add($arc)
  }
  [void]$geo.Figures.Add($fig)
  return $geo
}

function Format-Tokens([double]$n) {
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  if ($n -ge 1e9) { return ($n / 1e9).ToString("0.0", $inv) + "B" }
  if ($n -ge 1e6) { return ($n / 1e6).ToString("0.0", $inv) + "M" }
  if ($n -ge 1e5) { return [Math]::Round($n / 1e3).ToString($inv) + "K" }
  if ($n -ge 1e3) { return ($n / 1e3).ToString("0.0", $inv) + "K" }
  return [Math]::Round($n).ToString($inv)
}
function Format-Latency($value) {
  if ($null -eq $value) { return "—" }
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  $num = 0.0
  try { $num = [double]$value } catch { return "—" }
  if ([double]::IsNaN($num) -or [double]::IsInfinity($num) -or $num -lt 0) { return "—" }
  if ($num -lt 1000) { return [Math]::Round($num).ToString($inv) + "ms" }
  return ($num / 1000.0).ToString("0.0", $inv) + "s"
}
function Clamp01([double]$v) {
  if ($v -lt 0) { return 0.0 }
  if ($v -gt 1) { return 1.0 }
  return $v
}

function Apply-Stats($stats) {
  if ($stats.language -eq "en") { $script:Lang = "en" } elseif ($stats.language -eq "zh") { $script:Lang = "zh" }
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  $turns = [Math]::Max(0, [Math]::Round([double]$stats.turns))
  $steps = [Math]::Max(0, [Math]::Round([double]$stats.steps))
  $speed = if ([double]$stats.tokPerSec -gt 0) { [Math]::Round([double]$stats.tokPerSec).ToString($inv) } else { "—" }
  $ttftText = Format-Latency $stats.ttftMs
  $ttftAvgText = Format-Latency $stats.ttftAvgMs
  $ttftSamples = 0
  if ($null -ne $stats.ttftSamples) {
    try { $ttftSamples = [Math]::Max(0, [int][Math]::Round([double]$stats.ttftSamples)) } catch { $ttftSamples = 0 }
  }
  $script:TtftText = $ttftText
  $script:TtftAvgText = $ttftAvgText
  $script:TtftSamples = $ttftSamples
  $total = Format-Tokens ([Math]::Max(0.0, [double]$stats.totalTokens))
  if ($steps -gt 0) { $cache = ([Math]::Round((Clamp01 ([double]$stats.cacheHit)) * 100)).ToString($inv) + "%" } else { $cache = "—" }
  $ctxPct = $null
  if ($stats.contextPercent -ne $null) { $ctxPct = Clamp01 ([double]$stats.contextPercent) }
  $ctx = if ($ctxPct -ne $null) { ([Math]::Round($ctxPct * 100)).ToString($inv) + "%" } else { "—" }
  if ($stats.contextWindow -ne $null -and [double]$stats.contextWindow -gt 0) {
    $ctxParts = (Format-Tokens ([double]$stats.contextTokens)) + " / " + (Format-Tokens ([double]$stats.contextWindow)) + " tokens"
    $script:TipCtxDetail = if ($script:Lang -eq "en") { ": approx. " + $ctxParts } else { "：约 " + $ctxParts }
  } else {
    $script:TipCtxDetail = ""
  }

  if ($script:Lang -eq "en") {
    $script:Text1.Text = "$turns turns $steps steps · $speed tok/s · TTFT $ttftText"
    $script:Text2.Text = "$total tok · cache hit $cache"
  } else {
    $script:Text1.Text = "$turns 轮 $steps 步 · $speed tok/s · 首字 $ttftText"
    $script:Text2.Text = "$total tok · 缓存命中 $cache"
  }
  $script:Text3.Text = $ctx
  $pctValue = 0.0
  if ($ctxPct -ne $null) { $pctValue = [double]$ctxPct }
  $script:RingFillPath.Data = Get-ArcGeometry $pctValue
  Apply-Appearance ([string]$stats.appearance) $pctValue
  $script:HasStats = $true
}

function Get-SegmentTip([int]$seg) {
  switch ($seg) {
    1 {
      if ($script:Lang -eq "en") {
        $detail = if ($script:TtftSamples -gt 0) { "latest $($script:TtftText) · avg $($script:TtftAvgText) ($($script:TtftSamples) turns)" } else { "no TTFT samples yet" }
        return "Session turns/steps/speed & TTFT (local estimate); $detail"
      }
      $detail = if ($script:TtftSamples -gt 0) { "最近 $($script:TtftText) · 平均 $($script:TtftAvgText)（$($script:TtftSamples) 轮）" } else { "暂无首字记录" }
      return "本会话的轮/步/输出速度与首字延迟（本地估算）；$detail"
    }
    2 {
      return T "累计消耗 token 与缓存命中率（完成轮次取真实值，进行中为估算）" "Total tokens consumed and cache hit rate (real values for completed turns, estimated for the current turn)"
    }
    3 { return (T "上下文占用" "Context usage") + $script:TipCtxDetail }
  }
  return ""
}

function Get-StatsSignature($json) {
  $fields = @(
    "sessionId", "title", "turns", "steps", "tokPerSec", "ttftMs", "ttftAvgMs", "ttftSamples", "totalTokens", "inputTokens", "outputTokens",
    "cachedTokens", "cacheHit", "compactionCount", "contextPercent", "contextTokens", "contextWindow",
    "model", "reasoningEffort", "updatedAt"
  )
  $parts = foreach ($field in $fields) {
    $value = $json.$field
    if ($null -eq $value) { "" } else { [string]$value }
  }
  return ($parts -join "|")
}

function Update-StatsTimerInterval {
  if ($null -eq $script:StatsTimer) { return }
  $next = [double]$script:RefreshMs
  if ($script:IsIdle) { $next = [double]$script:IdleProbeMs }
  if ([Math]::Abs($script:StatsTimer.Interval.TotalMilliseconds - $next) -gt 0.5) {
    $script:StatsTimer.Interval = [TimeSpan]::FromMilliseconds($next)
  }
}

function Handle-StatsFailure([string]$message) {
  $script:FailCount++
  $script:IsIdle = $false
  if ($script:FailCount -eq 1 -or $script:FailCount -eq 3) { Write-Dbg "refresh failed ($($script:FailCount)): $message" }
  if ($script:FailCount -ge 2) { Hide-Overlay }
  if ($script:FailCount -ge 3) { Stop-Overlay; return }
  if ($script:StatsTimer -ne $null) {
    try { $script:StatsTimer.Interval = [TimeSpan]::FromMilliseconds(1000) } catch { }
  }
}

# 异步拉取统计：DispatcherTimer 只发起 HttpClient 任务并轮询完成状态，
# 不再在 UI 线程同步阻塞下载（旧的 WebClient.DownloadString 已移除）。
function Refresh-Stats {
  try {
    if ($script:FetchTask -ne $null) { return $false }
    if ($script:QoderHwnd -eq [IntPtr]::Zero) { return $false }
    if ([QtsNative]::IsIconic($script:QoderHwnd) -or -not [QtsNative]::IsWindowVisible($script:QoderHwnd)) {
      Hide-Overlay
      $script:IsIdle = $false
      Update-StatsTimerInterval
      return $false
    }
    # 其他应用在前台时不发起 HTTP 请求；回到前台时由 Update-Position 立即拉取一次
    if ([QtsNative]::GetForegroundWindow() -ne $script:QoderHwnd) {
      Hide-Tooltip
      return $false
    }
    $url = $script:StatsUrl
    $cts = [System.Threading.CancellationTokenSource]::new()
    $cts.CancelAfter(2000)
    $script:FetchCts = $cts
    $script:FetchStarted = [DateTime]::UtcNow
    $script:FetchTask = $script:Http.GetStringAsync([Uri]$url, $cts.Token)
    return $true
  } catch {
    $script:FetchTask = $null
    $script:FetchCts = $null
    try { $cts.Dispose() } catch { }
    Handle-StatsFailure $_.Exception.Message
    return $false
  }
}

function Complete-StatsFetch {
  if ($null -eq $script:FetchTask) { return }
  if (-not $script:FetchTask.IsCompleted) {
    if (([DateTime]::UtcNow - $script:FetchStarted).TotalMilliseconds -gt 2500) {
      try { $script:FetchCts.Cancel() } catch { }
      $script:FetchTask = $null
      try { $script:FetchCts.Dispose() } catch { }
      $script:FetchCts = $null
      Handle-StatsFailure "timeout"
    }
    return
  }
  $task = $script:FetchTask
  $cts = $script:FetchCts
  $script:FetchTask = $null
  $script:FetchCts = $null
  $json = $null
  try {
    $raw = $task.GetAwaiter().GetResult()
    $json = $raw | ConvertFrom-Json
  } catch {
    Handle-StatsFailure $_.Exception.Message
    return
  } finally {
    try { $cts.Dispose() } catch { }
  }
  try {
    if ($null -eq $json) { Handle-StatsFailure "empty response"; return }
    $script:FailCount = 0
    # 版本握手：服务端已更新而本实例是旧脚本时自行退出，让新实例接手互斥量
    if ($json.serverVersion -and [string]$json.serverVersion -ne $script:ScriptVersion) {
      Write-Dbg "server version $([string]$json.serverVersion) != script $($script:ScriptVersion); exit"
      Stop-Overlay
      return
    }
    $serverTitle = if ($json.title) { ([string]$json.title).Trim() } else { "" }
    if (-not $serverTitle -and -not $json.sessionId) {
      $script:IsIdle = $true
      Update-StatsTimerInterval
      Hide-Overlay
      return
    }

    $sessionId = [string]$json.sessionId
    $sig = Get-StatsSignature $json
    $activityMs = 0.0
    try { if ($null -ne $json.activityAtMs) { $activityMs = [double]$json.activityAtMs } } catch { }
    $now = [DateTime]::UtcNow
    $sessionChanged = ($sessionId -ne $script:LastSessionId)
    if ($sessionChanged) {
      # 切换到新的任务/会话：仅以本次快照重置基线；若该会话早已静默则直接保持空闲，不做 3 秒连刷
      $script:LastSessionId = $sessionId
      $script:LastStatsSig = $sig
      if ($activityMs -gt 0) {
        $activityAt = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$activityMs).UtcDateTime
        if ($activityAt -gt $now) { $activityAt = $now }
        $script:LastChangeAt = $activityAt
      } else {
        $script:LastChangeAt = $now
      }
      $script:IsIdle = (($now - $script:LastChangeAt).TotalMilliseconds -ge $script:IdleMs)
      if ($script:IsIdle) { Write-Dbg "idle: single snapshot for session $sessionId, live refresh paused (probe ${script:IdleProbeMs}ms)" }
    } elseif ($sig -ne $script:LastStatsSig) {
      $wasIdle = $script:IsIdle
      $script:LastStatsSig = $sig
      $script:LastChangeAt = $now
      $script:IsIdle = $false
      if ($wasIdle) { Write-Dbg "activity resumed: live refresh at ${script:RefreshMs}ms" }
    } elseif (-not $script:IsIdle -and (($now - $script:LastChangeAt).TotalMilliseconds -ge $script:IdleMs)) {
      $script:IsIdle = $true
      Write-Dbg "idle: no data change for ${script:IdleMs}ms, live refresh paused (probe ${script:IdleProbeMs}ms)"
    }
    Update-StatsTimerInterval

    # 数据未变化时不重复重绘界面（仅在快照、语言、主题或会话标题变化时更新）
    $uiKey = "$sig|$($json.language)|$($json.appearance)|$serverTitle"
    if ($uiKey -ne $script:LastUiKey -or -not $script:HasStats) {
      $script:LastUiKey = $uiKey
      Apply-Stats $json
      Update-Position
    }
  } catch {
    Handle-StatsFailure $_.Exception.Message
  }
}
# 截取主窗口底部条带（排除叠加窗自身区域），检测原生页脚行的中心与高度。
# 成功返回 @{ RowCenterDip = ...; FontFactor = ... }，失败返回 $null。
function Get-FooterCalibration([IntPtr]$ExcludeHwnd = [IntPtr]::Zero) {
  $script:CalibReason = ""
  $qr = [QtsNative+RECT]::new()
  $or = [QtsNative+RECT]::new()
  if (-not [QtsNative]::GetWindowRect($script:QoderHwnd, [ref]$qr)) { return $null }
  $hasExclude = ($ExcludeHwnd -ne [IntPtr]::Zero) -and [QtsNative]::GetWindowRect($ExcludeHwnd, [ref]$or)
  if (-not $hasExclude) { $or = $qr }
  $qW = $qr.Right - $qr.Left
  $qH = $qr.Bottom - $qr.Top
  if ($qW -le 0 -or $qH -le 0) { return $null }
  $dpi = [QtsNative]::GetDpiForWindow($script:QoderHwnd)
  if ($dpi -eq 0) { $dpi = 96 }
  $scale = [double]$dpi / 96.0

  $stripBottomDip = 8.0
  $stripHeightDip = 84.0
  $y0 = $qr.Bottom - [int](($stripBottomDip + $stripHeightDip) * $scale)
  $y1 = $qr.Bottom - [int]($stripBottomDip * $scale)
  $x0 = [Math]::Max($qr.Left + 4, $or.Left - [int](520 * $scale))
  # 裁掉右侧角落区域：新版 Qoder 右下角的帮助按钮与页脚文字行纵向重叠，
  # 不裁掉会被并入内容带导致带高超过阈值而校准失败。
  $rightGuardDip = 96.0
  $x1 = [Math]::Min($qr.Right - 4 - [int]($rightGuardDip * $scale), $or.Right + [int](520 * $scale))
  $w = $x1 - $x0
  $h = $y1 - $y0
  if ($w -lt [int](140 * $scale) -or $h -lt [int](24 * $scale)) { return $null }

  $bmp = $null
  try {
    $bmp = [System.Drawing.Bitmap]::new($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try { $g.CopyFromScreen($x0, $y0, 0, 0, [System.Drawing.Size]::new($w, $h)) } finally { $g.Dispose() }
    $rect = [System.Drawing.Rectangle]::new(0, 0, $w, $h)
    $bits = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
      $stride = $bits.Stride
      $bytes = [byte[]]::new($stride * $h)
      [System.Runtime.InteropServices.Marshal]::Copy($bits.Scan0, $bytes, 0, $bytes.Length)
    } finally {
      $bmp.UnlockBits($bits)
    }
  } catch {
    return $null
  } finally {
    if ($bmp -ne $null) { $bmp.Dispose() }
  }

  $ex0 = -1
  $ex1 = -1
  if ($hasExclude) {
    $ex0 = ($or.Left - [int](8 * $scale)) - $x0
    $ex1 = ($or.Right + [int](8 * $scale)) - $x0
  }
  $centerY = 0.0
  $bandHeight = 0.0
  $peak = 0.0
  $gapL = -1
  $gapR = -1
  $midX = [int](($qr.Left + $qr.Right) / 2) - $x0
  $ok = [QtsCalib]::Analyze($bytes, $w, $h, $stride, 3, $ex0, $ex1, $midX, $scale, [ref]$centerY, [ref]$bandHeight, [ref]$peak, [ref]$gapL, [ref]$gapR)
  if (-not $ok) { $script:CalibReason = "no content band or centered text across window center"; return $null }

  $centerOffsetPx = ($stripBottomDip + $stripHeightDip) * $scale - $centerY
  $centerDip = $centerOffsetPx / $scale
  $heightDip = $bandHeight / $scale
  # 聊天页脚行的合理范围（排除设置页等非聊天页面的底部内容块）
  if ($centerDip -lt 20 -or $centerDip -gt 46) { $script:CalibReason = ("row center {0:0.0} dip out of 20-46" -f $centerDip); return $null }
  if ($heightDip -lt 9 -or $heightDip -gt 19.5) { $script:CalibReason = ("band height {0:0.0} dip out of 9-19.5" -f $heightDip); return $null }
  # 空隙须容下整条叠加条并两侧各留 16 DIP；叠加条自身遮出的假空隙（两侧仅 8 DIP）在此被排除
  $gapW = $gapR - $gapL
  if ($gapW -lt $oW + [int](32 * $scale)) { $script:CalibReason = ("gap {0}-{1} ({2}px) narrower than bar {3}px + padding" -f $gapL, $gapR, $gapW, $oW); return $null }
  # 量化高度，避免 1px 抖动引起缩放反复变化；基准 13 DIP 文字带高约 12.8 DIP
  $quantized = [Math]::Round($heightDip * 2.0) / 2.0
  $factor = $quantized / 13.0
  if ($factor -lt 0.78) { $factor = 0.78 }
  if ($factor -gt 1.5) { $factor = 1.5 }
  return @{ RowCenterDip = $centerDip; FontFactor = $factor; BandDip = $heightDip; Peak = $peak; GapLeft = $x0 + $gapL - $qr.Left; GapRight = $x0 + $gapR - $qr.Left }
}

function Apply-Calibration($cal) {
  $changed = $false
  if ([Math]::Abs($cal.RowCenterDip - $script:RowCenterDip) -gt 0.3) {
    $script:RowCenterDip = $cal.RowCenterDip
    $changed = $true
  }
  if ([Math]::Abs($cal.FontFactor - $script:FontFactor) -gt 0.04) {
    $script:FontFactor = $cal.FontFactor
    $script:RootScale.ScaleX = $cal.FontFactor
    $script:RootScale.ScaleY = $cal.FontFactor
    $changed = $true
  }
  if ($changed) {
    Write-Dbg ("calibrated: rowCenterDip={0:0.0} bandDip={1:0.0} fontFactor={2:0.00}" -f $script:RowCenterDip, $cal.BandDip, $script:FontFactor)
  }
}

function Update-Position {
  if ([DateTime]::UtcNow -ge $script:NextHeartbeat) {
    $script:NextHeartbeat = [DateTime]::UtcNow.AddSeconds(5)
    try { [System.IO.File]::WriteAllText($script:HeartbeatPath, [DateTime]::UtcNow.Ticks.ToString()) } catch { }
  }
  if ([DateTime]::UtcNow -ge $script:NextLiveness) {
    $script:NextLiveness = [DateTime]::UtcNow.AddSeconds(1)
    if (-not [QtsNative]::ProcessAlive($script:ServerProcHandle)) {
      Write-Dbg "server process exited; stop"
      Stop-Overlay
      return
    }
    if (-not [QtsNative]::ProcessAlive($script:QoderProcHandle)) {
      Write-Dbg "qoder process exited; stop"
      Stop-Overlay
      return
    }
  }
  try { Complete-StatsFetch } catch { }
  if ($script:QoderHwnd -eq [IntPtr]::Zero -or -not [QtsNative]::IsWindow($script:QoderHwnd)) {
    $newHwnd = [QtsNative]::FindQoderWindow()
    if ($newHwnd -ne [IntPtr]::Zero -and $newHwnd -ne $script:QoderHwnd) {
      $script:QoderHwnd = $newHwnd
      # 不设置跨进程 Owner（owned window 会让两个进程的窗口消息泵互相等待），
      # 改用置顶工具窗口 + 前台/位置跟踪。
      Write-Dbg "qoder window found hwnd=$newHwnd"
      $script:CalibNext = [DateTime]::MinValue
      $script:FooterDetected = $false
      $script:GapLeft = -1
      $script:GapRight = -1
      $script:LastPosKey = ""
      $script:NeedTopmost = $true
      if ($script:QoderProcHandle -ne [IntPtr]::Zero) { [void][QtsNative]::CloseHandle($script:QoderProcHandle) }
      $script:QoderProcHandle = [QtsNative]::OpenProcess(0x1000, $false, [QtsNative]::WindowPid($newHwnd))
    }
  }
  if ($script:QoderHwnd -eq [IntPtr]::Zero) {
    Hide-Overlay
    if (([DateTime]::Now - $script:LastQoderSeen).TotalSeconds -gt 15) { Stop-Overlay }
    return
  }
  if ([QtsNative]::IsIconic($script:QoderHwnd) -or -not [QtsNative]::IsWindowVisible($script:QoderHwnd)) {
    Hide-Overlay
    return
  }
  $script:LastQoderSeen = [DateTime]::Now
  $fgNow = [QtsNative]::GetForegroundWindow()
  $isForeground = ($fgNow -eq $script:QoderHwnd)
  if ($isForeground -and -not $script:WasForeground) {
    $script:WasForeground = $true
    $script:CalibNext = [DateTime]::MinValue
    Refresh-Stats
  } elseif (-not $isForeground) {
    if ($script:WasForeground) {
      Write-Dbg ("hide: qoder not foreground (fg=$fgNow qoder=$($script:QoderHwnd))")
    }
    $script:WasForeground = $false
    Hide-Overlay
    return
  }
  # 本地存储写入（含切换任务的路由更新）立即拉一次，避免静默探活期切换任务最长等 15 秒
  $routeStamp = Get-RouteStamp
  if ($routeStamp -ne $script:RouteStamp) {
    if (-not $script:HasStats) {
      $script:RouteStamp = $routeStamp
    } elseif (Refresh-Stats) {
      # 仅在实际发起请求后推进指纹；请求在途时保留旧指纹，下个 tick 重试避免丢失切换信号
      $script:RouteStamp = $routeStamp
    }
  }
  if ($script:FailCount -ge 2) { return }
  if ($script:OverlayHwnd -eq [IntPtr]::Zero) { return }
  $qr = [QtsNative+RECT]::new()
  $or = [QtsNative+RECT]::new()
  if (-not [QtsNative]::GetWindowRect($script:QoderHwnd, [ref]$qr)) { return }
  if (-not [QtsNative]::GetWindowRect($script:OverlayHwnd, [ref]$or)) { return }
  $qW = $qr.Right - $qr.Left
  $qH = $qr.Bottom - $qr.Top
  $oW = $or.Right - $or.Left
  $oH = $or.Bottom - $or.Top
  if ($qW -le 0 -or $qH -le 0 -or $oW -le 0 -or $oH -le 0) { return }
  $dpi = [QtsNative]::GetDpiForWindow($script:QoderHwnd)
  if ($dpi -eq 0) { $dpi = 96 }
  $scale = [double]$dpi / 96.0

  $geomKey = "$($qr.Left),$($qr.Top),$($qr.Right),$($qr.Bottom),$dpi"
  if ($geomKey -ne $script:LastGeomKey) {
    $script:LastGeomKey = $geomKey
    $script:CalibNext = [DateTime]::MinValue
  }

  if ($oW + [int](16 * $scale) -gt $qW) { Hide-Overlay; return }
  $x = $qr.Left + [int](($qW - $oW) / 2)
  if ($script:GapLeft -ge 0 -and $script:GapRight - $script:GapLeft -ge $oW) {
    $x = $qr.Left + [int](($script:GapLeft + $script:GapRight) / 2) - [int]($oW / 2)
  }
  $y = $qr.Bottom - [int]($script:RowCenterDip * $scale) - [int]($oH / 2)
  $posKey = "$x,$y"
  if ($posKey -ne $script:LastPosKey -or $script:NeedTopmost) {
    $flags = 0x0001 -bor 0x0010  # SWP_NOSIZE | SWP_NOACTIVATE，并置顶（不依赖跨进程 Owner）
    [void][QtsNative]::SetWindowPos($script:OverlayHwnd, [IntPtr](-1), $x, $y, 0, 0, $flags)
    $script:LastPosKey = $posKey
    $script:NeedTopmost = $false
  }

  # 通过页脚像素校准判断当前是否处于会话页面（替代跨进程 UIA 标题查询）
  if ([DateTime]::Now -ge $script:CalibNext -and -not $script:TipShown) {
    $cal = $null
    # 叠加条隐藏时屏幕上没有需要排除的内容
    try { $cal = Get-FooterCalibration $(if ($script:Visible) { $script:OverlayHwnd } else { [IntPtr]::Zero }) } catch {
      $cal = $null
      if ($script:CalibLogs -lt 6) { $script:CalibLogs++; Write-Dbg "calib error: $($_.Exception.Message)" }
    }
    if ($cal -ne $null) {
      $script:FooterDetected = $true
      # 横向空隙随侧栏开合、窗口宽度与文字宽度变化，直接应用，不参与一致性过滤
      $script:GapLeft = [int]$cal.GapLeft
      $script:GapRight = [int]$cal.GapRight
      if ($script:CalibLogs -lt 3) {
        $script:CalibLogs++
        Write-Dbg ("calib detected: rowCenterDip={0:0.0} bandDip={1:0.0} fontFactor={2:0.00} peak={3:0} gap={4}-{5}" -f $cal.RowCenterDip, $cal.BandDip, $cal.FontFactor, $cal.Peak, $script:GapLeft, $script:GapRight)
      }
      $nearCurrent = ([Math]::Abs($cal.RowCenterDip - $script:RowCenterDip) -le 0.3) -and ([Math]::Abs($cal.FontFactor - $script:FontFactor) -le 0.04)
      if ($nearCurrent) {
        $script:CalibPending = $null
        $script:CalibNext = [DateTime]::Now.AddSeconds(5)
      } elseif ($script:CalibPending -ne $null -and [Math]::Abs($cal.RowCenterDip - $script:CalibPending.RowCenterDip) -le 1.5 -and [Math]::Abs($cal.FontFactor - $script:CalibPending.FontFactor) -le 0.01) {
        # 连续两次测量一致才应用，过滤页面切换/弹层等瞬时干扰
        Apply-Calibration $cal
        $script:CalibPending = $null
        $script:CalibNext = [DateTime]::Now.AddSeconds(5)
      } else {
        $script:CalibPending = $cal
        $script:CalibNext = [DateTime]::Now.AddMilliseconds(1500)
      }
    } else {
      if ($script:FooterDetected -and $script:CalibLogs -lt 12) {
        $script:CalibLogs++
        Write-Dbg ("calib: footer not detected: " + $script:CalibReason)
      }
      $script:FooterDetected = $false
      $script:CalibPending = $null
      $script:CalibNext = [DateTime]::Now.AddSeconds(4)
    }
  }

  if ($script:HasStats -and $script:FailCount -lt 2 -and $script:FooterDetected) {
    Show-Overlay
  } else {
    Hide-Overlay
  }
}
function Update-Hover {
  try {
    if (-not $script:Visible -or $script:OverlayHwnd -eq [IntPtr]::Zero -or $script:TooltipHwnd -eq [IntPtr]::Zero) {
      Hide-Tooltip
      return
    }
    if ($script:QoderHwnd -eq [IntPtr]::Zero -or [QtsNative]::GetForegroundWindow() -ne $script:QoderHwnd) {
      Hide-Tooltip
      return
    }
    $pt = [QtsNative+POINT]::new()
    if (-not [QtsNative]::GetCursorPos([ref]$pt)) { Hide-Tooltip; return }
    $or = [QtsNative+RECT]::new()
    if (-not [QtsNative]::GetWindowRect($script:OverlayHwnd, [ref]$or)) { Hide-Tooltip; return }
    if ($pt.X -lt $or.Left -or $pt.X -gt $or.Right -or $pt.Y -lt $or.Top -or $pt.Y -gt $or.Bottom) { Hide-Tooltip; return }

    $seg = 0
    for ($i = 0; $i -lt $script:Segments.Count; $i++) {
      $el = $script:Segments[$i]
      try {
        $p0 = $el.PointToScreen([System.Windows.Point]::new(0, 0))
        $p1 = $el.PointToScreen([System.Windows.Point]::new($el.ActualWidth, $el.ActualHeight))
        $sx0 = [int]$p0.X - 2
        $sx1 = [int]$p1.X + 2
        $sy0 = [int]$p0.Y
        $sy1 = [int]$p1.Y
        if ($pt.X -ge $sx0 -and $pt.X -le $sx1 -and $pt.Y -ge $sy0 -and $pt.Y -le $sy1) {
          $seg = $i + 1
          $script:HoverX0 = $sx0
          $script:HoverX1 = $sx1
          break
        }
      } catch { }
    }
    if ($seg -eq 0) { Hide-Tooltip; return }
    if ($seg -ne $script:HoverSeg -or -not $script:TipShown) {
      if ($seg -ne $script:HoverSeg) {
        $script:HoverSeg = $seg
        $script:TipText.Text = Get-SegmentTip $seg
      }
      # 立即弹出：显式计算气泡尺寸后再定位，确保完整显示在分段上方而不遮挡状态条
      $script:TipBorder.Measure([System.Windows.Size]::new([double]::PositiveInfinity, [double]::PositiveInfinity))
      $desired = $script:TipBorder.DesiredSize
      $dw = [Math]::Ceiling($desired.Width)
      $dh = [Math]::Ceiling($desired.Height)
      $tipWin.Width = $dw
      $tipWin.Height = $dh
      $tipWin.UpdateLayout()
      $dpi = [QtsNative]::GetDpiForWindow($script:QoderHwnd)
      if ($dpi -eq 0) { $dpi = 96 }
      $scale = [double]$dpi / 96.0
      $tW = [int][Math]::Ceiling($dw * $scale)
      $tH = [int][Math]::Ceiling($dh * $scale)
      $qr = [QtsNative+RECT]::new()
      if (-not [QtsNative]::GetWindowRect($script:QoderHwnd, [ref]$qr)) { return }
      $centerX = [int](($script:HoverX0 + $script:HoverX1) / 2)
      $tx = $centerX - [int]($tW / 2)
      if ($tx -lt $qr.Left + 8) { $tx = $qr.Left + 8 }
      if ($tx + $tW -gt $qr.Right - 8) { $tx = $qr.Right - 8 - $tW }
      $ty = $or.Top - $tH - [int](8 * $scale)
      if ($ty -lt $qr.Top + 4) { $ty = $or.Bottom + [int](6 * $scale) }
      $flags = 0x0001 -bor 0x0010
      [void][QtsNative]::SetWindowPos($script:TooltipHwnd, [IntPtr](-1), $tx, $ty, 0, 0, $flags)
      Show-Tooltip
    }
  } catch {
    if ($script:HoverLogs -lt 5) { $script:HoverLogs++; Write-Dbg "hover error: $($_.Exception.Message)" }
  }
}

$script:TrackTimer = [System.Windows.Threading.DispatcherTimer]::new()
$script:StatsTimer = [System.Windows.Threading.DispatcherTimer]::new()
$script:HoverTimer = [System.Windows.Threading.DispatcherTimer]::new()
function Stop-Timers {
  $script:TrackTimer.Stop()
  $script:StatsTimer.Stop()
  $script:HoverTimer.Stop()
}
function Stop-Overlay {
  Stop-Timers
  try { [System.IO.File]::Delete($script:HeartbeatPath) } catch { }
  try { $tipWin.Close() } catch { }
  try { $win.Close() } catch { }
  try { [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown() } catch { }
}

$win.Add_SourceInitialized({
  try {
    $helper = [System.Windows.Interop.WindowInteropHelper]::new($win)
    $script:OverlayHwnd = $helper.Handle
    Write-Dbg "source initialized overlayHwnd=$($script:OverlayHwnd)"
    $ex = [QtsNative]::GetWindowLongPtr($script:OverlayHwnd, -20).ToInt64()
    $ex = $ex -bor 0x00000020 -bor 0x00000080 -bor 0x08000000  # WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
    [void][QtsNative]::SetWindowLongPtr($script:OverlayHwnd, -20, [IntPtr]$ex)

    $script:QoderHwnd = [QtsNative]::FindQoderWindow()
    Write-Dbg "initial qoder hwnd=$($script:QoderHwnd)"
    if ($script:QoderHwnd -ne [IntPtr]::Zero) {
      $script:WasForeground = ([QtsNative]::GetForegroundWindow() -eq $script:QoderHwnd)
      $script:QoderProcHandle = [QtsNative]::OpenProcess(0x1000, $false, [QtsNative]::WindowPid($script:QoderHwnd))
    }
    Apply-Appearance "dark" 0.0

    $script:TrackTimer.Interval = [TimeSpan]::FromMilliseconds(200)
    $script:TrackTimer.Add_Tick({ Update-Position })
    $script:TrackTimer.Start()

    $script:StatsTimer.Interval = [TimeSpan]::FromMilliseconds($script:RefreshMs)
    $script:StatsTimer.Add_Tick({ Refresh-Stats })
    $script:StatsTimer.Start()

    $script:HoverTimer.Interval = [TimeSpan]::FromMilliseconds(50)
    $script:HoverTimer.Add_Tick({ Update-Hover })
    $script:HoverTimer.Start()
    Write-Dbg "timers started"
  } catch {
    Write-Dbg "source initialized failed: $($_.Exception.Message)"
    try { Microsoft.PowerShell.Utility\Write-Error $_ } catch { }
  }
})

$tipWin.Add_SourceInitialized({
  try {
    $tipHelper = [System.Windows.Interop.WindowInteropHelper]::new($tipWin)
    $script:TooltipHwnd = $tipHelper.Handle
    $ex = [QtsNative]::GetWindowLongPtr($script:TooltipHwnd, -20).ToInt64()
    $ex = $ex -bor 0x00000020 -bor 0x00000080 -bor 0x08000000
    [void][QtsNative]::SetWindowLongPtr($script:TooltipHwnd, -20, [IntPtr]$ex)
    if ($script:OverlayHwnd -ne [IntPtr]::Zero) { $tipHelper.Owner = $script:OverlayHwnd }
  } catch {
    Write-Dbg "tooltip init failed: $($_.Exception.Message)"
  }
})

$win.Add_Closed({
  Stop-Timers
  try { [void]$mutex.ReleaseMutex() } catch { }
})

# ---------- 启动闸门：等 Qoder 主窗口就绪后再启动叠加条 ----------
# 条件：主窗口可见、未最小化、消息泵未挂起、进程启动 >=10 秒。不依赖像素校准：
# 叠加条显示前 Update-Position 会用排除自身区域的方式校准，未检测到页脚时保持隐藏。
# 闸门期间不启动定时器、不发 HTTP，仅每秒轻量探测，避免与主程序启动阶段争抢资源。
# 超时退出后由服务端巡检补拉起。
$gateReady = $false
for ($g = 0; $g -lt 120 -and -not $gateReady; $g++) {
  Start-Sleep -Milliseconds 1000
  if (($g % 5) -eq 0) {
    try { [System.IO.File]::WriteAllText($script:HeartbeatPath, [DateTime]::UtcNow.Ticks.ToString()) } catch { }
  }
  $h = [QtsNative]::FindQoderWindow()
  if ($h -eq [IntPtr]::Zero) { continue }
  if ([QtsNative]::IsIconic($h) -or -not [QtsNative]::IsWindowVisible($h)) { continue }
  if ([QtsNative]::IsHungAppWindow($h)) { continue }
  try {
    $uptime = ((Get-Date) - [System.Diagnostics.Process]::GetProcessById([int][QtsNative]::WindowPid($h)).StartTime).TotalSeconds
    if ($uptime -lt 10) { continue }
  } catch {
    continue
  }
  $script:QoderHwnd = $h
  $gateReady = $true
}
if (-not $gateReady) {
  Write-Dbg "startup gate: qoder not ready within 120s; exit"
  exit 0
}
Write-Dbg "startup gate: qoder ready"

$win.Show()
$win.Visibility = [System.Windows.Visibility]::Hidden
$script:Visible = $false
$tipWin.Show()
$tipWin.Visibility = [System.Windows.Visibility]::Hidden
$script:TipShown = $false
Refresh-Stats
Update-Position

[System.Windows.Threading.Dispatcher]::Run()
