// Local, read-only token metrics for a Qoder CN session.
//
// Sources (never written to):
//   ~/.qoder-cn/projects/<slug>/<sessionId>.jsonl  turns, steps, timing, local token estimates
//   app database main.sqlite: real per-turn token totals, context usage, titles
//     Windows: %APPDATA%/com.qodercn.app.stable/main.sqlite
//     macOS:   ~/Library/Application Support/com.qodercn.app.stable/main.sqlite
//     Linux:   $XDG_CONFIG_HOME or ~/.config/com.qodercn.app.stable/main.sqlite
//
// Completed turns prefer the app database's real turn_total_tokens. The turn
// in progress is estimated from the transcript and scaled toward the real
// context size reported by the app, because the transcript excludes system
// prompt and tool definitions.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_ID = "com.qodercn.app.stable";
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\uff00-\uffef]/g;

export function qoderHome() {
  return process.env.QODER_TOKEN_STATUS_HOME || path.join(os.homedir(), ".qoder-cn");
}

function appDataDir() {
  if (process.env.QODER_TOKEN_STATUS_APPDATA) return process.env.QODER_TOKEN_STATUS_APPDATA;
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), APP_ID);
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", APP_ID);
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), APP_ID);
}

export function estimateTokens(text) {
  if (!text) return 0;
  const str = String(text);
  const cjk = (str.match(CJK) || []).length;
  const rest = str.length - cjk;
  return Math.round(cjk * 1.6 + rest / 4) || (str.length ? 1 : 0);
}

function contentToText(content, includeToolResult) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && block.text) parts.push(block.text);
    else if (block.type === "thinking" && block.thinking) parts.push(block.thinking);
    else if (block.type === "tool_use") {
      parts.push(block.name || "");
      try {
        parts.push(JSON.stringify(block.input ?? ""));
      } catch {
        // ignore unserializable tool input
      }
    } else if (includeToolResult && block.type === "tool_result") {
      if (typeof block.content === "string") parts.push(block.content);
      else if (Array.isArray(block.content)) {
        for (const item of block.content) {
          if (item && item.type === "text" && item.text) parts.push(item.text);
        }
      }
    }
  }
  return parts.join(" ");
}

function isToolResultEntry(entry) {
  const content = entry?.message?.content;
  return Array.isArray(content) && content.some((block) => block && block.type === "tool_result");
}

function isHumanPrompt(entry) {
  if (isToolResultEntry(entry) || entry.isMeta) return false;
  const origin = entry.origin;
  if (origin && typeof origin === "object" && origin.kind && origin.kind !== "human") return false;
  return true;
}

function emptyParse() {
  return {
    turns: 0,
    steps: 0,
    outTokens: 0,
    inputTokens: 0,
    cachedTokens: 0,
    genMs: 0,
    minStepSpeed: null,
    maxStepSpeed: null,
    ctxTokens: 0,
    contextWindow: 0,
    model: null,
    modelHistory: [],
    reasoningEffort: null,
    realCacheRead: 0,
    realInputTotal: 0,
    turnsList: [],
  };
}

// 扫描状态全部集中在 ctx 上，逐行 feed、可随时 snapshot。
// snapshot 提交未闭合的 chain 但不推进 ctx，保证增量续扫与整文件解析结果一致。
function flushStep(ctx) {
  const c = ctx.chain;
  ctx.chain = null;
  if (!c || (c.outEst <= 0 && !c.real)) return;
  const s = ctx.s;
  s.steps += 1;
  const out = c.real ? c.realOut : c.outEst;
  const inp = c.real ? c.realIn : c.inputEst;
  s.outTokens += out;
  s.inputTokens += inp;
  s.cachedTokens += Math.max(0, c.inputEst - c.newEst);
  if (c.real && c.realCacheRead > 0) {
    s.realCacheRead += c.realCacheRead;
    s.realInputTotal += c.realIn;
  }
  if (c.durationMs > 0) {
    s.genMs += c.durationMs;
    if (out > 0) {
      const speed = out / (c.durationMs / 1000);
      if (Number.isFinite(speed) && speed > 0) {
        if (s.minStepSpeed === null || speed < s.minStepSpeed) s.minStepSpeed = speed;
        if (s.maxStepSpeed === null || speed > s.maxStepSpeed) s.maxStepSpeed = speed;
      }
    }
  }
  if (ctx.curTurn) {
    ctx.curTurn.estTotal += inp + out;
    ctx.curTurn.steps += 1;
  }
}

function createTranscriptScan() {
  return {
    s: emptyParse(),
    lastTs: 0,
    lastAssistantUuid: null,
    chain: null,
    prevInput: 0,
    curTurn: null,
    promptTs: null,
  };
}

function feedLine(ctx, raw) {
  if (!raw.trim()) return;
  let entry;
  try {
    entry = JSON.parse(raw);
  } catch {
    return;
  }
  if (entry.type === "runtime-config") {
    if (Number.isFinite(entry.contextWindow) && entry.contextWindow > 0) ctx.s.contextWindow = entry.contextWindow;
    if (typeof entry.model === "string" && entry.model && entry.model !== "auto") {
      ctx.s.model = entry.model;
      if (!ctx.s.modelHistory.includes(entry.model)) ctx.s.modelHistory.push(entry.model);
    }
    if (typeof entry.reasoningEffort === "string" && entry.reasoningEffort) ctx.s.reasoningEffort = entry.reasoningEffort;
    return;
  }
  if (entry.type !== "user" && entry.type !== "assistant") return;
  const message = entry.message;
  if (!message || typeof message !== "object") return;
  const ts = Date.parse(entry.timestamp);

  if (entry.type === "user") {
    if (isHumanPrompt(entry)) {
      flushStep(ctx);
      ctx.s.turns += 1;
      ctx.curTurn = {
        turnId: typeof entry.requestSetId === "string" && entry.requestSetId ? entry.requestSetId : entry.uuid || null,
        estTotal: 0,
        steps: 0,
        ttftMs: null,
      };
      ctx.promptTs = Number.isFinite(ts) ? ts : null;
      ctx.s.turnsList.push(ctx.curTurn);
    }
    ctx.s.ctxTokens += estimateTokens(contentToText(message.content, true));
    if (Number.isFinite(ts)) ctx.lastTs = ts;
    ctx.lastAssistantUuid = entry.uuid ?? null;
    return;
  }

  // 首字延迟：该轮首个有效时间戳的真实 assistant 条目（thinking/text/tool_use 均算）；
  // 合成/错误条目（isApiErrorMessage / isMeta）不计入，继续等待后续真实 assistant。
  // 无效时间戳或早于提问时间则忽略并等待后续条目；每轮仅记录首次。
  const syntheticAssistant = Boolean(entry.isApiErrorMessage || entry.isMeta);
  if (
    !syntheticAssistant &&
    ctx.curTurn &&
    ctx.curTurn.ttftMs === null &&
    Number.isFinite(ctx.promptTs) &&
    Number.isFinite(ts) &&
    ts >= ctx.promptTs
  ) {
    ctx.curTurn.ttftMs = Math.round(Math.max(0, ts - ctx.promptTs));
  }

  const continues = ctx.chain && entry.parentUuid && entry.parentUuid === ctx.lastAssistantUuid;
  if (!continues) {
    flushStep(ctx);
    const inputEst = ctx.s.ctxTokens;
    ctx.chain = {
      inputEst,
      newEst: Math.max(0, inputEst - ctx.prevInput),
      outEst: 0,
      durationMs: Number.isFinite(ts) && ctx.lastTs ? Math.max(0, ts - ctx.lastTs) : 0,
      real: false,
      realIn: 0,
      realOut: 0,
      realCacheRead: 0,
    };
    ctx.prevInput = inputEst;
    const usage = message.usage;
    if (usage && typeof usage === "object") {
      const cacheRead = Number(usage.cache_read_input_tokens) || 0;
      const cacheCreate = Number(usage.cache_creation_input_tokens) || 0;
      const inputTokens = Number(usage.input_tokens) || 0;
      const outputTokens = Number(usage.output_tokens) || 0;
      if (cacheRead + cacheCreate + inputTokens + outputTokens > 0) {
        ctx.chain.real = true;
        ctx.chain.realIn = inputTokens + cacheRead + cacheCreate;
        ctx.chain.realOut = outputTokens;
        ctx.chain.realCacheRead = cacheRead;
      }
    }
  }
  const tokens = estimateTokens(contentToText(message.content, false));
  ctx.chain.outEst += tokens;
  ctx.s.ctxTokens += tokens;
  if (Number.isFinite(ts)) ctx.lastTs = ts;
  ctx.lastAssistantUuid = entry.uuid ?? null;
  if (message.stop_reason) flushStep(ctx);
}

