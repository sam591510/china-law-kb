/* 中国法律知识库 · 单文件 exe / macOS .app 入口
 *
 * 构建产物内嵌：
 *   - Node 运行时（Windows: SEA 注入；macOS: .app 内官方 Mach-O 二进制）
 *   - app/ 下全部静态资源（Windows: node:sea assets；macOS: 单文件 assets.bin）
 *   - 本地 HTTP 服务（静态站点 + /health + /api/* + 自动同步轮询 + 原生窗口控制）
 * 双击后：探测/复用 18730 服务，拉起 Edge / Chrome 独立窗口；无需预先安装 Node 或 PWA。
 *
 * 跨平台：同一份入口按 process.platform 分支。macOS 下
 *   - 数据目录 ~/Library/Application Support/ChinaLawKB/
 *   - 浏览器为 Google Chrome / Microsoft Edge / Chromium，找不到时退回系统默认浏览器
 *   - 一律使用标准系统标题栏，不加载 winctl.ps1、不调用 PowerShell / Win32
 *
 * 便携版（别人机器，无已安装 PWA）走原生无边框：
 *   1) 以 --app=<url>?frameless=1 打开专用 profile 的独立窗口；
 *   2) 网页把标题设为唯一 ASCII 标记，请求 /api/window?action=ensure；
 *   3) 服务端用 PowerShell(-EncodedCommand) 反射式 Win32 去掉 WS_CAPTION；
 *   4) 成功后网页才显示自绘的「最小化 / 最大化 / 关闭」并启用顶栏拖拽。
 *   任何一步失败都自动降级为普通系统标题栏，绝不会出现既没标题栏又关不掉窗口的情况。
 *
 * 参数（供测试 / 高级使用）：
 *   --port=N        强制自起服务在端口 N（不复用已有服务）
 *   --no-browser    只起服务、不打开浏览器
 *   --no-frameless  禁用原生无边框（排查兼容问题时使用）
 *   --framed        同 --no-frameless；exe 文件名含「有边框 / Framed」时也会自动生效
 * 有边框版：文件名带「有边框」或 Framed 的 exe 双击即用标准系统标题栏与边框，
 *   不去 WS_CAPTION、不显示自绘窗口按钮；其余行为（内嵌资源 / 18730 服务 / 自动同步）完全一致。
 * 直接 `node sea-entry.js` 也可运行（非 SEA 且无资源包时从磁盘 app/ 读取资源，便于调试）。
 * 设置 CHINALAWKB_ASSETS=<assets.bin> 时从单文件资源包读取（macOS .app 使用）。
 */
"use strict";
const http = require("http");
const https = require("https");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile, spawn } = require("child_process");
const { URL } = require("url");

let sea = null;
try { sea = require("node:sea"); } catch (e) { sea = null; }
const IN_SEA = !!(sea && sea.isSea());
const IS_MAC = process.platform === "darwin";

const ARGV = process.argv.slice(2);
const opt = (k, d) => {
  const p = ARGV.find(a => a.startsWith("--" + k + "="));
  return p ? p.slice(k.length + 3) : d;
};
const NO_BROWSER = ARGV.includes("--no-browser");
// 有边框版：命令行显式指定，或 exe 文件名带「有边框 / Framed」标记（便于另存一份独立版本）
// macOS 没有 Win32 窗口控制，一律使用标准系统标题栏
const NO_FRAMELESS = IS_MAC || ARGV.includes("--no-frameless") || ARGV.includes("--framed") ||
  /有边框|framed/i.test(path.basename(process.execPath));
const FORCE_PORT = Number(opt("port", 0)) || 0;
const DEFAULT_PORT = 18730;
const HOST = "127.0.0.1";
const PWA_ID = "obbbhjjbndeclmlbeopiafghfdeiekjc";
const WIN_TITLE = "ChinaLawKB-Frameless";

