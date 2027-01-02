#!/usr/bin/env node
/**
 * scripts/setup-android.mjs —— ★ 一条命令：装环境 → 生成工程 → 构建 → 打印 APK 绝对路径
 * ===========================================================================
 * 流程（对应架构 T05 动作表）：
 *   ① android-env 自检 / 安装（缺什么下什么，装到 .android-env/）
 *   ② 移动壳依赖（npm install --ignore-scripts，走 .npmrc 的 npmmirror）
 *   ③ 构建 Web 产物（vite build → mobile/dist，供 cap sync 搬运）
 *   ④ npx cap add android（首次；先把交付的覆盖模板暂存，避免 cap 误判「已存在」）
 *   ⑤ 覆盖 android/ 模板（variables.gradle / AndroidManifest.xml / 本地插件 / app/build.gradle）
 *   ⑥ 把 gradle wrapper 的 distributionUrl 指向腾讯镜像（services.gradle.org 实测 502）
 *   ⑦ npx cap sync android
 *   ⑧ gradlew assembleDebug → 打印 APK 绝对路径
 *
 * 失败时输出**可复制粘贴的命令清单**（PRD §6.1 方案 B 兜底）。
 *
 * 用法：
 *   node scripts/setup-android.mjs --check-only   # 只自检（不装、不构建），报告缺失
 *   node scripts/setup-android.mjs --dry-run      # 打印将要执行的步骤，不实际执行
 *   node scripts/setup-android.mjs                # 全流程（★ 约 2GB 下载，需你同意）
 *   node scripts/setup-android.mjs --skip-env     # 已装好环境，只跑 ③–⑧
 *   node scripts/setup-android.mjs --skip-build   # 只到 cap sync，不跑 gradlew
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ENV_ROOT,
  ROOT,
  buildChildEnv,
  ensureEnv,
  ensureGradleMirror,
  probeEnv,
  reportCheck,
  run,
} from './android-env.mjs';

const MOBILE_DIR = join(ROOT, 'mobile');
// ★ 关键：Capacitor 把安卓工程生成在「Capacitor 工程目录之内」，即 mobile/android/，
//   而不是仓库根的 android/。根的 android/ 只是我们交付的「覆盖模板」（4 个文件）。
//   早期把两者当成同一个目录，导致 cap add 之后脚本在根 android/ 找不到
//   gradle/wrapper/ 与 gradlew.bat（它们实际在 mobile/android/），构建在第 6 步失败。
const TEMPLATE_DIR = join(ROOT, 'android');        // 交付的覆盖模板（提交进仓库，不被删）
const ANDROID_DIR = join(MOBILE_DIR, 'android');   // cap add 生成的安卓工程
const IS_WIN = process.platform === 'win32';
const NPX = IS_WIN ? 'npx.cmd' : 'npx';

/** 交付的覆盖模板清单（相对 android/）——cap add 生成工程后覆盖回去。 */
const OVERRIDES = [
  'variables.gradle',
  'app/src/main/AndroidManifest.xml',
  'app/src/main/res/xml/file_paths.xml',
  'app/build.gradle',
  // ★ 本地原生插件与入口：cap add 只会生成默认的 MainActivity（空壳），
  //   不进本清单的话，cap add 后 JizuraSaver / JizuraAsr 插件注册与实现会丢失。
  'app/src/main/java/com/jizura/app/MainActivity.java',
  'app/src/main/java/com/jizura/app/JizuraSaverPlugin.java',
  'app/src/main/java/com/jizura/app/JizuraAsrPlugin.java',
  'app/src/main/java/com/jizura/app/ModelPackageInstaller.java',
  'app/src/main/java/com/jizura/app/AppUpdateCore.java',
  'app/src/main/java/com/jizura/app/JizuraUpdaterPlugin.java',
  'README.md',
];

/** `rmSync(ANDROID_DIR)` 全量重建工程时会被删掉、必须在 cap add 后恢复的原生库与插件目录。 */
const PRESERVE_ON_REGEN = [
  'app/libs',                                  // lib-sherpa-onnx.aar（原生 ASR Java/JNI 封装）
  'app/src/main/jniLibs',                      // libonnxruntime.so 等推理运行时动态库
  'app/src/main/java/com/jizura/app',           // 已写的本地插件源码兜底
];

