#!/usr/bin/env node
/**
 * scripts/pack-models.mjs — 本地独立模型分包工具（纯 Node 内置模块 ESM，零第三方依赖）
 * ---------------------------------------------------------------------------
 * 用法：
 *   node scripts/pack-models.mjs [--src DIR] [--out DIR]
 *                                [--bundle mobile-sensevoice,pc-whisper,extra-separate-vad]
 *                                [--only mobile-sensevoice] [--prefix DIR]
 *                                [--full] [--deflate]
 *
 * 参数：
 *   --src     模型源目录，默认 <repo>/.build-tools/asr（开发态也可指向任意模型库目录）
 *   --out     输出目录，默认 <repo>/../模型发布包（仓库外目录，自动创建）
 *   --bundle  要生成的分包列表（逗号分隔）：mobile-sensevoice / pc-whisper / extra-separate-vad / full
 *   --only    --bundle 的别名（只生成指定分包，方便本机快速验证单个包）
 *   --prefix  可选：给 zip 内所有条目加一层目录前缀（例如 asr-models）
 *   --full    等价于额外包含 full 全量包（全部模型打包到一个 zip，供网盘单链接分发）
 *   --deflate 使用 deflate level 1 压缩（默认 store 不压缩，int8 onnx 已高度压缩，store 打包更快）
 *
 * 实现要点（纯 Node 流式 ZIP 写入器）：
 *   - 每个源文件先按 4MB chunk 流式计算 sha256、crc32 与 bytes，不全量读入内存；
 *   - store 模式直接流式透传源文件；deflate 模式先流式压缩到系统临时目录文件以精确获得
 *     compressedSize，因此本地头与中央目录都写入准确 CRC32/大小，flag = 0x0800（UTF-8），
 *     不产生 data descriptor，兼容 Java ZipInputStream / 资源管理器 / 各类解压库；
 *   - 所有条目（含中文名 安装说明.txt）一律设置 UTF-8 标志 0x0800；
 *   - 自动在偏移/大小/条目数超过 32 位边界时写 ZIP64 extra、ZIP64 EOCD 与 locator。
 *
 * 安全约束：
 *   - 只写入白名单模型相对路径，绝不写入绝对路径、运行组件 exe 或任何本机目录信息；
 *   - zip 内固定附带 manifest.json（schemaVersion=1）与 安装说明.txt。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import os from 'node:os';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const UTF8_FLAG = 0x0800;
const LOCAL_SIG = 0x04034b50;
const CDIR_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const CHUNK_BYTES = 4 * 1024 * 1024;
const FIXED_DOS_TIME = 0; // 00:00:00
const FIXED_DOS_DATE = (((2024 - 1980) & 0x7f) << 9) | (1 << 5) | 1; // 2024-01-01

const BUNDLE_DEFS = {
  'mobile-sensevoice': {
    bundleId: 'mobile-sensevoice',
    zipName: 'JIZURA-Model-Mobile-SenseVoice.zip',
    title: 'SenseVoice 基础识别包（Windows / Android 通用）',
    platforms: 'Windows 桌面版、Android 手机版',
    purpose: '离线语音识别字幕基础模型（支持中文、粤语、英语、日语、韩语及自动检测），体积小、速度快，手机端和电脑端都可用。',
    files: [
      'sensevoice/model.int8.onnx',
      'sensevoice/tokens.txt'
    ]
  },
  'pc-whisper': {
    bundleId: 'pc-whisper',
    zipName: 'JIZURA-Model-PC-Whisper-LargeV3.zip',
    title: 'Whisper large-v3 高精度识别包（仅 Windows）',
    platforms: '仅 Windows 桌面版',
    purpose: 'Whisper large-v3 int8 高精度识别模型，复杂背景或高要求歌词字幕场景更准（体积较大、推理更慢；导入后电脑端优先使用 Whisper）。',
    files: [
      'whisper/large-v3-encoder.int8.onnx',
      'whisper/large-v3-decoder.int8.onnx',
      'whisper/large-v3-tokens.txt'
    ]
  },
  'extra-separate-vad': {
    bundleId: 'extra-separate-vad',
    zipName: 'JIZURA-Model-Extra-Separation-VAD.zip',
    title: '人声分离 + VAD 附加包（仅 Windows）',
    platforms: '仅 Windows 桌面版（配合 Whisper 包效果最佳）',
    purpose: 'Demucs 人声分离模型与 Silero VAD 语音活动检测模型，用于在伴奏较重时先分离人声再识别，提升歌词字幕准确率。',
    files: [
      'separate/htdemucs.onnx',
      'vad/silero_vad_v5.onnx'
    ]
  },
  full: {
    bundleId: 'full',
    zipName: 'JIZURA-Model-Full-Bundle.zip',
    title: '全量模型整合包（Windows 一次装齐）',
    platforms: 'Windows 桌面版（包含 SenseVoice + Whisper + 人声分离 + VAD 全部模型）',
    purpose: '把上面三个 Windows 模型包合并为一个压缩包，适合网盘只分享一个链接或电脑端一次安装全部识别能力。请勿上传到 GitHub Release（体积过大），仅走网盘/群文件分发。',
    files: [
      'sensevoice/model.int8.onnx',
      'sensevoice/tokens.txt',
      'whisper/large-v3-encoder.int8.onnx',
      'whisper/large-v3-decoder.int8.onnx',
      'whisper/large-v3-tokens.txt',
      'separate/htdemucs.onnx',
      'vad/silero_vad_v5.onnx'
    ]
  }
};

const BUNDLE_ORDER = ['mobile-sensevoice', 'pc-whisper', 'extra-separate-vad', 'full'];

function parseArgs(argv) {
  const opts = {
    src: path.join(ROOT, '.build-tools', 'asr'),
    out: path.resolve(ROOT, '..', '模型发布包'),
    bundles: [],
    prefix: '',
    deflate: false,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--full') {
      if (!opts.bundles.includes('full')) opts.bundles.push('full');
      continue;
    }
    if (a === '--deflate') { opts.deflate = true; continue; }
    const takeVal = (name) => {
      if (a.startsWith(name + '=')) return a.slice(name.length + 1);
      if (a === name) return argv[++i];
      return null;
    };
    const srcVal = takeVal('--src');
    if (srcVal !== null) { opts.src = path.resolve(srcVal); continue; }
    const outVal = takeVal('--out');
    if (outVal !== null) { opts.out = path.resolve(outVal); continue; }
    const prefixVal = takeVal('--prefix');
    if (prefixVal !== null) {
      opts.prefix = String(prefixVal || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      continue;
    }
    const bundleVal = takeVal('--bundle') ?? takeVal('--only');
    if (bundleVal !== null) {
      const ids = String(bundleVal).split(',').map((s) => s.trim()).filter(Boolean);
      for (const id of ids) {
        if (!BUNDLE_DEFS[id]) throw new Error('未知的分包名：' + id + '（可选：' + BUNDLE_ORDER.join(', ') + '）');
        if (!opts.bundles.includes(id)) opts.bundles.push(id);
      }
      continue;
    }
    throw new Error('无法识别的参数：' + a);
  }
  if (!opts.bundles.length) opts.bundles = ['mobile-sensevoice', 'pc-whisper', 'extra-separate-vad'];
  opts.bundles = BUNDLE_ORDER.filter((id) => opts.bundles.includes(id));
  return opts;
}

function printHelp() {
  console.log([
    '用法: node scripts/pack-models.mjs [选项]',
    '  --src DIR      模型源目录（默认 <repo>/.build-tools/asr）',
    '  --out DIR      输出目录（默认 <repo>/../模型发布包，仓库外）',
    '  --bundle LIST  逗号分隔分包名：mobile-sensevoice,pc-whisper,extra-separate-vad,full',
    '  --only LIST    --bundle 的别名（只生成指定分包）',
    '  --prefix DIR   可选：为 zip 内条目加一层目录前缀（如 asr-models）',
    '  --full         额外生成全量包 JIZURA-Model-Full-Bundle.zip',
    '  --deflate      使用 deflate level 1 压缩（默认 store 不压缩）'
  ].join('\n'));
}

/* -------------------------------------------------------------------------- */
/* CRC32 / SHA256 流式预读                                                     */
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