function snapshotScan(ctx) {
  const turnsList = ctx.s.turnsList.map((turn) => (turn === ctx.curTurn ? { ...turn } : turn));
  const clone = {
    s: { ...ctx.s, turnsList },
    chain: ctx.chain ? { ...ctx.chain } : null,
    curTurn: ctx.curTurn && turnsList.length ? turnsList[turnsList.length - 1] : null,
  };
  flushStep(clone);
  return clone.s;
}

export function parseTranscriptText(text) {
  const ctx = createTranscriptScan();
  for (const raw of text.split("\n")) feedLine(ctx, raw);
  return snapshotScan(ctx);
}

// 转录缓存保存可续扫的解析状态：会话生成期间文件每几秒增长一次，
// 增量只解析新追加的完整行，避免每 3 秒全量重读+重扫整个转录文件。
// 文件截断/重写（size 变小或增量读取失败）时自动回退全量解析。
const transcriptCache = new Map();

export function parseTranscriptFile(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = transcriptCache.get(file);
  if (cached && cached.key === key) return cached.result;
  if (cached && stat.size > cached.offset) {
    try {
      const fd = fs.openSync(file, "r");
      let buf;
      try {
        buf = Buffer.allocUnsafe(stat.size - cached.offset);
        fs.readSync(fd, buf, 0, buf.length, cached.offset);
      } finally {
        fs.closeSync(fd);
      }
      const lastNl = buf.lastIndexOf(0x0a);
      if (lastNl === -1) {
        // 只追加了不完整的行：沿用上次结果，等行写完整
        return cached.result;
      }
      for (const raw of buf.subarray(0, lastNl + 1).toString("utf8").split("\n")) feedLine(cached.ctx, raw);
      cached.offset += lastNl + 1;
      cached.key = key;
      cached.result = snapshotScan(cached.ctx);
      return cached.result;
    } catch {
      // 增量读取失败：回退全量解析
    }
  }
  let ctx;
  try {
    ctx = createTranscriptScan();
    for (const raw of fs.readFileSync(file, "utf8").split("\n")) feedLine(ctx, raw);
  } catch {
    return null;
  }
  const result = snapshotScan(ctx);
  transcriptCache.set(file, { key, offset: stat.size, ctx, result });
  if (transcriptCache.size > 24) transcriptCache.delete(transcriptCache.keys().next().value);
  return result;
}

const sessionFileIndex = new Map();
// 会话文件清单短 TTL：叠加条 3 秒轮询与页面请求共享一次目录扫描，
// 新会话文件最迟 1 秒后进入清单，不影响刷新节奏。
const SESSION_SCAN_TTL_MS = 1000;
let sessionFilesCache = { at: 0, list: null };

function listSessionFiles() {
  const now = Date.now();
  if (sessionFilesCache.list && now - sessionFilesCache.at < SESSION_SCAN_TTL_MS) return sessionFilesCache.list;
  const root = path.join(qoderHome(), "projects");
  const out = [];
  sessionFileIndex.clear();
  let projects;
  try {
    projects = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    sessionFilesCache = { at: now, list: out };
    return out;
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const dir = path.join(root, project.name);
    let files;
    try {
      files = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
      const sessionId = file.name.slice(0, -".jsonl".length);
      const fullPath = path.join(dir, file.name);
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs;
      } catch {
        continue;
      }
      out.push({ sessionId, file: fullPath, mtimeMs });
      sessionFileIndex.set(sessionId, fullPath);
    }
  }
  sessionFilesCache = { at: now, list: out };
  return out;
}

export function findSessionFile(sessionId) {
  if (sessionId) {
    // 高频轮询（叠加条/内联卡片）先查索引，避免每次都遍历项目目录。
    const known = sessionFileIndex.get(sessionId);
    if (known && fs.existsSync(known)) return { sessionId, file: known };
    const hit = listSessionFiles().find((item) => item.sessionId === sessionId);
    return hit ? { sessionId: hit.sessionId, file: hit.file } : null;
  }
  let best = null;
  for (const item of listSessionFiles()) {
    if (!best || item.mtimeMs > best.mtimeMs) best = item;
  }
  return best ? { sessionId: best.sessionId, file: best.file } : null;
}

let sqlitePromise = null;
function loadSqlite() {
  if (!sqlitePromise) {
    sqlitePromise = import("node:sqlite")
      .then((mod) => mod.DatabaseSync)
      .catch(() => null);
  }
  return sqlitePromise;
}

// 按会话标题反查当前显示的会话（标题重复时取最近更新的一个）。
export async function findSessionIdByTitle(title) {
  if (typeof title !== "string") return null;
  const clean = title.trim();
  if (!clean || clean.length > 512) return null;
  const DatabaseSync = await loadSqlite();
  if (!DatabaseSync) return null;
  const dbPath = path.join(appDataDir(), "main.sqlite");
  if (!fs.existsSync(dbPath)) return null;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return null;
  }
  try {
    const row = db
      .prepare("select session_id from chat_sessions where title = ? and deleted_at is null order by updated_at desc limit 1")
      .get(clean);
    return row && typeof row.session_id === "string" ? row.session_id : null;
  } catch {
    return null;
  } finally {
    try {
      db.close();
    } catch {
      // ignore
    }
  }
}

function emptyAppDb() {
  return {
    available: false,
    title: null,
    modelKey: null,
    reasoningEffort: null,
    contextPct: null,
    contextWindow: 0,
    completedTurns: [],
    compactionCount: 0,
    appearance: null,
    teamId: null,
    teamRole: null,
    teamName: null,
    teamMemberName: null,
    teamMemberRole: null,
  };
}