/** 期望的 APK 产物路径（debug 可安装包）。 */
const APK_PATH = join(ANDROID_DIR, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};
const log = (...a) => console.log(...a);
const step = (n, m) => log(`\n${C.cyan(`[${n}]`)} ${m}`);

/* ------------------------------------------------------------------ 步骤实现 */
function mobileDepsReady() {
  return existsSync(join(MOBILE_DIR, 'node_modules', '@capacitor', 'cli')) && existsSync(join(MOBILE_DIR, 'node_modules', '@capacitor', 'android'));
}

async function installMobileDeps(env) {
  step(2, '安装移动壳依赖（含 Capacitor 6 全家桶，走 npmmirror）');
  await run('npm', ['install', '--ignore-scripts'], { cwd: MOBILE_DIR, env, shell: IS_WIN });
}

async function buildWebAssets(env) {
  step(3, '构建 Web 产物（vite build → mobile/dist）');
  await run(NPX, ['vite', 'build'], { cwd: MOBILE_DIR, env, shell: IS_WIN });
}

/** 判断 android/ 是否已是 cap 生成的完整工程。 */
function androidGenerated() {
  return existsSync(join(ANDROID_DIR, 'app', 'build.gradle')) || existsSync(join(ANDROID_DIR, 'capacitor.settings.gradle'));
}

/** 把交付的覆盖模板回填到生成的工程（覆盖 cap 的默认值）。 */
function applyOverrides() {
  let n = 0;
  for (const rel of OVERRIDES) {
    const src = join(TEMPLATE_DIR, rel);
    const dst = join(ANDROID_DIR, rel);
    if (!existsSync(src)) {
      log(`  ${C.yellow('!')} 覆盖模板缺失：android/${rel}`);
      continue;
    }
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst, { force: true });
    n++;
  }
  log(`  ${C.green('✓')} 覆盖模板已回填 ${n}/${OVERRIDES.length} 项 → ${ANDROID_DIR}`);
}

async function capAdd(env) {
  step(4, '生成安卓工程（npx cap add android）');
  if (androidGenerated()) {
    log(`  ${C.dim('android/ 已是生成的工程，跳过 cap add')}`);
  } else {
    // cap add 要求目标目录不存在。删除整个 mobile/android 前，先把已提交/已放置的 AAR、
    // jniLibs/.so 和本地插件源码备份到系统临时目录，cap add 成功后立即恢复，
    // 避免全新生成工程时原生 ASR 运行库被一并删掉。
    const backupRoot = mkdtempSync(join(tmpdir(), 'jizura-android-regen-'));
    const saved = [];
    try {
      for (const rel of PRESERVE_ON_REGEN) {
        const src = join(ANDROID_DIR, rel);
        if (!existsSync(src)) continue;
        const dst = join(backupRoot, rel);
        mkdirSync(dirname(dst), { recursive: true });
        cpSync(src, dst, { recursive: true, force: true });
        saved.push(rel);
      }
      if (existsSync(ANDROID_DIR)) rmSync(ANDROID_DIR, { recursive: true, force: true });
      await run(NPX, ['cap', 'add', 'android'], { cwd: MOBILE_DIR, env, shell: IS_WIN });
      // 1) 先恢复备份的库与源码；2) applyOverrides() 再用模板里的权威版本覆盖 Java/gradle。
      for (const rel of saved) {
        cpSync(join(backupRoot, rel), join(ANDROID_DIR, rel), { recursive: true, force: true });
      }
      if (saved.length) {
        log(`  ${C.green('✓')} 已恢复重建前的原生库与插件目录：${saved.join(', ')}`);
      }
    } finally {
      rmSync(backupRoot, { recursive: true, force: true });
    }
  }
  applyOverrides();
  const aarPath = join(ANDROID_DIR, 'app', 'libs', 'lib-sherpa-onnx.aar');
  if (!existsSync(aarPath)) {
    log(`  ${C.yellow('!')} 未找到 ${aarPath}，原生 ASR 编译需要 lib-sherpa-onnx.aar`);
  }
}

