#!/usr/bin/env node
/**
 * tools/android-project-test.mjs
 * Android 工程模板一致性、Gradle 配置与前端插件接口对齐静态检查（纯 Node）。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;

function check(cond, name, detail = '') {
  if (!cond) {
    console.error('  FAIL ' + name + (detail ? ' -> ' + detail : ''));
    process.exit(1);
  }
  passed++;
  console.log('  PASS ' + name);
}

function read(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

/** 去掉注释与字符串字面量，用于按花括号配对分析 Gradle 块嵌套关系。 */
function stripCommentsAndStrings(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i + 1 < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c;
      i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') i++;
        i++;
      }
      i++;
      out += ' ';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function findNamedBlocks(cleanSrc, name) {
  const blocks = [];
  const re = new RegExp('(^|[^\\w.])' + name + '\\s*\\{', 'g');
  let m;
  while ((m = re.exec(cleanSrc)) !== null) {
    const start = m.index + m[1].length;
    const openBrace = cleanSrc.indexOf('{', start);
    let depth = 0;
    let end = -1;
    for (let i = openBrace; i < cleanSrc.length; i++) {
      if (cleanSrc[i] === '{') depth++;
      else if (cleanSrc[i] === '}') {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end < 0) throw new Error('花括号未闭合：' + name);
    blocks.push({ name, start, openBrace, end, body: cleanSrc.slice(openBrace + 1, end) });
    re.lastIndex = start + name.length;
  }
  return blocks;
}

console.log('== Android 工程模板与配置静态测试 ==');

const javaBase = 'app/src/main/java/com/jizura/app/';
const relFiles = [
  'MainActivity.java',
  'JizuraSaverPlugin.java',
  'JizuraAsrPlugin.java',
  'ModelPackageInstaller.java',
];

for (const f of relFiles) {
  const tpl = path.join(ROOT, 'android', javaBase, f);
  const mob = path.join(ROOT, 'mobile/android', javaBase, f);
  check(existsSync(tpl) && existsSync(mob), `存在 ${f}（模板与工程内）`);
  check(read(`android/${javaBase}${f}`) === read(`mobile/android/${javaBase}${f}`),
    `${f} 在 android/ 与 mobile/android/ 内容一致`);
}

for (const mainPath of [`android/${javaBase}MainActivity.java`, `mobile/android/${javaBase}MainActivity.java`]) {
  const txt = read(mainPath);
  check(txt.includes('registerPlugin(JizuraAsrPlugin.class)'), `${mainPath} 注册 JizuraAsrPlugin`);
  check(txt.includes('registerPlugin(JizuraSaverPlugin.class)'), `${mainPath} 注册 JizuraSaverPlugin`);
}

const setupSrc = read('scripts/setup-android.mjs');
const overridesMatch = /const OVERRIDES\s*=\s*\[([\s\S]*?)\];/.exec(setupSrc);
check(!!overridesMatch, 'setup-android.mjs 定义 OVERRIDES 数组');
const overridesArr = overridesMatch
  ? [...overridesMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])
  : [];
for (const need of [
  'app/src/main/java/com/jizura/app/MainActivity.java',
  'app/src/main/java/com/jizura/app/JizuraSaverPlugin.java',
  'app/src/main/java/com/jizura/app/JizuraAsrPlugin.java',
  'app/src/main/java/com/jizura/app/ModelPackageInstaller.java',
  'app/build.gradle',
]) {
  check(overridesArr.includes(need), `OVERRIDES 包含 ${need}`);
}
check(/PRESERVE_ON_REGEN/.test(setupSrc) && setupSrc.includes('app/libs') && setupSrc.includes('app/src/main/jniLibs'),
  'cap add 重建前备份/恢复 app/libs 与 jniLibs');

const aarRel = 'mobile/android/app/libs/lib-sherpa-onnx.aar';
check(existsSync(path.join(ROOT, aarRel)), 'lib-sherpa-onnx.aar 存在于工作区');
const ci = spawnSync('git', ['check-ignore', aarRel], { cwd: ROOT, encoding: 'utf8' });
check(ci.status === 1, 'git check-ignore 确认 app/libs/lib-sherpa-onnx.aar 不被忽略', `exit=${ci.status}`);
const tracked = spawnSync('git', ['ls-files', '--error-unmatch', aarRel], { cwd: ROOT, encoding: 'utf8' });
check(tracked.status === 0, 'git ls-files 确认 lib-sherpa-onnx.aar 已被 Git 跟踪');

