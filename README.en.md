<div align="center">

<img src="docs/icon.png" alt="qoder-token-status icon" width="96" />

# Token Status Bar · qoder-token-status

**A live token status bar for the current Qoder CN session, docked at the bottom center of the main window: turns/steps, tok/s, time to first token (TTFT), total tokens, cache hit rate and context usage.**

[简体中文](README.md) · English

[![Install on Qoder Marketplace](https://img.shields.io/badge/Qoder%20Marketplace-Install%20Plugin-2ea44f?style=for-the-badge)](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.7.1-blue.svg)](dist/qoder-token-status-0.7.1.zip)
[![Platform](https://img.shields.io/badge/Qoder%20CN-Desktop%20%C2%B7%20Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-lightgrey.svg)](#compatibility-and-limitations)
[![Local only](https://img.shields.io/badge/network-localhost%20only-success.svg)](#privacy-and-network)

<img src="docs/preview-light.png" alt="Light theme preview" width="640" />
<img src="docs/preview-dark.png" alt="Dark theme preview" width="640" />

</div>

---

## Overview

**Qoder Token Status Bar** is a Qoder CN desktop plugin (MCP App) that condenses the token usage of the current session into a slim status line:

```text
◔ 2 turns 265 steps · 56 tok/s · TTFT 2.6s    ▤ 46.3M tok · cache hit 99%    ◑ 25%
```

- **Official plugin marketplace**: [Install Token Status Bar on the Qoder Marketplace](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684) (click to open the listing and install/update).
- **Main-window bottom overlay (Windows / macOS / Linux)**: does not modify Qoder installation files. A separate transparent, click-through child window docks at the bottom center of the Qoder main window, aligned with the native footer row. Windows uses PowerShell 7 / WPF only (verified on real hardware); **macOS 12+ (JXA/Cocoa) and Linux (Python 3.10+ / GTK 3.24+, X11) are theoretical ports, explicitly not verified on real hardware** — see [Compatibility and limitations](#compatibility-and-limitations). All three runtime dependencies target latest stable versions only, with a reserved future-version auto-adaptation interface.
- **In-chat card / sidebar views**: the same data can be opened via `/token-status`, the sidebar "More" entry, or the session right-hand app menu; the sidebar view lists local project sessions and refreshes once per minute, reusing the last active snapshot for idle sessions.
- **Local, read-only, no cloud**: no internet access, no upload, no cloud dependency. The only network communication is a `127.0.0.1` loopback endpoint.

## Features

- **Bottom status bar in the main window (Windows verified; macOS / Linux theoretical ports, not verified on real hardware)**
  - **Windows (PowerShell 7 / WPF only; Windows PowerShell 5.1 is no longer supported)**:
    - Transparent, mouse click-through and non-activating; it never blocks clicks. As an owned window of Qoder's main window it follows move/resize, hides with minimize, and disappears automatically when Qoder exits or the plugin is disabled.
    - Shown only while viewing an actual conversation: hidden on the initial home screen (no conversation) and on non-session pages such as settings; appears when entering a project session or starting a task from the home screen.
    - Live data refreshes every 3 seconds; no panel needs to be opened. After 30 seconds without a data change the 3-second live refresh stops and keeps the last snapshot, with only a 15-second liveness probe; switching task/session or returning to the foreground fetches that task's data once immediately. Sessions that are not running reuse their last data instead of recomputing.
    - Declares Per-Monitor V2 DPI awareness, renders natively at the system scale, periodically captures the bottom strip of the main window to auto-calibrate vertical position and overall scale; horizontally the bar is centered in the gap between the left "Local/workspace" cluster and the right context indicator of the footer row (adapts to sidebar state, window width and zh/en text widths), and it is hidden on non-session pages whose footer row is occupied by a centered line of text (e.g. another plugin's footer note); instant hover tooltips appear above each segment.
    - If PowerShell 7 (`pwsh` stable) is not installed, the overlay is skipped with a log entry (informational only; `/token-status` and sidebar views keep working); preview builds (`-preview` / `-rc`) are never selected.
  - **macOS 12+ (theoretical port, not verified on real hardware)**:
    - Uses the built-in `osascript -l JavaScript` (JXA + Cocoa ObjC bridge, bundled with stable macOS 12+, no third-party installation), creating a transparent, click-through, non-activating `NSPanel` (floating level, joins all Spaces / full-screen spaces) docked at the bottom center of Qoder's main window.
    - Reads the main window bounds/visibility via `CGWindowListCopyWindowInfo` and checks whether Qoder is frontmost via `NSWorkspace`; **basic display requires no Accessibility or Screen Recording permission** (pixel footer calibration needs Screen Recording permission; without it the bar falls back to a fixed baseline and window-centered placement). While Qoder is frontmost and its main window is visible, it refreshes the loopback `/stats` endpoint live every 3 seconds (after 30 seconds without a data change it stops the live refresh, keeps the last snapshot and switches to a 15-second liveness probe); it hides immediately, stops requesting data and cancels the refresh timer when another app takes focus or the window is minimized. A task/session title change immediately fetches that task's snapshot once.
    - Attempts to read the main window title for session matching (subject to whether the system exposes window titles); when unavailable or unmatched it falls back to the most recently active session instead of gating visibility on the title.
    - **Adaptive UI**: estimates a scale factor from the system UI font relative to the 13 pt baseline (overridable via `QODER_TOKEN_STATUS_FONT_SCALE`, clamped to 0.78–1.5), scaling font, bar height, icons, ring, spacing and tooltips proportionally; auto-sizes the bar to measured text width, shrinks proportionally when the window is too narrow (down to 0.78) and restores when it widens; crisp native Retina points; with Screen Recording permission, `CGWindowListCreateImage` (Qoder window only) feeds the same footer-row algorithm as Windows for the vertical baseline, and the bar is centered in the gap between the left and right footer clusters (adapts to sidebar state, window width and zh/en text widths), hidden on non-session pages; without permission or capture it falls back to the fixed baseline of 32.5 pt above the window bottom and window-centered placement (`QODER_TOKEN_STATUS_BOTTOM_OFFSET` 16–64 fixes the vertical baseline); tooltips, dark/light palettes and zh/en strings follow `/stats` data.
  - **Linux (theoretical port, not verified on real hardware)**:
    - **X11 sessions only.** Uses the system-provided `python3` (>= 3.10) + PyGObject (GTK >= 3.24) + PangoCairo + `libX11`/`libXext` (ctypes); **no pip/npm installs, no network**. On Wayland sessions the overlay is skipped automatically (Wayland does not allow global window positioning or input pass-through), while the inline card and sidebar views keep working.
    - Creates a transparent, borderless, non-focus-stealing notification window and sets an empty input region via the X11 Shape extension for click-through; locates the Qoder main window through `_NET_CLIENT_LIST`, `WM_CLASS`, `_NET_WM_NAME` and `_NET_ACTIVE_WINDOW`, docking at the bottom center when it is the active visible window.
    - **Adaptive UI**: reads the desktop GTK font family/size relative to the 10 pt baseline (overridable via `QODER_TOKEN_STATUS_FONT_SCALE`), scaling font, bar height, icons, ring, spacing and tooltips proportionally; auto-sizes the bar to measured text width, shrinks proportionally when the window is too narrow (down to 0.78) and restores when it widens; **automatic footer calibration** (disable with `QODER_TOKEN_STATUS_LINUX_CALIBRATION=0`): while Qoder is frontmost/visible and no tooltip is shown, captures the bottom strip of the main window with X11 `XGetImage` (excluding the overlay itself, no extra permissions), applies the same content-band algorithm as Windows to detect the footer row position and glyph-band height, and updates the baseline offset and overall scale after two consistent measurements (~5 s recheck, immediate recheck on geometry change, falls back to the default 32.5 on failure); horizontally the bar is centered in the gap between the left and right footer clusters, and pages whose footer row is occupied by a centered line of text are hidden; setting `QODER_TOKEN_STATUS_BOTTOM_OFFSET` (16–64) fixes the baseline and disables auto-calibration; tooltips, dark/light palettes and zh/en strings follow `/stats` data.
    - Likewise refreshes the loopback `/stats` endpoint live every 3 seconds only while Qoder's window is active/visible (after 30 seconds without a data change it stops the live refresh, keeps the last snapshot and switches to a 15-second liveness probe), hiding, pausing requests and cancelling the refresh timer otherwise; a window title change immediately fetches that task's snapshot once.
  - **Refresh frequency and performance controls (all platforms; `server/refresh-policy.mjs` is the executable specification)**:
    - **Live status bar**: the session bottom bar refreshes live data every **3 seconds** (`QODER_TOKEN_STATUS_REFRESH_MS`, default `3000`, clamped to 1000–60000 ms); window/frontmost tracking runs every 0.5 seconds and repositions only when geometry changes; hover detection reads the pointer roughly every 80–100 ms only while the overlay is visible; unchanged snapshots do not re-render the UI.
    - **Stop refresh when the task is silent**: the server reports `activityAtMs` in `/stats` (max of transcript file mtime and the session database `updated_at`). The overlay tracks a snapshot signature: after **30 seconds** with no change (`QODER_TOKEN_STATUS_IDLE_MS`, default `30000`, clamped to 5000–600000 ms) it stops the 3-second live refresh and keeps showing the last snapshot; thereafter only a **15-second** liveness probe runs (`QODER_TOKEN_STATUS_IDLE_PROBE_MS`, default `15000`, clamped to 5000–300000 ms), and live 3-second refresh resumes as soon as new data is detected.
    - **One snapshot for the corresponding task group**: switching to another task/session (window title or `sessionId` changes) or returning to Qoder's foreground immediately fetches that session's snapshot once; if that session is already silent, only that single snapshot is applied and it stays idle (no 3-second burst). On Windows, no HTTP request is sent while there is no title (initial home screen), and non-session page titles are probed only every 15 seconds.
    - **No meaningless refresh**: the overlay requests data only while Qoder is the frontmost app and its main window is visible; it pauses requests and hides when another app takes focus, the window is minimized or hidden (macOS / Linux cancel the refresh timer; Windows skips HTTP and refreshes once immediately on returning to the foreground).
    - **Plugin page totals**: inline card and sidebar project session list refresh every **60 seconds**; hidden pages (`visibilityState !== "visible"`) skip polling; an unchanged list snapshot only updates the timestamp without rebuilding the DOM or re-requesting expanded project totals (project totals refresh only on expand or when the list changes); timers and listeners are cleaned up on teardown.
    - **Server cache and failure exit**: per-session and list snapshots are cached by a fingerprint of transcript size/mtime, session update time, context snapshot and appearance; idle sessions reuse their last active data without re-parsing transcripts or querying the database. Non-forced overlay refreshes are throttled to a 0.8-second minimum interval; the overlay exits automatically after 3 consecutive failed reads (~9 s while active) or after the Qoder window has been gone for 15 seconds.
- **Adaptive UI — not tied to one layout**
  - Windows: declares Per-Monitor V2 DPI awareness so text renders natively and sharply; periodically captures the bottom strip of the main window (excluding the overlay itself), detects the native footer row's vertical position and content height, and calibrates both the vertical position and overall scale (font, icons, spacing, ring scale proportionally), falling back to last/default values when detection fails; horizontally the bar is centered in the gap between the native left and right footer clusters, adapting to sidebar state, window width and zh/en text widths, and is hidden on non-session pages whose footer row is occupied by a centered line of text.
  - macOS / Linux (theoretical ports): render natively with system fonts and point/pixel coordinates; scale comes from the system/desktop font or `QODER_TOKEN_STATUS_FONT_SCALE`; auto-width from measured text, proportional shrink when the window is too narrow and restore when widened, with icons/ring/spacing/tooltips scaling together; Linux (X11 `XGetImage`) and macOS (`CGWindowListCreateImage`, needs Screen Recording permission) run the same footer-row calibration as Windows: the vertical baseline is applied only after two consistent measurements, and the bar is centered in the gap between the left and right footer clusters; the vertical baseline can be fixed via environment variable, and macOS falls back to a fixed baseline and window-centered placement without permission.
- **Instant hover tooltips**
  - Hovering a segment immediately shows a tooltip directly above it in the current UI language, never covering the bar itself; it hides as soon as the pointer leaves. Implemented on all three overlays (macOS / Linux are theoretical ports).
- **Time to first token (TTFT)**
  - The first segment appends `TTFT X` (Chinese `首字 X`), the locally estimated time from the latest user prompt to the first model output (`<1 s` shows integer ms, `>=1 s` shows one decimal in seconds, no record shows `—`).
  - The first-segment tooltip on all three overlays uses a compact single-line wording: `Session turns/steps/speed & TTFT (local estimate); latest X · avg Y (N turns)` with samples, or `Session turns/steps/speed & TTFT (local estimate); no TTFT samples yet` without (Chinese equivalents `本会话的轮/步/输出速度与首字延迟（本地估算）；最近 X · 平均 Y（N 轮）` / `…；暂无首字记录`); the inline page card title keeps the detailed explanation (native browser `title` wraps automatically). Shown consistently on all three overlays, the inline page card and the sidebar session list.
- **Local project session overview (sidebar view)**
  - Lists local opened project sessions by project: project, session title, last active time (system local timezone with date), turns/steps, tok/s, time to first token (TTFT), total tokens, cache hit rate and context usage; the current session is highlighted in the list and the project list is centered.
  - **Team collaboration session grouping**: within the same project, the leader session and member sessions sharing `discussionTeamContext.discussionTeamId` are clustered into one collaboration group at the team's first occurrence; the leader comes first while other members and ordinary sessions keep their original relative order. A left vertical accent band (`var(--accent)`) spans the whole group including expanded details, and the leader card shows "Multi-model collaboration session" plus the team name and session count (e.g. `Programming & Development · 3 sessions`; Chinese `多模型协作会话` / `编程开发 · 3 个会话`). Single-session teams and legacy sessions without team metadata render as normal standalone cards; only display-safe fields are read (internal instructions and member IDs are never exposed) and team metadata changes invalidate list/session caches.
  - To the right of the context usage percentage in each session row, the current working model name and thinking effort are shown (as displayed by Qoder); if the model was switched during the task, the latest model is shown with a "Model switched during this task" note; project summary cards do not show model info.
  - Clicking any project header expands that project's own summary cards: total tokens (with total cache and hit rate), input tokens (with input cache), output tokens, total requests/steps, context compactions, and average / max / min tok/s; each project aggregates only its own local sessions.
  - Clicking any session card expands the same summary cards for that session alone, inline beneath it.
  - Full Chinese/English UI: when Qoder's interface language is English, the page, overlay status bar and tooltips switch to English automatically, with wrapping text that never truncates or overlaps.
  - **English copy and narrow-screen layout**: refined English header copy, disclaimer, aria label and detail card texts (`Total cache X · Hit rate Y%`, `Input cache X · Hit rate Y%`, `Session summary`, `Times the session context was compacted`, etc.). At `≤520px` the session header wraps (title and badge on the first row, title clamped to two lines, `Last active …` on its own row); the collaboration title wraps safely and its meta moves to a full-width second line without truncation on narrow screens. At `≤380px` ultra-narrow session bars let metric text wrap at spaces to avoid horizontal overflow; header text is capped at 520px so the English disclaimer wraps naturally to two lines at 960px while Chinese stays on one line.
  - The page refreshes once per minute instead of every few seconds; idle sessions are not re-parsed or re-queried and show their last active snapshot.
  - The overlay (3 s live / 15 s idle probe) and inline card (1 min) single-session snapshots share the same idea: a fingerprint of transcript size/mtime, session update time, context snapshot and appearance lets idle sessions return their last active data without recomputation.
- **Follows the session you are viewing**
  - Windows: reads the session title from the main window header via Windows UI Automation, resolves it against the app database, and updates within 3 seconds of switching sessions (while idle it does a lightweight title check about once per second and fetches once immediately). When no match is found (initial home screen, non-session pages such as settings, unnamed new session), the overlay stays hidden while the stats endpoint falls back to the most recently active session.
  - macOS (theoretical port): attempts to read the main window title via `CGWindowListCopyWindowInfo` (no extra permission required; the title parameter is omitted if the system does not expose it), matches it against local sessions and otherwise falls back to the most recently active session; the overlay shows while Qoder is frontmost with a visible main window.
  - Linux (theoretical port): reads the window title via X11 `_NET_WM_NAME` for matching, falling back to the most recently active session; the overlay shows while the Qoder main window is the active window.
- **Multiple entry points**
  - Main-window overlay (Windows / macOS / Linux; automatic in session views)
  - `/token-status` in chat, or ask the agent to "open the token status bar" for an inline card
  - Sidebar "More" entry (`Token 状态栏`): independent view listing local project sessions and the current session
  - Session right-hand app menu (`会话 Token`): opens beside the conversation
- **Dark / light themes**: follows the Qoder app appearance.
- **Zero third-party dependencies**: the MCP server, page and overlays are implemented with system-provided runtimes only — Node.js built-ins (including `node:sqlite`), Windows PowerShell 7 (WPF; PowerShell 7 only, Windows PowerShell 5.1 dropped), macOS 12+ built-in `osascript` (JXA/Cocoa), and Linux system Python 3.10+ + PyGObject (GTK 3.24+) / PangoCairo / X11. No `npm install`, no `pip install`, no external scripts, fonts or CDN resources.
- **Latest-stable dependencies + future-version auto-adaptation**: the three overlays only use latest stable runtimes (PowerShell 7 stable, macOS 12+ built-in JXA, Python 3.10+ / GTK 3.24+) and reject previews and old versions (such as Windows PowerShell 5.1). `server/adapters.mjs` probes runtime versions at startup; stable versions newer than the baseline are accepted as forward compatible automatically. If a future runtime needs different flags or APIs (e.g. GTK 4, native Wayland, a new PowerShell major), call `registerOverlayAdapter()` with a higher-priority adapter — no launcher or call-site changes are required.

## Fields and data definitions

| Field | Meaning | Source / definition |
| --- | --- | --- |
| `2 turns` | Number of real user prompts (excluding tool results and injected system messages) | Local transcript parsing |
| `265 steps` | Number of model requests (response chains) | Local transcript parsing |
| `56 tok/s` | Output speed: estimated output tokens ÷ summed response time | Local estimate |
| `TTFT 2.6s` | Time to first token (TTFT): locally estimated time from the latest user prompt to the first model output; a new turn without a first output keeps the latest recorded value, no record shows `—`; hovering the first segment shows latest and average (sampled turns) | Local estimate: transcript timestamp of that turn's prompt to the first assistant entry (thinking / text / tool_use all count; tool_result user messages ignored) |
| `46.3M tok` | Cumulative token usage | **Completed turns** use the app database's real `turn_total_tokens`; the **in-progress turn** is estimated locally and scaled by the real context ratio |
| `cache hit 99%` | Cache hit rate | Local estimate (previous context ÷ cumulative input); uses real `cache_read_input_tokens` when the transcript carries `usage` |
| `◑ 25%` | Context window usage | Prefers the app database live snapshot `chat_session_context_usage`, else local context estimate ÷ context window. ≥80% turns amber, ≥95% turns red |

> Local estimate definition: input = context accumulated before each request; output = estimated from content (ASCII ÷ 4, CJK ÷ 1.6), excluding system prompt and tool definitions.

## Installation

### Requirements

- **Qoder CN Desktop**:
  - Windows 10/11: verified on real hardware with 0.6.11. The overlay **supports PowerShell 7 only** (`pwsh`, stable, uses the WPF desktop runtime); Windows PowerShell 5.1 is no longer supported. Without PowerShell 7 the overlay is skipped with a log entry.
  - macOS 12+: **theoretical port, not verified on real macOS hardware**. MCP App page, skill and bottom overlay are all built in; the overlay uses the stable built-in `/usr/bin/osascript` (JXA + Cocoa) on macOS 12+, with no extra installation and no Accessibility permission; pixel footer calibration needs Screen Recording permission and falls back to a fixed baseline without it.
  - Linux (x64/ARM64, X11): **theoretical port, not verified on real Linux hardware**. MCP App page and skill work; the bottom overlay requires system-provided `python3` (>= 3.10), PyGObject (`python3-gi`, GTK >= 3.24), `python3-cairo` (PangoCairo) and `libX11`/`libXext` (usually preinstalled with the desktop environment; the plugin itself installs nothing and uses no network). Wayland sessions skip the overlay automatically; older Python / GTK versions are rejected by the launcher with a log entry.
- Node.js ≥ 22: the plugin uses Qoder's bundled runtime `${QODER_NODE_RUNTIME}` via `.mcp.json`; no extra npm dependencies are required (uses built-in Node.js capabilities such as `node:sqlite`; current development/verification runs on stable Node 26.x, and newer stable majors are treated as forward compatible).

### Option 1: Install from the Qoder Marketplace (recommended)

1. Open [Qoder Marketplace · Token Status Bar](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684).
2. Click Install / Update; alternatively search for "Token 状态栏" in Qoder CN Extensions / Plugin Marketplace.
3. Reload plugins in the Extensions view (or restart Qoder). The bottom status bar appears automatically.

### Option 2: Import the release ZIP

1. Download [`dist/qoder-token-status-0.7.1.zip`](dist/qoder-token-status-0.7.1.zip).
2. In Qoder CN, import it as a **local plugin ZIP** in Extensions / plugin management and enable it.
3. Reload plugins in the Extensions view (or restart Qoder). The bottom status bar appears automatically (macOS / Linux are theoretical ports; if it does not appear, check the overlay log or set `QODER_TOKEN_STATUS_NO_OVERLAY=1` to use only the inline card and sidebar views).

### Option 3: Build from source

The repository root is the plugin root (the ZIP root directly contains `.qoder-plugin/plugin.json`):

```bash
# macOS / Linux / Git Bash
zip -r qoder-token-status.zip .qoder-plugin .mcp.json package.json README.md LICENSE server app overlay assets skills commands scripts
```

```powershell
# Windows PowerShell
Compress-Archive -Path .qoder-plugin, .mcp.json, package.json, README.md, LICENSE, server, app, overlay, assets, skills, commands, scripts -DestinationPath qoder-token-status.zip
```

Import the resulting ZIP as in Option 2.

### Option 4: Manual installation

1. Copy the plugin files to `<QODER_CONFIG_DIR>/plugins/cache/local/qoder-token-status/0.7.1/`.
   For Qoder CN, `<QODER_CONFIG_DIR>` defaults to `~/.qoder-cn` (`%USERPROFILE%\.qoder-cn` on Windows, `~/.qoder-cn` on macOS / Linux).
2. Register it in `<QODER_CONFIG_DIR>/plugins/installed_plugins_v2.json` under `plugins` (keep existing entries):

```json
{
  "qoder-token-status@local": [
    {
      "scope": "user",
      "installPath": "C:\\Users\\<you>\\.qoder-cn\\plugins\\cache\\local\\qoder-token-status\\0.7.1",
      "version": "0.7.1",
      "installedAt": "2026-01-01T00:00:00.000Z",
      "appRowId": "local:plugin:qoder-token-status",
      "displayName": "Token 状态栏"
    }
  ]
}
```

   On macOS / Linux use the actual absolute `installPath`, e.g. `/Users/<you>/.qoder-cn/plugins/cache/local/qoder-token-status/0.7.1` or `/home/<you>/.qoder-cn/plugins/cache/local/qoder-token-status/0.7.1`.

3. Add `"qoder-token-status@local": true` under `enabledPlugins` in `<QODER_CONFIG_DIR>/settings.json`.
4. Reload plugins in the Extensions view or restart Qoder.

## Usage

- **Bottom center of the main window**: appears automatically once the plugin is loaded (hidden on the initial home screen without a conversation). Hover any segment for its tooltip. Windows is verified on real hardware; macOS / Linux are theoretical ports without on-device verification.
- **In-chat card**: run `/token-status`, or ask the agent "open the token status bar" / "how many tokens did this session use"; the card refreshes every minute.
- **Sidebar "More"**: choose `Token 状态栏` to open the local project session list (with the current session highlighted, refreshed every minute; idle sessions show their last active snapshot).
- **Session right-hand app menu**: choose `会话 Token` to open it beside the conversation.
- **Temporarily disable the overlay**: set `QODER_TOKEN_STATUS_NO_OVERLAY=1` before the plugin server starts; or set `QODER_TOKEN_STATUS_PORT` to change the base loopback port (default `47821`).
- **Tune overlay refresh rate, scale and vertical baseline (all platforms)**: `QODER_TOKEN_STATUS_REFRESH_MS` sets the live overlay refresh interval in milliseconds (default `3000`, clamped to 1000–60000); `QODER_TOKEN_STATUS_IDLE_MS` sets how long a task may stay silent before live refresh stops (default `30000`, clamped to 5000–600000); `QODER_TOKEN_STATUS_IDLE_PROBE_MS` sets the liveness probe interval while idle (default `15000`, clamped to 5000–300000); `QODER_TOKEN_STATUS_FONT_SCALE` sets the overall overlay scale factor (auto by default, clamped to 0.78–1.5; effective on macOS / Linux); `QODER_TOKEN_STATUS_BOTTOM_OFFSET` sets the distance from the overlay center to the Qoder window bottom (default `32.5`, clamped to 16–64; effective on macOS / Linux; setting it fixes the vertical baseline and disables vertical auto-calibration while horizontal gap anchoring stays active); `QODER_TOKEN_STATUS_LINUX_CALIBRATION=0` disables Linux pixel footer calibration.
- **Choose a PowerShell 7 path (Windows)**: `QODER_TOKEN_STATUS_PWSH=<full path to pwsh.exe>` forces a specific PowerShell 7 binary (still validated as stable 7+); when unset, the highest installed stable PowerShell 7+ is discovered automatically. Windows PowerShell 5.1 is no longer supported.
- **Choose script runtimes (macOS / Linux)**: `QODER_TOKEN_STATUS_OSASCRIPT=<osascript path>` (default `/usr/bin/osascript`); `QODER_TOKEN_STATUS_PYTHON=<python3 path>` (default `python3`); `QODER_TOKEN_STATUS_FORCE_X11=1` forces the X11 overlay attempt on Wayland sessions (usually ineffective, not recommended).
- Overlay diagnostic log: `qoder-token-status-overlay.log` in the system temp directory (Windows `%TEMP%`, macOS `$TMPDIR`, Linux `$TMPDIR` or `/tmp`; auto-truncated, ≤256 KB).
- Uninstall: removing the plugin leaves nothing behind; optionally delete `qoder-token-status-overlay.log` from the temp directory (macOS / Linux may also leave single-instance lock files `qoder-token-status-overlay-macos.lock` / `qoder-token-status-overlay-linux.lock` after abnormal exits; normal exits clean them up).

## How it works

```text
Qoder CN Desktop
├─ Session runtime ── writes ~/.qoder-cn/projects/**/*.jsonl & main.sqlite (read-only sources)
├─ Plugin MCP server (server/index.mjs, stdio JSON-RPC)
│   ├─ MCP Apps: open_token_status / open_token_status_global / open_token_status_thread / token_status_snapshot / token_status_sessions
│   ├─ Local metrics: server/stats.mjs (transcript parsing + app database + idle snapshot cache)
│   ├─ Runtime adapters: server/adapters.mjs (latest-stable probes + future-version adaptation interface + Node baseline)
│   ├─ Overlay launcher: server/overlay.mjs (spawns the selected adapter, lifecycle and log)
│   └─ Loopback HTTP: 127.0.0.1:47821 /stats?title=… (local only, no CORS headers)
├─ MCP App page (app/status.html + status.js) ── inline card / sidebar project session list, polls once per minute
└─ Main-window overlay (selected by adapter; transparent, click-through, non-activating, tooltips, zh/en)
    ├─ Windows: overlay/overlay.ps1 (WPF, PowerShell 7 stable only; verified on hardware)
    │    ├─ Reads the header session title via UI Automation → /stats?title=…
    │    └─ Pixel calibration: captures the bottom strip, detects native footer row position/height → row offset & scale
    ├─ macOS 12+: overlay/overlay.macos.js (JXA/Cocoa, theoretical port, not verified on hardware)
    │    └─ CGWindowList locates the main window + NSWorkspace frontmost check → /stats?title=… (3 s live, 15 s probe after 30 s idle)
    └─ Linux: overlay/overlay.linux.py (Python 3.10+ + GTK 3.24+ + X11, theoretical port, not verified on hardware)
         └─ _NET_CLIENT_LIST / _NET_ACTIVE_WINDOW window tracking + X Shape click-through → /stats?title=… (same policy)
```

### Repository layout

```text
.qoder-plugin/plugin.json   Plugin manifest (name, version, author, license)
.mcp.json                   Declares the token-status MCP server (QODER_NODE_RUNTIME / QODER_PLUGIN_ROOT)
server/index.mjs            MCP server + 127.0.0.1 /stats endpoint
server/stats.mjs            Local read-only parsing & metrics (transcript JSONL + main.sqlite)
server/adapters.mjs         Runtime adapter registry: latest-stable probes, forward-compat checks, future-version hook
server/refresh-policy.mjs   Executable refresh specification (page 60 s / overlay 3 s / 30 s idle stop / 15 s probe / one fetch on task switch)
server/overlay.mjs          Overlay process launcher and log (Windows pwsh 7 / macOS osascript / Linux python3)
app/status.html             Status bar page markup and inline styles (no external resources)
app/status.js               MCP App page protocol, rendering and polling
overlay/overlay.ps1         Main-window bottom overlay (Windows; WPF / UI Automation / adaptive calibration / tooltips; PowerShell 7 only)
overlay/overlay.macos.js    Main-window bottom overlay (macOS 12+, JXA/Cocoa; theoretical port, not verified on hardware)
overlay/overlay.linux.py    Main-window bottom overlay (Linux X11, Python 3.10+ / GTK 3.24+ / ctypes X11; theoretical port, not verified on hardware)
assets/icon-*.png           Plugin icons (64 / 128 / 256 / 512 / 1024; 256 is embedded for entrypoint tools)
skills/token-status/        Skill instructions (triggers and data definitions)
commands/token-status.md    /token-status command
scripts/smoke.mjs           Smoke tests (synthetic fixture, never reads real data)
docs/                       README preview images, icon and release notes
dist/                       Importable plugin ZIP for the current release
```

### Key implementation notes

- **MCP Apps**: the server speaks line-delimited JSON-RPC over stdio and serves tools plus `ui://qoder-token-status/*` resources. Entrypoint tools declare an embedded Base64 PNG via `icons`. The page uses the host's `postMessage` bridge to call the app-only `token_status_snapshot` (current session) and `token_status_sessions` (local project session list) tools.
- **Project session list and idle cache**: `token_status_sessions` reads recently updated non-deleted local sessions from the app database, joins local transcript files, groups them by project, and fingerprints each session by transcript size/mtime, update time, title, path and display-safe team metadata (parsed from `chat_sessions.extra_json.discussionTeamContext`; the full `extra_json` is never used as the key). Unchanged (especially idle) sessions reuse the last computed snapshot without re-parsing the transcript or re-querying the database. The current session and sessions updated within 10 minutes are marked active. Sessions removed in Qoder (`chat_sessions.deleted_at` non-null) are dropped from the list, single-session stats and in-memory caches (snapshots/transcripts); when a team collaboration session is removed by soft-deleting only its leader, sibling member sessions of the same team are treated as removed too, and the transcript-file fallback used when the database is unavailable skips removed sessions as well.
- **Latest-stable dependencies and future-version adaptation interface**: `server/adapters.mjs` keeps a per-platform, priority-ordered runtime adapter registry. Each adapter declares `id / platform / priority / runtime / baseline / detect(ctx) / buildLaunch(ctx, detection)`. `detect(ctx)` probes the runtime at startup (PowerShell via `pwsh -NoProfile -NonInteractive -Command $PSVersionTable.PSVersion`, macOS via `sw_vers -productVersion`, Linux via a `python3` probe script reporting Python / PyGObject / GTK / cairo versions), accepts stable versions only and enforces minimum baselines (PowerShell 7, macOS 12, Python 3.10, GTK 3.24, Node baseline 22). **Forward compatibility**: newer stable versions above the baseline (e.g. PowerShell 8, macOS 26, Python 3.16, GTK 3.26) are accepted automatically and logged as `forward-compatible`; previews and non-stable builds are always rejected. **Future extension**: when a future runtime needs different flags or APIs (for example GTK 4 or native Wayland), call `registerOverlayAdapter({ id, platform, priority, runtime, detect, buildLaunch })` with a higher priority and it takes over automatically — no launcher or call-site changes are needed; if `detect` fails, lower-priority adapters for the same platform are tried next.
- **Cross-platform overlay launch**: `server/overlay.mjs` spawns the process selected by the adapter: Windows uses PowerShell 7 only (`pwsh`, launched with `-ExecutionPolicy Bypass` without changing the system policy; skipped with a log entry when PowerShell 7 is absent); macOS runs `/usr/bin/osascript -l JavaScript overlay/overlay.macos.js <port> <logPath>` (separate process group; a new instance waits on a single-instance lock until the old one exits); Linux runs `python3 overlay/overlay.linux.py --port <port> --log <logPath>` (single-instance file lock). Each overlay exits by itself after 3 consecutive failed reads from the loopback endpoint or after the Qoder window has been gone for about 15 seconds.
- **Adaptive calibration and scaling**:
  - Windows: the overlay periodically captures the bottom strip of Qoder's window (excluding itself), estimates the background with the median luminance, and locates the nearest content band by score-weighted centroid, yielding the row center and glyph band height. Row center sets the vertical offset; band height relative to the 13 DIP baseline sets the overall scale. Recalibration triggers immediately on geometry/DPI changes. Horizontally, column occupancy over the same text band is merged into text clusters, and the bar is centered between the last cluster left of the window center and the first one right of it (the gap must fit the bar plus 16 DIP padding on each side); a cluster wider than 320 DIP spanning the center is treated as a centered line of text on a non-session page and hides the bar.
  - macOS (theoretical): overall scale from the system UI font / `QODER_TOKEN_STATUS_FONT_SCALE`; bar width adapts to measured text, shrinks proportionally when the window is too narrow (≥ 0.78) and restores when widened, with icons, ring, spacing and tooltips scaled together; with Screen Recording permission, `CGWindowListCreateImage` captures the bottom strip and runs the same footer-row and gap algorithm (vertical baseline plus horizontal gap anchoring); without permission it falls back to the adjustable fixed baseline (default 32.5 pt) and window-centered placement.
  - Linux (theoretical): scale from the GTK desktop font family/size and `QODER_TOKEN_STATUS_FONT_SCALE`, window-width adaptation as above; additionally captures the bottom strip with X11 `XGetImage` (excluding the overlay) and runs the same footer-row detection algorithm as Windows, applying only after two consistent measurements (~5 s recheck, immediate recheck on geometry change, falls back to default/last values); horizontally the bar is likewise centered in the gap between the left and right footer clusters; `QODER_TOKEN_STATUS_BOTTOM_OFFSET` fixes the baseline and disables auto-calibration.
- **macOS overlay (theoretical)**: JXA creates an `NSPanel` through the ObjC bridge (borderless + nonactivating, transparent, `ignoresMouseEvents`, floating level, joins full-screen spaces), enumerates on-screen Qoder windows with `CGWindowListCopyWindowInfo` and checks the frontmost app via `NSWorkspace.sharedWorkspace.frontmostApplication`. A rescheduled `NSTimer` drives 3-second live refresh (stops after 30 s with no change, 15 s liveness probe), 0.5-second window tracking and 80 ms hover polling only while visible; the refresh timer is cancelled while Qoder is not frontmost. HTTP uses the bundled `/usr/bin/curl --noproxy '*'` against the loopback address, with no external network access.
- **Linux overlay (theoretical)**: Python creates a transparent borderless GTK 3 window (`NOTIFICATION` type, non-focus-stealing, keep-above) and draws the bar and tooltips with cairo/Pango. ctypes calls `libX11`/`libXext` directly to enumerate windows, read the title/active state/pointer and set an empty input region via `XShapeCombineRectangles` for click-through. A one-shot `GLib.timeout_add` is rescheduled for 3-second live refresh (stops after 30 s with no change, 15 s liveness probe), 0.5-second window tracking and 100 ms hover polling only while visible; the refresh timer is cancelled while inactive. Loopback HTTP uses `urllib` with proxies disabled.
- **Session resolution and refresh policy**: while live, Windows reads the main-window header title via UI Automation every 3 seconds (about once per second for lightweight title-change detection while idle; no HTTP without a title, unmatched titles probed only every 15 s); macOS / Linux track title changes through window properties every 0.5 seconds. In all three cases a title or `sessionId` change fetches that task's snapshot once immediately. The server matches the title against `chat_sessions` (exact title; most recently updated on duplicates) and adds `activityAtMs` (max of transcript mtime and database `updated_at`) to `/stats`; the overlays apply the unified policy "3 s live → stop after 30 s silent (keep snapshot) → 15 s probe → resume 3 s on new data" (`server/refresh-policy.mjs` is the executable specification mirrored by all three scripts). Single-session snapshots are fingerprinted and cached, so unchanged sessions reuse their last active data without re-parsing transcripts or querying the database.

## Privacy and network

- **No cloud dependency**: all plugin code runs locally and makes no outbound or cloud requests. The page loads no external scripts, styles, fonts or images (icons are embedded as Base64). Session detection uses only local window information (Windows UI Automation, macOS `CGWindowList`, Linux X11 window properties) matched against the local database.
- **Loopback only**: the sole network communication is `127.0.0.1` loopback HTTP (overlay ↔ local plugin server). `/stats` listens on loopback only and returns no CORS headers; traffic never leaves the machine. macOS uses `curl --noproxy '*'` and Linux uses `urllib` with proxies disabled, so loopback requests never pass through a system proxy.
- **Read-only local data**: `~/.qoder-cn/projects/**/*.jsonl` (session transcripts) and the Qoder app database `main.sqlite` (Windows: `%APPDATA%\com.qodercn.app.stable\main.sqlite`, macOS: `~/Library/Application Support/com.qodercn.app.stable/main.sqlite`, Linux: `$XDG_CONFIG_HOME` or `~/.config/com.qodercn.app.stable/main.sqlite`). No Qoder files are modified.
- The only file written is the `qoder-token-status-overlay.log` diagnostic log in the system temp directory (auto-truncated; safe to delete); macOS / Linux also use a single-instance lock file in the temp directory that is removed on exit.
- If future features ever need network access, they will only use Qoder's publicly provided APIs/requests — never private or undocumented cloud endpoints. The current version needs none.
- Note: README badge images are only for display on GitHub; the plugin never loads them at runtime.

## Compatibility and limitations

- **Platform support status**:
  - **Windows**: the bottom overlay is verified on real hardware (PowerShell 7.7 / .NET 11 only, Qoder CN 0.6.11, 125% scaling); Windows PowerShell 5.1 has been removed and is explicitly rejected.
  - **macOS 12+**: **theoretical port, not verified on real macOS hardware**. The MCP App page, skill and overlay code are implemented and pass static syntax checks and adapter resolution tests, but have never been run as a GUI on macOS; launch arguments, window level/positioning, `CGWindowList`/`NSWorkspace` behaviour, JXA pointer polling and transparent rendering all need on-device confirmation.
  - **Linux (X11)**: **theoretical port, not verified on real Linux hardware**. The code is implemented and passes Python syntax parsing, but has not been run in a real desktop environment; GTK 3.24+ transparent windows, X11 window enumeration, click-through and Wayland skip logic all need on-device confirmation. Linux requires system-provided `python3` (>= 3.10), PyGObject (GTK >= 3.24), `python3-cairo` (PangoCairo) and `libX11`/`libXext`; when missing or too old, the adapter refuses to launch and logs the reason while the inline card and sidebar views keep working.
- **Wayland**: the Linux overlay supports X11 only; Wayland does not allow global window positioning or input pass-through, so the overlay is skipped automatically on Wayland sessions (never blocking input), while `/token-status` and sidebar views keep working.
- **Windows overlay matches sessions by title**: duplicate titles resolve to the most recently updated session; it is shown only when the header title matches a local session, and stays hidden on the initial home screen (no conversation), non-session pages such as settings, or when no match is found (the stats endpoint still falls back to the most recently active session). macOS / Linux have no equivalent header-title detection: the overlay shows while Qoder is the frontmost app with a visible main window; the title is only used to try matching the current session, falling back to the most recently active session, so non-session pages such as settings may still show the overlay.
- **Adaptive limits on macOS / Linux**: the macOS overlay scales by system font / environment variable / window width and does not use permission-requiring screenshot footer calibration (baseline default 32.5 pt, adjustable); the Linux overlay has X11 pixel footer auto-calibration and GTK font scaling (falls back to the fixed 32.5 baseline on Wayland or when X11 capture is unavailable); neither macOS nor Linux has been verified on real hardware. The macOS / Linux overlays hide when Qoder loses frontmost status and restore immediately with a refresh when Qoder returns.
- `tok/s`, `time to first token (TTFT)`, cache hit rate and the **in-progress turn's** token count are local estimates. Completed turns use real values recorded in the app database.
- Context usage prefers the app database's live snapshot, whose refresh timing is controlled by Qoder, so it may briefly differ from the native progress bar on the right.
- Depends on Qoder CN 0.6.x local transcript and database structures (verified on 0.6.11). If a future version changes them, the parser degrades gracefully (transcript-only estimates or placeholders) instead of crashing.
- The overlay is launched by the plugin server as a single PowerShell 7 process with `-ExecutionPolicy Bypass` (PowerShell 7 stable only; Windows PowerShell 5.1 is no longer supported; it does not change the system execution policy). macOS / Linux modify no system settings and request no extra system permissions.
- The overlay scripts also self-check minimum runtime versions (PowerShell `< 7` exits with code 2, macOS `< 12` skips, Python `< 3.10` or GTK `< 3.24` skips), backing up the launcher adapter probes.

## Development and testing

No dependency installation needed (Node.js ≥ 22):

```bash
npm run check   # syntax check: server (incl. adapters.mjs / refresh-policy.mjs) / app / smoke plus overlay/overlay.macos.js (node --check)
npm run smoke   # MCP protocol, tool validation, icon data URL, page handshake & polling (60 s, unchanged DOM skipped),
                # /stats loopback endpoint and activityAtMs, TTFT parse boundaries and aggregation/display placeholders (three-overlay wiring check),
                # overlay.ps1 syntax check (Windows, PowerShell 7 only),
                # runtime adapters (latest-stable policy, rejecting PowerShell 5.1 / previews / old Python & GTK,
                # GTK 4 hint / Wayland skip, forward-compatible future versions, registering a higher-priority
                # future adapter), refresh policy (overlay 3 s live / 30 s idle stop / 15 s probe / one fetch on
                # task switch), Linux overlay Python syntax parse and synthetic footer-calibration algorithm check
                # (when Python 3 is available), and a network-boundary scan ensuring loopback-only URLs
```

All smoke tests use a temporary synthetic fixture (fake transcript and empty app data directory) and never read real session data. Test/runtime environment variables: `QODER_TOKEN_STATUS_HOME`, `QODER_TOKEN_STATUS_APPDATA`, `QODER_TOKEN_STATUS_PORT`, `QODER_TOKEN_STATUS_NO_OVERLAY`, `QODER_TOKEN_STATUS_PWSH`, `QODER_TOKEN_STATUS_REFRESH_MS`, `QODER_TOKEN_STATUS_IDLE_MS`, `QODER_TOKEN_STATUS_IDLE_PROBE_MS`, `QODER_TOKEN_STATUS_FONT_SCALE`, `QODER_TOKEN_STATUS_BOTTOM_OFFSET`, `QODER_TOKEN_STATUS_LINUX_CALIBRATION`, `QODER_TOKEN_STATUS_OSASCRIPT`, `QODER_TOKEN_STATUS_PYTHON`, `QODER_TOKEN_STATUS_FORCE_X11`. **The macOS / Linux overlays have not been verified as real GUIs**; on-device and screenshot verification is recommended before each release.

## FAQ

**The bottom status bar is missing.**
Make sure the plugin is enabled and reload plugins (or restart Qoder), then check `qoder-token-status-overlay.log` in the system temp directory (Windows `%TEMP%`, macOS `$TMPDIR`, Linux `$TMPDIR` or `/tmp`) for `overlay start` / `show overlay` or `overlay skipped` with the reason (e.g. PowerShell 7 missing, Linux GTK 3.24+ missing, Wayland session). If the port is occupied, the server automatically tries the following ports. Windows requires stable PowerShell 7 (Windows PowerShell 5.1 is no longer supported); on Linux confirm the session is X11 and that Python >= 3.10, PyGObject/GTK >= 3.24 and pycairo are installed; Wayland sessions skip the overlay automatically. Toggling the plugin off and on restarts it, or set `QODER_TOKEN_STATUS_NO_OVERLAY=1` to use only the inline card and sidebar views.

**How quickly does it update after switching sessions?**
While active the overlay refreshes every 3 seconds, fetches the newly viewed session immediately and syncs within 3 seconds (macOS / Linux refresh immediately when Qoder returns to the foreground); after 30 seconds without data changes it stops the 3-second live refresh, keeps the last snapshot and probes every 15 seconds. Plugin pages (inline card and sidebar project session list) refresh once per minute; an unchanged list only updates the timestamp without rebuilding the DOM or re-requesting expanded project totals. Idle sessions show their last active snapshot without recomputation.

**Does the overlay slow Qoder down?**
No. The overlay requests the loopback `/stats` endpoint every 3 seconds only while Qoder is frontmost and visible; after 30 seconds without data changes it stops live refresh and keeps the last snapshot (only a 15-second liveness probe remains, resuming 3 seconds on new data); window tracking runs every 0.5 seconds and moves the window only on geometry changes; hover detection reads the pointer roughly every 80–100 ms only while the overlay is visible; unchanged snapshots do not re-render the UI; the page polls once per minute and pauses while hidden; idle sessions reuse fingerprint caches without re-parsing transcripts. Tune with `QODER_TOKEN_STATUS_REFRESH_MS`, `QODER_TOKEN_STATUS_IDLE_MS` and `QODER_TOKEN_STATUS_IDLE_PROBE_MS`.

**Why are tok/s and cache hit estimated?**
Qoder 0.5.22+ no longer writes `usage` token details into session transcripts, so the plugin estimates output tokens and cache hits locally from content. Completed turns use the real `turn_total_tokens` from the app database.

**Does it affect Qoder itself?**
No. It never modifies Qoder installation files or databases and only reads local data. The overlay is a separate transparent window that is click-through and never takes focus; macOS / Linux request no extra system permissions.

**How do I uninstall?**
Extensions → Installed → `Token 状态栏` → `…` → Delete. The overlay closes when the plugin server exits (or by itself after 3 failed reads / about 15 seconds after the Qoder window is gone); optionally delete `qoder-token-status-overlay.log` from the temp directory. Nothing else is left behind.

## Acknowledgements

- Qoder plugin & MCP Apps protocol and the official `plugin-creator` example (`minimal-mcp-app`).
- Inspiration from community Qoder token projects: [qoder-tokens-statis](https://github.com/jpg1024/qoder-tokens-statis), [token-meter](https://github.com/CuiCuZn/token-meter).
- This project is an independent implementation and does not reuse code or assets from those projects.

## License

[MIT](LICENSE) © 2026 Roiyaru
