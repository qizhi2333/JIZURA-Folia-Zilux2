'use strict';
/*
 * desktop/music/store.cjs
 * 会话存储：使用注入的 safeStorage（Electron safeStorage）加密后写入
 *   <userData>/music-session/<provider>.json
 * 纯 Node 可测：不 require electron，safeStorage 与 baseDir 由调用方注入。
 *
 * 文件格式（只有密文信封，无明文凭据）：
 *   { version: 1, provider: 'netease', scheme: 'safeStorage', blob: '<base64 ciphertext>', updatedAt: 1700000000000 }
 * 权限：目录/文件写入后尽力收紧为仅当前用户（POSIX chmod 700/600；Windows 用 icacls 去掉继承并只留当前用户）。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const STORE_VERSION = 1;
const PROVIDER_ID_RE = /^[a-z][a-z0-9_-]{0,31}$/;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  tightenPermissions(dir, true);
}

function tightenPermissions(target, isDir) {
  try {
    if (process.platform === 'win32') {
      // 去掉继承，只保留当前用户完全控制；/inheritance:r 移除继承 ACE，/grant:r 替换授权。
      const who = os.userInfo().username;
      const domain = process.env.USERDOMAIN;
      const principal = domain ? domain + '\\' + who : who;
      const args = ['/inheritance:r', '/grant:r', principal + ':F'];
      if (isDir) args.push('/T', '/grant:r', principal + ':(OI)(CI)F');
      execFileSync('icacls', [target].concat(args), { stdio: 'ignore', windowsHide: true });
    } else {
      fs.chmodSync(target, isDir ? 0o700 : 0o600);
    }
  } catch (e) {
    // 收紧权限失败不阻断会话保存；记录为 warn 由调用方决定是否日志
  }
}

function createSessionStore(options) {
  const opts = options || {};
  const safeStorage = opts.safeStorage;
  const baseDir = opts.baseDir || path.join(os.homedir(), '.music-session');
  const platform = opts.platform || process.platform;
  const logger = opts.logger || null;
  const now = opts.now || Date.now;

  function warn(event, extra) {
    if (logger && typeof logger.warn === 'function') {
      // 只写事件名与错误名，不写会话内容
      logger.warn('[MusicSession]', event, extra || '');
    }
  }

  function encryptionAvailable() {
    try {
      if (!safeStorage) return false;
      if (typeof safeStorage.isEncryptionAvailable === 'function') {
        return Boolean(safeStorage.isEncryptionAvailable());
      }
      // 假加密器（测试）没有 isEncryptionAvailable 时以可用论
      return typeof safeStorage.encryptString === 'function' && typeof safeStorage.decryptString === 'function';
    } catch (e) {
      return false;
    }
  }

  function filePath(providerId) {
    if (!PROVIDER_ID_RE.test(String(providerId || ''))) {
      throw new Error('invalid provider id');
    }
    return path.join(baseDir, providerId + '.json');
  }

  /**
   * 保存会话：先序列化再加密，只写密文信封。加密不可用或写入失败时返回 {saved:false}，
   * 不写明文文件；调用方可以退回仅内存。
   */
  function save(providerId, session) {
    const payload = JSON.stringify({ v: STORE_VERSION, provider: providerId, session: session || {} });
    if (!encryptionAvailable()) {
      return { saved: false, reason: 'encryption-unavailable' };
    }
    let cipher;
    try {
      cipher = safeStorage.encryptString(payload);
    } catch (e) {
      return { saved: false, reason: 'encrypt-failed' };
    }
    if (!cipher || !Buffer.isBuffer(cipher) || cipher.length === 0) {
      return { saved: false, reason: 'encrypt-empty' };
    }
    const file = filePath(providerId);
    try {
      ensureDir(baseDir);
      const envelope = JSON.stringify({
        version: STORE_VERSION,
        provider: providerId,
        scheme: 'safeStorage-' + platform,
        blob: cipher.toString('base64'),
        updatedAt: now(),
      });
      const tmp = file + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp';
      fs.writeFileSync(tmp, envelope, { encoding: 'utf8', mode: 0o600 });
      tightenPermissions(tmp, false);
      fs.renameSync(tmp, file);
      tightenPermissions(file, false);
      return { saved: true, path: file };
    } catch (e) {
      warn('save-failed', e && e.code ? e.code : 'write');
      try { if (fs.existsSync(file + '.tmp')) fs.unlinkSync(file + '.tmp'); } catch (e2) {}
      return { saved: false, reason: 'write-failed' };
    }
  }

  /**
   * 读取会话：无文件返回 { found:false }；文件损坏/解密失败返回 { found:false, corrupt:true } 并告警，
   * 不抛出、不打印密文或明文。
   */
  function load(providerId) {
    let file;
    try { file = filePath(providerId); } catch (e) { return { found: false }; }
    if (!fs.existsSync(file)) return { found: false };
    if (!encryptionAvailable()) return { found: false, unreadable: true, reason: 'encryption-unavailable' };
    try {
      const envelope = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!envelope || envelope.version !== STORE_VERSION || typeof envelope.blob !== 'string' || !envelope.blob) {
        warn('load-invalid-envelope', providerId);
        return { found: false, corrupt: true };
      }
      const plaintext = safeStorage.decryptString(Buffer.from(envelope.blob, 'base64'));
      const parsed = JSON.parse(plaintext);
      if (!parsed || parsed.v !== STORE_VERSION || typeof parsed.session !== 'object' || parsed.session === null) {
        warn('load-invalid-payload', providerId);
        return { found: false, corrupt: true };
      }
      return { found: true, session: parsed.session, updatedAt: envelope.updatedAt || 0 };
    } catch (e) {
      warn('load-failed', e && e.name ? e.name : 'decrypt');
      return { found: false, corrupt: true };
    }
  }

  function remove(providerId) {
    let file;
    try { file = filePath(providerId); } catch (e) { return { removed: false }; }
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return { removed: true };
    } catch (e) {
      warn('remove-failed', e && e.code ? e.code : 'unlink');
      return { removed: false };
    }
  }

  function exists(providerId) {
    try { return fs.existsSync(filePath(providerId)); } catch (e) { return false; }
  }

  return { save, load, remove, exists, encryptionAvailable, filePath, baseDir };
}

module.exports = { createSessionStore, STORE_VERSION, PROVIDER_ID_RE };
