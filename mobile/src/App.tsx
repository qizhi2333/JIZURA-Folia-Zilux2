import { Component, useCallback, useEffect, useRef, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { AppBar } from './components/AppBar';
import { ConfirmHost } from './components/ConfirmDialog';
import { SheetHost, useSheet, type SheetViewProps } from './components/SheetHost';
import { TabBar, type TabKey } from './components/TabBar';
import { actions, emitEvent, getApp } from './engine/engineStore';
import { useEngineEvent, useEngineSelector } from './engine/useEngine';
import { useI18n } from './i18n';
import { useJizuraTheme } from './theme/muiTheme';
import type { AppSnapshot } from '../../core/engine-globals';
import ExportTab from './tabs/ExportTab';
import LyricsTab from './tabs/LyricsTab';
import PreviewTab from './tabs/PreviewTab';
import StyleTab from './tabs/StyleTab';
import { SilentUpdateChecker } from './features/AppUpdater';

/* 业务抽屉（12）：菜单 / 歌名艺人 / 语言 / 行详情 / 镜头手法 / 字体 / 颜色 / 高级 / 导出说明 / 初始化 / 条款 / 打轴说明 */
import MenuSheet from './sheets/MenuSheet';
import MetaSheet from './sheets/MetaSheet';
import LangSheet from './sheets/LangSheet';
import LineSheet from './sheets/LineSheet';
import CutPickSheet from './sheets/CutPickSheet';
import FontSheet from './sheets/FontSheet';
import ColorSheet from './sheets/ColorSheet';
import AdvancedSheet from './sheets/AdvancedSheet';
import ExportInfoSheet from './sheets/ExportInfoSheet';
import ResetSheet from './sheets/ResetSheet';
import TermsSheet from './sheets/TermsSheet';
import TapHelpSheet from './sheets/TapHelpSheet';

const registry: Record<string, ComponentType<any>> = {
  menu: MenuSheet,
  meta: MetaSheet,
  lang: LangSheet,
  line: LineSheet,
  cutPick: CutPickSheet,
  font: FontSheet,
  color: ColorSheet,
  advanced: AdvancedSheet,
  exportInfo: ExportInfoSheet,
  reset: ResetSheet,
  terms: TermsSheet,
  tapHelp: TapHelpSheet,
};

/* ===========================================================================
 * toast / busy 宿主（订阅引擎瞬时事件）
 * ======================================================================== */

function ToastHost() {
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);
  const timer = useRef<number | null>(null);

  useEngineEvent('toast', ({ msg }) => {
    setToast({ id: Date.now(), msg });
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 2400);
  });

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  if (!toast) return null;
  return (
    <div className="jz-toast-host">
      <div className="jz-toast" role="status">
        {toast.msg}
      </div>
    </div>
  );
}

function BusyOverlay() {
  const [msg, setMsg] = useState<string | null>(null);
  useEngineEvent('busy', (payload) => setMsg(payload.msg));
  if (!msg) return null;
  return (
    <div className="jz-busy" role="alert">
      {msg}
    </div>
  );
}

/* ===========================================================================
 * 应用外壳的细粒度选择器
 * ---------------------------------------------------------------------------
 * ★ 必须是模块级常量：useEngineSelector 内部是
 *     useSyncExternalStore(subscribe, getSelected, getSelected)，而 getSelected 由
 *     useCallback(..., [selector, isEqual]) 缓存 —— 若把箭头函数写在组件内，selector
 *     每次渲染都是新引用 → getSelected 变 → useSyncExternalStore 反复重新订阅并打断
 *     React 批量更新（实测：开关点击后 aria-checked 不刷新）。常量引用才稳定。
 * 语义与原写法一致：title / artist 恒为 string，exporting 恒为 boolean。
 * ======================================================================== */
const selTitle = (s: AppSnapshot): string => String(s.project?.title ?? '');
const selArtist = (s: AppSnapshot): string => String(s.project?.artist ?? '');
const selExporting = (s: AppSnapshot): boolean => !!s.exporting;
const selMode = (s: AppSnapshot): string => String(s.project?.mode || 'native');

/* ===========================================================================
 * 应用外壳
 * ======================================================================== */

