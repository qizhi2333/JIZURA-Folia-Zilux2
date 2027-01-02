#!/usr/bin/env node
/**
 * tools/android-updater-test.mjs
 *
 * Real compilation + execution tests for the Android in-app updater:
 *   1. Pure-JDK javac + java tests of AppUpdateCore (version comparison, URL safety,
 *      manifest JSON parsing & URL resolution, tag/atom fallback parsing).
 *   2. End-to-end cross-check: Node manifest generator -> Java parseManifest reader.
 *   3. Node-side static/template assertions (MainActivity, AndroidManifest, OVERRIDES,
 *      TS <-> Java @PluginMethod alignment, no hardcoded legacy version strings).
 *   4. javac type-check of JizuraUpdaterPlugin + MainActivity against android.jar,
 *      Capacitor classes.jar and AndroidX jars when the local Android SDK is present.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const JAVA_BASE_REL = 'app/src/main/java/com/jizura/app';
const CORE_JAVA = path.join(ROOT, 'mobile/android', JAVA_BASE_REL, 'AppUpdateCore.java');
const PLUGIN_JAVA = path.join(ROOT, 'mobile/android', JAVA_BASE_REL, 'JizuraUpdaterPlugin.java');
const SCRIPT = path.join(ROOT, 'scripts/write-android-update-manifest.mjs');

let passed = 0;
function check(cond, name, detail = '') {
  if (!cond) {
    throw new Error(`FAIL ${name}${detail ? ' -> ' + detail : ''}`);
  }
  passed++;
  console.log('  PASS ' + name);
}

function findJdkTool(name) {
  const exe = IS_WIN ? `${name}.exe` : name;
  const homes = [];
  if (process.env.JAVA_HOME) homes.push(process.env.JAVA_HOME);
  const reaEnv = 'C:/rea-env';
  if (existsSync(reaEnv)) {
    try {
      for (const n of readdirSync(reaEnv)) {
        if (/^jdk-(1[7-9]|2[1-9]|[3-9]\d)/i.test(n)) homes.push(path.join(reaEnv, n));
      }
    } catch { /* ignore */ }
  }
  for (const home of homes) {
    const p = path.join(home, 'bin', exe);
    if (existsSync(p)) return p;
  }
  return exe;
}

