// Runtime adapters for the main-window bottom overlay.
//
// Latest-stable dependency policy (0.6.0):
//   win32  : PowerShell 7 (pwsh, stable 7.x only; Windows PowerShell 5.1 is not supported)
//   darwin : macOS 12+ built-in osascript (JXA / Cocoa); stable releases only
//   linux  : Python >= 3.10 + PyGObject GTK >= 3.24 + PangoCairo + libX11/libXext (X11 only)
//
// Future-version auto-adaptation interface:
//   - Adapters are matched by platform and priority (highest first).
//   - detect(ctx) probes the runtime at startup. Any stable version newer than the
//     adapter's baseline is accepted as forward compatible, so new runtime releases
//     (e.g. PowerShell 8, Python 3.16+, GTK 3.26+, future macOS majors) keep working
//     without code changes.
//   - When a future runtime needs different flags or APIs (e.g. GTK 4 or native
//     Wayland), register a new adapter with a higher priority via
//     registerOverlayAdapter({ id, platform, priority, runtime, detect, buildLaunch }).
//     No launcher or call-site changes are required.
//   - ctx.probe is injectable so tests can simulate future or unsupported runtimes.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const OVERLAY_ADAPTER_API = 1;
export const NODE_BASELINE_MAJOR = 22;
export const NODE_VALIDATED_MAJOR = 26;
export const PWSH_BASELINE_MAJOR = 7;
export const MACOS_BASELINE_MAJOR = 12;
export const PYTHON_MIN_VERSION = { major: 3, minor: 10, patch: 0 };
export const PYTHON_VALIDATED_VERSION = { major: 3, minor: 15, patch: 0 };
export const GTK_MIN_VERSION = { major: 3, minor: 24, patch: 0 };

export const DEFAULT_OVERLAY_DIR = fileURLToPath(new URL("../overlay/", import.meta.url));

const registry = [];

export function parseVersion(text) {
  const raw = String(text == null ? "" : text).trim();
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+](.+))?$/.exec(raw);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2] || 0),
    patch: Number(match[3] || 0),
    prerelease: match[4] || "",
    raw,
  };
}

export function isStableVersion(version) {
  return Boolean(version) && !version.prerelease;
}

