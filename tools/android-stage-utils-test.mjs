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
  assert.equal(isAsciiPath('E:\\项目\\JIZURA'), false);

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
  assert.equal(resolveSdkDir({ ANDROID_HOME: badSdk, JIZURA_ANDROID_HOME: goodSdk }, []), path.resolve(goodSdk));
  assert.equal(resolveSdkDir({ ANDROID_HOME: badSdk }, [], false), null);

  assert.equal(formatGradleLocalProperty('sdk.dir', 'C:\\sdk\\dir'), 'sdk.dir=C:\\\\sdk\\\\dir\n');

  const fakeRepo = path.join(tmp, 'repo-nonascii-' + Buffer.from('项目').toString('hex'));
  const fakeAndroid = path.join(tmp, 'repo-中文', 'mobile', 'android');
  fs.mkdirSync(path.join(fakeAndroid, 'app', 'build'), { recursive: true });
  fs.mkdirSync(path.join(fakeAndroid, '.gradle'), { recursive: true });
  fs.mkdirSync(path.join(fakeAndroid, 'app', 'src'), { recursive: true });
  fs.writeFileSync(path.join(fakeAndroid, 'app', 'build.gradle'), '// gradle');
  fs.writeFileSync(path.join(fakeAndroid, 'app', 'src', 'keep.txt'), 'hello');
  fs.writeFileSync(path.join(fakeAndroid, 'app', 'build', 'stale.txt'), 'stale');
  const fakeNm = path.join(tmp, 'repo-中文', 'node_modules');
  fs.mkdirSync(fakeNm, { recursive: true });
  const stageRoot = path.join(tmp, 'ascii-stage');
  const targetAndroid = prepareAsciiStageProject({
    androidDir: fakeAndroid, repoNodeModules: fakeNm, stageRoot, sdkDir: goodSdk,
  });
  assert.ok(fs.existsSync(path.join(targetAndroid, 'app', 'src', 'keep.txt')));
  assert.ok(!fs.existsSync(path.join(targetAndroid, 'app', 'build')), 'stale build dir must not be copied');
  assert.ok(!fs.existsSync(path.join(targetAndroid, '.gradle')));
  assert.ok(fs.existsSync(path.join(stageRoot, 'node_modules')), 'node_modules link missing');
  assert.ok(isAsciiPath(stageRoot));

  console.log('ANDROID STAGE UTILS TEST PASS (all checks)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
