/* End-to-end renderer test (Electron): timeline edit flows + music import flow. Run with electron.exe. */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..');

(async () => {
  await app.whenReady();
  let music = null;
  try { music = require(path.join(ROOT, 'desktop', 'music.js')); music.register(); } catch (e) { console.log('music register error', e.message); }
  const win = new BrowserWindow({ show: false, width: 1360, height: 900, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  const logs = [];
  win.webContents.on('console-message', (_e, level, m) => { if (level >= 2) logs.push(String(m).slice(0, 200)); });
  await win.loadFile(path.join(ROOT, 'desktop', 'renderer', 'index.html'));
  await new Promise((r) => setTimeout(r, 2600));
  const res = await win.webContents.executeJavaScript(`(async () => {
    const out = {}, A = window.JIZURA_APP, NT = window.NT;
    try {
      out.initial = { tracks: A.state.timeline.tracks.length, clips: A.state.timeline.clips.length, planTL: !!(A.state.plan && A.state.plan.timeline) };
      let d = A.state.timeline;
      const r1 = NT.addTrack(d, 'overlay'); out.add4 = !!r1.doc;
      const r2 = NT.addTrack(r1.doc, 'effect'); out.add5 = !!r2.doc;
      const r3 = NT.addTrack(r2.doc, 'overlay'); out.add6Error = r3.error || '';
      A.actions.ntSetDoc(r2.doc, { autosave: false });
      out.tracksAfter = A.state.timeline.tracks.map((t) => t.kind);
      const lc = NT.lyricClipsOf(A.state.timeline);
      const target = lc.find((c) => (c.end - c.start) > 1.2) || lc[0];
      out.target = target ? { start: target.start, end: target.end, text: target.text } : null;
      A.actions.seek((target.start + target.end) / 2);
      window.NTUI.ui.sel = Object.create(null); window.NTUI.ui.sel[target.id] = true; window.NTUI.ui.lastSel = target.id;
      const beforeCount = A.state.timeline.clips.filter((c) => c.kind === 'lyric').length;
      document.getElementById('ntSplit').click();
      out.split = { lyricBefore: beforeCount, lyricAfter: A.state.timeline.clips.filter((c) => c.kind === 'lyric').length, selected: Object.keys(window.NTUI.ui.sel).length };
      const selIds = Object.keys(window.NTUI.ui.sel);
      const seedBefore = selIds.map((id) => NT.clip(A.state.timeline, id).seed);
      const otherBefore = JSON.stringify(A.state.timeline.clips.find((c) => c.kind === 'lyric' && selIds.indexOf(c.id) < 0) || null);
      document.getElementById('ntReroll').click();
      out.reroll = {
        seedsChanged: selIds.map((id, i) => NT.clip(A.state.timeline, id).seed !== seedBefore[i]),
        otherSame: JSON.stringify(A.state.timeline.clips.find((c) => c.kind === 'lyric' && selIds.indexOf(c.id) < 0) || null) === otherBefore,
        sections: A.state.plan.timeline.sections.length
      };
      document.getElementById('ntUndo').click();
      out.undoRestored = selIds.every((id, i) => NT.clip(A.state.timeline, id).seed === seedBefore[i]);
      const beforeDel = A.state.timeline.clips.length;
      document.getElementById('ntDel').click();
      out.deleteRemoved = beforeDel - A.state.timeline.clips.length;
      document.getElementById('ntUndo').click();
      window.NTMUSIC.open(); await new Promise((r) => setTimeout(r, 700));
      out.musicTabs = Array.from(document.querySelectorAll('#ntMusTabs .nt-music-tab')).map((x) => x.textContent.trim());
      document.getElementById('ntMusArtist').value = '陈奕迅'; document.getElementById('ntMusTitle').value = '富士山下'; document.getElementById('ntMusGo').click();
      for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 300)); if (window.NTMUSIC.state.candidates.length) break; }
      out.musicCandidates = window.NTMUSIC.state.candidates.length;
      if (out.musicCandidates) {
        document.querySelector('#ntMusCandidates .nt-candidate').click();
        for (let i = 0; i < 25; i++) { await new Promise((r) => setTimeout(r, 250)); if (window.NTMUSIC.state.lyrics) break; }
        const L = window.NTMUSIC.state.lyrics;
        out.lyricOk = !!(L && L.ok); out.lrcLen = L ? (L.lrc || '').length : 0;
        const parsed = window.NTMUSIC.parseLrc(L ? L.lrc : '');
        out.parsedLines = parsed.lines.length; out.firstLine = parsed.lines[0] && parsed.lines[0].text;
        const before = A.state.timeline.clips.filter((c) => c.kind === 'audio').length;
        document.getElementById('ntMusImport').click();
        for (let i = 0; i < 70; i++) { await new Promise((r) => setTimeout(r, 400)); if (!window.NTMUSIC.state.importing) break; }
        const d2 = A.state.timeline;
        out.imported = { audioBefore: before, audioAfter: d2.clips.filter((c) => c.kind === 'audio').length, lyricAfter: d2.clips.filter((c) => c.kind === 'lyric').length, hint: document.getElementById('ntMusHint').textContent.slice(0, 140), planSections: A.state.plan.timeline ? A.state.plan.timeline.sections.length : -1 };
      }
    } catch (e) { out.err = String((e && e.stack) || e); }
    return out;
  })()`).catch((e) => ({ evalErr: String(e) }));
  console.log(JSON.stringify(res, null, 1));
  fs.writeFileSync(path.join(ROOT, 'tools', 'nt-e2e-result.json'), JSON.stringify({ res, logs: logs.slice(0, 8) }, null, 1));
  await win.close();
  process.exit(0);
})();
setTimeout(() => process.exit(4), 100000);
