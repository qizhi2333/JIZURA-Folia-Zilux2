// tools/mobile-theme-shots.cjs — 起静态服务托管 mobile/dist，用 Electron 截取移动端深 / 浅主题截图
// 用法：node tools/mobile-theme-shots.cjs [outDir]
const { app, BrowserWindow } = require('electron');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'mobile', 'dist');
const OUT = process.argv[2] || path.join(ROOT, 'tools', '.ui-shots');
const PORT = 4187;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let rel = decodeURIComponent((req.url || '/').split('?')[0]);
      if (rel === '/') rel = '/index.html';
      const file = path.join(DIST, path.normalize(rel));
      if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(PORT, '127.0.0.1', () => resolve(srv));
  });
}

const PROBE = `(() => {
  const cs = (el, p) => el ? getComputedStyle(el)[p] : null;
  const bar = document.querySelector('.jz-appbar');
  const brand = document.querySelector('.jz-appbar__brand');
  const tabbar = document.querySelector('.jz-tabbar');
  const fab = document.querySelector('.jz-fab');
  const seg = document.querySelector('.jz-seg__item[aria-checked="true"]');
  return JSON.stringify({
    theme: document.documentElement.getAttribute('data-theme'),
    metaTheme: (document.querySelector('meta[name=theme-color]') || {}).content,
    bodyBg: cs(document.body, 'backgroundColor'),
    bodyColor: cs(document.body, 'color'),
    barBg: cs(bar, 'backgroundColor'),
    brandBg: cs(brand, 'backgroundColor'),
    brandRadius: cs(brand, 'borderRadius'),
    tabbarBg: cs(tabbar, 'backgroundColor'),
    fabBg: cs(fab, 'backgroundColor'),
    fabRadius: cs(fab, 'borderRadius'),
    segBg: cs(seg, 'backgroundColor'),
    appReady: typeof window.JIZURA_APP !== 'undefined',
    reactMounted: !!document.querySelector('.jz-shell'),
    tabs: [...document.querySelectorAll('.jz-tab')].map(b => b.textContent.trim()),
    hOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  });
})()`;

const SEED = `(() => {
  const A = window.JIZURA_APP; if (!A || !A.state || !A.state.project) return 'no-app';
  const p = A.state.project;
  p.title = 'Night Drive'; p.artist = 'Sample'; p.style = 'noir'; p.seed = 42;
  p.lyrics = '[00:00.80]Hold the line beneath the city lights\\n[00:04.10]Every heartbeat keeps the fire alive\\n[00:08.30]Run with me until the morning arrives\\n[00:12.70]We are never really out of time';
  A.state.timeline = null; A.state.plan = null;
  A.actions.replan();
  A.actions.seek(4.6);
  return 'ok';
})()`;

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  const win = new BrowserWindow({
    show: true, width: 420, height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false },
  });
  const errs = [];
  win.webContents.on('page-error', (e) => errs.push('pageerror: ' + String(e && e.message || e).slice(0, 200)));
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) errs.push('console: ' + String(msg).slice(0, 200)); });

  await win.loadURL('http://127.0.0.1:' + PORT + '/');
  await new Promise((r) => setTimeout(r, 3500));
  const seed = await win.webContents.executeJavaScript(SEED).catch((e) => 'seed-err: ' + e.message);
  await new Promise((r) => setTimeout(r, 1200));

  const report = { seed, shots: [], errs };
  const tabs = ['preview', 'lyrics', 'style', 'export'];
  for (const theme of ['dark', 'light']) {
    // 主题在启动时由 initTheme() 注入，切换需重载页面（与真实用户「杀掉重开」等效）
    await win.webContents.executeJavaScript(`localStorage.setItem('jizura.theme','${theme}')`).catch(() => {});
    await win.loadURL('http://127.0.0.1:' + PORT + '/');
    await new Promise((r) => setTimeout(r, 3000));
    await win.webContents.executeJavaScript(SEED).catch((e) => errs.push('reseed: ' + e.message));
    await new Promise((r) => setTimeout(r, 1000));
    for (const tab of tabs) {
      await win.webContents.executeJavaScript(`(() => {
        const btns = [...document.querySelectorAll('.jz-tab')];
        const idx = ${JSON.stringify(tabs)}.indexOf('${tab}');
        if (btns[idx]) btns[idx].click();
      })()`).catch(() => {});
      await new Promise((r) => setTimeout(r, 900));
      const file = path.join(OUT, 'm-' + tab + '-' + theme + '.png');
      fs.writeFileSync(file, (await win.capturePage()).toPNG());
      report.shots.push({ theme, tab, file });
    }
    const probe = await win.webContents.executeJavaScript(PROBE).catch((e) => 'probe-err: ' + e.message);
    report['probe_' + theme] = probe;
  }
  // 菜单抽屉（含主题切换项）
  await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('.jz-icon-btn'); if (b) b.click(); })()`).catch(() => {});
  await new Promise((r) => setTimeout(r, 900));
  fs.writeFileSync(path.join(OUT, 'm-menu-light.png'), (await win.capturePage()).toPNG());

  fs.writeFileSync(path.join(OUT, 'mobile-report.json'), JSON.stringify(report, null, 2));
  console.log('MOBILE_SHOTS_DONE seed=' + seed + ' errs=' + errs.length);
  await win.close(); srv.close(); process.exit(0);
});
setTimeout(() => { console.log('MOBILE_SHOTS_TIMEOUT'); process.exit(4); }, 90000);
