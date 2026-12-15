/* 中国法律知识库 · macOS .app 构建脚本
 * 用法：node build-mac.js [--arch=universal|arm64|x64]
 *
 * 产物：dist/ChinaLawKB-macOS-<arch>-1.1.0.zip，内含一个自包含 ChinaLawKB.app：
 *   Contents/Info.plist            应用元数据（显示名「中国法律知识库」）
 *   Contents/MacOS/launcher        POSIX sh 启动器（按 uname -m 选运行时）
 *   Contents/MacOS/node-arm64      官方 macOS Node 22 Mach-O 二进制（已签名，无需 SEA 注入）
 *   Contents/MacOS/node-x64        同上（universal 包才含两份）
 *   Contents/Resources/assets.bin  app/ 全部资源打包成单一文件（sea-entry.js 读取）
 *   Contents/Resources/sea-entry.js 服务端入口（与 Windows 版同一份）
 *   Contents/Resources/app.icns    天平图标（make-icns.py 由现有 PNG 生成）
 *
 * 为什么不用 Node SEA 注入：macOS 要求注入后的 Mach-O 必须 codesign，
 * 而本机 / CI 通常没有 Apple 签名环境；改用官方已签名 Node 二进制 + 单文件资源包，
 * 同样做到「一个 .app、无附加文件、无需预装 Node」。
 *
 * Node 二进制默认从 .mac-node/ 缓存读取；缺失时自动从 nodejs.org 下载官方 tar.xz。
 * 可用 MAC_NODE_DIR 指向已有 node-arm64 / node-x64 的目录。需要 curl 与 Python 3。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = __dirname;
const APP = path.join(ROOT, "app");
const DIST = path.join(ROOT, "dist");
const VERSION = "1.1.0";
const NODE_VER = "22.14.0";
const BUNDLE_ID = "cn.chinalawkb.app";
const APP_DIR = path.join(DIST, "ChinaLawKB.app");

function arg(k, d) {
  const p = process.argv.find(a => a.startsWith("--" + k + "="));
  return p ? p.slice(k.length + 3) : d;
}
const ARCH = arg("arch", "universal");
if (["universal", "arm64", "x64"].indexOf(ARCH) < 0) throw new Error("--arch 必须是 universal | arm64 | x64");
const ARCHES = ARCH === "universal" ? ["arm64", "x64"] : [ARCH];
const PY = process.env.PYTHON || "python";

/* ---------- 1. macOS Node 运行时 ---------- */
function verifyMachO(p, arch) {
  const fd = fs.openSync(p, "r");
  const b = Buffer.alloc(16);
  fs.readSync(fd, b, 0, 16, 0);
  fs.closeSync(fd);
  if (b.readUInt32LE(0) !== 0xfeedfacf) throw new Error("不是 64 位 Mach-O：" + p);
  const want = arch === "arm64" ? 0x0100000c : 0x01000007;
  const got = b.readInt32LE(4);
  if (got !== want) throw new Error("架构不符 " + p + "：期望 " + want.toString(16) + "，实际 " + got.toString(16));
  return true;
}
function nodeBinary(arch) {
  const cache = process.env.MAC_NODE_DIR || path.join(ROOT, ".mac-node");
  fs.mkdirSync(cache, { recursive: true });
  const out = path.join(cache, "node-" + arch);
  if (fs.existsSync(out)) { verifyMachO(out, arch); return out; }
  const name = "node-v" + NODE_VER + "-darwin-" + arch;
  const xz = path.join(cache, name + ".tar.xz");
  const url = "https://nodejs.org/dist/v" + NODE_VER + "/" + name + ".tar.xz";
  console.log("[node] 下载 " + url);
  execFileSync("curl", ["-sS", "--ssl-no-revoke", "-L", "--max-time", "900", "--retry", "2", "-o", xz, url],
    { stdio: "inherit" });
  execFileSync(PY, ["-c",
    "import tarfile,sys;t=tarfile.open(sys.argv[1],'r:xz');open(sys.argv[2],'wb').write(t.extractfile(sys.argv[3]).read())",
    xz, out, name + "/bin/node"], { stdio: "inherit" });
  verifyMachO(out, arch);
  console.log("[node] " + arch + " 运行时就绪：" + (fs.statSync(out).size / 1048576).toFixed(1) + " MiB");
  return out;
}

/* ---------- 2. 单文件资源包 assets.bin ---------- */
function buildAssetPack(out) {
  const files = fs.readdirSync(APP).filter(f => fs.statSync(path.join(APP, f)).isFile()).sort();
  const names = files.map(f => "app/" + f);
  const head = Buffer.alloc(9);
  head.write("CLKB", 0, "ascii");
  head.writeUInt8(1, 4);
  head.writeUInt32LE(names.length, 5);
  const chunks = [head];
  for (const n of names) {
    const nb = Buffer.from(n, "utf8");
    const e = Buffer.alloc(2 + nb.length + 4);
    e.writeUInt16LE(nb.length, 0);
    nb.copy(e, 2);
    e.writeUInt32LE(fs.statSync(path.join(ROOT, n)).size, 2 + nb.length);
    chunks.push(e);
  }
  for (const n of names) chunks.push(fs.readFileSync(path.join(ROOT, n)));
  fs.writeFileSync(out, Buffer.concat(chunks));
  console.log("[assets] 已打包 " + names.length + " 个资源：" + (fs.statSync(out).size / 1048576).toFixed(2) + " MiB");
}

