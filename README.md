# 中国法律知识库 · 桌面版

一个**离线优先**的中国法律法规检索工作台：内嵌 353 部法律全文、24,020 条条文（约 300 万字），并入国家法律法规数据库官方目录快照 31,651 条，支持全文检索、按条号直达、法条引用关系图谱，以及新法／修订／效力变更的自动入库。

Windows 下可打包成**单文件 exe**，macOS 下可打包成**单个 `.app`**，Android 下可打包成**单个 APK**，双击／点击即用，不需要安装 Node、不需要预先安装 PWA、不需要联网。前两者共用同一份 `sea-entry.js` 服务端入口，按 `process.platform` 分支；Android 版用 WebView + Java 虚拟同源服务，前端仍是同一套代码。

界面字体为**内嵌的思源宋体**（Source Han Serif / Noto Serif SC 同源字形子集），无需在系统中安装任何字体。

> 数据为静态快照，仅供检索与学习参考。正式引用请以[国家法律法规数据库](https://flk.npc.gov.cn/)公布的现行有效文本为准。

---

## 快速开始

### 方式一：安装版（推荐给使用者）

从本仓库 [Releases](https://github.com/sam591510/china-law-kb/releases) 的 **v1.1.0** 下载 `ChinaLawKB-Setup-1.1.0.exe`（约 32.3 MiB，LZMA 压缩，含思源宋体与章节目录弹窗），双击安装。

- 安装到 `%LOCALAPPDATA%\Programs\中国法律知识库\`，**安装后目录只有两个文件**：主程序 `中国法律知识库.exe` 与 `卸载中国法律知识库.exe`；全部静态资源已内嵌在主程序 SEA blob 中，不附带 `app/`、VBS、JSON 等任何附加文件。
- 用户级安装（`RequestExecutionLevel user`），不请求管理员权限；开始菜单快捷方式始终创建，**桌面快捷方式由安装完成页的「在桌面创建快捷方式」复选框决定**（默认勾选，取消则不创建）；并在 `HKCU\...\Uninstall\ChinaLawKB` 写入卸载项，可从「设置 → 应用」卸载。
- 完成页现有两个复选框：默认不勾选的「立即运行 中国法律知识库」与默认勾选的「在桌面创建快捷方式」。静默安装 `/S` 不显示完成页，按默认勾选处理，仍会创建桌面快捷方式。
- 卸载时可选是否一并删除 `%LOCALAPPDATA%\ChinaLawKB\` 运行数据（同步状态与浏览器配置中的收藏、笔记），默认保留。
- 安装包由 `build-installer.nsi` 用 NSIS 3.x 编译，安装器与卸载器均内嵌 7 帧天平图标；经校验，安装后主程序与源 exe 的 SHA256 完全一致。升级安装会先结束正在运行的后台服务进程再覆盖主程序，避免旧服务继续占用 `18730` 导致界面不更新。

> 仓库本身**不包含 exe / 安装包**（见 `.gitignore`），可执行文件只通过 Release 附件分发。
>
> **发布状态（2026-12-23）**：主程序与安装包已重建为含思源宋体、章节目录弹窗及起止条号的版本（95.2 MiB / 32.3 MiB，安装包 SHA256 `19e8a569…`），并已同步到本仓库 v1.1.0 Release 附件；本轮文档改动见「近期更新（2026-12-23）」。

### 方式一（备选）：便携单文件 exe

也可直接下载 `ChinaLawKB.exe`（Release 附件名，约 87 MiB），放到任意目录双击运行，不写注册表、无卸载器。

- 内嵌 Node 运行时、`app/` 全部静态资源、本机 HTTP 服务与自动同步轮询，无需任何外部依赖。
- 首次启动自动探测／复用 `127.0.0.1:18730`，拉起 Edge 独立应用窗口；找不到 Edge 时退回系统默认浏览器（普通标签页）。
- **启动模式自动选择**：先在系统 Edge `User Data` 与 `%LOCALAPPDATA%\ChinaLawKB\EdgeProfile` 中查找已安装 PWA 资源，命中则以 `--app-id=` 启动（使用 manifest 声明的全尺寸图标）；否则以 `--app=` + 便携专属 profile 启动，走**原生无边框**，由网页自绘最小化／最大化／关闭按钮。若系统策略不允许去边框，会自动降级为普通系统标题栏（不会出现关不掉窗口的情况）。
- **有边框版**：把 exe 另存为**文件名含「有边框」或 `Framed`**，在便携 `--app=` 路径下使用标准系统标题栏与边框，不去 `WS_CAPTION`、不显示自绘窗口按钮；内嵌资源、18730 服务、自动同步等其余行为完全一致。适合组策略限制 PowerShell／Win32 调用、或偏好原生窗口的环境。若本机已安装 PWA，仍会优先走 `--app-id=` 的 WCO 窗口（见下方「窗口模式」）。
- 关闭窗口后服务仍在后台每 3 分钟轮询官方更新，下次打开即可看到自动入库的记录；便携版状态与 profile 一律写入 `%LOCALAPPDATA%\ChinaLawKB\`，不写 exe 所在目录。

### 方式二：macOS 版（v1.1.0 新增，Apple Silicon 与 Intel 通用）

从 [Releases](https://github.com/sam591510/china-law-kb/releases) 下载 macOS 包，解压得到 `ChinaLawKB.app`，拖入「应用程序」后双击启动。显示名为「中国法律知识库」。三个附件按芯片任选其一：

| 附件 | 适用 | 体积 |
| --- | --- | --- |
| `ChinaLawKB-macOS-universal-1.1.0.zip` | 全部 Mac（含双运行时，无需分辨芯片） | 71.5 MiB |
| `ChinaLawKB-macOS-arm64-1.1.0.zip` | Apple Silicon（M 系列） | 36.6 MiB |
| `ChinaLawKB-macOS-x64-1.1.0.zip` | Intel Mac | 38.2 MiB |

> 上表为线上 v1.1.0 附件体积；本地重建的含思源宋体版本为 79.3 / 44.4 / 45.9 MiB，未发布。

- **自包含**：`.app` 内含 `launcher`、官方 macOS Node 22 运行时（`node-arm64` / `node-x64`，由 `uname -m` 选择）、`assets.bin`（`app/` 全部 21 个资源打包成的单文件，含内嵌字体）、`sea-entry.js`、`app.icns` 与 `Info.plist`。不附带源码、VBS、JSON 等附加文件，也不需要预装 Node。
- **浏览器**：优先以 `--app=` 拉起 Google Chrome / Microsoft Edge / Chromium 独立窗口，找不到时退回系统默认浏览器（普通标签页）；profile 写在 `~/Library/Application Support/ChinaLawKB/ChromeProfile/`。
- **窗口**：一律使用标准系统标题栏，不加载 `winctl.ps1`、不调用 PowerShell / Win32；`/api/window` 在 macOS 返回 `unsupported on macOS`，前端不会尝试自绘窗口按钮。
- 与 Windows 版一致：探测／复用 `127.0.0.1:18730`、3 分钟轮询官方更新、关闭窗口后服务常驻。
- 同步状态与浏览器 profile 统一放在 `~/Library/Application Support/ChinaLawKB/`，不写 `.app` 内部（应用包可能为只读或签名状态）。

> **首次打开的 Gatekeeper 提示**：应用未做 Apple Developer ID 签名与公证，从网络下载的 `.app` 可能被拦截。在终端执行一次即可（对应用包整体去隔离属性）：
> ```bash
> xattr -dr com.apple.quarantine "/Applications/ChinaLawKB.app"
> ```
> 之后可正常双击；也可右键 → 打开。单架构包由 `node build-mac.js --arch=arm64` / `--arch=x64` 生成，`launcher` 在找不到首选运行时时会回退扫描包内 `node-*`，因此同一份启动器适用于三种包。

**为什么不做 SEA 注入**：macOS 要求被注入的 Mach-O 必须重新 `codesign`，否则系统直接终止进程；因此 macOS 版改用官方已签名的 Node 二进制，把资源改为 `assets.bin` 单文件包，由 `CHINALAWKB_ASSETS` 环境变量指向，`sea-entry.js` 在非 SEA 且存在资源包时从中读取。功能等价，且不需要 Apple 签名环境。

### 方式二（移动）：Android 版（v1.2.0）

从 [Releases](https://github.com/sam591510/china-law-kb/releases) 的 **v1.2.0** 下载 `ChinaLawKB-android-1.2.0.apk`（11.1 MiB），传到 Android 7.0（API 24）及以上设备，在系统提示时允许「安装未知来源应用」后点击安装即可。应用名为「中国法律知识库」。

- **单个自包含 APK**：`app/` 资源（不含 `graph.js`）、移动版专属 `mobile.css` / `mobile.js`、`sync-state.json` 基线、思源宋体 WOFF2 与 OFL 许可证都在 `assets/` 里，签名用 v2 + v3；不需要 Node、不需要本地端口、不需要联网、不写外部存储。
- **虚拟同源服务**：WebView 加载 `https://appassets.androidplatform.net/index.html`；`MainActivity` 的 `shouldInterceptRequest` 从 assets 返回静态资源，`Api.java` 应答 `/health` 与 `/api/*`。前端只在打包时把 `DEFAULT_API` 改成该 origin，并替换几处桌面版文案，检索逻辑与桌面版完全相同。
- **完整离线功能**：353 部法律全文、24,020 条条文、条号定位、收藏／笔记／导出、主题与字号切换、内嵌思源宋体全部可用。移动版**只展示已并入本地全文的法规**（官方目录树只保留「★ 本地全文」分组），不提供关系图谱。返回键在应用内回退，官方原文链接交给系统浏览器打开。
- **系统栏适配**：`MainActivity` 用 `WindowInsets` 读出状态栏／手势栏高度，经 `CLKB.insets()` 与 `evaluateJavascript` 注入 CSS 变量 `--sa-top` / `--sa-bottom`，顶栏与底栏各留出等高占位，控件不与系统栏重叠。底栏为「目录 / 我的」两项，点开法规自动进入阅读器。
- **移动版版式与交互**：目录页顶栏为左侧应用图标 + 居中加粗「中国法律知识库」，检索入口在「法规目录」标题下方的搜索栏（输入即进入结果页）；「法规目录」徽章显示已并入本地全文的 **353 部**，不再显示合并后官方清单 31,660 条。分类按内置法律重新归为 9 类并可折叠以扩大结果区，检索历史超过一行时同样折叠、可点击展开；设计单位 `--u` 按视口等比缩放、宽屏内容列居中，手机／平板／折叠屏的视觉密度一致。
- **联网补充**：内置 66 条官方变更基线，点「立即检查」才访问国家法律法规数据库；`/api/latest` 与 `/api/search` 由 Java 侧代理上游。**不做 3 分钟后台常驻轮询**，以适配 Android 后台限制并省电。
- Service Worker 由 `ServiceWorkerController` 挂同一条拦截链，离线缓存行为与桌面版一致；桌面版专属的「安装无边框窗口」提示条在打包时强制隐藏。
- 构建：`python android/build-android.py`，需 JDK 17 + Android SDK build-tools 35 + `android.jar`（默认在 `<workspace>/tools/android-sdk/`，可用 `ANDROID_SDK_TOOLS` 指定）。中间产物放在纯 ASCII 临时目录，因为 `aapt2` / `zipalign` 在 Windows 上无法处理中文路径。

### 方式三：源码运行

需要 Node.js 20+（本项目在 Node 22 下构建与验证，用到 SEA 与 `DecompressionStream`）。

```bash
git clone https://github.com/sam591510/china-law-kb.git
cd china-law-kb
node sea-entry.js
```

浏览器会自动打开 <http://127.0.0.1:18730/>。零第三方依赖，无需 `npm install`。

高级参数：

| 参数 | 作用 |
| --- | --- |
| `--port=N` | 强制自起服务在端口 N（不复用已有服务），便于并行测试；若 N 被占用，会在 `N`～`N+19` 内顺延 |
| `--no-browser` | 只起服务、不打开浏览器 |
| `--no-frameless` / `--framed` | 禁用原生无边框，使用标准系统标题栏；exe 文件名含「有边框 / Framed」时自动等效于此参数；macOS 下恒等效于此参数 |

端口非默认时，服务端会在返回 `.html/.js/.css` 前把资源内的 `127.0.0.1:18730` 改写为实际端口，保证联网状态与 `/api/*` 仍可用。macOS `.app` 的启动器会设置 `CHINALAWKB_ASSETS` 指向包内 `assets.bin`；不设该变量时 `sea-entry.js` 回退到从磁盘 `app/` 目录读取，便于调试。

### 方式四：本地服务 + PWA（开发／调试）

```bash
node sync-service.js
```

提供 `127.0.0.1:18730` 上的站点、`file://` 兼容所需的 CORS 代理、3 分钟上游轮询与 `sync-state.json` 基线。已安装 PWA 的机器上可双击 `安装无边框窗口.vbs`，改用 Window Controls Overlay 无边框模式。

直接用浏览器打开 `app/index.html` 也能离线阅读，但 `file://` 下联网补充、Service Worker 与官方检索不可用。

---

## 主要功能

### 近期更新（2026-12-23，章节目录显示起止条号）

| 更新项 | 说明 |
| --- | --- |
| 起止条号 | 章节目录弹窗每一项右侧在「N 条」下方补一行该章节所含条文的起止条号，例如「204 条 · 第一条至第二百零四条」「12 条 · 第一条至第十二条」，与截图中的章节一一对应 |
| 实现 | 新增 `tocRange()`，取 `chapterArticles()` 返回的首末 `A` 块 `no` 字段，中文条号以「至」连接；单条章节只显示该条号，无条文章节不显示范围。数据原文为中文数字条号，不引入字体子集外的符号 |
| 版式 | `.toc-t` 承载章节标题并允许换行，`.toc-n` 改为右对齐两行（条数 / `.toc-range` 起止条号），弹窗提示语补充「右侧为条数与起止条号」 |
| 缓存与产物 | `app/sw.js` 壳缓存升至 `v19`；重建主程序（95.2 MiB，SHA256 `31c34784…`）与安装包（32.3 MiB，SHA256 `19e8a569…`），体积与上一版基本持平 |
| 升级安装修复 | `build-installer.nsi` 安装段：写入前 `taskkill /IM 中国法律知识库.exe /F /T` 结束旧版后台服务，等 800 ms 释放句柄后再 `File`；最多重试 3 次，仍失败则弹窗说明「文件仍被占用」并 `Abort`，不再出现「安装成功但文件没换」。卸载段同样先结束服务再删除，避免残留 exe |
| 升级实测 | 旧构建（v16）常驻 18730 并锁住安装目录 exe → 直接覆盖报「被另一进程使用」；运行新安装包 `/S` 后旧进程退出、`$INSTDIR` 主程序变为 SHA256 `31c34784…`、重启服务读取壳缓存 `v19`，「目录」弹窗按章显示条数与起止条号（民法典第一编 204 条 / 第一条至第二百零四条） |

> 本轮为 **Windows 版**改动，并已发布到 GitHub（README 提交 + v1.1.0 安装包附件替换为 `19e8a569…`）；Android 源码与 APK、macOS 版均未改动。无头浏览器实测《中华人民共和国民法典》「目录 · 128 节」弹窗，前 8 项条数与起止条号均与章节内容一致。

### 近期更新（2026-12-22，Windows 版章节目录弹窗）

| 更新项 | 说明 |
| --- | --- |
| 「目录」按钮 | 阅读器工具条去掉左箭头，文案「目录」居中；官方目录详情页的同款按钮一并统一 |
| 正文目录块移除 | 删除阅读器正文顶部的 `▾ 目录 · N 节` 折叠块（`rd-toc`）及其渲染／事件代码与样式，正文从标题、元信息直接进入条文 |
| 章节目录弹窗 | 点击「目录」弹出一级纵列章节列表，右侧标注每章条数；不分章的法律直接列出全部条文 |
| 章 → 条二级弹窗 | 点击章节（如「第一章 总则」）弹出该章法条的纵列清单（第一条、第二条、第三条…），提供「返回目录」；点任一法条即关闭弹窗、滚动到该条并高亮 |
| 定位实现 | `chapterArticles()` 按 `parseDoc()` 的块顺序收集章下 `A` 块，遇同级／上级 `H` 停止；`tocJump()` 换算相对 `rd-scroll` 的 `scrollTop` 瞬时定位，避免长文档平滑滚动被丢弃 |
| 缓存与产物 | `app/sw.js` 壳缓存升至 `v18`；`node build-exe.js` 与 NSIS 重建主程序（95.2 MiB，SHA256 `7e531002…`）与安装包（32.3 MiB，SHA256 `cdc654d7…`），体积与上一版基本持平 |

> 本轮为 **Windows 版**改动，**未发布到 GitHub**；Android 源码与 APK、macOS 版均未改动。`openToc()` 在 `data-app="android"` 下直接返回，不与移动版「目录」按钮的回退逻辑叠加。

### 近期更新（2026-12-21，移动版迭代）

| 更新项 | 说明 |
| --- | --- |
| 法规目录数量口径 | Android 版「法规目录」徽章由合并后 31,660 条改为 **353 部**（已并入本地全文），与 9 类内置法律分类一致；桌面版仍显示 31,660 条 |
| 内置法律分类筛选 | 按 353 部本地全文重新归为 9 类（宪法与宪法相关法 77、民法商法 25、行政法 75、经济法 73、社会法 32、生态环境法 27、刑法 9、诉讼与非诉讼程序法 10、法律解释 25），默认折叠，选中后本地全文与条文命中同步按类过滤 |
| 折叠与视图修复 | 分类块、检索历史均可折叠／展开；修复「阅读历史」返回目录的状态错乱、检索历史与条号定位点击不跳转（隐藏子树导致 `focus()` / `scrollIntoView()` 被丢弃） |
| 屏幕自适应 | `mobile.css` 引入设计单位 `--u = clamp(1px, 100vw/420, 1.32px)` 与居中内容列 `--col`，平板与折叠屏不再拉伸错位 |
| 界面精简 | 底栏精简为「目录 / 我的」，移除关系图谱与「联网补充」快捷入口，目录页顶栏改品牌栏；生僻符号统一净化为汉字，避免 Android 字体回退成豆腐块 |

### 近期更新（2026-12-20，v1.2.0）

| 更新项 | 说明 |
| --- | --- |
| Android 版 | 新增 `android/`：单 Activity WebView 壳 + Java 虚拟同源服务，产出 `dist/ChinaLawKB-android-1.2.0.apk`（11.1 MiB，v2 + v3 签名，minSdk 24 / targetSdk 35） |
| 无 Gradle 构建链 | `android/build-android.py` 用 JDK 17 + aapt2 + d8 + zipalign + apksigner 手工编译打包；中间目录强制 ASCII 路径 |
| 前端零分叉 | 打包时改写 `app.js` 的 `DEFAULT_API`、桌面版文案与移动版专属分类／数量规则，向 `index.html` 注入 `mobile.css` / `mobile.js`；仓库源码不分叉 |
| 接口复刻 | `Api.java` 应答 `/health`、`/api/changes`、`/api/sync-status`、`/api/force-check`、`/api/latest`、`/api/search`、`/api/window`，并代理 `flk.npc.gov.cn` 上游 |
| 构建工具链 | 本机无 Java / Android SDK，下载 Temurin JDK 17、build-tools 35、`platform-35` 到 `tools/android-sdk/`（约 316 MB，不入仓库） |

### 近期更新（2026-12-18，本地构建，未发布）

| 更新项 | 说明 |
| --- | --- |
| 字体改为思源宋体 | 内嵌 `app/SourceHanSerifSC.woff2`（Source Han Serif SC / Noto Serif SC 同源字形子集，`wght` 200-900 可变字体，CJK 基本区 20992 字全覆盖）；正文与关系图谱 canvas 统一改用自定义族名 `CLKB Serif`，缺字时回退系统宋体类字体，不依赖目标机器是否安装思源宋体 |
| 字体子集构建 | 新增 `make-font.py`，用 fontTools + brotli 从 24 MiB 系统可变字体裁出 7.78 MiB WOFF2；保留全部 OpenType 表、可变轴与版权／许可 name 记录 |
| 四处清单同步 | `app/app.css` 的 `@font-face`、`app/index.html` 的字体 `preload`、`app/sw.js` 的 `SHELL` 与 `CACHE`（当时为 `v17`）、`sea-entry.js` 的 `ASSETS` 映射与 `.woff2` MIME；`app/` 资源由 19 个增至 21 个 |
| 字体许可 | 新增 `app/OFL-SourceHanSerif.txt`（SIL OFL 1.1），随字体一同内嵌分发 |
| 产物体积 | 主 exe 95.2 MiB、安装包 32.3 MiB（压缩率 33.9%）、macOS 三包 79.3 / 44.4 / 45.9 MiB；均为本地重建，线上 Release 未同步 |

### 近期更新（2026-12-15，v1.1.0）

| 更新项 | 说明 |
| --- | --- |
| macOS 版 | 新增 `build-mac.js` 与 `make-icns.py`，产出 `ChinaLawKB.app`（universal，内含 arm64 / x64 双运行时），以 zip 分发 |
| 入口跨平台 | `sea-entry.js` 按 `process.platform` 分支：数据目录、浏览器查找、启动参数、窗口控制、日志路径 |
| 单文件资源包 | 新增 `assets.bin` 格式与解析逻辑，替代 macOS 上的 `node:sea assets`；`app/` 全部 19 个资源打包成一个文件 |
| 图标 | `make-icns.py` 由现有 9 档 PNG 生成 10 条目 `app.icns`，无需 macOS / `iconutil` |
| 诊断字段 | `/health` 新增 `platform`、`assetPack`；`/api/window` 在 macOS 明确返回 `unsupported on macOS` |
| Windows 安装完成页 | `build-installer.nsi` 升到 1.1.0，新增「在桌面创建快捷方式」复选框（默认勾选，可取消）；桌面快捷方式不再无条件创建 |

### 近期更新（2026-12-14）

| 更新项 | 说明 |
| --- | --- |
| 有边框版 exe | 文件名含「有边框 / Framed」即自动启用标准系统边框，或显式传 `--framed`；`/health` 增加 `framed` 字段 |
| 图谱定位与聚焦 | 阅读器／官方条目新增「◈ 定位图谱」；聚合节点详情新增「只看这一组」 |
| 启动模式与图标清晰度 | 优先以 `--app-id=` 使用 PWA manifest 的全尺寸图标；补齐 16～512 共 9 档 PNG 图标，`icon.ico` 改为按尺寸矢量重绘 |
| 构建稳定性 | `build-exe.js` 优先复用本机 npx 缓存中的 postject，规避 npm registry 502；可用 `NPM_REGISTRY` 切镜像 |
| 缓存版本 | Service Worker 壳缓存升至 `v16`，覆盖全部新增图标 |
| NSIS 安装版 | 新增 `build-installer.nsi`，产出单个 setup 安装包；安装后目录只有主程序与卸载器，压缩率 27.9% |

- **统一法规目录**：按效力层级／门类的多级分类树（34 个分类节点）。本地全文已并入官方目录，带 ★ 的条目点开即可阅读全文，正文顶部附官方权威元信息；尚未收录全文的条目明确标注「本库暂无该法规全文」，只展示元信息与同步记录，不显示空壳正文。
- **检索**：法规标题＋条文全文检索，多关键词为「同时包含」；结果分「标题匹配」「条文命中」两组，点击条文直接跳转到阅读器并高亮，保留前后条文。
- **条号定位**：直接输入 `民法典472条`、`刑法第13条`、`劳动合同法 第 10 条` 等即可定位；未命中时列出条号最接近的若干条。
- **阅读器**：工具条「目录」打开的章节目录弹窗（章 → 条两级纵列，每项右侧标注条数与起止条号，点击法条直达并高亮）、条文收藏、整部法律笔记、阅读历史、检索历史、复制为 Markdown、导出 `.md`、打印／另存 PDF、浅色／深色／跟随系统主题、正文字号切换、三栏宽度可拖拽调整。
- **关系图谱**（Canvas 2D）：法律级全局图与条文级下钻图；边来自跨法引用 `《X法》第N条`、本法内引用、门类归属与制定机关；节点缓慢流动、可拖拽、滚轮缩放、拖动平移、单击选中、双击打开、条号检索直达并高亮；提供「适应窗口」复位、门类／机关／孤立点开关；遵循 `prefers-reduced-motion`。阅读器与官方条目工具栏新增「◈ 定位图谱」，先回到全局法律级，再以「目标法规 + 一度关联」为范围缓动居中并放大，其余节点压暗；点空白处或 `Esc` 返回全局视图。门类／机关等聚合节点的详情卡新增「只看这一组」，仅绘制该节点及其直接下属与组内连线，同样支持 `Esc` / 点空白退出。
- **联网补充与自动同步**：服务端 3 分钟轮询国家法律法规数据库，前端 20 秒拉取 `/api/changes`，检测新公布法律、修订版本、效力状态变更后**自动入库，无需手动添加**；也可点顶栏 ⇅ 手动检索官方最新条目。所有上游请求经本机 `127.0.0.1` 代理转发，解决 `file://` 的 CORS 限制。
- **窗口模式**：三种路径按环境自动选择 —— ① 已安装 PWA：以 `--app-id=` 启动，走 Window Controls Overlay，并使用 manifest 声明的全尺寸图标；② 便携版无 PWA：以 `--app=` 启动，PowerShell `-EncodedCommand` 反射调用 Win32 去掉 `WS_CAPTION`，成功后才显示自绘窗口按钮，任一步失败自动降级；③ 有边框版（`--framed` 或文件名标记）：保留标准系统标题栏。之所以优先 ①，是因为 `--app=` 模式下 Chromium 只用站点 favicon 作窗口／任务栏图标，而 favicon 缓存最大 32px，48/64px 位置会把 16px 帧拉伸，图标必然发糊。边界：`--framed` 与文件名标记只作用于 ② 的便携分支，命中 ① 时不改变 PWA 的 WCO 外观，但同样不会触发 Win32 去边框。

### 快捷键

| 按键 | 功能 |
| --- | --- |
| `Ctrl K` / `Ctrl F` / `F3` | 聚焦检索框 |
| `Ctrl D` | 收藏／取消收藏当前法律 |
| `Ctrl S` | 导出当前法律为 `.md` |
| `Ctrl P` | 打印／另存为 PDF |
| `Alt N` | 打开联网补充 |
| `Alt ←` | 返回法规目录 |
| `Esc` | 清空检索／关闭弹窗；图谱中退出「定位图谱」或「只看这一组」聚焦 |

---

## 数据规模

| 数据集 | 内容 | 快照日期 |
| --- | --- | --- |
| 本地全文 `app/data.js` | 353 部、24,020 条、约 304 万字 | 2026-10-22 |
| 官方目录 `app/official.js` | 31,651 条、34 个分类节点，含标题／公布／施行／效力状态／制定机关／法规性质 | 2026-11-29 |
| 关系图谱 `app/graph.js` | 404 节点、1,171 条结构边；跨法引用 465 条、本法内引用 1,304 条 | 随本地全文构建 |
| 合并后法规目录（桌面版） | 31,660 条（官方快照 31,651 + 本地额外 9），其中 353 部可直接阅读全文 | — |
| Android 版法规目录 | 353 部已并入本地全文，按 9 类分组筛选；「法规目录」徽章显示 353 部 | — |

三个数据文件都采用同一格式：`gzip + base64` 后赋值为一个 `window.*_PAYLOAD` 字符串，浏览器端用 `DecompressionStream` 解压。全文正文以 `\u0002` 分块、`\u0001` 分字段，块类型 `H`（标题）／`A`（条文）／`P`（段落），因此 2.9 MB 的 `data.js` 就能装下全部语料，且不需要任何后端数据库。

---

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `app/index.html` | 应用外壳：顶栏、导航树、结果列表、阅读器、状态栏 |
| `app/app.css` / `app/app.js` | 样式与全部前端逻辑（检索、定位、阅读器、图谱、自动同步、无边框）；CSS 顶部的 `@font-face` 引入内嵌思源宋体 |
| `app/data.js` | 离线全文语料（gzip + base64） |
| `app/official.js` | 官方目录快照（gzip + base64） |
| `app/graph.js` | 关系图谱节点／边与预算坐标（gzip + base64） |
| `app/icon-*.png` | 16/32/48/64/96/128/192/256/512 共 9 档图标，供 favicon、PWA manifest 与 exe 内嵌资源使用 |
| `app/SourceHanSerifSC.woff2` | 内嵌思源宋体子集（7.78 MiB，可变字重 200-900，CJK 基本区 20992 字） |
| `app/OFL-SourceHanSerif.txt` | 字体的 SIL OFL 1.1 许可证全文，随字体一同内嵌分发 |
| `app/sw.js` | Service Worker 离线缓存（`china-law-kb-shell-v19`，缓存全部图标与内嵌字体）；**改动 `app/` 下资源后请递增 `CACHE` 版本号** |
| `app/manifest.webmanifest` | PWA 清单，`display_override: window-controls-overlay`；声明 9 档 `any` 图标 + 1 档 `maskable` |
| `app/winctl.ps1` | 便携版原生无边框所用的 Win32 反射调用脚本（经 `-EncodedCommand` 传入，不落盘） |
| `sea-entry.js` | exe / `.app` 共用入口：内嵌静态服务、上游代理、自动同步、三种窗口启动模式与原生窗口控制；支持 `CHINALAWKB_ASSETS` 单文件资源包 |
| `sync-service.js` | 独立本地服务（开发／PWA 模式），含 3 分钟轮询 |
| `build-official.js` | 抓取官方清单与分类树 → `app/official.js` + `official-catalog.json` |
| `build-graph.js` | 从全文抽取引用关系 → `app/graph.js` + `graph-report.json` |
| `build-exe.js` | 生成 SEA blob、注入 `node.exe`、改 PE 子系统、写图标 → `中国法律知识库.exe` |
| `build-installer.nsi` | NSIS 安装脚本：把单个主 exe 打成 setup 安装包，生成卸载器与快捷方式；完成页含「立即运行」与「在桌面创建快捷方式」两个复选框 |
| `build-mac.js` | 生成 `dist/ChinaLawKB-macOS-<arch>-1.1.0.zip`：组装 `.app`、打包 `assets.bin`、按架构放入官方 Node、生成 plist/launcher 并压缩 |
| `make-icns.py` | 从 `app/icon-*.png` 生成 macOS `app.icns`（10 个 PNG 条目，纯 Python，无需 `iconutil`） |
| `make-font.py` | 用 fontTools + brotli 从思源宋体可变字体裁出 `app/SourceHanSerifSC.woff2`，并补齐 OFL 许可证 |
| `android/AndroidManifest.xml` | Android 清单：单 Activity、中文应用名、INTERNET 权限、minSdk 24 / targetSdk 35 |
| `android/src/.../MainActivity.java` | WebView 壳：`shouldInterceptRequest` 虚拟 https 同源服务、Service Worker 拦截、外链跳转、返回键回退 |
| `android/src/.../Api.java` | Java 侧虚拟接口：同步基线、`/api/*` 应答与国家法律法规数据库上游代理（用 framework `org.json`） |
| `android/build-android.py` | 无 Gradle 构建编排：改写前端资源 → javac → d8 → aapt2 → zipalign → apksigner → 校验 |
| `set-exe-icon.py` | 用 Python `ctypes` 调 `UpdateResourceW` 写入天平图标 |
| `make-icons.py` | 按尺寸矢量重绘 → `app/icon.ico` 的 16/24/32/48/64/128/256 共 7 帧 PNG；`python make-icons.py app --png` 可另导出各帧便于目检 |
| `*.vbs` | 启动、安装桌面快捷方式、安装无边框窗口、开关机自启等本机脚本 |
| `.gitignore` | 排除 exe、日志、同步状态、`.lnk`、含本机绝对路径的启动器等 |

---

## 重新构建

```bash
node build-official.js   # 需 curl 与网络，刷新官方目录快照
node build-graph.js      # 离线运行，依赖 app/data.js 与 official-catalog.json
python make-font.py      # 重新生成内嵌思源宋体 WOFF2，需 fonttools + brotli（仅字体改动时）
node build-exe.js        # 生成单文件 exe，需 Node 20+、postject（优先本机 npx 缓存）、可选 Python
makensis.exe build-installer.nsi   # 生成 NSIS 安装包，需 NSIS 3.x（脚本需 UTF-8 BOM）
node build-mac.js        # 生成 macOS 通用 .app + zip，需 curl 与 Python 3
node build-mac.js --arch=arm64     # 只打 Apple Silicon 包（约 36 MiB）
node build-mac.js --arch=x64       # 只打 Intel 包
python android/build-android.py   # 生成 dist/ChinaLawKB-android-1.2.0.apk，需 JDK 17 + Android build-tools 35
```

- `build-graph.js` 会把未解析书名号与低置信度匹配写入 `graph-report.json`，供人工复核，不会把猜测关系混进图谱。
- `build-exe.js` 会把 `app/` 下**所有文件**作为 SEA assets 内嵌；新增资源后需重新构建 exe。
- `build-exe.js` 的图标步骤失败不阻断构建（保留默认图标），可单独执行 `python set-exe-icon.py <exe> app/icon.ico` 重试。
- **图标清晰度**：旧版 `icon.ico` 的小尺寸帧由 512px 母版直接缩小，约 8px 宽的白色线条缩到 48px 只剩 0.75px，被平均成灰粉色渐变，而桌面／任务栏恰好用 16/32/48 帧，因此观感发糊。`make-icons.py` 改为按尺寸重绘同一图形：线宽 `max(1.25, 0.016×尺寸)` 像素、4x 超采样抗锯齿、窄化过渡带，并对 ≤24px 帧省略内边框与盘中央吊线。改动配色或几何后运行 `python make-icons.py` 重新生成，再对已有 exe 执行 `set-exe-icon.py` 即可（无需重建 SEA blob）。
- **图标资源同步清单**：新增或替换 `app/icon-*.png` 后，需同步 `app/index.html` 的 favicon 链接、`app/manifest.webmanifest` 的 `icons`、`app/sw.js` 的 `SHELL` 列表与 `CACHE` 版本号、`sea-entry.js` 的 `ASSETS` 映射，最后重跑 `node build-exe.js`；四者任一遗漏都会造成资源 404、离线缓存缺图，或浏览器回退到拉伸的小尺寸图标。
- **字体资源同步清单**：改动或替换字体后，需同步 `app/app.css` 的 `@font-face`、`app/index.html` 的 `preload`、`app/sw.js` 的 `SHELL` 列表与 `CACHE` 版本号、`sea-entry.js` 的 `ASSETS` 映射与 `.woff2` MIME，最后重跑 `node build-exe.js` 与 `node build-mac.js`；任一处遗漏都会造成字体 404 或离线缓存缺字体而回退系统宋体。`build-exe.js` 与 `build-mac.js` 均自动枚举 `app/` 全部文件，无需在构建脚本中登记。
- **postject 注入**：第 4 步优先复用 `%LOCALAPPDATA%\npm-cache\_npx` 下已下载的 `postject/dist/cli.js`，避免 npm registry 临时 502 使构建中断；缓存缺失时回退 `npx --yes postject`，可用 `NPM_REGISTRY` 环境变量切换镜像。
- **NSIS 安装包**：`build-installer.nsi` 以 `/SOLID lzma` 压缩，把约 95 MiB 主 exe 压进约 32.3 MiB 的 setup（压缩率 33.9%）；可用 `/DAPP_SRC=<路径>` 指定其它位置的主程序。安装包里只有一条 `File` 指令，不附带任何附加文件；`MUI_ICON` 在编译期写入天平图标，**不要**用 `set-exe-icon.py` 改写 setup exe（NSIS 的压缩数据是 PE 尾部 overlay，UpdateResourceW 会将其丢弃）。静默安装支持 `/S`，卸载器同样支持 `/S`；带界面安装时可在目录页选择位置，已安装路径由 `InstallDirRegKey` 记忆。完成页的桌面快捷方式复选框由 `MUI_FINISHPAGE_SHOWREADME` + `MUI_FINISHPAGE_SHOWREADME_FUNCTION` 改造而成（MUI2 没有原生 shortcut 复选框，借用其 Leave 回调调用 `CreateDesktopShortcut`）；升级安装会先删除旧桌面快捷方式，再按本次勾选结果决定是否重建。
- **macOS 构建**：`build-mac.js` 默认从 `.mac-node/` 缓存读取官方 `node-v22.14.0-darwin-{arm64,x64}.tar.xz` 中的 `bin/node`，缺失时自动从 nodejs.org 下载并用 Python `tarfile` 解压；可用 `MAC_NODE_DIR` 指向已有 `node-arm64` / `node-x64` 的目录。脚本会校验 Mach-O 头（`0xfeedfacf` 与 `cputype`），避免误用 Windows 二进制。`assets.bin` 由 `app/` 全部文件按固定索引格式打包，与 `sea-entry.js` 的 `loadAssetPack()` 一一对应。zip 写入时显式设置 Unix 权限位：目录 `0755`、`launcher` 与 `node-*` 为 `0755`，其余 `0644`——**权限位丢失会导致解压后 `.app` 无法启动**。
- **macOS 图标**：`make-icns.py` 用 `icp4/icp5/icp6/ic07/ic08/ic09` 对应 16～512，另用 `ic11`～`ic14` 提供 @2x 条目；条目数据直接内嵌 PNG，macOS 10.7+ 原生支持。
- **Android 构建**：`android/build-android.py` 不用 Gradle / Android Studio，依次调用 `javac -bootclasspath android.jar`、`D8 --min-api 24`、`aapt2 compile/link`、`zipalign -f 4` 与 `apksigner sign`；`classes.dex` 与 `assets/` 用 Python `zipfile` 追加进 `aapt2` 产出的基础 APK。工具目录由 `ANDROID_SDK_TOOLS` 或自动扫描 `<WorkBuddy>/*/tools/android-sdk` 定位；`CLKB_BUILD_DIR` 可覆盖中间目录。签名证书为自签 keystore，首次构建时生成并固化在 `tools/android-sdk/clkb-debug.keystore`（不入仓库），**升级安装须用同一证书**，否则签名不一致会导致安装失败。字体与 PNG 等已压缩资源用 `ZIP_STORED` 写入以便 `zipalign` 对齐。
- **构建产物** `sea-config.json`、`sea-prep.blob`、`*.exe`（含 setup 安装包）、`*.apk`、`dist/` 与 `.mac-node/` 均不入仓库。

---

## 本机接口

服务仅监听 `127.0.0.1`，不对外暴露。

| 路径 | 用途 |
| --- | --- |
| `/health` | 服务状态、轮询间隔、基线日期、变更总数、`platform` 平台、`assetPack` 资源包标记、`frameless` 无边框状态与 `framed` 有边框模式标记 |
| `/api/changes?since=<id>` | 增量返回官方变更，前端据此自动入库 |
| `/api/sync-status` | 同步状态与最近 10 条变更 |
| `/api/force-check` | 立即触发一次上游检查 |
| `/api/search` / `/api/latest` | 官方检索、最新公布条目 |
| `/api/window` | 查询／确保原生无边框窗口，以及最小化、最大化、关闭、拖拽；有边框版不触发 `ensure`，macOS 恒返回 `unsupported on macOS` |

---

## 隐私、边界与免责

- **离线可用**：基础语料全部内嵌，断网也能完整检索与阅读；只有使用「联网补充」「同步官方更新」或点击官方原文链接时才产生网络请求。
- **数据不外传**：收藏、笔记、阅读历史、检索历史、同步开关都保存在本机浏览器 `localStorage`；`sync-state.json` 只存官方元信息基线，不含任何用户数据，且已被 `.gitignore` 排除。exe 便携版把同步状态与 Edge 专用 profile 统一放在 `%LOCALAPPDATA%\ChinaLawKB\`，macOS 版放在 `~/Library/Application Support/ChinaLawKB\`，均避免向 exe / `.app` 所在目录（只读介质、Program Files、已签名应用包等）写入。
- **官方正文限制**：国家法律法规数据库的详情接口 `content` 为 `null`，正文在受保护附件中，因此本脚本只抓元信息。官方目录里未收录全文的条目不会伪造正文。
- **自动入库的性质**：检测到新法／修订时入库的是官方元信息记录页，条文正文仍以官方原文为准。
- **图谱是抽取结果**：法条里没有双链，关系靠 `《X法》第N条` 文本抽取，短名只做精确匹配；未解析项见 `graph-report.json`。
- **安装版本机改动**：安装版只写 `%LOCALAPPDATA%\Programs\中国法律知识库\` 下两个文件、开始菜单快捷方式、`HKCU` 卸载项，以及（仅当完成页勾选时）桌面快捷方式；不写系统目录、不请求管理员权限；卸载时运行数据默认保留，需显式确认才会删除。取消勾选后桌面不会留下任何快捷方式。
- **无边框兼容性**：便携版去边框依赖 PowerShell 反射调用 Win32，个别组策略受限环境会自动降级为系统标题栏；若需确定性结果，直接使用文件名含「有边框 / Framed」的 exe 或 `--framed`，功能不受影响。macOS 一律使用系统标题栏。
- **Android 边界**：`minSdk 24`（Android 7.0+），依赖系统 WebView 支持 `DecompressionStream`、WOFF2 可变字体与 Service Worker；未做 3 分钟后台常驻轮询（按需检查）；自签名证书安装时系统会提示「未知来源」，升级必须用同一 keystore；构建与静态／Chromium 无头校验在 Windows 上完成，**未在真实 Android 设备实机验证**。
- **macOS 边界**：`.app` 未做 Apple Developer ID 签名与公证，需用户手动去除 quarantine 属性；未内置浏览器运行时，依赖系统已安装的 Chrome / Edge / Chromium（找不到时退回默认浏览器），也不提供无边框窗口与安装器/卸载器。构建与静态校验在 Windows 上完成，**未在真实 Mac 上实机运行验证**。
- **图标资源**：`icon.ico` 的 7 帧用于桌面／任务栏／资源管理器，`app/icon-*.png` 的 9 档用于 favicon 与 PWA manifest，两套资源由同一套归一化几何生成，互不替代。
- **许可**：本项目未指定开源许可证；内嵌字体 `app/SourceHanSerifSC.woff2` 单独适用 SIL Open Font License 1.1（版权归 Adobe，全文见 `app/OFL-SourceHanSerif.txt`），子集化后以自定义族名 `CLKB Serif` 使用，未使用保留字体名 `Source`。法律法规文本版权归原发布机关所有；源码仅供个人学习、研究与非商业使用，转载与二次分发请先自行确认合规要求。