async function hashAndCrc32File(filePath) {
  const hash = crypto.createHash('sha256');
  let crc = 0;
  let bytes = 0;
  for await (const chunk of fs.createReadStream(filePath, { highWaterMark: CHUNK_BYTES })) {
    bytes += chunk.length;
    hash.update(chunk);
    crc = crc32Update(crc, chunk);
  }
  return { bytes, sha256: hash.digest('hex'), crc32: crc >>> 0 };
}

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return pkg && typeof pkg.version === 'string' && pkg.version ? pkg.version : '1.0.0';
  } catch (_e) {
    return '1.0.0';
  }
}

function formatMb(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/* -------------------------------------------------------------------------- */
/* 纯 Node 流式 ZIP 写入器                                                      */
/* -------------------------------------------------------------------------- */

function assertZipRelName(name) {
  if (typeof name !== 'string' || !name) throw new Error('ZIP 条目名为空');
  if (name.startsWith('/') || name.startsWith('\\') || /^[a-zA-Z]:/.test(name)) {
    throw new Error('ZIP 条目名不能是绝对路径：' + name);
  }
  const norm = name.replace(/\\/g, '/');
  for (const seg of norm.split('/')) {
    if (!seg || seg === '.' || seg === '..') throw new Error('ZIP 条目名包含非法路径段：' + name);
  }
  return norm;
}

function writeLocalHeader(fd, ent, position) {
  const nameBuf = Buffer.from(ent.name, 'utf8');
  const needZip64 = ent.forceZip64
    || ent.uncompressedSize >= 0xffffffff
    || ent.compressedSize >= 0xffffffff;
  const extra = needZip64 ? Buffer.alloc(20) : Buffer.alloc(0);
  if (needZip64) {
    extra.writeUInt16LE(0x0001, 0);
    extra.writeUInt16LE(16, 2);
    extra.writeBigUInt64LE(BigInt(ent.uncompressedSize), 4);
    extra.writeBigUInt64LE(BigInt(ent.compressedSize), 12);
  }
  const buf = Buffer.alloc(30);
  buf.writeUInt32LE(LOCAL_SIG, 0);
  buf.writeUInt16LE(needZip64 ? 45 : 20, 4);
  buf.writeUInt16LE(UTF8_FLAG, 6); // UTF-8 文件名；不使用 data descriptor（bit 3 = 0）
  buf.writeUInt16LE(ent.method, 8);
  buf.writeUInt16LE(FIXED_DOS_TIME, 10);
  buf.writeUInt16LE(FIXED_DOS_DATE, 12);
  buf.writeUInt32LE(ent.crc32 >>> 0, 14);
  buf.writeUInt32LE(needZip64 ? 0xffffffff : ent.compressedSize, 18);
  buf.writeUInt32LE(needZip64 ? 0xffffffff : ent.uncompressedSize, 22);
  buf.writeUInt16LE(nameBuf.length, 26);
  buf.writeUInt16LE(extra.length, 28);

  const header = Buffer.concat([buf, nameBuf, extra]);
  fs.writeSync(fd, header, 0, header.length, position);
  return position + header.length;
}

function writeCentralHeader(fd, ent, position) {
  const nameBuf = Buffer.from(ent.name, 'utf8');
  const needZip64 = ent.forceZip64
    || ent.uncompressedSize >= 0xffffffff
    || ent.compressedSize >= 0xffffffff
    || ent.localHeaderOffset >= 0xffffffff;
  // ZIP64 extra 字段顺序固定为 uncompressedSize, compressedSize, localHeaderOffset；
  // 一旦启用 ZIP64，中央目录中对应三个 32 位字段统一写 0xffffffff，严格符合 APPNOTE 顺序约定。
  const extra = needZip64 ? Buffer.alloc(28) : Buffer.alloc(0);
  if (needZip64) {
    extra.writeUInt16LE(0x0001, 0);
    extra.writeUInt16LE(24, 2);
    extra.writeBigUInt64LE(BigInt(ent.uncompressedSize), 4);
    extra.writeBigUInt64LE(BigInt(ent.compressedSize), 12);
    extra.writeBigUInt64LE(BigInt(ent.localHeaderOffset), 20);
  }
  const buf = Buffer.alloc(46);
  buf.writeUInt32LE(CDIR_SIG, 0);
  buf.writeUInt16LE(0x0314, 4); // version made by: Unix, v2.0
  buf.writeUInt16LE(needZip64 ? 45 : 20, 6);
  buf.writeUInt16LE(UTF8_FLAG, 8);
  buf.writeUInt16LE(ent.method, 10);
  buf.writeUInt16LE(FIXED_DOS_TIME, 12);
  buf.writeUInt16LE(FIXED_DOS_DATE, 14);
  buf.writeUInt32LE(ent.crc32 >>> 0, 16);
  buf.writeUInt32LE(needZip64 ? 0xffffffff : ent.compressedSize, 20);
  buf.writeUInt32LE(needZip64 ? 0xffffffff : ent.uncompressedSize, 24);
  buf.writeUInt16LE(nameBuf.length, 28);
  buf.writeUInt16LE(extra.length, 30);
  buf.writeUInt16LE(0, 32); // comment length
  buf.writeUInt16LE(0, 34); // disk start
  buf.writeUInt16LE(0, 36); // internal attrs
  buf.writeUInt32LE(((0o100644) << 16) >>> 0, 38); // external attrs: regular file 0644
  buf.writeUInt32LE(needZip64 ? 0xffffffff : ent.localHeaderOffset, 42);

  const header = Buffer.concat([buf, nameBuf, extra]);
  fs.writeSync(fd, header, 0, header.length, position);
  return position + header.length;
}

function writeEndRecords(fd, position, entryCount, cdSize, cdOffset, forceZip64) {
  const needZip64 = forceZip64 || entryCount >= 0xffff || cdSize >= 0xffffffff || cdOffset >= 0xffffffff;
  let pos = position;
  if (needZip64) {
    const z64Offset = pos;
    const z64 = Buffer.alloc(56);
    z64.writeUInt32LE(ZIP64_EOCD_SIG, 0);
    z64.writeBigUInt64LE(44n, 4); // size of zip64 EOCD record excluding sig & size field
    z64.writeUInt16LE(45, 12);
    z64.writeUInt16LE(45, 14);
    z64.writeUInt32LE(0, 16); // number of this disk
    z64.writeUInt32LE(0, 20); // disk with start of central directory
    z64.writeBigUInt64LE(BigInt(entryCount), 24);
    z64.writeBigUInt64LE(BigInt(entryCount), 32);
    z64.writeBigUInt64LE(BigInt(cdSize), 40);
    z64.writeBigUInt64LE(BigInt(cdOffset), 48);
    fs.writeSync(fd, z64, 0, z64.length, pos);
    pos += z64.length;

    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(ZIP64_LOCATOR_SIG, 0);
    loc.writeUInt32LE(0, 4);
    loc.writeBigUInt64LE(BigInt(z64Offset), 8);
    loc.writeUInt32LE(1, 16); // total number of disks
    fs.writeSync(fd, loc, 0, loc.length, pos);
    pos += loc.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount >= 0xffff ? 0xffff : entryCount, 8);
  eocd.writeUInt16LE(entryCount >= 0xffff ? 0xffff : entryCount, 10);
  eocd.writeUInt32LE(cdSize >= 0xffffffff ? 0xffffffff : cdSize, 12);
  eocd.writeUInt32LE(cdOffset >= 0xffffffff ? 0xffffffff : cdOffset, 16);
  eocd.writeUInt16LE(0, 20);
  fs.writeSync(fd, eocd, 0, eocd.length, pos);
  return pos + eocd.length;
}

/**
 * 把单个条目的源（文件或 Buffer）写入 zip 的 fd，并核对字节数与 CRC32。
 * 返回实际写入字节数。
 */
async function pumpToFd(readable, fd, startPos, onChunk) {
  let pos = startPos;
  for await (const chunk of readable) {
    if (onChunk) onChunk(chunk);
    let off = 0;
    while (off < chunk.length) {
      const written = fs.writeSync(fd, chunk, off, chunk.length - off, pos);
      off += written;
      pos += written;
    }
  }
  return pos;
}

/**
 * 通用流式 ZIP 写入器（纯内置模块）。
 * @param {string} outPath 输出 zip 路径（原子写入：先写 .partial 再 rename）
 * @param {Array<{name:string, srcPath?:string, data?:Buffer}>} items
 * @param {object} [opts]
 * @param {boolean} [opts.deflate] 使用 deflate level 1（默认 false，store）
 * @param {string} [opts.prefix] 可选统一目录前缀
 * @param {boolean} [opts.forceZip64] 强制写 ZIP64 extra / EOCD（测试 ZIP64 解析用）
 * @param {(msg:string)=>void} [opts.onLog]
 */
export async function writeZipArchive(outPath, items, opts = {}) {
  const useDeflate = !!opts.deflate;
  const prefix = String(opts.prefix || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-pack-tmp-'));
  const tmpZip = outPath + '.partial-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  let fd;
  try {
    fd = fs.openSync(tmpZip, 'wx');
    let pos = 0;
    const central = [];
    const forceZip64 = !!opts.forceZip64;

    for (let idx = 0; idx < items.length; idx++) {
      const raw = items[idx];
      const norm = assertZipRelName(raw.name);
      const fullName = (prefix ? prefix + '/' : '') + norm;
      const method = useDeflate ? 8 : 0;
      let crc = 0;
      let uncompressedSize = 0;
      let compressedSize = 0;
      let compressedTmpPath = null;

      // 预读源数据：算未压缩 CRC32/大小；deflate 时同步产出精确 compressedSize
      const srcReadable = raw.data !== undefined
        ? (await import('node:stream')).Readable.from([raw.data])
        : fs.createReadStream(raw.srcPath, { highWaterMark: CHUNK_BYTES });

      if (useDeflate) {
        compressedTmpPath = path.join(tmpDir, 'deflated-' + idx + '.bin');
        const outFd = fs.openSync(compressedTmpPath, 'wx');
        try {
          const crcCounter = new Transform({
            transform(chunk, _enc, cb) {
              uncompressedSize += chunk.length;
              crc = crc32Update(crc, chunk);
              cb(null, chunk);
            }
          });
          const deflated = srcReadable.pipe(crcCounter).pipe(zlib.createDeflateRaw({ level: 1 }));
          await pumpToFd(deflated, outFd, 0, null);
          compressedSize = fs.fstatSync(outFd).size;
        } finally {
          fs.closeSync(outFd);
        }
      } else {
        for await (const chunk of srcReadable) {
          uncompressedSize += chunk.length;
          crc = crc32Update(crc, chunk);
        }
        compressedSize = uncompressedSize;
      }

      const localHeaderOffset = pos;
      const ent = {
        name: fullName,
        method,
        crc32: crc >>> 0,
        uncompressedSize,
        compressedSize,
        localHeaderOffset,
        forceZip64
      };
      pos = writeLocalHeader(fd, ent, pos);
      if (useDeflate) {
        pos = await pumpToFd(fs.createReadStream(compressedTmpPath, { highWaterMark: CHUNK_BYTES }), fd, pos);
      } else {
        let writtenBytes = 0;
        let verifyCrc = 0;
        const verifyStream = new Transform({
          transform(chunk, _enc, cb) {
            writtenBytes += chunk.length;
            verifyCrc = crc32Update(verifyCrc, chunk);
            cb(null, chunk);
          }
        });
        const src2 = raw.data !== undefined
          ? (await import('node:stream')).Readable.from([raw.data])
          : fs.createReadStream(raw.srcPath, { highWaterMark: CHUNK_BYTES });
        pos = await pumpToFd(src2.pipe(verifyStream), fd, pos);
        if (writtenBytes !== uncompressedSize || ((verifyCrc >>> 0) !== (crc >>> 0))) {
          throw new Error('模型文件在打包过程中发生变化：' + fullName);
        }
      }
      if (opts.onLog) opts.onLog('  写入 ' + fullName + '（' + formatMb(uncompressedSize) + '）');
      central.push(ent);
    }
    const cdOffset = pos;
    for (const ent of central) pos = writeCentralHeader(fd, ent, pos);
    const cdSize = pos - cdOffset;
    pos = writeEndRecords(fd, pos, central.length, cdSize, cdOffset, forceZip64);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpZip, outPath);
    return outPath;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (_e) {} }
    try { fs.rmSync(tmpZip, { force: true }); } catch (_e) {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_e) {}
  }
}