// 团队协作会话元数据：只返回可安全展示的字段，不暴露 leaderInstructions、
// memberIds、agent profile 原始 ID 等内部内容；长度截断并 trim，异常输入返回 null。
const TEAM_TEXT_MAX = 128;
function cleanTeamText(value, max = TEAM_TEXT_MAX) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  return text.length > max ? text.slice(0, max).trim() || null : text;
}

export function parseTeamContext(extraJson) {
  let extra = extraJson;
  if (typeof extra === "string") {
    try {
      extra = JSON.parse(extra);
    } catch {
      return null;
    }
  }
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return null;
  const ctx = extra.discussionTeamContext;
  if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) return null;
  const teamId = cleanTeamText(ctx.discussionTeamId);
  if (!teamId) return null;

  const presentation =
    ctx.presentation && typeof ctx.presentation === "object" && !Array.isArray(ctx.presentation) ? ctx.presentation : null;
  const teamName = cleanTeamText(presentation?.name);
  const roleText = typeof ctx.role === "string" ? ctx.role.trim().toLowerCase() : "";
  const teamRole = roleText === "leader" ? "leader" : roleText === "member" ? "member" : null;
  const members = presentation && Array.isArray(presentation.members) ? presentation.members : [];
  const lastUsedAgent =
    extra.lastUsedAgent && typeof extra.lastUsedAgent === "object" && !Array.isArray(extra.lastUsedAgent)
      ? extra.lastUsedAgent
      : null;
  const agentId = lastUsedAgent && typeof lastUsedAgent.agentId === "string" ? lastUsedAgent.agentId : "";

  const memberOf = (entry) => {
    if (!entry || typeof entry !== "object") return null;
    const name = cleanTeamText(entry.name);
    const rawRole = typeof entry.role === "string" ? entry.role.trim().toLowerCase() : "";
    const role = rawRole === "leader" || rawRole === "member" ? rawRole : null;
    if (!name && !role) return null;
    return { name, role };
  };

  let matched = null;
  if (agentId) {
    for (const entry of members) {
      if (entry && typeof entry === "object" && entry.id === agentId) {
        matched = memberOf(entry);
        break;
      }
    }
  }
  if (!matched && teamRole === "leader") {
    for (const entry of members) {
      if (entry && typeof entry === "object" && typeof entry.role === "string" && entry.role.trim().toLowerCase() === "leader") {
        matched = memberOf(entry);
        break;
      }
    }
  }

  const teamMemberName = matched && matched.name ? matched.name : null;
  const teamMemberRole = matched && matched.role ? matched.role : teamRole;
  return { teamId, teamRole, teamName, teamMemberName, teamMemberRole };
}

function teamFieldsFromExtra(extraJson) {
  const team = parseTeamContext(extraJson);
  return {
    teamId: team ? team.teamId : null,
    teamRole: team ? team.teamRole : null,
    teamName: team ? team.teamName : null,
    teamMemberName: team ? team.teamMemberName : null,
    teamMemberRole: team ? team.teamMemberRole : null,
  };
}

async function openAppDb() {
  const DatabaseSync = await loadSqlite();
  if (!DatabaseSync) return null;
  const dbPath = path.join(appDataDir(), "main.sqlite");
  if (!fs.existsSync(dbPath)) return null;
  try {
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return null;
  }
}

function readAppearance(db) {
  if (!db) return null;
  try {
    const row = db
      .prepare("select value_json from app_settings where setting_key = 'applicationIcon.resolvedAppearance'")
      .get();
    if (row && typeof row.value_json === "string") {
      const value = JSON.parse(row.value_json);
      if (value === "light" || value === "dark") return value;
    }
  } catch {
    // ignore missing table or malformed value
  }
  return null;
}

