package com.jizura.app;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * SenseVoice 模型包/文件夹导入核心（纯 Java，不依赖 Android SDK，可直接用桌面 JDK 编译单测）。
 *
 * <p>目标目录约定：{@code targetSensevoiceRoot} 就是推理插件直接读取的目录
 * （例如 {@code filesDir/sensevoice}），最终固定为：
 * <pre>
 *   targetSensevoiceRoot/model.int8.onnx
 *   targetSensevoiceRoot/tokens.txt
 * </pre>
 * zip 内的 {@code sensevoice/model.int8.onnx} 或 {@code 外层目录/sensevoice/model.int8.onnx}
 * 都会剥掉外层前缀放到目标目录根部，绝不会形成 {@code sensevoice/sensevoice/}。</p>
 */
public final class ModelPackageInstaller {
    public static final String MODEL_FILE = "model.int8.onnx";
    public static final String TOKENS_FILE = "tokens.txt";
    public static final String MANIFEST_FILE = "manifest.json";
    public static final String SENSEVOICE_DIR = "sensevoice";

    public static final long MIN_MODEL_BYTES = 50L * 1024L * 1024L;
    public static final long MIN_TOKENS_BYTES = 10L * 1024L;
    public static final long DEFAULT_MAX_ENTRY_BYTES = 1024L * 1024L * 1024L;
    public static final long DEFAULT_MAX_TOTAL_BYTES = 2L * 1024L * 1024L * 1024L;
    private static final long SPACE_MARGIN_BYTES = 64L * 1024L * 1024L;
    private static final double SPACE_FACTOR = 1.3d;
    private static final int BUFFER_SIZE = 64 * 1024;

    private ModelPackageInstaller() {
    }

    /** 导入进度回调：percent 范围 0..100，stage 为可读阶段名。 */
    public interface ProgressCallback {
        void onProgress(int percent, String stage);
    }

    /** 目标分区可用空间提供者（Android 侧用 StatFs，纯 Java 测试传固定值）。 */
    public interface SpaceProvider {
        long getUsableSpace(File dir);
    }

    /** 导入结果摘要。 */
    public static final class InstallResult {
        public final long modelBytes;
        public final long tokensBytes;
        public final long totalBytes;
        public final String message;

        InstallResult(long modelBytes, long tokensBytes) {
            this.modelBytes = modelBytes;
            this.tokensBytes = tokensBytes;
            this.totalBytes = modelBytes + tokensBytes;
            this.message = "语音模型导入成功";
        }
    }

    private static final class ManifestEntry {
        final String rawPath;
        final String normalizedPath;
        final long bytes;
        final String sha256;

        ManifestEntry(String rawPath, String normalizedPath, long bytes, String sha256) {
            this.rawPath = rawPath;
            this.normalizedPath = normalizedPath;
            this.bytes = bytes;
            this.sha256 = sha256;
        }
    }

    /** 基于 {@link File#getUsableSpace()} 的默认空间提供者。 */
    public static SpaceProvider defaultSpaceProvider() {
        return new SpaceProvider() {
            @Override
            public long getUsableSpace(File dir) {
                File probe = dir;
                while (probe != null && !probe.exists()) probe = probe.getParentFile();
                return probe != null ? probe.getUsableSpace() : 0L;
            }
        };
    }

