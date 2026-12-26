// Qoder Token 状态栏 — MCP App server (stdio, line-delimited JSON-RPC).
// Exposes the status bar page as an mcp-app resource and serves live session
// metrics from local, read-only sources (see stats.mjs).

import { readFile } from "node:fs/promises";
import http from "node:http";
import { getSessionStats, findSessionIdByTitle, findSessionFile, readViewedSessionId, listProjectSessions, getProjectStats, detectInterfaceLanguage } from "./stats.mjs";
import { superviseOverlay } from "./overlay.mjs";

const RESOURCE_INLINE = "ui://qoder-token-status/status.html";
const RESOURCE_VIEW = "ui://qoder-token-status/panel.html";
const SERVER_INFO = { name: "qoder-token-status", version: "0.6.8" };

const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const LOCAL_HTTP_PORT = Number(process.env.QODER_TOKEN_STATUS_PORT) || 47821;
// Overlay support: Windows (PowerShell/WPF), macOS (JXA/Cocoa), Linux (Python 3 + GTK 3 on X11).
const OVERLAY_ENABLED = !process.env.QODER_TOKEN_STATUS_HOME && !process.env.QODER_TOKEN_STATUS_NO_OVERLAY;

const pageScript = (await readFile(new URL("../app/status.js", import.meta.url), "utf8")).replaceAll("</script", "<\\/script");
const pageHtml = (await readFile(new URL("../app/status.html", import.meta.url), "utf8")).replace("/* APP_SCRIPT */", () => pageScript);
const iconPng = await readFile(new URL("../assets/icon-256.png", import.meta.url));
const TOOL_ICONS = [{ src: `data:image/png;base64,${iconPng.toString("base64")}`, mimeType: "image/png", sizes: ["256x256"] }];
const tr = (zh, en) => (detectInterfaceLanguage() === "en" ? en : zh);

const emptySchema = { type: "object", properties: {}, additionalProperties: false };
const snapshotSchema = {
  type: "object",
  properties: { sessionId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$" } },
  additionalProperties: false,
};
const sessionsSchema = {
  type: "object",
  properties: {
    sessionId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$" },
    limit: { type: "integer", minimum: 1, maximum: 50 },
  },
  additionalProperties: false,
};
const projectSchema = {
  type: "object",
  properties: { projectKey: { type: "string", minLength: 1, maxLength: 512 } },
  required: ["projectKey"],
  additionalProperties: false,
};

const tools = [
  {
    name: "open_token_status",
    title: tr("Token 状态栏", "Token Status Bar"),
    description: tr(
      "在当前对话中显示本会话的 token 状态栏：轮/步、生成速度 tok/s、首字延迟（TTFT）、累计 token、缓存命中率与上下文占用。本地只读统计，不联网。",
      "Show this session's token status bar in the current conversation: turns/steps, tok/s, time to first token (TTFT), total tokens, cache hit rate and context usage. Local read-only stats, no network.",
    ),
    inputSchema: emptySchema,
    annotations: { readOnlyHint: true },
    icons: TOOL_ICONS,
    _meta: { ui: { resourceUri: RESOURCE_INLINE } },
  },
  {
    name: "open_token_status_global",
    title: tr("当前会话 Token", "Current Session Tokens"),
    description: tr(
      "在独立视图打开当前（最近活跃）会话的 token 状态栏。",
      "Open the token status page in an independent view with local project sessions and the current session highlighted.",
    ),
    inputSchema: emptySchema,
    annotations: { readOnlyHint: true },
    icons: TOOL_ICONS,
    _meta: { ui: { resourceUri: RESOURCE_VIEW, visibility: ["app"] }, "qoder/ui": { entrypoints: [{ type: "global" }] } },
  },
  {
    name: "open_token_status_thread",
    title: tr("会话 Token", "Session Tokens"),
    description: tr(
      "在对话右侧打开当前（最近活跃）会话的 token 状态栏。",
      "Open the token status page beside the conversation for the current session.",
    ),
    inputSchema: emptySchema,
    annotations: { readOnlyHint: true },
    icons: TOOL_ICONS,
    _meta: { ui: { resourceUri: RESOURCE_VIEW, visibility: ["app"] }, "qoder/ui": { entrypoints: [{ type: "thread" }] } },
  },
  {
    name: "token_status_snapshot",
    title: tr("读取 Token 状态", "Read Token Status"),
    description: tr(
      "读取当前或指定会话的最新 token 统计（仅供状态栏页面自动刷新）。",
      "Read the latest token stats for the current or specified session (used by the status page auto-refresh).",
    ),
    inputSchema: snapshotSchema,
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "token_status_sessions",
    title: tr("读取项目会话 Token 列表", "Read Project Session Tokens"),
    description: tr(
      "读取本机已打开项目会话的 token 状态列表（供插件页面按分钟刷新；已静止的会话直接返回上次活动数据）。",
      "Read the token status list of local opened project sessions (refreshed once per minute; idle sessions reuse their last active snapshot).",
    ),
    inputSchema: sessionsSchema,
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "token_status_project",
    title: tr("读取项目 Token 汇总", "Read Project Token Summary"),
    description: tr(
      "汇总单个本地项目的 Token 输入/输出/缓存、请求轮/步数与 tok/s 统计（供插件页面点击项目时展示详情）。",
      "Summarize input/output/cached tokens, request turns/steps and tok/s for one local project (shown when clicking a project on the plugin page).",
    ),
    inputSchema: projectSchema,
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ["app"] } },
  },
];