/* ---------- 3. Info.plist / launcher / icns ---------- */
function plist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
\t<key>CFBundleDisplayName</key><string>中国法律知识库</string>
\t<key>CFBundleName</key><string>中国法律知识库</string>
\t<key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
\t<key>CFBundleExecutable</key><string>launcher</string>
\t<key>CFBundleIconFile</key><string>app.icns</string>
\t<key>CFBundlePackageType</key><string>APPL</string>
\t<key>CFBundleSignature</key><string>CLKB</string>
\t<key>CFBundleShortVersionString</key><string>${VERSION}</string>
\t<key>CFBundleVersion</key><string>${VERSION}</string>
\t<key>LSMinimumSystemVersion</key><string>11.0</string>
\t<key>NSHighResolutionCapable</key><true/>
\t<key>NSHumanReadableCopyright</key><string>China Law KB</string>
</dict>
</plist>
`;
}
const LAUNCHER = `#!/bin/sh
# ChinaLawKB macOS launcher — 按 CPU 架构选择应用包内的 Node 运行时
HERE="$(cd "$(dirname "$0")" && pwd)" || exit 1
CONTENTS="$(cd "$HERE/.." && pwd)" || exit 1
RES="$CONTENTS/Resources"
case "$(uname -m)" in
  arm64|aarch64) NODE="$HERE/node-arm64" ;;
  *)             NODE="$HERE/node-x64" ;;
esac
if [ ! -x "$NODE" ]; then
  for f in "$HERE"/node-*; do
    if [ -x "$f" ]; then NODE="$f"; break; fi
  done
fi
if [ ! -x "$NODE" ]; then
  /usr/bin/osascript -e 'display alert "中国法律知识库" message "应用包内缺少 Node 运行时，请重新下载完整的 .app。"' 2>/dev/null
  exit 1
fi
export CHINALAWKB_ASSETS="$RES/assets.bin"
cd "$HOME" || exit 1
exec "$NODE" "$RES/sea-entry.js" "$@"
`;

/* ---------- 4. zip（保留 Unix 可执行位，否则解压后 .app 无法启动） ---------- */
function makeZip(appDir, out) {
  const script = `
import os, sys, zipfile
root, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9, allowZip64=True) as z:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort(); filenames.sort()
        for name in dirnames:
            rel = os.path.relpath(os.path.join(dirpath, name), os.path.dirname(root)).replace(os.sep, '/')
            zi = zipfile.ZipInfo(rel + '/')
            zi.external_attr = (0o40755 << 16) | 0x10
            z.writestr(zi, b'')
        for name in filenames:
            p = os.path.join(dirpath, name)
            rel = os.path.relpath(p, os.path.dirname(root)).replace(os.sep, '/')
            z.write(p, rel)
            mode = 0o755 if (name == 'launcher' or name.startswith('node-')) else 0o644
            z.getinfo(rel).external_attr = (0o100000 | mode) << 16
print('[zip] %s  %.1f MiB' % (out, os.path.getsize(out) / 1048576))
`;
  execFileSync(PY, ["-c", script, appDir, out], { stdio: "inherit" });
}

/* ---------- 主流程 ---------- */
function main() {
  const nodes = ARCHES.map(a => ({ arch: a, path: nodeBinary(a) }));
  fs.rmSync(APP_DIR, { recursive: true, force: true });
  const MACOS = path.join(APP_DIR, "Contents", "MacOS");
  const RES = path.join(APP_DIR, "Contents", "Resources");
  fs.mkdirSync(MACOS, { recursive: true });
  fs.mkdirSync(RES, { recursive: true });
  fs.mkdirSync(DIST, { recursive: true });

  fs.writeFileSync(path.join(APP_DIR, "Contents", "Info.plist"), plist(), "utf8");
  fs.writeFileSync(path.join(MACOS, "launcher"), LAUNCHER, "utf8");   // LF 换行，zip 中标记 0755
  fs.copyFileSync(path.join(ROOT, "sea-entry.js"), path.join(RES, "sea-entry.js"));
  for (const n of nodes) fs.copyFileSync(n.path, path.join(MACOS, "node-" + n.arch));
  buildAssetPack(path.join(RES, "assets.bin"));
  execFileSync(PY, ["make-icns.py", path.join(RES, "app.icns")], { cwd: ROOT, stdio: "inherit" });

  const zip = path.join(DIST, "ChinaLawKB-macOS-" + ARCH + "-" + VERSION + ".zip");
  makeZip(APP_DIR, zip);
  console.log("\n完成：" + zip);
  console.log("验证：python -c \"import zipfile;z=zipfile.ZipFile(r'" + zip + "');print(z.namelist())\"");
}
main();
