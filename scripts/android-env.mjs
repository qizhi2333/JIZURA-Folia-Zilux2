#!/usr/bin/env node
/**
 * scripts/android-env.mjs —— 安卓构建环境「缺什么装什么」（T05 核心交付物）
 * ===========================================================================
 * 本机实测：JDK / Android SDK / Gradle **三件套全缺**。一份"能构建的源码"对没有
 * 环境的用户等于零，所以本脚本的目标是「一条命令把环境补齐到能 `gradlew assembleDebug`」。
 *
 * 设计原则：
 *   · **不污染系统**：一切装到仓库内 `.android-env/`；只对**子进程**注入
 *     JAVA_HOME / ANDROID_HOME / ANDROID_SDK_ROOT / PATH，绝不改全局环境变量。
 *   · **自检优先**：先探测系统里已有的 JDK/SDK/Gradle，有则直接用，缺才下载。
 *   · **进度 + 断点续传**：网络实测只有 8–10KB/s，必须支持 `Range` 续传（`.part` 文件）。
 *   · **镜像表 + 多源回退**：Temurin JDK 走清华 Adoptium 镜像；cmdline-tools 走
 *     dl.google.com；Gradle 走腾讯镜像（services.gradle.org 实测 502）。
 *
 * 用法：
 *   node scripts/android-env.mjs --check      # 只自检并报告缺失清单（不下载）
 *   node scripts/android-env.mjs              # 缺什么下什么，装到 .android-env/
 *   node scripts/android-env.mjs --force      # 忽略已装项，强制重装
 *   node scripts/android-env.mjs --print-env  # 打印将注入子进程的环境变量
 *
 * 供 setup-android.mjs / build-android.mjs 复用（export）。
 */

import { spawn } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(__dirname, '..');

/* ------------------------------------------------------------------ 路径锚点 */
export const ENV_ROOT = join(ROOT, '.android-env');
export const DOWNLOADS_DIR = join(ENV_ROOT, 'downloads');
export const JDK_DIR = join(ENV_ROOT, 'jdk');
export const SDK_DIR = join(ENV_ROOT, 'android-sdk');
export const GRADLE_DIR = join(ENV_ROOT, 'gradle-8.7');
export const GRADLE_HOME = join(ENV_ROOT, 'gradle-home');
export const ENV_JSON = join(ENV_ROOT, 'env.json');

const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';
const BAT = IS_WIN ? '.bat' : '';

/** 目标组件版本（T05 判据：minSdk 24 / targetSdk 34 / compileSdk 34）。 */
export const TARGETS = {
  jdk: '17',
  platform: 'android-34',
  buildTools: '34.0.0',
  platformTools: 'platform-tools',
  gradle: '8.7',
};

/* ------------------------------------------------------------------ 镜像表 */
/**
 * 镜像表（★ 顺序即回退顺序；每个源失败自动试下一个）。
 * 说明：
 *   · Temurin JDK17 —— 清华 Adoptium 镜像（可达）。先解析目录取最新补丁版，失败回退固定名。
 *   · Android cmdline-tools / platform-tools —— dl.google.com（可达）。
 *   · Gradle 8.7 —— 腾讯镜像可达；services.gradle.org 实测 502，仅作末位回退。
 */
export const MIRRORS = {
  /** Temurin JDK 17（x64 Windows）目录索引（用于解析最新补丁版本文件名）。 */
  jdkIndex: ['https://mirrors.tuna.tsinghua.edu.cn/Adoptium/17/jdk/x64/windows/'],
  /** Temurin JDK 17 直链模板（`{file}` 由解析结果或固定名替换）。 */
  jdkBase: [
    'https://mirrors.tuna.tsinghua.edu.cn/Adoptium/17/jdk/x64/windows/{file}',
    'https://mirrors.ustc.edu.cn/adoptium/releases/temurin17-binaries/17.0.13%2B11/{file}',
    'https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.13%2B11/{file}',
  ],
  /** Temurin JDK 17 固定候选文件名（索引解析失败时回退）。 */
  jdkPinned: [
    'OpenJDK17U-jdk_x64_windows_hotspot_17.0.13_11.zip',
    'OpenJDK17U-jdk_x64_windows_hotspot_17.0.12_7.zip',
    'OpenJDK17U-jdk_x64_windows_hotspot_17.0.11_9.zip',
  ],
  /** Android cmdline-tools（含 sdkmanager / avdmanager）。 */
  cmdlineTools: [
    'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip',
    'https://dl.google.com/android/repository/commandlinetools-win-10406996_latest.zip',
  ],
  /** Gradle 8.7 发行包。 */
  gradle: [
    'https://mirrors.cloud.tencent.com/gradle/gradle-8.7-bin.zip',
    'https://services.gradle.org/distributions/gradle-8.7-bin.zip',
  ],
};