/* ---------------- 内嵌资源 ---------------- */
const ASSETS = {
  "/": "app/index.html", "/index.html": "app/index.html",
  "/app.css": "app/app.css", "/app.js": "app/app.js",
  "/data.js": "app/data.js", "/official.js": "app/official.js",
  "/graph.js": "app/graph.js",
  "/sw.js": "app/sw.js", "/manifest.webmanifest": "app/manifest.webmanifest",
  "/icon.ico": "app/icon.ico",
  "/icon-16.png": "app/icon-16.png", "/icon-32.png": "app/icon-32.png",
  "/icon-48.png": "app/icon-48.png", "/icon-64.png": "app/icon-64.png",
  "/icon-96.png": "app/icon-96.png", "/icon-128.png": "app/icon-128.png",
  "/icon-192.png": "app/icon-192.png", "/icon-256.png": "app/icon-256.png",
  "/icon-512.png": "app/icon-512.png",
  "/SourceHanSerifSC.woff2": "app/SourceHanSerifSC.woff2"
};
const WINCTL_ASSET = "app/winctl.ps1";
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8", ".png": "image/png",
  ".ico": "image/x-icon", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8", ".woff2": "font/woff2"
};
/* macOS .app 用单文件资源包替代 node:sea assets。
 * 格式：magic "CLKB" | version u8 | count u32LE |
 *       索引项 × count: nameLen u16LE + name(utf8) + dataLen u32LE | 数据区顺序拼接。
 * 由 build-mac.js 生成，与 app/ 目录内容一一对应，避免 .app 内出现几十个散文件。 */
function loadAssetPack() {
  const f = process.env.CHINALAWKB_ASSETS;
  if (!f) return null;
  try {
    const b = fs.readFileSync(f);
    if (b.toString("ascii", 0, 4) !== "CLKB") throw new Error("bad magic");
    if (b.readUInt8(4) !== 1) throw new Error("unsupported version");
    const n = b.readUInt32LE(5);
    let off = 9;
    const entries = [];
    for (let i = 0; i < n; i++) {
      const nl = b.readUInt16LE(off); off += 2;
      const name = b.toString("utf8", off, off + nl); off += nl;
      const len = b.readUInt32LE(off); off += 4;
      entries.push({ name: name, len: len });
    }
    const map = new Map();
    for (const e of entries) { map.set(e.name, b.subarray(off, off + e.len)); off += e.len; }
    if (off !== b.length) throw new Error("length mismatch");
    return map;
  } catch (e) {
    console.error("[assets] " + String(e.message || e));
    return null;
  }
}
const ASSET_PACK = loadAssetPack();
function assetBuf(key) {
  if (IN_SEA) return Buffer.from(sea.getAsset(key));
  if (ASSET_PACK) {
    const b = ASSET_PACK.get(key);
    if (b) return Buffer.from(b);
    throw new Error("asset missing in pack: " + key);
  }
  return fs.readFileSync(path.join(__dirname, key));
}
function assetText(key) { return assetBuf(key).toString("utf8"); }

