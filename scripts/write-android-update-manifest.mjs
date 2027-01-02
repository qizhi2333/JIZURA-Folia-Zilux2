#!/usr/bin/env node
/**
 * scripts/write-android-update-manifest.mjs
 *
 * Generates `android-latest.json` for an Android release APK.
 * Upload this JSON together with the APK to the same GitHub Release so that the
 * in-app updater can verify size and SHA-256 before installing.
 *
 * Usage:
 *   node scripts/write-android-update-manifest.mjs <apkPath> \
 *     [--out <jsonPath>] [--base-url <url>] [--notes "..."] [--notes-file <path>] [--version <ver>]
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_BASE_URL =
  'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download';

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--') && ['out', 'base-url', 'notes', 'notes-file', 'version'].includes(key)) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

export function versionCodeFromVersion(version) {
  const clean = String(version || '').trim().replace(/^[vV]/, '').split('-')[0].split('+')[0];
  const parts = clean.split('.').map((p) => parseInt(p, 10) || 0);
  const major = parts[0] || 0;
  const minor = parts[1] || 0;
  const patch = parts[2] || 0;
  return major * 10000 + minor * 100 + patch;
}

export function buildAndroidUpdateManifest(apkPath, options = {}) {
  const absApk = path.resolve(apkPath);
  if (!existsSync(absApk) || !statSync(absApk).isFile()) {
    throw new Error(`APK file not found: ${apkPath}`);
  }
  const apkName = path.basename(absApk);
  const bytes = readFileSync(absApk);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const size = statSync(absApk).size;

  let version = options.version ? String(options.version).trim().replace(/^[vV]/, '') : '';
  if (!version) {
    const m = apkName.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
    if (m) version = m[1];
  }
  if (!version) {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    version = String(pkg.version || '').replace(/^[vV]/, '');
  }
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    throw new Error(`Cannot determine semantic version from APK name (${apkName}); pass --version explicitly`);
  }

  let notes = options.notes !== undefined ? String(options.notes) : '';
  if (!notes && options.notesFile) {
    notes = readFileSync(path.resolve(options.notesFile), 'utf8').trim();
  }

  const baseUrl = String(options.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const url = `${baseUrl}/${encodeURIComponent(apkName)}`;

  return {
    version,
    versionCode: versionCodeFromVersion(version),
    apkName,
    url,
    size,
    sha256,
    notes,
  };
}

function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  if (flags.help || positional.length === 0) {
    console.log('Usage: node scripts/write-android-update-manifest.mjs <apkPath> --out <jsonPath> --base-url <url> [--notes "..."]');
    process.exit(flags.help ? 0 : 1);
  }
  const apkPath = positional[0];
  const outPath = path.resolve(flags.out || path.join(path.dirname(path.resolve(apkPath)), 'android-latest.json'));
  const manifest = buildAndroidUpdateManifest(apkPath, {
    baseUrl: typeof flags['base-url'] === 'string' ? flags['base-url'] : DEFAULT_BASE_URL,
    notes: typeof flags.notes === 'string' ? flags.notes : undefined,
    notesFile: typeof flags['notes-file'] === 'string' ? flags['notes-file'] : undefined,
    version: typeof flags.version === 'string' ? flags.version : undefined,
  });
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${outPath}`);
  console.log(`  version=${manifest.version} versionCode=${manifest.versionCode} size=${manifest.size}`);
  console.log(`  sha256=${manifest.sha256}`);
  console.log(`  url=${manifest.url}`);
}

const invokedAsScript = process.argv[1]
  && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedAsScript) {
  try {
    main();
  } catch (e) {
    console.error(`[write-android-update-manifest] ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
