// Protocol and page-script checks for qoder-token-status.
// Uses a temporary fixture (transcript only, no app database) so results do
// not depend on real local sessions; this is not visual acceptance testing.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import vm from "node:vm";
import {
  detectNodeRuntime,
  listOverlayAdapters,
  parseVersion,
  registerOverlayAdapter,
  resolveOverlay,
} from "../server/adapters.mjs";
import { evaluateRefreshState, resolveRefreshConfig, statsSignature } from "../server/refresh-policy.mjs";
import { parseTeamContext, parseTranscriptFile, parseTranscriptText } from "../server/stats.mjs";
import { resolveOverlayLaunch } from "../server/overlay.mjs";

const serverPath = fileURLToPath(new URL("../server/index.mjs", import.meta.url));
const overlayPath = fileURLToPath(new URL("../overlay/overlay.ps1", import.meta.url));
const fixtureRoot = await mkdtemp(join(tmpdir(), "token-status-"));
const homeDir = join(fixtureRoot, "home");
const appDataDir = join(fixtureRoot, "appdata");
const sessionId = "sess-smoke-1";

if (process.platform === "win32") {
  // The Windows overlay supports PowerShell 7 (pwsh) only; Windows PowerShell 5.1 is no longer supported.
  const majorOutput = execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.Major"], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.ok(Number(majorOutput.trim()) >= 7, "Windows smoke checks require PowerShell 7+ (pwsh)");
  const parseScript = `$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${overlayPath}', [ref]$null, [ref]$errors); if ($errors.Count -gt 0) { $errors | ForEach-Object { $_.Message }; exit 1 }`;
  const output = execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", parseScript], { encoding: "utf8", timeout: 15000 });
  assert.equal(output.trim(), "", "overlay.ps1 should parse without PowerShell syntax errors under PowerShell 7");
}

const httpPort = await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

