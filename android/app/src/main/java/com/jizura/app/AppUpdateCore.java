package com.jizura.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure-JDK core logic for the in-app Android updater (no Android SDK dependencies).
 *
 * <p>Kept free of {@code org.json} and Android classes so desktop JDK unit tests can
 * compile and execute version comparison, URL policy checks and manifest parsing.</p>
 */
public final class AppUpdateCore {
    public static final String DEFAULT_RELEASES_BASE =
        "https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases";
    public static final String DEFAULT_FEED_URL =
        DEFAULT_RELEASES_BASE + "/latest/download/android-latest.json";
    public static final String DEFAULT_APK_BASE_URL =
        "https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download";
    public static final int MAX_FEED_BYTES = 1024 * 1024;

    private static final Pattern TAG_PATTERN = Pattern.compile("/releases/tag/([^/?#]+)");
    private static final Pattern VERSION_PREFIX = Pattern.compile("^[vV]");
    private static final Pattern HEX64 = Pattern.compile("(?i)^[0-9a-f]{64}$");
    private static final Pattern NUMERIC_TOKEN = Pattern.compile("^\\d+$");

    private AppUpdateCore() {
    }

    /** Parsed representation of {@code android-latest.json} with a resolved APK URL. */
    public static final class UpdateManifest {
        public final String version;
        public final long versionCode;
        public final String apkName;
        public final String url;
        public final long size;
        public final String sha256;
        public final String notes;

        public UpdateManifest(String version, long versionCode, String apkName, String url,
                              long size, String sha256, String notes) {
            this.version = version == null ? "" : version;
            this.versionCode = versionCode;
            this.apkName = apkName == null ? "" : apkName;
            this.url = url == null ? "" : url;
            this.size = size;
            this.sha256 = sha256 == null ? "" : sha256;
            this.notes = notes == null ? "" : notes;
        }

        public String getVersion() {
            return version;
        }

        public long getVersionCode() {
            return versionCode;
        }

        public String getApkName() {
            return apkName;
        }

        public String getUrl() {
            return url;
        }

        public long getSize() {
            return size;
        }

        public String getSha256() {
            return sha256;
        }

        public String getNotes() {
            return notes;
        }
    }

    /**
     * Compares semantic versions numerically per segment. Leading whitespace and a
     * single {@code v}/{@code V} prefix are ignored, and {@code +build} metadata is
     * discarded. A release without a pre-release suffix sorts above its prereleases
     * (e.g. {@code 2.2.8-beta.1 < 2.2.8}).
     */
    public static int compareVersions(String a, String b) {
        VersionParts pa = VersionParts.parse(a);
        VersionParts pb = VersionParts.parse(b);
        int maxCore = Math.max(pa.core.size(), pb.core.size());
        for (int i = 0; i < maxCore; i++) {
            long va = i < pa.core.size() ? pa.core.get(i) : 0L;
            long vb = i < pb.core.size() ? pb.core.get(i) : 0L;
            if (va != vb) return va < vb ? -1 : 1;
        }
        if (pa.pre.isEmpty() && pb.pre.isEmpty()) return 0;
        if (pa.pre.isEmpty()) return 1;
        if (pb.pre.isEmpty()) return -1;
        int maxPre = Math.max(pa.pre.size(), pb.pre.size());
        for (int i = 0; i < maxPre; i++) {
            if (i >= pa.pre.size()) return -1;
            if (i >= pb.pre.size()) return 1;
            String sa = pa.pre.get(i);
            String sb = pb.pre.get(i);
            boolean na = NUMERIC_TOKEN.matcher(sa).matches();
            boolean nb = NUMERIC_TOKEN.matcher(sb).matches();
            int cmp;
            if (na && nb) {
                String da = stripLeadingZeros(sa);
                String db = stripLeadingZeros(sb);
                cmp = da.length() != db.length() ? Integer.compare(da.length(), db.length()) : da.compareTo(db);
            } else if (na != nb) {
                cmp = na ? -1 : 1;
            } else {
                cmp = sa.compareTo(sb);
            }
            if (cmp != 0) return cmp < 0 ? -1 : 1;
        }
        return 0;
    }

    /** Normalizes a version/tag string into bare version text without leading v/V or build metadata. */
    public static String normalizeVersion(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        s = VERSION_PREFIX.matcher(s).replaceFirst("");
        int plus = s.indexOf('+');
        if (plus >= 0) s = s.substring(0, plus);
        return s.trim();
    }

