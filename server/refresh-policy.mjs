// Unified refresh policy (executable specification) for the MCP App page and the
// three overlay backends (PowerShell 7 / macOS JXA / Linux GTK3). The same rules
// are mirrored in overlay/overlay.ps1, overlay/overlay.macos.js and
// overlay/overlay.linux.py; keep them in sync and cover changes with smoke tests.
//
// Rules:
//   - Plugin page totals/project summaries (inline card + sidebar list): poll every 60 s.
//     Hidden pages (visibilityState !== "visible") never poll.
//   - Bottom session status bar: live poll every 3 s (QODER_TOKEN_STATUS_REFRESH_MS).
//     Only polls while Qoder is the active/visible app (Windows: visible main window
//     with a matched session title); background/hidden never sends HTTP requests.
//   - No data change for 30 s (QODER_TOKEN_STATUS_IDLE_MS) -> stop the 3 s live refresh
//     and keep showing the last snapshot. A low-frequency liveness probe
//     (QODER_TOKEN_STATUS_IDLE_PROBE_MS, default 15 s) checks for new activity; if the
//     snapshot changes, live refresh resumes at 3 s.
//   - Switching to another task/session triggers exactly one immediate fetch and shows
//     that task's latest snapshot; if that session is already idle it stays idle
//     (no 3 s burst). Unchanged snapshots do not re-render the overlay DOM.

export const PAGE_REFRESH_MS = 60000;

export const REFRESH_DEFAULTS = Object.freeze({
  overlayMs: 3000,
  idleStopMs: 30000,
  idleProbeMs: 15000,
});

export const REFRESH_LIMITS = Object.freeze({
  overlayMs: Object.freeze({ min: 1000, max: 60000 }),
  idleStopMs: Object.freeze({ min: 5000, max: 600000 }),
  idleProbeMs: Object.freeze({ min: 5000, max: 300000 }),
});

const SIGNATURE_FIELDS = [
  "sessionId",
  "title",
  "turns",
  "steps",
  "tokPerSec",
  "ttftMs",
  "ttftAvgMs",
  "ttftSamples",
  "totalTokens",
  "inputTokens",
  "outputTokens",
  "cachedTokens",
  "cacheHit",
  "compactionCount",
  "contextPercent",
  "contextTokens",
  "contextWindow",
  "model",
  "reasoningEffort",
  "updatedAt",
];

function clampInt(raw, fallback, min, max) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function resolveRefreshConfig(env = process.env) {
  return {
    pageMs: PAGE_REFRESH_MS,
    overlayMs: clampInt(
      env.QODER_TOKEN_STATUS_REFRESH_MS,
      REFRESH_DEFAULTS.overlayMs,
      REFRESH_LIMITS.overlayMs.min,
      REFRESH_LIMITS.overlayMs.max,
    ),
    idleStopMs: clampInt(
      env.QODER_TOKEN_STATUS_IDLE_MS,
      REFRESH_DEFAULTS.idleStopMs,
      REFRESH_LIMITS.idleStopMs.min,
      REFRESH_LIMITS.idleStopMs.max,
    ),
    idleProbeMs: clampInt(
      env.QODER_TOKEN_STATUS_IDLE_PROBE_MS,
      REFRESH_DEFAULTS.idleProbeMs,
      REFRESH_LIMITS.idleProbeMs.min,
      REFRESH_LIMITS.idleProbeMs.max,
    ),
  };
}

export function statsSignature(stats) {
  const source = stats && typeof stats === "object" ? stats : {};
  return SIGNATURE_FIELDS.map((key) => (source[key] == null ? "" : String(source[key]))).join("|");
}

// Pure state machine mirrored by the three overlay backends.
// previous: { lastSessionId, lastSig, lastChangeAtMs, idle }
// observation: stats payload extended with { nowMs, activityAtMs }
// Returns { changed, enteredIdle, resumed, state, nextDelayMs }.
export function evaluateRefreshState(previous, observation, config) {
  const prev = {
    lastSessionId: null,
    lastSig: null,
    lastChangeAtMs: null,
    idle: false,
    ...(previous || {}),
  };
  const now = Number(observation.nowMs);
  const activityMs = Number(observation.activityAtMs) || 0;
  const sessionId = String(observation.sessionId || "");
  const sig = statsSignature(observation.stats ?? observation);
  const sessionChanged = sessionId !== prev.lastSessionId;

  let lastSessionId = prev.lastSessionId;
  let lastSig = prev.lastSig;
  let lastChangeAtMs = prev.lastChangeAtMs == null ? now : prev.lastChangeAtMs;
  let idle = Boolean(prev.idle);
  let changed = false;
  let enteredIdle = false;
  let resumed = false;

  if (sessionChanged) {
    changed = true;
    lastSessionId = sessionId;
    lastSig = sig;
    lastChangeAtMs = activityMs > 0 ? Math.min(now, activityMs) : now;
    idle = now - lastChangeAtMs >= config.idleStopMs;
    if (idle) enteredIdle = true;
  } else if (sig !== prev.lastSig) {
    changed = true;
    lastSig = sig;
    lastChangeAtMs = now;
    resumed = idle;
    idle = false;
  } else if (!idle && now - lastChangeAtMs >= config.idleStopMs) {
    idle = true;
    enteredIdle = true;
  }

  return {
    changed,
    enteredIdle,
    resumed,
    state: { lastSessionId, lastSig, lastChangeAtMs, idle },
    nextDelayMs: idle ? config.idleProbeMs : config.overlayMs,
  };
}
