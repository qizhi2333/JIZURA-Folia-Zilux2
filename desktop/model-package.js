/* ============================================================================
 * desktop/model-package.js — 独立模型包安全校验与流式导入（纯 Node 内置模块，零第三方依赖）
 * ----------------------------------------------------------------------------
 * - 内置流式 ZIP 读取器：读取尾部 EOCD（必要时 ZIP64 EOCD + locator）与 Central Directory，
 *   大小/CRC32/偏移一律以中央目录为准（支持 data descriptor，flag & 8）；
 * - 每个文件 entry 用 fs.createReadStream({start,end}) 精确切片，method=8 经 zlib.createInflateRaw()，
 *   method=0 直接透传；流式 Transform 内计数防 zip bomb，并核对 CRC32 与字节数，不一次性读入内存；
 * - validateEntryPath 拒绝绝对路径、盘符、UNC、.. / 空段、NUL/控制字符、ADS 与 Windows 保留名；
 * - 拒绝符号链接 / 设备文件与加密条目；限制条目数、单文件大小与总解压字节；
 * - 先解压到 targetRoot 内 `.partial-<random>` 临时目录，校验 manifest（schemaVersion=1、bytes、
 *   64 位小写 hex sha256 + crypto.timingSafeEqual）或无 manifest 时的模型完整性后，
 *   仅把本次包内已校验的模型文件原子合并进 targetRoot（不删除其它模型目录）；
 * - 任何失败都在 finally 中清理临时目录，不影响 targetRoot 已有模型。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const DEFAULT_MIN_MODEL_BYTES = 50 * 1024 * 1024;       // 50 MiB
const DEFAULT_MIN_TOKENS_BYTES = 100 * 1024;            // 100 KiB
const DEFAULT_MAX_FILES = 32;                           // 模型文件数量上限
const DEFAULT_MAX_ENTRIES = 128;                        // 含目录/manifest/说明的总条目上限
const DEFAULT_MAX_TOTAL_BYTES = 8 * 1024 * 1024 * 1024; // 8 GiB 防 zip 炸弹
const DEFAULT_MAX_ENTRY_BYTES = 4 * 1024 * 1024 * 1024; // 单文件 4 GiB
const MAX_CENTRAL_DIR_BYTES = 64 * 1024 * 1024;         // 中央目录本身上限 64 MiB
const MANIFEST_SCHEMA_VERSION = 1;

const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const CDIR_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const UTF8_FLAG = 0x0800;

const MODEL_SUBDIRS = ['sensevoice', 'whisper', 'separate', 'vad'];
const KNOWN_ROOT_NAMES = new Set(['sensevoice', 'whisper', 'separate', 'vad', 'manifest.json']);
const INSTALL_LOCKS = new Map();

/* -------------------------------------------------------------------------- */
/* CRC32（优先原生 zlib.crc32，附纯 JS 查表兜底，支持增量调用）                    */
/* -------------------------------------------------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Fallback(buf, prevCrc = 0) {
  let c = (prevCrc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const nativeCrc32 = typeof zlib.crc32 === 'function' ? zlib.crc32.bind(zlib) : null;

function crc32Update(crc, buf) {
  return nativeCrc32 ? (nativeCrc32(buf, crc >>> 0) >>> 0) : crc32Fallback(buf, crc);
}

/* -------------------------------------------------------------------------- */
/* 路径安全                                                                   */
/* -------------------------------------------------------------------------- */

function safeLabel(s) {
  return String(s).replace(/[\r\n\0]/g, ' ').slice(0, 120);
}

/**
 * 校验并规范化 zip 条目相对路径（POSIX 风格）。
 * 拒绝：非字符串/空串、NUL/控制字符、以 / 或 \ 开头（绝对路径 / UNC）、盘符 C:、
 *       ADS 冒号、任何 .. / . 段、空段（如 a//b）、Windows 尾部点/空格与系统保留名。
 * @param {string} relPath
 * @returns {string} 规范化后的 posix 相对路径（目录尾部的 / 会被去掉）
 */
function validateEntryPath(relPath) {
  if (typeof relPath !== 'string' || !relPath) {
    throw new Error('模型包内存在空文件名');
  }
  if (/[\0-\x1f\x7f]/.test(relPath)) {
    throw new Error('模型包路径包含非法控制字符或 NUL');
  }
  if (relPath.startsWith('/') || relPath.startsWith('\\')) {
    throw new Error('模型包包含绝对路径或 UNC 路径条目：' + safeLabel(relPath));
  }
  if (/^[a-zA-Z]:/.test(relPath)) {
    throw new Error('模型包包含盘符绝对路径条目：' + safeLabel(relPath));
  }
  const posix = relPath.replace(/\\/g, '/');
  const trimmed = posix.endsWith('/') ? posix.slice(0, -1) : posix;
  if (!trimmed) throw new Error('模型包包含无效的根目录条目');
  const parts = trimmed.split('/');
  for (const seg of parts) {
    if (!seg) throw new Error('模型包路径包含空目录段：' + safeLabel(relPath));
    if (seg === '.' || seg === '..') {
      throw new Error('模型包路径包含非法相对路径段（..）：' + safeLabel(relPath));
    }
    if (seg.includes(':')) {
      throw new Error('模型包路径包含非法字符（:）：' + safeLabel(relPath));
    }
    if (/[ .]$/.test(seg)) {
      throw new Error('模型包路径段以点或空格结尾（Windows 不安全路径）：' + safeLabel(relPath));
    }
    const base = seg.split('.')[0].toUpperCase();
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(base)) {
      throw new Error('模型包路径包含系统保留名称：' + safeLabel(seg));
    }
  }
  return parts.join('/');
}