    /**
     * Validates that a download URL is HTTPS on github.com or a subdomain of
     * githubusercontent.com (plus any explicitly allowed hosts), with no userinfo
     * and no private/loopback IP literal host.
     */
    public static boolean isSafeDownloadUrl(String url) {
        return isSafeDownloadUrl(url, null, false);
    }

    public static boolean isSafeDownloadUrl(String url, String allowedExtraHost) {
        return isSafeDownloadUrl(url, allowedExtraHost, false);
    }

    /**
     * @param url candidate URL
     * @param allowedExtraHost optional additional hostname that is explicitly trusted
     * @param allowHttp explicitly permits plain HTTP (intended for local tests only)
     */
    public static boolean isSafeDownloadUrl(String url, String allowedExtraHost, boolean allowHttp) {
        URI uri = parseHttpUri(url);
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if ("http".equals(scheme)) {
            if (!allowHttp) return false;
        } else if (!"https".equals(scheme)) {
            return false;
        }
        if (uri.getUserInfo() != null || (uri.getRawAuthority() != null && uri.getRawAuthority().contains("@"))) {
            return false;
        }
        String host = uri.getHost();
        if (host == null || host.trim().isEmpty()) return false;
        host = host.toLowerCase(Locale.ROOT);
        if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
        if (isPrivateOrLocalHost(host)) return false;
        if (isAllowedPublicHost(host)) return true;
        if (allowedExtraHost != null && !allowedExtraHost.trim().isEmpty()) {
            String extra = allowedExtraHost.trim().toLowerCase(Locale.ROOT);
            return host.equals(extra) && !isPrivateOrLocalHost(extra);
        }
        return false;
    }

    /** Extracts host of a URL in lowercase. */
    public static String hostOf(String url) {
        URI uri = parseHttpUri(url);
        return uri != null && uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
    }

    /**
     * Resolves an APK location from a manifest against the feed URL directory.
     * Absolute URLs are checked with {@link #isSafeDownloadUrl(String, String)}.
     * Relative filenames/URLs are resolved under the feed directory.
     */
    public static String resolveApkUrl(String manifestUrl, String apkName, String version, String feedUrl)
        throws IOException {
        String feed = (feedUrl == null || feedUrl.trim().isEmpty()) ? DEFAULT_FEED_URL : feedUrl.trim();
        URI feedUri = parseHttpUri(feed);
        if (feedUri == null) throw new IOException("更新源地址无效");
        String candidate = firstNonBlank(manifestUrl, apkName);
        if (candidate == null) {
            String bare = normalizeVersion(version);
            if (bare.isEmpty()) throw new IOException("更新清单缺少版本号");
            candidate = defaultApkFileName(bare);
        }
        URI resolved;
        try {
            if (candidate.matches("(?i)^[a-z][a-z0-9+.-]*:.*")) {
                resolved = new URI(candidate);
            } else {
                String cleaned = candidate.replace('\\', '/');
                while (cleaned.startsWith("/")) cleaned = cleaned.substring(1);
                if (cleaned.startsWith("../")) throw new IOException("APK 相对路径不允许越级目录");
                resolved = feedUri.resolve(cleaned);
            }
        } catch (IllegalArgumentException | URISyntaxException e) {
            throw new IOException("APK 下载地址格式无效");
        }
        String out = resolved.toString();
        String feedHost = feedUri.getHost() != null ? feedUri.getHost().toLowerCase(Locale.ROOT) : "";
        String resolvedHost = resolved.getHost() != null ? resolved.getHost().toLowerCase(Locale.ROOT) : "";
        boolean httpAllowed = "http".equalsIgnoreCase(feedUri.getScheme());
        if (resolved.getUserInfo() != null || (resolved.getRawAuthority() != null && resolved.getRawAuthority().contains("@"))) {
            throw new IOException("APK 下载地址不能包含用户名或密码");
        }
        if (isPrivateOrLocalHost(resolvedHost)) {
            throw new IOException("APK 下载地址指向内网或本机地址");
        }
        if (!isSafeDownloadUrl(out, feedHost, httpAllowed)) {
            throw new IOException("APK 下载地址未通过安全校验");
        }
        return out;
    }

    /** Validates a feed URL: HTTPS (unless allowHttp), no userinfo, no private/loopback host. */
    public static boolean isSafeFeedUrl(String url, boolean allowHttp) {
        URI uri = parseHttpUri(url);
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if ("http".equals(scheme)) {
            if (!allowHttp) return false;
        } else if (!"https".equals(scheme)) {
            return false;
        }
        if (uri.getUserInfo() != null || (uri.getRawAuthority() != null && uri.getRawAuthority().contains("@"))) {
            return false;
        }
        String host = uri.getHost();
        return host != null && !isPrivateOrLocalHost(host.toLowerCase(Locale.ROOT));
    }

