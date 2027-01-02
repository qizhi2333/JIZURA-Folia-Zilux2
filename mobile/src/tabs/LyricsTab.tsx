/**
 * src/tabs/LyricsTab.tsx —— 「歌词」域
 * ---------------------------------------------------------------------------
 * 歌词编辑（受控 + 程序性改写回写）+ 语法说明 + 音乐与时间（载入音乐 / BPM / 偏移 /
 * 行间距 / 吸附）+ LRC 载入保存 + 行列表 + TAP 打轴面板。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { askConfirm } from '../components/ConfirmDialog';
import { useSheet } from '../components/SheetHost';
import { Segmented } from '../components/Segmented';
import { Stepper } from '../components/Stepper';
import { SwitchRow } from '../components/SwitchRow';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineEvent, useEngineSelector } from '../engine/useEngine';
import { LineList } from '../features/LineList';
import { TapPanel } from '../features/TapPanel';
import { useI18n } from '../i18n';

interface AsrPlugin {
  ensureModel(): Promise<{ ok: boolean; installed?: boolean; dir?: string; bytes?: number; modelBytes?: number; tokensBytes?: number; error?: string }>;
  pickAudio(): Promise<{ ok: boolean; uri?: string; name?: string; cancelled?: boolean; error?: string }>;
  transcribe(options: { uri: string; language: string }): Promise<{
    ok: boolean; error?: string; language?: string; segments?: unknown[];
    srt?: string; lrc?: string; duration?: number;
  }>;
  modelStatus(): Promise<{
    ok: boolean; installed?: boolean; modelBytes?: number; tokensBytes?: number; freeBytes?: number; error?: string;
  }>;
  importModelZip(options?: { uri?: string }): Promise<{ ok: boolean; bytes?: number; message?: string; cancelled?: boolean; error?: string }>;
  importModelDir(options?: { uri?: string }): Promise<{ ok: boolean; bytes?: number; message?: string; cancelled?: boolean; error?: string }>;
  deleteModel(): Promise<{ ok: boolean; error?: string }>;
  addListener(
    eventName: 'asrProgress',
    listener: (data: { percent: number; stage: string }) => void,
  ): Promise<PluginListenerHandle>;
}
const JizuraAsr = registerPlugin<AsrPlugin>('JizuraAsr');

export default function LyricsTab() {
  const { t } = useI18n();
  const sheet = useSheet();
  const project = useEngineSelector((s) => s.project);
  const audio = useEngineSelector((s) => s.audio);
  const lineCount = useEngineSelector((s) => s.plan?.lines?.length ?? 0);
  /* ★ 订阅 plan 引用：间奏存在 project.timing.interludes（就地替换，project 引用不变），
     增删间奏不改变行数；只靠 lineCount 不会重渲染。replan() 会换新 plan 引用，以此触发刷新。 */
  useEngineSelector((s) => s.plan);
  const [lyrics, setLyrics] = useState('');
  const [showSyntax, setShowSyntax] = useState(false);
  const [audioNote, setAudioNote] = useState('');
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrLang, setAsrLang] = useState('zh');
  const [asrProgress, setAsrProgress] = useState(0);
  const [asrStage, setAsrStage] = useState('');
  const [modelAvailable, setModelAvailable] = useState(false);
  const [modelInstalled, setModelInstalled] = useState<boolean | null>(null);
  const [modelBytes, setModelBytes] = useState(0);
  const audioFileRef = useRef<HTMLInputElement | null>(null);
  const lrcFileRef = useRef<HTMLInputElement | null>(null);
  const importBusyRef = useRef(false);

  const refreshModelStatus = useCallback(async (): Promise<boolean> => {
    if (!Capacitor.isNativePlatform()) {
      setModelAvailable(false);
      return false;
    }
    try {
      const st = await JizuraAsr.modelStatus();
      if (st && st.ok) {
        setModelAvailable(true);
        setModelInstalled(!!st.installed);
        setModelBytes(Number(st.modelBytes) || 0);
        return !!st.installed;
      }
    } catch {
      // 插件未注册或旧版本无该方法时不显示管理行，避免 web 预览报错
    }
    setModelAvailable(false);
    return false;
  }, []);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) void refreshModelStatus();
  }, [refreshModelStatus]);

  /** 在 asrBusy 期间复用同一进度监听执行导入动作 */
  const runModelImport = useCallback(async (
    action: () => Promise<{ ok: boolean; bytes?: number; message?: string; cancelled?: boolean; error?: string }>,
    label: string,
  ): Promise<boolean> => {
    if (importBusyRef.current) return false;
    importBusyRef.current = true;
    setAsrBusy(true);
    setAsrProgress(1);
    setAsrStage(label);
    let progressListener: PluginListenerHandle | null = null;
    try {
      progressListener = await JizuraAsr.addListener('asrProgress', (d) => {
        setAsrProgress(Math.max(0, Math.min(100, Number(d.percent) || 0)));
        setAsrStage(String(d.stage || '导入模型...'));
      });
      const r = await action();
      if (r.cancelled) return false;
      if (!r.ok) throw new Error(r.error || '模型导入失败');
      setAsrProgress(100);
      setAsrStage('模型安装完成');
      await refreshModelStatus();
      getApp()?.view.onToast(r.message || '语音模型导入成功');
      return true;
    } catch (e) {
      getApp()?.view.onToast('导入失败：' + (e instanceof Error ? e.message : String(e)));
      return false;
    } finally {
      if (progressListener) await progressListener.remove();
      importBusyRef.current = false;
      setAsrBusy(false);
    }
  }, [refreshModelStatus]);

  const handleImportZip = useCallback((): Promise<boolean> => (
    runModelImport(() => JizuraAsr.importModelZip(), '导入模型...')
  ), [runModelImport]);

  const handleImportDir = useCallback((): Promise<boolean> => (
    runModelImport(() => JizuraAsr.importModelDir(), '导入模型文件夹...')
  ), [runModelImport]);

  const handleDeleteModel = async (): Promise<void> => {
    if (asrBusy || importBusyRef.current) return;
    if (!window.confirm('确定删除已安装的语音识别模型吗？删除后再次识别前需要重新导入模型包。')) return;
    try {
      const r = await JizuraAsr.deleteModel();
      if (!r.ok) throw new Error(r.error || '删除失败');
      await refreshModelStatus();
      getApp()?.view.onToast('语音模型已删除');
    } catch (e) {
      getApp()?.view.onToast('删除失败：' + (e instanceof Error ? e.message : String(e)));
    }
  };

  /* 初始化 / 项目替换 / 程序性改写 → 回写受控 textarea */
  useEffect(() => {
    setLyrics(String(project?.lyrics ?? ''));
  }, [project?.lyrics]);
  useEngineEvent('lyrics', (v) => setLyrics(v));
  useEngineEvent('audio', ({ name, note }) => setAudioNote(note ? `${name}（${note}）` : name || ''));

  /* 编辑撤销栈（歌词 / 时间的手改）—— 等价原 btnUndoEdit + 键盘 Ctrl+Y 重做。
     移动端无键盘，故把「撤销 / 重做」显式落成控件（功能零丢失）。 */
  const [editStack, setEditStack] = useState<{ undo: number; redo: number }>({ undo: 0, redo: 0 });
  const refreshEditStack = useCallback((): void => {
    const st = getApp()?.state as { undo?: { undo?: unknown[]; redo?: unknown[] } } | undefined;
    setEditStack({ undo: st?.undo?.undo?.length ?? 0, redo: st?.undo?.redo?.length ?? 0 });
  }, []);
  useEffect(() => refreshEditStack(), [refreshEditStack]);
  useEngineEvent('editStack', refreshEditStack);

  const J = getEngine();
  const timing = project?.timing || {};
  /* 间奏（project.timing.interludes）：独立数据，不写进歌词文本，增删不会让行号错位 */
  const interludes: Array<{ id: string; start: number; end: number }> = (timing as { interludes?: Array<{ id: string; start: number; end: number }> }).interludes || [];
  const interludeSupported = !!J?.EDIT_EXT && typeof getApp()?.actions.addInterlude === 'function';
  const fmtSec = (v: number): string => {
    const s = Math.max(0, v);
    return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${String(Math.floor((s % 1) * 100)).padStart(2, '0')}`;
  };
  const lang = J?.LANG_LABEL?.[project?.lang] ? project.lang : 'auto';
  const resolved = J ? J.LANG_LABEL[J.resolveLang(project)] : '';

  const onLrcFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    if (file.size > 2e6) {
      getApp()?.view.onToast('LRC 文件太大');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      let text = '';
      if (J && typeof J.decodeLyricBytes === 'function') {
        // v0.14.2 起引擎自带 GB18030 / GBK / Shift_JIS / UTF-8 自动判定
        text = String(J.decodeLyricBytes(buf) || '');
      } else {
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch {
          text = new TextDecoder('shift_jis').decode(buf);
        }
      }
      if (project?.lyrics?.trim()) {
        const go = await askConfirm({
          message: '要用歌词文件的内容替换当前歌词吗？（各行时间、指定和导出范围也会清除。可用“撤销”恢复）',
          okLabel: '替换',
          danger: true,
        });
        if (!go) return;
      }
      getApp()?.actions.loadLrc?.(text);
    } catch {
      getApp()?.view.onToast('无法读取 LRC');
    }
  };

  const onAsrClick = async (): Promise<void> => {
    if (!Capacitor.isNativePlatform()) {
      getApp()?.view.onToast('语音识别在安卓 / 桌面内置版可用');
      return;
    }
    setAsrBusy(true);
    setAsrProgress(0);
    setAsrStage('准备中');
    let progressListener: PluginListenerHandle | null = null;
    try {
      progressListener = await JizuraAsr.addListener('asrProgress', (d) => {
        setAsrProgress(Math.max(0, Math.min(100, Number(d.percent) || 0)));
        setAsrStage(String(d.stage || '处理中'));
      });
      const st = await JizuraAsr.ensureModel();
      if (!st.ok) {
        setModelInstalled(false);
        setModelAvailable(true);
        // 先结束当前忙碌态与进度监听，再弹导入确认，避免弹窗期间 asrProgress 竞争
        if (progressListener) {
          await progressListener.remove();
          progressListener = null;
        }
        setAsrBusy(false);
        setAsrProgress(0);
        setAsrStage('');
        const goImport = window.confirm(
          '尚未安装语音识别模型（安装包不附带模型）。\n\n点击「确定」立即选择下载好的模型包 (.zip) 导入；点击「取消」稍后再导入。',
        );
        if (goImport) {
          const imported = await handleImportZip();
          if (imported) getApp()?.view.onToast('模型已安装，请再次点击「语音识别字幕」开始识别');
        }
        return;
      }
      /* ★ 必须由原生 SAF 选择器返回 content:// URI。
         Android WebView 的 <input type=file> 只有 blob: URL，
         MediaExtractor 不支持它，会直接报 Failed to instantiate extractor。 */
      const picked = await JizuraAsr.pickAudio();
      if (!picked.ok) {
        if (picked.cancelled) return;
        throw new Error(picked.error || '没有取得音频文件');
      }
      if (!picked.uri) throw new Error('文件选择器返回的 URI 为空');
      if (project?.lyrics?.trim()) {
        const go = await askConfirm({
          message: `语音识别会用「${picked.name || '所选音频'}」替换当前歌词与各行时间（可用“撤销”恢复）。继续吗？`,
          okLabel: '替换',
          danger: true,
        });
        if (!go) return;
      }
      const r = await JizuraAsr.transcribe({ uri: picked.uri, language: asrLang });
      if (!r.ok || !r.lrc) throw new Error(r.error || '识别结果为空');
      setAsrProgress(100);
      setAsrStage('完成');
      getApp()?.actions.loadLrc?.(r.lrc);
      getApp()?.view.onToast(`识别完成：${r.segments?.length ?? 0} 行`);
    } catch (e) {
      getApp()?.view.onToast('识别失败：' + (e instanceof Error ? e.message : String(e)));
    } finally {
      if (progressListener) await progressListener.remove();
      setAsrBusy(false);
    }
  };

  return (
    <section className="jz-pane jz-pane--lyrics">
      {/* 歌词 */}
      <div className="jz-sec">
        <div className="jz-sec__head">
          <h3>{t('lyrics.lyricText')}</h3>
          <button type="button" className="jz-chip jz-chip--sm" aria-expanded={showSyntax} onClick={() => setShowSyntax((v) => !v)}>
            {t('lyrics.syntaxHelp')}
          </button>
        </div>
        {showSyntax ? (
          <p className="jz-hint">1 行 = 1 句；空行留短暂停顿；[间奏 8] 生成 8 秒间奏；`/` 切分、`*强调*`、行末 `!`、`|` 注释。</p>
        ) : null}
        <textarea
          className="jz-lyrics__area"
          value={lyrics}
          aria-label={t('lyrics.lyricText')}
          onChange={(e) => {
            setLyrics(e.target.value);
            getApp()?.actions.setLyricText?.(e.target.value);
          }}
        />
        <div className="jz-sheet-actions">
          <button type="button" className="jz-chip" disabled={asrBusy} onClick={() => void onAsrClick()}>
            {asrBusy ? '识别中…' : '语音识别字幕'}
          </button>
          <button type="button" className="jz-chip" onClick={() => lrcFileRef.current?.click()}>
            {t('lyrics.loadLrc')}
          </button>
          <button type="button" className="jz-chip" onClick={() => void getApp()?.actions.saveLrc?.()}>
            {t('lyrics.saveLrc')}
          </button>
          <button
            type="button"
            className="jz-chip jz-chip--danger"
            onClick={() => {
              void (async () => {
                if (project?.lyrics?.trim()) {
                  const go = await askConfirm({
                    message: '要清除全部歌词与手动时间吗？（可用“撤销”恢复）',
                    okLabel: '清除',
                    danger: true,
                  });
                  if (!go) return;
                }
                getApp()?.actions.clearLyrics?.();
              })();
            }}
          >
            {t('lyrics.clearLyrics')}
          </button>
        </div>
        {modelAvailable ? (
          <div className="jz-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <span className="jz-row__label">
              <span>
                {modelInstalled
                  ? `模型已就绪（约 ${(modelBytes / (1024 * 1024)).toFixed(0)} MB）`
                  : '未安装模型（安装包不含模型）'}
              </span>
            </span>
            <div className="jz-sheet-actions" style={{ margin: 0, flexWrap: 'wrap' }}>
              <button type="button" className="jz-chip jz-chip--sm" disabled={asrBusy} onClick={() => void handleImportZip()}>
                📦 导入模型包
              </button>
              <button type="button" className="jz-chip jz-chip--sm" disabled={asrBusy} onClick={() => void handleImportDir()}>
                📂 导入文件夹
              </button>
              {modelInstalled ? (
                <button type="button" className="jz-chip jz-chip--sm jz-chip--danger" disabled={asrBusy} onClick={() => void handleDeleteModel()}>
                  🗑 删除模型
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="jz-row">
          <span className="jz-row__label"><span>识别语言</span></span>
          <Segmented<string>
            value={asrLang}
            options={[
              { value: 'zh', label: '中文' },
              { value: 'yue', label: '粤语' },
              { value: 'en', label: 'EN' },
              { value: 'ja', label: '日本語' },
              { value: 'auto', label: '自动' },
            ]}
            onChange={setAsrLang}
            ariaLabel="识别语言"
          />
        </div>
        {asrBusy || asrProgress > 0 ? (
          <div className="jz-asr-progress" role="status" aria-live="polite">
            <div className="jz-asr-progress__meta">
              <span>{asrStage || '处理中'}</span>
              <span>{Math.round(asrProgress)}%</span>
            </div>
            <div className="jz-asr-progress__bar">
              <i style={{ width: `${Math.max(0, Math.min(100, asrProgress))}%` }} />
            </div>
          </div>
        ) : null}
      </div>

      {/* 音乐与时间 */}
      <div className="jz-sec">
        <div className="jz-sec__head">
          <h3>{t('lyrics.musicTime')}</h3>
        </div>
        <div className="jz-row">
          <button type="button" className="jz-chip" onClick={() => audioFileRef.current?.click()}>
            {audio ? t('lyrics.reloadAudio') : t('lyrics.loadAudio')}
          </button>
          <span className="jz-hint">{audioNote || (audio ? t('common.loading') : t('lyrics.audioNone'))}</span>
        </div>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('lyrics.bpm')}</span>
          </span>
          <Stepper value={timing.bpm || 0} min={0} max={400} step={1} ariaLabel={t('lyrics.bpm')} onChange={(v) => getApp()?.actions.setBpm?.(v)} />
          {audio?.bpm ? <span className="jz-badge">{`自动 ${Math.round(audio.bpm)}`}</span> : null}
        </div>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('lyrics.offset')}</span>
          </span>
          <Stepper value={timing.offset ?? 0.4} min={0} max={10} step={0.05} precision={2} ariaLabel={t('lyrics.offset')} onChange={(v) => getApp()?.actions.setOffset?.(v)} />
        </div>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('lyrics.lyricOffset')}</span>
          </span>
          <Stepper
            value={timing.lyricOffset ?? 0}
            min={-10}
            max={10}
            step={0.01}
            precision={2}
            ariaLabel={t('lyrics.lyricOffset')}
            onChange={(v) => getApp()?.actions.setLyricOffset?.(v)}
          />
        </div>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('lyrics.lineScale')}</span>
          </span>
          <Stepper value={timing.lineScale ?? 1} min={0.3} max={4} step={0.05} precision={2} ariaLabel={t('lyrics.lineScale')} onChange={(v) => getApp()?.actions.setLineScale?.(v)} />
        </div>
        <SwitchRow label={t('lyrics.snap')} checked={!!timing.snap} onChange={(on) => getApp()?.actions.setSnap?.(on)} />
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('lyrics.langAuto', { lang: resolved })}</span>
          </span>
          <Segmented<string>
            value={lang}
            options={[
              { value: 'auto', label: t('common.auto') },
              ...(((J?.LANGS || []) as string[]).filter((l) => l !== 'auto').map((l) => ({ value: l, label: J.LANG_LABEL[l] }))),
            ]}
            onChange={(v) => getApp()?.actions.setLang?.(v)}
            ariaLabel={t('lyrics.langAuto', { lang: resolved })}
          />
        </div>
        <div className="jz-sheet-actions">
          <button type="button" className="jz-chip" onClick={() => getApp()?.actions.setTimingLineTimesEmpty?.()}>
            {t('lyrics.resetTimes')}
          </button>
        </div>
      </div>

      {/* 间奏 */}
      <div className="jz-sec">
        <div className="jz-sec__head">
          <h3>{t('interlude.title')}</h3>
          <span className="jz-badge">{interludes.length}</span>
        </div>
        {interludeSupported ? (
          <>
            <div className="jz-sheet-actions">
              <button type="button" className="jz-chip" onClick={() => getApp()?.actions.addInterlude?.(getApp()?.state.t ?? 0, 4)}>
                {t('interlude.insert')}
              </button>
            </div>
            {interludes.length ? (
              interludes.map((il, n) => (
                <div key={il.id} className="jz-row">
                  <button
                    type="button"
                    className="jz-row jz-row--btn"
                    style={{ flex: 1, minWidth: 0, paddingLeft: 0 }}
                    onClick={() => getApp()?.actions.seek?.(il.start)}
                    aria-label={t('interlude.goto')}
                  >
                    <span className="jz-row__label">
                      <span>{t('interlude.item', { n: n + 1 })}</span>
                      <small>
                        {fmtSec(il.start)} → {fmtSec(il.end)} · {(il.end - il.start).toFixed(1)}s
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="jz-icon-btn jz-icon-btn--danger jz-icon-btn--sm"
                    aria-label={t('common.delete')}
                    title={t('common.delete')}
                    onClick={() => getApp()?.actions.removeInterlude?.(il.id)}
                  >
                    ✕
                  </button>
                </div>
              ))
            ) : (
              <p className="jz-hint">{t('interlude.empty')}</p>
            )}
          </>
        ) : (
          <p className="jz-hint">间奏功能需要 core/edit-ext.js</p>
        )}
      </div>

      {/* TAP 打轴 */}
      <div className="jz-sec">
        <div className="jz-sec__head">
          <h3>{t('tap.title')}</h3>
          <button type="button" className="jz-chip jz-chip--sm" onClick={() => sheet.open('tapHelp')}>
            {t('tap.help')}
          </button>
        </div>
        <TapPanel />
      </div>

      {/* 行列表 */}
      <div className="jz-sec">
        <div className="jz-sec__head">
          <h3>{t('lyrics.lineList')}</h3>
          <button
            type="button"
            className="jz-icon-btn jz-icon-btn--sm"
            disabled={!editStack.undo}
            aria-label={t('common.undo')}
            title={t('common.undo')}
            onClick={() => getApp()?.actions.undo?.()}
          >
            ↶
          </button>
          <button
            type="button"
            className="jz-icon-btn jz-icon-btn--sm"
            disabled={!editStack.redo}
            aria-label={t('common.redo')}
            title={t('common.redo')}
            onClick={() => getApp()?.actions.redo?.()}
          >
            ↷
          </button>
          <span className="jz-badge">{t('lyrics.linesInfo', { n: lineCount })}</span>
        </div>
        <LineList onSelectLine={(i) => sheet.open('line', { index: i })} onStartTap={(i) => getApp()?.actions.tapStart?.(i)} />
      </div>

      <input
        ref={audioFileRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void getApp()?.actions.loadAudioFile?.(f);
          e.target.value = '';
        }}
      />
      <input
        ref={lrcFileRef}
        type="file"
        accept=".lrc,.srt,.vtt,text/plain"
        hidden
        onChange={(e) => {
          void onLrcFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </section>
  );
}