/* ------------------------------------------------------------------ 小工具 */
const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};
const log = (...a) => console.log(...a);
const ok = (m) => log(`  ${C.green('✓')} ${m}`);
const warn = (m) => log(`  ${C.yellow('!')} ${m}`);
const bad = (m) => log(`  ${C.red('✗')} ${m}`);

function humanBytes(n) {
  if (!n || n < 0) return '?';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)}${u[i]}`;
}
function humanSec(s) {
  if (!isFinite(s) || s <= 0) return '--';
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m}m${String(r).padStart(2, '0')}s` : `${r}s`;
}

/* ------------------------------------------------------------------ 网络 */
/** 统一 UA：镜像站（清华等）会拒绝无 UA 的请求（403）。 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) jizura-android-setup/1.0';

/** 带重定向跟随的 GET（返回流 + 状态码 + 头）。 */
function httpGetFollow(url, { headers = {} } = {}, redirects = 6) {
  // ★ 必须带 User-Agent：Node 的 http/https 默认不发 UA，而清华等镜像会对无 UA 的请求返回 403。
  //   实测同一 URL：curl（带 curl/8.x UA）→ 200/206；无 UA → 403。故在此统一注入。
  const merged = { 'User-Agent': UA, ...headers };
  return new Promise((res, rej) => {
    const lib = url.startsWith('http:') ? httpGet : httpsGet;
    const req = lib(url, { headers: merged }, (resp) => {
      const { statusCode, headers: h } = resp;
      if (statusCode >= 300 && statusCode < 400 && h.location && redirects > 0) {
        resp.resume();
        const next = new URL(h.location, url).toString();
        httpGetFollow(next, { headers }, redirects - 1).then(res, rej);
        return;
      }
      res({ res: resp, statusCode, headers: h });
    });
    req.on('error', rej);
    req.setTimeout(30000, () => req.destroy(new Error('请求超时（30s）')));
  });
}

/** 取一段文本（用于解析目录索引 / 版本文件）。 */
async function fetchText(url, limit = 512 * 1024) {
  const { res, statusCode } = await httpGetFollow(url);
  if (statusCode !== 200) {
    res.resume();
    throw new Error(`HTTP ${statusCode}`);
  }
  let buf = '';
  await new Promise((r, j) => {
    res.on('data', (c) => {
      buf += c;
      if (buf.length > limit) {
        res.destroy();
        r();
      }
    });
    res.on('end', r);
    res.on('error', j);
  });
  return buf;
}

/**
 * 单源下载：进度条 + 断点续传（Range + `.part`）。
 * @returns {Promise<number>} 已下载字节数
 */
async function downloadOne(url, dest, label) {
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let start = existsSync(part) ? statSync(part).size : 0;

  const headers = start > 0 ? { Range: `bytes=${start}-` } : {};
  const { res, statusCode, headers: h } = await httpGetFollow(url, { headers });

  // 416：.part 已是完整文件（或越界）→ 直接当作完成
  if (statusCode === 416) {
    res.resume();
    if (existsSync(part)) renameSync(part, dest);
    return existsSync(dest) ? statSync(dest).size : 0;
  }
  if (statusCode !== 200 && statusCode !== 206) {
    res.resume();
    throw new Error(`HTTP ${statusCode}`);
  }
  // 服务器不支持续传（返回 200 而非 206）→ 从头写
  if (statusCode === 200 && start > 0) start = 0;

  const total = (() => {
    const cr = h['content-range'];
    if (cr) {
      const m = /\/(\d+)\s*$/.exec(cr);
      if (m) return Number(m[1]);
    }
    if (h['content-length']) return Number(h['content-length']) + start;
    return 0;
  })();

  const ws = createWriteStream(part, { flags: start > 0 ? 'a' : 'w' });
  let got = start;
  const t0 = Date.now();
  let lastPaint = 0;
  const paint = (final = false) => {
    const now = Date.now();
    if (!final && now - lastPaint < 250) return;
    lastPaint = now;
    const el = Math.max(0.001, (now - t0) / 1000);
    const speed = (got - start) / el; // B/s
    const pct = total ? Math.min(100, (got / total) * 100) : 0;
    const barW = 24;
    const filled = total ? Math.round((pct / 100) * barW) : 0;
    const bar = '█'.repeat(filled) + '░'.repeat(Math.max(0, barW - filled));
    const eta = total && speed > 0 ? (total - got) / speed : Infinity;
    const line = `    ${C.cyan(label)} ${bar} ${total ? pct.toFixed(0).padStart(3) : '  ?'}%  ${humanBytes(got)}${total ? '/' + humanBytes(total) : ''}  ${humanBytes(speed)}/s  ETA ${humanSec(eta)}`;
    process.stdout.write(`\r${line.padEnd(110)}${final ? '\n' : ''}`);
  };

  await new Promise((res2, rej) => {
    res.on('data', (chunk) => {
      got += chunk.length;
      ws.write(chunk);
      paint();
    });
    res.on('end', () => ws.end(res2));
    res.on('error', rej);
    ws.on('error', rej);
  });

  if (total && got < total) {
    paint(true);
    throw new Error(`下载不完整：${humanBytes(got)}/${humanBytes(total)}（可重跑续传）`);
  }
  renameSync(part, dest);
  paint(true);
  return got;
}

