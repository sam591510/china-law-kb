/* 中国法律知识库 · 本地服务（Node 零依赖）
 *
 * 作用：
 *  1) 同一端口提供 PWA app shell（http://127.0.0.1:18730/），供 Edge 以
 *     「窗口控制层叠（Window Controls Overlay）」安装为无边框窗口应用；
 *  2) 为 file:// 兼容模式提供本机 CORS 代理；
 *  3) 主动定时轮询国家法律法规数据库，检测新公布法律 / 修订版本 / 效力状态变更；
 *  4) 把检测结果持久化为 sync-state.json（仅官方元信息基线，不含任何用户数据），
 *     前端通过 /api/changes 拉取后自动入库，无需手动添加。
 *
 * 仅监听 127.0.0.1:18730，不对外暴露。
 * 启动：双击「启动联网同步.vbs」，或命令行执行 node sync-service.js
 */
"use strict";
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { URL } = require("url");

const PORT = 18730;
const HOST = "127.0.0.1";
const UPSTREAM = "https://flk.npc.gov.cn";
const HOSTNAME = "flk.npc.gov.cn";
const STATE_FILE = path.join(__dirname, "sync-state.json");
const BASELINE = "2026-10-22";            // 离线语料快照日期
const POLL_MS = 3 * 60 * 1000;           // 上游轮询间隔（3 分钟）
const MAX_CHANGES = 300;
const STATUS = { 1: "已废止", 3: "现行有效", 4: "尚未生效" };

function json(res, code, obj) {
  const buf = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": buf.length,
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "*",
    "Cache-Control": "no-store"
  });
  res.end(buf);
}

function payload(extra) {
  return Object.assign({
    searchRange: 1, sxrq: [], gbrq: [], sxx: [], searchType: 2,
    xgzlSearch: false, searchContent: "",
    orderByParam: { order: "-1", sort: "gbrq" },
    flfgCodeId: [], zdjgCodeId: [], gbrqYear: [],
    pageNum: 1, pageSize: 50
  }, extra || {});
}

/* 直连上游（Node 原生 https）。多数网络环境可用。 */
function directPost(pathName, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body), "utf8");
    const req = https.request({
      host: HOSTNAME, port: 443, path: pathName, method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": data.length,
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"
      },
      timeout: 20000
    }, r => {
      let s = ""; r.setEncoding("utf8");
      r.on("data", c => s += c);
      r.on("end", () => {
        try { resolve(JSON.parse(s)); }
        catch (e) { reject(new Error("upstream returned non-JSON: " + s.slice(0, 100))); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("upstream timeout")));
    req.on("error", reject);
    req.write(data); req.end();
  });
}

/* 回退：通过系统 curl（自动读取 http_proxy / https_proxy 环境变量）。 */
function curlPost(pathName, body) {
  return new Promise((resolve, reject) => {
    const args = ["-sS", "--max-time", "25", "-X", "POST", UPSTREAM + pathName,
      "-H", "Content-Type: application/json", "-H", "Accept: application/json",
      "--data-binary", "@-"];
    const p = execFile("curl", args, { maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) return reject(new Error("curl failed: " + String(stderr || err.message).slice(0, 140)));
        try { resolve(JSON.parse(stdout)); }
        catch (e) { reject(new Error("upstream returned non-JSON")); }
      });
    if (p.stdin) { p.stdin.on("error", () => {}); p.stdin.end(JSON.stringify(body)); }
  });
}

async function upstream(pathName, body) {
  try { return await directPost(pathName, body); }
  catch (e) { return await curlPost(pathName, body); }
}

/* ---------------- 官方清单归一化 ---------------- */
function normalizeRows(rows) {
  return (rows || []).map(r => ({
    title: String(r.title || "").replace(/<[^>]*>/g, "").trim(),
    bbbs: String(r.bbbs || ""),
    gbrq: String(r.gbrq || ""),
    sxrq: String(r.sxrq || ""),
    sxx: r.sxx == null ? "" : r.sxx,
    status: STATUS[r.sxx] || String(r.sxx || ""),
    office: String(r.zdjgName || ""),
    kind: String(r.flxz || ""),
    url: r.bbbs ? (UPSTREAM + "/detail?id=" + r.bbbs) : ""
  })).filter(x => x.title).sort((a, b) => String(b.gbrq).localeCompare(String(a.gbrq)));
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

/* ---------------- 变更基线与状态持久化 ---------------- */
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
  } catch (e) { /* 首次运行，无基线文件 */ }
}
function saveState() {
  try {
    const tmp = STATE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1), "utf8");
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) { console.error("[state] save failed:", e.message); }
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

/* 主动检查上游：新版本 → 新法/修订；同一版本效力变化 → 状态变更 */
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
    console.log("[check] rows=" + rows.length + " new=" + added.length + " total=" + state.changes.length);
  } catch (e) {
    state.lastError = String(e.message || e);
    saveState();
    console.log("[check] failed: " + state.lastError);
  } finally { checking = false; }
  return state;
}