    /** Parses {@code android-latest.json} and resolves its APK download URL using the default feed URL. */
    public static UpdateManifest parseManifest(String json) throws IOException {
        return parseManifest(json, DEFAULT_FEED_URL);
    }

    /** Parses {@code android-latest.json} and resolves its APK download URL relative to {@code feedUrl}. */
    public static UpdateManifest parseManifest(String json, String feedUrl) throws IOException {
        if (json == null || json.trim().isEmpty()) throw new IOException("更新清单为空");
        Object root = new JsonParser(json).parse();
        if (!(root instanceof Map)) throw new IOException("更新清单格式错误：根节点必须是对象");
        Map<?, ?> obj = (Map<?, ?>) root;

        String versionRaw = stringField(obj, "version");
        String version = normalizeVersion(versionRaw);
        if (version.isEmpty()) throw new IOException("更新清单缺少 version 字段");

        long versionCode = longField(obj, "versionCode", 0L);
        if (versionCode <= 0L) versionCode = defaultVersionCode(version);

        String apkName = stringField(obj, "apkName");
        String explicitUrl = stringField(obj, "url");
        if (explicitUrl.isEmpty()) explicitUrl = stringField(obj, "apkUrl");
        String feed = (feedUrl == null || feedUrl.trim().isEmpty()) ? DEFAULT_FEED_URL : feedUrl.trim();
        String resolvedUrl = resolveApkUrl(explicitUrl, apkName, version, feed);

        long size = longField(obj, "size", 0L);
        if (size < 0L) size = 0L;

        String sha256 = stringField(obj, "sha256").trim().toLowerCase(Locale.ROOT);
        if (!sha256.isEmpty() && !HEX64.matcher(sha256).matches()) {
            sha256 = "";
        }

        String notes = stringField(obj, "notes");
        String effectiveApkName = apkName.isEmpty() ? fileNameFromUrl(resolvedUrl) : apkName;
        return new UpdateManifest(version, versionCode, effectiveApkName, resolvedUrl, size, sha256, notes);
    }

    /** Extracts the release tag (e.g. {@code v2.2.8}) from a GitHub release tag URL. */
    public static String parseTagFromUrl(String url) {
        if (url == null || url.isEmpty()) return "";
        Matcher m = TAG_PATTERN.matcher(url);
        if (!m.find()) return "";
        String tag = m.group(1);
        try {
            tag = URLDecoder.decode(tag, StandardCharsets.UTF_8.name());
        } catch (Exception ignored) {
            // keep raw tag
        }
        return tag.trim();
    }

    /** Alias matching the release-redirect fallback naming in the spec. */
    public static String extractLatestTagFromReleaseUrl(String finalUrl) {
        return parseTagFromUrl(finalUrl);
    }

    /** Builds the release download base for a tag: {@code .../releases/download/<tag>}. */
    public static String downloadBaseForTag(String tag, String feedUrl) {
        String releasesBase = releasesRootFromFeed(feedUrl);
        return releasesBase + "/download/" + tag;
    }

    /** Strips trailing {@code /android-latest.json} (or filename) to obtain the release root. */
    public static String releasesRootFromFeed(String feedUrl) {
        String feed = (feedUrl == null || feedUrl.trim().isEmpty()) ? DEFAULT_FEED_URL : feedUrl.trim();
        String clean = feed;
        int q = clean.indexOf('?');
        if (q >= 0) clean = clean.substring(0, q);
        int hash = clean.indexOf('#');
        if (hash >= 0) clean = clean.substring(0, hash);
        while (clean.endsWith("/")) clean = clean.substring(0, clean.length() - 1);
        if (clean.endsWith("/android-latest.json")) {
            clean = clean.substring(0, clean.length() - "/android-latest.json".length());
        } else {
            int slash = clean.lastIndexOf('/');
            if (clean.endsWith(".json") && slash >= 0) {
                clean = clean.substring(0, slash);
            }
        }
        while (clean.endsWith("/")) clean = clean.substring(0, clean.length() - 1);
        if (clean.endsWith("/latest/download")) {
            clean = clean.substring(0, clean.length() - "/latest/download".length());
        } else if (clean.endsWith("/latest")) {
            clean = clean.substring(0, clean.length() - "/latest".length());
        } else if (clean.endsWith("/download")) {
            clean = clean.substring(0, clean.length() - "/download".length());
        }
        return clean;
    }