/** 多源回退下载（每个源失败自动试下一个）。 */
async function downloadWithMirrors(urls, dest, label) {
  const errs = [];
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    try {
      const bytes = await downloadOne(url, dest, `${label} [源 ${i + 1}/${urls.length}]`);
      return bytes;
    } catch (e) {
      errs.push(`${url} → ${e && e.message ? e.message : e}`);
      warn(`${label} 源 ${i + 1} 失败：${e && e.message ? e.message : e}`);
    }
  }
  throw new Error(`${label} 全部镜像失败：\n      - ${errs.join('\n      - ')}`);
}

/* ------------------------------------------------------------------ 解压 */
async function extractZip(zip, dir) {
  const mod = await import('extract-zip');
  const extract = mod.default || mod;
  mkdirSync(dir, { recursive: true });
  await extract(resolve(zip), { dir: resolve(dir) });
}

/* ------------------------------------------------------------------ 子进程 */
/** 跑一条命令（可喂 stdin）。 */
/**
 * Windows + shell 下的参数引用。
 * ★ 必须引用：shell:true 时 Node 把 cmd+args 拼成命令行交给 cmd.exe，
 *   未加引号的含空格路径会在空格处被切断。实测（本机路径含 "sandbox AI"）：
 *     不引用 → 'C:\Users\...\sandbox' 不是内部或外部命令（sdkmanager 直接跑不起来）
 *     加引用 → exit 0（sdkmanager --version 正常输出）
 *   注意 cmd 与 args 都要引用（--sdk_root=... 这类参数同样含空格）。
 */
