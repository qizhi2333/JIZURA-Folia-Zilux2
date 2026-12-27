import type { CapacitorConfig } from '@capacitor/cli';

/**
 * mobile/capacitor.config.ts —— 安卓容器配置（T05）
 * ---------------------------------------------------------------------------
 * 把已完成的 Vite + React 移动壳（`mobile/`）包进 Capacitor 安卓容器。
 *
 * 关键点（见 docs/HOST-BRIDGE.md §0.2）：
 *   · `webDir: 'dist'` —— 指向 `vite build` 产物；`core/` 三文件由 vite.config.ts
 *     拷入 `dist/core/`，作为**经典脚本**加载，绝不当 ESM 打包。
 *   · `server.androidScheme: 'https'` —— Capacitor 用 `https://localhost` 提供
 *     本地内容，从而 `isSecureContext === true`（WebCodecs / File System Access
 *     等安全上下文 API 才可用），这是导出 MP4 的前置条件。
 *   · `android.allowMixedContent: false` + 零网络承诺一致：运行时无任何网络请求。
 */
const config: CapacitorConfig = {
  appId: 'com.jizura.app',
  appName: 'JIZURA',
  webDir: 'dist',

  server: {
    // 保 secure context：Capacitor 内部用 https://localhost 提供本地 Web 内容
    androidScheme: 'https',
  },

  android: {
    // 零网络：不允许 https 页面加载 http 明文资源
    allowMixedContent: false,
    // 发布版关闭 WebView 调试；需要调试时改 true 或走 chrome://inspect
    webContentsDebuggingEnabled: false,
    // 安卓 15（API 35）起 edge-to-edge 强制；提前声明以稳定安全区表现
    // 与 src/theme/tokens.ts 的深色 --ink 同值（#17171a）
    backgroundColor: '#17171a',
  },

  plugins: {
    // 启动图：深色底 + 品牌色，避免白屏闪
    SplashScreen: {
      launchShowDuration: 600,
      backgroundColor: '#17171a',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: false,
    },
    // 状态栏：深色底、浅色图标，与 tokens.css 的 --ink/--text 对齐
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#17171a',
      overlaysWebView: false,
    },
  },
};

export default config;
