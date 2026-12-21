// Page side of the Token status bar. Speaks the MCP Apps JSON-RPC bridge with
// the Qoder host. Inline mode shows the current session's compact status bar;
// fullscreen mode lists local project sessions and refreshes once a minute.
const REFRESH_MS = 60000;
const RING_RADIUS = 6.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const ICON_GAUGE =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>';
const ICON_DB =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>';
const ICON_FOLDER =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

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
  panelUpdated: document.querySelector("#panel-updated"),
  currentCard: document.querySelector("#current-card"),
  sessions: document.querySelector("#sessions"),
  panelEmpty: document.querySelector("#panel-empty"),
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

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&amp;";
    if (ch === "<") return "&lt;";
    if (ch === ">") return "&gt;";
    if (ch === '"') return "&quot;";
    return "&#39;";
  });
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

function sessionTimeText(session) {
  const d = new Date(session?.updatedAt);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hm = d.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
  const hms = d.toLocaleTimeString("zh-CN", { hour12: false });
  const prefix = session.active ? "最近活动" : "上次活跃";
  if (sameDay) return `${prefix} ${session.active ? hms : hm}`;
  return `${prefix} ${d.getMonth() + 1}-${d.getDate()} ${hm}`;
}

function normalizeStats(stats) {
  const turns = Math.max(0, Math.round(Number(stats?.turns) || 0));
  const steps = Math.max(0, Math.round(Number(stats?.steps) || 0));
  const totalTokens = Math.max(0, Number(stats?.totalTokens) || 0);
  const speedTxt = Number(stats?.tokPerSec) > 0 ? String(Math.round(Number(stats.tokPerSec))) : "—";
  const cacheTxt = steps > 0 ? `${Math.round(clamp01(Number(stats?.cacheHit) || 0) * 100)}%` : "—";
  const rawCtx = stats?.contextPercent;
  const ctxPct = typeof rawCtx === "number" && Number.isFinite(rawCtx) ? clamp01(rawCtx) : null;
  const ctxTxt = ctxPct === null ? "—" : `${Math.round(ctxPct * 100)}%`;
  return { turns, steps, totalTokens, speedTxt, cacheTxt, ctxPct, ctxTxt };
}

function ringSvg(ctxPct) {
  const pct = ctxPct === null ? 0 : ctxPct;
  const level = ctxPct === null ? "ok" : pct >= 0.95 ? "danger" : pct >= 0.8 ? "warn" : "ok";
  const offset = RING_CIRCUMFERENCE * (1 - pct);
  return {
    level,
    html:
      `<svg class="ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">` +
      `<circle class="track" cx="8" cy="8" r="${RING_RADIUS}"/>` +
      `<circle class="fill" cx="8" cy="8" r="${RING_RADIUS}" style="stroke-dasharray:${RING_CIRCUMFERENCE};stroke-dashoffset:${offset}"/>` +
      `</svg>`,
  };
}

function barHTML(stats) {
  const n = normalizeStats(stats);
  const ring = ringSvg(n.ctxPct);
  return (
    `<div class="bar" role="group" aria-label="Token 状态">` +
    `<span class="seg" data-level="ok">${ICON_GAUGE}<span>${n.turns} 轮 ${n.steps} 步 · ${n.speedTxt} tok/s</span></span>` +
    `<span class="seg">${ICON_DB}<span>${fmtTokens(n.totalTokens)} tok · 缓存命中 ${n.cacheTxt}</span></span>` +
    `<span class="seg" data-level="${ring.level}">${ring.html}<span>${n.ctxTxt}</span></span>` +
    `</div>`
  );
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

function renderSingle(stats) {
  if (typeof stats.sessionId === "string" && stats.sessionId) sessionId = stats.sessionId;
  const n = normalizeStats(stats);

  els.turns.textContent = String(n.turns);
  els.steps.textContent = String(n.steps);
  els.speed.textContent = n.speedTxt;
  els.total.textContent = fmtTokens(n.totalTokens);
  els.cache.textContent = n.cacheTxt;
  els.ctx.textContent = n.ctxTxt;

  const pct = n.ctxPct === null ? 0 : n.ctxPct;
  els.ring.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  els.ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - pct));
  els.ctxSeg.dataset.level = pct >= 0.95 ? "danger" : pct >= 0.8 ? "warn" : "ok";

  els.speedSeg.title = `本会话 ${n.turns} 轮 · ${n.steps} 步；输出速度约 ${n.speedTxt} tok/s（本地估算）`;
  els.totalSeg.title = `累计 ${fmtTokens(n.totalTokens)} tokens${stats.totalTokensEstimated ? "（进行中轮次为本地估算）" : ""}；缓存命中率 ${n.cacheTxt}`;
  const ctxDetail = stats.contextWindow ? `（约 ${fmtTokens(stats.contextTokens || 0)} / ${fmtTokens(stats.contextWindow)}）` : "";
  els.ctxSeg.title = `上下文占用 ${n.ctxTxt}${ctxDetail}`;

  const label = stats.title || (sessionId ? `会话 ${String(sessionId).slice(0, 8)}` : "当前会话");
  const clock = formatClock(stats.updatedAt);
  els.meta.textContent = clock ? `${label} · 更新于 ${clock}` : label;
  size();
}