let offersApps = false;
let lastSessionId = null;

function fmtTokens(n) {
  n = Math.max(0, Number(n) || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e5) return `${Math.round(n / 1e3)}K`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtLatency(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—";
  return value < 1000 ? `${Math.round(value)}ms` : `${(value / 1000).toFixed(1)}s`;
}

function describe(stats) {
  if (!stats.sessionId) return tr("未找到可统计的会话数据。", "No session data available to summarize.");
  const speed = stats.tokPerSec > 0 ? `${Math.round(stats.tokPerSec)} tok/s` : "— tok/s";
  const ttft = fmtLatency(stats.ttftMs);
  const cache = stats.steps > 0 ? `${Math.round(stats.cacheHit * 100)}%` : "—";
  const ctx = stats.contextPercent == null ? "—" : `${Math.round(stats.contextPercent * 100)}%`;
  if (detectInterfaceLanguage() === "en") {
    return (
      `Current session token status (local stats): ${stats.turns} turns ${stats.steps} steps · ${speed} · ` +
      `TTFT ${ttft} · ${fmtTokens(stats.totalTokens)} tok${stats.totalTokensEstimated ? " (current turn estimated)" : ""} · ` +
      `cache hit ${cache} · context usage ${ctx}`
    );
  }
  return (
    `当前会话 Token 状态（本地统计）：${stats.turns} 轮 ${stats.steps} 步 · ${speed} · ` +
    `首字 ${ttft} · ${fmtTokens(stats.totalTokens)} tok${stats.totalTokensEstimated ? "（进行中轮次为估算）" : ""} · ` +
    `缓存命中 ${cache} · 上下文占用 ${ctx}`
  );
}

async function toolResult(sessionId) {
  const stats = await getSessionStats(sessionId);
  if (stats.sessionId && SESSION_ID_RE.test(stats.sessionId)) lastSessionId = stats.sessionId;
  return { content: [{ type: "text", text: describe(stats) }], structuredContent: stats };
}

function metaSessionId(params) {
  const meta = params && typeof params._meta === "object" && params._meta !== null ? params._meta : {};
  const turnContext = meta["com.qoder/turnContext"];
  const id = turnContext && typeof turnContext === "object" ? turnContext.sessionId : null;
  return typeof id === "string" && SESSION_ID_RE.test(id) ? id : null;
}

const reply = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

async function handle(request) {
  if (!request || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
    return reply({ id: null, error: { code: -32600, message: "Invalid request" } });
  }
  if (request.id === undefined) return;
  const { id, method, params = {} } = request;
  const fail = (code, message) => reply({ id, error: { code, message } });
  if (!params || typeof params !== "object" || Array.isArray(params)) return fail(-32602, "Parameters must be an object");
  switch (method) {
    case "initialize": {
      const mimeTypes = params.capabilities?.extensions?.["io.modelcontextprotocol/ui"]?.mimeTypes;
      offersApps = Array.isArray(mimeTypes) && mimeTypes.includes("text/html;profile=mcp-app");
      return reply({
        id,
        result: {
          protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(params.protocolVersion)
            ? params.protocolVersion
            : "2025-11-25",
          capabilities: { tools: {}, resources: {} },
          serverInfo: SERVER_INFO,
        },
      });
    }
    case "ping":
      return reply({ id, result: {} });
    case "tools/list":
      return reply({ id, result: { tools: offersApps ? tools : tools.filter((tool) => !tool._meta["qoder/ui"]?.entrypoints) } });
    case "resources/list":
      return reply({
        id,
        result: {
          resources: [
            { uri: RESOURCE_INLINE, name: tr("Token 状态栏", "Token Status Bar"), mimeType: "text/html;profile=mcp-app" },
            { uri: RESOURCE_VIEW, name: tr("会话 Token 状态栏", "Session Token Status"), mimeType: "text/html;profile=mcp-app" },
          ],
        },
      });
    case "resources/read": {
      if (params.uri !== RESOURCE_INLINE && params.uri !== RESOURCE_VIEW) return fail(-32602, "Resource not found");
      const preferredDisplayMode = params.uri === RESOURCE_INLINE ? "inline" : "fullscreen";
      return reply({
        id,
        result: {
          contents: [
            {
              uri: params.uri,
              mimeType: "text/html;profile=mcp-app",
              text: pageHtml,
              _meta: { "qoder/ui": { availableDisplayModes: ["inline", "fullscreen"], preferredDisplayMode } },
            },
          ],
        },
      });
    }
    case "tools/call": {
      const args = params.arguments ?? {};
      if (!args || typeof args !== "object" || Array.isArray(args)) return fail(-32602, "Tool arguments must be an object");
      const { name } = params;
      try {
        if (name === "open_token_status") {
          if (Object.keys(args).length > 0) return reply({ id, result: { isError: true, content: [{ type: "text", text: tr("本工具不需要参数。", "This tool takes no arguments.") }] } });
          const sessionId = metaSessionId(params) || lastSessionId;
          return reply({ id, result: await toolResult(sessionId) });
        }
        if (name === "open_token_status_global" || name === "open_token_status_thread") {
          if (!offersApps || Object.keys(args).length > 0) {
            return reply({ id, result: { isError: true, content: [{ type: "text", text: tr("当前宿主不支持该入口或参数无效。", "This host does not support this entrypoint or the arguments are invalid.") }] } });
          }
          const sessionId = metaSessionId(params) || lastSessionId;
          return reply({ id, result: await toolResult(sessionId) });
        }
        if (name === "token_status_snapshot") {
          const keys = Object.keys(args);
          const validId = typeof args.sessionId === "string" && SESSION_ID_RE.test(args.sessionId);
          if (keys.some((key) => key !== "sessionId") || (keys.length > 0 && !validId)) {
            return reply({ id, result: { isError: true, content: [{ type: "text", text: tr("参数无效：sessionId 格式不正确。", "Invalid arguments: sessionId format is invalid.") }] } });
          }
          return reply({ id, result: await toolResult(validId ? args.sessionId : lastSessionId || null) });
        }
        if (name === "token_status_sessions") {
          const keys = Object.keys(args);
          const validId = typeof args.sessionId === "string" && SESSION_ID_RE.test(args.sessionId);
          const validLimit = args.limit === undefined || (Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 50);
          if (
            keys.some((key) => key !== "sessionId" && key !== "limit") ||
            (args.sessionId !== undefined && !validId) ||
            !validLimit
          ) {
            return reply({ id, result: { isError: true, content: [{ type: "text", text: tr("参数无效：sessionId 或 limit 格式不正确。", "Invalid arguments: sessionId or limit is invalid.") }] } });
          }
          const data = await listProjectSessions({
            limit: args.limit ?? 20,
            currentSessionId: validId ? args.sessionId : lastSessionId,
          });
          if (data.currentSessionId) lastSessionId = data.currentSessionId;
          const activeCount = data.sessions.filter((session) => session.active).length;
          return reply({
            id,
            result: {
              content: [{ type: "text", text: tr(`本地项目会话 ${data.sessions.length} 个（活跃 ${activeCount} 个）。`, `Local project sessions: ${data.sessions.length} (${activeCount} active).`) }],
              structuredContent: data,
            },
          });
        }
        if (name === "token_status_project") {
          const keys = Object.keys(args);
          const validKey = typeof args.projectKey === "string" && args.projectKey.trim().length > 0 && args.projectKey.length <= 512;
          if (keys.some((key) => key !== "projectKey") || !validKey) {
            return reply({ id, result: { isError: true, content: [{ type: "text", text: tr("参数无效：projectKey 格式不正确。", "Invalid arguments: projectKey format is invalid.") }] } });
          }
          const data = await getProjectStats(args.projectKey);
          if (!data) {
            return reply({ id, result: { isError: true, content: [{ type: "text", text: tr("项目汇总数据无效。", "Invalid project summary data.") }] } });
          }
          return reply({
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: tr(`项目 ${data.project || data.projectKey} 汇总：${data.sessionCount} 个会话，${data.turns} 轮 ${data.steps} 步，${fmtTokens(data.totalTokens)} tokens。`, `Project ${data.project || data.projectKey} summary: ${data.sessionCount} sessions, ${data.turns} turns ${data.steps} steps, ${fmtTokens(data.totalTokens)} tokens.`),
                },
              ],
              structuredContent: data,
            },
          });
        }
        return reply({ id, result: { isError: true, content: [{ type: "text", text: tr("未知工具。", "Unknown tool.") }] } });
      } catch (error) {
        return reply({ id, result: { isError: true, content: [{ type: "text", text: tr(`读取失败：${String(error?.message ?? error)}`, `Read failed: ${String(error?.message ?? error)}`) }] } });
      }
    }
    default:
      return fail(-32601, "Method not supported");
  }
}

