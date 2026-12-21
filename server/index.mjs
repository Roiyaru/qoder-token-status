// Qoder Token 状态栏 — MCP App server (stdio, line-delimited JSON-RPC).
// Exposes the status bar page as an mcp-app resource and serves live session
// metrics from local, read-only sources (see stats.mjs).

import { readFile } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getSessionStats, findSessionIdByTitle, listProjectSessions } from "./stats.mjs";

const RESOURCE_INLINE = "ui://qoder-token-status/status.html";
const RESOURCE_VIEW = "ui://qoder-token-status/panel.html";
const SERVER_INFO = { name: "qoder-token-status", version: "0.5.4" };

const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const LOCAL_HTTP_PORT = Number(process.env.QODER_TOKEN_STATUS_PORT) || 47821;
const OVERLAY_ENABLED =
  process.platform === "win32" && !process.env.QODER_TOKEN_STATUS_HOME && !process.env.QODER_TOKEN_STATUS_NO_OVERLAY;

const pageScript = (await readFile(new URL("../app/status.js", import.meta.url), "utf8")).replaceAll("</script", "<\\/script");
const pageHtml = (await readFile(new URL("../app/status.html", import.meta.url), "utf8")).replace("/* APP_SCRIPT */", () => pageScript);
const iconPng = await readFile(new URL("../assets/icon-256.png", import.meta.url));
const TOOL_ICONS = [{ src: `data:image/png;base64,${iconPng.toString("base64")}`, mimeType: "image/png", sizes: ["256x256"] }];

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

const tools = [
  {
    name: "open_token_status",
    title: "Token 状态栏",
    description:
      "在当前对话中显示本会话的 token 状态栏：轮/步、生成速度 tok/s、累计 token、缓存命中率与上下文占用。本地只读统计，不联网。",
    inputSchema: emptySchema,
    annotations: { readOnlyHint: true },
    icons: TOOL_ICONS,
    _meta: { ui: { resourceUri: RESOURCE_INLINE } },
  },
  {
    name: "open_token_status_global",
    title: "当前会话 Token",
    description: "在独立视图打开当前（最近活跃）会话的 token 状态栏。",
    inputSchema: emptySchema,
    annotations: { readOnlyHint: true },
    icons: TOOL_ICONS,
    _meta: { ui: { resourceUri: RESOURCE_VIEW, visibility: ["app"] }, "qoder/ui": { entrypoints: [{ type: "global" }] } },
  },
  {
    name: "open_token_status_thread",
    title: "会话 Token",
    description: "在对话右侧打开当前（最近活跃）会话的 token 状态栏。",
    inputSchema: emptySchema,
    annotations: { readOnlyHint: true },
    icons: TOOL_ICONS,
    _meta: { ui: { resourceUri: RESOURCE_VIEW, visibility: ["app"] }, "qoder/ui": { entrypoints: [{ type: "thread" }] } },
  },
  {
    name: "token_status_snapshot",
    title: "读取 Token 状态",
    description: "读取当前或指定会话的最新 token 统计（仅供状态栏页面自动刷新）。",
    inputSchema: snapshotSchema,
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "token_status_sessions",
    title: "读取项目会话 Token 列表",
    description:
      "读取本机已打开项目会话的 token 状态列表（供插件页面按分钟刷新；已静止的会话直接返回上次活动数据）。",
    inputSchema: sessionsSchema,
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

function describe(stats) {
  if (!stats.sessionId) return "未找到可统计的会话数据。";
  const speed = stats.tokPerSec > 0 ? `${Math.round(stats.tokPerSec)} tok/s` : "— tok/s";
  const cache = stats.steps > 0 ? `${Math.round(stats.cacheHit * 100)}%` : "—";
  const ctx = stats.contextPercent == null ? "—" : `${Math.round(stats.contextPercent * 100)}%`;
  return (
    `当前会话 Token 状态（本地统计）：${stats.turns} 轮 ${stats.steps} 步 · ${speed} · ` +
    `${fmtTokens(stats.totalTokens)} tok${stats.totalTokensEstimated ? "（进行中轮次为估算）" : ""} · ` +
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
            { uri: RESOURCE_INLINE, name: "Token 状态栏", mimeType: "text/html;profile=mcp-app" },
            { uri: RESOURCE_VIEW, name: "会话 Token 状态栏", mimeType: "text/html;profile=mcp-app" },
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
          if (Object.keys(args).length > 0) return reply({ id, result: { isError: true, content: [{ type: "text", text: "本工具不需要参数。" }] } });
          const sessionId = metaSessionId(params) || lastSessionId;
          return reply({ id, result: await toolResult(sessionId) });
        }
        if (name === "open_token_status_global" || name === "open_token_status_thread") {
          if (!offersApps || Object.keys(args).length > 0) {
            return reply({ id, result: { isError: true, content: [{ type: "text", text: "当前宿主不支持该入口或参数无效。" }] } });
          }
          const sessionId = metaSessionId(params) || lastSessionId;
          return reply({ id, result: await toolResult(sessionId) });
        }
        if (name === "token_status_snapshot") {
          const keys = Object.keys(args);
          const validId = typeof args.sessionId === "string" && SESSION_ID_RE.test(args.sessionId);
          if (keys.some((key) => key !== "sessionId") || (keys.length > 0 && !validId)) {
            return reply({ id, result: { isError: true, content: [{ type: "text", text: "参数无效：sessionId 格式不正确。" }] } });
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
            return reply({ id, result: { isError: true, content: [{ type: "text", text: "参数无效：sessionId 或 limit 格式不正确。" }] } });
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
              content: [{ type: "text", text: `本地项目会话 ${data.sessions.length} 个（活跃 ${activeCount} 个）。` }],
              structuredContent: data,
            },
          });
        }
        return reply({ id, result: { isError: true, content: [{ type: "text", text: "未知工具。" }] } });
      } catch (error) {
        return reply({ id, result: { isError: true, content: [{ type: "text", text: `读取失败：${String(error?.message ?? error)}` }] } });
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
// pages in the renderer cannot read responses). Serves the most recently active
// session when no sessionId is given. Falls back to the next few ports when an
// older plugin server instance still holds the default one.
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
          const stats = await getSessionStats(sessionId);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify(stats));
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