function shellQuote(s) {
  const v = String(s);
  return /[\s&|<>^"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

export function run(cmd, args, opts = {}) {
  const useShell = opts.shell ?? false;
  const onWin = process.platform === 'win32';
  const finalCmd = onWin && useShell ? shellQuote(cmd) : cmd;
  const finalArgs = onWin && useShell ? args.map(shellQuote) : args;
  return new Promise((res, rej) => {
    const child = spawn(finalCmd, finalArgs, {
      cwd: opts.cwd,
      env: opts.env || process.env,
      stdio: [opts.input != null ? 'pipe' : 'ignore', 'inherit', 'inherit'],
      shell: useShell,
      windowsHide: true,
    });
    if (opts.input != null && child.stdin) child.stdin.end(opts.input);
    child.on('error', rej);
    child.on('exit', (code) => (code === 0 ? res() : rej(new Error(`${cmd} 退出码 ${code}`))));
  });
}

/** 跑一条命令并捕获 stdout（用于探测版本）。 */
function capture(cmd, args, opts = {}) {
  const useShell = opts.shell ?? false;
  const onWin = process.platform === 'win32';
  const finalCmd = onWin && useShell ? shellQuote(cmd) : cmd;
  const finalArgs = onWin && useShell ? args.map(shellQuote) : args;
  return new Promise((res) => {
    let out = '';
    let child;
    try {
      child = spawn(finalCmd, finalArgs, { cwd: opts.cwd, env: opts.env || process.env, shell: useShell, windowsHide: true });
    } catch {
      return res({ ok: false, out: '' });
    }
    child.stdout?.on('data', (c) => (out += c));
    child.stderr?.on('data', (c) => (out += c));
    child.on('error', () => res({ ok: false, out }));
    child.on('exit', (code) => res({ ok: code === 0, out }));
  });
}

/* ---------------------------------------------------------- Gradle 镜像注入 */
/**
 * 写 Gradle init 脚本，把所有依赖仓库重定向到国内镜像。
 * ★ 必需：本机 `repo.maven.apache.org` **不可达**（实测 HTTP 000），
 *   不注入镜像则依赖全部解析失败，典型报错：
 *     Could not resolve org.jetbrains.kotlin:kotlin-bom:1.9.10
 *     Could not GET 'https://repo.maven.apache.org/maven2/...'
 * 放在 GRADLE_USER_HOME 下（而非工程内），所以 `cap add` 重新生成工程也不会丢。
 * 实测可达的镜像：aliyun/public 200、aliyun/google 200、tencent 200。
 */
export function ensureGradleMirror() {
  const MIRRORS = [
    'https://maven.aliyun.com/repository/public',
    'https://maven.aliyun.com/repository/google',
    'https://maven.aliyun.com/repository/gradle-plugin',
    'https://mirrors.cloud.tencent.com/nexus/repository/maven-public',
  ];
  const repos = MIRRORS.map((u) => `            maven { url '${u}' }`).join('\n');
  const txt = `// 由 scripts/android-env.mjs 自动生成 —— 请勿手工编辑。
// 作用：把 Gradle 的依赖仓库重定向到国内镜像。
// 原因：本机 repo.maven.apache.org 不可达（HTTP 000），不注入则依赖无法解析。
allprojects {
    buildscript {
        repositories {
${repos}
        }
    }
    repositories {
${repos}
    }
}
settingsEvaluated { settings ->
    settings.pluginManagement {
        repositories {
${repos}
        }
    }
}
`;
  mkdirSync(GRADLE_HOME, { recursive: true });
  const p = join(GRADLE_HOME, 'init.gradle');
  writeFileSync(p, txt, 'utf8');
  return p;
}

/* ------------------------------------------------------------------ 探测 */
/** 本地 JDK 目录是否可用。 */
function localJdkHome() {
  const cand = join(JDK_DIR, `jdk-17.0.13+11`);
  if (existsSync(join(cand, 'bin', `java${EXE}`))) return cand;
  // 兜底：JDK 目录下任意一层含 bin/java
  if (existsSync(JDK_DIR)) {
    for (const name of readdirSync(JDK_DIR)) {
      const p = join(JDK_DIR, name);
      if (existsSync(join(p, 'bin', `java${EXE}`))) return p;
    }
  }
  return null;
}

/** 本地 Android SDK 是否含所需组件。 */
function localSdkDir() {
  if (!existsSync(SDK_DIR)) return null;
  const hasPlatformTools = existsSync(join(SDK_DIR, 'platform-tools'));
  const hasPlatform = existsSync(join(SDK_DIR, 'platforms', TARGETS.platform));
  const hasBuildTools = existsSync(join(SDK_DIR, 'build-tools', TARGETS.buildTools));
  return { dir: SDK_DIR, hasPlatformTools, hasPlatform, hasBuildTools, complete: hasPlatformTools && hasPlatform && hasBuildTools };
}

/** 系统 Java 版本探测。 */
async function systemJava() {
  const home = process.env.JAVA_HOME && existsSync(process.env.JAVA_HOME) ? process.env.JAVA_HOME : null;
  const { ok: rok, out } = await capture('java', ['-version']);
  const ver = /version "([^"]+)"/.exec(out)?.[1] || (/openjdk (\S+)/i.exec(out)?.[1] ?? null);
  const major = ver ? Number(String(ver).split('.')[0].replace(/^1$/, '1')) : null;
  // Java 8 报 "1.8.0_xx"；9+ 报 "17.0.13"
  const normMajor = ver && ver.startsWith('1.') ? Number(ver.split('.')[1]) : major;
  return { found: rok || !!home, home, version: ver, major: normMajor };
}

/** 系统 Android SDK 探测（环境变量 + 目录）。 */
function systemSdk() {
  const dir = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || null;
  if (dir && existsSync(dir)) {
    const hasPlatform = existsSync(join(dir, 'platforms', TARGETS.platform));
    const hasBuildTools = existsSync(join(dir, 'build-tools', TARGETS.buildTools));
    return { dir, hasPlatform, hasBuildTools };
  }
  return null;
}

