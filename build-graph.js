/* 中国法律知识库 · 关系图谱数据构建
   用法：node build-graph.js
   输入：app/data.js（本地全文 353 部 / H·A·P 块）、official-catalog.json（官方目录 31,651 条）
   输出：app/graph.js（window.LAW_GRAPH_PAYLOAD，gzip+base64，与 data.js / official.js 同格式）
        graph-report.json（抽取统计、未解析书名号、低置信度匹配，供人工复核）

   关系来源（法条里没有 [[双链]]，全部靠抽取）：
   - cite  跨法引用：《中华人民共和国X法》第N条，或仅《X法》
   - self  本法内引用：本法第N条
   - cat   目录归属：法律 → 门类
   - org   制定机关：法律 → 机关（默认不显示，可在左栏打开）
   条文节点与章节点不入库，前端按需用 parseDoc() 现算（结构边天然存在）。
*/
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = __dirname;
const APP = path.join(ROOT, "app");
const SEP = "\u0002", F = "\u0001";
const OUT_JS = path.join(APP, "graph.js");
const OUT_REPORT = path.join(ROOT, "graph-report.json");

/* ---------------- 基础工具 ---------------- */
function loadPayload(file, varName) {
  const s = fs.readFileSync(file, "utf8");
  const m = s.match(new RegExp(varName + '\\s*=\\s*"([^"]+)"'));
  if (!m) throw new Error("未找到 " + varName + "：" + file);
  return JSON.parse(zlib.gunzipSync(Buffer.from(m[1], "base64")).toString("utf8"));
}
function blocksOf(doc) {
  const out = [];
  for (const ch of String(doc || "").split(SEP)) {
    if (!ch) continue;
    const k = ch.charAt(0);
    const p = ch.indexOf(F);
    const rest = p < 0 ? ch.slice(1) : ch.slice(p + 1);
    if (k === "H") out.push({ t: "H", level: Number(ch.charAt(1)) || 1, text: rest });
    else if (k === "A") {
      const parts = rest.split(F);
      out.push({ t: "A", no: parts[0] || "", text: parts.slice(1).join(F) });
    } else if (k === "P") out.push({ t: "P", text: rest });
  }
  return out;
}
const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNIT = { 十: 10, 百: 100, 千: 1000 };
function cn2num(s) {
  const str = String(s == null ? "" : s);
  if (/^[0-9]+$/.test(str)) return Number(str);
  let total = 0, cur = 0, seen = false;
  for (const c of str) {
    if (c >= "0" && c <= "9") { cur = cur * 10 + Number(c); seen = true; continue; }
    if (CN_DIGIT[c] !== undefined) { cur = CN_DIGIT[c]; seen = true; continue; }
    if (CN_UNIT[c]) { total += (cur || 1) * CN_UNIT[c]; cur = 0; seen = true; continue; }
    return NaN;
  }
  return seen ? total + cur : NaN;
}
function artNoOf(no) {
  const m = String(no || "").match(/第\s*([0-9〇零一二三四五六七八九十百千两]+)\s*条/);
  if (!m) return null;
  const n = cn2num(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function normName(s) {
  return String(s == null ? "" : s)
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[《》〈〉\s·]/g, "")
    .replace(/^中华人民共和国/, "")
    .trim();
}
function stripYear(s) {
  return String(s || "").replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "");
}

/* ---------------- 1) 载入 ---------------- */
console.log("[1/6] 载入语料与官方目录 …");
const data = loadPayload(path.join(APP, "data.js"), "LAW_PAYLOAD");
const LAWS = data.laws || [];
const DOCS = data.docs || {};
let OFFICIAL = null;
try {
  OFFICIAL = JSON.parse(fs.readFileSync(path.join(ROOT, "official-catalog.json"), "utf8"));
} catch (e) { console.warn("     官方目录不可用，跳过 official 兜底：" + e.message); }
console.log("      本地 " + LAWS.length + " 部 / 条文 " + LAWS.reduce((s, l) => s + (l.articles || 0), 0) +
  " 条 / 官方 " + (OFFICIAL ? OFFICIAL.items.length : 0) + " 条");