function buildInstallTxt(def, version) {
  return [
    'JIZURA 离线语音识别 — 独立模型包',
    '=====================================',
    '',
    '包名称：' + def.title,
    '适用平台：' + def.platforms,
    '包标识：' + def.bundleId + '（对应软件版本 ' + version + '，模型为开源通用格式，后续版本通常仍兼容）',
    '',
    '【包内文件】',
    ...def.files.map((f) => '  ' + f),
    '',
    '【Windows 桌面版导入方法】（推荐第一种）',
    '  方法 1：打开 JIZURA → 点击「🎙 音频识别」→',
    '          点击「📦 导入模型包 (.zip)…」，选中本 zip 文件即可，无需手动解压。',
    '          导入过程中会自动核对文件大小与 SHA256，导入完成后即可开始识别。',
    '  方法 2：手动把本 zip 内的文件夹（如 sensevoice/、whisper/ 等）解压到：',
    '          %APPDATA%\\JIZURA\\asr-models',
    '          解压后确认存在 %APPDATA%\\JIZURA\\asr-models\\sensevoice\\model.int8.onnx 这类结构（不要多套一层文件夹）。',
    '  方法 3：解压到电脑任意其它目录（如 D 盘），在「音频识别」面板点「📁 指定模型文件夹…」选中该目录。',
    '',
    '【Android 手机版导入方法】',
    '  打开 JIZURA 安卓版 → 底部「歌词」页 → 在「语音识别字幕」旁点击「导入模型包」→',
    '  在系统文件选择器中选择本 zip（手机版请选 JIZURA-Model-Mobile-SenseVoice.zip）。',
    '  也可以在电脑解压后把 model.int8.onnx 与 tokens.txt 放进手机文件夹，再用「导入模型文件夹」选择。',
    '',
    '【注意事项】',
    '  - 本包只包含开源模型权重，不包含任何 exe 程序。jizura-asr.exe / ffmpeg.exe 已随 Windows 主安装包提供。',
    '  - 识别过程完全在本机离线进行，音频不会上传到任何服务器。',
    '  - 后续升级 JIZURA 主程序不会删除已导入的模型，无需重复下载。',
    ''
  ].join('\r\n');
}