function readAppDbFrom(db, sessionId) {
  const out = emptyAppDb();
  if (!db) return out;
  try {
    let session;
    try {
      session = db.prepare("select title, model, extra_json from chat_sessions where session_id = ?").get(sessionId);
    } catch {
      session = db.prepare("select title, model from chat_sessions where session_id = ?").get(sessionId);
    }
    if (session) {
      out.available = true;
      out.title = typeof session.title === "string" && session.title.trim() ? session.title.trim() : null;
      out.modelKey = typeof session.model === "string" ? session.model : null;
      Object.assign(out, teamFieldsFromExtra(session.extra_json));
    }
    const usage = db.prepare("select snapshot_json from chat_session_context_usage where session_id = ?").get(sessionId);
    if (usage && typeof usage.snapshot_json === "string") {
      try {
        const snapshot = JSON.parse(usage.snapshot_json);
        if (Number.isFinite(snapshot.percentage) && snapshot.percentage >= 0) out.contextPct = snapshot.percentage;
      } catch {
        // malformed snapshot: fall back to transcript estimate
      }
    }
    const rows = db
      .prepare(
        "select turn_id, turn_total_tokens from chat_session_messages " +
          "where session_id = ? and role = 'assistant' and turn_total_tokens is not null order by sequence asc",
      )
      .all(sessionId);
    for (const row of rows) {
      const tokens = Number(row.turn_total_tokens);
      if (Number.isFinite(tokens) && tokens > 0) {
        out.completedTurns.push({ turnId: String(row.turn_id || ""), tokens });
      }
    }
    try {
      const compaction = db
        .prepare("select count(*) as n from chat_session_messages where session_id = ? and is_compaction_boundary = 1")
        .get(sessionId);
      out.compactionCount = Number(compaction?.n) || 0;
    } catch {
      out.compactionCount = 0;
    }
    if (out.modelKey) {
      const pref = db
        .prepare("select context_window, reasoning_effort from chat_model_preferences where model_key = ?")
        .get(out.modelKey);
      if (pref && Number.isFinite(pref.context_window) && pref.context_window > 0) out.contextWindow = pref.context_window;
      if (pref && typeof pref.reasoning_effort === "string" && pref.reasoning_effort) out.reasoningEffort = pref.reasoning_effort;
    }
  } catch {
    // tables missing on older builds: transcript estimates still work
  }
  return out;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function buildSessionStats(sessionId, transcript, db) {
  const turns = transcript.turnsList.length;
  const steps = transcript.steps;
  const tokPerSec = transcript.genMs > 0 && transcript.outTokens > 0 ? transcript.outTokens / (transcript.genMs / 1000) : 0;

  // Match each human turn to a completed real total: by turn id first, then by
  // ordinal position (task-notification rows can carry a different turn id).
  const completed = db.completedTurns;
  const usedRows = new Set();
  const matched = new Array(transcript.turnsList.length).fill(null);
  transcript.turnsList.forEach((turn, i) => {
    const id = String(turn.turnId || "");
    if (!id) return;
    const idx = completed.findIndex((row, j) => {
      if (usedRows.has(j) || !row.turnId) return false;
      return row.turnId === id || row.turnId.startsWith(id.slice(0, 8)) || id.startsWith(row.turnId.slice(0, 8));
    });
    if (idx !== -1) {
      usedRows.add(idx);
      matched[i] = completed[idx].tokens;
    }
  });
  transcript.turnsList.forEach((_, i) => {
    if (matched[i] !== null) return;
    if (i < completed.length && !usedRows.has(i)) {
      usedRows.add(i);
      matched[i] = completed[i].tokens;
    }
  });

  let realSum = 0;
  let realEstSum = 0;
  let liveEst = 0;
  transcript.turnsList.forEach((turn, i) => {
    if (matched[i] !== null) {
      realSum += matched[i];
      realEstSum += turn.estTotal;
    } else {
      liveEst += turn.estTotal;
    }
  });

  const contextWindow =
    (db.contextWindow > 0 ? db.contextWindow : 0) || (transcript.contextWindow > 0 ? transcript.contextWindow : 0) || 0;

  let scale = 1;
  if (realEstSum > 0 && realSum > 0) scale = clamp(realSum / realEstSum, 1, 3);
  else if (db.contextPct != null && contextWindow > 0 && transcript.ctxTokens > 0) {
    scale = clamp((db.contextPct * contextWindow) / transcript.ctxTokens, 1, 3);
  }

  let totalTokens = Math.round(realSum + liveEst * scale);
  if (!transcript.turnsList.length && completed.length) {
    totalTokens = Math.round(completed.reduce((sum, row) => sum + row.tokens, 0));
  }

  let cacheHit = 0;
  if (transcript.realCacheRead > 0 && transcript.realInputTotal > 0) {
    cacheHit = clamp(transcript.realCacheRead / transcript.realInputTotal, 0, 0.999);
  } else if (transcript.inputTokens > 0) {
    cacheHit = clamp(transcript.cachedTokens / transcript.inputTokens, 0, 0.99);
  }

  let contextPercent = null;
  if (db.contextPct != null) contextPercent = clamp(db.contextPct, 0, 1);
  else if (contextWindow > 0) contextPercent = clamp(transcript.ctxTokens / contextWindow, 0, 1);

  // 将转录估算的输入/输出按累计 token 折算，保证展示的输入 + 输出 = 总 token。
  const estBase = transcript.inputTokens + transcript.outTokens;
  const breakdownScale = estBase > 0 && totalTokens > 0 ? totalTokens / estBase : 1;
  const inputTokens = Math.max(0, Math.round(transcript.inputTokens * breakdownScale));
  const outputTokens = Math.max(0, Math.round(totalTokens) - inputTokens);
  const cachedTokens = Math.max(0, Math.min(inputTokens, Math.round(inputTokens * cacheHit)));

  // 首字延迟（TTFT）：最近一轮有记录的值为展示值（新轮尚未产出首字时沿用最近一次），
  // 平均值只统计有记录的轮次。
  let ttftLatest = null;
  let ttftSum = 0;
  let ttftSamples = 0;
  for (let i = transcript.turnsList.length - 1; i >= 0; i -= 1) {
    const value = transcript.turnsList[i]?.ttftMs;
    if (typeof value === "number" && Number.isFinite(value)) {
      if (ttftLatest === null) ttftLatest = value;
    }
  }
  for (const turn of transcript.turnsList) {
    const value = turn?.ttftMs;
    if (typeof value === "number" && Number.isFinite(value)) {
      ttftSum += value;
      ttftSamples += 1;
    }
  }
  const ttftAvgMs = ttftSamples > 0 ? Math.round(ttftSum / ttftSamples) : null;
  const ttftMs = ttftLatest === null ? null : Math.round(ttftLatest);

  return {
    sessionId,
    title: db.title || null,
    teamId: db.teamId || null,
    teamRole: db.teamRole || null,
    teamName: db.teamName || null,
    teamMemberName: db.teamMemberName || null,
    teamMemberRole: db.teamMemberRole || null,
    turns,
    steps,
    tokPerSec: round(tokPerSec, 1),
    ttftMs,
    ttftAvgMs,
    ttftSamples,
    totalTokens,
    inputTokens,
    outputTokens,
    cachedTokens,
    rawOutputTokens: transcript.outTokens,
    genMs: transcript.genMs,
    stepSpeedMin: transcript.minStepSpeed == null ? null : round(transcript.minStepSpeed, 1),
    stepSpeedMax: transcript.maxStepSpeed == null ? null : round(transcript.maxStepSpeed, 1),
    totalTokensEstimated: liveEst > 0,
    cacheHit: round(cacheHit, 4),
    compactionCount: Number(db.compactionCount) || 0,
    contextPercent: contextPercent == null ? null : round(contextPercent, 4),
    contextTokens: contextPercent == null || !contextWindow ? null : Math.round(contextPercent * contextWindow),
    contextWindow: contextWindow || null,
    model: transcript.model || db.modelKey || null,
    modelHistory: transcript.modelHistory.slice(),
    reasoningEffort: transcript.reasoningEffort || db.reasoningEffort || null,
    appearance: db.appearance || "dark",
    updatedAt: new Date().toISOString(),
  };
}

// 单个会话快照缓存：转录、数据库元信息与外观都未变化时直接复用上次计算，
// 使叠加条与内联卡片对静止会话的轮询不重复解析转录或查询数据库。
const sessionStatsCache = new Map();
const SESSION_STATS_CACHE_MAX = 200;

let langCache = { value: "", at: 0 };
// 读取 Qoder 界面语言（Local Storage 中的 loop.language），用于 MCP 文本/叠加条与页面保持一致；
// 读取失败时默认中文，并可通过 QODER_TOKEN_STATUS_LANG=en|zh 显式覆盖。
export function detectInterfaceLanguage() {
  const forced = (process.env.QODER_TOKEN_STATUS_LANG || "").toLowerCase();
  if (forced === "en" || forced === "zh") return forced;
  const now = Date.now();
  if (langCache.value && now - langCache.at < 10000) return langCache.value;
  let lang = "zh";
  try {
    const dir = path.join(appDataDir(), "Local Storage", "leveldb");
    const files = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".ldb") || name.endsWith(".log"))
      .map((name) => {
        const full = path.join(dir, name);
        let mtime = 0;
        try {
          mtime = fs.statSync(full).mtimeMs;
        } catch {
          // ignore vanished file
        }
        return { full, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);
    const marker = Buffer.from("loop.language", "ascii");
    const zhBytes = Buffer.from("zh", "ascii");
    const enBytes = Buffer.from("en", "ascii");
    for (const file of files) {
      let buf;
      try {
        buf = fs.readFileSync(file.full);
      } catch {
        continue;
      }
      const idx = buf.lastIndexOf(marker);
      if (idx === -1) continue;
      const after = buf.subarray(idx + marker.length, idx + marker.length + 10);
      if (after.includes(zhBytes)) {
        lang = "zh";
        break;
      }
      if (after.includes(enBytes)) {
        lang = "en";
        break;
      }
    }
  } catch {
    // keep default
  }
  langCache = { value: lang, at: now };
  return lang;
}

function toEpochMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

// 渲染进程把当前路由（#/chat/<sessionId>?surface=…）持久化在 Local Storage 的
// lastRoute.v1，但该写入有约 5 秒延迟；渲染日志里的 ChatSession 事件在切换后
// 立即落盘，作为快速信号优先使用，缺失时回退 lastRoute.v1。只读本地文件，按指纹缓存。
const LAST_ROUTE_KEY = Buffer.from("lastRoute.v1", "ascii");
// 形如 #/<kind>/<sessionId>?…；首页与 #/?draft=… 草稿路由不匹配，交由调用方回退
const ROUTE_SESSION_RE = /#\/[A-Za-z0-9_.-]*\/([A-Za-z0-9_-]{1,128})(?=[?#]|$)/;
const RENDERER_SESSION_RE = /\[ChatSession\][^\r\n]*"sessionId":"([A-Za-z0-9_-]{1,128})"/g;
let lastRouteCache = { stamp: "", sessionId: null };
let rendererHintCache = { stamp: "", sessionId: null };

function latestRendererLog() {
  const logsDir = path.join(appDataDir(), "logs");
  let entries;
  try {
    entries = fs.readdirSync(logsDir, { withFileTypes: true });
  } catch {
    return null;
  }
  let newest = "";
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name > newest) newest = entry.name;
  }
  if (!newest) return null;
  const file = path.join(logsDir, newest, "renderer.log");
  try {
    return { file, stat: fs.statSync(file) };
  } catch {
    return null;
  }
}

