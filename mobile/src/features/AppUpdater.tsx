/**
 * src/features/AppUpdater.tsx —— Android 应用内检查更新 / 下载 / 安装
 * ---------------------------------------------------------------------------
 * 仅原生 Android 平台调用本地插件 `JizuraUpdater`：
 *   · AppUpdaterPanel      —— 嵌入「关于 / 使用条款」抽屉的更新设置面板
 *   · SilentUpdateChecker  —— 启动后延迟静默检查一次，有新版本时给出非阻断浮动提示
 *
 * 原生插件所有方法都 resolve `{ ok, ... }`（不 reject），这里仍保留 try/catch
 * 兜底，避免旧版 APK 未注册该插件时在浏览器/桌面预览里报错。
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import pkg from '../../package.json';

/** 非原生环境（浏览器 / 桌面预览）的版本兜底；mobile/package.json 由 scripts/sync-version.mjs 同步。 */
export const FALLBACK_APP_VERSION: string = pkg.version || '2.2.8';

interface UpdateProgressData {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  state: string;
}

interface UpdateCheckResult {
  ok: boolean;
  hasUpdate?: boolean;
  currentVersion?: string;
  latestVersion?: string;
  versionCode?: number;
  apkUrl?: string;
  sizeBytes?: number;
  sha256?: string;
  notes?: string;
  canInstall?: boolean;
  error?: string;
}

interface UpdaterPlugin {
  getInfo(options?: Record<string, unknown>): Promise<{
    ok: boolean;
    versionName?: string;
    versionCode?: number;
    canInstall?: boolean;
    error?: string;
  }>;
  checkUpdate(options?: { feedUrl?: string; silent?: boolean }): Promise<UpdateCheckResult>;
  downloadUpdate(options: {
    apkUrl: string;
    sha256?: string;
    expectedSize?: number;
    version?: string;
  }): Promise<{
    ok: boolean;
    filePath?: string;
    bytes?: number;
    sha256?: string;
    cancelled?: boolean;
    error?: string;
  }>;
  cancelDownload(options?: Record<string, unknown>): Promise<{ ok: boolean; error?: string }>;
  installUpdate(options: { filePath: string }): Promise<{
    ok: boolean;
    needPermission?: boolean;
    error?: string;
  }>;
  openInstallSettings(options?: Record<string, unknown>): Promise<{ ok: boolean; error?: string }>;
  addListener(
    eventName: 'updateProgress',
    listener: (data: UpdateProgressData) => void,
  ): Promise<PluginListenerHandle>;
}

const JizuraUpdater = registerPlugin<UpdaterPlugin>('JizuraUpdater');

const STORAGE_LAST_AUTO_CHECK = 'jz.update.lastAutoCheckAt';
const STORAGE_LAST_PROMPT_AT = 'jz.update.lastPromptAt';
const STORAGE_LAST_PROMPT_VER = 'jz.update.lastPromptVersion';
const STORAGE_SKIPPED_VERSION = 'jz.update.skippedVersion';

const AUTO_CHECK_DELAY_MS = 10 * 1000;
const AUTO_CHECK_THROTTLE_MS = 20 * 60 * 60 * 1000;
const PROMPT_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

function isAndroidUpdaterPlatform(): boolean {
  return Capacitor.getPlatform() === 'android';
}

function safeStorageGet(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* WebView 禁用 storage 时静默降级 */
  }
}

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function displayVersion(v: string | undefined): string {
  const clean = (v || '').trim().replace(/^[vV]/, '');
  return clean || FALLBACK_APP_VERSION;
}

