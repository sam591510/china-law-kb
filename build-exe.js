/* 中国法律知识库 · 单文件 exe 构建脚本
 * 用法：node build-exe.js
 * 流程：生成 SEA 配置 → 生成 blob → 复制 node.exe → postject 注入 → 去控制台 → 设置图标
 * 产物：中国法律知识库.exe（自包含，约 90 MB）
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = __dirname;
const APP = path.join(ROOT, "app");
const EXE = path.join(ROOT, "中国法律知识库.exe");
const BLOB = path.join(ROOT, "sea-prep.blob");
const CONF = path.join(ROOT, "sea-config.json");
const NODE_EXE = process.execPath;

function sh(cmd, timeout) {
  return execSync(cmd, { cwd: ROOT, stdio: "inherit", shell: true, timeout: timeout || 300000 });
}
function rm(f) { try { fs.unlinkSync(f); } catch (e) {} }

/* 1. SEA 配置：内嵌 app/ 下全部静态资源 */
const files = fs.readdirSync(APP).filter(f => fs.statSync(path.join(APP, f)).isFile());
const assets = {};
for (const f of files) assets["app/" + f] = "app/" + f;
fs.writeFileSync(CONF, JSON.stringify({
  main: "sea-entry.js",
  output: "sea-prep.blob",
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  assets: assets
}, null, 2), "utf8");
console.log("[1/6] SEA 配置已生成，内嵌资源 " + files.length + " 个：" + files.join(", "));

/* 2. 生成 blob */
rm(BLOB);
sh('"' + NODE_EXE + '" --experimental-sea-config sea-config.json');
if (!fs.existsSync(BLOB)) throw new Error("blob 未生成");
console.log("[2/6] blob 生成完成：" + (fs.statSync(BLOB).size / 1024 / 1024).toFixed(2) + " MB");

/* 3. 复制 node.exe 作为 exe 基底 */
rm(EXE);
fs.copyFileSync(NODE_EXE, EXE);
console.log("[3/6] node.exe 基底已复制：" + (fs.statSync(EXE).size / 1024 / 1024).toFixed(1) + " MB");

/* 4. postject 注入 NODE_SEA_BLOB
 * 必须显式传 --sentinel-fuse：postject 会把 node.exe 内的
 * NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2:0 末位翻成 :1，
 * Node 启动时据此识别「已注入 blob」；不传则找不到默认的 POSTJECT_SENTINEL 而失败。 */
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";
/* 优先用本机 npx 缓存里已下载的 postject（先前构建留下），
   避免 npm registry 临时 502 让整个构建卡在第 4 步；
   缓存缺失时回退 npx --yes，可用 NPM_REGISTRY 环境变量切镜像。 */
function postjectCli() {
  const base = path.join(process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || "", "AppData", "Local"),
    "npm-cache", "_npx");
  try {
    for (const d of fs.readdirSync(base)) {
      const cli = path.join(base, d, "node_modules", "postject", "dist", "cli.js");
      if (fs.existsSync(cli)) return '"' + NODE_EXE + '" "' + cli + '"';
    }
  } catch (e) { /* 缓存目录不存在则回退 */ }
  return "npx --yes" + (process.env.NPM_REGISTRY ? " --registry=" + process.env.NPM_REGISTRY : "") + " postject";
}
sh(postjectCli() + ' "' + EXE + '" NODE_SEA_BLOB "' + BLOB + '" --sentinel-fuse ' + FUSE, 300000);
const afterInject = fs.statSync(EXE).size;
console.log("[4/6] SEA blob 已注入，exe 大小：" + (afterInject / 1024 / 1024).toFixed(1) + " MB");

/* 5. PE 头：控制台 → GUI 子系统（双击不弹黑框） */
function setGuiSubsystem(file) {
  const fd = fs.openSync(file, "r+");
  const head = Buffer.alloc(0x400);
  fs.readSync(fd, head, 0, 0x400, 0);
  const pe = head.readUInt32LE(0x3c);
  if (head.toString("ascii", pe, pe + 4) !== "PE\0\0") { fs.closeSync(fd); throw new Error("无效 PE 头"); }
  const opt = pe + 24;
  const sub = opt + 68;                       // Optional Header + 68 = Subsystem
  const old = head.readUInt16LE(sub);
  const b = Buffer.alloc(2); b.writeUInt16LE(2, 0);   // 2 = IMAGE_SUBSYSTEM_WINDOWS_GUI
  fs.writeSync(fd, b, 0, 2, sub);
  fs.closeSync(fd);
  return old;
}
const oldSub = setGuiSubsystem(EXE);
console.log("[5/6] PE Subsystem: " + oldSub + " (Console) -> 2 (GUI)");

/* 6. 写入天平图标（Python ctypes 调 Win32 UpdateResourceW，增量更新资源表，失败不阻断）
 * 不用 rcedit：它在 ~90MB 的 PE 上会卡死；本方案零第三方依赖且保留 SEA blob。 */
let iconOK = false;
try {
  const py = process.env.PYTHON || "python";
  sh(py + ' set-exe-icon.py "' + EXE + '" "' + path.join(APP, "icon.ico") + '"', 120000);
  iconOK = true;
} catch (e) { console.log("[icon] 图标写入跳过：" + String(e.message || e).slice(0, 120)); }
console.log("[6/6] " + (iconOK ? "已写入天平图标（7 帧 ICO）" : "未写入（保留默认图标）"));

/* 收尾：清理中间产物 */
rm(BLOB); rm(CONF);
console.log("\n完成：" + EXE + "  (" + (fs.statSync(EXE).size / 1024 / 1024).toFixed(1) + " MB)");
console.log("测试：\"" + EXE + "\" --port=18999 --no-browser");