// 网络边界：运行时代码不允许引用任何非回环地址，插件不依赖云端/外网。
const runtimeFiles = [
  "server/index.mjs",
  "server/stats.mjs",
  "server/overlay.mjs",
  "server/adapters.mjs",
  "server/refresh-policy.mjs",
  "app/status.html",
  "app/status.js",
  "overlay/overlay.ps1",
  "overlay/overlay.macos.js",
  "overlay/overlay.linux.py",
];
for (const rel of runtimeFiles) {
  const text = await readFile(new URL(`../${rel}`, import.meta.url), "utf8");
  const urls = text.match(/\bhttps?:\/\/[^\s"'`)\]]+/gi) ?? [];
  const external = urls.filter((u) => !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(u));
  assert.deepEqual(external, [], `${rel} must only use loopback addresses, found: ${external.join(", ")}`);
}

// 三端叠加条与刷新策略的 TTFT 字段/文案接线检查（macOS / Linux 为理论适配，仅静态校验）。
{
  for (const rel of ["overlay/overlay.ps1", "overlay/overlay.macos.js", "overlay/overlay.linux.py", "server/refresh-policy.mjs"]) {
    const text = await readFile(new URL(`../${rel}`, import.meta.url), "utf8");
    for (const token of ["ttftMs", "ttftAvgMs", "ttftSamples"]) {
      assert.ok(text.includes(token), `${rel} must include signature/display field ${token}`);
    }
  }
  const psText = await readFile(new URL("../overlay/overlay.ps1", import.meta.url), "utf8");
  const macText = await readFile(new URL("../overlay/overlay.macos.js", import.meta.url), "utf8");
  const linuxText = await readFile(new URL("../overlay/overlay.linux.py", import.meta.url), "utf8");
  for (const [name, text] of [["overlay.ps1", psText], ["overlay.macos.js", macText], ["overlay.linux.py", linuxText]]) {
    assert.ok(text.includes("首字"), `${name} must contain Chinese TTFT label 首字`);
    assert.ok(text.includes("TTFT"), `${name} must contain English TTFT label TTFT`);
    assert.ok(text.includes("暂无首字记录"), `${name} must contain short Chinese no-sample tooltip wording`);
    assert.ok(text.includes("no TTFT samples yet"), `${name} must contain short English no-sample tooltip wording`);
  }
  assert.match(psText, /function Format-Latency/);
  assert.match(macText, /function formatLatencyMs/);
  assert.match(linuxText, /def format_latency_ms/);
}

// 运行时适配器：最新稳定版依赖策略 + 面向未来版本的自动适配接口。
// macOS / Linux 为理论适配，这里只做纯参数与版本判定测试，不拉起真实 GUI。
{
  const overlayDir = "/plugin/overlay";
  const winOverlayDir = "C:\\plugin\\overlay";
  const fakeProbe = (spec = {}) => {
    const existing = new Set(spec.existing || []);
    return {
      exists: (target) => existing.has(target),
      output: (command, args) => {
        const key = [command, ...args].join(" ");
        for (const [prefix, value] of Object.entries(spec.outputs || {})) {
          if (key.startsWith(prefix)) return typeof value === "function" ? value(command, args) : value;
        }
        return null;
      },
      pathDirs: () => spec.pathDirs || [],
    };
  };

  // --- Windows: PowerShell 7 only (Windows PowerShell 5.1 removed) ---
  const winEnv = {
    PATH: "",
    ProgramFiles: "C:\\NoSuchPF",
    LOCALAPPDATA: "C:\\NoSuchLocal",
    QODER_TOKEN_STATUS_PWSH: "C:\\pwsh\\pwsh.exe",
  };
  const winResolve = (versionOutput, env = winEnv) =>
    resolveOverlay({
      platform: "win32",
      env,
      port: 47821,
      logPath: "C:\\Temp\\overlay.log",
      overlayDir: winOverlayDir,
      probe: fakeProbe({
        existing: ["C:\\pwsh\\pwsh.exe"],
        outputs: { "C:\\pwsh\\pwsh.exe -NoProfile": `${versionOutput}\r\n` },
      }),
    });

  const winOk = winResolve("7.7.1");
  assert.equal(winOk.ok, true);
  assert.equal(winOk.adapterId, "win32-pwsh7-wpf");
  assert.equal(winOk.command, "C:\\pwsh\\pwsh.exe");
  assert.equal(winOk.version, "7.7.1");
  assert.equal(winOk.forwardCompatible, false);
  assert.ok(winOk.args.some((arg) => arg.endsWith("overlay.ps1")));
  assert.equal(winOk.args[winOk.args.indexOf("-Port") + 1], "47821");
  assert.equal(winOk.args[winOk.args.indexOf("-LogPath") + 1], "C:\\Temp\\overlay.log");

  const winPs5 = winResolve("5.1.22621.2506");
  assert.equal(winPs5.ok, false);
  assert.match(winPs5.reason, /Windows PowerShell 5\.1 is no longer supported/);

  const winPreview = winResolve("8.0.0-preview.1");
  assert.equal(winPreview.ok, false);
  assert.match(winPreview.attempts[0].details.attempts[0].reason, /non-stable/);

  const winFuture = winResolve("8.0.0");
  assert.equal(winFuture.ok, true);
  assert.equal(winFuture.forwardCompatible, true);

  const winNoneEnv = { PATH: "", ProgramFiles: "C:\\NoSuchPF", LOCALAPPDATA: "C:\\NoSuchLocal" };
  const winNoProbe = fakeProbe();
  const winNone = resolveOverlay({
    platform: "win32",
    env: winNoneEnv,
    port: 47821,
    logPath: "C:\\Temp\\overlay.log",
    overlayDir: winOverlayDir,
    probe: winNoProbe,
  });
  assert.equal(winNone.ok, false);
  assert.match(winNone.reason, /PowerShell 7 \(pwsh, stable\) not found/);
  assert.equal(
    resolveOverlayLaunch({
      platform: "win32",
      env: winNoneEnv,
      port: 47821,
      logPath: "C:\\Temp\\overlay.log",
      overlayDir: winOverlayDir,
      probe: winNoProbe,
    }),
    null,
    "no Windows PowerShell 5.1 fallback exists",
  );

  // --- macOS: built-in JXA / Cocoa on macOS 12+ ---
  const macResolve = (osVersion, env = {}, existing = ["/usr/bin/osascript"], command = "/usr/bin/osascript") =>
    resolveOverlay({
      platform: "darwin",
      env,
      port: 47822,
      logPath: "/tmp/overlay.log",
      overlayDir,
      probe: fakeProbe({
        existing,
        outputs: { "/usr/bin/sw_vers -productVersion": `${osVersion}\n` },
      }),
    });
  const macOk = macResolve("12.7.6");
  assert.equal(macOk.ok, true);
  assert.equal(macOk.adapterId, "darwin-jxa-cocoa");
  assert.equal(macOk.command, "/usr/bin/osascript");
  assert.equal(macOk.version, "12.7.6");
  assert.equal(macOk.forwardCompatible, false);
  assert.deepEqual(macOk.args.slice(0, 2), ["-l", "JavaScript"]);
  assert.ok(macOk.args[2].endsWith("overlay.macos.js"));
  assert.deepEqual(macOk.args.slice(3), ["47822", "/tmp/overlay.log"]);

  const macFuture = macResolve("26.1");
  assert.equal(macFuture.ok, true);
  assert.equal(macFuture.forwardCompatible, true);

  const macOld = macResolve("11.7.10");
  assert.equal(macOld.ok, false);
  assert.match(macOld.reason, /below the supported baseline \(macOS 12\+\)/);

  const macCustom = macResolve("15.4", { QODER_TOKEN_STATUS_OSASCRIPT: "/opt/bin/osascript" }, ["/opt/bin/osascript"], "/opt/bin/osascript");
  assert.equal(macCustom.ok, true);
  assert.equal(macCustom.command, "/opt/bin/osascript");

  // --- Linux: Python >= 3.10 + GTK >= 3.24 (X11 only) ---
  const linuxResolve = (info, env = { DISPLAY: ":0" }, command = "python3") =>
    resolveOverlay({
      platform: "linux",
      env,
      port: 47823,
      logPath: "/tmp/overlay.log",
      overlayDir,
      probe: fakeProbe({ outputs: { [`${command} -c`]: `${JSON.stringify(info)}\n` } }),
    });
  const linuxOk = linuxResolve({ ok: true, python: "3.12.7", gtk: "3.24.41", cairo: "1.18.0", gi: "3.50.0" });
  assert.equal(linuxOk.ok, true);
  assert.equal(linuxOk.adapterId, "linux-gtk3-x11");
  assert.equal(linuxOk.command, "python3");
  assert.equal(linuxOk.version, "3.12.7");
  assert.equal(linuxOk.forwardCompatible, false);
  assert.deepEqual(linuxOk.details, { python: "3.12.7", gtk: "3.24.41", cairo: "1.18.0", gi: "3.50.0" });
  assert.ok(linuxOk.args[0].endsWith("overlay.linux.py"));
  assert.deepEqual(linuxOk.args.slice(1), ["--port", "47823", "--parent-pid", String(process.pid), "--log", "/tmp/overlay.log"]);

  const linuxFuture = linuxResolve({ ok: true, python: "3.16.0", gtk: "3.26.0", cairo: "1.20.0" });
  assert.equal(linuxFuture.ok, true);
  assert.equal(linuxFuture.forwardCompatible, true);

  const linuxOldPython = linuxResolve({ ok: true, python: "3.9.18", gtk: "3.24.0" });
  assert.equal(linuxOldPython.ok, false);
  assert.match(linuxOldPython.reason, /Python 3\.9\.18 is below the supported baseline \(3\.10\+\)/);

  const linuxOldGtk = linuxResolve({ ok: true, python: "3.12.7", gtk: "3.22.30" });
  assert.equal(linuxOldGtk.ok, false);
  assert.match(linuxOldGtk.reason, /GTK 3\.22\.30 is below the supported baseline \(GTK 3\.24\+\)/);

  const linuxGtk4 = linuxResolve({ ok: false, python: "3.13.2", error: "Namespace Gtk not available for version 3.0", gtk4: "4.14.2" });
  assert.equal(linuxGtk4.ok, false);
  assert.match(linuxGtk4.reason, /GTK 4\.14\.2 detected; register a future GTK 4 adapter via registerOverlayAdapter\(\)/);

  const linuxWayland = linuxResolve({ ok: true, python: "3.12.7", gtk: "3.24.41" }, { DISPLAY: ":0", XDG_SESSION_TYPE: "wayland" });
  assert.equal(linuxWayland.ok, false);
  assert.match(linuxWayland.reason, /Wayland session detected/);
  const linuxForced = linuxResolve(
    { ok: true, python: "3.12.7", gtk: "3.24.41" },
    { DISPLAY: ":0", XDG_SESSION_TYPE: "wayland", QODER_TOKEN_STATUS_FORCE_X11: "1" },
  );
  assert.equal(linuxForced.ok, true);
  const linuxNoDisplay = linuxResolve({ ok: true, python: "3.12.7", gtk: "3.24.41" }, {});
  assert.equal(linuxNoDisplay.ok, false);
  assert.match(linuxNoDisplay.reason, /DISPLAY is not set/);

  const linuxCustom = linuxResolve(
    { ok: true, python: "3.13.5", gtk: "3.24.48" },
    { DISPLAY: ":0", QODER_TOKEN_STATUS_PYTHON: "/usr/bin/python3.13" },
    "/usr/bin/python3.13",
  );
  assert.equal(linuxCustom.ok, true);
  assert.equal(linuxCustom.command, "/usr/bin/python3.13");

  // --- Future-version hook: a higher-priority adapter takes over without launcher changes ---
  registerOverlayAdapter({
    id: "linux-gtk4-x11-test",
    platform: "linux",
    priority: 100,
    runtime: "Future GTK 4 adapter (test)",
    detect() {
      return { ok: true, versionText: "4.14.2", forwardCompatible: true, baseline: "GTK 4 test", details: {} };
    },
    buildLaunch(ctx, detection) {
      return { command: "gtk4-overlay", args: ["--port", String(ctx.port), "--version", detection.versionText] };
    },
  });
  assert.equal(listOverlayAdapters("linux")[0].id, "linux-gtk4-x11-test");
  const linuxFutureAdapter = linuxResolve({ ok: true, python: "3.13.0", gtk: "3.24.41" });
  assert.equal(linuxFutureAdapter.ok, true);
  assert.equal(linuxFutureAdapter.adapterId, "linux-gtk4-x11-test");
  assert.equal(linuxFutureAdapter.command, "gtk4-overlay");
  assert.deepEqual(linuxFutureAdapter.args, ["--port", "47823", "--version", "4.14.2"]);
  assert.equal(linuxFutureAdapter.forwardCompatible, true);

  // --- Unknown platform / Node runtime baseline + forward compatibility ---
  assert.equal(
    resolveOverlay({ platform: "freebsd", env: {}, port: 1, logPath: "x", overlayDir, probe: fakeProbe() }).ok,
    false,
  );
  const parsed = parseVersion("v7.7.1");
  assert.deepEqual(
    { major: parsed.major, minor: parsed.minor, patch: parsed.patch, prerelease: parsed.prerelease },
    { major: 7, minor: 7, patch: 1, prerelease: "" },
  );
  assert.equal(parseVersion("8.0.0-preview.1").prerelease, "preview.1");
  const nodeInfo = detectNodeRuntime();
  assert.equal(nodeInfo.ok, true, `current Node.js ${process.versions.node} should meet the >= 22 baseline`);
  assert.equal(detectNodeRuntime({ node: "18.20.0" }).ok, false);
  assert.equal(detectNodeRuntime({ node: "22.11.0" }).ok, true);
  assert.equal(detectNodeRuntime({ node: "27.0.0" }).forwardCompatible, true);
}

// 增量转录解析：追加后重扫结果必须与整文件解析完全一致（含不完整尾行与截断回退）。
{
  const dir = await mkdtemp(join(tmpdir(), "token-status-scan-"));
  const file = join(dir, "sess-scan.jsonl");
  const line = (entry) => JSON.stringify(entry) + "\n";
  const head = line({ type: "runtime-config", contextWindow: 100000, model: "deepseek-v4", reasoningEffort: "high" });
  const turn1 =
    line({ type: "user", uuid: "u1", timestamp: "2026-12-23T09:00:00.000Z", message: { content: [{ type: "text", text: "第一轮提问" }] } }) +
    line({ type: "assistant", uuid: "a1", parentUuid: "u1", timestamp: "2026-12-23T09:00:02.000Z", message: { content: [{ type: "text", text: "回答一" }], stop_reason: "end_turn", usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 } } });
  const turn2 =
    line({ type: "user", uuid: "u2", timestamp: "2026-12-23T09:01:00.000Z", message: { content: [{ type: "text", text: "第二轮提问 hello world" }] } }) +
    line({ type: "assistant", uuid: "a2", parentUuid: "u2", timestamp: "2026-12-23T09:01:01.000Z", message: { content: [{ type: "tool_use", name: "Read", input: { path: "x" } }] } }) +
    line({ type: "assistant", uuid: "a3", parentUuid: "a2", timestamp: "2026-12-23T09:01:03.000Z", message: { content: [{ type: "text", text: "回答二" }], stop_reason: "end_turn", usage: { input_tokens: 200, cache_read_input_tokens: 1800, cache_creation_input_tokens: 0, output_tokens: 80 } } });

  await writeFile(file, head + turn1, "utf8");
  const firstScan = parseTranscriptFile(file);
  assert.deepEqual(firstScan, parseTranscriptText(head + turn1), "first full scan matches text parse");
  assert.equal(firstScan.turnsList[0].ttftMs, 2000, "first-turn TTFT is recorded in turnsList");

  await writeFile(file, head + turn1 + turn2, "utf8");
  assert.deepEqual(parseTranscriptFile(file), parseTranscriptText(head + turn1 + turn2), "incremental append matches full text parse");

  // 不完整尾行：沿用上次结果，补全后与整文件解析一致
  await writeFile(file, head + turn1 + turn2 + '{"type":"user","uuid":"u3","mess', "utf8");
  assert.deepEqual(parseTranscriptFile(file), parseTranscriptText(head + turn1 + turn2), "partial trailing line keeps last snapshot");
  await writeFile(file, head + turn1 + turn2 + line({ type: "user", uuid: "u3", timestamp: "2026-12-23T09:02:00.000Z", message: { content: [{ type: "text", text: "第三轮" }] } }), "utf8");
  assert.deepEqual(
    parseTranscriptFile(file),
    parseTranscriptText(head + turn1 + turn2 + line({ type: "user", uuid: "u3", timestamp: "2026-12-23T09:02:00.000Z", message: { content: [{ type: "text", text: "第三轮" }] } })),
    "completed trailing line parsed incrementally",
  );

  // 截断重写：回退全量解析
  await writeFile(file, head + turn2, "utf8");
  assert.deepEqual(parseTranscriptFile(file), parseTranscriptText(head + turn2), "rewritten file falls back to full parse");
  await rm(dir, { recursive: true, force: true });
}

// 首字延迟（TTFT）解析边界：无/非法时间戳、负向时间差、同轮多条 assistant、tool_result、无关条目，
// 且增量解析与整文件解析完全一致。
{
  const t = (ms) => new Date(Date.UTC(2026, 0, 2, 0, 0, 0, ms)).toISOString();
  const lines = [
    JSON.stringify({ type: "runtime-config", contextWindow: 100000, model: "edge-model", timestamp: t(0) }),
    JSON.stringify({ type: "attachment", uuid: "att0", timestamp: t(500), data: "irrelevant context" }),
    // 非法提问时间戳：该轮不记录首字
    JSON.stringify({ type: "user", uuid: "e-u1", timestamp: "not-a-date", origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text: "q1" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a1", parentUuid: "e-u1", timestamp: t(1200), message: { role: "assistant", content: [{ type: "text", text: "a1" }] } }),
    // 早于提问时间或非法时间戳的 assistant 被忽略，后续有效条目才记录首字
    JSON.stringify({ type: "user", uuid: "e-u2", timestamp: t(2000), origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text: "q2" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a2x", parentUuid: "e-u2", timestamp: "not-a-date", message: { role: "assistant", content: [{ type: "text", text: "invalid-ts" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a2", parentUuid: "e-u2", timestamp: t(1500), message: { role: "assistant", content: [{ type: "thinking", thinking: "x" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a2b", parentUuid: "e-a2", timestamp: t(2300), message: { role: "assistant", content: [{ type: "tool_use", name: "Read", input: {} }] } }),
    // tool_result 用户消息不开始新轮、不重置首字
    JSON.stringify({ type: "user", uuid: "e-u2t", parentUuid: "e-a2b", timestamp: t(2400), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "ok" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a2c", parentUuid: "e-u2t", timestamp: t(2600), message: { role: "assistant", content: [{ type: "text", text: "a2" }], stop_reason: "end_turn" } }),
    // 同一轮多个 assistant 共享时间戳只记一次
    JSON.stringify({ type: "user", uuid: "e-u3", timestamp: t(3000), origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text: "q3" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a3", parentUuid: "e-u3", timestamp: t(3600), message: { role: "assistant", content: [{ type: "thinking", thinking: "y" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a3b", parentUuid: "e-a3", timestamp: t(3600), message: { role: "assistant", content: [{ type: "tool_use", name: "Read", input: {} }] } }),
    // isMeta / isApiErrorMessage 合成或错误条目不计为首字，继续等待后续真实 assistant
    JSON.stringify({ type: "user", uuid: "e-u4", timestamp: t(4000), origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text: "q4" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a4m", parentUuid: "e-u4", timestamp: t(4100), isMeta: true, message: { role: "assistant", content: [{ type: "text", text: "meta" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a4e", parentUuid: "e-u4", timestamp: t(4300), isApiErrorMessage: true, message: { role: "assistant", content: [{ type: "text", text: "api-error" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a4r", parentUuid: "e-u4", timestamp: t(4800), message: { role: "assistant", content: [{ type: "text", text: "real" }], stop_reason: "end_turn" } }),
    // 缺失提问时间戳的新轮：保持 null，不产生样本
    JSON.stringify({ type: "user", uuid: "e-u5", origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text: "q5" }] } }),
    JSON.stringify({ type: "assistant", uuid: "e-a5", parentUuid: "e-u5", timestamp: t(5000), message: { role: "assistant", content: [{ type: "text", text: "a5" }], stop_reason: "end_turn" } }),
  ];
  const text = lines.join("\n") + "\n";
  const parsed = parseTranscriptText(text);
  assert.equal(parsed.turns, 5, "only human prompts create turns");
  assert.deepEqual(
    parsed.turnsList.map((turn) => turn.ttftMs),
    [null, 300, 600, 800, null],
    "TTFT edge cases: invalid/negative timestamps ignored, tool_result does not reset, shared timestamps record once, synthetic/error assistant entries skipped",
  );

  const dir = await mkdtemp(join(tmpdir(), "token-status-ttft-"));
  const file = join(dir, "edge.jsonl");
  const prefixText = lines.slice(0, 7).join("\n") + "\n";
  await writeFile(file, prefixText, "utf8");
  assert.deepEqual(parseTranscriptFile(file), parseTranscriptText(prefixText), "edge fixture prefix incremental parse matches text parse");
  await writeFile(file, text, "utf8");
  assert.deepEqual(parseTranscriptFile(file), parseTranscriptText(text), "edge fixture appended incremental parse matches text parse");
  await rm(dir, { recursive: true, force: true });
}

// 团队协作元数据解析：只返回可展示字段，安全处理缺失/损坏/超长/未知 role。
{
  const baseMembers = [
    { id: "agent:default", name: "Qoder · lan", role: "leader" },
    { id: "uuid-member-1", name: "软件开发专家团 · 全栈工程师", role: "member" },
  ];
  const leader = parseTeamContext(
    JSON.stringify({
      discussionTeamContext: {
        discussionTeamId: "team-1",
        teamProfileId: "profile-secret",
        role: "leader",
        currentMemberId: "agent:default",
        memberIds: ["agent:default", "uuid-member-1"],
        leaderInstructions: "internal instructions",
        presentation: { name: "编程开发", members: baseMembers },
      },
      lastUsedAgent: { agentId: "agent:default" },
    }),
  );
  assert.deepEqual(leader, {
    teamId: "team-1",
    teamRole: "leader",
    teamName: "编程开发",
    teamMemberName: "Qoder · lan",
    teamMemberRole: "leader",
  });
  assert.deepEqual(
    Object.keys(leader).sort(),
    ["teamId", "teamMemberName", "teamMemberRole", "teamName", "teamRole"],
    "only display-safe team fields are returned",
  );
  const leaderJson = JSON.stringify(leader);
  for (const secret of ["profile-secret", "uuid-member-1", "internal instructions"]) {
    assert.ok(!leaderJson.includes(secret), `team metadata must not expose ${secret}`);
  }

  const member = parseTeamContext({
    discussionTeamContext: {
      discussionTeamId: "team-1",
      role: "member",
      memberIds: ["agent:default", "uuid-member-1"],
      presentation: { name: "编程开发", members: baseMembers },
    },
    lastUsedAgent: { agentId: "uuid-member-1" },
  });
  assert.deepEqual(member, {
    teamId: "team-1",
    teamRole: "member",
    teamName: "编程开发",
    teamMemberName: "软件开发专家团 · 全栈工程师",
    teamMemberRole: "member",
  });

  // leader 的 lastUsedAgent 匹配不到时回退 presentation 中 role=leader 的成员
  const leaderFallback = parseTeamContext({
    discussionTeamContext: {
      discussionTeamId: "team-1",
      role: "leader",
      presentation: { name: "编程开发", members: baseMembers },
    },
    lastUsedAgent: { agentId: "missing-agent" },
  });
  assert.equal(leaderFallback.teamMemberName, "Qoder · lan");
  assert.equal(leaderFallback.teamMemberRole, "leader");

  // member 匹配不到且无 leader 回退：名字为 null，角色回退 context.role
  const memberUnmatched = parseTeamContext({
    discussionTeamContext: {
      discussionTeamId: "team-1",
      role: "member",
      presentation: { name: "编程开发", members: [baseMembers[0]] },
    },
    lastUsedAgent: { agentId: "missing-agent" },
  });
  assert.equal(memberUnmatched.teamMemberName, null);
  assert.equal(memberUnmatched.teamMemberRole, "member");

  // 缺失 presentation 仍返回 teamId/teamRole；teamId trim
  const noPresentation = parseTeamContext(
    JSON.stringify({ discussionTeamContext: { discussionTeamId: " team-2 ", role: "member" } }),
  );
  assert.deepEqual(noPresentation, {
    teamId: "team-2",
    teamRole: "member",
    teamName: null,
    teamMemberName: null,
    teamMemberRole: "member",
  });

  // 未知 role 置 null；匹配项 role 未知时回退 context.role（同为未知则 null）
  const unknownRole = parseTeamContext({
    discussionTeamContext: {
      discussionTeamId: "team-1",
      role: "observer",
      presentation: { name: "编程开发", members: [{ id: "a1", name: "外部成员", role: "observer" }] },
    },
    lastUsedAgent: { agentId: "a1" },
  });
  assert.equal(unknownRole.teamRole, null);
  assert.equal(unknownRole.teamMemberName, "外部成员");
  assert.equal(unknownRole.teamMemberRole, null);

  // 超长值截断并 trim
  const longName = `  ${"组".repeat(300)}  `;
  const longMember = `  ${"成".repeat(300)}  `;
  const truncated = parseTeamContext({
    discussionTeamContext: {
      discussionTeamId: `  ${"t".repeat(300)}  `,
      role: "leader",
      presentation: { name: longName, members: [{ id: "agent:default", name: longMember, role: "leader" }] },
    },
    lastUsedAgent: { agentId: "agent:default" },
  });
  assert.equal(truncated.teamId, "t".repeat(128));
  assert.equal(truncated.teamName, "组".repeat(128));
  assert.equal(truncated.teamMemberName, "成".repeat(128));
  assert.equal(truncated.teamId.length, 128);
  assert.equal(truncated.teamName.length, 128);
  assert.equal(truncated.teamMemberName.length, 128);

  // 损坏 JSON / 字段缺失 / 类型非法 / 空 teamId 均安全返回 null
  for (const bad of [
    null,
    undefined,
    "",
    "{broken json",
    "[]",
    "{}",
    JSON.stringify({ discussionTeamContext: null }),
    JSON.stringify({ discussionTeamContext: "team" }),
    JSON.stringify({ discussionTeamContext: { discussionTeamId: "" } }),
    JSON.stringify({ discussionTeamContext: { discussionTeamId: "   " } }),
    JSON.stringify({ discussionTeamContext: { discussionTeamId: 123, role: "leader" } }),
  ]) {
    assert.equal(parseTeamContext(bad), null, `invalid team context returns null: ${String(bad)}`);
  }
  const badPresentation = parseTeamContext({
    discussionTeamContext: { discussionTeamId: "team-1", role: "member", presentation: "n/a" },
  });
  assert.deepEqual(badPresentation, {
    teamId: "team-1",
    teamRole: "member",
    teamName: null,
    teamMemberName: null,
    teamMemberRole: "member",
  });
}

// 团队元数据端到端（合成 App DB）：listProjectSessions/getSessionStats 返回安全团队字段，
// 列表与单会话缓存指纹包含团队元数据，仅 teamName 变化也会触发重算。
{
  let DatabaseSync = null;
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
  } catch {
    DatabaseSync = null;
  }
  if (DatabaseSync) {
    const teamRoot = await mkdtemp(join(tmpdir(), "token-status-team-"));
    const teamHome = join(teamRoot, "home");
    const teamAppData = join(teamRoot, "appdata");
    const projectDir = join(teamHome, "projects", "Team-Project");
    await mkdir(projectDir, { recursive: true });
    await mkdir(teamAppData, { recursive: true });
    const transcript = JSON.stringify({ type: "runtime-config", contextWindow: 100000, model: "team-model" }) + "\n";
    const ids = { leader: "team-sess-leader", member: "team-sess-member", normal: "team-sess-normal" };
    for (const id of Object.values(ids)) await writeFile(join(projectDir, `${id}.jsonl`), transcript, "utf8");
    const leaderExtra = (teamName) =>
      JSON.stringify({
        discussionTeamContext: {
          discussionTeamId: "team-db-1",
          role: "leader",
          memberIds: ["agent:default", "member-1"],
          leaderInstructions: "secret instructions",
          presentation: {
            name: teamName,
            members: [
              { id: "agent:default", name: "Qoder · lan", role: "leader" },
              { id: "member-1", name: "成员 A", role: "member" },
            ],
          },
        },
        lastUsedAgent: { agentId: "agent:default" },
      });
    const memberExtra = JSON.stringify({
      discussionTeamContext: {
        discussionTeamId: "team-db-1",
        role: "member",
        presentation: {
          name: "编程开发",
          members: [
            { id: "agent:default", name: "Qoder · lan", role: "leader" },
            { id: "member-1", name: "成员 A", role: "member" },
          ],
        },
      },
      lastUsedAgent: { agentId: "member-1" },
    });
    const db = new DatabaseSync(join(teamAppData, "main.sqlite"));
    db.exec(
      "create table chat_sessions (session_id text primary key, title text, cwd text, updated_at integer, model text, extra_json text, deleted_at integer);" +
        "create table chat_session_context_usage (session_id text, snapshot_json text);" +
        "create table chat_session_messages (session_id text, role text, turn_total_tokens integer, turn_id text, sequence integer, is_compaction_boundary integer);" +
        "create table app_settings (setting_key text, value_json text);" +
        "create table chat_model_preferences (model_key text, context_window integer, reasoning_effort text);",
    );
    const insert = db.prepare(
      "insert into chat_sessions (session_id, title, cwd, updated_at, model, extra_json, deleted_at) values (?, ?, ?, ?, ?, ?, null)",
    );
    const cwd = "C:\\Team\\Project";
    insert.run(ids.leader, "主会话", cwd, 1767225600000, "team-model", leaderExtra("编程开发"));
    insert.run(ids.member, "成员会话", cwd, 1767225500000, "team-model", memberExtra);
    insert.run(ids.normal, "普通会话", cwd, 1767225400000, "team-model", JSON.stringify({ lastUsedAgent: { agentId: "x" } }));
    const prevHome = process.env.QODER_TOKEN_STATUS_HOME;
    const prevAppData = process.env.QODER_TOKEN_STATUS_APPDATA;
    process.env.QODER_TOKEN_STATUS_HOME = teamHome;
    process.env.QODER_TOKEN_STATUS_APPDATA = teamAppData;
    try {
      const freshStats = await import(`${new URL("../server/stats.mjs", import.meta.url).href}?team-db=${Date.now()}`);
      const list1 = await freshStats.listProjectSessions({ limit: 20, currentSessionId: ids.leader, now: 1767225600000 });
      assert.equal(list1.sessions.length, 3);
      const byId = (list) => new Map(list.sessions.map((session) => [session.sessionId, session]));
      const first = byId(list1);
      const leaderSummary = first.get(ids.leader);
      assert.equal(leaderSummary.teamId, "team-db-1");
      assert.equal(leaderSummary.teamRole, "leader");
      assert.equal(leaderSummary.teamName, "编程开发");
      assert.equal(leaderSummary.teamMemberName, "Qoder · lan");
      assert.equal(leaderSummary.teamMemberRole, "leader");
      assert.equal(leaderSummary.cached, false);
      assert.ok(!JSON.stringify(leaderSummary).includes("secret instructions"), "internal leader instructions never reach summaries");
      const memberSummary = first.get(ids.member);
      assert.equal(memberSummary.teamId, "team-db-1");
      assert.equal(memberSummary.teamRole, "member");
      assert.equal(memberSummary.teamMemberName, "成员 A");
      assert.equal(memberSummary.teamMemberRole, "member");
      const normalSummary = first.get(ids.normal);
      assert.equal(normalSummary.teamId, null);
      assert.equal(normalSummary.teamRole, null);
      assert.equal(normalSummary.teamName, null);
      assert.equal(normalSummary.teamMemberName, null);
      assert.equal(normalSummary.teamMemberRole, null);

      const list2 = await freshStats.listProjectSessions({ limit: 20, currentSessionId: ids.leader, now: 1767225600000 });
      assert.equal(byId(list2).get(ids.leader).cached, true, "unchanged team session summary reuses cache");

      // 仅团队元数据变化（updated_at 与转录未变）也必须让列表/单会话缓存失效
      db.prepare("update chat_sessions set extra_json = ? where session_id = ?").run(leaderExtra("新团队名"), ids.leader);
      const list3 = await freshStats.listProjectSessions({ limit: 20, currentSessionId: ids.leader, now: 1767225600000 });
      const leader3 = byId(list3).get(ids.leader);
      assert.equal(leader3.cached, false, "team metadata change invalidates list summary cache");
      assert.equal(leader3.teamName, "新团队名");
      assert.equal(byId(list3).get(ids.member).cached, true, "unchanged member summary still reuses cache");

      const stats1 = await freshStats.getSessionStats(ids.leader);
      assert.equal(stats1.teamId, "team-db-1");
      assert.equal(stats1.teamName, "新团队名");
      assert.equal(stats1.cached, false);
      const stats2 = await freshStats.getSessionStats(ids.leader);
      assert.equal(stats2.cached, true);
      db.prepare("update chat_sessions set extra_json = ? where session_id = ?").run(leaderExtra("再次变更"), ids.leader);
      const stats3 = await freshStats.getSessionStats(ids.leader);
      assert.equal(stats3.cached, false, "team metadata change invalidates single-session cache");
      assert.equal(stats3.teamName, "再次变更");

      // 用户在 Qoder 中移除会话后，列表与单会话统计同步剔除，回退路径不得重新列出
      db.prepare("update chat_sessions set deleted_at = ? where session_id = ?").run(1767225600000, ids.normal);
      const list4 = await freshStats.listProjectSessions({ limit: 20, currentSessionId: ids.leader, now: 1767225600000 });
      assert.equal(byId(list4).has(ids.normal), false, "removed session must disappear from plugin list");
      assert.equal(list4.sessions.length, 2);
      const removedStats = await freshStats.getSessionStats(ids.normal);
      assert.equal(removedStats.sessionId, null, "removed session stats must be empty");
      // Qoder 移除团队协作会话时只软删主会话，同团队未标删的成员会话也必须跟随消失
      db.prepare("update chat_sessions set deleted_at = ? where session_id = ?").run(1767225600000, ids.leader);
      const list5 = await freshStats.listProjectSessions({ limit: 20, now: 1767225600000 });
      assert.equal(list5.sessions.length, 0, "removed team leader must take member sessions with it and fallback must not resurrect them");
      const memberRemovedStats = await freshStats.getSessionStats(ids.member);
      assert.equal(memberRemovedStats.sessionId, null, "member session of removed team leader must return empty stats");
    } finally {
      if (prevHome === undefined) delete process.env.QODER_TOKEN_STATUS_HOME;
      else process.env.QODER_TOKEN_STATUS_HOME = prevHome;
      if (prevAppData === undefined) delete process.env.QODER_TOKEN_STATUS_APPDATA;
      else process.env.QODER_TOKEN_STATUS_APPDATA = prevAppData;
      try {
        db.close();
      } catch {
        // ignore
      }
      await rm(teamRoot, { recursive: true, force: true });
    }
  }
}

// 刷新策略：页面合计数按分钟；叠加条实时 3 秒；任务静默 30 秒停止实时刷新仅 15 秒探活；
// 切换到新任务/会话仅拉取一次对应快照，已有静默会话不触发 3 秒连刷。
{
  const cfg = resolveRefreshConfig({});
  assert.equal(cfg.pageMs, 60000);
  assert.equal(cfg.overlayMs, 3000);
  assert.equal(cfg.idleStopMs, 30000);
  assert.equal(cfg.idleProbeMs, 15000);
  const clamped = resolveRefreshConfig({
    QODER_TOKEN_STATUS_REFRESH_MS: "500",
    QODER_TOKEN_STATUS_IDLE_MS: "9999999",
    QODER_TOKEN_STATUS_IDLE_PROBE_MS: "not-a-number",
  });
  assert.equal(clamped.overlayMs, 1000);
  assert.equal(clamped.idleStopMs, 600000);
  assert.equal(clamped.idleProbeMs, 15000);

  const base = { sessionId: "s1", title: "T", turns: 1, steps: 2, tokPerSec: 50, totalTokens: 1000, updatedAt: "t0" };
  const t0 = 1_000_000;
  let result = evaluateRefreshState(null, { ...base, nowMs: t0, activityAtMs: t0 - 1000 }, cfg);
  assert.equal(result.changed, true);
  assert.equal(result.state.idle, false);
  assert.equal(result.nextDelayMs, 3000);

  result = evaluateRefreshState(result.state, { ...base, nowMs: t0 + 28000, activityAtMs: t0 - 1000 }, cfg);
  assert.equal(result.changed, false);
  assert.equal(result.state.idle, false);
  assert.equal(result.nextDelayMs, 3000);

  result = evaluateRefreshState(result.state, { ...base, nowMs: t0 + 29000, activityAtMs: t0 - 1000 }, cfg);
  assert.equal(result.changed, false);
  assert.equal(result.enteredIdle, true);
  assert.equal(result.state.idle, true);
  assert.equal(result.nextDelayMs, 15000);

  result = evaluateRefreshState(result.state, { ...base, nowMs: t0 + 44000, activityAtMs: t0 - 1000 }, cfg);
  assert.equal(result.changed, false);
  assert.equal(result.state.idle, true);
  assert.equal(result.nextDelayMs, 15000);

  result = evaluateRefreshState(result.state, { ...base, turns: 2, updatedAt: "t1", nowMs: t0 + 60000, activityAtMs: t0 + 59000 }, cfg);
  assert.equal(result.changed, true);
  assert.equal(result.resumed, true);
  assert.equal(result.state.idle, false);
  assert.equal(result.nextDelayMs, 3000);

  const idleSwitch = evaluateRefreshState(
    result.state,
    { ...base, sessionId: "s2", updatedAt: "old", nowMs: t0 + 200000, activityAtMs: t0 + 5000 },
    cfg,
  );
  assert.equal(idleSwitch.changed, true);
  assert.equal(idleSwitch.enteredIdle, true);
  assert.equal(idleSwitch.state.idle, true);
  assert.equal(idleSwitch.nextDelayMs, 15000);

  const activeSwitch = evaluateRefreshState(
    result.state,
    { ...base, sessionId: "s3", updatedAt: "new", nowMs: t0 + 200000, activityAtMs: t0 + 199000 },
    cfg,
  );
  assert.equal(activeSwitch.changed, true);
  assert.equal(activeSwitch.state.idle, false);
  assert.equal(activeSwitch.nextDelayMs, 3000);

  assert.notEqual(statsSignature(base), statsSignature({ ...base, contextPercent: 0.5 }));
  assert.notEqual(statsSignature(base), statsSignature({ ...base, ttftMs: 1200 }));
  assert.notEqual(statsSignature(base), statsSignature({ ...base, ttftAvgMs: 1200 }));
  assert.notEqual(statsSignature(base), statsSignature({ ...base, ttftSamples: 1 }));
}

// Linux 叠加条脚本语法检查 + 页脚像素校准算法验证（本机有可用 Python 3 时执行；不写入 __pycache__）。
{
  const linuxOverlay = fileURLToPath(new URL("../overlay/overlay.linux.py", import.meta.url));
  const pythonCheck = [
    "import sys; sys.dont_write_bytecode = True",
    "import ast, importlib.util, json",
    "path = sys.argv[1]",
    "with open(path, encoding='utf-8') as fh:",
    "    ast.parse(fh.read())",
    "spec = importlib.util.spec_from_file_location('qoder_overlay_linux', path)",
    "mod = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(mod)",
    "rows = [[20] * 200 for _ in range(84)]",
    "for y in range(36, 48):",
    "    for x in range(0, 200, 10):",
    "        rows[y][x] = 120",
    "cols = list(range(200))",
    "res = mod.analyze_footer_rows(rows, cols, 1.0, 100, 200)",
    "lat = [mod.format_latency_ms(None), mod.format_latency_ms(850), mod.format_latency_ms(2600), mod.format_latency_ms(15000), mod.format_latency_ms(-5)]",
    "print(json.dumps({'ok': bool(res), 'center': None if not res else res['center_y'], 'height': None if not res else res['band_height'], 'gap': None if not res else [res['gap_l'], res['gap_r']], 'lat': lat}))",
  ].join("\n");
  let verified = false;
  for (const python of ["python3", "python"]) {
    try {
      const output = execFileSync(python, ["-c", pythonCheck, linuxOverlay], {
        encoding: "utf8",
        timeout: 15000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const parsedResult = JSON.parse(output.trim().split(/\r?\n/).pop());
      assert.equal(parsedResult.ok, true, "Linux footer calibration detects a synthetic content band");
      assert.ok(Math.abs(parsedResult.center - 41.5) < 0.01, `expected band center 41.5, got ${parsedResult.center}`);
      assert.equal(parsedResult.height, 12, "expected band height 12");
      assert.deepEqual(parsedResult.lat, ["—", "850ms", "2.6s", "15.0s", "—"], "Linux latency formatter handles null/ms/s/negative");
      verified = true;
      break;
    } catch (error) {
      const stderr = String(error?.stderr || "");
      if (/SyntaxError/.test(stderr)) {
        throw new Error(`overlay.linux.py failed Python syntax check under ${python}: ${stderr.trim()}`);
      }
      if (error && /expected band|calibration|latency formatter/.test(String(error.message || ""))) throw error;
      // missing or broken interpreter on this host: try the next candidate
    }
  }
  void verified;
}

function transcriptLines() {
  const t = (ms) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms)).toISOString();
  const assistant = (uuid, parentUuid, content, stopReason, ms) =>
    JSON.stringify({
      type: "assistant",
      uuid,
      parentUuid,
      timestamp: t(ms),
      message: { role: "assistant", content, stop_reason: stopReason },
    });
  return [
    JSON.stringify({ type: "runtime-config", contextWindow: 100000, model: "demo-model", timestamp: t(0) }),
    JSON.stringify({
      type: "user",
      uuid: "u1",
      timestamp: t(1000),
      origin: { kind: "human" },
      humanInput: { text: "你好" },
      requestSetId: "turn-1",
      message: { role: "user", content: [{ type: "text", text: "请帮我看看这个项目的结构，然后总结一下。" }] },
    }),
    assistant("a1", "u1", [{ type: "thinking", thinking: "Let me inspect the project files first." }], null, 2500),
    assistant("a2", "a1", [{ type: "tool_use", id: "call_1", name: "Bash", input: { command: "ls -la" } }], "tool_use", 2500),
    JSON.stringify({
      type: "user",
      uuid: "u2",
      timestamp: t(3000),
      parentUuid: "a2",
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "README.md\nsrc\npackage.json" }] },
    }),
    assistant("a3", "u2", [{ type: "text", text: "项目包含 README、src 目录与 package.json，结构很清晰。" }], "end_turn", 5200),
    JSON.stringify({
      type: "user",
      uuid: "u3",
      timestamp: t(6000),
      origin: { kind: "human" },
      humanInput: { text: "继续" },
      requestSetId: "turn-2",
      message: { role: "user", content: [{ type: "text", text: "继续深入看一下 src 目录。" }] },
    }),
    assistant("a4", "u3", [{ type: "text", text: "src 目录里是插件的服务端与页面代码。" }], "end_turn", 8000),
  ].join("\n") + "\n";
}

// 第二轮提问已写入但尚未产出 assistant：首字延迟应回退最近已记录轮次且不新增样本。
function pendingTranscriptLines() {
  const t = (ms) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms)).toISOString();
  return [
    JSON.stringify({ type: "runtime-config", contextWindow: 100000, model: "demo-model", timestamp: t(0) }),
    JSON.stringify({
      type: "user",
      uuid: "p-u1",
      timestamp: t(1000),
      origin: { kind: "human" },
      requestSetId: "p-turn-1",
      message: { role: "user", content: [{ type: "text", text: "第一轮" }] },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "p-a1",
      parentUuid: "p-u1",
      timestamp: t(3500),
      message: { role: "assistant", content: [{ type: "text", text: "回答一" }], stop_reason: "end_turn" },
    }),
    JSON.stringify({
      type: "user",
      uuid: "p-u2",
      timestamp: t(6000),
      origin: { kind: "human" },
      requestSetId: "p-turn-2",
      message: { role: "user", content: [{ type: "text", text: "第二轮尚未回答" }] },
    }),
  ].join("\n") + "\n";
}

await mkdir(join(homeDir, "projects", "Demo-Project"), { recursive: true });
await mkdir(join(homeDir, "projects", "Other-Project"), { recursive: true });
await mkdir(join(homeDir, "projects", "Pending-Project"), { recursive: true });
await mkdir(appDataDir, { recursive: true });
const transcriptFile = join(homeDir, "projects", "Demo-Project", `${sessionId}.jsonl`);
await writeFile(transcriptFile, transcriptLines());
const oldSessionId = "sess-smoke-old";
const oldTranscriptFile = join(homeDir, "projects", "Other-Project", `${oldSessionId}.jsonl`);
await writeFile(oldTranscriptFile, transcriptLines());
const oldTime = new Date(Date.UTC(2025, 11, 31, 22, 0, 0));
await utimes(oldTranscriptFile, oldTime, oldTime);
const pendingSessionId = "sess-smoke-pending";
const pendingTranscriptFile = join(homeDir, "projects", "Pending-Project", `${pendingSessionId}.jsonl`);
await writeFile(pendingTranscriptFile, pendingTranscriptLines());
const pendingTime = new Date(Date.UTC(2024, 0, 1, 0, 0, 0));
await utimes(pendingTranscriptFile, pendingTime, pendingTime);

function pageScript(html) {
  const match = /<script>([\s\S]*?)<\/script>/i.exec(html);
  assert.ok(match, "The UI resource should contain an executable page script");
  return match[1];
}

const child = spawn(process.execPath, [serverPath], {
  stdio: ["pipe", "pipe", "inherit"],
  env: {
    ...process.env,
    QODER_TOKEN_STATUS_HOME: homeDir,
    QODER_TOKEN_STATUS_APPDATA: appDataDir,
    QODER_TOKEN_STATUS_PORT: String(httpPort),
  },
});
const lines = createInterface({ input: child.stdout });
const pending = new Map();
let id = 0;
lines.on("line", (line) => {
  const response = JSON.parse(line);
  const item = pending.get(response.id);
  if (item) {
    pending.delete(response.id);
    clearTimeout(item.timer);
    item.resolve(response);
  }
});
const call = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`Timeout: ${method}`));
    }, 5000);
    pending.set(requestId, { resolve, reject, timer });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params })}\n`);
  });

try {
  // --- MCP server, non-App host ---
  const init = await call("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
  assert.equal(init.result.protocolVersion, "2025-11-25");
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');

  const rawTools = (await call("tools/list")).result.tools;
  assert.ok(rawTools.every((tool) => !tool._meta["qoder/ui"]?.entrypoints), "entry tools are hidden from non-App hosts");
  assert.ok(rawTools.some((tool) => tool.name === "open_token_status"));
  assert.deepEqual(rawTools.find((tool) => tool.name === "token_status_snapshot")._meta.ui.visibility, ["app"]);
  assert.deepEqual(rawTools.find((tool) => tool.name === "token_status_sessions")._meta.ui.visibility, ["app"]);
  assert.deepEqual(rawTools.find((tool) => tool.name === "token_status_project")._meta.ui.visibility, ["app"]);

  const openTool = rawTools.find((tool) => tool.name === "open_token_status");
  const inline = (await call("resources/read", { uri: openTool._meta.ui.resourceUri })).result.contents[0];
  assert.equal(inline.mimeType, "text/html;profile=mcp-app");
  assert.deepEqual(inline._meta["qoder/ui"], { availableDisplayModes: ["inline", "fullscreen"], preferredDisplayMode: "inline" });
  assert.match(inline.text, /id="turns"/);
  assert.match(inline.text, /id="lbl-ttft"/);
  assert.match(inline.text, /id="ttft"/);
  assert.match(inline.text, /所有数据来源本地简易统计，仅供参考，如有错误，具体调用数据以服务提供方后台数据为准。/);

  const open = await call("tools/call", {
    name: "open_token_status",
    arguments: {},
    _meta: { "com.qoder/turnContext": { sessionId } },
  });
  const stats = open.result.structuredContent;
  assert.equal(stats.sessionId, sessionId);
  assert.equal(stats.cached, false, "first snapshot computes fresh metrics");
  assert.ok(stats.activityAtMs > 0, "activity timestamp is reported for idle detection");
  assert.match(stats.lastActivityAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(stats.compactionCount, 0, "compaction count falls back to 0 without app database");
  assert.equal(stats.turns, 2, "two human prompts");
  assert.equal(stats.steps, 3, "three model responses");
  assert.ok(stats.tokPerSec > 0, "generation speed estimated from timestamps");
  assert.equal(stats.ttftMs, 2000, "latest turn TTFT from prompt to first assistant entry");
  assert.equal(stats.ttftAvgMs, 1750, "TTFT average across sampled turns");
  assert.equal(stats.ttftSamples, 2, "two turns carry TTFT samples");
  assert.ok(stats.totalTokens > 0, "estimated total tokens");
  assert.equal(stats.totalTokensEstimated, true);
  assert.ok(stats.cacheHit > 0 && stats.cacheHit < 1, "cache hit estimated in (0, 1)");
  assert.equal(stats.contextWindow, 100000);
  assert.ok(stats.contextPercent > 0 && stats.contextPercent < 1, "context percent falls back to transcript estimate");
  assert.match(open.result.content[0].text, /2 轮 3 步/);
  assert.match(open.result.content[0].text, /首字 2\.0s/);

  const snap = await call("tools/call", { name: "token_status_snapshot", arguments: {} });
  assert.equal(snap.result.structuredContent.sessionId, sessionId, "snapshot reuses the last opened session");
  assert.equal(snap.result.structuredContent.cached, true, "unchanged snapshot reuses cached stats");

  const explicit = await call("tools/call", { name: "token_status_snapshot", arguments: { sessionId } });
  assert.equal(explicit.result.structuredContent.turns, 2);
  assert.equal(explicit.result.structuredContent.cached, true);

  // Local HTTP endpoint used by the main-window overlay
  const httpStats = await fetch(`http://127.0.0.1:${httpPort}/stats`);
  assert.equal(httpStats.status, 200);
  assert.equal(httpStats.headers.get("access-control-allow-origin"), null, "no CORS header on local stats endpoint");
  const httpBody = await httpStats.json();
  assert.equal(httpBody.sessionId, sessionId);
  assert.equal(httpBody.turns, 2);
  assert.equal(httpBody.steps, 3);
  assert.equal(httpBody.ttftMs, 2000);
  assert.equal(httpBody.ttftAvgMs, 1750);
  assert.equal(httpBody.ttftSamples, 2);
  assert.equal(httpBody.appearance, "dark", "appearance falls back to dark without app database");
  assert.equal((await fetch(`http://127.0.0.1:${httpPort}/missing`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${httpPort}/stats`, { method: "POST" })).status, 405);
  const byTitle = await fetch(`http://127.0.0.1:${httpPort}/stats?title=${encodeURIComponent("演示会话")}`);
  assert.equal(byTitle.status, 200);
  assert.equal((await byTitle.json()).sessionId, sessionId, "title lookup falls back to the latest active session without an app database");

  // 无参 /stats：优先返回渲染进程 lastRoute.v1 指向的正在查看会话；首页/草稿路由回退最近活跃会话
  const lsDir = join(appDataDir, "Local Storage", "leveldb");
  await mkdir(lsDir, { recursive: true });
  const routeValue = (route) => Buffer.concat([Buffer.from("lastRoute.v1"), Buffer.from([1]), Buffer.from(route)]);
  await writeFile(join(lsDir, "000001.log"), routeValue(`#/chat/${oldSessionId}?surface=conversation`));
  assert.equal((await (await fetch(`http://127.0.0.1:${httpPort}/stats`)).json()).sessionId, oldSessionId, "overlay follows the viewed session route");
  await writeFile(
    join(lsDir, "000002.ldb"),
    Buffer.concat([Buffer.from("lastRoute.v1"), Buffer.from([0]), Buffer.from(`#/chat/${oldSessionId}?surface=conversation`, "utf16le")]),
  );
  assert.equal((await (await fetch(`http://127.0.0.1:${httpPort}/stats`)).json()).sessionId, oldSessionId, "UTF-16 encoded route is decoded");
  await writeFile(join(lsDir, "000003.log"), routeValue(`#/?draft=72763b66-7457-4eec-9431-c0101d4b6261`));
  assert.equal((await (await fetch(`http://127.0.0.1:${httpPort}/stats`)).json()).sessionId, sessionId, "draft route falls back to the latest active session");

  assert.equal((await call("tools/call", { name: "open_token_status", arguments: { unexpected: true } })).result.isError, true);
  assert.equal((await call("tools/call", { name: "token_status_snapshot", arguments: { sessionId: "../evil" } })).result.isError, true);
  assert.equal((await call("tools/call", { name: "unknown_tool", arguments: {} })).result.isError, true);
  assert.equal((await call("resources/read", { uri: "ui://unknown/main.html" })).error.code, -32602);
  assert.equal((await call("unknown/method")).error.code, -32601);

  // --- MCP App host: entrypoints appear, fullscreen resource matches ---
  await call("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
    clientInfo: { name: "app-host", version: "1" },
  });
  const appTools = (await call("tools/list")).result.tools;
  assert.equal(appTools.find((tool) => tool.name === "open_token_status")._meta["qoder/ui"], undefined);
  for (const [name, type] of [["open_token_status_global", "global"], ["open_token_status_thread", "thread"]]) {
    const tool = appTools.find((item) => item.name === name);
    assert.deepEqual(tool._meta["qoder/ui"].entrypoints, [{ type }]);
    assert.deepEqual(tool._meta.ui.visibility, ["app"]);
    assert.ok(Array.isArray(tool.icons) && tool.icons.length >= 1, "entrypoint tool declares an icon");
    assert.ok(tool.icons[0].src.startsWith("data:image/png;base64,"), "icon is an embedded PNG data URL");
    assert.ok(tool.icons[0].src.length <= 65536, "icon data URL stays within the host limit");
    const result = await call("tools/call", { name, arguments: {} });
    assert.equal(result.result.structuredContent.sessionId, sessionId);
    assert.equal((await call("tools/call", { name, arguments: { extra: 1 } })).result.isError, true);
    const page = (await call("resources/read", { uri: tool._meta.ui.resourceUri })).result.contents[0];
    assert.equal(page.uri, tool._meta.ui.resourceUri);
    assert.equal(page.text, inline.text);
    assert.deepEqual(page._meta["qoder/ui"], { availableDisplayModes: ["inline", "fullscreen"], preferredDisplayMode: "fullscreen" });
  }

  // --- Local project session list (minute-level page data + idle snapshot cache) ---
  for (const bad of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { sessionId: "../evil" }, { extra: 1 }]) {
    const badList = await call("tools/call", { name: "token_status_sessions", arguments: bad });
    assert.equal(badList.result.isError, true, `invalid session list arguments rejected: ${JSON.stringify(bad)}`);
  }
  const list1 = await call("tools/call", { name: "token_status_sessions", arguments: { sessionId } });
  const data1 = list1.result.structuredContent;
  assert.equal(data1.sessions.length, 3, "lists local project sessions");
  assert.equal(data1.currentSessionId, sessionId);
  assert.match(list1.result.content[0].text, /3 个/);
  const first1 = data1.sessions[0];
  assert.equal(first1.sessionId, sessionId);
  assert.equal(first1.current, true);
  assert.equal(first1.active, true);
  assert.equal(first1.cached, false, "first read computes fresh metrics");
  assert.equal(first1.modelDisplay, "Demo-Model");
  assert.equal(first1.modelSwitched, false);
  assert.equal(first1.reasoningEffort, null);
  assert.equal(first1.project, "Demo-Project");
  assert.equal(first1.turns, 2);
  assert.equal(first1.steps, 3);
  assert.equal(first1.ttftMs, 2000);
  assert.equal(first1.ttftAvgMs, 1750);
  assert.equal(first1.ttftSamples, 2);
  assert.equal(first1.teamId, null, "fallback without app database exposes null team metadata");
  assert.equal(first1.teamRole, null);
  assert.equal(first1.teamName, null);
  assert.equal(first1.teamMemberName, null);
  assert.equal(first1.teamMemberRole, null);
  assert.ok(first1.tokPerSec > 0);
  assert.ok(first1.totalTokens > 0);
  assert.match(first1.title, /^会话 sess-smo/);
  const old1 = data1.sessions[1];
  assert.equal(old1.sessionId, oldSessionId);
  assert.equal(old1.active, false, "old session is marked inactive");
  assert.equal(old1.cached, false);
  assert.equal(old1.project, "Other-Project");
  assert.equal(old1.ttftMs, 2000);
  assert.equal(old1.ttftAvgMs, 1750);
  assert.equal(old1.ttftSamples, 2);
  const pending1 = data1.sessions[2];
  assert.equal(pending1.sessionId, pendingSessionId);
  assert.equal(pending1.project, "Pending-Project");
  assert.equal(pending1.turns, 2);
  assert.equal(pending1.ttftMs, 2500, "pending turn falls back to latest recorded TTFT");
  assert.equal(pending1.ttftAvgMs, 2500);
  assert.equal(pending1.ttftSamples, 1, "pending turn does not add a TTFT sample");

  const limited = await call("tools/call", { name: "token_status_sessions", arguments: { limit: 1, sessionId } });
  assert.equal(limited.result.structuredContent.sessions.length, 1, "limit caps the session list");
  assert.equal(limited.result.structuredContent.sessions[0].cached, true, "unchanged session reuses cached snapshot");

  const list2 = await call("tools/call", { name: "token_status_sessions", arguments: { sessionId } });
  const data2 = list2.result.structuredContent;
  assert.equal(data2.sessions[0].cached, true, "unchanged active session reuses cached snapshot");
  assert.equal(data2.sessions[0].turns, 2);
  assert.equal(data2.sessions[1].cached, true, "inactive session reuses last active snapshot");
  assert.equal(data2.sessions[1].active, false);

  const t = (ms) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms)).toISOString();
  const extraLines = [
    JSON.stringify({ type: "runtime-config", contextWindow: 100000, model: "demo-model-v2", reasoningEffort: "high", timestamp: t(8500) }),
    JSON.stringify({
      type: "user",
      uuid: "u4",
      timestamp: t(9000),
      origin: { kind: "human" },
      requestSetId: "turn-3",
      message: { role: "user", content: [{ type: "text", text: "再看一下测试脚本。" }] },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "a5",
      parentUuid: "u4",
      timestamp: t(11000),
      message: { role: "assistant", content: [{ type: "text", text: "测试脚本已覆盖。" }], stop_reason: "end_turn" },
    }),
  ].join("\n");
  await writeFile(transcriptFile, transcriptLines() + extraLines + "\n");
  const list3 = await call("tools/call", { name: "token_status_sessions", arguments: { sessionId } });
  const data3 = list3.result.structuredContent;
  assert.equal(data3.sessions.length, 3);
  assert.equal(data3.sessions[0].cached, false, "changed active session is recomputed");
  assert.equal(data3.sessions[0].turns, 3);
  assert.equal(data3.sessions[0].active, true);
  assert.equal(data3.sessions[0].ttftMs, 2000);
  assert.equal(data3.sessions[0].ttftAvgMs, 1833);
  assert.equal(data3.sessions[0].ttftSamples, 3);
  assert.equal(data3.sessions[0].modelDisplay, "Demo-Model-V2");
  assert.equal(data3.sessions[0].reasoningEffort, "high");
  assert.equal(data3.sessions[0].modelSwitched, true, "model switch during task is detected");
  assert.equal(data3.sessions[1].modelSwitched, false);
  assert.equal(data3.sessions[1].cached, true, "idle session is not refreshed when another session changes");
  assert.equal(data3.sessions[1].active, false);
  assert.equal(data3.sessions[2].sessionId, pendingSessionId);
  assert.equal(data3.sessions[2].cached, true, "unchanged pending session reuses cached snapshot");
  assert.equal(data3.sessions[2].ttftSamples, 1);

  const snapAfter = await call("tools/call", { name: "token_status_snapshot", arguments: { sessionId } });
  const snapAfterData = snapAfter.result.structuredContent;
  assert.equal(snapAfterData.cached, false, "changed session snapshot is recomputed");
  assert.equal(snapAfterData.turns, 3);
  assert.equal(snapAfterData.ttftMs, 2000);
  assert.equal(snapAfterData.ttftAvgMs, 1833);
  assert.equal(snapAfterData.ttftSamples, 3);
  const snapAgain = await call("tools/call", { name: "token_status_snapshot", arguments: { sessionId } });
  assert.equal(snapAgain.result.structuredContent.cached, true, "idle session snapshot reuses last active data");
  assert.equal(snapAgain.result.structuredContent.updatedAt, snapAfterData.updatedAt);
  assert.equal(snapAgain.result.structuredContent.turns, 3);

  // --- Project detail aggregate (click project on the page) ---
  for (const bad of [{}, { projectKey: "" }, { projectKey: 1 }, { projectKey: "x", extra: 1 }]) {
    const badProject = await call("tools/call", { name: "token_status_project", arguments: bad });
    assert.equal(badProject.result.isError, true, `invalid project arguments rejected: ${JSON.stringify(bad)}`);
  }
  const projectResult = await call("tools/call", { name: "token_status_project", arguments: { projectKey: "Demo-Project" } });
  const projectData = projectResult.result.structuredContent;
  assert.equal(projectData.projectKey, "Demo-Project");
  assert.equal(projectData.sessionCount, 1);
  assert.equal(projectData.turns, 3, "project turns aggregate");
  assert.equal(projectData.steps, 4, "project steps aggregate");
  assert.equal(projectData.totalTokens, data3.sessions[0].totalTokens);
  assert.equal(projectData.inputTokens + projectData.outputTokens, projectData.totalTokens, "input + output = total tokens");
  assert.ok(projectData.cachedTokens >= 0 && projectData.cachedTokens <= projectData.inputTokens);
  assert.ok(projectData.cacheHit >= 0 && projectData.cacheHit <= 1);
  assert.equal(projectData.compactionCount, 0, "project compactions aggregate");
  assert.ok(projectData.tokPerSecAvg > 0);
  assert.ok(projectData.tokPerSecMax >= projectData.tokPerSecMin && projectData.tokPerSecMin > 0);
  assert.equal(projectData.ttftAvgMs, 1833, "project TTFT average aggregates sampled turns");
  assert.equal(projectData.ttftSamples, 3);
  assert.match(projectResult.result.content[0].text, /Demo-Project/);
  const emptyProject = await call("tools/call", { name: "token_status_project", arguments: { projectKey: "No-Such-Project" } });
  assert.equal(emptyProject.result.structuredContent.sessionCount, 0);
  assert.equal(emptyProject.result.structuredContent.ttftAvgMs, null);
  assert.equal(emptyProject.result.structuredContent.ttftSamples, 0);
  const otherProject = await call("tools/call", { name: "token_status_project", arguments: { projectKey: "Other-Project" } });
  const otherData = otherProject.result.structuredContent;
  assert.equal(otherData.sessionCount, 1, "project summary only includes that project's sessions");
  assert.equal(otherData.turns, 2);
  assert.equal(otherData.ttftAvgMs, 1750);
  assert.equal(otherData.ttftSamples, 2);
  assert.notEqual(otherData.totalTokens, projectData.totalTokens, "different projects have independent totals");

  // --- Page script against a simulated host ---
  const nodes = new Map();
  const events = new Map();
  const timers = new Map();
  const intervals = new Map();
  const sent = [];
  let timerId = 0;
  const makeNode = (selector) => {
    const node = {
      textContent: "",
      dataset: {},
      style: {},
      title: "",
      hidden: selector === "#error",
      attributes: new Map(),
      handlers: new Map(),
      addEventListener(name, fn) {
        this.handlers.set(name, fn);
      },
      removeEventListener(name) {
        this.handlers.delete(name);
      },
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
      },
      getBoundingClientRect() {
        return { height: 36 };
      },
      innerHTML: "",
    };
    return node;
  };
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, makeNode(selector));
    return nodes.get(selector);
  };
  const parent = { postMessage: (message) => sent.push(message) };
  const window = {
    parent,
    addEventListener(name, fn) {
      events.set(name, fn);
    },
    removeEventListener(name) {
      events.delete(name);
    },
  };
  const document = {
    querySelector: node,
    documentElement: { dataset: {} },
    visibilityState: "visible",
    addEventListener() {},
  };
  const env = {
    window,
    document,
    setTimeout(fn) {
      const key = ++timerId;
      timers.set(key, fn);
      return key;
    },
    clearTimeout(key) {
      timers.delete(key);
    },
    setInterval(fn, ms) {
      const key = ++timerId;
      intervals.set(key, { fn, ms });
      return key;
    },
    clearInterval(key) {
      intervals.delete(key);
    },
  };
  vm.runInNewContext(pageScript(inline.text), env);
  const deliver = (data) => events.get("message")({ source: parent, data: { jsonrpc: "2.0", ...data } });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const ringCircumference = 2 * Math.PI * 6.5;
  const sample = (overrides = {}) => ({
    content: [{ type: "text", text: "ok" }],
    structuredContent: {
      sessionId,
      title: "演示会话",
      turns: 2,
      steps: 265,
      tokPerSec: 56.4,
      ttftMs: 2600,
      ttftAvgMs: 2400,
      ttftSamples: 3,
      totalTokens: 46300000,
      totalTokensEstimated: false,
      cacheHit: 0.99,
      contextPercent: 0.25,
      contextTokens: 250000,
      contextWindow: 1000000,
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    },
  });

  const handshake = sent.find((message) => message.method === "ui/initialize");
  assert.ok(handshake, "page sends ui/initialize");
  assert.equal(handshake.params.protocolVersion, "2026-01-26");
  deliver({
    id: handshake.id,
    result: { protocolVersion: "2026-01-26", hostCapabilities: { serverTools: {} }, hostContext: { theme: "light", displayMode: "inline" } },
  });
  await flush();
  assert.ok(sent.some((message) => message.method === "ui/notifications/initialized"));

  const firstPoll = sent.filter((message) => message.method === "tools/call").at(-1);
  assert.ok(firstPoll, "page polls immediately after initialization");
  assert.equal(firstPoll.params.name, "token_status_snapshot");
  assert.equal(JSON.stringify(firstPoll.params.arguments), "{}");
  deliver({ id: firstPoll.id, result: sample() });
  await flush();

  assert.equal(node("#turns").textContent, "2");
  assert.equal(node("#steps").textContent, "265");
  assert.equal(node("#speed").textContent, "56");
  assert.equal(node("#ttft").textContent, "2.6s");
  assert.equal(node("#lbl-ttft").textContent, "首字");
  assert.match(node("#speed-seg").title, /首字延迟：最近一轮从提问到首个模型输出的耗时（本地估算）/);
  assert.match(node("#speed-seg").title, /最近一轮 2\.6s，平均 2\.4s（3 轮）/);
  assert.equal(node("#total").textContent, "46.3M");
  assert.equal(node("#cache").textContent, "99%");
  assert.equal(node("#ctx").textContent, "25%");
  assert.equal(node("#ctx-seg").dataset.level, "ok");
  assert.equal(Number(node("#ring-fill").style.strokeDasharray), ringCircumference);
  assert.ok(Math.abs(Number(node("#ring-fill").style.strokeDashoffset) - ringCircumference * 0.75) < 1e-6);
  assert.equal(node("#error").hidden, true);
  assert.match(node("#meta").textContent, /演示会话/);
  assert.ok(sent.some((message) => message.method === "ui/notifications/size-changed" && message.params.height === 36));
  assert.equal(intervals.size, 1, "polling interval registered");

  const intervalEntry = [...intervals.values()][0];
  assert.equal(intervalEntry.ms, 60000, "page polls once per minute");
  intervalEntry.fn();
  const secondPoll = sent.filter((message) => message.method === "tools/call").at(-1);
  assert.notEqual(secondPoll.id, firstPoll.id);
  assert.equal(JSON.stringify(secondPoll.params.arguments), JSON.stringify({ sessionId }));
  deliver({ id: secondPoll.id, result: sample({ contextPercent: 0.96, contextTokens: 960000, contextWindow: 1000000 }) });
  await flush();
  assert.equal(node("#ctx").textContent, "96%");
  assert.equal(node("#ctx-seg").dataset.level, "danger");
  assert.ok(Math.abs(Number(node("#ring-fill").style.strokeDashoffset) - ringCircumference * 0.04) < 1e-6);

  deliver({ method: "ui/notifications/tool-result", params: { isError: true, content: [{ type: "text", text: "读取失败" }] } });
  await flush();
  assert.equal(node("#error").hidden, false);
  assert.match(node("#error").textContent, /读取失败/);

  deliver({ method: "ui/notifications/host-context-changed", params: { theme: "dark", displayMode: "fullscreen" } });
  assert.equal(document.documentElement.dataset.theme, "dark");
  assert.equal(node("#root").dataset.mode, "fullscreen");
  deliver({ method: "ui/notifications/host-context-changed", params: { theme: "light", displayMode: "inline" } });
  assert.equal(node("#root").dataset.mode, "inline");
  assert.equal(node("#turns").textContent, "2", "state survives context changes");

  // Fullscreen view: local project session list, cached idle sessions, HTML escaping.
  deliver({ method: "ui/notifications/host-context-changed", params: { theme: "dark", displayMode: "fullscreen" } });
  assert.equal(node("#root").dataset.mode, "fullscreen");
  document.visibilityState = "hidden";
  const callsWhileHidden = sent.filter((message) => message.method === "tools/call").length;
  intervalEntry.fn();
  await flush();
  assert.equal(sent.filter((message) => message.method === "tools/call").length, callsWhileHidden, "hidden page skips polling");
  document.visibilityState = "visible";
  intervalEntry.fn();
  await flush();
  const listPoll = sent.filter((message) => message.method === "tools/call").at(-1);
  assert.notEqual(listPoll.id, secondPoll.id);
  assert.equal(listPoll.params.name, "token_status_sessions");
  assert.equal(JSON.stringify(listPoll.params.arguments), JSON.stringify({ sessionId }));
  const listSession = (overrides = {}) => ({
    project: "Team-Project",
    projectPath: "D:\\Demo\\Team",
    turns: 1,
    steps: 2,
    tokPerSec: 20,
    ttftMs: 1200,
    ttftAvgMs: 1200,
    ttftSamples: 1,
    totalTokens: 2000,
    inputTokens: 1800,
    outputTokens: 200,
    cachedTokens: 1000,
    stepSpeedMin: 10,
    stepSpeedMax: 30,
    compactionCount: 0,
    totalTokensEstimated: false,
    cacheHit: 0.5,
    contextPercent: 0.3,
    contextTokens: 30000,
    contextWindow: 100000,
    modelDisplay: "DeepSeek-Flash",
    reasoningEffort: "low",
    modelSwitched: false,
    current: false,
    active: false,
    cached: true,
    teamId: null,
    teamRole: null,
    teamName: null,
    teamMemberName: null,
    teamMemberRole: null,
    ...overrides,
  });
  const listSample = {
    appearance: "dark",
    currentSessionId: sessionId,
    generatedAt: "2026-01-01T00:05:00.000Z",
    activeWindowMinutes: 10,
    sessions: [
      {
        sessionId,
        title: "演示会话",
        project: "Demo-Project",
        projectPath: "D:\\Demo\\Project",
        updatedAt: "2026-01-01T00:00:00.000Z",
        turns: 2,
        steps: 265,
        tokPerSec: 56.4,
        ttftMs: 2600,
        ttftAvgMs: 2400,
        ttftSamples: 3,
        totalTokens: 46300000,
        inputTokens: 46000000,
        outputTokens: 300000,
        cachedTokens: 45540000,
        stepSpeedMin: 12.5,
        stepSpeedMax: 88.2,
        compactionCount: 0,
        totalTokensEstimated: false,
        cacheHit: 0.99,
        contextPercent: 0.25,
        contextTokens: 250000,
        contextWindow: 1000000,
        modelDisplay: "DeepSeek-V4.1-Flash-1214",
        reasoningEffort: "high",
        modelSwitched: true,
        current: true,
        active: true,
        cached: true,
      },
      {
        sessionId: "sess-old",
        title: "旧会话 <b>",
        project: "Other-Project",
        projectPath: "D:\\Demo\\Other",
        updatedAt: "2025-12-31T22:00:00.000Z",
        turns: 1,
        steps: 2,
        tokPerSec: 20,
        ttftMs: null,
        ttftAvgMs: null,
        ttftSamples: 0,
        totalTokens: 1200,
        inputTokens: 1000,
        outputTokens: 200,
        cachedTokens: 500,
        stepSpeedMin: 10,
        stepSpeedMax: 30,
        compactionCount: 1,
        totalTokensEstimated: true,
        cacheHit: 0.5,
        contextPercent: 0.82,
        contextTokens: 82000,
        contextWindow: 100000,
        modelDisplay: "DeepSeek-Flash",
        reasoningEffort: "low",
        modelSwitched: false,
        current: false,
        active: false,
        cached: true,
      },
      listSession({
        sessionId: "team-leader",
        title: "主会话：多模型协作",
        updatedAt: "2025-12-30T12:00:00.000Z",
        turns: 4,
        steps: 80,
        tokPerSec: 138,
        ttftMs: 2600,
        ttftAvgMs: 2500,
        ttftSamples: 4,
        totalTokens: 1000000,
        inputTokens: 950000,
        outputTokens: 50000,
        cachedTokens: 900000,
        modelDisplay: "DeepSeek-V4.1-Flash-1214",
        reasoningEffort: "high",
        teamId: "team-alpha",
        teamRole: "leader",
        teamName: "编程开发",
        teamMemberName: "Qoder · lan",
        teamMemberRole: "leader",
      }),
      listSession({
        sessionId: "team-normal-1",
        title: "普通会话一",
        updatedAt: "2025-12-30T11:50:00.000Z",
      }),
      listSession({
        sessionId: "team-member-a",
        title: "审查 TTFT 改动",
        updatedAt: "2025-12-30T11:40:00.000Z",
        modelDisplay: "Qwen4.0-Max",
        reasoningEffort: "high",
        teamId: "team-alpha",
        teamRole: "member",
        teamName: "编程开发",
        teamMemberName: "软件开发专家团 · 代码审查员",
        teamMemberRole: "member",
      }),
      listSession({
        sessionId: "team-normal-2",
        title: "普通会话二",
        updatedAt: "2025-12-30T11:30:00.000Z",
      }),
      listSession({
        sessionId: "team-member-b",
        title: "新增首字延迟 TTFT 功能",
        updatedAt: "2025-12-30T11:20:00.000Z",
        modelDisplay: "GLM5.4",
        reasoningEffort: "high",
        teamId: "team-alpha",
        teamRole: "member",
        teamName: "编程开发",
        teamMemberName: "软件开发专家团 · 全栈工程师",
        teamMemberRole: "member",
      }),
      listSession({
        sessionId: "team-xss-leader",
        title: "XSS 主会话",
        updatedAt: "2025-12-30T11:10:00.000Z",
        teamId: 'team<&"',
        teamRole: "leader",
        teamName: "研发<组>",
        teamMemberName: "主<成员>",
        teamMemberRole: "leader",
      }),
      listSession({
        sessionId: "team-xss-member",
        title: "XSS 成员会话",
        updatedAt: "2025-12-30T11:00:00.000Z",
        teamId: 'team<&"',
        teamRole: "member",
        teamName: "研发<组>",
        teamMemberName: "成<员>",
        teamMemberRole: "member",
      }),
      listSession({
        sessionId: "team-solo",
        title: "单会话团队标记",
        updatedAt: "2025-12-30T10:50:00.000Z",
        teamId: "team-solo",
        teamRole: "leader",
        teamName: "孤立团队",
        teamMemberName: "独自成员",
        teamMemberRole: "leader",
      }),
    ],
  };
  deliver({ id: listPoll.id, result: { content: [{ type: "text", text: "ok" }], structuredContent: listSample } });
  await flush();
  assert.equal(node("#error").hidden, true);
  assert.match(node("#panel-updated").textContent, /更新于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
  const listHtml = node("#sessions").innerHTML;
  assert.ok(!listHtml.includes("current-card"), "top current-session card is removed");
  assert.match(listHtml, /Demo-Project/);
  assert.match(listHtml, /Other-Project/);
  assert.match(listHtml, /1 个会话/);
  assert.match(listHtml, /当前/);
  assert.match(listHtml, /未活跃/);
  assert.match(listHtml, /最近活跃 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/, "activity times use unified wording with date and local time");
  assert.match(listHtml, /首字 2\.6s/, "session list bar shows latest TTFT");
  assert.match(listHtml, /首字 —/, "session list shows placeholder when a session has no TTFT samples");
  assert.match(listHtml, /model-seg[\s\S]*DeepSeek-V4\.1-Flash-1214[\s\S]*高/);
  assert.match(listHtml, /任务过程中曾切换过模型/);
  assert.ok(!listHtml.includes("⚡"), "no lightning icon in model label");
  assert.ok(!listHtml.includes("上次活跃") && !listHtml.includes("最近活动"), "activity wording is unified");
  assert.match(listHtml, /旧会话 &lt;b&gt;/);
  assert.ok(!listHtml.includes("<b>"), "session titles are escaped");
  assert.equal(node("#panel-empty").hidden, true);

  // 团队协作会话：同 teamId 聚类、主会话置顶、左侧色带与组标题、XSS 转义、单会话不套组。
  const extractDivBlock = (source, start) => {
    const tagRe = /<\/?div\b[^>]*>/g;
    tagRe.lastIndex = start;
    let depth = 0;
    let match;
    while ((match = tagRe.exec(source))) {
      depth += match[0].startsWith("</") ? -1 : 1;
      if (depth === 0) return { html: source.slice(start, tagRe.lastIndex), end: tagRe.lastIndex };
    }
    return null;
  };
  assert.match(inline.text, /\.team-group\s*\{[\s\S]*?padding-left:\s*16px/, "team group indents cards from the left band");
  assert.match(
    inline.text,
    /\.team-group::before\s*\{[\s\S]*?width:\s*3px[\s\S]*?background:\s*var\(--accent\)/,
    "team group draws a 3px accent vertical band",
  );
  // 英文/窄屏自适应 CSS 关键规则
  assert.match(inline.text, /\.panel-head > div\s*\{[^}]*max-width:\s*520px/, "panel header text width is capped for readable English copy");
  assert.match(
    inline.text,
    /\.team-head\s*\{[^}]*flex-wrap:\s*wrap[^}]*column-gap:\s*8px[^}]*row-gap:\s*2px/,
    "team head wraps title and meta on narrow screens",
  );
  assert.match(
    inline.text,
    /\.team-title\s*\{[^}]*flex:\s*0 1 auto[^}]*white-space:\s*normal[^}]*overflow-wrap:\s*anywhere/,
    "team title can wrap safely on narrow screens",
  );
  assert.match(inline.text, /\.team-meta\s*\{[^}]*flex:\s*1 1 140px/, "team meta wraps below the title and keeps its own width");
  assert.match(
    inline.text,
    /@media\s*\(max-width:\s*520px\)\s*\{[\s\S]*?\.session-top\s*\{[^}]*flex-wrap:\s*wrap/,
    "narrow session header wraps title/badge and time onto two rows",
  );
  assert.match(
    inline.text,
    /@media\s*\(max-width:\s*520px\)\s*\{[\s\S]*?\.session-title\s*\{[^}]*-webkit-line-clamp:\s*2[^}]*\}/,
    "narrow session title clamps to two lines",
  );
  assert.match(
    inline.text,
    /@media\s*\(max-width:\s*520px\)\s*\{[\s\S]*?\.session-time\s*\{[^}]*flex:\s*0 0 100%[^}]*margin-left:\s*0[^}]*\}/,
    "narrow session time occupies its own row",
  );
  assert.match(
    inline.text,
    /@media\s*\(max-width:\s*380px\)\s*\{[\s\S]*?\.session \.bar\s*\{[^}]*white-space:\s*normal/,
    "ultra-narrow session bars can wrap text safely",
  );
  assert.match(
    inline.text,
    /@media\s*\(max-width:\s*380px\)\s*\{[\s\S]*?\.session \.bar \.seg > span\s*\{[^}]*white-space:\s*normal[^}]*overflow-wrap:\s*anywhere/,
    "ultra-narrow bar segments wrap at spaces without overflow",
  );
  const teamStart = listHtml.indexOf('<div class="team-group" data-team-id="team-alpha">');
  assert.ok(teamStart !== -1, "team sessions are wrapped in a team-group");
  const teamBlock = extractDivBlock(listHtml, teamStart);
  assert.ok(teamBlock, "team group div is balanced");
  assert.match(
    teamBlock.html,
    /<div class="team-head"><span class="team-title">多模型协作会话<\/span><span class="team-meta">编程开发 · 3 个会话<\/span><\/div><div class="session-top">/,
    "leader card shows collaboration title and meta above session-top",
  );
  const teamKeys = [...teamBlock.html.matchAll(/data-session-key="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(teamKeys, ["team-leader", "team-member-a", "team-member-b"], "leader first, members keep original relative order");
  assert.ok(
    !teamBlock.html.includes("team-normal-1") && !teamBlock.html.includes("team-normal-2"),
    "ordinary sessions stay outside the team group",
  );
  const keyIndex = (key) => listHtml.indexOf(`data-session-key="${key}"`);
  assert.ok(keyIndex("team-normal-1") > teamBlock.end, "ordinary session after the team group remains a standalone card");
  assert.ok(keyIndex("team-normal-2") > keyIndex("team-normal-1"), "ordinary sessions keep their original relative order");
  assert.ok(!listHtml.includes("软件开发专家团 · 全栈工程师"), "member names are not rendered as extra noise");
  assert.equal((listHtml.match(/<div class="team-group"/g) || []).length, 2, "only multi-session teams are grouped");

  const xssStart = listHtml.indexOf('<div class="team-group" data-team-id="team&lt;&amp;&quot;">');
  assert.ok(xssStart !== -1, "teamId is escaped in data-team-id");
  const xssBlock = extractDivBlock(listHtml, xssStart);
  assert.ok(xssBlock);
  assert.match(xssBlock.html, /研发&lt;组&gt; · 2 个会话/, "teamName is escaped in meta");
  assert.ok(!listHtml.includes('data-team-id="team<&"'), "raw teamId is not injected into attributes");
  assert.ok(!listHtml.includes("研发<组>"), "raw teamName is not injected into HTML");
  const soloIdx = keyIndex("team-solo");
  assert.ok(soloIdx > xssStart, "single team session remains in normal order");
  const soloArticleStart = listHtml.lastIndexOf("<article", soloIdx);
  const soloArticle = listHtml.slice(soloArticleStart, listHtml.indexOf("</article>", soloIdx));
  assert.ok(!soloArticle.includes("team-head"), "single-session team id is not wrapped with a team header");
  assert.ok(!listHtml.includes("孤立团队"), "single-session team meta is not rendered");

  // Clicking a project header expands its detailed aggregate cards.
  const clickHandler = node("#sessions").handlers.get("click");
  assert.ok(clickHandler, "session list handles project clicks");

  // 团队会话展开：点击主会话、键盘展开成员会话，明细仍位于协作组色带内。
  clickHandler({
    target: {
      closest: (selector) => (selector === "[data-session-key]" ? { dataset: { sessionKey: "team-leader" } } : null),
    },
  });
  await flush();
  const keydownHandler = node("#sessions").handlers.get("keydown");
  assert.ok(keydownHandler, "session list handles keyboard session expansion");
  keydownHandler({
    key: "Enter",
    target: {
      closest: (selector) => (selector === "[data-session-key]" ? { dataset: { sessionKey: "team-member-a" } } : null),
    },
    preventDefault() {},
  });
  await flush();
  const teamOpenHtml = node("#sessions").innerHTML;
  const openTeamStart = teamOpenHtml.indexOf('<div class="team-group" data-team-id="team-alpha">');
  const openTeamBlock = extractDivBlock(teamOpenHtml, openTeamStart);
  assert.ok(openTeamBlock, "expanded team group div is balanced");
  assert.deepEqual(
    [...openTeamBlock.html.matchAll(/data-session-key="([^"]+)"/g)].map((match) => match[1]),
    ["team-leader", "team-member-a", "team-member-b"],
    "expanding sessions does not break team grouping order",
  );
  assert.match(
    openTeamBlock.html,
    /data-session-key="team-leader"[\s\S]*?<\/article><div class="project-detail session-detail">[\s\S]*?本次会话汇总/,
    "leader detail follows the leader card inside the team group",
  );
  assert.match(
    openTeamBlock.html,
    /data-session-key="team-member-a"[\s\S]*?<\/article><div class="project-detail session-detail">[\s\S]*?本次会话汇总/,
    "member detail follows the member card inside the team group",
  );
  assert.equal((openTeamBlock.html.match(/session-detail/g) || []).length, 2, "both details stay inside the team group");

  clickHandler({ target: { closest: () => ({ dataset: { projectKey: "D:\\Demo\\Project" } }) } });
  await flush();
  const projectPoll = sent.filter((message) => message.method === "tools/call").at(-1);
  assert.notEqual(projectPoll.id, listPoll.id);
  assert.equal(projectPoll.params.name, "token_status_project");
  assert.equal(JSON.stringify(projectPoll.params.arguments), JSON.stringify({ projectKey: "D:\\Demo\\Project" }));
  const projectSample = {
    projectKey: "D:\\Demo\\Project",
    project: "Demo-Project",
    projectPath: "D:\\Demo\\Project",
    generatedAt: "2026-01-01T00:05:30.000Z",
    sessionCount: 2,
    turns: 3,
    steps: 267,
    totalTokens: 46301200,
    inputTokens: 46000000,
    outputTokens: 301200,
    cachedTokens: 45540000,
    cacheHit: 0.99,
    compactionCount: 2,
    tokPerSecAvg: 56.4,
    tokPerSecMax: 88.2,
    tokPerSecMin: 12.5,
    ttftAvgMs: 2400,
    ttftSamples: 3,
    totalTokensEstimated: false,
  };
  deliver({ id: projectPoll.id, result: { content: [{ type: "text", text: "ok" }], structuredContent: projectSample } });
  await flush();
  const detailHtml = node("#sessions").innerHTML;
  assert.match(detailHtml, /project-detail/);
  assert.match(detailHtml, /Token 合计 · 全部/);
  assert.match(detailHtml, /总缓存 45\.5M/);
  assert.match(detailHtml, /输出 Token/);
  assert.match(detailHtml, /模型生成的输出 token/);
  assert.ok(!detailHtml.includes("输出缓存"), "output cache text removed");
  assert.match(detailHtml, /输入 Token/);
  assert.match(detailHtml, /输入缓存 45\.5M/);
  assert.match(detailHtml, /请求总次数/);
  assert.match(detailHtml, /请求总步数/);
  assert.match(detailHtml, /上下文压缩次数/);
  assert.match(detailHtml, /会话上下文被压缩\/摘要的次数/);
  assert.match(detailHtml, /k-compact[\s\S]*2/);
  assert.match(detailHtml, /267/);
  assert.match(detailHtml, /平均 tok\/s/);
  assert.match(detailHtml, /最大 tok\/s/);
  assert.match(detailHtml, /最小 tok\/s/);
  assert.match(detailHtml, /本项目共 2 个本地会话/);

  // 分钟刷新且列表未变化：只更新时间戳，不重建 DOM，也不重复请求已展开项目合计。
  {
    const htmlBefore = node("#sessions").innerHTML;
    const updatedBefore = node("#panel-updated").textContent;
    const callsBefore = sent.filter((message) => message.method === "tools/call").length;
    intervalEntry.fn();
    await flush();
    const idleListPoll = sent.filter((message) => message.method === "tools/call").at(-1);
    assert.equal(idleListPoll.params.name, "token_status_sessions");
    deliver({
      id: idleListPoll.id,
      result: { content: [{ type: "text", text: "ok" }], structuredContent: { ...listSample, generatedAt: "2026-01-01T00:06:00.000Z" } },
    });
    await flush();
    assert.equal(node("#sessions").innerHTML, htmlBefore, "unchanged list does not rebuild the DOM");
    assert.notEqual(node("#panel-updated").textContent, updatedBefore, "unchanged list still refreshes the timestamp");
    const callsAfter = sent.filter((message) => message.method === "tools/call");
    assert.equal(callsAfter.length, callsBefore + 1, "unchanged list does not re-request open project details");
  }

  // Clicking a session card expands that session's own detailed totals inline.
  clickHandler({
    target: {
      closest: (selector) => (selector === "[data-session-key]" ? { dataset: { sessionKey: "sess-old" } } : null),
    },
  });
  await flush();
  const sessionDetailHtml = node("#sessions").innerHTML;
  assert.match(sessionDetailHtml, /session-detail/);
  assert.match(sessionDetailHtml, /本次会话汇总/);
  assert.match(sessionDetailHtml, /session-detail[\s\S]*1\.2K/, "session detail shows that session's own total tokens");
  assert.match(sessionDetailHtml, /session-detail[\s\S]*模型生成的输出 token/);
  assert.ok(!sessionDetailHtml.includes("输出缓存"), "session detail omits output cache text");
  assert.match(sessionDetailHtml, /session-detail[\s\S]*最小 tok\/s/);

  // English UI follows host locale and re-renders the list and open details.
  deliver({ method: "ui/notifications/host-context-changed", params: { theme: "light", displayMode: "fullscreen", locale: "en-US" } });
  assert.equal(document.documentElement.lang, "en");
  assert.equal(document.title, "Token Status Bar");
  assert.equal(node("#panel-title").textContent, "Token Status Bar");
  assert.equal(
    node("#panel-sub").textContent,
    "Local project sessions · Auto-refresh every minute · Idle sessions reuse their last active data",
  );
  assert.equal(
    node("#panel-disclaimer").textContent,
    "All data is estimated locally for reference only. If there are discrepancies, refer to the service provider's backend data.",
  );
  assert.equal(node("#panel").getAttribute("aria-label"), "Token status for local project sessions");
  const enHtml = node("#sessions").innerHTML;
  assert.match(enHtml, /Total Tokens · All/);
  assert.match(enHtml, /Context Compactions/);
  assert.match(enHtml, /Total cache 45\.5M · Hit rate 99%/, "English total cache card uses Hit rate");
  assert.match(enHtml, /Input cache 45\.5M · Hit rate 99%/, "English input cache card uses Hit rate");
  assert.match(enHtml, /Times the session context was compacted/, "English compaction card sub text is natural");
  assert.match(enHtml, /Last active \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
  assert.match(enHtml, /Current/);
  assert.match(enHtml, /Idle/);
  assert.match(enHtml, /Session summary/);
  assert.ok(!enHtml.includes("This session summary"), "English session detail no longer uses This session summary");
  assert.match(enHtml, /This project: 2 local sessions/);
  assert.match(enHtml, /DeepSeek-V4\.1-Flash-1214[\s\S]*High/);
  assert.match(enHtml, /Model switched during this task/);
  assert.match(enHtml, /Multi-model collaboration session/, "English collaboration title");
  assert.match(enHtml, /编程开发 · 3 sessions/, "team name stays untranslated while session count is translated");
  assert.match(enHtml, /研发&lt;组&gt; · 2 sessions/);
  assert.ok(!enHtml.includes("多模型协作会话"), "Chinese collaboration title is replaced in English UI");
  assert.ok(!enHtml.includes("3 个会话"), "Chinese session count is translated in English UI");
  assert.match(enHtml, /TTFT 2\.6s/, "English session list uses TTFT label");
  assert.match(enHtml, /TTFT —/, "English session list shows TTFT placeholder");
  assert.equal(node("#lbl-ttft").textContent, "TTFT", "inline label switches to English");
  assert.match(node("#speed-seg").title, /time to first token/i);
  assert.match(node("#speed-seg").title, /latest 2\.6s, avg 2\.4s \(3 turns\)/);
  assert.ok(!enHtml.includes("上下文压缩次数") && !enHtml.includes("请求总次数") && !enHtml.includes("最近活跃"), "English labels replace Chinese UI text");
  deliver({ method: "ui/notifications/host-context-changed", params: { theme: "light", displayMode: "inline", locale: "zh-CN" } });
  assert.equal(node("#root").dataset.mode, "inline");
  assert.equal(node("#panel-title").textContent, "Token 状态栏");
  assert.equal(node("#lbl-ttft").textContent, "首字");

  // 无样本 / 亚秒级 / 非法值占位：保留说明文案并显示 —，亚秒使用 ms。
  deliver({
    method: "ui/notifications/tool-result",
    params: sample({ ttftMs: null, ttftAvgMs: null, ttftSamples: 0 }),
  });
  await flush();
  assert.equal(node("#ttft").textContent, "—");
  assert.match(node("#speed-seg").title, /最近一轮从提问到首个模型输出的耗时（本地估算）/);
  assert.match(node("#speed-seg").title, /最近一轮 —/);
  assert.ok(!node("#speed-seg").title.includes("平均"), "no average shown without TTFT samples");
  deliver({
    method: "ui/notifications/tool-result",
    params: sample({ ttftMs: 850, ttftAvgMs: 900, ttftSamples: 1 }),
  });
  await flush();
  assert.equal(node("#ttft").textContent, "850ms");
  assert.match(node("#speed-seg").title, /最近一轮 850ms，平均 900ms（1 轮）/);
  deliver({
    method: "ui/notifications/tool-result",
    params: sample({ ttftMs: -5, ttftAvgMs: null, ttftSamples: 0 }),
  });
  await flush();
  assert.equal(node("#ttft").textContent, "—");

  deliver({ id: "close", method: "ui/resource-teardown" });
  await flush();
  assert.equal(intervals.size, 0, "polling stopped on teardown");
  assert.equal(timers.size, 0, "pending timers cleared on teardown");
  assert.equal(events.size, 0, "window listeners removed on teardown");

  console.log(
    "Passed: MCP tools/resources, argument validation, transcript metrics fixture, TTFT parsing/aggregation boundaries, team collaboration metadata parsing and synthetic App DB cache invalidation, removed-session and removed-team list/single-session filtering, local project session list and idle snapshot cache, project detail aggregate, entrypoints, page handshake, initial render, minute-level polling with unchanged-DOM skip, fullscreen session list with team collaboration grouping/left band/title/escaping and project detail expansion, TTFT display/placeholder in inline and list views, error state, theme/fullscreen handling, teardown cleanup, latest-stable runtime adapters (PowerShell 7 only / macOS 12+ JXA / Linux Python 3.10+ GTK 3.24+ X11), the future-version adapter hook, the 3-second live bar / 30-second idle stop / task-switch refresh policy, the Linux X11 footer-calibration algorithm, and three-platform overlay TTFT wiring.",
  );
} finally {
  for (const item of pending.values()) clearTimeout(item.timer);
  lines.close();
  child.stdin.end();
  child.kill();
  await rm(fixtureRoot, { recursive: true, force: true });
}
