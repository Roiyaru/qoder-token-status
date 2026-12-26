// Offline check of the shared footer-gap algorithm on synthetic strips, per platform port.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const repo = fileURLToPath(new URL("../", import.meta.url)).replace(/[\\/]$/, "");

const SCALE = 1.25;
const W = 1040;
const H = Math.round(84 * SCALE);
const MID = W / 2;
const BG = 30;

// strip[y][x] = luminance; text clusters marked as [start, end) with word gaps inside
function makeStrip(clusters, bandCenterDip = 33) {
  const strip = Array.from({ length: H }, () => new Array(W).fill(BG));
  const cy = H - (bandCenterDip - 8) * SCALE;
  for (const [s, e, gaps] of clusters) {
    for (let x = s; x < e; x++) {
      if (gaps?.some(([gs, ge]) => x >= gs && x < ge)) continue;
      for (let y = Math.round(cy - 7 * SCALE); y <= Math.round(cy + 7 * SCALE); y++) {
        if (y >= 0 && y < H) strip[y][x] = 200;
      }
    }
  }
  return strip;
}

const left = [20, 150, [[78, 98]]];      // "本地 <icon> qoder"
const right = [760, 840, [[798, 806]]];  // context bar + %
const scenarios = [
  { name: "chat footer, overlay hidden", clusters: [left, right], exclude: null, expect: { ok: true, gapL: 150, gapR: 760 } },
  { name: "chat footer, overlay in gap", clusters: [left, right], exclude: [300, 700], expect: { ok: true, gapL: 150, gapR: 760 } },
  { name: "chat footer, no right cluster (mirrored right bound)", clusters: [left], exclude: null, expect: { ok: true, gapL: 150, gapR: 2 * MID - 150 } },
  { name: "chat footer, right cluster hidden under misplaced overlay", clusters: [left, right], exclude: [700, 880], expect: { ok: true, gapL: 150, gapR: 2 * MID - 150 } },
  { name: "centered footer text (other plugin page)", clusters: [[100, 900, null]], exclude: null, expect: { ok: false } },
  { name: "centered footer text split by overlay", clusters: [[100, 900, null]], exclude: [300, 700], expect: { ok: true, gapL: 290, gapR: 710 } },
  { name: "no content", clusters: [], exclude: null, expect: { ok: false } },
];

// ---------- macOS (JS) ----------
const macSrc = readFileSync(`${repo}/overlay/overlay.macos.js`, "utf8");
const fnNames = ["decodeBase64", "captureFooterStrip", "analyzeFooterStrip", "maybeCalibrate"];
const start = macSrc.indexOf("  function decodeBase64");
const end = macSrc.indexOf("  function applyPosition");
const macCtx = { state: { visible: false, currentFrame: null, barWidth: 430, tipShown: false, anchorMode: "auto" }, log() {}, $: {}, isNil: (v) => v == null, ObjC: {}, Number };
vm.createContext(macCtx);
vm.runInContext(macSrc.slice(start, end).replace(/^  /gm, "") + "\nthis.analyze = analyzeFooterStrip;", macCtx);

function stripToMac(strip, exclude) {
  const bgra = true;
  const bytes = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = strip[y][x];
    const o = (y * W + x) * 4;
    bytes[o] = v; bytes[o + 1] = v; bytes[o + 2] = v; bytes[o + 3] = 255;
  }
  const s = { bytes, stride: W * 4, w: W, h: H, pxScale: SCALE, bgra, x0: 0, midCol: MID };
  if (exclude) macCtx.state = { ...macCtx.state, visible: true, currentFrame: { x: exclude[0] / SCALE, w: (exclude[1] - exclude[0]) / SCALE } };
  else macCtx.state = { ...macCtx.state, visible: false, currentFrame: null };
  void bgra;
  return s;
}

for (const sc of scenarios) {
  const r = macCtx.analyze(stripToMac(makeStrip(sc.clusters), sc.exclude));
  if (!sc.expect.ok) assert.equal(r.ok, false, `macOS ${sc.name}: ${JSON.stringify(r)}`);
  else {
    assert.equal(r.ok, true, `macOS ${sc.name}: ${JSON.stringify(r)}`);
    assert.ok(Math.abs(r.gapL - sc.expect.gapL) <= 6 && Math.abs(r.gapR - sc.expect.gapR) <= 8, `macOS ${sc.name}: ${JSON.stringify(r)}`);
  }
  console.log("macOS ok:", sc.name, JSON.stringify(r));
}

