// tools/nt-ui-screenshot.cjs — launch desktop renderer, seed a sample project, capture screenshot
const { app, BrowserWindow } = require('electron');
const path = require('node:path'); const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..');
const out = process.env.JZ_SHOT_OUT || path.join(ROOT, 'tools', 'nt-ui-shot.png');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1500, height: 950, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  const logs = [];
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) logs.push(String(message).slice(0, 300)); });
  await win.loadFile(path.join(ROOT, 'desktop', 'renderer', 'index.html'));
  await new Promise(r => setTimeout(r, 3000));
  await win.webContents.executeJavaScript(`(() => {
    const A = window.JIZURA_APP, NT = window.NT;
    const p = A.state.project;
    p.title = 'Night Drive'; p.artist = 'Sample'; p.style = 'noir'; p.seed = 42;
    p.lyrics = '[00:00.80]Hold the line beneath the city lights\\n[00:04.10]Every heartbeat keeps the fire alive\\n[00:08.30]Run with me until the morning arrives\\n[00:12.70]We are never really out of time';
    A.state.timeline = null; A.state.plan = null;
    A.actions.replan();
    // add a preset clip and an extra track to demo 5-track UI
    const d = A.state.timeline;
    let d2 = NT.addTrack(d, 'overlay').doc; d2 = NT.addTrack(d2, 'effect').doc;
    d2 = NT.addClip(d2, { trackId: d2.tracks[1].id, kind: 'preset', start: 4.10, end: 8.30, preset: { engine: 'folia', id: 'sonnet', palette: 'nocturne' }, seed: 999 }).doc;
    d2 = NT.addClip(d2, { trackId: d2.tracks[3].id, kind: 'overlay', start: 0.8, end: 4.0, preset: { engine: 'native', id: 'noir' }, label: '叠加·霓虹', seed: 555 }).doc;
    d2 = NT.addClip(d2, { trackId: d2.tracks[4].id, kind: 'effect', start: 8.3, end: 12.7, preset: { engine: 'native', id: 'glitch' }, label: '效果·故障', seed: 777 }).doc;
    A.actions.ntSetDoc(d2, { autosave: false });
    if (window.NTUI && NTUI.ui) { NTUI.ui.lastSel = NT.lyricClipsOf(d2)[1].id; NTUI.ui.sel[NTUI.ui.lastSel] = true; NTUI.renderAll(); }
    // seek into second lyric
    A.actions.seek(4.6);
    return 'ok';
  })()`).catch(e => logs.push('eval: ' + e.message));
  await new Promise(r => setTimeout(r, 1500));
  const img = await win.capturePage();
  fs.writeFileSync(out, img.toPNG());
  fs.writeFileSync(out.replace(/\.png$/, '.log.json'), JSON.stringify(logs));
  await win.close(); process.exit(0);
});
setTimeout(() => process.exit(4), 30000);
