package com.sam591510.chinalawkb;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;
import java.util.TimeZone;

/** Java 侧虚拟服务：应答 /health 与 /api/*，与 sea-entry.js 的接口契约保持一致。
 *
 * 基线同步状态（sync-state.json 快照）打包进 assets，因此首次启动即可入库 66 条官方变更；
 * /api/force-check 会真正访问国家法律法规数据库并把新增记录持久化到 SharedPreferences。
 * Android 不常驻 3 分钟轮询（后台限制 + 省电），改为用户点「立即检查」时按需同步。
 */
public final class Api {
    static final String UPSTREAM = "https://flk.npc.gov.cn";
    static final String BASELINE = "2026-10-22";
    static final int MAX_CHANGES = 300;
    static JSONArray changes = new JSONArray();
    static JSONObject seen = new JSONObject();
    static String lastCheck = "", lastOk = "", lastError = "";
    static int checks = 0;
    static SharedPreferences prefs;

    static class Result {
        int code; String body;
        Result(int c, String b) { code = c; body = b; }
    }

    static synchronized void init(Context c) {
        if (prefs != null) return;
        prefs = c.getSharedPreferences("clkb", Context.MODE_PRIVATE);
        try {
            InputStream in = c.getAssets().open("sync-state.json");
            JSONObject state = new JSONObject(readAll(in));
            JSONArray base = state.optJSONArray("changes");
            if (base != null) for (int i = 0; i < base.length(); i++) changes.put(base.getJSONObject(i));
            JSONObject s = state.optJSONObject("seen");
            if (s != null) seen = s;
            lastCheck = state.optString("lastCheck", "");
            lastOk = state.optString("lastOk", "");
            checks = state.optInt("checks", 0);
        } catch (Exception e) {
            lastError = "baseline unavailable";
        }
        try {
            JSONArray extra = new JSONArray(prefs.getString("extra_changes", "[]"));
            for (int i = 0; i < extra.length(); i++) changes.put(extra.getJSONObject(i));
            while (changes.length() > MAX_CHANGES) changes.remove(0);
        } catch (Exception ignored) {}
    }

    static synchronized Result handle(String path, Uri u) {
        try {
            if (path.equals("/health")) return new Result(200, syncInfo().toString());
            if (path.equals("/api/changes")) {
                String since = q(u, "since");
                JSONArray list = changesSince(since);
                JSONObject j = syncInfo();
                j.put("since", since).put("changes", list).put("count", list.length());
                return new Result(200, j.toString());
            }
            if (path.equals("/api/sync-status")) {
                JSONObject j = syncInfo();
                JSONArray recent = new JSONArray();
                for (int i = changes.length() - 1; i >= 0 && recent.length() < 10; i--)
                    recent.put(changes.getJSONObject(i));
                j.put("recent", recent);
                return new Result(200, j.toString());
            }
            if (path.equals("/api/force-check")) {
                forceCheck();
                JSONObject j = syncInfo(); j.put("forced", true);
                return new Result(200, j.toString());
            }
            if (path.equals("/api/window"))
                return new Result(200, "{\"ok\":false,\"error\":\"unsupported on Android\"}");
            if (path.equals("/api/latest")) return latest(q(u, "since"), parseInt(q(u, "size"), 30));
            if (path.equals("/api/search")) return search(q(u, "q"));
            return new Result(404, "{\"ok\":false,\"error\":\"not found\"}");
        } catch (Exception e) {
            return new Result(502, err(e));
        }
    }

    /* ---------------- 上游：国家法律法规数据库 ---------------- */
    private static JSONObject payload(JSONObject extra) throws Exception {
        JSONObject j = new JSONObject();
        j.put("searchRange", 1);
        j.put("sxrq", new JSONArray()).put("gbrq", new JSONArray()).put("sxx", new JSONArray());
        j.put("searchType", 2).put("xgzlSearch", false).put("searchContent", "");
        j.put("orderByParam", new JSONObject().put("order", "-1").put("sort", "gbrq"));
        j.put("flfgCodeId", new JSONArray()).put("zdjgCodeId", new JSONArray()).put("gbrqYear", new JSONArray());
        j.put("pageNum", 1).put("pageSize", 50);
        Iterator<String> it = extra.keys();
        while (it.hasNext()) { String k = it.next(); j.put(k, extra.get(k)); }
        return j;
    }

