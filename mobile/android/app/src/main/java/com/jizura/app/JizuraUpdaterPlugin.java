package com.jizura.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.StatFs;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * JizuraUpdater —— JIZURA Android in-app updater plugin (Capacitor 6).
 *
 * <p>Contract: every {@code @PluginMethod} resolves a JSObject with {@code ok} and,
 * on failure, a readable Chinese {@code error} string instead of rejecting.</p>
 *
 * <p>Downloaded APKs are written under {@code cacheDir/updates/} through a
 * {@code .partial} file, verified by size and SHA-256, then renamed atomically and
 * handed to the system package installer via the app FileProvider.</p>
 */
@CapacitorPlugin(name = "JizuraUpdater")
public class JizuraUpdaterPlugin extends Plugin {
    private static final String USER_AGENT = "JIZURA-Android-Updater";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final int CONNECT_TIMEOUT_MS = 10000;
    private static final int READ_TIMEOUT_MS = 12000;
    private static final int DOWNLOAD_CONNECT_TIMEOUT_MS = 15000;
    private static final int DOWNLOAD_READ_TIMEOUT_MS = 30000;
    private static final int BUFFER_SIZE = 64 * 1024;
    private static final long PROGRESS_STEP_BYTES = 256L * 1024L;
    private static final long MIN_FREE_BYTES = 300L * 1024L * 1024L;
    private static final int MAX_REDIRECTS = 8;

    private final AtomicBoolean downloadRunning = new AtomicBoolean(false);
    private volatile boolean cancelRequested = false;
    private volatile HttpURLConnection activeConnection = null;

    private static final class HttpTextResult {
        final int status;
        final String body;
        final String finalUrl;

        HttpTextResult(int status, String body, String finalUrl) {
            this.status = status;
            this.body = body;
            this.finalUrl = finalUrl;
        }
    }

    private static final class OpenedConnection {
        final HttpURLConnection connection;
        final String finalUrl;

        OpenedConnection(HttpURLConnection connection, String finalUrl) {
            this.connection = connection;
            this.finalUrl = finalUrl;
        }
    }

    private static final class DownloadCancelledException extends IOException {
        DownloadCancelledException() {
            super("下载已取消");
        }
    }

    /* ====================================================================== */
    /* 1. App info                                                            */
    /* ====================================================================== */