/** 系统 Gradle 探测。 */
async function systemGradle() {
  const { ok: rok, out } = await capture('gradle', ['-v']);
  const ver = /Gradle (\d+\.\d+(?:\.\d+)?)/.exec(out)?.[1] || null;
  return { found: rok, version: ver };
}

/** 汇总探测结果。 */
export async function probeEnv() {
  const jdkLocal = localJdkHome();
  const sdkLocal = localSdkDir();
  const sysJava = await systemJava();
  const sysSdk = systemSdk();
  const sysGradle = await systemGradle();
  const gradleLocal = existsSync(join(GRADLE_DIR, 'bin', `gradle${BAT}`)) ? GRADLE_DIR : null;

  return {
    java: {
      ready: !!jdkLocal || (sysJava.found && (sysJava.major == null || sysJava.major >= 17)),
      source: jdkLocal ? 'local' : sysJava.found ? 'system' : null,
      home: jdkLocal || sysJava.home || null,
      version: jdkLocal ? '17 (local)' : sysJava.version,
    },
    androidSdk: {
      ready: !!sdkLocal?.complete || !!(sysSdk && sysSdk.hasPlatform && sysSdk.hasBuildTools),
      source: sdkLocal?.complete ? 'local' : sysSdk ? 'system' : null,
      dir: (sdkLocal?.complete && SDK_DIR) || sysSdk?.dir || null,
      detail: sdkLocal || sysSdk,
    },
    gradle: {
      ready: !!gradleLocal || sysGradle.found,
      source: gradleLocal ? 'local' : sysGradle.found ? 'system' : null,
      version: gradleLocal ? '8.7 (local)' : sysGradle.version,
      dir: gradleLocal,
    },
  };
}

/* ------------------------------------------------------------------ 安装 */
/** 解析 Temurin JDK17 最新补丁版文件名（索引失败返回 null）。 */
async function resolveJdkFile() {
  for (const idx of MIRRORS.jdkIndex) {
    try {
      const html = await fetchText(idx);
      const names = Array.from(html.matchAll(/OpenJDK17U-jdk_x64_windows_hotspot_[\d._]+\.zip/g)).map((m) => m[0]);
      if (names.length) {
        // 版本号降序（17.0.13_11 > 17.0.12_7）
        names.sort((a, b) => {
          const ka = a.match(/([\d.]+)_(\d+)/);
          const kb = b.match(/([\d.]+)_(\d+)/);
          if (!ka || !kb) return 0;
          const va = ka[1].split('.').map(Number);
          const vb = kb[1].split('.').map(Number);
          for (let i = 0; i < 3; i++) if (va[i] !== vb[i]) return vb[i] - va[i];
          return Number(kb[2]) - Number(ka[2]);
        });
        return names[0];
      }
    } catch (e) {
      warn(`JDK 索引不可用（${idx}）：${e && e.message ? e.message : e}`);
    }
  }
  return null;
}

/** 安装 Temurin JDK17 到 .android-env/jdk/。 */
async function installJdk(force) {
  if (!force && localJdkHome()) return ok(`JDK17 已就绪：${localJdkHome()}`);
  const file = (await resolveJdkFile()) || MIRRORS.jdkPinned[0];
  log(`  · Temurin JDK17 文件：${file}`);
  const urls = [
    ...MIRRORS.jdkBase.map((t) => t.replace('{file}', file)),
    ...MIRRORS.jdkPinned.map((f) => MIRRORS.jdkBase[0].replace('{file}', f)),
  ];
  const zip = join(DOWNLOADS_DIR, file);
  if (force && existsSync(zip)) rmSync(zip, { force: true });
  if (!existsSync(zip)) await downloadWithMirrors(urls, zip, 'Temurin JDK17');
  else ok(`已缓存：${zip}`);
  rmSync(JDK_DIR, { recursive: true, force: true });
  log('  · 解压 JDK…');
  await extractZip(zip, JDK_DIR);
  const home = localJdkHome();
  if (!home) throw new Error('JDK 解压后未找到 bin/java');
  ok(`JDK17 安装完成：${home}`);
}