/* ---------------- 上游代理（联网补充 / 官方检索） ---------------- */
const UPSTREAM = "https://flk.npc.gov.cn";
const HOSTNAME = "flk.npc.gov.cn";
const STATUS = { 1: "已废止", 3: "现行有效", 4: "尚未生效" };
function payload(extra) {
  return Object.assign({
    searchRange: 1, sxrq: [], gbrq: [], sxx: [], searchType: 2,
    xgzlSearch: false, searchContent: "",
    orderByParam: { order: "-1", sort: "gbrq" },
    flfgCodeId: [], zdjgCodeId: [], gbrqYear: [],
    pageNum: 1, pageSize: 50
  }, extra || {});
}
function directPost(pathName, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body), "utf8");
    const req = https.request({
      host: HOSTNAME, port: 443, path: pathName, method: "POST",
      headers: {
        "Content-Type": "application/json", "Content-Length": data.length,
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"
      }, timeout: 20000
    }, r => {
      let s = ""; r.setEncoding("utf8");
      r.on("data", c => s += c);
      r.on("end", () => { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error("non-JSON upstream")); } });
    });
    req.on("timeout", () => req.destroy(new Error("upstream timeout")));
    req.on("error", reject);
    req.write(data); req.end();
  });
}
function curlPost(pathName, body) {
  return new Promise((resolve, reject) => {
    const args = ["-sS", "--max-time", "25", "-X", "POST", UPSTREAM + pathName,
      "-H", "Content-Type: application/json", "-H", "Accept: application/json", "--data-binary", "@-"];
    const p = execFile("curl", args, { maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) return reject(new Error("curl failed: " + String(stderr || err.message).slice(0, 140)));
        try { resolve(JSON.parse(stdout)); } catch (e) { reject(new Error("non-JSON upstream")); }
      });
    if (p.stdin) { p.stdin.on("error", () => {}); p.stdin.end(JSON.stringify(body)); }
  });
}
async function upstream(pathName, body) {
  try { return await directPost(pathName, body); }
  catch (e) { return await curlPost(pathName, body); }
}
function normalizeRows(rows) {
  return (rows || []).map(r => ({
    title: String(r.title || "").replace(/<[^>]*>/g, "").trim(),
    bbbs: String(r.bbbs || ""), gbrq: String(r.gbrq || ""), sxrq: String(r.sxrq || ""),
    sxx: r.sxx == null ? "" : r.sxx, status: STATUS[r.sxx] || String(r.sxx || ""),
    office: String(r.zdjgName || ""), kind: String(r.flxz || ""),
    url: r.bbbs ? (UPSTREAM + "/detail?id=" + r.bbbs) : ""
  })).filter(x => x.title).sort((a, b) => String(b.gbrq).localeCompare(String(a.gbrq)));
}

/* ---------------- 自动同步：变更基线与轮询 ----------------
 * 与 sync-service.js 同构，但状态文件放到用户数据目录
 * （Windows: %LOCALAPPDATA%\ChinaLawKB\；macOS: ~/Library/Application Support/ChinaLawKB\），
 * 不写 exe / .app 所在目录，避免只读介质与权限问题，因此换机器也能自动入库。 */
