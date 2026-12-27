// tools/ui-theme-shots.cjs — 启动桌面 renderer，注入示例工程，分别截取深色 / 浅色主题截图
// 用法：node tools/ui-theme-shots.cjs [outDir]
const { app, BrowserWindow } = require('electron');
const path = require('node:path'); const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || path.join(ROOT, 'tools', '.ui-shots');

const SEED = `(() => {
  const A = window.JIZURA_APP, NT = window.NT;
  if (!A || !A.state || !A.state.project) return 'no-app';
  const p = A.state.project;
  p.title = 'Night Drive'; p.artist = 'Sample'; p.style = 'noir'; p.seed = 42;
  p.lyrics = '[00:00.80]Hold the line beneath the city lights\\n[00:04.10]Every heartbeat keeps the fire alive\\n[00:08.30]Run with me until the morning arrives\\n[00:12.70]We are never really out of time';
  A.state.timeline = null; A.state.plan = null;
  A.actions.replan();
  try {
    const d = A.state.timeline;
    let d2 = NT.addTrack(d, 'overlay').doc; d2 = NT.addTrack(d2, 'effect').doc;
    d2 = NT.addClip(d2, { trackId: d2.tracks[1].id, kind: 'preset', start: 4.10, end: 8.30, preset: { engine: 'folia', id: 'sonnet', palette: 'nocturne' }, seed: 999 }).doc;
    d2 = NT.addClip(d2, { trackId: d2.tracks[3].id, kind: 'overlay', start: 0.8, end: 4.0, preset: { engine: 'native', id: 'noir' }, label: '叠加·霓虹', seed: 555 }).doc;
    d2 = NT.addClip(d2, { trackId: d2.tracks[4].id, kind: 'effect', start: 8.3, end: 12.7, preset: { engine: 'native', id: 'glitch' }, label: '效果·故障', seed: 777 }).doc;
    A.actions.ntSetDoc(d2, { autosave: false });
    if (window.NTUI && NTUI.ui) { NTUI.ui.lastSel = NT.lyricClipsOf(d2)[1].id; NTUI.ui.sel[NTUI.ui.lastSel] = true; NTUI.renderAll(); }
  } catch (e) { return 'seed-tl: ' + e.message; }
  A.actions.seek(4.6);
  return 'ok';
})()`;

const PROBE = `(() => {
  const cs = (el, p) => el ? getComputedStyle(el)[p] : null;
  const bar = document.querySelector('.bar');
  const work = document.querySelector('.work');
  const left = document.querySelector('.col-left');
  const btn = document.getElementById('btnTheme');
  const dock = document.getElementById('ntDock');
  const tab = document.querySelector('.tabs button[aria-selected="true"]');
  return JSON.stringify({
    theme: document.documentElement.getAttribute('data-theme'),
    jzTheme: typeof window.JZ_THEME === 'object' && window.JZ_THEME ? window.JZ_THEME.accent : null,
    bodyBg: cs(document.body, 'backgroundColor'),
    bodyColor: cs(document.body, 'color'),
    barBg: cs(bar, 'backgroundColor'),
    barRadius: cs(bar, 'borderRadius'),
    barOverflowX: cs(bar, 'overflowX'),
    workGap: cs(work, 'gap'),
    workPad: cs(work, 'padding'),
    leftRadius: cs(left, 'borderRadius'),
    leftBg: cs(left, 'backgroundColor'),
    tabBg: cs(tab, 'backgroundColor'),
    tabRadius: cs(tab, 'borderRadius'),
    btnRadius: cs(btn, 'borderRadius'),
    btnExists: !!btn,
    dockBg: cs(dock, 'backgroundColor'),
    sheets: [...document.styleSheets].map(s => { let n = -1; try { n = s.cssRules.length; } catch (e) { n = -2; } return (s.href || 'inline').split('/').pop() + ':' + n; }),
    hOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  });
})()`;

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({ show: true, width: 1600, height: 980, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false } });
  const logs = [];
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) logs.push(String(message).slice(0, 300)); });
  win.webContents.on('page-error', (e) => logs.push('pageerror: ' + String(e && e.message || e).slice(0, 300)));
  await win.loadFile(path.join(ROOT, 'desktop', 'renderer', 'index.html'));
  await new Promise(r => setTimeout(r, 3000));
  const seed = await win.webContents.executeJavaScript(SEED).catch(e => 'seed-err: ' + e.message);
  await new Promise(r => setTimeout(r, 1500));

  const report = { seed, shots: [] };
  for (const theme of ['dark', 'light']) {
    await win.webContents.executeJavaScript(`window.JZ_THEME_API.set('${theme}')`).catch(e => logs.push('theme: ' + e.message));
    await new Promise(r => setTimeout(r, 900));
    // 隐藏窗口不会自动出帧：强制重绘两次，保证 capturePage 拿到的是新样式
    for (let i = 0; i < 3; i++) {
      try { win.webContents.invalidate(); } catch (e) { logs.push('invalidate: ' + e.message); }
      await new Promise(r => setTimeout(r, 250));
    }
    const probe = await win.webContents.executeJavaScript(PROBE).catch(e => 'probe-err: ' + e.message);
    const file = path.join(OUT, 'main-' + theme + '.png');
    fs.writeFileSync(file, (await win.capturePage()).toPNG());
    report.shots.push({ theme, file, probe });
  }

  // 简易模式 + 浅色
  await win.webContents.executeJavaScript(`(() => { const b = document.getElementById('modeEasy'); if (b) b.click(); })()`).catch(() => {});
  await new Promise(r => setTimeout(r, 900));
  fs.writeFileSync(path.join(OUT, 'easy-light.png'), (await win.capturePage()).toPNG());

  // 详细模式（pro）+ 浅色：看右栏标签页 / 风格网格 / 手法分组
  await win.webContents.executeJavaScript(`(() => { const b = document.getElementById('modePro'); if (b) b.click(); })()`).catch(() => {});
  await new Promise(r => setTimeout(r, 1200));
  fs.writeFileSync(path.join(OUT, 'pro-light.png'), (await win.capturePage()).toPNG());

  // 详细模式 + 深色 + 切到「导出」页
  await win.webContents.executeJavaScript(`window.JZ_THEME_API.set('dark')`).catch(() => {});
  await win.webContents.executeJavaScript(`(() => { const t = document.querySelector('.tabs button[data-tab="out"]'); if (t) t.click(); })()`).catch(() => {});
  await new Promise(r => setTimeout(r, 1200));
  fs.writeFileSync(path.join(OUT, 'pro-dark-out.png'), (await win.capturePage()).toPNG());

  report.logs = logs;
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log('UI_SHOTS_DONE ' + JSON.stringify({ out: OUT, seed, logs: logs.length }));
  await win.close(); process.exit(0);
});
setTimeout(() => { console.log('UI_SHOTS_TIMEOUT'); process.exit(4); }, 60000);