/** 安装 Android cmdline-tools 到 .android-env/android-sdk/cmdline-tools/latest。 */
async function installCmdlineTools(force) {
  const dest = join(SDK_DIR, 'cmdline-tools', 'latest');
  if (!force && existsSync(join(dest, 'bin', `sdkmanager${BAT}`))) return ok(`cmdline-tools 已就绪：${dest}`);
  const zip = join(DOWNLOADS_DIR, 'commandlinetools-win-latest.zip');
  if (force && existsSync(zip)) rmSync(zip, { force: true });
  if (!existsSync(zip)) await downloadWithMirrors(MIRRORS.cmdlineTools, zip, 'Android cmdline-tools');
  else ok(`已缓存：${zip}`);
  const tmp = join(ENV_ROOT, 'cmdline-tools-tmp');
  rmSync(tmp, { recursive: true, force: true });
  log('  · 解压 cmdline-tools…');
  await extractZip(zip, tmp);
  // zip 内层为 cmdline-tools/ → 需要落到 <sdk>/cmdline-tools/latest/
  const inner = join(tmp, 'cmdline-tools');
  const src = existsSync(inner) ? inner : tmp;
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  // 直接移动（跨设备时退化为拷贝）
  try {
    renameSync(src, dest);
  } catch {
    const { cpSync } = await import('node:fs');
    cpSync(src, dest, { recursive: true });
  }
  rmSync(tmp, { recursive: true, force: true });
  if (!existsSync(join(dest, 'bin', `sdkmanager${BAT}`))) throw new Error('cmdline-tools 解压后未找到 sdkmanager');
  ok(`cmdline-tools 安装完成：${dest}`);
}

/** 用 sdkmanager 装 platform-tools / platforms;android-34 / build-tools;34.0.0，并接受许可。 */
async function installSdkComponents(force) {
  const sdkLocal = localSdkDir();
  if (!force && sdkLocal?.complete) return ok(`SDK 组件已就绪：${SDK_DIR}`);
  const sdkmanager = join(SDK_DIR, 'cmdline-tools', 'latest', 'bin', `sdkmanager${BAT}`);
  if (!existsSync(sdkmanager)) throw new Error('未找到 sdkmanager（请先安装 cmdline-tools）');
  const env = buildChildEnv(process.env);
  env.ANDROID_HOME = SDK_DIR;
  env.ANDROID_SDK_ROOT = SDK_DIR;

  log('  · 接受 SDK 许可（sdkmanager --licenses）…');
  try {
    await run(sdkmanager, [`--sdk_root=${SDK_DIR}`, '--licenses'], {
      env,
      input: 'y\n'.repeat(80),
      shell: IS_WIN,
    });
  } catch (e) {
    warn(`许可自动应答失败（可稍后手动 sdkmanager --licenses）：${e && e.message ? e.message : e}`);
  }

  log('  · 安装 platform-tools / platforms;android-34 / build-tools;34.0.0 …');
  await run(
    sdkmanager,
    [`--sdk_root=${SDK_DIR}`, TARGETS.platformTools, `platforms;${TARGETS.platform}`, `build-tools;${TARGETS.buildTools}`],
    { env, input: 'y\n'.repeat(20), shell: IS_WIN },
  );
  const after = localSdkDir();
  if (!after?.complete) throw new Error('SDK 组件安装后仍不完整');
  ok(`SDK 组件安装完成：${SDK_DIR}`);
}

/** 安装 Gradle 8.7 到 .android-env/gradle-8.7/。 */
async function installGradle(force) {
  if (!force && existsSync(join(GRADLE_DIR, 'bin', `gradle${BAT}`))) return ok(`Gradle 8.7 已就绪：${GRADLE_DIR}`);
  const zip = join(DOWNLOADS_DIR, 'gradle-8.7-bin.zip');
  if (force && existsSync(zip)) rmSync(zip, { force: true });
  if (!existsSync(zip)) await downloadWithMirrors(MIRRORS.gradle, zip, 'Gradle 8.7');
  else ok(`已缓存：${zip}`);
  rmSync(GRADLE_DIR, { recursive: true, force: true });
  log('  · 解压 Gradle…');
  await extractZip(zip, ENV_ROOT);
  if (!existsSync(join(GRADLE_DIR, 'bin', `gradle${BAT}`))) throw new Error('Gradle 解压后未找到 bin/gradle');
  ok(`Gradle 8.7 安装完成：${GRADLE_DIR}`);
}

