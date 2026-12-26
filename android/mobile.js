/* 中国法律知识库 · Android 移动版视图控制
 * 由 build-android.py 注入打包副本，在 app.js 之后加载。
 * 桌面版三栏同时可见；移动版把 #nav / #results / #reader 变成互斥的四个视图，
 * 由底部导航切换，并用 history 栈让系统返回键能在视图间回退。 */
(function () {
  "use strict";
  var root = document.documentElement;
  var $ = function (id) { return document.getElementById(id); };
  var histRefresh = null;   // 检索历史折叠状态重算（视图切回目录时调用）

  /* 系统状态栏 / 手势栏高度由 MainActivity 的 WindowInsets 提供；首帧即生效，
   * 页面加载完成后 Java 侧会再注入一次，覆盖旋转 / 系统栏变化。 */
  try {
    var ins = window.CLKB && window.CLKB.insets && window.CLKB.insets();
    if (ins) {
      var p = String(ins).split(",");
      root.style.setProperty("--sa-top", (Number(p[0]) || 0) + "px");
      root.style.setProperty("--sa-bottom", (Number(p[1]) || 0) + "px");
    }
  } catch (e) { /* 保持 0 */ }
  var shell = $("shell");
  var ws = $("workspace");
  if (!shell || !ws) return;

  /* ---------- 底部导航 ---------- */
  var TABS = [
    ["nav", "☰", "目录"],
    ["mine", "★", "我的"]
  ];
  var bar = document.createElement("nav");
  bar.id = "m-tabs";
  bar.setAttribute("aria-label", "主导航");
  TABS.forEach(function (t) {
    var b = document.createElement("button");
    b.className = "mt";
    b.dataset.mv = t[0];
    b.innerHTML = '<span class="mt-i">' + t[1] + '</span><span>' + t[2] + "</span>";
    bar.appendChild(b);
  });
  shell.appendChild(bar);

  /* ---------- 目录视图顶栏：左上应用图标 + 居中加粗标题 ---------- */
  var topbar = $("topbar");
  if (topbar) {
    var brand = document.createElement("div");
    brand.id = "m-brand";
    brand.innerHTML = '<img class="mb-logo" src="icon-192.png" alt="">' +
                      '<span class="mb-title">中国法律知识库</span>';
    topbar.insertBefore(brand, topbar.firstChild);
  }

  /* ---------- 「我的」面板 ---------- */
  var MINE = [
    ["g", "收录与数据", null],
    ["i", "★", "我的收藏", "favorites"],
    ["i", "✎", "我的笔记", "notes"],
    ["i", "◷", "阅读历史", "history"],
    ["g", "设置与工具", null],
    ["i", "⇅", "联网补充", "online"],
    ["i", "◐", "切换主题", "theme"],
    ["i", "A⁺", "正文字号", "font"],
    ["i", "?", "关于与免责声明", "about"]
  ];
  var mine = document.createElement("div");
  mine.id = "m-mine";
  var h = '<div class="mine-head"><h2>中国法律知识库</h2>' +
          '<p>离线收录 353 部法律全文、24,020 条条文<br>数据源：国家法律法规数据库</p></div>';
  var open = false;
  MINE.forEach(function (r) {
    if (r[0] === "g") { if (open) h += "</div>"; h += '<div class="mine-group"><h3>' + r[1] + "</h3>"; open = true; return; }
    h += '<button class="mi" data-act="' + r[3] + '"><span class="mi-i">' + r[1] + "</span>" +
         "<span>" + r[2] + '</span><span class="mi-val"></span><span class="mi-arrow">›</span></button>';
  });
  if (open) h += "</div>";
  h += '<div class="mine-foot">本地离线副本 · 条文以官方公布文本为准<br>本应用不上传任何使用数据</div>';
  mine.innerHTML = h;
  ws.appendChild(mine);

  /* 快捷入口（阅读历史 / 我的收藏 / 我的笔记）会让 app.js 的 setView 把
   * state.view 切离 official，而移动版目录树只显示 .off-local-group 分组；
   * 返回目录时若不复位，就会留下「法律目录 · 按门类」标题 + 空白目录树 +
   * 阅读历史高亮（图一的错乱界面）。回到 nav 时点一次「法规目录」入口复位。 */
  var quickView = "", restoring = false;
  var nqBox = $("nav-quick");
  if (nqBox) nqBox.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".nq") : null;
    if (b) quickView = b.dataset.view || "";
  }, true);

  /* ---------- 视图切换 ---------- */
  var cur = "";
  /* app.js 的 renderReader 写入正文后立刻 scrollIntoView，但移动版此时 #reader
   * 仍是 display:none（视图切换在下面的 MutationObserver 微任务里才发生），
   * 对隐藏子树的滚动调用会被浏览器丢弃 → 条号定位点了不跳转。
   * 视图可见后按 renderReader 留下的 .flash 标记重新定位到目标条文。 */
  function revealAnchor() {
    var el = document.querySelector("#rd-body .flash, #od-body .flash");
    var sc = document.getElementById("rd-scroll") || document.getElementById("od-scroll");
    if (!el || !sc) return;
    var box = el.getBoundingClientRect(), sb = sc.getBoundingClientRect();
    var top = sc.scrollTop + (box.top - sb.top) - (sc.clientHeight - box.height) / 2;
    var prev = sc.style.scrollBehavior;
    sc.style.scrollBehavior = "auto";       // 长文平滑滚动会拖很久，这里瞬时定位
    sc.scrollTop = Math.max(0, top);
    sc.style.scrollBehavior = prev;
  }
  function setMView(v, push) {
    if (v !== "nav" && v !== "results" && v !== "reader" && v !== "mine") return;
    if (v === cur && !push) return;
    var changed = v !== cur;
    cur = v;
    root.setAttribute("data-mview", v);
    if (v === "nav" && histRefresh) histRefresh();
    if (v === "reader") {
      requestAnimationFrame(function () { revealAnchor(); setTimeout(revealAnchor, 80); });
    }
    if (v === "nav" && quickView && quickView !== "official") {
      quickView = "";
      var b0 = document.querySelector('.nq[data-view="official"]');
      if (b0) {
        restoring = true;
        try { b0.click(); } finally { restoring = false; }
      }
    }
    // 检索／阅读都由目录页内操作自动进入，底栏不再单列分类；这两个视图不强高亮任一 tab
    Array.prototype.forEach.call(bar.children, function (b) {
      b.classList.toggle("on", b.dataset.mv === v);
    });
    if (v === "nav" && si) si.value = q ? q.value : "";
    if (push && changed) {
      try { history.pushState({ mv: v }, ""); } catch (e) { /* 忽略 */ }
    }
  }
  try { history.replaceState({ mv: "nav" }, ""); } catch (e) { /* 忽略 */ }
  setMView("nav", false);

  addEventListener("popstate", function (e) {
    setMView((e.state && e.state.mv) || "nav", false);
  });

  bar.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".mt") : null;
    if (b) setMView(b.dataset.mv, true);
  });

  /* 卡片点击时把阅读视图提前切到可见（捕获阶段，早于 app.js 的冒泡处理），
   * 让 renderReader 自己的 scrollIntoView 也能生效；revealAnchor 作二次兜底。 */
  var rl = $("res-list");
  if (rl) rl.addEventListener("click", function (e) {
    var c = e.target.closest ? e.target.closest(".card[data-law]") : null;
    if (c && !c.dataset.off) setMView("reader", true);
  }, true);

  /* 目录页检索历史：app.js 点击 chip 后靠 $("q").focus() 切到结果视图，
   * 但 nav 视图下 .searchbox 是 display:none，对隐藏输入框 focus() 不会触发事件，
   * 于是结果已渲染却仍停在目录页（表现为「点击搜索历史无法跳转」）。
   * 捕获阶段先切到 results，让后续 focus / applyQuery 在可见视图里执行。 */
  var sh = $("search-history");
  if (sh) sh.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".hist-chip") : null;
    if (b) setMView("results", true);
  }, true);

  /* 检索历史超过一行时折叠成一行，点「展开/收起」切换；
   * app.js 的 renderHistory() 会替换 #search-history 的 innerHTML，
   * 用 MutationObserver 在每次重建后重新测量是否需要折叠。 */
  (function () {
    var box = $("search-history"), clr = $("clear-searches");
    if (!box || !clr) return;
    var wrap = document.createElement("span");
    wrap.className = "ns-ops";
    clr.parentNode.insertBefore(wrap, clr);
    wrap.appendChild(clr);
    var tog = document.createElement("button");
    tog.id = "m-hist-toggle";
    tog.type = "button";
    tog.hidden = true;
    wrap.appendChild(tog);
    function refresh() {
      box.classList.remove("m-clamped", "m-expanded");
      var chips = box.querySelectorAll(".hist-chip"), multi = false;
      if (chips.length > 1) {
        var t0 = chips[0].offsetTop;
        for (var i = 1; i < chips.length; i++) {
          if (chips[i].offsetTop > t0 + 2) { multi = true; break; }
        }
      }
      var open = box.dataset.open === "1";
      tog.hidden = !multi;
      tog.textContent = open ? "收起" : "展开";
      if (multi) box.classList.add(open ? "m-expanded" : "m-clamped");
    }
    tog.addEventListener("click", function () {
      box.dataset.open = box.dataset.open === "1" ? "0" : "1";
      refresh();
    });
    histRefresh = refresh;
    if (window.MutationObserver) {
      new MutationObserver(refresh).observe(box, { childList: true });
    }
    refresh();
  })();

  /* ---------- 与桌面版逻辑的衔接 ---------- */
  var q = $("q");
  var si = null;   // 目录页「法规目录 · 按效力层级」下方的检索框
  if (q) {
    q.placeholder = "检索法规 / 条文 / 条号";
    q.addEventListener("focus", function () { setMView("results", true); });
    q.addEventListener("input", function () { if (si) si.value = q.value; setMView("results", true); });
  }

  /* ---------- 把检索入口从底栏移到目录页的这一行搜索栏 ----------
   * 原 #tree-q 只筛选目录树，隐藏它并放一个同位置、同样式的全局检索框：
   * 输入即同步给顶栏 #q（复用 app.js 的防抖检索 / 条号直达 / 检索历史），
   * 同时把结果视图推到前台并把焦点交给顶栏搜索框，保证可连续输入。 */
  var tf = document.querySelector(".tree-filter");
  if (tf) {
    var tq = $("tree-q");
    if (tq) tq.style.display = "none";
    si = document.createElement("input");
    si.id = "m-search";
    si.type = "search";
    si.autocomplete = "off";
    si.placeholder = "检索法规 / 条文 / 条号";
    tf.appendChild(si);
    si.addEventListener("input", function () {
      if (!q) return;
      q.value = si.value;
      q.dispatchEvent(new Event("input", { bubbles: true }));
      setMView("results", true);
      if (document.activeElement !== q) q.focus();
    });
    si.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && q)
        q.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
  }

  // 左栏快捷入口点击后（app.js 的 setView 已执行），把结果视图推到前台
  var nq = $("nav-quick");
  if (nq) nq.addEventListener("click", function (e) {
    if (restoring) return;   // 复位 state.view 的程序化点击不再切到结果页
    var b = e.target.closest ? e.target.closest(".nq") : null;
    if (b) setMView("results", true);
  });

  // 阅读器打开任意文档时自动切到「阅读」
  var rd = $("reader");
  if (rd && window.MutationObserver) {
    new MutationObserver(function () {
      var a = $("reader-doc"), b = $("official-doc");
      if ((a && !a.hidden) || (b && !b.hidden)) setMView("reader", true);
    }).observe(rd, { attributes: true, subtree: true, attributeFilter: ["hidden"] });
  }

  // 阅读器内「← 目录」回到检索列表
  ["rd-back", "od-back"].forEach(function (id) {
    var b = $(id);
    if (b) b.addEventListener("click", function () { setMView("results", false); });
  });

  /* ---------- 「我的」项动作 ---------- */
  function fire(id) { var b = $(id); if (b) b.click(); }
  mine.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".mi") : null;
    if (!b) return;
    var act = b.dataset.act;
    if (act === "online") { fire("btn-online"); return; }
    if (act === "theme") { fire("btn-theme"); return; }
    if (act === "font") { fire("btn-font"); return; }
    if (act === "about") { fire("btn-about"); return; }
    var n = document.querySelector('.nq[data-view="' + act + '"]');
    if (n) { n.click(); setMView("results", true); }
  });

  /* ---------- 去掉桌面版空态文案里的键盘 / 左栏概念 ---------- */
  var p = document.querySelector("#reader-empty p");
  if (p) p.textContent = "在「目录」里选择一部法规开始阅读，或直接在上方搜索框输入「民法典472条」按条号直达。";
})();