const POLL_MS = 3 * 60 * 1000;
const MAX_CHANGES = 300;
const BASELINE = "2026-10-22";
function dataDir() {
  const base = IS_MAC
    ? path.join(os.homedir(), "Library", "Application Support")
    : (process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"));
  const d = path.join(base, "ChinaLawKB");
  try { fs.mkdirSync(d, { recursive: true }); return d; }
  catch (e) { return os.tmpdir(); }
}
const STATE_FILE = path.join(dataDir(), "sync-state.json");
let state = {
  version: 2, baseline: BASELINE, seen: {}, changes: [],
  lastCheck: "", lastOk: "", lastError: "", checks: 0
};
function loadState() {
  try {
    const o = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    if (o && typeof o === "object") {
      state = Object.assign(state, o);
      if (!state.seen || typeof state.seen !== "object" || Array.isArray(state.seen)) state.seen = {};
      if (!Array.isArray(state.changes)) state.changes = [];
      if (!state.baseline) state.baseline = BASELINE;
    }
  } catch (e) { /* 首次运行 */ }
}
function saveState() {
  try {
    const tmp = STATE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1), "utf8");
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) { /* 只读环境：内存态仍可用 */ }
}
function normTitle(s) {
  return String(s || "").replace(/[《》〈〉\s·、,，。.．:：;；()（）"'“”]/g, "");
}
function keyOf(r) { return r.bbbs || (normTitle(r.title) + "|" + r.gbrq); }
function findPrevTitle(title, seen) {
  const k = normTitle(title);
  if (k.length < 4) return null;
  for (const key in seen) if (normTitle(seen[key].title) === k) return seen[key];
  return null;
}
let checking = false, seq = 0;
function nextId(t) { seq += 1; return "c" + t.toString(36) + "-" + seq.toString(36); }
function changeRecord(now, type, r, prev) {
  return {
    id: nextId(now.getTime()), type: type,
    title: r.title, bbbs: r.bbbs, gbrq: r.gbrq, sxrq: r.sxrq,
    sxx: r.sxx, status: r.status, office: r.office, kind: r.kind, url: r.url,
    detectedAt: now.toISOString(),
    prev: prev ? { gbrq: prev.gbrq, sxx: prev.sxx, status: prev.status, bbbs: prev.bbbs } : null
  };
}
async function checkUpstream() {
  if (checking) return state;
  checking = true;
  const now = new Date();
  state.lastCheck = now.toISOString();
  try {
    const d = await upstream("/law-search/search/list", payload({ pageSize: 50 }));
    if (!d || d.code !== 200) throw new Error((d && d.msg) || "upstream search failed");
    const rows = normalizeRows(d.rows || []);
    const isFirst = Object.keys(state.seen).length === 0;
    const added = [];
    for (const r of rows) {
      const key = keyOf(r), prev = state.seen[key];
      let rec = null;
      if (!prev) {
        const earlier = findPrevTitle(r.title, state.seen);
        rec = changeRecord(now, earlier ? "amended" : "new", r, earlier);
        // 首次建立基线：快照日之前的历史记录只登记、不产生变更，避免一次性灌入历史清单
        if (isFirst && String(r.gbrq) <= state.baseline) rec = null;
      } else if (String(prev.sxx) !== String(r.sxx) || prev.status !== r.status) {
        rec = changeRecord(now, "status", r, prev);
      }
      if (rec) added.push(rec);
      state.seen[key] = {
        title: r.title, bbbs: r.bbbs, gbrq: r.gbrq, sxrq: r.sxrq,
        sxx: r.sxx, status: r.status, office: r.office, url: r.url
      };
    }
    if (added.length) {
      state.changes.push.apply(state.changes, added);
      if (state.changes.length > MAX_CHANGES) state.changes = state.changes.slice(-MAX_CHANGES);
    }
    state.lastOk = now.toISOString();
    state.lastError = "";
    state.checks = (state.checks || 0) + 1;
    saveState();
  } catch (e) {
    state.lastError = String(e.message || e);
    saveState();
  } finally { checking = false; }
  return state;
}
function changesSince(since) {
  if (!since) return state.changes;
  const i = state.changes.findIndex(c => c.id === since);
  return i < 0 ? state.changes : state.changes.slice(i + 1);
}
let FRAMELESS_OK = false;
function syncInfo() {
  return {
    ok: true, service: "China Law KB portable exe", portable: true, port: PORT,
    platform: process.platform, assetPack: !!ASSET_PACK,
    autoSync: true, pollMs: POLL_MS, baseline: state.baseline,
    lastCheck: state.lastCheck, lastOk: state.lastOk, lastError: state.lastError,
    checks: state.checks || 0, total: state.changes.length,
    frameless: FRAMELESS_OK, framed: NO_FRAMELESS, upstream: UPSTREAM, time: new Date().toISOString()
  };
}

/* ---------------- 原生窗口控制（PowerShell 反射式 Win32） ----------------
 * 用 -EncodedCommand 直接传脚本，不写 .ps1 到磁盘、不受 ExecutionPolicy 对脚本文件的限制。
 * 只在「便携版 --app 窗口」启用；本机已安装 PWA 时仍走 WCO 原路径。 */
function psPath() {
  const p = path.join(process.env.SystemRoot || "C:\\Windows", "System32",
    "WindowsPowerShell", "v1.0", "powershell.exe");
  try { return fs.existsSync(p) ? p : "powershell.exe"; } catch (e) { return "powershell.exe"; }
}
function psScript(action) {
  let s;
  try { s = assetText(WINCTL_ASSET); } catch (e) { return null; }
  return "$Action='" + action + "'; $Title='" + WIN_TITLE + "';\r\n" + s;
}
function parsePs(s, action) {
  const i = s.indexOf("{"), j = s.lastIndexOf("}");
  if (i < 0 || j <= i) return { ok: false, action: action, error: "no json output", raw: s.trim().slice(0, 160) };
  try { return JSON.parse(s.slice(i, j + 1)); }
  catch (e) { return { ok: false, action: action, error: "bad json", raw: s.trim().slice(0, 160) }; }
}
function winCtl(action) {
  if (IS_MAC) return Promise.resolve({ ok: false, action: action, frameless: false, error: "unsupported on macOS" });
  return new Promise(resolve => {
    const s = psScript(action);
    if (!s) return resolve({ ok: false, action: action, error: "winctl asset unavailable" });
    const b64 = Buffer.from(s, "utf16le").toString("base64");
    execFile(psPath(),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", b64],
      { encoding: "utf8", timeout: 20000, windowsHide: true, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err && !stdout) return resolve({ ok: false, action: action, error: String(err.message || err).slice(0, 160) });
        resolve(parsePs(String(stdout || ""), action));
      });
  });
}
function winCtlAsync(action) {
  if (IS_MAC) return;
  // 拖拽会进入系统移动循环并阻塞到鼠标松开，故不等待结果
  const s = psScript(action);
  if (!s) return;
  const b64 = Buffer.from(s, "utf16le").toString("base64");
  try {
    const c = spawn(psPath(),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", b64],
      { stdio: "ignore", windowsHide: true });
    c.unref();
  } catch (e) {}
}

/* 启动后把独立窗口托到最大化。
 * PWA(--app-id) 路径不接受 --window-size 等启动参数，窗口几何由浏览器按
 * 自身保存的站点状态决定；配置文件又会在启动时被回写覆盖，因此直接在
 * 启动器侧用 Win32 句柄定位独立浏览器窗口并 SW_MAXIMIZE。
 * 匹配规则：可见顶层窗口 + 进程为 msedge/chrome/msedgewebview2 + 标题以
 * 「中国法律知识库」开头，或句柄对应命令行含本机服务端口（最稳，不依赖中文）。
 * 仅在窗口尚未最大化时执行，不影响用户后续手动还原。 */
function scheduleMaximize(port) {
  if (IS_MAC) return;
  const ps = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$port='" + port + "'",
    "$prefix=[char]0x4E2D+[char]0x56FD+[char]0x6CD5+[char]0x5F8B+[char]0x77E5+[char]0x8BC6+[char]0x5E93",
    "Add-Type @'",
    "using System;using System.Text;",
    "using System.Runtime.InteropServices;",
    "public class ML {",
    "  [DllImport(\"user32.dll\")] public static extern bool IsZoomed(IntPtr h);",
    "  [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h,int n);",
    "  public delegate bool EnumWindows(IntPtr h,IntPtr l);",
    "  [DllImport(\"user32.dll\")] public static extern bool EnumWindows(EnumWindows cb,IntPtr l);",
    "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);",
    "  [DllImport(\"user32.dll\")] public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);",
    "  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr h);",
    "}",
    "'@",
    "$hit=[IntPtr]::Zero",
    "[ML]::EnumWindows({ param($h,$l)",
    "  if(-not [ML]::IsWindowVisible($h)){return $true}",
    "  $pid=0",
    "  [void][ML]::GetWindowThreadProcessId($h,[ref]$pid)",
    "  $pr=Get-Process -Id $pid -ErrorAction SilentlyContinue",
    "  if(-not $pr){return $true}",
    "  $pn=$pr.ProcessName",
    "  if($pn -ne 'msedge' -and $pn -ne 'chrome' -and $pn -ne 'msedgewebview2'){return $true}",
    "  $sb=New-Object System.Text.StringBuilder 256",
    "  [void][ML]::GetWindowText($h,$sb,256)",
    "  $t=$sb.ToString()",
    "  $matchTitle=$t -and $t.StartsWith($prefix)",
    "  $matchCmd=$false",
    "  try { $cli=(Get-CimInstance Win32_Process -Filter ('ProcessId='+$pid)).CommandLine; if($cli -and $cli.Contains('127.0.0.1:'+$port)){$matchCmd=$true} } catch {}",
    "  if($matchTitle -or $matchCmd){ $script:hit=$h }",
    "  return $true",
    "},[IntPtr]::Zero) | Out-Null",
    "if($hit -ne [IntPtr]::Zero -and -not [ML]::IsZoomed($hit)){ [ML]::ShowWindow($hit,3) | Out-Null }"
  ].join("\r\n");
  const b64 = Buffer.from(ps, "utf16le").toString("base64");
  [1200, 2600, 4500, 7000].forEach(t => setTimeout(() => {
    try {
      const c = spawn(psPath(),
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", b64],
        { stdio: "ignore", windowsHide: true });
      c.unref();
    } catch (e) {}
  }, t));
}

