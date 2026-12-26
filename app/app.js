/* 中国法律知识库 · 桌面版 —— 应用逻辑
   数据：window.LAW_PAYLOAD (gzip + base64, 由源离线 HTML 提取)
   运行：离线底座；联网补充通过本机 127.0.0.1 同步服务 / 官方检索直达 / 粘贴导入，
         用户数据（收藏、笔记、补充、历史）均存 localStorage。 */
(function () {
  "use strict";

  const SEP = "\u0002", F = "\u0001";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------------- 本地持久化 ---------------- */
  const STORE_KEY = "china-law-kb.desktop.v1";
  const DEFAULT_API = "http://127.0.0.1:18730";
  const DB = {
    favLaws: [], favArts: {}, notes: {}, history: [], searches: [],
    theme: "light", font: "1", openCats: [],
    supplements: {}, newLaws: [], apiUrl: DEFAULT_API,
    autoSync: { enabled: true, seen: [], lastAt: "", count: 0, log: [], includeLocal: false, skipped: [] }
  };
  let storageOK = true;
  function loadDB() {
    try {
      const s = localStorage.getItem(STORE_KEY);
      if (s) Object.assign(DB, JSON.parse(s));
    } catch (e) { storageOK = false; }
    for (const k of ["favLaws", "history", "searches", "openCats", "newLaws"]) if (!Array.isArray(DB[k])) DB[k] = [];
    for (const k of ["favArts", "notes", "supplements"]) if (!DB[k] || typeof DB[k] !== "object" || Array.isArray(DB[k])) DB[k] = {};
    if (typeof DB.apiUrl !== "string" || !DB.apiUrl) DB.apiUrl = DEFAULT_API;
    if (!DB.autoSync || typeof DB.autoSync !== "object" || Array.isArray(DB.autoSync))
      DB.autoSync = { enabled: true, seen: [], lastAt: "", count: 0, log: [], includeLocal: false, skipped: [] };
    if (!Array.isArray(DB.autoSync.seen)) DB.autoSync.seen = [];
    if (!Array.isArray(DB.autoSync.log)) DB.autoSync.log = [];
    if (!Array.isArray(DB.autoSync.skipped)) DB.autoSync.skipped = [];
    if (typeof DB.autoSync.enabled !== "boolean") DB.autoSync.enabled = true;
    if (typeof DB.autoSync.includeLocal !== "boolean") DB.autoSync.includeLocal = false;
    if (typeof DB.autoSync.count !== "number") DB.autoSync.count = 0;
  }
  function saveDB() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(DB)); }
    catch (e) { storageOK = false; }
  }

  /* ---------------- 全局数据 ---------------- */
  let LAWS = [], DOCS = {}, BY_ID = {}, CATS = [], PARSED = {};
  let SEARCH = [];                 // 扁平可检索块：条文 + 段落 + 联网补充
  let GENERATED = "", BASE_STAT = "";
  // 官方目录（国家法律法规数据库全量清单：元信息；正文不在官方接口提供）
  let OFFICIAL = null, OFF_BY_CODE = new Map(), OFF_BY_ID = new Map(), OFF_GROUP = new Map();
  let LOCAL_BY_TITLE = new Map(), OFF_CAT_BY_CODE = new Map();
  // 「本地全文并入官方目录」：官方条目 <-> 本地全文法律 的双向映射
  let OFF2LOCAL = new Map(), LOCAL2OFF = new Map(), LOCAL_TEXT_IDS = new Set(), LOCAL_EXTRA = [];
  const OFF_PAGE_SIZE = 60, OFF_SEARCH_LIMIT = 400;
  const LOCAL_GROUP_CODE = -1;   // 目录树虚拟节点：★ 本地全文（可直接阅读）
  const netCache = { latest: [], serviceOK: false, lastAuto: 0, autoError: "" };
  // 关系图谱（构建期由 build-graph.js 生成 app/graph.js，gzip+base64）
  let GRAPH = null;
  const GRAPH_COLORS = ["#378ADD", "#1D9E75", "#BA7517", "#D4537E", "#7F77DD", "#D85A30",
    "#0F9BAE", "#639922", "#E24B4A", "#534AB7", "#0F6E56", "#993C1D"];
  const GS = {
    mode: "l0", lawId: null, nodes: [], edges: [],
    // scale/cx/cy 是当前显示值，tScale/tCx/tCy 是缓动目标值
    cx: 0.5, cy: 0.5, scale: 1, fitScale: 1,
    tCx: 0.5, tCy: 0.5, tScale: 1,
    sel: -1, hover: -1,
    // 只看某一组：当前聚焦的聚合节点索引（-1 表示未聚焦）
    group: -1, moved: false,
    // 阅读器「定位图谱」：locate 为待处理的 GRAPH.nodes 索引，located 为已定位的 GS.nodes 索引
    locate: -1, located: -1,
    showCats: true, showOrgs: false, showIsolated: true,
    // 流动动画：尊重系统「减少动态效果」，左栏可开关
    flow: true, reduce: (() => {
      try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
    })(), motion: true,
    running: false, lastTs: 0, t: 0, cssCache: null, cssKey: "",
    dragNode: -1, panning: false, lastX: 0, lastY: 0,
    mounted: false, bound: false, needFit: true, dirty: false, raf: 0,
    w: 0, h: 0
  };
  GS.motion = !GS.reduce && GS.flow;
  const state = {
    view: "official", q: "", cat: "", status: "", favOnly: false,
    currentId: null, currentAnchor: "", hitLimit: 80,
    offCode: null, offPage: 1, offItem: null, offOpen: new Set(),
    onlyText: false, autoCiteView: false
  };

  /* ---------------- 通用工具 ---------------- */
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 1900);
  }
  function terms(q) { return q.trim().split(/\s+/).filter(Boolean); }
  function hit(text, ts) {
    if (!ts.length) return true;
    const l = String(text).toLowerCase();
    return ts.every(t => l.indexOf(t.toLowerCase()) !== -1);
  }
  function highlight(text, ts) {
    const s = String(text == null ? "" : text);
    if (!ts.length) return esc(s);
    const low = s.toLowerCase(), ranges = [];
    for (const t of ts) {
      const tl = t.toLowerCase(); let i = low.indexOf(tl);
      while (i !== -1) { ranges.push([i, i + t.length]); i = low.indexOf(tl, i + Math.max(1, t.length)); }
    }
    if (!ranges.length) return esc(s);
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    let out = "", pos = 0;
    for (const [a, b] of merged) {
      out += esc(s.slice(pos, a)) + "<mark>" + esc(s.slice(a, b)) + "</mark>";
      pos = b;
    }
    return out + esc(s.slice(pos));
  }
  function makeSnippet(text, ts) {
    const flat = String(text || "").replace(/\s+/g, " ");
    const low = flat.toLowerCase();
    let pos = -1;
    for (const t of ts) {
      const i = low.indexOf(t.toLowerCase());
      if (i !== -1 && (pos < 0 || i < pos)) pos = i;
    }
    const start = pos < 0 ? 0 : Math.max(0, pos - 46);
    const end = Math.min(flat.length, (pos < 0 ? 0 : pos) + 96);
    return (start > 0 ? "…" : "") + flat.slice(start, end) + (end < flat.length ? "…" : "");
  }
  function fmtDate(v) {
    if (!v) return "—";
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const n = Number(s);
    if (Number.isFinite(n) && n > 1e11) {
      const d = new Date(n);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }
    return s.slice(0, 16);
  }
  function copyText(text) {
    const fallback = () => {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast("已复制到剪贴板"); }
      catch (e) { toast("复制失败，请手动选择文本"); }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast("已复制到剪贴板")).catch(fallback);
    } else fallback();
  }
  function download(name, text, type) {
    try {
      const blob = new Blob([text], { type: type || "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast("已导出 " + name);
    } catch (e) { toast("导出失败：" + e.message); }
  }

  /* ---------------- 官方目录（国家法律法规数据库） ---------------- */
  // 官方详情接口只返回元信息，法规正文在受保护的 DOCX / OFD 附件中；
  // 这里建立全量清单索引与官方分类树，供离线目录浏览与检索。
  async function inflate(b64) {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    if (typeof DecompressionStream === "function") {
      const st = new Blob([bin]).stream().pipeThrough(new DecompressionStream("gzip"));
      return await new Response(st).text();
    }
    throw new Error("当前环境不支持 DecompressionStream，请用较新的 Edge / Chrome 打开");
  }
  function offStatus(s) { return ({ 1: "已废止", 2: "已修改", 3: "现行有效", 4: "尚未生效" })[s] || "—"; }
  function offUrl(it) { return "https://flk.npc.gov.cn/detail?id=" + encodeURIComponent(it.b); }
  function offCatName(code) { const c = OFF_CAT_BY_CODE.get(code); return c ? c.name : "未分类"; }
  function offCatPath(code) {
    const names = []; let c = OFF_CAT_BY_CODE.get(code), guard = 0;
    while (c && guard++ < 6) { names.unshift(c.name); c = c.parent === null ? null : OFF_CAT_BY_CODE.get(c.parent); }
    return names.join(" › ") || "未分类";
  }
  function normOfficialTitle(s) { return normLawName(String(s || "").replace(/（\d{4}年[^）]*）/g, "")); }
  function buildOfficialIndex() {
    OFF_BY_CODE = new Map(); OFF_BY_ID = new Map(); OFF_GROUP = new Map();
    OFF_CAT_BY_CODE = new Map(); LOCAL_BY_TITLE = new Map();
    for (const c of OFFICIAL.categories) OFF_CAT_BY_CODE.set(c.code, c);
    for (const it of OFFICIAL.items) {
      OFF_BY_ID.set(it.b, it);
      if (!OFF_BY_CODE.has(it.c)) OFF_BY_CODE.set(it.c, []);
      OFF_BY_CODE.get(it.c).push(it);
    }
    for (const c of OFFICIAL.categories) {
      const arr = [];
      for (const code of c.codes) {
        const a = OFF_BY_CODE.get(code);
        if (a) for (let i = 0; i < a.length; i++) arr.push(a[i]);
      }
      OFF_GROUP.set(c.code, arr);
    }
    for (const l of LAWS) LOCAL_BY_TITLE.set(normLawName(l.title), l.id);
    for (const l of LAWS) {
      const k = normOfficialTitle(l.title);
      if (!LOCAL_BY_TITLE.has(k)) LOCAL_BY_TITLE.set(k, l.id);
    }
  }
  function offLocalId(it) {
    let id = LOCAL_BY_TITLE.get(normOfficialTitle(it.t));
    if (id) return id;
    const k = normLawName(it.t.replace(/[（(][^）)]*[）)]/g, ""));
    return LOCAL_BY_TITLE.get(k) || null;
  }
  /* 合并索引：把本地全文挂到官方条目上。
     - LOCAL_TEXT_IDS：真正含有条文 / 正文的法律（排除「0 条」的空壳记录）
     - OFF2LOCAL：官方版本条目 → 本地全文 id
     - LOCAL2OFF：本地法律 → 最具代表性的官方条目（现行有效、公布日期较新者优先）
     - LOCAL_EXTRA：官方清单未收录、但本库有全文的法律（仍要在目录里可直接浏览） */
  function offBetter(a, b) {
    if (!a) return true;
    const ka = a.s === 3 ? 1 : 0, kb = b.s === 3 ? 1 : 0;
    if (ka !== kb) return kb > ka;
    return String(b.g || "") > String(a.g || "");
  }
  function hasBody(lawId) {
    const p = PARSED[lawId];
    return !!(p && p.blocks.some(b => b.type === "A" || (b.type === "P" && String(b.text).trim())));
  }
  function buildMergedIndex() {
    OFF2LOCAL = new Map(); LOCAL2OFF = new Map(); LOCAL_TEXT_IDS = new Set(); LOCAL_EXTRA = [];
    for (const l of LAWS) if (hasBody(l.id)) LOCAL_TEXT_IDS.add(l.id);
    if (!OFFICIAL) return;
    for (const it of OFFICIAL.items) {
      const id = offLocalId(it);
      if (!id || !LOCAL_TEXT_IDS.has(id)) continue;
      OFF2LOCAL.set(it.b, id);
      const prev = LOCAL2OFF.get(id);
      if (!prev || offBetter(OFF_BY_ID.get(prev), it)) LOCAL2OFF.set(id, it.b);
    }
    for (const l of LAWS) if (LOCAL_TEXT_IDS.has(l.id) && !LOCAL2OFF.has(l.id)) LOCAL_EXTRA.push(l);
  }
  function offMetaHtml(it) {
    if (!it) return "";
    const kv = [
      ["效力层级", it.k || "—"], ["官方分类", offCatPath(it.c)],
      ["制定机关", it.o || "—"], ["公布日期", it.g || "—"],
      ["施行日期", it.x || "—"], ["效力状态", offStatus(it.s)],
      ["版本标识", it.b || "—"]
    ];
    return '<div class="off-detail"><h3>国家法律法规数据库 · 官方目录信息</h3><dl class="off-kv">' +
      kv.map(x => "<dt>" + esc(x[0]) + "</dt><dd>" + esc(x[1]) + "</dd>").join("") +
      "</dl></div>";
  }
  // 条号式查询（如「民法典第6条」）无法整串命中官方法规标题，
  // 剥离条号后按法律名检索，避免给出「没有匹配的法规」。
  function offTerms() {
    const raw = state.q.trim();
    if (parseCitation(raw)) {
      const stripped = raw.replace(/\s*(?:第)?\s*(?:[0-9]+|[〇零一二三四五六七八九十百千万两]+)\s*条(?:文|款)?\s*$/, "").trim();
      if (stripped) return terms(stripped);
    }
    return terms(raw);
  }
  function offRows() {
    if (!OFFICIAL) return [];
    const ts = offTerms();
    // 顶部检索框是全局的：有关键词时跨全库检索，浏览时才限定在当前官方分类
    let rows = (state.offCode != null && state.offCode !== LOCAL_GROUP_CODE && !ts.length)
      ? (OFF_GROUP.get(state.offCode) || []) : OFFICIAL.items;
    if (state.onlyText) rows = rows.filter(it => { const id = OFF2LOCAL.get(it.b); return id && LOCAL_TEXT_IDS.has(id); });
    if (ts.length) {
      const out = [];
      for (let i = 0; i < rows.length && out.length < OFF_SEARCH_LIMIT; i++) {
        if (hit(rows[i].t, ts)) out.push(rows[i]);
      }
      rows = out;
    }
    if (state.status) rows = rows.filter(it => offStatus(it.s) === state.status);
    return rows;
  }
  function offCardHtml(it, ts) {
    const id = OFF2LOCAL.get(it.b);
    const hasFull = !!(id && LOCAL_TEXT_IDS.has(id));
    return '<div class="card off-card' + (state.offItem === it.b ? " cur" : "") + '" data-off="' + esc(it.b) + '">' +
      '<div class="card-t">' + (hasFull ? '<span class="star">★</span>' : "") + highlight(it.t, ts) + "</div>" +
      '<div class="card-m"><span>' + esc(it.k) + "</span><span>" + esc(offCatName(it.c)) + "</span>" +
      "<span>公布 " + esc(it.g || "—") + "</span><span>施行 " + esc(it.x || "—") + "</span>" +
      '<span class="st">' + esc(offStatus(it.s)) + "</span>" +
      (hasFull ? '<span class="off-local">★ 全文已并入 · 点击直接阅读</span>' : '<span class="off-src">官方元信息</span>') +
      "</div></div>";
  }
  /* 本地全文条文命中：并入官方目录后，主视图检索框也能直接检索条文内容 */
  function localTextHits(ts, limit) {
    const out = [];
    for (const a of SEARCH) {
      if (out.length > limit) break;
      if (!LOCAL_TEXT_IDS.has(a.lawId)) continue;
      if (hit(a.no + " " + a.text, ts)) out.push(a);
    }
    return out;
  }
  function hitCardHtml(a, ts, loc) {
    const hlTs = loc ? [loc.cite.name] : ts;
    if (a.kind === "C") {
      return '<div class="card cite" data-law="' + esc(a.lawId) + '" data-anchor="' + esc(a.anchor) + '">' +
        '<div class="card-t"><span class="artno cite-no">' + esc(a.no) + "</span>" +
          highlight(a.title, hlTs) + "</div>" +
        '<div class="card-m"><span>' + esc(a.cat) + '</span>' +
          '<span class="cite-badge">' + (a.near ? "邻近条文" : "条号定位 · 点击跳转") + "</span></div>" +
        '<div class="snip">' + esc(makeSnippet(a.text, [])) + "</div></div>";
    }
    const label = a.kind === "S" ? "⇅ " + (a.no || "补充") : (a.no || "正文段落");
    return '<div class="card" data-law="' + esc(a.lawId) + '" data-anchor="' + esc(a.anchor) + '">' +
      '<div class="card-t"><span class="artno">' + esc(label) + "</span>" + highlight(a.title, ts) + "</div>" +
      '<div class="card-m"><span>' + esc(a.cat) + "</span></div>" +
      '<div class="snip">' + highlight(makeSnippet(a.text, ts), ts) + "</div></div>";
  }
  // 目录树中的「本地全文」分组：本地全文已并入法规目录，这里可直接点开每部法律
  function renderLocalTreeGroup(f) {
    const laws = LAWS.filter(l => LOCAL_TEXT_IDS.has(l.id) &&
      (!f || l.title.toLowerCase().indexOf(f) !== -1));
    if (!laws.length) return "";
    const byCat = new Map();
    for (const l of laws) {
      if (!byCat.has(l.category)) byCat.set(l.category, []);
      byCat.get(l.category).push(l);
    }
    const groups = [...byCat.entries()].map(([cat, arr]) =>
      '<div class="local-cat">' + esc(cat) + ' <span class="n">' + arr.length + "</span></div>" +
      arr.map(l => '<button class="ti' + (state.currentId === l.id ? " cur" : "") +
        '" data-id="' + esc(l.id) + '" title="' + esc(l.title) + '">★ ' + esc(l.title) + "</button>").join("")
    ).join("");
    return '<div class="tg off-node off-local-group open' + (state.offCode === LOCAL_GROUP_CODE ? " sel" : "") +
      '" data-offcat="' + LOCAL_GROUP_CODE + '">' +
      '<button class="tg-h" data-toggle="1"><span class="caret">▶</span>' +
      '<span>★ 本地全文 · 已并入目录</span><span class="n">' + laws.length + "</span></button>" +
      '<div class="tg-items local-items">' + groups + "</div></div>";
  }
  function renderOfficialTree() {
    const box = $("tree");
    const f = $("tree-q").value.trim().toLowerCase();
    if (!OFFICIAL) {
      box.innerHTML = renderLocalTreeGroup(f) || '<div class="nav-empty">官方目录未载入</div>';
      return;
    }
    const byParent = new Map();
    for (const c of OFFICIAL.categories) {
      const p = c.parent === null ? "__root__" : c.parent;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(c);
    }
    const nodeHtml = (c, level) => {
      const kids = byParent.get(c.code) || [];
      const open = f ? true : state.offOpen.has(c.code);
      const sel = state.offCode === c.code;
      let h = '<div class="tg off-node off-l' + level + (open ? " open" : "") + (sel ? " sel" : "") +
        '" data-offcat="' + c.code + '" data-haskids="' + (kids.length ? 1 : 0) + '">' +
        '<button class="tg-h" data-toggle="1"><span class="caret">▶</span><span>' + esc(c.name) +
        '</span><span class="n">' + (c.count || 0).toLocaleString() + "</span></button>";
      if (kids.length) h += '<div class="tg-items">' + kids.map(k => nodeHtml(k, Math.min(level + 1, 3))).join("") + "</div>";
      return h + "</div>";
    };
    const tops = (byParent.get("__root__") || []).filter(c => !f || c.name.toLowerCase().indexOf(f) !== -1 ||
      (byParent.get(c.code) || []).some(k => k.name.toLowerCase().indexOf(f) !== -1));
    const officialHtml = tops.map(c => nodeHtml(c, 1)).join("") || '<div class="nav-empty">没有匹配的分类</div>';
    box.innerHTML = renderLocalTreeGroup(f) + officialHtml;
    $("tree-title").textContent = "法规目录 · 按效力层级";
    $("tree-q").placeholder = "筛选分类或本地法律名称…";
  }
  function renderOfficialFilters() {
    if (!OFFICIAL) { $("filters").innerHTML = ""; return; }
    const mk = (label, val) => '<button class="chip' + (state.status === val ? " on" : "") +
      '" data-key="status" data-val="' + esc(val) + '">' + esc(label) + "</button>";
    let h = mk("全部效力", "") + mk("现行有效", "现行有效") + mk("尚未生效", "尚未生效") +
      mk("已修改", "已修改") + mk("已废止", "已废止");
    h += '<button class="chip' + (state.onlyText ? " on" : "") +
      '" data-key="onlyText" data-val="1">★ 仅看已并入全文</button>';
    for (const c of OFFICIAL.categories.filter(x => x.parent === null)) {
      h += '<button class="chip' + (state.offCode === c.code ? " on" : "") + '" data-key="offCode" data-val="' +
        c.code + '">' + esc(c.name) + "</button>";
    }
    $("filters").innerHTML = h;
  }
  // 「本地全文」目录分组：列出所有已并入的全文法律，点开即可阅读
  function renderMergedLocalResults() {
    const ts = terms(state.q);
    const rows = LAWS.filter(l => LOCAL_TEXT_IDS.has(l.id) &&
      (!ts.length || hit(l.title + " " + (l.office || "") + " " + l.category, ts)));
    const favSet = new Set(DB.favLaws);
    const card = l => '<div class="card' + (state.currentId === l.id ? " cur" : "") + '" data-law="' + esc(l.id) + '">' +
      '<div class="card-t">' + (favSet.has(l.id) ? '<span class="star">★</span>' : "") + highlight(l.title, ts) + "</div>" +
      '<div class="card-m"><span>' + esc(l.category) + '</span><span>公布 ' + esc(l.published || "—") +
      '</span><span>施行 ' + esc(l.effective || "—") + '</span><span>' +
      (l.articles > 0 ? l.articles + " 条" : "全文") + "</span>" +
      '<span class="off-local">★ 可直接阅读全文</span></div></div>';
    $("res-h2").textContent = ts.length ? "本地全文检索" : "★ 本地全文 · 已并入法规目录";
    $("res-count").textContent = state.q ? "「" + state.q + "」" : "";
    let html = '<div class="res-group">本地全文 · ' + rows.length +
      " 部（点开直接阅读全文；也可输入「民法典472条」按条号定位）</div>";
    html += rows.map(card).join("") || '<div class="res-empty" style="padding:18px">没有匹配的法律全文</div>';
    if (ts.length) {
      const loc = locateCitation(state.q);
      const hits = loc ? loc.hits : localTextHits(ts, state.hitLimit);
      html += '<div class="res-group">条文命中 · ' + hits.length +
        (loc ? '<span class="cite-tag">按条号定位</span>' : "") + "</div>";
      html += hits.slice(0, state.hitLimit).map(a => hitCardHtml(a, ts, loc)).join("") ||
        '<div class="res-empty" style="padding:18px">本地全文中无条文命中，试试更短的关键词</div>';
    }
    $("res-list").innerHTML = html;
    $("res-list").scrollTop = 0;
    $("res-sub").textContent = "共 " + rows.length + " 部可阅读全文 · 已并入法规目录，官方条目点开即达" +
      (OFFICIAL ? " · 官方清单 " + OFFICIAL.itemCount.toLocaleString() + " 条 / 快照 " + OFFICIAL.generated : "");
    renderOfficialFilters();
  }
  function renderOfficialResults() {
    if (!OFFICIAL) { renderMergedLocalResults(); return; }
    if (state.offCode === LOCAL_GROUP_CODE) { renderMergedLocalResults(); return; }
    const ts = offTerms();
    const rows = offRows();
    const limit = Math.min(state.offPage * OFF_PAGE_SIZE, rows.length);
    const shown = rows.slice(0, limit);
    $("res-h2").textContent = ts.length ? "法规目录检索" :
      (state.offCode != null ? offCatName(state.offCode) : "法规目录 · 全部法规");
    $("res-count").textContent = state.q ? "「" + state.q + "」" : "";
    let html = '<div class="res-group">国家法律法规数据库 · ' + rows.length.toLocaleString() + " 条" +
      (state.offCode != null ? " · " + esc(offCatPath(state.offCode)) : " · 全部分类") +
      (state.onlyText ? " · 仅看已并入全文" : "") +
      (state.status ? " · " + esc(state.status) : "") +
      "（★ 标记的条目已并入本地全文，点击直接阅读）</div>";
    html += shown.map(it => offCardHtml(it, ts)).join("") ||
      ('<div class="res-empty" style="padding:18px">该分类下没有匹配的法规。' +
        (ts.length ? '<br>下方同时给出本地全文的条文命中结果。' : '可切换分类浏览。') + '</div>');
    // 合并检索：官方目录视图下也能直接检索本地全文条文 / 按条号定位
    if (ts.length) {
      const loc = locateCitation(state.q);
      const hits = loc ? loc.hits : localTextHits(ts, state.hitLimit);
      html += '<div class="res-group">本地全文 · 条文命中 ' + hits.length +
        (loc ? '<span class="cite-tag">按条号定位</span>' : "") + " 条</div>";
      html += hits.slice(0, state.hitLimit).map(a => hitCardHtml(a, ts, loc)).join("") ||
        '<div class="res-empty" style="padding:14px">本地全文中无条文命中。' +
        '<br>官方法规正文以受保护附件提供，本库仅对已收录全文的法律开放条文检索。</div>';
      html += '<button class="more-btn" id="off-go-local" style="margin-top:12px">浏览全部已并入的本地全文（' +
        LOCAL_TEXT_IDS.size + " 部）</button>";
    }
    if (limit < rows.length) {
      html += '<button class="more-btn" id="off-more">加载更多（还有 ' + (rows.length - limit).toLocaleString() + " 条）</button>";
    }
    if (ts.length && rows.length >= OFF_SEARCH_LIMIT) {
      html += '<div class="res-empty" style="padding:10px">仅显示前 ' + OFF_SEARCH_LIMIT + " 条匹配，请输入更具体的名称。</div>";
    }
    $("res-list").innerHTML = html;
    $("res-list").scrollTop = 0;
    $("res-sub").textContent = (state.offCode != null ? offCatPath(state.offCode) + " · " : "") +
      "共 " + rows.length.toLocaleString() + " 条 · 已显示 " + limit +
      " 条 · 已并入本地全文 " + LOCAL_TEXT_IDS.size + " 部 · 官方清单快照 " + esc(OFFICIAL.generated) +
      " · 来源 flk.npc.gov.cn";
    renderOfficialFilters();
  }
  function renderOfficialReader(it) {
    $("reader-empty").hidden = true;
    $("reader-doc").hidden = true;
    const od = $("official-doc");
    od.hidden = false;
    const local = offLocalId(it);
    $("od-title").textContent = it.t;
    $("od-meta").innerHTML = ["官方分类 " + offCatPath(it.c), it.k, offStatus(it.s),
      "制定机关 " + (it.o || "—"), "公布 " + (it.g || "—"), "施行 " + (it.x || "—")]
      .map(x => "<span>" + esc(x) + "</span>").join("");
    $("od-body").innerHTML =
      offMetaHtml(it).replace("<h3>国家法律法规数据库 · 官方目录信息</h3>", "<h3>法规信息 · 官方目录元信息</h3>") +
      '<div class="off-tip"><b>本库尚未收录该法规全文。</b><br>' +
      "国家法律法规数据库的法规正文以受保护的 DOCX / OFD 附件提供，接口不返回可批量导入的文本；" +
      "因此本条只展示官方目录元信息，不会显示「0 条 / 全文完」的空壳正文。<br>" +
      "如需阅读全文，请点「打开官方原文」核对；也可用顶栏「⇅ 联网补充」把文本粘贴进本库。" +
      (local ? " 本库已收录《" + esc(BY_ID[local] ? BY_ID[local].title : it.t) + "》，可点「阅读本地全文」。" : "") +
      "</div>" +
      '<div class="off-act">' +
      '<button data-offact="open">↗ 打开官方原文</button>' +
      '<button data-offact="copy">⧉ 复制官方链接</button>' +
      (local ? '<button data-offact="local" data-local="' + esc(local) + '">★ 阅读本地全文</button>' : "") +
      "</div>";
    $("od-open").dataset.url = offUrl(it);
    $("od-copy").dataset.url = offUrl(it);
    $("od-local").hidden = !local;
    $("od-local").dataset.local = local || "";
    $("od-scroll").scrollTop = 0;
    updateGraphLocateButtons();
  }
  function openOfficialItem(b) {
    const it = OFF_BY_ID.get(b);
    if (!it) return;
    const full = OFF2LOCAL.get(b);
    // 已并入本地全文 → 直接进入统一阅读器（不再停留在元信息页，也不需二次点击）
    if (full && LOCAL_TEXT_IDS.has(full)) { openLaw(full, "", "", b); return; }
    const stub = offLocalId(it);   // 自动同步生成的「动态记录」条目
    if (stub && BY_ID[stub]) { openLaw(stub, "", "", b); renderResults(); return; }
    state.offItem = b;
    state.currentId = null;
    renderOfficialReader(it);
    renderResults();
  }

  /* ---------------- 联网补充：数据模型与工具 ---------------- */
  function uid() { return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function supOf(id) { const a = (DB.supplements || {})[id]; return Array.isArray(a) ? a : []; }
  function supCount() { let n = 0; for (const k in (DB.supplements || {})) n += supOf(k).length; return n; }
  function normNo(s) { return String(s || "").replace(/\s+/g, "").replace(/[（）()]/g, ""); }
  function safeUrl(u) { const s = String(u || "").trim(); return /^https?:\/\//i.test(s) ? s : ""; }
  function supFind(id, sid) { return supOf(id).find(s => s.id === sid) || null; }
  function supPut(id, rec) { (DB.supplements[id] = DB.supplements[id] || []).push(rec); }
  function supDelete(id, sid) {
    DB.supplements[id] = supOf(id).filter(s => s.id !== sid);
    if (!DB.supplements[id].length) delete DB.supplements[id];
  }
  function reindexSupplements() {
    for (let i = SEARCH.length - 1; i >= 0; i--) if (SEARCH[i].kind === "S") SEARCH.splice(i, 1);
    for (const id in (DB.supplements || {})) {
      const l = BY_ID[id]; if (!l) continue;
      for (const s of supOf(id)) {
        SEARCH.push({ lawId: id, no: s.no || "补充", text: s.text, anchor: "sup-" + s.id,
          title: l.title, cat: l.category, kind: "S" });
      }
    }
  }
  function hydrateNewLaws() {
    for (const l of (DB.newLaws || [])) {
      if (!l || !l.id || BY_ID[l.id]) continue;
      LAWS.push(l); BY_ID[l.id] = l; DOCS[l.id] = "";
    }
    CATS = [...new Set(LAWS.map(l => l.category))].filter(Boolean);
  }
  // 把「第一条…第二条…」形式的粘贴文本拆成多条；不足两条时返回 null
  function splitByArticle(text) {
    const src = String(text || "").replace(/\r/g, "");
    const re = /(^|\n)[ \t　]*(第[〇零一二三四五六七八九十百千两0-9]+条)/g;
    const marks = []; let m;
    while ((m = re.exec(src)) !== null) marks.push({ start: re.lastIndex, head: re.lastIndex - m[2].length, no: m[2] });
    if (marks.length < 2) return null;
    const out = [];
    for (let k = 0; k < marks.length; k++) {
      const body = src.slice(marks[k].start, k + 1 < marks.length ? marks[k + 1].head : src.length)
        .replace(/^[：:、.．\s]+/, "").trim();
      if (body) out.push({ no: marks[k].no, text: body });
    }
    return out.length >= 2 ? out : null;
  }
  function supCardHtml(s) {
    const u = safeUrl(s.source);
    return '<div class="sup-card" id="sup-' + esc(s.id) + '">' +
      '<div class="sup-top"><span class="sup-badge">⇅ 联网补充</span>' +
        (s.no ? '<span class="sup-no">' + esc(s.no) + "</span>" : "") +
        '<span class="sup-time">' + esc(fmtDate(s.time)) + "</span>" +
        '<span class="sup-ops"><button data-sact="edit" data-sid="' + esc(s.id) + '">编辑</button>' +
        '<button data-sact="del" data-sid="' + esc(s.id) + '">删除</button></span></div>' +
      '<div class="sup-text">' + esc(s.text) + "</div>" +
      (u || s.note ? '<div class="sup-src">' +
        (u ? '来源：<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + "</a>" : "") +
        (u && s.note ? " · " : "") + (s.note ? "备注：" + esc(s.note) : "") + "</div>" : "") +
      "</div>";
  }

  /* ---------------- 语料解析 ---------------- */
  function parseDoc(id) {
    if (PARSED[id]) return PARSED[id];
    const doc = DOCS[id] || "";
    const law = BY_ID[id] || {};
    const blocks = [], headings = [];
    const chunks = doc.split(SEP);
    for (const ch of chunks) {
      if (!ch) continue;
      const k = ch.charAt(0);
      const p = ch.indexOf(F);
      const rest = p < 0 ? ch.slice(1) : ch.slice(p + 1);
      if (k === "H" || k === "A" || k === "P") {
        const anchor = "b" + blocks.length;
        if (k === "H") {
          const level = Number(ch.charAt(1)) || 1;
          const b = { type: "H", level, text: rest, anchor };
          blocks.push(b);
          headings.push({ level, text: rest, anchor });
        } else if (k === "A") {
          const parts = rest.split(F);
          const no = parts[0] || "", text = parts.slice(1).join(F);
          blocks.push({ type: "A", no, text, anchor });
          SEARCH.push({ lawId: id, no, text, anchor, title: law.title || "", cat: law.category || "", kind: "A" });
        } else {
          blocks.push({ type: "P", text: rest, anchor });
          SEARCH.push({ lawId: id, no: "", text: rest, anchor, title: law.title || "", cat: law.category || "", kind: "P" });
        }
      }
    }
    return (PARSED[id] = { blocks, headings });
  }

  /* ---------------- 条文定位：法律名 + 条号 ---------------- */
  // 仅列无法靠「标题包含」覆盖的缩写；其余简称由通用匹配处理
  const LAW_ALIAS = {
    "民诉法": "民事诉讼法", "刑诉法": "刑事诉讼法", "行诉法": "行政诉讼法",
    "民诉": "民事诉讼法", "刑诉": "刑事诉讼法", "行诉": "行政诉讼法",
    "破产法": "企业破产法", "消法": "消费者权益保护法",
    "个保法": "个人信息保护法", "数安法": "数据安全法", "网安法": "网络安全法",
    "反诈法": "反电信网络诈骗法", "治安法": "治安管理处罚法"
  };
  const CN_DIGIT = { "〇": 0, "零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
  const CN_UNIT = { "十": 10, "百": 100, "千": 1000 };
  function normLawName(s) {
    return String(s || "").replace(/[《》〈〉\s·、,，。.．:：;；()（）"'“”]/g, "");
  }
  function cn2num(s) {
    const str = String(s || "");
    if (/^\d+$/.test(str)) return Number(str);
    let total = 0, section = 0, num = 0, ok = false;
    for (const ch of str) {
      if (Object.prototype.hasOwnProperty.call(CN_DIGIT, ch)) { num = CN_DIGIT[ch]; ok = true; }
      else if (Object.prototype.hasOwnProperty.call(CN_UNIT, ch)) { section += (num || 1) * CN_UNIT[ch]; num = 0; ok = true; }
      else if (ch === "万") { total += (section + num) * 10000; section = 0; num = 0; ok = true; }
      else if (ch === "亿") { total = (total + section + num) * 100000000; section = 0; num = 0; ok = true; }
      else return null;
    }
    return ok ? total + section + num : null;
  }
  function artNum(no) {
    const m = String(no || "").match(/^第?\s*([0-9〇零一二三四五六七八九十百千万两]+)\s*条/);
    return m ? cn2num(m[1]) : null;
  }
  function parseCitation(q) {
    const s = String(q || "").trim().replace(/[《》]/g, "");
    const m = s.match(/^(.*?)\s*(?:第)?\s*([0-9]+|[〇零一二三四五六七八九十百千万两]+)\s*条(?:文|款)?\s*$/);
    if (!m) return null;
    const name = normLawName(m[1]);
    const num = cn2num(m[2]);
    if (name.length < 2 || !Number.isFinite(num) || num < 1 || num > 20000) return null;
    return { name, num };
  }
  function citationLaws(cite) {
    const key = normLawName(LAW_ALIAS[cite.name] || cite.name);
    if (key.length < 2) return [];
    const scored = [];
    for (const l of LAWS) {
      const t = normLawName(l.title);
      let score = 0;
      if (t === key || t === "中华人民共和国" + key) score = 100;
      else if (t.indexOf(key) !== -1) score = 60 - Math.min(30, t.length - key.length);
      else if (key.indexOf(t) !== -1 && t.length >= 4) score = 40 - Math.min(20, key.length - t.length);
      if (score > 0) scored.push({ law: l, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 8).map(x => x.law);
  }
  function locateCitation(q) {
    const cite = parseCitation(q);
    if (!cite) return null;
    const laws = citationLaws(cite);
    if (!laws.length) return null;           // 无法识别为引用查询 → 回退全文检索
    const exact = [], near = [];
    for (const law of laws) {
      const p = parseDoc(law.id);
      for (const b of p.blocks) {
        if (b.type !== "A") continue;
        const n = artNum(b.no);
        if (n === null) continue;
        if (n === cite.num) exact.push({ law, b, n });
        else near.push({ law, b, n, diff: Math.abs(n - cite.num) });
      }
    }
    near.sort((a, b) => a.diff - b.diff || a.n - b.n);
    const picked = exact.length ? exact : near.slice(0, 5);
    return {
      cite, laws, exact: exact.length > 0,
      hits: picked.slice(0, 8).map(x => ({
        lawId: x.law.id, no: x.b.no, text: x.b.text, anchor: x.b.anchor,
        title: x.law.title, cat: x.law.category, kind: "C", near: !exact.length
      }))
    };
  }

  /* ---------------- 视图：左栏 ---------------- */
  function renderNavCounts() {
    // 「已收全文」分类已移除；保留保护逻辑以兼容旧缓存页面
    if ($("cnt-all")) $("cnt-all").textContent = LOCAL_TEXT_IDS.size || LAWS.length;
    if ($("cnt-graph")) $("cnt-graph").textContent = GRAPH ? GRAPH.stats.laws : 0;
    $("cnt-fav").textContent = DB.favLaws.length + Object.keys(DB.favArts).length;
    $("cnt-his").textContent = DB.history.length;
    let n = 0;
    for (const id in DB.notes) n += Object.keys(DB.notes[id] || {}).length;
    $("cnt-note").textContent = n;
    const ns = supCount(), nl = (DB.newLaws || []).length;
    $("cnt-sup").textContent = ns;
    if ($("cnt-off")) $("cnt-off").textContent = OFFICIAL
      ? (OFFICIAL.itemCount + LOCAL_EXTRA.length).toLocaleString() : String(LOCAL_TEXT_IDS.size || LAWS.length);
    $("sb-stat").textContent = BASE_STAT + (OFFICIAL ? " · 官方 " + (OFFICIAL.itemCount / 10000).toFixed(1) + "万条" : "") +
      " · 已并入本地全文 " + (LOCAL_TEXT_IDS.size || 0) + " 部" +
      (ns || nl ? " · 联网补充 " + ns + " 条 / " + nl + " 部" : "");
  }
  function renderHistory() {
    const box = $("search-history");
    if (!DB.searches.length) { box.innerHTML = '<div class="nav-empty">暂无检索记录</div>'; return; }
    box.innerHTML = DB.searches.slice(0, 10)
      .map(s => '<button class="hist-chip" data-q="' + esc(s) + '" title="' + esc(s) + '">' + esc(s) + "</button>").join("");
  }
  function renderTree() {
    if (state.view === "graph") { renderGraphTree(); return; }
    if (state.view === "official") { renderOfficialTree(); return; }
    const f = $("tree-q").value.trim().toLowerCase();
    const box = $("tree");
    let html = "";
    for (const c of CATS) {
      const items = LAWS.filter(l => LOCAL_TEXT_IDS.has(l.id) && l.category === c &&
        (!f || l.title.toLowerCase().indexOf(f) !== -1));
      if (!items.length) continue;
      const open = f ? true : DB.openCats.indexOf(c) !== -1;
      const favSet = new Set(DB.favLaws);
      html += '<div class="tg' + (open ? " open" : "") + '" data-cat="' + esc(c) + '">' +
        '<button class="tg-h" data-toggle="1"><span class="caret">▶</span><span>' + esc(c) + '</span><span class="n">' + items.length + "</span></button>" +
        '<div class="tg-items">' + items.map(l =>
          '<button class="ti' + (state.currentId === l.id ? " cur" : "") + (favSet.has(l.id) ? " fav" : "") +
          '" data-id="' + esc(l.id) + '" title="' + esc(l.title) + '">' + esc(l.title) + "</button>").join("") +
        "</div></div>";
    }
    box.innerHTML = html || '<div class="nav-empty">没有匹配的法律</div>';
  }

  /* ---------------- 视图：筛选与结果 ---------------- */
  function renderFilters() {
    if (state.view === "graph") { renderGraphFilters(); return; }
    if (state.view === "official") { renderOfficialFilters(); return; }
    const mk = (label, val, key) => {
      const on = state[key] === val;
      return '<button class="chip' + (on ? " on" : "") + '" data-key="' + key + '" data-val="' + esc(val) + '">' + esc(label) + "</button>";
    };
    let h = mk("全部", "", "status") + mk("现行有效", "现行有效", "status") + mk("尚未生效", "尚未生效", "status");
    h += '<button class="chip' + (state.favOnly ? " on" : "") + '" data-key="favOnly" data-val="1">★ 仅收藏</button>';
    h += mk("全部门类", "", "cat");
    CATS.forEach(c => { h += mk(c, c, "cat"); });
    $("filters").innerHTML = h;
  }
  function baseLaws() {
    let rows = LAWS.filter(l =>
      (!state.cat || l.category === state.cat) &&
      (!state.status || l.status === state.status) &&
      (!state.favOnly || DB.favLaws.indexOf(l.id) !== -1));
    // 本地全文列表只列真正有正文的法律，排除自动同步产生的空壳记录
    if (state.view === "all") rows = rows.filter(l => LOCAL_TEXT_IDS.has(l.id));
    if (state.view === "favorites") {
      const ids = new Set(DB.favLaws.concat(Object.keys(DB.favArts).map(k => k.split("||")[0])));
      rows = rows.filter(l => ids.has(l.id));
    } else if (state.view === "history") {
      const order = new Map(DB.history.map((h, i) => [h.id, i]));
      rows = rows.filter(l => order.has(l.id)).sort((a, b) => order.get(a.id) - order.get(b.id));
    } else if (state.view === "notes") {
      rows = rows.filter(l => DB.notes[l.id] && Object.keys(DB.notes[l.id]).length);
    } else if (state.view === "supplements") {
      rows = rows.filter(l => supOf(l.id).length);
    }
    return rows;
  }
  /* ---------------- 关系图谱（P0） ----------------
     数据来自 app/graph.js：nodes（法律 l / 门类 c / 机关 o / 官方条目 f）
     + edges（跨法 cite / 门类 cat / 机关 org）+ layout（构建期预算坐标）；
     条文级节点在展开某部法律时用 parseDoc() 现算，不重复入库。 */
  function graphColor(n) {
    if (n.t === "c") return "#444441";
    if (n.t === "o") return "#5F5E5A";
    if (n.t === "f") return "#888780";
    if (n.t === "h") return "#1D9E75";
    if (n.t === "a") return "#378ADD";
    if (n.t === "x") return "#BA7517";
    const i = CATS.indexOf(n.c);
    return GRAPH_COLORS[(i < 0 ? 0 : i) % GRAPH_COLORS.length];
  }
  function graphRadius(n) {
    if (n.t === "c") return 11;
    if (n.t === "o") return 9;
    if (n.t === "h") return 7;
    if (n.t === "l") return 4 + Math.min(6, Math.sqrt(n.d || 0) * 1.4);
    if (n.t === "f" || n.t === "x") return 4.5;
    if (n.t === "a") return 3.2;
    return 3;
  }
  function graphLabel(n) { return String(n.n || n.no || "").slice(0, 16); }
  function graphCss() {
    // 动画每帧都要用主题色，getComputedStyle 较贵：按主题/字号缓存，切换时自动失效
    const key = document.documentElement.dataset.theme + "|" + document.documentElement.dataset.font;
    if (GS.cssCache && GS.cssKey === key) return GS.cssCache;
    const c = getComputedStyle(document.documentElement);
    const g = (k, d) => { const v = c.getPropertyValue(k); return v && v.trim() ? v.trim() : d; };
    GS.cssKey = key;
    GS.cssCache = { line: g("--line", "#ddd"), text: g("--fg", "#222"), muted: g("--muted", "#888"),
      accent: g("--accent", "#2b6cb0"), fg2: g("--fg2", "#555") };
    return GS.cssCache;
  }
  function graphBuildL0() {
    if (!GRAPH) return;
    const cited = new Set();
    for (const e of GRAPH.edges) if (e.k === "cite") { cited.add(e.a); cited.add(e.b); }
    const nodes = [], edges = [], map = new Map();
    GRAPH.nodes.forEach((n, i) => {
      if (n.t === "o" && !GS.showOrgs) return;
      if (n.t === "c" && !GS.showCats) return;
      if (!GS.showIsolated && !cited.has(i) && (n.t === "l" || n.t === "f")) return;
      const p = GRAPH.layout[i] || [0.5, 0.5];
      map.set(i, nodes.length);
      nodes.push({ t: n.t, x: p[0], y: p[1], id: n.id, b: n.b, n: n.n, c: n.c, o: n.o, d: n.d, gi: i });
    });
    for (const e of GRAPH.edges) {
      if (e.k === "org" && !GS.showOrgs) continue;
      if (e.k === "cat" && !GS.showCats) continue;
      if (!map.has(e.a) || !map.has(e.b)) continue;
      edges.push({ a: map.get(e.a), b: map.get(e.b), k: e.k, w: e.w || 1 });
    }
    /* 空聚合节点不显示：某门类/机关的下属法律若都因「隐藏孤立点」等开关被过滤掉，
       就不再画这个没有任何下属文件的聚合大圆点；重新打开开关后会自动恢复。 */
    const linked = new Set();
    for (const e of edges) { linked.add(e.a); linked.add(e.b); }
    const drop = new Set();
    nodes.forEach((n, i) => { if ((n.t === "c" || n.t === "o") && !linked.has(i)) drop.add(i); });
    let finalNodes = nodes, finalEdges = edges;
    if (drop.size) {
      const remap = new Map();
      finalNodes = [];
      nodes.forEach((n, i) => { if (!drop.has(i)) { remap.set(i, finalNodes.length); finalNodes.push(n); } });
      finalEdges = edges.map(e => ({ a: remap.get(e.a), b: remap.get(e.b), k: e.k, w: e.w || 1 }));
    }
    graphInitNodes(finalNodes);
    GS.nodes = finalNodes; GS.edges = finalEdges; GS.mode = "l0"; GS.lawId = null;
    GS.sel = -1; GS.hover = -1; GS.group = -1; GS.located = -1; GS.needFit = true;
  }
  function graphBuildL1(lawId) {
    const law = BY_ID[lawId], p = parseDoc(lawId);
    if (!law || !p) return;
    const nodes = [{ t: "l", x: 0.5, y: 0.5, n: law.title, c: law.category, o: law.office, d: 0, id: lawId, gi: -1 }];
    const edges = [], artByNo = new Map(), extMap = new Map();
    let curChap = -1;
    for (const b of p.blocks) {
      if (b.type === "H") {
        curChap = nodes.length;
        nodes.push({ t: "h", n: b.text, lv: b.level, law: lawId, gi: -1, anchor: b.anchor });
        edges.push({ a: 0, b: curChap, k: "struct", w: 1 });
      } else if (b.type === "A") {
        const no = artNum(b.no), i = nodes.length;
        nodes.push({ t: "a", no: b.no, anchor: b.anchor, text: b.text, law: lawId, gi: -1 });
        if (no != null) artByNo.set(no, i);
        edges.push({ a: curChap >= 0 ? curChap : 0, b: i, k: "struct", w: 1 });
      }
    }
    if (GRAPH) {
      for (const s of GRAPH.selfs) {
        if (s.l !== lawId) continue;
        const fromNo = s.f ? artNum(s.f) : null;
        const from = fromNo != null ? artByNo.get(fromNo) : null, to = artByNo.get(s.t);
        if (from != null && to != null) edges.push({ a: from, b: to, k: "self", w: s.w || 1 });
      }
      for (const c of GRAPH.cites) {
        if (c.s !== lawId) continue;
        const fromNo = c.f ? artNum(c.f) : null;
        const from = fromNo != null ? artByNo.get(fromNo) : null;
        if (from == null) continue;
        let ext = extMap.get(c.d);
        if (ext == null) {
          ext = nodes.length;
          const l = BY_ID[c.d];
          nodes.push({ t: "x", n: l ? l.title : c.d, id: c.d, gi: -1 });
          extMap.set(c.d, ext);
        }
        edges.push({ a: from, b: ext, k: "cite", w: c.w || 1, dn: c.dn || null });
      }
    }
    const arts = nodes.filter(n => n.t === "a"), hs = nodes.filter(n => n.t === "h"), exts = nodes.filter(n => n.t === "x");
    arts.forEach((n, k) => {
      const r = 0.06 + 0.006 * Math.sqrt(k), a = k * 2.399963229728653;
      n.x = 0.5 + Math.cos(a) * r; n.y = 0.5 + Math.sin(a) * r;
    });
    hs.forEach((n, k) => {
      const a = (k / Math.max(1, hs.length)) * Math.PI * 2;
      n.x = 0.5 + Math.cos(a) * 0.045; n.y = 0.5 + Math.sin(a) * 0.045;
    });
    exts.forEach((n, k) => {
      const a = (k / Math.max(1, exts.length)) * Math.PI * 2 + 0.4;
      n.x = 0.5 + Math.cos(a) * 0.46; n.y = 0.5 + Math.sin(a) * 0.46;
    });
    graphInitNodes(nodes);
    GS.nodes = nodes; GS.edges = edges; GS.mode = "l1"; GS.lawId = lawId;
    GS.sel = -1; GS.hover = -1; GS.group = -1; GS.located = -1; GS.needFit = true;
  }
  function graphProject(n) {
    return [(n.x - GS.cx) * GS.scale + GS.w / 2, (n.y - GS.cy) * GS.scale + GS.h / 2];
  }
  function graphFit(subset, smooth) {
    const list = subset && subset.length ? subset : GS.nodes;
    if (!list.length) return;
    // 用静态锚点算包围盒，避免漂移中的瞬时坐标让每次「适应窗口」结果微抖
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const n of list) {
      const x = n.ox != null ? n.ox : n.x, y = n.oy != null ? n.oy : n.y;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const bw = Math.max(maxX - minX, 0.001), bh = Math.max(maxY - minY, 0.001);
    GS.tCx = (minX + maxX) / 2; GS.tCy = (minY + maxY) / 2;
    GS.tScale = clamp(Math.min((GS.w - 90) / bw, (GS.h - 90) / bh), 0.4, 4000);
    GS.fitScale = GS.tScale;   // 滚轮缩放以此为基准限幅，避免倍率被钳死
    // 「适应窗口」是复位操作，当前值与目标值一起到位；聚焦某组时交给缓动丝滑过渡
    if (!smooth || !GS.motion) { GS.cx = GS.tCx; GS.cy = GS.tCy; GS.scale = GS.tScale; }
    for (const n of GS.nodes) {
      if (n.ox != null) { n.x = n.ox; n.y = n.oy; }
      n.vx = 0; n.vy = 0;
    }
  }
  /* 「只看这一组」：聚合节点 + 它的全部直接下属；下属之间的连线也算组内 */
  function graphGroupSet(i) {
    const s = new Set([i]);
    for (const e of GS.edges) { if (e.a === i) s.add(e.b); else if (e.b === i) s.add(e.a); }
    return s;
  }
  function graphPick(sx, sy) {
    let best = -1, bestD = 1e9;
    for (let i = 0; i < GS.nodes.length; i++) {
      const p = graphProject(GS.nodes[i]);
      const r = Math.max(7, graphRadius(GS.nodes[i]) + 5);
      const d = Math.hypot(p[0] - sx, p[1] - sy);
      if (d <= r && d < bestD) { best = i; bestD = d; }
    }
    return best;
  }
  function graphMatchSet() {
    const q = state.q.trim();
    if (!q) return null;
    const low = q.toLowerCase(), s = new Set();
    const loc = locateCitation(q);
    const ids = loc && loc.laws.length ? new Set(loc.laws.map(l => l.id)) : null;
    for (let i = 0; i < GS.nodes.length; i++) {
      const n = GS.nodes[i];
      if (String(n.n || "").toLowerCase().indexOf(low) !== -1) { s.add(i); continue; }
      if (n.t === "a" && (String(n.no || "").indexOf(q) !== -1 || String(n.text || "").indexOf(q) !== -1)) { s.add(i); continue; }
      if (ids && n.id && ids.has(n.id)) s.add(i);
      if (loc && n.t === "a" && artNum(n.no) === loc.cite.num) s.add(i);
    }
    return s;
  }
  /* ---------------- 流动动画（参考 Obsidian 关系图谱的持续微运动） ----------------
     构建期只给静态锚点；运行期让每个节点绕锚点缓慢正弦漂移，并用阻尼弹簧追随，
     因此拖动/缩放后有轻微惯性回弹；连线每帧随节点重算，整张网像在缓慢呼吸。 */
  const FLOW_AMP = 0.0075;          // 世界坐标单位：×scale 后约 1.5–4 px
  function hash01(x) { const v = Math.sin(x * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); }
  function graphInitNodes(nodes) {
    nodes.forEach((n, i) => {
      const r1 = hash01(i + 0.13), r2 = hash01(i + 5.71), r3 = hash01(i + 11.37);
      n.ox = n.x; n.oy = n.y; n.vx = 0; n.vy = 0; n.pulse = 0;
      n.ph = r1 * Math.PI * 2; n.ph2 = r2 * Math.PI * 2;
      n.f1 = 0.16 + r1 * 0.30; n.f2 = 0.14 + r2 * 0.28;
      // 门类 / 机关 / 高引用 hub 更稳，普通法律节点漂得更明显
      const heavy = n.t === "c" || n.t === "o" || (n.t === "l" && (n.d || 0) > 20);
      n.a1 = (heavy ? 0.4 : 1) * (0.65 + r3 * 0.7);
      n.a2 = (heavy ? 0.4 : 1) * (0.65 + r1 * 0.7);
    });
  }
  function graphStep(dt, t) {
    const k = 1 - Math.exp(-dt * 11);           // 缩放 / 平移缓动系数
    GS.scale += (GS.tScale - GS.scale) * k;
    GS.cx += (GS.tCx - GS.cx) * k;
    GS.cy += (GS.tCy - GS.cy) * k;
    const spring = 42, damp = Math.exp(-dt * 9);
    const selN = GS.nodes[GS.sel], hovN = GS.nodes[GS.hover];
    for (const n of GS.nodes) {
      const tx = n.ox + Math.sin(t * n.f1 + n.ph) * FLOW_AMP * n.a1;
      const ty = n.oy + Math.cos(t * n.f2 + n.ph2) * FLOW_AMP * n.a2;
      n.vx = (n.vx + (tx - n.x) * spring * dt) * damp;
      n.vy = (n.vy + (ty - n.y) * spring * dt) * damp;
      n.x += n.vx * dt; n.y += n.vy * dt;
      const want = (n === selN || n === hovN) ? 1 : 0;
      n.pulse += (want - n.pulse) * k;
    }
  }
  function graphSnap() {                       // 静态模式：瞬间收敛到锚点
    GS.scale = GS.tScale; GS.cx = GS.tCx; GS.cy = GS.tCy;
    const selN = GS.nodes[GS.sel], hovN = GS.nodes[GS.hover];
    for (const n of GS.nodes) {
      n.x = n.ox; n.y = n.oy; n.vx = 0; n.vy = 0;
      n.pulse = (n === selN || n === hovN) ? 1 : 0;
    }
  }
  function graphLoop(ts) {
    GS.raf = 0;
    if (!GS.running) return;
    if (state.view !== "graph" || !GS.mounted || document.hidden) { GS.running = false; return; }
    const dt = GS.lastTs ? Math.min(0.05, (ts - GS.lastTs) / 1000) : 0.016;
    GS.lastTs = ts; GS.t = ts / 1000;
    graphStep(dt, GS.t);
    drawGraph();
    GS.raf = requestAnimationFrame(graphLoop);
  }
  function graphStart() {
    if (GS.running || !GS.mounted || state.view !== "graph" || document.hidden) return;
    GS.running = true; GS.lastTs = 0;
    GS.raf = requestAnimationFrame(graphLoop);
  }
  function graphStop() {
    GS.running = false;
    if (GS.raf) { cancelAnimationFrame(GS.raf); GS.raf = 0; }
    GS.lastTs = 0;
  }
  function graphDrawRequest() {
    if (!GS.mounted || state.view !== "graph") return;
    if (GS.motion) { graphStart(); return; }
    graphStop();
    graphSnap();
    GS.dirty = true;
    if (GS.raf) return;
    GS.raf = requestAnimationFrame(() => {
      GS.raf = 0;
      if (GS.dirty) { GS.dirty = false; drawGraph(); }
    });
  }
  function drawGraph() {
    const cv = $("graph-canvas");
    if (!cv || !cv.getContext) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 600, h = cv.clientHeight || 400;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    GS.w = w; GS.h = h;
    if (GS.needFit) { graphFit(); GS.needFit = false; }
    if (GS.locate >= 0) graphApplyLocate();   // 阅读器「定位图谱」：等画布尺寸与 fitScale 就绪后再定位
    const C = graphCss();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const group = GS.group >= 0 && GS.group < GS.nodes.length ? graphGroupSet(GS.group) : null;
    const match = group ? null : graphMatchSet();
    const focus = group ? -1 : (GS.sel >= 0 ? GS.sel : (GS.hover >= 0 ? GS.hover : -1));
    const near = new Set();
    if (focus >= 0) {
      near.add(focus);
      for (const e of GS.edges) { if (e.a === focus) near.add(e.b); if (e.b === focus) near.add(e.a); }
    }
    ctx.lineCap = "round";
    for (const e of GS.edges) {
      if (group && !(group.has(e.a) && group.has(e.b))) continue;   // 只看这一组：组外连线不画
      const a = GS.nodes[e.a], b = GS.nodes[e.b];
      if (!a || !b) continue;
      const pa = graphProject(a), pb = graphProject(b);
      if ((pa[0] < -60 && pb[0] < -60) || (pa[0] > w + 60 && pb[0] > w + 60) ||
          (pa[1] < -60 && pb[1] < -60) || (pa[1] > h + 60 && pb[1] > h + 60)) continue;
      const faded = focus >= 0 && !(near.has(e.a) && near.has(e.b));
      ctx.globalAlpha = focus >= 0 ? (faded ? 0.06 : 0.75) : (e.k === "struct" ? 0.16 : 0.30);
      ctx.strokeStyle = e.k === "cite" ? C.muted : C.line;
      ctx.lineWidth = Math.max(0.5, Math.min(3.2, 0.6 + Math.log2((e.w || 1) + 1) * 0.55));
      ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
      // 焦点邻域的边上跑一颗微光点，形成「关系在流动」的视觉线索
      if (focus >= 0 && !faded && GS.motion) {
        const u = (GS.t * 0.32 + e.a * 0.137) % 1;
        const mx = pa[0] + (pb[0] - pa[0]) * u, my = pa[1] + (pb[1] - pa[1]) * u;
        ctx.globalAlpha = 0.75; ctx.fillStyle = C.accent;
        ctx.beginPath(); ctx.arc(mx, my, 1.7, 0, Math.PI * 2); ctx.fill();
      }
    }
    for (let i = 0; i < GS.nodes.length; i++) {
      if (group && !group.has(i)) continue;                          // 只看这一组：组外节点不画
      const n = GS.nodes[i], p = graphProject(n);
      if (p[0] < -20 || p[0] > w + 20 || p[1] < -20 || p[1] > h + 20) continue;
      const pulse = n.pulse || 0;
      const r = graphRadius(n) * (1 + pulse * 0.18);
      let alpha = 1;
      if (focus >= 0 && !near.has(i)) alpha = 0.2;
      if (match && !match.has(i)) alpha = Math.min(alpha, 0.13);
      if (pulse > 0.02) {                     // 选中 / 悬停节点柔光
        ctx.globalAlpha = alpha * pulse * 0.15;
        ctx.beginPath(); ctx.arc(p[0], p[1], r + 7 + pulse * 3, 0, Math.PI * 2);
        ctx.fillStyle = graphColor(n); ctx.fill();
      }
      ctx.globalAlpha = alpha;
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.fillStyle = i === GS.sel ? C.accent : (match && match.has(i) ? C.accent : graphColor(n));
      ctx.fill();
      if (i === GS.sel || i === GS.hover) { ctx.lineWidth = 2; ctx.strokeStyle = C.accent; ctx.stroke(); }
      if (pulse > 0.02) {                     // 缓慢旋转的光弧
        ctx.globalAlpha = alpha * pulse * 0.55;
        ctx.strokeStyle = C.accent; ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 5]);
        ctx.beginPath(); ctx.arc(p[0], p[1], r + 8, GS.t * 0.7, GS.t * 0.7 + Math.PI * 1.55); ctx.stroke();
        ctx.setLineDash([]);
      }
      const wantLabel = n.t === "c" || n.t === "o" || i === GS.sel || i === GS.hover ||
        (n.t === "l" && (n.d || 0) >= 12 && GS.scale > 500) ||
        (n.t === "a" && GS.scale > 1400);
      const label = graphLabel(n);
      if (label && wantLabel && GS.scale > 180) {
        ctx.globalAlpha = Math.min(alpha, 0.92);
        ctx.fillStyle = C.text;
        ctx.font = (n.t === "c" ? "12px" : "11px") + ' "CLKB Serif", "Songti SC", "SimSun", serif';
        ctx.fillText(label, p[0] + r + 4, p[1] + 4);
      }
    }
    ctx.globalAlpha = 1;
  }
  function graphHideTip() { const t = $("graph-tip"); if (t) t.hidden = true; }
  function graphShowTip(i, sx, sy) {
    const tip = $("graph-tip"), stage = $("graph-stage");
    if (!tip || !stage) return;
    const n = GS.nodes[i];
    let html = "";
    if (n.t === "l" || n.t === "x") {
      html = '<div class="gt-t">' + esc(n.n) + '</div><div class="gt-m">' + esc(n.c || "—") +
        ' · 关联 ' + (n.d || 0) + ' 条</div><div class="gt-b">' +
        '<button data-gtip="read" data-i="' + i + '">阅读全文</button>' +
        (n.t === "l" ? '<button data-gtip="expand" data-i="' + i + '">展开条文</button>' : "") + "</div>";
    } else if (n.t === "a") {
      html = '<div class="gt-t">' + esc(n.no) + '</div><div class="gt-s">' +
        esc(String(n.text || "").slice(0, 90)) + "…</div>" +
        '<div class="gt-b"><button data-gtip="read" data-i="' + i + '">跳转到该条</button></div>';
    } else if (n.t === "f") {
      html = '<div class="gt-t">' + esc(n.n) + '</div><div class="gt-m">官方目录条目 · 本库暂无全文</div>' +
        '<div class="gt-b"><button data-gtip="official" data-i="' + i + '">查看官方信息</button></div>';
    } else {
      html = '<div class="gt-t">' + esc(n.n) + '</div><div class="gt-m">聚合节点</div>' +
        '<div class="gt-b"><button data-gtip="focus" data-i="' + i + '">只看这一组</button></div>';
    }
    tip.innerHTML = html;
    tip.hidden = false;
    tip.style.left = Math.max(6, Math.min(sx + 14, stage.clientWidth - 244)) + "px";
    tip.style.top = Math.max(6, Math.min(sy + 14, stage.clientHeight - 150)) + "px";
  }
  function graphExitToLaw(id, anchor, no) {
    if (!BY_ID[id]) return;
    setView("official");
    openLaw(id, anchor || "", no || "");
    toast("已打开条文；点左栏「关系图谱」可回到图谱");
  }
  function graphOpenNode(i) {
    const n = GS.nodes[i];
    if (!n) return;
    if (n.t === "l" || n.t === "x") graphExitToLaw(n.id, "", "");
    else if (n.t === "a") graphExitToLaw(n.law, n.anchor, n.no);
    else if (n.t === "f") { setView("official"); openOfficialItem(n.b); }
    else if (n.t === "h") { graphBuildL1(n.law); renderGraphView(); renderGraphTree(); }
  }
  function graphSubText() {
    if (GS.located >= 0 && GS.nodes[GS.located]) {
      return "已定位《" + String(GS.nodes[GS.located].n || GS.nodes[GS.located].no || "") +
        "》· 高亮该法规及其直接关联；点画布空白处 / 按 Esc / 点「适应窗口」返回全局";
    }
    if (GS.group >= 0 && GS.nodes[GS.group]) {
      const n = GS.nodes[GS.group];
      return "只看「" + String(n.n || n.no || "") + "」· " + graphGroupSet(GS.group).size +
        " 个节点；点画布空白处 / 按 Esc / 点左栏「全局 · 法律级」返回";
    }
    const s = GRAPH ? GRAPH.stats : null;
    return GS.mode === "l0"
      ? "法律 " + (s ? s.laws : 0) + " 部 + 门类 " + (s ? s.cats : 0) + " 个 + 官方条目 " +
        (s ? s.officialRefs : 0) + " 个 · 跨法引用 " + (s ? s.citeEdges : 0) + " 条；单击节点看详情，双击打开全文"
      : "《" + (BY_ID[GS.lawId] ? BY_ID[GS.lawId].title : "") + "》· 双击条文节点跳转到该条并高亮";
  }
  function graphClearGroup() {
    if (GS.group < 0) return;
    GS.group = -1; GS.sel = -1; GS.hover = -1;
    graphHideTip();
    GS.needFit = true;                     // 下一帧自动复位到全局视图
    const sub = $("res-sub"); if (sub) sub.textContent = graphSubText();
    graphDrawRequest();
  }
  /* 阅读器「◈ 定位图谱」：跳到关系图谱、定位该法规节点并放大 */
  function graphLocateCurrent() {
    const gi = graphNodeForCurrent();
    if (gi < 0) { toast("该法规暂未出现在关系图谱中"); return; }
    if (state.view !== "graph") setView("graph");
    graphBuildL0();                 // 先回到全局法律级，清掉既有聚焦 / 条文级下钻
    GS.locate = gi;                 // 下一帧在画布尺寸与 fitScale 就绪后执行定位
    renderGraphView();
    renderGraphTree();
    graphDrawRequest();
  }
  function graphApplyLocate() {
    const gi = GS.locate; GS.locate = -1;
    const i = GS.nodes.findIndex(n => n.gi === gi);
    if (i < 0) { toast("图谱中未找到该法规节点"); return; }
    const n = GS.nodes[i];
    GS.sel = i; GS.hover = -1; GS.group = -1; GS.located = i; GS.needFit = false;
    graphHideTip();
    // 以「该法规 + 一度关联」为范围缓动居中并放大，其余节点由 focus 逻辑压暗
    const near = new Set([i]);
    for (const e of GS.edges) { if (e.a === i) near.add(e.b); if (e.b === i) near.add(e.a); }
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const k of near) {
      const a = GS.nodes[k]; if (!a) continue;
      const x = a.ox != null ? a.ox : a.x, y = a.oy != null ? a.oy : a.y;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const bw = Math.max(maxX - minX, 0.006), bh = Math.max(maxY - minY, 0.006);
    const base = GS.fitScale > 0 ? GS.fitScale : (GS.tScale || 1);
    GS.tCx = (minX + maxX) / 2; GS.tCy = (minY + maxY) / 2;
    GS.tScale = clamp(Math.min((GS.w - 160) / bw, (GS.h - 160) / bh), base * 2, base * 14);
    if (!GS.motion) { GS.cx = GS.tCx; GS.cy = GS.tCy; GS.scale = GS.tScale; }
    const sub = $("res-sub"); if (sub) sub.textContent = graphSubText();
    toast("已定位《" + String(n.n || n.no || "") + "》并放大；点空白处 / Esc 返回全局");
  }
  function graphClearLocate() {
    if (GS.located < 0 && GS.locate < 0) return;
    GS.located = -1; GS.locate = -1; GS.sel = -1; GS.hover = -1;
    GS.needFit = true;                     // 下一帧复位到全局视图
    const sub = $("res-sub"); if (sub) sub.textContent = graphSubText();
    graphDrawRequest();
  }
  function graphApplyAction(act, i) {
    if (act === "l0") { graphBuildL0(); renderGraphView(); renderGraphTree(); }
    else if (act === "fit") {
      if (GS.located >= 0) { graphClearLocate(); return; }
      if (GS.group >= 0) { GS.needFit = false; graphFit([...graphGroupSet(GS.group)].map(k => GS.nodes[k]), true); }
      else GS.needFit = true;
      graphDrawRequest();
    }
    else if (act === "back") { setView("official"); }
    else if (act === "flow") {
      GS.flow = !GS.flow;
      GS.motion = !GS.reduce && GS.flow;
      if (!GS.motion) graphStop(); else graphSnap();
      renderGraphTree(); graphDrawRequest();
      toast(GS.flow ? "流动动画已开启" : "流动动画已关闭（静态图谱）");
    }
    else if (act === "cats") { GS.showCats = !GS.showCats; if (GS.mode === "l0") graphBuildL0(); renderGraphView(); renderGraphTree(); }
    else if (act === "orgs") { GS.showOrgs = !GS.showOrgs; if (GS.mode === "l0") graphBuildL0(); renderGraphView(); renderGraphTree(); }
    else if (act === "isolated") { GS.showIsolated = !GS.showIsolated; if (GS.mode === "l0") graphBuildL0(); renderGraphView(); renderGraphTree(); }
    else if (act === "read") { const n = GS.nodes[i]; if (n) graphOpenNode(i); }
    else if (act === "expand") { const n = GS.nodes[i]; if (n && n.id) { graphBuildL1(n.id); renderGraphView(); renderGraphTree(); toast("已展开《" + BY_ID[n.id].title + "》条文图"); } }
    else if (act === "official") { const n = GS.nodes[i]; if (n && n.b) { setView("official"); openOfficialItem(n.b); } }
    else if (act === "focus") {
      const n = GS.nodes[i];
      if (!n) return;
      const set = graphGroupSet(i);
      GS.group = i; GS.sel = i; GS.hover = -1;
      graphHideTip();                      // 点「只看这一组」后关闭详情小窗口
      GS.needFit = false;
      graphFit([...set].map(k => GS.nodes[k]), true);
      const sub = $("res-sub"); if (sub) sub.textContent = graphSubText();
      graphDrawRequest();
    }
  }
  function renderGraphFilters() {
    $("filters").innerHTML =
      '<button class="chip" data-gkey="l0">◈ 全局法律级</button>' +
      '<button class="chip" data-gkey="fit">⊹ 适应窗口</button>' +
      '<button class="chip" data-gkey="back">← 返回法规目录</button>';
  }
  function renderGraphTree() {
    const s = GRAPH ? GRAPH.stats : null;
    const sw = (key, label, on) => '<button class="gbtn' + (on ? " on" : "") + '" data-gact="' + key + '">' +
      (on ? "●" : "○") + " " + label + "</button>";
    $("tree").innerHTML = '<div class="gpanel">' +
      '<div class="gsec">当前层级</div>' +
      '<button class="gbtn' + (GS.mode === "l0" ? " on" : "") + '" data-gact="l0">◈ 全局 · 法律级</button>' +
      (GS.mode === "l1" ? '<button class="gbtn" data-gact="l0">↑ 返回全局图谱</button>' : "") +
      '<div class="gsec">显示设置</div>' +
      sw("cats", "门类聚合节点", GS.showCats) + sw("orgs", "机关节点", GS.showOrgs) +
      sw("isolated", "孤立点 / 官方条目", GS.showIsolated) +
      sw("flow", "流动动画", GS.flow) +
      '<button class="gbtn" data-gact="fit">⊹ 适应窗口</button>' +
      '<div class="gsec">图谱规模</div>' +
      '<div class="gstat">法律 ' + (s ? s.laws : 0) + ' 部 · 门类 ' + (s ? s.cats : 0) + ' 个<br>' +
      '跨法引用 ' + (s ? s.citeEdges : 0) + ' 条 · 本法引用 ' + (s ? s.selfEdges : 0) + ' 条</div>' +
      '<div class="glegend"><div><i style="background:#378ADD"></i>法律 / 条文</div>' +
      '<div><i style="background:#444441"></i>门类聚合</div>' +
      '<div><i style="background:#888780"></i>官方条目（暂无全文）</div></div>' +
      '<div class="gtip">节点缓慢流动 · 滚轮缩放 · 拖动平移<br>单击选中 · 双击打开 · 搜索框按条号直达条文图<br>视图乱了点左栏「适应窗口」复位</div>' +
      "</div>";
    $("tree-title").textContent = "关系图谱 · 设置";
  }
  function renderGraphView() {
    if (!GRAPH) {
      $("res-list").innerHTML = '<div class="res-empty">关系图谱数据未载入。<br>请在项目目录运行 <b>node build-graph.js</b> 后刷新。</div>';
      return;
    }
    // 条号式检索：直接下钻到目标法律的条文图并高亮该条
    const loc = state.q ? locateCitation(state.q) : null;
    if (loc && loc.laws.length) {
      const target = loc.laws[0];
      if (GS.mode !== "l1" || GS.lawId !== target.id) graphBuildL1(target.id);
      const ti = GS.nodes.findIndex(n => n.t === "a" && artNum(n.no) === loc.cite.num);
      if (ti >= 0) GS.sel = ti;
    }
    if (!GS.mounted) {
      $("res-list").innerHTML = '<div id="graph-stage"><canvas id="graph-canvas"></canvas>' +
        '<div id="graph-tip" hidden></div></div>';
      GS.mounted = true; GS.needFit = true;
      if (!GS.nodes.length) graphBuildL0();
      bindGraphCanvas();
    }
    $("res-h2").textContent = GS.mode === "l0" ? "关系图谱 · 法律级" : "关系图谱 · 条文级";
    $("res-count").textContent = state.q ? "「" + state.q + "」" : "";
    $("res-sub").textContent = graphSubText();
    renderGraphFilters();
    graphHideTip();
    graphDrawRequest();
  }
  function bindGraphCanvas() {
    const cv = $("graph-canvas");
    if (!cv) return;
    const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener("wheel", e => {
      e.preventDefault();
      if (!GS.w || !GS.h) return;
      // deltaY 单位随设备不同（像素 / 行 / 页），先归一化并限制单步幅度，
      // 避免触控板一次大 delta 让倍率突跳。
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= GS.h;
      if (!isFinite(dy)) return;
      dy = clamp(dy, -240, 240);
      const [sx, sy] = pt(e), old = GS.scale;   // old = 当前显示倍率，用于光标锚点
      // 节点坐标是 0..1 归一化，graphFit() 算出的倍率通常有几百；
      // 上下限必须相对该基准，若用固定上限会把整张图瞬间压成一团且再也回不去。
      const base = GS.fitScale > 0 ? GS.fitScale : GS.tScale;
      const lo = Math.max(0.05, base * 0.08), hi = Math.min(200000, base * 40);
      const next = clamp(GS.tScale * Math.exp(-dy * 0.0014), lo, hi);
      if (Math.abs(next - GS.tScale) < 1e-9) return;
      // 以鼠标位置为锚点缩放：保持光标下的世界坐标不动（用当前显示值反算）
      const wx = (sx - GS.w / 2) / old + GS.cx, wy = (sy - GS.h / 2) / old + GS.cy;
      GS.tScale = next;
      GS.tCx = wx - (sx - GS.w / 2) / next;
      GS.tCy = wy - (sy - GS.h / 2) / next;
      // 目标值交给动画循环缓动跟随；静态模式直接到位
      if (!GS.motion) { GS.scale = next; GS.cx = GS.tCx; GS.cy = GS.tCy; }
      graphDrawRequest();
    }, { passive: false });
    cv.addEventListener("mousedown", e => {
      if (e.button !== 0) return;   // 中键 / 右键不进入拖拽或平移，避免误触后「卡住」
      const [sx, sy] = pt(e), i = graphPick(sx, sy);
      if (i >= 0) { GS.dragNode = i; GS.sel = i; graphShowTip(i, sx, sy); }
      else { GS.panning = true; GS.sel = -1; graphHideTip(); }
      GS.moved = false;
      GS.lastX = sx; GS.lastY = sy;
      graphDrawRequest();
    });
    cv.addEventListener("click", e => {
      if (e.button !== 0) return;
      const [sx, sy] = pt(e), i = graphPick(sx, sy);
      if (i >= 0) { GS.sel = i; graphShowTip(i, sx, sy); }
      else {
        if (GS.located >= 0 && !GS.moved) graphClearLocate();
        else if (GS.group >= 0 && !GS.moved) graphClearGroup();
        else { GS.sel = -1; graphHideTip(); }
      }
      graphDrawRequest();
    });
    cv.addEventListener("dblclick", e => {
      if (e.button !== 0) return;
      const [sx, sy] = pt(e), i = graphPick(sx, sy);
      if (i >= 0) graphOpenNode(i);
    });
    if (GS.bound) return;
    GS.bound = true;
    window.addEventListener("mousemove", e => {
      if (!GS.mounted || state.view !== "graph") return;
      const c = $("graph-canvas");
      if (!c) return;
      const r = c.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
      if (GS.dragNode >= 0) {
        const n = GS.nodes[GS.dragNode];
        const dx = (sx - GS.lastX) / GS.scale, dy = (sy - GS.lastY) / GS.scale;
        // 锚点与显示位置同步移动：跟手，且弹簧不会把节点拽回原处
        n.ox += dx; n.oy += dy; n.x += dx; n.y += dy; n.vx = 0; n.vy = 0;
        GS.moved = true;
        GS.lastX = sx; GS.lastY = sy; graphDrawRequest(); return;
      }
      if (GS.panning) {
        GS.tCx -= (sx - GS.lastX) / GS.scale; GS.tCy -= (sy - GS.lastY) / GS.scale;
        if (!GS.motion) { GS.cx = GS.tCx; GS.cy = GS.tCy; }
        GS.moved = true;
        GS.lastX = sx; GS.lastY = sy; graphDrawRequest(); return;
      }
      const i = graphPick(sx, sy);
      if (i !== GS.hover) { GS.hover = i; graphDrawRequest(); }
      c.style.cursor = i >= 0 ? "pointer" : "grab";
    });
    window.addEventListener("mouseup", () => { GS.dragNode = -1; GS.panning = false; });
    window.addEventListener("resize", () => {
      if (GS.mounted) { GS.needFit = true; graphDrawRequest(); }
    });
  }
  const VIEW_TITLE = { official: "法规目录", all: "法律目录", graph: "关系图谱",
    favorites: "我的收藏", history: "阅读历史", notes: "我的笔记", supplements: "联网补充" };
  function renderResults() {
    if (state.view === "graph") { renderGraphView(); return; }
    const ts = terms(state.q);
    const loc = ts.length ? locateCitation(state.q) : null;
    // 条号定位依赖本地全文语料：即使仍处于官方目录视图，也优先呈现条文命中
    if (state.view === "official" && !loc) { renderOfficialResults(); return; }
    const hlTs = loc ? [loc.cite.name] : ts;
    const rows = baseLaws();
    let rowIds = new Set(rows.map(l => l.id));
    let titleRows = rows, hits = [];
    if (ts.length && loc) {
      // 「法律名 + 条号」直接定位：忽略当前视图 / 筛选，只呈现命中的目标法律
      const hitIds = new Set(loc.hits.map(h => h.lawId));
      const ids = hitIds.size ? hitIds : new Set([loc.laws[0].id]);
      titleRows = LAWS.filter(l => ids.has(l.id));
      rowIds = new Set(titleRows.map(l => l.id));
      hits = loc.hits.slice();
      for (const a of SEARCH) {
        if (hits.length >= state.hitLimit + 1) break;
        if (!rowIds.has(a.lawId)) continue;
        if (hits.some(h => h.lawId === a.lawId && h.anchor === a.anchor)) continue;
        if (hit(a.no + " " + a.text, ts)) hits.push(a);
      }
    } else if (ts.length) {
      titleRows = rows.filter(l => hit([l.title, l.office, l.category].join(" "), ts));
      for (const a of SEARCH) {
        if (hits.length >= state.hitLimit + 1) break;
        if (!rowIds.has(a.lawId)) continue;
        if (hit(a.no + " " + a.text, ts)) hits.push(a);
      }
    }
    const favSet = new Set(DB.favLaws);
    const lawCard = (l) =>
      '<div class="card' + (state.currentId === l.id ? " cur" : "") + '" data-law="' + esc(l.id) + '">' +
        '<div class="card-t">' + (favSet.has(l.id) ? '<span class="star">★</span>' : "") +
          highlight(l.title, hlTs) + "</div>" +
        '<div class="card-m"><span>' + esc(l.category) + '</span><span>公布 ' + esc(l.published || "—") +
          '</span><span>施行 ' + esc(l.effective || "—") + '</span><span>' +
          (l.articles > 0 ? l.articles + " 条" : "全文") + "</span>" +
          '<span class="st">' + esc(l.status) + "</span></div></div>";

    let html = "";
    const viewExtra = state.view === "favorites" ? favoriteCards(ts)
      : (state.view === "notes" ? noteCards(ts)
      : (state.view === "supplements" ? supplementCards(ts) : ""));

    if (ts.length) {
      html += '<div class="res-group">法律 · ' + titleRows.length + " 部</div>";
      html += titleRows.map(lawCard).join("") || '<div class="res-empty" style="padding:18px">无标题匹配</div>';
      const shown = hits.slice(0, state.hitLimit);
      html += '<div class="res-group">条文命中 · ' + hits.length + (hits.length > state.hitLimit ? "+" : "") + " 条" +
        (loc ? '<span class="cite-tag">按条号定位</span>' : "") + "</div>";
      html += shown.map(a => hitCardHtml(a, ts, loc)).join("") || (loc
        ? '<div class="res-empty" style="padding:18px">未在《' + esc(loc.laws[0].title) + '》中找到第 ' +
            loc.cite.num + ' 条。<br>该库收录 ' + (loc.laws[0].articles || "—") +
            " 条，可改输条文关键词检索。</div>"
        : '<div class="res-empty" style="padding:18px">无条文命中，试试更短的关键词</div>');
      if (hits.length > state.hitLimit) {
        html += '<button class="more-btn" id="more-hits">显示更多命中（还有 ' + (hits.length - state.hitLimit) + " 条以上）</button>";
      }
      if (loc) {
        $("res-sub").textContent = loc.exact
          ? "已按「" + loc.cite.name + " 第 " + loc.cite.num + " 条」定位 " + loc.hits.length +
            " 条 · 点击结果跳转并高亮，阅读器保留前后条文"
          : "未找到第 " + loc.cite.num + " 条 · 已列出条文号最接近的 " + loc.hits.length + " 条 · 该法共 " +
            (loc.laws[0].articles || "—") + " 条";
      } else {
        $("res-sub").textContent = "标题匹配 " + titleRows.length + " 部 · 条文命中 " + hits.length + "+ 条 · 多关键词为「同时包含」";
      }
    } else {
      html += viewExtra;
      html += rows.map(lawCard).join("");
      if (!html) html = '<div class="res-empty">这里还没有内容。<br>从左侧目录选择一部法律，或用顶部搜索框检索。<br>点顶栏 ⇅ 可联网补充最新法条。</div>';
      $("res-sub").textContent = "共 " + rows.length + " 部法律" +
        (state.cat ? " · 门类：" + state.cat : "") + (state.status ? " · " + state.status : "") +
        (state.favOnly ? " · 仅收藏" : "");
    }
    $("res-list").innerHTML = html;
    $("res-list").scrollTop = 0;
    $("res-h2").textContent = ts.length ? "检索结果" : VIEW_TITLE[state.view];
    $("res-count").textContent = state.q ? "「" + state.q + "」" : "";
  }
  function favoriteCards(ts) {
    const out = [];
    for (const k in DB.favArts) {
      const [id, no] = k.split("||");
      const l = BY_ID[id]; if (!l) continue;
      if (ts.length && !hit(l.title + " " + no + " " + (DB.favArts[k].preview || ""), ts)) continue;
      out.push('<div class="card" data-law="' + esc(id) + '" data-no="' + esc(no) + '">' +
        '<div class="card-t"><span class="star">★</span><span class="artno">' + esc(no || "全文") + "</span>" +
        highlight(l.title, ts) + "</div>" +
        '<div class="snip">' + highlight((DB.favArts[k].preview || "").slice(0, 110), ts) + "</div></div>");
    }
    return out.length ? '<div class="res-group">收藏的条文 · ' + out.length + " 条</div>" + out.join("") : "";
  }
  function noteCards(ts) {
    const out = [];
    for (const id in DB.notes) {
      const l = BY_ID[id]; if (!l) continue;
      for (const no in DB.notes[id]) {
        const text = DB.notes[id][no].text || "";
        if (ts.length && !hit(l.title + " " + no + " " + text, ts)) continue;
        out.push('<div class="card" data-law="' + esc(id) + '" data-no="' + (no === "__law__" ? "" : esc(no)) + '">' +
          '<div class="card-t"><span class="artno">' + (no === "__law__" ? "整部笔记" : esc(no)) + "</span>" +
          highlight(l.title, ts) + "</div>" +
          '<div class="snip">' + highlight(text.slice(0, 150), ts) + "</div></div>");
      }
    }
    return out.length ? '<div class="res-group">笔记 · ' + out.length + " 条</div>" + out.join("") : "";
  }
  function supplementCards(ts) {
    const out = [];
    for (const l of LAWS) {
      for (const s of supOf(l.id)) {
        if (ts.length && !hit(l.title + " " + (s.no || "") + " " + s.text + " " + (s.note || ""), ts)) continue;
        out.push('<div class="card" data-law="' + esc(l.id) + '" data-anchor="' + esc("sup-" + s.id) + '">' +
          '<div class="card-t"><span class="sup-inline">⇅</span><span class="artno">' + esc(s.no || "补充") + "</span>" +
          highlight(l.title, ts) + "</div>" +
          '<div class="snip">' + highlight(makeSnippet(s.text, ts), ts) + "</div></div>");
      }
    }
    return out.length ? '<div class="res-group">联网补充 · ' + out.length + " 条</div>" + out.join("") : "";
  }

  /* ---------------- 视图：阅读器 ---------------- */
  function lawMarkdown(id) {
    const l = BY_ID[id], p = parseDoc(id);
    if (!hasBody(id)) {
      const offIt = state.offItem ? OFF_BY_ID.get(state.offItem) : null;
      let s = "# " + l.title + "\n\n> 官方目录动态记录 · 本库暂无该法规全文\n\n";
      if (offIt) s += "> 来源：国家法律法规数据库 " + offUrl(offIt) + "\n\n";
      for (const x of supOf(id)) s += String(x.text || "").replace(/\n/g, "\n\n") + "\n\n";
      return s;
    }
    let s = "# " + l.title + "\n\n> 门类：" + l.category + " | 制定机关：" + (l.office || "—") +
      " | 公布：" + (l.published || "—") + " | 施行：" + (l.effective || "—") +
      " | 状态：" + l.status + " | " + (l.articles > 0 ? "条数：" + l.articles : "体裁：不分条全文") + "\n\n";
    for (const b of p.blocks) {
      if (b.type === "H") s += "\n" + "#".repeat(clamp(b.level + 1, 2, 6)) + " " + b.text + "\n\n";
      else if (b.type === "A") s += "**" + b.no + "** " + b.text.replace(/\n/g, "\n\n") + "\n\n";
      else s += b.text.replace(/\n/g, "\n\n") + "\n\n";
    }
    const sups = supOf(id);
    if (sups.length) {
      s += "\n---\n\n## 联网补充（用户添加，非本库快照原文）\n\n";
      for (const x of sups) {
        s += "**" + (x.no || "补充") + "**（联网补充 · " + fmtDate(x.time) + "）\n\n" +
          String(x.text).replace(/\n/g, "\n\n") + "\n\n";
        if (safeUrl(x.source)) s += "> 来源：" + x.source + "\n\n";
        if (x.note) s += "> 备注：" + x.note + "\n\n";
      }
    }
    return s;
  }
  /* 自动同步 / 纯元信息条目：本库没有正文时不再渲染「0 条 + 全文完」的空壳，
     而是明确展示官方目录信息与同步记录，并给出官方原文 / 联网补充入口。 */
  function renderDynamicReader(l) {
    const offIt = state.offItem ? OFF_BY_ID.get(state.offItem) : null;
    const url = offIt ? offUrl(offIt) : (safeUrl(l.source) || "");
    if ($("official-doc")) $("official-doc").hidden = true;
    $("reader-empty").hidden = true;
    $("reader-doc").hidden = false;
    $("rd-title").textContent = l.title;
    const meta = offIt
      ? ["官方目录 · " + offIt.k, offStatus(offIt.s), "制定机关 " + (offIt.o || "—"),
         "公布 " + (offIt.g || "—"), "施行 " + (offIt.x || "—")]
      : ["官方动态记录", l.status || "官方新法", "公布 " + (l.published || "—"), "施行 " + (l.effective || "—")];
    $("rd-meta").innerHTML = meta.map(x => "<span>" + esc(x) + "</span>").join("");
    const sups = supOf(l.id);
    let html = '<div class="off-missing"><div class="om-h">⚖ 本库暂无该法规全文</div>' +
      "<p>这是国家法律法规数据库自动同步的<b>目录动态记录</b>。官方正文以受保护的 DOCX / OFD 附件提供，" +
      "接口不返回可导入的文本，因此这里不显示「0 条 / 全文完」的空壳正文。<br>" +
      "如需全文，请打开官方原文核对，或用「联网补充」把文本粘贴进本库；本库中已并入全文的法规可在" +
      "左栏「★ 本地全文」分组直接阅读。</p>" +
      '<div class="off-act">' +
      (url ? '<button data-dynact="official">↗ 打开官方原文</button>' +
             '<button data-dynact="copy">⧉ 复制官方链接</button>' : "") +
      '<button data-dynact="sup">⇅ 联网补充全文</button></div></div>';
    if (offIt) html += offMetaHtml(offIt);
    if (sups.length) {
      html += '<section class="sup-section"><div class="sup-sec-h">⇅ 官方同步记录 · ' + sups.length + " 条</div>" +
        '<p class="sup-sec-tip">以下为自动同步写入的元信息提示，<b>非法规正文</b>。</p>' +
        sups.map(supCardHtml).join("") + "</section>";
    }
    $("rd-body").innerHTML = html;
    $("rd-body").dataset.offurl = url;
    $("rd-end").hidden = true;
    $("rd-scroll").scrollTop = 0;
    updateFavButton();
  }
  /* ---------------- 章节目录弹窗 ----------------
     正文顶部的章节目录块已移除，改由阅读器工具条的「目录」按钮打开。
     一级弹窗按纵列列出章节，点击章节弹出该章下的法条纵列，点击法条跳转并高亮。 */
  function chapterArticles(id, headAnchor) {
    const blocks = parseDoc(id).blocks;
    const start = blocks.findIndex(b => b.anchor === headAnchor);
    if (start < 0) return [];
    const lv = blocks[start].level || 1;
    const out = [];
    for (let i = start + 1; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === "H" && (b.level || 1) <= lv) break;   // 遇到同级 / 上级标题即止
      if (b.type === "A") out.push(b);
    }
    return out;
  }
  function tocJump(anchor) {
    closeModal();
    const el = document.getElementById(anchor);
    if (!el) return;
    // 超长全文用平滑滚动会拖很久，且隐藏 / 后台窗口下可能被丢弃；直接换算瞬时定位
    const sc = $("rd-scroll");
    const prev = sc.style.scrollBehavior;
    sc.style.scrollBehavior = "auto";
    const top = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    sc.scrollTop = Math.max(0, top - sc.clientHeight / 3);
    sc.style.scrollBehavior = prev;
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 2300);
  }
  /* 章节所含条文的起止条号：取自章下第一个与最后一个 A 块的 no（如「第一条」「第十二条」）。
     数据里的条号本身是中文数字，直接用「至」连接，避免依赖字体子集之外的符号。 */
  function tocRange(arts) {
    if (!arts.length) return "";
    const first = String(arts[0].no || "").trim();
    const last = String(arts[arts.length - 1].no || "").trim();
    if (!first || !last) return "";
    return first === last ? first : first + "至" + last;
  }
  function tocArticleHtml(arts) {
    return '<p class="toc-tip">' + (arts.length ? "共 " + arts.length + " 条 · 点击跳转到对应条文" : "本章暂无条文") + "</p>" +
      '<ul class="toc-list toc-arts">' + arts.map(b =>
        '<li><button class="toc-item" data-toc-art="' + esc(b.anchor) + '">' + esc(b.no || "条文") + "</button></li>").join("") + "</ul>";
  }
  function bindTocBody() {
    $("modal-body").onclick = e => {
      const t = e.target.closest ? e.target.closest("[data-toc-art],[data-toc-head]") : null;
      if (!t) return;
      if (t.dataset.tocArt) { tocJump(t.dataset.tocArt); return; }
      const id = state.currentId; if (!id) return;
      const hd = parseDoc(id).headings.find(x => x.anchor === t.dataset.tocHead);
      if (!hd) return;
      showModal(hd.text, tocArticleHtml(chapterArticles(id, hd.anchor)),
        [{ label: "返回目录", onClick: openToc }, { label: "关闭", primary: true }]);
      bindTocBody();
    };
  }
  function openToc() {
    // Android 版仍由 mobile.js 把该按钮作为「回检索列表」使用，两套逻辑不叠加
    if (document.documentElement.dataset.app === "android") return;
    const id = state.currentId;
    if (!id || !hasBody(id)) { toast("请先打开一部可阅读全文的法规"); return; }
    const p = parseDoc(id);
    if (!p.headings.length) {
      // 不分章的法律：直接列出全部条文
      showModal("目录 · " + (BY_ID[id].title || ""),
        tocArticleHtml(p.blocks.filter(b => b.type === "A")), [{ label: "关闭", primary: true }]);
      bindTocBody(); return;
    }
    let h = '<p class="toc-tip">共 ' + p.headings.length + " 节 · 点击章节查看其中的法条（右侧为条数与起止条号）</p>" +
      '<ul class="toc-list">';
    for (const hd of p.headings) {
      const arts = chapterArticles(id, hd.anchor), rg = tocRange(arts);
      h += '<li class="l' + hd.level + '"><button class="toc-item" data-toc-head="' + esc(hd.anchor) + '">' +
        '<span class="toc-t">' + esc(hd.text) + '</span>' +
        '<span class="toc-n">' + arts.length + " 条" +
        (rg ? '<span class="toc-range">' + esc(rg) + "</span>" : "") + "</span></button></li>";
    }
    h += "</ul>";
    showModal("目录 · " + p.headings.length + " 节", h, [{ label: "关闭", primary: true }]);
    bindTocBody();
  }

  function renderReader(id, anchor) {
    const l = BY_ID[id]; if (!l) return;
    if ($("official-doc")) $("official-doc").hidden = true;
    const p = parseDoc(id);
    if (!hasBody(id)) { renderDynamicReader(l); return; }
    $("reader-empty").hidden = true;
    $("reader-doc").hidden = false;
    $("rd-title").textContent = l.title;
    $("rd-meta").innerHTML = ["门类 " + l.category, l.status, "制定机关 " + (l.office || "—"),
      "公布 " + (l.published || "—"), "施行 " + (l.effective || "—"),
      l.articles > 0 ? l.articles + " 条" : "不分条 · 全文"]
      .map(x => "<span>" + esc(x) + "</span>").join("");

    const notes = DB.notes[id] || {};
    const favSet = new Set(Object.keys(DB.favArts));
    const sups = supOf(id);
    const artNos = new Set(p.blocks.filter(b => b.type === "A").map(b => normNo(b.no)));
    const supByNo = new Map(), supLoose = [];
    for (const s of sups) {
      const key = normNo(s.no);
      if (key && artNos.has(key)) {
        if (!supByNo.has(key)) supByNo.set(key, []);
        supByNo.get(key).push(s);
      } else supLoose.push(s);
    }
    let html = "";
    // 本地全文已并入法规目录：正文顶部附官方权威元信息（可折叠）
    const offIt = state.offItem ? OFF_BY_ID.get(state.offItem) : null;
    const offUrlNow = offIt ? offUrl(offIt) : "";
    $("rd-body").dataset.offurl = offUrlNow;
    if (offIt) {
      html += '<details class="merged-meta"><summary>⚖ 官方目录信息 · 本地全文已并入法规目录' +
        '<span class="mm-sub">' + esc(offIt.k || "") + " · " + esc(offStatus(offIt.s)) + "</span></summary>" +
        '<div class="mm-grid">' +
        [["官方分类", offCatPath(offIt.c)], ["制定机关", offIt.o || "—"],
         ["公布 / 施行", (offIt.g || "—") + " / " + (offIt.x || "—")], ["效力状态", offStatus(offIt.s)]]
          .map(x => "<div><b>" + esc(x[0]) + "</b><span>" + esc(x[1]) + "</span></div>").join("") +
        "</div>" +
        '<div class="mm-act"><button data-mact="official">↗ 官方原文</button>' +
        '<button data-mact="copy">⧉ 复制官方链接</button></div></details>';
    }
    if (notes["__law__"]) {
      html += '<div class="art-note law-note">✎ 整部法律笔记：' + esc(notes["__law__"].text) + "</div>";
    }
    for (const b of p.blocks) {
      if (b.type === "H") {
        const lv = clamp(b.level + 1, 2, 6);
        html += '<h' + lv + ' class="law-h" id="' + b.anchor + '">' + esc(b.text) + "</h" + lv + ">";
      } else if (b.type === "P") {
        html += '<p class="plain" id="' + b.anchor + '">' + esc(b.text).replace(/\n/g, "<br>") + "</p>";
      } else {
        const key = id + "||" + b.no;
        const isFav = favSet.has(key);
        html += '<div class="art" id="' + b.anchor + '">' +
          '<div class="art-no">' + esc(b.no) + "</div>" +
          '<div class="art-text">' + esc(b.text).replace(/\n/g, "<br>") + "</div>" +
          '<div class="art-ops">' +
            '<button class="art-op" data-act="copy" data-anchor="' + b.anchor + '">复制</button>' +
            '<button class="art-op' + (isFav ? " faved" : "") + '" data-act="fav" data-anchor="' + b.anchor + '">' + (isFav ? "★ 已收藏" : "☆ 收藏") + "</button>" +
            '<button class="art-op" data-act="note" data-anchor="' + b.anchor + '">✎ 笔记</button>' +
            '<button class="art-op" data-act="sup" data-anchor="' + b.anchor + '">⇅ 补充</button>' +
          "</div></div>";
        if (notes[b.no]) html += '<div class="art-note">✎ ' + esc(notes[b.no].text) + "</div>";
        const attached = supByNo.get(normNo(b.no));
        if (attached) html += attached.map(supCardHtml).join("");
      }
    }
    if (sups.length) {
      let attachedCount = 0;
      supByNo.forEach(a => { attachedCount += a.length; });
      html += '<section class="sup-section" id="sup-section">' +
        '<div class="sup-sec-h">⇅ 联网补充 · ' + sups.length + ' 条' +
          '<span class="sup-ops"><button data-sact="manage">管理补充</button></span></div>' +
        '<p class="sup-sec-tip">以下内容由联网核查后补充，<b>非本库快照原文</b>，引用前请以国家法律法规数据库公布的官方文本为准。' +
          (attachedCount ? "其中 " + attachedCount + " 条已附在对应条文下方。" : "") + "</p>" +
        supLoose.map(supCardHtml).join("") +
        "</section>";
    }
    $("rd-body").innerHTML = html;
    $("rd-end").hidden = false;
    $("rd-scroll").scrollTop = 0;
    updateFavButton();
    if (anchor) {
      // innerHTML 已同步写入，直接定位；不依赖 rAF，后台 / 无头窗口同样可靠
      const el = document.getElementById(anchor);
      if (el) {
        el.classList.add("flash");
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        setTimeout(() => el.classList.remove("flash"), 2300);
      }
    }
  }
  function updateFavButton() {
    const b = $("rd-fav"), on = state.currentId && DB.favLaws.indexOf(state.currentId) !== -1;
    b.classList.toggle("on", !!on);
    b.textContent = on ? "★ 已收藏" : "☆ 收藏";
    const n = state.currentId && DB.notes[state.currentId] && DB.notes[state.currentId]["__law__"];
    $("rd-note").classList.toggle("on", !!n);
    $("rd-online").classList.toggle("on", !!(state.currentId && supOf(state.currentId).length));
    updateGraphLocateButtons();
  }
  /* 当前阅读的法规在关系图谱中的节点（GRAPH.nodes 索引，-1 = 不在图谱里）。
     本地全文对应 l 节点的 id；官方目录条目 / 自动同步动态记录对应 f 节点的 b。 */
  function graphNodeForCurrent() {
    if (!GRAPH) return -1;
    const id = state.currentId;
    if (id) {
      const i = GRAPH.nodes.findIndex(n => n.t === "l" && n.id === id);
      if (i >= 0) return i;
    }
    const b = state.offItem;
    if (b) {
      const i = GRAPH.nodes.findIndex(n => n.t === "f" && n.b === b);
      if (i >= 0) return i;
    }
    return -1;
  }
  function updateGraphLocateButtons() {
    const gi = graphNodeForCurrent();
    for (const key of ["rd-graph", "od-graph"]) {
      const b = $(key);
      if (!b) continue;
      b.hidden = gi < 0;
      b.title = gi < 0 ? "该法规暂未出现在关系图谱中"
        : "在关系图谱中定位《" + (GRAPH.nodes[gi].n || "") + "》并放大";
    }
  }
  function openLaw(id, anchor, no, offB) {
    if (!BY_ID[id]) return;
    if (!anchor && no) {
      const p = parseDoc(id);
      const b = p.blocks.find(x => x.type === "A" && x.no === no);
      if (b) anchor = b.anchor;
    }
    state.currentId = id;
    state.currentAnchor = anchor || "";
    // 从官方目录点进来时带上官方条目，阅读器顶部据此显示权威元信息
    state.offItem = offB || LOCAL2OFF.get(id) || null;
    DB.history = [{ id, time: Date.now() }].concat(DB.history.filter(h => h.id !== id)).slice(0, 60);
    saveDB();
    renderReader(id, anchor);
    renderNavCounts();
    renderTree();
    renderResults();
  }

  /* ---------------- 收藏 / 笔记 ---------------- */
  function toggleFavLaw() {
    if (!state.currentId) { toast("请先打开一部法律"); return; }
    const id = state.currentId, i = DB.favLaws.indexOf(id);
    if (i === -1) { DB.favLaws.push(id); toast("已收藏《" + BY_ID[id].title + "》"); }
    else { DB.favLaws.splice(i, 1); toast("已取消收藏"); }
    saveDB(); updateFavButton(); renderNavCounts(); renderTree(); renderResults();
  }
  function toggleFavArt(anchor) {
    const b = findBlock(state.currentId, anchor);
    if (!b || b.type !== "A") return;
    const key = state.currentId + "||" + b.no, el = document.querySelector('.art-op[data-act="fav"][data-anchor="' + anchor + '"]');
    if (DB.favArts[key]) {
      delete DB.favArts[key];
      if (el) { el.classList.remove("faved"); el.textContent = "☆ 收藏"; }
      toast("已取消收藏该条文");
    } else {
      DB.favArts[key] = { no: b.no, preview: b.text.slice(0, 160), time: Date.now() };
      if (el) { el.classList.add("faved"); el.textContent = "★ 已收藏"; }
      toast("已收藏 " + b.no);
    }
    saveDB(); renderNavCounts();
    if (state.view === "favorites") renderResults();
  }
  function findBlock(id, anchor) {
    const p = parseDoc(id);
    return p.blocks.find(b => b.anchor === anchor);
  }
  function openNote(no) {
    if (!state.currentId) { toast("请先打开一部法律"); return; }
    const id = state.currentId, key = no || "__law__";
    DB.notes[id] = DB.notes[id] || {};
    const old = DB.notes[id][key] ? DB.notes[id][key].text : "";
    const label = no ? "笔记 · " + no : "笔记 · 《" + BY_ID[id].title + "》";
    $("modal-mask").classList.remove("wide");
    $("modal-body").onclick = null;
    $("modal-title").textContent = label;
    $("modal-body").innerHTML = '<p style="color:var(--muted);font-size:12px;margin-bottom:10px">笔记保存在本机，离线可用。支持多段文字。</p>' +
      '<textarea id="note-input" placeholder="写下你的理解、要点或批注…">' + esc(old) + "</textarea>";
    const foot = $("modal-foot"); foot.innerHTML = "";
    const add = (text, primary, fn) => {
      const el = document.createElement("button");
      el.className = "mbtn" + (primary ? " primary" : ""); el.textContent = text;
      el.onclick = fn; foot.appendChild(el);
    };
    if (old) add("删除笔记", false, () => {
      delete DB.notes[id][key];
      if (!Object.keys(DB.notes[id]).length) delete DB.notes[id];
      saveDB(); closeModal(); renderReader(id); renderNavCounts(); renderResults(); toast("笔记已删除");
    });
    add("取消", false, closeModal);
    add("保存笔记", true, () => {
      const v = $("note-input").value.trim();
      if (!v) { delete DB.notes[id][key]; }
      else DB.notes[id][key] = { text: v, time: Date.now() };
      if (!Object.keys(DB.notes[id]).length) delete DB.notes[id];
      saveDB(); closeModal(); renderReader(id); updateFavButton(); renderNavCounts(); renderResults();
      toast(v ? "笔记已保存" : "笔记已清空");
    });
    $("modal-mask").hidden = false;
    setTimeout(() => $("note-input").focus(), 30);
  }

  /* ---------------- 联网补充：面板与同步 ---------------- */
  function netOnline() { return navigator.onLine !== false; }
  function updateNetBadge() {
    const el = $("sb-net");
    const auto = DB.autoSync && DB.autoSync.enabled;
    const svc = netCache.serviceOK;
    let cls = "online", label;
    if (!netOnline()) { cls = "offline"; label = "○ 离线"; }
    else if (!svc) label = "● 在线 · 服务未启动";
    else if (!auto) label = "● 在线 · 自动同步已暂停";
    else label = "● 在线 · 自动同步";
    el.className = "sb-net " + cls;
    el.textContent = label;
    el.title = "自动同步" + (auto ? "已开启" : "已暂停") + " · " +
      (svc ? "本地服务已连接，每 20 秒检查一次变更" : "本地同步服务未运行，自动同步待命") +
      " · 点击打开联网补充面板";
  }
  function setNetStatus(text, kind) {
    const el = $("net-status");
    if (!el) return;
    el.className = "net-status" + (kind ? " " + kind : "");
    el.innerHTML = '<span class="ns-dot"></span><span class="ns-txt">' + esc(text) + "</span>";
  }
  function lawOptions(sel) {
    let h = "";
    for (const c of CATS) {
      const items = LAWS.filter(l => l.category === c);
      if (!items.length) continue;
      h += '<optgroup label="' + esc(c) + '">' + items.map(l =>
        '<option value="' + esc(l.id) + '"' + (l.id === sel ? " selected" : "") + ">" + esc(l.title) + "</option>").join("") + "</optgroup>";
    }
    return h;
  }
  function officialLinks(lawTitle, no) {
    const key = (lawTitle + (no ? " " + no : "")).trim() || "法律法规";
    const enc = encodeURIComponent;
    return [
      { name: "国家法律法规数据库", desc: "全国人大 · 法定标准文本", url: "https://flk.npc.gov.cn/" },
      { name: "中国政府网 · 政策文件库", desc: "国务院政策与法规文件", url: "https://www.gov.cn/zhengce/" },
      { name: "必应 · 官方域名定向检索", desc: "限定 flk.npc.gov.cn / gov.cn", url: "https://cn.bing.com/search?q=" + enc(key + " site:flk.npc.gov.cn OR site:gov.cn") },
      { name: "百度 · 最新修订检索", desc: "查修订动态与全文", url: "https://www.baidu.com/s?wd=" + enc(key + " 最新修订 全文") }
    ];
  }
  function openSupplement(no, editSid) {
    const id = state.currentId || (LAWS[0] && LAWS[0].id) || "";
    const editing = editSid ? supFind(id, editSid) : null;
    const l = BY_ID[id] || {};
    const lawTitle = l.title || "";
    const artNo = editing ? editing.no : (no || "");
    const copyKey = (lawTitle + (artNo ? " " + artNo : "")).trim();
    const links = officialLinks(lawTitle, artNo);
    $("modal-mask").classList.add("wide");
    $("modal-title").textContent = editing ? "编辑联网补充" : "联网补充法条";
    const foot = $("modal-foot"); foot.innerHTML = "";
    const closeBtn = document.createElement("button");
    closeBtn.className = "mbtn primary"; closeBtn.textContent = "关闭";
    closeBtn.onclick = closeModal; foot.appendChild(closeBtn);

    $("modal-body").innerHTML =
      '<div class="net-status" id="net-status"><span class="ns-dot"></span><span class="ns-txt">' +
        esc(netCache.serviceOK ? "自动同步运行中 · 检测到新法 / 修订将自动入库" : "自动同步待命 · 启动本地同步服务后自动检测官方更新") + "</span></div>" +

      '<h4>① 联网核查 · 官方检索直达</h4>' +
      '<div class="net-links">' + links.map(x =>
        '<a class="net-link" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer" data-copy="' + esc(copyKey) + '">' +
          "<b>" + esc(x.name) + " ↗</b><small>" + esc(x.desc) + "</small></a>").join("") + "</div>" +
      '<p class="net-hint">点击用默认浏览器打开；法律名称 / 条文号已自动复制到剪贴板，可直接粘贴检索。核查到最新文本后，粘贴到下方即可补进本库。</p>' +

      '<h4>② 粘贴补充法条</h4>' +
      '<div class="net-form">' +
        '<div class="nf-row"><label>目标法律</label><select id="sup-law">' + lawOptions(id) + "</select></div>" +
        '<div class="nf-row"><label>条文号</label><input id="sup-no" placeholder="如：第一百零三条；批量粘贴时可留空" value="' + esc(editing ? editing.no : artNo) + '"></div>' +
        '<textarea id="sup-text" placeholder="粘贴从官网复制的最新条文文本…">' + esc(editing ? editing.text : "") + "</textarea>" +
        '<div class="nf-row2"><label>来源网址</label><input id="sup-src" placeholder="https://…" value="' + esc(editing ? editing.source : "") + '"></div>' +
        '<div class="nf-row2"><label>备注</label><input id="sup-note" placeholder="如：2026 年修订版 / 来源说明" value="' + esc(editing ? editing.note : "") + '"></div>' +
        (editing ? "" : '<label class="nf-check"><input type="checkbox" id="sup-auto" checked> 自动按「第X条」拆分为多条</label>') +
        '<button class="net-btn primary" id="sup-save">' + (editing ? "保存修改" : "保存到本地库") + "</button>" +
      "</div>" +

      '<h4>③ 已有补充</h4>' +
      '<div class="sup-admin" id="sup-admin"></div>' +

      '<h4>④ 自动同步（默认开启）</h4>' +
      '<div class="auto-box" id="auto-box"></div>' +

      '<h4>⑤ 手动检查与数据交换</h4>' +
      '<div class="net-tools">' +
        '<input id="sup-api" title="本地同步服务地址" value="' + esc(DB.apiUrl) + '">' +
        '<button class="net-btn" id="net-force">立即检查</button>' +
        '<button class="net-btn" id="net-check">检测服务</button>' +
        '<button class="net-btn" id="net-sync">查看官方清单</button>' +
        '<button class="net-btn" id="sup-import">导入 JSON</button>' +
        '<button class="net-btn" id="sup-export">导出 JSON</button>' +
        '<input type="file" id="sup-file" accept=".json,application/json" hidden>' +
      "</div>" +
      '<div class="net-latest" id="net-latest"><div class="net-empty">官方最新清单由后台自动检测并入库；点「查看官方清单」可人工核对。</div></div>' +
      '<p class="net-hint">本地同步服务（仅监听 127.0.0.1:18730）每 3 分钟轮询国家法律法规数据库，应用每 20 秒消费一次变更；检测到新法、修订或效力变更即自动写入本库，无需手动添加。服务未运行时，官方检索直达、粘贴补充与 JSON 导入仍可正常使用。</p>';

    renderSupAdmin(id);
    renderAutoPanel();
    bindSupplementEvents(id, editSid);
    $("modal-mask").hidden = false;
    autoSyncTick();
  }
  function renderSupAdmin(id) {
    const box = $("sup-admin"); if (!box) return;
    const list = supOf(id);
    if (!list.length) {
      box.innerHTML = '<div class="sup-empty">《' + esc((BY_ID[id] || {}).title || "该法律") + '》暂无补充条文</div>';
      return;
    }
    box.innerHTML = list.map(s =>
      '<div class="sup-row"><div class="sr-main">' +
        '<div class="sr-t">' + esc(s.no || "补充条文") +
          ' <span style="font-weight:400;color:var(--muted);font-size:11px">' + esc(fmtDate(s.time)) + "</span></div>" +
        '<div class="sr-p">' + esc(String(s.text).replace(/\s+/g, " ").slice(0, 90)) + "</div></div>" +
        '<button data-sact="edit" data-sid="' + esc(s.id) + '">编辑</button>' +
        '<button data-sact="del" data-sid="' + esc(s.id) + '">删除</button></div>').join("");
  }
  function bindSupplementEvents(panelId, editSid) {
    const body = $("modal-body");
    body.onclick = (e) => {
      const link = e.target.closest(".net-link");
      if (link) {
        const k = link.dataset.copy;
        if (k && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(k).catch(() => {});
        return;
      }
      const sb = e.target.closest(".sup-admin button[data-sact]");
      if (sb) {
        const sid = sb.dataset.sid, sel = $("sup-law"), owner = sel ? sel.value : panelId;
        if (sb.dataset.sact === "edit") { openSupplement(null, sid); return; }
        if (sb.dataset.sact === "del") {
          supDelete(owner, sid); saveDB(); reindexSupplements();
          renderNavCounts(); renderResults();
          if (state.currentId) renderReader(state.currentId);
          renderSupAdmin(owner); toast("补充已删除");
        }
        return;
      }
      if (e.target.closest("#sup-save")) { saveSupplement(panelId, editSid); return; }
      if (e.target.closest("#net-force")) { forceCheck(); return; }
      if (e.target.closest("#net-check")) { checkService(); return; }
      if (e.target.closest("#net-sync")) { syncLatest(); return; }
      if (e.target.closest("#sup-import")) { $("sup-file").click(); return; }
      if (e.target.closest("#sup-export")) { exportSupJSON(); return; }
      const lr = e.target.closest(".latest-row button");
      if (lr) { if (lr.dataset.open) window.open(lr.dataset.open, "_blank", "noopener"); return; }
    };
    const file = $("sup-file");
    file.onchange = () => {
      const f = file.files && file.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => { importSupJSON(String(r.result)); file.value = ""; };
      r.readAsText(f, "utf-8");
    };
    const sel = $("sup-law");
    if (sel) sel.onchange = () => renderSupAdmin(sel.value);
    const api = $("sup-api");
    if (api) api.onchange = () => { DB.apiUrl = api.value.trim() || DEFAULT_API; saveDB(); };
  }
  function saveSupplement(panelId, editSid) {
    const sel = $("sup-law"), id = sel ? sel.value : panelId;
    const text = $("sup-text").value.trim();
    const no = $("sup-no").value.trim();
    const source = $("sup-src").value.trim();
    const note = $("sup-note").value.trim();
    if (!id) { toast("请先选择目标法律"); return; }
    if (!text) { toast("请粘贴补充正文"); return; }
    if (source && !safeUrl(source)) { toast("来源网址需以 http:// 或 https:// 开头"); return; }

    if (editSid) {
      const s = supFind(panelId, editSid) || supFind(id, editSid);
      if (s) { s.no = no; s.text = text; s.source = source; s.note = note; s.time = Date.now(); }
      saveDB(); reindexSupplements();
      renderNavCounts(); renderResults(); renderTree();
      if (state.currentId) renderReader(state.currentId);
      openSupplement(null);
      toast("补充已更新");
      return;
    }
    const auto = $("sup-auto") && $("sup-auto").checked;
    const items = (auto && splitByArticle(text)) || [{ no, text }];
    for (const it of items) {
      supPut(id, { id: uid(), no: it.no || "", text: it.text, source, note, time: Date.now() });
    }
    saveDB(); reindexSupplements();
    renderNavCounts(); renderResults(); renderTree(); renderFilters();
    if (state.currentId) renderReader(state.currentId);
    $("sup-text").value = ""; $("sup-no").value = "";
    if (sel) { sel.value = id; renderSupAdmin(id); }
    toast("已补充 " + items.length + " 条法条（已纳入全文检索）");
  }
  function checkService() {
    const api = (($("sup-api") && $("sup-api").value.trim()) || DEFAULT_API).replace(/\/$/, "");
    DB.apiUrl = api; saveDB();
    setNetStatus("正在连接 " + api + " …", "loading");
    fetch(api + "/health", { cache: "no-store" })
      .then(r => r.json())
      .then(j => {
        if (!j.ok) throw new Error(j.error || "服务异常");
        netCache.serviceOK = true;
        setNetStatus("同步服务已连接 · 自动同步已开启 · 上游轮询 " +
          Math.round((j.pollMs || 180000) / 60000) + " 分钟", "ok");
        updateNetBadge(); renderAutoPanel(); autoSyncTick();
      })
      .catch(e => {
        netCache.serviceOK = false;
        setNetStatus("未检测到本地同步服务：" + e.message, "bad");
        updateNetBadge(); renderAutoPanel();
        toast("请先运行「启动联网同步.vbs」");
      });
  }
  function syncLatest() {
    const api = (($("sup-api") && $("sup-api").value.trim()) || DEFAULT_API).replace(/\/$/, "");
    DB.apiUrl = api; saveDB();
    const box = $("net-latest");
    box.innerHTML = '<div class="net-empty">正在从国家法律法规数据库拉取最新公布 / 修订…</div>';
    setNetStatus("正在同步官方更新…", "loading");
    fetch(api + "/api/latest?since=" + encodeURIComponent(GENERATED) + "&size=30", { cache: "no-store" })
      .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(j => {
        if (!j.ok) throw new Error(j.error || "服务返回异常");
        const laws = Array.isArray(j.laws) ? j.laws : [];
        netCache.latest = laws;
        renderLatest(laws, j.generated || GENERATED);
        setNetStatus("同步完成 · 官方最新 " + laws.length + " 条 · 本地快照 " + fmtDate(GENERATED), "ok");
      })
      .catch(e => {
        setNetStatus("同步失败：" + e.message, "bad");
        box.innerHTML = '<div class="net-empty">无法连接本地同步服务。请双击应用目录里的「启动联网同步.vbs」后重试。<br>未启动服务时，官方检索直达、粘贴补充与 JSON 导入仍可正常使用。</div>';
      });
  }
  function renderLatest(laws, generated) {
    const box = $("net-latest"); if (!box) return;
    if (!laws.length) { box.innerHTML = '<div class="net-empty">未获取到最新法律清单</div>'; return; }
    const since = String(generated || GENERATED).slice(0, 10);
    box.innerHTML = laws.map((x, i) => {
      const isNew = String(x.gbrq || "") > since;
      return '<div class="latest-row">' +
        '<span class="latest-date">' + esc(x.gbrq || "—") + "</span>" +
        '<span class="latest-title" title="' + esc(x.title) + '">' + esc(x.title) + "</span>" +
        (isNew ? '<span class="latest-tag">快照后</span>' : "") +
        '<span class="latest-auto">自动同步</span>' +
        (x.url ? '<button data-open="' + esc(x.url) + '">官网</button>' : "") + "</div>";
    }).join("");
  }
  /* ---------------- 自动同步：检测即入库 ---------------- */
  const AUTO_TICK_MS = 20000;
  let autoTimer = null, autoBusy = false;
  const TYPE_LABEL = { "new": "新公布法律", "amended": "修订 / 修正", "status": "效力状态变更" };
  function apiBase() { return String(DB.apiUrl || DEFAULT_API).replace(/\/$/, ""); }
  function lastSeenId() { const a = DB.autoSync.seen; return a.length ? a[a.length - 1] : ""; }
  function markSeen(id) {
    DB.autoSync.seen.push(id);
    if (DB.autoSync.seen.length > 500) DB.autoSync.seen = DB.autoSync.seen.slice(-500);
  }
  // 原库 353 部均为全国性法律；官方清单还含大量地方性法规，默认不混入
  function isLocalRegulation(c) {
    const k = String(c.kind || "");
    if (k.indexOf("地方法规") >= 0 || k.indexOf("地方性") >= 0) return true;
    const t = String(c.title || "");
    return /^[\u4e00-\u9fa5]{2,12}(省|市|自治区|自治州|自治县|地区|盟)/.test(t) &&
      /(条例|规定|办法|决定)$/.test(t);
  }
  // 用户开启「收录地方性法规」时，补录此前跳过但已登记为已消费的变更
  function includeSkipped() {
    const list = DB.autoSync.skipped || [];
    if (!list.length) return 0;
    let n = 0;
    for (const c of list) {
      const label = (c.type === "new" && findOfficialTarget(c.title))
        ? "修订 / 修正（官方新版本）" : (TYPE_LABEL[c.type] || "官方更新");
      const res = ingestOfficial(c, label);
      n += res.sup;
      DB.autoSync.count = (DB.autoSync.count || 0) + 1;
      DB.autoSync.log.unshift({ id: c.id, at: new Date().toISOString(), type: c.type || "new",
        title: c.title || "", gbrq: c.gbrq || "", law: res.law });
    }
    if (DB.autoSync.log.length > 12) DB.autoSync.log.length = 12;
    DB.autoSync.skipped = [];
    saveDB(); reindexSupplements();
    renderNavCounts(); renderTree(); renderFilters(); renderResults();
    if (state.currentId) renderReader(state.currentId);
    return n;
  }
  function findOfficialTarget(title) {
    const norm = s => String(s || "").replace(/[《》\s]/g, "");
    const t = String(title || "").replace(/<[^>]*>/g, "").trim();
    if (!t) return null;
    return LAWS.find(l => l.title === t) ||
      LAWS.find(l => norm(l.title) === norm(t) && norm(t).length > 5) ||
      LAWS.find(l => norm(l.title).replace(/^中华人民共和国/, "") ===
                     norm(t).replace(/^中华人民共和国/, "") && norm(t).length > 5) || null;
  }
  // 把一条官方变更写入本地库：命中已有法律则挂补充，否则新建法律条目
  function ingestOfficial(x, label) {
    const title = String(x.title || "").replace(/<[^>]*>/g, "").trim();
    if (!title) return { law: 0, sup: 0, title: "", id: "" };
    const target = findOfficialTarget(title);
    const src = safeUrl(x.url) || (x.bbbs ? "https://flk.npc.gov.cn/detail?id=" + x.bbbs : "");
    const info = [
      "【官方自动同步 · " + label + "】",
      "公布 " + (x.gbrq || "—") + "，施行 " + (x.sxrq || "—") + "，效力 " + (x.status || "—") + "，",
      "制定机关 " + (x.office || "—") + "。",
      x.prev ? ("此前记录：" + (x.prev.gbrq || "—") + " / " + (x.prev.status || "—") + "。") : "",
      "本库离线快照为 " + fmtDate(GENERATED) + "，本条为官方元信息提示，正文请以国家法律法规数据库最新文本为准。"
    ].filter(Boolean).join("");
    let id, newLaw = 0;
    if (target) id = target.id;
    else {
      id = "online_" + String(x.bbbs || (title + (x.gbrq || "")))
        .replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
      if (!BY_ID[id]) {
        const nl = { id, title, category: "联网补充", office: x.office || "—",
          published: x.gbrq || "", effective: x.sxrq || "", status: x.status || "官方新法",
          articles: 0, chars: 0, source: src, online: true };
        DB.newLaws.push(nl); LAWS.push(nl); BY_ID[id] = nl; DOCS[id] = "";
        CATS = [...new Set(LAWS.map(l => l.category))].filter(Boolean);
        newLaw = 1;
      }
    }
    supPut(id, { id: uid(), no: "", text: info, source: src,
      note: "自动同步 · " + label + (x.id ? " · " + x.id : ""), time: Date.now() });
    return { law: newLaw, sup: 1, title: title, id: id };
  }
  async function autoSyncTick() {
    if (autoBusy || !DB.autoSync.enabled || navigator.onLine === false) return;
    autoBusy = true;
    let ctl = null, timer = null;
    try {
      ctl = typeof AbortController === "function" ? new AbortController() : null;
      if (ctl) timer = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(apiBase() + "/api/changes?since=" + encodeURIComponent(lastSeenId()),
        { cache: "no-store", signal: ctl ? ctl.signal : undefined });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "服务异常");
      netCache.serviceOK = true; netCache.autoError = "";
      netCache.lastAuto = Date.now();
      DB.autoSync.lastAt = new Date().toISOString();
      const list = Array.isArray(j.changes) ? j.changes : [];
      let addedSup = 0, addedLaw = 0;
      for (const c of list) {
        if (!c || !c.id || DB.autoSync.seen.indexOf(c.id) >= 0) continue;
        // 不在收录范围的变更仍登记为已消费，避免反复处理；可随时开启后补录
        if (!DB.autoSync.includeLocal && isLocalRegulation(c)) {
          DB.autoSync.skipped.push(c);
          if (DB.autoSync.skipped.length > 100) DB.autoSync.skipped.shift();
          markSeen(c.id);
          continue;
        }
        // 官方清单只返回最新版本；若本库已有同名法律，则该条实为修订 / 新版本
        const label = (c.type === "new" && findOfficialTarget(c.title))
          ? "修订 / 修正（官方新版本）" : (TYPE_LABEL[c.type] || "官方更新");
        const res = ingestOfficial(c, label);
        addedSup += res.sup; addedLaw += res.law;
        markSeen(c.id);
        DB.autoSync.count = (DB.autoSync.count || 0) + 1;
        DB.autoSync.log.unshift({ id: c.id, at: new Date().toISOString(),
          type: c.type || "new", title: c.title || "", gbrq: c.gbrq || "", law: res.law });
        if (DB.autoSync.log.length > 12) DB.autoSync.log.length = 12;
      }
      saveDB();
      if (addedSup || addedLaw) {
        reindexSupplements();
        renderNavCounts(); renderTree(); renderFilters(); renderResults();
        if (state.currentId) renderReader(state.currentId);
        if (!$("modal-mask").hidden) renderAutoPanel();
        toast("已自动同步 " + addedSup + " 条官方更新" +
          (addedLaw ? "（其中新增 " + addedLaw + " 部法律）" : ""));
      }
      updateNetBadge();
    } catch (e) {
      netCache.serviceOK = false; netCache.autoError = String(e.message || e);
      saveDB(); updateNetBadge();
    } finally {
      if (timer) clearTimeout(timer);
      autoBusy = false;
    }
  }
  function startAutoSync() {
    autoSyncTick();
    clearInterval(autoTimer);
    autoTimer = setInterval(autoSyncTick, AUTO_TICK_MS);
    addEventListener("online", () => autoSyncTick());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && Date.now() - netCache.lastAuto > 10000) autoSyncTick();
    });
  }
  async function forceCheck() {
    setNetStatus("正在立即检查官方更新…", "loading");
    try {
      const r = await fetch(apiBase() + "/api/force-check", { cache: "no-store" });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "检查失败");
      await autoSyncTick();
      setNetStatus("已检查 · 累计 " + (j.total || 0) + " 条变更 · 自动同步已开启", "ok");
      renderAutoPanel(); updateNetBadge();
      toast("检查完成，新增内容已自动入库");
    } catch (e) {
      setNetStatus("立即检查失败：" + e.message, "bad");
      toast("请确认已运行「启动联网同步.vbs」");
    }
  }
  function renderAutoPanel() {
    const box = $("auto-box"); if (!box) return;
    const a = DB.autoSync, svc = netCache.serviceOK;
    const typ = { "new": "新法", "amended": "修订", "status": "效力" };
    box.innerHTML =
      '<label class="auto-switch"><input type="checkbox" id="auto-toggle"' +
        (a.enabled ? " checked" : "") + '> <b>检测到新法 / 修订 / 效力变更时自动入库</b></label>' +
      '<label class="auto-switch sub"><input type="checkbox" id="auto-local"' +
        (a.includeLocal ? " checked" : "") + '> 同时收录地方性法规（默认仅中央级法律 / 行政法规 / 修改决定）</label>' +
      '<div class="auto-meta">' +
        '<span class="' + (svc ? "ok" : "bad") + '">' +
          (svc ? "● 同步服务已连接" : "○ 同步服务未运行（自动同步待命）") + '</span>' +
        '<span>最近检查 ' + esc(a.lastAt ? fmtDate(a.lastAt) : "—") + '</span>' +
        '<span>已自动入库 ' + (a.count || 0) + ' 条</span>' +
        '<span>已跳过地方法规 ' + ((a.skipped || []).length) + ' 条</span>' +
        '<span>前端 20 秒 / 上游 3 分钟</span>' +
      '</div>' +
      '<div class="auto-log">' + ((a.log || []).length
        ? a.log.slice(0, 8).map(x => '<div class="al-row">' +
            '<span class="al-t">' + esc(typ[x.type] || "更新") + '</span>' +
            '<span class="al-d">' + esc(x.gbrq || "—") + '</span>' +
            '<span class="al-n" title="' + esc(x.title) + '">' + esc(x.title) + '</span>' +
            (x.law ? '<span class="al-x">新条目</span>' : "") + '</div>').join("")
        : '<div class="net-empty">暂无自动入库记录。同步服务运行后会自动检测并写入，无需手动添加。</div>') + '</div>';
    const tg = $("auto-toggle");
    if (tg) tg.onchange = () => {
      DB.autoSync.enabled = tg.checked; saveDB();
      toast(tg.checked ? "自动同步已开启" : "自动同步已暂停");
      updateNetBadge();
      if (tg.checked) autoSyncTick();
    };
    const lc = $("auto-local");
    if (lc) lc.onchange = () => {
      DB.autoSync.includeLocal = lc.checked; saveDB();
      let n = 0;
      if (lc.checked) n = includeSkipped();
      toast(lc.checked ? ("已开启地方性法规收录" + (n ? "，补录 " + n + " 条" : "")) : "已切换为仅同步中央级法律法规");
      renderAutoPanel(); updateNetBadge();
    };
  }
  function exportSupJSON() {
    const payload = {
      format: "china-law-kb.supplements.v1",
      exported: new Date().toISOString(),
      supplements: DB.supplements,
      newLaws: DB.newLaws
    };
    download("法律智库-联网补充-" + new Date().toISOString().slice(0, 10) + ".json",
      JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
  }
  function importSupJSON(str) {
    let o;
    try { o = JSON.parse(str); } catch (e) { toast("导入失败：不是合法 JSON"); return; }
    if (!o || typeof o !== "object") { toast("导入失败：格式不符"); return; }
    let added = 0;
    const nls = Array.isArray(o.newLaws) ? o.newLaws : [];
    for (const nl of nls) {
      if (!nl || !nl.id || !nl.title || BY_ID[nl.id]) continue;
      DB.newLaws.push(nl); LAWS.push(nl); BY_ID[nl.id] = nl; DOCS[nl.id] = "";
      added++;
    }
    if (nls.length) CATS = [...new Set(LAWS.map(l => l.category))].filter(Boolean);
    const sups = (o.supplements && typeof o.supplements === "object") ? o.supplements : o;
    for (const id in sups) {
      if (!BY_ID[id] || !Array.isArray(sups[id])) continue;
      for (const s of sups[id]) {
        if (!s || typeof s.text !== "string" || !s.text.trim()) continue;
        supPut(id, { id: uid(), no: String(s.no || ""), text: s.text,
          source: safeUrl(s.source), note: String(s.note || ""), time: Number(s.time) || Date.now() });
        added++;
      }
    }
    saveDB(); reindexSupplements();
    renderNavCounts(); renderTree(); renderFilters(); renderResults();
    if (state.currentId) renderReader(state.currentId);
    openSupplement(null);
    toast("已导入 " + added + " 条补充");
  }

  /* ---------------- 弹窗 ---------------- */
  function closeModal() {
    $("modal-mask").hidden = true;
    $("modal-mask").classList.remove("wide");
    $("modal-body").onclick = null;
  }
  function showModal(title, bodyHtml, buttons) {
    $("modal-mask").classList.remove("wide");
    $("modal-body").onclick = null;
    $("modal-title").textContent = title;
    $("modal-body").innerHTML = bodyHtml;
    const foot = $("modal-foot"); foot.innerHTML = "";
    (buttons || []).forEach(cfg => {
      const el = document.createElement("button");
      el.className = "mbtn" + (cfg.primary ? " primary" : "");
      el.textContent = cfg.label;
      el.onclick = cfg.onClick || closeModal;
      foot.appendChild(el);
    });
    $("modal-mask").hidden = false;
  }
  function showAbout() {
    const arts = LAWS.reduce((s, l) => s + (l.articles || 0), 0);
    const chars = LAWS.reduce((s, l) => s + (l.chars || 0), 0);
    const body =
      '<p><b>中国法律知识库 · 桌面版</b>，基于「国家法律法规数据库」公开文本构建的本地离线副本。</p>' +
      '<h4>收录规模</h4><div class="kv">' +
        "<b>本地全文</b><span>" + (LOCAL_TEXT_IDS.size || LAWS.length) + " 部（现行有效 " + LAWS.filter(l => l.status === "现行有效").length + " · 尚未生效 " + LAWS.filter(l => l.status === "尚未生效").length + "）</span>" +
        "<b>官方目录</b><span>" + (OFFICIAL ? OFFICIAL.itemCount.toLocaleString() + " 条 · 快照 " + esc(OFFICIAL.generated) : "未载入") + "</span>" +
        "<b>条文</b><span>" + arts.toLocaleString() + " 条</span>" +
        "<b>正文字数</b><span>约 " + (chars / 10000).toFixed(1) + " 万字</span>" +
        "<b>门类</b><span>" + CATS.length + " 个</span>" +
        "<b>数据快照</b><span>" + esc(fmtDate(GENERATED)) + "</span></div>" +
      '<h4>使用方式</h4><ul>' +
        "<li><b>本地全文已并入法规目录</b>：带 ★ 的官方条目点开即可阅读全文（正文顶部附官方元信息）；左栏「★ 本地全文」分组可逐部浏览全部可直接阅读的法规。官方清单中尚未收录全文的条目会明确标注「本库暂无该法规全文」，只展示官方元信息与同步记录，不显示空壳正文。</li>" +
        "<li>顶部搜索框支持<b>条文级全文检索</b>，空格分隔多个关键词表示「同时包含」；点击命中结果直接跳转到对应条文并高亮。</li>" +
        "<li><b>按条号直接定位</b>：输入「法律名 + 条号」如 <b>民法典472条</b>、<b>刑法第232条</b>、<b>中华人民共和国民法典第四百七十二条</b>，即在「条文命中」列出该条，点击后跳转并高亮，阅读器保留前后条文上下文。支持中文数字条号、空格与「条文 / 条款」写法，以及民诉法、刑诉法、破产法等常见简称；条号不存在时会列出最接近的条文。</li>" +
        "<li><b>自动同步（默认开启）</b>：本地同步服务每 3 分钟轮询国家法律法规数据库，检测到新公布法律、修订版本或效力状态变更即自动写入本库，应用每 20 秒消费一次变更，无需手动添加。默认仅收录中央级法律 / 行政法规 / 修改决定；在「联网补充」面板可开启「同时收录地方性法规」（会补录此前跳过的变更）、暂停自动同步或点「立即检查」。官方接口只提供元信息，修订后的条文正文仍需粘贴补充。</li>" +
        "<li>左栏为按门类编排的完整目录；中栏为结果列表；右栏为阅读器。</li>" +
        "<li>可收藏整部法律或单条条文、为条文添加笔记、导出 Markdown、打印或另存为 PDF。</li>" +
        "<li><b>无边框窗口</b>：在 Edge 打开 <b>http://127.0.0.1:18730/</b> 并点「安装无边框窗口」，安装后窗口顶部白条消失，最小化 / 最大化 / 关闭按钮位于右上角，网页内容铺满窗口。安装一次即可，之后用新桌面图标启动。</li></ul>" +
      '<h4>联网补充法条</h4><p>本库为 <b>' + esc(fmtDate(GENERATED)) + '</b> 的静态快照。点顶栏 <b>⇅</b> 或按 <kbd>Alt N</kbd> 打开「联网补充」面板，可：' +
        "① 一键直达国家法律法规数据库等官方渠道核查最新文本（法律名称 / 条文号自动复制到剪贴板）；" +
        "② 把查到的最新条文粘贴回本库（支持按「第X条」自动拆分为多条），补充条文会附在对应条文下方，并纳入全文检索、Markdown 导出与打印；" +
        "③ 双击「启动联网同步.vbs」后点「同步官方更新」，自动拉取官方最新公布 / 修订清单，把快照之后的新法补进本库；" +
        "④ 用 JSON 导入 / 导出备份或交换补充内容。</p>" +
      '<p><b>补充内容与官方原文在界面上明确区分</b>，并标注来源与日期。补充内容由使用者自行录入，不代表官方发布，引用前请核对国家法律法规数据库公布的标准文本。</p>' +
      '<h4>快捷键</h4><div class="klist">' +
        "<div><kbd>Ctrl K</kbd> 聚焦检索</div><div><kbd>Ctrl F</kbd> 聚焦检索</div>" +
        "<div><kbd>Ctrl D</kbd> 收藏当前法律</div><div><kbd>Ctrl S</kbd> 导出当前法律</div>" +
        "<div><kbd>Ctrl P</kbd> 打印 / 存 PDF</div><div><kbd>Alt N</kbd> 联网补充法条</div>" +
        "<div><kbd>Esc</kbd> 清空检索 / 关闭弹窗</div><div><kbd>Alt ←</kbd> 返回法规目录</div></div>" +
      '<h4>数据与免责声明</h4><p>基础语料内嵌于本地文件，<b>离线即可完整使用</b>；仅在使用「同步官方更新」或点击官方检索链接时才产生网络访问，且同步服务仅监听本机 127.0.0.1。收藏、笔记、补充、历史保存在本机浏览器存储中' +
        (storageOK ? "（当前可用）" : "（<b>当前不可用</b>，本次会话内有效，关闭后丢失）") + "。</p>" +
      '<p>本库仅供检索、学习与研究参考，<b>不构成法律意见</b>；正式引用请以全国人大公布的官方文本为准。</p>';
    showModal("关于 · 使用说明", body, [{ label: "关闭", primary: true }]);
  }

  /* ---------------- 主题 / 字号 ---------------- */
  function applyTheme() {
    const t = DB.theme;
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const eff = t === "auto" ? (dark ? "dark" : "light") : t;
    document.documentElement.dataset.theme = eff;
    syncTitlebarColor();
    $("sb-mode").textContent = t === "auto" ? "跟随系统 · " + (eff === "dark" ? "深色" : "浅色") : (eff === "dark" ? "深色" : "浅色");
    // 静态图谱不会逐帧重绘，主题切换后需主动刷新一次（graphCss 按主题缓存会自动失效）
    if (state.view === "graph" && GS.mounted) graphDrawRequest();
  }
  /* 无边框窗口（WCO）右上系统按钮的覆盖层底色由 theme-color 决定。
     与顶栏 --panel 保持一致，去掉深红色块，并随浅色 / 深色主题联动。 */
  function syncTitlebarColor() {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    const dark = document.documentElement.dataset.theme === "dark";
    meta.setAttribute("content", dark ? "#1c1f24" : "#ffffff");
  }
  function cycleTheme() {
    DB.theme = DB.theme === "light" ? "dark" : (DB.theme === "dark" ? "auto" : "light");
    saveDB(); applyTheme(); toast("主题：" + $("sb-mode").textContent);
  }
  function cycleFont() {
    DB.font = DB.font === "1" ? "2" : (DB.font === "2" ? "0" : "1");
    saveDB(); document.documentElement.dataset.font = DB.font;
    toast("字号：" + ({ "0": "小", "1": "标准", "2": "大" })[DB.font]);
  }

  /* ---------------- 分栏拖拽 ---------------- */
  function bindSplitter(el, varName, min, max, def) {
    let dragging = false, startX = 0, startW = 0;
    el.addEventListener("mousedown", e => {
      dragging = true; startX = e.clientX;
      startW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(varName)) || def;
      el.classList.add("dragging"); document.body.style.cursor = "col-resize";
      e.preventDefault();
    });
    document.addEventListener("mousemove", e => {
      if (!dragging) return;
      const w = clamp(startW + (e.clientX - startX), min, max);
      document.documentElement.style.setProperty(varName, w + "px");
    });
    document.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false; el.classList.remove("dragging"); document.body.style.cursor = "";
    });
    el.addEventListener("dblclick", () => document.documentElement.style.setProperty(varName, def + "px"));
  }

  /* ---------------- 事件绑定 ---------------- */
  function setView(v, keepQuery, auto) {
    // 离开图谱视图时销毁画布，下次进入重新挂载
    if (state.view === "graph" && v !== "graph") { graphStop(); GS.mounted = false; GS.sel = -1; GS.group = -1; GS.located = -1; GS.locate = -1; graphHideTip(); }
    // 切换主视图时重置检索与筛选，避免上一视图的条件把结果清空
    state.view = v; state.cat = ""; state.status = ""; state.favOnly = false;
    state.hitLimit = 80; state.autoCiteView = !!auto; state.onlyText = false;
    state.offCode = null; state.offPage = 1; state.offItem = null;
    if (!keepQuery) { state.q = ""; $("q").value = ""; $("q-clear").hidden = true; }
    $("tree-q").value = "";
    const isGraph = v === "graph";
    $("workspace").classList.toggle("graph-mode", isGraph);
    $("results").classList.toggle("graph-mode", isGraph);
    $("tree-title").textContent = v === "official" ? "法规目录 · 按效力层级" : (isGraph ? "关系图谱 · 设置" : "法律目录 · 按门类");
    $("tree-q").placeholder = v === "official" ? "筛选分类或本地法律名称…" : (isGraph ? "" : "在目录中筛选法律名称…");
    if ($("official-doc")) $("official-doc").hidden = true;
    if (state.currentId) { $("reader-empty").hidden = true; $("reader-doc").hidden = false; }
    else { $("reader-empty").hidden = false; $("reader-doc").hidden = true; }
    document.querySelectorAll(".nq").forEach(b => b.classList.toggle("on", b.dataset.view === v));
    renderFilters(); renderResults(); renderTree();
  }
  function clearSearch() {
    state.q = ""; $("q").value = ""; $("q-clear").hidden = true;
    state.hitLimit = 80; state.offPage = 1;
    if (state.view === "graph" && GS.mode === "l1") graphBuildL0();
    renderResults(); $("q").focus();
  }
  // 统一检索入口：本地全文已并入法规目录，条号定位 / 条文检索在当前视图即可完成，
  // 不再强制切换视图，避免「跳到另一个库」的割裂感。
  function applyQuery(v) {
    state.q = String(v || "").trim();
    state.hitLimit = 80; state.offPage = 1;
    renderResults();
  }
  function recordSearch(q) {
    if (q.trim().length < 2) return;
    DB.searches = [q.trim()].concat(DB.searches.filter(s => s !== q.trim())).slice(0, 12);
    saveDB(); renderHistory();
  }
  function goBack() {
    if ($("modal-mask").hidden === false) { closeModal(); return; }
    if (state.q) { clearSearch(); return; }
    state.cat = ""; state.status = ""; state.favOnly = false;
    setView("official"); toast("已返回法规目录");
  }
  function bindEvents() {
    // 顶栏
    let t1 = null, t2 = null;
    $("q").addEventListener("input", e => {
      const v = e.target.value;
      $("q-clear").hidden = !v;
      clearTimeout(t1); clearTimeout(t2);
      t1 = setTimeout(() => { applyQuery(v); }, 200);
      t2 = setTimeout(() => recordSearch(v), 1300);
    });
    $("q").addEventListener("keydown", e => {
      if (e.key === "Enter") { clearTimeout(t1); clearTimeout(t2); applyQuery($("q").value); recordSearch(state.q); }
    });
    $("q-clear").addEventListener("click", clearSearch);
    $("btn-online").addEventListener("click", () => openSupplement());
    $("sb-net").addEventListener("click", () => openSupplement());
    $("btn-theme").addEventListener("click", cycleTheme);
    $("btn-font").addEventListener("click", cycleFont);
    $("btn-print").addEventListener("click", () => window.print());
    $("btn-about").addEventListener("click", showAbout);
    $("sb-disclaimer").addEventListener("click", showAbout);

    // 左栏
    $("nav-quick").addEventListener("click", e => {
      const b = e.target.closest(".nq"); if (b) setView(b.dataset.view);
    });
    $("search-history").addEventListener("click", e => {
      const b = e.target.closest(".hist-chip"); if (!b) return;
      $("q").value = b.dataset.q; $("q-clear").hidden = false;
      applyQuery(b.dataset.q); $("q").focus();
    });
    $("clear-searches").addEventListener("click", () => { DB.searches = []; saveDB(); renderHistory(); toast("检索历史已清空"); });
    $("tree-toggle").addEventListener("click", () => {
      if (state.view === "official") {
        if (state.offOpen.size) state.offOpen.clear();
        else OFFICIAL.categories.forEach(c => state.offOpen.add(c.code));
        renderTree();
        $("tree-toggle").textContent = state.offOpen.size ? "折叠" : "展开";
        return;
      }
      const allOpen = DB.openCats.length >= CATS.length;
      DB.openCats = allOpen ? [] : CATS.slice(); saveDB(); renderTree();
      $("tree-toggle").textContent = allOpen ? "展开" : "折叠";
    });
    $("tree-q").addEventListener("input", renderTree);
    $("tree").addEventListener("click", e => {
      const ga = e.target.closest("[data-gact]");
      if (ga) { graphApplyAction(ga.dataset.gact, -1); return; }
      const t = e.target.closest(".tg-h");
      if (t && state.view === "official") {
        const g = t.closest(".tg");
        const code = Number(g.dataset.offcat);
        if (!Number.isFinite(code)) return;
        if (g.dataset.haskids === "1") {
          if (state.offOpen.has(code)) state.offOpen.delete(code); else state.offOpen.add(code);
        }
        state.offCode = code; state.offPage = 1; state.offItem = null;
        renderTree(); renderResults(); return;
      }
      if (t) {
        const g = t.closest(".tg"), c = g.dataset.cat, i = DB.openCats.indexOf(c);
        if (i === -1) DB.openCats.push(c); else DB.openCats.splice(i, 1);
        saveDB(); renderTree(); return;
      }
      const ti = e.target.closest(".ti");
      if (ti) openLaw(ti.dataset.id);
    });

    // 中栏
    $("filters").addEventListener("click", e => {
      const g = e.target.closest("[data-gkey]");
      if (g) { graphApplyAction(g.dataset.gkey, -1); return; }
      const b = e.target.closest(".chip"); if (!b) return;
      const k = b.dataset.key, v = b.dataset.val;
      if (k === "offCode") {
        const n = Number(v);
        state.offCode = (state.offCode === n ? null : n);
        state.offPage = 1; state.offItem = null;
      } else if (k === "favOnly") state.favOnly = !state.favOnly;
      else if (k === "onlyText") state.onlyText = !state.onlyText;
      else state[k] = (state[k] === v ? "" : v);
      state.hitLimit = 80; renderFilters(); renderResults();
    });
    $("res-list").addEventListener("click", e => {
      const gt = e.target.closest("[data-gtip]");
      if (gt) { graphApplyAction(gt.dataset.gtip, Number(gt.dataset.i)); return; }
      const goLocal = e.target.closest("#off-go-local");
      if (goLocal) {
        state.offCode = LOCAL_GROUP_CODE; state.offPage = 1; state.offItem = null;
        renderTree(); renderResults(); $("q").focus();
        return;
      }
      const offMore = e.target.closest("#off-more");
      if (offMore) { state.offPage += 1; renderResults(); return; }
      const more = e.target.closest("#more-hits");
      if (more) { state.hitLimit += 80; renderResults(); return; }
      const oc = e.target.closest(".card[data-off]");
      if (oc && state.view === "official") { openOfficialItem(oc.dataset.off); return; }
      const c = e.target.closest(".card"); if (!c) return;
      openLaw(c.dataset.law, c.dataset.anchor || "", c.dataset.no || "");
    });

    // 阅读器
    $("rd-back").addEventListener("click", openToc);
    $("rd-graph").addEventListener("click", graphLocateCurrent);
    $("od-graph").addEventListener("click", graphLocateCurrent);
    $("rd-fav").addEventListener("click", toggleFavLaw);
    $("rd-note").addEventListener("click", () => openNote(null));
    $("rd-online").addEventListener("click", () => openSupplement());
    $("rd-copy").addEventListener("click", () => state.currentId && copyText(lawMarkdown(state.currentId)));
    $("rd-export").addEventListener("click", () => {
      if (!state.currentId) return;
      const t = BY_ID[state.currentId].title.replace(/[\\/:*?"<>|]/g, "_");
      download(t + ".md", lawMarkdown(state.currentId));
    });
    $("rd-print").addEventListener("click", () => window.print());
    // 官方目录详情
    $("od-back").addEventListener("click", () => { $("tree-q").focus(); });
    $("od-open").addEventListener("click", () => { const u = $("od-open").dataset.url; if (u) window.open(u, "_blank", "noopener"); });
    $("od-copy").addEventListener("click", () => { const u = $("od-copy").dataset.url; if (u) copyText(u); });
    $("od-local").addEventListener("click", () => { const id = $("od-local").dataset.local; if (id) openLaw(id); });
    $("od-body").addEventListener("click", e => {
      const b = e.target.closest("[data-offact]"); if (!b) return;
      const act = b.dataset.offact;
      if (act === "local" && b.dataset.local) openLaw(b.dataset.local);
      else if (act === "open") { const u = $("od-open").dataset.url; if (u) window.open(u, "_blank", "noopener"); }
      else if (act === "copy") copyText($("od-copy").dataset.url || "");
    });
    $("rd-body").addEventListener("click", e => {
      const mb = e.target.closest("[data-mact],[data-dynact]");
      if (mb) {
        const act = mb.dataset.mact || mb.dataset.dynact;
        const u = $("rd-body").dataset.offurl || "";
        if (act === "official") { if (u) window.open(u, "_blank", "noopener"); }
        else if (act === "copy") { if (u) copyText(u); }
        else if (act === "sup") openSupplement();
        return;
      }
      const sb = e.target.closest(".sup-ops button");
      if (sb) {
        const sid = sb.dataset.sid, act = sb.dataset.sact;
        if (act === "manage") { openSupplement(); return; }
        if (act === "edit") { openSupplement(null, sid); return; }
        if (act === "del") {
          supDelete(state.currentId, sid); saveDB(); reindexSupplements();
          renderNavCounts(); renderResults(); renderReader(state.currentId);
          toast("补充已删除");
        }
        return;
      }
      const op = e.target.closest(".art-op"); if (!op) return;
      const b = findBlock(state.currentId, op.dataset.anchor); if (!b) return;
      if (op.dataset.act === "copy") copyText((b.no ? b.no + " " : "") + b.text);
      else if (op.dataset.act === "fav") toggleFavArt(op.dataset.anchor);
      else if (op.dataset.act === "note") openNote(b.no);
      else if (op.dataset.act === "sup") openSupplement(b.no);
    });

    // 弹窗
    $("modal-x").addEventListener("click", closeModal);
    $("modal-mask").addEventListener("click", e => { if (e.target === $("modal-mask")) closeModal(); });

    // 分栏
    bindSplitter($("sp-nav"), "--nav-w", 170, 430, 252);
    bindSplitter($("sp-res"), "--res-w", 270, 640, 405);

    // 快捷键
    document.addEventListener("keydown", e => {
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (mod && (k === "k" || k === "f")) { e.preventDefault(); $("q").focus(); $("q").select(); }
      else if (mod && k === "d") { e.preventDefault(); toggleFavLaw(); }
      else if (mod && k === "s") {
        e.preventDefault();
        if (state.currentId) download(BY_ID[state.currentId].title.replace(/[\\/:*?"<>|]/g, "_") + ".md", lawMarkdown(state.currentId));
      }
      else if (e.key === "Escape") {
        if (!$("modal-mask").hidden) closeModal();
        else if (state.view === "graph" && GS.located >= 0) graphClearLocate();
        else if (state.view === "graph" && GS.group >= 0) graphClearGroup();
        else if ($("q").value) clearSearch();
      }
      else if (e.altKey && k === "n") { e.preventDefault(); openSupplement(); }
      else if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goBack(); }
      else if (e.key === "F3") { e.preventDefault(); $("q").focus(); $("q").select(); }
    });
    addEventListener("online", updateNetBadge);
    addEventListener("offline", updateNetBadge);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (DB.theme === "auto") applyTheme(); });
    // 图谱动画：页面隐藏时停掉 rAF，回来再续上；系统「减少动态效果」变化时即时响应
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) graphStop();
      else if (state.view === "graph" && GS.mounted) graphDrawRequest();
    });
    try {
      matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", e => {
        GS.reduce = e.matches; GS.motion = !GS.reduce && GS.flow;
        if (!GS.motion) graphStop();
        graphDrawRequest();
      });
    } catch (e) { /* 旧浏览器忽略 */ }
  }

  /* ---------------- 无边框窗口（Window Controls Overlay） ---------------- */
  function setupWCO() {
    const root = document.documentElement;
    const wco = navigator.windowControlsOverlay;
    const tip = $("install-tip");
    const syncWCO = () => {
      const on = !!(wco && wco.visible);
      root.classList.toggle("wco", on);
      if (on) {
        if (tip) tip.hidden = true;           // 已是无边框应用，无需安装提示
        syncTitlebarColor();                 // 确保窗口按钮覆盖层底色与顶栏一致
      }
    };
    if (wco) {
      syncWCO();
      wco.addEventListener("geometrychange", syncWCO);
    }

    // Service Worker 只在 http(s) 环境注册；file:// 兼容模式保持纯离线原样
    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register("sw.js", { scope: "/" }).catch(() => {});
    }

    // 一次性安装引导：仅在浏览器访问本地站点、且尚未安装时出现
    let deferred = null;
    const standalone = window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches ||
      /frameless=1/.test(location.search);   // 便携版原生无边框模式不弹安装引导
    addEventListener("beforeinstallprompt", e => {
      e.preventDefault();
      deferred = e;
      if (tip && !standalone && !root.classList.contains("wco")) tip.hidden = false;
    });
    addEventListener("appinstalled", () => {
      if (tip) tip.hidden = true;
      deferred = null;
    });
    const now = $("install-now"), dismiss = $("install-dismiss");
    if (now) now.addEventListener("click", async () => {
      if (!deferred) { if (tip) tip.hidden = true; return; }
      try {
        deferred.prompt();
        const choice = await deferred.userChoice;
        if (choice && choice.outcome === "accepted" && tip) tip.hidden = true;
      } catch (e) { /* 用户取消或浏览器拒绝安装 */ }
      deferred = null;
    });
    if (dismiss) dismiss.addEventListener("click", () => { if (tip) tip.hidden = true; });
  }

  /* ---------------- 便携版原生无边框窗口 ----------------
   * exe 以 --app=<url>?frameless=1 启动时，服务端用 Win32 去掉系统标题栏。
   * 只有确认去边框成功后才启用自绘窗口按钮与拖拽；任何失败都保留系统标题栏，
   * 保证窗口始终能最小化 / 最大化 / 关闭。 */
  async function setupFrameless() {
    if (!/(?:^|[?&])frameless=1(?:&|$)/.test(location.search)) return false;
    const root = document.documentElement;
    document.title = "ChinaLawKB-Frameless";   // 唯一 ASCII 标题，供 Win32 精确定位窗口
    const call = a => fetch("api/window?action=" + a, { cache: "no-store" })
      .then(r => r.json()).catch(() => ({ ok: false }));
    let ok = false;
    for (let i = 0; i < 10; i++) {
      const r = await call("ensure");
      if (r && r.ok && r.frameless) { ok = true; break; }
      await new Promise(s => setTimeout(s, 450));
    }
    if (!ok) return false;                    // PowerShell / Win32 不可用 → 静默降级
    root.classList.add("frameless");
    const tip = $("install-tip"); if (tip) tip.hidden = true;

    const wc = $("win-controls");
    if (wc) wc.addEventListener("click", e => {
      const b = e.target.closest("[data-win]"); if (!b) return;
      const a = b.getAttribute("data-win");
      call(a === "max" ? "toggle" : a);
    });
    const bar = $("topbar");
    if (bar) {
      const skip = e => e.target.closest("input,button,.tbtn,.wbtn,kbd,a,.searchbox,.tools,.win-controls");
      bar.addEventListener("mousedown", e => {
        if (e.button !== 0 || skip(e)) return;
        call("drag");                          // 交给系统原生移动循环
      });
      bar.addEventListener("dblclick", e => { if (!skip(e)) call("toggle"); });
    }
    return true;
  }

  /* ---------------- 启动 ---------------- */
  async function boot() {
    loadDB();
    applyTheme();
    document.documentElement.dataset.font = DB.font;
    try {
      const b64 = window.LAW_PAYLOAD;
      if (!b64) throw new Error("未找到内嵌语料 data.js");
      $("boot-tip").textContent = "正在解压语料…";
      const data = JSON.parse(await inflate(b64));
      LAWS = data.laws || []; DOCS = data.docs || {}; GENERATED = data.generated || "";
      BY_ID = {}; LAWS.forEach(l => { BY_ID[l.id] = l; });
      CATS = [...new Set(LAWS.map(l => l.category))].filter(Boolean);
      $("boot-tip").textContent = "正在建立条文索引…";
      hydrateNewLaws();
      LAWS.forEach(l => parseDoc(l.id));
      reindexSupplements();
      $("boot-tip").textContent = "正在载入官方目录…";
      try {
        if (window.LAW_OFFICIAL_PAYLOAD) {
          OFFICIAL = JSON.parse(await inflate(window.LAW_OFFICIAL_PAYLOAD));
          buildOfficialIndex();
        }
      } catch (e) { OFFICIAL = null; console.warn("official catalog unavailable:", e); }
      try {
        if (window.LAW_GRAPH_PAYLOAD) {
          $("boot-tip").textContent = "正在载入关系图谱…";
          GRAPH = JSON.parse(await inflate(window.LAW_GRAPH_PAYLOAD));
        }
      } catch (e) { GRAPH = null; console.warn("graph payload unavailable:", e); }
      buildMergedIndex();          // 无条件建立「本地全文 ↔ 官方目录」合并索引
      // 官方清单缺失时仍停留在统一的「法规目录」视图，由本地全文分组兜底展示
      if (!OFFICIAL) {
        state.view = "official";
        document.querySelectorAll(".nq").forEach(b => b.classList.toggle("on", b.dataset.view === "official"));
      }
    } catch (err) {
      $("boot-tip").innerHTML = '<span style="color:var(--accent)">载入失败：' + esc(err.message) + "</span><br>" +
        '<span style="font-size:12px">若在工作台预览窗格中查看，请改用桌面「中国法律知识库」快捷方式启动独立窗口。</span>';
      return;
    }

    const arts = LAWS.reduce((s, l) => s + (l.articles || 0), 0);
    const chars = LAWS.reduce((s, l) => s + (l.chars || 0), 0);
    BASE_STAT = LAWS.length + " 部法律 · " + arts.toLocaleString() + " 条条文 · 约 " + (chars / 10000).toFixed(1) +
      " 万字 · " + CATS.length + " 个门类 · 离线就绪";
    $("sb-stat").textContent = BASE_STAT;
    $("sb-snapshot").textContent = "离线快照 " + fmtDate(GENERATED) +
      (OFFICIAL ? " · 官方目录 " + OFFICIAL.itemCount.toLocaleString() + " 条 / 快照 " + OFFICIAL.generated : "") +
      " · 来源：国家法律法规数据库 (flk.npc.gov.cn)";

    renderNavCounts(); renderHistory(); renderTree(); renderFilters(); renderResults();
    updateGraphLocateButtons();
    updateNetBadge();
    bindEvents();
    $("boot").hidden = true;
    $("shell").hidden = false;
    setupWCO();                // 检测 WCO 无边框模式、注册离线缓存、安装引导
    setupFrameless();          // 便携版：Win32 去系统标题栏 + 自绘窗口按钮（失败自动降级）
    startAutoSync();           // 启动即检查一次，之后每 20 秒自动消费官方变更
    // 支持 ?view=graph 直达图谱（便于收藏 / 快捷方式启动）
    try {
      if (GRAPH && new URLSearchParams(location.search).get("view") === "graph") setView("graph");
    } catch (e) { /* 忽略 */ }
  }

  boot();
})();
