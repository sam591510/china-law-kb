# -*- coding: utf-8 -*-
"""构建中国法律知识库 Android 版（单个自包含 APK，不使用 Gradle / Android Studio）。

工具链（放在 <workspace>/tools/android-sdk/，可用 ANDROID_SDK_TOOLS 覆盖）：
    jdk/jdk-17*/            Temurin JDK 17
    bt/android-15/          Android SDK build-tools 35（aapt2 / d8 / zipalign / apksigner）
    plat/android-35-ext15/  android.jar

流程：准备 assets + res → javac → d8 → aapt2 compile/link → 追加 dex/assets
      → zipalign → keytool/apksigner 签名 → 校验
产出：dist/ChinaLawKB-android-1.2.0.apk
"""
import glob
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AND = os.path.join(ROOT, "android")
# aapt2 / zipalign 是原生工具，在 Windows 上无法处理含中文的路径，中间产物统一放纯 ASCII 目录
BUILD = os.environ.get("CLKB_BUILD_DIR",
                      os.path.join(tempfile.gettempdir(), "clkb-android-build"))
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(DIST, "ChinaLawKB-android-1.2.0.apk")
_CANDIDATES = [os.environ.get("ANDROID_SDK_TOOLS")] + sorted(
    glob.glob(os.path.join(os.path.dirname(os.path.dirname(ROOT)), "*", "tools", "android-sdk")))
SDK = next((p for p in _CANDIDATES if p and os.path.isdir(p)), None)
if not SDK:
    sys.exit("找不到工具目录，请设置 ANDROID_SDK_TOOLS 指向 tools/android-sdk/")


def find(pattern):
    r = sorted(glob.glob(os.path.join(SDK, pattern)))
    if not r:
        sys.exit("缺少工具：" + os.path.join(SDK, pattern))
    return r[-1]


JDK = find("jdk/jdk-17*")
BT = find("bt/android-15")
ANDROID_JAR = os.path.join(find("plat/android-35-ext15"), "android.jar")
JAVA = os.path.join(JDK, "bin", "java.exe")
JAVAC = os.path.join(JDK, "bin", "javac.exe")
KEYTOOL = os.path.join(JDK, "bin", "keytool.exe")
AAPT2 = os.path.join(BT, "aapt2.exe")
ZIPALIGN = os.path.join(BT, "zipalign.exe")
D8_JAR = os.path.join(BT, "lib", "d8.jar")
APKSIGNER = os.path.join(BT, "lib", "apksigner.jar")
ORIGIN = "https://appassets.androidplatform.net"


