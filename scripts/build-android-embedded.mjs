#!/usr/bin/env node
/**
 * scripts/build-android-embedded.mjs —— 在本机直接产出不含模型的精简 APK
 * ---------------------------------------------------------------------------
 * 适用场景：部分 Windows 环境的安全软件拦截 AF_UNIX connect，导致 JDK Selector.open()
 * 抛 "Unable to establish loopback connection"（UnixDomainSockets.connect0 EINVAL）。
 * 解法：
 *   1) scripts/patch-jdk-selector.mjs 生成 java.base 补丁（PipeImpl 退回 TCP loopback），
 *      镜像到纯 ASCII 临时目录（不写回 gradle.properties，不污染 tracked 文件）；
 *   2) Tooling API 连接（consumer 与 daemon 都加载补丁），daemon JVM 参数通过
 *      BuildLauncher.setJvmArguments(...) + launcher `-Dorg.gradle.jvmargs` 双通道注入；
 *   3) 构建前先构建 Web 产物并同步到 Android assets（排除模型与 .onnx），构建后扫描
 *      APK zip 中央目录断言不含任何 .onnx / assets/asr/ 文件。
 *
 * 用法：
 *   node scripts/build-android-embedded.mjs                     # 构建 debug APK（含 Web 构建+资源同步）
 *   node scripts/build-android-embedded.mjs --release           # 构建 release（未签名，仅 arm64-v8a / armeabi-v7a）
 *   node scripts/build-android-embedded.mjs --skip-web-build    # 跳过 npm run build -w @jizura/mobile
 */
import {
  copyFileSync, cpSync, closeSync, existsSync, mkdirSync, openSync, readSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { isAsciiPath, resolveSdkDir, resolveAsciiStageRoot, prepareAsciiStageProject } from './android-stage-utils.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MOBILE_DIR = join(ROOT, 'mobile');
const IS_WIN = process.platform === 'win32';
const ANDROID = join(MOBILE_DIR, 'android');
const BUILD_TOOLS_DIR = join(ROOT, '.build-tools');
const PATCH = join(BUILD_TOOLS_DIR, 'jdk-patch');

/** 纯 ASCII 补丁目录：优先环境变量，其次系统临时目录（若仍含非 ASCII 则回退盘符根目录下固定目录）。 */
function resolveAsciiPatchDir() {
  const candidates = [
    process.env.JIZURA_JDK_PATCH_DIR,
    join(os.tmpdir(), 'jizura-jdk-patch'),
    join(parseRoot(os.tmpdir()), 'jz-build', 'jdk-patch'),
    join(parseRoot(process.cwd()), 'jz-build', 'jdk-patch'),
  ].filter(Boolean);
  for (const c of candidates) {
    const norm = resolve(c).replace(/\\/g, '/');
    // 必须为纯可见 ASCII 且不含空白（--patch-module=java.base=<path> 不能含空格以免 daemon 参数拆分出错）
    if (/^[\x21-\x7e]+$/.test(norm)) return norm;
  }
  throw new Error('无法确定纯 ASCII 的 JDK patch 目录，请设置 JIZURA_JDK_PATCH_DIR 为纯英文路径');
}

function parseRoot(p) {
  const r = resolve(p).split(/[\\/]/)[0];
  return r.endsWith(':') ? r + '/' : '/';
}

const args = process.argv.slice(2);
const RELEASE = args.includes('--release');
const SKIP_WEB_BUILD = args.includes('--skip-web-build');
const TASK = RELEASE ? 'assembleRelease' : 'assembleDebug';
const ASCII_PATCH = resolveAsciiPatchDir();

function findJdk() {
  const exeName = IS_WIN ? 'javac.exe' : 'javac';
  const cands = [
    process.env.JIZURA_JAVA_HOME,
    process.env.JAVA_HOME,
  ].filter(Boolean);
  for (const base of ['C:/rea-env', 'C:/Program Files/Java', 'C:/Program Files/Eclipse Adoptium']) {
    if (!existsSync(base)) continue;
    let names = [];
    try { names = readdirSync(base); } catch { continue; }
    for (const n of names) if (/^jdk-(2[1-9]|[3-9]\d)/i.test(n)) cands.push(join(base, n));
  }
  for (const c of cands) {
    if (c && existsSync(join(c, 'bin', exeName))) return c;
  }
  return null;
}

function findGradle() {
  const home = process.env.USERPROFILE || os.homedir();
  const roots = [
    process.env.GRADLE_USER_HOME ? join(process.env.GRADLE_USER_HOME, 'wrapper', 'dists') : null,
    join(home, '.gradle', 'wrapper', 'dists'),
    join(ROOT, '.build-tools', 'gradle-home', 'wrapper', 'dists'),
  ].filter(Boolean);
  for (const dists of roots) {
    if (!existsSync(dists)) continue;
    for (const d of safeDirs(dists)) {
      if (!d.startsWith('gradle-8.')) continue;
      const dDir = join(dists, d);
      for (const h of safeDirs(dDir)) {
        const parent = join(dDir, h);
        for (const inner of safeDirs(parent)) {
          const g = join(parent, inner);
          if (existsSync(join(g, 'bin', IS_WIN ? 'gradle.bat' : 'gradle'))
              && existsSync(join(g, 'lib', 'plugins'))) {
            return g;
          }
        }
      }
    }
  }
  return null;
}

function safeDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() || e.isSymbolicLink())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