const maxLineBytes = 256 * 1024;
let buffer = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  let end;
  while ((end = buffer.indexOf(10)) !== -1) {
    const line = buffer.subarray(0, end);
    buffer = buffer.subarray(end + 1);
    if (line.length > maxLineBytes) {
      process.stderr.write("Request exceeds budget\n");
      process.exit(1);
    }
    if (!line.toString("utf8").trim()) continue;
    try {
      handle(JSON.parse(line.toString("utf8"))).catch((error) => process.stderr.write(`${String(error?.message ?? error)}\n`));
    } catch {
      reply({ id: null, error: { code: -32700, message: "Invalid JSON" } });
    }
  }
  if (buffer.length > maxLineBytes) {
    process.stderr.write("Request exceeds budget\n");
    process.exit(1);
  }
});

// Localhost-only endpoint for the main-window overlay (no CORS headers, so web
// pages in the renderer cannot read responses). Without a sessionId it serves
// the session the user is currently viewing (renderer lastRoute.v1), falling
// back to the most recently active session. Falls back to the next few ports
// when an older plugin server instance still holds the default one.
function startLocalServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        if (req.method !== "GET") {
          res.writeHead(405);
          res.end();
          return;
        }
        const url = new URL(req.url, "http://127.0.0.1");
        if (url.pathname === "/stats") {
          const sid = url.searchParams.get("sessionId");
          let sessionId = null;
          if (sid && SESSION_ID_RE.test(sid)) {
            sessionId = sid;
          } else {
            const title = url.searchParams.get("title");
            if (title) sessionId = await findSessionIdByTitle(title);
          }
          // 无参请求（叠加条）：优先返回正在查看的会话（渲染进程 lastRoute.v1），
          // 路由指向首页/草稿/无转录时回退到最近活跃会话。
          if (!sessionId) {
            const viewed = readViewedSessionId();
            if (viewed && findSessionFile(viewed)) sessionId = viewed;
          }
          const stats = await getSessionStats(sessionId);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ...stats, serverVersion: SERVER_INFO.version }));
          return;
        }
        res.writeHead(404);
        res.end();
      } catch (error) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: String(error?.message ?? error) }));
      }
    });
    let port = LOCAL_HTTP_PORT;
    const lastPort = LOCAL_HTTP_PORT + 9;
    const tryListen = () => {
      server.once("error", () => {
        port += 1;
        if (port > lastPort) {
          resolve(null);
          return;
        }
        tryListen();
      });
      server.listen(port, "127.0.0.1", () => {
        server.unref();
        resolve({ port });
      });
    };
    tryListen();
  });
}

const localServer = await startLocalServer();
if (localServer && OVERLAY_ENABLED) {
  // Qoder 启动保护：等待主程序完成加载后再拉起叠加条进程，避免启动瞬间争抢资源。
  const overlayDelayMs = Math.max(0, Number(process.env.QODER_TOKEN_STATUS_STARTUP_DELAY_MS ?? 6000) || 0);
  const overlayTimer = setTimeout(() => {
    superviseOverlay({ port: localServer.port });
  }, overlayDelayMs);
  overlayTimer.unref();
}

// 硬生命周期：Qoder 关闭（stdin 断开 / 父进程退出 / 终止信号）时立即退出并结束叠加条。
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exit(0);
}
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.stdout.on("error", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
process.on("SIGHUP", shutdown);
const parentPid = Number(process.ppid) || 0;
if (parentPid > 0) {
  const parentWatch = setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      shutdown();
    }
  }, 2000);
  parentWatch.unref();
}