    /**
     * Extracts plain-text release notes for {@code tag} from a GitHub releases Atom feed.
     * Returns empty string when no matching entry is found.
     */
    public static String extractNotesFromAtom(String atomXml, String tag) {
        if (atomXml == null || atomXml.isEmpty() || tag == null || tag.isEmpty()) return "";
        String bare = normalizeVersion(tag);
        Matcher entryMatcher = Pattern.compile("(?is)<entry\\b[^>]*>(.*?)</entry>").matcher(atomXml);
        while (entryMatcher.find()) {
            String entry = entryMatcher.group(1);
            String id = firstGroup(entry, "(?is)<id\\b[^>]*>(.*?)</id>");
            String link = firstGroup(entry, "(?is)<link\\b[^>]*href=[\"']([^\"']+)[\"']");
            boolean matchesTag = id.contains("/tag/" + tag) || link.contains("/tag/" + tag)
                || (!tag.equals(bare) && (id.endsWith("/" + bare) || link.endsWith("/" + bare)));
            if (!matchesTag) continue;
            String content = firstGroup(entry, "(?is)<content\\b[^>]*>(.*?)</content>");
            if (content.isEmpty()) content = firstGroup(entry, "(?is)<summary\\b[^>]*>(.*?)</summary>");
            return cleanHtmlToPlainText(content);
        }
        return "";
    }

