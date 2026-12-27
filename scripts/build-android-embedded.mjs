#!/usr/bin/env node
/**
 * scripts/build-android-embedded.mjs —— 在本机直接产出 APK（绕开 AF_UNIX 拦截）
 * ---------------------------------------------------------------------------
 * 本机 `gradlew assembleDebug` 必失败：
 *   java.io.IOException: Unable to establish loopback connection
 *   Caused by: java.net.SocketException: Invalid argument: connect
 *       at sun.nio.ch.UnixDomainSockets.connect0
 *
 * 原因：部分 Windows 安全软件会拦截 AF_UNIX connect；JDK 21 的
 * WEPollSelectorImpl 用 AF_UNIX 唤醒管道，Selector.open() 直接崩。
 * 解法（两层）：
 *   1) scripts/patch-jdk-selector.mjs 生成 java.base 补丁（PipeImpl 退回 TCP）
 *   2) Tooling API 单进程连接（不经过 gradle launcher 的那套 daemon 握手），
 *      并把补丁同时注入 consumer 与 daemon 的 JVM 参数
 *
 * 前置：node scripts/patch-jdk-selector.mjs 已成功跑过一次（会自动调用）。
 * 用法：
 *   node scripts/build-android-embedded.mjs            # 构建 debug APK
 *   node scripts/build-android-embedded.mjs --release  # 构建 release（未签名）
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';
const ANDROID = join(ROOT, 'mobile', 'android');
const PATCH = join(ROOT, '.build-tools', 'jdk-patch');
const CLASSES = join(ROOT, '.build-tools', 'classes');
/* ★ JDK 的 --patch-module 在 Windows 上按系统 ANSI 解析路径：
   仓库路径含中文时会变成 "???????" 并抛 InvalidPathException。
   因此补丁必须放在纯 ASCII 目录；构建时镜像过去，不改 JDK 安装。 */
const ASCII_PATCH = 'C:/jz-asr-build/jdk-patch';

const args = process.argv.slice(2);
const RELEASE = args.includes('--release');
const TASK = RELEASE ? 'assembleRelease' : 'assembleDebug';

function findJdk() {
  if (process.env.JIZURA_JAVA_HOME && existsSync(join(process.env.JIZURA_JAVA_HOME, 'bin', 'java.exe'))) return process.env.JIZURA_JAVA_HOME;
  const bases = ['C:/rea-env', 'C:/Program Files/Java', 'C:/Program Files/Eclipse Adoptium'];
  const found = [];
  for (const base of bases) {
    if (!existsSync(base)) continue;
    let names = [];
    try { names = readdirSync(base); } catch { continue; }
    for (const n of names) if (/^jdk-(2[1-9]|[3-9]\d)/i.test(n)) found.push(join(base, n));
  }
  return found[0] || null;
}

function findGradle() {
  const dists = '%USERPROFILE%/.gradle/wrapper/dists';
  if (!existsSync(dists)) return null;
  for (const d of readdirSync(dists)) {
    if (!d.startsWith('gradle-8.')) continue;
    const dir = join(dists, d);
    for (const h of readdirSync(dir)) {
      const g = join(dir, h, 'gradle-8.7');
      if (existsSync(join(g, 'bin', 'gradle.bat'))) return g;
    }
  }
  return null;
}

function findSdk() {
  const cands = [
    'C:/rea-env/android-sdk',
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
  ].filter(Boolean);
  for (const c of cands) {
    if (existsSync(join(c, 'platforms', 'android-34', 'android.jar'))) return c;
  }
  return null;
}

const javaHome = findJdk();
const gradleHome = findGradle();
const sdk = findSdk();
if (!javaHome) { console.error('✗ 找不到 JDK 21+'); process.exit(1); }
if (!gradleHome) { console.error('✗ 找不到 Gradle 8.7 解压目录'); process.exit(1); }
if (!sdk) { console.error('✗ 找不到 Android SDK（需 platforms/android-34）'); process.exit(1); }
if (!existsSync(join(CLASSES, 'GradleEmbedded.class'))) {
  console.error('✗ 缺少 .build-tools/classes/GradleEmbedded.class');
  process.exit(1);
}
if (!existsSync(join(PATCH, 'sun', 'nio', 'ch', 'WEPollSelectorImpl.class'))) {
  console.log('▸ 生成 JDK Selector 补丁…');
  const r = spawnSync(process.execPath, [join(__dirname, 'patch-jdk-selector.mjs'), '--jdk', javaHome], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}
mkdirSync(dirname(ASCII_PATCH.replace(/\//g, '\\')), { recursive: true });
cpSync(PATCH, ASCII_PATCH.replace(/\//g, '\\'), { recursive: true, force: true });

/* 保持 gradle.properties 里的 patch-module 指向本仓库补丁（换机器也能自愈） */
const gradleProps = join(ANDROID, 'gradle.properties');
let props = '';
try { props = readFileSync(gradleProps, 'utf8'); } catch {}
const patchArg = '--patch-module=java.base=' + ASCII_PATCH;
if (!props.includes(patchArg)) {
  const next = props.includes('org.gradle.jvmargs=')
    ? props.replace(/org\.gradle\.jvmargs=(.*)/, (m, rest) => 'org.gradle.jvmargs=' + rest.replace(/\s*--patch-module=java\.base=\S+/g, '') + ' ' + patchArg)
    : props + '\norg.gradle.jvmargs=-Xmx1536m ' + patchArg + '\n';
  writeFileSync(gradleProps, next, 'utf8');
  console.log('▸ 已把 patch-module 写入 gradle.properties');
}

const lib = join(gradleHome, 'lib');
const plugins = join(lib, 'plugins');
const classpath = [CLASSES, join(lib, '*'), join(plugins, '*')].join(';');

const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  GRADLE_USER_HOME: join(ROOT, '.build-tools', 'gradle-home'),
  PATH: [
    join(javaHome, 'bin'),
    join(sdk, 'platform-tools'),
    join(sdk, 'build-tools', '34.0.0'),
    process.env.PATH || '',
  ].join(';'),
};

console.log('== JIZURA Android 构建（Tooling API） ==');
console.log('  JAVA  ' + javaHome);
console.log('  SDK   ' + sdk);
console.log('  GRADLE ' + gradleHome);
console.log('  TASK  ' + TASK);

const child = spawn(
  join(javaHome, 'bin', IS_WIN ? 'java.exe' : 'java'),
  [
    '-Xmx1g',
    '--patch-module', 'java.base=' + ASCII_PATCH,
    '-cp', classpath,
    'GradleEmbedded',
    ANDROID,
    gradleHome,
    TASK,
  ],
  { cwd: ANDROID, env, stdio: 'inherit' }
);

child.on('exit', (code) => {
  if (code !== 0) {
    console.error('\n✗ 构建失败（exit ' + code + '）');
    process.exit(code == null ? 1 : code);
  }
  const apk = join(ANDROID, 'app', 'build', 'outputs', 'apk', RELEASE ? 'release' : 'debug', RELEASE ? 'app-release-unsigned.apk' : 'app-debug.apk');
  if (existsSync(apk)) {
    console.log('\n✓ APK：' + apk);
    console.log('JZ_APK ' + apk);
  } else {
    console.error('\n✗ 构建成功但未找到预期 APK：' + apk);
    process.exit(1);
  }
});
