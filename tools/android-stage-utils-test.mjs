#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isAsciiPath, isSdkUsable, resolveSdkDir, formatGradleLocalProperty, prepareAsciiStageProject,
} from '../scripts/android-stage-utils.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-android-stage-test-'));
try {
  assert.equal(isAsciiPath('C:\\temp\\build'), true);
  assert.equal(isAsciiPath('E:\\' + String.fromCharCode(0x9879, 0x76ee) + '\\JIZURA'), false);

  const badSdk = path.join(tmp, 'bad-sdk');
  fs.mkdirSync(path.join(badSdk, 'platforms', 'android-34'), { recursive: true });
  fs.writeFileSync(path.join(badSdk, 'platforms', 'android-34', 'android.jar'), 'x');
  assert.equal(isSdkUsable(badSdk), false);

  const goodSdk = path.join(tmp, 'good-sdk');
  fs.mkdirSync(path.join(goodSdk, 'platforms', 'android-34'), { recursive: true });
  fs.mkdirSync(path.join(goodSdk, 'build-tools', '34.0.0'), { recursive: true });
  fs.writeFileSync(path.join(goodSdk, 'platforms', 'android-34', 'android.jar'), 'x');
  fs.writeFileSync(path.join(goodSdk, 'build-tools', '34.0.0', 'd8.bat'), 'x');
  assert.equal(isSdkUsable(goodSdk), true);
  assert.equal(resolveSdkDir({ ANDROID_HOME: badSdk, JIZURA_ANDROID_HOME: goodSdk }, [], false), path.resolve(goodSdk));
  assert.equal(resolveSdkDir({ ANDROID_HOME: badSdk }, [], false), null);

  // For C:\sdk\dir -> sdk.dir=C\:\\sdk\\dir
  const expectedLine = 'sdk.dir=' + 'C' + '\\:' + '\\\\' + 'sdk' + '\\\\' + 'dir' + '\n';
  assert.equal(formatGradleLocalProperty('sdk.dir', 'C:\\sdk\\dir'), expectedLine);

  const fakeAndroid = path.join(tmp, 'non-ascii-dir', 'mobile', 'android');
  // Ensure path really contains non-ASCII by adding a Chinese subdir
  const fakeAndroidNonAscii = path.join(tmp, '项目目录', 'mobile', 'android');
  fs.mkdirSync(path.join(fakeAndroidNonAscii, 'app', 'build'), { recursive: true });
  fs.mkdirSync(path.join(fakeAndroidNonAscii, '.gradle'), { recursive: true });
  fs.mkdirSync(path.join(fakeAndroidNonAscii, 'app', 'src'), { recursive: true });
  fs.writeFileSync(path.join(fakeAndroidNonAscii, 'app', 'build.gradle'), '// gradle');
  fs.writeFileSync(path.join(fakeAndroidNonAscii, 'app', 'src', 'keep.txt'), 'hello');
  fs.writeFileSync(path.join(fakeAndroidNonAscii, 'app', 'build', 'stale.txt'), 'stale');
  const fakeNm = path.join(tmp, '项目目录', 'node_modules');
  fs.mkdirSync(fakeNm, { recursive: true });
  fs.mkdirSync(path.join(fakeNm, '@capacitor', 'android', 'capacitor'), { recursive: true });
  fs.writeFileSync(path.join(fakeNm, '@capacitor', 'android', 'capacitor', 'build.gradle'), '// fake cap android');
  fs.writeFileSync(path.join(fakeAndroidNonAscii, 'capacitor.settings.gradle'), "include ':capacitor-android'\nproject(':capacitor-android').projectDir = new File('../../node_modules/@capacitor/android/capacitor')\n");
  const stageRoot = path.join(tmp, 'ascii-stage');
  const targetAndroid = prepareAsciiStageProject({
    androidDir: fakeAndroidNonAscii, repoNodeModules: fakeNm, stageRoot, sdkDir: goodSdk,
  });
  assert.ok(fs.existsSync(path.join(targetAndroid, 'app', 'src', 'keep.txt')));
  assert.ok(!fs.existsSync(path.join(targetAndroid, 'app', 'build')), 'stale build dir must not be copied');
  assert.ok(!fs.existsSync(path.join(targetAndroid, '.gradle')));
  assert.ok(fs.existsSync(path.join(stageRoot, 'node_modules')), 'node_modules dir missing');
  assert.ok(!fs.lstatSync(path.join(stageRoot, 'node_modules')).isSymbolicLink(), 'node_modules must be a real directory, NOT a symlink/junction');
  const rewrittenCs = fs.readFileSync(path.join(targetAndroid, 'capacitor.settings.gradle'), 'utf8');
  assert.ok(rewrittenCs.includes(stageRoot.replace(/\\/g, '/')) || rewrittenCs.includes(stageRoot.replace(/\\/g, '\\')), 'capacitor.settings.gradle should reference staged ASCII path');
  assert.ok(!rewrittenCs.includes('项目'), 'rewritten capacitor.settings.gradle must not contain non-ASCII repo path');
  assert.ok(isAsciiPath(stageRoot));
  void fakeAndroid;


// Verify every named import from node:* in build-android-embedded.mjs actually exists on that builtin module
{
  const scriptSrc = fs.readFileSync(path.join(process.cwd(), 'scripts', 'build-android-embedded.mjs'), 'utf8');
  const importRe = /import\s*\{([^}]+)\}\s*from\s*['"](node:[a-z_]+)['"]/g;
  let m;
  let checkedImports = 0;
  while ((m = importRe.exec(scriptSrc)) !== null) {
    const modName = m[2];
    const modObj = await import(modName);
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      assert.ok(name in modObj, `Import named symbol "${name}" does not exist on ${modName}`);
      checkedImports++;
    }
  }
  assert.ok(checkedImports > 10, 'expected to check at least 10 builtin imports, got ' + checkedImports);
  console.log('Builtin import symbols verified on build-android-embedded.mjs: ' + checkedImports);
}

  console.log('ANDROID STAGE UTILS TEST PASS (all checks)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
