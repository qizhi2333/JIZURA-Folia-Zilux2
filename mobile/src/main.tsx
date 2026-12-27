/**
 * src/main.tsx —— 移动壳入口
 * ---------------------------------------------------------------------------
 * 1. 初始化主题（单一事实来源：src/theme/tokens.ts）→ 写 <html data-theme> + 注入 CSS 变量
 * 2. 启动引擎（探测宿主 + 注入 view 钩子 + shell:'mobile'）
 * 3. 挂载 <App/>
 *
 * ★ core/ 三文件已由 index.html 的经典 <script> 先行执行，故此处的
 *   window.JIZURA_APP 应已就绪（bootEngine 仍做防御性检查）。
 */
import { createRoot } from 'react-dom/client';
import App from './App';
import { bootEngine } from './engine/engineStore';
import { initTheme } from './theme/tokens';
import './styles/mobile.css';

/* 1. 主题 → <html data-theme> + 全部 CSS 变量（深 / 浅两套，含跟随系统） */
initTheme();

/* 2. 启动共享控制器 */
bootEngine({ shell: 'mobile', depth: 'easy' });

/* 3. 挂载 React */
const container = document.getElementById('root');
if (container) {
  createRoot(container).render(<App />);
} else {
  // eslint-disable-next-line no-console
  console.error('[mobile] 找不到 #root 挂载点');
}