/* ---------------- 2) 名称索引 ---------------- */
const byName = new Map();      // normName(标题) -> 本地法律
const byRaw = new Map();       // 去括号年份的原标题 -> 本地法律
const offByName = new Map();   // normName(官方标题) -> 官方条目（择优）
function betterOff(a, b) {
  const rank = s => (s === 3 ? 3 : s === 4 ? 2 : s === 2 ? 1 : 0);
  const ra = rank(a.s), rb = rank(b.s);
  if (ra !== rb) return ra > rb;
  return String(a.g || "") > String(b.g || "");
}
for (const l of LAWS) {
  const k = normName(l.title);
  if (k && !byName.has(k)) byName.set(k, l);
  const r = stripYear(l.title);
  if (r && !byRaw.has(r)) byRaw.set(r, l);
}
if (OFFICIAL) {
  for (const it of OFFICIAL.items) {
    const k = normName(stripYear(it.t));
    if (!k) continue;
    const prev = offByName.get(k);
    if (!prev || betterOff(it, prev)) offByName.set(k, it);
  }
}

/* ---------------- 3) 法律与条文解析 ---------------- */
console.log("[2/6] 解析 H/A/P 块与条号 …");
const parsed = new Map();      // lawId -> { blocks, artNos:Set, artCount }
for (const l of LAWS) {
  const blocks = blocksOf(DOCS[l.id]);
  const artNos = new Set();
  for (const b of blocks) if (b.t === "A") {
    const n = artNoOf(b.no);
    if (n) artNos.add(n);
  }
  parsed.set(l.id, { blocks, artNos, artCount: artNos.size });
}

/* ---------------- 4) 引用抽取 ---------------- */
const RX_CITE = /《([^》]{2,40})》(\s*(?:第\s*([0-9〇零一二三四五六七八九十百千两]+)\s*条))?/g;
const RX_SELF = /本法第\s*([0-9〇零一二三四五六七八九十百千两]+)\s*条/g;

const citeRaw = [];            // {s,f,d,dn,w}
const selfRaw = [];            // {l,f,t,w}
const unresolved = new Map();  // 书名号 -> {count, laws:Set}
const lowConf = [];            // 低置信度匹配样例

function matchLaw(name) {
  const key = normName(name);
  if (!key) return null;
  if (byName.has(key)) return { law: byName.get(key), conf: 100 };
  if (byRaw.has(key)) return { law: byRaw.get(key), conf: 95 };
  if (offByName.has(key)) return { off: offByName.get(key), conf: 90 };
  // 短名（≤3 字，如「基本法」）歧义大，只接受精确匹配，避免误连
  if (key.length <= 3) return null;
  let best = null, score = 0;
  for (const [k, l] of byName) {
    let s = 0;
    if (k === key) s = 100;
    else if (k.indexOf(key) !== -1) s = 70 - Math.min(30, k.length - key.length);
    else if (key.indexOf(k) !== -1 && k.length >= 4) s = 50 - Math.min(20, key.length - k.length);
    if (s > score) { score = s; best = l; }
  }
  if (best && score >= 55) return { law: best, conf: score };
  return null;
}

