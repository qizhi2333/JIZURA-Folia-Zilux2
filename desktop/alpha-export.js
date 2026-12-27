/* desktop/alpha-export.js — 透明导出编码服务（WebM VP9 Alpha / MOV QuickTime RLE / MOV ProRes 4444） */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ipcMain, dialog, shell, BrowserWindow } = require('electron');

function ffmpegPath() {
  if (process.env.JIZURA_FFMPEG) return process.env.JIZURA_FFMPEG;
  if (process.resourcesPath) {
    const p = path.join(process.resourcesPath, 'asr', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (fs.existsSync(p)) return p;
  }
  const dev = path.resolve(__dirname, '..', '.build-tools', 'asr', 'ffmpeg.exe');
  if (fs.existsSync(dev)) return dev;
  return 'ffmpeg';
}

function safeDir() {
  const ipcFile = (() => { try { return require('./ipc-file'); } catch (e) { return null; } })();
  if (ipcFile && ipcFile.safeDefaultDir) return ipcFile.safeDefaultDir();
  try { return app.getPath('downloads'); } catch (e) {}
  try { return app.getPath('temp'); } catch (e) {}
  return os.tmpdir();
}

let session = null;

function cleanup() {
  if (session) {
    const s = session; session = null;
    try { if (s.proc && !s.proc.killed) s.proc.kill(); } catch (e) {}
    try { if (s.audioPath && fs.existsSync(s.audioPath)) fs.unlinkSync(s.audioPath); } catch (e) {}
    try { if (s.tmpOut && fs.existsSync(s.tmpOut)) fs.unlinkSync(s.tmpOut); } catch (e) {}
  }
}

function register(mainWin) {
  ipcMain.handle('alpha-export:start', async (_evt, opts) => {
    cleanup();
    const format = opts.format || 'webm-vp9';
    const w = Math.max(16, Math.round(opts.width || 1280));
    const h = Math.max(16, Math.round(opts.height || 720));
    const fps = Math.max(1, Math.min(120, Math.round(opts.fps || 30)));
    const ext = format.indexOf('mov') === 0 ? '.mov' : '.webm';
    const dir = path.join(os.tmpdir(), 'jizura-alpha-' + crypto.randomBytes(4).toString('hex'));
    fs.mkdirSync(dir, { recursive: true });
    const tmpOut = path.join(dir, 'out' + ext);
    let audioPath = null;
    if (opts.audioWav && opts.audioWav.byteLength > 44) {
      audioPath = path.join(dir, 'audio.wav');
      fs.writeFileSync(audioPath, Buffer.from(opts.audioWav));
    }

    const args = [
      '-hide_banner', '-y',
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0',
    ];
    if (audioPath) {
      if (opts.t0) args.push('-ss', String(opts.t0));
      args.push('-i', audioPath);
    }
    args.push('-map', '0:v:0');
    if (audioPath) args.push('-map', '1:a:0?');

    if (format === 'mov-prores') {
      args.push('-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0');
      if (audioPath) args.push('-c:a', 'pcm_s16le');
    } else if (format === 'mov-qtrle') {
      args.push('-c:v', 'qtrle', '-pix_fmt', 'argb');
      if (audioPath) args.push('-c:a', 'pcm_s16le');
    } else {
      // webm-vp9 with alpha
      args.push('-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', String(opts.crf || 24), '-row-mt', '1', '-threads', '4', '-auto-alt-ref', '0', '-lag-in-frames', '0');
      if (audioPath) args.push('-c:a', 'libopus', '-b:a', '192k');
    }
    args.push('-shortest', tmpOut);

    const proc = spawn(ffmpegPath(), args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let errBuf = '';
    proc.stderr.on('data', (d) => { errBuf = (errBuf + d.toString('utf8')).slice(-4000); });
    const closed = new Promise((resolve) => {
      proc.on('close', (code) => resolve({ code, stderr: errBuf }));
      proc.on('error', (err) => resolve({ code: -1, stderr: String(err && err.message || err) }));
    });
    session = { proc, closed, tmpOut, audioPath, dir, format, w, h };
    return { ok: true, width: w, height: h, format, ext };
  });

  ipcMain.handle('alpha-export:write', async (_evt, bytes) => {
    if (!session || !session.proc.stdin.writable) return { ok: false, error: '透明编码会话未启动' };
    try {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength || bytes.length);
      if (!session.proc.stdin.write(buf)) {
        await new Promise((res) => session.proc.stdin.once('drain', res));
      }
      return { ok: true };
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });

  ipcMain.handle('alpha-export:finish', async () => {
    if (!session) return { ok: false, error: '无进行中的编码会话' };
    const s = session;
    try { s.proc.stdin.end(); } catch (e) {}
    const res = await s.closed;
    session = null;
    if (res.code !== 0) {
      try { fs.rmSync(s.dir, { recursive: true, force: true }); } catch (e) {}
      return { ok: false, error: 'ffmpeg 编码失败（退出码 ' + res.code + '）：' + String(res.stderr || '').slice(-600) };
    }
    return { ok: true, tmpPath: s.tmpOut, size: fs.statSync(s.tmpOut).size, dir: s.dir };
  });

  ipcMain.handle('alpha-export:cancel', async () => {
    const s = session; session = null;
    if (s) {
      try { s.proc.kill(); } catch (e) {}
      try { await s.closed; } catch (e) {}
      try { fs.rmSync(s.dir, { recursive: true, force: true }); } catch (e) {}
    }
    return { ok: true };
  });

  ipcMain.handle('alpha-export:save-as', async (_evt, payload) => {
    const { tmpPath, suggestedName, ext } = payload || {};
    if (!tmpPath || !fs.existsSync(tmpPath)) return 'missing';
    const cleanName = String(suggestedName || ('jizura_alpha' + (ext || '.webm'))).replace(/[\\/:*?"<>|]+/g, '_');
    let target;
    try {
      const win = BrowserWindow.getFocusedWindow();
      let r = null;
      try {
        r = await dialog.showSaveDialog(win, {
          title: '保存透明视频',
          defaultPath: path.join(safeDir(), cleanName),
          filters: [{ name: ext === '.mov' ? 'MOV 透明视频' : 'WebM 透明视频', extensions: [String(ext || '.webm').replace('.', '')] }],
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        });
      } catch (e) { r = null; }
      if (r && r.canceled) { return 'declined'; }
      target = (r && r.filePath) ? r.filePath : path.join(safeDir(), cleanName);
    } catch (e) {
      target = path.join(safeDir(), cleanName);
    }
    try {
      await fs.promises.copyFile(tmpPath, target);
      try { shell.showItemInFolder(target); } catch (e) {}
      return { path: target };
    } catch (e) { return 'error: ' + String(e && e.message || e); }
  });
}

module.exports = { register };