function isInsideDir(rootDir, candidate) {
  const root = path.resolve(rootDir);
  const target = path.resolve(candidate);
  return target === root || target.startsWith(root + path.sep);
}

function sha256BufferEqual(aHex, bHex) {
  if (typeof aHex !== 'string' || typeof bHex !== 'string') return false;
  if (!/^[0-9a-f]{64}$/.test(aHex) || !/^[0-9a-f]{64}$/.test(bHex)) return false;
  const ba = Buffer.from(aHex, 'hex');
  const bb = Buffer.from(bHex, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 })) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest('hex') };
}

/* -------------------------------------------------------------------------- */
/* 纯 Node ZIP 中央目录 / EOCD / ZIP64 解析与流式读取                            */
/* -------------------------------------------------------------------------- */

function toSafeNum(big, label) {
  const n = Number(big);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('ZIP64 字段超出安全整数范围：' + label);
  return n;
}

async function readAt(fd, length, position) {
  const buf = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await fd.read(buf, offset, length - offset, position + offset);
    if (!bytesRead) throw new Error('ZIP 文件意外结束（读取偏移 ' + (position + offset) + '）');
    offset += bytesRead;
  }
  return buf;
}

function parseZip64Extra(extra, need) {
  let o = 0;
  while (o + 4 <= extra.length) {
    const id = extra.readUInt16LE(o);
    const size = extra.readUInt16LE(o + 2);
    o += 4;
    if (o + size > extra.length) break;
    if (id === 0x0001) {
      const buf = extra.subarray(o, o + size);
      let p = 0;
      const next = (label) => {
        if (p + 8 > buf.length) throw new Error('ZIP64 extra 字段长度不足：' + label);
        const v = toSafeNum(buf.readBigUInt64LE(p), label);
        p += 8;
        return v;
      };
      const out = {};
      if (need.uncompressedSize) out.uncompressedSize = next('uncompressedSize');
      if (need.compressedSize) out.compressedSize = next('compressedSize');
      if (need.localHeaderOffset) out.localHeaderOffset = next('localHeaderOffset');
      if (need.diskStart) out.diskStart = next('diskStart');
      return out;
    }
    o += size;
  }
  throw new Error('ZIP 条目声明了 ZIP64 字段，但缺少有效的 ZIP64 extra 字段（0x0001）');
}

async function readCentralDirectoryHandle(fd, fileSize) {
  if (fileSize < 22) throw new Error('文件太小，不是有效的 ZIP 模型包');
  const tailLen = Math.min(fileSize, 22 + 0xffff + 20);
  const tail = await readAt(fd, tailLen, fileSize - tailLen);
  let eocdPosInTail = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tail.length) { eocdPosInTail = i; break; }
    }
  }
  if (eocdPosInTail < 0) throw new Error('未找到 ZIP End of Central Directory（文件损坏或不是 ZIP）');

  const eocdOffset = fileSize - tailLen + eocdPosInTail;
  let diskNum = tail.readUInt16LE(eocdPosInTail + 4);
  let cdDisk = tail.readUInt16LE(eocdPosInTail + 6);
  let entriesOnDisk = tail.readUInt16LE(eocdPosInTail + 8);
  let entryCount = tail.readUInt16LE(eocdPosInTail + 10);
  let cdSize = tail.readUInt32LE(eocdPosInTail + 12);
  let cdOffset = tail.readUInt32LE(eocdPosInTail + 16);
  let zip64 = false;

  const needZip64 = entryCount === 0xffff || entriesOnDisk === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff;
  if (needZip64) {
    if (eocdOffset < 20) throw new Error('ZIP64 locator 超出文件范围');
    const loc = await readAt(fd, 20, eocdOffset - 20);
    if (loc.readUInt32LE(0) !== ZIP64_LOCATOR_SIG) {
      throw new Error('ZIP64 EOCD locator 缺失（ZIP64 标记不完整）');
    }
    const z64Offset = toSafeNum(loc.readBigUInt64LE(8), 'zip64EocdOffset');
    if (z64Offset + 56 > fileSize) throw new Error('ZIP64 EOCD 超出文件范围');
    const z64 = await readAt(fd, 56, z64Offset);
    if (z64.readUInt32LE(0) !== ZIP64_EOCD_SIG) throw new Error('ZIP64 EOCD 签名无效');
    diskNum = z64.readUInt32LE(16);
    cdDisk = z64.readUInt32LE(20);
    entriesOnDisk = toSafeNum(z64.readBigUInt64LE(24), 'entriesOnDisk');
    entryCount = toSafeNum(z64.readBigUInt64LE(32), 'entryCount');
    cdSize = toSafeNum(z64.readBigUInt64LE(40), 'cdSize');
    cdOffset = toSafeNum(z64.readBigUInt64LE(48), 'cdOffset');
    zip64 = true;
  }

  if (diskNum !== 0 || cdDisk !== 0 || entriesOnDisk !== entryCount) {
    throw new Error('不支持跨分卷（multi-disk）ZIP 模型包');
  }
  if (!Number.isSafeInteger(entryCount) || entryCount < 0) throw new Error('ZIP 条目数无效');
  if (cdSize > MAX_CENTRAL_DIR_BYTES) throw new Error('ZIP 中央目录异常过大');
  if (cdOffset < 0 || cdOffset + cdSize > fileSize || cdOffset > eocdOffset) {
    throw new Error('ZIP 中央目录偏移越界');
  }

  const cd = await readAt(fd, cdSize, cdOffset);
  const entries = [];
  let o = 0;
  for (let i = 0; i < entryCount; i++) {
    if (o + 46 > cd.length || cd.readUInt32LE(o) !== CDIR_SIG) {
      throw new Error('ZIP 中央目录条目签名无效（第 ' + (i + 1) + ' 项）');
    }
    const generalPurposeFlag = cd.readUInt16LE(o + 8);
    const method = cd.readUInt16LE(o + 10);
    const crc32 = cd.readUInt32LE(o + 16) >>> 0;
    let compressedSize = cd.readUInt32LE(o + 20);
    let uncompressedSize = cd.readUInt32LE(o + 24);
    const fnLen = cd.readUInt16LE(o + 28);
    const exLen = cd.readUInt16LE(o + 30);
    const cmLen = cd.readUInt16LE(o + 32);
    let diskStart = cd.readUInt16LE(o + 34);
    const externalAttrs = cd.readUInt32LE(o + 38) >>> 0;
    let localHeaderOffset = cd.readUInt32LE(o + 42);
    const end = o + 46 + fnLen + exLen + cmLen;
    if (end > cd.length) throw new Error('ZIP 中央目录条目长度越界');
    const nameBuf = cd.subarray(o + 46, o + 46 + fnLen);
    const extra = cd.subarray(o + 46 + fnLen, o + 46 + fnLen + exLen);

    if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff || diskStart === 0xffff) {
      const z = parseZip64Extra(extra, {
        uncompressedSize: uncompressedSize === 0xffffffff,
        compressedSize: compressedSize === 0xffffffff,
        localHeaderOffset: localHeaderOffset === 0xffffffff,
        diskStart: diskStart === 0xffff
      });
      if (z.uncompressedSize !== undefined) uncompressedSize = z.uncompressedSize;
      if (z.compressedSize !== undefined) compressedSize = z.compressedSize;
      if (z.localHeaderOffset !== undefined) localHeaderOffset = z.localHeaderOffset;
      if (z.diskStart !== undefined) diskStart = z.diskStart;
    }
    if (diskStart !== 0) throw new Error('不支持跨分卷 ZIP 条目');

    entries.push({
      fileName: nameBuf.toString('utf8'),
      method,
      compressedSize,
      uncompressedSize,
      crc32,
      localHeaderOffset,
      externalAttrs,
      generalPurposeFlag
    });
    o = end;
  }
  return { entries, cdOffset, cdSize, entryCount, zip64 };
}