export async function createBundleZip(def, srcDir, outDir, version, useDeflate = false, packOpts = {}) {
  const filesMeta = [];
  for (const rel of def.files) {
    const abs = path.join(srcDir, ...rel.split('/'));
    if (!fs.existsSync(abs)) {
      throw new Error('缺少模型文件：' + rel + '（请确认 --src 目录下存在该文件，或用 --only 只打已有的包）');
    }
    const st = fs.statSync(abs);
    if (!st.isFile()) throw new Error('模型路径不是文件：' + rel);
    console.log('  流式计算 SHA256 / CRC32：' + rel + '（' + formatMb(st.size) + '）…');
    const h = await hashAndCrc32File(abs);
    filesMeta.push({ path: rel, abs, bytes: h.bytes, sha256: h.sha256, crc32: h.crc32 });
  }

  const manifest = {
    schemaVersion: 1,
    bundleId: def.bundleId,
    version,
    files: filesMeta.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 }))
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const installTxtBuf = Buffer.from(buildInstallTxt(def, version), 'utf8');

  const items = [
    { name: 'manifest.json', data: manifestBuf },
    { name: '安装说明.txt', data: installTxtBuf },
    ...filesMeta.map((f) => ({ name: f.path, srcPath: f.abs }))
  ];

  const outZip = path.join(outDir, def.zipName);
  console.log('  开始流式写入 ' + def.zipName + '（' + (useDeflate ? 'deflate level 1' : 'store') + '）…');
  await writeZipArchive(outZip, items, { deflate: useDeflate, prefix: packOpts.prefix || '', onLog: () => {} });

  const zipStat = fs.statSync(outZip);
  console.log('  计算整包 SHA256：' + def.zipName + '…');
  const zipHash = (await hashAndCrc32File(outZip)).sha256;
  return {
    def,
    fileName: def.zipName,
    zipPath: outZip,
    zipBytes: zipStat.size,
    zipSha256: zipHash,
    files: filesMeta.map(({ path: p, bytes, sha256 }) => ({ path: p, bytes, sha256 }))
  };
}