    private static JSONObject upstream(String pathName, JSONObject body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(UPSTREAM + pathName).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("Accept", "application/json");
        c.setRequestProperty("User-Agent",
                "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36");
        c.setDoOutput(true);
        byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
        OutputStream os = c.getOutputStream();
        os.write(data);
        os.close();
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String s = readAll(in);
        c.disconnect();
        if (s == null || s.length() == 0) throw new Exception("empty upstream response");
        return new JSONObject(s);
    }

    private static JSONArray normalizeRows(JSONArray rows) throws Exception {
        JSONArray out = new JSONArray();
        if (rows == null) return out;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject r = rows.getJSONObject(i);
            String title = r.optString("title", "").replaceAll("<[^>]*>", "").trim();
            if (title.length() == 0) continue;
            String bbbs = r.optString("bbbs", "");
            int sxx = r.optInt("sxx", 0);
            JSONObject x = new JSONObject();
            x.put("title", title).put("bbbs", bbbs)
                    .put("gbrq", r.optString("gbrq", "")).put("sxrq", r.optString("sxrq", ""))
                    .put("sxx", r.isNull("sxx") ? "" : sxx).put("status", status(sxx))
                    .put("office", r.optString("zdjgName", "")).put("kind", r.optString("flxz", ""))
                    .put("url", bbbs.length() > 0 ? UPSTREAM + "/detail?id=" + bbbs : "");
            out.put(x);
        }
        // 按公布日期倒序（rows 通常 ≤50，插入排序足够）
        for (int i = 1; i < out.length(); i++) {
            JSONObject cur = out.getJSONObject(i);
            int k = i;
            while (k > 0 && out.getJSONObject(k - 1).optString("gbrq", "")
                    .compareTo(cur.optString("gbrq", "")) < 0) {
                out.put(k, out.getJSONObject(k - 1));
                k--;
            }
            out.put(k, cur);
        }
        return out;
    }

    private static String status(int sxx) {
        if (sxx == 1) return "已废止";
        if (sxx == 3) return "现行有效";
        if (sxx == 4) return "尚未生效";
        return sxx == 0 ? "" : String.valueOf(sxx);
    }

    private static Result latest(String since, int size) {
        try {
            size = Math.max(1, Math.min(100, size));
            JSONObject d = upstream("/law-search/search/list",
                    payload(new JSONObject().put("pageSize", size)));
            if (d.optInt("code", 0) != 200) throw new Exception(d.optString("msg", "upstream failed"));
            JSONArray laws = normalizeRows(d.optJSONArray("rows"));
            while (laws.length() > size) laws.remove(laws.length() - 1);
            String cut = since == null ? "" : (since.length() > 10 ? since.substring(0, 10) : since);
            int newer = 0;
            for (int i = 0; i < laws.length(); i++)
                if (laws.getJSONObject(i).optString("gbrq", "").compareTo(cut) > 0) newer++;
            JSONObject j = new JSONObject();
            j.put("ok", true).put("generated", cut).put("source", UPSTREAM)
                    .put("total", d.optInt("total", laws.length())).put("newer", newer)
                    .put("laws", laws).put("fetched", iso(new Date()));
            return new Result(200, j.toString());
        } catch (Exception e) { return new Result(502, err(e)); }
    }

    private static Result search(String q) {
        try {
            JSONObject d = upstream("/law-search/search/list",
                    payload(new JSONObject().put("searchContent", q == null ? "" : q)
                            .put("searchRange", 2).put("pageSize", 20)));
            JSONObject j = new JSONObject();
            j.put("ok", true).put("query", q).put("total", d.optInt("total", 0))
                    .put("rows", d.optJSONArray("rows") == null ? new JSONArray() : d.getJSONArray("rows"));
            return new Result(200, j.toString());
        } catch (Exception e) { return new Result(502, err(e)); }
    }

    /** 按需检查官方最新 50 条，把新增/效力变更登记为稳定的变更 id（前端按 id 去重）。 */
    private static synchronized void forceCheck() {
        lastCheck = iso(new Date());
        try {
            JSONObject d = upstream("/law-search/search/list", payload(new JSONObject().put("pageSize", 50)));
            if (d.optInt("code", 0) != 200) throw new Exception(d.optString("msg", "upstream failed"));
            JSONArray rows = normalizeRows(d.optJSONArray("rows"));
            JSONArray extra;
            try { extra = new JSONArray(prefs.getString("extra_changes", "[]")); }
            catch (Exception e) { extra = new JSONArray(); }
            boolean dirty = false;
            for (int i = 0; i < rows.length(); i++) {
                JSONObject r = rows.getJSONObject(i);
                String bbbs = r.optString("bbbs", "");
                String key = bbbs.length() > 0 ? bbbs : r.optString("title", "") + "|" + r.optString("gbrq", "");
                JSONObject prev = seen.optJSONObject(key);
                String type = null;
                if (prev == null) type = "new";
                else if (!prev.optString("status", "").equals(r.optString("status", ""))
                        || !String.valueOf(prev.opt("sxx")).equals(String.valueOf(r.opt("sxx")))) type = "status";
                if (type != null) {
                    String id = "apk-" + key + (type.equals("status") ? "-" + r.optString("status", "") : "");
                    boolean exists = false;
                    for (int k = 0; k < extra.length(); k++)
                        if (id.equals(extra.getJSONObject(k).optString("id"))) { exists = true; break; }
                    if (!exists) {
                        JSONObject rec = new JSONObject();
                        rec.put("id", id).put("type", type).put("title", r.optString("title", ""))
                                .put("bbbs", bbbs).put("gbrq", r.optString("gbrq", ""))
                                .put("sxrq", r.optString("sxrq", "")).put("sxx", r.opt("sxx"))
                                .put("status", r.optString("status", "")).put("office", r.optString("office", ""))
                                .put("kind", r.optString("kind", "")).put("url", r.optString("url", ""))
                                .put("detectedAt", iso(new Date()));
                        if (prev != null) rec.put("prev", prev);
                        extra.put(rec);
                        changes.put(rec);
                        dirty = true;
                    }
                }
                seen.put(key, r);
            }
            if (dirty) {
                while (changes.length() > MAX_CHANGES) changes.remove(0);
                prefs.edit().putString("extra_changes", extra.toString()).apply();
            }
            lastOk = iso(new Date()); lastError = ""; checks++;
        } catch (Exception e) {
            lastError = String.valueOf(e.getMessage());
        }
    }

    /* ---------------- 基础应答 ---------------- */
    private static JSONObject syncInfo() throws Exception {
        JSONObject j = new JSONObject();
        j.put("ok", true).put("service", "China Law KB Android").put("portable", false)
                .put("port", 0).put("platform", "android").put("assetPack", true)
                .put("autoSync", false).put("pollMs", 180000).put("baseline", BASELINE)
                .put("lastCheck", lastCheck).put("lastOk", lastOk).put("lastError", lastError)
                .put("checks", checks).put("total", changes.length())
                .put("frameless", false).put("framed", true).put("upstream", UPSTREAM)
                .put("time", iso(new Date()));
        return j;
    }

    private static JSONArray changesSince(String since) throws Exception {
        if (since == null || since.length() == 0) return changes;
        for (int i = 0; i < changes.length(); i++) {
            if (since.equals(changes.getJSONObject(i).optString("id"))) {
                JSONArray out = new JSONArray();
                for (int k = i + 1; k < changes.length(); k++) out.put(changes.getJSONObject(k));
                return out;
            }
        }
        return changes;
    }

    private static String err(Exception e) {
        return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
    }
    private static String q(Uri u, String k) {
        try { return u.getQueryParameter(k); } catch (Exception e) { return null; }
    }
    private static int parseInt(String s, int d) {
        try { return Integer.parseInt(s); } catch (Exception e) { return d; }
    }
    private static String iso(Date d) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(d);
    }
    private static String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n);
        in.close();
        return new String(o.toByteArray(), StandardCharsets.UTF_8);
    }
}
