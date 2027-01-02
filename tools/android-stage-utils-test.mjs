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
  const stageRoot = path.join(tmp, 'ascii-stage');
  const targetAndroid = prepareAsciiStageProject({
    androidDir: fakeAndroidNonAscii, repoNodeModules: fakeNm, stageRoot, sdkDir: goodSdk,
  });
  assert.ok(fs.existsSync(path.join(targetAndroid, 'app', 'src', 'keep.txt')));
  assert.ok(!fs.existsSync(path.join(targetAndroid, 'app', 'build')), 'stale build dir must not be copied');
  assert.ok(!fs.existsSync(path.join(targetAndroid, '.gradle')));
  assert.ok(fs.existsSync(path.join(stageRoot, 'node_modules')), 'node_modules link missing');
  assert.ok(isAsciiPath(stageRoot));
  void fakeAndroid;

  console.log('ANDROID STAGE UTILS TEST PASS (all checks)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