const gradleTxt = read('mobile/android/app/build.gradle');
const cleanGradle = stripCommentsAndStrings(gradleTxt);
const androidBlocks = findNamedBlocks(cleanGradle, 'android');
check(androidBlocks.length === 1, 'build.gradle 只有一个顶层 android { } 块');
const androidBlock = androidBlocks[0];
const defaultConfigBlocks = findNamedBlocks(androidBlock.body, 'defaultConfig');
check(defaultConfigBlocks.length === 1, 'defaultConfig { } 位于 android { } 内');
check(!/\bsourceSets\b/.test(defaultConfigBlocks[0].body), 'sourceSets 不在 defaultConfig 块内');
const sourceSetBlocks = findNamedBlocks(androidBlock.body, 'sourceSets');
check(sourceSetBlocks.length === 1, 'sourceSets 位于 android { } 内');
const ssOffset = sourceSetBlocks[0].start;
const inDefault = ssOffset > defaultConfigBlocks[0].start && ssOffset < defaultConfigBlocks[0].end;
check(!inDefault, 'sourceSets 声明位置不在 defaultConfig 花括号区间内');
check(/exclude\s+[^\n]*['"]asr\/\*\*['"]/.test(gradleTxt), 'sourceSets.main.assets 包含 exclude asr/**');
const rootVer = JSON.parse(read('package.json')).version;
const [maj, min, pat] = rootVer.split('.').map((n) => Number(n) || 0);
const expCode = maj * 10000 + min * 100 + pat;
check(gradleTxt.includes(`versionName "${rootVer}"`) && new RegExp('versionCode\\s+' + expCode + '\\b').test(gradleTxt),
  `versionName ${rootVer} 与 versionCode ${expCode} 和根 package.json 一致`);
const rawRelease = /release\s*\{([\s\S]*?)\n        \}/.exec(gradleTxt);
check(rawRelease && rawRelease[1].includes("abiFilters 'arm64-v8a', 'armeabi-v7a'"),
  'release abiFilters 精确包含 arm64-v8a, armeabi-v7a');
check(/implementation\s+files\(['"]libs\/lib-sherpa-onnx\.aar['"]\)/.test(gradleTxt),
  'app/build.gradle 链接 libs/lib-sherpa-onnx.aar');
check(read('android/app/build.gradle') === gradleTxt || read('android/app/build.gradle').includes("abiFilters 'arm64-v8a'"),
  'android/app/build.gradle 模板含 release abiFilters');

const props = read('mobile/android/gradle.properties');
check(!props.includes('C:/jz-asr-build') && !props.includes('--patch-module'),
  'gradle.properties 不含硬编码 --patch-module / C:/jz-asr-build');
check(props.includes('org.gradle.jvmargs=-Xmx1536m -Djava.net.preferIPv4Stack=true -Dorg.gradle.internal.native=false'),
  'gradle.properties jvmargs 保留基础参数');
check(props.includes('android.useAndroidX=true') && props.includes('android.overridePathCheck=true'),
  'gradle.properties 保留 AndroidX 与路径豁免');

const buildEmb = read('scripts/build-android-embedded.mjs');
check(!buildEmb.includes('C:/jz-asr-build'), 'build-android-embedded.mjs 不写死 C:/jz-asr-build');
check(!/writeFileSync\(\s*gradleProps/.test(buildEmb), 'build-android-embedded.mjs 不写回 gradle.properties');
check(buildEmb.includes('-Dorg.gradle.jvmargs=') && buildEmb.includes('JIZURA_JDK_PATCH_DIR')
  && buildEmb.includes('--skip-web-build'), 'build-android-embedded.mjs 注入 daemon jvmargs / 支持 ASCII patch 环境变量 / 支持 --skip-web-build');

const lyrics = read('mobile/src/tabs/LyricsTab.tsx');
check(!/<select[\s>]/.test(lyrics), 'LyricsTab.tsx 不包含原生 <select> 标签');
const asrPluginJava = read(`mobile/android/${javaBase}JizuraAsrPlugin.java`);
const javaMethods = new Set();
// Capacitor 6 基类 com.getcapacitor.Plugin 自带的通用插件方法（@PluginMethod）
for (const baseMethod of ['addListener', 'removeListener', 'removeAllListeners']) javaMethods.add(baseMethod);
const methodRe = /@PluginMethod[\s\S]{0,120}?public\s+void\s+(\w+)\s*\(\s*final\s+PluginCall/g;
let mm;
while ((mm = methodRe.exec(asrPluginJava)) !== null) javaMethods.add(mm[1]);
check(javaMethods.size >= 10, `JizuraAsrPlugin.java（含基类）解析到 ${javaMethods.size} 个 @PluginMethod 方法`);

const ifaceMatch = /interface AsrPlugin\s*\{([\s\S]*?)\n\}/.exec(lyrics);
check(!!ifaceMatch, 'LyricsTab.tsx 声明 interface AsrPlugin');
const ifaceBody = ifaceMatch ? ifaceMatch[1] : '';
const methodNames = [];
for (const line of ifaceBody.split('\n')) {
  const m = /^\s{2}(\w+)\s*\(/.exec(line);
  if (m) methodNames.push(m[1]);
}
check(methodNames.length >= 7, `AsrPlugin TS 接口解析到 ${methodNames.length} 个方法: ${methodNames.join(', ')}`);
for (const name of methodNames) {
  check(javaMethods.has(name), `TS AsrPlugin.${name}() 在 Java @PluginMethod 中存在`);
}
const jsCalls = new Set([...lyrics.matchAll(/JizuraAsr\.(\w+)\s*\(/g)].map((m) => m[1]));
for (const name of jsCalls) {
  check(javaMethods.has(name), `LyricsTab 调用 JizuraAsr.${name}() 在 Java 中存在`);
}
check(/JizuraAsr\.modelStatus\(\)/.test(lyrics), 'LyricsTab 挂载/刷新调用 modelStatus()');

const embedSrc = read('scripts/build-android-embedded.mjs');
check(embedSrc.includes("'sync', 'android'"), 'build-android-embedded.mjs 使用 cap sync android 生成原生插件配置');
check(embedSrc.includes('cordova.variables.gradle'), 'build-android-embedded.mjs 检查并兜底 cordova.variables.gradle');
console.log(`ANDROID_PROJECT_TEST PASS (${passed} checks)`);