async function readZipCentralDirectory(zipPath) {
  const handle = await fs.promises.open(zipPath, 'r').catch((e) => {
    throw new Error('无法打开模型包（不是有效的 ZIP 文件）：' + ((e && e.message) || String(e)));
  });
  try {
    const st = await handle.stat();
    return await readCentralDirectoryHandle(handle, st.size);
  } finally {
    await handle.close();
  }
}

async function readZipEntries(zipPath) {
  const cd = await readZipCentralDirectory(zipPath);
  return cd.entries;
}

async function locateEntryData(fd, fileSize, cdOffset, entry) {
  if (entry.localHeaderOffset + 30 > cdOffset || entry.localHeaderOffset + 30 > fileSize) {
    throw new Error('ZIP 条目本地头偏移越界：' + safeLabel(entry.fileName));
  }
  const lh = await readAt(fd, 30, entry.localHeaderOffset);
  if (lh.readUInt32LE(0) !== LOCAL_SIG) {
    throw new Error('ZIP 条目本地文件头签名无效：' + safeLabel(entry.fileName));
  }
  const localFlag = lh.readUInt16LE(6);
  const localMethod = lh.readUInt16LE(8);
  if (localMethod !== entry.method || (localFlag & 0x0801) !== (entry.generalPurposeFlag & 0x0801)) {
    throw new Error('ZIP 条目本地头与中央目录不一致：' + safeLabel(entry.fileName));
  }
  const fnLen = lh.readUInt16LE(26);
  const exLen = lh.readUInt16LE(28);
  const dataStart = entry.localHeaderOffset + 30 + fnLen + exLen;
  const dataEndExclusive = dataStart + entry.compressedSize;
  if (!Number.isSafeInteger(dataEndExclusive) || dataEndExclusive > cdOffset || dataEndExclusive > fileSize) {
    throw new Error('ZIP 条目数据区越界：' + safeLabel(entry.fileName));
  }
  return { dataStart, dataEndExclusive };
}

/* -------------------------------------------------------------------------- */
/* manifest 与无 manifest 兼容推断                                              */
/* -------------------------------------------------------------------------- */