    /** Reads at most {@code maxBytes} from a stream as UTF-8 (one extra byte triggers overflow error). */
    public static String readUtf8Limited(InputStream in, int maxBytes) throws IOException {
        if (in == null) throw new IOException("响应流为空");
        ByteArrayOutputStream out = new ByteArrayOutputStream(Math.min(maxBytes, 65536));
        byte[] buf = new byte[8192];
        long total = 0L;
        int n;
        while ((n = in.read(buf)) != -1) {
            if (n == 0) continue;
            total += n;
            if (total > maxBytes) throw new IOException("响应内容超过大小限制");
            out.write(buf, 0, n);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    public static String defaultApkFileName(String version) {
        return "JIZURA-android-" + normalizeVersion(version) + ".apk";
    }

    public static long defaultVersionCode(String version) {
        String bare = normalizeVersion(version);
        int dash = bare.indexOf('-');
        if (dash >= 0) bare = bare.substring(0, dash);
        String[] parts = bare.split("\\.");
        long maj = parts.length > 0 ? parseLongSafe(parts[0]) : 0L;
        long min = parts.length > 1 ? parseLongSafe(parts[1]) : 0L;
        long pat = parts.length > 2 ? parseLongSafe(parts[2]) : 0L;
        return maj * 10000L + min * 100L + pat;
    }

    private static long parseLongSafe(String s) {
        try {
            long v = Long.parseLong(s.trim());
            return v < 0 ? 0 : v;
        } catch (Exception e) {
            return 0L;
        }
    }

    private static URI parseHttpUri(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty() || s.indexOf(' ') >= 0 || s.indexOf('\\') >= 0
            || s.indexOf('\t') >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0) {
            return null;
        }
        try {
            URI uri = new URI(s);
            if (uri.getScheme() == null) return null;
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            if (!"https".equals(scheme) && !"http".equals(scheme)) return null;
            if (uri.getRawAuthority() != null && uri.getRawAuthority().contains("@")) {
                return null;
            }
            return uri;
        } catch (URISyntaxException e) {
            return null;
        }
    }

    private static boolean isAllowedPublicHost(String host) {
        if ("github.com".equals(host)) return true;
        return host.endsWith(".githubusercontent.com") && host.length() > ".githubusercontent.com".length();
    }

    private static boolean isPrivateOrLocalHost(String host) {
        if (host == null || host.isEmpty()) return true;
        String h = host.toLowerCase(Locale.ROOT);
        if (h.equals("localhost") || h.endsWith(".localhost") || h.equals("0.0.0.0")) return true;
        if (h.indexOf(':') >= 0 || h.startsWith("[") || h.endsWith(".local")) return true;
        if (h.matches("^\\d+\\.\\d+\\.\\d+\\.\\d+$")) {
            String[] parts = h.split("\\.");
            int a = (int) parseLongSafe(parts[0]);
            int b = (int) parseLongSafe(parts[1]);
            if (a == 0 || a == 10 || a == 127) return true;
            if (a == 169 && b == 254) return true;
            if (a == 172 && b >= 16 && b <= 31) return true;
            if (a == 192 && b == 168) return true;
            if (a == 100 && b >= 64 && b <= 127) return true;
        }
        return h.indexOf('.') < 0;
    }

    private static String fileNameFromUrl(String url) {
        try {
            URL u = new URL(url);
            String p = u.getPath();
            int slash = p.lastIndexOf('/');
            return slash >= 0 ? p.substring(slash + 1) : p;
        } catch (Exception e) {
            return "JIZURA-android.apk";
        }
    }

    private static String stringField(Map<?, ?> obj, String key) {
        Object v = obj.get(key);
        return v instanceof String ? (String) v : "";
    }

    private static long longField(Map<?, ?> obj, String key, long fallback) {
        Object v = obj.get(key);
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

    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.trim().isEmpty()) return v.trim();
        }
        return null;
    }

    private static String stripLeadingZeros(String s) {
        int i = 0;
        while (i < s.length() - 1 && s.charAt(i) == '0') i++;
        return s.substring(i);
    }

    private static String firstGroup(String src, String regex) {
        Matcher m = Pattern.compile(regex).matcher(src);
        return m.find() ? m.group(1).trim() : "";
    }

    private static String cleanHtmlToPlainText(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String s = raw;
        if (s.startsWith("<![CDATA[") && s.endsWith("]]>")) {
            s = s.substring(9, s.length() - 3);
        }
        s = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
            .replace("&#39;", "'").replace("&apos;", "'").replace("&nbsp;", " ");
        s = s.replaceAll("(?is)<br\\s*/?>", "\n")
            .replaceAll("(?is)</p\\s*>", "\n")
            .replaceAll("(?is)</li\\s*>", "\n")
            .replaceAll("(?is)<li\\b[^>]*>", "• ");
        s = s.replaceAll("(?is)<[^>]+>", "");
        s = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
            .replace("&#39;", "'").replace("&amp;", "&");
        s = s.replace("\r\n", "\n").replace('\r', '\n');
        s = s.replaceAll("[ \\t]+\\n", "\n").replaceAll("\\n{3,}", "\n\n").trim();
        if (s.length() > 1500) s = s.substring(0, 1500).trim();
        return s;
    }

    private static final class VersionParts {
        final List<Long> core = new ArrayList<>();
        final List<String> pre = new ArrayList<>();

        static VersionParts parse(String raw) {
            VersionParts p = new VersionParts();
            String s = normalizeVersion(raw);
            int dash = s.indexOf('-');
            String corePart = dash >= 0 ? s.substring(0, dash) : s;
            String prePart = dash >= 0 ? s.substring(dash + 1) : "";
            String[] segs = corePart.isEmpty() ? new String[0] : corePart.split("\\.");
            for (String seg : segs) {
                StringBuilder digits = new StringBuilder();
                for (int i = 0; i < seg.length(); i++) {
                    char c = seg.charAt(i);
                    if (c >= '0' && c <= '9') digits.append(c);
                    else break;
                }
                p.core.add(digits.length() == 0 ? 0L : parseLongSafe(digits.toString()));
            }
            if (!prePart.isEmpty()) {
                for (String token : prePart.split("\\.")) {
                    Matcher m = Pattern.compile("[0-9]+|[a-zA-Z]+").matcher(token);
                    while (m.find()) p.pre.add(m.group());
                }
            }
            return p;
        }
    }

    /** Minimal recursive-descent JSON parser supporting objects, arrays, strings, numbers, booleans and null. */
    private static final class JsonParser {
        private final String src;
        private int pos;

        JsonParser(String src) {
            this.src = src;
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
            if (pos >= src.length() || !Character.isDigit(src.charAt(pos))) throw error("非法数字");
            if (src.charAt(pos) == '0') {
                pos++;
            } else {
                while (pos < src.length() && Character.isDigit(src.charAt(pos))) pos++;
            }
            boolean isDouble = false;
            if (peek('.')) {
                isDouble = true;
                pos++;
                if (pos >= src.length() || !Character.isDigit(src.charAt(pos))) throw error("非法小数");
                while (pos < src.length() && Character.isDigit(src.charAt(pos))) pos++;
            }
            if (peek('e') || peek('E')) {
                isDouble = true;
                pos++;
                if (peek('+') || peek('-')) pos++;
                if (pos >= src.length() || !Character.isDigit(src.charAt(pos))) throw error("非法指数");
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