function overlayLogPath() {
  return path.join(os.tmpdir(), "qoder-token-status-overlay.log");
}

function appendOverlayLog(line) {
  try {
    const file = overlayLogPath();
    if (fs.existsSync(file) && fs.statSync(file).size > 256 * 1024) fs.truncateSync(file, 0);
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${line}\n`);
  } catch {
    // logging must never break the server
  }
}

// Prefer PowerShell 7 (pwsh) when available, fall back to Windows PowerShell 5.1.
// lstat is used instead of existsSync/stat because Store-installed pwsh is an
// app execution alias (reparse point) that stat() rejects with EACCES.
function pathExists(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function findPwsh() {
  if (process.env.QODER_TOKEN_STATUS_NO_PWSH) return null;
  const candidates = [];
  if (process.env.QODER_TOKEN_STATUS_PWSH) candidates.push(process.env.QODER_TOKEN_STATUS_PWSH);
  const programFiles = process.env.ProgramFiles || "C:\\Program Files";
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  candidates.push(path.join(programFiles, "PowerShell", "7", "pwsh.exe"));
  candidates.push(path.join(localAppData, "Microsoft", "WindowsApps", "pwsh.exe"));
  candidates.push(path.join(programFiles, "PowerShell", "7-preview", "pwsh.exe"));
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    const clean = dir.trim().replace(/^"|"$/g, "");
    if (clean) candidates.push(path.join(clean, "pwsh.exe"));
  }
  for (const candidate of candidates) {
    if (pathExists(candidate)) return candidate;
  }
  return null;
}

function startOverlay(port) {
  const script = fileURLToPath(new URL("../overlay/overlay.ps1", import.meta.url));
  const systemRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  const psExe = findPwsh() || `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  try {
    const fd = fs.openSync(overlayLogPath(), "a");
    let child;
    try {
      // Not detached: detached PowerShell processes exit immediately on Windows.
      // The overlay exits on its own once the stats endpoint or Qoder disappears.
      child = spawn(
        psExe,
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-STA",
          "-WindowStyle",
          "Hidden",
          "-File",
          script,
          "-Port",
          String(port),
          "-LogPath",
          overlayLogPath(),
        ],
        { stdio: ["ignore", "ignore", fd], windowsHide: true },
      );
    } finally {
      fs.closeSync(fd);
    }
    appendOverlayLog(`spawned overlay pid=${child.pid} port=${port} shell=${psExe}`);
    child.on("error", (error) => appendOverlayLog(`spawn error: ${error?.message ?? error}`));
    child.on("exit", (code, signal) => appendOverlayLog(`overlay exited code=${code} signal=${signal}`));
    child.unref();
  } catch (error) {
    appendOverlayLog(`spawn failed: ${error?.message ?? error}`);
  }
}

const localServer = await startLocalServer();
if (localServer && OVERLAY_ENABLED) startOverlay(localServer.port);

