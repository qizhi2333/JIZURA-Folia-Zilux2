/* tools/bugfix-e2e.cjs — 运行方式：node_modules/electron/dist/electron.exe tools/bugfix-e2e.cjs --no-sandbox */
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
const appProtocol = require(path.join(ROOT, 'desktop', 'app-protocol'));
appProtocol.registerScheme();

const OUT_DIR = path.join(ROOT, 'tools', '.bugfix-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  app.setPath('userData', path.join(os.tmpdir(), 'jizura-bugfix-test-' + Date.now()));
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  await app.whenReady();
  appProtocol.handle(ROOT);
  const ntFloat = require(path.join(ROOT, 'desktop', 'nt-float.js'));
  const foliaOrig = require(path.join(ROOT, 'desktop', 'folia-orig.js'));
  await foliaOrig.register();
  try { const mus = require(path.join(ROOT, 'desktop', 'music.js')); if (mus && mus.register) mus.register(); } catch (e) { console.log('music reg err', e.message); }
  const win = new BrowserWindow({
    show: true, width: 1440, height: 920, backgroundColor: '#14161b',
    webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, webSecurity: true }
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  ntFloat.attach(win, { fileProtocol: false });
  await win.loadURL(appProtocol.urlFor('desktop/renderer/index.html', ''));
  await sleep(3600);
  const report = { checks: {}, errors: [] };
  const assert = (k, v, extra) => { report.checks[k] = !!v; if (!v) report.errors.push(k + (extra ? ': ' + JSON.stringify(extra).slice(0, 240) : '')); };
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) report.errors.push('console: ' + String(m).slice(0, 200)); });

  // 准备测试歌词
  await win.webContents.executeJavaScript(`(async () => {
    const A = window.JIZURA_APP;
    A.actions.loadLrc('[00:01.00]第一句星星点灯\\n[00:03.50]第二句月亮伴我行\\n[00:06.00]第三句风吹过山岗\\n[00:09.00]第四句梦回到故乡');
    await new Promise(r => setTimeout(r, 500));
    return true;
  })()`);

  // 1. 歌词同步：文本框改词 / 删行 / 清空 / 旧版行内编辑 → 时间轴
  const r1 = await win.webContents.executeJavaScript(`(async () => {
    const out = {}, A = window.JIZURA_APP, NT = window.NT, doc = document;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const cnt = () => NT.lyricClipsOf(A.state.timeline).length;
    out.startCount = cnt();
    // 1a. 左侧文本框改词（模拟 input 防抖 260ms）
    const ta = doc.getElementById('lyrics');
    ta.value = '[00:01.00]改了的第一句\\n[00:03.50]第二句月亮伴我行\\n[00:06.00]第三句风吹过山岗';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(600);
    out.afterTextEdit = NT.lyricClipsOf(A.state.timeline).map(c => c.text);
    out.planLines = (A.state.plan.lines || []).map(l => l.text);
    // 1b. 在时间轴删除一个歌词块 → 文本框同步删行
    const first = NT.lyricClipsOf(A.state.timeline)[0];
    A.actions.ntSetDoc(NT.removeClips(A.state.timeline, [first.id]), { autosave: false });
    await sleep(200);
    out.lyricsBoxAfterClipDelete = A.state.project.lyrics;
    out.clipCountAfterClipDelete = cnt();
    // 1c. 检查器改文本（模拟 change）
    window.NTUI.ui.sel = Object.create(null); window.NTUI.ui.sel[NT.lyricClipsOf(A.state.timeline)[0].id] = true; window.NTUI.ui.lastSel = NT.lyricClipsOf(A.state.timeline)[0].id;
    window.NTUI.renderAll();
    const inp = doc.querySelector('#ntInspBody textarea[data-k="text"]');
    out.inspectorTextareaFound = !!inp;
    if (inp) {
      inp.value = '检查器改的词'; inp.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(200);
    }
    out.lyricsAfterInspEdit = A.state.project.lyrics;
    // 1d. 旧版行列表开关 + 内容更新 + 行内双击编辑
    const btn = doc.getElementById('btnNtLegacyLines');
    out.legacyBtnFound = !!btn;
    btn && btn.click();
    await sleep(200);
    const ol = doc.getElementById('lineList');
    out.legacyExpanded = !ol.closest('.sec').classList.contains('nt-legacy-collapsed');
    out.legacyLiCount = ol ? ol.querySelectorAll('li.ln').length : 0;
    out.legacyTexts = ol ? Array.from(ol.querySelectorAll('li .txt')).map(x => x.textContent.trim()) : [];
    const rect = ol.getBoundingClientRect();
    out.legacyVisibleRect = { w: rect.width, h: rect.height };
    // 再次点击折叠
    btn.click(); await sleep(80);
    out.legacyCollapsedAgain = ol.closest('.sec').classList.contains('nt-legacy-collapsed');
    btn.click(); await sleep(80);
    // 1e. 清空歌词 → 时间轴歌词块同步消失
    A.actions.clearLyrics();
    await sleep(250);
    out.afterClearLyrics = { clipCount: cnt(), lyrics: A.state.project.lyrics, planLines: (A.state.plan.lines || []).length, liCount: ol.querySelectorAll('li.ln').length };
    return out;
  })()`);
  report.r1 = r1;
  assert('lyrics_sync_text_to_clips', Array.isArray(r1.afterTextEdit) && r1.afterTextEdit[0] === '改了的第一句' && r1.afterTextEdit.length === 3, r1.afterTextEdit);
  assert('lyrics_sync_delete_clip_removes_line', r1.clipCountAfterClipDelete === 2 && !String(r1.lyricsBoxAfterClipDelete).includes('改了的第一句'), r1.lyricsBoxAfterClipDelete);
  assert('lyrics_sync_inspector_edit_to_box', String(r1.lyricsAfterInspEdit).includes('检查器改的词'), r1.lyricsAfterInspEdit);
  assert('legacy_list_opens_with_rows', r1.legacyBtnFound && r1.legacyExpanded && r1.legacyLiCount >= 2 && r1.legacyVisibleRect.h > 50, r1.legacyVisibleRect);
  assert('legacy_list_collapses_again', r1.legacyCollapsedAgain);
  assert('clear_lyrics_removes_clips_and_lines', r1.afterClearLyrics && r1.afterClearLyrics.clipCount === 0 && r1.afterClearLyrics.lyrics === '' && r1.afterClearLyrics.planLines === 0 && r1.afterClearLyrics.liCount === 0, r1.afterClearLyrics);

  // 2. 重抽歌词片段 / 音乐导入后不丢轨道，时间轴浮动
  const r2 = await win.webContents.executeJavaScript(`(async () => {
    const out = {}, A = window.JIZURA_APP, NT = window.NT;
    A.actions.loadLrc('[00:00.50]重抽测试第一句\\n[00:03.00]重抽测试第二句\\n[00:06.00]重抽测试第三句');
    await new Promise(r => setTimeout(r, 450));
    out.lcBefore = NT.lyricClipsOf(A.state.timeline).map(c => c.seed);
    window.NTUI.ui.sel = Object.create(null); window.NTUI.ui.sel[NT.lyricClipsOf(A.state.timeline)[1].id] = true; window.NTUI.ui.lastSel = NT.lyricClipsOf(A.state.timeline)[1].id;
    document.getElementById('ntReroll').click();
    await new Promise(r => setTimeout(r, 200));
    out.lcAfterReroll = NT.lyricClipsOf(A.state.timeline).map(c => c.seed);
    out.projectLyricsAfterReroll = A.state.project.lyrics;
    out.legacyTextsAfterReroll = (A.state.plan.lines || []).map(l => l.text);
    // 检查浮窗快照桥（手动推一次）
    window.NT_FLOAT_BRIDGE.pushSnapshot();
    return out;
  })()`);
  assert('reroll_keeps_lyrics_and_lines', r2.lcAfterReroll[1] !== r2.lcBefore[1] && r2.lcAfterReroll[0] === r2.lcBefore[0] && r2.projectLyricsAfterReroll.includes('重抽测试第二句'), r2.lcAfterReroll);

  // 3. 浮窗实测：打开时间轴浮窗，检查音轨、歌词块、预设派生块数量与快照字段
  await win.webContents.executeJavaScript(`window.jzNative.ntFloat.open('timeline')`);
  await sleep(1600);
  const allWins1 = BrowserWindow.getAllWindows().map(w => ({ id: w.id, url: w.getURL() }));
  report.winUrls = allWins1;
  const tlWin = BrowserWindow.getAllWindows().find(w => w.getURL().includes('nt-float.html') && w.getURL().includes('timeline'));
  if (tlWin) {
    await sleep(800);
    const tlRes = await tlWin.webContents.executeJavaScript(`({
      lanes: document.querySelectorAll('.nt-lane').length,
      lyricClips: document.querySelectorAll('.nt-clip.kind-lyric').length,
      derivedPresets: document.querySelectorAll('.nt-clip.kind-preset.derived').length,
      waveCanvas: !!document.querySelector('canvas.nt-lane-wave'),
      planSections: (window.JIZURA_APP.state.plan.timeline.sections || []).length,
      projectMode: window.JIZURA_APP.state.project.mode
    })`);
    report.tlFloat = tlRes;
    assert('float_timeline_shows_tracks_and_clips', tlRes.lanes >= 3 && tlRes.lyricClips >= 3, tlRes);
    assert('float_timeline_shows_derived_presets', tlRes.derivedPresets >= 3, tlRes);
    const shot1 = await win.capturePage(); fs.writeFileSync(path.join(OUT_DIR, '01-main-timeline-floated.png'), shot1.toPNG());
    const shot2 = await tlWin.capturePage(); fs.writeFileSync(path.join(OUT_DIR, '02-float-timeline.png'), shot2.toPNG());
    // 关闭时间轴浮窗 → 主窗口时间轴恢复
    await tlWin.close();
    await sleep(500);
  } else { assert('float_timeline_window_created', false); }

  // 4. 预览浮动：默认隐藏原预览 → 浮窗里点重新打开原预览
  const rPv = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('btnFloatPreview').click();
    await new Promise(r => setTimeout(r, 1200));
    const vp = document.getElementById('viewport');
    return { floatingClass: vp.classList.contains('nt-preview-floated-out'), display: getComputedStyle(vp).display, cardShown: !!document.getElementById('ntPvFloatCard') && getComputedStyle(document.getElementById('ntPvFloatCard')).display !== 'none' };
  })()`);
  report.pvFloatMain = rPv;
  assert('preview_hidden_in_main_when_floated', rPv.floatingClass && rPv.display === 'none' && rPv.cardShown, rPv);
  const pvWin = BrowserWindow.getAllWindows().find(w => w.getURL().includes('nt-float.html') && w.getURL().includes('preview'));
  assert('preview_float_window_created', !!pvWin);
  if (pvWin) {
    await sleep(600);
    const pvFrame = await pvWin.webContents.executeJavaScript(`({ shown: window.NT_FLOAT_VIEW && window.NT_FLOAT_VIEW.shown(), hasImgSrc: !!(document.getElementById('ntFloatImg') && document.getElementById('ntFloatImg').src.startsWith('data:image/')) })`);
    report.pvFrame = pvFrame;
    assert('preview_float_has_frames', pvFrame.shown && pvFrame.hasImgSrc, pvFrame);
    await pvWin.webContents.executeJavaScript(`document.getElementById('ntFloatReopenMainPv').click()`);
    await sleep(500);
    const afterReopen = await win.webContents.executeJavaScript(`({ keepOpen: document.getElementById('viewport').classList.contains('nt-preview-keep-open'), display: getComputedStyle(document.getElementById('viewport')).display })`);
    report.afterReopenMainPv = afterReopen;
    assert('reopen_main_preview_works', afterReopen.keepOpen && afterReopen.display !== 'none', afterReopen);
    await pvWin.close();
    await sleep(400);
  }

  // 5. Zilux2：10 个模式逐一渲染截图 + 独立随机 + 导出 MP4
  const rZ = await win.webContents.executeJavaScript(`(async () => {
    const out = { modes: [] }, A = window.JIZURA_APP, j = window.J;
    out.modesOrder = j.ZILUX2.ORDER.slice();
    A.actions.setRenderMode('zilux2');
    A.actions.setZilux2Mode('wenflash');
    await new Promise(r => setTimeout(r, 350));
    out.panelExists = !!document.getElementById('zilux2Panel');
    out.topRandomBtn = !!document.getElementById('btnZilux2Random');
    out.modeCards = document.querySelectorAll('#zilux2Modes .folia-mode').length;
    const origSeed = A.state.project.seed;
    document.getElementById('btnZilux2Random').click();
    await new Promise(r => setTimeout(r, 350));
    out.randomPicked = { mode: A.state.project.mode, zilux2Mode: A.state.project.zilux2Mode, origSeedUnchanged: A.state.project.seed === origSeed };
    out.hasZilux2InTerms = (document.getElementById('termsDlg').textContent || '').includes('KaFuuChino2006') && (document.getElementById('termsDlg').textContent || '').includes('Zilux2');
    return out;
  })()`);
  report.rZ = rZ;
  assert('zilux2_modes_10', rZ.modesOrder.length === 10, rZ.modesOrder);
  assert('zilux2_ui_and_random_button', rZ.panelExists && rZ.topRandomBtn && rZ.modeCards === 10 && rZ.randomPicked.mode === 'zilux2' && rZ.randomPicked.origSeedUnchanged, rZ);
  assert('zilux2_credits_in_terms', rZ.hasZilux2InTerms);

  // render each zilux2 mode at t=1.5 via offscreen canvas to PNG
  const modePngs = await win.webContents.executeJavaScript(`(async () => {
    const A = window.JIZURA_APP, j = window.J, Z = j.ZILUX2;
    const res = {};
    const R = new j.Renderer();
    for (const id of Z.ORDER) {
      const fake = Object.assign({}, A.state.project, { mode: 'zilux2', zilux2Mode: id, zilux2Params: Z.defaultParams(id), zilux2Seed: 12345, zilux2Palette: 'nocturne', title: '', artist: '', lyrics: '[00:00.20]女娲娘娘手一抖\\n[00:02.00]捏了个凡夫不入流\\n[00:04.00]月老见我直摆手' });
      const p = j.plan(fake, null); Z.attach(p, fake);
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360;
      j.ZILUX2.render(R, cv.getContext('2d'), p, 1.3, { scale: 0.5 });
      res[id] = cv.toDataURL('image/png');
    }
    return res;
  })()`);
  for (const [id, url] of Object.entries(modePngs)) {
    fs.writeFileSync(path.join(OUT_DIR, 'zilux2-' + id + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  }
  // Switch to zilux2 on main preview and screenshot
  await win.webContents.executeJavaScript(`(async () => { window.JIZURA_APP.actions.setZilux2Mode('flow'); await new Promise(r=>setTimeout(r,600)); })()`);
  const mainZShot = await win.capturePage(); fs.writeFileSync(path.join(OUT_DIR, '03-main-zilux2-flow.png'), mainZShot.toPNG());

  // MP4 export probe for Zilux2 (2 seconds, 320x180)
  const expRes = await win.webContents.executeJavaScript(`(async () => {
    try {
      const A = window.JIZURA_APP, j = window.J;
      const fake = Object.assign({}, A.state.project, { mode: 'zilux2', zilux2Mode: 'wenflash', zilux2Params: j.ZILUX2.defaultParams('wenflash'), zilux2Palette: 'nocturne', lyrics: '[00:00.10]测试导出第一句\\n[00:01.00]测试导出第二句', timing: Object.assign({}, A.state.project.timing, { bpm: 0, lineTimes: {0:0.1, 1:1.0} }), fps: 12, aspect: '16:9', includeAudio: false });
      const plan = j.plan(fake, null); j.ZILUX2.attach(plan, fake);
      plan.fps = 12;
      if (typeof j.exportMP4 === 'function') {
        const r = await j.exportMP4({ plan, project: fake, audio: null, range: { t0: 0, t1: 1.8 }, quality: 'low' });
        return { ok: !!(r && r.blob && r.blob.size > 1000), size: r && (r.size || (r.blob && r.blob.size)), codec: r && r.codec };
      }
      return { ok: false, reason: 'no j.exportMP4' };
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  })()`);
  report.exportProbe = expRes;

  // 6. 音乐平台导入链路（真实搜索 + 导入）后浮动时间轴音轨/预设轨检查
  const rMus = await win.webContents.executeJavaScript(`(async () => {
    const out = {};
    try {
      if (!window.jzNative || !window.jzNative.music) return { ok: false, reason: 'no music bridge' };
      const s = await window.jzNative.music.search({ provider: 'netease', query: '俗世妄想 女娲娘娘', limit: 5 });
      out.searchOk = !!(s && (s.ok !== false));
      const items = (s && (s.songs || s.results || s.items || (s.data && s.data.songs))) || [];
      out.count = items.length;
      let song = items[0];
      if (!song && window.NTMUSIC && typeof window.NTMUSIC.searchByText === 'function') { out.hasHelper = true; }
      // 若返回结构不同，使用 NTMUSIC 面板搜索接口形状
      if (!song) {
        // 直接调用底层 search 再检查原始 keys
        out.rawKeys = s ? Object.keys(s) : [];
      }
      out.firstTitle = song && (song.title || song.name);
      return out;
    } catch (e) { return { ok: false, err: String(e && e.message || e) }; }
  })()`);
  report.musicProbe = rMus;

  fs.writeFileSync(path.join(ROOT, 'tools', 'bugfix-e2e-result.json'), JSON.stringify(report, null, 2));
  console.log('BUGFIX_E2E_RESULT ' + JSON.stringify(report.checks));
  console.log('ERRORS ' + JSON.stringify(report.errors, null, 2));
  console.log('r1 ' + JSON.stringify(report.r1));
  console.log('tlFloat ' + JSON.stringify(report.tlFloat));
  console.log('exportProbe ' + JSON.stringify(report.exportProbe));
  process.kill(process.pid, 'SIGKILL');
})();
setTimeout(() => { console.log('E2E TIMEOUT'); process.kill(process.pid, 'SIGKILL'); }, 120000);

