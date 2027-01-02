import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readText = (rel) => readFileSync(resolve(ROOT, rel), 'utf8');

const pkg = JSON.parse(readText('package.json'));
const lock = JSON.parse(readFileSync(resolve(ROOT, 'package-lock.json'), 'utf8'));

const pkgNodeEngine = pkg.engines?.node;
assert.equal(typeof pkgNodeEngine, 'string', 'package.json engines.node must be a string');
assert.ok(pkgNodeEngine.includes('24'), `package.json engines.node must target Node 24, got ${pkgNodeEngine}`);

const lockRootNodeEngine = lock.packages?.['']?.engines?.node;
assert.equal(
  lockRootNodeEngine,
  pkgNodeEngine,
  'package-lock.json packages[""].engines.node must match package.json engines.node',
);

for (const workflow of ['.github/workflows/ci.yml', '.github/workflows/build-win.yml']) {
  const content = readText(workflow);
  const versions = [...content.matchAll(/^\s*node-version:\s*['"]?([^'"\s#]+)['"]?\s*(?:#.*)?$/gm)]
    .map((m) => m[1]);
  assert.ok(versions.length > 0, `${workflow} must declare at least one node-version`);
  for (const version of versions) {
    assert.equal(version, '24', `${workflow} node-version must be 24, got ${version}`);
  }
  assert.doesNotMatch(
    content,
    /node-version:\s*['"]?(?:18|20)(?:\.[\d.]+)?['"]?(?=\s|$|#)/m,
    `${workflow} must not pin Node 18 or 20`,
  );
}

console.log('PASS node-version-requirement-test');
