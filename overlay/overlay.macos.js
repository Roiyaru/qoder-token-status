// Qoder Token 状态栏 - 主界面底部叠加层 (macOS JXA / Cocoa)
// 说明 / Notes:
//   依赖策略：仅支持 macOS 12+ 自带的最新稳定版 osascript（JXA + Cocoa ObjC 桥接），
//   无第三方依赖、无需安装；由 server/adapters.mjs 的 darwin-jxa-cocoa 适配器探测
//   系统版本后拉起，更新的 macOS 稳定版本自动按前向兼容处理。
//   不修改 Qoder 安装文件：创建一个透明、鼠标穿透、不抢焦点的 NSPanel，
//   停靠在 Qoder 主窗口底部中间，实时 3 秒从插件本地回环端点读取数据；数据 30 秒无变化后
//   停止实时刷新并保留上次快照，仅每 15 秒探活；切换任务/会话后立即拉取一次对应快照。
//   仅在 Qoder 为主应用且主窗口可见时显示，切到其他应用/最小化时自动隐藏并暂停轮询。
//   中英文文案跟随 /stats 返回的 language 字段。
//   自适应：截取主窗口底部条带（CGWindowListCreateImage，仅该窗口内容；需「屏幕录制」权限），
//   检测原生页脚行的垂直位置，并以页脚行左右原生内容簇之间的空隙横向居中（适配侧栏开合、
//   窗口宽度与中英文文字宽度）；页脚行中部被整段文字占据的非会话页面不显示。
//   截图不可用（无权限）时退回按窗口居中的固定基线。
//   理论适配，未在 macOS 实机验证 (theoretical macOS port, not verified on real hardware)。
// 运行 / Run: osascript -l JavaScript overlay.macos.js <port> <logPath>

ObjC.import("Cocoa");

var BASE_BAR_HEIGHT = 22;
var BASE_FONT_SIZE = 13;
var BASE_TIP_FONT_SIZE = 12;
var BASE_GAP_ICON = 5;
var BASE_GAP_SEG = 22;
var BASE_ICON_SIZE = 14;
var BASE_RING_SIZE = 16;
var MIN_UI_SCALE = 0.78;
var MAX_UI_SCALE = 1.5;
var MAX_LOG_BYTES = 256 * 1024;
var ACTIVE_WINDOW_MS = 15 * 1000;

var PALETTES = {
  light: {
    fg: "#757575", icon: "#828282", track: "#E6E6E6", fill: "#3D3D3D",
    warn: "#B26A09", danger: "#C0392F", tipBg: "#FFFFFF", tipBorder: "#D9D9D9", tipFg: "#333333",
  },
  dark: {
    fg: "#B3BAB4", icon: "#9FA8A1", track: "#3B423D", fill: "#D9E0DA",
    warn: "#E0A04A", danger: "#F07167", tipBg: "#171717", tipBorder: "#343935", tipFg: "#B3BAB4",
  },
};

function isNil(value) {
  return !value || (typeof value.isNil === "function" && value.isNil());
}