function findSdk() {
  return resolveSdkDir(process.env, []);
}

function runSyncStep(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', shell: false, ...opts });
  if (r.status !== 0) {
    throw new Error(`步骤失败（exit ${r.status}）：${basename(cmd)} ${cmdArgs.join(' ')}`);
  }
}

/** 构建 Web 产物并同步到 Android assets/public（清理旧 chunk 与任何残留 asr 模型）。 */
function syncWebAssets() {
  if (!SKIP_WEB_BUILD) {
    console.log('▸ 构建 Web 产物：npm run build -w @jizura/mobile');
    runSyncStep('npm', ['run', 'build', '-w', '@jizura/mobile'], {
      cwd: ROOT,
      shell: IS_WIN,
      env: { ...process.env },
    });
  }
  const distDir = join(MOBILE_DIR, 'dist');
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error('mobile/dist/index.html 不存在，请先完成 Web 构建或去掉 --skip-web-build');
  }
  const assetsDir = join(ANDROID, 'app', 'src', 'main', 'assets');
  const publicDir = join(assetsDir, 'public');
  // 任何历史遗留的内置模型都清掉，配合 build.gradle 的 exclude 双保险
  rmSync(join(assetsDir, 'asr'), { recursive: true, force: true });
  rmSync(publicDir, { recursive: true, force: true });
  mkdirSync(publicDir, { recursive: true });
  cpSync(distDir, publicDir, { recursive: true, force: true });
  console.log('▸ 已同步 mobile/dist → mobile/android/app/src/main/assets/public');

  // 优先走 Capacitor CLI 的 copy（会正确生成 capacitor.config.json / capacitor.plugins.json / cordova.js / config.xml）。
  const capBin = findCapacitorCli();
  if (capBin) {
    const r = spawnSync(process.execPath, [capBin, 'sync', 'android'], {
      cwd: MOBILE_DIR,
      stdio: 'inherit',
      env: { ...process.env, CAPACITOR_TELEMETRY: 'false' },
    });
    if (r.status === 0) {
      ensureCordovaVariables();
      verifyCapacitorAssets(assetsDir);
      return;
    }
    console.log('  ! cap copy android 未成功，回退到直接写入 assets（保留 public 同步结果）');
  }
  writeCapacitorFallbackConfig(assetsDir);
  ensureCordovaVariables();
  verifyCapacitorAssets(assetsDir);
}

function ensureCordovaVariables() {
  const cordovaDir = join(ANDROID, 'capacitor-cordova-android-plugins');
  mkdirSync(cordovaDir, { recursive: true });
  const varsFile = join(cordovaDir, 'cordova.variables.gradle');
  if (!existsSync(varsFile)) {
    writeFileSync(varsFile, '// Generated fallback when Cordova plugins list is empty\next.cdvMinAndroidSdk = 24\n', 'utf8');
  }
}