for (const l of LAWS) {
  const p = parsed.get(l.id);
  for (const b of p.blocks) {
    if (b.t === "H") continue;
    const text = b.text || "";
    const fromNo = b.t === "A" ? b.no : "";
    // 跨法引用
    RX_CITE.lastIndex = 0;
    let m;
    while ((m = RX_CITE.exec(text))) {
      const name = m[1];
      const destNo = m[3] ? cn2num(m[3]) : null;
      const hit = matchLaw(name);
      if (!hit) {
        const u = unresolved.get(name) || { count: 0, laws: new Set() };
        u.count++; u.laws.add(l.title);
        unresolved.set(name, u);
        continue;
      }
      if (hit.conf < 70) {
        lowConf.push({ from: l.title, name, to: hit.law ? hit.law.title : hit.off.t, conf: hit.conf });
      }
      const dest = hit.law ? { id: hit.law.id } : { off: hit.off };
      if (dest.id && dest.id === l.id) continue;       // 自引用（《本法》式）忽略
      citeRaw.push({
        s: l.id, f: fromNo, d: dest.id || "@" + dest.off.b,
        dn: destNo && Number.isFinite(destNo) ? destNo : null, w: 1,
        dnTitle: destNo && Number.isFinite(destNo) ? null : null
      });
    }
    // 本法内引用
    RX_SELF.lastIndex = 0;
    while ((m = RX_SELF.exec(text))) {
      const to = cn2num(m[1]);
      if (!Number.isFinite(to) || !p.artNos.has(to)) continue;
      selfRaw.push({ l: l.id, f: fromNo, t: to, w: 1 });
    }
  }
}
console.log("      跨法引用 " + citeRaw.length + " 处 / 本法引用 " + selfRaw.length +
  " 处 / 未解析书名号 " + unresolved.size + " 个");

/* ---------------- 5) 节点与边 ---------------- */
console.log("[3/6] 汇总节点与边 …");
const nodes = [];
const nodeIndex = new Map();   // key -> node index
function addNode(n, key) {
  if (key && nodeIndex.has(key)) return nodeIndex.get(key);
  const i = nodes.length;
  nodes.push(n);
  if (key) nodeIndex.set(key, i);
  return i;
}
for (const l of LAWS) addNode({ t: "l", id: l.id, n: l.title, c: l.category, o: l.office || "", d: 0 }, "l:" + l.id);

const CATS = [...new Set(LAWS.map(l => l.category).filter(Boolean))];
for (const c of CATS) addNode({ t: "c", n: c, d: 0 }, "c:" + c);

