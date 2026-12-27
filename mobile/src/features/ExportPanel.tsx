/**
 * src/features/ExportPanel.tsx —— 导出域
 * ---------------------------------------------------------------------------
 * 对标结论（MOBILE-UI-BENCHMARK §3 问题 4）：
 *   - 画幅 / 分辨率 / 帧率 / 画质 **分开设置**；画幅与分辨率解耦
 *   - **不承诺后台**：导出态锁导航（App 监听 snapshot.exporting）+ 屏幕常亮 + 可取消
 *   - 真实「已编码 X / Y 帧」进度（禁假进度）+ >10s 无变化提示卡住
 *   - 失败三选：重试 / 降低分辨率重试 / 改导出 PNG 序列
 *   - 结果交付：底部抽屉「已保存 / 分享 / 打开所在位置」，主按钮为「分享」
 *   - 1440p / 4K 全暴露但强制流式写盘 + 橙色提示（不裁剪分辨率）
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { BottomSheet } from '../components/BottomSheet';
import { askConfirm } from '../components/ConfirmDialog';
import { Segmented } from '../components/Segmented';
import { Stepper } from '../components/Stepper';
import { SwitchRow } from '../components/SwitchRow';
import {
  canPickAndSave,
  isCapacitor,
  probeExportCapability,
  probeRecorderMimes,
  type ExportCapability,
} from '../export/capability';
import {
  getSavePlacePref,
  pickAndSave,
  saveToMovies,
  setSavePlacePref,
  shareBlob,
  type SavePlace,
  type SavePlacePref,
} from '../export/nativeSave';
import {
  cancelExport,
  runExport,
  type ExportKind,
  type ExportOutcome,
  type ExportProgressState,
  type ExportRawError,
} from '../export/exportRunner';
export interface ExportPanelProps {
  onOpenSheet: (name: string, props?: Record<string, unknown>) => void;
}

function fmtSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / 1048576).toFixed(1)}MB`;
}

export function ExportPanel({ onOpenSheet }: ExportPanelProps) {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  const plan = useEngineSelector((s) => s.plan);
  const rangeLines = useEngineSelector((s) => {
    const r = s.project?.exportRange;
    const n = s.plan?.lines?.length ?? 0;
    if (!r || !n || !(r.from >= 0)) return null;
    return { from: r.from, to: r.to };
  }, (a, b) => (a?.from === b?.from && a?.to === b?.to) || (!a && !b));

  const [cap, setCap] = useState<ExportCapability | null>(null);
  const [running, setRunning] = useState(false);
  const [prog, setProg] = useState<ExportProgressState | null>(null);
  const [outcome, setOutcome] = useState<ExportOutcome | null>(null);
  /* ★ 常驻错误提示：失败信息不再只活在一闪而过的底部抽屉里。
     独立于 outcome（关掉抽屉后仍留在导出页），直到下次导出或用户手动清除。 */
  const [lastError, setLastError] = useState<{ msg: string; path: string | null; raw?: ExportRawError; mime?: string | null; res?: number; fps?: number } | null>(null);
  const [copied, setCopied] = useState(false);
  /* ★ 保存位置偏好（仅原生）：相册（默认）/ 每次询问。持久化于 localStorage。 */
  const [nativeEnv, setNativeEnv] = useState<boolean>(() => isCapacitor());
  useEffect(() => {
    const id = window.setInterval(() => {
      const v = isCapacitor();
      setNativeEnv((prev) => (prev === v ? prev : v));
    }, 250);
    return () => window.clearInterval(id);
  }, []);
  const [savePlacePref, setSavePlacePrefState] = useState<SavePlacePref>(() => getSavePlacePref());
  /* ★ 结果抽屉里二次保存（相册 / 另存）的真实结果 —— 覆盖 outcome.place 的初始值。 */
  const [saveResult, setSaveResult] = useState<{ place: SavePlace; displayPath?: string; error?: string } | null>(null);
  const [savingElsewhere, setSavingElsewhere] = useState(false);
  const lastKind = useRef<ExportKind>('mp4');
  /** 防重入（并发 start 会顶掉进行中的导出 UI）。 */
  const busyRef = useRef(false);

  const aspect = project?.aspect ?? '16:9';
  const res = Number(project?.res) || 1080;
  const fps = Number(project?.fps) || 30;
  const quality = project?.quality || 'high';
  const keyBg = project?.keyBg || '';
  const centerFree = !!project?.centerFree;
  const centerDir = project?.centerDir === 'lr' ? 'lr' : 'tb';
  const includeAudio = project?.includeAudio !== false;
  const audio = useEngineSelector((s) => s.audio);
  /* 有音频名但当前没有音频对象 → 上次的歌未恢复（IndexedDB 被回收）或从未在本机载入。
     此时若仍导出，会得到无声视频 → 明确提示并让用户重选，绝不静默导出。 */
  const audioMissing = includeAudio && !!project?.audioName && !audio;
  const nLines = plan?.lines?.length ?? 0;
  const audioFileRef = useRef<HTMLInputElement | null>(null);

  /* 能力探测（画幅 / 分辨率 / 帧率变化时重探；复用引擎 J.pickVideoCodec） */
  useEffect(() => {
    let alive = true;
    void probeExportCapability(project).then((c) => {
      if (alive) setCap(c);
    });
    return () => {
      alive = false;
    };
  }, [aspect, res, fps, project]);

  const J = getEngine();
  const design = J && J.designSize ? J.designSize(aspect) : [1920, 1080];
  const tall = design[1] > design[0] * 1.1;

  const start = useCallback(
    async (kind: ExportKind, lowerRes = false): Promise<void> => {
      // ★ 防重入：连点（或「确认框 + 主按钮」叠加）若并发进入，第二次 runExport 会立刻
      //   返回「已有导出进行中」，并把 running 置回 false → **第一次导出的进度浮层被顶掉**，
      //   用户看到的就是「浮层闪一下消失」。这里直接忽略并发请求，绝不打断进行中的导出。
      if (busyRef.current) return;
      busyRef.current = true;
      try {
        // 防「静默导出无声视频」：有音频名却无音频对象时二次确认。
        // ★ 必须走应用内确认框：window.confirm 在 Android WebView / Capacitor 下
        //   不可靠（实测：不弹框、或弹出后瞬间被关闭并立即返回 false），
        //   会把导出**静默拦掉** —— 用户看到界面闪一瞬就没了，导出根本没开始。
        const st = getApp()?.state;
        const inc = st?.project?.includeAudio !== false;
        if (inc && st?.project?.audioName && !st?.audio) {
          const go = await askConfirm({
            message: t('export.audioSilentConfirm'),
            okLabel: t('export.audioSilentOk'),
            cancelLabel: t('common.cancel'),
          });
          if (!go) return;
        }
        lastKind.current = kind;
        setOutcome(null);
        setLastError(null);
        setCopied(false);
        setSaveResult(null);
        setRunning(true);
        let r: ExportOutcome;
        try {
          r = await runExport({ kind, lowerRes, onProgress: setProg });
        } catch (err) {
          // 兜底：runExport 内部虽已捕获绝大多数异常，但能力探测等在 try 之外，
          // 万一它 reject，也绝不让「进度浮层卡死」+「错误丢失」同时发生。
          r = { ok: false, kind, error: err instanceof Error ? err.message : String(err) };
        }
        setRunning(false);
        setProg(null);
        if (r.cancelled) {
          // ★ 只有**用户点了「取消导出」**才会走到这里（runExport 已把「非用户主动的中止」
          //   归入 error 通道）。温和提示即可，不再静默 return —— 但也绝不误报成失败。
          getApp()?.view?.onToast?.(t('export.cancelled'));
          return;
        }
        setOutcome(r);
        if (!r.ok) {
          // ★ 失败信息双通道：① 常驻面板（可读、可复制、含原始异常诊断）② 控制台（便于日后抓日志）
          setLastError({ msg: r.error || t('export.codecUnavailable'), path: cap?.path ?? null, raw: r.rawError, mime: cap?.recorderMime || null, res, fps });
          // eslint-disable-next-line no-console
          console.error(`[export] 导出失败（通路=${cap?.path ?? '-'}）：${r.error || ''}`, {
            kind: r.kind,
            path: cap?.path ?? null,
            recorderMime: cap?.recorderMime ?? null,
            raw: r.rawError ?? null,
          });
        }
      } finally {
        busyRef.current = false;
      }
    },
    [t, cap],
  );

  /**
   * 结果抽屉里的二次保存（仅原生）：相册 / 另存到其他位置。
   * 失败一律**如实**写入 saveResult（绝不谎报），用户取消则温和提示。
   */
  const saveFromOutcome = useCallback(
    async (method: 'movies' | 'saf'): Promise<void> => {
      const o = outcome;
      if (!o?.blob || !o.name) return;
      const mime = o.blob.type || (o.ext === 'webm' ? 'video/webm' : 'video/mp4');
      setSavingElsewhere(true);
      try {
        const r = method === 'movies' ? await saveToMovies(o.blob, o.name, mime) : await pickAndSave(o.blob, o.name, mime);
        if (r.ok) setSaveResult({ place: method === 'movies' ? 'movies' : 'saf', displayPath: r.displayPath });
        else if (r.cancelled) getApp()?.view?.onToast?.(t('export.declined'));
        else setSaveResult({ place: 'declined', error: r.error });
      } finally {
        setSavingElsewhere(false);
      }
    },
    [outcome, t],
  );

  /* ★ 诊断（仅失败时展示）：MediaRecorder 全候选 isTypeSupported 结果。
     真机上报时一眼可见「设备声称支持哪些录制格式」，定位 Android WebView 撒谎。 */
  const mimeProbeText = useCallback((): string => {
    try {
      const list = probeRecorderMimes();
      if (!list.length) return '-';
      return list
        .map((p) => {
          const short = p.mime.replace(/^video\//, '').replace(';codecs=', '/').replace(/,/g, '+');
          return `${short}=${p.supported ? t('common.yes') : t('common.no')}`;
        })
        .join(' · ');
    } catch {
      return '-';
    }
  }, [t]);

  /* 一键复制的内容 = 错误 + 原始异常（name/message/stack）+ 设备能力 + 全候选探测
     （用户一次复制即含全部上报信息）。 */
  const buildReport = useCallback((): string => {
    if (!lastError) return '';
    const raw = lastError.raw;
    const box = document.querySelector('[data-export-error-box]');
    if (box) {
      const q = (sel: string): string => (box.querySelector(sel)?.textContent || '').trim();
      const parts: string[] = ['【JIZURA 导出失败报告】', `错误：${q('[data-export-error]') || lastError.msg}`];
      if (box.querySelector('[data-export-raw]')) {
        parts.push(q('[data-export-raw]'));
        const r = lastError.raw;
        parts.push(`aborted=${r ? !!r.aborted : false} userCancelled=${r ? !!r.userCancelled : false}`);
      }
      if (box.querySelector('[data-export-stack]')) parts.push(q('[data-export-stack]'));
          parts.push(q('[data-export-device]'), q('[data-export-selected-mime]'), q('[data-export-mime-probe]'));
      return parts.filter(Boolean).join('\n');
    }
    return [
      '【JIZURA 导出失败报告】',
      `错误：${lastError.msg}`,
      ...(raw
        ? [
            t('export.rawError', { v: `${raw.name}: ${raw.message}` }),
            `aborted=${raw.aborted} userCancelled=${raw.userCancelled}`,
            ...(raw.stack ? [t('export.rawStack', { v: raw.stack })] : []),
          ]
        : []),
      t('export.deviceInfo', {
        path: lastError.path ? t((`export.path.${lastError.path}`) as never) : '-',
        res: `${res}p`,
        fps: String(fps),
        mime: lastError.mime || '-',
      }),
      t('export.selectedMime', { mime: lastError.mime || '-' }),
      t('export.mimeProbe', { list: mimeProbeText() }),
    ].join('\n');
  }, [lastError, res, fps, cap, t, mimeProbeText]);

  const copyError = useCallback(async (): Promise<void> => {
    const text = buildReport();
    if (!text) return;
    // 兜底：临时 textarea + execCommand（部分 WebView 无 clipboard API，或 API 存在但拒绝写入）
    const legacyCopy = (): boolean => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        if (ta.parentNode) ta.parentNode.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false; // API 存在但拒绝（WebView 常见）→ 走 execCommand 兜底
    }
    if (!ok) ok = legacyCopy();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }, [buildReport]);

  const range = getApp()?.queries.exportRange?.();
  const rangeText = range
    ? `${J ? J.fmtTime(range.t0) : range.t0.toFixed(1)} – ${J ? J.fmtTime(range.t1) : range.t1.toFixed(1)}`
    : t('export.rangeAll');

  const mp4Disabled = running || !cap?.ok;
  const risky = cap?.risky || res >= 1440;
  /* 导出通路（webcodecs / mediarecorder / none）—— 显式展示，便于用户反馈时定位设备能力 */
  const exportPath = cap?.path ?? null;
  const realtime = exportPath === 'mediarecorder';
  const pathText = exportPath ? t((`export.path.${exportPath}`) as never) : '';
  const mainLabel = realtime ? t('export.exportRealtime') : t('export.exportMp4');
  /* 结果抽屉的有效落点（二次保存结果优先）与真实路径 */
  const effPlace: SavePlace = outcome && outcome.ok ? saveResult?.place ?? outcome.place ?? 'declined' : 'declined';
  const effDisplayPath = saveResult?.displayPath ?? outcome?.displayPath ?? outcome?.path ?? '';

  return (
    <div className="jz-export">
      {/* 画幅（与分辨率解耦） */}
      <section className="jz-export__sec">
        <h3>{t('export.aspect')}</h3>
        <Segmented<string>
          value={aspect}
          options={['16:9', '9:16', '1:1', '4:5', '21:9', '4:3', '3:4'].map((a) => ({ value: a, label: a }))}
          onChange={(v) => getApp()?.actions.setAspect(v)}
          ariaLabel={t('export.aspect')}
        />
      </section>

      <section className="jz-export__sec">
        <h3>{t('export.res')}</h3>
        <Segmented<number>
          value={res}
          options={[
            { value: 720, label: '720p' },
            { value: 1080, label: '1080p' },
            { value: 1440, label: '1440p' },
            { value: 2160, label: '4K' },
          ]}
          onChange={(v) => getApp()?.actions.setRes(v)}
          ariaLabel={t('export.res')}
        />
        <h3>{t('export.fps')}</h3>
        <Segmented<number>
          value={fps}
          options={[
            { value: 24, label: '24' },
            { value: 30, label: '30' },
            { value: 60, label: '60' },
          ]}
          onChange={(v) => getApp()?.actions.setFps(v)}
          ariaLabel={t('export.fps')}
        />
        <h3>{t('export.quality')}</h3>
        <Segmented<string>
          value={quality}
          options={[
            { value: 'high', label: t('export.quality.high') },
            { value: 'mid', label: t('export.quality.mid') },
            { value: 'low', label: t('export.quality.low') },
          ]}
          onChange={(v) => getApp()?.actions.setQuality(v)}
          ariaLabel={t('export.quality')}
        />
      </section>

      <section className="jz-export__sec">
        <h3>{t('export.keyBg')}</h3>
        <Segmented<string>
          value={keyBg || ''}
          options={[
            { value: '', label: t('export.keyOff') },
            { value: 'green', label: t('export.keyGreen') },
            { value: 'black', label: t('export.keyBlack') },
          ]}
          onChange={(v) => getApp()?.actions.setKeyBg(v)}
          ariaLabel={t('export.keyBg')}
        />
      </section>

      <section className="jz-export__sec">
        <SwitchRow label={t('export.centerFree')} checked={centerFree} onChange={(on) => getApp()?.actions.setCenterFree(on)} />
        {centerFree && tall ? (
          <Segmented<string>
            value={centerDir}
            options={[
              { value: 'tb', label: t('export.centerDir.tb') },
              { value: 'lr', label: t('export.centerDir.lr') },
            ]}
            onChange={(v) => getApp()?.actions.setCenterDir(v)}
            ariaLabel={t('export.centerDir')}
          />
        ) : null}
        <SwitchRow label={t('export.includeAudio')} checked={includeAudio} onChange={(on) => getApp()?.actions.setIncludeAudio(on)} />
      </section>

      {/* 导出范围 */}
      <section className="jz-export__sec">
        <h3>{t('export.range')}</h3>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('export.rangeFrom')}</span>
          </span>
          <Stepper value={rangeLines?.from ?? 0} min={0} max={Math.max(0, nLines - 1)} ariaLabel={t('export.rangeFrom')} onChange={(v) => getApp()?.actions.setRangeFrom(v)} />
        </div>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('export.rangeTo')}</span>
          </span>
          <Stepper value={rangeLines?.to ?? Math.max(0, nLines - 1)} min={0} max={Math.max(0, nLines - 1)} ariaLabel={t('export.rangeTo')} onChange={(v) => getApp()?.actions.setRangeTo(v)} />
        </div>
        <div className="jz-row">
          <span className="jz-hint">{rangeText}</span>
          <button type="button" className="jz-chip jz-chip--sm" onClick={() => getApp()?.actions.setRangeFrom(-1)}>
            {t('export.rangeAll')}
          </button>
        </div>
      </section>

      {/* 能力提示 */}
      <section className="jz-export__sec">
        {cap ? (
          <p className="jz-hint" data-export-path={cap.path}>
            {pathText}
            {cap.path === 'webcodecs' && cap.codec ? ` · ${t('export.codecNote', { v: cap.codec.label })}` : ''}
            {cap.path === 'mediarecorder' && cap.recorderExt ? ` · ${cap.recorderExt.toUpperCase()}` : ''}
          </p>
        ) : null}
        {cap && !cap.ok ? (
          <p className="jz-export__warn">{t(cap.reason as never) || t('export.codecUnavailable')}</p>
        ) : null}
        {realtime ? (
          <p className="jz-hint">
            {cap?.webCodecsDiag && cap.webCodecsDiag.hasApi
              ? t('export.realtimeNoteNoCodec')
              : t('export.realtimeNoteNoApi')}
          </p>
        ) : null}
        {risky ? <p className="jz-export__warn">{t('export.risk1440')}</p> : null}
        {audioMissing ? (
          <p className="jz-export__warn">
            {t('export.audioMissing')}{' '}
            <button type="button" className="jz-chip jz-chip--sm" onClick={() => audioFileRef.current?.click()}>
              {t('export.audioReselect')}
            </button>
          </p>
        ) : null}
        <p className="jz-hint">{t('export.keepScreenOn')}</p>
        <button type="button" className="jz-chip jz-chip--sm" onClick={() => onOpenSheet('exportInfo')}>
          {t('export.info')}
        </button>
      </section>

      {/* 保存位置（仅原生）：相册（默认）/ 每次询问 */}
      {nativeEnv ? (
        <section className="jz-export__sec">
          <h3>{t('export.savePlace')}</h3>
          <Segmented<SavePlacePref>
            value={savePlacePref}
            options={[
              { value: 'movies', label: t('export.savePlaceMovies') },
              { value: 'ask', label: t('export.savePlaceAsk') },
            ]}
            onChange={(v) => {
              setSavePlacePrefState(v);
              setSavePlacePref(v);
            }}
            ariaLabel={t('export.savePlace')}
          />
        </section>
      ) : null}

      {/* 主按钮 */}
      <button type="button" className="jz-btn-primary jz-export__main" disabled={mp4Disabled} onClick={() => void start('mp4')}>
        {mainLabel}
      </button>
      <button
        type="button"
        className="jz-chip"
        disabled={running || exportPath !== 'webcodecs' || !cap?.canStream}
        onClick={() => void start('mp4file')}
      >
        {t('export.exportMp4File')}
      </button>

      {/* ★ 常驻错误提示：失败不再「一闪而过」。不依赖弹层，可读、可复制、可截图。 */}
      {lastError ? (
        <section className="jz-export__sec jz-export__error" role="alert" aria-live="polite" data-export-error-box>
          <h3>{t('export.errorTitle')}</h3>
          <pre className="jz-export__error-text" data-export-error>
            {lastError.msg}
          </pre>
          {/* ★ 原始异常诊断（name/message/stack）—— 根因定位的关键，不被 UI 文案稀释 */}
          {lastError.raw ? (
            <p className="jz-hint" data-export-raw>
              {t('export.rawError', { v: `${lastError.raw.name}: ${lastError.raw.message}` })}
            </p>
          ) : null}
          {lastError.raw?.stack ? (
            <pre className="jz-export__error-stack" data-export-stack>
              {t('export.rawStack', { v: lastError.raw.stack })}
            </pre>
          ) : null}
          <p className="jz-hint" data-export-device>
            {t('export.deviceInfo', {
              path: lastError.path ? t((`export.path.${lastError.path}`) as never) : '-',
              res: `${lastError.res ?? res}p`,
              fps: String(lastError.fps ?? fps),
              mime: lastError.mime || '-',
            })}
          </p>
          {/* ★ 诊断：实际选用格式 + 全候选 isTypeSupported 结果（真机上报时一眼定位） */}
          <p className="jz-hint" data-export-selected-mime>
            {t('export.selectedMime', { mime: lastError.mime || '-' })}
          </p>
          <p className="jz-hint" data-export-mime-probe>
            {t('export.mimeProbe', { list: mimeProbeText() })}
          </p>
          <div className="jz-row">
            <button
              type="button"
              className="jz-chip jz-chip--sm jz-export__error-copy"
              onClick={() => void copyError()}
            >
              {copied ? t('export.copied') : t('export.copyError')}
            </button>
            <button type="button" className="jz-chip jz-chip--sm" onClick={() => setLastError(null)}>
              {t('export.clearError')}
            </button>
          </div>
        </section>
      ) : null}

      {/* 其他导出方式 */}
      <section className="jz-export__sec">
        <h3>{t('export.otherWays')}</h3>
        <button type="button" className="jz-list-item" disabled={running} onClick={() => void start('png')}>
          <span className="jz-list-item__grow">{t('export.exportPng')}</span>
        </button>
        <button type="button" className="jz-list-item" disabled={running} onClick={() => void start('pnga')}>
          <span className="jz-list-item__grow">{t('export.exportPngAlpha')}</span>
        </button>
        <button type="button" className="jz-list-item" disabled={running} onClick={() => void start('pngl')}>
          <span className="jz-list-item__grow">{t('export.exportPngLayers')}</span>
        </button>
        <button type="button" className="jz-list-item" disabled={running} onClick={() => void start('ae')}>
          <span className="jz-list-item__grow">{t('export.exportAe')}</span>
        </button>
      </section>

      {/* 进度浮层（真实帧进度 + 取消 + 卡住提示） */}
      {running ? (
        <div className="jz-exp-progress" role="alert" aria-live="polite">
          <div className="jz-exp-progress__box">
            <strong>{t('export.progress')}</strong>
            <div className="jz-exp-progress__bar">
              <span style={{ width: `${Math.round((prog?.ratio ?? 0) * 100)}%` }} />
            </div>
            <p>
              {t('export.encoded', { done: prog?.frame ?? 0, total: prog?.totalFrames ?? 0 })}
              {!realtime && prog?.etaSec != null ? ` · ${t('export.eta', { t: `${Math.ceil(prog.etaSec)}s` })}` : ''}
            </p>
            {prog?.engineMsg ? <p className="jz-hint">{prog.engineMsg}</p> : null}
            {realtime ? <p className="jz-hint">{t('export.realtimeHint')}</p> : null}
            {prog?.stalled ? <p className="jz-export__warn">{t('export.stall')}</p> : null}
            <p className="jz-hint">{t('export.lockedNav')}</p>
            <button type="button" className="jz-chip jz-chip--danger" onClick={() => cancelExport()}>
              {t('export.cancel')}
            </button>
          </div>
        </div>
      ) : null}

      {/* 结果交付抽屉：如实显示真实落点 + 另存 + 分享 */}
      <BottomSheet open={!!outcome && outcome.ok} onClose={() => setOutcome(null)} title={t('export.progress')} snap="half">
        {outcome && outcome.ok ? (
          <div className="jz-export__done">
            <p className="jz-hint" data-export-place={effPlace}>
              {effPlace === 'movies'
                ? t('export.savedToMovies')
                : effPlace === 'declined'
                  ? t('export.notSaved')
                  : effPlace === 'ask'
                    ? t('export.chooseSavePlace')
                    : t('export.saved', { path: effDisplayPath || outcome.name || '' })}
            </p>
            {/* 未保存 / 失败：给出可操作出口，绝不再显示「已保存」+ 只有文件名 */}
            {effPlace === 'declined' ? (
              <p className="jz-export__warn">
                {saveResult?.error ? t('export.saveFailed', { err: saveResult.error }) : t('export.notSavedHint')}
              </p>
            ) : null}
            <p className="jz-hint">
              {t('export.done', { size: fmtSize(outcome.bytes), codec: outcome.codec || '', sec: '' })}
            </p>
            {outcome.audioWav ? <p className="jz-export__warn">{t('export.opusWarn')}</p> : null}
            {outcome.ext === 'webm' ? <p className="jz-export__warn">{t('export.webmNote')}</p> : null}
            {outcome.realtime && outcome.audioWanted && !outcome.audio ? (
              <p className="jz-export__warn">{t('export.audioDropped')}</p>
            ) : null}
            <div className="jz-export__done-btns">
              {effPlace === 'ask' ? (
                /* 「每次询问」：先让用户选落点 */
                <>
                  <button
                    type="button"
                    className="jz-btn-primary"
                    disabled={savingElsewhere || !outcome.blob}
                    onClick={() => void saveFromOutcome('movies')}
                  >
                    {t('export.saveToMoviesBtn')}
                  </button>
                  <button
                    type="button"
                    className="jz-chip"
                    disabled={savingElsewhere || !outcome.blob}
                    onClick={() => void saveFromOutcome('saf')}
                  >
                    {t('export.saveElsewhere')}
                  </button>
                </>
              ) : (
                <>
                  {nativeEnv && canPickAndSave() ? (
                    <button
                      type="button"
                      className="jz-chip"
                      disabled={savingElsewhere || !outcome.blob}
                      onClick={() => void saveFromOutcome('saf')}
                    >
                      {t('export.saveElsewhere')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="jz-btn-primary"
                    disabled={!outcome.blob}
                    onClick={async () => {
                      if (outcome.blob && outcome.name) {
                        const ok = await shareBlob(outcome.blob, outcome.name, outcome.blob.type);
                        if (!ok) getApp()?.view.onToast(t('export.share'));
                      }
                    }}
                  >
                    {t('export.share')}
                  </button>
                </>
              )}
              <button type="button" className="jz-chip" onClick={() => setOutcome(null)}>
                {t('common.done')}
              </button>
            </div>
          </div>
        ) : null}
      </BottomSheet>

      {/* 失败三选 */}
      <BottomSheet open={!!outcome && !outcome.ok} onClose={() => setOutcome(null)} title={t('export.progress')} snap="half">
        {outcome && !outcome.ok ? (
          <div className="jz-export__fail">
            <p className="jz-export__warn">{outcome.error || t('export.codecUnavailable')}</p>
            <button type="button" className="jz-btn-primary" onClick={() => void start(lastKind.current)}>
              {t('export.retry')}
            </button>
            <button type="button" className="jz-chip" onClick={() => void start(lastKind.current, true)}>
              {t('export.lowerRes')}
            </button>
            <button type="button" className="jz-chip" onClick={() => void start('png')}>
              {t('export.usePng')}
            </button>
          </div>
        ) : null}
      </BottomSheet>

      {/* 重选音频（用于「有音频名但无音频对象」时补载） */}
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
    </div>
  );
}

export default ExportPanel;
