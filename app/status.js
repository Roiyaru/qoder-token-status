// Page side of the Token status bar. Speaks the MCP Apps JSON-RPC bridge with
// the Qoder host and re-reads the current session's stats on a fixed interval.
const REFRESH_MS = 2000;
const RING_RADIUS = 6.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const root = document.querySelector("#root");
const els = {
  turns: document.querySelector("#turns"),
  steps: document.querySelector("#steps"),
  speed: document.querySelector("#speed"),
  total: document.querySelector("#total"),
  cache: document.querySelector("#cache"),
  ctx: document.querySelector("#ctx"),
  ring: document.querySelector("#ring-fill"),
  speedSeg: document.querySelector("#speed-seg"),
  totalSeg: document.querySelector("#total-seg"),
  ctxSeg: document.querySelector("#ctx-seg"),
  meta: document.querySelector("#meta"),
  error: document.querySelector("#error"),
};

let sequence = 0;
const pending = new Map();
let ready = false;
let closed = false;
let context = {};
let sessionId = null;
let pollTimer = null;
let pollBusy = false;
let lastHeight = 0;

const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function fmtTokens(n) {
  n = Math.max(0, Number(n) || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e5) return `${Math.round(n / 1e3)}K`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatClock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", { hour12: false });
}

function firstText(result) {
  return typeof result?.content?.[0]?.text === "string" ? result.content[0].text : "";
}

