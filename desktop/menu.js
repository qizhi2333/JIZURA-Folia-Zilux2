/* ============================================================================
 * desktop/menu.js — 应用菜单（文件/编辑/视图/播放/工具/窗口/帮助）
 * ----------------------------------------------------------------------------
 * 菜单项统一向前端派发 `jz:command`（name, arg），由 desktop-host.js 映射到动作。
 *
 * ★ 加速键纪律：只把**不会与文本输入冲突**的键注册为系统加速键
 *   （Ctrl+O/S/E、F11、Ctrl+Shift+I）。空格 / R / Ctrl+Z / Ctrl+Y 只在标签里
 *   显示提示、**不注册**——因为原 UI 的 keydown 处理器带 typing 判定，注册为
 *   系统加速键会在文本框里误触发（Win/Linux 下 accelerator 恒生效）。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const { Menu, app, shell } = require('electron');
const recent = require('./recent');

/** 清除 GPU 崩溃降级记录并重启恢复硬件加速（冒烟 / 复现自动化模式下不重启进程）。 */
function resetGpuAcceleration(win) {
  try {
    const path = require('node:path');
    const dir = app.getPath('userData');
    for (const name of ['gpu-health.json', 'gpu-health.json.tmp', 'soft-gpu.flag']) {
      try { fs.rmSync(path.join(dir, name), { force: true }); } catch (e) { /* 忽略单个删除失败 */ }
    }
    if (process.argv.includes('--smoke-export') || process.argv.includes('--repro') || process.env.JIZURA_NO_GPU_RELAUNCH === '1') {
      send(win, 'toast', '已清除显卡降级记录（当前为测试模式，未自动重启）');
      if (process.env.JIZURA_SOFT_GPU === '1') {
        console.warn('[gpu] 注意：环境变量 JIZURA_SOFT_GPU=1 仍会强制软件渲染，如需恢复硬件加速请同时清除该环境变量。');
      }
      return;
    }
    const args = process.argv.slice(1).filter((a) => a !== '--soft-gpu' && a !== '--reset-gpu' && a !== '--gpu-crash-relaunch');
    app.relaunch({ args });
    app.exit(0);
    if (process.env.JIZURA_SOFT_GPU === '1') {
      console.warn('[gpu] 注意：环境变量 JIZURA_SOFT_GPU=1 仍会强制软件渲染，如需恢复硬件加速请同时清除该环境变量。');
    }
  } catch (e) {
    send(win, 'toast', '重置显卡设置失败：' + ((e && e.message) || String(e)));
  }
}

/** 向前端发一条命令。 */
function send(win, name, arg) {
  const w = win || require('electron').BrowserWindow.getFocusedWindow();
  if (w && !w.isDestroyed()) w.webContents.send('jz:command', name, arg);
}

/** 读取最近项目 JSON 并交给前端载入（失败给出 toast）。 */
function openRecent(win, p) {
  try {
    const json = JSON.parse(fs.readFileSync(p, 'utf8'));
    recent.add(p, undefined);
    send(win, 'load-project-json', json);
  } catch (e) {
    send(win, 'toast', '无法打开：' + ((e && e.message) || String(e)));
  }
}

function build(win) {
  const C = (label, name, arg, opts) => Object.assign({ label, click: () => send(win, name, arg) }, opts || {});

  const recentItems = recent.list();
  const recentSub = recentItems.length
    ? recentItems.map((r) => ({ label: r.name + '   —   ' + r.path, click: () => openRecent(win, r.path) }))
    : [{ label: '（暂无）', enabled: false }];

  const template = [
    {
      label: '文件',
      submenu: [
        C('打开项目…', 'open', null, { accelerator: 'CmdOrCtrl+O' }),
        C('保存项目…', 'save', null, { accelerator: 'CmdOrCtrl+S' }),
        C('导出到 AE…', 'export-ae', null, { accelerator: 'CmdOrCtrl+E' }),
        { type: 'separator' },
        { label: '最近项目', submenu: recentSub },
        { type: 'separator' },
        C('初始化（清空）', 'reset'),
        { type: 'separator' },
        { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        C('撤销（歌词/时间）', 'undo', null, { label: '撤销（歌词/时间）  Ctrl+Z' }),
        C('重做（歌词/时间）', 'redo', null, { label: '重做（歌词/时间）  Ctrl+Y' }),
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
        { type: 'separator' },
        C('清除歌词', 'clear-lyrics')
      ]
    },
    {
      label: '视图',
      submenu: [
        C('简易模式', 'mode-easy'),
        C('详细模式', 'mode-pro'),
        { type: 'separator' },
        C('放大时间轴', 'zoom-in'),
        C('缩小时间轴', 'zoom-out'),
        C('显示全曲', 'zoom-fit'),
        C('复位时间轴面板位置', 'tl-reset'),
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏', accelerator: 'F11' },
        { role: 'reload', label: '重新载入' },
        { role: 'toggleDevTools', label: '开发者工具', accelerator: 'CmdOrCtrl+Shift+I' },
        { type: 'separator' },
        { role: 'resetZoom', label: '重置界面缩放' },
        { role: 'zoomIn', label: '界面放大' },
        { role: 'zoomOut', label: '界面缩小' }
      ]
    },
    {
      label: '播放',
      submenu: [
        C('播放 / 暂停', 'play', null, { label: '播放 / 暂停  （空格）' }),
        { type: 'separator' },
        C('一键随机', 'omakase', null, { label: '一键随机  （R）' }),
        C('随机编排', 'shuffle'),
        { type: 'separator' },
        C('上一个方案', 'hist-prev'),
        C('下一个方案', 'hist-next')
      ]
    },
    {
      label: '工具',
      submenu: [
        C('轻点同步', 'tap'),
        { type: 'separator' },
        C('导出 MP4', 'export-mp4'),
        C('导出 MP4（大型视频用，直接保存为文件）', 'export-mp4-file'),
        C('PNG 序列（ZIP）', 'export-png'),
        C('透明 PNG（ZIP）', 'export-pnga'),
        C('透明 PNG 前景／后景（ZIP）', 'export-pngl'),
        C('导出 LRC', 'export-lrc'),
        C('🗜 压缩已有视频…', 'vcompress-file'),
        { type: 'separator' },
        C('📡 流数据上屏…', 'live-stream'),
        C('📦 导入语音模型包 / 模型目录…', 'asr-models'),
        C('检查更新…', 'open-updater')
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        C('使用说明', 'terms'),
        C('使用导览', 'tour'),
        C('检查更新…', 'open-updater'),
        {
          label: '🎛 重置显卡加速设置（恢复硬件加速）',
          click: () => resetGpuAcceleration(win)
        },
        { type: 'separator' },
        {
          label: '关于 JIZURA',
          click: () => { shell.openExternal('https://github.com/852wa/JIZURA'); }
        },
        { label: '版本 ' + app.getVersion(), enabled: false }
      ]
    }
  ];

  return Menu.buildFromTemplate(template);
}

/** 应用菜单到指定窗口（每次调用重建，以便刷新「最近项目」）。 */
function apply(win) {
  const menu = build(win);
  Menu.setApplicationMenu(menu);
  return menu;
}

module.exports = { build, apply, send };