const orgCount = new Map();
for (const l of LAWS) if (l.office) orgCount.set(l.office, (orgCount.get(l.office) || 0) + 1);
const ORGS = [...orgCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(x => x[0]);
for (const o of ORGS) addNode({ t: "o", n: o, d: 0 }, "o:" + o);

const citeAgg = new Map();     // "a|b" -> edge
const officialRefs = new Map();
for (const c of citeRaw) {
  let destIdx;
  if (c.d.charAt(0) === "@") {
    const b = c.d.slice(1);
    if (!officialRefs.has(b)) officialRefs.set(b, 0);
    officialRefs.set(b, officialRefs.get(b) + c.w);
    destIdx = addNode({ t: "f", b, n: "", d: 0 }, "f:" + b);
    if (!nodes[destIdx].n && OFFICIAL) {
      const it = OFFICIAL.items.find(x => x.b === b);
      nodes[destIdx].n = it ? it.t : "官方条目";
      nodes[destIdx].c = it ? it.k : "";
    }
  } else {
    destIdx = nodeIndex.get("l:" + c.d);
  }
  if (destIdx == null) continue;
  const srcIdx = nodeIndex.get("l:" + c.s);
  const key = srcIdx + "|" + destIdx;
  const e = citeAgg.get(key) || { a: srcIdx, b: destIdx, k: "cite", w: 0 };
  e.w += c.w;
  citeAgg.set(key, e);
}

const edges = [...citeAgg.values()];
for (const l of LAWS) {
  edges.push({ a: nodeIndex.get("l:" + l.id), b: nodeIndex.get("c:" + l.category), k: "cat", w: 1 });
  if (l.office && nodeIndex.has("o:" + l.office))
    edges.push({ a: nodeIndex.get("l:" + l.id), b: nodeIndex.get("o:" + l.office), k: "org", w: 1 });
}
for (const e of edges) {
  if (e.a != null) nodes[e.a].d = (nodes[e.a].d || 0) + 1;
  if (e.b != null) nodes[e.b].d = (nodes[e.b].d || 0) + 1;
}

/* 条文级边（供前端 L1 局部图） */
function aggBy(arr, keyFn) {
  const m = new Map();
  for (const x of arr) {
    const k = keyFn(x);
    const p = m.get(k);
    if (p) p.w += x.w; else m.set(k, Object.assign({}, x));
  }
  return [...m.values()];
}
const cites = aggBy(citeRaw.filter(c => c.d.charAt(0) !== "@"), c => c.s + "|" + c.f + "|" + c.d + "|" + (c.dn || 0));
const selfs = aggBy(selfRaw, x => x.l + "|" + x.f + "|" + x.t);

/* ---------------- 6) 布局：门类簇 + 局部松弛 ----------------
   纯力导向在 400 节点、每部法律都连门类 hub 的情况下会塌缩成一个点
   （吸引力叠加、斥力被截断）。这里改为确定性簇布局：门类均匀分布在
   半径 0.30 的圆上，法律按黄金角螺旋排在自己门类周围，被引用的官方
   条目放外圈；随后只做「短程排斥 + 引用弱聚拢」的局部松弛。
   结果稳定、可复现，也不会出现整图塌缩。 */
console.log("[4/6] 计算簇布局 + 局部松弛（" + nodes.length + " 节点 / " + edges.length + " 边）…");
let seed = 20261201;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
const N = nodes.length;
const px = new Float64Array(N), py = new Float64Array(N);
const placed = new Uint8Array(N);

const lawIdxByCat = new Map();
const catList = [], fList = [], oList = [];
nodes.forEach((n, i) => {
  if (n.t === "l") {
    if (!lawIdxByCat.has(n.c)) lawIdxByCat.set(n.c, []);
    lawIdxByCat.get(n.c).push(i);
  } else if (n.t === "c") catList.push(i);
  else if (n.t === "f") fList.push(i);
  else if (n.t === "o") oList.push(i);
});
catList.forEach((idx, k) => {
  const a = (k / Math.max(1, catList.length)) * Math.PI * 2 - Math.PI / 2;
  const hx = Math.cos(a) * 0.30, hy = Math.sin(a) * 0.30;
  px[idx] = hx; py[idx] = hy; placed[idx] = 1;
  const arr = lawIdxByCat.get(nodes[idx].n) || [];
  arr.forEach((li, i) => {
    const ga = i * 2.399963229728653;
    const r = 0.020 + 0.0062 * Math.sqrt(i);
    px[li] = hx + Math.cos(ga) * r;
    py[li] = hy + Math.sin(ga) * r;
    placed[li] = 1;
  });
});
fList.forEach((idx, k) => {
  const a = (k / Math.max(1, fList.length)) * Math.PI * 2 + 0.3;
  px[idx] = Math.cos(a) * 0.46; py[idx] = Math.sin(a) * 0.46; placed[idx] = 1;
});
oList.forEach((idx, k) => {
  const a = k === 0 ? Math.PI * 0.5 : Math.PI * 1.5;
  px[idx] = Math.cos(a) * 0.40; py[idx] = Math.sin(a) * 0.40; placed[idx] = 1;
});
for (let i = 0; i < N; i++) if (!placed[i]) { px[i] = (rnd() - 0.5) * 0.5; py[i] = (rnd() - 0.5) * 0.5; }

const citeLinks = edges.filter(e => e.k === "cite").map(e => [e.a, e.b]);
const RELAX = 320;
for (let it = 0; it < RELAX; it++) {
  const dx = new Float64Array(N), dy = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const ddx = px[i] - px[j], ddy = py[i] - py[j];
      const d = Math.hypot(ddx, ddy) || 1e-4;
      if (d >= 0.045) continue;
      const f = ((0.045 - d) / 0.045) * 0.0055;
      const ux = (ddx / d) * f, uy = (ddy / d) * f;
      dx[i] += ux; dy[i] += uy; dx[j] -= ux; dy[j] -= uy;
    }
  }
  for (const [i, j] of citeLinks) {
    const ddx = px[i] - px[j], ddy = py[i] - py[j];
    const d = Math.hypot(ddx, ddy) || 1e-4;
    if (d <= 0.10) continue;
    const f = Math.min(0.004, (d - 0.10) * 0.02);
    const ux = (ddx / d) * f, uy = (ddy / d) * f;
    dx[i] -= ux; dy[i] -= uy; dx[j] += ux; dy[j] += uy;
  }
  for (let i = 0; i < N; i++) {
    dx[i] -= px[i] * 0.0006;
    dy[i] -= py[i] * 0.0006;
    const d = Math.hypot(dx[i], dy[i]) || 1e-6;
    const step = Math.min(d, 0.0035);
    px[i] += (dx[i] / d) * step;
    py[i] += (dy[i] / d) * step;
  }
}
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
for (let i = 0; i < N; i++) {
  minX = Math.min(minX, px[i]); maxX = Math.max(maxX, px[i]);
  minY = Math.min(minY, py[i]); maxY = Math.max(maxY, py[i]);
}
const spanX = maxX - minX || 1, spanY = maxY - minY || 1;
const span = Math.max(spanX, spanY);
const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
const layout = [];
for (let i = 0; i < N; i++) {
  layout.push([
    Math.round((((px[i] - cx) / span + 0.5) * 10000)) / 10000,
    Math.round((((py[i] - cy) / span + 0.5) * 10000)) / 10000
  ]);
}

