import { createReadStream, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/* ---------------------------------------------------------------------------
 * 目录锚点
 *   here      = jizura-app/mobile
 *   repoRoot  = jizura-app
 *   coreDir   = jizura-app/core   （T01 产出的共享引擎，只读）
 * ------------------------------------------------------------------------- */
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const coreDir = join(repoRoot, 'core');
/** 构建期把 core/ 拷到这里 → Vite 当作 public 静态资源原样搬运到 dist/core/。 */
const publicCoreDir = join(here, 'public', 'core');

/** 需要经典加载的引擎文件（顺序即加载顺序）。 */
const CORE_FILES = ['mp4-muxer.js', 'engine.js', 'folia.js', 'zilux2.js', 'custom-bg.js', 'edit-ext.js', 'host.js', 'app.js'] as const;

/** Folia 模式文件（core/folia/modes/*.js），构建期一并拷进 public/core/folia/modes/。 */
const FOLIA_MODE_DIR = 'folia/modes';

/**
 * 原版 Folia 构建产物（core/folia-orig/，与桌面端同一份）→ mobile/public/folia-orig/。
 * 手机端预览在 Folia 模式下用同源 iframe 加载它（/folia-orig/index.html?obs=1），
 * 由 public/folia-orig-shim/obs-shim.js 提供 EventSource 替身，壳经 postMessage 喂数据。
 */
const FOLIA_ORIG_SRC = join(coreDir, 'folia-orig');
const FOLIA_ORIG_DST = join(here, 'public', 'folia-orig');
const FOLIA_SHIM_REL = '../folia-orig-shim/obs-shim.js';

/**
 * 把原版 index.html 改成「手机 iframe 版」：
 *   · 在模块脚本之前插入 obs-shim.js（定义 EventSource 替身）；
 *   · 去掉 PWA service worker 的注册脚本与 manifest 链接（Capacitor 里不需要，且会与
 *     应用自身缓存策略打架）；
 *   · 去掉指向外网 CDN 的 importmap（实测构建产物里没有任何裸模块 import，留着只会
 *     让离线环境多一份外部引用）。
 * 只改写拷贝到 public/ 的副本，不动 core/folia-orig/ 原件。
 */
function patchedFoliaOrigIndex(raw: string): string {
  let html = raw;
  html = html.replace(/<script[^>]*src="\.\/registerSW\.js"[^>]*><\/script>/i, '');
  html = html.replace(/<link[^>]*rel="manifest"[^>]*>/i, '');
  html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/i, '');
  const shimTag = `<script src="${FOLIA_SHIM_REL}"></script>`;
  if (!html.includes(shimTag)) {
    const m = /<script type="module"/i.exec(html);
    if (m) html = html.slice(0, m.index) + shimTag + '\n  ' + html.slice(m.index);
    else html = html.replace(/<\/head>/i, `  ${shimTag}\n</head>`);
  }
  return html;
}

/** 把 core/folia-orig 同步到 mobile/public/folia-orig（幂等；index.html 写改写版）。 */
function copyFoliaOrigToPublic(): void {
  if (!existsSync(FOLIA_ORIG_SRC)) {
    console.warn('[jizura-serve-core] 缺少 core/folia-orig（原版 Folia 构建产物），Folia 预览将不可用');
    return;
  }
  mkdirSync(FOLIA_ORIG_DST, { recursive: true });
  for (const ent of readdirSync(FOLIA_ORIG_SRC, { withFileTypes: true })) {
    const src = join(FOLIA_ORIG_SRC, ent.name);
    const dst = join(FOLIA_ORIG_DST, ent.name);
    if (ent.isDirectory()) {
      cpSync(src, dst, { recursive: true, force: true });
    } else if (ent.name === 'index.html') {
      writeFileSync(dst, patchedFoliaOrigIndex(readFileSync(src, 'utf8')), 'utf8');
    } else {
      cpSync(src, dst, { force: true });
    }
  }
}

/** 把仓库 core/ 的引擎文件拷进 mobile/public/core（幂等）。 */
function copyCoreToPublic(): void {
  mkdirSync(publicCoreDir, { recursive: true });
  for (const f of CORE_FILES) {
    const src = join(coreDir, f);
    if (existsSync(src)) cpSync(src, join(publicCoreDir, f));
    else console.warn(`[jizura-serve-core] 缺少 core/${f}，请先跑 node tools/extract-engine.mjs`);
  }
  const modeSrc = join(coreDir, FOLIA_MODE_DIR);
  const modeDst = join(publicCoreDir, FOLIA_MODE_DIR);
  if (existsSync(modeSrc)) {
    mkdirSync(modeDst, { recursive: true });
    for (const f of readdirSync(modeSrc)) {
      if (f.endsWith('.js')) cpSync(join(modeSrc, f), join(modeDst, f));
    }
  }
  /* 原版 Folia 构建产物（Folia 模式的预览渲染器） */
  copyFoliaOrigToPublic();
}

/**
 * serveCore —— 让 `/core/*` 在 dev 与 build 都可用，且**不经过 ESM 打包**。
 *
 * - buildStart：拷 core/* → mobile/public/core（Vite 随后原样搬运到 dist/core/）。
 * - configureServer：dev 下再补一层中间件，把 `/core/*` 直接映射到仓库 core/，
 *   即使 public 拷贝尚未完成（例如冷启动时序）也不会 404。
 *
 * 这样 index.html 里的 `/core/*.js` 会被 Vite 识别为 public 资源并**保持原样**，
 * 从而以经典脚本语义加载，避免陷阱 1。
 */
function serveCore(): Plugin {
  return {
    name: 'jizura-serve-core',
    buildStart() {
      copyCoreToPublic();
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0];
        /* dev 下 /folia-orig/index.html 返回改写版（插了 obs-shim、去 SW/importmap） */
        if (url === '/folia-orig/index.html' || url === '/folia-orig/') {
          const idx = join(FOLIA_ORIG_SRC, 'index.html');
          if (!existsSync(idx)) return next();
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(patchedFoliaOrigIndex(readFileSync(idx, 'utf8')));
          return;
        }
        const m = /^\/core\/([\w./-]+)$/.exec(url);
        if (!m) return next();
        const file = join(coreDir, m[1]);
        if (!file.startsWith(coreDir)) return next();
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  root: here,
  plugins: [react(), serveCore()],
  server: {
    host: true,
    port: 5173,
    // 允许 dev 服务器读取仓库根的 core/（中间件兜底路径）
    fs: { allow: [repoRoot] },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    // 引擎 2.2MB 单文件：提高告警阈值，避免噪音（真实 gz 体积由产物决定）
    chunkSizeWarningLimit: 4096,
  },
});