function validateManifestShape(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('manifest.json 格式不正确（应为 JSON 对象）');
  }
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    throw new Error('manifest.json 的 schemaVersion 不受支持（期望 1，实际 ' + String(manifest.schemaVersion) + '）');
  }
  if (!Array.isArray(manifest.files) || !manifest.files.length) {
    throw new Error('manifest.json 缺少非空的 files 列表');
  }
  const seen = new Set();
  const files = manifest.files.map((f) => {
    if (!f || typeof f !== 'object') throw new Error('manifest.json 的 files 项格式不正确');
    const norm = validateEntryPath(f.path);
    if (norm === 'manifest.json') throw new Error('manifest.json 不能声明自身');
    if (!MODEL_SUBDIRS.includes(norm.split('/')[0])) {
      throw new Error('manifest.json 声明了模型目录之外的文件路径（仅允许 sensevoice/whisper/separate/vad 下）：' + norm);
    }
    if (seen.has(norm)) throw new Error('manifest.json 中存在重复文件路径：' + norm);
    seen.add(norm);
    if (!Number.isSafeInteger(f.bytes) || f.bytes < 0) {
      throw new Error('manifest.json 中 ' + norm + ' 的 bytes 无效');
    }
    if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) {
      throw new Error('manifest.json 中 ' + norm + ' 的 sha256 格式无效（应为 64 位小写十六进制）');
    }
    return { path: norm, bytes: f.bytes, sha256: f.sha256 };
  });
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    bundleId: typeof manifest.bundleId === 'string' ? manifest.bundleId : '',
    version: typeof manifest.version === 'string' ? manifest.version : '',
    files
  };
}

function minThresholds(opts = {}) {
  return {
    minModelBytes: Number.isFinite(opts.minModelBytes) ? opts.minModelBytes : DEFAULT_MIN_MODEL_BYTES,
    minTokensBytes: Number.isFinite(opts.minTokensBytes) ? opts.minTokensBytes : DEFAULT_MIN_TOKENS_BYTES
  };
}

function collectModelFiles(dirPath) {
  const out = [];
  for (const sub of MODEL_SUBDIRS) {
    const base = path.join(dirPath, sub);
    let baseSt;
    try { baseSt = fs.lstatSync(base); } catch (_e) { continue; }
    if (!baseSt.isDirectory() || baseSt.isSymbolicLink()) continue;
    const walk = (d) => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, ent.name);
        if (ent.isSymbolicLink()) throw new Error('模型目录内不允许包含符号链接：' + ent.name);
        if (ent.isDirectory()) walk(full);
        else if (ent.isFile()) {
          const rel = path.relative(dirPath, full).split(path.sep).join('/');
          out.push({ path: validateEntryPath(rel), bytes: fs.statSync(full).size });
        }
      }
    };
    walk(base);
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function checkModelCompleteness(files, opts = {}) {
  const { minModelBytes, minTokensBytes } = minThresholds(opts);
  const byPath = new Map(files.map((f) => [f.path, f]));
  const senseModel = byPath.get('sensevoice/model.int8.onnx');
  const senseTokens = byPath.get('sensevoice/tokens.txt');
  const whisperEnc = byPath.get('whisper/large-v3-encoder.int8.onnx');
  const whisperDec = byPath.get('whisper/large-v3-decoder.int8.onnx');
  const whisperTok = byPath.get('whisper/large-v3-tokens.txt');
  const hasSense = !!(senseModel && senseTokens
    && senseModel.bytes >= minModelBytes && senseTokens.bytes >= minTokensBytes);
  const hasWhisper = !!(whisperEnc && whisperDec && whisperTok
    && whisperEnc.bytes >= minModelBytes);
  return { hasSense, hasWhisper };
}

async function readZipManifestOrInfer(dirPath, opts = {}) {
  const manifestPath = path.join(dirPath, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const st = fs.statSync(manifestPath);
    if (!st.isFile() || st.size > 4 * 1024 * 1024) throw new Error('manifest.json 不是普通文件或体积异常');
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (e) {
      throw new Error('manifest.json 不是合法的 JSON：' + ((e && e.message) || String(e)));
    }
    const manifest = validateManifestShape(parsed);
    return { manifest, files: manifest.files, inferred: false };
  }
  const files = collectModelFiles(dirPath);
  const { hasSense, hasWhisper } = checkModelCompleteness(files, opts);
  if (!hasSense && !hasWhisper) {
    throw new Error(
      '模型包内未找到完整的 SenseVoice（sensevoice/model.int8.onnx + tokens.txt）或 Whisper（whisper/large-v3-encoder.int8.onnx 等）模型文件。'
    );
  }
  return { manifest: null, files, inferred: true };
}

