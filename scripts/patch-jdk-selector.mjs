#!/usr/bin/env node
/**
 * scripts/patch-jdk-selector.mjs —— 绕开本机 AF_UNIX connect 被拦（Windows 安全软件策略）
 * ---------------------------------------------------------------------------
 * 现象：JDK 21 在 Windows 上 Selector.open() 必抛
 *   java.io.IOException: Unable to establish loopback connection
 *   Caused by: java.net.SocketException: Invalid argument: connect
 *       at sun.nio.ch.UnixDomainSockets.connect0
 * 根因：WEPollSelectorImpl / WindowsSelectorImpl 构造时用
 *   new PipeImpl(sp, /* AF_UNIX *\/ true, ...) 做唤醒管道，
 *   而本机 AF_UNIX connect 被安全软件 hook 后返回 EINVAL。
 *
 * 解法：从 JDK 自带 src.zip 提取这两个类，把 true 改成 false（退回 TCP loopback），
 * 用 --patch-module java.base=<产物目录> 注入，不修改 JDK 安装本身。
 *
 * 产物：.build-tools/jdk-patch/sun/nio/ch/*.class
 * 用法：node scripts/patch-jdk-selector.mjs [--jdk <JAVA_HOME>]
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const args = process.argv.slice(2);
const jdkIdx = args.indexOf('--jdk');

function findJdk() {
  if (jdkIdx >= 0 && args[jdkIdx + 1]) return resolve(args[jdkIdx + 1]);
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', 'java.exe'))) return process.env.JAVA_HOME;
  const candidates = [];
  for (const base of ['C:/rea-env', 'C:/Program Files/Java', 'C:/Program Files/Eclipse Adoptium']) {
    if (!existsSync(base)) continue;
    for (const name of readdirSafe(base)) {
      if (/^jdk-2[1-9]/i.test(name) || /^jdk-3\d/i.test(name)) candidates.push(join(base, name));
    }
  }
  return candidates[0] || null;
}

function readdirSafe(p) {
  try { return require('node:fs').readdirSync(p); } catch { return []; }
}

const jdk = findJdk();
if (!jdk) {
  console.error('✗ 找不到 JDK 21+。用 --jdk <JAVA_HOME> 指定。');
  process.exit(1);
}
const javaExe = join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
const javacExe = join(jdk, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac');
const srcZip = join(jdk, 'lib', 'src.zip');
if (!existsSync(javaExe) || !existsSync(javacExe)) {
  console.error('✗ JDK 不完整：' + jdk);
  process.exit(1);
}
if (!existsSync(srcZip)) {
  console.error('✗ 缺 src.zip（需要 JDK 源码包）：' + srcZip);
  process.exit(1);
}

const WORK = join(ROOT, '.build-tools', 'jdk-patch-work');
const OUT = join(ROOT, '.build-tools', 'jdk-patch');
const TARGETS = [
  'java.base/sun/nio/ch/WEPollSelectorImpl.java',
  'java.base/sun/nio/ch/WindowsSelectorImpl.java',
];

rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const jarExe = join(jdk, 'bin', process.platform === 'win32' ? 'jar.exe' : 'jar');
const unzip = spawnSync(jarExe, ['xf', srcZip, ...TARGETS], { cwd: WORK, encoding: 'utf8' });
if (unzip.status !== 0) {
  console.error('✗ 解开 src.zip 失败：' + (unzip.stderr || unzip.error));
  process.exit(1);
}

const patched = [];
for (const rel of TARGETS) {
  const p = join(WORK, rel);
  if (!existsSync(p)) {
    console.error('✗ 源码缺失：' + rel);
    process.exit(1);
  }
  const src = readFileSync(p, 'utf8');
  const next = src.replace(/new PipeImpl\(sp,\s*\/\*\s*AF_UNIX\s*\*\/\s*true,/g, 'new PipeImpl(sp, /* AF_UNIX */ false,');
  if (next === src) {
    console.error('✗ 未找到可替换的 PipeImpl 调用：' + rel);
    process.exit(1);
  }
  writeFileSync(p, next, 'utf8');
  patched.push(p);
}

const compile = spawnSync(javacExe, ['--patch-module', 'java.base=' + WORK.replace(/\\/g, '/'), '-d', OUT, ...patched], { encoding: 'utf8' });
if (compile.status !== 0) {
  console.error('✗ 编译补丁失败：');
  console.error(compile.stdout || '');
  console.error(compile.stderr || '');
  process.exit(1);
}

/* 自检：用 patch 后跑一次 Selector.open() */
const probeDir = join(WORK, 'probe');
mkdirSync(probeDir, { recursive: true });
const probeSrc = join(probeDir, 'SelProbe.java');
writeFileSync(probeSrc, `import java.nio.channels.Selector;\npublic class SelProbe { public static void main(String[] a) throws Exception { Selector s = Selector.open(); System.out.println("SELECTOR_OK"); s.close(); } }\n`, 'utf8');
const probeCompile = spawnSync(javacExe, ['-d', probeDir, probeSrc], { encoding: 'utf8' });
if (probeCompile.status !== 0) {
  console.error('✗ 自检编译失败：' + probeCompile.stderr);
  process.exit(1);
}
const probeRun = spawnSync(javaExe, ['--patch-module', 'java.base=' + OUT.replace(/\\/g, '/'), '-cp', probeDir, 'SelProbe'], { encoding: 'utf8' });
if (probeRun.status !== 0 || !String(probeRun.stdout).includes('SELECTOR_OK')) {
  console.error('✗ 自检失败：' + (probeRun.stdout || '') + (probeRun.stderr || ''));
  process.exit(1);
}

console.log('✓ 补丁已生成：' + OUT);
console.log('✓ Selector.open() 自检通过');
console.log('  在目标 JVM 启动参数里加：');
console.log('  --patch-module java.base=' + OUT.replace(/\\/g, '/'));