function renderSessions(payload) {
  if (typeof payload.currentSessionId === "string" && payload.currentSessionId) sessionId = payload.currentSessionId;
  const sessions = (Array.isArray(payload.sessions) ? payload.sessions : []).filter((item) => item && typeof item === "object");
  const generated = formatClock(payload.generatedAt);
  els.panelUpdated.textContent = generated ? `更新于 ${generated}` : "";

  const current = sessions.find((item) => item.current) || sessions.find((item) => item.sessionId === payload.currentSessionId) || null;
  if (current) {
    const title = current.title || `会话 ${String(current.sessionId || "").slice(0, 8)}`;
    const subParts = [];
    if (current.project) subParts.push(current.project);
    const time = sessionTimeText(current);
    if (time) subParts.push(time);
    els.currentCard.hidden = false;
    els.currentCard.innerHTML =
      `<div class="hero-top">` +
      `<span class="hero-title">${escapeHtml(title)}</span>` +
      `<span class="hero-sub">${escapeHtml(subParts.join(" · "))}</span>` +
      `</div>` +
      barHTML(current);
  } else {
    els.currentCard.hidden = true;
    els.currentCard.innerHTML = "";
  }

  if (!sessions.length) {
    els.sessions.innerHTML = "";
    els.panelEmpty.hidden = false;
    return;
  }
  els.panelEmpty.hidden = true;

  const groups = new Map();
  for (const item of sessions) {
    const key = item.projectPath || item.project || "本地项目";
    if (!groups.has(key)) {
      groups.set(key, {
        name: item.project || "本地项目",
        path: item.projectPath || "",
        items: [],
      });
    }
    groups.get(key).items.push(item);
  }

  let html = "";
  for (const group of groups.values()) {
    html += `<section class="group">`;
    html += `<div class="group-head">${ICON_FOLDER}<span class="group-name">${escapeHtml(group.name)}</span>`;
    if (group.path) html += `<span class="group-path">${escapeHtml(group.path)}</span>`;
    html += `<span class="group-count">${group.items.length} 个会话</span></div>`;
    for (const item of group.items) {
      const title = item.title || `会话 ${String(item.sessionId || "").slice(0, 8)}`;
      const badge = item.current
        ? `<span class="badge current">当前</span>`
        : item.active
          ? `<span class="badge active">活跃</span>`
          : `<span class="badge idle">上次活跃</span>`;
      const time = sessionTimeText(item);
      html += `<article class="session${item.current ? " current" : ""}">`;
      html += `<div class="session-top"><span class="session-title">${escapeHtml(title)}</span>${badge}`;
      if (time) html += `<span class="session-time">${escapeHtml(time)}</span>`;
      html += `</div>${barHTML(item)}</article>`;
    }
    html += `</section>`;
  }
  els.sessions.innerHTML = html;
  size();
}

function render(result) {
  if (result?.isError) throw new Error(firstText(result) || "服务器返回错误。");
  const data = result?.structuredContent;
  if (!data || typeof data !== "object") throw new Error("状态数据无效。");
  if (Array.isArray(data.sessions)) renderSessions(data);
  else renderSingle(data);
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

function pageHidden() {
  return typeof document.visibilityState === "string" && document.visibilityState !== "visible";
}

async function poll() {
  if (!ready || closed || pollBusy || pageHidden()) return;
  pollBusy = true;
  try {
    const toolName = context.displayMode === "fullscreen" ? "token_status_sessions" : "token_status_snapshot";
    const result = await request("tools/call", { name: toolName, arguments: sessionId ? { sessionId } : {} });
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
if (typeof document.addEventListener === "function") {
  document.addEventListener("visibilitychange", () => {
    if (!pageHidden()) void poll();
  });
}

if (window.parent === window) {
  showError("请在 Qoder 中打开此插件；直接打开 HTML 无法连接宿主。");
} else {
  request("ui/initialize", {
    protocolVersion: "2026-01-26",
    appInfo: { name: "qoder-token-status", version: "0.5.4" },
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