/** 把 gradle wrapper 的 distributionUrl 指向腾讯镜像，并注入依赖仓库镜像。 */
function patchGradleWrapper() {
  // 依赖仓库镜像：本机 repo.maven.apache.org 不可达（HTTP 000），
  // 不注入则 Gradle 解析依赖全部失败（kotlin-bom / listenablefuture 等）。
  const initPath = ensureGradleMirror();
  log(`  ${C.green('✓')} Gradle 依赖仓库 → 国内镜像：${initPath}`);

  const p = join(ANDROID_DIR, 'gradle', 'wrapper', 'gradle-wrapper.properties');
  if (!existsSync(p)) {
    log(`  ${C.yellow('!')} 未找到 ${p}（cap add 未完成？）`);
    return;
  }
  const mirror = 'https://mirrors.cloud.tencent.com/gradle/gradle-8.7-bin.zip';
  let txt = readFileSync(p, 'utf8');
  if (/distributionUrl=/.test(txt)) {
    txt = txt.replace(/distributionUrl=.*/g, `distributionUrl=${mirror}`);
  } else {
    txt += `\ndistributionUrl=${mirror}\n`;
  }
  writeFileSync(p, txt, 'utf8');
  log(`  ${C.green('✓')} gradle-wrapper distributionUrl → 腾讯镜像`);
}

async function capSync(env) {
  step(5, '同步 Web 产物与插件（npx cap sync android）');
  await run(NPX, ['cap', 'sync', 'android'], { cwd: MOBILE_DIR, env, shell: IS_WIN });
}

async function gradlewAssemble(env) {
  step(6, 'Gradle 构建 debug APK（gradlew assembleDebug）');
  const gradlew = join(ANDROID_DIR, IS_WIN ? 'gradlew.bat' : 'gradlew');
  if (!existsSync(gradlew)) throw new Error(`未找到 gradlew：${gradlew}`);
  await run(gradlew, ['assembleDebug', '--no-daemon'], { cwd: ANDROID_DIR, env, shell: IS_WIN });
}

/* ------------------------------------------------------------------ 方案 B 兜底 */
function printFallback(reason) {
  log('');
  log(C.red(`✗ 自动构建失败：${reason}`));
  log(C.yellow('  下面是可复制粘贴的「方案 B」命令清单（PRD §6.1 兜底）：'));
  const env = buildChildEnv(process.env);
  log('');
  log(C.dim('  # 1) 环境（若未装）'));
  log(`  node scripts/android-env.mjs`);
  log(C.dim('  # 2) 依赖 + Web 产物'));
  log(`  cd mobile && npm install --ignore-scripts && npx vite build && cd ..`);
  log(C.dim('  # 3) 生成 / 同步工程'));
  log(`  cd mobile && npx cap add android && npx cap sync android && cd ..`);
  log(C.dim('  # 4) 构建（先确认 JAVA_HOME / ANDROID_HOME 已注入）'));
  log(`  JAVA_HOME="${env.JAVA_HOME || '<JDK17>'}" ANDROID_HOME="${env.ANDROID_HOME || '<Android SDK>'}" cd android && gradlew.bat assembleDebug`);
  log('');
  log(`  APK 预期产物：${APK_PATH}`);
  log('');
}

