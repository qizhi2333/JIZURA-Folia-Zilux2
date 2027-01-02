#!/usr/bin/env node
/**
 * scripts/sync-version.mjs — synchronize package versions from root package.json.
 *
 * Usage:
 *   node scripts/sync-version.mjs            # write desktop/mobile versions
 *   node scripts/sync-version.mjs --check    # verify only, exit 1 on mismatch
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

function readJson(p) {
  return JSON.parse(readFileSync(p, 'utf8'));
}

function writeJson(p, value) {
  writeFileSync(p, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

const rootPkg = readJson(resolve(ROOT, 'package.json'));
const version = rootPkg.version;
if (!version || typeof version !== 'string') {
  console.error('root package.json has no version');
  process.exit(1);
}

const targets = ['desktop/package.json', 'mobile/package.json'];
let mismatches = 0;
for (const rel of targets) {
  const p = resolve(ROOT, rel);
  if (!existsSync(p)) continue;
  const pkg = readJson(p);
  if (pkg.version !== version) {
    mismatches++;
    if (checkOnly) {
      console.error(`${rel}: version ${pkg.version} != ${version}`);
    } else {
      pkg.version = version;
      writeJson(p, pkg);
      console.log(`updated ${rel} -> ${version}`);
    }
  }
}

if (checkOnly && mismatches > 0) process.exit(1);
console.log(`version ${checkOnly ? 'verified' : 'synced'}: ${version}`);