function findCapacitorCli() {
  const cands = [
    join(MOBILE_DIR, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'),
    join(ROOT, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'),
  ];
  for (const c of cands) if (existsSync(c)) return c;
  return null;
}

function writeCapacitorFallbackConfig(assetsDir) {
  // 从 mobile/capacitor.config.ts 提取关键字段（避免拉入 TypeScript 运行时）
  const tsPath = join(MOBILE_DIR, 'capacitor.config.ts');
  let cfg = { appId: 'com.jizura.app', appName: 'JIZURA', webDir: 'dist', server: { androidScheme: 'https' } };
  if (existsSync(tsPath)) {
    const txt = readFileSync(tsPath, 'utf8');
    const appId = /appId\s*:\s*['"]([^'"]+)['"]/.exec(txt);
    const appName = /appName\s*:\s*['"]([^'"]+)['"]/.exec(txt);
    if (appId) cfg.appId = appId[1];
    if (appName) cfg.appName = appName[1];
  }
  writeFileSync(join(assetsDir, 'capacitor.config.json'), JSON.stringify(cfg, null, '\t'), 'utf8');
  const pluginsPath = join(assetsDir, 'capacitor.plugins.json');
  if (!existsSync(pluginsPath)) writeFileSync(pluginsPath, '[]\n', 'utf8');
  // 确保 runtime webDir 指向 dist（assets/public 的上一级即 webDirAbs）
  const assetCfgPath = join(assetsDir, 'capacitor.config.json');
  try {
    const assetCfg = JSON.parse(readFileSync(assetCfgPath, 'utf8'));
    if (assetCfg.webDir && assetCfg.webDir !== 'dist') assetCfg.webDir = 'dist';
    writeFileSync(assetCfgPath, JSON.stringify(assetCfg, null, '\t'), 'utf8');
  } catch { /* 保留 CLI 原生产物 */ }
}

function verifyCapacitorAssets(assetsDir) {
  // 清除 cap copy 后可能残留的任何 asr 目录或 .onnx 文件
  rmSync(join(assetsDir, 'asr'), { recursive: true, force: true });
  if (!existsSync(join(assetsDir, 'capacitor.config.json'))) {
    writeCapacitorFallbackConfig(assetsDir);
  }
  if (!existsSync(join(assetsDir, 'capacitor.plugins.json'))) {
    writeFileSync(join(assetsDir, 'capacitor.plugins.json'), '[]\n', 'utf8');
  }
  assertNoBundledModels(assetsDir);
}

function walkFiles(rootDir) {
  const out = [];
  if (!existsSync(rootDir)) return out;
  for (const ent of readdirSync(rootDir, { withFileTypes: true })) {
    const p = join(rootDir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}

function assertNoBundledModels(dir) {
  const bad = walkFiles(dir).filter((f) => /\.onnx$/i.test(f) || f.replace(/\\/g, '/').includes('/asr/'));
  if (bad.length) throw new Error('assets 中仍残留模型文件：' + bad.slice(0, 5).join(', '));
}

/** 确保 GradleEmbedded 工具类已用当前 Gradle 编译，包含 setJvmArguments 注入 daemon 参数。 */
function ensureGradleEmbedded(gradleHome) {
  const work = join(BUILD_TOOLS_DIR, 'gradle-embedded-launcher');
  mkdirSync(work, { recursive: true });
  const srcPath = join(work, 'GradleEmbedded.java');
  const clsDir = join(work, 'classes');
  const javaSrc = [
    'import org.gradle.tooling.GradleConnector;',
    'import org.gradle.tooling.ProjectConnection;',
    'import org.gradle.tooling.BuildLauncher;',
    'import org.gradle.tooling.events.ProgressEvent;',
    'import org.gradle.tooling.events.ProgressListener;',
    'import org.gradle.tooling.events.task.TaskFinishEvent;',
    'import org.gradle.tooling.events.task.TaskSuccessResult;',
    'import java.io.File;',
    'import java.util.Arrays;',
    'public class GradleEmbedded {',
    '  public static void main(String[] args) throws Exception {',
    '    File projectDir = new File(args[0]);',
    '    File gradleHome = new File(args[1]);',
    '    String[] tasks = new String[args.length - 2];',
    '    System.arraycopy(args, 2, tasks, 0, tasks.length);',
    '    GradleConnector connector = GradleConnector.newConnector()',
    '      .forProjectDirectory(projectDir).useInstallation(gradleHome);',
    '    ProjectConnection connection = connector.connect();',
    '    try {',
    '      BuildLauncher launcher = connection.newBuild();',
    '      launcher.forTasks(tasks);',
    '      String jvmArgsEnv = System.getenv("JIZURA_DAEMON_JVMARGS");',
    '      if (jvmArgsEnv != null && !jvmArgsEnv.trim().isEmpty()) {',
    '        launcher.setJvmArguments(jvmArgsEnv.trim().split("\\n"));',
    '      }',
    '      launcher.setStandardOutput(System.out);',
    '      launcher.setStandardError(System.err);',
    '      launcher.withArguments("--console=plain", "--stacktrace");',
    '      launcher.addProgressListener(new ProgressListener() {',
    '        public void statusChanged(ProgressEvent event) {',
    '          if (event instanceof TaskFinishEvent) {',
    '            TaskFinishEvent t = (TaskFinishEvent) event;',
    '            if (t.getResult() instanceof TaskSuccessResult) {',
    '              System.out.println("[task] " + t.getDescriptor().getTaskPath());',
    '            }',
    '          }',
    '        }',
    '      });',
    '      launcher.run();',
    '      System.out.println("BUILD_OK");',
    '    } finally {',
    '      connection.close();',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n');
  if (!existsSync(srcPath) || readFileSync(srcPath, 'utf8') !== javaSrc) {
    writeFileSync(srcPath, javaSrc, 'utf8');
  }
  const lib = join(gradleHome, 'lib');
  const plugins = join(lib, 'plugins');
  const classpath = [join(lib, '*'), join(plugins, '*')].join(IS_WIN ? ';' : ':');
  runSyncStep(join(javaHome, 'bin', IS_WIN ? 'javac.exe' : 'javac'), [
    '-encoding', 'UTF-8', '-cp', classpath, '-d', clsDir, srcPath,
  ], { cwd: ROOT });
  return clsDir;
}

/** 读取 zip 中央目录条目名（纯 Node Buffer 解析，支持 EOCD 定位）。 */
function listZipEntryNames(zipPath) {
  const fd = openSync(zipPath, 'r');
  try {
    const size = statSync(zipPath).size;
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 zip/APK（未找到 EOCD）：' + zipPath);
    const count = tail.readUInt16LE(eocd + 10);
    const centralOffset = tail.readUInt32LE(eocd + 16);
    const centralLen = tail.readUInt32LE(eocd + 12);
    const buf = Buffer.alloc(centralLen);
    readSync(fd, buf, 0, centralLen, centralOffset);
    const names = [];
    let pos = 0;
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('zip 中央目录签名不匹配');
      const nameLen = buf.readUInt16LE(pos + 28);
      const extraLen = buf.readUInt16LE(pos + 30);
      const commentLen = buf.readUInt16LE(pos + 32);
      names.push(buf.toString('utf8', pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return names;
  } finally {
    closeSync(fd);
  }
}

function verifyApkNoModel(apkPath) {
  const names = listZipEntryNames(apkPath);
  const leaked = names.filter((n) => n.toLowerCase().endsWith('.onnx') || n.startsWith('assets/asr/'));
  if (leaked.length) {
    throw new Error('APK 中检测到捆绑模型/ONNX 文件：' + leaked.slice(0, 10).join(', '));
  }
  const sizeMb = (statSync(apkPath).size / (1024 * 1024)).toFixed(2);
  console.log(`✓ 模型零捆绑校验通过：APK 内 0 个 .onnx / assets/asr 文件（共 ${names.length} 个条目）`);
  console.log(`✓ APK 大小：${sizeMb} MB（${statSync(apkPath).size} 字节）`);
}

/* ------------------------------------------------------------------ 主流程 */
const javaHome = findJdk();
const gradleHome = findGradle();
const sdk = findSdk();
if (!javaHome) { console.error('✗ 找不到 JDK 21+'); process.exit(1); }
if (!gradleHome) { console.error('✗ 找不到 Gradle 8.x 解压目录（可先运行 gradlew 让其下载发行版）'); process.exit(1); }
if (!sdk) { console.error('✗ 找不到 Android SDK（需 platforms/android-34）'); process.exit(1); }

try {
  if (!existsSync(join(PATCH, 'sun', 'nio', 'ch', 'WEPollSelectorImpl.class'))) {
    console.log('▸ 生成 JDK Selector 补丁…');
    runSyncStep(process.execPath, [join(__dirname, 'patch-jdk-selector.mjs'), '--jdk', javaHome], { cwd: ROOT });
  }
  rmSync(ASCII_PATCH, { recursive: true, force: true });
  mkdirSync(dirname(ASCII_PATCH), { recursive: true });
  cpSync(PATCH, ASCII_PATCH, { recursive: true, force: true });
  console.log('▸ JDK patch 已镜像到 ASCII 目录（不修改 gradle.properties）');

  syncWebAssets();
  const useAsciiStage = !isAsciiPath(ANDROID);
  let asciiStageBase = null;
  let buildAndroidDir = ANDROID;
  if (useAsciiStage) {
    const stageParent = resolveAsciiStageRoot(process.env, os.tmpdir());
    asciiStageBase = join(stageParent, `run-${process.pid}-${Date.now()}`);
    mkdirSync(asciiStageBase, { recursive: true });
    buildAndroidDir = prepareAsciiStageProject({
      androidDir: ANDROID,
      repoNodeModules: join(ROOT, 'node_modules'),
      stageRoot: asciiStageBase,
      sdkDir: sdk,
    });
    console.log('▸ 仓库路径含非 ASCII 字符（原生 aapt2 易卡死），已自动在纯英文临时目录暂存工程编译');
  }

  const classesDir = ensureGradleEmbedded(gradleHome);
  const lib = join(gradleHome, 'lib');
  const plugins = join(lib, 'plugins');
  const sep = IS_WIN ? ';' : ':';
  const classpath = [classesDir, join(lib, '*'), join(plugins, '*')].join(sep);

  const daemonJvmArgsList = [
    '-Xmx1536m',
    '-Djava.net.preferIPv4Stack=true',
    '-Dorg.gradle.internal.native=false',
    '-Dfile.encoding=UTF-8',
    '--patch-module=java.base=' + ASCII_PATCH,
  ];
  const daemonJvmArgs = daemonJvmArgsList.join(' ');
  // 换行分隔供 setJvmArguments 逐项传递（不拆含空格路径）；空格拼接供 -Dorg.gradle.jvmargs 使用
  const daemonJvmArgsLines = daemonJvmArgsList.join('\n');

  const env = {
    ...process.env,
    JAVA_HOME: javaHome,
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
    GRADLE_USER_HOME: process.env.GRADLE_USER_HOME || join(os.homedir(), '.gradle'),
    JIZURA_DAEMON_JVMARGS: daemonJvmArgsLines,
    CAPACITOR_TELEMETRY: 'false',
    PATH: [
      join(javaHome, 'bin'),
      join(sdk, 'platform-tools'),
      join(sdk, 'build-tools', '34.0.0'),
      process.env.PATH || '',
    ].join(delimiter),
  };

  console.log('== JIZURA Android 构建（Tooling API，模型零捆绑） ==');
  console.log('  JAVA   ' + javaHome);
  console.log('  SDK    ' + sdk);
  console.log('  GRADLE ' + gradleHome);
  console.log('  TASK   ' + TASK);
  console.log('  DAEMON ' + daemonJvmArgs);

  const child = spawn(
    join(javaHome, 'bin', IS_WIN ? 'java.exe' : 'java'),
    [
      '-Xmx1g',
      '--patch-module', 'java.base=' + ASCII_PATCH,
      '-Dorg.gradle.jvmargs=' + daemonJvmArgs,
      '-cp', classpath,
      'GradleEmbedded',
      buildAndroidDir,
      gradleHome,
      TASK,
    ],
    { cwd: buildAndroidDir, env, stdio: 'inherit' },
  );

  child.on('exit', (code) => {
    if (code !== 0) {
      if (asciiStageBase) { try { rmSync(asciiStageBase, { recursive: true, force: true }); } catch (_) {} }
      console.error('\n✗ 构建失败（exit ' + code + '）');
      process.exit(code == null ? 1 : code);
    }
    try {
      let apk = join(buildAndroidDir, 'app', 'build', 'outputs', 'apk', RELEASE ? 'release' : 'debug',
        RELEASE ? 'app-release-unsigned.apk' : 'app-debug.apk');
      if (!existsSync(apk)) throw new Error('构建成功但未找到预期 APK：' + apk);
      verifyApkNoModel(apk);
      // Also emit android-latest.json manifest for Android in-app updater
      if (useAsciiStage) {
        const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
        const distDir = join(ROOT, 'dist');
        mkdirSync(distDir, { recursive: true });
        const destApk = join(distDir, RELEASE ? `JIZURA-android-${pkg.version}-unsigned.apk` : `JIZURA-android-${pkg.version}.apk`);
        copyFileSync(apk, destApk);
        apk = destApk;
      }
      if (asciiStageBase) { try { rmSync(asciiStageBase, { recursive: true, force: true }); } catch (_) {} }
      // Generate android-latest.json next to the APK for Android in-app updater
      runSyncStep(process.execPath, [
        join(__dirname, 'write-android-update-manifest.mjs'),
        apk,
        '--out', join(dirname(apk), 'android-latest.json'),
      ], { cwd: ROOT });
      console.log('✓ APK：' + apk);
      console.log('JZ_APK ' + apk);
    } catch (e) {
      console.error('\n✗ ' + (e && e.message ? e.message : e));
      process.exit(1);
    }
  });
} catch (e) {
  console.error('✗ ' + (e && e.message ? e.message : e));
  process.exit(1);
}
