package com.sam591510.chinalawkb;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** 中国法律知识库 · Android WebView 壳
 *
 * 不依赖 AndroidX、不启动本地端口、不落盘任何网页文件：
 * WebView 加载 https://appassets.androidplatform.net/index.html（虚拟 https 同源），
 * 所有请求由 shouldInterceptRequest 从 APK assets/app/ 返回；/health 与 /api/* 由
 * Api.java 在 Java 侧应答。Service Worker 用 framework 的 ServiceWorkerClient 走同一条拦截链。
 * 前端源码只在打包时改写 DEFAULT_API 常量，逻辑与桌面版完全一致。
 */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    private WebView web;
    private int saTopPx = 0, saBottomPx = 0;   // 系统状态栏 / 导航栏实际高度（物理像素）

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        Api.init(this);
        web = new WebView(this);
        setContentView(web);

        /* targetSdk 35 在 Android 15+ 强制 edge-to-edge：网页会画到状态栏与手势栏后面。
         * 这里读取真实的 WindowInsets，换算成 CSS 像素注入 --sa-top / --sa-bottom，
         * 由 mobile.css 给顶栏和底栏留出等高占位，避免控件与系统栏重叠。 */
        Window w = getWindow();
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        View decor = w.getDecorView();
        if (Build.VERSION.SDK_INT >= 23) {
            int f = decor.getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) f |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility(f);   // 浅色应用配色 → 深色系统栏图标
        }
        decor.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets i = insets.getInsets(
                            WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    saTopPx = i.top; saBottomPx = i.bottom;
                } else {
                    saTopPx = insets.getSystemWindowInsetTop();
                    saBottomPx = insets.getSystemWindowInsetBottom();
                }
                applySafeArea();
                return insets;
            }
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        // 严格按 <meta name="viewport" content="width=device-width"> 布局。
        // 若开启 wide viewport + overview mode，桌面版三栏布局会被整体缩小塞进屏幕，
        // 顶栏控件被压到几十像素且点击坐标错乱，搜索框因此点不动。
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);
        s.setMediaPlaybackRequiresUserGesture(true);

        // mobile.js 首帧同步读取，避免等页面加载完才出现安全区偏移
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public String insets() {
                float d = getResources().getDisplayMetrics().density;
                return Math.round(saTopPx / d) + "," + Math.round(saBottomPx / d);
            }
        }, "CLKB");

        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { applySafeArea(); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                return intercept(req);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                String scheme = u.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                    return true;   // 官方原文等外链交给系统浏览器
                }
                return false;
            }
        });

        // Service Worker 有独立网络栈，需单独挂同样的拦截器（API 24+；minSdk 即 24）
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest req) {
                    return intercept(req);
                }
            });
        }
        web.loadUrl(ORIGIN + "/index.html");
    }

    /** 把系统栏高度写进根元素的 CSS 变量；insets 回调与页面加载完成都会调用。 */
    private void applySafeArea() {
        if (web == null) return;
        float d = getResources().getDisplayMetrics().density;
        int top = Math.round(saTopPx / d), bottom = Math.round(saBottomPx / d);
        web.evaluateJavascript(
                "document.documentElement.style.setProperty('--sa-top','" + top + "px');" +
                "document.documentElement.style.setProperty('--sa-bottom','" + bottom + "px');", null);
    }

    private WebResourceResponse intercept(WebResourceRequest req) {
        Uri u = req.getUrl();
        if (u == null || !HOST.equals(u.getHost())) return null;
        String path = u.getPath();
        if (path == null || path.equals("/")) path = "/index.html";
        if (path.equals("/health") || path.startsWith("/api/")) {
            Api.Result r = Api.handle(path, u);
            return response("application/json", r.code, r.body, null);
        }
        String name = path.startsWith("/") ? path.substring(1) : path;
        if (name.indexOf("..") >= 0) return response("text/plain", 404, "not found", null);
        try {
            InputStream in = getAssets().open("app/" + name);
            return response(mime(name), 200, null, in);
        } catch (Exception e) {
            return response("text/plain", 404, "not found: " + name, null);
        }
    }

    /* WebResourceResponse 的契约：mimeType 只传 MIME（如 "text/html"），
     * 字符集由第二个参数 encoding 单独指定。若把 "; charset=utf-8" 也拼进
     * mimeType，Chromium 层会再追加一次 charset，生成重复的 Content-Type 参数；
     * 叠加 nosniff 后部分 Android System WebView 版本会把响应判为 text/plain，
     * 直接把 index.html 源码当纯文本显示。因此这里只用纯 MIME，且不下发 nosniff
     * （assets 全为本地自有资源，无 MIME 混淆风险）。 */
    private static WebResourceResponse response(String mime, int code, String body, InputStream in) {
        Map<String, String> h = new HashMap<String, String>();
        h.put("Cache-Control", "no-cache");
        h.put("Service-Worker-Allowed", "/");
        String reason = code == 200 ? "OK" : (code == 404 ? "Not Found" : "Error");
        InputStream data = in != null ? in
                : new ByteArrayInputStream((body == null ? "" : body).getBytes(StandardCharsets.UTF_8));
        return new WebResourceResponse(mime, "utf-8", code, reason, h, data);
    }

    static String mime(String n) {
        String s = n.toLowerCase(Locale.US);
        if (s.endsWith(".html")) return "text/html";
        if (s.endsWith(".css")) return "text/css";
        if (s.endsWith(".js")) return "application/javascript";
        if (s.endsWith(".json")) return "application/json";
        if (s.endsWith(".webmanifest")) return "application/manifest+json";
        if (s.endsWith(".png")) return "image/png";
        if (s.endsWith(".ico")) return "image/x-icon";
        if (s.endsWith(".woff2")) return "font/woff2";
        if (s.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