    /**
     * 规范化并校验 zip/归档条目相对路径。
     * 拒绝空名、绝对路径（`/` 开头或 `\` 归一后的 `/` 开头）、任意段含冒号（含 `C:` 盘符）、
     * {@code ..} 段、NUL 字符。空段与 {@code .} 段会被规范化消除。
     */
    public static String validateEntryName(String raw) throws IOException {
        if (raw == null) throw new IOException("条目路径为空");
        String s = raw.replace('\\', '/');
        if (s.indexOf('\0') >= 0) throw new IOException("条目路径包含非法 NUL 字符: " + printable(raw));
        if (s.isEmpty() || s.startsWith("/")) throw new IOException("拒绝绝对路径或空条目路径: " + printable(raw));
        String[] rawParts = s.split("/", -1);
        List<String> parts = new ArrayList<>();
        for (String part : rawParts) {
            if (part.indexOf(':') >= 0) throw new IOException("条目路径包含非法冒号: " + printable(raw));
            if ("..".equals(part)) throw new IOException("条目路径包含目录穿越 (..): " + printable(raw));
            if (part.isEmpty() || ".".equals(part)) continue;
            parts.add(part);
        }
        if (parts.isEmpty()) throw new IOException("条目路径为空目录: " + printable(raw));
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.size(); i++) {
            if (i > 0) sb.append('/');
            sb.append(parts.get(i));
        }
        return sb.toString();
    }

    /** 流式安装模型 zip（使用默认空间检查）。 */
    public static InstallResult installZip(InputStream zipIn, File targetSensevoiceRoot,
                                           File tempParent, long maxEntryBytes, long maxTotalBytes,
                                           ProgressCallback cb) throws IOException {
        return installZip(zipIn, targetSensevoiceRoot, tempParent, maxEntryBytes, maxTotalBytes,
            defaultSpaceProvider(), cb);
    }

    /** 流式安装模型 zip（可注入可用空间检查器）。 */
    public static InstallResult installZip(InputStream zipIn, File targetSensevoiceRoot,
                                           File tempParent, long maxEntryBytes, long maxTotalBytes,
                                           SpaceProvider spaceProvider, ProgressCallback cb) throws IOException {
        if (zipIn == null) throw new IOException("模型压缩包输入流为空");
        if (targetSensevoiceRoot == null) throw new IOException("目标模型目录为空");
        if (maxEntryBytes <= 0) maxEntryBytes = DEFAULT_MAX_ENTRY_BYTES;
        if (maxTotalBytes <= 0) maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES;

        File stageParent = resolveStageParent(targetSensevoiceRoot, tempParent);
        File stageRoot = newStageDir(stageParent);
        try {
            InputStream buffered = new BufferedInputStream(zipIn);
            Map<String, File> staged = extractToStage(buffered, stageRoot, maxEntryBytes, maxTotalBytes, cb);
            return verifyAndCommit(staged, targetSensevoiceRoot, spaceProvider, cb);
        } finally {
            deleteQuietly(stageRoot);
        }
    }

    /** 从本地文件夹导入（支持直接含模型文件，或内含一层 {@code sensevoice/} 子目录）。 */
    public static InstallResult installDirectory(File sourceDir, File targetSensevoiceRoot,
                                                 File tempParent, long maxEntryBytes, long maxTotalBytes,
                                                 ProgressCallback cb) throws IOException {
        return installDirectory(sourceDir, targetSensevoiceRoot, tempParent, maxEntryBytes, maxTotalBytes,
            defaultSpaceProvider(), cb);
    }

    public static InstallResult installDirectory(File sourceDir, File targetSensevoiceRoot,
                                                 File tempParent, long maxEntryBytes, long maxTotalBytes,
                                                 SpaceProvider spaceProvider, ProgressCallback cb) throws IOException {
        if (sourceDir == null || !sourceDir.isDirectory()) throw new IOException("所选路径不是有效文件夹");
        if (targetSensevoiceRoot == null) throw new IOException("目标模型目录为空");
        if (maxEntryBytes <= 0) maxEntryBytes = DEFAULT_MAX_ENTRY_BYTES;
        if (maxTotalBytes <= 0) maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES;

        File src = locateModelSource(sourceDir);
        File stageParent = resolveStageParent(targetSensevoiceRoot, tempParent);
        File stageRoot = newStageDir(stageParent);
        try {
            progress(cb, 10, "复制模型权重");
            File modelDst = new File(stageRoot, MODEL_FILE);
            copyFileLimited(new File(src, MODEL_FILE), modelDst, maxEntryBytes);
            progress(cb, 45, "复制词表文件");
            File tokensDst = new File(stageRoot, TOKENS_FILE);
            copyFileLimited(new File(src, TOKENS_FILE), tokensDst, maxEntryBytes);
            if (modelDst.length() + tokensDst.length() > maxTotalBytes) {
                throw new IOException("模型文件总大小超过限制");
            }
            Map<String, File> staged = new HashMap<>();
            staged.put(MODEL_FILE, modelDst);
            staged.put(TOKENS_FILE, tokensDst);

            File manifestSrc = new File(src, MANIFEST_FILE);
            if (!manifestSrc.isFile()) manifestSrc = new File(sourceDir, MANIFEST_FILE);
            if (manifestSrc.isFile()) {
                File manifestDst = new File(stageRoot, MANIFEST_FILE);
                copyFileLimited(manifestSrc, manifestDst, 16L * 1024L * 1024L);
                staged.put(MANIFEST_FILE, manifestDst);
            }
            return verifyAndCommit(staged, targetSensevoiceRoot, spaceProvider, cb);
        } finally {
            deleteQuietly(stageRoot);
        }
    }

    /**
     * 临时目录放在 {@code targetSensevoiceRoot} 同级（其父目录下），保证与最终目标同一分区。
     */
    private static File resolveStageParent(File targetSensevoiceRoot, File tempParent) throws IOException {
        File targetParent = targetSensevoiceRoot.getAbsoluteFile().getParentFile();
        if (targetParent == null) throw new IOException("目标模型目录缺少父目录");
        ensureDir(targetParent);
        if (tempParent != null) {
            File tempCanonical = tempParent.getCanonicalFile();
            if (tempCanonical.equals(targetParent.getCanonicalFile())) return targetParent;
        }
        return targetParent;
    }

    private static File newStageDir(File stageParent) throws IOException {
        File stageRoot = new File(stageParent, ".partial-" + System.currentTimeMillis()
            + "-" + Long.toHexString(System.nanoTime()));
        ensureDir(stageRoot);
        return stageRoot;
    }

    private static Map<String, File> extractToStage(InputStream in, File stageRoot,
                                                   long maxEntryBytes, long maxTotalBytes,
                                                   ProgressCallback cb) throws IOException {
        Map<String, File> rawFiles = new LinkedHashMap<>();
        long total = 0L;
        int count = 0;
        progress(cb, 2, "解压并检查压缩包路径");
        try (ZipInputStream zin = new ZipInputStream(in, StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                String rawName = entry.getName();
                // 所有条目（包括说明文本）都先过路径安全校验，目录条目去掉尾斜杠后校验
                boolean isDirEntry = entry.isDirectory() || rawName.endsWith("/") || rawName.endsWith("\\");
                String checkName = isDirEntry ? stripTrailingSlashes(rawName) : rawName;
                String name = validateEntryName(checkName);
                if (isDirEntry) {
                    zin.closeEntry();
                    continue;
                }
                if (++count > 50000) throw new IOException("压缩包内文件数量异常");
                File out = safeResolve(stageRoot, name);
                ensureDir(out.getParentFile());
                long written = copyStreamLimited(zin, out, maxEntryBytes);
                total += written;
                if (total > maxTotalBytes) throw new IOException("压缩包解压总大小超过限制");
                rawFiles.put(name, out);
                zin.closeEntry();
                progress(cb, (int) Math.min(65L, 2L + (total * 63L) / 250000000L),
                    "解压模型数据 " + formatMb(total) + " MB");
            }
        }

        String prefix = detectPrefix(rawFiles.keySet());
        String modelKey = prefix.isEmpty() ? SENSEVOICE_DIR + "/" + MODEL_FILE
            : prefix + "/" + SENSEVOICE_DIR + "/" + MODEL_FILE;
        String tokensKey = prefix.isEmpty() ? SENSEVOICE_DIR + "/" + TOKENS_FILE
            : prefix + "/" + SENSEVOICE_DIR + "/" + TOKENS_FILE;
        File modelSrc = rawFiles.get(modelKey);
        File tokensSrc = rawFiles.get(tokensKey);
        if (modelSrc == null || tokensSrc == null) {
            throw new IOException("压缩包内缺少 sensevoice/" + MODEL_FILE + " 或 sensevoice/" + TOKENS_FILE);
        }

        // 整理到 stageRoot 下的独立文件名，避免后续移动歧义
        File modelAligned = new File(stageRoot, "payload_" + MODEL_FILE);
        File tokensAligned = new File(stageRoot, "payload_" + TOKENS_FILE);
        renameOrThrow(modelSrc, modelAligned);
        renameOrThrow(tokensSrc, tokensAligned);
        Map<String, File> aligned = new HashMap<>();
        aligned.put(MODEL_FILE, modelAligned);
        aligned.put(TOKENS_FILE, tokensAligned);

        File manifestFile = rawFiles.get(prefix.isEmpty() ? MANIFEST_FILE : prefix + "/" + MANIFEST_FILE);
        if (manifestFile == null) manifestFile = rawFiles.get(MANIFEST_FILE);
        if (manifestFile != null && manifestFile.isFile()) {
            File manifestAligned = new File(stageRoot, "payload_" + MANIFEST_FILE);
            renameOrThrow(manifestFile, manifestAligned);
            aligned.put(MANIFEST_FILE, manifestAligned);
        }
        progress(cb, 66, "校验模型完整性");
        return aligned;
    }

    private static String stripTrailingSlashes(String s) {
        int end = s.length();
        while (end > 0) {
            char c = s.charAt(end - 1);
            if (c == '/' || c == '\\') end--;
            else break;
        }
        return s.substring(0, end);
    }

    /**
     * 识别压缩包顶层前缀：
     * 1) 根目录有 {@code manifest.json} → ""；
     * 2) 某子目录下有 {@code manifest.json} 且其下有 {@code sensevoice/model.int8.onnx} → 该子目录；
     * 3) 根下直接有 {@code sensevoice/model.int8.onnx} → ""；
     * 4) 某子目录下有 {@code sensevoice/model.int8.onnx}（无 manifest）→ 该子目录（公共目录前缀）。
     */
    private static String detectPrefix(Set<String> names) throws IOException {
        if (names.contains(MANIFEST_FILE)) return "";
        String relModel = SENSEVOICE_DIR + "/" + MODEL_FILE;
        String relTokens = SENSEVOICE_DIR + "/" + TOKENS_FILE;

        List<String> manifestDirs = new ArrayList<>();
        for (String n : names) {
            if (n.endsWith("/" + MANIFEST_FILE)) {
                manifestDirs.add(n.substring(0, n.length() - MANIFEST_FILE.length() - 1));
            }
        }
        manifestDirs.sort(Comparator.comparingInt(String::length));
        for (String dir : manifestDirs) {
            if (names.contains(dir + "/" + relModel) && names.contains(dir + "/" + relTokens)) return dir;
        }

        if (names.contains(relModel) && names.contains(relTokens)) return "";

        Set<String> candidateDirs = new TreeSet<>();
        for (String n : names) {
            if (n.endsWith("/" + relModel)) {
                candidateDirs.add(n.substring(0, n.length() - relModel.length() - 1));
            }
        }
        List<String> sorted = new ArrayList<>(candidateDirs);
        sorted.sort(Comparator.comparingInt(String::length));
        for (String dir : sorted) {
            if (!dir.isEmpty() && names.contains(dir + "/" + relModel)
                && names.contains(dir + "/" + relTokens)) {
                return dir;
            }
        }
        throw new IOException("压缩包内未找到标准的 sensevoice/" + MODEL_FILE + " 模型结构");
    }

    private static void renameOrThrow(File from, File to) throws IOException {
        if (from.equals(to)) return;
        if (to.exists() && !to.delete()) throw new IOException("临时文件清理失败");
        if (!from.renameTo(to)) {
            Files.copy(from.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING);
            //noinspection ResultOfMethodCallIgnored
            from.delete();
        }
    }

    private static File locateModelSource(File root) throws IOException {
        File direct = tryModelDir(root);
        if (direct != null) return direct;
        File nested = tryModelDir(new File(root, SENSEVOICE_DIR));
        if (nested != null) return nested;
        File[] children = root.listFiles();
        if (children != null) {
            File found = null;
            for (File child : children) {
                if (!child.isDirectory() || child.getName().startsWith(".")) continue;
                File cand = tryModelDir(child);
                if (cand == null) cand = tryModelDir(new File(child, SENSEVOICE_DIR));
                if (cand != null) {
                    if (found != null) throw new IOException("所选文件夹内存在多个模型目录，请只选择一个模型文件夹");
                    found = cand;
                }
            }
            if (found != null) return found;
        }
        throw new IOException("所选文件夹内未找到 " + MODEL_FILE + " 与 " + TOKENS_FILE
            + "（可直接放文件夹根目录，或放在 sensevoice 子目录中）");
    }

    private static File tryModelDir(File dir) {
        if (dir == null || !dir.isDirectory()) return null;
        File model = new File(dir, MODEL_FILE);
        File tokens = new File(dir, TOKENS_FILE);
        return (model.isFile() && tokens.isFile()) ? dir : null;
    }

    private static long copyFileLimited(File src, File dst, long maxBytes) throws IOException {
        if (!src.isFile()) throw new IOException("模型文件缺失：" + src.getName());
        try (InputStream in = new BufferedInputStream(new FileInputStream(src))) {
            return copyStreamLimited(in, dst, maxBytes);
        }
    }

    private static long copyStreamLimited(InputStream in, File out, long maxBytes) throws IOException {
        long total = 0L;
        try (OutputStream os = new BufferedOutputStream(new FileOutputStream(out))) {
            byte[] buf = new byte[BUFFER_SIZE];
            int n;
            while ((n = in.read(buf)) != -1) {
                if (n == 0) continue;
                total += n;
                if (total > maxBytes) throw new IOException("单个文件大小超过限制：" + out.getName());
                os.write(buf, 0, n);
            }
            os.flush();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            out.delete();
            throw e;
        }
        return total;
    }

    private static void ensureDir(File dir) throws IOException {
        if (dir == null) throw new IOException("目录路径为空");
        if (dir.isDirectory()) return;
        if (dir.exists() || !dir.mkdirs()) throw new IOException("无法创建目录：" + dir.getName());
    }

    private static File safeResolve(File root, String normalizedRel) throws IOException {
        File f = new File(root, normalizedRel.replace('/', File.separatorChar));
        String rootCanon = root.getCanonicalPath();
        String fileCanon = f.getCanonicalPath();
        String prefix = rootCanon.endsWith(File.separator) ? rootCanon : rootCanon + File.separator;
        if (!fileCanon.startsWith(prefix)) throw new IOException("压缩包路径越界（zip-slip）：" + normalizedRel);
        return f;
    }

    private static InstallResult verifyAndCommit(Map<String, File> staged, File targetDir,
                                                 SpaceProvider spaceProvider, ProgressCallback cb)
        throws IOException {
        File model = staged.get(MODEL_FILE);
        File tokens = staged.get(TOKENS_FILE);
        if (model == null || !model.isFile() || tokens == null || !tokens.isFile()) {
            throw new IOException("模型包缺少 " + MODEL_FILE + " 或 " + TOKENS_FILE);
        }

        File manifestFile = staged.get(MANIFEST_FILE);
        boolean hasManifest = manifestFile != null && manifestFile.isFile();
        if (hasManifest) {
            Map<String, ManifestEntry> manifest = parseManifest(readSmallFile(manifestFile, 16L * 1024L * 1024L));
            progress(cb, 70, "核对文件大小与 SHA-256");
            verifyManifestFiles(manifest, model, tokens);
        } else {
            progress(cb, 75, "检查模型文件体积");
            if (model.length() < MIN_MODEL_BYTES) {
                throw new IOException("模型文件 model.int8.onnx 体积过小（"
                    + formatMb(model.length()) + " MB，无清单包需不小于 50MB）");
            }
            if (tokens.length() <= 0) {
                throw new IOException("词表文件 tokens.txt 为空");
            }
        }

        long modelBytes = model.length();
        long tokensBytes = tokens.length();
        long totalBytes = modelBytes + tokensBytes;

        progress(cb, 84, "检查剩余存储空间");
        long free = spaceProvider != null ? spaceProvider.getUsableSpace(targetDir) : targetDir.getUsableSpace();
        long required = (long) Math.ceil(totalBytes * SPACE_FACTOR) + SPACE_MARGIN_BYTES;
        if (free < required) {
            throw new IOException("设备剩余存储空间不足：安装模型至少需要 "
                + formatMb(required) + " MB 可用空间，当前仅剩约 " + formatMb(free)
                + " MB。请清理存储空间后重试。");
        }

        progress(cb, 92, "替换模型文件");
        commitFiles(model, tokens, targetDir, model.getParentFile());
        progress(cb, 100, "模型安装完成");
        return new InstallResult(modelBytes, tokensBytes);
    }

    private static void verifyManifestFiles(Map<String, ManifestEntry> manifest, File model, File tokens)
        throws IOException {
        boolean sawModel = false;
        boolean sawTokens = false;
        for (ManifestEntry me : manifest.values()) {
            String rel = manifestTargetKey(me.normalizedPath);
            if (rel == null) continue; // 安装说明等非推理文件不强制落盘
            File actual = MODEL_FILE.equals(rel) ? model : tokens;
            if (me.bytes < 0 || actual.length() != me.bytes) {
                throw new IOException("文件大小与 manifest.json 不符：" + me.rawPath
                    + "（期望 " + me.bytes + " 字节，实际 " + actual.length() + " 字节）");
            }
            if (!me.sha256.isEmpty()) {
                String digest = sha256Hex(actual);
                if (!me.sha256.equalsIgnoreCase(digest)) {
                    throw new IOException("文件 SHA-256 校验失败：" + me.rawPath
                        + "（模型包数据已损坏，请重新下载完整模型包）");
                }
            }
            if (MODEL_FILE.equals(rel)) sawModel = true;
            if (TOKENS_FILE.equals(rel)) sawTokens = true;
        }
        if (!sawModel || !sawTokens) {
            throw new IOException("manifest.json 未声明完整的 " + MODEL_FILE + " 与 " + TOKENS_FILE);
        }
    }

    private static String manifestTargetKey(String normalizedPath) {
        if (normalizedPath == null) return null;
        String m = MODEL_FILE;
        String t = TOKENS_FILE;
        if (normalizedPath.equals(m) || normalizedPath.equals(SENSEVOICE_DIR + "/" + m)
            || normalizedPath.endsWith("/" + SENSEVOICE_DIR + "/" + m)) return MODEL_FILE;
        if (normalizedPath.equals(t) || normalizedPath.equals(SENSEVOICE_DIR + "/" + t)
            || normalizedPath.endsWith("/" + SENSEVOICE_DIR + "/" + t)) return TOKENS_FILE;
        return null;
    }

    private static void commitFiles(File newModel, File newTokens, File targetDir, File stageRoot)
        throws IOException {
        ensureDir(targetDir);
        File targetModel = new File(targetDir, MODEL_FILE);
        File targetTokens = new File(targetDir, TOKENS_FILE);
        File backupDir = new File(stageRoot, ".old-" + System.nanoTime());
        ensureDir(backupDir);
        File backupModel = new File(backupDir, MODEL_FILE);
        File backupTokens = new File(backupDir, TOKENS_FILE);
        boolean backedModel = false;
        boolean backedTokens = false;
        boolean placedModel = false;
        boolean placedTokens = false;
        try {
            if (targetModel.isFile()) {
                moveFile(targetModel, backupModel);
                backedModel = true;
            }
            if (targetTokens.isFile()) {
                moveFile(targetTokens, backupTokens);
                backedTokens = true;
            }
            moveFile(newModel, targetModel);
            placedModel = true;
            moveFile(newTokens, targetTokens);
            placedTokens = true;
        } catch (IOException e) {
            if (placedTokens && targetTokens.exists()) {
                //noinspection ResultOfMethodCallIgnored
                targetTokens.delete();
            }
            if (placedModel && targetModel.exists()) {
                //noinspection ResultOfMethodCallIgnored
                targetModel.delete();
            }
            if (backedModel && backupModel.exists()) restoreQuietly(backupModel, targetModel);
            if (backedTokens && backupTokens.exists()) restoreQuietly(backupTokens, targetTokens);
            throw e;
        } finally {
            deleteQuietly(backupDir);
        }
    }

    private static void restoreQuietly(File from, File to) {
        try {
            if (!to.exists()) moveFile(from, to);
        } catch (IOException ignored) {
            // 尽力回滚
        }
    }

    private static void moveFile(File from, File to) throws IOException {
        ensureDir(to.getParentFile());
        if (to.exists() && !to.delete()) throw new IOException("无法覆盖目标文件：" + to.getName());
        Path src = from.toPath();
        Path dst = to.toPath();
        try {
            Files.move(src, dst, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            try {
                Files.move(src, dst, StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException e2) {
                copyThenDelete(from, to, e2);
            }
        }
        if (!to.isFile()) throw new IOException("移动模型文件失败：" + to.getName());
    }

    private static void copyThenDelete(File from, File to, IOException cause) throws IOException {
        try {
            Files.copy(from.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING);
            if (!from.delete()) throw new IOException("文件已复制但临时源文件清理失败", cause);
        } catch (IOException e) {
            throw cause;
        }
    }

    private static String sha256Hex(File file) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
                DigestInputStream din = new DigestInputStream(in, md);
                byte[] buf = new byte[BUFFER_SIZE];
                while (din.read(buf) != -1) {
                    // 流式读完触发摘要计算
                }
            }
            byte[] digest = md.digest();
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(Character.forDigit((b >> 4) & 0xF, 16));
                sb.append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("当前环境不支持 SHA-256", e);
        }
    }

    private static String readSmallFile(File file, long maxBytes) throws IOException {
        if (file.length() > maxBytes) throw new IOException("manifest.json 体积异常过大");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            long total = 0;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) throw new IOException("manifest.json 体积异常过大");
                out.write(buf, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, ManifestEntry> parseManifest(String json) throws IOException {
        Object root = new JsonParser(json).parse();
        if (!(root instanceof Map)) throw new IOException("manifest.json 格式错误：根节点必须是对象");
        Map<String, Object> obj = (Map<String, Object>) root;
        Object schema = obj.get("schemaVersion");
        long schemaVersion = toLong(schema, -1L);
        if (schemaVersion != 1L) throw new IOException("不支持的模型包清单版本 schemaVersion=" + schema);
        Object filesObj = obj.get("files");
        if (!(filesObj instanceof List)) throw new IOException("manifest.json 缺少 files 列表");
        Map<String, ManifestEntry> out = new LinkedHashMap<>();
        for (Object item : (List<Object>) filesObj) {
            if (!(item instanceof Map)) throw new IOException("manifest.json files 项格式错误");
            Map<String, Object> f = (Map<String, Object>) item;
            Object pathObj = f.get("path");
            if (!(pathObj instanceof String)) throw new IOException("manifest.json files 项缺少 path");
            String rawPath = (String) pathObj;
            String normalized = validateEntryName(rawPath);
            long bytes = toLong(f.get("bytes"), -1L);
            Object shaObj = f.get("sha256");
            String sha = shaObj instanceof String ? ((String) shaObj).trim().toLowerCase(Locale.ROOT) : "";
            if (!sha.isEmpty() && (sha.length() != 64 || !sha.matches("[0-9a-f]{64}"))) {
                throw new IOException("manifest.json 中的 sha256 格式无效：" + rawPath);
            }
            String key = manifestTargetKey(normalized) != null ? manifestTargetKey(normalized) : normalized;
            out.put(key, new ManifestEntry(rawPath, normalized, bytes, sha));
        }
        return out;
    }

    private static long toLong(Object v, long fallback) {
        if (v instanceof Number) return ((Number) v).longValue();
        if (v instanceof String) {
            try {
                return Long.parseLong(((String) v).trim());
            } catch (NumberFormatException ignored) {
                return fallback;
            }
        }
        return fallback;
    }

    private static void progress(ProgressCallback cb, int percent, String stage) {
        if (cb != null) cb.onProgress(Math.max(0, Math.min(100, percent)), stage);
    }

    private static String formatMb(long bytes) {
        return String.format(Locale.ROOT, "%.1f", bytes / (1024.0 * 1024.0));
    }

    private static String printable(String s) {
        return s == null ? "null" : s.replace("\0", "\\0");
    }

    static void deleteQuietly(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File c : children) deleteQuietly(c);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    /** 删除目标模型文件（保留目录与目录外文件）。 */
    public static boolean deleteInstalledModel(File targetSensevoiceRoot) {
        if (targetSensevoiceRoot == null) return false;
        boolean ok = true;
        File m = new File(targetSensevoiceRoot, MODEL_FILE);
        File t = new File(targetSensevoiceRoot, TOKENS_FILE);
        if (m.exists() && !m.delete()) ok = false;
        if (t.exists() && !t.delete()) ok = false;
        return ok;
    }

    /**
     * 零外部依赖的递归下降 JSON 解析器（支持 object/array/string/number/boolean/null 与转义）。
     */
    private static final class JsonParser {
        private final String src;
        private int pos;

        JsonParser(String src) {
            this.src = src != null ? src : "";
        }

        Object parse() throws IOException {
            skipWhitespace();
            Object v = readValue();
            skipWhitespace();
            if (pos < src.length()) throw error("多余字符");
            return v;
        }

        private Object readValue() throws IOException {
            skipWhitespace();
            if (pos >= src.length()) throw error("意外结束");
            char c = src.charAt(pos);
            switch (c) {
                case '{': return readObject();
                case '[': return readArray();
                case '"': return readString();
                case 't': expect("true"); return Boolean.TRUE;
                case 'f': expect("false"); return Boolean.FALSE;
                case 'n': expect("null"); return null;
                default:
                    if (c == '-' || (c >= '0' && c <= '9')) return readNumber();
                    throw error("非法起始字符 " + c);
            }
        }

        private Map<String, Object> readObject() throws IOException {
            Map<String, Object> map = new LinkedHashMap<>();
            pos++;
            skipWhitespace();
            if (peek('}')) { pos++; return map; }
            while (true) {
                skipWhitespace();
                if (!peek('"')) throw error("对象键必须是字符串");
                String key = readString();
                skipWhitespace();
                if (!peek(':')) throw error("对象缺少冒号");
                pos++;
                map.put(key, readValue());
                skipWhitespace();
                if (peek('}')) { pos++; return map; }
                if (!peek(',')) throw error("对象缺少逗号");
                pos++;
            }
        }

        private List<Object> readArray() throws IOException {
            List<Object> list = new ArrayList<>();
            pos++;
            skipWhitespace();
            if (peek(']')) { pos++; return list; }
            while (true) {
                list.add(readValue());
                skipWhitespace();
                if (peek(']')) { pos++; return list; }
                if (!peek(',')) throw error("数组缺少逗号");
                pos++;
            }
        }

        private String readString() throws IOException {
            pos++;
            StringBuilder sb = new StringBuilder();
            while (pos < src.length()) {
                char c = src.charAt(pos++);
                if (c == '"') return sb.toString();
                if (c == '\\') {
                    if (pos >= src.length()) throw error("字符串转义不完整");
                    char e = src.charAt(pos++);
                    switch (e) {
                        case '"': sb.append('"'); break;
                        case '\\': sb.append('\\'); break;
                        case '/': sb.append('/'); break;
                        case 'b': sb.append('\b'); break;
                        case 'f': sb.append('\f'); break;
                        case 'n': sb.append('\n'); break;
                        case 'r': sb.append('\r'); break;
                        case 't': sb.append('\t'); break;
                        case 'u':
                            if (pos + 4 > src.length()) throw error("unicode 转义不完整");
                            try {
                                sb.append((char) Integer.parseInt(src.substring(pos, pos + 4), 16));
                            } catch (NumberFormatException ex) {
                                throw error("非法 unicode 转义");
                            }
                            pos += 4;
                            break;
                        default: throw error("未知转义字符 \\" + e);
                    }
                } else {
                    if (c < 0x20) throw error("字符串包含未转义控制字符");
                    sb.append(c);
                }
            }
            throw error("字符串未闭合");
        }

        private Object readNumber() throws IOException {
            int start = pos;
            if (peek('-')) pos++;
            while (pos < src.length() && Character.isDigit(src.charAt(pos))) pos++;
            boolean isDouble = false;
            if (peek('.')) {
                isDouble = true;
                pos++;
                while (pos < src.length() && Character.isDigit(src.charAt(pos))) pos++;
            }
            if (peek('e') || peek('E')) {
                isDouble = true;
                pos++;
                if (peek('+') || peek('-')) pos++;
                while (pos < src.length() && Character.isDigit(src.charAt(pos))) pos++;
            }
            String num = src.substring(start, pos);
            try {
                return isDouble ? (Object) Double.valueOf(num) : (Object) Long.valueOf(num);
            } catch (NumberFormatException e) {
                throw error("非法数字 " + num);
            }
        }

        private void expect(String word) throws IOException {
            if (!src.startsWith(word, pos)) throw error("期望 " + word);
            pos += word.length();
        }

        private boolean peek(char c) {
            return pos < src.length() && src.charAt(pos) == c;
        }

        private void skipWhitespace() {
            while (pos < src.length()) {
                char c = src.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos++;
                else break;
            }
        }

        private IOException error(String msg) {
            return new IOException("JSON 解析失败（位置 " + pos + "）：" + msg);
        }
    }
}