/* ---------------- HTTP ---------------- */
function json(res, code, obj) {
  const buf = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8", "Content-Length": buf.length,
    "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "*", "Cache-Control": "no-store"
  });
  res.end(buf);
}
let PORT = DEFAULT_PORT;
function serveStatic(req, res, u) {
  let p;
  try { p = decodeURIComponent(u.pathname); } catch (e) { p = u.pathname; }
  if (p === "/" || p === "") p = "/index.html";
  const key = ASSETS[p];
  if (!key) return json(res, 404, { ok: false, error: "not found: " + p });
  let buf;
  try { buf = assetBuf(key); } catch (e) { return json(res, 404, { ok: false, error: "asset missing" }); }
  // 端口非默认时，改写前端里的本机服务地址，保证联网状态与 API 可用
  if (PORT !== DEFAULT_PORT && /\.(html|js|css)$/.test(key)) {
    buf = Buffer.from(buf.toString("utf8").split("127.0.0.1:" + DEFAULT_PORT).join("127.0.0.1:" + PORT), "utf8");
  }
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(key).toLowerCase()] || "application/octet-stream",
    "Content-Length": buf.length, "Cache-Control": "no-cache",
    "Service-Worker-Allowed": "/", "X-Content-Type-Options": "nosniff"
  });
  if (req.method === "HEAD") return res.end();
  res.end(buf);
}
const server = http.createServer(async (req, res) => {
  let u;
  try { u = new URL(req.url, "http://" + HOST + ":" + PORT); }
  catch (e) { return json(res, 400, { ok: false, error: "bad request" }); }
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*" });
    return res.end();
  }
  const p = u.pathname;
  if (p === "/health") return json(res, 200, syncInfo());
  if (p === "/api/changes") {
    const since = u.searchParams.get("since") || "";
    const list = changesSince(since);
    return json(res, 200, Object.assign(syncInfo(), { since: since, changes: list, count: list.length }));
  }
  if (p === "/api/sync-status") {
    return json(res, 200, Object.assign(syncInfo(), { recent: state.changes.slice(-10).reverse() }));
  }
  if (p === "/api/force-check") {
    await checkUpstream();
    return json(res, 200, Object.assign(syncInfo(), { forced: true }));
  }
  if (p === "/api/window") {
    const a = String(u.searchParams.get("action") || "status").toLowerCase();
    if (a === "drag") { winCtlAsync("drag"); return json(res, 200, { ok: true, action: "drag", async: true }); }
    if (["ensure", "status", "measure", "min", "max", "toggle", "close"].indexOf(a) < 0)
      return json(res, 400, { ok: false, error: "unsupported action" });
    const r = await winCtl(a);
    if (a === "ensure" && r.ok && r.frameless) FRAMELESS_OK = true;
    if (a === "status") r.framelessOK = FRAMELESS_OK;
    return json(res, 200, r);
  }
  if (p === "/api/latest") {
    try {
      const n = Math.max(1, Math.min(100, Number(u.searchParams.get("size")) || 30));
      const d = await upstream("/law-search/search/list", payload({ pageSize: n }));
      if (!d || d.code !== 200) throw new Error((d && d.msg) || "upstream failed");
      const rows = normalizeRows(d.rows || []).slice(0, n);
      const cut = String(u.searchParams.get("since") || "").slice(0, 10);
      return json(res, 200, { ok: true, generated: cut, source: UPSTREAM, total: d.total || rows.length,
        newer: rows.filter(x => String(x.gbrq) > cut).length, laws: rows, fetched: new Date().toISOString() });
    } catch (e) { return json(res, 502, { ok: false, error: String(e.message || e) }); }
  }
  if (p === "/api/search") {
    try {
      const q = u.searchParams.get("q") || "";
      const d = await upstream("/law-search/search/list", payload({ searchContent: q, searchRange: 2, pageSize: 20 }));
      return json(res, 200, { ok: true, query: q, total: d.total, rows: d.rows || [] });
    } catch (e) { return json(res, 502, { ok: false, error: String(e.message || e) }); }
  }
  return serveStatic(req, res, u);
});