def run(args, check=True):
    print("  > " + " ".join(str(a) for a in args[:6]) + (" …" if len(args) > 6 else ""))
    p = subprocess.run(args, cwd=BUILD, capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    if check and p.returncode != 0:
        print(p.stdout[-3000:])
        print(p.stderr[-3000:], file=sys.stderr)
        sys.exit("命令失败，退出码 %d：%s" % (p.returncode, args[0]))
    return p


def rewrite(src, dst, rules):
    s = open(src, encoding="utf-8").read()
    for old, new in rules:
        if s.count(old) != 1:
            sys.exit("文案替换命中 %d 次（应为 1）：%s" % (s.count(old), old[:80]))
        s = s.replace(old, new, 1)
    open(dst, "w", encoding="utf-8", newline="").write(s)


# 移动版分类筛选：按内置法律全文重新分组、默认折叠，并让分组能过滤本地全文/条文命中。
# 在 rewrite() 之后作用于打包副本，桌面 / macOS / exe 源码不变。
MOBILE_FILTER_RULES = [
    ('''  function renderOfficialFilters() {
    if (!OFFICIAL) { $("filters").innerHTML = ""; return; }
    const mk = (label, val) => '<button class="chip' + (state.status === val ? " on" : "") +
      '" data-key="status" data-val="' + esc(val) + '">' + esc(label) + "</button>";
    let h = mk("全部效力", "") + mk("现行有效", "现行有效") + mk("尚未生效", "尚未生效") +
      mk("已修改", "已修改") + mk("已废止", "已废止");
    h += "";
    for (const c of OFFICIAL.categories.filter(x => x.parent === null)) {
      h += '<button class="chip' + (state.offCode === c.code ? " on" : "") + '" data-key="offCode" data-val="' +
        c.code + '">' + esc(c.name) + "</button>";
    }
    $("filters").innerHTML = h;
  }''', '''  /* 移动版分类：依据内置法律全文重新编排，按法律体系顺序分组并标注部数 */
  function MOBILE_CAT_GROUPS() {
    const counts = new Map();
    for (const l of LAWS) if (LOCAL_TEXT_IDS.has(l.id)) counts.set(l.category, (counts.get(l.category) || 0) + 1);
    const defs = [
      ["宪法与宪法相关法", ["宪法", "宪法相关法", "宪法修正案/刑法修正案", "法律问题和重大问题的决定"]],
      ["民法商法", ["民法商法"]], ["行政法", ["行政法"]], ["经济法", ["经济法"]],
      ["社会法", ["社会法"]], ["生态环境法", ["生态环境法"]], ["刑法", ["刑法"]],
      ["诉讼与非诉讼程序法", ["诉讼与非诉讼程序法"]], ["法律解释", ["法律解释"]]
    ];
    const used = new Set();
    const out = defs.map(d => {
      d[1].forEach(c => used.add(c));
      return { name: d[0], cats: d[1], n: d[1].reduce((s, c) => s + (counts.get(c) || 0), 0) };
    }).filter(g => g.n > 0);
    const restCats = [...counts.keys()].filter(c => !used.has(c));
    const rest = restCats.reduce((s, c) => s + counts.get(c), 0);
    if (rest) out.push({ name: "其他", cats: restCats, n: rest });
    return out;
  }
  function MOBILE_GROUP_CATS(name) {
    const g = MOBILE_CAT_GROUPS().find(x => x.name === name);
    return g ? g.cats : null;
  }
  function MOBILE_IN_GROUP(l) {
    const cats = state.catGroup ? MOBILE_GROUP_CATS(state.catGroup) : null;
    return !cats || cats.indexOf(l.category) !== -1;
  }
  function renderOfficialFilters() {
    const box = $("filters"); if (!box) return;
    const mk = (label, val) => '<button class="chip' + (state.status === val ? " on" : "") +
      '" data-key="status" data-val="' + esc(val) + '">' + esc(label) + "</button>";
    const groups = MOBILE_CAT_GROUPS();
    let total = 0; groups.forEach(g => { total += g.n; });
    const open = document.documentElement.getAttribute("data-filters-open") === "1";
    let h = '<div class="mf-row">' + mk("全部", "") + mk("现行有效", "现行有效") + mk("尚未生效", "尚未生效") +
      '<button class="chip' + (state.favOnly ? " on" : "") + '" data-key="favOnly" data-val="1">★ 仅收藏</button></div>';
    const label = open ? "收起分类" : (state.catGroup ? state.catGroup + " · 展开分类" : "按内置法律分类筛选 · 展开");
    h += '<button class="mf-toggle" data-mft="1">' + esc(label) +
      '<span class="mf-n">' + total + " 部 · " + groups.length + " 类</span></button>";
    if (open) {
      h += '<div class="mf-cats"><button class="chip' + (!state.catGroup ? " on" : "") +
        '" data-key="catGroup" data-val="">全部分类 <i>' + total + "</i></button>";
      groups.forEach(g => {
        h += '<button class="chip' + (state.catGroup === g.name ? " on" : "") + '" data-key="catGroup" data-val="' +
          esc(g.name) + '">' + esc(g.name) + " <i>" + g.n + "</i></button>";
      });
      h += "</div>";
    }
    box.innerHTML = h;
  }'''),

    ('''  function renderFilters() {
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
  }''', '''  function renderFilters() {
    if (state.view === "graph") { renderGraphFilters(); return; }
    renderOfficialFilters();
  }'''),

    ('''  function baseLaws() {
    let rows = LAWS.filter(l =>
      (!state.cat || l.category === state.cat) &&''', '''  function baseLaws() {
    let rows = LAWS.filter(l =>
      MOBILE_IN_GROUP(l) &&
      (!state.cat || l.category === state.cat) &&'''),

    ('''    for (const a of SEARCH) {
      if (out.length > limit) break;
      if (!LOCAL_TEXT_IDS.has(a.lawId)) continue;
      if (hit(a.no + " " + a.text, ts)) out.push(a);''', '''    for (const a of SEARCH) {
      if (out.length > limit) break;
      if (!LOCAL_TEXT_IDS.has(a.lawId)) continue;
      const gl = BY_ID[a.lawId];
      if (gl && !MOBILE_IN_GROUP(gl)) continue;
      if (hit(a.no + " " + a.text, ts)) out.push(a);'''),

    ('''    const rows = LAWS.filter(l => LOCAL_TEXT_IDS.has(l.id) &&
      (!ts.length || hit(l.title + " " + (l.office || "") + " " + l.category, ts)));''',
     '''    const rows = LAWS.filter(l => LOCAL_TEXT_IDS.has(l.id) && MOBILE_IN_GROUP(l) &&
      (!ts.length || hit(l.title + " " + (l.office || "") + " " + l.category, ts)));'''),

    ('''      const g = e.target.closest("[data-gkey]");
      if (g) { graphApplyAction(g.dataset.gkey, -1); return; }
      const b = e.target.closest(".chip"); if (!b) return;''', '''      const g = e.target.closest("[data-gkey]");
      if (g) { graphApplyAction(g.dataset.gkey, -1); return; }
      const t = e.target.closest("[data-mft]");
      if (t) {
        document.documentElement.setAttribute("data-filters-open",
          document.documentElement.getAttribute("data-filters-open") === "1" ? "0" : "1");
        renderFilters(); return;
      }
      const b = e.target.closest(".chip"); if (!b) return;'''),

    ('''      } else if (k === "favOnly") state.favOnly = !state.favOnly;
      else if (k === "onlyText") return;
      else state[k] = (state[k] === v ? "" : v);''', '''      } else if (k === "favOnly") state.favOnly = !state.favOnly;
      else if (k === "onlyText") return;
      else if (k === "catGroup") { state.cat = ""; state.offCode = LOCAL_GROUP_CODE; state.catGroup = (state.catGroup === v ? "" : v); }
      else state[k] = (state[k] === v ? "" : v);'''),

    ('''    state.view = v; state.cat = ""; state.status = ""; state.favOnly = false;''',
     '''    state.view = v; state.cat = ""; state.catGroup = ""; state.status = ""; state.favOnly = false;'''),

    ('''        (state.cat ? " · 门类：" + state.cat : "") + (state.status ? " · " + state.status : "") +''',
     '''        (state.catGroup ? " · 分类：" + state.catGroup : "") + (state.cat ? " · 门类：" + state.cat : "") + (state.status ? " · " + state.status : "") +'''),
]


def mobile_filter_fix(assets):
    p = os.path.join(assets, "app.js")
    s = open(p, encoding="utf-8").read()
    for old, new in MOBILE_FILTER_RULES:
        if s.count(old) != 1:
            sys.exit("移动版分类替换命中 %d 次（应为 1）：%s" % (s.count(old), old[:90]))
        s = s.replace(old, new, 1)
    open(p, "w", encoding="utf-8", newline="").write(s)


def prepare():
    if os.path.isdir(BUILD):
        shutil.rmtree(BUILD)
    os.makedirs(BUILD)
    assets = os.path.join(BUILD, "assets", "app")
    os.makedirs(assets)
    for f in sorted(os.listdir(os.path.join(ROOT, "app"))):
        p = os.path.join(ROOT, "app", f)
        if f == "graph.js":
            continue   # 安卓版不提供关系图谱，数据文件不进 APK
        if os.path.isfile(p):
            shutil.copy2(p, os.path.join(assets, f))
    shutil.copy2(os.path.join(ROOT, "sync-state.json"),
                 os.path.join(BUILD, "assets", "sync-state.json"))
    # 移动版专属外观与视图控制（桌面源码不受影响）
    for f in ("mobile.css", "mobile.js"):
        shutil.copy2(os.path.join(AND, f), os.path.join(assets, f))

    rules = [
        ('const DEFAULT_API = "http://127.0.0.1:18730";',
         'const DEFAULT_API = "%s";' % ORIGIN),
        ("本地同步服务（仅监听 127.0.0.1:18730）每 3 分钟轮询国家法律法规数据库，应用每 20 秒消费一次变更；检测到新法、修订或效力变更即自动写入本库，无需手动添加。服务未运行时，官方检索直达、粘贴补充与 JSON 导入仍可正常使用。",
         "内置官方变更基线，点「立即检查」可按需拉取国家法律法规数据库的最新公布 / 修订；检测到新法、修订或效力变更即自动写入本库。官方检索直达、粘贴补充与 JSON 导入始终可用。"),
        ('toast("请先运行「启动联网同步.vbs」");',
         'toast("Android 版按需同步，请点「立即检查」");'),
        ('setNetStatus("同步服务已连接 · 自动同步已开启 · 上游轮询 " +\n          Math.round((j.pollMs || 180000) / 60000) + " 分钟", "ok");',
         'setNetStatus("已连接本地服务 · 点「立即检查」同步官方更新", "ok");'),
        ("无法连接本地同步服务。请双击应用目录里的「启动联网同步.vbs」后重试。",
         "无法连接官方数据库，请检查网络后重试。"),
        ('toast("请确认已运行「启动联网同步.vbs」");',
         'toast("请检查网络后点「立即检查」");'),
        ("<li><b>自动同步（默认开启）</b>：本地同步服务每 3 分钟轮询国家法律法规数据库，检测到新公布法律、修订版本或效力状态变更即自动写入本库，应用每 20 秒消费一次变更，无需手动添加。默认仅收录中央级法律 / 行政法规 / 修改决定；在「联网补充」面板可开启「同时收录地方性法规」（会补录此前跳过的变更）、暂停自动同步或点「立即检查」。官方接口只提供元信息，修订后的条文正文仍需粘贴补充。</li>",
         "<li><b>按需同步</b>：Android 版内置官方变更基线，点「联网补充 → 立即检查」才访问国家法律法规数据库，把快照之后的新法补进本库；不做后台常驻轮询以省电。官方接口只提供元信息，修订后的条文正文仍需粘贴补充。</li>"),
        ('"<li><b>无边框窗口</b>：在 Edge 打开 <b>http://127.0.0.1:18730/</b> 并点「安装无边框窗口」，安装后窗口顶部白条消失，最小化 / 最大化 / 关闭按钮位于右上角，网页内容铺满窗口。安装一次即可，之后用新桌面图标启动。</li></ul>" +',
         '"<li><b>Android 版</b>：全屏 WebView 运行，返回键在应用内回退；官方原文链接会交给系统浏览器打开。</li></ul>" +'),
        # ---- 安卓版只保留已并入本地全文的法规 ----
        ('onlyText: false, autoCiteView: false', 'onlyText: true, autoCiteView: false'),
        ('state.hitLimit = 80; state.autoCiteView = !!auto; state.onlyText = false;',
         'state.hitLimit = 80; state.autoCiteView = !!auto; state.onlyText = true;'),
        ('else if (k === "onlyText") state.onlyText = !state.onlyText;',
         'else if (k === "onlyText") return;'),
        ('    h += \'<button class="chip\' + (state.onlyText ? " on" : "") +\n'
         '      \'" data-key="onlyText" data-val="1">★ 仅看已并入全文</button>\';', '    h += "";'),
        ('      (state.onlyText ? " · 仅看已并入全文" : "") +', '      "" +'),
        ('（★ 标记的条目已并入本地全文，点击直接阅读）</div>',
         '（仅显示已并入本地全文的法规，点击直接阅读）</div>'),
        ('"法规目录 · 全部法规"', '"法规目录 · 已并入全文"'),
        # 安卓版只展示已并入本地全文的法规，徽章不再显示合并后官方清单 31,660 条
        ('    if ($("cnt-off")) $("cnt-off").textContent = OFFICIAL\n'
         '      ? (OFFICIAL.itemCount + LOCAL_EXTRA.length).toLocaleString() : String(LOCAL_TEXT_IDS.size || LAWS.length);',
         '    if ($("cnt-off")) $("cnt-off").textContent = String(LOCAL_TEXT_IDS.size || LAWS.length);'),
        ('"③ 双击「启动联网同步.vbs」后点「同步官方更新」，自动拉取官方最新公布 / 修订清单，把快照之后的新法补进本库；" +',
         '"③ 点「同步官方更新」或「立即检查」，按需拉取官方最新公布 / 修订清单，把快照之后的新法补进本库；" +'),
    ]
    rewrite(os.path.join(ROOT, "app", "app.js"), os.path.join(assets, "app.js"), rules)
    mobile_filter_fix(assets)
    rewrite(os.path.join(ROOT, "app", "index.html"), os.path.join(assets, "index.html"),
            [("当前环境未启用 JavaScript。请双击桌面「中国法律知识库」快捷方式，以独立窗口打开本应用。",
              "当前环境未启用 JavaScript，请重新打开「中国法律知识库」应用。"),
             ('<link rel="stylesheet" href="app.css">',
              '<link rel="stylesheet" href="app.css">\n'
              '<link rel="stylesheet" href="mobile.css">\n'
              '<style>#install-tip{display:none !important}</style>'),
             ('<html lang="zh-CN" data-theme="light" data-font="1">',
              '<html lang="zh-CN" data-theme="light" data-font="1" data-app="android" data-mview="nav">'),
             ('<meta name="viewport" content="width=device-width, initial-scale=1">',
              '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'),
             ('<title>中国法律知识库 · 桌面版</title>',
              '<title>中国法律知识库 · 移动版</title>'),
             ('<script src="app.js"></script>',
              '<script src="app.js"></script>\n<script src="mobile.js"></script>'),
             # 安卓版移除关系图谱：入口脚本、目录快捷入口
             ('<script src="graph.js"></script>\n', ''),
             ('        <button data-view="graph"        class="nq"><span>◈</span>关系图谱<i id="cnt-graph">0</i></button>\n', '')])

    # Android 系统字体缺少这些生僻符号，内嵌思源宋体子集也只覆盖 CJK 汉字区，
    # 结果 ⇅ / ⧉ / ⎙ / ↗ 被渲染成空白或豆腐块（阅读器工具条的「联网补充」空按钮、
    # 「⧉ 复制」的乱码即由此而来）。统一改成汉字 / 纯文字，仅作用于打包副本。
    SYMBOL_FIX = [
        ('<span class="sup-inline">⇅</span>', '<span class="sup-inline">补</span>'),
        ('"⇅ " + (a.no || "补充")', '"补 " + (a.no || "补充")'),
        ('点顶栏 <b>⇅</b> 或按', '点「联网补充」或按'),
        ('⇅ 联网补充全文', '联网补充全文'),
        ('⇅ 联网补充', '联网补充'),
        ('⇅ 官方同步记录', '官方同步记录'),
        ('⇅ 补充', '补充'),
        ('⧉ 复制官方链接', '复制官方链接'),
        ('⧉ 复制', '复制'),
        ('↗ 打开官方原文', '打开官方原文'),
        ('↗ 官方原文', '官方原文'),
        ('✎ 整部法律笔记：', '整部法律笔记：'),
        ('✎ 笔记', '笔记'),
        ("'✎ ' + esc(notes[b.no].text)", "'笔记：' + esc(notes[b.no].text)"),
        ('⎙', '打印'),
        (' ⇅', ''), ('⇅', '补'),
        (' ⧉', ''), ('⧉', '复'),
        (' ↗', ''), ('↗', ''),
    ]
    for f in ("app.js", "index.html", "mobile.js", "mobile.css"):
        p = os.path.join(assets, f)
        t = open(p, encoding="utf-8").read()
        for old, new in SYMBOL_FIX:
            t = t.replace(old, new)
        open(p, "w", encoding="utf-8", newline="").write(t)

    # SW 缓存名按资源内容哈希：任何资源（含 mobile.css / mobile.js）变化都会触发
    # SW 更新，activate 清掉旧缓存，避免覆盖安装后仍读到旧界面。仅改打包副本。
    import hashlib
    digest = hashlib.sha256()
    for f in sorted(os.listdir(assets)):
        if f == "sw.js":
            continue
        p = os.path.join(assets, f)
        if os.path.isfile(p):
            digest.update(f.encode("utf-8"))
            digest.update(open(p, "rb").read())
    sw = os.path.join(assets, "sw.js")
    t = open(sw, encoding="utf-8").read()
    # 安卓版不带 graph.js，安装缓存列表同步移除，避免 addAll 因 404 中断
    t = t.replace(', "/graph.js"', "", 1)
    m = re.search(r'const CACHE = "([^"]+)";', t)
    if not m:
        sys.exit("sw.js 未找到 CACHE 常量")
    t = t.replace('const CACHE = "%s";' % m.group(1),
                  'const CACHE = "%s-a%s";' % (m.group(1), digest.hexdigest()[:8]), 1)
    open(sw, "w", encoding="utf-8", newline="").write(t)

    res = os.path.join(BUILD, "res", "mipmap-xxxhdpi")
    os.makedirs(res)
    shutil.copy2(os.path.join(ROOT, "app", "icon-192.png"),
                 os.path.join(res, "ic_launcher.png"))
    shutil.copy2(os.path.join(AND, "AndroidManifest.xml"),
                 os.path.join(BUILD, "AndroidManifest.xml"))
    print("[1/8] assets/app 资源 %d 项 + sync-state.json + 启动图标" %
          len(os.listdir(assets)))


def compile_java():
    classes = os.path.join(BUILD, "classes")
    os.makedirs(classes)
    srcs = glob.glob(os.path.join(AND, "src", "**", "*.java"), recursive=True)
    run([JAVAC, "-encoding", "UTF-8", "-source", "8", "-target", "8",
         "-bootclasspath", ANDROID_JAR, "-d", classes] + srcs)
    dex = os.path.join(BUILD, "dex")
    os.makedirs(dex)
    run([JAVA, "-cp", D8_JAR, "com.android.tools.r8.D8", "--lib", ANDROID_JAR,
         "--min-api", "24", "--output", dex] +
        glob.glob(os.path.join(classes, "**", "*.class"), recursive=True))
    print("[2/8] javac + d8 完成，classes.dex %.1f KiB" %
          (os.path.getsize(os.path.join(dex, "classes.dex")) / 1024))


def aapt():
    run([AAPT2, "compile", "--dir", os.path.join(BUILD, "res"),
         "-o", os.path.join(BUILD, "res.zip")])
    run([AAPT2, "link", "-o", os.path.join(BUILD, "base.apk"),
         "-I", ANDROID_JAR, "--manifest", os.path.join(BUILD, "AndroidManifest.xml"),
         "-R", os.path.join(BUILD, "res.zip"),
         "--min-sdk-version", "24", "--target-sdk-version", "35"])
    print("[3/8] aapt2 打包完成")


def assemble():
    with zipfile.ZipFile(os.path.join(BUILD, "base.apk"), "a") as z:
        z.write(os.path.join(BUILD, "dex", "classes.dex"), "classes.dex",
                compress_type=zipfile.ZIP_DEFLATED)
        assets = os.path.join(BUILD, "assets")
        for base, dirs, files in os.walk(assets):
            for f in sorted(files):
                p = os.path.join(base, f)
                name = "assets/" + os.path.relpath(p, assets).replace("\\", "/")
                # 字体 / 数据等已压缩的大文件用 STORED，便于 zipalign 对齐与按需读取
                stored = name.endswith((".woff2", ".png", ".ico"))
                zi = zipfile.ZipInfo(name)
                zi.compress_type = zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED
                zi.external_attr = 0o644 << 16
                with open(p, "rb") as fh:
                    z.writestr(zi, fh.read())
    run([ZIPALIGN, "-f", "4", os.path.join(BUILD, "base.apk"),
         os.path.join(BUILD, "aligned.apk")])
    print("[4/8] 追加 dex 与 %d 个 assets 条目，zipalign 完成" %
          sum(len(f) for _, _, f in os.walk(os.path.join(BUILD, "assets"))))


def sign():
    # 证书固化在工具目录（临时目录会被系统清理），保证升级安装签名一致
    ks = os.path.join(SDK, "clkb-debug.keystore")
    if not os.path.isfile(ks):
        tmp = os.path.join(BUILD, "debug.keystore")
        run([KEYTOOL, "-genkeypair", "-keystore", tmp, "-storepass", "android",
             "-keypass", "android", "-alias", "clkb", "-keyalg", "RSA",
             "-keysize", "2048", "-validity", "10950",
             "-dname", "CN=ChinaLawKB, OU=Personal, O=Personal, L=Unknown, ST=Unknown, C=CN"])
        shutil.copy2(tmp, ks)
    final = os.path.join(BUILD, "final.apk")
    run([JAVA, "-jar", APKSIGNER, "sign", "--ks", ks,
         "--ks-pass", "pass:android", "--key-pass", "pass:android",
         "--v1-signing-enabled", "true", "--v2-signing-enabled", "true",
         "--min-sdk-version", "24", "--out", final, os.path.join(BUILD, "aligned.apk")])
    v = run([JAVA, "-jar", APKSIGNER, "verify", "--verbose", final], check=False)
    print("[5/8] 签名完成；verify exit=%d\n%s" % (v.returncode, (v.stdout + v.stderr).strip()[:600]))
    if v.returncode != 0:
        sys.exit("签名校验失败")
    os.makedirs(DIST, exist_ok=True)
    shutil.copy2(final, OUT)


def verify():
    z = zipfile.ZipFile(OUT)
    names = z.namelist()
    need = ["AndroidManifest.xml", "classes.dex", "resources.arsc",
            "assets/app/index.html", "assets/app/app.css", "assets/app/app.js",
            "assets/app/data.js", "assets/app/official.js",
            "assets/app/SourceHanSerifSC.woff2", "assets/app/sw.js",
            "assets/app/mobile.css", "assets/app/mobile.js",
            "assets/sync-state.json"]
    missing = [n for n in need if n not in names]
    print("[6/8] APK 条目 %d 个；缺失 %s；CRC %s" % (len(names), missing, z.testzip() or "OK"))
    if missing:
        sys.exit("APK 缺少必要条目")
    css = z.read("assets/app/app.css").decode("utf-8")
    js = z.read("assets/app/app.js").decode("utf-8")
    idx = z.read("assets/app/index.html").decode("utf-8")
    sw = z.read("assets/app/sw.js").decode("utf-8")
    print("[7/8] 内嵌字体 %d bytes；@font-face=%s；DEFAULT_API=%s；移动版注入=%s；SW缓存=%s" %
          (len(z.read("assets/app/SourceHanSerifSC.woff2")),
           "@font-face" in css, ORIGIN in js and "127.0.0.1:18730\";" not in js,
           'data-app="android"' in idx and "mobile.css" in idx and "mobile.js" in idx,
           re.search(r'const CACHE = "([^"]+)";', sw).group(1)))
    b = run([AAPT2, "dump", "badging", os.path.join(BUILD, "final.apk")], check=False)
    print("[8/8] aapt2 badging:\n" + "\n".join(
        l for l in (b.stdout + b.stderr).splitlines()
        if any(k in l for k in ("package:", "sdkVersion", "targetSdkVersion", "application-label", "launchable-activity"))))
    print("\n完成：" + OUT + "  (%.2f MiB)" % (os.path.getsize(OUT) / 1048576))


if __name__ == "__main__":
    print("SDK: " + SDK)
    prepare()
    compile_java()
    aapt()
    assemble()
    sign()
    verify()