async function verifyExtractedFiles(dirPath, files, checkHash, onProgress) {
  const totalBytes = files.reduce((a, f) => a + (Number(f.bytes) || 0), 0) || 1;
  let doneBytes = 0;
  for (const f of files) {
    const rel = validateEntryPath(f.path);
    const full = path.resolve(dirPath, ...rel.split('/'));
    if (!isInsideDir(dirPath, full) || full === path.resolve(dirPath)) {
      throw new Error('模型文件路径越界：' + rel);
    }
    let st;
    try { st = fs.statSync(full); } catch (_e) { throw new Error('模型包缺少声明的文件：' + rel); }
    if (!st.isFile()) throw new Error('模型包声明的路径不是普通文件：' + rel);
    if (Number.isFinite(f.bytes) && st.size !== f.bytes) {
      throw new Error('模型文件大小与 manifest 不符：' + rel + '（期望 ' + f.bytes + ' 字节，实际 ' + st.size + ' 字节）');
    }
    if (checkHash && f.sha256) {
      const calc = await sha256File(full);
      if (!sha256BufferEqual(calc.sha256, f.sha256)) {
        throw new Error('模型文件 SHA256 校验失败（文件已损坏或被篡改）：' + rel);
      }
    }
    doneBytes += st.size;
    if (typeof onProgress === 'function') {
      onProgress({ percent: Math.min(89, 60 + (doneBytes / totalBytes) * 28), stage: '校验模型文件' });
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 包根剥离与流式解压                                                           */
/* -------------------------------------------------------------------------- */

function stripBundleRoot(rel) {
  if (rel === 'asr-models') return '';
  if (rel.startsWith('asr-models/')) return rel.slice('asr-models/'.length);
  return rel;
}

function detectWrapperPrefix(normPaths) {
  const withSlash = normPaths.filter((p) => p && p.includes('/'));
  if (!withSlash.length) return '';
  const first = withSlash[0].split('/')[0];
  if (KNOWN_ROOT_NAMES.has(first)) return '';
  for (const p of normPaths) {
    if (!p || p === first) continue;
    if (!p.startsWith(first + '/')) return '';
  }
  const inner = withSlash.map((p) => stripBundleRoot(p.slice(first.length + 1))).filter(Boolean);
  const hasManifest = inner.includes('manifest.json');
  const hasModelDir = inner.some((p) => MODEL_SUBDIRS.includes(p.split('/')[0]));
  return (hasManifest || hasModelDir) ? (first + '/') : '';
}

function stripAllWrapperPrefixes(normRaw) {
  const stripped = normRaw.map(stripBundleRoot);
  const nonEmpty = stripped.filter(Boolean);
  // 剥掉 asr-models 后根级若已有 manifest.json 或模型子目录，说明已经是模型根，不再猜测外层包装目录
  const rootAlreadyValid = nonEmpty.some((p) => p === 'manifest.json' || KNOWN_ROOT_NAMES.has(p.split('/')[0]));
  if (rootAlreadyValid) return stripped;

  const wrapper = detectWrapperPrefix(nonEmpty);
  if (!wrapper) return stripped;
  const wRoot = wrapper.slice(0, -1);
  return stripped.map((p) => {
    if (!p || p === wRoot) return '';
    if (p.startsWith(wrapper)) return stripBundleRoot(p.slice(wrapper.length));
    return p;
  });
}

function planZipExtraction(entries, stagingDir, limits) {
  if (entries.length > limits.maxEntries) {
    throw new Error('模型包内条目过多（上限 ' + limits.maxEntries + '，实际 ' + entries.length + '）');
  }
  const normRaw = [];
  for (const e of entries) {
    if (e.generalPurposeFlag & 0x0001 || e.generalPurposeFlag & 0x0040) {
      throw new Error('模型包包含加密条目，请使用未加密的模型包：' + safeLabel(e.fileName));
    }
    if (e.method !== 0 && e.method !== 8) {
      throw new Error('模型包使用了不支持的压缩算法（method=' + e.method + '）：' + safeLabel(e.fileName));
    }
    const mode = (e.externalAttrs >>> 16) & 0xffff;
    const typeBits = mode & 0o170000;
    if (typeBits === 0o120000) throw new Error('模型包不允许包含符号链接：' + safeLabel(e.fileName));
    if (typeBits && typeBits !== 0o100000 && typeBits !== 0o040000) {
      throw new Error('模型包包含非普通文件条目（设备/管道等）：' + safeLabel(e.fileName));
    }
    normRaw.push(validateEntryPath(e.fileName));
  }

  // 目录条目末尾带 / 的条目路径，在 stripBundleRoot 之后若变空表示包装根目录本身
  const rels = stripAllWrapperPrefixes(normRaw);

  const fileMap = new Map();
  const dirSet = new Set();
  let fileCount = 0;
  let declaredTotal = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const rel = rels[i];
    const mode = (e.externalAttrs >>> 16) & 0xffff;
    const isDir = /[\\/]$/.test(e.fileName) || (mode & 0o170000) === 0o040000;
    if (!rel) continue;
    const dest = path.resolve(stagingDir, ...rel.split('/'));
    if (!isInsideDir(stagingDir, dest) || dest === path.resolve(stagingDir)) {
      throw new Error('模型包路径越界：' + safeLabel(rel));
    }
    if (isDir) {
      dirSet.add(rel);
      continue;
    }
    if (fileMap.has(rel)) throw new Error('模型包内存在重复文件条目：' + rel);
    const declared = Number(e.uncompressedSize);
    if (!Number.isSafeInteger(declared) || declared < 0) {
      throw new Error('模型包条目大小字段无效：' + rel);
    }
    if (declared > limits.maxEntryBytes) {
      throw new Error('单个模型文件大小超过安全上限：' + rel);
    }
    declaredTotal += declared;
    if (!Number.isSafeInteger(declaredTotal) || declaredTotal > limits.maxTotalBytes) {
      throw new Error('模型包总解压大小超过安全上限（防止压缩炸弹）');
    }
    fileCount++;
    if (fileCount > limits.maxFiles + 4) {
      throw new Error('模型包内文件数量超过上限（上限 ' + (limits.maxFiles + 4) + ' 个）');
    }
    fileMap.set(rel, { entry: e, rel, dest });
  }

  const allPaths = Array.from(new Set([...fileMap.keys(), ...dirSet])).sort();
  for (let i = 1; i < allPaths.length; i++) {
    const prev = allPaths[i - 1];
    const cur = allPaths[i];
    if (cur.startsWith(prev + '/') && fileMap.has(prev)) {
      throw new Error('模型包路径冲突（文件与目录同名）：' + prev);
    }
  }
  return { files: Array.from(fileMap.values()), fileCount, declaredTotal };
}

function checkFreeSpace(targetRoot, neededBytes) {
  try {
    if (typeof fs.statfsSync !== 'function') return;
    const st = fs.statfsSync(targetRoot);
    const free = Number(st.bavail) * Number(st.bsize);
    if (Number.isFinite(free) && free > 0 && free < neededBytes + 256 * 1024 * 1024) {
      throw new Error('磁盘可用空间不足，无法导入模型包（请至少预留模型大小再加 256MB 空间）');
    }
  } catch (e) {
    if (e && /磁盘可用空间不足/.test(e.message || '')) throw e;
  }
}

async function extractOneLocatedEntry(zipPath, item, limits, state, reportProgress) {
  const { entry, rel, dest, dataStart, dataEndExclusive } = item;
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  if (entry.compressedSize === 0) {
    if (entry.uncompressedSize !== 0 || (entry.crc32 >>> 0) !== 0) {
      throw new Error('模型包空条目元数据不一致：' + rel);
    }
    fs.writeFileSync(dest, Buffer.alloc(0), { flag: 'wx' });
    return { path: rel, bytes: 0, sha256: crypto.createHash('sha256').update('').digest('hex') };
  }

  const hash = crypto.createHash('sha256');
  let written = 0;
  let crc = 0;
  let lastReport = 0;
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      written += chunk.length;
      if (written > limits.maxEntryBytes || written > entry.uncompressedSize) {
        cb(new Error('模型文件解压字节数超过声明或安全上限（防止压缩炸弹）：' + rel));
        return;
      }
      if (state.extractedTotal + written > limits.maxTotalBytes) {
        cb(new Error('模型包总解压字节数超出安全上限（防止压缩炸弹）'));
        return;
      }
      hash.update(chunk);
      crc = crc32Update(crc, chunk);
      const now = Date.now();
      if (now - lastReport > 200) {
        lastReport = now;
        const frac = state.declaredTotal > 0 ? (state.extractedTotal + written) / state.declaredTotal : 0;
        reportProgress(5 + Math.min(1, frac) * 54, '解压模型包');
      }
      cb(null, chunk);
    }
  });

  const rs = fs.createReadStream(zipPath, {
    start: dataStart,
    end: dataEndExclusive - 1,
    highWaterMark: 4 * 1024 * 1024
  });
  const stages = entry.method === 8
    ? [rs, zlib.createInflateRaw(), counter, fs.createWriteStream(dest, { flags: 'wx' })]
    : [rs, counter, fs.createWriteStream(dest, { flags: 'wx' })];

  try {
    await pipeline(...stages);
  } catch (e) {
    try { fs.rmSync(dest, { force: true }); } catch (_e) { /* ignore */ }
    throw new Error('解压模型文件失败（' + rel + '）：' + ((e && e.message) || String(e)));
  }

  if (written !== entry.uncompressedSize) {
    throw new Error('模型文件解压后大小与中央目录不符：' + rel + '（期望 ' + entry.uncompressedSize + '，实际 ' + written + '）');
  }
  if ((crc >>> 0) !== (entry.crc32 >>> 0)) {
    throw new Error('模型文件 CRC32 校验失败（压缩包数据损坏）：' + rel);
  }
  state.extractedTotal += written;
  reportProgress(Math.min(60, 5 + (state.extractedTotal / Math.max(1, state.declaredTotal)) * 55), '解压模型包');
  return { path: rel, bytes: written, sha256: hash.digest('hex') };
}

