package com.jizura.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * JizuraSaver —— JIZURA 安卓端「真实保存落点」原生插件（Capacitor 6）。
 *
 * <p>背景：WebView 里 blob: URL 的 {@code <a download>} 在 Android 上没有下载处理器，
 * 点一下什么都不写，却返回成功 —— 用户「已保存」却找不到文件。本插件在原生层提供两个
 * **确实会落盘**的保存落点，替换掉失效的三级保存链兜底。</p>
 *
 * <p>两个方法（接口契约，字段名不可改）：</p>
 * <ul>
 *   <li>{@link #saveToMovies(PluginCall)} —— 插入 MediaStore 视频库，相册/图库可见；</li>
 *   <li>{@link #pickAndSave(PluginCall)} —— SAF {@code ACTION_CREATE_DOCUMENT} 让用户自选位置与文件名。</li>
 * </ul>
 *
 * <p>统一返回 {@code { ok, uri?, displayPath?, cancelled?, error? }}，**不抛 reject**：
 * 无论成功失败都 {@code resolve}，让 JS 侧统一读 {@code result.ok} 判断，符合契约里
 * 「error 是返回对象的一个字段」的设计。</p>
 *
 * <p>线程模型：Capacitor 的 {@code @PluginMethod} 运行在后台的 {@code CapacitorPlugins}
 * HandlerThread，故 {@link #saveToMovies} 内的流拷贝不会阻塞主线程；但 {@link ActivityCallback}
 * 回调运行在主线程，故 {@link #pickAndSaveResult} 把实际拷贝再转投到后台线程，避免大视频 ANR。</p>
 */
@CapacitorPlugin(name = "JizuraSaver")
public class JizuraSaverPlugin extends Plugin {

    /** 默认 MIME（导出产物为 MP4）。 */
    private static final String DEFAULT_MIME = "video/mp4";

    /** 相册内的子目录名（Movies/JIZURA）。 */
    private static final String MOVIES_SUBDIR = "JIZURA";

    /** 流式拷贝缓冲区大小（64KB，兼顾内存与吞吐）。 */
    private static final int COPY_BUFFER_SIZE = 64 * 1024;

    /* ====================================================================== */
    /* 方法 1：保存到相册（MediaStore）                                        */
    /* ====================================================================== */

    /**
     * 把 {@code sourceUri} 指向的文件插入系统视频库，使相册/图库可见。
     *
     * @param call 需含 {@code sourceUri}（file:// 或 content://）、{@code fileName}、{@code mime}
     */
    @PluginMethod
    public void saveToMovies(PluginCall call) {
        final String sourceUriStr = call.getString("sourceUri");
        final String fileName = sanitizeFileName(call.getString("fileName"));
        final String mime = normalizeMime(call.getString("mime"));

        if (sourceUriStr == null || sourceUriStr.trim().isEmpty()) {
            call.resolve(errorResult("sourceUri 不能为空"));
            return;
        }

        try {
            final Uri sourceUri = Uri.parse(sourceUriStr);
            final JSObject ret;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // API 29+：走 MediaStore，RELATIVE_PATH=Movies/JIZURA，无需存储权限
                ret = saveToMoviesViaMediaStore(sourceUri, fileName, mime);
            } else {
                // API ≤28：写公共 Movies/JIZURA 目录 + MediaScanner 通知媒体库
                ret = saveToMoviesViaPublicDir(sourceUri, fileName, mime);
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.resolve(errorResult(messageOf(e)));
        }
    }

    /**
     * API 29+ 路径：以 IS_PENDING=1 插入 → 流拷贝 → 清 IS_PENDING=0。
     * 任一步失败都会删除那条半成品记录（回滚），避免相册出现 0 字节/损坏条目。
     */
    private JSObject saveToMoviesViaMediaStore(Uri sourceUri, String fileName, String mime) throws IOException {
        final Context ctx = getContext();
        final ContentResolver resolver = ctx.getContentResolver();

        final ContentValues values = new ContentValues();
        values.put(MediaStore.Video.Media.DISPLAY_NAME, fileName);
        values.put(MediaStore.Video.Media.MIME_TYPE, mime);
        values.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/" + MOVIES_SUBDIR);
        // ★ 先置 pending：拷贝完成前对相册/其他应用不可见
        values.put(MediaStore.Video.Media.IS_PENDING, 1);

        final Uri collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        final Uri itemUri = resolver.insert(collection, values);
        if (itemUri == null) {
            throw new IOException("MediaStore 插入失败（insert 返回 null）");
        }

        try {
            final OutputStream out = resolver.openOutputStream(itemUri);
            if (out == null) {
                throw new IOException("无法打开 MediaStore 输出流：" + itemUri);
            }
            try {
                copy(sourceUri, out);
                out.flush();
            } finally {
                closeQuietly(out);
            }

            // ★ 清 IS_PENDING → 该视频正式对相册可见
            final ContentValues done = new ContentValues();
            done.put(MediaStore.Video.Media.IS_PENDING, 0);
            resolver.update(itemUri, done, null, null);
        } catch (Exception e) {
            // ★ 失败回滚：删除这条 pending 记录（原始异常更优先，回滚异常忽略）
            try {
                resolver.delete(itemUri, null, null);
            } catch (Exception ignore) {
                // 回滚失败只能忽略
            }
            if (e instanceof IOException) {
                throw (IOException) e;
            }
            throw new IOException(messageOf(e));
        }

        final JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("uri", itemUri.toString());
        ret.put("displayPath", "相册/" + MOVIES_SUBDIR + "/" + fileName);
        return ret;
    }

    /**
     * API ≤28 路径：写入 {@code Environment.getExternalStoragePublicDirectory(Movies)/JIZURA/}，
     * 再 {@code MediaScannerConnection.scanFile} 通知媒体库（否则相册看不到）。
     * 需要 WRITE_EXTERNAL_STORAGE —— AndroidManifest 已声明 {@code maxSdkVersion=28}。
     */
    @SuppressWarnings("deprecation")
    private JSObject saveToMoviesViaPublicDir(Uri sourceUri, String fileName, String mime) throws IOException {
        final Context ctx = getContext();
        final File moviesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES);
        final File jizuraDir = new File(moviesDir, MOVIES_SUBDIR);
        if (!jizuraDir.exists() && !jizuraDir.mkdirs()) {
            throw new IOException("无法创建目录：" + jizuraDir.getAbsolutePath());
        }

        // 同名文件自动加序号，绝不覆盖用户已有文件
        final File outFile = uniqueFile(jizuraDir, fileName);
        final FileOutputStream fos = new FileOutputStream(outFile);
        try {
            copy(sourceUri, fos);
            fos.flush();
        } finally {
            closeQuietly(fos);
        }

        // ★ 通知媒体库扫描，否则相册里看不到（API ≤28 必需）
        MediaScannerConnection.scanFile(
                ctx,
                new String[] { outFile.getAbsolutePath() },
                new String[] { mime },
                null);

        final JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("uri", Uri.fromFile(outFile).toString());
        ret.put("displayPath", "相册/" + MOVIES_SUBDIR + "/" + outFile.getName());
        return ret;
    }

    /* ====================================================================== */
    /* 方法 2：SAF 自选位置保存（ACTION_CREATE_DOCUMENT）                      */
    /* ====================================================================== */

    /**
     * 弹出系统「另存为」界面，让用户自选保存位置与文件名，再把内容流拷进去。
     *
     * @param call 需含 {@code sourceUri}、{@code fileName}、{@code mime}
     */
    @PluginMethod
    public void pickAndSave(PluginCall call) {
        final String sourceUriStr = call.getString("sourceUri");
        if (sourceUriStr == null || sourceUriStr.trim().isEmpty()) {
            call.resolve(errorResult("sourceUri 不能为空"));
            return;
        }
        final String fileName = sanitizeFileName(call.getString("fileName"));
        final String mime = normalizeMime(call.getString("mime"));

        try {
            final Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime);
            // 预填文件名（用户仍可修改）
            intent.putExtra(Intent.EXTRA_TITLE, fileName);
            // Capacitor 会保存当前 call，并在 pickAndSaveResult 里原样交回（含 sourceUri 等参数）
            startActivityForResult(call, intent, "pickAndSaveResult");
        } catch (ActivityNotFoundException e) {
            call.resolve(errorResult("系统没有可用的「另存为」界面：" + messageOf(e)));
        } catch (Exception e) {
            call.resolve(errorResult(messageOf(e)));
        }
    }

    /**
     * {@link #pickAndSave(PluginCall)} 的 Activity 结果回调（运行在主线程）。
     * 用户按返回键 → {@code { ok:false, cancelled:true }}（**不是错误**）。
     */
    @ActivityCallback
    private void pickAndSaveResult(final PluginCall call, ActivityResult result) {
        if (call == null) {
            // 极端情况（进程被回收导致调用失效），无处可回传，直接放弃
            return;
        }

        // ★ 用户取消（返回键 / 取消按钮）—— 不是错误
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            call.resolve(cancelledResult());
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(errorResult("SAF 返回码异常：" + result.getResultCode()));
            return;
        }

        final Intent data = result.getData();
        final Uri targetUri = (data != null) ? data.getData() : null;
        if (targetUri == null) {
            // 没拿到目标 URI：不同 ROM 行为差异，统一视作取消而非错误
            call.resolve(cancelledResult());
            return;
        }

        final String sourceUriStr = call.getString("sourceUri");
        final String fileName = sanitizeFileName(call.getString("fileName"));
        final String mime = normalizeMime(call.getString("mime"));

        // ★ 回调在主线程：流拷贝必须转投后台线程，否则大视频会 ANR
        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                copyToSafTarget(call, sourceUriStr, fileName, mime, targetUri);
            }
        });
    }

    /** 后台线程：把来源内容流式拷贝到 SAF 返回的目标 URI。 */
    private void copyToSafTarget(PluginCall call, String sourceUriStr, String fileName, String mime, Uri targetUri) {
        if (sourceUriStr == null || sourceUriStr.trim().isEmpty()) {
            call.resolve(errorResult("sourceUri 不能为空"));
            return;
        }
        final ContentResolver resolver = getContext().getContentResolver();
        try {
            final Uri sourceUri = Uri.parse(sourceUriStr);
            final OutputStream out = resolver.openOutputStream(targetUri, "w");
            if (out == null) {
                throw new IOException("无法打开目标输出流：" + targetUri);
            }
            try {
                copy(sourceUri, out);
                out.flush();
            } finally {
                closeQuietly(out);
            }

            final JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", targetUri.toString());
            ret.put("displayPath", resolveDisplayPath(targetUri, fileName));
            call.resolve(ret);
        } catch (Exception e) {
            // ★ 写失败：删除刚创建/写坏的目标文档，避免留下损坏文件（部分 SAF 提供方不允许删除，忽略）
            try {
                resolver.delete(targetUri, null, null);
            } catch (Exception ignore) {
                // 忽略
            }
            call.resolve(errorResult(messageOf(e)));
        }
    }

    /**
     * 尽量把 SAF 目标 URI 解析成人类可读路径；解析不到也给兜底文案（**绝不返回 null**）。
     *
     * <p>解析顺序：① {@link DocumentsContract#getDocumentId(Uri)} 的 documentId
     * （形如 {@code primary:Movies/JIZURA/xxx.mp4} 或 {@code raw:/storage/...}）；
     * ② 查询 {@link OpenableColumns#DISPLAY_NAME} 拿真实文件名；③ 兜底「所选位置/xxx.mp4」。</p>
     */
    private String resolveDisplayPath(Uri uri, String fallbackName) {
        String displayName = fallbackName;
        String documentId = null;

        // ① 取 documentId（仅 document URI 有）
        try {
            if (DocumentsContract.isDocumentUri(getContext(), uri)) {
                documentId = DocumentsContract.getDocumentId(uri);
            }
        } catch (Exception ignore) {
            // 非 document URI 时忽略，直接走 DISPLAY_NAME
        }

        // ② 查询真实显示名
        Cursor cursor = null;
        try {
            cursor = getContext()
                    .getContentResolver()
                    .query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                final int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    final String dn = cursor.getString(idx);
                    if (dn != null && !dn.isEmpty()) {
                        displayName = dn;
                    }
                }
            }
        } catch (Exception ignore) {
            // 查询失败：沿用兜底名
        } finally {
            closeQuietly(cursor);
        }

        // ③ 解析 documentId → 可读路径
        if (documentId != null && !documentId.isEmpty()) {
            if (documentId.startsWith("raw:")) {
                return humanize(documentId.substring("raw:".length()));
            }
            final int colon = documentId.indexOf(':');
            if (colon >= 0) {
                final String volume = documentId.substring(0, colon);
                final String relative = documentId.substring(colon + 1);
                if ("primary".equalsIgnoreCase(volume)) {
                    return humanize("内部存储/" + relative);
                }
                // 形如 "XXXX-XXXX:Movies/..." 的可移动存储（SD 卡）
                return humanize("存储卡 " + volume + "/" + relative);
            }
            return humanize(documentId);
        }

        // ④ 兜底文案（契约要求：不要返回 null）
        if (displayName != null && !displayName.isEmpty()) {
            return "所选位置/" + displayName;
        }
        return "所选位置";
    }

    /** 把英文公共目录名换成中文友好名（仅做展示用，不影响真实路径）。 */
    private String humanize(String path) {
        if (path == null || path.isEmpty()) {
            return "所选位置";
        }
        String p = path;
        p = p.replaceAll("(^|/)Movies/", "$1视频/");
        p = p.replaceAll("(^|/)Download/", "$1下载/");
        p = p.replaceAll("(^|/)Pictures/", "$1图片/");
        p = p.replaceAll("(^|/)DCIM/", "$1相机/");
        return p;
    }

    /* ====================================================================== */
    /* 流式拷贝与来源读取                                                      */
    /* ====================================================================== */

    /** 流式拷贝（8KB~64KB buffer），**不把整个视频读进内存**。 */
    private void copy(Uri sourceUri, OutputStream out) throws IOException {
        final InputStream in = openSourceInput(sourceUri);
        try {
            final byte[] buffer = new byte[COPY_BUFFER_SIZE];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
        } finally {
            closeQuietly(in);
        }
    }

    /**
     * 打开来源输入流：统一先试 {@code ContentResolver.openInputStream}
     * （file:// 与 content:// 通吃）；若对 file:// 失败，用 {@code new FileInputStream(path)} 兜底。
     */
    private InputStream openSourceInput(Uri sourceUri) throws IOException {
        try {
            final InputStream in = getContext().getContentResolver().openInputStream(sourceUri);
            if (in != null) {
                return in;
            }
        } catch (Exception ignore) {
            // 落到下面的 file:// 兜底
        }
        // ★ 兜底：openInputStream 对 file:// 失败时，直接读文件
        if ("file".equals(sourceUri.getScheme()) && sourceUri.getPath() != null) {
            return new FileInputStream(sourceUri.getPath());
        }
        // 最后兜底：URI 的 path 若指向真实文件
        final String path = sourceUri.getPath();
        if (path != null && new File(path).exists()) {
            return new FileInputStream(path);
        }
        throw new IOException("无法打开来源 URI：" + sourceUri);
    }

    /* ====================================================================== */
    /* 小工具                                                                  */
    /* ====================================================================== */

    /** 清洗文件名：空则给默认名；去掉路径分隔符与常见非法字符，防目录穿越。 */
    private String sanitizeFileName(String rawName) {
        String name = (rawName == null) ? "" : rawName.trim();
        if (name.isEmpty()) {
            name = "JIZURA_" + System.currentTimeMillis() + ".mp4";
        }
        name = name.replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]", "_");
        name = name.replace("..", "_");
        if (name.startsWith(".")) {
            name = "_" + name;
        }
        return name;
    }

    /** MIME 归一化：空则回退 video/mp4。 */
    private String normalizeMime(String mime) {
        if (mime == null || mime.trim().isEmpty()) {
            return DEFAULT_MIME;
        }
        return mime.trim();
    }

    /** 若目标目录已有同名文件，追加 _1/_2… 序号，避免覆盖。 */
    private File uniqueFile(File dir, String fileName) {
        File candidate = new File(dir, fileName);
        if (!candidate.exists()) {
            return candidate;
        }
        String base = fileName;
        String ext = "";
        final int dot = fileName.lastIndexOf('.');
        if (dot > 0) {
            base = fileName.substring(0, dot);
            ext = fileName.substring(dot);
        }
        int i = 1;
        while (candidate.exists()) {
            candidate = new File(dir, base + "_" + i + ext);
            i++;
        }
        return candidate;
    }

    /** 失败返回对象：{ ok:false, error }。 */
    private JSObject errorResult(String message) {
        final JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("error", (message == null || message.isEmpty()) ? "未知错误" : message);
        return ret;
    }

    /** 取消返回对象：{ ok:false, cancelled:true }（不是错误）。 */
    private JSObject cancelledResult() {
        final JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("cancelled", true);
        return ret;
    }

    /** 取异常的可读消息（null 安全）。 */
    private static String messageOf(Throwable e) {
        if (e == null) {
            return "未知错误";
        }
        final String m = e.getMessage();
        return (m == null || m.isEmpty()) ? e.toString() : m;
    }

    /** 静默关闭（null 安全）。 */
    private static void closeQuietly(Closeable c) {
        if (c != null) {
            try {
                c.close();
            } catch (IOException ignore) {
                // 忽略关闭异常
            }
        }
    }
}