function readRendererViewedSessionId() {
  const info = latestRendererLog();
  if (!info) return null;
  const stamp = `${info.file}|${info.stat.size}|${info.stat.mtimeMs}`;
  if (rendererHintCache.stamp === stamp) return rendererHintCache.sessionId;
  let sessionId = null;
  try {
    const maxBytes = 256 * 1024;
    const length = Math.min(info.stat.size, maxBytes);
    const buf = Buffer.allocUnsafe(length);
    const fd = fs.openSync(info.file, "r");
    try {
      fs.readSync(fd, buf, 0, length, info.stat.size - length);
    } finally {
      fs.closeSync(fd);
    }
    const lines = buf.toString("utf8").split(/\r?\n/);
    // 尾读可能从行中间开始，丢弃首行残片
    if (info.stat.size > length) lines.shift();
    for (const line of lines) {
      if (!line.includes("[ChatSession]")) continue;
      RENDERER_SESSION_RE.lastIndex = 0;
      const match = RENDERER_SESSION_RE.exec(line);
      if (match) sessionId = match[1];
    }
  } catch {
    sessionId = null;
  }
  rendererHintCache = { stamp, sessionId };
  return sessionId;
}

export function readViewedSessionId() {
  const hinted = readRendererViewedSessionId();
  if (hinted && findSessionFile(hinted)) return hinted;
  const dir = path.join(appDataDir(), "Local Storage", "leveldb");
  let names;
  try {
    names = fs.readdirSync(dir).filter((name) => /\.(ldb|log)$/.test(name));
  } catch {
    return null;
  }
  const files = [];
  let stamp = "";
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      stamp += `${name}:${st.size}:${st.mtimeMs}|`;
      files.push({ name, full });
    } catch {
      // file vanished
    }
  }
  if (lastRouteCache.stamp === stamp) return lastRouteCache.sessionId;
  // leveldb 文件编号越大越新，活动日志（.log）最后写入，后出现的值覆盖先出现的
  files.sort((a, b) => Number(a.name.endsWith(".log")) - Number(b.name.endsWith(".log")) || parseInt(a.name, 10) - parseInt(b.name, 10));
  let sessionId = null;
  for (const { full } of files) {
    let buf;
    try {
      buf = fs.readFileSync(full);
    } catch {
      continue;
    }
    let idx = -1;
    while ((idx = buf.indexOf(LAST_ROUTE_KEY, idx + 1)) !== -1) {
      const start = idx + LAST_ROUTE_KEY.length;
      // Local Storage 值首字节为编码标记：0x00 = UTF-16LE，0x01 = Latin-1
      const encoding = buf[start];
      const raw = buf.subarray(start + 1, start + 513);
      const text = encoding === 0 ? raw.toString("utf16le") : raw.toString("latin1");
      const match = ROUTE_SESSION_RE.exec(text);
      // 后出现的键值覆盖先出现的；草稿/首页路由不匹配即为"无正在查看的会话"
      sessionId = match ? match[1] : null;
    }
  }
  lastRouteCache = { stamp, sessionId };
  return sessionId;
}