/* ---------------- 7) 输出 ---------------- */
console.log("[5/6] 写出 app/graph.js …");
const unresolvedList = [...unresolved.entries()]
  .map(([name, v]) => ({ name, count: v.count, laws: [...v.laws].slice(0, 3) }))
  .sort((a, b) => b.count - a.count);
const payload = {
  v: 1,
  generated: new Date().toISOString().slice(0, 10),
  stats: {
    laws: LAWS.length,
    articles: LAWS.reduce((s, l) => s + (l.articles || 0), 0),
    cats: CATS.length,
    orgs: ORGS.length,
    officialRefs: officialRefs.size,
    citeRaw: citeRaw.length,
    citeEdges: [...citeAgg.values()].length,
    selfRaw: selfRaw.length,
    selfEdges: selfs.length,
    unresolved: unresolvedList.length
  },
  nodes, edges, cites, selfs, layout
};
const json = JSON.stringify(payload);
const gz = zlib.gzipSync(Buffer.from(json, "utf8"), { level: 9 });
fs.writeFileSync(OUT_JS, 'window.LAW_GRAPH_PAYLOAD="' + gz.toString("base64") + '";\n', "utf8");
fs.writeFileSync(OUT_REPORT, JSON.stringify({
  generated: payload.generated,
  stats: payload.stats,
  catStats: CATS.map(c => ({ cat: c, laws: LAWS.filter(l => l.category === c).length, edges: edges.filter(e => e.k === "cite" && nodes[e.a] && nodes[e.a].c === c).length })),
  topCited: nodes.filter(n => n.t === "l" || n.t === "f")
    .map(n => ({ title: n.n, cat: n.c, degree: n.d, kind: n.t }))
    .sort((a, b) => b.degree - a.degree).slice(0, 25),
  unresolved: unresolvedList.slice(0, 200),
  lowConfidence: lowConf.slice(0, 200)
}, null, 2), "utf8");

console.log("      节点 " + N + "（法律 " + LAWS.length + " / 门类 " + CATS.length + " / 机关 " + ORGS.length +
  " / 官方条目 " + officialRefs.size + "）· 边 " + edges.length +
  "（跨法 " + [...citeAgg.values()].length + " / 门类 " + LAWS.length + " / 机关 " + edges.filter(e => e.k === "org").length + "）");
console.log("      条文级：跨法 " + cites.length + " 条 / 本法 " + selfs.length + " 条");
console.log("[6/6] 完成：" + OUT_JS + "（" + (fs.statSync(OUT_JS).size / 1024).toFixed(1) + " KB）");
console.log("      报告：" + OUT_REPORT);