/* ------------------------------------------------------------------ 主流程 */
async function main() {
  const args = process.argv.slice(2);
  const has = (f) => args.includes(f);

  log(C.cyan('== JIZURA 安卓构建（一条命令） =='));
  log(C.dim(`  仓库：${ROOT}`));
  log(C.dim(`  目标：minSdk ${24} / targetSdk 34 / compileSdk 34（见 android/variables.gradle）`));

  /* --check-only：只自检，报告缺失清单（不装、不构建） */
  if (has('--check-only') || has('--check')) {
    const p = await reportCheck();
    log('');
    log(C.cyan('== 工程侧自检 =='));
    log(`  移动壳目录        ${existsSync(MOBILE_DIR) ? C.green('有') : C.red('缺')}  ${C.dim(MOBILE_DIR)}`);
    log(`  capacitor.config  ${existsSync(join(MOBILE_DIR, 'capacitor.config.ts')) ? C.green('有') : C.red('缺')}`);
    log(`  Capacitor 依赖    ${mobileDepsReady() ? C.green('已装') : C.yellow('未装（setup 会 npm install）')}`);
    log(`  Web 产物 dist/    ${existsSync(join(MOBILE_DIR, 'dist')) ? C.green('有') : C.yellow('无（setup 会 vite build）')}`);
    log(`  安卓工程 android/ ${androidGenerated() ? C.green('已生成') : C.yellow('待 cap add 生成')}`);
    log(`  覆盖模板          ${OVERRIDES.filter((r) => existsSync(join(ANDROID_DIR, r))).length}/${OVERRIDES.length} 就位`);
    const envOk = p.java.ready && p.androidSdk.ready && p.gradle.ready;
    log('');
    log(envOk ? C.green('环境三件套齐备。') : C.yellow('环境三件套未齐 —— 跑 `node scripts/setup-android.mjs` 自动补齐（约 2GB 下载）。'));
    return;
  }

  if (has('--dry-run')) {
    log('');
    log(C.yellow('--dry-run：仅打印将执行的步骤，不实际执行。'));
    for (const s of [
      '① android-env 自检 / 安装（.android-env/）',
      '② cd mobile && npm install --ignore-scripts',
      '③ cd mobile && npx vite build',
      '④ cd mobile && npx cap add android（首次）',
      '⑤ 覆盖 android/ 模板（variables.gradle / AndroidManifest.xml / file_paths.xml）',
      '⑥ 改写 gradle-wrapper distributionUrl → 腾讯镜像',
      '⑦ cd mobile && npx cap sync android',
      '⑧ cd android && gradlew assembleDebug',
      `→ 打印 APK：${APK_PATH}`,
    ]) log(`  ${s}`);
    return;
  }

  try {
    /* ① 环境 */
    if (has('--skip-env')) {
      step(1, '跳过环境安装（--skip-env）');
      const p = await probeEnv();
      if (!p.java.ready || !p.androidSdk.ready) {
        log(C.yellow('  ! 环境仍不完整，gradlew 可能失败。建议先跑 node scripts/android-env.mjs'));
      }
    } else {
      step(1, '自检并安装安卓构建环境（缺什么下什么）');
      await ensureEnv({ force: false });
    }

    const env = buildChildEnv(process.env);

    /* ② 依赖 */
    if (mobileDepsReady()) log(`\n${C.cyan('[2]')} 移动壳依赖已就绪（跳过）`);
    else await installMobileDeps(env);

    /* ③ Web 产物 */
    if (existsSync(join(MOBILE_DIR, 'dist', 'index.html'))) log(`\n${C.cyan('[3]')} Web 产物已存在（跳过 vite build）`);
    else await buildWebAssets(env);

    /* ④⑤ 生成工程 + 覆盖模板 */
    await capAdd(env);
    patchGradleWrapper();

    /* ⑦ 同步 */
    await capSync(env);

    /* ⑧ 构建 */
    if (has('--skip-build')) {
      log(`\n${C.yellow('--skip-build：已到 cap sync，未构建 APK。')}`);
      log(`  可随后手动：cd android && gradlew assembleDebug`);
      return;
    }
    await gradlewAssemble(env);

    /* 结果 */
    log('');
    if (existsSync(APK_PATH)) {
      log(C.green('✓ 构建成功！可安装 APK：'));
      log(C.green(`  ${APK_PATH}`));
      log(`JZ_APK ${APK_PATH}`);
      log('');
      log(C.dim('  安装：adb install -r "' + APK_PATH + '"（或把 APK 拷到手机点击安装）'));
    } else {
      printFallback('gradlew 返回成功但未找到预期 APK 路径');
      process.exitCode = 1;
    }
  } catch (e) {
    printFallback(e && e.message ? e.message : String(e));
    process.exitCode = 1;
  }
}

main();