export async function getSessionStats(requestedSessionId) {
  const language = detectInterfaceLanguage();
  const found = findSessionFile(requestedSessionId || null);
  const sessionId = found?.sessionId || requestedSessionId || null;
  if (!sessionId) {
    return { ...buildSessionStats(null, emptyParse(), emptyAppDb()), cached: false, language, activityAtMs: 0, lastActivityAt: null };
  }
  let fileStat = null;
  if (found?.file) {
    try {
      fileStat = fs.statSync(found.file);
    } catch {
      fileStat = null;
    }
  }
  let activityAtMs = fileStat ? fileStat.mtimeMs : 0;
  const db = await openAppDb();
  try {
    let appearance = "dark";
    let metaKey = "nodb";
    if (db) {
      appearance = readAppearance(db) || "dark";
      try {
        let session;
        let deleted = false;
        try {
          session = db
            .prepare("select title, model, updated_at, extra_json, deleted_at from chat_sessions where session_id = ?")
            .get(sessionId);
          deleted = Boolean(session && toEpochMs(session.deleted_at) > 0);
        } catch {
          try {
            session = db
              .prepare("select title, model, updated_at, extra_json from chat_sessions where session_id = ?")
              .get(sessionId);
          } catch {
            session = db.prepare("select title, model, updated_at from chat_sessions where session_id = ?").get(sessionId);
          }
        }
        if (!deleted && session) {
          const teamOfSession = parseTeamContext(session.extra_json);
          if (teamOfSession && isTeamLeaderRemoved(db, teamOfSession)) deleted = true;
        }
        if (deleted) {
          // 会话（或其团队主会话）已被用户移除：清掉快照与转录缓存，按无会话返回，叠加条与内联卡片随之隐藏。
          sessionStatsCache.delete(sessionId);
          if (found?.file) transcriptCache.delete(found.file);
          return { ...buildSessionStats(null, emptyParse(), emptyAppDb()), cached: false, language, activityAtMs: 0, lastActivityAt: null };
        }
        const usage = db.prepare("select snapshot_json from chat_session_context_usage where session_id = ?").get(sessionId);
        const snapshotJson = usage && typeof usage.snapshot_json === "string" ? usage.snapshot_json : "";
        let compactionKey = "0";
        try {
          const compaction = db
            .prepare("select count(*) as n from chat_session_messages where session_id = ? and is_compaction_boundary = 1")
            .get(sessionId);
          compactionKey = String(Number(compaction?.n) || 0);
        } catch {
          compactionKey = "0";
        }
        if (session) {
          const updatedMs = toEpochMs(session.updated_at);
          if (updatedMs > activityAtMs) activityAtMs = updatedMs;
        }
        const team = session ? parseTeamContext(session.extra_json) : null;
        const teamKey = team
          ? `${team.teamId || ""}|${team.teamRole || ""}|${team.teamName || ""}|${team.teamMemberName || ""}|${team.teamMemberRole || ""}`
          : "";
        metaKey = session
          ? `${session.title || ""}|${session.model || ""}|${session.updated_at || ""}|${snapshotJson}|${compactionKey}|${teamKey}`
          : `nosession|${snapshotJson}|${compactionKey}`;
      } catch {
        metaKey = "dberr";
      }
    }
    const activityFields = {
      activityAtMs: activityAtMs > 0 ? Math.round(activityAtMs) : 0,
      lastActivityAt: activityAtMs > 0 ? new Date(activityAtMs).toISOString() : null,
    };
    const fileKey = fileStat ? `${fileStat.size}|${fileStat.mtimeMs}` : "nofile";
    const fingerprint = `${fileKey}|${appearance}|${metaKey}`;
    const cachedEntry = sessionStatsCache.get(sessionId);
    if (cachedEntry && cachedEntry.fingerprint === fingerprint) {
      return { ...cachedEntry.stats, ...activityFields, cached: true, language };
    }
    const parsed = found?.file ? parseTranscriptFile(found.file) : null;
    const transcript = parsed || emptyParse();
    const dbData = db ? readAppDbFrom(db, sessionId) : emptyAppDb();
    dbData.appearance = appearance;
    const stats = { ...buildSessionStats(sessionId, transcript, dbData), ...activityFields, cached: false };
    sessionStatsCache.set(sessionId, { fingerprint, stats });
    if (sessionStatsCache.size > SESSION_STATS_CACHE_MAX) {
      const oldest = sessionStatsCache.keys().next().value;
      if (oldest !== undefined) sessionStatsCache.delete(oldest);
    }
    return { ...stats, language };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

// 已静止的会话不重复解析转录/查询数据库：按会话记录 fingerprint 复用上次结果。
export const SESSION_ACTIVE_WINDOW_MS = 10 * 60 * 1000;
const snapshotCache = new Map();
const SNAPSHOT_CACHE_MAX = 200;

function projectNameFrom(cwd, dirName) {
  if (typeof cwd === "string" && cwd.trim()) {
    const clean = cwd.trim().replace(/[\\/]+$/, "");
    const parts = clean.split(/[\\/]/);
    const base = parts[parts.length - 1];
    if (base) return base;
  }
  return dirName || "本地项目";
}

function sessionTitleOf(title, sessionId) {
  const clean = typeof title === "string" ? title.trim() : "";
  return clean || `会话 ${String(sessionId || "").slice(0, 8)}`;
}

function sessionProjectKey(cwd, dirName) {
  return typeof cwd === "string" && cwd.trim() ? cwd.trim() : dirName || "本地项目";
}

let modelTextsCache = { stamp: "", names: new Map(), effortLabels: { en: {}, zh: {} } };
// 读取 Qoder 自身缓存的模型显示名与思考强度文案（dynamic-texts.json），保证显示与客户端一致。
function getQoderModelTexts() {
  let stamp = "";
  let file = "";
  try {
    file = path.join(qoderHome(), ".auth", "dynamic-texts.json");
    stamp = `${file}|${fs.statSync(file).mtimeMs}|${fs.statSync(file).size}`;
  } catch {
    return modelTextsCache;
  }
  if (modelTextsCache.stamp === stamp) return modelTextsCache;
  const names = new Map();
  const effortLabels = { en: {}, zh: {} };
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const locales = data && typeof data.locales === "object" ? data.locales : {};
    for (const localeKey of ["en", "zh-CN", "zh"]) {
      const locale = locales[localeKey];
      if (!locale || typeof locale !== "object") continue;
      for (const [key, value] of Object.entries(locale)) {
        if (typeof value !== "string") continue;
        const item = /^modelSelector\.item\.([^.]+)$/.exec(key);
        if (item && !names.has(item[1])) names.set(item[1], value);
        const label = /^modelSelector\.runtimeLabel\.([^.]+)$/.exec(key);
        if (label) {
          const target = localeKey === "en" ? effortLabels.en : effortLabels.zh;
          if (!target[label[1]]) target[label[1]] = value;
        }
      }
    }
  } catch {
    // fall back to heuristic names
  }
  modelTextsCache = { stamp, names, effortLabels };
  return modelTextsCache;
}

const MODEL_BRANDS = { deepseek: "DeepSeek", qwen: "Qwen", glm: "GLM", kimi: "Kimi", mimo: "MiMo", claude: "Claude", gemini: "Gemini", gpt: "GPT", gpt5: "GPT-5" };
function humanizeModelSlug(slug) {
  let text = String(slug || "").trim();
  text = text.replace(/[-_](?:tp|pg|intl|global)$/i, "");
  const parts = text.split(/[-_]+/).filter(Boolean);
  const formatted = parts.map((part) => {
    const lower = part.toLowerCase();
    for (const brand of Object.keys(MODEL_BRANDS)) {
      if (lower === brand) return MODEL_BRANDS[brand];
      if (lower.startsWith(brand) && /^[0-9.]/.test(lower.slice(brand.length))) {
        return MODEL_BRANDS[brand] + lower.slice(brand.length);
      }
    }
    if (/^v[0-9.]/.test(lower)) return "V" + part.slice(1);
    return part.charAt(0).toUpperCase() + part.slice(1);
  });
  return formatted.join("-");
}

function parseEffortsJson(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string" && item) : [];
  } catch {
    return [];
  }
}

function getModelCatalog(db) {
  const catalog = new Map();
  if (!db) return catalog;
  try {
    for (const row of db
      .prepare("select profile_id, model_key, model_display_name, efforts_json from byok_model_profiles")
      .all()) {
      if (!row || typeof row.profile_id !== "string") continue;
      catalog.set(row.profile_id, {
        slug: typeof row.model_key === "string" ? row.model_key : null,
        displayName: typeof row.model_display_name === "string" && row.model_display_name.trim() ? row.model_display_name.trim() : null,
        efforts: parseEffortsJson(row.efforts_json),
      });
    }
  } catch {
    // optional table
  }
  try {
    for (const row of db
      .prepare("select config_id, model_key, efforts_json from byok_model_capability_metadata")
      .all()) {
      if (!row || typeof row.config_id !== "string") continue;
      const existing = catalog.get(row.config_id) || {};
      const efforts = existing.efforts && existing.efforts.length ? existing.efforts : parseEffortsJson(row.efforts_json);
      catalog.set(row.config_id, {
        ...existing,
        slug: existing.slug || (typeof row.model_key === "string" ? row.model_key : null),
        efforts,
      });
    }
  } catch {
    // optional table
  }
  return catalog;
}

function resolveModelInfo({ dbModel, transcriptModel, history, transcriptEffort, prefEffort, catalog, builtinNames }) {
  const norm = (value) => (typeof value === "string" ? value.trim().replace(/^byok:/i, "") : "");
  const models = [];
  for (const raw of [...(Array.isArray(history) ? history : []), transcriptModel, dbModel]) {
    const item = norm(raw);
    if (item && item !== "auto" && !models.includes(item)) models.push(item);
  }
  const dbNorm = norm(dbModel);
  const latest = dbNorm && dbNorm !== "auto" ? dbNorm : models.length ? models[models.length - 1] : null;
  const switched = models.length > 1;
  if (!latest) {
    return { modelDisplay: null, reasoningEffort: transcriptEffort || prefEffort || null, modelSwitched: false };
  }
  const entry = catalog.get(latest) || catalog.get(norm(dbModel)) || null;
  let display = entry && entry.displayName ? entry.displayName : null;
  const efforts = entry && Array.isArray(entry.efforts) ? entry.efforts : [];
  if (!display && entry && entry.slug) {
    display = builtinNames.get(entry.slug) || builtinNames.get(entry.slug.toLowerCase()) || humanizeModelSlug(entry.slug);
  }
  if (!display) {
    display = builtinNames.get(latest) || builtinNames.get(latest.toLowerCase()) || humanizeModelSlug(latest);
  }
  let effort = transcriptEffort || prefEffort || null;
  if (!effort && efforts.length) effort = efforts[0];
  return { modelDisplay: display || null, reasoningEffort: effort || null, modelSwitched: switched };
}

