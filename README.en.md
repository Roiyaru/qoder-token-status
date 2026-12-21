<div align="center">

<img src="docs/icon.png" alt="qoder-token-status icon" width="96" />

# Token Status Bar · qoder-token-status

**A live token status bar for the current Qoder CN session, docked at the bottom center of the main window: turns/steps, tok/s, total tokens, cache hit rate and context usage.**

[简体中文](README.md) · English

[![Install on Qoder Marketplace](https://img.shields.io/badge/Qoder%20Marketplace-Install%20Plugin-2ea44f?style=for-the-badge)](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.5.6-blue.svg)](dist/qoder-token-status-0.5.6.zip)
[![Platform](https://img.shields.io/badge/Qoder%20CN-Desktop%20%C2%B7%20Windows-lightgrey.svg)](#compatibility-and-limitations)
[![Local only](https://img.shields.io/badge/network-localhost%20only-success.svg)](#privacy-and-network)

<img src="docs/preview-light.png" alt="Light theme preview" width="640" />
<img src="docs/preview-dark.png" alt="Dark theme preview" width="640" />

</div>

---

## Overview

**Qoder Token Status Bar** is a Qoder CN desktop plugin (MCP App) that condenses the token usage of the current session into a slim status line:

```text
◔ 2 turns 265 steps · 56 tok/s    ▤ 46.3M tok · cache hit 99%    ◑ 25%
```

- **Official plugin marketplace**: [Install Token Status Bar on the Qoder Marketplace](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684) (click to open the listing and install/update).
- **Main-window bottom overlay (Windows)**: does not modify Qoder installation files. A separate transparent, click-through owned window docks at the bottom center of the Qoder main window, aligned with the native footer row.
- **In-chat card / sidebar views**: the same data can be opened via `/token-status`, the sidebar "More" entry, or the session right-hand app menu; the sidebar view lists local project sessions and refreshes once per minute, reusing the last active snapshot for idle sessions.
- **Local, read-only, no cloud**: no internet access, no upload, no cloud dependency. The only network communication is a `127.0.0.1` loopback endpoint.

## Features

- **Bottom status bar in the main window (Windows)**
  - Transparent, mouse click-through and non-activating; it never blocks clicks. As an owned window of Qoder's main window it follows move/resize, hides with minimize, and disappears automatically when Qoder exits or the plugin is disabled.
  - Shown only while viewing an actual conversation: hidden on the initial home screen (no conversation) and on non-session pages such as settings; appears when entering a project session or starting a task from the home screen.
  - Refreshes every 5 seconds; no panel needs to be opened. Sessions that are not running reuse their last data instead of recomputing.
- **Adaptive UI — not tied to one layout**
  - Declares Per-Monitor V2 DPI awareness so text is rendered natively and sharply at any display scaling.
  - Periodically captures the bottom strip of the main window (excluding the overlay itself), detects the vertical position and height of the native footer row, and calibrates both the overlay's vertical position and overall scale (font, icons, spacing, ring scale proportionally). It adapts to different DPI, UI zoom/font size, themes and layout changes; it falls back to the last/default values if detection fails.
- **Instant hover tooltips**
  - Hovering a segment immediately shows a tooltip in the same style as the native footer, positioned directly above that segment so it never covers the status bar. It hides as soon as the pointer leaves.
- **Local project session overview (sidebar view)**
  - Lists local opened project sessions by project: project, session title, last active time (system local timezone with date), turns/steps, tok/s, total tokens, cache hit rate and context usage; the current session is highlighted in the list and the project list is centered.
  - To the right of the context usage percentage in each session row, the current working model name and thinking effort are shown (as displayed by Qoder); if the model was switched during the task, the latest model is shown with a "Model switched during this task" note; project summary cards do not show model info.
  - Clicking any project header expands that project's own summary cards: total tokens (with total cache and hit rate), input tokens (with input cache), output tokens, total requests/steps, context compactions, and average / max / min tok/s; each project aggregates only its own local sessions.
  - Clicking any session card expands the same summary cards for that session alone, inline beneath it.
  - Full Chinese/English UI: when Qoder's interface language is English, the page, overlay status bar and tooltips switch to English automatically, with wrapping text that never truncates or overlaps.
  - The page refreshes once per minute instead of every few seconds; idle sessions are not re-parsed or re-queried and show their last active snapshot.
  - The overlay (5s) and inline card (1 min) single-session snapshots share the same idea: a fingerprint of transcript size/mtime, session update time, context snapshot and appearance lets idle sessions return their last active data without recomputation.
- **Follows the session you are viewing**
  - Reads the session title from the main window header via Windows UI Automation, resolves it against the app database, and updates within 5 seconds of switching sessions. When no match is found (initial home screen, non-session pages such as settings, unnamed new session), the overlay stays hidden while the stats endpoint falls back to the most recently active session.
- **Multiple entry points**
  - Main-window overlay (automatic in session views)
  - `/token-status` in chat, or ask the agent to "open the token status bar" for an inline card
  - Sidebar "More" entry (`Token 状态栏`): independent view listing local project sessions and the current session
  - Session right-hand app menu (`会话 Token`): opens beside the conversation
- **Dark / light themes**: follows the Qoder app appearance.
- **Zero third-party dependencies**: MCP server, page and overlay are implemented with plain Node.js / PowerShell / WPF. No `npm install`, no external scripts, fonts or CDN resources.

## Fields and data definitions

| Field | Meaning | Source / definition |
| --- | --- | --- |
| `2 turns` | Number of real user prompts (excluding tool results and injected system messages) | Local transcript parsing |
| `265 steps` | Number of model requests (response chains) | Local transcript parsing |
| `56 tok/s` | Output speed: estimated output tokens ÷ summed response time | Local estimate |
| `46.3M tok` | Cumulative token usage | **Completed turns** use the app database's real `turn_total_tokens`; the **in-progress turn** is estimated locally and scaled by the real context ratio |
| `cache hit 99%` | Cache hit rate | Local estimate (previous context ÷ cumulative input); uses real `cache_read_input_tokens` when the transcript carries `usage` |
| `◑ 25%` | Context window usage | Prefers the app database live snapshot `chat_session_context_usage`, else local context estimate ÷ context window. ≥80% turns amber, ≥95% turns red |

> Local estimate definition: input = context accumulated before each request; output = estimated from content (ASCII ÷ 4, CJK ÷ 1.6), excluding system prompt and tool definitions.

## Installation

### Requirements

- **Qoder CN Desktop** (Windows 10/11; verified on 0.6.11). The overlay prefers **PowerShell 7** (`pwsh`, recommended, uses the WPF desktop runtime) and automatically falls back to built-in **Windows PowerShell 5.1** when PowerShell 7 is not installed.
- macOS / Linux: the MCP App page and skill work, while the bottom overlay is skipped (Windows only).
- Node.js ≥ 22: the plugin uses Qoder's bundled runtime `${QODER_NODE_RUNTIME}` via `.mcp.json`; no extra dependencies are required.

### Option 1: Install from the Qoder Marketplace (recommended)

1. Open [Qoder Marketplace · Token Status Bar](https://qoder.cn/marketplace/plugin?id=f8cfcb0c-9023-4fc5-b432-c9c0583ea684).
2. Click Install / Update; alternatively search for "Token 状态栏" in Qoder CN Extensions / Plugin Marketplace.
3. Reload plugins in the Extensions view (or restart Qoder). The bottom status bar appears automatically.

### Option 2: Import the release ZIP

1. Download [`dist/qoder-token-status-0.5.6.zip`](dist/qoder-token-status-0.5.6.zip).
2. In Qoder CN, import it as a **local plugin ZIP** in Extensions / plugin management and enable it.
3. Reload plugins in the Extensions view (or restart Qoder). The bottom status bar appears automatically.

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

1. Copy the plugin files to `<QODER_CONFIG_DIR>/plugins/cache/local/qoder-token-status/0.4.1/`.
   For Qoder CN, `<QODER_CONFIG_DIR>` defaults to `~/.qoder-cn` (`%USERPROFILE%\.qoder-cn` on Windows).
2. Register it in `<QODER_CONFIG_DIR>/plugins/installed_plugins_v2.json` under `plugins` (keep existing entries):

```json
{
  "qoder-token-status@local": [
    {
      "scope": "user",
      "installPath": "C:\\Users\\<you>\\.qoder-cn\\plugins\\cache\\local\\qoder-token-status\\0.4.1",
      "version": "0.4.1",
      "installedAt": "2026-01-01T00:00:00.000Z",
      "appRowId": "local:plugin:qoder-token-status",
      "displayName": "Token 状态栏"
    }
  ]
}
```

3. Add `"qoder-token-status@local": true` under `enabledPlugins` in `<QODER_CONFIG_DIR>/settings.json`.
4. Reload plugins in the Extensions view or restart Qoder.

## Usage

- **Bottom center of the main window**: appears automatically once the plugin is loaded. Hover any segment for its tooltip.
- **In-chat card**: run `/token-status`, or ask the agent "open the token status bar" / "how many tokens did this session use"; the card refreshes every minute.
- **Sidebar "More"**: choose `Token 状态栏` to open the local project session list (with the current session highlighted, refreshed every minute; idle sessions show their last active snapshot).
- **Session right-hand app menu**: choose `会话 Token` to open it beside the conversation.
- **Temporarily disable the overlay**: set `QODER_TOKEN_STATUS_NO_OVERLAY=1` before the plugin server starts; or set `QODER_TOKEN_STATUS_PORT` to change the base loopback port (default `47821`).
- **Choose/disable PowerShell 7**: `QODER_TOKEN_STATUS_PWSH=<full path to pwsh.exe>` forces a specific PowerShell 7 binary; `QODER_TOKEN_STATUS_NO_PWSH=1` forces Windows PowerShell 5.1.
- Overlay diagnostic log: `%TEMP%\qoder-token-status-overlay.log` (auto-truncated, ≤256 KB).

## How it works

```text
Qoder CN Desktop
├─ Session runtime ── writes ~/.qoder-cn/projects/**/*.jsonl & main.sqlite (read-only sources)
├─ Plugin MCP server (server/index.mjs, stdio JSON-RPC)
│   ├─ MCP Apps: open_token_status / open_token_status_global / open_token_status_thread / token_status_snapshot / token_status_sessions
│   ├─ Local metrics: server/stats.mjs (transcript parsing + app database + idle snapshot cache)
│   └─ Loopback HTTP: 127.0.0.1:47821 /stats?title=… (local only, no CORS headers)
├─ MCP App page (app/status.html + status.js) ── inline card / sidebar project session list, polls once per minute
└─ Main-window overlay (overlay/overlay.ps1, Windows WPF, PowerShell 7 preferred / 5.1 fallback)
    ├─ Reads the header session title via UI Automation → /stats?title=…
    ├─ Pixel calibration: captures the bottom strip, detects native footer row position/height → row offset & scale
    └─ Transparent, click-through owned window; instant hover tooltips
```

### Repository layout

```text
.qoder-plugin/plugin.json   Plugin manifest (name, version, author, license)
.mcp.json                   Declares the token-status MCP server (QODER_NODE_RUNTIME / QODER_PLUGIN_ROOT)
server/index.mjs            MCP server + 127.0.0.1 /stats endpoint + overlay spawn/logging
server/stats.mjs            Local read-only parsing & metrics (transcript JSONL + main.sqlite)
app/status.html             Status bar page markup and inline styles (no external resources)
app/status.js               MCP App page protocol, rendering and polling
overlay/overlay.ps1         Main-window bottom overlay (WPF / UI Automation / adaptive calibration / tooltips; PS 7 & 5.1 compatible)
assets/icon-*.png           Plugin icons (64 / 128 / 256 / 512 / 1024; 256 is embedded for entrypoint tools)
skills/token-status/        Skill instructions (triggers and data definitions)
commands/token-status.md    /token-status command
scripts/smoke.mjs           Smoke tests (synthetic fixture, never reads real data)
docs/                       README preview images and icon
dist/                       Importable plugin ZIP for the current release
```

### Key implementation notes

- **MCP Apps**: the server speaks line-delimited JSON-RPC over stdio and serves tools plus `ui://qoder-token-status/*` resources. Entrypoint tools declare an embedded Base64 PNG via `icons`. The page uses the host's `postMessage` bridge to call the app-only `token_status_snapshot` (current session) and `token_status_sessions` (local project session list) tools.
- **Project session list and idle cache**: `token_status_sessions` reads recently updated non-deleted local sessions from the app database, joins local transcript files, groups them by project, and fingerprints each session by transcript size/mtime, update time, title and path. Unchanged (especially idle) sessions reuse the last computed snapshot without re-parsing the transcript or re-querying the database. The current session and sessions updated within 10 minutes are marked active.
- **Adaptive calibration**: the overlay periodically captures the bottom strip of Qoder's window (excluding itself), estimates the background with the median luminance, and locates the nearest content band by score-weighted centroid, yielding the row center and glyph band height. Row center sets the vertical offset; band height relative to the 13 DIP baseline sets the overall scale. Recalibration triggers immediately on geometry/DPI changes.
- **Session resolution**: every 5 seconds the overlay reads the main-window header title via UI Automation and requests local `/stats?title=…`. The server matches it against `chat_sessions` (exact title; most recently updated on duplicates) and computes live metrics for that session. Missing title or no match falls back to the most recently active session. Single-session snapshots are fingerprinted and cached, so unchanged (idle) sessions reuse their last active data without re-parsing transcripts or querying the database.

## Privacy and network

- **No cloud dependency**: all plugin code runs locally and makes no outbound or cloud requests. The page loads no external scripts, styles, fonts or images (icons are embedded as Base64). Session detection uses local Windows UI Automation plus the local database.
- **Loopback only**: the sole network communication is `127.0.0.1` loopback HTTP (overlay ↔ local plugin server). `/stats` listens on loopback only and returns no CORS headers; traffic never leaves the machine.
- **Read-only local data**: `~/.qoder-cn/projects/**/*.jsonl` (session transcripts) and the Qoder app database `main.sqlite` (Windows: `%APPDATA%\com.qodercn.app.stable\main.sqlite`, macOS: `~/Library/Application Support/com.qodercn.app.stable/main.sqlite`, Linux: `~/.config/com.qodercn.app.stable/main.sqlite`). No Qoder files are modified.
- The only file written is the `%TEMP%\qoder-token-status-overlay.log` diagnostic log (auto-truncated; safe to delete).
- If future features ever need network access, they will only use Qoder's publicly provided APIs/requests — never private or undocumented cloud endpoints. The current version needs none.
- Note: README badge images are only for display on GitHub; the plugin never loads them at runtime.

## Compatibility and limitations

- The bottom overlay is currently **Windows only**; other platforms skip it automatically and can still use the `/token-status` inline card and sidebar views.
- The overlay matches sessions by title: duplicate titles resolve to the most recently updated session; it is shown only when the header title matches a local session, and stays hidden on the initial home screen (no conversation), non-session pages such as settings, or when no match is found (the stats endpoint still falls back to the most recently active session).
- `tok/s`, cache hit rate and the **in-progress turn's** token count are local estimates. Completed turns use real values recorded in the app database.
- Context usage prefers the app database's live snapshot, whose refresh timing is controlled by Qoder, so it may briefly differ from the native progress bar on the right.
- The overlay is verified on both PowerShell 7.7 (.NET 11) and Windows PowerShell 5.1; Windows PowerShell 5.1 is used automatically when PowerShell 7 is absent.
- Depends on Qoder CN 0.6.x local transcript and database structures (verified on 0.6.11). If a future version changes them, the parser degrades gracefully (transcript-only estimates or placeholders) instead of crashing.
- The overlay is launched by the plugin server as a single PowerShell process with `-ExecutionPolicy Bypass`, preferring PowerShell 7 (`pwsh`) and falling back to Windows PowerShell 5.1; it does not change the system execution policy.

## Development and testing

No dependency installation needed (Node.js ≥ 22):

```bash
npm run check   # syntax check: server / app / smoke
npm run smoke   # MCP protocol, tool validation, icon data URL, page handshake & polling,
                # /stats loopback endpoint, overlay.ps1 syntax check (Windows),
                # and a network-boundary scan ensuring loopback-only URLs
```

All smoke tests use a temporary synthetic fixture (fake transcript and empty app data directory) and never read real session data. Test/runtime environment variables: `QODER_TOKEN_STATUS_HOME`, `QODER_TOKEN_STATUS_APPDATA`, `QODER_TOKEN_STATUS_PORT`, `QODER_TOKEN_STATUS_NO_OVERLAY`, `QODER_TOKEN_STATUS_PWSH`, `QODER_TOKEN_STATUS_NO_PWSH`.

## FAQ

**The bottom status bar is missing.**
Make sure the plugin is enabled and reload plugins (or restart Qoder). Check `%TEMP%\qoder-token-status-overlay.log` for `overlay start` / `show overlay`. If the port is occupied, the server automatically tries the following ports. Toggling the plugin off and on restarts it.

**How quickly does it update after switching sessions?**
The overlay refreshes every 5 seconds, so it syncs to the newly viewed session within 5 seconds; plugin pages (inline card and sidebar project session list) refresh once per minute. Idle sessions show their last active snapshot without recomputation.

**Why are tok/s and cache hit estimated?**
Qoder 0.5.22+ no longer writes `usage` token details into session transcripts, so the plugin estimates output tokens and cache hits locally from content. Completed turns use the real `turn_total_tokens` from the app database.

**Does it affect Qoder itself?**
No. It never modifies Qoder installation files or databases and only reads local data. The overlay is a separate owned window that is click-through and never takes focus.

**How do I uninstall?**
Extensions → Installed → `Token 状态栏` → `…` → Delete. The overlay closes when the plugin server exits; optionally delete `%TEMP%\qoder-token-status-overlay.log`. Nothing else is left behind.

## Acknowledgements

- Qoder plugin & MCP Apps protocol and the official `plugin-creator` example (`minimal-mcp-app`).
- Inspiration from community Qoder token projects: [qoder-tokens-statis](https://github.com/jpg1024/qoder-tokens-statis), [token-meter](https://github.com/CuiCuZn/token-meter).
- This project is an independent implementation and does not reuse code or assets from those projects.

## License

[MIT](LICENSE) © 2026 Roiyaru