/* ---------------- 端口与浏览器 ---------------- */
function probe(port) {
  return new Promise(resolve => {
    const req = http.request({ host: HOST, port, path: "/health", method: "GET", timeout: 900 }, r => {
      let s = ""; r.setEncoding("utf8");
      r.on("data", c => s += c);
      r.on("end", () => {
        let ok = false;
        try { const j = JSON.parse(s); ok = !!j.ok && /China Law KB/i.test(String(j.service || "")); } catch (e) {}
        resolve(ok);
      });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.end();
  });
}
function listen(port) {
  return new Promise((resolve, reject) => {
    const onErr = e => { server.removeListener("listening", onOk); reject(e); };
    const onOk = () => { server.removeListener("error", onErr); resolve(port); };
    server.once("error", onErr);
    server.once("listening", onOk);
    server.listen(port, HOST);
  });
}
async function listenAuto(start) {
  for (let p = start; p < start + 20; p++) {
    try { return await listen(p); } catch (e) { if (e.code !== "EADDRINUSE") throw e; }
  }
  throw new Error("no free port near " + start);
}
function findBrowser() {
  const cands = IS_MAC ? [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    path.join(os.homedir(), "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
    path.join(os.homedir(), "Applications", "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge")
  ] : [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe")
  ];
  for (const p of cands) { try { if (fs.existsSync(p)) return p; } catch (e) {} }
  return null;
}
/* 查找含已安装 PWA 资源的 Edge profile 目录。
 * --app= 模式下 Edge 只用站点 favicon 作窗口/任务栏图标，而 Chromium 的 favicon
 * 缓存最大只有 32px，48/64px 位置会把 16px 帧拉伸，图标必然发糊。
 * --app-id= 模式则使用 manifest 声明的全尺寸图标，因此优先走 PWA 模式。 */
function pwaProfileDir() {
  if (IS_MAC) return null;   // --app-id= 的 PWA_ID 是 Windows Edge 专用，macOS 直接走 --app=
  const cands = [
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "User Data"),
    path.join(dataDir(), "EdgeProfile")
  ];
  for (const d of cands) {
    try {
      const wa = path.join(d, "Default", "Web Applications");
      if (fs.readdirSync(wa).some(n => n.indexOf(PWA_ID) >= 0)) return d;
      if (fs.existsSync(path.join(wa, "Manifest Resources", PWA_ID))) return d;
    } catch (e) {}
  }
  return null;
}
/* 已安装 PWA 会把站点状态（窗口几何、上次标题栏状态）缓存在常规 Edge profile。
 * 每次启动后直接改写缓存里的站点窗口状态为最大化铺满，覆盖其旧的常规尺寸；
 * 否则 PWA 首次启动读旧缓存，前端框架再把自己的状态写回磁盘。 */
function repairPwaCache() {
  if (IS_MAC) return;
  const profile = pwaProfileDir();
  if (!profile) return;
  const pref = path.join(profile, "Default", "Preferences");
  try {
    const j = JSON.parse(fs.readFileSync(pref, "utf8"));
    const prefix = "_crx__" + PWA_ID;
    let touched = false;
    const wp = j.browser && j.browser.window_placement;
    if (wp) { wp.maximized = true; wp.left = 0; wp.top = 0; wp.right = 1536; wp.bottom = 912; touched = true; }
    const ap = j.browser && j.browser.app_window_placement;
    if (ap) {
      for (const k of Object.keys(ap)) {
        if (k.indexOf(prefix) < 0) continue;
        const h = ap[k] && ap[k].html ? ap[k].html : ap[k];
        if (h && typeof h === "object") {
          h.maximized = true; h.left = 0; h.top = 0; h.right = 1536; h.bottom = 912; touched = true;
        }
      }
    }
    if (touched) fs.writeFileSync(pref, JSON.stringify(j), "utf8");
  } catch (e) { /* 配置被占用/损坏时跳过，不影响主流程 */ }
}
function portableProfile() {
  const d = path.join(dataDir(), IS_MAC ? "ChromeProfile" : "EdgeProfile");
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
  return d;
}
function openSystemBrowser(url) {
  try {
    if (IS_MAC) spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    else spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch (e) { /* 无可用浏览器时服务仍在后台运行 */ }
}
function openBrowser(port, reuseExisting) {
  const browser = findBrowser();
  const url = "http://" + HOST + ":" + port + "/";
  if (!browser) {
    // 无 Edge / Chrome：退回系统默认浏览器（普通标签页，不启用无边框）
    openSystemBrowser(url);
    return false;
  }
  if (IS_MAC) {
    // macOS 用 Chromium 系 --app= 独立窗口；不带 frameless=1，前端不会请求 /api/window
    const args = ["--app=" + url, "--user-data-dir=" + portableProfile(),
      "--window-size=1360,920", "--no-first-run", "--no-default-browser-check"];
    try { spawn(browser, args, { detached: true, stdio: "ignore" }).unref(); }
    catch (e) { openSystemBrowser(url); }
    return false;
  }
  const profile = pwaProfileDir();
  const usePwa = !!profile;
  const args = usePwa
    ? ["--app-id=" + PWA_ID, "--user-data-dir=" + profile, "--profile-directory=Default",
       "--no-first-run", "--no-default-browser-check"]
    : ["--app=" + url + (NO_FRAMELESS ? "" : "?frameless=1"),
       "--user-data-dir=" + portableProfile(), "--window-size=1360,920",
       "--no-first-run", "--no-default-browser-check"];
  try { spawn(browser, args, { detached: true, stdio: "ignore", windowsHide: true }).unref(); }
  catch (e) {}
  return !usePwa && !NO_FRAMELESS;
}
function scheduleEnsure() {
  // 网页端也会重试；服务端这边再补几次，覆盖慢机器上窗口出现较晚的情况
  [1500, 3200, 5500, 9000].forEach(t => setTimeout(async () => {
    if (FRAMELESS_OK) return;
    try {
      const r = await winCtl("ensure");
      if (r.ok && r.frameless) FRAMELESS_OK = true;
    } catch (e) {}
  }, t));
}

async function main() {
  const existing = !FORCE_PORT && await probe(DEFAULT_PORT);
  if (!existing) PORT = await listenAuto(FORCE_PORT || DEFAULT_PORT);
  else PORT = DEFAULT_PORT;
  repairPwaCache();                  // 先把 PWA 缓存里的旧窗口状态改回最大化
  let frameless = false;
  if (!NO_BROWSER) frameless = openBrowser(PORT, existing);
  if (!existing) {
    loadState();
    checkUpstream();                  // 启动即检查一次
    setInterval(checkUpstream, POLL_MS); // 之后每 3 分钟轮询，检测新法/修订/效力变化
    if (frameless) scheduleEnsure();
  }
  if (!NO_BROWSER) scheduleMaximize(PORT);
  // 复用已有服务时本进程只是启动器，短暂停留后退出；自起服务时由 server handle 常驻
  if (existing) setTimeout(() => process.exit(0), 1500);
}
main().catch(e => {
  // GUI 子系统 / .app 下控制台不可见，写入用户数据目录便于排查（不写只读的应用包）
  try { fs.appendFileSync(path.join(dataDir(), "ChinaLawKB-error.log"),
    new Date().toISOString() + " " + String(e && e.stack || e) + "\n"); } catch (x) {}
  process.exit(1);
});