// Qoder 移除团队协作会话时只软删主会话（leader），成员会话行仍保留 deleted_at=null；
// 主会话被移除后同团队其余会话在程序中也不再显示，按团队维度连带视为已移除。
function collectRemovedSessions(db) {
  const removed = new Set();
  let rows;
  let deletedOnlyQuery = false;
  try {
    rows = db.prepare("select session_id, deleted_at, extra_json from chat_sessions").all();
  } catch {
    try {
      rows = db.prepare("select session_id, deleted_at from chat_sessions").all();
    } catch {
      rows = db.prepare("select session_id from chat_sessions where deleted_at is not null").all();
      deletedOnlyQuery = true;
    }
  }
  const teams = [];
  for (const row of rows || []) {
    if (!row || typeof row.session_id !== "string") continue;
    const isDeleted = deletedOnlyQuery || toEpochMs(row.deleted_at) > 0;
    if (isDeleted) removed.add(row.session_id);
    const team = typeof row.extra_json === "string" && row.extra_json ? parseTeamContext(row.extra_json) : null;
    if (team) teams.push({ sessionId: row.session_id, teamId: team.teamId, role: team.teamRole, deleted: isDeleted });
  }
  const removedTeams = new Set();
  for (const item of teams) {
    if (item.deleted && item.role === "leader") removedTeams.add(item.teamId);
  }
  if (removedTeams.size) {
    for (const item of teams) {
      if (!item.deleted && item.role !== "leader" && removedTeams.has(item.teamId)) removed.add(item.sessionId);
    }
  }
  return removed;
}

function isTeamLeaderRemoved(db, team) {
  if (!team || !team.teamId || team.teamRole === "leader") return false;
  try {
    const rows = db
      .prepare("select extra_json from chat_sessions where deleted_at is not null and extra_json like ?")
      .all(`%${team.teamId}%`);
    for (const row of rows) {
      const parsed = parseTeamContext(row && row.extra_json);
      if (parsed && parsed.teamId === team.teamId && parsed.teamRole === "leader") return true;
    }
  } catch {
    // 旧版数据库缺少 deleted_at 或 extra_json 列
  }
  return false;
}