function buildDownloadDoc(results, version) {
  const lines = [
    '# JIZURA 语音识别模型下载与导入说明',
    '',
    '> **重要：JIZURA 安装包（Windows `.exe` 安装包与 Android `.apk`）一律不附带模型权重。**',
    '> 如果要使用「语音识别字幕」，请按自己的设备从下方分包或网盘链接下载对应的 `.zip` 模型包，下载一次即可长期使用，软件升级不会删除已安装的模型。',
    '',
    '## 一、我该下载哪一个包？',
    '',
    '| 文件名 | 用途 | 适用平台 | 大小 | SHA256 |',
    '| --- | --- | --- | ---: | --- |',
    ...results.map((r) => `| \`${r.fileName}\` | ${r.def.title} | ${r.def.platforms} | ${formatMb(r.zipBytes)}（${r.zipBytes} 字节） | \`${r.zipSha256}\` |`),
    '',
    '**选择建议：**',
    '- **安卓手机用户 / 电脑端想先快速用起来**：只下载 `JIZURA-Model-Mobile-SenseVoice.zip` 即可（约 228 MB）。',
    '- **Windows 电脑端追求更高识别准确率**：下载 `JIZURA-Model-Mobile-SenseVoice.zip` + `JIZURA-Model-PC-Whisper-LargeV3.zip`；如果音乐伴奏很重，再额外下载 `JIZURA-Model-Extra-Separation-VAD.zip`（人声分离 + VAD）。',
    '- 若网盘只提供 `JIZURA-Model-Full-Bundle.zip` 单个链接，Windows 电脑用户下载这一个包导入即可包含全部模型（手机用户不要下全量包，请下 Mobile-SenseVoice 小包）。',
    '- `SHA256SUMS.txt` 与上面表格中的校验值一致，可用于核对网盘下载后文件是否完整。',
    '',
    '## 二、Windows 电脑端导入方法',
    '',
    '### 方法一：软件内一键导入（推荐）',
    '1. 打开 JIZURA，点顶栏的 **「🎙 音频识别」**。',
    '2. 如果还没装模型，面板会显示 **「尚未安装语音模型（安装包不附带模型）」**，点击 **「📦 导入模型包 (.zip)…」**。',
    '3. 选中刚下载的 `.zip` 文件（不需要解压），软件会自动流式解压、核对每个文件的 SHA256，并把模型放到默认目录 `%APPDATA%\\JIZURA\\asr-models`。',
    '4. 导入了多个包时（例如先导入 SenseVoice、再导入 Whisper），逐个重复上述步骤即可——**导入 Whisper 包不会删除已经装好的 SenseVoice 或人声分离目录**。已经手动解压好的模型文件夹也可以点「📁 导入已解压模型文件夹…」直接导入。',
    '5. 导入完成后直接选择音频/视频开始识别。所有识别均在本地离线运行，不上传音频。',
    '',
    '### 方法二：手动解压到默认目录',
    '1. 把 zip 内的内容直接解压到（在资源管理器地址栏输入 `%APPDATA%\\JIZURA\\asr-models` 可直接打开）：',
    '   ```',
    '   %APPDATA%\\JIZURA\\asr-models\\',
    '   ├─ sensevoice\\model.int8.onnx',
    '   ├─ sensevoice\\tokens.txt',
    '   ├─ whisper\\large-v3-encoder.int8.onnx   （下载了 Whisper 包才有）',
    '   ├─ whisper\\large-v3-decoder.int8.onnx',
    '   ├─ whisper\\large-v3-tokens.txt',
    '   ├─ separate\\htdemucs.onnx               （下载了附加包才有）',
    '   └─ vad\\silero_vad_v5.onnx',
    '   ```',
    '2. 重新打开「音频识别」窗口即可识别到。',
    '',
    '### 方法三：放到其它盘（节省 C 盘空间）',
    '把 zip 解压到任意文件夹（例如 `D:\\JIZURA-Models\\`），然后在「音频识别」面板点击 **「📁 指定模型文件夹…」** 选择该文件夹，软件会记住这个位置。',
    '',
    '## 三、Android 手机端导入方法',
    '',
    '1. 在手机上通过网盘 App 或浏览器下载 **`JIZURA-Model-Mobile-SenseVoice.zip`**（手机端只需要这一个包）。',
    '2. 打开 JIZURA 安卓版 → 进入底部 **「歌词」** 页 → 找到「语音识别字幕」区域。',
    '3. 点击旁边的 **「导入模型包」** 按钮（或者直接点「语音识别字幕」，在未安装模型时会弹出引导框，确认后自动打开导入），在系统文件选择器里选中刚下载的 zip。',
    '4. 等待进度条走完并提示导入成功。之后点 **「语音识别字幕」** 即可选择音频开始离线识别。',
    '5. 如果已经在电脑上解压出了 `model.int8.onnx` 和 `tokens.txt`，也可以把这两个文件拷进手机同一个文件夹，点 **「导入模型文件夹」** 选择该目录导入。',
    '6. 模型查看与清理：点 **「模型状态/管理」** 可查看已安装状态和占用空间，不需要时可在确认后 **删除模型释放空间**（删除不影响歌词编辑、导出等其它功能）。',
    '',
    '## 四、开源模型来源与许可证说明',
    '',
    '本模型包内的权重文件均来自公开开源项目，JIZURA 仅做收集、按平台拆分与完整性打包，未修改模型权重内容。各模型的权利归原作者所有，许可证以各原项目发布页为准：',
    '',
    '- **SenseVoice（`sensevoice/`）**',
    '  - 原项目：[FunAudioLLM/SenseVoice](https://github.com/FunAudioLLM/SenseVoice)（SenseVoiceSmall）',
    '  - ONNX 转换版发布：[k2-fsa/sherpa-onnx releases (asr-models)](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)',
    '- **Whisper large-v3（`whisper/`）**',
    '  - 原项目：[openai/whisper](https://github.com/openai/whisper)（large-v3，代码与权重均为 MIT License）',
    '  - ONNX int8 转换版发布：[k2-fsa/sherpa-onnx releases (asr-models)](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)',
    '- **Demucs 人声分离（`separate/htdemucs.onnx`）**',
    '  - 原项目：[facebookresearch/demucs](https://github.com/facebookresearch/demucs)',
    '- **Silero VAD（`vad/silero_vad_v5.onnx`）**',
    '  - 原项目：[snakers4/silero-vad](https://github.com/snakers4/silero-vad)（MIT License）',
    '- **推理运行时 sherpa-onnx**',
    '  - [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（Apache-2.0 License）',
    '- **FFmpeg**（Windows 运行组件附带）',
    '  - https://ffmpeg.org/ （GPL/LGPL）',
    '',
    '## 五、常见问题',
    '',
    '- **导入时提示 SHA256 校验失败？** 说明 zip 下载不完整或网盘转存损坏，请核对本页表格中的 SHA256（或用 `certutil -hashfile 文件名.zip SHA256` 在 Windows 上核对），重新下载完整文件后再导入；校验失败不会破坏已经装好的旧模型。',
    '- **升级 JIZURA 后还要重新下载模型吗？** 不用。模型存放在用户数据目录 `%APPDATA%\\JIZURA\\asr-models`（Windows）或 App 私有目录（Android），不随安装包覆盖。',
    '',
    `_生成版本：JIZURA ${version}（本说明由 scripts/pack-models.mjs 自动生成，不包含任何本地机器路径）_`,
    ''
  ];
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) { printHelp(); return; }

  fs.mkdirSync(opts.out, { recursive: true });
  const version = readPackageVersion();
  const order = BUNDLE_ORDER.filter((id) => opts.bundles.includes(id));
  if (!order.length) throw new Error('未指定任何分包');

  console.log('== JIZURA 独立模型分包工具（纯 Node 流式 ZIP） ==');
  console.log('源目录：' + opts.src);
  console.log('输出目录：' + opts.out);
  console.log('版本号：' + version);

  const results = [];
  const t0 = Date.now();
  for (const id of order) {
    const def = BUNDLE_DEFS[id];
    console.log('\n[分包] ' + def.zipName);
    results.push(await createBundleZip(def, opts.src, opts.out, version, opts.deflate, { prefix: opts.prefix }));
  }

  const sums = results.map((r) => `${r.zipSha256}  ${r.fileName}`).join('\n') + '\n';
  fs.writeFileSync(path.join(opts.out, 'SHA256SUMS.txt'), sums, 'utf8');
  const doc = buildDownloadDoc(results, version);
  fs.writeFileSync(path.join(opts.out, '模型下载说明.md'), doc, 'utf8');

  console.log('\n完成（耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's）：');
  for (const r of results) {
    console.log(`  ${r.fileName}  ${formatMb(r.zipBytes)}  sha256=${r.zipSha256}`);
  }
  return results;
}

export { BUNDLE_DEFS, BUNDLE_ORDER, parseArgs, crc32Update, hashAndCrc32File, buildDownloadDoc };

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  main().catch((e) => {
    console.error('✗ 分包失败：' + ((e && e.message) || String(e)));
    process.exitCode = 1;
  });
}