function AppShell() {
  const { t } = useI18n();
  const sheet = useSheet();
  const [tab, setTab] = useState<TabKey>('preview');
  /* ★ 细粒度订阅（性能优化，2026-10-16）：
     原先是整树快照订阅 —— 播放时 advance() 每帧 emit 一份新快照对象，
     整棵树（含 MUI ThemeProvider 子树）都会被重渲染；手机上这几十个组件的 diff
     就是预览卡顿的主因。改为只取用到的三个字段，只有它们真变了才重渲染 AppShell。
     与 PreviewCanvas 的「渲染循环直接读 state、不进 React」是同一套思路。 */
  const title = useEngineSelector(selTitle);
  const artist = useEngineSelector(selArtist);
  const exporting = useEngineSelector(selExporting);
  const currentMode = useEngineSelector(selMode);

  const omakase = useCallback(() => {
    const a = getApp()?.actions || actions();
    const mode = getApp()?.state?.project?.mode;
    if (mode === 'folia') a?.foliaRandom?.();
    else if (mode === 'zilux2') a?.zilux2Random?.();
    else a?.omakase?.();
  }, []);

  /** Folia 独立随机：只随机 Folia 模式/参数/调色板/种子，不碰原生风格池 */
  const foliaRandom = useCallback(() => {
    actions()?.foliaRandom?.();
  }, []);

  const changeTab = useCallback(
    (next: TabKey) => {
      if (exporting) {
        // 导出态锁导航：切走会卸载编码组件导致任务丢失
        emitEvent('toast', { msg: t('export.lockedNav') });
        return;
      }
      setTab(next);
    },
    [exporting, t],
  );

  const labels: Record<TabKey, string> = {
    preview: t('tab.preview'),
    lyrics: t('tab.lyrics'),
    style: t('tab.style'),
    export: t('tab.export'),
  };

  return (
    <div className={`jz-shell${exporting ? ' is-exporting' : ''}`}>
      <AppBar
        title={title}
        artist={artist}
        untitledLabel={t('app.untitled')}
        unknownArtistLabel={t('app.unknownArtist')}
        menuLabel={t('app.more')}
        onOpenMeta={() => sheet.open('meta')}
        onOpenMenu={() => sheet.open('menu')}
      />

      {/* 四个 tab 全部保持挂载（hidden 切换）→ 切换不丢播放状态与未保存编辑 */}
      <main className="jz-main">
        <div className="jz-tabpane" hidden={tab !== 'preview'}>
          <PreviewTab active={tab === 'preview'} />
        </div>
        <div className="jz-tabpane" hidden={tab !== 'lyrics'}>
          <LyricsTab />
        </div>
        <div className="jz-tabpane" hidden={tab !== 'style'}>
          <StyleTab />
        </div>
        <div className="jz-tabpane" hidden={tab !== 'export'}>
          <ExportTab />
        </div>
      </main>

      <TabBar value={tab} onChange={changeTab} labels={labels} onOmakase={omakase} omakaseLabel={t('fab.omakase')} />

      {/* 独立引擎快捷随机按钮：仅 Folia 模式显示 Folia 快捷随机，避免遮挡原生/Zilux2 操作 */}
      {currentMode === 'folia' ? (
        <button type="button" className="jz-folia-fab" onClick={foliaRandom} aria-label="Folia 随机">
          ✧
        </button>
      ) : null}

      <ToastHost />
      <BusyOverlay />
      {/* 应用内确认框宿主：替代 window.confirm（后者在 Android WebView 下不可靠） */}
      <ConfirmHost />
    </div>
  );
}

/* ===========================================================================
 * 错误边界：避免初始化异常导致白屏
 * ======================================================================== */

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error('[mobile] 渲染异常', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="jz-placeholder" role="alert">
          <h2>界面异常</h2>
          <p>{this.state.error.message}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  // 主题切换时重建 MUI theme（palette.mode 决定其内部派生色）
  const theme = useJizuraTheme();
  return (
    <ThemeProvider theme={theme}>
      <ErrorBoundary>
        <SheetHost registry={registry}>
          <AppShell />
          <SilentUpdateChecker />
        </SheetHost>
      </ErrorBoundary>
    </ThemeProvider>
  );
}
