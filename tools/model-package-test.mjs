#!/usr/bin/env node
/* ============================================================================
 * tools/model-package-test.mjs — 独立模型分包 / 导入 / 路径解耦测试（纯 Node 内置模块）
 * ----------------------------------------------------------------------------
 * 运行：node tools/model-package-test.mjs
 * 可选环境变量：
 *   JIZURA_TEST_MODEL_ZIP  指定真实模型 zip 路径做导入 + SHA256 集成验证；
 *                          未指定时自动探测 ../模型发布包/JIZURA-Model-Mobile-SenseVoice.zip
 *                          （含 worktree 上两级目录），找不到则打印 SKIP。
 *
 * 所有测试产生的解压/打包大文件均位于 os.tmpdir() 下，并在 finally 中彻底删除。
 * ========================================================================== */
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import Module from 'node:module';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const mp = require(path.join(ROOT, 'desktop', 'model-package.js'));
let packMod = null;

const results = [];
let skipped = 0;

function record(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
}

function skip(name, reason) {
  skipped++;
  console.log('SKIP ' + name + '  ' + reason);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

function assertEq(a, b, msg) {
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  if (sa !== sb) throw new Error((msg || 'not equal') + ': expected=' + sb + ' actual=' + sa);
}

async function assertRejects(fn, pattern) {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  if (!err) throw new Error('预期应拒绝（抛错），但实际成功了');
  const msg = String((err && err.message) || err);
  if (pattern && !pattern.test(msg)) throw new Error('错误信息不匹配 ' + pattern + '：' + msg);
  return msg;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function assertNoPartialDirs(dir) {
  if (!fs.existsSync(dir)) return;
  const leftovers = fs.readdirSync(dir).filter((n) => n.startsWith('.partial-'));
  assert(leftovers.length === 0, '临时目录未清理：' + leftovers.join(','));
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/* -------------------------------------------------------------------------- */
/* 独立测试用迷你 ZIP 构造器（与被测打包器代码完全独立，用于交叉验证与恶意样本构造） */
/* -------------------------------------------------------------------------- */

function crc32Buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildMiniZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const e of entries) {
    const rawData = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    const method = e.method === undefined ? 0 : e.method;
    const compressed = method === 8 ? zlib.deflateRawSync(rawData) : rawData;
    const crc = e.crcOverride !== undefined ? (e.crcOverride >>> 0) : (crc32Buf(rawData) >>> 0);
    const nameBuf = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8');
    const utf8Flag = e.utf8Flag === undefined ? 1 : e.utf8Flag;
    const dd = !!e.useDataDescriptor;
    const flag = (utf8Flag ? 0x0800 : 0) | (dd ? 0x0008 : 0) | (e.forceFlag || 0);
    const extAttrs = e.externalAttrs !== undefined ? e.externalAttrs >>> 0 : ((0o100644 << 16) >>> 0);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(flag, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(dd ? 0 : crc, 14);
    lh.writeUInt32LE(dd ? 0 : compressed.length, 18);
    lh.writeUInt32LE(dd ? 0 : rawData.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    const parts = [lh, nameBuf, compressed];
    let localTotal = 30 + nameBuf.length + compressed.length;
    if (dd) {
      const ddBuf = Buffer.alloc(16);
      ddBuf.writeUInt32LE(0x08074b50, 0);
      ddBuf.writeUInt32LE(crc, 4);
      ddBuf.writeUInt32LE(compressed.length, 8);
      ddBuf.writeUInt32LE(rawData.length, 12);
      parts.push(ddBuf);
      localTotal += 16;
    }
    locals.push(Buffer.concat(parts));

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(flag, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compressed.length, 20);
    ch.writeUInt32LE(rawData.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(extAttrs, 38);
    ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, nameBuf]));
    offset += localTotal;
  }

  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

function fakeSenseFiles(modelBytes = 4096, tokenBytes = 512) {
  const model = crypto.randomBytes(modelBytes);
  const tokens = crypto.randomBytes(tokenBytes);
  const files = [
    { path: 'sensevoice/model.int8.onnx', bytes: model.length, sha256: sha256Hex(model) },
    { path: 'sensevoice/tokens.txt', bytes: tokens.length, sha256: sha256Hex(tokens) }
  ];
  const manifest = { schemaVersion: 1, bundleId: 'test-sense', version: '0.0.0-test', files };
  return { model, tokens, files, manifestBuf: Buffer.from(JSON.stringify(manifest), 'utf8') };
}

/* -------------------------------------------------------------------------- */
/* 1. CRC32 与路径校验                                                         */
/* -------------------------------------------------------------------------- */

function testCrc32AndPaths() {
  const big = Buffer.alloc(5 * 1024 * 1024 + 123, 0x5a);
  const native = mp.crc32Update(0, big);
  const fallback = mp.crc32Fallback(big, 0);
  assert(native === fallback, 'native CRC32 与纯 JS 兜底结果不一致');
  const half = 2 * 1024 * 1024 + 17;
  const inc = mp.crc32Update(mp.crc32Update(0, big.subarray(0, half)), big.subarray(half));
  assert(inc === fallback, '增量 CRC32 与一次性计算不一致');
  assert(mp.crc32Fallback(Buffer.from('abc'), 0) === 0x352441c2, 'CRC32("abc") 标准向量不符');
  record('crc32.native-and-fallback', true, 'value=' + native.toString(16));

  const good = ['sensevoice/model.int8.onnx', 'whisper/large-v3-tokens.txt', '安装说明.txt', 'asr-models/vad/silero_vad_v5.onnx'];
  for (const g of good) assert(typeof mp.validateEntryPath(g) === 'string', '合法路径被拒绝：' + g);

  const bad = [
    '', '/abs/evil', '\\evil.txt', '\\\\server\\share\\evil.txt',
    'C:\\evil.txt', 'C:/evil.txt', 'c:evil.txt',
    '../evil.txt', '..\\evil.txt', 'a/../../evil.txt', 'a\\..\\..\\evil.txt',
    'a//b', './a', 'a/./b', 'a/.', 'a/..',
    'sensevoice/bad\0name.onnx', 'a\nb.txt',
    'sensevoice/model.int8.onnx:ads', 'CON.txt', 'sensevoice/NUL',
    'sensevoice /model.onnx', 'sensevoice./model.onnx', 'dir /file.onnx'
  ];
  for (const b of bad) {
    let threw = false;
    try { mp.validateEntryPath(b); } catch (_e) { threw = true; }
    assert(threw, '危险路径未被拒绝：' + JSON.stringify(b));
  }
  assert(mp.validateEntryPath('dir/sub/') === 'dir/sub', '目录尾斜杠未规范化');
  record('path.validate-entry', true, 'checked ' + (good.length + bad.length) + ' cases');
}

/* -------------------------------------------------------------------------- */
/* 2. 打包器 ↔ 导入器往返                                                       */
/* -------------------------------------------------------------------------- */

async function testPackerRoundTrip() {
  const tmp = makeTempDir('jz-mp-roundtrip-');
  try {
    for (const mode of ['store', 'deflate', 'zip64']) {
      const zipPath = path.join(tmp, `case-${mode}.zip`);
      const target = path.join(tmp, `target-${mode}`);
      const src = fakeSenseFiles(96 * 1024, 2048);
      await packMod.writeZipArchive(zipPath, [
        { name: 'manifest.json', data: src.manifestBuf },
        { name: '安装说明.txt', data: Buffer.from('中文安装说明 UTF-8 测试', 'utf8') },
        { name: 'sensevoice/model.int8.onnx', data: src.model },
        { name: 'sensevoice/tokens.txt', data: src.tokens }
      ], { deflate: mode === 'deflate', forceZip64: mode === 'zip64' });

      const entries = await mp.readZipEntries(zipPath);
      assertEq(entries.length, 4, 'entry 数');
      const txtEntry = entries.find((e) => e.fileName === '安装说明.txt');
      assert(!!txtEntry, '中文文件名 安装说明.txt 未按 UTF-8 正确解码');
      for (const e of entries) {
        assert(!!(e.generalPurposeFlag & 0x0800), '条目必须统一带 UTF-8 标志 0x0800：' + e.fileName);
      }

      // 外部工具交叉验证（用同结构 ASCII 文件名包排除 CI 系统 ANSI 代码页差异；中文名 UTF-8 字节与 0x0800 标志已在上方严格断言）
      const tarZip = path.join(tmp, `tar-struct-${mode}.zip`);
      await packMod.writeZipArchive(tarZip, [
        { name: 'manifest.json', data: src.manifestBuf },
        { name: 'README.txt', data: Buffer.from('UTF-8 installation guide test', 'utf8') },
        { name: 'sensevoice/model.int8.onnx', data: src.model },
        { name: 'sensevoice/tokens.txt', data: src.tokens }
      ], { deflate: mode === 'deflate', forceZip64: mode === 'zip64' });
      const tarOut = path.join(tmp, `tar-out-${mode}`);
      fs.mkdirSync(tarOut, { recursive: true });
      const tar = spawnSync('tar', ['-xf', tarZip, '-C', tarOut], { encoding: 'buffer' });
      assert(tar.status === 0, '系统 tar 解压失败：' + String(tar.stderr || ''));
      assert(fs.readFileSync(path.join(tarOut, 'README.txt')).toString('utf8') === 'UTF-8 installation guide test', '系统 tar 解压后的说明字节不一致');
      assert(fs.readFileSync(path.join(tarOut, 'sensevoice', 'model.int8.onnx')).equals(src.model), '系统 tar 解压后的模型字节不一致');
      // 中文文件名独立验证：若系统 tar 在当前代码页下支持 UTF-8 文件名则断言落盘中文名一致
      const tarUtf8 = spawnSync('tar', ['-xf', zipPath, '-C', tarOut], { encoding: 'buffer', env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
      if (tarUtf8.status === 0) {
        assert(fs.existsSync(path.join(tarOut, '安装说明.txt')), 'UTF-8 locale 下系统 tar 解压后应存在 安装说明.txt');
      }

      const res = await mp.installModelZip(zipPath, target);
      assert(res.ok === true, '导入返回非 ok');
      assertEq(res.installed, ['sensevoice/model.int8.onnx', 'sensevoice/tokens.txt'], 'installed 只包含模型文件');
      assert(!fs.existsSync(path.join(target, 'manifest.json')), '不应把 manifest.json 合并进模型根目录');
      assert(!fs.existsSync(path.join(target, '安装说明.txt')), '不应把 安装说明.txt 合并进模型根目录');
      assert(sha256Hex(fs.readFileSync(path.join(target, 'sensevoice', 'model.int8.onnx'))) === sha256Hex(src.model), '导入模型内容哈希不一致');
      assert(sha256Hex(fs.readFileSync(path.join(target, 'sensevoice', 'tokens.txt'))) === sha256Hex(src.tokens), '导入 tokens 内容哈希不一致');
      assertNoPartialDirs(target);
    }
    record('packer.install-roundtrip', true, 'store / deflate level 1 / ZIP64 EOCD + UTF-8 flag 0x0800 往返成功');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* -------------------------------------------------------------------------- */
/* 3. 导入器安全与布局兼容性                                                     */
/* -------------------------------------------------------------------------- */

async function testImporterSecurityAndLayout() {
  const tmp = makeTempDir('jz-mp-sec-');
  const outsideMarker = path.join(tmp, 'evil.txt');
  try {
    const src = fakeSenseFiles(64 * 1024, 1024);
    const baseEntries = () => [
      { name: 'manifest.json', data: src.manifestBuf },
      { name: 'sensevoice/model.int8.onnx', data: src.model },
      { name: 'sensevoice/tokens.txt', data: src.tokens }
    ];

    {
      const z = buildMiniZip([
        { name: 'manifest.json', data: src.manifestBuf, method: 8, useDataDescriptor: true },
        { name: '安装说明.txt', data: 'hello', method: 0, useDataDescriptor: true },
        { name: 'sensevoice/model.int8.onnx', data: src.model, method: 8, useDataDescriptor: true },
        { name: 'sensevoice/tokens.txt', data: src.tokens, method: 0, useDataDescriptor: true }
      ]);
      const zp = path.join(tmp, 'dd.zip');
      fs.writeFileSync(zp, z);
      const target = path.join(tmp, 't-dd');
      const r = await mp.installModelZip(zp, target);
      assert(r.ok && r.installed.length === 2, 'data descriptor 包导入失败');
      assert(sha256Hex(fs.readFileSync(path.join(target, 'sensevoice', 'model.int8.onnx'))) === sha256Hex(src.model), 'data descriptor 解压内容不一致');
    }
    record('import.data-descriptor', true, 'method 0/8 + flag 0x0008 通过中央目录大小流式读取');

    {
      const layouts = [
        ['asr-models/manifest.json', 'asr-models/sensevoice/model.int8.onnx', 'asr-models/sensevoice/tokens.txt'],
        ['bundle-v1/manifest.json', 'bundle-v1/sensevoice/model.int8.onnx', 'bundle-v1/sensevoice/tokens.txt'],
        ['outer/asr-models/manifest.json', 'outer/asr-models/sensevoice/model.int8.onnx', 'outer/asr-models/sensevoice/tokens.txt']
      ];
      let i = 0;
      for (const names of layouts) {
        const prefixDir = names[0].slice(0, names[0].indexOf('/')) + '/';
        const z = buildMiniZip([
          { name: prefixDir, data: '' },
          { name: names[0], data: src.manifestBuf },
          { name: names[1], data: src.model },
          { name: names[2], data: src.tokens }
        ]);
        const zp = path.join(tmp, `layout-${i++}.zip`);
        fs.writeFileSync(zp, z);
        const target = path.join(tmp, 't-layout-' + i);
        const r = await mp.installModelZip(zp, target);
        assert(r.ok, '前缀包导入失败：' + JSON.stringify(names));
        assert(fs.existsSync(path.join(target, 'sensevoice', 'model.int8.onnx')), '前缀剥离后路径不正确');
        assert(!fs.existsSync(path.join(target, 'asr-models')), '不应残留 asr-models 子层');
        assert(!fs.existsSync(path.join(target, 'bundle-v1')), '不应残留包装目录层');
      }
      const zp2 = path.join(tmp, 'packer-prefix.zip');
      await packMod.writeZipArchive(zp2, [
        { name: 'manifest.json', data: src.manifestBuf },
        { name: 'sensevoice/model.int8.onnx', data: src.model },
        { name: 'sensevoice/tokens.txt', data: src.tokens }
      ], { prefix: 'asr-models' });
      const t2 = path.join(tmp, 't-pack-prefix');
      await mp.installModelZip(zp2, t2);
      assert(fs.existsSync(path.join(t2, 'sensevoice', 'model.int8.onnx')), 'packer --prefix asr-models 导入路径不对');
    }
    record('import.bundle-root-prefix', true, 'asr-models/ / 自定义目录 / 多层嵌套 / 目录条目均正确剥离');

    {
      const target = path.join(tmp, 'merge-target');
      fs.mkdirSync(path.join(target, 'whisper'), { recursive: true });
      fs.mkdirSync(path.join(target, 'separate'), { recursive: true });
      const sentinel = path.join(target, 'whisper', 'large-v3-encoder.int8.onnx');
      const sentinelBytes = crypto.randomBytes(8192);
      fs.writeFileSync(sentinel, sentinelBytes);
      fs.writeFileSync(path.join(target, 'separate', 'keep.txt'), 'keep-me');

      const z1 = path.join(tmp, 'merge-sense.zip');
      fs.writeFileSync(z1, buildMiniZip(baseEntries()));
      const r1 = await mp.installModelZip(z1, target);
      assert(r1.ok && r1.installed.length === 2, '第一次 SenseVoice 导入失败');
      assert(fs.readFileSync(sentinel).equals(sentinelBytes), '导入 SenseVoice 后原有 whisper 文件被改动');
      assert(fs.readFileSync(path.join(target, 'separate', 'keep.txt'), 'utf8') === 'keep-me', '原有 separate 目录被改动');

      const vadBuf = crypto.randomBytes(3000);
      const sepBuf = crypto.randomBytes(5000);
      const man2 = {
        schemaVersion: 1,
        files: [
          { path: 'vad/silero_vad_v5.onnx', bytes: vadBuf.length, sha256: sha256Hex(vadBuf) },
          { path: 'separate/htdemucs.onnx', bytes: sepBuf.length, sha256: sha256Hex(sepBuf) }
        ]
      };
      const z2 = path.join(tmp, 'merge-extra.zip');
      fs.writeFileSync(z2, buildMiniZip([
        { name: 'manifest.json', data: JSON.stringify(man2) },
        { name: 'vad/silero_vad_v5.onnx', data: vadBuf },
        { name: 'separate/htdemucs.onnx', data: sepBuf }
      ]));
      const r2 = await mp.installModelZip(z2, target);
      assert(r2.ok, '附加包导入失败');
      assert(fs.existsSync(path.join(target, 'sensevoice', 'model.int8.onnx')), '导入附加包后 sensevoice 被删除');
      assert(fs.readFileSync(sentinel).equals(sentinelBytes), '导入附加包后 whisper 被删除');
      assert(fs.readFileSync(path.join(target, 'separate', 'keep.txt'), 'utf8') === 'keep-me', 'separate 内未覆盖的旧文件被删除');
      assertNoPartialDirs(target);
    }
    record('import.subset-merge-preserve', true, '连续导入不互删其它模型目录与已有文件');

    const evilManifest = JSON.stringify({
      schemaVersion: 1,
      files: [{ path: '../evil.txt', bytes: 5, sha256: sha256Hex(Buffer.from('pwn!!')) }]
    });
    const maliciousCases = [
      ['dotdot-forward', [{ name: '../evil.txt', data: 'pwn!!' }, ...baseEntries()]],
      ['dotdot-nested', [{ name: 'sensevoice/../../evil.txt', data: 'pwn!!' }, ...baseEntries()]],
      ['backslash-traversal', [{ name: 'a\\..\\..\\evil.txt', data: 'pwn!!' }, ...baseEntries()]],
      ['drive-abs-c', [{ name: 'C:\\evil.txt', data: 'pwn!!' }, ...baseEntries()]],
      ['drive-forward', [{ name: 'C:/evil.txt', data: 'pwn!!' }, ...baseEntries()]],
      ['unix-abs', [{ name: '/evil.txt', data: 'pwn!!' }, ...baseEntries()]],
      ['unc-path', [{ name: '\\\\server\\share\\evil.txt', data: 'pwn!!' }, ...baseEntries()]],
      ['nul-byte-name', [{ name: Buffer.concat([Buffer.from('sensevoice/evil'), Buffer.from([0]), Buffer.from('.onnx')]), data: 'pwn' }, ...baseEntries()]],
      ['manifest-dotdot-path', [{ name: 'manifest.json', data: evilManifest }, { name: '../evil.txt', data: 'pwn!!' }]],
      ['symlink-entry', [{ name: 'sensevoice/link.onnx', data: outsideMarker, externalAttrs: (0o120777 << 16) >>> 0 }, ...baseEntries()]],
      ['pipe-special-entry', [{ name: 'sensevoice/pipe', data: 'x', externalAttrs: (0o010644 << 16) >>> 0 }, ...baseEntries()]],
      ['encrypted-flag', [{ name: 'sensevoice/model.int8.onnx', data: src.model, forceFlag: 0x0001 }, ...baseEntries()]],
      ['duplicate-entry', [{ name: 'sensevoice/model.int8.onnx', data: src.model }, ...baseEntries()]],
      ['sha256-tampered', (() => {
        const bad = Buffer.from(src.model);
        bad[100] ^= 0xff;
        return [
          { name: 'manifest.json', data: src.manifestBuf },
          { name: 'sensevoice/model.int8.onnx', data: bad },
          { name: 'sensevoice/tokens.txt', data: src.tokens }
        ];
      })()],
      ['sha256-uppercase-rejected', (() => {
        const mUp = JSON.parse(src.manifestBuf.toString('utf8'));
        mUp.files[0].sha256 = mUp.files[0].sha256.toUpperCase();
        return [{ name: 'manifest.json', data: JSON.stringify(mUp) }, ...baseEntries().slice(1)];
      })()],
      ['schema-version-2', (() => {
        const m2 = JSON.parse(src.manifestBuf.toString('utf8'));
        m2.schemaVersion = 2;
        return [{ name: 'manifest.json', data: JSON.stringify(m2) }, ...baseEntries().slice(1)];
      })()],
      ['manifest-missing-file', [
        { name: 'manifest.json', data: src.manifestBuf },
        { name: 'sensevoice/model.int8.onnx', data: src.model }
      ]],
      ['manifest-outside-model-dir', (() => {
        const evilBuf = Buffer.from('{"dir":"hacked"}', 'utf8');
        const mm = {
          schemaVersion: 1,
          files: [
            ...src.files,
            { path: 'asr-model-dir.json', bytes: evilBuf.length, sha256: sha256Hex(evilBuf) }
          ]
        };
        return [
          { name: 'manifest.json', data: JSON.stringify(mm) },
          ...baseEntries().slice(1),
          { name: 'asr-model-dir.json', data: evilBuf }
        ];
      })()],
      ['manifest-wrong-bytes', (() => {
        const mb = JSON.parse(src.manifestBuf.toString('utf8'));
        mb.files[0].bytes += 1;
        return [{ name: 'manifest.json', data: JSON.stringify(mb) }, ...baseEntries().slice(1)];
      })()],
      ['central-crc-corrupt', [
        { name: 'sensevoice/model.int8.onnx', data: src.model, crcOverride: 0xdeadbeef },
        ...baseEntries().slice(1)
      ]]
    ];

    const sentinelTarget = path.join(tmp, 'protected-target');
    fs.mkdirSync(path.join(sentinelTarget, 'sensevoice'), { recursive: true });
    const goodOld = crypto.randomBytes(4096);
    fs.writeFileSync(path.join(sentinelTarget, 'sensevoice', 'model.int8.onnx'), goodOld);
    const zipsDir = path.join(tmp, 'zips');
    fs.mkdirSync(zipsDir, { recursive: true });
    const parentFilesBefore = fs.readdirSync(tmp).sort().join('|');

    for (const [name, entries] of maliciousCases) {
      const zp = path.join(zipsDir, `evil-${name}.zip`);
      fs.writeFileSync(zp, buildMiniZip(entries));
      await assertRejects(() => mp.installModelZip(zp, sentinelTarget));
      assert(fs.readFileSync(path.join(sentinelTarget, 'sensevoice', 'model.int8.onnx')).equals(goodOld), '恶意包 ' + name + ' 破坏了已有模型');
      assert(!fs.existsSync(outsideMarker), '恶意包 ' + name + ' 在目标目录外写出了 evil.txt');
      assert(!fs.existsSync(path.join(sentinelTarget, 'evil.txt')), '恶意包 ' + name + ' 在目标目录内写出了 evil.txt');
      assert(!fs.existsSync(path.join(sentinelTarget, 'asr-model-dir.json')), '恶意包 ' + name + ' 在目标目录内写出了 asr-model-dir.json');
      assert(fs.readdirSync(tmp).sort().join('|') === parentFilesBefore, '恶意包 ' + name + ' 在父目录产生了额外文件');
      assertNoPartialDirs(sentinelTarget);
    }

    {
      const outsideDir = path.join(tmp, 'outside-symlink-dest');
      fs.mkdirSync(outsideDir, { recursive: true });
      const tLink = path.join(tmp, 'target-with-symlink');
      fs.mkdirSync(tLink, { recursive: true });
      fs.symlinkSync(outsideDir, path.join(tLink, 'sensevoice'), 'junction');
      const zp = path.join(tmp, 'ok-for-link-test.zip');
      fs.writeFileSync(zp, buildMiniZip(baseEntries()));
      await assertRejects(() => mp.installModelZip(zp, tLink), /符号链接/);
      assert(fs.readdirSync(outsideDir).length === 0, '通过目标目录符号链接写出了文件！');
      assertNoPartialDirs(tLink);
    }
    record('import.malicious-rejected', true, maliciousCases.length + ' 类恶意包 + 目标符号链接全部被拒绝且无残留');

    {
      const bigBuf = crypto.randomBytes(2 * 1024 * 1024);
      const zp = path.join(tmp, 'bomb-test.zip');
      fs.writeFileSync(zp, buildMiniZip([
        { name: 'manifest.json', data: src.manifestBuf },
        { name: 'sensevoice/model.int8.onnx', data: bigBuf, method: 8 },
        { name: 'sensevoice/tokens.txt', data: src.tokens }
      ]));
      const t = path.join(tmp, 't-bomb');
      await assertRejects(() => mp.installModelZip(zp, t, { maxEntryBytes: 64 * 1024 }), /上限/);
      assert(!fs.existsSync(path.join(t, 'sensevoice', 'model.int8.onnx')));
      assertNoPartialDirs(t);

      const rawZip = buildMiniZip([{ name: 'sensevoice/model.int8.onnx', data: bigBuf, method: 8 }]);
      const eocdPos = rawZip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      const cdPos = rawZip.readUInt32LE(eocdPos + 16);
      rawZip.writeUInt32LE(100, cdPos + 24);
      const zp2 = path.join(tmp, 'lying-size.zip');
      fs.writeFileSync(zp2, rawZip);
      await assertRejects(() => mp.installModelZip(zp2, path.join(tmp, 't-bomb2'), { minModelBytes: 0, minTokensBytes: 0 }), /上限|不符/);
      assertNoPartialDirs(path.join(tmp, 't-bomb2'));
    }
    record('import.zip-bomb-guard', true, '中央目录预检 + 流式 Transform 实时字节计数双重拦截');

    {
      const zp = path.join(tmp, 'no-manifest.zip');
      fs.writeFileSync(zp, buildMiniZip([
        { name: 'sensevoice/model.int8.onnx', data: src.model },
        { name: 'sensevoice/tokens.txt', data: src.tokens },
        { name: '安装说明.txt', data: '说明' }
      ]));
      const target = path.join(tmp, 't-nomanifest');
      await assertRejects(() => mp.installModelZip(zp, target), /未找到完整/);
      const r = await mp.installModelZip(zp, target, { minModelBytes: 32 * 1024, minTokensBytes: 256 });
      assert(r.ok && r.installed.includes('sensevoice/model.int8.onnx'), '无 manifest 合法模型包未导入');
      assert(!fs.existsSync(path.join(target, '安装说明.txt')), '无 manifest 包不应把说明文件拷进模型目录');
      assertNoPartialDirs(target);
    }
    record('import.no-manifest-compat', true, '无 manifest 完整包兼容导入 + 过小残缺包拒绝');

    {
      const folder = path.join(tmp, 'manual-unpacked', 'asr-models');
      fs.mkdirSync(path.join(folder, 'sensevoice'), { recursive: true });
      fs.writeFileSync(path.join(folder, 'sensevoice', 'model.int8.onnx'), src.model);
      fs.writeFileSync(path.join(folder, 'sensevoice', 'tokens.txt'), src.tokens);
      const target = path.join(tmp, 't-folder-import');
      const r = await mp.installModelFolder(path.join(tmp, 'manual-unpacked'), target, { minModelBytes: 1024, minTokensBytes: 64 });
      assert(r.ok && fs.existsSync(path.join(target, 'sensevoice', 'model.int8.onnx')), '导入解压文件夹失败');
      assertNoPartialDirs(target);
    }
    record('import.folder-import', true, 'installModelFolder 支持外层多套 asr-models 并原子合并');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* -------------------------------------------------------------------------- */
/* 4. asr.js 路径解耦与 IPC / preload / 前端三方一致性                          */
/* -------------------------------------------------------------------------- */

function loadWithMockElectron(modulePath, electronMock) {
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return electronMock;
    return origLoad.call(this, req, parent, isMain);
  };
  try {
    const resolved = require.resolve(modulePath);
    delete require.cache[resolved];
    return require(resolved);
  } finally {
    Module._load = origLoad;
  }
}

async function testAsrPathsAndBridgeAlignment() {
  const tmp = makeTempDir('jz-asr-bridge-');
  const prevEnv = {
    model: process.env.JIZURA_MODEL_DIR,
    asr: process.env.JIZURA_ASR_DIR,
    appdata: process.env.APPDATA
  };
  try {
    const fakeResources = path.join(tmp, 'fake-resources');
    fs.mkdirSync(path.join(fakeResources, 'asr', 'sensevoice'), { recursive: true });
    fs.writeFileSync(path.join(fakeResources, 'asr', 'ffmpeg.exe'), 'MZ-fake');
    fs.writeFileSync(path.join(fakeResources, 'asr', 'sensevoice', 'model.int8.onnx'), Buffer.alloc(1024 * 1024));
    fs.writeFileSync(path.join(fakeResources, 'asr', 'sensevoice', 'tokens.txt'), Buffer.alloc(2048));

    const userData = path.join(tmp, 'userData');
    fs.mkdirSync(userData, { recursive: true });
    const handlers = new Map();
    const sentEvents = [];
    const electronMock = {
      app: { getPath: (name) => (name === 'userData' ? userData : tmp), on() {}, getVersion: () => '0.0.0' },
      ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
      dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
      shell: { openPath: async () => '' },
      BrowserWindow: { fromWebContents: () => null }
    };
    const prevResDesc = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
    Object.defineProperty(process, 'resourcesPath', { value: fakeResources, configurable: true });
    delete process.env.JIZURA_MODEL_DIR;
    delete process.env.JIZURA_ASR_DIR;
    process.env.APPDATA = path.join(tmp, 'appdata');

    try {
      const asr = loadWithMockElectron(path.join(ROOT, 'desktop', 'asr.js'), electronMock);
      asr.register();
      const st1 = await handlers.get('jz:asr-status')();
      assert(st1.modelReady === false, '默认模型查找仍把 resourcesPath/.build-tools 里的模型算作已安装');
      assert(st1.modelDir === path.join(userData, 'asr-models'), '默认模型目录应为 userData/asr-models，实际 ' + st1.modelDir);

      const modelDir = path.join(tmp, 'my-models');
      const runDir = path.join(tmp, 'my-runtime');
      fs.mkdirSync(path.join(modelDir, 'sensevoice'), { recursive: true });
      fs.writeFileSync(path.join(modelDir, 'sensevoice', 'model.int8.onnx'), Buffer.alloc(2048));
      fs.writeFileSync(path.join(modelDir, 'sensevoice', 'tokens.txt'), Buffer.alloc(512));
      fs.mkdirSync(runDir, { recursive: true });
      fs.writeFileSync(path.join(runDir, 'ffmpeg.exe'), 'MZ');
      process.env.JIZURA_MODEL_DIR = modelDir;
      process.env.JIZURA_ASR_DIR = runDir;

      const st2 = await handlers.get('jz:asr-status')();
      assert(st2.modelStatus.sensevoice === true, 'JIZURA_MODEL_DIR 中的 sensevoice 未检测到');
      assert(st2.runDir === runDir, 'runDir 未指向 JIZURA_ASR_DIR：' + st2.runDir);
      assert(st2.modelDir === modelDir, 'modelDir 未指向 JIZURA_MODEL_DIR：' + st2.modelDir);
      assert(st2.runtime.dir === runDir, 'runtime.dir 混用了模型目录：' + st2.runtime.dir);
      assert(st2.dir === runDir && st2.dir !== modelDir, 'dir/runDir 与 modelDir 混用');

      delete process.env.JIZURA_MODEL_DIR;
      const fakeSender = {
        isDestroyed: () => false,
        send: (ch, data) => sentEvents.push({ ch, data })
      };
      const src = fakeSenseFiles(4096, 256);
      const zp = path.join(tmp, 'ipc-import.zip');
      fs.writeFileSync(zp, buildMiniZip([
        { name: 'manifest.json', data: src.manifestBuf },
        { name: 'sensevoice/model.int8.onnx', data: src.model },
        { name: 'sensevoice/tokens.txt', data: src.tokens }
      ]));
      const importRes = await handlers.get('jz:asr-install-model-zip')({ sender: fakeSender }, zp);
      assert(importRes.ok === true, 'IPC 导入失败：' + (importRes && importRes.error));
      assert(importRes.modelDir === path.join(userData, 'asr-models'), 'IPC 导入目标目录不对：' + importRes.modelDir);
      assert(sentEvents.some((e) => e.ch === 'jz:asr-progress' && e.data.kind === 'model-import'), 'IPC 导入未发送进度事件');
      assert(sentEvents.some((e) => e.ch === 'jz:asr-model-changed'), 'IPC 导入成功未发送 jz:asr-model-changed');
      assertNoPartialDirs(path.join(userData, 'asr-models'));

      const folderSrc = path.join(tmp, 'ipc-folder', 'sensevoice');
      fs.mkdirSync(folderSrc, { recursive: true });
      fs.writeFileSync(path.join(folderSrc, 'model.int8.onnx'), src.model);
      fs.writeFileSync(path.join(folderSrc, 'tokens.txt'), src.tokens);
      const folderRes = await handlers.get('jz:asr-import-model-folder')({ sender: fakeSender }, path.dirname(folderSrc));
      assert(folderRes && folderRes.ok === false && typeof folderRes.error === 'string', '文件夹导入通道对残缺模型应返回结构化错误');
    } finally {
      if (prevResDesc) Object.defineProperty(process, 'resourcesPath', prevResDesc);
      else delete process.resourcesPath;
    }
    record('asr.path-separation-and-ipc', true, 'modelRoots 不读 resourcesPath/.build-tools；runDir/modelDir 分离；IPC 热导入与事件正常');
  } finally {
    if (prevEnv.model === undefined) delete process.env.JIZURA_MODEL_DIR; else process.env.JIZURA_MODEL_DIR = prevEnv.model;
    if (prevEnv.asr === undefined) delete process.env.JIZURA_ASR_DIR; else process.env.JIZURA_ASR_DIR = prevEnv.asr;
    if (prevEnv.appdata === undefined) delete process.env.APPDATA; else process.env.APPDATA = prevEnv.appdata;
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const exposed = {};
  const invoked = [];
  const preloadMock = {
    contextBridge: { exposeInMainWorld: (_key, obj) => { exposed.api = obj; } },
    ipcRenderer: {
      invoke: (ch, ...args) => { invoked.push({ ch, args }); return Promise.resolve({ ok: true }); },
      on: () => {},
      removeListener: () => {},
      send: () => {}
    },
    webUtils: { getPathForFile: () => '' }
  };
  loadWithMockElectron(path.join(ROOT, 'desktop', 'preload.js'), preloadMock);
  assert(exposed.api && typeof exposed.api === 'object', 'preload 未通过 contextBridge 暴露 API');

  const asrSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'asr.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'renderer', 'nt-asr-ui.js'), 'utf8');
  const mainHandles = new Set();
  for (const m of asrSrc.matchAll(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g)) mainHandles.add(m[1]);
  const mainSends = new Set();
  for (const m of asrSrc.matchAll(/\.send\(\s*['"]([^'"]+)['"]/g)) mainSends.add(m[1]);

  const preloadSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'preload.js'), 'utf8');
  const asrBlockMatch = preloadSrc.match(/\/\* ---- 本地语音识别字幕[\s\S]*?(?=\/\* ---- 音乐平台)/);
  assert(asrBlockMatch, '未能在 preload.js 中定位 asr 块');
  const asrBlock = asrBlockMatch[0];

  const invokeChannels = new Set();
  for (const m of asrBlock.matchAll(/ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g)) invokeChannels.add(m[1]);
  const onChannels = new Set();
  for (const m of asrBlock.matchAll(/ipcRenderer\.on\(\s*['"]([^'"]+)['"]/g)) onChannels.add(m[1]);

  for (const ch of invokeChannels) assert(mainHandles.has(ch), `preload 调用的 IPC 通道 ${ch} 未在 desktop/asr.js 注册`);
  for (const ch of onChannels) assert(mainSends.has(ch) || ch === 'jz:asr-progress', `preload 监听的通道 ${ch} 未在 desktop/asr.js 发送`);

  const uiMethods = new Set();
  for (const m of uiSrc.matchAll(/jzNative\.([a-zA-Z_$][\w$]*)/g)) uiMethods.add(m[1]);
  const missing = [];
  for (const fnName of uiMethods) {
    if (typeof exposed.api[fnName] !== 'function') missing.push(fnName);
  }
  assert(missing.length === 0, '前端调用的 window.jzNative 方法在 preload 中不存在：' + missing.join(', '));

  invoked.length = 0;
  await exposed.api.asrModelStatus();
  assertEq(invoked[0], { ch: 'jz:asr-model-status', args: [] }, 'asrModelStatus 通道');
  invoked.length = 0;
  await exposed.api.asrImportModelFolder('X:\\models');
  assertEq(invoked[0], { ch: 'jz:asr-import-model-folder', args: ['X:\\models'] }, 'asrImportModelFolder 通道');
  invoked.length = 0;
  await exposed.api.asrInstallModelZip('X:\\m.zip');
  assertEq(invoked[0], { ch: 'jz:asr-install-model-zip', args: ['X:\\m.zip'] }, 'asrInstallModelZip 通道');
  assert(uiMethods.has('asrImportModelFolder') && uiMethods.has('asrInstallModelZip'), '前端未调用导入模型方法');

  for (const k of ['status', 'loginStart', 'search', 'lyrics', 'audio', 'fetchAudio']) {
    assert(typeof exposed.api.music[k] === 'function', 'music 块方法被意外改动：' + k);
  }
  record('bridge.preload-ipc-ui-alignment', true, `UI 调用 ${uiMethods.size} 个 jzNative 方法全部存在；asr 通道 ${invokeChannels.size} 个全部注册`);
}

/* -------------------------------------------------------------------------- */
/* 5. 打包器 CLI 正式分包（239MB SenseVoice）并真实导入                           */
/* -------------------------------------------------------------------------- */

async function testRealSenseVoicePackAndImport() {
  const srcRoot = path.join(ROOT, '.build-tools', 'asr');
  const modelSrc = path.join(srcRoot, 'sensevoice', 'model.int8.onnx');
  if (!fs.existsSync(modelSrc) || !fs.existsSync(path.join(srcRoot, 'sensevoice', 'tokens.txt'))) {
    skip('real.packed-sensevoice', '本地 .build-tools/asr/sensevoice 不存在');
    return;
  }
  const tmp = makeTempDir('jz-model-pack-verify-');
  try {
    const r = spawnSync(process.execPath, [
      path.join(ROOT, 'scripts', 'pack-models.mjs'),
      '--src', srcRoot,
      '--out', tmp,
      '--only', 'mobile-sensevoice'
    ], { encoding: 'utf8', timeout: 300000, windowsHide: true });
    assert(r.status === 0, 'pack-models.mjs --only mobile-sensevoice 失败：' + (r.stderr || r.stdout));

    const zipPath = path.join(tmp, 'JIZURA-Model-Mobile-SenseVoice.zip');
    assert(fs.existsSync(zipPath), '未生成 SenseVoice zip');
    const shaLines = fs.readFileSync(path.join(tmp, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/);
    assertEq(shaLines.length, 1, '--only 应只产出 1 个包的 SHA256SUMS');
    const zipMeta = (await mp.sha256File(zipPath)).sha256;
    assert(shaLines[0].startsWith(zipMeta + '  '), 'SHA256SUMS.txt 与实际 zip 哈希不一致');

    const entries = await mp.readZipEntries(zipPath);
    const txt = entries.find((e) => e.fileName === '安装说明.txt');
    assert(txt && (txt.generalPurposeFlag & 0x0800), '正式打包的中文文件名未带 UTF-8 标志');

    const target = path.join(tmp, 'install-target');
    fs.mkdirSync(path.join(target, 'whisper'), { recursive: true });
    fs.writeFileSync(path.join(target, 'whisper', 'sentinel.txt'), 'keep');

    const t0 = Date.now();
    const res = await mp.installModelZip(zipPath, target);
    const ms = Date.now() - t0;
    assert(res.ok === true, '新生成 SenseVoice 包导入失败');
    const installedModel = path.join(target, 'sensevoice', 'model.int8.onnx');
    const h1 = (await mp.sha256File(installedModel)).sha256;
    const h0 = (await mp.sha256File(modelSrc)).sha256;
    assert(h1 === h0, '导入后的 model.int8.onnx 与源模型 SHA256 不一致');
    assert(fs.existsSync(path.join(target, 'whisper', 'sentinel.txt')), '导入后原有 whisper 目录丢失');
    assertNoPartialDirs(target);
    record('real.packed-sensevoice', true, `新打包 239MB SenseVoice zip 导入成功并通过源模型 SHA256 比对 (${ms}ms)`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  assert(!fs.existsSync(tmp), '真实打包测试临时目录未删除干净：' + tmp);
}

/* -------------------------------------------------------------------------- */
/* 6. 既有正式包集成测试（JIZURA_TEST_MODEL_ZIP 或自动探测仓库外正式包，只读）      */
/* -------------------------------------------------------------------------- */

async function testExistingReleaseZip() {
  const envZip = process.env.JIZURA_TEST_MODEL_ZIP;
  let zipPath = '';
  if (envZip) {
    zipPath = path.resolve(envZip);
    assert(fs.existsSync(zipPath), 'JIZURA_TEST_MODEL_ZIP 指定的文件不存在');
  } else {
    const candidates = [
      path.resolve(ROOT, '..', '模型发布包', 'JIZURA-Model-Mobile-SenseVoice.zip'),
      path.resolve(ROOT, '..', '..', '模型发布包', 'JIZURA-Model-Mobile-SenseVoice.zip')
    ];
    zipPath = candidates.find((p) => fs.existsSync(p)) || '';
  }
  if (!zipPath) {
    skip('real.release-zip-import', '未找到 ../模型发布包/JIZURA-Model-Mobile-SenseVoice.zip（可用 JIZURA_TEST_MODEL_ZIP 指定）');
    return;
  }

  const tmp = makeTempDir('jz-release-import-test-');
  try {
    const entries = await mp.readZipEntries(zipPath);
    const manifestEntry = entries.find((e) => e.fileName === 'manifest.json');
    assert(manifestEntry, '正式包缺少 manifest.json');

    const target = path.join(tmp, 'target');
    fs.mkdirSync(path.join(target, 'separate'), { recursive: true });
    fs.writeFileSync(path.join(target, 'separate', 'keep.txt'), 'existing-extra-model');

    const t0 = Date.now();
    const res = await mp.installModelZip(zipPath, target);
    const ms = Date.now() - t0;
    assert(res.ok === true, '正式模型包导入失败');
    assert(res.manifest && res.manifest.schemaVersion === 1, '正式包 manifest schemaVersion 异常');

    for (const f of res.manifest.files) {
      const dest = path.join(target, ...f.path.split('/'));
      assert(fs.existsSync(dest), '缺少导入文件：' + f.path);
      const h = await mp.sha256File(dest);
      assert(h.bytes === f.bytes && h.sha256 === f.sha256, '落盘文件与 manifest SHA256 不一致：' + f.path);
    }
    assert(fs.readFileSync(path.join(target, 'separate', 'keep.txt'), 'utf8') === 'existing-extra-model', '导入正式包覆盖了无关目录');
    assert(!fs.existsSync(path.join(target, 'manifest.json')), 'manifest.json 不应混入模型目录');
    assertNoPartialDirs(target);
    const mib = (res.manifest.files.reduce((a, f) => a + f.bytes, 0) / 1048576).toFixed(1);
    record('real.release-zip-import', true, `正式包导入 + 全部 manifest SHA256 通过 (${mib} MiB, ${ms}ms)`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  assert(!fs.existsSync(tmp), '正式包导入临时目录未删除干净：' + tmp);
}

(async () => {
  const t0 = Date.now();
  packMod = await import(pathToFileURL(path.join(ROOT, 'scripts', 'pack-models.mjs')).href);
  const suites = [
    ['unit-crc32-and-paths', () => testCrc32AndPaths()],
    ['packer-roundtrip', () => testPackerRoundTrip()],
    ['importer-security-and-layout', () => testImporterSecurityAndLayout()],
    ['asr-paths-and-bridge', () => testAsrPathsAndBridgeAlignment()],
    ['real-sensevoice-pack', () => testRealSenseVoicePackAndImport()],
    ['real-release-zip', () => testExistingReleaseZip()]
  ];
  for (const [name, fn] of suites) {
    try {
      await fn();
    } catch (e) {
      record(name + '.exception', false, (e && e.stack) || String(e));
    }
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY total=${results.length} pass=${results.length - failed.length} fail=${failed.length} skip=${skipped} ms=${Date.now() - t0}`);
  process.exitCode = failed.length ? 1 : 0;
})();
