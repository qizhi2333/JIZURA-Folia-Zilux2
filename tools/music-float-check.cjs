'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
const appProtocol = require(path.join(ROOT, 'desktop', 'app-protocol'));
appProtocol.registerScheme();
app.setPath('userData', path.join(os.tmpdir(), 'jizura-mus-tl-' + Date.now()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await app.whenReady();
  appProtocol.handle(ROOT);
  try { const music = require(path.join(ROOT, 'desktop', 'music.js')); if (music.register) music.register(); } catch (e) {}
  const ntFloat = require(path.join(ROOT, 'desktop', 'nt-float.js'));
  const win = new BrowserWindow({ show: true, width: 1440, height: 920, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  ntFloat.attach(win, { fileProtocol: false });
  await win.loadURL(appProtocol.urlFor('desktop/renderer/index.html', ''));
  await sleep(3600);
  // Use music search + direct UI import via NTMUSIC internal if exposed, else simulate its timeline mutation shape
  const r = await win.webContents.executeJavaScript(`(async () => {
    const out = {}, A = window.JIZURA_APP, NT = window.NT;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // Create a real AudioBuffer (sine) as if music fetch decoded it
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const sr = ctx.sampleRate, dur = 24, buf = ctx.createBuffer(2, Math.floor(sr * dur), sr);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = 0.6 * Math.sin(2 * Math.PI * 220 * (i / sr)) * (0.5 + 0.5 * Math.sin(i / sr * 0.8));
    A.state.audioSources = A.state.audioSources || {};
    A.state.audioSources['test-online'] = { buffer: buf, duration: dur, name: '测试在线歌曲' };
    // Build doc like music-ui does
    let d = A.state.timeline;
    d = NT.removeClips(d, d.clips.map(c => c.id));
    const ar = NT.addClip(d, { trackId: d.tracks[0].id, kind: 'audio', name: '测试在线歌曲', start: 0, end: dur, sourceStart: 0, sourceDuration: dur, gain: 1, audioId: 'test-online', source: { type: 'online' } });
    d = ar.doc;
    const rows = ['[00:01.00]女娲娘娘手一抖','[00:02.43]女娲娘娘手一抖','[00:04.50]捏了个凡夫不入流','[00:06.21]月老见我直摆手','[00:08.55]财神见我摇摇头'];
    rows.forEach((s, i) => {
      const st = parseFloat(s.slice(1, 8).split(':')[1]) + parseInt(s.slice(1, 8).split(':')[0]) * 60;
      const en = i + 1 < rows.length ? (i + 1) * 2.4 : st + 3;
      const r2 = NT.addClip(d, { trackId: d.tracks[2].id, kind: 'lyric', name: '歌词', start: st, end: en, sourceStart: st, sourceDuration: en - st, text: s.slice(9), lineKey: 'music-test-' + i, seed: 1000 + i * 37 });
      if (r2.doc) d = r2.doc;
    });
    A.actions.ntSetDoc(d, { autosave: false });
    await sleep(400);
    const comp = window.JZ_TIMELINE_API.rebuildAudio(A.state, ctx);
    window.NT_FLOAT_BRIDGE.pushSnapshot();
    out.main = { audioClips: NT.audioClipsOf(A.state.timeline).length, lyricClips: NT.lyricClipsOf(A.state.timeline).length, peaksLen: (A.state.audioComposed && A.state.audioComposed.peaks || []).length };
    await window.jzNative.ntFloat.open('timeline');
    return out;
  })()`);
  await sleep(2500);
  await win.webContents.executeJavaScript('window.NT_FLOAT_BRIDGE.pushSnapshot()');
  await sleep(500);
  const tlWin = BrowserWindow.getAllWindows().find(w => w.getURL().includes('nt-float.html') && w.getURL().includes('timeline'));
  let tl = null;
  if (tlWin) {
    tl = await tlWin.webContents.executeJavaScript(`({
      audioClips: document.querySelectorAll('.nt-clip.kind-audio').length,
      lyricClips: document.querySelectorAll('.nt-clip.kind-lyric').length,
      derivedPresets: document.querySelectorAll('.nt-clip.kind-preset.derived').length,
      waveCanvas: !!document.querySelector('canvas.nt-lane-wave'),
      firstPresetLabel: (document.querySelector('.nt-clip.kind-preset.derived .nt-clip-label') || {}).textContent || '',
      projectMode: window.JIZURA_APP.state.project.mode
    })`);
    fs.writeFileSync(path.join(ROOT, 'tools', '.bugfix-shots', '04-float-after-music.png'), (await tlWin.capturePage()).toPNG());
  }
  fs.writeFileSync(path.join(ROOT, 'tools', 'music-timeline-float-result.json'), JSON.stringify({ main: r.main, tl }, null, 2));
  console.log('MUSIC_FLOAT_RESULT ' + JSON.stringify({ main: r.main, tl }));
  process.kill(process.pid, 'SIGKILL');
})();
setTimeout(() => { console.log('TIMEOUT'); process.kill(process.pid, 'SIGKILL'); }, 60000);