// ---------- Linux (Python) ----------
const pyCases = scenarios.map((sc) => ({ name: sc.name, rows: makeStrip(sc.clusters), exclude: sc.exclude }));
const pyScript = `
import sys; sys.dont_write_bytecode = True
import json
sys.path.insert(0, ${JSON.stringify(repo + "/overlay")})
import importlib.util
spec = importlib.util.spec_from_file_location("ol", ${JSON.stringify(repo + "/overlay/overlay.linux.py")})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
cases = json.load(open(sys.argv[1]))
for c in cases:
    step = 4
    cols = [x for x in range(0, ${W}, step) if not (c["exclude"] and c["exclude"][0] <= x <= c["exclude"][1])]
    rows = [[c["rows"][y][x] for x in cols] for y in range(${H})]
    r = mod.analyze_footer_rows(rows, cols, ${SCALE}, ${MID}, ${W})
    print(json.dumps({"name": c["name"], "r": r}))
`;
const tmp = `${process.env.TEMP || "/tmp"}/qts-cases.json`;
writeFileSync(tmp, JSON.stringify(pyCases));
const pyOut = execFileSync("python", ["-c", pyScript, tmp], { encoding: "utf8" }).trim().split("\n").map((l) => JSON.parse(l));
for (const line of pyOut) {
  const sc = scenarios.find((s) => s.name === line.name);
  const r = line.r;
  if (!sc.expect.ok) assert.equal(r, null, `Linux ${sc.name}`);
  else {
    assert.ok(r, `Linux ${sc.name}: null`);
    assert.ok(Math.abs(r.gap_l - sc.expect.gapL) <= 6 && Math.abs(r.gap_r - sc.expect.gapR) <= 6, `Linux ${sc.name}: ${JSON.stringify(r)}`);
  }
  console.log("Linux ok:", line.name, JSON.stringify(r));
}

// ---------- Windows (C# via pwsh) ----------
const psSrc = readFileSync(`${repo}/overlay/overlay.ps1`, "utf8");
const a = psSrc.indexOf("using System;\nusing System.Diagnostics;");
const b = psSrc.indexOf("'@", a);
const cs = psSrc.slice(a, b);
const psCases = scenarios.map((sc) => {
  const strip = makeStrip(sc.clusters);
  const ex = sc.exclude ? [sc.exclude[0] - 10, sc.exclude[1] + 10] : [-1, -1];
  return { name: sc.name, strip, ex, mid: Math.round(MID / SCALE) };
});
const psScript = `
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
${cs.replace(/public static class QtsNative[\s\S]*?(?=public static class QtsCalib)/, "")}
'@
$cases = Get-Content -Raw '${`${process.env.TEMP || "/tmp"}/qts-ps-cases.json`.replace(/\\/g, "\\\\")}' | ConvertFrom-Json
$scale = ${SCALE}
foreach ($c in $cases) {
  $W = $c.strip[0].Count; $H = $c.strip.Count
  $bytes = New-Object byte[] ($W * $H * 4)
  for ($y = 0; $y -lt $H; $y++) { for ($x = 0; $x -lt $W; $x++) { $v = [byte]$c.strip[$y][$x]; $o = ($y * $W + $x) * 4; $bytes[$o] = $v; $bytes[$o+1] = $v; $bytes[$o+2] = $v; $bytes[$o+3] = 255 } }
  $cy = 0.0; $bh = 0.0; $pk = 0.0; $gl = -1; $gr = -1
  $ok = [QtsCalib]::Analyze($bytes, $W, $H, $W * 4, 3, [int]$c.ex[0], [int]$c.ex[1], [int]($c.mid * $scale), $scale, [ref]$cy, [ref]$bh, [ref]$pk, [ref]$gl, [ref]$gr)
  [pscustomobject]@{ name = $c.name; ok = $ok; gapL = $gl; gapR = $gr } | ConvertTo-Json -Compress
}
`;
writeFileSync(`${process.env.TEMP || "/tmp"}/qts-cs.ps1`, psScript);
writeFileSync(`${process.env.TEMP || "/tmp"}/qts-ps-cases.json`, JSON.stringify(psCases));
const psOut = execFileSync("pwsh", ["-NoProfile", "-File", `${process.env.TEMP || "/tmp"}/qts-cs.ps1`], { encoding: "utf8" }).trim().split("\n").map((l) => JSON.parse(l));
for (const line of psOut) {
  const sc = scenarios.find((s) => s.name === line.name);
  const gl = line.gapL, gr = line.gapR;
  if (!sc.expect.ok) assert.equal(line.ok, false, `Windows ${sc.name}: ${JSON.stringify(line)}`);
  else {
    assert.equal(line.ok, true, `Windows ${sc.name}: ${JSON.stringify(line)}`);
    assert.ok(Math.abs(gl - sc.expect.gapL) <= 8 && Math.abs(gr - sc.expect.gapR) <= 8, `Windows ${sc.name}: ${JSON.stringify(line)}`);
  }
  console.log("Windows ok:", line.name, JSON.stringify(line));
}
console.log("all platform ports agree on", scenarios.length, "scenarios");
