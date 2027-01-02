package com.jizura.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Queue;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * JizuraAsr —— 安卓端本地语音识别字幕（SenseVoice + sherpa-onnx）。
 *
 * 模型不随 APK 捆绑：通过 importModelZip() / importModelDir() 导入到应用私有目录
 * {@code filesDir/sensevoice/}（直接包含 model.int8.onnx 与 tokens.txt）。
 * 文件通过系统 SAF 选择器取得 content:// URI，直接交给 MediaExtractor；
 * 音频在设备本地解码 / 推理，不上传。
 */
@CapacitorPlugin(name = "JizuraAsr")
public class JizuraAsrPlugin extends Plugin {
    private static final String MODEL_DIR = "sensevoice";
    private static final String MODEL_FILE = "model.int8.onnx";
    private static final String TOKENS_FILE = "tokens.txt";
    private static final long MIN_MODEL_BYTES = 50L * 1024L * 1024L;
    private static final long MIN_TOKENS_BYTES = 10L * 1024L;

    private final AtomicBoolean importInProgress = new AtomicBoolean(false);

    private ModelPackageInstaller.SpaceProvider statFsSpaceProvider() {
        return new ModelPackageInstaller.SpaceProvider() {
            @Override
            public long getUsableSpace(File dir) {
                File probe = dir;
                while (probe != null && !probe.exists()) probe = probe.getParentFile();
                if (probe == null) return 0L;
                StatFs stat = new StatFs(probe.getAbsolutePath());
                return stat.getAvailableBytes();
            }
        };
    }

    private void notifyProgress(PluginCall call, int percent, String stage) {
        if (call == null) return;
        JSObject data = new JSObject();
        data.put("percent", Math.max(0, Math.min(100, percent)));
        data.put("stage", stage);
        notifyListeners("asrProgress", data, true);
    }