function run(argv) {
  var port = parseInt(argv[0], 10) || 47821;
  var logPath = argv[1] || "";
  var statsUrl = "http://127.0.0.1:" + port + "/stats";

  function envNumber(name, fallback, min, max) {
    try {
      var raw = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey(name));
      var value = parseFloat(raw);
      if (!isFinite(value)) return fallback;
      return Math.min(max, Math.max(min, value));
    } catch (e) {
      return fallback;
    }
  }

  var refreshMs = envNumber("QODER_TOKEN_STATUS_REFRESH_MS", 3000, 1000, 60000);
  var idleStopMs = envNumber("QODER_TOKEN_STATUS_IDLE_MS", 30000, 5000, 600000);
  var idleProbeMs = envNumber("QODER_TOKEN_STATUS_IDLE_PROBE_MS", 15000, 5000, 300000);
  var bottomOffset = envNumber("QODER_TOKEN_STATUS_BOTTOM_OFFSET", 32.5, 16, 64);
  var hasBottomOffsetEnv = false;
  try {
    hasBottomOffsetEnv = String(ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey("QODER_TOKEN_STATUS_BOTTOM_OFFSET")) || "").trim() !== "";
  } catch (e) {
    hasBottomOffsetEnv = false;
  }
  var forcedScale = envNumber("QODER_TOKEN_STATUS_FONT_SCALE", 0, 0, 2);

  function clampScale(value) {
    if (!isFinite(value) || value <= 0) return 1;
    return Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, value));
  }

  // 自适应缩放：优先环境变量；否则按系统 UI 字体大小相对 13pt 基线估算；
  // 窗口宽度不足以容纳整条状态栏时在 applyPosition 中进一步等比缩小（0.78–1.5）。
  function detectSystemFontScale() {
    try {
      var systemSize = Number($.NSFont.systemFontSize) || BASE_FONT_SIZE;
      if (systemSize > 0) return clampScale(systemSize / BASE_FONT_SIZE);
    } catch (e) {
      // fall through to baseline scale
    }
    return 1;
  }

  function metricsFor(scale) {
    var s = clampScale(scale || 1);
    return {
      scale: s,
      barHeight: BASE_BAR_HEIGHT * s,
      fontSize: BASE_FONT_SIZE * s,
      tipFontSize: BASE_TIP_FONT_SIZE * s,
      iconSize: BASE_ICON_SIZE * s,
      ringSize: BASE_RING_SIZE * s,
      gapIcon: BASE_GAP_ICON * s,
      gapSeg: BASE_GAP_SEG * s,
      padX: 2 * s,
    };
  }

  var baseScale = forcedScale > 0 ? clampScale(forcedScale) : detectSystemFontScale();

  function log(message) {
    if (!logPath) return;
    try {
      var fm = $.NSFileManager.defaultManager;
      var path = $(logPath);
      if (fm.fileExistsAtPath(path)) {
        var attrs = fm.attributesOfItemAtPathError(path, null);
        var size = attrs ? Number(ObjC.unwrap(attrs.objectForKey("NSFileSize"))) : 0;
        if (size > MAX_LOG_BYTES) fm.removeItemAtPathError(path, null);
      }
      var line = "[" + new Date().toISOString() + "] " + message + "\n";
      if (!fm.fileExistsAtPath(path)) {
        $(line).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null);
      } else {
        var fh = $.NSFileHandle.fileHandleForWritingAtPath(path);
        if (fh) {
          fh.seekToEndOfFile;
          fh.writeData($(line).dataUsingEncoding($.NSUTF8StringEncoding));
          fh.closeFile;
        }
      }
    } catch (e) {
      // logging must never break the overlay
    }
  }

  var tmpDir = String(ObjC.unwrap($.NSTemporaryDirectory()) || "/tmp").replace(/\/+$/, "");
  var lockPath = tmpDir + "/qoder-token-status-overlay-macos.lock";
  var hbPath = tmpDir + "/qoder-token-status-overlay.hb";
  var selfPid = $.NSProcessInfo.processInfo.processIdentifier;

  function writeHeartbeat() {
    try {
      $(String(Date.now())).writeToFileAtomicallyEncodingError(hbPath, true, $.NSUTF8StringEncoding, null);
    } catch (e) {
      // heartbeat must never break the overlay
    }
  }

  // 单实例锁：旧实例退出前（最长约 15 秒）新实例等待接手。
  function acquireLock() {
    var fm = $.NSFileManager.defaultManager;
    for (var i = 0; i < 120; i++) {
      if (!fm.fileExistsAtPath($(lockPath))) {
        $(String(selfPid)).writeToFileAtomicallyEncodingError($(lockPath), true, $.NSUTF8StringEncoding, null);
        return true;
      }
      var other = 0;
      try {
        var raw = $.NSData.dataWithContentsOfFile($(lockPath));
        if (raw) {
          var readText = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(raw, $.NSUTF8StringEncoding));
          other = parseInt(String(readText || "").trim(), 10) || 0;
        }
      } catch (e) {
        other = 0;
      }
      var alive = false;
      if (other > 0 && other !== selfPid) {
        try {
          alive = !isNil($.NSRunningApplication.runningApplicationWithProcessIdentifier(other));
        } catch (e) {
          alive = false;
        }
      }
      if (!alive) {
        fm.removeItemAtPathError($(lockPath), null);
        continue;
      }
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.25));
    }
    return false;
  }

  if (!acquireLock()) return;

  var app = $.NSApplication.sharedApplication;
  app.setActivationPolicy(1); // NSApplicationActivationPolicyAccessory

  var state = {
    lang: "zh",
    appearance: "dark",
    stats: null,
    hasStats: false,
    failCount: 0,
    visible: false,
    tipShown: false,
    hoverSeg: 0,
    segments: [],
    qoder: null,
    qoderActive: false,
    lastQoderSeen: Date.now(),
    lastFetchAt: 0,
    currentFrame: null,
    lastFrameKey: "",
    imageSig: "",
    stopped: false,
    displayedTitle: null,
    lastWindowTitle: undefined,
    lastSessionId: null,
    lastSig: null,
    lastChangeAt: Date.now(),
    lastUiKey: "",
    idle: false,
    statsTimer: null,
    baseScale: baseScale,
    uiScale: baseScale,
    view: null,
    level: "ok",
    gapL: null,
    gapR: null,
    rowCenter: bottomOffset,
    footerOk: true,
    nextCalibAt: 0,
    calibGeomKey: "",
    calibUnavailable: 0,
    anchorMode: "auto",
  };
  var ui = null;
  var timers = [];

  var SIGNATURE_FIELDS = [
    "sessionId", "title", "turns", "steps", "tokPerSec", "ttftMs", "ttftAvgMs", "ttftSamples", "totalTokens", "inputTokens", "outputTokens",
    "cachedTokens", "cacheHit", "compactionCount", "contextPercent", "contextTokens", "contextWindow",
    "model", "reasoningEffort", "updatedAt",
  ];

  function statsSignature(stats) {
    return SIGNATURE_FIELDS.map(function (key) {
      return stats[key] == null ? "" : String(stats[key]);
    }).join("|");
  }

  function T(zh, en) {
    return state.lang === "en" ? en : zh;
  }

  function colorFromHex(hex) {
    var clean = String(hex || "#000000").replace("#", "");
    var r = parseInt(clean.slice(0, 2), 16) / 255;
    var g = parseInt(clean.slice(2, 4), 16) / 255;
    var b = parseInt(clean.slice(4, 6), 16) / 255;
    return $.NSColor.colorWithSRGBRedGreenBlueAlpha(r, g, b, 1);
  }

  function fmtTokens(n) {
    n = Math.max(0, Number(n) || 0);
    if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e5) return String(Math.round(n / 1e3)) + "K";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(Math.round(n));
  }

  function formatLatencyMs(value) {
    if (value === null || value === undefined || value === "") return "—";
    var num = Number(value);
    if (!isFinite(num) || num < 0) return "—";
    if (num < 1000) return Math.round(num) + "ms";
    return (num / 1000).toFixed(1) + "s";
  }

  function clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }

  function textAttrs(size) {
    var attrs = $.NSMutableDictionary.alloc.init;
    attrs.setObjectForKey($.NSFont.systemFontOfSize(size), $.NSFontAttributeName);
    return attrs;
  }

  function measureText(text, size) {
    try {
      var sz = $(String(text)).sizeWithAttributes(textAttrs(size));
      return Number(sz.width) || 0;
    } catch (e) {
      return String(text).length * size * 0.62;
    }
  }

  // ---------- 图标绘制（24×24 线性坐标，非翻转 NSImage 画布） ----------
  function toNSPoint(x, y, size) {
    var s = size / 24;
    return $.NSMakePoint(x * s, size - y * s);
  }

  function strokePolyline(points, size, color, lineWidth) {
    if (!points || points.length < 2) return;
    var path = $.NSBezierPath.bezierPath;
    path.setLineWidth(lineWidth);
    path.setLineCapStyle(1); // round
    path.setLineJoinStyle(1); // round
    color.setStroke;
    var p0 = toNSPoint(points[0][0], points[0][1], size);
    path.moveToPoint(p0);
    for (var i = 1; i < points.length; i++) {
      path.lineToPoint(toNSPoint(points[i][0], points[i][1], size));
    }
    path.stroke;
  }

  function ellipsePoints(cx, cy, rx, ry, a0, a1, steps) {
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var t = a0 + ((a1 - a0) * i) / steps;
      pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
    }
    return pts;
  }

  function makeIconImage(kind, colorHex, size) {
    size = size || BASE_ICON_SIZE;
    var strokeWidth = (1.8 * size) / BASE_ICON_SIZE;
    var color = colorFromHex(colorHex);
    var img = $.NSImage.alloc.initWithSize($.NSMakeSize(size, size));
    img.lockFocus;
    try {
      if (kind === "gauge") {
        var arc = [];
        for (var deg = 150; deg <= 390; deg += 6) {
          var rad = (deg * Math.PI) / 180;
          arc.push([12 + 10 * Math.cos(rad), 14 + 10 * Math.sin(rad)]);
        }
        strokePolyline(arc, size, color, strokeWidth);
        strokePolyline([[12, 14], [16, 10]], size, color, strokeWidth);
      } else if (kind === "db") {
        strokePolyline(ellipsePoints(12, 5, 9, 3, 0, Math.PI * 2, 28), size, color, strokeWidth);
        strokePolyline([[3, 5], [3, 19]], size, color, strokeWidth);
        strokePolyline([[21, 5], [21, 19]], size, color, strokeWidth);
        strokePolyline(ellipsePoints(12, 12, 9, 3, 0, Math.PI, 16), size, color, strokeWidth);
        strokePolyline(ellipsePoints(12, 19, 9, 3, 0, Math.PI, 16), size, color, strokeWidth);
      }
    } finally {
      img.unlockFocus;
    }
    return img;
  }

  function makeRingImage(appearance, pct, level, size) {
    size = size || BASE_RING_SIZE;
    var pal = PALETTES[appearance] || PALETTES.dark;
    var ratio = size / BASE_RING_SIZE;
    var r = 6.5 * ratio;
    var cx = size / 2;
    var cy = size / 2;
    var stroke = 2 * ratio;
    var img = $.NSImage.alloc.initWithSize($.NSMakeSize(size, size));
    img.lockFocus;
    try {
      var track = $.NSBezierPath.bezierPath;
      track.setLineWidth(stroke);
      track.appendBezierPathWithOvalInRect($.NSMakeRect(cx - r, cy - r, r * 2, r * 2));
      colorFromHex(pal.track).setStroke;
      track.stroke;
      if (pct > 0.004) {
        var fillColor = level === "danger" ? pal.danger : level === "warn" ? pal.warn : pal.fill;
        var path = $.NSBezierPath.bezierPath;
        path.setLineWidth(stroke);
        path.setLineCapStyle(1);
        var total = pct >= 0.999 ? 1 : pct;
        var steps = Math.max(6, Math.ceil(total * 72));
        var startX = cx + r * Math.sin(0);
        var startY = cy + r * Math.cos(0);
        path.moveToPoint($.NSMakePoint(startX, startY));
        for (var i = 1; i <= steps; i++) {
          var theta = total * 2 * Math.PI * (i / steps);
          path.lineToPoint($.NSMakePoint(cx + r * Math.sin(theta), cy + r * Math.cos(theta)));
        }
        colorFromHex(fillColor).setStroke;
        path.stroke;
      }
    } finally {
      img.unlockFocus;
    }
    return img;
  }

  // ---------- 窗口与控件 ----------
  function makeLabel(text, size) {
    var label = $.NSTextField.labelWithString($(text));
    label.setFont($.NSFont.systemFontOfSize(size));
    label.setAlignment(0);
    label.setFrame($.NSMakeRect(0, 0, 10, size + 5));
    return label;
  }

  function makePanel(ignoresMouse) {
    var m = metricsFor(state.uiScale);
    var rect = $.NSMakeRect(-10000, -10000, 10, m.barHeight);
    var style = $.NSWindowStyleMaskBorderless | ($.NSWindowStyleMaskNonactivatingPanel || 128);
    var panel = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer(rect, style, $.NSBackingStoreBuffered, false);
    panel.setOpaque(false);
    panel.setBackgroundColor($.NSColor.clearColor);
    panel.setHasShadow(false);
    panel.setIgnoresMouseEvents(Boolean(ignoresMouse));
    panel.setLevel(3); // NSFloatingWindowLevel
    panel.setCollectionBehavior(1 | 16 | 256); // CanJoinAllSpaces | Stationary | FullScreenAuxiliary
    panel.setHidesOnDeactivate(false);
    panel.setBecomesKeyOnlyIfNeeded(true);
    return panel;
  }

  function buildUi() {
    var m = metricsFor(state.uiScale);
    var panel = makePanel(true);
    var content = $.NSView.alloc.initWithFrame($.NSMakeRect(0, 0, 10, m.barHeight));
    panel.setContentView(content);

    var icons = {
      gauge: $.NSImageView.alloc.initWithFrame($.NSMakeRect(0, 0, m.iconSize, m.iconSize)),
      db: $.NSImageView.alloc.initWithFrame($.NSMakeRect(0, 0, m.iconSize, m.iconSize)),
      ring: $.NSImageView.alloc.initWithFrame($.NSMakeRect(0, 0, m.ringSize, m.ringSize)),
    };
    var labels = {
      t1: makeLabel("", m.fontSize),
      t2: makeLabel("", m.fontSize),
      t3: makeLabel("", m.fontSize),
    };
    content.addSubview(icons.gauge);
    content.addSubview(labels.t1);
    content.addSubview(icons.db);
    content.addSubview(labels.t2);
    content.addSubview(icons.ring);
    content.addSubview(labels.t3);

    var tipPanel = makePanel(true);
    var tipBox = $.NSBox.alloc.initWithFrame($.NSMakeRect(0, 0, 10, 24));
    tipBox.setBoxType(4); // NSBoxCustom
    tipBox.setTitlePosition(0); // NSNoTitle
    tipBox.setBorderWidth(1);
    tipBox.setCornerRadius(Math.round(6 * m.scale));
    tipBox.setContentViewMargins($.NSMakeSize(0, 0));
    tipBox.setFillColor(colorFromHex(PALETTES.dark.tipBg));
    tipBox.setBorderColor(colorFromHex(PALETTES.dark.tipBorder));
    var tipLabel = makeLabel("", m.tipFontSize);
    tipBox.addSubview(tipLabel);
    tipPanel.setContentView(tipBox);

    return {
      panel: panel,
      content: content,
      icons: icons,
      labels: labels,
      tipPanel: tipPanel,
      tipBox: tipBox,
      tipLabel: tipLabel,
    };
  }

  function hideOverlay() {
    if (state.visible && ui) {
      try {
        ui.panel.orderOut(null);
      } catch (e) {
        // ignore
      }
      state.visible = false;
      log("hide overlay");
    }
    hideTip();
  }

  function showOverlay() {
    if (!state.visible && ui) {
      try {
        ui.panel.orderFrontRegardless;
      } catch (e) {
        // ignore
      }
      state.visible = true;
      log("show overlay");
    }
  }

  function hideTip() {
    if (state.tipShown && ui) {
      try {
        ui.tipPanel.orderOut(null);
      } catch (e) {
        // ignore
      }
      state.tipShown = false;
    }
    state.hoverSeg = 0;
  }

  // ---------- 数据文案 ----------
  function buildViewData(stats) {
    var lang = state.lang;
    var turns = Math.max(0, Math.round(Number(stats.turns) || 0));
    var steps = Math.max(0, Math.round(Number(stats.steps) || 0));
    var speed = Number(stats.tokPerSec) > 0 ? String(Math.round(Number(stats.tokPerSec))) : "—";
    var ttft = formatLatencyMs(stats.ttftMs);
    var ttftAvg = formatLatencyMs(stats.ttftAvgMs);
    var ttftSamples = Number(stats.ttftSamples);
    if (!isFinite(ttftSamples) || ttftSamples < 0) ttftSamples = 0;
    ttftSamples = Math.round(ttftSamples);
    var total = fmtTokens(Math.max(0, Number(stats.totalTokens) || 0));
    var cache = steps > 0 ? String(Math.round(clamp01(Number(stats.cacheHit) || 0) * 100)) + "%" : "—";
    var ctxPct = null;
    if (typeof stats.contextPercent === "number" && isFinite(stats.contextPercent)) ctxPct = clamp01(stats.contextPercent);
    var ctx = ctxPct === null ? "—" : String(Math.round(ctxPct * 100)) + "%";
    var tipCtxDetail = "";
    if (Number(stats.contextWindow) > 0) {
      var parts = fmtTokens(Number(stats.contextTokens) || 0) + " / " + fmtTokens(stats.contextWindow) + " tokens";
      tipCtxDetail = lang === "en" ? ": approx. " + parts : "：约 " + parts;
    }
    var t1 = lang === "en"
      ? turns + " turns " + steps + " steps · " + speed + " tok/s · TTFT " + ttft
      : turns + " 轮 " + steps + " 步 · " + speed + " tok/s · 首字 " + ttft;
    var t2 = lang === "en"
      ? total + " tok · cache hit " + cache
      : total + " tok · 缓存命中 " + cache;
    var tip1 = lang === "en"
      ? "Session turns/steps/speed & TTFT (local estimate); " +
        (ttftSamples > 0 ? "latest " + ttft + " · avg " + ttftAvg + " (" + ttftSamples + " turns)" : "no TTFT samples yet")
      : "本会话的轮/步/输出速度与首字延迟（本地估算）；" +
        (ttftSamples > 0 ? "最近 " + ttft + " · 平均 " + ttftAvg + "（" + ttftSamples + " 轮）" : "暂无首字记录");
    var tip2 = T(
      "累计消耗 token 与缓存命中率（完成轮次取真实值，进行中为估算）",
      "Total tokens consumed and cache hit rate (real values for completed turns, estimated for the current turn)"
    );
    var tip3 = T("上下文占用", "Context usage") + tipCtxDetail;
    return { t1: t1, t2: t2, t3: ctx, pct: ctxPct === null ? 0 : ctxPct, tips: [tip1, tip2, tip3] };
  }

  // 自适应布局：按当前 uiScale 重新计算尺寸、字号、图标与分段区间
  function renderBar(view) {
    if (!view) return;
    var m = metricsFor(state.uiScale);
    var pal = PALETTES[state.appearance];
    var labelH = m.fontSize + 5 * m.scale;
    var yText = Math.round((m.barHeight - labelH) / 2);
    var yIcon = Math.round((m.barHeight - m.iconSize) / 2);
    var yRing = Math.round((m.barHeight - m.ringSize) / 2);
    var mainFont = $.NSFont.systemFontOfSize(m.fontSize);
    ui.labels.t1.setFont(mainFont);
    ui.labels.t2.setFont(mainFont);
    ui.labels.t3.setFont(mainFont);

    var w1 = Math.ceil(measureText(view.t1, m.fontSize)) + 2;
    var w2 = Math.ceil(measureText(view.t2, m.fontSize)) + 2;
    var w3 = Math.ceil(measureText(view.t3, m.fontSize)) + 2;

    var x = m.padX;
    var seg1 = { x0: x, x1: 0 };
    ui.icons.gauge.setFrame($.NSMakeRect(x, yIcon, m.iconSize, m.iconSize));
    x += m.iconSize + m.gapIcon;
    ui.labels.t1.setFrame($.NSMakeRect(x, yText, w1, labelH));
    seg1.x1 = x + w1;
    x = seg1.x1 + m.gapSeg;

    var seg2 = { x0: x, x1: 0 };
    ui.icons.db.setFrame($.NSMakeRect(x, yIcon, m.iconSize, m.iconSize));
    x += m.iconSize + m.gapIcon;
    ui.labels.t2.setFrame($.NSMakeRect(x, yText, w2, labelH));
    seg2.x1 = x + w2;
    x = seg2.x1 + m.gapSeg;

    var seg3 = { x0: x, x1: 0 };
    ui.icons.ring.setFrame($.NSMakeRect(x, yRing, m.ringSize, m.ringSize));
    x += m.ringSize + m.gapIcon;
    ui.labels.t3.setFrame($.NSMakeRect(x, yText, w3, labelH));
    seg3.x1 = x + w3;
    x = seg3.x1 + m.padX;

    var fgColor = colorFromHex(pal.fg);
    ui.labels.t1.setStringValue($(view.t1));
    ui.labels.t2.setStringValue($(view.t2));
    ui.labels.t3.setStringValue($(view.t3));
    ui.labels.t1.setTextColor(fgColor);
    ui.labels.t2.setTextColor(fgColor);
    ui.labels.t3.setTextColor(fgColor);

    var level = view.pct >= 0.95 ? "danger" : view.pct >= 0.8 ? "warn" : "ok";
    state.level = level;
    var imageSig = state.appearance + "|" + level + "|" + Math.round(view.pct * 1000) + "|" + Math.round(m.scale * 100);
    if (imageSig !== state.imageSig) {
      state.imageSig = imageSig;
      ui.icons.gauge.setImage(makeIconImage("gauge", pal.icon, m.iconSize));
      ui.icons.db.setImage(makeIconImage("db", pal.icon, m.iconSize));
      ui.icons.ring.setImage(makeRingImage(state.appearance, view.pct, level, m.ringSize));
    }

    state.segments = [
      { x0: seg1.x0, x1: seg1.x1, tip: view.tips[0] },
      { x0: seg2.x0, x1: seg2.x1, tip: view.tips[1] },
      { x0: seg3.x0, x1: seg3.x1, tip: view.tips[2] },
    ];
    state.barWidth = Math.ceil(x);
    state.barHeight = m.barHeight;

    ui.tipBox.setFillColor(colorFromHex(pal.tipBg));
    ui.tipBox.setBorderColor(colorFromHex(pal.tipBorder));
    ui.tipBox.setCornerRadius(Math.round(6 * m.scale));
    ui.tipLabel.setFont($.NSFont.systemFontOfSize(m.tipFontSize));
    ui.tipLabel.setTextColor(colorFromHex(pal.tipFg));
  }

  function applyStats(stats) {
    state.stats = stats;
    state.hasStats = true;
    if (stats.language === "en" || stats.language === "zh") state.lang = stats.language;
    state.appearance = stats.appearance === "light" ? "light" : "dark";
    state.view = buildViewData(stats);
    state.uiScale = state.baseScale;
    state.imageSig = "";
    hideTip();
    renderBar(state.view);
    applyPosition();
  }

  // ---------- Qoder 主窗口跟踪 ----------
  function primaryScreenHeight() {
    try {
      var screens = $.NSScreen.screens;
      if (screens && Number(screens.count) > 0) return Number(screens.objectAtIndex(0).frame.size.height) || 1080;
    } catch (e) {
      // ignore
    }
    return 1080;
  }

  function findQoderWindow() {
    try {
      var raw = $.CGWindowListCopyWindowInfo(1 | 16, 0); // OnScreenOnly | ExcludeDesktopElements
      if (!raw) return null;
      var list = ObjC.deepUnwrap(ObjC.castRefToObject(raw));
      if (!list || !list.length) return null;
      var best = null;
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item) continue;
        if (Number(item.kCGWindowLayer) !== 0) continue;
        var owner = String(item.kCGWindowOwnerName || "");
        if (!/qoder/i.test(owner)) continue;
        var bounds = item.kCGWindowBounds;
        if (!bounds) continue;
        var x = Number(bounds.X);
        var y = Number(bounds.Y);
        var width = Number(bounds.Width);
        var height = Number(bounds.Height);
        if (!(width > 200 && height > 150)) continue;
        var area = width * height;
        if (!best || area > best.area) {
          var title = null;
          if (typeof item.kCGWindowName === "string" && item.kCGWindowName.trim()) title = item.kCGWindowName.trim();
          best = { id: Number(item.kCGWindowNumber) || 0, x: x, y: y, width: width, height: height, area: area, title: title };
        }
      }
      return best;
    } catch (e) {
      return null;
    }
  }

  function isQoderFrontmost() {
    try {
      var front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      if (isNil(front)) return false;
      var name = String(ObjC.unwrap(front.localizedName) || "");
      var bundle = String(ObjC.unwrap(front.bundleIdentifier) || "");
      return /qoder/i.test(name) || /qoder/i.test(bundle);
    } catch (e) {
      return false;
    }
  }

  function isQoderRunning() {
    try {
      var apps = $.NSWorkspace.sharedWorkspace.runningApplications;
      var count = apps ? Number(apps.count) : 0;
      for (var i = 0; i < count; i++) {
        var item = apps.objectAtIndex(i);
        if (isNil(item)) continue;
        var name = String(ObjC.unwrap(item.localizedName) || "");
        var bundle = String(ObjC.unwrap(item.bundleIdentifier) || "");
        if (/qoder/i.test(name) || /qoder/i.test(bundle)) return true;
      }
    } catch (e) {
      // ignore
    }
    return false;
  }

  // ---------- 页脚像素校准（与 Windows / Linux 同一算法） ----------
  function decodeBase64(text) {
    var table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var out = [];
    var buf = 0;
    var bits = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === "=") break;
      var v = table.indexOf(ch);
      if (v < 0) continue;
      buf = (buf << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((buf >> bits) & 0xff);
      }
    }
    return out;
  }

  // 截取 Qoder 主窗口底部条带（窗口中线两侧各 520pt，右侧裁掉 96pt 角落区域）。
  // 只取该窗口自身内容，需要运行本脚本的进程持有「屏幕录制」权限；无权限时返回 null。
  function captureFooterStrip(win) {
    var midX = win.x + win.width / 2;
    var x0 = Math.max(win.x + 4, midX - 520);
    var x1 = Math.min(win.x + win.width - 4 - 96, midX + 520);
    var width = Math.round(x1 - x0);
    var height = 84;
    if (!(width >= 140)) return null;
    var y0 = Math.round(win.y + win.height - (8 + height));
    var image = null;
    try {
      // kCGWindowListOptionOnScreenOnly | kCGWindowListOptionIncludingWindow
      image = $.CGWindowListCreateImage($.CGRectMake(x0, y0, width, height), 1 | 8, Number(win.id) || 0, 0);
    } catch (e) {
      return null;
    }
    if (!image || isNil(image)) return null;
    var imgW = Number($.CGImageGetWidth(image)) || 0;
    var imgH = Number($.CGImageGetHeight(image)) || 0;
    var bpp = Number($.CGImageGetBitsPerPixel(image)) || 0;
    var stride = Number($.CGImageGetBytesPerRow(image)) || 0;
    if (!(imgW > 0 && imgH > 0 && bpp === 32 && stride >= imgW * 4)) return null;
    // kCGBitmapByteOrder32Little 时内存序为 B,G,R,A，否则为 A,R,G,B
    var bgra = ((Number($.CGImageGetBitmapInfo(image)) || 0) & 8) !== 0;
    var provider = $.CGImageGetDataProvider(image);
    var data = provider ? $.CGDataProviderCopyData(provider) : null;
    if (!data || isNil(data)) return null;
    var bytes = null;
    try {
      var nsdata = ObjC.castRefToObject(data);
      var b64 = ObjC.unwrap(nsdata.base64EncodedStringWithOptions(0));
      if (!b64) return null;
      bytes = decodeBase64(b64);
    } catch (e) {
      return null;
    }
    if (bytes.length < stride * imgH) return null;
    var pxScale = imgW / width;
    return { bytes: bytes, stride: stride, w: imgW, h: imgH, pxScale: pxScale, bgra: bgra, x0: x0, midCol: Math.round((midX - x0) * pxScale) };
  }

  // 页脚行纵向范围与字形带高门槛（DIP）与 Windows / Linux 一致；固定基线时只校准横向。
  function analyzeFooterStrip(strip) {
    // 返回 { ok:false, reason } 或 { ok:true, centerY, gapL, gapR }（像素，相对条带）
    var step = Math.max(3, Math.round(3 * strip.pxScale));
    var ex0 = -1;
    var ex1 = -1;
    var frame = state.visible ? state.currentFrame : null;
    if (frame) {
      ex0 = Math.round((frame.x - 8 - strip.x0) * strip.pxScale);
      ex1 = Math.round((frame.x + frame.w + 8 - strip.x0) * strip.pxScale);
    }
    var xs = [];
    for (var px = 0; px < strip.w; px += step) {
      if (px >= ex0 && px <= ex1) continue;
      xs.push(px);
    }
    var n = xs.length;
    var h = strip.h;
    if (n < 8 || h < 8) return { ok: false, reason: "nocontent" };
    var rows = [];
    var flat = [];
    for (var y = 0; y < h; y++) {
      var rowOff = y * strip.stride;
      var line = new Array(n);
      for (var i = 0; i < n; i++) {
        var off = rowOff + xs[i] * 4;
        var r = strip.bgra ? strip.bytes[off + 2] : strip.bytes[off + 1];
        var g = strip.bytes[off + 1];
        var b = strip.bgra ? strip.bytes[off] : strip.bytes[off + 3];
        var lum = (r * 30 + g * 59 + b * 11) / 100 | 0;
        line[i] = lum;
        flat.push(lum);
      }
      rows.push(line);
    }
    flat.sort(function (a, b) { return a - b; });
    var bg = flat[flat.length >> 1];
    var scores = new Array(h);
    var maxScore = 0;
    for (var y2 = 0; y2 < h; y2++) {
      var c = 0;
      var ln = rows[y2];
      for (var i2 = 0; i2 < n; i2++) {
        var d = ln[i2] - bg;
        if (d < 0) d = -d;
        if (d > 26) c++;
      }
      scores[y2] = c;
      if (c > maxScore) maxScore = c;
    }
    if (maxScore < 6) return { ok: false, reason: "nocontent" };
    var strong = Math.max(3, n * 0.025);
    var low = Math.max(1.5, n * 0.006);
    var minPeak = Math.max(8, n * 0.02);
    var bestOffset = 1e12;
    var bestCenter = -1;
    var bestHeight = 0;
    var bestLo = 0;
    var bestHi = 0;
    var yHi = h - 1;
    while (yHi >= 0) {
      if (scores[yHi] < strong) {
        yHi--;
        continue;
      }
      var yLo = yHi;
      while (yLo - 1 >= 0 && scores[yLo - 1] >= strong) yLo--;
      var peak = 0;
      for (var yy = yLo; yy <= yHi; yy++) if (scores[yy] > peak) peak = scores[yy];
      if (peak >= minPeak) {
        var eLo = yLo;
        var eHi = yHi;
        while (eLo - 1 >= 0 && scores[eLo - 1] >= low) eLo--;
        while (eHi + 1 < h && scores[eHi + 1] >= low) eHi++;
        var bh = eHi - eLo + 1;
        if (bh >= 4 && bh <= 70 * strip.pxScale) {
          var sumW = 0;
          var sumYS = 0;
          for (var y3 = eLo; y3 <= eHi; y3++) {
            sumW += scores[y3];
            sumYS += y3 * scores[y3];
          }
          var center = sumW > 0 ? sumYS / sumW : (eLo + eHi) / 2;
          var offset = (h - 1) - center;
          if (offset < bestOffset) {
            bestOffset = offset;
            bestCenter = center;
            bestHeight = bh;
            bestLo = eLo;
            bestHi = eHi;
          }
        }
      }
      yHi = yLo - 1;
    }
    if (bestCenter < 0) return { ok: false, reason: "nocontent" };
    var centerDip = 92 - bestCenter / strip.pxScale;
    var heightDip = bestHeight / strip.pxScale;
    if (centerDip < 20 || centerDip > 46 || heightDip < 9 || heightDip > 19.5) return { ok: false, reason: "nofooter" };

    // 列占用：内容带任一行出现文字像素即视为占用；间距小于 mergeGap 的占用段并入同一簇。
    var mergeGap = Math.round(32 * strip.pxScale);
    var maxSpan = Math.round(320 * strip.pxScale);
    var occ = new Array(n);
    for (var i3 = 0; i3 < n; i3++) {
      var hit = false;
      for (var y4 = bestLo; y4 <= bestHi && !hit; y4++) {
        var dv = rows[y4][i3] - bg;
        hit = dv > 26 || dv < -26;
      }
      occ[i3] = hit;
    }
    var bestL = -1;
    var bestR = -1;
    var i0 = 0;
    while (i0 < n) {
      while (i0 < n && !occ[i0]) i0++;
      if (i0 >= n) break;
      var i1 = i0;
      while (i1 + 1 < n) {
        var j = i1 + 1;
        while (j < n && !occ[j]) j++;
        if (j >= n || xs[j] - xs[i1] > mergeGap) break;
        i1 = j;
      }
      var cL = xs[i0];
      var cR = xs[i1];
      if (cR < strip.midCol) {
        if (cR > bestL) bestL = cR;
      } else if (cL > strip.midCol) {
        if (bestR < 0 || cL < bestR) bestR = cL;
      } else {
        // 跨过窗口中线的簇：窄的视为左侧簇（长工作区名），宽的是整段居中文字
        if (cR - cL > maxSpan) return { ok: false, reason: "nofooter" };
        bestL = cR;
      }
      i0 = i1 + 1;
    }
    if (bestL < 0) return { ok: false, reason: "nofooter" };
    // 右侧无簇时按窗口中线镜像左缘；回退到条带右缘会让叠加条盖住右簇且无法自纠
    return { ok: true, centerY: bestCenter, gapL: bestL, gapR: bestR < 0 ? Math.min(strip.w, 2 * strip.midCol - bestL) : bestR };
  }

  function maybeCalibrate(win) {
    if (state.anchorMode !== "auto" || state.tipShown) return;
    var now = Date.now();
    if (now < state.nextCalibAt) return;
    state.nextCalibAt = now + 5000;
    var geomKey = [win.x, win.y, win.width, win.height].join(",");
    if (geomKey !== state.calibGeomKey) {
      state.calibGeomKey = geomKey;
      state.gapL = null;
      state.gapR = null;
    }
    var strip = null;
    var result = null;
    try {
      strip = captureFooterStrip(win);
      if (strip) result = analyzeFooterStrip(strip);
    } catch (e) {
      result = null;
    }
    if (!strip || !result || result.reason === "nocontent") {
      // 截图不可用（多为未授予屏幕录制权限）：退回按窗口居中的固定基线
      state.calibUnavailable++;
      if (state.calibUnavailable === 3) {
        state.anchorMode = "off";
        log("footer capture unavailable; fall back to window-centered overlay");
      }
      return;
    }
    state.calibUnavailable = 0;
    if (!result.ok) {
      // 非会话页面（页脚行缺失或中部被整段文字占据）：隐藏，稍后重测
      state.footerOk = false;
      return;
    }
    state.footerOk = true;
    if (!hasBottomOffsetEnv) state.rowCenter = 92 - result.centerY / strip.pxScale;
    var barW = Number(state.barWidth) || 10;
    var gapL = strip.x0 + result.gapL / strip.pxScale;
    var gapR = strip.x0 + result.gapR / strip.pxScale;
    // 空隙须容下整条叠加条并两侧各留 16pt；叠加条自身遮出的假空隙（两侧仅 8pt）在此被排除
    if (gapR - gapL >= barW + 32) {
      state.gapL = gapL;
      state.gapR = gapR;
    } else {
      state.gapL = null;
      state.gapR = null;
    }
  }

  function applyPosition() {
    if (!ui || !state.qoder) return;
    if (!state.hasStats || state.failCount >= 2 || !state.qoderActive) {
      hideOverlay();
      return;
    }
    var win = state.qoder;
    maybeCalibrate(win);
    if (!state.footerOk) {
      hideOverlay();
      return;
    }
    var available = win.width - 16;
    // 窗口宽度自适应：整条放不下时等比缩小（最低 0.78）；窗口变宽后再恢复基准缩放
    if (state.view && available > 0) {
      var barW0 = Number(state.barWidth) || 10;
      if (barW0 > available) {
        var shrunk = clampScale(state.uiScale * (available / barW0));
        if (shrunk < state.uiScale - 0.01) {
          state.uiScale = shrunk;
          log("ui scale shrunk to fit window: " + state.uiScale.toFixed(2));
          hideTip();
          renderBar(state.view);
        }
      } else if (state.uiScale < state.baseScale - 0.01) {
        var projected = barW0 * (state.baseScale / state.uiScale);
        if (projected <= available) {
          state.uiScale = state.baseScale;
          log("ui scale restored: " + state.uiScale.toFixed(2));
          hideTip();
          renderBar(state.view);
        }
      }
    }
    var barW = Number(state.barWidth) || 10;
    var barH = Number(state.barHeight) || metricsFor(state.uiScale).barHeight;
    if (barW + 16 > win.width) {
      hideOverlay();
      return;
    }
    var mainH = primaryScreenHeight();
    var qBottomNs = mainH - (win.y + win.height);
    var ox = win.x + (win.width - barW) / 2;
    if (state.gapL !== null && state.gapR - state.gapL >= barW) {
      ox = (state.gapL + state.gapR) / 2 - barW / 2;
    }
    var oy = qBottomNs + state.rowCenter - barH / 2;
    var frameKey = [ox, oy, barW, barH].map(function (v) { return Math.round(v * 2) / 2; }).join(",");
    if (frameKey !== state.lastFrameKey) {
      state.lastFrameKey = frameKey;
      try {
        ui.panel.setFrameDisplay($.NSMakeRect(ox, oy, barW, barH), true);
      } catch (e) {
        // ignore
      }
    }
    state.currentFrame = { x: ox, y: oy, w: barW, h: barH };
    showOverlay();
  }

  function fetchJson(url) {
    var task = null;
    var pipe = null;
    try {
      task = $.NSTask.alloc.init;
      task.setLaunchPath("/usr/bin/curl");
      task.setArguments($(["--noproxy", "*", "-fsS", "--max-time", "2", url]));
      pipe = $.NSPipe.pipe;
      task.setStandardOutput(pipe);
      task.setStandardError($.NSFileHandle.fileHandleWithNullDevice);
      task.launch;
      var data = pipe.fileHandleForReading.readDataToEndOfFile;
      task.waitUntilExit;
      if (Number(task.terminationStatus) !== 0) return null;
      var text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
      if (!text) return null;
      return JSON.parse(String(text));
    } catch (e) {
      return null;
    }
  }

  function cancelStatsTimer() {
    if (state.statsTimer) {
      try {
        state.statsTimer.invalidate;
      } catch (e) {
        // ignore
      }
      state.statsTimer = null;
    }
  }

  // 单次定时器按 refreshMs（活跃 3 秒）或 idleProbeMs（静默探活 15 秒）动态重排。
  function scheduleStats(delayMs) {
    if (state.stopped) return;
    cancelStatsTimer();
    var seconds = Math.max(0.2, delayMs / 1000);
    state.statsTimer = $.NSTimer.scheduledTimerWithTimeIntervalRepeatsBlock(seconds, false, function () {
      state.statsTimer = null;
      if (state.stopped) return;
      try {
        tickStats(false);
      } catch (e) {
        log("stats timer error: " + e);
      }
      if (!state.stopped) scheduleStats(state.idle ? idleProbeMs : refreshMs);
    });
  }

  function stopOverlay(reason) {
    if (state.stopped) return;
    state.stopped = true;
    log("overlay stop: " + reason);
    cancelStatsTimer();
    for (var i = 0; i < timers.length; i++) {
      try {
        timers[i].invalidate;
      } catch (e) {
        // ignore
      }
    }
    try {
      if (ui) {
        ui.tipPanel.orderOut(null);
        ui.panel.orderOut(null);
      }
    } catch (e) {
      // ignore
    }
    try {
      $.NSFileManager.defaultManager.removeItemAtPathError($(lockPath), null);
    } catch (e) {
      // ignore
    }
    try {
      $.NSFileManager.defaultManager.removeItemAtPathError($(hbPath), null);
    } catch (e) {
      // ignore
    }
    try {
      $.NSApp.terminate(null);
    } catch (e) {
      // ignore
    }
  }

  function tickStats(force) {
    if (state.stopped) return;
    if (!state.qoder || !state.qoderActive) return;
    var now = Date.now();
    if (!force && now - state.lastFetchAt < 800) return;
    state.lastFetchAt = now;

    var title = state.qoder.title;
    if (title !== state.displayedTitle) {
      state.displayedTitle = title;
      log("displayed session title=" + (title || "<none>"));
    }
    var url = statsUrl;
    if (title) url += "?title=" + encodeURIComponent(title);
    var data = fetchJson(url);
    if (!data) {
      state.failCount += 1;
      state.idle = false;
      if (state.failCount === 1 || state.failCount === 3) log("refresh failed (" + state.failCount + ")");
      if (state.failCount >= 2) hideOverlay();
      if (state.failCount >= 3) stopOverlay("stats endpoint unreachable");
      return;
    }
    state.failCount = 0;
    if (!data.sessionId) {
      state.hasStats = false;
      state.lastSessionId = null;
      state.lastSig = null;
      state.lastUiKey = "";
      hideOverlay();
      return;
    }
    var serverTitle = typeof data.title === "string" ? data.title.trim() : "";
    state.titleMatched = Boolean(title && serverTitle && title.trim() === serverTitle.trim());

    // 刷新策略：数据变化保持 3 秒实时刷新；30 秒无变化停止实时刷新，仅保留 15 秒探活；
    // 切换到新会话时仅展示本次快照，若该会话已静默则直接保持空闲。
    var sessionId = String(data.sessionId || "");
    var sig = statsSignature(data);
    var activityMs = Number(data.activityAtMs) || 0;
    var sessionChanged = sessionId !== state.lastSessionId;
    if (sessionChanged) {
      state.lastSessionId = sessionId;
      state.lastSig = sig;
      state.lastChangeAt = activityMs > 0 ? Math.min(now, activityMs) : now;
      state.idle = now - state.lastChangeAt >= idleStopMs;
      if (state.idle) log("idle: single snapshot for session " + sessionId + ", live refresh paused (probe " + idleProbeMs + "ms)");
    } else if (sig !== state.lastSig) {
      var wasIdle = state.idle;
      state.lastSig = sig;
      state.lastChangeAt = now;
      state.idle = false;
      if (wasIdle) log("activity resumed: live refresh at " + refreshMs + "ms");
    } else if (!state.idle && now - state.lastChangeAt >= idleStopMs) {
      state.idle = true;
      log("idle: no data change for " + idleStopMs + "ms, live refresh paused (probe " + idleProbeMs + "ms)");
    }

    var uiKey = sig + "|" + String(data.language || "") + "|" + String(data.appearance || "") + "|" + String(data.title || "") + "|" + state.titleMatched;
    if (uiKey !== state.lastUiKey || !state.hasStats) {
      state.lastUiKey = uiKey;
      applyStats(data);
    }
  }

  function tickTrack() {
    if (state.stopped) return;
    if (Date.now() >= (state.nextHb || 0)) {
      state.nextHb = Date.now() + 5000;
      writeHeartbeat();
    }
    // 其他应用在前台时不做窗口枚举与 HTTP 请求，并停止刷新定时器；
    // 仅在 Qoder 退出/消失超过 15 秒后退出。
    if (!isQoderFrontmost()) {
      state.qoderActive = false;
      cancelStatsTimer();
      hideOverlay();
      state.lastFrameKey = "";
      if (isQoderRunning()) {
        state.lastQoderSeen = Date.now();
      } else if (Date.now() - state.lastQoderSeen > ACTIVE_WINDOW_MS) {
        stopOverlay("qoder not running");
      }
      return;
    }
    var win = findQoderWindow();
    if (!win) {
      state.qoder = null;
      state.qoderActive = false;
      cancelStatsTimer();
      hideOverlay();
      state.lastFrameKey = "";
      if (Date.now() - state.lastQoderSeen > ACTIVE_WINDOW_MS) stopOverlay("qoder window not found");
      return;
    }
    state.qoder = win;
    state.lastQoderSeen = Date.now();
    var previousTitle = state.lastWindowTitle;
    var titleChanged = previousTitle !== undefined && previousTitle !== win.title;
    state.lastWindowTitle = win.title;
    var becameActive = !state.qoderActive;
    state.qoderActive = true;
    if (becameActive || titleChanged) {
      // 回到前台或切换到另一个任务/会话：立即拉取一次对应任务组数据
      state.lastFetchAt = 0;
      if (titleChanged) log("task switch: title=" + (win.title || "<none>"));
      tickStats(true);
      scheduleStats(state.idle ? idleProbeMs : refreshMs);
    } else if (!state.statsTimer) {
      scheduleStats(state.idle ? idleProbeMs : refreshMs);
    }
    applyPosition();
  }

  function showTip(segment, frame, tipText) {
    var palette = PALETTES[state.appearance] || PALETTES.dark;
    var m = metricsFor(state.uiScale);
    var tipW = Math.ceil(measureText(tipText, m.tipFontSize)) + Math.ceil(18 * m.scale);
    var tipH = Math.ceil(25 * m.scale);
    ui.tipLabel.setFont($.NSFont.systemFontOfSize(m.tipFontSize));
    ui.tipLabel.setStringValue($(tipText));
    ui.tipLabel.setTextColor(colorFromHex(palette.tipFg));
    ui.tipLabel.setFrame($.NSMakeRect(Math.round(9 * m.scale), Math.round(4 * m.scale), tipW - Math.ceil(17 * m.scale), m.tipFontSize + 5 * m.scale));
    ui.tipBox.setCornerRadius(Math.round(6 * m.scale));
    ui.tipBox.setFrame($.NSMakeRect(0, 0, tipW, tipH));
    ui.tipPanel.setFrameDisplay($.NSMakeRect(0, 0, tipW, tipH), true);

    var centerX = frame.x + (segment.x0 + segment.x1) / 2;
    var tx = centerX - tipW / 2;
    var win = state.qoder;
    if (win) {
      var qx = win.x;
      var qRight = win.x + win.width;
      if (tx < qx + 8) tx = qx + 8;
      if (tx + tipW > qRight - 8) tx = qRight - 8 - tipW;
    }
    var mainH = primaryScreenHeight();
    var winTopNs = win ? mainH - win.y : frame.y + frame.h + 400;
    var ty = frame.y + frame.h + 6;
    if (ty + tipH > winTopNs - 4) ty = frame.y - tipH - 6;
    ui.tipPanel.setFrameDisplay($.NSMakeRect(tx, ty, tipW, tipH), true);
    if (!state.tipShown) {
      ui.tipPanel.orderFrontRegardless;
      state.tipShown = true;
    }
  }

  function tickHover() {
    if (state.stopped) return;
    if (!state.visible || !state.qoderActive || !state.currentFrame) {
      if (state.tipShown) hideTip();
      return;
    }
    var mouse = null;
    try {
      mouse = $.NSEvent.mouseLocation;
    } catch (e) {
      return;
    }
    var frame = state.currentFrame;
    var lx = Number(mouse.x) - frame.x;
    var ly = frame.y + frame.h - Number(mouse.y); // top-left local coordinates
    if (lx < 0 || lx > frame.w || ly < 0 || ly > frame.h) {
      if (state.tipShown) hideTip();
      return;
    }
    var segIndex = 0;
    var hit = null;
    for (var i = 0; i < state.segments.length; i++) {
      var s = state.segments[i];
      if (lx >= s.x0 - 2 && lx <= s.x1 + 2) {
        segIndex = i + 1;
        hit = s;
        break;
      }
    }
    if (!segIndex || !hit) {
      if (state.tipShown) hideTip();
      return;
    }
    if (segIndex !== state.hoverSeg || !state.tipShown) {
      state.hoverSeg = segIndex;
      showTip(hit, frame, hit.tip);
      log("tooltip shown seg=" + segIndex);
    }
  }

  var macosVersion = { major: 0, minor: 0, patch: 0 };
  try {
    var osInfo = $.NSProcessInfo.processInfo.operatingSystemVersion;
    macosVersion = {
      major: Number(osInfo.majorVersion) || 0,
      minor: Number(osInfo.minorVersion) || 0,
      patch: Number(osInfo.patchVersion) || 0,
    };
  } catch (e) {
    // server/adapters.mjs already probed sw_vers; continue if unavailable here
  }
  if (macosVersion.major > 0 && macosVersion.major < 12) {
    log("macOS 12+ is required (found " + macosVersion.major + "." + macosVersion.minor + "); overlay skipped.");
    return;
  }

  // 启动闸门：等 Qoder 进程与主窗口就绪后再构建 UI/启动定时器，避免与主程序启动争抢资源
  var gateReady = false;
  for (var g = 0; g < 120 && !gateReady; g++) {
    delay(1);
    if (g % 5 === 0) writeHeartbeat();
    try {
      if (isQoderRunning() && findQoderWindow()) gateReady = true;
    } catch (e) {
      // keep waiting
    }
  }
  if (!gateReady) {
    log("startup gate: qoder not ready within 120s; exit");
    return;
  }

  ui = buildUi();
  log(
    "overlay start (macOS JXA) port=" + port + " pid=" + selfPid + " refreshMs=" + refreshMs +
      " idleStopMs=" + idleStopMs + " idleProbeMs=" + idleProbeMs +
      " uiScale=" + state.baseScale.toFixed(2) + (forcedScale > 0 ? " (env)" : " (auto)") +
      " os=" + macosVersion.major + "." + macosVersion.minor + "." + macosVersion.patch,
  );

  try {
    timers.push($.NSTimer.scheduledTimerWithTimeIntervalRepeatsBlock(0.5, true, function () {
      try {
        tickTrack();
      } catch (e) {
        log("track timer error: " + e);
      }
    }));
    timers.push($.NSTimer.scheduledTimerWithTimeIntervalRepeatsBlock(0.08, true, function () {
      try {
        tickHover();
      } catch (e) {
        // hover errors are non-fatal
      }
    }));
  } catch (e) {
    log("timer setup failed: " + e);
    stopOverlay("timer setup failed");
    return;
  }

  tickTrack();
  if (!state.statsTimer) scheduleStats(state.idle ? idleProbeMs : refreshMs);
  app.run;
}
