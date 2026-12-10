/* 从国家法律法规数据库 (flk.npc.gov.cn) 抓取全量清单 + 官方分类树，
   生成 app/official.js（gzip + base64），供离线知识库重做目录使用。
   官方详情接口 content 为 null，正文在受保护附件中，本脚本只抓元信息。
   用法：node build-official.js
*/
"use strict";
const { execFileSync } = require("child_process");
const fs = require("fs");
const zlib = require("zlib");
const path = require("path");

const B = "https://flk.npc.gov.cn";
const OUT_JS = path.join(__dirname, "app", "official.js");
const OUT_JSON = path.join(__dirname, "official-catalog.json");
const PAGE_SIZE = 500;
const DELAY_MS = 160;

function curl(args, input) {
  return execFileSync("curl", args, {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    timeout: 90000, input: input || ""
  });
}
function get(p) {
  return JSON.parse(curl(["-sS", "--max-time", "60", B + p]));
}
function post(p, body) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const s = curl(["-sS", "--max-time", "60", "-X", "POST", B + p,
        "-H", "Content-Type: application/json", "-H", "Accept: application/json",
        "--data-binary", "@-"], JSON.stringify(body));
      const d = JSON.parse(s);
      if (d && d.code === 200) return d;
      last = new Error("code=" + (d && d.code) + " msg=" + (d && d.msg));
    } catch (e) { last = e; }
    const wait = 600 * (i + 1);
    console.error("[retry " + (i + 1) + "] wait " + wait + "ms: " + String(last.message || last).slice(0, 120));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
  }
  throw last;
}
function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function payload(extra) {
  return Object.assign({
    searchRange: 1, sxrq: [], gbrq: [], sxx: [], searchType: 2, xgzlSearch: false,
    searchContent: "", orderByParam: { order: "-1", sort: "gbrq" },
    flfgCodeId: [], zdjgCodeId: [], gbrqYear: [], pageNum: 1, pageSize: PAGE_SIZE
  }, extra);
}

/* ---------- 1) 官方分类树 ---------- */
console.log("[1/4] enumData ...");
const en = get("/law-search/search/enumData");
if (en.code !== 200) throw new Error("enumData failed");
const root = en.data.flfgfl;
const flat = [];
(function walk(n, parent) {
  flat.push({
    id: n.id, parent: parent, name: n.name || "", code: n.codeId,
    level: n.level, codes: (n.codeIdList || []).filter(x => x != null)
  });
  (n.children || []).forEach(c => walk(c, n.codeId));
})(root, null);
// 顶层 root (id=0) 无名称，去掉
const categories = flat.filter(x => x.id !== 0);
console.log("      categories=" + categories.length);

/* ---------- 2) 统计 ---------- */
let counts = {};
try {
  const ag = get("/law-search/index/aggregateData");
  (ag.data.flflCount || []).forEach(x => { counts[x.key] = x.count; });
} catch (e) { console.error("aggregateData skipped: " + e.message); }
console.log("      counts=" + JSON.stringify(counts));

/* ---------- 3) 全量清单 ---------- */
console.log("[2/4] list page 1 ...");
const first = post("/law-search/search/list", payload({ pageNum: 1 }));
const total = first.total || 0;
const pages = Math.ceil(total / PAGE_SIZE);
console.log("      total=" + total + " pages=" + pages);
const byId = new Map();
function addRows(rows) {
  for (const r of rows || []) {
    if (!r || !r.bbbs || byId.has(r.bbbs)) continue;
    byId.set(r.bbbs, {
      t: String(r.title || "").replace(/<[^>]*>/g, "").trim(),
      b: r.bbbs,
      g: String(r.gbrq || ""),
      x: String(r.sxrq || ""),
      s: r.sxx == null ? "" : r.sxx,
      o: String(r.zdjgName || ""),
      k: String(r.flxz || ""),
      c: r.flfgCodeId == null ? null : r.flfgCodeId,
      z: r.zdjgCodeId == null ? null : r.zdjgCodeId
    });
  }
}
addRows(first.rows);
for (let p = 2; p <= pages; p++) {
  if (p % 10 === 0 || p === pages) console.log("      page " + p + "/" + pages + " got=" + byId.size);
  const d = post("/law-search/search/list", payload({ pageNum: p }));
  const rows = d.rows || [];
  addRows(rows);
  if (!rows.length) { console.error("      empty page " + p + ", stop"); break; }
  sleep(DELAY_MS);
}
const items = [...byId.values()];
console.log("[3/4] items=" + items.length);

/* 每个分类节点统计条目数（按 codeId 或 codeIdList） */
const codeCount = new Map();
for (const it of items) if (it.c != null) codeCount.set(it.c, (codeCount.get(it.c) || 0) + 1);
for (const c of categories) {
  c.count = 0;
  for (const code of c.codes) c.count += codeCount.get(code) || 0;
}

const data = {
  generated: new Date().toISOString().slice(0, 10),
  source: B,
  total: total,
  itemCount: items.length,
  counts: counts,
  categories: categories,
  items: items,
  fields: "t=标题 b=版本标识 g=公布日期 x=施行日期 s=效力状态 o=制定机关 k=法规性质 c=分类码 z=机关码"
};

console.log("[4/4] writing ...");
const json = JSON.stringify(data);
fs.writeFileSync(OUT_JSON, json, "utf8");
const b64 = zlib.gzipSync(Buffer.from(json, "utf8"), { level: 9 }).toString("base64");
fs.writeFileSync(OUT_JS, "/* 国家法律法规数据库官方目录（元信息，自动生成） */\nwindow.LAW_OFFICIAL_PAYLOAD=\"" + b64 + "\";\n", "utf8");
console.log("DONE json=" + json.length + " bytes, gzip+base64=" + b64.length + " bytes");
console.log("OUT: " + OUT_JS + " / " + OUT_JSON);
