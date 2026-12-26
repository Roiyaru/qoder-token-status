import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, ".qoder-plugin", "plugin.json"), "utf8"));
const version = String(manifest.version || "").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  process.stderr.write(`Invalid plugin version: ${version}\n`);
  process.exit(1);
}

const INCLUDE = [".qoder-plugin", ".mcp.json", "package.json", "README.md", "README.en.md", "LICENSE", "app", "server", "overlay", "assets", "commands", "skills", "scripts"];
const SKIP = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function collect(rel) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return [];
  const stat = fs.statSync(full);
  if (stat.isFile()) return [full];
  if (!stat.isDirectory()) return [];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory() && entry.name === "__pycache__") continue;
    if (SKIP.has(entry.name) || entry.name.endsWith(".log")) continue;
    if (entry.isFile() && entry.name.endsWith(".pyc")) continue;
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...collect(child));
    else if (entry.isFile()) out.push(path.join(root, child));
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | (Math.floor(date.getSeconds() / 2) & 31);
  const day = ((year - 1980) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  return { time, day };
}

const sourceFiles = [...new Set(INCLUDE.flatMap((rel) => collect(rel)))].sort((a, b) =>
  path.relative(root, a).split(path.sep).join("/").localeCompare(path.relative(root, b).split(path.sep).join("/")),
);

const entries = [];
let localSize = 0;
for (const full of sourceFiles) {
  const rel = path.relative(root, full).split(path.sep).join("/");
  const data = fs.readFileSync(full);
  const compressed = zlib.deflateRawSync(data, { level: 9 });
  const crc = crc32(data);
  const { time, day } = dosDateTime(fs.statSync(full).mtime);
  const name = Buffer.from(rel, "utf8");
  entries.push({ name, compressed, crc, size: data.length, time, day, offset: localSize });
  localSize += 30 + name.length + compressed.length;
}

const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0);
const output = Buffer.alloc(localSize + centralSize + 22);
let cursor = 0;

for (const entry of entries) {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(entry.time, 10);
  header.writeUInt16LE(entry.day, 12);
  header.writeUInt32LE(entry.crc, 14);
  header.writeUInt32LE(entry.compressed.length, 18);
  header.writeUInt32LE(entry.size, 22);
  header.writeUInt16LE(entry.name.length, 26);
  header.writeUInt16LE(0, 28);
  header.copy(output, cursor);
  cursor += header.length;
  entry.name.copy(output, cursor);
  cursor += entry.name.length;
  entry.compressed.copy(output, cursor);
  cursor += entry.compressed.length;
}

const centralOffset = cursor;
for (const entry of entries) {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(0x031e, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(8, 10);
  header.writeUInt16LE(entry.time, 12);
  header.writeUInt16LE(entry.day, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(entry.compressed.length, 20);
  header.writeUInt32LE(entry.size, 24);
  header.writeUInt16LE(entry.name.length, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  header.writeUInt32LE(entry.offset, 42);
  header.copy(output, cursor);
  cursor += header.length;
  entry.name.copy(output, cursor);
  cursor += entry.name.length;
}
const centralEnd = cursor;

const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(0, 4);
eocd.writeUInt16LE(0, 6);
eocd.writeUInt16LE(entries.length, 8);
eocd.writeUInt16LE(entries.length, 10);
eocd.writeUInt32LE(centralEnd - centralOffset, 12);
eocd.writeUInt32LE(centralOffset, 16);
eocd.writeUInt16LE(0, 20);
eocd.copy(output, cursor);

const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });
const zipName = `${manifest.name}-${version}.zip`;
const zipPath = path.join(distDir, zipName);
fs.writeFileSync(zipPath, output);
const sha256 = crypto.createHash("sha256").update(output).digest("hex");
fs.writeFileSync(path.join(distDir, "SHA256SUMS.txt"), `${sha256} *${zipName}\n`, "utf8");

process.stdout.write(
  `packaged ${zipName}: ${entries.length} files, ${(output.length / 1024).toFixed(1)} KB, sha256 ${sha256}\n`,
);