async function extractZipStreaming(zipPath, stagingDir, limits, reportProgress) {
  const handle = await fs.promises.open(zipPath, 'r').catch((e) => {
    throw new Error('无法打开模型包：' + ((e && e.message) || String(e)));
  });
  let cdOffset;
  let entries;
  let fileSize;
  try {
    const st = await handle.stat();
    fileSize = st.size;
    const cd = await readCentralDirectoryHandle(handle, fileSize);
    cdOffset = cd.cdOffset;
    entries = cd.entries;
  } finally {
    await handle.close();
  }

  const plan = planZipExtraction(entries, stagingDir, limits);
  const fd = await fs.promises.open(zipPath, 'r');
  try {
    for (const item of plan.files) {
      const r = await locateEntryData(fd, fileSize, cdOffset, item.entry);
      item.dataStart = r.dataStart;
      item.dataEndExclusive = r.dataEndExclusive;
    }
  } finally {
    await fd.close();
  }

  checkFreeSpace(stagingDir, plan.declaredTotal);
  const state = { extractedTotal: 0, declaredTotal: plan.declaredTotal };
  const extractedFiles = new Map();
  for (const item of plan.files) {
    const meta = await extractOneLocatedEntry(zipPath, item, limits, state, reportProgress);
    extractedFiles.set(item.rel, meta);
  }
  return { extractedFiles, fileCount: plan.fileCount, extractedTotal: state.extractedTotal };
}

/* -------------------------------------------------------------------------- */
/* 原子合并（仅合入已校验的模型文件，不动 targetRoot 中其它目录）                   */
/* -------------------------------------------------------------------------- */

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function moveFileAtomic(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (e) {
      const code = e && e.code;
      if (code === 'EXDEV') break;
      if (code === 'EEXIST' || code === 'EPERM' || code === 'EBUSY' || code === 'ENOTEMPTY') {
        try {
          const st = fs.lstatSync(dest);
          if (st.isFile()) fs.rmSync(dest, { force: true });
          else throw new Error('目标路径被非普通文件占用，无法覆盖：' + path.basename(dest));
        } catch (inner) {
          if (inner && inner.code !== 'ENOENT') throw inner;
        }
        try {
          fs.renameSync(src, dest);
          return;
        } catch (e2) {
          if (e2 && e2.code === 'EXDEV') break;
          await sleepMs(120 * (attempt + 1));
          continue;
        }
      }
      throw e;
    }
  }
  const tmpDest = dest + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  try {
    fs.copyFileSync(src, tmpDest);
    try {
      fs.renameSync(tmpDest, dest);
    } catch (e) {
      if (e && (e.code === 'EEXIST' || e.code === 'EPERM')) {
        fs.rmSync(dest, { force: true });
        fs.renameSync(tmpDest, dest);
      } else throw e;
    }
    fs.rmSync(src, { force: true });
  } finally {
    try { fs.rmSync(tmpDest, { force: true }); } catch (_e) { /* ignore */ }
  }
}