function request(method, params) {
  if (closed || pending.size >= 8) return Promise.reject(new Error("页面不可用，请重新打开插件。"));
  const id = `token-status-${++sequence}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("宿主未响应，稍后自动重试。"));
    }, 15000);
    pending.set(id, { resolve, reject, timer });
    try {
      send({ id, method, params });
    } catch {
      clearTimeout(timer);
      pending.delete(id);
      reject(new Error("无法连接宿主，请重新打开插件。"));
    }
  });
}

function size() {
  if (closed || context.displayMode !== "inline") return;
  const height = Math.ceil(root.getBoundingClientRect().height);
  if (height > 0 && height !== lastHeight) {
    lastHeight = height;
    send({ method: "ui/notifications/size-changed", params: { height } });
  }
}

function showError(text) {
  els.error.textContent = text;
  els.error.hidden = false;
  size();
}

function clearError() {
  els.error.hidden = true;
  els.error.textContent = "";
}

function render(result) {
  if (result?.isError) throw new Error(firstText(result) || "服务器返回错误。");
  const stats = result?.structuredContent;
  if (!stats || typeof stats !== "object") throw new Error("状态数据无效。");
  if (typeof stats.sessionId === "string" && stats.sessionId) sessionId = stats.sessionId;

  const turns = Math.max(0, Math.round(Number(stats.turns) || 0));
  const steps = Math.max(0, Math.round(Number(stats.steps) || 0));
  const totalTokens = Math.max(0, Number(stats.totalTokens) || 0);
  const speedTxt = Number(stats.tokPerSec) > 0 ? String(Math.round(Number(stats.tokPerSec))) : "—";
  const cacheTxt = steps > 0 ? `${Math.round(clamp01(Number(stats.cacheHit) || 0) * 100)}%` : "—";
  const rawCtx = stats.contextPercent;
  const ctxPct = typeof rawCtx === "number" && Number.isFinite(rawCtx) ? clamp01(rawCtx) : null;
  const ctxTxt = ctxPct === null ? "—" : `${Math.round(ctxPct * 100)}%`;

  els.turns.textContent = String(turns);
  els.steps.textContent = String(steps);
  els.speed.textContent = speedTxt;
  els.total.textContent = fmtTokens(totalTokens);
  els.cache.textContent = cacheTxt;
  els.ctx.textContent = ctxTxt;

  const pct = ctxPct === null ? 0 : ctxPct;
  els.ring.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  els.ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - pct));
  els.ctxSeg.dataset.level = pct >= 0.95 ? "danger" : pct >= 0.8 ? "warn" : "ok";

  els.speedSeg.title = `本会话 ${turns} 轮 · ${steps} 步；输出速度约 ${speedTxt} tok/s（本地估算）`;
  els.totalSeg.title = `累计 ${fmtTokens(totalTokens)} tokens${stats.totalTokensEstimated ? "（进行中轮次为本地估算）" : ""}；缓存命中率 ${cacheTxt}`;
  const ctxDetail = stats.contextWindow ? `（约 ${fmtTokens(stats.contextTokens || 0)} / ${fmtTokens(stats.contextWindow)}）` : "";
  els.ctxSeg.title = `上下文占用 ${ctxTxt}${ctxDetail}`;

  const label = stats.title || (sessionId ? `会话 ${String(sessionId).slice(0, 8)}` : "当前会话");
  const clock = formatClock(stats.updatedAt);
  els.meta.textContent = clock ? `${label} · 更新于 ${clock}` : label;
  size();
}

function applyHostContext(value) {
  context = { ...context, ...(value || {}) };
  if (["light", "dark"].includes(context.theme)) document.documentElement.dataset.theme = context.theme;
  root.dataset.mode = context.displayMode === "fullscreen" ? "fullscreen" : "inline";
  lastHeight = 0;
  size();
}

function receive(event) {
  if (event.source !== window.parent || closed) return;
  const message = event.data;
  if (!message || message.jsonrpc !== "2.0" || typeof message !== "object") return;
  if (!message.method && pending.has(message.id)) {
    const task = pending.get(message.id);
    if (!("error" in message) && !("result" in message)) return;
    pending.delete(message.id);
    clearTimeout(task.timer);
    if (message.error) task.reject(new Error("宿主未完成请求，稍后自动重试。"));
    else task.resolve(message.result);
    return;
  }
  if (message.method === "ui/notifications/tool-result") {
    try {
      render(message.params);
      clearError();
    } catch (error) {
      showError(`状态读取失败：${error?.message || error}`);
    }
  } else if (message.method === "ui/notifications/host-context-changed") {
    applyHostContext(message.params ?? {});
  } else if (message.method === "ui/notifications/tool-cancelled") {
    showError("读取已取消，稍后自动重试。");
  } else if (message.id !== undefined) {
    if (message.method === "ping") send({ id: message.id, result: {} });
    else if (message.method === "ui/resource-teardown") {
      send({ id: message.id, result: {} });
      dispose();
    } else send({ id: message.id, error: { code: -32601, message: "Method not supported" } });
  }
}

async function poll() {
  if (!ready || closed || pollBusy) return;
  pollBusy = true;
  try {
    const result = await request("tools/call", { name: "token_status_snapshot", arguments: sessionId ? { sessionId } : {} });
    if (closed) return;
    render(result);
    clearError();
  } catch (error) {
    if (!closed) showError(`读取失败，稍后自动重试：${error?.message || error}`);
  } finally {
    pollBusy = false;
  }
}

function dispose() {
  if (closed) return;
  closed = true;
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  for (const task of pending.values()) {
    clearTimeout(task.timer);
    task.reject(new Error("页面已关闭。"));
  }
  pending.clear();
  window.removeEventListener("message", receive);
  window.removeEventListener("pagehide", dispose);
}

window.addEventListener("message", receive);
window.addEventListener("pagehide", dispose);

if (window.parent === window) {
  showError("请在 Qoder 中打开此插件；直接打开 HTML 无法连接宿主。");
} else {
  request("ui/initialize", {
    protocolVersion: "2026-01-26",
    appInfo: { name: "qoder-token-status", version: "0.5.3" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  })
    .then((result) => {
      if (closed) return;
      if (result?.protocolVersion !== "2026-01-26") throw new Error("宿主协议版本不匹配，请更新客户端。");
      ready = Boolean(result.hostCapabilities?.serverTools);
      applyHostContext(result.hostContext ?? {});
      send({ method: "ui/notifications/initialized", params: {} });
      if (!ready) {
        showError("当前宿主不支持页面工具调用，无法自动刷新。");
        return;
      }
      void poll();
      pollTimer = setInterval(() => {
        void poll();
      }, REFRESH_MS);
    })
    .catch((error) => {
      if (!closed) showError(`连接失败：${error?.message || error}`);
    });
}
