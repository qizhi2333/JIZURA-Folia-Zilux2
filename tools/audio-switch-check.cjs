'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
const appProtocol = require(path.join(ROOT, 'desktop', 'app-protocol'));
appProtocol.registerScheme();
app.setPath('userData', path.join(os.tmpdir(), 'jizura-audio-test-' + Date.now()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await app.whenReady(); appProtocol.handle(ROOT);
  const win = new BrowserWindow({ show: true, width: 1360, height: 900, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  await win.loadURL(appProtocol.urlFor('desktop/renderer/index.html', ''));
  await sleep(3400);
  const res = await win.webContents.executeJavaScript(`(async()=>{
    const A = window.JIZURA_APP, NT = window.NT, s = A.state, r = {};
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const ctx = window.AP.ctx || new (window.AudioContext || window.webkitAudioContext)();
    function makeToneBuf(freq, dur) {
      const sr = ctx.sampleRate, buf = ctx.createBuffer(1, Math.floor(sr * dur), sr), ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = 0.5 * Math.sin(2 * Math.PI * freq * (i / sr));
      return buf;
    }
    function sigOf(buf) { const d = buf.getChannelData(0); let sum = 0; for (let i = 1000; i < Math.min(d.length, 90000); i++) sum += d[i]; return sum; }
    // Simulate first music import (220 Hz)
    s.audioSources = { 'music-1': { buffer: makeToneBuf(220, 30), duration: 30, name: '第一首' } };
    s.audioOriginal = { buffer: s.audioSources['music-1'].buffer, duration: 30 };
    s.__ntOrigSaved = true;
    let d = A.state.timeline;
    d = NT.removeClips(d, d.clips.filter(c => c.kind === 'audio').map(c => c.id));
    d = NT.addClip(d, { trackId: d.tracks[0].id, kind: 'audio', name: '第一首', start: 0, end: 30, sourceStart: 0, audioId: 'music-1' }).doc;
    A.actions.ntSetDoc(d, { autosave: false });
    A.actions.loadLrc('[00:01.00]第一首歌词');
    await sleep(300);
    // Import SECOND song via exact music-ui assignment path (simulate)
    const b2 = makeToneBuf(880, 40);
    s.audioSources = { 'music-2': { buffer: b2, duration: 40, name: '第二首' } };
    // old code would NOT update s.audioOriginal here; test our FIXED logic by replicating what music-ui does OR test bridge robustness with musicSources:
    d = A.state.timeline;
    d = NT.removeClips(d, d.clips.filter(c => c.kind === 'audio').map(c => c.id));
    d = NT.addClip(d, { trackId: d.tracks[0].id, kind: 'audio', name: '第二首', start: 0, end: 40, sourceStart: 0, audioId: 'music-2' }).doc;
    A.actions.ntSetDoc(d, { autosave: false });
    A.actions.loadLrc('[00:01.00]第二首歌词');
    await sleep(300);
    const comp = window.JZ_TIMELINE_API.rebuildAudio(s, ctx);
    r.sigAfterSecondWithoutAudioOriginalUpdate = sigOf(s.audio.buffer);
    const s2Ref = sigOf(b2);
    r.b2Ref = s2Ref; r.sig2 = r.sigAfterSecondWithoutAudioOriginalUpdate;
    // Compare by correlating: compute correlation with b2 vs tone220
    const b1 = makeToneBuf(220, 40);
    function corr(aBuf, refBuf) { const a = aBuf.getChannelData(0), b = refBuf.getChannelData(0); let num=0, da=0, db=0; for(let i=1000;i<90000;i++){num+=a[i]*b[i]; da+=a[i]*a[i]; db+=b[i]*b[i];} return num/Math.sqrt(da*db); }
    r.corrWithFirst220 = corr(s.audio.buffer, b1);
    r.corrWithSecond880 = corr(s.audio.buffer, b2);
    // Now click omakase & shuffle and verify buffer still matches second song
    A.actions.omakase();
    await sleep(350);
    r.corrAfterOmakase_second = corr(s.audio.buffer, b2);
    A.actions.shuffle();
    await sleep(350);
    r.corrAfterShuffle_second = corr(s.audio.buffer, b2);
    r.audioName = s.project.audioName;
    return r;
  })()`);
  console.log('AUDIO_SWITCH_TEST ' + JSON.stringify(res));
  process.kill(process.pid, 'SIGKILL');
})();
setTimeout(() => { process.kill(process.pid, 'SIGKILL'); }, 60000);
