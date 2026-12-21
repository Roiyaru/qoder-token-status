// Cross-platform launcher for the main-window bottom overlay.
// Runtime selection, latest-stable policy and the future-version adapter hook live
// in adapters.mjs; this module only handles logging and process lifecycle.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { detectNodeRuntime, resolveOverlay } from "./adapters.mjs";

export { resolveOverlay, registerOverlayAdapter, listOverlayAdapters, parseVersion } from "./adapters.mjs";

export function overlayLogPath() {
  return path.join(os.tmpdir(), "qoder-token-status-overlay.log");
}

export function appendOverlayLog(line, logPath = overlayLogPath()) {
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 256 * 1024) fs.truncateSync(logPath, 0);
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`);
  } catch {
    // logging must never break the server
  }
}

export function resolveOverlayLaunch(options = {}) {
  const resolved = resolveOverlay(options);
  return resolved.ok ? { command: resolved.command, args: resolved.args } : null;
}

const POSIX_DETACHED = new Set(["darwin", "linux"]);
// Windows: detached PowerShell processes exit immediately, so keep it attached.
// macOS / Linux: detach so the overlay outlives a plugin-server reload briefly and
// exits on its own after the stats endpoint stops responding (~15 s).
const overlayWindowless = (platform) => platform === "win32";

export function startOverlay(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const logPath = options.logPath || overlayLogPath();
  const resolved = resolveOverlay({ ...options, platform, env, logPath });
  if (!resolved.ok) {
    const reasons = resolved.attempts.map((attempt) => `${attempt.adapterId}: ${attempt.reason}`).join(" | ");
    appendOverlayLog(
      `overlay skipped platform=${platform} node=${process.versions.node}: ${reasons || resolved.reason}`,
      logPath,
    );
    return false;
  }
  const nodeInfo = detectNodeRuntime();
  if (!nodeInfo.ok) appendOverlayLog(`warning: ${nodeInfo.reason}`, logPath);
  try {
    const fd = fs.openSync(logPath, "a");
    let child;
    try {
      child = spawn(resolved.command, resolved.args, {
        stdio: ["ignore", "ignore", fd],
        windowsHide: overlayWindowless(platform),
        detached: POSIX_DETACHED.has(platform),
        env,
      });
    } finally {
      fs.closeSync(fd);
    }
    appendOverlayLog(
      `spawned overlay pid=${child.pid} port=${options.port} platform=${platform} adapter=${resolved.adapterId} ` +
        `runtime=${resolved.runtime} baseline=${resolved.baseline} version=${resolved.version}` +
        `${resolved.forwardCompatible ? " (forward-compatible)" : ""} node=${process.versions.node}`,
      logPath,
    );
    child.on("error", (error) => appendOverlayLog(`spawn error: ${error?.message ?? error}`, logPath));
    child.on("exit", (code, signal) => appendOverlayLog(`overlay exited code=${code} signal=${signal}`, logPath));
    child.unref();
    return true;
  } catch (error) {
    appendOverlayLog(`spawn failed: ${error?.message ?? error}`, logPath);
    return false;
  }
}