function ensureSafeTargetDir(targetRoot, relDir) {
  fs.mkdirSync(targetRoot, { recursive: true });
  let cur = path.resolve(targetRoot);
  if (!relDir) return cur;
  for (const seg of relDir.split('/')) {
    if (!seg) continue;
    cur = path.join(cur, seg);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) throw new Error('目标模型目录包含符号链接，拒绝写入：' + seg);
      if (!st.isDirectory()) {
        fs.rmSync(cur, { force: true });
        fs.mkdirSync(cur, { recursive: true });
      }
    } catch (e) {
      if (e && e.code === 'ENOENT') fs.mkdirSync(cur, { recursive: true });
      else throw e;
    }
  }
  return cur;
}

async function mergeIntoTarget(stagingDir, targetRoot, filesToMerge, reportProgress) {
  fs.mkdirSync(targetRoot, { recursive: true });
  const installed = [];
  const list = filesToMerge.map((f) => validateEntryPath(typeof f === 'string' ? f : f.path)).sort();
  const total = list.length || 1;
  let done = 0;
  for (const rel of list) {
    if (rel === 'manifest.json' || rel === '安装说明.txt') continue;
    const src = path.resolve(stagingDir, ...rel.split('/'));
    if (!isInsideDir(stagingDir, src)) throw new Error('待合并文件越界：' + rel);
    const parts = rel.split('/');
    const relDir = parts.slice(0, -1).join('/');
    const dstDir = ensureSafeTargetDir(targetRoot, relDir);
    const dest = path.join(dstDir, parts[parts.length - 1]);
    if (!isInsideDir(targetRoot, dest)) throw new Error('目标合并路径越界：' + rel);
    await moveFileAtomic(src, dest);
    installed.push(rel);
    done++;
    reportProgress(90 + (done / total) * 10, '合并模型文件');
  }
  return installed.sort();
}

/* -------------------------------------------------------------------------- */
/* installModelZip / installModelFolder                                        */
/* -------------------------------------------------------------------------- */

function normalizeLimits(opts = {}) {
  return {
    maxFiles: Number.isFinite(opts.maxFiles) ? opts.maxFiles : DEFAULT_MAX_FILES,
    maxEntries: Number.isFinite(opts.maxEntries) ? opts.maxEntries : DEFAULT_MAX_ENTRIES,
    maxTotalBytes: Number.isFinite(opts.maxTotalBytes) ? opts.maxTotalBytes : DEFAULT_MAX_TOTAL_BYTES,
    maxEntryBytes: Number.isFinite(opts.maxEntryBytes) ? opts.maxEntryBytes : DEFAULT_MAX_ENTRY_BYTES
  };
}

function makeReporter(opts) {
  return (p) => {
    if (typeof opts.onProgress !== 'function') return;
    try {
      opts.onProgress({
        percent: Math.max(0, Math.min(100, Math.round(p.percent))),
        stage: String(p.stage || '')
      });
    } catch (_e) { /* 进度回调异常不影响导入 */ }
  };
}

async function withTargetLock(resolvedTarget, fn) {
  const prev = INSTALL_LOCKS.get(resolvedTarget) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  INSTALL_LOCKS.set(resolvedTarget, run);
  try {
    return await run;
  } finally {
    if (INSTALL_LOCKS.get(resolvedTarget) === run) INSTALL_LOCKS.delete(resolvedTarget);
  }
}

async function verifyManifestAgainstExtracted(info, extractedFiles, stagingDir, limits, report) {
  if (info.manifest) {
    let totalBytes = 0;
    for (const f of info.files) {
      if (f.bytes > limits.maxEntryBytes) throw new Error('manifest 声明的单文件大小超过安全上限：' + f.path);
      totalBytes += f.bytes;
      if (!Number.isSafeInteger(totalBytes) || totalBytes > limits.maxTotalBytes) {
        throw new Error('manifest 声明的总字节数超过安全上限');
      }
      const got = extractedFiles.get(f.path);
      if (!got) throw new Error('模型包缺少 manifest 声明的文件：' + f.path);
      if (got.bytes !== f.bytes) {
        throw new Error('模型文件大小与 manifest 不符：' + f.path + '（期望 ' + f.bytes + '，实际 ' + got.bytes + '）');
      }
      if (!sha256BufferEqual(got.sha256, f.sha256)) {
        throw new Error('模型文件 SHA256 校验失败（文件已损坏或被篡改）：' + f.path);
      }
    }
    await verifyExtractedFiles(stagingDir, info.files, true, report);
  } else {
    await verifyExtractedFiles(stagingDir, info.files, false, report);
  }
}