/* ------------------------------------------------------------------ 子进程环境注入 */
/** 解析要注入子进程的 JAVA_HOME。 */
export function resolveJavaHome() {
  /* ★ 优先选 JDK 21+（2026-10-16）。
     本机实测：JDK 17.0.20 在 Windows 上 Gradle 启动 daemon 时，
     PipeImpl 会走 sun.nio.ch.UnixDomainSockets 做 loopback，而该 native 调用
     在本环境返回 EINVAL（SocketException: Invalid argument: connect），
     导致 `Unable to establish loopback connection`、构建在配置阶段就失败。
     JDK 21 的 PipeImpl 实现不同，不受此缺陷影响。
     回退顺序：JDK21+ → 环境 JAVA_HOME → 本地 JDK17。 */
  const jdk21 = findJdk21Plus();
  if (jdk21) return jdk21;
  return localJdkHome() || (process.env.JAVA_HOME && existsSync(process.env.JAVA_HOME) ? process.env.JAVA_HOME : null);
}
/** 解析要注入子进程的 ANDROID_HOME。 */
export function resolveSdkDir() {
  const local = localSdkDir();
  if (local?.complete) return SDK_DIR;
  return process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || (existsSync(SDK_DIR) ? SDK_DIR : null);
}

/**
 * 构造注入子进程的环境变量（**不改全局**）。
 * JAVA_HOME / ANDROID_HOME / ANDROID_SDK_ROOT / GRADLE_USER_HOME / PATH。
 */
/**
 * 在常见位置找 JDK 21+（用于规避 JDK17 的 UnixDomainSockets 缺陷）。
 * 只在确实存在时返回，否则返回 null（不强制）。
 */
function findJdk21Plus() {
  const candidates = [];
  candidates.push('C:/rea-env');
  candidates.push(join(process.env.LOCALAPPDATA || '', 'Programs'));
  candidates.push('C:/Program Files/Java');
  candidates.push('C:/Program Files/Eclipse Adoptium');
  const found = [];
  for (const base of candidates) {
    try {
      if (!base || !fsExistsSync(base)) continue;
      for (const name of fsReaddirSync(base)) {
        const m = /jdk-(2[1-9]|[3-9]\d)/i.exec(name);
        if (!m) continue;
        const bin = join(base, name, 'bin');
        const exe = join(bin, process.platform === 'win32' ? 'java.exe' : 'java');
        if (fsExistsSync(exe)) found.push(join(base, name));
      }
    } catch { /* 忽略无权限/不存在 */ }
  }
  return found.length ? found[0] : null;
}

/** 比较两个目录是否为同一个（大小写不敏感、归一化分隔符）。 */
function sameDir(a, b) {
  const na = resolve(a).replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const nb = resolve(b).replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  return na === nb;
}

export function buildChildEnv(base = process.env) {
  const env = { ...base };
  const javaHome = resolveJavaHome();
  if (javaHome) env.JAVA_HOME = javaHome;
  const sdk = resolveSdkDir();
  if (sdk) {
    env.ANDROID_HOME = sdk;
    env.ANDROID_SDK_ROOT = sdk;
  }
  env.GRADLE_USER_HOME = GRADLE_HOME;
  const parts = [];
  if (javaHome) parts.push(join(javaHome, 'bin'));
  if (sdk) parts.push(join(sdk, 'platform-tools'), join(sdk, 'cmdline-tools', 'latest', 'bin'));
  if (existsSync(join(GRADLE_DIR, 'bin'))) parts.push(join(GRADLE_DIR, 'bin'));
  /* ★ 必须把 node/npm 所在目录补进 PATH（2026-10-16 修复）。
     旧实现只做「前置追加 + 原 PATH」，但某些执行环境（AI 沙箱 / CI）给 node 进程的
     env.PATH 本身就不含 node 安装目录，追加后子进程仍然找不到 npm/npx，
     于是「安装移动壳依赖」这步必失败（报 `'npm' is not recognized`）。
     这里显式用 process.execPath 反推 node 目录并确保它在 PATH 里。 */
  const nodeDir = dirname(process.execPath);
  const hasNode = (env.PATH || '').split(delimiter).some((x) => {
    try { return x && fsExistsSync(x) && sameDir(x, nodeDir); } catch { return false; }
  });
  if (!hasNode) parts.push(nodeDir);
  if (parts.length) env.PATH = parts.join(delimiter) + delimiter + (env.PATH || '');
  return env;
}

