/**
 * scripts/android-stage-utils.mjs
 * Pure helpers for Android builds that must run from an ASCII-only staging directory.
 */
import { existsSync, mkdirSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function isAsciiPath(p) {
  const s = String(p || '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return s.length > 0;
}

export function isSdkUsable(dir) {
  if (!dir || !existsSync(dir)) return false;
  return existsSync(join(dir, 'platforms', 'android-34', 'android.jar'))
    && existsSync(join(dir, 'build-tools', '34.0.0'))
    && existsSync(join(dir, 'build-tools', '34.0.0', 'd8.bat'));
}

export function resolveSdkDir(env, extraCandidates = [], includeLegacyFallback = true) {
  const candidates = [
    env.JIZURA_ANDROID_HOME,
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    ...extraCandidates,
    ...(includeLegacyFallback ? ['C:/rea-env/android-sdk'] : []),
  ].filter(Boolean);
  for (const c of candidates) {
    if (isSdkUsable(c)) return resolve(c);
  }
  return null;
}

export function formatGradleLocalProperty(propName, value) {
  const esc = String(value).replace(/\\/g, '\\\\').replace(/:/g, '\\:');
  return `${propName}=${esc}\n`;
}

export function resolveAsciiStageRoot(env, tmpdir) {
  const candidates = [
    env.JIZURA_ANDROID_STAGE_DIR,
    join(tmpdir, 'jz-android-stage'),
  ].filter(Boolean);
  for (const c of candidates) {
    const abs = resolve(c);
    if (isAsciiPath(abs) && !/[ ]/.test(abs)) return abs;
  }
  throw new Error('System temp path contains non-ASCII characters; set JIZURA_ANDROID_STAGE_DIR to an ASCII-only directory');
}

export function prepareAsciiStageProject({ androidDir, repoNodeModules, stageRoot, sdkDir }) {
  const mobDir = join(stageRoot, 'mobile');
  const targetAndroid = join(mobDir, 'android');
  mkdirSync(mobDir, { recursive: true });
  const baseResolved = resolve(androidDir);
  cpSync(androidDir, targetAndroid, {
    recursive: true,
    force: true,
    filter: (s) => {
      const rel = resolve(s).slice(baseResolved.length).replace(/^[/\\]+/, '');
      if (!rel) return true;
      const segs = rel.split(/[/\\]/);
      return !segs.some((seg) => seg === 'build' || seg === '.gradle' || seg === '.cxx');
    },
  });
  // Copy @capacitor packages as real files (dereference symlinks, NEVER a junction that canonicalPath resolves back to non-ASCII).
  const nmRoot = join(stageRoot, 'node_modules');
  mkdirSync(nmRoot, { recursive: true });
  if (repoNodeModules) {
    const srcCap = join(repoNodeModules, '@capacitor');
    if (existsSync(srcCap)) {
      cpSync(srcCap, join(nmRoot, '@capacitor'), { recursive: true, dereference: true, force: true });
    }
  }
  // Rewrite capacitor.settings.gradle so projectDir entries point to ASCII-only staged paths
  const csPath = join(targetAndroid, 'capacitor.settings.gradle');
  if (existsSync(csPath)) {
    const nmNorm = nmRoot.replace(/\\/g, '/');
    let cs = readFileSync(csPath, 'utf8').replace(/new File\(([^)]+)\)/g, (full, arg) => {
      const m = String(arg).match(/['"]([^'"]+)['"]/);
      if (!m) return full;
      const norm = m[1].replace(/\\/g, '/');
      const idx = norm.indexOf('node_modules/');
      if (idx >= 0) {
        const sub = norm.slice(idx + 'node_modules/'.length);
        return `new File('${nmNorm}/${sub}')`;
      }
      return full;
    });
    writeFileSync(csPath, cs, 'utf8');
  }
  writeFileSync(join(targetAndroid, 'local.properties'), formatGradleLocalProperty('sdk.dir', sdkDir), 'utf8');
  if (!existsSync(join(targetAndroid, 'app', 'build.gradle'))) {
    throw new Error('Staged Android project is missing app/build.gradle');
  }
  return targetAndroid;
}