    @PluginMethod
    public void getInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            String versionName = pi.versionName != null ? pi.versionName : "";
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pi.getLongVersionCode() : getLegacyVersionCode(pi);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("versionName", versionName);
            ret.put("versionCode", versionCode);
            ret.put("canInstall", canRequestInstall());
            call.resolve(ret);
        } catch (Exception e) {
            call.resolve(errorResult("读取版本信息失败：" + messageOf(e)));
        }
    }

    /* ====================================================================== */
    /* 2. Check for updates                                                   */
    /* ====================================================================== */

    @PluginMethod
    public void checkUpdate(final PluginCall call) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                doCheckUpdate(call);
            }
        }, "JizuraUpdateCheck").start();
    }

    private void doCheckUpdate(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            String currentVersion = pi.versionName != null ? pi.versionName.trim() : "";
            long currentVersionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pi.getLongVersionCode() : getLegacyVersionCode(pi);

            String feedUrl = call.getString("feedUrl", AppUpdateCore.DEFAULT_FEED_URL);
            if (feedUrl == null || feedUrl.trim().isEmpty()) feedUrl = AppUpdateCore.DEFAULT_FEED_URL;
            feedUrl = feedUrl.trim();
            final boolean allowHttp = Boolean.TRUE.equals(call.getBoolean("allowHttp", false));
            if (!AppUpdateCore.isSafeFeedUrl(feedUrl, allowHttp)) {
                call.resolve(errorResult("更新源地址不安全：请使用 HTTPS 公网地址，且不能包含内网 IP 或账号密码"));
                return;
            }

            String feedHost = AppUpdateCore.hostOf(feedUrl);
            String latestVersion = "";
            long versionCode = 0L;
            String apkUrl = "";
            long sizeBytes = 0L;
            String sha256 = "";
            String notes = "";
            boolean manifestLoaded = false;

            try {
                HttpTextResult feed = fetchText(feedUrl, feedHost, allowHttp, true, AppUpdateCore.MAX_FEED_BYTES);
                if (feed.status >= 200 && feed.status < 300) {
                    AppUpdateCore.UpdateManifest m = AppUpdateCore.parseManifest(feed.body, feed.finalUrl);
                    latestVersion = m.version;
                    versionCode = m.versionCode;
                    apkUrl = m.url;
                    sizeBytes = m.size;
                    sha256 = m.sha256;
                    notes = m.notes;
                    manifestLoaded = true;
                }
            } catch (Exception ignored) {
                manifestLoaded = false;
            }

            if (!manifestLoaded) {
                // Fallback for releases published before android-latest.json existed:
                // follow .../releases/latest redirect to .../releases/tag/<tag>.
                String releaseRoot = AppUpdateCore.releasesRootFromFeed(feedUrl);
                String latestPageUrl = releaseRoot + "/latest";
                HttpTextResult page = fetchText(latestPageUrl, feedHost, allowHttp, true, AppUpdateCore.MAX_FEED_BYTES);
                if (page.status < 200 || page.status >= 300) {
                    call.resolve(errorResult("无法获取最新版本信息（服务器返回 " + page.status + "），请稍后再试"));
                    return;
                }
                String tag = AppUpdateCore.parseTagFromUrl(page.finalUrl);
                if (tag.isEmpty()) tag = AppUpdateCore.parseTagFromUrl(page.body);
                if (tag.isEmpty()) {
                    call.resolve(errorResult("未找到最新 Release 版本标签"));
                    return;
                }
                String bareVersion = AppUpdateCore.normalizeVersion(tag);
                latestVersion = bareVersion;
                versionCode = AppUpdateCore.defaultVersionCode(bareVersion);
                apkUrl = AppUpdateCore.downloadBaseForTag(tag, feedUrl) + "/" + AppUpdateCore.defaultApkFileName(bareVersion);
                sizeBytes = 0L;
                sha256 = "";
                notes = "";
                try {
                    HttpTextResult atom = fetchText(releaseRoot + ".atom", feedHost, allowHttp, true, AppUpdateCore.MAX_FEED_BYTES);
                    if (atom.status >= 200 && atom.status < 300) {
                        notes = AppUpdateCore.extractNotesFromAtom(atom.body, tag);
                    }
                } catch (Exception ignored) {
                    // Release notes are optional on fallback.
                }
            }

            if (!AppUpdateCore.isSafeDownloadUrl(apkUrl, feedHost, allowHttp)) {
                call.resolve(errorResult("APK 下载地址未通过安全校验"));
                return;
            }

            int versionCmp = AppUpdateCore.compareVersions(latestVersion, currentVersion);
            boolean hasUpdate = !currentVersion.isEmpty() && versionCmp > 0;
            if (hasUpdate && versionCode > 0L && currentVersionCode > 0L && versionCmp == 0) {
                hasUpdate = versionCode > currentVersionCode;
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("hasUpdate", hasUpdate);
            ret.put("currentVersion", currentVersion);
            ret.put("latestVersion", latestVersion);
            ret.put("versionCode", versionCode);
            ret.put("apkUrl", apkUrl);
            ret.put("sizeBytes", sizeBytes);
            ret.put("sha256", sha256);
            ret.put("notes", notes);
            ret.put("canInstall", canRequestInstall());
            call.resolve(ret);
        } catch (Exception e) {
            call.resolve(errorResult("检查更新失败：" + friendlyNetworkMessage(e)));
        }
    }

    /* ====================================================================== */
    /* 3. Download update APK                                                 */
    /* ====================================================================== */

    @PluginMethod
    public void downloadUpdate(final PluginCall call) {
        final String apkUrlRaw = call.getString("apkUrl");
        if (apkUrlRaw == null || apkUrlRaw.trim().isEmpty()) {
            call.resolve(errorResult("APK 下载地址不能为空"));
            return;
        }
        final String apkUrl = apkUrlRaw.trim();
        final String allowedHost = call.getString("allowedHost", null);
        final boolean allowHttp = Boolean.TRUE.equals(call.getBoolean("allowHttp", false));
        if (!AppUpdateCore.isSafeDownloadUrl(apkUrl, allowedHost, allowHttp)) {
            call.resolve(errorResult("下载地址未通过安全校验：仅支持 GitHub HTTPS 下载链接"));
            return;
        }
        final String sha256Expected = normalizeSha256(call.getString("sha256"));
        if (call.getString("sha256") != null && !call.getString("sha256").trim().isEmpty() && sha256Expected.isEmpty()) {
            call.resolve(errorResult("SHA-256 校验参数格式无效"));
            return;
        }
        Long expectedSizeBoxed = call.getLong("expectedSize", null);
        if (expectedSizeBoxed == null) {
            Double d = call.getDouble("expectedSize", null);
            if (d != null) expectedSizeBoxed = d.longValue();
        }
        final long expectedSize = expectedSizeBoxed != null && expectedSizeBoxed > 0L ? expectedSizeBoxed : 0L;

        String versionParam = call.getString("version", "");
        String token = safeFileToken(versionParam);
        if (token.isEmpty()) token = safeFileToken(extractVersionFromApkName(apkUrl));
        if (token.isEmpty()) token = Long.toString(System.currentTimeMillis());
        final String fileToken = token;

        if (!downloadRunning.compareAndSet(false, true)) {
            call.resolve(errorResult("已有安装包正在下载，请稍候"));
            return;
        }
        cancelRequested = false;

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    doDownload(call, apkUrl, allowedHost, allowHttp, sha256Expected, expectedSize, fileToken);
                } catch (Exception e) {
                    call.resolve(errorResult("下载失败：" + friendlyNetworkMessage(e)));
                } finally {
                    activeConnection = null;
                    cancelRequested = false;
                    downloadRunning.set(false);
                }
            }
        }, "JizuraApkDownload").start();
    }

    private void doDownload(PluginCall call, String apkUrl, String allowedHost, boolean allowHttp,
                            String sha256Expected, long expectedSize, String fileToken) {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) {
            call.resolve(errorResult("无法创建更新缓存目录"));
            return;
        }
        File target = new File(dir, "update-" + fileToken + ".apk");
        File partial = new File(dir, target.getName() + ".partial");
        if (partial.exists()) {
            //noinspection ResultOfMethodCallIgnored
            partial.delete();
        }

        // Reuse an already downloaded file if size and digest still match.
        if (target.isFile() && target.length() > 0L
            && (!sha256Expected.isEmpty() || (expectedSize > 0L && target.length() == expectedSize))) {
            try {
                String cachedSha = sha256Hex(target);
                if (sha256Expected.isEmpty() || sha256Expected.equalsIgnoreCase(cachedSha)) {
                    notifyDownloadProgress(100, target.length(), target.length());
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("filePath", target.getAbsolutePath());
                    ret.put("bytes", target.length());
                    ret.put("sha256", cachedSha);
                    call.resolve(ret);
                    return;
                }
            } catch (Exception ignored) {
                // Fall through to fresh download
            }
        }
        if (target.exists()) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
        }

        long requiredSpace = Math.max(expectedSize > 0L ? safeDouble(expectedSize) : 0L, MIN_FREE_BYTES);
        long availableSpace = usableSpace(dir);
        if (availableSpace < requiredSpace) {
            long needMb = (long) Math.ceil(requiredSpace / (1024.0 * 1024.0));
            call.resolve(errorResult("设备剩余存储空间不足：至少需要约 " + needMb + " MB 可用空间"));
            return;
        }

        HttpURLConnection conn = null;
        InputStream in = null;
        OutputStream out = null;
        try {
            OpenedConnection opened = openSafeConnection(apkUrl, allowedHost, allowHttp, false,
                DOWNLOAD_CONNECT_TIMEOUT_MS, DOWNLOAD_READ_TIMEOUT_MS);
            conn = opened.connection;
            activeConnection = conn;
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new IOException("服务器返回错误码 " + status);
            }
            long contentLength = conn.getContentLengthLong();
            long totalBytes = expectedSize > 0L ? expectedSize : (contentLength > 0L ? contentLength : 0L);

            in = new BufferedInputStream(conn.getInputStream());
            out = new FileOutputStream(partial, false);
            byte[] buf = new byte[BUFFER_SIZE];
            long downloaded = 0L;
            long lastReported = 0L;
            int percent = 0;
            notifyDownloadProgress(percent, 0L, totalBytes);
            while (true) {
                if (cancelRequested) throw new DownloadCancelledException();
                int n = in.read(buf);
                if (n < 0) break;
                if (n == 0) continue;
                out.write(buf, 0, n);
                downloaded += n;
                if (expectedSize > 0L && downloaded > expectedSize) {
                    throw new IOException("下载数据超出预期大小");
                }
                if (downloaded - lastReported >= PROGRESS_STEP_BYTES || (totalBytes > 0L && downloaded >= totalBytes)) {
                    lastReported = downloaded;
                    percent = totalBytes > 0L ? (int) Math.min(100L, (downloaded * 100L) / totalBytes) : percent;
                    notifyDownloadProgress(percent, downloaded, totalBytes);
                }
            }
            out.flush();
            closeQuietly(out);
            out = null;
            closeQuietly(in);
            in = null;
            disconnectQuietly(conn);
            conn = null;
            activeConnection = null;

            if (cancelRequested) throw new DownloadCancelledException();

            // Integrity verification
            boolean valid = partial.isFile() && partial.length() > 0L
                && (expectedSize <= 0L || partial.length() == expectedSize);
            String computedSha = valid ? sha256Hex(partial) : "";
            if (valid && !sha256Expected.isEmpty() && !sha256Expected.equalsIgnoreCase(computedSha)) {
                valid = false;
            }
            if (!valid) {
                //noinspection ResultOfMethodCallIgnored
                partial.delete();
                call.resolve(errorResult("安装包校验失败，文件可能已损坏"));
                return;
            }

            if (target.exists() && !target.delete()) {
                //noinspection ResultOfMethodCallIgnored
                partial.delete();
                call.resolve(errorResult("无法替换旧的安装包缓存文件"));
                return;
            }
            if (!partial.renameTo(target)) {
                //noinspection ResultOfMethodCallIgnored
                partial.delete();
                call.resolve(errorResult("安装包保存失败，请重试"));
                return;
            }

            notifyDownloadProgress(100, target.length(), target.length());
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("filePath", target.getAbsolutePath());
            ret.put("bytes", target.length());
            ret.put("sha256", computedSha);
            call.resolve(ret);
        } catch (DownloadCancelledException e) {
            //noinspection ResultOfMethodCallIgnored
            partial.delete();
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("cancelled", true);
            ret.put("error", "下载已取消");
            call.resolve(ret);
        } catch (Exception e) {
            //noinspection ResultOfMethodCallIgnored
            partial.delete();
            if (cancelRequested) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("cancelled", true);
                ret.put("error", "下载已取消");
                call.resolve(ret);
            } else {
                call.resolve(errorResult("下载失败：" + friendlyNetworkMessage(e)));
            }
        } finally {
            closeQuietly(out);
            closeQuietly(in);
            disconnectQuietly(conn);
            activeConnection = null;
        }
    }

    /* ====================================================================== */
    /* 4. Cancel download                                                     */
    /* ====================================================================== */

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested = true;
        HttpURLConnection conn = activeConnection;
        if (conn != null) {
            disconnectQuietly(conn);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    /* ====================================================================== */
    /* 5. Install downloaded APK (UI thread)                                  */
    /* ====================================================================== */

    @PluginMethod
    public void installUpdate(final PluginCall call) {
        final String filePath = call.getString("filePath");
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (filePath == null || filePath.trim().isEmpty()) {
                        call.resolve(errorResult("安装包路径为空，请先下载更新"));
                        return;
                    }
                    File cacheDir = getContext().getCacheDir().getCanonicalFile();
                    File apkFile = new File(filePath).getCanonicalFile();
                    String cachePrefix = cacheDir.getPath() + File.separator;
                    if (!apkFile.getPath().startsWith(cachePrefix)) {
                        call.resolve(errorResult("安装包路径不合法"));
                        return;
                    }
                    if (!apkFile.isFile() || apkFile.length() <= 0L
                        || !apkFile.getName().toLowerCase(Locale.ROOT).endsWith(".apk")) {
                        call.resolve(errorResult("安装包文件不存在或已失效，请重新下载"));
                        return;
                    }
                    if (!canRequestInstall()) {
                        JSObject ret = new JSObject();
                        ret.put("ok", false);
                        ret.put("needPermission", true);
                        ret.put("error", "请允许安装未知应用后重试");
                        call.resolve(ret);
                        return;
                    }
                    Uri uri = FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        apkFile);
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(uri, APK_MIME);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    getContext().startActivity(intent);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.resolve(errorResult("无法打开系统安装器：" + messageOf(e)));
                }
            }
        });
    }

    /* ====================================================================== */
    /* 6. Open unknown-apps install permission settings                       */
    /* ====================================================================== */

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Context ctx = getContext();
                    Intent intent;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + ctx.getPackageName()));
                    } else {
                        intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
                    }
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(intent);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.resolve(errorResult("无法打开系统设置：" + messageOf(e)));
                }
            }
        });
    }

    /* ====================================================================== */
    /* Helpers                                                                */
    /* ====================================================================== */

    private boolean canRequestInstall() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return true;
        }
        Context ctx = getContext();
        try {
            // Context.canRequestPackageInstalls() (API 26+); invoked reflectively so
            // compilation also succeeds against stripped SDK stubs that omit it.
            java.lang.reflect.Method m = Context.class.getMethod("canRequestPackageInstalls");
            Object v = m.invoke(ctx);
            return !(v instanceof Boolean) || (Boolean) v;
        } catch (Exception ignored) {
            // Fallback to AppOpsManager OPSTR_REQUEST_INSTALL_PACKAGES check below
        }
        try {
            android.app.AppOpsManager ops = (android.app.AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            if (ops == null) return true;
            java.lang.reflect.Method checkMethod = null;
            for (java.lang.reflect.Method m : ops.getClass().getMethods()) {
                if (m.getName().equals("checkOpNoThrow") && m.getParameterTypes().length == 3
                    && m.getParameterTypes()[0] == String.class) {
                    checkMethod = m;
                    break;
                }
            }
            if (checkMethod != null) {
                String op = "android:request_install_packages";
                try {
                    java.lang.reflect.Field f = android.app.AppOpsManager.class.getField("OPSTR_REQUEST_INSTALL_PACKAGES");
                    op = String.valueOf(f.get(null));
                } catch (Exception ignoredField) {
                    // keep literal op string
                }
                Object mode = checkMethod.invoke(ops, op, android.os.Process.myUid(), ctx.getPackageName());
                return !(mode instanceof Integer) || (Integer) mode == 0; // AppOpsManager.MODE_ALLOWED
            }
        } catch (Exception ignored) {
            // Best-effort fallback: let system installer surface permission denial
        }
        return true;
    }

    @SuppressWarnings("deprecation")
    private static long getLegacyVersionCode(PackageInfo pi) {
        return pi.versionCode;
    }

    private void notifyDownloadProgress(int percent, long downloadedBytes, long totalBytes) {
        JSObject data = new JSObject();
        data.put("percent", Math.max(0, Math.min(100, percent)));
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        data.put("state", "downloading");
        notifyListeners("updateProgress", data, true);
    }

    private HttpTextResult fetchText(String url, String allowedExtraHost, boolean allowHttp,
                                     boolean feedPolicy, int maxBytes) throws Exception {
        OpenedConnection opened = openSafeConnection(url, allowedExtraHost, allowHttp, feedPolicy,
            CONNECT_TIMEOUT_MS, READ_TIMEOUT_MS);
        HttpURLConnection conn = opened.connection;
        InputStream in = null;
        try {
            int status = conn.getResponseCode();
            in = status >= 200 && status < 300 ? conn.getInputStream() : conn.getErrorStream();
            String body = in != null ? AppUpdateCore.readUtf8Limited(in, maxBytes) : "";
            return new HttpTextResult(status, body, conn.getURL().toString());
        } finally {
            closeQuietly(in);
            disconnectQuietly(conn);
        }
    }

    /**
     * Opens a connection with manual redirect handling so every hop is validated
     * against the URL policy (prevents redirect-to-http or redirect-to-LAN SSRF).
     */
    private OpenedConnection openSafeConnection(String initialUrl, String allowedExtraHost, boolean allowHttp,
                                                boolean feedPolicy, int connectTimeoutMs, int readTimeoutMs)
        throws Exception {
        String current = initialUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            boolean safe = feedPolicy
                ? AppUpdateCore.isSafeFeedUrl(current, allowHttp)
                : AppUpdateCore.isSafeDownloadUrl(current, allowedExtraHost, allowHttp);
            if (!safe) throw new IOException("请求地址未通过安全校验");
            URL url = new URL(current);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept", "*/*");
            int status = conn.getResponseCode();
            if (status >= 300 && status < 400) {
                String location = conn.getHeaderField("Location");
                String hopUrl = conn.getURL() != null ? conn.getURL().toString() : current;
                disconnectQuietly(conn);
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("服务器重定向响应缺少 Location");
                }
                current = new URL(new URL(hopUrl), location.trim()).toString();
                continue;
            }
            return new OpenedConnection(conn, conn.getURL() != null ? conn.getURL().toString() : current);
        }
        throw new IOException("重定向次数过多");
    }

    private static long usableSpace(File dir) {
        try {
            StatFs stat = new StatFs(dir.getAbsolutePath());
            return stat.getAvailableBytes();
        } catch (Exception e) {
            return dir.getUsableSpace();
        }
    }

    private static long safeDouble(long value) {
        if (value > Long.MAX_VALUE / 2L) return Long.MAX_VALUE;
        return value * 2L;
    }

    private static String normalizeSha256(String raw) {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.ROOT);
        return s.matches("[0-9a-f]{64}") ? s : "";
    }

    private static String safeFileToken(String raw) {
        if (raw == null) return "";
        String s = raw.trim().replaceAll("[^0-9A-Za-z._-]", "_");
        if (s.length() > 64) s = s.substring(0, 64);
        return s.replace("..", "_");
    }

    private static String extractVersionFromApkName(String url) {
        try {
            String path = new URL(url).getPath();
            String name = path.substring(path.lastIndexOf('/') + 1);
            if (name.startsWith("JIZURA-android-") && name.endsWith(".apk")) {
                return name.substring("JIZURA-android-".length(), name.length() - 4);
            }
        } catch (Exception ignored) {
            // ignore
        }
        return "";
    }

    private static String sha256Hex(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        InputStream in = null;
        try {
            in = new BufferedInputStream(new FileInputStream(file));
            byte[] buf = new byte[BUFFER_SIZE];
            int n;
            while ((n = in.read(buf)) != -1) {
                if (n > 0) md.update(buf, 0, n);
            }
        } finally {
            closeQuietly(in);
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(Character.forDigit((b >> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    private static String friendlyNetworkMessage(Throwable e) {
        String msg = messageOf(e);
        if (msg.contains("timed out") || msg.contains("timeout")) return "网络连接超时，请检查网络后重试";
        if (msg.contains("UnknownHost")) return "无法连接更新服务器，请检查网络后重试";
        if (msg.contains("SSL") || msg.contains("CertPath")) return "安全证书校验失败，请检查网络环境";
        return msg;
    }

    private static String messageOf(Throwable e) {
        if (e == null) return "未知错误";
        String m = e.getMessage();
        return (m == null || m.isEmpty()) ? e.toString() : m;
    }

    private static JSObject errorResult(String message) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("error", (message == null || message.isEmpty()) ? "未知错误" : message);
        return ret;
    }

    private static void closeQuietly(Closeable c) {
        if (c != null) {
            try {
                c.close();
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    private static void disconnectQuietly(HttpURLConnection conn) {
        if (conn != null) {
            try {
                conn.disconnect();
            } catch (Exception ignored) {
                // ignore
            }
        }
    }
}