/* ------------------------------------------------------------------ 主入口 */
/** 打印探测报告（--check）。 */
export async function reportCheck() {
  const p = await probeEnv();
  log('');
  log(C.cyan('== 安卓构建环境自检 =='));
  log(`  Java        ${p.java.ready ? C.green('就绪') : C.red('缺失')}  ${C.dim(p.java.version || '—')}  ${C.dim(p.java.home || '')}`);
  log(`  Android SDK ${p.androidSdk.ready ? C.green('就绪') : C.red('缺失')}  ${C.dim(p.androidSdk.dir || '')}`);
  if (p.androidSdk.detail) {
    const d = p.androidSdk.detail;
    log(`              platform-tools=${d.hasPlatformTools ? '有' : '缺'}  platforms;${TARGETS.platform}=${d.hasPlatform ? '有' : '缺'}  build-tools;${TARGETS.buildTools}=${d.hasBuildTools ? '有' : '缺'}`);
  }
  log(`  Gradle      ${p.gradle.ready ? C.green('就绪') : C.red('缺失')}  ${C.dim(p.gradle.version || '—')}`);
  log('');
  const missing = [];
  if (!p.java.ready) missing.push(`Temurin JDK ${TARGETS.jdk}（清华 Adoptium 镜像）`);
  if (!p.androidSdk.ready) missing.push(`cmdline-tools + platform-tools + platforms;${TARGETS.platform} + build-tools;${TARGETS.buildTools}（dl.google.com）`);
  if (!p.gradle.ready) missing.push(`Gradle ${TARGETS.gradle}（腾讯镜像，services.gradle.org 实测 502）`);
  if (missing.length) {
    log(C.yellow('  缺失清单（运行 `node scripts/android-env.mjs` 可自动补齐）：'));
    for (const m of missing) log(`    - ${m}`);
    log('');
    log(C.dim(`  预计下载量约 2GB，装到 ${ENV_ROOT}（不污染系统）。`));
  } else {
    log(C.green('  三件套齐备，可直接 `node scripts/setup-android.mjs`。'));
  }
  return p;
}

/** 确保环境齐备（缺什么装什么）。 */
export async function ensureEnv({ force = false } = {}) {
  mkdirSync(ENV_ROOT, { recursive: true });
  mkdirSync(DOWNLOADS_DIR, { recursive: true });
  mkdirSync(GRADLE_HOME, { recursive: true });

  const before = await probeEnv();
  log('');
  log(C.cyan('== 安卓构建环境安装（.android-env/，不污染系统） =='));

  if (!before.java.ready || force) await installJdk(force);
  else ok(`Java 就绪（${before.java.source}）：${before.java.home || before.java.version}`);

  if (!before.androidSdk.ready || force) {
    await installCmdlineTools(force);
    await installSdkComponents(force);
  } else ok(`Android SDK 就绪（${before.androidSdk.source}）：${before.androidSdk.dir}`);

  if (!before.gradle.ready || force) await installGradle(force);
  else ok(`Gradle 就绪（${before.gradle.source}）：${before.gradle.version}`);

  const envInfo = {
    generatedAt: new Date().toISOString(),
    targets: TARGETS,
    root: ENV_ROOT,
    javaHome: resolveJavaHome(),
    androidHome: resolveSdkDir(),
    gradleHome: GRADLE_HOME,
    gradleDir: existsSync(GRADLE_DIR) ? GRADLE_DIR : null,
  };
  writeFileSync(ENV_JSON, JSON.stringify(envInfo, null, 2) + '\n', 'utf8');
  ok(`环境清单已写出：${ENV_JSON}`);
  return envInfo;
}

/* ------------------------------------------------------------------ CLI */
async function main() {
  const args = process.argv.slice(2);
  const has = (f) => args.includes(f);

  if (has('--print-env')) {
    log(JSON.stringify(buildChildEnv(process.env), null, 2));
    return;
  }
  if (has('--check') || has('--check-only')) {
    await reportCheck();
    return;
  }
  try {
    await ensureEnv({ force: has('--force') });
    log('');
    log(C.green('✓ 安卓环境就绪。下一步：node scripts/setup-android.mjs'));
  } catch (e) {
    log('');
    bad(`环境安装失败：${e && e.message ? e.message : e}`);
    log(C.yellow('  可重跑本命令续传（已下载的 .part 会自动续传）。'));
    process.exitCode = 1;
  }
}

// 仅在被直接执行时跑 CLI（被 import 时只导出）
const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main();
}