export function compareVersions(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

export function registerOverlayAdapter(adapter) {
  if (!adapter || typeof adapter !== "object") throw new TypeError("overlay adapter must be an object");
  if (typeof adapter.id !== "string" || !adapter.id) throw new TypeError("overlay adapter requires id");
  if (typeof adapter.platform !== "string" || !adapter.platform) throw new TypeError("overlay adapter requires platform");
  if (typeof adapter.detect !== "function" || typeof adapter.buildLaunch !== "function") {
    throw new TypeError(`overlay adapter ${adapter.id} requires detect(ctx) and buildLaunch(ctx, detection)`);
  }
  const entry = { priority: 0, ...adapter };
  const existing = registry.findIndex((item) => item.id === entry.id);
  if (existing !== -1) registry.splice(existing, 1);
  registry.push(entry);
  registry.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  return entry;
}

export function listOverlayAdapters(platform) {
  return registry.filter((adapter) => !platform || adapter.platform === platform).slice();
}

export function createDefaultProbe(ctx) {
  const env = ctx.env || process.env;
  return {
    exists(target) {
      try {
        fs.lstatSync(target);
        return true;
      } catch {
        return false;
      }
    },
    output(command, args, timeoutMs = 5000) {
      try {
        return execFileSync(command, args, {
          encoding: "utf8",
          timeout: timeoutMs,
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true,
          env,
        });
      } catch {
        return null;
      }
    },
    pathDirs() {
      return String(env.PATH || env.Path || "")
        .split(path.delimiter)
        .map((dir) => dir.trim().replace(/^"|"$/g, ""))
        .filter(Boolean);
    },
  };
}

// Node.js runtime (MCP server): baseline Node 22+, newer stable majors are forward compatible.
export function detectNodeRuntime(versions = process.versions) {
  const version = parseVersion(versions && versions.node);
  if (!version) {
    return { ok: false, runtime: "Node.js", version: null, versionText: null, forwardCompatible: false, reason: "Unknown Node.js version" };
  }
  const ok = isStableVersion(version) && version.major >= NODE_BASELINE_MAJOR;
  return {
    ok,
    runtime: "Node.js",
    version,
    versionText: version.raw,
    forwardCompatible: ok && version.major > NODE_VALIDATED_MAJOR,
    baseline: `Node.js >= ${NODE_BASELINE_MAJOR}`,
    reason: ok ? null : `Node.js ${version.raw} is below the supported baseline (>= ${NODE_BASELINE_MAJOR}).`,
  };
}

// ---------- Windows: PowerShell 7 (pwsh) + WPF ----------
function pwshCandidates(ctx) {
  const { env, probe } = ctx;
  const candidates = [];
  const push = (candidate) => {
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  };
  if (env.QODER_TOKEN_STATUS_PWSH) push(env.QODER_TOKEN_STATUS_PWSH);
  const programFiles = env.ProgramFiles || "C:\\Program Files";
  const installRoot = path.join(programFiles, "PowerShell");
  const versionedDirs = [];
  try {
    for (const entry of fs.readdirSync(installRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (/-(preview|rc|beta|alpha)/i.test(entry.name)) continue; // stable lines only
      const parsed = parseVersion(entry.name);
      if (parsed && isStableVersion(parsed) && parsed.major >= PWSH_BASELINE_MAJOR) versionedDirs.push(parsed);
    }
  } catch {
    // install root may not exist
  }
  versionedDirs.sort((a, b) => compareVersions(b, a));
  for (const item of versionedDirs) push(path.join(installRoot, item.raw, "pwsh.exe"));
  push(path.join(installRoot, String(PWSH_BASELINE_MAJOR), "pwsh.exe"));
  const localAppData = env.LOCALAPPDATA || path.join(env.USERPROFILE || os.homedir(), "AppData", "Local");
  push(path.join(localAppData, "Microsoft", "WindowsApps", "pwsh.exe"));
  for (const dir of probe.pathDirs()) push(path.join(dir, "pwsh.exe"));
  return candidates;
}

function probePwshVersion(ctx, command) {
  const output = ctx.probe.output(command, [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "$PSVersionTable.PSVersion.ToString()",
  ]);
  if (!output) return null;
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? parseVersion(lines[lines.length - 1]) : null;
}

const windowsPwshAdapter = {
  id: "win32-pwsh7-wpf",
  platform: "win32",
  priority: 10,
  runtime: "PowerShell 7 (pwsh) + WPF",
  baseline: `PowerShell ${PWSH_BASELINE_MAJOR} stable`,
  detect(ctx) {
    const explicit = ctx.env.QODER_TOKEN_STATUS_PWSH || null;
    const attempts = [];
    let best = null;
    for (const candidate of pwshCandidates(ctx)) {
      if (!ctx.probe.exists(candidate)) {
        attempts.push({ candidate, reason: "missing" });
        continue;
      }
      const version = probePwshVersion(ctx, candidate);
      if (!version) {
        attempts.push({ candidate, reason: "version probe failed" });
        continue;
      }
      if (!isStableVersion(version)) {
        attempts.push({ candidate, reason: `non-stable ${version.raw}` });
        continue;
      }
      if (version.major < PWSH_BASELINE_MAJOR) {
        attempts.push({ candidate, reason: `unsupported ${version.raw} (requires PowerShell ${PWSH_BASELINE_MAJOR}+)` });
        continue;
      }
      attempts.push({ candidate, ok: true, version: version.raw });
      if (!best || compareVersions(version, best.version) > 0) best = { command: candidate, version };
      if (explicit && candidate === explicit) break; // explicit override wins when valid
    }
    if (!best) {
      return {
        ok: false,
        reason: "PowerShell 7 (pwsh, stable) not found; Windows PowerShell 5.1 is no longer supported.",
        details: { attempts },
      };
    }
    return {
      ok: true,
      command: best.command,
      version: best.version,
      versionText: best.version.raw,
      forwardCompatible: best.version.major > PWSH_BASELINE_MAJOR,
      baseline: `PowerShell ${PWSH_BASELINE_MAJOR} stable`,
      details: { attempts },
    };
  },
  buildLaunch(ctx, detection) {
    return {
      command: detection.command,
      args: [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-STA",
        "-WindowStyle",
        "Hidden",
        "-File",
        path.join(ctx.overlayDir, "overlay.ps1"),
        "-Port",
        String(ctx.port),
        "-ServerPid",
        String(ctx.serverPid),
        "-LogPath",
        ctx.logPath,
      ],
    };
  },
};

// ---------- macOS: built-in osascript (JXA / Cocoa) ----------
const macosJxaAdapter = {
  id: "darwin-jxa-cocoa",
  platform: "darwin",
  priority: 10,
  runtime: "macOS built-in osascript (JXA / Cocoa)",
  baseline: `macOS ${MACOS_BASELINE_MAJOR}+`,
  detect(ctx) {
    const command = ctx.env.QODER_TOKEN_STATUS_OSASCRIPT || "/usr/bin/osascript";
    if (!ctx.probe.exists(command)) return { ok: false, reason: `osascript not found at ${command}` };
    const osText = ctx.probe.output("/usr/bin/sw_vers", ["-productVersion"]);
    const version = parseVersion(osText || "");
    if (!version) return { ok: false, reason: "Unable to determine macOS version via sw_vers." };
    if (!isStableVersion(version)) return { ok: false, reason: `non-stable macOS version ${version.raw}` };
    if (version.major < MACOS_BASELINE_MAJOR) {
      return { ok: false, reason: `macOS ${version.raw} is below the supported baseline (macOS ${MACOS_BASELINE_MAJOR}+).` };
    }
    return {
      ok: true,
      command,
      version,
      versionText: version.raw,
      forwardCompatible: version.major > MACOS_BASELINE_MAJOR,
      baseline: `macOS ${MACOS_BASELINE_MAJOR}+`,
      details: {},
    };
  },
  buildLaunch(ctx, detection) {
    return {
      command: detection.command,
      args: ["-l", "JavaScript", path.join(ctx.overlayDir, "overlay.macos.js"), String(ctx.port), ctx.logPath],
    };
  },
};

// ---------- Linux: Python 3 + GTK 3 (PyGObject) + PangoCairo on X11 ----------
const LINUX_PROBE_SCRIPT = [
  "import json, sys",
  "out = {'python': '%d.%d.%d' % sys.version_info[:3]}",
  "try:",
  "    import gi",
  "    out['gi'] = getattr(gi, '__version__', 'unknown')",
  "    gi.require_version('Gtk', '3.0')",
  "    gi.require_version('Gdk', '3.0')",
  "    gi.require_version('Pango', '1.0')",
  "    gi.require_version('PangoCairo', '1.0')",
  "    from gi.repository import Gtk",
  "    out['gtk'] = '%d.%d.%d' % (Gtk.get_major_version(), Gtk.get_minor_version(), Gtk.get_micro_version())",
  "    gi.require_foreign('cairo')",
  "    import cairo",
  "    out['cairo'] = getattr(cairo, 'version', 'unknown')",
  "    out['ok'] = True",
  "except Exception as error:",
  "    out['error'] = str(error)",
  "    try:",
  "        gi.require_version('Gtk', '4.0')",
  "        from gi.repository import Gtk as Gtk4",
  "        out['gtk4'] = '%d.%d.%d' % (Gtk4.get_major_version(), Gtk4.get_minor_version(), Gtk4.get_micro_version())",
  "    except Exception:",
  "        pass",
  "print(json.dumps(out))",
].join("\n");

const linuxGtk3Adapter = {
  id: "linux-gtk3-x11",
  platform: "linux",
  priority: 10,
  runtime: "Python 3 + GTK 3 (PyGObject) + PangoCairo / X11",
  baseline: `Python >= ${PYTHON_MIN_VERSION.major}.${PYTHON_MIN_VERSION.minor}, GTK >= ${GTK_MIN_VERSION.major}.${GTK_MIN_VERSION.minor}, X11`,
  detect(ctx) {
    const env = ctx.env;
    if (String(env.XDG_SESSION_TYPE || "").toLowerCase() === "wayland" && env.QODER_TOKEN_STATUS_FORCE_X11 !== "1") {
      return {
        ok: false,
        reason: "Wayland session detected; overlay requires X11 (register a future Wayland adapter via registerOverlayAdapter()).",
      };
    }
    if (!env.DISPLAY) return { ok: false, reason: "DISPLAY is not set; an X11 session is required." };
    const command = env.QODER_TOKEN_STATUS_PYTHON || "python3";
    const output = ctx.probe.output(command, ["-c", LINUX_PROBE_SCRIPT]);
    if (!output) return { ok: false, reason: `Python 3 interpreter not usable: ${command}` };
    let info;
    try {
      info = JSON.parse(output.trim());
    } catch {
      return { ok: false, reason: "Python runtime probe returned invalid JSON." };
    }
    const pythonVersion = parseVersion(info.python);
    if (
      !pythonVersion ||
      !isStableVersion(pythonVersion) ||
      compareVersions(pythonVersion, PYTHON_MIN_VERSION) < 0
    ) {
      return {
        ok: false,
        reason: `Python ${info.python || "unknown"} is below the supported baseline (${PYTHON_MIN_VERSION.major}.${PYTHON_MIN_VERSION.minor}+).`,
      };
    }
    if (!info.ok) {
      const gtk4Note = info.gtk4
        ? ` GTK ${info.gtk4} detected; register a future GTK 4 adapter via registerOverlayAdapter().`
        : "";
      return {
        ok: false,
        reason: `GTK 3 / PyGObject / pycairo unavailable (${info.error || "probe failed"}).${gtk4Note}`,
      };
    }
    const gtkVersion = parseVersion(info.gtk);
    if (!gtkVersion || gtkVersion.major !== GTK_MIN_VERSION.major || compareVersions(gtkVersion, GTK_MIN_VERSION) < 0) {
      return {
        ok: false,
        reason: `GTK ${info.gtk || "unknown"} is below the supported baseline (GTK ${GTK_MIN_VERSION.major}.${GTK_MIN_VERSION.minor}+).`,
      };
    }
    const newerPython = compareVersions(pythonVersion, PYTHON_VALIDATED_VERSION) > 0;
    const newerGtk = gtkVersion.minor > GTK_MIN_VERSION.minor || gtkVersion.major > GTK_MIN_VERSION.major;
    return {
      ok: true,
      command,
      version: pythonVersion,
      versionText: info.python,
      forwardCompatible: newerPython || newerGtk,
      baseline: `Python >= ${PYTHON_MIN_VERSION.major}.${PYTHON_MIN_VERSION.minor}, GTK >= ${GTK_MIN_VERSION.major}.${GTK_MIN_VERSION.minor}, X11`,
      details: { python: info.python, gtk: info.gtk, cairo: info.cairo || null, gi: info.gi || null },
    };
  },
  buildLaunch(ctx, detection) {
    return {
      command: detection.command,
      args: [path.join(ctx.overlayDir, "overlay.linux.py"), "--port", String(ctx.port), "--parent-pid", String(ctx.serverPid), "--log", ctx.logPath],
    };
  },
};

registerOverlayAdapter(windowsPwshAdapter);
registerOverlayAdapter(macosJxaAdapter);
registerOverlayAdapter(linuxGtk3Adapter);

export function resolveOverlay(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const port = Number(options.port) || 47821;
  const logPath = options.logPath || "";
  const overlayDir = options.overlayDir || DEFAULT_OVERLAY_DIR;
  const ctx = { platform, env, port, logPath, overlayDir, serverPid: options.serverPid || process.pid };
  ctx.probe = options.probe || createDefaultProbe(ctx);
  const attempts = [];
  const candidates = registry.filter((adapter) => adapter.platform === platform);
  for (const adapter of candidates) {
    let detection;
    try {
      detection = adapter.detect(ctx);
    } catch (error) {
      detection = { ok: false, reason: String(error && error.message ? error.message : error) };
    }
    if (!detection || !detection.ok) {
      attempts.push({
        adapterId: adapter.id,
        runtime: adapter.runtime,
        ok: false,
        reason: (detection && detection.reason) || "unavailable",
        details: (detection && detection.details) || null,
      });
      continue;
    }
    const launch = adapter.buildLaunch(ctx, detection);
    return {
      ok: true,
      adapterId: adapter.id,
      runtime: adapter.runtime,
      baseline: detection.baseline || adapter.baseline || null,
      version: detection.versionText || (detection.version && detection.version.raw) || null,
      forwardCompatible: Boolean(detection.forwardCompatible),
      details: detection.details || null,
      command: launch.command,
      args: launch.args,
      attempts,
    };
  }
  return {
    ok: false,
    platform,
    reason: candidates.length
      ? attempts[attempts.length - 1].reason
      : `No overlay adapter registered for platform ${platform}.`,
    attempts,
  };
}