    /**
     * 打开系统文件选择器。
     *
     * <p>WebView 的 {@code <input type="file">} 只给 JS 一个 blob: URL，
     * Android MediaExtractor 无法读取该协议，真机会报
     * {@code Failed to instantiate extractor}。这里由原生层返回
     * SAF 的 content:// URI，避免把音频经 JSBridge 或 blob 转交。</p>
     */
    @PluginMethod
    public void pickAudio(final PluginCall call) {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "audio/*", "video/*" });
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(call, intent, "pickAudioResult");
        } catch (Exception e) {
            call.resolve(error(e));
        }
    }

    @ActivityCallback
    private void pickAudioResult(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null
                || result.getData().getData() == null) {
            call.resolve(error(new IOException("文件选择器没有返回可用文件")));
            return;
        }
        Uri uri = result.getData().getData();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("uri", uri.toString());
        ret.put("name", displayName(uri));
        call.resolve(ret);
    }

    private String displayName(Uri uri) {
        Cursor cursor = null;
        try {
            cursor = getContext().getContentResolver().query(
                uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) {
                    String name = cursor.getString(index);
                    if (name != null && !name.isEmpty()) return name;
                }
            }
        } catch (Exception ignored) {
            // 某些 SAF 提供方不支持查询，下面用 URI 末段兜底。
        } finally {
            if (cursor != null) cursor.close();
        }
        String last = uri.getLastPathSegment();
        return last == null || last.isEmpty() ? "所选音频" : last;
    }

    @PluginMethod
    public void ensureModel(final PluginCall call) {
        new Thread(() -> {
            try {
                File dir = modelDir();
                File model = new File(dir, MODEL_FILE);
                File tokens = new File(dir, TOKENS_FILE);
                boolean ok = isModelReady(model, tokens);
                JSObject ret = new JSObject();
                ret.put("ok", ok);
                ret.put("installed", ok);
                ret.put("dir", dir.getAbsolutePath());
                ret.put("modelBytes", model.isFile() ? model.length() : 0);
                ret.put("tokensBytes", tokens.isFile() ? tokens.length() : 0);
                ret.put("bytes", ok ? model.length() + tokens.length() : 0);
                ret.put("freeBytes", freeBytes(dir));
                if (!ok) ret.put("error", "尚未安装语音模型");
                call.resolve(ret);
            } catch (Exception e) {
                call.resolve(error(e));
            }
        }).start();
    }

    @PluginMethod
    public void modelStatus(final PluginCall call) {
        new Thread(() -> {
            try {
                File dir = modelDir();
                File model = new File(dir, MODEL_FILE);
                File tokens = new File(dir, TOKENS_FILE);
                boolean ok = isModelReady(model, tokens);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("installed", ok);
                ret.put("modelBytes", model.isFile() ? model.length() : 0);
                ret.put("tokensBytes", tokens.isFile() ? tokens.length() : 0);
                ret.put("freeBytes", freeBytes(dir));
                call.resolve(ret);
            } catch (Exception e) {
                call.resolve(error(e));
            }
        }).start();
    }

    @PluginMethod
    public void importModelZip(final PluginCall call) {
        String uri = call.getString("uri");
        if (uri != null && !uri.trim().isEmpty()) {
            importZipAsync(call, Uri.parse(uri.trim()));
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
                "application/zip", "application/x-zip-compressed", "application/octet-stream"
            });
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(call, intent, "importModelZipResult");
        } catch (Exception firstError) {
            try {
                Intent fallback = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                fallback.addCategory(Intent.CATEGORY_OPENABLE);
                fallback.setType("*/*");
                fallback.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(call, fallback, "importModelZipResult");
            } catch (Exception e) {
                call.resolve(error(e));
            }
        }
    }

    @ActivityCallback
    private void importModelZipResult(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            call.resolve(cancelled());
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null
                || result.getData().getData() == null) {
            call.resolve(error(new IOException("未选择有效的模型压缩包")));
            return;
        }
        importZipAsync(call, result.getData().getData());
    }

    private void importZipAsync(final PluginCall call, final Uri uri) {
        if (!importInProgress.compareAndSet(false, true)) {
            call.resolve(error(new IllegalStateException("已有模型导入任务正在进行，请稍候")));
            return;
        }
        notifyProgress(call, 1, "导入模型...");
        new Thread(() -> {
            try {
                InputStream in = getContext().getContentResolver().openInputStream(uri);
                if (in == null) throw new IOException("无法读取所选模型包（content:// 打开失败）");
                File target = modelDir();
                File tempParent = target.getParentFile();
                ModelPackageInstaller.InstallResult result = ModelPackageInstaller.installZip(
                    in, target, tempParent,
                    ModelPackageInstaller.DEFAULT_MAX_ENTRY_BYTES,
                    ModelPackageInstaller.DEFAULT_MAX_TOTAL_BYTES,
                    statFsSpaceProvider(),
                    (percent, stage) -> notifyProgress(call, percent,
                        stage == null || stage.isEmpty() ? "导入模型..." : "导入模型... " + stage));
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("bytes", result.totalBytes);
                ret.put("message", result.message);
                call.resolve(ret);
            } catch (Throwable e) {
                call.resolve(error(e));
            } finally {
                importInProgress.set(false);
            }
        }).start();
    }

    @PluginMethod
    public void importModelDir(final PluginCall call) {
        String uri = call.getString("uri");
        if (uri != null && !uri.trim().isEmpty()) {
            importDirAsync(call, Uri.parse(uri.trim()));
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
            startActivityForResult(call, intent, "importModelDirResult");
        } catch (Exception e) {
            call.resolve(error(e));
        }
    }

    @ActivityCallback
    private void importModelDirResult(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            call.resolve(cancelled());
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null
                || result.getData().getData() == null) {
            call.resolve(error(new IOException("未选择有效的模型文件夹")));
            return;
        }
        importDirAsync(call, result.getData().getData());
    }

    private void importDirAsync(final PluginCall call, final Uri treeUri) {
        if (!importInProgress.compareAndSet(false, true)) {
            call.resolve(error(new IllegalStateException("已有模型导入任务正在进行，请稍候")));
            return;
        }
        notifyProgress(call, 1, "扫描模型文件夹...");
        new Thread(() -> {
            File tempDir = null;
            try {
                File filesDir = getContext().getFilesDir();
                tempDir = new File(filesDir, ".import-src-" + System.currentTimeMillis());
                if (!tempDir.mkdirs() && !tempDir.isDirectory()) {
                    throw new IOException("无法创建模型导入临时目录");
                }
                copyTreeModelToLocal(treeUri, tempDir, call);
                File target = modelDir();
                ModelPackageInstaller.InstallResult result = ModelPackageInstaller.installDirectory(
                    tempDir, target, target.getParentFile(),
                    ModelPackageInstaller.DEFAULT_MAX_ENTRY_BYTES,
                    ModelPackageInstaller.DEFAULT_MAX_TOTAL_BYTES,
                    statFsSpaceProvider(),
                    (percent, stage) -> notifyProgress(call, percent,
                        stage == null || stage.isEmpty() ? "导入模型文件夹..." : "导入模型... " + stage));
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("bytes", result.totalBytes);
                ret.put("message", result.message);
                call.resolve(ret);
            } catch (Throwable e) {
                call.resolve(error(e));
            } finally {
                importInProgress.set(false);
                deleteRecursively(tempDir);
            }
        }).start();
    }

    @PluginMethod
    public void deleteModel(final PluginCall call) {
        new Thread(() -> {
            try {
                boolean ok = ModelPackageInstaller.deleteInstalledModel(modelDir());
                if (!ok) {
                    call.resolve(error(new IOException("部分模型文件正在占用或无法删除，请稍后重试")));
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.resolve(error(e));
            }
        }).start();
    }

    /**
     * 纯框架 API（DocumentsContract + ContentResolver）遍历 SAF 目录树，
     * 把 model.int8.onnx / tokens.txt / manifest.json 复制到本地临时目录，零额外依赖。
     */
    private void copyTreeModelToLocal(Uri treeUri, File destRoot, PluginCall call) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        Uri rootDocUri;
        try {
            if (DocumentsContract.isTreeUri(treeUri)) {
                String docId = DocumentsContract.getTreeDocumentId(treeUri);
                rootDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            } else {
                rootDocUri = treeUri;
            }
        } catch (Exception e) {
            rootDocUri = treeUri;
        }

        // 广度优先遍历目录树（限制深度 8 层），收集候选文件（名称 -> uri）
        Map<String, Uri> found = new HashMap<>();
        Set<String> visitedDocIds = new HashSet<>();
        Queue<DirNode> queue = new LinkedList<>();
        String rootDocId = safeDocumentId(rootDocUri, treeUri);
        queue.offer(new DirNode(rootDocUri, rootDocId, 0));
        visitedDocIds.add(rootDocId != null ? rootDocId : rootDocUri.toString());

        while (!queue.isEmpty()) {
            DirNode node = queue.poll();
            if (node.depth > 8) continue;
            Uri childrenUri = null;
            String docId = node.documentId != null ? node.documentId : safeDocumentId(node.uri, treeUri);
            if (docId != null) {
                try {
                    childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
                } catch (Exception ignored) {
                    childrenUri = null;
                }
            }
            if (childrenUri == null) continue;
            Cursor cursor = null;
            try {
                cursor = resolver.query(childrenUri, new String[] {
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE
                }, null, null, null);
                if (cursor == null) continue;
                while (cursor.moveToNext()) {
                    String childDocId = cursor.getString(0);
                    String displayName = cursor.getString(1);
                    String mime = cursor.getString(2);
                    if (displayName == null || childDocId == null) continue;
                    Uri childUri;
                    try {
                        childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId);
                    } catch (Exception ex) {
                        continue;
                    }
                    boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                    if (isDir) {
                        String key = visitedKey(childDocId, childUri);
                        if (node.depth < 8 && !visitedDocIds.contains(key)) {
                            visitedDocIds.add(key);
                            queue.offer(new DirNode(childUri, childDocId, node.depth + 1));
                        }
                    } else if (MODEL_FILE.equals(displayName) || TOKENS_FILE.equals(displayName)
                        || "manifest.json".equals(displayName)) {
                        // 同名文件优先保留离根目录更近的副本（广度优先天然先遇到上层）
                        if (!found.containsKey(displayName)) found.put(displayName, childUri);
                    }
                }
            } finally {
                if (cursor != null) cursor.close();
            }
        }

        Uri modelUri = found.get(MODEL_FILE);
        Uri tokensUri = found.get(TOKENS_FILE);
        if (modelUri == null || tokensUri == null) {
            throw new IOException("所选文件夹内未找到 " + MODEL_FILE + " 和 " + TOKENS_FILE
                + "（请确认选中模型所在文件夹或其上一级目录）");
        }
        notifyProgress(call, 10, "导入模型... 复制权重");
        copyUriToFile(modelUri, new File(destRoot, MODEL_FILE), call, 10, 55);
        notifyProgress(call, 58, "导入模型... 复制词表");
        copyUriToFile(tokensUri, new File(destRoot, TOKENS_FILE), call, 58, 78);
        Uri manifestUri = found.get("manifest.json");
        if (manifestUri != null) {
            try {
                copyUriToFile(manifestUri, new File(destRoot, "manifest.json"), call, 78, 80);
            } catch (Exception ignored) {
                // 非必需元数据读取失败时按无清单包走体积校验
            }
        }
    }

    private static final class DirNode {
        final Uri uri;
        final String documentId;
        final int depth;

        DirNode(Uri uri, String documentId, int depth) {
            this.uri = uri;
            this.documentId = documentId;
            this.depth = depth;
        }
    }

    private static String visitedKey(String docId, Uri fallback) {
        return docId != null ? docId : fallback.toString();
    }

    private String safeDocumentId(Uri docUri, Uri treeUri) {
        try {
            if (DocumentsContract.isDocumentUri(getContext(), docUri)) return DocumentsContract.getDocumentId(docUri);
        } catch (Exception ignored) {
            // 忽略非法 document uri
        }
        return docUri.getLastPathSegment();
    }

    private void copyUriToFile(Uri uri, File dest, PluginCall call, int fromPercent, int toPercent)
        throws IOException {
        long copied = 0L;
        long lastNotify = System.currentTimeMillis();
        InputStream raw = getContext().getContentResolver().openInputStream(uri);
        if (raw == null) throw new IOException("无法读取所选文件：" + uri);
        try (InputStream in = new java.io.BufferedInputStream(raw);
             OutputStream out = new java.io.BufferedOutputStream(new FileOutputStream(dest))) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                copied += n;
                long now = System.currentTimeMillis();
                if (now - lastNotify >= 300) {
                    lastNotify = now;
                    int p = fromPercent + (int) Math.min(toPercent - fromPercent - 1,
                        (copied * (toPercent - fromPercent)) / (260L * 1024L * 1024L));
                    notifyProgress(call, p, "导入模型...");
                }
            }
            out.flush();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            dest.delete();
            throw e;
        }
    }

    private static void deleteRecursively(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] list = f.listFiles();
            if (list != null) for (File c : list) deleteRecursively(c);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private static boolean isModelReady(File model, File tokens) {
        return model.isFile() && model.length() >= MIN_MODEL_BYTES
            && tokens.isFile() && tokens.length() >= MIN_TOKENS_BYTES;
    }

    private static long freeBytes(File dir) {
        try {
            File probe = dir;
            while (probe != null && !probe.exists()) probe = probe.getParentFile();
            if (probe == null) return 0L;
            StatFs stat = new StatFs(probe.getAbsolutePath());
            return stat.getAvailableBytes();
        } catch (Exception e) {
            return 0L;
        }
    }

    private static JSObject cancelled() {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("cancelled", true);
        return ret;
    }

    @PluginMethod
    public void transcribe(final PluginCall call) {
        final String uri = call.getString("uri");
        final String language = normalizeLang(call.getString("language"));
        if (uri == null || uri.trim().isEmpty()) {
            call.resolve(error(new IllegalArgumentException("uri 不能为空")));
            return;
        }
        new Thread(() -> {
            try {
                notifyProgress(call, 5, "检查语音模型");
                File modelDir = modelDir();
                File model = new File(modelDir, MODEL_FILE);
                File tokens = new File(modelDir, TOKENS_FILE);
                if (!isModelReady(model, tokens)) {
                    call.resolve(error(new IllegalStateException("尚未安装语音模型")));
                    return;
                }
                notifyProgress(call, 15, "解码音频");
                float[] samples = decodeToMono16k(Uri.parse(uri));
                if (samples.length == 0) throw new IOException("音频解码为空");

                notifyProgress(call, 25, "加载 SenseVoice");
                FeatureConfig feat = new FeatureConfig(16000, 80, 0.0f);
                OfflineSenseVoiceModelConfig sense = new OfflineSenseVoiceModelConfig(
                    model.getAbsolutePath(), language, true);
                /* sherpa-onnx 6.25.21 的 Kotlin data class 中，16 参构造器对
                   transducer/paraformer/whisper/... 全部做了 checkNotNullParameter。
                   这里必须用无参构造 + setter，只填 SenseVoice 所需字段；
                   传 null 会在构造器里直接抛
                   "Parameter specified as non-null is null: ... transducer"。 */
                OfflineModelConfig modelConfig = new OfflineModelConfig();
                modelConfig.setSenseVoice(sense);
                modelConfig.setTokens(tokens.getAbsolutePath());
                modelConfig.setNumThreads(4);
                modelConfig.setDebug(false);
                modelConfig.setProvider("cpu");
                modelConfig.setModelType("sense_voice");
                OfflineRecognizerConfig cfg = new OfflineRecognizerConfig();
                cfg.setFeatConfig(feat);
                cfg.setModelConfig(modelConfig);
                cfg.setDecodingMethod("greedy_search");
                cfg.setMaxActivePaths(4);
                cfg.setHotwordsFile("");
                cfg.setHotwordsScore(1.0f);
                cfg.setRuleFsts("");
                cfg.setRuleFars("");
                cfg.setBlankPenalty(0.0f);
                /* 模型在应用私有目录，不在 APK assets：必须把 AssetManager 传 null，
                   否则原生层会按 "assets 相对路径" 解析绝对路径而失败。 */
                OfflineRecognizer recognizer = new OfflineRecognizer(null, cfg);
                try {
                    /* 整首当一段会让真实唱歌被前奏/伴奏淹没，LRC 只有一句且落在 0s。
                       这里按 20ms RMS 做轻量分段，逐段识别并保留真实起点。 */
                    List<double[]> ranges = detectSpeechRanges(samples);
                    if (ranges.isEmpty()) ranges.add(new double[] { 0, samples.length / 16000.0 });
                    List<String> texts = new ArrayList<>();
                    List<double[]> spans = new ArrayList<>();
                    for (int i = 0; i < ranges.size(); i++) {
                        double[] r = ranges.get(i);
                        int from = Math.max(0, (int) Math.floor(r[0] * 16000));
                        int to = Math.min(samples.length, (int) Math.ceil(r[1] * 16000));
                        if (to <= from + 1600) continue;
                        float[] chunk = new float[to - from];
                        System.arraycopy(samples, from, chunk, 0, chunk.length);
                        OfflineStream stream = recognizer.createStream();
                        stream.acceptWaveform(chunk, 16000);
                        recognizer.decode(stream);
                        OfflineRecognizerResult result = recognizer.getResult(stream);
                        stream.release();
                        String text = result.getText() == null ? "" : result.getText().trim();
                        if (text.isEmpty()) continue;
                        texts.add(text);
                        spans.add(new double[] { r[0], r[1] });
                        notifyProgress(call, 25 + (int) Math.round((i + 1) * 60.0 / ranges.size()),
                            "分段识别（" + (i + 1) + "/" + ranges.size() + "）");
                    }
                    if (texts.isEmpty()) throw new IOException("识别结果为空");
                    notifyProgress(call, 92, "整理字幕");
                    double duration = samples.length / 16000.0;
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("language", language);
                    ret.put("model", "sensevoice-int8");
                    ret.put("duration", duration);
                    JSArray segments = new JSArray();
                    StringBuilder srt = new StringBuilder();
                    StringBuilder lrc = new StringBuilder();
                    for (int i = 0; i < texts.size(); i++) {
                        double start = spans.get(i)[0];
                        double end = spans.get(i)[1];
                        JSObject seg = new JSObject();
                        seg.put("start", start);
                        seg.put("end", end);
                        seg.put("text", texts.get(i));
                        segments.put(seg);
                        srt.append(i + 1).append('\n')
                            .append(tsSrt(start)).append(" --> ").append(tsSrt(end)).append('\n')
                            .append(texts.get(i)).append("\n\n");
                        int ms = (int) Math.max(0, Math.round(start * 1000));
                        lrc.append(String.format(Locale.US, "[%02d:%02d.%02d]",
                            ms / 60000, (ms / 1000) % 60, (ms % 1000) / 10))
                            .append(texts.get(i)).append('\n');
                    }
                    ret.put("segments", segments);
                    ret.put("srt", srt.toString());
                    ret.put("lrc", lrc.toString());
                    notifyProgress(call, 100, "完成");
                    call.resolve(ret);
                } finally {
                    recognizer.release();
                }
            } catch (Throwable e) {
                call.resolve(error(e));
            }
        }).start();
    }

    private File modelDir() {
        File dir = new File(getContext().getFilesDir(), MODEL_DIR);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static String normalizeLang(String v) {
        if (v == null) return "auto";
        switch (v) {
            case "zh": case "yue": case "en": case "ja": case "ko": case "auto": return v;
            default: return "auto";
        }
    }

    private static JSObject error(Throwable e) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        String m = e.getMessage();
        ret.put("error", (m == null || m.isEmpty()) ? String.valueOf(e) : m);
        return ret;
    }

    private static String srtOne(String text, double dur) {
        return "1\n00:00:00,000 --> " + tsSrt(dur) + "\n" + text + "\n";
    }

    private static String lrcOne(String text) {
        return "[00:00.00]" + text + "\n";
    }

    private static String tsSrt(double t) {
        long ms = Math.max(0, Math.round(t * 1000));
        return String.format(Locale.US, "%02d:%02d:%02d,%03d", ms / 3600000, (ms / 60000) % 60, (ms / 1000) % 60, ms % 1000);
    }

    /**
     * 轻量能量分段：20ms RMS + 自适应阈值 + 合并短静音。
     * 返回 [start,end]（秒）列表；过短段丢弃，超长段强制切分。
     */
    private static List<double[]> detectSpeechRanges(float[] samples) {
        final int frame = 320;                 // 20ms @16k
        final int n = samples.length / frame;
        List<double[]> out = new ArrayList<>();
        if (n <= 0) return out;
        float[] rms = new float[n];
        float[] sorted = new float[n];
        for (int i = 0; i < n; i++) {
            double sum = 0;
            int base = i * frame;
            for (int j = 0; j < frame; j++) {
                double v = samples[base + j];
                sum += v * v;
            }
            rms[i] = (float) Math.sqrt(sum / frame);
            sorted[i] = rms[i];
        }
        java.util.Arrays.sort(sorted);
        float median = sorted[n / 2];
        float p90 = sorted[(int) (n * 0.9)];
        float threshold = Math.max(0.006f, median + (p90 - median) * 0.12f);
        final double frameSec = 0.02, mergeGap = 0.34, pad = 0.16, minSpeech = 0.8, maxSpeech = 12.0;
        boolean active = false;
        int startFrame = 0, lastVoice = 0;
        List<int[]> raw = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            if (rms[i] >= threshold) {
                if (!active) { active = true; startFrame = i; }
                lastVoice = i;
            } else if (active && (i - lastVoice) * frameSec >= mergeGap) {
                raw.add(new int[] { startFrame, lastVoice });
                active = false;
            }
        }
        if (active) raw.add(new int[] { startFrame, lastVoice });
        double total = samples.length / 16000.0;
        for (int[] r : raw) {
            double start = Math.max(0, r[0] * frameSec - pad);
            double end = Math.min(total, (r[1] + 1) * frameSec + pad);
            if (end - start < minSpeech) continue;
            if (end - start <= maxSpeech) { out.add(new double[] { start, end }); continue; }
            for (double t = start; t < end; t += maxSpeech) {
                out.add(new double[] { t, Math.min(end, t + maxSpeech) });
            }
        }
        return out;
    }

    /* ---- 音频解码：MediaExtractor + MediaCodec → PCM mono 16k ---- */
    private float[] decodeToMono16k(Uri uri) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        try {
            ex.setDataSource(getContext(), uri, null);
        } catch (Exception e) {
            ex.release();
            throw new IOException("无法读取所选音频（" + uri + "）：" + messageOf(e), e);
        }
        int track = -1;
        MediaFormat fmt = null;
        for (int i = 0; i < ex.getTrackCount(); i++) {
            MediaFormat f = ex.getTrackFormat(i);
            String mime = f.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) { track = i; fmt = f; break; }
        }
        if (track < 0) { ex.release(); throw new IOException("文件没有音轨"); }
        ex.selectTrack(track);
        int sampleRate = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE);
        int channels = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
        String mime = fmt.getString(MediaFormat.KEY_MIME);
        MediaCodec codec = MediaCodec.createDecoderByType(mime);
        codec.configure(fmt, null, null, 0);
        codec.start();

        java.io.ByteArrayOutputStream pcm = new java.io.ByteArrayOutputStream();
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean inputDone = false, outputDone = false;
        while (!outputDone) {
            if (!inputDone) {
                int in = codec.dequeueInputBuffer(10000);
                if (in >= 0) {
                    ByteBuffer buf = codec.getInputBuffer(in);
                    int size = ex.readSampleData(buf, 0);
                    if (size < 0) {
                        codec.queueInputBuffer(in, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        inputDone = true;
                    } else {
                        codec.queueInputBuffer(in, 0, size, ex.getSampleTime(), 0);
                        ex.advance();
                    }
                }
            }
            int out = codec.dequeueOutputBuffer(info, 10000);
            if (out >= 0) {
                ByteBuffer buf = codec.getOutputBuffer(out);
                if (info.size > 0) {
                    byte[] chunk = new byte[info.size];
                    buf.position(info.offset);
                    buf.get(chunk, 0, info.size);
                    pcm.write(chunk);
                }
                codec.releaseOutputBuffer(out, false);
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true;
            } else if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                MediaFormat of = codec.getOutputFormat();
                sampleRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                channels = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            }
        }
        codec.stop(); codec.release(); ex.release();

        byte[] raw = pcm.toByteArray();
        ShortBuffer sb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer();
        int frames = sb.capacity() / Math.max(1, channels);
        float[] mono = new float[frames];
        for (int i = 0; i < frames; i++) {
            float sum = 0;
            for (int c = 0; c < channels; c++) sum += sb.get(i * channels + c) / 32768.0f;
            mono[i] = sum / Math.max(1, channels);
        }
        if (sampleRate == 16000) return mono;
        int outN = (int) Math.round(mono.length * 16000.0 / sampleRate);
        float[] out = new float[outN];
        for (int i = 0; i < outN; i++) {
            double src = i * (double) sampleRate / 16000.0;
            int i0 = (int) Math.floor(src), i1 = Math.min(mono.length - 1, i0 + 1);
            double f = src - i0;
            out[i] = (float) (mono[Math.min(i0, mono.length - 1)] * (1 - f) + mono[i1] * f);
        }
        return out;
    }

    private static String messageOf(Throwable e) {
        String m = e.getMessage();
        return (m == null || m.isEmpty()) ? String.valueOf(e) : m;
    }
}
