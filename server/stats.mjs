// Local, read-only token metrics for a Qoder CN session.
//
// Sources (never written to):
//   ~/.qoder-cn/projects/<slug>/<sessionId>.jsonl  turns, steps, timing, local token estimates
//   %APPDATA%/com.qodercn.app.stable/main.sqlite    real per-turn token totals, context usage, titles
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
  return path.join(os.homedir(), ".config", APP_ID);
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
    ctxTokens: 0,
    contextWindow: 0,
    model: null,
    realCacheRead: 0,
    realInputTotal: 0,
    turnsList: [],
  };
}

export function parseTranscriptText(text) {
  const s = emptyParse();
  let lastTs = 0;
  let lastAssistantUuid = null;
  let chain = null;
  let prevInput = 0;
  let curTurn = null;

  const flush = () => {
    const c = chain;
    chain = null;
    if (!c || (c.outEst <= 0 && !c.real)) return;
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
    if (c.durationMs > 0) s.genMs += c.durationMs;
    if (curTurn) {
      curTurn.estTotal += inp + out;
      curTurn.steps += 1;
    }
  };

  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      continue;
    }
    if (entry.type === "runtime-config") {
      if (Number.isFinite(entry.contextWindow) && entry.contextWindow > 0) s.contextWindow = entry.contextWindow;
      if (typeof entry.model === "string" && entry.model && entry.model !== "auto") s.model = entry.model;
      continue;
    }
    if (entry.type !== "user" && entry.type !== "assistant") continue;
    const message = entry.message;
    if (!message || typeof message !== "object") continue;
    const ts = Date.parse(entry.timestamp);

    if (entry.type === "user") {
      if (isHumanPrompt(entry)) {
        flush();
        s.turns += 1;
        curTurn = {
          turnId: typeof entry.requestSetId === "string" && entry.requestSetId ? entry.requestSetId : entry.uuid || null,
          estTotal: 0,
          steps: 0,
        };
        s.turnsList.push(curTurn);
      }
      s.ctxTokens += estimateTokens(contentToText(message.content, true));
      if (Number.isFinite(ts)) lastTs = ts;
      lastAssistantUuid = entry.uuid ?? null;
      continue;
    }

    const continues = chain && entry.parentUuid && entry.parentUuid === lastAssistantUuid;
    if (!continues) {
      flush();
      const inputEst = s.ctxTokens;
      chain = {
        inputEst,
        newEst: Math.max(0, inputEst - prevInput),
        outEst: 0,
        durationMs: Number.isFinite(ts) && lastTs ? Math.max(0, ts - lastTs) : 0,
        real: false,
        realIn: 0,
        realOut: 0,
        realCacheRead: 0,
      };
      prevInput = inputEst;
      const usage = message.usage;
      if (usage && typeof usage === "object") {
        const cacheRead = Number(usage.cache_read_input_tokens) || 0;
        const cacheCreate = Number(usage.cache_creation_input_tokens) || 0;
        const inputTokens = Number(usage.input_tokens) || 0;
        const outputTokens = Number(usage.output_tokens) || 0;
        if (cacheRead + cacheCreate + inputTokens + outputTokens > 0) {
          chain.real = true;
          chain.realIn = inputTokens + cacheRead + cacheCreate;
          chain.realOut = outputTokens;
          chain.realCacheRead = cacheRead;
        }
      }
    }
    const tokens = estimateTokens(contentToText(message.content, false));
    chain.outEst += tokens;
    s.ctxTokens += tokens;
    if (Number.isFinite(ts)) lastTs = ts;
    lastAssistantUuid = entry.uuid ?? null;
    if (message.stop_reason) flush();
  }
  flush();
  return s;
}

const transcriptCache = new Map();

function parseTranscriptFile(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = transcriptCache.get(file);
  if (cached && cached.key === key) return cached.parsed;
  let parsed;
  try {
    parsed = parseTranscriptText(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  transcriptCache.set(file, { key, parsed });
  if (transcriptCache.size > 24) transcriptCache.delete(transcriptCache.keys().next().value);
  return parsed;
}

function listSessionFiles() {
  const root = path.join(qoderHome(), "projects");
  const out = [];
  let projects;
  try {
    projects = fs.readdirSync(root, { withFileTypes: true });
  } catch {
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
      out.push({ sessionId: file.name.slice(0, -".jsonl".length), file: path.join(dir, file.name) });
    }
  }
  return out;
}

export function findSessionFile(sessionId) {
  const files = listSessionFiles();
  if (sessionId) {
    const hit = files.find((item) => item.sessionId === sessionId);
    return hit ? { sessionId: hit.sessionId, file: hit.file } : null;
  }
  let best = null;
  for (const item of files) {
    try {
      const mtimeMs = fs.statSync(item.file).mtimeMs;
      if (!best || mtimeMs > best.mtimeMs) best = { ...item, mtimeMs };
    } catch {
      // file vanished between readdir and stat
    }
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

async function readAppDb(sessionId) {
  const out = { available: false, title: null, modelKey: null, contextPct: null, contextWindow: 0, completedTurns: [], appearance: null };
  const DatabaseSync = await loadSqlite();
  if (!DatabaseSync) return out;
  const dbPath = path.join(appDataDir(), "main.sqlite");
  if (!fs.existsSync(dbPath)) return out;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return out;
  }
  try {
    const appearanceRow = db
      .prepare("select value_json from app_settings where setting_key = 'applicationIcon.resolvedAppearance'")
      .get();
    if (appearanceRow && typeof appearanceRow.value_json === "string") {
      try {
        const value = JSON.parse(appearanceRow.value_json);
        if (value === "light" || value === "dark") out.appearance = value;
      } catch {
        // ignore malformed appearance value
      }
    }
    const session = db.prepare("select title, model from chat_sessions where session_id = ?").get(sessionId);
    if (session) {
      out.available = true;
      out.title = typeof session.title === "string" && session.title.trim() ? session.title.trim() : null;
      out.modelKey = typeof session.model === "string" ? session.model : null;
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
    if (out.modelKey) {
      const pref = db.prepare("select context_window from chat_model_preferences where model_key = ?").get(out.modelKey);
      if (pref && Number.isFinite(pref.context_window) && pref.context_window > 0) out.contextWindow = pref.context_window;
    }
  } catch {
    // tables missing on older builds: transcript estimates still work
  } finally {
    try {
      db.close();
    } catch {
      // ignore
    }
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

export async function getSessionStats(requestedSessionId) {
  const found = findSessionFile(requestedSessionId || null);
  const sessionId = found?.sessionId || requestedSessionId || null;
  const parsed = found ? parseTranscriptFile(found.file) : null;
  const transcript = parsed || emptyParse();
  const db = sessionId
    ? await readAppDb(sessionId)
    : { available: false, title: null, modelKey: null, contextPct: null, contextWindow: 0, completedTurns: [], appearance: null };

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

  return {
    sessionId,
    title: db.title || null,
    turns,
    steps,
    tokPerSec: round(tokPerSec, 1),
    totalTokens,
    totalTokensEstimated: liveEst > 0,
    cacheHit: round(cacheHit, 4),
    contextPercent: contextPercent == null ? null : round(contextPercent, 4),
    contextTokens: contextPercent == null || !contextWindow ? null : Math.round(contextPercent * contextWindow),
    contextWindow: contextWindow || null,
    model: transcript.model || db.modelKey || null,
    appearance: db.appearance || "dark",
    updatedAt: new Date().toISOString(),
  };
}