function changesSince(since) {
  if (!since) return state.changes;
  const i = state.changes.findIndex(c => c.id === since);
  return i < 0 ? state.changes : state.changes.slice(i + 1);
}
function syncInfo() {
  return {
    ok: true, autoSync: true, pollMs: POLL_MS, baseline: state.baseline,
    lastCheck: state.lastCheck, lastOk: state.lastOk, lastError: state.lastError,
    checks: state.checks || 0, total: state.changes.length,
    upstream: UPSTREAM, time: new Date().toISOString()
  };
}

async function latest(since, size) {
  const n = Math.max(1, Math.min(100, Number(size) || 30));
  const d = await upstream("/law-search/search/list", payload({ pageSize: n }));
  if (!d || d.code !== 200) throw new Error((d && d.msg) || "upstream search failed");
  const rows = normalizeRows(d.rows || []).slice(0, n);
  const cut = String(since || "").slice(0, 10);
  return {
    ok: true, generated: since || "", source: UPSTREAM,
    total: d.total || rows.length, newer: rows.filter(x => String(x.gbrq) > cut).length,
    laws: rows, fetched: new Date().toISOString()
  };
}

/* ---------------- 静态站点（PWA app shell） ----------------
 * 同一端口同时提供网页与同步 API，供 Edge 以「窗口控制层叠」模式安装为无边框应用。
 * 仅监听 127.0.0.1，不对外暴露。 */
const APP_DIR = path.join(__dirname, "app");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8"
};
function serveStatic(req, res, u) {
  let p;
  try { p = decodeURIComponent(u.pathname); } catch (e) { p = u.pathname; }
  if (p === "/" || p === "") p = "/index.html";
  const root = path.resolve(APP_DIR);
  const full = path.resolve(root, "." + p);
  if (full !== root && !full.startsWith(root + path.sep)) {
    return json(res, 403, { ok: false, error: "forbidden" });
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return json(res, 404, { ok: false, error: "not found: " + p });
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": "no-cache",
      "Service-Worker-Allowed": "/",
      "X-Content-Type-Options": "nosniff"
    });
    if (req.method === "HEAD") return res.end();
    const stream = fs.createReadStream(full);
    stream.on("error", () => res.end());
    stream.pipe(res);
  });
}

/* ---------------- HTTP 接口 ---------------- */
const server = http.createServer(async (req, res) => {
  let u;
  try { u = new URL(req.url, "http://" + HOST + ":" + PORT); }
  catch (e) { return json(res, 400, { ok: false, error: "bad request" }); }

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*"
    });
    return res.end();
  }
  if (u.pathname === "/health") {
    return json(res, 200, Object.assign({
      service: "China Law KB local sync (auto)", port: PORT
    }, syncInfo()));
  }
  if (u.pathname === "/api/changes") {
    const since = u.searchParams.get("since") || "";
    const list = changesSince(since);
    return json(res, 200, Object.assign(syncInfo(), { since: since, changes: list, count: list.length }));
  }
  if (u.pathname === "/api/sync-status") {
    return json(res, 200, Object.assign(syncInfo(), { recent: state.changes.slice(-10).reverse() }));
  }
  if (u.pathname === "/api/force-check") {
    await checkUpstream();
    return json(res, 200, Object.assign(syncInfo(), { forced: true }));
  }
  if (u.pathname === "/api/latest") {
    try { return json(res, 200, await latest(u.searchParams.get("since") || "", u.searchParams.get("size"))); }
    catch (e) { return json(res, 502, { ok: false, error: String(e.message || e) }); }
  }
  if (u.pathname === "/api/search") {
    try {
      const q = u.searchParams.get("q") || "";
      const d = await upstream("/law-search/search/list",
        payload({ searchContent: q, searchRange: 2, pageSize: 20 }));
      return json(res, 200, { ok: true, query: q, total: d.total, rows: d.rows || [] });
    } catch (e) { return json(res, 502, { ok: false, error: String(e.message || e) }); }
  }
  // 非 API 路径一律交给静态站点（PWA app shell）
  return serveStatic(req, res, u);
});

server.on("error", e => {
  if (e.code === "EADDRINUSE") console.error("Port " + PORT + " is already in use; the service may already be running.");
  else console.error("Service error:", e.message);
  process.exit(1);
});

loadState();
server.listen(PORT, HOST, () => {
  console.log("China Law KB - local auto-sync service started");
  console.log("  listening on http://" + HOST + ":" + PORT + " (localhost only)");
  console.log("  upstream: " + UPSTREAM + " | poll: " + (POLL_MS / 60000) + " min | baseline: " + state.baseline);
  console.log("  state: " + STATE_FILE + " | known versions: " + Object.keys(state.seen).length +
    " | pending changes: " + state.changes.length);
  checkUpstream();                      // 启动即检查一次
  setInterval(checkUpstream, POLL_MS);  // 之后定时轮询
});