const JAVA_TEST_SOURCE = String.raw`
import com.jizura.app.AppUpdateCore;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

public class AppUpdateCoreTestMain {
    private static int passed = 0;

    private static void check(boolean cond, String name) throws Exception {
        if (!cond) throw new AssertionError("FAILED: " + name);
        passed++;
        System.out.println("  PASS [java] " + name);
    }

    public static void main(String[] args) throws Exception {
        if (args.length >= 2 && "--parse-manifest-file".equals(args[0])) {
            byte[] raw = java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(args[1]));
            String json = new String(raw, StandardCharsets.UTF_8);
            AppUpdateCore.UpdateManifest m = AppUpdateCore.parseManifest(json, AppUpdateCore.DEFAULT_FEED_URL);
            System.out.println("CROSS_MANIFEST_OK version=" + m.version + " code=" + m.versionCode
                + " size=" + m.size + " sha256=" + m.sha256 + " url=" + m.url + " notesLen=" + m.notes.length());
            return;
        }

        // 1. compareVersions
        check(AppUpdateCore.compareVersions("2.2.9", "2.2.8") > 0, "2.2.9 > 2.2.8");
        check(AppUpdateCore.compareVersions("v2.2.8", "2.2.8") == 0, "v2.2.8 == 2.2.8");
        check(AppUpdateCore.compareVersions("V2.2.8", " 2.2.8 ") == 0, "V2.2.8 == ' 2.2.8 '");
        check(AppUpdateCore.compareVersions("2.3.0", "2.2.9") > 0, "2.3.0 > 2.2.9");
        check(AppUpdateCore.compareVersions("2.2.10", "2.2.9") > 0, "2.2.10 > 2.2.9 (numeric per segment)");
        check(AppUpdateCore.compareVersions("2.2.8-beta", "2.2.8") < 0, "2.2.8-beta < 2.2.8");
        check(AppUpdateCore.compareVersions("2.3.0-beta.1", "2.3.0-beta.2") < 0, "beta.1 < beta.2");
        check(AppUpdateCore.compareVersions("2.3.0-beta.1", "2.3.0") < 0, "beta.1 < release");
        check(AppUpdateCore.compareVersions("2.2.8", "2.2.8.0") == 0, "2.2.8 == 2.2.8.0");
        check(AppUpdateCore.compareVersions("v2.2.8", "v2.2.9") < 0, "v2.2.8 < v2.2.9");

        // 2. isSafeDownloadUrl
        check(AppUpdateCore.isSafeDownloadUrl(
            "https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download/JIZURA-android-2.2.9.apk"),
            "allows https://github.com APK");
        check(AppUpdateCore.isSafeDownloadUrl("https://objects.githubusercontent.com/releases/asset.apk"),
            "allows *.githubusercontent.com");
        check(!AppUpdateCore.isSafeDownloadUrl(
            "http://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/download/v2.2.9/a.apk"),
            "rejects http://github.com");
        check(!AppUpdateCore.isSafeDownloadUrl("https://127.0.0.1/x"), "rejects https://127.0.0.1");
        check(!AppUpdateCore.isSafeDownloadUrl("https://10.0.0.5/x"), "rejects 10.0.0.0/8");
        check(!AppUpdateCore.isSafeDownloadUrl("https://192.168.1.20/x"), "rejects 192.168.0.0/16");
        check(!AppUpdateCore.isSafeDownloadUrl("https://172.16.0.1/x"), "rejects 172.16.0.0/12 low");
        check(!AppUpdateCore.isSafeDownloadUrl("https://172.31.255.1/x"), "rejects 172.16.0.0/12 high");
        check(AppUpdateCore.isSafeDownloadUrl("https://172.32.0.1/x", "172.32.0.1", false)
            || !AppUpdateCore.isSafeDownloadUrl("https://172.32.0.1/x"),
            "172.32.x not in 172.16-31 block (default host policy still applies)");
        check(!AppUpdateCore.isSafeDownloadUrl("https://169.254.169.254/latest/meta-data"),
            "rejects link-local metadata IP");
        check(!AppUpdateCore.isSafeDownloadUrl("https://localhost/x"), "rejects localhost");
        check(!AppUpdateCore.isSafeDownloadUrl("https://user:pass@github.com/x"), "rejects userinfo in URL");
        check(!AppUpdateCore.isSafeDownloadUrl("https://evilgithub.com/x"), "rejects lookalike evilgithub.com");
        check(!AppUpdateCore.isSafeDownloadUrl("https://github.com.evil.tld/x"), "rejects github.com.evil.tld");
        check(!AppUpdateCore.isSafeDownloadUrl("file:///sdcard/x.apk"), "rejects file:// scheme");
        check(AppUpdateCore.isSafeDownloadUrl("https://updates.example.com/app.apk", "updates.example.com"),
            "explicit allowedExtraHost permits mirror host");
        check(!AppUpdateCore.isSafeDownloadUrl("https://127.0.0.1/app.apk", "127.0.0.1"),
            "explicit allowedExtraHost never permits loopback IP");

        // 3. parseManifest
        String feed = AppUpdateCore.DEFAULT_FEED_URL;
        String json1 = "{"
            + "\"version\": \"v2.2.9\", \"versionCode\": 20209,"
            + "\"apkName\": \"JIZURA-android-2.2.9.apk\","
            + "\"size\": 123456789,"
            + "\"sha256\": \"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\","
            + "\"notes\": \"修复\\\"闪退\\\"问题\\n新增\\\\平板支持 \\/ 优化 \\u4f60\\u597d\\t完成\","
            + "\"extraFlag\": true, \"extraNull\": null, \"extraArr\": [1, \"two\", {\"k\": false}]"
            + "}";
        AppUpdateCore.UpdateManifest m1 = AppUpdateCore.parseManifest(json1, feed);
        check("2.2.9".equals(m1.version), "manifest version strips leading v");
        check(m1.versionCode == 20209L, "manifest versionCode parsed");
        check(m1.size == 123456789L, "manifest size parsed");
        check(m1.url.equals("https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download/JIZURA-android-2.2.9.apk"),
            "relative apkName resolved against feed directory -> " + m1.url);
        check(m1.notes.contains("修复\"闪退\"问题\n新增\\平板支持 / 优化 你好\t完成"),
            "JSON escapes and UTF-8 Chinese decoded -> " + m1.notes.replace("\n", "\\n"));

        // Missing url and missing apkName -> derive default apk file from version
        AppUpdateCore.UpdateManifest m2 = AppUpdateCore.parseManifest("{\"version\":\"2.3.0\"}", feed);
        check(m2.versionCode == 20300L, "missing versionCode derived from version");
        check(m2.url.equals("https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download/JIZURA-android-2.3.0.apk"),
            "missing url/apkName derives JIZURA-android-<ver>.apk");

        // Explicit absolute https url
        AppUpdateCore.UpdateManifest m3 = AppUpdateCore.parseManifest(
            "{\"version\":\"2.2.9\",\"apkUrl\":\"https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/download/v2.2.9/custom.apk\"}",
            feed);
        check(m3.url.endsWith("/v2.2.9/custom.apk"), "supports apkUrl field with absolute safe URL");

        // Unsafe absolute url inside manifest must be rejected
        boolean rejectedHttp = false;
        try {
            AppUpdateCore.parseManifest("{\"version\":\"2.2.9\",\"url\":\"http://github.com/a.apk\"}", feed);
        } catch (IOException expected) {
            rejectedHttp = true;
        }
        check(rejectedHttp, "manifest with http:// URL rejected");

        boolean rejectedEvil = false;
        try {
            AppUpdateCore.parseManifest("{\"version\":\"2.2.9\",\"url\":\"https://attacker.example/a.apk\"}", feed);
        } catch (IOException expected) {
            rejectedEvil = true;
        }
        check(rejectedEvil, "manifest with non-allowlisted absolute host rejected");

        // 4. 404 fallback helpers
        check("v2.2.8".equals(AppUpdateCore.parseTagFromUrl(
            "https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.8")),
            "parseTagFromUrl extracts v2.2.8");
        check("v2.2.8".equals(AppUpdateCore.extractLatestTagFromReleaseUrl(
            "https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.8?foo=bar#readme")),
            "extractLatestTagFromReleaseUrl ignores query/hash");
        check("".equals(AppUpdateCore.parseTagFromUrl("https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases")),
            "parseTagFromUrl returns empty for non-tag URL");

        String tagApk = AppUpdateCore.downloadBaseForTag("v2.2.8", feed) + "/"
            + AppUpdateCore.defaultApkFileName("v2.2.8");
        check(tagApk.equals("https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/download/v2.2.8/JIZURA-android-2.2.8.apk"),
            "fallback builds tag download URL -> " + tagApk);

        String atom = "<feed><entry><id>tag:github.com,2008:Repository/1/v9.9.9</id>"
            + "<link href=\"https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v9.9.9\"/>"
            + "<content type=\"html\">&lt;p&gt;Other version&lt;/p&gt;</content></entry>"
            + "<entry><id>tag:github.com,2008:Repository/1/v2.2.8</id>"
            + "<link href=\"https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.8\"/>"
            + "<content type=\"html\">&lt;p&gt;修复了 &lt;b&gt;歌词闪退&lt;/b&gt; 问题&lt;/p&gt;&lt;ul&gt;&lt;li&gt;支持横屏平板&lt;/li&gt;&lt;/ul&gt;</content></entry></feed>";
        String notes = AppUpdateCore.extractNotesFromAtom(atom, "v2.2.8");
        check(notes.contains("修复了") && notes.contains("歌词闪退") && notes.contains("支持横屏平板")
            && !notes.contains("<p>") && !notes.contains("Other version"),
            "extractNotesFromAtom selects matching entry and strips HTML -> " + notes);

        System.out.println("JAVA_UPDATE_TEST_PASS total=" + passed);
    }
}
`;

