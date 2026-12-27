#!/usr/bin/env node
/**
 * scripts/build-android.mjs —— 第二段：仅执行构建（默认不跑，需用户同意）
 * ===========================================================================
 * ★★ 成本告知（PRD §6.1）：本脚本本身只做构建，**若环境尚未安装**，会连带触发
 *    约 2GB 的 JDK/Android SDK/Gradle 下载（十几分钟到半小时，且可能需排错）。
 *    这属于消耗你机器资源的操作 —— **必须显式 `--yes` 才执行**。
 *
 * 因此：
 *   · 不带 `--yes` 运行 → 只打印计划与成本告知，**不下载、不构建**，退出码 0。
 *   · 带 `--yes` 运行   → 环境齐备则秒级开始构建；缺环境则先装（同样受 --yes 授权）。
 *   · `--dry-run`       → 只打印将执行的命令。
 *
 * 用法：
 *   node scripts/build-android.mjs            # 只提示（不执行）
 *   node scripts/build-android.mjs --yes      # 真执行（含必要时的环境安装）
 *   node scripts/build-android.mjs --yes --skip-env   # 环境已备，仅构建
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, buildChildEnv, ensureEnv, ensureGradleMirror, probeEnv, run } from './android-env.mjs';

const MOBILE_DIR = join(ROOT, 'mobile');
// ★ 与 setup-android.mjs 保持一致：Capacitor 把工程生成在 mobile/android/，
//   仓库根的 android/ 只是交付的「覆盖模板」目录（不是构建目录）。
const ANDROID_DIR = join(MOBILE_DIR, 'android');
const IS_WIN = process.platform === 'win32';
const NPX = IS_WIN ? 'npx.cmd' : 'npx';
const NODE = process.execPath;
const APK_PATH = join(ANDROID_DIR, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};
const log = (...a) => console.log(...a);

const STEPS = [
  '① （若缺）android-env 安装环境 → .android-env/',
  '② （若缺）cd mobile && npm install --ignore-scripts',
  '③ （若缺）cd mobile && npx vite build',
  '④ （首次）cd mobile && npx cap add android',
  '⑤ cd mobile && npx cap sync android',
  '⑥ cd android && gradlew assembleDebug',
  `→ APK：${APK_PATH}`,
];

async function main() {
  const args = process.argv.slice(2);
  const yes = args.includes('--yes') || args.includes('-y') || process.env.JIZURA_ANDROID_BUILD === '1';
  const dry = args.includes('--dry-run');
  const skipEnv = args.includes('--skip-env');

  const p = await probeEnv();
  const envReady = p.java.ready && p.androidSdk.ready && p.gradle.ready;

  log(C.cyan('== JIZURA 安卓构建（第二段） =='));
  log(`  环境状态：Java ${p.java.ready ? '就绪' : '缺失'} / Android SDK ${p.androidSdk.ready ? '就绪' : '缺失'} / Gradle ${p.gradle.ready ? '就绪' : '缺失'}`);

  if (dry) {
    log('');
    log(C.yellow('--dry-run：将执行的步骤：'));
    for (const s of STEPS) log(`  ${s}`);
    return;
  }

  if (!yes) {
    log('');
    if (!envReady) {
      log(C.yellow('  环境三件套未齐 —— 执行将先下载约 2GB（JDK + Android SDK + Gradle）。'));
      log(C.yellow('  这属于消耗你机器资源的操作，需你明确同意。'));
    } else {
      log(C.green('  环境已齐备，构建预计为秒级到数分钟。'));
    }
    log('');
    log('  确认执行请加 --yes：');
    log(C.green('    node scripts/build-android.mjs --yes'));
    log('');
    log(C.dim('  （不带 --yes 时本脚本只提示，不会下载、不会构建。）'));
    return;
  }

  try {
    if (!skipEnv && !envReady) {
      log('');
      log(C.cyan('[1] 安装环境（已授权）'));
      await ensureEnv({ force: false });
    }
    const env = buildChildEnv(process.env);

    if (!existsSync(join(MOBILE_DIR, 'node_modules', '@capacitor', 'android'))) {
      log(C.cyan('[2] 安装移动壳依赖'));
      await run('npm', ['install', '--ignore-scripts'], { cwd: MOBILE_DIR, env, shell: IS_WIN });
    }
    if (!existsSync(join(MOBILE_DIR, 'dist', 'index.html'))) {
      log(C.cyan('[3] 构建 Web 产物'));
      await run(NPX, ['vite', 'build'], { cwd: MOBILE_DIR, env, shell: IS_WIN });
    }
    if (!existsSync(join(ANDROID_DIR, 'app', 'build.gradle')) && !existsSync(join(ANDROID_DIR, 'capacitor.settings.gradle'))) {
      log(C.cyan('[4] 生成安卓工程'));
      await run(NPX, ['cap', 'add', 'android'], { cwd: MOBILE_DIR, env, shell: IS_WIN });
    }
    log(C.cyan('[5] cap sync android'));
    await run(NPX, ['cap', 'sync', 'android'], { cwd: MOBILE_DIR, env, shell: IS_WIN });

    log(C.cyan('[6] gradlew assembleDebug'));
    // 依赖仓库镜像：本机 repo.maven.apache.org 不可达（HTTP 000），必须注入否则依赖解析全失败。
    ensureGradleMirror();
    const gradlew = join(ANDROID_DIR, IS_WIN ? 'gradlew.bat' : 'gradlew');
    if (!existsSync(gradlew)) throw new Error(`未找到 gradlew：${gradlew}（请先跑 node scripts/setup-android.mjs）`);
    await run(gradlew, ['assembleDebug', '--no-daemon'], { cwd: ANDROID_DIR, env, shell: IS_WIN });

    log('');
    if (existsSync(APK_PATH)) {
      log(C.green('✓ 构建成功，可安装 APK：'));
      log(C.green(`  ${APK_PATH}`));
      log(`JZ_APK ${APK_PATH}`);
      await verifyInterfaces();
    } else {
      log(C.red(`✗ 未找到预期 APK：${APK_PATH}`));
      process.exitCode = 1;
    }
  } catch (e) {
    log('');
    log(C.red(`✗ 构建失败：${e && e.message ? e.message : e}`));
    log(C.yellow('  可先跑 `node scripts/setup-android.mjs` 补齐环境，再重试。'));
    process.exitCode = 1;
  }
}

/**
 * 双端验收「接口」（★ 待 T02 落地后补跑）：
 *   · 现在可跑：功能零丢失核对（parity-check，单机即可）——两端入口映射齐备。
 *   · 待 T02 落地：黄金用例 G1（结构一致）/ G3（.json 项目互开互还原）——
 *     需 Electron 渲染环境（本机无头 Edge 不可用，见 docs/HOST-BRIDGE.md §8）。
 *   · 安卓端等价验证：同 G1 口径（结构一致，非 sha256 相等）。
 *
 * ★ 口径纪律（见 docs/HOST-BRIDGE.md §1.1.3）：
 *   引擎 core/engine.js 有 11 处**未播种的 Math.random()** 用于合成 grain/paper 纹理，
 *   每个 Renderer 实例的纹理都不同 ⇒ 每次导出（每次 new J.Renderer()）颗粒不同。
 *   故：涉及**渲染帧**的比对只能用「结构一致」容差口径（MAE/SSIM 阈值），
 *   **不得**写成逐字节 / 逐像素 / sha256 严格相等（物理上不可能通过，会误报失败）。
 *   唯一可严格相等的是 **plan**（纯函数，同参数⇒同 plan），即 G3。
 */
async function verifyInterfaces() {
  log('');
  log(C.cyan('== 双端验收接口 =='));
  // 立即可跑的：功能零丢失核对（不依赖 T02）
  try {
    await run(NODE, [join(ROOT, 'tools', 'parity-check.mjs')], { cwd: ROOT, env: process.env });
  } catch (e) {
    log(C.yellow(`  parity-check 未通过：${e && e.message ? e.message : e}`));
  }
  log(C.dim('  待 T02 落地后补跑（需 Electron 渲染环境）：'));
  log(C.dim('    · G1 结构一致（非字节/逐像素相等）：三端同种子同参数导出，解码后逐帧比对'));
  log(C.dim('      构图/文字/运动结构一致（MAE/SSIM 阈值）；允许纹理颗粒差异'));
  log(C.dim('      —— 引擎纹理为未播种随机，属上游既有行为，非缺陷'));
  log(C.dim('    · G3 项目互通（可严格相等）：三端各存 .json，互相打开后 plan.lines / plan.cuts 完全一致'));
  log(C.dim('      —— plan 是纯函数，同参数⇒同 plan，此处 sha256 严格比对成立'));
  log(C.dim('    · 安卓端等价验证：同 G1 口径（结构一致，非 sha256 相等）'));
}

main();
