/* 桌面启动冒烟：
 *   - 检查 app.asar 内入口模块齐备（window-state.js 曾经漏打包）；
 *   - 启动 dist/win-unpacked/JIZURA.exe，使用独立 userData；
 *   - 以窗口是否存在、主进程是否存活、启动错误日志为判据。
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'JIZURA.exe');
const ASAR = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar');
const USERDATA = path.join(os.tmpdir(), 'jz-startup-smoke-' + process.pid);
const OUT = path.join(USERDATA, 'stdout.txt');
const ERR = path.join(USERDATA, 'stderr.txt');
fs.mkdirSync(USERDATA, { recursive: true });

const files = asar.listPackage(ASAR).map((s) => s.replace(/\\/g, '/'));
for (const required of ['/main.js', '/preload.js', '/asr.js', '/window-state.js', '/menu.js', '/recent.js']) {
  const ok = files.includes(required);
  console.log((ok ? 'OK   ' : 'FAIL ') + 'asar' + required);
  if (!ok) process.exitCode = 1;
}

const child = spawn(EXE, ['--user-data-dir=' + USERDATA, '--soft-gpu', '--verbose'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: false,
  shell: true,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
});
let stdout = '';
let stderr = '';
child.stdout.on('data', (d) => { stdout += d.toString(); });
child.stderr.on('data', (d) => { stderr += d.toString(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function windowCount() {
  const script = [
    '$p = Get-Process -Id ' + child.pid + ' -ErrorAction SilentlyContinue;',
    'if ($p) {',
    '  $children = Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ' + child.pid + ' };',
    '  $visible = $children | Where-Object { $_.Name -eq "JIZURA.exe" } | Measure-Object;',
    '  Write-Output ("ALIVE " + $visible.Count);',
    '} else { Write-Output "EXITED" }',
  ].join(' ');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
  return (r.stdout || '').trim();
}

const sleepScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinProbe {
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$wins = Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
$n = 0
foreach ($w in $wins) { if ([WinProbe]::IsWindowVisible($w.MainWindowHandle)) { $n++ } }
Write-Output ("VISIBLE_WINDOWS " + $n)
`;

(async () => {
  await sleep(15000);
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', sleepScript], { encoding: 'utf8' });
  console.log('PROBE ' + (r.stdout || '').trim());
  const proc = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'if (Get-Process -Id ' + child.pid + ' -ErrorAction SilentlyContinue) { "ALIVE" } else { "EXITED" }'], { encoding: 'utf8' });
  console.log('MAIN ' + (proc.stdout || '').trim());
  console.log('STDOUT ' + stdout.trim().split(/\r?\n/).slice(-15).join(' | '));
  console.log('STDERR ' + stderr.trim().split(/\r?\n/).slice(-15).join(' | '));
  const startupLog = path.join(USERDATA, 'startup-error.log');
  console.log('STARTUP_LOG ' + (fs.existsSync(startupLog) ? fs.readFileSync(startupLog, 'utf8').slice(0, 400).replace(/\r?\n/g, ' ') : 'none'));
  try { child.kill(); } catch (_) {}
  await sleep(1000);
  spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*jz-startup-smoke*" } | Stop-Process -Force'], { encoding: 'utf8' });
  await sleep(500);
  try { fs.rmSync(USERDATA, { recursive: true, force: true }); } catch (_) {}
})();