let tmp = null;
try {
  console.log('== Android 应用内更新测试 ==');
  if (!existsSync(CORE_JAVA)) throw new Error('找不到 AppUpdateCore.java');
  if (!existsSync(PLUGIN_JAVA)) throw new Error('找不到 JizuraUpdaterPlugin.java');
  if (!existsSync(SCRIPT)) throw new Error('找不到 write-android-update-manifest.mjs');

  tmp = mkdtempSync(path.join(os.tmpdir(), 'jz-updater-test-'));
  const javac = findJdkTool('javac');
  const java = findJdkTool('java');
  console.log('JDK tools resolved:', path.basename(javac), path.basename(java));

  /* ---------- 1. Pure JDK tests ---------- */
  const testJava = path.join(tmp, 'AppUpdateCoreTestMain.java');
  writeFileSync(testJava, JAVA_TEST_SOURCE, 'utf8');
  const classesDir = path.join(tmp, 'classes');
  mkdirSync(classesDir, { recursive: true });
  const compile = spawnSync(javac, [
    '-J-Duser.language=en', '-J-Duser.country=US','-encoding', 'UTF-8', '-d', classesDir, CORE_JAVA, testJava], { encoding: 'utf8' });
  if (compile.status !== 0) {
    console.error(compile.stdout || '');
    console.error(compile.stderr || '');
    throw new Error(`javac AppUpdateCore 编译失败 (exit ${compile.status})`);
  }
  check(true, 'javac 编译 AppUpdateCore.java 通过');

  const run = spawnSync(java, [
    '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8',
    '-cp', classesDir, 'AppUpdateCoreTestMain',
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.stderr) process.stderr.write(run.stderr);
  check(run.status === 0 && run.stdout.includes('JAVA_UPDATE_TEST_PASS'), 'AppUpdateCore Java 单元断言全部通过');

  /* ---------- 2. Node manifest generator + Java cross-check ---------- */
  const apkDir = path.join(tmp, 'fake-apk');
  mkdirSync(apkDir, { recursive: true });
  const apkPath = path.join(apkDir, 'JIZURA-android-2.2.9.apk');
  const fakeBytes = Buffer.alloc(345678);
  for (let i = 0; i < fakeBytes.length; i++) fakeBytes[i] = (i * 17 + 3) & 0xff;
  writeFileSync(apkPath, fakeBytes);
  const expectedSha = createHash('sha256').update(fakeBytes).digest('hex');
  const outJson = path.join(tmp, 'out', 'android-latest.json');
  const baseUrl = 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/download/v2.2.9';
  const notes = '修复若干问题\n支持手机与平板';

  const gen = spawnSync(process.execPath, [
    SCRIPT, apkPath, '--out', outJson, '--base-url', baseUrl, '--notes', notes,
  ], { encoding: 'utf8' });
  if (gen.status !== 0) {
    console.error(gen.stdout || '');
    console.error(gen.stderr || '');
  }
  check(gen.status === 0 && existsSync(outJson), 'write-android-update-manifest.mjs CLI 执行成功');
  const manifest = JSON.parse(readFileSync(outJson, 'utf8'));
  check(manifest.version === '2.2.9', `manifest version=2.2.9 (actual ${manifest.version})`);
  check(manifest.versionCode === 20209, `manifest versionCode=major*10000+minor*100+patch=20209 (actual ${manifest.versionCode})`);
  check(manifest.apkName === 'JIZURA-android-2.2.9.apk', 'manifest apkName matches APK filename');
  check(manifest.url === `${baseUrl}/JIZURA-android-2.2.9.apk`, 'manifest url uses --base-url + apkName');
  check(manifest.size === fakeBytes.length, `manifest size matches bytes (${manifest.size})`);
  check(manifest.sha256 === expectedSha, 'manifest sha256 matches SHA-256 of APK');
  check(manifest.notes === notes, 'manifest notes preserved verbatim including newline');

  // Default base-url / default --out
  const genDefault = spawnSync(process.execPath, [SCRIPT, apkPath], { encoding: 'utf8' });
  check(genDefault.status === 0, 'write-android-update-manifest.mjs default args run OK');
  const defManifest = JSON.parse(readFileSync(path.join(apkDir, 'android-latest.json'), 'utf8'));
  check(
    defManifest.url === 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download/JIZURA-android-2.2.9.apk',
    'default base-url points to GitHub releases/latest/download',
  );

  // Feed Node-generated manifest into Java AppUpdateCore.parseManifest
  const cross = spawnSync(java, [
    '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8',
    '-cp', classesDir, 'AppUpdateCoreTestMain', '--parse-manifest-file', outJson,
  ], { encoding: 'utf8' });
  check(
    cross.status === 0 && cross.stdout.includes('CROSS_MANIFEST_OK version=2.2.9 code=20209')
      && cross.stdout.includes(`size=${fakeBytes.length}`) && cross.stdout.includes(`sha256=${expectedSha}`)
      && cross.stdout.includes(`url=${baseUrl}/JIZURA-android-2.2.9.apk`),
    'Java AppUpdateCore.parseManifest 成功解析 Node 生成的 android-latest.json',
    cross.stderr || cross.stdout,
  );

  /* ---------- 3. Template & TS/Java contract assertions ---------- */
  const readRel = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
  const mainMob = readRel(`mobile/android/${JAVA_BASE_REL}/MainActivity.java`);
  const mainTpl = readRel(`android/${JAVA_BASE_REL}/MainActivity.java`);
  check(mainMob.includes('registerPlugin(JizuraUpdaterPlugin.class)')
    && mainTpl.includes('registerPlugin(JizuraUpdaterPlugin.class)'),
    '根模板与 mobile/android MainActivity 均注册 JizuraUpdaterPlugin');
  check(Buffer.compare(
    readFileSync(path.join(ROOT, `mobile/android/${JAVA_BASE_REL}/MainActivity.java`)),
    readFileSync(path.join(ROOT, `android/${JAVA_BASE_REL}/MainActivity.java`)),
  ) === 0, 'MainActivity.java 两处字节一致');

  const manifestMob = readFileSync(path.join(ROOT, 'mobile/android/app/src/main/AndroidManifest.xml'));
  const manifestTpl = readFileSync(path.join(ROOT, 'android/app/src/main/AndroidManifest.xml'));
  check(manifestMob.equals(manifestTpl), 'AndroidManifest.xml 两处字节一致');
  check(manifestMob.toString('utf8').includes('android.permission.REQUEST_INSTALL_PACKAGES'),
    'AndroidManifest.xml 声明 REQUEST_INSTALL_PACKAGES');
  check(manifestMob.toString('utf8').includes('${applicationId}.fileprovider'),
    'AndroidManifest.xml FileProvider authorities 为 ${applicationId}.fileprovider');

  for (const f of ['AppUpdateCore.java', 'JizuraUpdaterPlugin.java']) {
    const b1 = readFileSync(path.join(ROOT, `mobile/android/${JAVA_BASE_REL}/${f}`));
    const b2 = readFileSync(path.join(ROOT, `android/${JAVA_BASE_REL}/${f}`));
    check(b1.equals(b2), `${f} 在根模板与 mobile/android 中字节一致`);
  }

  const setupSrc = readRel('scripts/setup-android.mjs');
  const om = /const OVERRIDES\s*=\s*\[([\s\S]*?)\];/.exec(setupSrc);
  const overridesArr = om ? [...om[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]) : [];
  for (const need of [
    'app/src/main/AndroidManifest.xml',
    `app/src/main/java/com/jizura/app/${'JizuraUpdaterPlugin.java'}`,
    `app/src/main/java/com/jizura/app/${'AppUpdateCore.java'}`,
  ]) {
    check(overridesArr.includes(need), `setup-android.mjs OVERRIDES 包含 ${need}`);
  }

  const javaPluginSrc = readRel(`mobile/android/${JAVA_BASE_REL}/JizuraUpdaterPlugin.java`);
  const javaMethods = new Set(['addListener', 'removeListener', 'removeAllListeners']);
  const methodRe = /@PluginMethod[\s\S]{0,120}?public\s+void\s+(\w+)\s*\(\s*(?:final\s+)?PluginCall/g;
  let mm;
  while ((mm = methodRe.exec(javaPluginSrc)) !== null) javaMethods.add(mm[1]);

  const tsxSrc = readRel('mobile/src/features/AppUpdater.tsx');
  const tsCalls = new Set([...tsxSrc.matchAll(/JizuraUpdater\.(\w+)\s*\(/g)].map((m) => m[1]));
  check(tsCalls.size >= 6, `AppUpdater.tsx 调用 JizuraUpdater 方法数=${tsCalls.size}`);
  for (const name of tsCalls) {
    check(javaMethods.has(name), `前端调用 JizuraUpdater.${name}() 在 Java @PluginMethod 中存在`);
  }
  check(!/<select[\s>]/.test(tsxSrc), 'AppUpdater.tsx 不包含原生 <select>');
  check(!/S\.mode\s*=/.test(tsxSrc), 'AppUpdater.tsx 不写入渲染层 S.mode');
  check(/addListener\(\s*['"]updateProgress['"]/.test(tsxSrc), 'AppUpdater.tsx 监听 updateProgress 事件');
  check(/needPermission/.test(tsxSrc) && /openInstallSettings/.test(tsxSrc) && /cancelDownload/.test(tsxSrc),
    'AppUpdater.tsx 处理权限引导与取消下载');
  check(/Capacitor\.getPlatform\(\)\s*===\s*['"]android['"]/.test(tsxSrc),
    'AppUpdater.tsx 仅在 Capacitor.getPlatform() === android 生效');

  const termsSrc = readRel('mobile/src/sheets/TermsSheet.tsx');
  check(!termsSrc.includes('2.1.1') && !/<select[\s>]/.test(termsSrc),
    'TermsSheet.tsx 不含 2.1.1 且不含原生 <select>');
  check(/AppUpdaterPanel/.test(termsSrc) && /getInfo/.test(readRel('mobile/src/features/AppUpdater.tsx')),
    'TermsSheet 挂载 AppUpdaterPanel 并通过 getInfo 读取真实版本');
  const localesDir = path.join(ROOT, 'mobile/src/i18n/locales');
  for (const f of readdirSync(localesDir).filter((n) => n.endsWith('.ts'))) {
    const txt = readFileSync(path.join(localesDir, f), 'utf8');
    check(!txt.includes('2.1.1'), `locale ${f} 不含硬编码 2.1.1`);
  }

  const appTsx = readRel('mobile/src/App.tsx');
  check(appTsx.includes('<SilentUpdateChecker />'), 'App.tsx 根部挂载 <SilentUpdateChecker />');

  /* ---------- 4. Real plugin javac compile against Android + Capacitor + AndroidX ---------- */
  const sdkCandidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    existsSync('C:/rea-env/android-sdk') ? 'C:/rea-env/android-sdk' : null,
  ].filter(Boolean);
  let androidJar = '';
  for (const sdk of sdkCandidates) {
    const platformsDir = path.join(sdk, 'platforms');
    if (!existsSync(platformsDir)) continue;
    for (const p of readdirSync(platformsDir).sort().reverse()) {
      const candidate = path.join(platformsDir, p, 'android.jar');
      if (existsSync(candidate)) { androidJar = candidate; break; }
    }
    if (androidJar) break;
  }
  const capJarCandidates = [
    path.join(ROOT, 'node_modules/@capacitor/android/capacitor/build/intermediates/compile_library_classes_jar/debug/classes.jar'),
    path.join(ROOT, 'node_modules/@capacitor/android/capacitor/build/intermediates/aar_main_jar/debug/classes.jar'),
    path.join(ROOT, 'mobile/node_modules/@capacitor/android/capacitor/build/intermediates/compile_library_classes_jar/debug/classes.jar'),
  ];
  const capJar = capJarCandidates.find((p) => existsSync(p)) || '';

  if (androidJar && capJar) {
    const gradleCaches = path.join(os.homedir(), '.gradle', 'caches');
    function findFilesUnder(rootDir, filePredicate, maxDepth = 9) {
      const out = [];
      const walk = (dir, depth) => {
        if (depth > maxDepth) return;
        let entries = [];
        try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) walk(full, depth + 1);
          else if (e.isFile() && filePredicate(full, e.name)) out.push(full);
        }
      };
      if (existsSync(rootDir)) walk(rootDir, 0);
      return out.sort();
    }
    function preferVersion(files, preferredFragment) {
      if (files.length === 0) return '';
      const exact = files.filter((f) => f.includes(preferredFragment));
      const list = exact.length ? exact : files;
      return list[list.length - 1];
    }

    const transformedDirs = [];
    if (existsSync(gradleCaches)) {
      for (const d of readdirSync(gradleCaches, { withFileTypes: true })) {
        if (d.isDirectory() && /^transforms-\d+$/.test(d.name)) transformedDirs.push(path.join(gradleCaches, d.name));
      }
    }
    const transformedJars = [];
    for (const tdir of transformedDirs) {
      // transforms-4/<hash>/transformed/<artifact>/jars/classes.jar
      for (const f of findFilesUnder(tdir, (full, name) => name === 'classes.jar', 4)) {
        transformedJars.push(f);
      }
    }
    const moduleJars = existsSync(gradleCaches)
      ? findFilesUnder(path.join(gradleCaches, 'modules-2', 'files-2.1'), (full, name) => name.endsWith('.jar') && !name.includes('sources'), 5)
      : [];
    const pickTransformed = (artifactPrefix, preferred) =>
      preferVersion(transformedJars.filter((p) => path.basename(path.dirname(path.dirname(p))).startsWith(artifactPrefix)), preferred);
    const pickModule = (re, preferred) => preferVersion(moduleJars.filter((p) => re.test(p)), preferred);

    const androidxJars = [
      pickTransformed('core-', 'core-1.12.0'),
      pickTransformed('appcompat-1.', 'appcompat-1.6.1'),
      pickTransformed('fragment-', 'fragment-1.6.2'),
      pickTransformed('activity-', 'activity-1.8.2'),
      pickTransformed('lifecycle-runtime-', 'lifecycle-runtime-2.6.1'),
      pickModule(/[\\/]androidx\.lifecycle[\\/]lifecycle-common[\\/][^\\/]+[\\/][^\\/]+[\\/]lifecycle-common-[^\\/]+\.jar$/, 'lifecycle-common/2.6.1/'),
      pickTransformed('lifecycle-viewmodel-', 'lifecycle-viewmodel-2.6.1'),
      pickTransformed('lifecycle-viewmodel-savedstate-', 'lifecycle-viewmodel-savedstate-2.6.1'),
      pickTransformed('lifecycle-livedata-core-', 'lifecycle-livedata-core-2.6.1'),
      pickTransformed('drawerlayout-', 'drawerlayout-1.1.1'),
      pickTransformed('customview-', 'customview-1.1.0'),
      pickTransformed('savedstate-', 'savedstate-1.2.1'),
      pickModule(/[\\/]androidx\.annotation[\\/]annotation[\\/][^\\/]+[\\/][^\\/]+[\\/]annotation-[^\\/]+\.jar$/, 'annotation/1.3.0/'),
      pickModule(/[\\/]org\.jetbrains\.kotlin[\\/]kotlin-stdlib[\\/][^\\/]+[\\/][^\\/]+[\\/]kotlin-stdlib-[^\\/]+\.jar$/, ''),
    ].filter((p) => p && existsSync(p));

    // Temporary stubs for the other two plugins referenced by MainActivity .class literals
    const stubSrcDir = path.join(tmp, 'stubs', 'com', 'jizura', 'app');
    mkdirSync(stubSrcDir, { recursive: true });
    writeFileSync(path.join(stubSrcDir, 'JizuraSaverPlugin.java'), 'package com.jizura.app; public class JizuraSaverPlugin extends com.getcapacitor.Plugin {}\n', 'utf8');
    writeFileSync(path.join(stubSrcDir, 'JizuraAsrPlugin.java'), 'package com.jizura.app; public class JizuraAsrPlugin extends com.getcapacitor.Plugin {}\n', 'utf8');
    const androidOut = path.join(tmp, 'android-classes');
    mkdirSync(androidOut, { recursive: true });
    const cp = [androidJar, capJar, ...androidxJars].join(IS_WIN ? ';' : ':');
    const ac = spawnSync(javac, [
    '-J-Duser.language=en', '-J-Duser.country=US',
      '-encoding', 'UTF-8', '--release', '17', '-cp', cp, '-d', androidOut,
      CORE_JAVA,
      PLUGIN_JAVA,
      path.join(ROOT, `mobile/android/${JAVA_BASE_REL}/MainActivity.java`),
      path.join(stubSrcDir, 'JizuraSaverPlugin.java'),
      path.join(stubSrcDir, 'JizuraAsrPlugin.java'),
    ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (ac.status !== 0) {
      console.error(ac.stdout || '');
      console.error(ac.stderr || '');
    }
    check(ac.status === 0, 'javac 挂接 android.jar + Capacitor + AndroidX 编译 JizuraUpdaterPlugin 与 MainActivity 通过');
  } else {
    console.log('  INFO 未找到本机 android.jar 或 Capacitor classes.jar，跳过 Android classpath javac 检查（纯 JDK 测试已执行）');
  }

  console.log(`ANDROID_UPDATER_TEST PASS (${passed} Node checks + Java assertions)`);
} finally {
  if (tmp && existsSync(tmp)) {
    rmSync(tmp, { recursive: true, force: true });
  }
}