export async function listProjectSessions(options = {}) {
  const rawLimit = Number(options.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.round(rawLimit))) : 20;
  const currentSessionId =
    typeof options.currentSessionId === "string" && options.currentSessionId ? options.currentSessionId : null;
  const targetProjectKey =
    typeof options.projectKey === "string" && options.projectKey.trim() ? options.projectKey.trim() : null;
  const now = Number.isFinite(options.now) ? options.now : Date.now();

  const fileById = new Map();
  for (const item of listSessionFiles()) {
    fileById.set(item.sessionId, { ...item, projectDir: path.basename(path.dirname(item.file)) });
  }

  const db = await openAppDb();
  try {
    const modelCatalog = db ? getModelCatalog(db) : new Map();
    const modelTexts = getQoderModelTexts();
    let appearance = "dark";
    const rows = [];
    const seen = new Set();
    let deletedIds = new Set();
    if (db) {
      // 已移除会话集合独立于主查询：即使会话行读取失败触发回退，也不能把已删会话重新列出。
      try {
        deletedIds = collectRemovedSessions(db);
      } catch {
        deletedIds = new Set();
      }
      for (const id of deletedIds) {
        snapshotCache.delete(id);
        sessionStatsCache.delete(id);
        const fileItem = fileById.get(id);
        if (fileItem) transcriptCache.delete(fileItem.file);
      }
      try {
        appearance = readAppearance(db) || "dark";
        let dbRows;
        try {
          dbRows = db
            .prepare(
              "select session_id, title, cwd, updated_at, model, extra_json from chat_sessions where deleted_at is null order by updated_at desc limit 500",
            )
            .all();
        } catch {
          dbRows = db
            .prepare(
              "select session_id, title, cwd, updated_at, model from chat_sessions where deleted_at is null order by updated_at desc limit 500",
            )
            .all();
        }
        for (const row of dbRows) {
          if (!row || typeof row.session_id !== "string" || seen.has(row.session_id) || deletedIds.has(row.session_id)) continue;
          const fileItem = fileById.get(row.session_id);
          if (!fileItem) continue;
          const cwd = typeof row.cwd === "string" ? row.cwd : null;
          const projectKey = sessionProjectKey(cwd, fileItem.projectDir);
          if (targetProjectKey && projectKey !== targetProjectKey) continue;
          seen.add(row.session_id);
          rows.push({
            session_id: row.session_id,
            title: typeof row.title === "string" ? row.title : null,
            cwd,
            model: typeof row.model === "string" ? row.model : null,
            ...teamFieldsFromExtra(row.extra_json),
            updatedAtMs: Number(row.updated_at) || 0,
            projectKey,
          });
          if (rows.length >= limit) break;
        }
        if (
          !targetProjectKey &&
          currentSessionId &&
          !seen.has(currentSessionId) &&
          !deletedIds.has(currentSessionId) &&
          fileById.has(currentSessionId)
        ) {
          let cur;
          try {
            cur = db
              .prepare("select session_id, title, cwd, updated_at, model, extra_json from chat_sessions where session_id = ? and deleted_at is null")
              .get(currentSessionId);
          } catch {
            cur = db
              .prepare("select session_id, title, cwd, updated_at, model from chat_sessions where session_id = ? and deleted_at is null")
              .get(currentSessionId);
          }
          if (cur && typeof cur.session_id === "string") {
            const cwd = typeof cur.cwd === "string" ? cur.cwd : null;
            rows.unshift({
              session_id: cur.session_id,
              title: typeof cur.title === "string" ? cur.title : null,
              cwd,
              model: typeof cur.model === "string" ? cur.model : null,
              ...teamFieldsFromExtra(cur.extra_json),
              updatedAtMs: Number(cur.updated_at) || 0,
              projectKey: sessionProjectKey(cwd, fileById.get(cur.session_id).projectDir),
            });
            seen.add(cur.session_id);
          }
        }
      } catch {
        rows.length = 0;
      }
    }
    if (!rows.length) {
      // 应用数据库不可用或没有匹配记录时，按本地转录文件修改时间列出项目会话。
      const fallback = [];
      for (const item of fileById.values()) {
        if (deletedIds.has(item.sessionId)) continue;
        const projectKey = sessionProjectKey(null, item.projectDir);
        if (targetProjectKey && projectKey !== targetProjectKey) continue;
        try {
          const st = fs.statSync(item.file);
          fallback.push({
            session_id: item.sessionId,
            title: null,
            cwd: null,
            model: null,
            ...teamFieldsFromExtra(null),
            updatedAtMs: st.mtimeMs,
            projectKey,
          });
        } catch {
          // file vanished
        }
      }
      fallback.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      for (const row of fallback.slice(0, limit)) rows.push(row);
    }

    const sessions = [];
    for (const row of rows) {
      const fileItem = fileById.get(row.session_id);
      if (!fileItem) continue;
      let fileStat;
      try {
        fileStat = fs.statSync(fileItem.file);
      } catch {
        continue;
      }
      const updatedMs = row.updatedAtMs > 0 ? row.updatedAtMs : fileStat.mtimeMs;
      const projectKey = row.projectKey || sessionProjectKey(row.cwd, fileItem.projectDir);
      const teamKey = `${row.teamId || ""}|${row.teamRole || ""}|${row.teamName || ""}|${row.teamMemberName || ""}|${row.teamMemberRole || ""}`;
      const fingerprint = `${updatedMs}|${row.title || ""}|${row.cwd || ""}|${row.model || ""}|${fileStat.size}|${fileStat.mtimeMs}|${teamKey}`;
      const cachedEntry = snapshotCache.get(row.session_id);
      let summary;
      let cached = false;
      if (cachedEntry && cachedEntry.fingerprint === fingerprint) {
        summary = { ...cachedEntry.summary };
        cached = true;
      } else {
        const parsed = parseTranscriptFile(fileItem.file) || emptyParse();
        const dbData = db ? readAppDbFrom(db, row.session_id) : emptyAppDb();
        const stats = buildSessionStats(row.session_id, parsed, { ...dbData, appearance });
        const modelInfo = resolveModelInfo({
          dbModel: row.model || dbData.modelKey,
          transcriptModel: parsed.model,
          history: parsed.modelHistory,
          transcriptEffort: parsed.reasoningEffort,
          prefEffort: dbData.reasoningEffort,
          catalog: modelCatalog,
          builtinNames: modelTexts.names,
        });
        summary = {
          sessionId: row.session_id,
          title: sessionTitleOf(stats.title || row.title, row.session_id),
          teamId: stats.teamId ?? null,
          teamRole: stats.teamRole ?? null,
          teamName: stats.teamName ?? null,
          teamMemberName: stats.teamMemberName ?? null,
          teamMemberRole: stats.teamMemberRole ?? null,
          project: projectNameFrom(row.cwd, fileItem.projectDir),
          projectPath: row.cwd || null,
          projectKey,
          updatedAt: new Date(updatedMs).toISOString(),
          turns: stats.turns,
          steps: stats.steps,
          tokPerSec: stats.tokPerSec,
          ttftMs: stats.ttftMs,
          ttftAvgMs: stats.ttftAvgMs,
          ttftSamples: stats.ttftSamples,
          totalTokens: stats.totalTokens,
          inputTokens: stats.inputTokens,
          outputTokens: stats.outputTokens,
          cachedTokens: stats.cachedTokens,
          rawOutputTokens: stats.rawOutputTokens,
          genMs: stats.genMs,
          stepSpeedMin: stats.stepSpeedMin,
          stepSpeedMax: stats.stepSpeedMax,
          compactionCount: stats.compactionCount,
          totalTokensEstimated: stats.totalTokensEstimated,
          cacheHit: stats.cacheHit,
          contextPercent: stats.contextPercent,
          contextTokens: stats.contextTokens,
          contextWindow: stats.contextWindow,
          model: stats.model,
          modelDisplay: modelInfo.modelDisplay,
          reasoningEffort: modelInfo.reasoningEffort,
          modelSwitched: modelInfo.modelSwitched,
        };
        snapshotCache.set(row.session_id, { fingerprint, summary });
        if (snapshotCache.size > SNAPSHOT_CACHE_MAX) {
          const oldest = snapshotCache.keys().next().value;
          if (oldest !== undefined) snapshotCache.delete(oldest);
        }
      }
      const isCurrent = row.session_id === currentSessionId;
      const active = isCurrent || now - updatedMs <= SESSION_ACTIVE_WINDOW_MS;
      sessions.push({ ...summary, current: isCurrent, active, cached });
    }

    return {
      appearance,
      currentSessionId: sessions.some((session) => session.current) ? currentSessionId : null,
      generatedAt: new Date(now).toISOString(),
      activeWindowMinutes: SESSION_ACTIVE_WINDOW_MS / 60000,
      sessions,
    };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

export async function getProjectStats(projectKey) {
  const key = typeof projectKey === "string" ? projectKey.trim() : "";
  if (!key) return null;
  const data = await listProjectSessions({ limit: 200, projectKey: key });
  const sessions = data.sessions;
  let turns = 0;
  let steps = 0;
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let rawOutputTokens = 0;
  let genMs = 0;
  let compactionCount = 0;
  let maxSpeed = null;
  let minSpeed = null;
  let ttftSamples = 0;
  let ttftWeightedSum = 0;
  for (const session of sessions) {
    turns += Number(session.turns) || 0;
    steps += Number(session.steps) || 0;
    totalTokens += Number(session.totalTokens) || 0;
    inputTokens += Number(session.inputTokens) || 0;
    outputTokens += Number(session.outputTokens) || 0;
    cachedTokens += Number(session.cachedTokens) || 0;
    rawOutputTokens += Number(session.rawOutputTokens) || 0;
    genMs += Number(session.genMs) || 0;
    compactionCount += Number(session.compactionCount) || 0;
    const samples = Number(session.ttftSamples);
    if (Number.isFinite(samples) && samples > 0 && typeof session.ttftAvgMs === "number" && Number.isFinite(session.ttftAvgMs)) {
      ttftSamples += samples;
      ttftWeightedSum += session.ttftAvgMs * samples;
    }
    if (typeof session.stepSpeedMax === "number" && Number.isFinite(session.stepSpeedMax)) {
      if (maxSpeed === null || session.stepSpeedMax > maxSpeed) maxSpeed = session.stepSpeedMax;
    }
    if (typeof session.stepSpeedMin === "number" && Number.isFinite(session.stepSpeedMin) && session.stepSpeedMin > 0) {
      if (minSpeed === null || session.stepSpeedMin < minSpeed) minSpeed = session.stepSpeedMin;
    }
  }
  const cacheHit = inputTokens > 0 ? round(clamp(cachedTokens / inputTokens, 0, 1), 4) : 0;
  const tokPerSecAvg = genMs > 0 && rawOutputTokens > 0 ? round(rawOutputTokens / (genMs / 1000), 1) : 0;
  const ttftAvgMs = ttftSamples > 0 ? Math.round(ttftWeightedSum / ttftSamples) : null;
  return {
    projectKey: key,
    project: sessions[0]?.project || null,
    projectPath: sessions[0]?.projectPath || null,
    generatedAt: new Date().toISOString(),
    sessionCount: sessions.length,
    turns,
    steps,
    totalTokens,
    inputTokens,
    outputTokens,
    cachedTokens,
    cacheHit,
    compactionCount,
    tokPerSecAvg,
    tokPerSecMax: maxSpeed === null ? null : round(maxSpeed, 1),
    tokPerSecMin: minSpeed === null ? null : round(minSpeed, 1),
    ttftAvgMs,
    ttftSamples,
    totalTokensEstimated: sessions.some((session) => session.totalTokensEstimated),
  };
}
