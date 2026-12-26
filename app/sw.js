/* 中国法律知识库 · Service Worker
 * 缓存 app shell，使 PWA 在本地同步服务短暂不可用时仍可启动并离线检索。
 * 同源 /api/* 与健康检查不缓存，始终走网络（失败时前端已有降级逻辑）。 */
"use strict";
const CACHE = "china-law-kb-shell-v19";
const SHELL = [
  "/", "/index.html", "/app.css", "/app.js", "/data.js", "/official.js", "/graph.js",
  "/icon.ico", "/icon-16.png", "/icon-32.png", "/icon-48.png", "/icon-64.png",
  "/icon-96.png", "/icon-128.png", "/icon-192.png", "/icon-256.png", "/icon-512.png",
  "/manifest.webmanifest", "/SourceHanSerifSC.woff2"
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  let u;
  try { u = new URL(req.url); } catch (err) { return; }
  if (u.origin !== self.location.origin) return;
  const p = u.pathname;
  if (p === "/health" || p.indexOf("/api/") === 0) return;   // 动态接口不缓存

  e.respondWith(
    fetch(req).then(r => {
      if (r && r.ok) {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      }
      return r;
    }).catch(() => caches.match(req).then(hit => {
      if (hit) return hit;
      if (req.mode === "navigate") return caches.match("/index.html");
      return new Response("", { status: 503, statusText: "offline" });
    }))
  );
});
