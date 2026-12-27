const { spawn } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const ROOT = '<你的项目目录>\\jizura-folia';
const exe = path.join(ROOT, 'dist', 'win-unpacked', 'JIZURA.exe');
const userData = path.join(os.tmpdir(), 'jz-packaged-verify-' + Date.now());
const child = spawn(exe, ['--remote-debugging-port=19333', '--user-data-dir=' + userData], { stdio: 'ignore', detached: false });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  let wsUrl = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    try {
      const r = await fetch('http://127.0.0.1:19333/json');
      const list = await r.json();
      const page = list.find(t => t.type === 'page' && t.url.includes('index.html'));
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) {}
  }
  if (!wsUrl) { console.log('PACKAGED_FAIL no debugger page'); try { process.kill(child.pid); } catch (e) {} process.exit(2); }
  await sleep(4000);
  const ws = new WebSocket(wsUrl);
  ws.onopen = () => {
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression: `JSON.stringify({ zilux2Modes: window.J && J.ZILUX2 ? J.ZILUX2.ORDER.length : 0, randomBtn: !!document.getElementById('btnZilux2Random'), panel: !!document.getElementById('zilux2Panel'), randomText: (document.getElementById('btnZilux2Random')||{}).textContent, legacyBtn: !!document.getElementById('btnNtLegacyLines'), credits: (document.getElementById('termsDlg')||{textContent:''}).textContent.includes('KaFuuChino2006') })`,
      returnByValue: true
    } }));
  };
  ws.onmessage = (ev) => {
    const d = JSON.parse(ev.data);
    if (d.id === 1) {
      console.log('PACKAGED_CHECK ' + JSON.stringify(d.result && d.result.result && d.result.result.value));
      try { process.kill(child.pid, 'SIGKILL'); } catch (e) {}
      const inst = fs.statSync(path.join(ROOT, 'dist', 'JIZURA-Setup-2.1.0.exe'));
      console.log('INSTALLER_SIZE_MB', (inst.size / 1024 / 1024).toFixed(1));
      process.exit(0);
    }
  };
  setTimeout(() => { try { process.kill(child.pid, 'SIGKILL'); } catch (e) {} process.exit(3); }, 12000);
})();