function useNativeAppInfo(): { versionName: string; canInstall: boolean; refresh: () => Promise<void> } {
  const [versionName, setVersionName] = useState<string>(FALLBACK_APP_VERSION);
  const [canInstall, setCanInstall] = useState<boolean>(true);

  const refresh = useCallback(async (): Promise<void> => {
    if (!isAndroidUpdaterPlatform()) return;
    try {
      const info = await JizuraUpdater.getInfo();
      if (info && info.ok) {
        if (info.versionName) setVersionName(displayVersion(info.versionName));
        if (typeof info.canInstall === 'boolean') setCanInstall(info.canInstall);
      }
    } catch {
      // 插件不可用时保留 package.json 兜底版本
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onVis = (): void => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refresh]);

  return { versionName, canInstall, refresh };
}

/** 原生环境返回真实 versionName，非原生返回 FALLBACK_APP_VERSION。 */
export function useAppDisplayVersion(): string {
  const { versionName } = useNativeAppInfo();
  return versionName;
}

interface DownloadedPackage {
  filePath: string;
  version: string;
  sha256?: string;
}

/**
 * 共享的下载 + 安装状态机（AppUpdaterPanel 与 SilentUpdateChecker 弹层复用）。
 */
function useUpdateActions(currentVersion: string, refreshInfo: () => Promise<void>) {
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressData | null>(null);
  const [needPermission, setNeedPermission] = useState(false);
  const [message, setMessage] = useState('');
  const [errorText, setErrorText] = useState('');
  const [downloaded, setDownloaded] = useState<DownloadedPackage | null>(null);
  const [info, setInfo] = useState<UpdateCheckResult | null>(null);
  const mountedRef = useRef(true);
  const downloadingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runCheck = useCallback(async (options?: { silent?: boolean }): Promise<UpdateCheckResult | null> => {
    if (!isAndroidUpdaterPlatform()) return null;
    setChecking(true);
    if (!options?.silent) {
      setErrorText('');
      setMessage('正在检查更新…');
    }
    try {
      const r = await JizuraUpdater.checkUpdate(options);
      if (!mountedRef.current) return r;
      if (!r || !r.ok) {
        if (!options?.silent) {
          setErrorText(r?.error || '检查更新失败，请稍后再试');
          setMessage('');
        }
        return null;
      }
      const next: UpdateCheckResult = {
        ...r,
        latestVersion: displayVersion(r.latestVersion),
        currentVersion: displayVersion(r.currentVersion || currentVersion),
      };
      setInfo(next);
      if (!next.hasUpdate) {
        setMessage(`当前已是最新版本（v${next.currentVersion}）`);
        setDownloaded(null);
      } else if (!options?.silent) {
        setMessage(`发现新版本 v${next.latestVersion}`);
      }
      return next;
    } catch (e) {
      if (!mountedRef.current) return null;
      if (!options?.silent) {
        setErrorText(`检查更新失败：${e instanceof Error ? e.message : String(e)}`);
        setMessage('');
      }
      return null;
    } finally {
      if (mountedRef.current) setChecking(false);
    }
  }, [currentVersion]);

  const runInstall = useCallback(async (filePath: string): Promise<boolean> => {
    setInstalling(true);
    setErrorText('');
    try {
      const r = await JizuraUpdater.installUpdate({ filePath });
      if (!mountedRef.current) return false;
      if (r && r.needPermission) {
        setNeedPermission(true);
        setMessage('需要允许「安装未知应用」权限后才能继续安装');
        return false;
      }
      if (!r || !r.ok) {
        setErrorText(r?.error || '无法启动系统安装器');
        return false;
      }
      setNeedPermission(false);
      setMessage('已调起系统安装器，请按系统提示完成安装');
      return true;
    } catch (e) {
      if (mountedRef.current) setErrorText(`调起安装失败：${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      if (mountedRef.current) setInstalling(false);
    }
  }, []);

  const runDownload = useCallback(async (target?: UpdateCheckResult | null): Promise<void> => {
    const upd = target ?? info;
    if (!upd || !upd.apkUrl) {
      setErrorText('请先检查更新获取安装包下载地址');
      return;
    }
    const targetVersion = displayVersion(upd.latestVersion);
    if (downloaded && downloaded.version === targetVersion) {
      await runInstall(downloaded.filePath);
      return;
    }
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloading(true);
    setErrorText('');
    setMessage(`正在下载 v${targetVersion} 安装包…`);
    setProgress({ percent: 0, downloadedBytes: 0, totalBytes: upd.sizeBytes || 0, state: 'downloading' });

    let handle: PluginListenerHandle | null = null;
    try {
      handle = await JizuraUpdater.addListener('updateProgress', (d) => {
        if (!mountedRef.current) return;
        setProgress({
          percent: Math.max(0, Math.min(100, Number(d.percent) || 0)),
          downloadedBytes: Number(d.downloadedBytes) || 0,
          totalBytes: Number(d.totalBytes) || 0,
          state: String(d.state || 'downloading'),
        });
      });
      const res = await JizuraUpdater.downloadUpdate({
        apkUrl: upd.apkUrl,
        sha256: upd.sha256 || undefined,
        expectedSize: upd.sizeBytes && upd.sizeBytes > 0 ? upd.sizeBytes : undefined,
        version: targetVersion,
      });
      if (!mountedRef.current) return;
      if (res && res.ok && res.filePath) {
        const pkgInfo: DownloadedPackage = {
          filePath: res.filePath,
          version: targetVersion,
          sha256: res.sha256,
        };
        setDownloaded(pkgInfo);
        setProgress((p) => ({
          percent: 100,
          downloadedBytes: p?.totalBytes || res.bytes || 0,
          totalBytes: p?.totalBytes || res.bytes || 0,
          state: 'downloaded',
        }));
        setMessage('安装包下载并校验完成，正在调起安装…');
        await runInstall(res.filePath);
      } else if (res && res.cancelled) {
        setMessage('已取消下载');
        setProgress(null);
      } else {
        setErrorText(res?.error || '安装包下载失败');
        setProgress(null);
      }
    } catch (e) {
      if (mountedRef.current) {
        setErrorText(`下载失败：${e instanceof Error ? e.message : String(e)}`);
        setProgress(null);
      }
    } finally {
      if (handle) {
        try {
          await handle.remove();
        } catch {
          // 忽略解绑失败
        }
      }
      downloadingRef.current = false;
      if (mountedRef.current) setDownloading(false);
    }
  }, [downloaded, info, runInstall]);

  const runCancelDownload = useCallback(async (): Promise<void> => {
    try {
      await JizuraUpdater.cancelDownload();
      setMessage('正在取消下载…');
    } catch {
      // ignore
    }
  }, []);

  const runOpenInstallSettings = useCallback(async (): Promise<void> => {
    try {
      await JizuraUpdater.openInstallSettings();
      setMessage('开启「允许安装未知应用」后回到本应用，点击「安装已下载的包」即可继续');
      void refreshInfo();
    } catch (e) {
      setErrorText(`无法打开系统设置：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [refreshInfo]);

  return {
    info,
    setInfo,
    checking,
    downloading,
    installing,
    progress,
    needPermission,
    message,
    errorText,
    downloaded,
    runCheck,
    runDownload,
    runInstall,
    runCancelDownload,
    runOpenInstallSettings,
  };
}

function renderProgressBlock(progress: UpdateProgressData | null) {
  if (!progress) return null;
  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));
  return (
    <div className="jz-asr-progress" style={{ marginTop: 4 }}>
      <div className="jz-asr-progress__meta">
        <span>{progress.state === 'downloaded' ? '下载完成' : '下载安装包'}</span>
        <span>
          {formatMb(progress.downloadedBytes)}
          {progress.totalBytes > 0 ? ` / ${formatMb(progress.totalBytes)}` : ''}（{pct}%）
        </span>
      </div>
      <div className="jz-asr-progress__bar">
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const cardStyle: CSSProperties = {
  padding: 12,
  borderRadius: 'var(--r-lg)',
  border: '1px solid var(--line2)',
  background: 'var(--raised)',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

/** 「关于」抽屉内的更新面板。 */
export function AppUpdaterPanel() {
  const { versionName, refresh } = useNativeAppInfo();
  const nativeAndroid = isAndroidUpdaterPlatform();
  const flow = useUpdateActions(versionName, refresh);
  const downloadedPkg = flow.downloaded;

  if (!nativeAndroid) {
    return (
      <div className="jz-sec" style={{ borderTop: 'none', paddingTop: 0 }}>
        <p className="jz-hint" style={{ margin: '4px 0' }}>
          应用内自动更新仅安卓安装包可用。
        </p>
      </div>
    );
  }

  const hasUpdate = !!(flow.info && flow.info.hasUpdate);
  const latest = displayVersion(flow.info?.latestVersion);
  const downloadedReady = !!flow.downloaded && flow.downloaded.version === latest;

  return (
    <div className="jz-sec" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
      <h3 className="jz-sec-title" style={{ margin: '0 0 2px' }}>应用更新</h3>
      <div style={cardStyle}>
        <div className="jz-row" style={{ minHeight: 32, padding: 0 }}>
          <div className="jz-row__label">
            <span>当前版本 v{versionName}</span>
            {hasUpdate ? <small>最新版本 v{latest}</small> : null}
          </div>
          {hasUpdate ? <span className="jz-chip jz-chip--sm is-on">有新版本</span> : null}
        </div>

        <div className="jz-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="jz-chip"
            disabled={flow.checking || flow.downloading}
            onClick={() => void flow.runCheck()}
          >
            {flow.checking ? '检查中…' : '🔄 检查更新'}
          </button>
          {hasUpdate && !flow.downloading ? (
            <button
              type="button"
              className="jz-chip is-on"
              disabled={flow.installing}
              onClick={() => void flow.runDownload(flow.info)}
            >
              {downloadedReady ? '安装已下载的包' : flow.installing ? '正在调起安装…' : '下载并安装更新'}
            </button>
          ) : null}
          {flow.downloading ? (
            <button
              type="button"
              className="jz-chip jz-chip--danger"
              onClick={() => void flow.runCancelDownload()}
            >
              取消下载
            </button>
          ) : null}
        </div>

        {flow.progress ? renderProgressBlock(flow.progress) : null}

        {hasUpdate && flow.info?.notes ? (
          <div
            style={{
              whiteSpace: 'pre-wrap',
              fontSize: 12,
              lineHeight: 1.65,
              color: 'var(--muted)',
              maxHeight: 180,
              overflowY: 'auto',
              padding: '8px 10px',
              borderRadius: 'var(--r)',
              background: 'var(--panel)',
            }}
          >
            {flow.info.notes}
          </div>
        ) : null}

        {flow.needPermission ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p className="jz-hint" style={{ margin: 0 }}>
              首次安装需授予「安装未知应用」权限。开启后回到本页，无需重新下载。
            </p>
            <div className="jz-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="jz-chip is-on"
                onClick={() => void flow.runOpenInstallSettings()}
              >
                去开启安装权限
              </button>
              {downloadedPkg ? (
                <button
                  type="button"
                  className="jz-chip"
                  disabled={flow.installing}
                  onClick={() => void flow.runInstall(downloadedPkg.filePath)}
                >
                  安装已下载的包
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {flow.message ? <p className="jz-hint" style={{ margin: 0 }}>{flow.message}</p> : null}
        {flow.errorText ? (
          <p className="jz-hint" style={{ margin: 0, color: 'var(--danger)' }}>{flow.errorText}</p>
        ) : null}
      </div>
    </div>
  );
}

function shouldPromptForVersion(latestVersion: string): boolean {
  const skipped = safeStorageGet(STORAGE_SKIPPED_VERSION);
  if (skipped && skipped === latestVersion) return false;
  const lastAt = Number(safeStorageGet(STORAGE_LAST_PROMPT_AT) || '0');
  const lastVer = safeStorageGet(STORAGE_LAST_PROMPT_VER);
  if (lastVer === latestVersion && Number.isFinite(lastAt) && Date.now() - lastAt < PROMPT_SNOOZE_MS) {
    return false;
  }
  return true;
}

/**
 * 静默自动检查更新：挂载在 App 根部一次。仅原生 Android 生效，启动 10 秒后后台检查，
 * 距上次自动检查不足 20 小时跳过；有新版本且未被忽略/稍后抑制时展示非阻断浮动提示。
 */
export function SilentUpdateChecker() {
  const nativeAndroid = isAndroidUpdaterPlatform();
  const { versionName, refresh } = useNativeAppInfo();
  const flow = useUpdateActions(versionName, refresh);
  const downloadedPkg = flow.downloaded;
  const [promptUpdate, setPromptUpdate] = useState<UpdateCheckResult | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (!nativeAndroid) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      const lastAuto = Number(safeStorageGet(STORAGE_LAST_AUTO_CHECK) || '0');
      if (Number.isFinite(lastAuto) && Date.now() - lastAuto < AUTO_CHECK_THROTTLE_MS) return;
      safeStorageSet(STORAGE_LAST_AUTO_CHECK, String(Date.now()));
      try {
        const r = await JizuraUpdater.checkUpdate({ silent: true });
        if (cancelled || !r || !r.ok || !r.hasUpdate || !r.latestVersion) return;
        const latest = displayVersion(r.latestVersion);
        if (!shouldPromptForVersion(latest)) return;
        safeStorageSet(STORAGE_LAST_PROMPT_AT, String(Date.now()));
        safeStorageSet(STORAGE_LAST_PROMPT_VER, latest);
        setPromptUpdate({ ...r, latestVersion: latest });
      } catch {
        // 静默检查：网络失败、弱网、离线均不打扰用户
      }
    }, AUTO_CHECK_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [nativeAndroid]);

  if (!nativeAndroid) return null;

  const latest = promptUpdate ? displayVersion(promptUpdate.latestVersion) : '';
  const downloadedReady = !!flow.downloaded && flow.downloaded.version === latest;

  const snoozeLater = (): void => {
    if (promptUpdate?.latestVersion) {
      safeStorageSet(STORAGE_LAST_PROMPT_AT, String(Date.now()));
      safeStorageSet(STORAGE_LAST_PROMPT_VER, promptUpdate.latestVersion);
    }
    setPromptUpdate(null);
    setModalOpen(false);
  };

  const ignoreVersion = (): void => {
    if (promptUpdate?.latestVersion) {
      safeStorageSet(STORAGE_SKIPPED_VERSION, promptUpdate.latestVersion);
    }
    setPromptUpdate(null);
    setModalOpen(false);
  };

  const closeModalOnly = (): void => {
    setModalOpen(false);
  };

  const onImmediateUpdate = (): void => {
    if (!promptUpdate) return;
    setModalOpen(true);
    void flow.runDownload(promptUpdate);
  };

  return createPortal(
    <>
      {promptUpdate && !modalOpen ? (
        <div
          role="status"
          style={{
            position: 'fixed',
            left: '50%',
            bottom: 'calc(var(--sat, 0px) + 76px)',
            transform: 'translateX(-50%)',
            width: 'min(420px, calc(100vw - 24px))',
            zIndex: 1180,
            padding: 14,
            borderRadius: 'var(--r-lg)',
            background: 'var(--panel)',
            border: '1px solid var(--line2)',
            boxShadow: '0 8px 28px rgba(0,0,0,0.35)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
            发现新版本 v{latest}
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            当前版本 v{displayVersion(versionName)}
            {promptUpdate.sizeBytes ? ` · 安装包 ${formatMb(promptUpdate.sizeBytes)}` : ''}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
            <button
              type="button"
              className="jz-chip is-on"
              onClick={onImmediateUpdate}
            >
              立即更新
            </button>
            <button
              type="button"
              className="jz-chip"
              onClick={() => setModalOpen(true)}
              aria-label="查看更新详情"
            >
              详情
            </button>
            <button
              type="button"
              className="jz-chip jz-chip--sm"
              onClick={snoozeLater}
            >
              稍后
            </button>
            <button
              type="button"
              className="jz-chip jz-chip--sm"
              onClick={ignoreVersion}
            >
              忽略此版本
            </button>
          </div>
        </div>
      ) : null}

      {modalOpen && promptUpdate ? (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={`更新到 v${latest}`}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1500,
            display: 'grid',
            placeItems: 'center',
            background: 'rgba(0,0,0,0.45)',
            padding: 20,
          }}
          onClick={closeModalOnly}
        >
          <div
            style={{
              width: 'min(440px, 100%)',
              maxHeight: '80vh',
              overflowY: 'auto',
              borderRadius: 'var(--r-lg)',
              background: 'var(--panel)',
              border: '1px solid var(--line2)',
              padding: 18,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: 0, fontSize: 16, color: 'var(--text)' }}>
              发现新版本 v{latest}
            </h3>
            <p className="jz-hint" style={{ margin: 0 }}>
              当前版本 v{displayVersion(versionName)}
            </p>
            {promptUpdate.notes ? (
              <div
                style={{
                  whiteSpace: 'pre-wrap',
                  fontSize: 12,
                  lineHeight: 1.7,
                  color: 'var(--muted)',
                  maxHeight: 240,
                  overflowY: 'auto',
                  padding: '10px 12px',
                  borderRadius: 'var(--r)',
                  background: 'var(--raised)',
                }}
              >
                {promptUpdate.notes}
              </div>
            ) : null}

            {flow.progress ? renderProgressBlock(flow.progress) : null}
            {flow.message ? <p className="jz-hint" style={{ margin: 0 }}>{flow.message}</p> : null}
            {flow.errorText ? (
              <p className="jz-hint" style={{ margin: 0, color: 'var(--danger)' }}>{flow.errorText}</p>
            ) : null}

            {flow.needPermission ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="jz-chip is-on"
                  onClick={() => void flow.runOpenInstallSettings()}
                >
                  去开启安装权限
                </button>
                {downloadedPkg ? (
                  <button
                    type="button"
                    className="jz-chip"
                    onClick={() => void flow.runInstall(downloadedPkg.filePath)}
                  >
                    安装已下载的包
                  </button>
                ) : null}
              </div>
            ) : null}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
              {!flow.downloading ? (
                <button
                  type="button"
                  className="jz-btn-primary"
                  style={{ padding: '10px 16px', fontSize: 13 }}
                  disabled={flow.installing}
                  onClick={() => void flow.runDownload(promptUpdate)}
                >
                  {downloadedReady ? '立即安装' : '下载并安装'}
                </button>
              ) : (
                <button
                  type="button"
                  className="jz-chip jz-chip--danger"
                  onClick={() => void flow.runCancelDownload()}
                >
                  取消下载
                </button>
              )}
              <button type="button" className="jz-chip" onClick={closeModalOnly}>
                关闭
              </button>
              <button type="button" className="jz-chip jz-chip--sm" onClick={snoozeLater}>
                稍后提醒
              </button>
              <button type="button" className="jz-chip jz-chip--sm" onClick={ignoreVersion}>
                忽略此版本
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>,
    document.body,
  );
}