async function installModelZip(zipPath, targetRoot, opts = {}) {
  if (!zipPath || typeof zipPath !== 'string') throw new Error('未指定模型包路径');
  if (!targetRoot || typeof targetRoot !== 'string') throw new Error('未指定模型安装目录');
  const resolvedZip = path.resolve(zipPath);
  const resolvedTarget = path.resolve(targetRoot);

  let st;
  try { st = fs.statSync(resolvedZip); } catch (_e) { throw new Error('模型包文件不存在或无法读取'); }
  if (!st.isFile()) throw new Error('指定的模型包不是文件');

  return withTargetLock(resolvedTarget, () => doInstallZip(resolvedZip, resolvedTarget, opts));
}

async function doInstallZip(zipPath, targetRoot, opts) {
  const limits = normalizeLimits(opts);
  const report = makeReporter(opts);

  fs.mkdirSync(targetRoot, { recursive: true });
  const stagingDir = path.join(targetRoot, '.partial-' + crypto.randomBytes(8).toString('hex'));
  fs.mkdirSync(stagingDir, { recursive: true });

  try {
    report({ percent: 1, stage: '准备导入模型包' });
    const { extractedFiles } = await extractZipStreaming(zipPath, stagingDir, limits, (percent, stage) => report({ percent, stage }));

    report({ percent: 61, stage: '校验模型清单' });
    const info = await readZipManifestOrInfer(stagingDir, opts);
    await verifyManifestAgainstExtracted(info, extractedFiles, stagingDir, limits, report);

    report({ percent: 90, stage: '合并模型文件' });
    const installed = await mergeIntoTarget(stagingDir, targetRoot, info.files, report);
    report({ percent: 100, stage: '导入完成' });
    return { ok: true, modelDir: targetRoot, installed, manifest: info.manifest };
  } finally {
    try { fs.rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (_e) { /* ignore */ }
  }
}

async function installModelFolder(sourceDir, targetRoot, opts = {}) {
  if (!sourceDir || typeof sourceDir !== 'string') throw new Error('未指定模型文件夹路径');
  if (!targetRoot || typeof targetRoot !== 'string') throw new Error('未指定模型安装目录');
  const resolvedSrc = path.resolve(sourceDir);
  const resolvedTarget = path.resolve(targetRoot);
  let st;
  try { st = fs.statSync(resolvedSrc); } catch (_e) { throw new Error('指定的模型文件夹不存在：' + resolvedSrc); }
  if (!st.isDirectory()) throw new Error('指定的模型路径不是文件夹');
  if (isInsideDir(resolvedTarget, resolvedSrc) && resolvedSrc !== resolvedTarget) {
    throw new Error('源模型文件夹不能位于目标安装目录内部');
  }

  let srcRoot = resolvedSrc;
  const directFiles = collectModelFiles(srcRoot);
  const directOk = checkModelCompleteness(directFiles, opts);
  if (!directOk.hasSense && !directOk.hasWhisper) {
    const nested = path.join(srcRoot, 'asr-models');
    if (fs.existsSync(nested) && fs.statSync(nested).isDirectory()) {
      const nestedFiles = collectModelFiles(nested);
      const nestedOk = checkModelCompleteness(nestedFiles, opts);
      if (nestedOk.hasSense || nestedOk.hasWhisper) srcRoot = nested;
    }
  }

  return withTargetLock(resolvedTarget, async () => {
    const report = makeReporter(opts);
    fs.mkdirSync(resolvedTarget, { recursive: true });
    const stagingDir = path.join(resolvedTarget, '.partial-' + crypto.randomBytes(8).toString('hex'));
    fs.mkdirSync(stagingDir, { recursive: true });
    try {
      report({ percent: 2, stage: '检查模型文件夹' });
      const files = collectModelFiles(srcRoot);
      const { hasSense, hasWhisper } = checkModelCompleteness(files, opts);
      if (!hasSense && !hasWhisper) {
        throw new Error('所选文件夹内未找到完整的 SenseVoice（sensevoice/model.int8.onnx + tokens.txt）或 Whisper 模型文件');
      }
      const limits = normalizeLimits(opts);
      let total = 0;
      for (const f of files) {
        total += f.bytes;
        if (total > limits.maxTotalBytes) throw new Error('模型文件夹总大小超过安全上限');
      }
      checkFreeSpace(stagingDir, total);
      let copied = 0;
      for (const f of files) {
        const s = path.join(srcRoot, ...f.path.split('/'));
        const d = path.join(stagingDir, ...f.path.split('/'));
        fs.mkdirSync(path.dirname(d), { recursive: true });
        await pipeline(fs.createReadStream(s), fs.createWriteStream(d, { flags: 'wx' }));
        copied += f.bytes;
        report({ percent: 5 + (copied / Math.max(1, total)) * 85, stage: '复制模型文件' });
      }
      await verifyExtractedFiles(stagingDir, files, false, report);
      report({ percent: 90, stage: '合并模型文件' });
      const installed = await mergeIntoTarget(stagingDir, resolvedTarget, files, report);
      report({ percent: 100, stage: '导入完成' });
      return { ok: true, modelDir: resolvedTarget, installed, sourceDir: srcRoot };
    } finally {
      try { fs.rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (_e) { /* ignore */ }
    }
  });
}

module.exports = {
  validateEntryPath,
  installModelZip,
  installModelFolder,
  readZipEntries,
  readZipCentralDirectory,
  readZipManifestOrInfer,
  validateManifestShape,
  sha256File,
  crc32Update,
  crc32Fallback,
  stripBundleRoot,
  DEFAULT_MIN_MODEL_BYTES,
  DEFAULT_MIN_TOKENS_BYTES
};
