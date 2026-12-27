/**
 * src/features/BackgroundPanel.tsx —— 自定义背景
 * ---------------------------------------------------------------------------
 * · 图片库（IndexedDB，导入时压到最长边 2560 + WebP）
 * · 全曲默认背景 / 按歌词行分段（跟随唱到哪一行）
 * · 分段参数：适配 / 透明度 / 压暗 / 模糊 / 淡入淡出
 *
 * ★ 渲染与桌面共用 core/custom-bg.js；本文件只负责界面与动作调用。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getApp, getEngine, getHost } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { Segmented } from '../components/Segmented';
import { SliderRow } from '../components/SliderRow';

interface BgMeta {
  id: string;
  kind?: 'image' | 'video';
  name: string;
  w: number;
  h: number;
  duration?: number;
  bytes: number;
  thumb?: string;
  createdAt: number;
}

interface BgSegment {
  id: string;
  kind?: 'image' | 'video';
  imageId?: string | null;
  videoId?: string | null;
  from: number;
  to: number;
  fit: 'cover' | 'contain';
  opacity: number;
  dim: number;
  blur: number;
  fade: number;
  offset?: number;
  speed?: number;
  loop?: boolean;
}

interface BgData {
  version: number;
  defaultImage: string | null;
  defaultVideo?: string | null;
  segments: BgSegment[];
}

const EMPTY: BgData = { version: 2, defaultImage: null, defaultVideo: null, segments: [] };

function bgApi(): any {
  return (getEngine() as any)?.CUSTOM_BG || null;
}

function toast(msg: string): void {
  try {
    getApp()?.view?.onToast?.(msg);
  } catch {
    /* 忽略 */
  }
}

function lineLabel(lines: any[], i: number): string {
  const ln = lines[i];
  if (!ln) return `第 ${i + 1} 行`;
  if (ln.interlude) return `第 ${i + 1} 行 · 间奏`;
  const text = String(ln.text || '').replace(/\s+/g, ' ').trim();
  return `第 ${i + 1} 行${text ? ' · ' + (text.length > 10 ? text.slice(0, 10) + '…' : text) : ''}`;
}

export function BackgroundPanel() {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  const plan = useEngineSelector((s) => s.plan);
  const tt = useEngineSelector((s) => s.t);
  const [images, setImages] = useState<BgMeta[]>([]);
  const [openSeg, setOpenSeg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const data: BgData = useMemo(() => {
    const api = bgApi();
    const raw = project?.background;
    if (api?.normalize) return api.normalize(raw) as BgData;
    return (raw as BgData) || EMPTY;
  }, [project?.background]);

  const lines: any[] = (plan?.lines as any[]) || [];

  const reload = useCallback(() => {
    const api = bgApi();
    if (!api) return;
    api.list().then((list: BgMeta[]) => setImages(list)).catch(() => setImages([]));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const currentLine = useMemo(() => {
    if (!lines.length) return 0;
    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i].start ?? 0) <= tt) idx = i;
      else break;
    }
    return idx;
  }, [lines, tt]);

  const isVideoId = (id: string | null | undefined): boolean => typeof id === 'string' && id.indexOf('vid_') === 0;
  const currentId = data.defaultVideo || data.defaultImage;

  const thumbOf = (id: string | null | undefined): string => {
    if (!id) return '';
    return images.find((m) => m.id === id)?.thumb || '';
  };
  const nameOf = (id: string | null | undefined): string => {
    if (!id) return '';
    const m = images.find((x) => x.id === id);
    if (!m) return '素材缺失（可重新导入）';
    if (m.kind === 'video') return `${m.name} · 视频 ${Number(m.duration || 0).toFixed(1)}s`;
    return m.name;
  };

  const importImage = async () => {
    const api = bgApi();
    if (!api || busy) return;
    setBusy(true);
    try {
      const host = getHost();
      let file: File | null = null;
      if (host && typeof host.openFile === 'function') file = await host.openFile('image/*,video/*');
      if (!file) return;
      const meta = (await api.importFile(file)) as BgMeta;
      reload();
      getApp()?.actions.setBackgroundDefault?.(meta.id);
      toast(
        (meta.kind === 'video' ? '背景视频已导入：' : '背景图片已导入：') + meta.name +
          (meta.kind === 'video' ? `（${Number(meta.duration || 0).toFixed(1)} 秒）` : ''),
      );
    } catch (e) {
      toast(`导入失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const addSegment = () => {
    const cur = data.defaultVideo || data.defaultImage || images[0]?.id;
    if (!cur) {
      toast('先导入一张图片或一段视频');
      return;
    }
    const id = getApp()?.actions.setBackgroundSegment?.(
      isVideoId(cur) ? { videoId: cur, from: currentLine, to: currentLine } : { imageId: cur, from: currentLine, to: currentLine },
    );
    if (id) setOpenSeg(String(id));
  };

  const patchSeg = (seg: BgSegment, patch: Partial<BgSegment>) => {
    getApp()?.actions.updateBackgroundSegment?.(seg.id, patch);
  };

  if (!bgApi()) {
    return <div className="jz-placeholder">自定义背景模块未加载</div>;
  }

  return (
    <div className="jz-bg">
      <div className="jz-bg__bar">
        <button type="button" className="jz-btn-primary" onClick={importImage} disabled={busy}>
          {busy ? '处理中…' : '＋ 导入图片 / 视频'}
        </button>
        <button type="button" className="jz-chip" onClick={addSegment}>
          用当前行新建分段
        </button>
      </div>

      <section className="jz-bg__card">
        <div className="jz-bg__row">
          <div className="jz-bg__thumb jz-bg__thumb--wide">
            {thumbOf(currentId) ? <img src={thumbOf(currentId)} alt="" /> : <span>跟随风格</span>}
            {isVideoId(currentId) ? <i className="jz-bg__badge">视频</i> : null}
          </div>
          <div className="jz-bg__meta">
            <b>全曲默认背景</b>
            <small>{currentId ? nameOf(currentId) : '未设置 · 使用当前风格自带背景'}</small>
          </div>
          {currentId ? (
            <button type="button" className="jz-chip jz-chip--sm" onClick={() => getApp()?.actions.clearBackgroundDefault?.()}>
              清除
            </button>
          ) : null}
        </div>
      </section>

      <h3 className="jz-bg__title">图片库</h3>
      {images.length ? (
        <div className="jz-bg__grid">
          {images.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`jz-bg__thumb${currentId === m.id ? ' is-on' : ''}`}
              onClick={() => getApp()?.actions.setBackgroundDefault?.(m.id)}
              title={m.name}
            >
              {m.thumb ? <img src={m.thumb} alt="" /> : <span>无预览</span>}
              {m.kind === 'video' ? <i className="jz-bg__badge">视频</i> : null}
              <small>{m.name}</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="jz-hint">还没有素材。图片和视频都存在本机 IndexedDB，不会写进项目 JSON；换机打开工程时会自动回退风格背景。</p>
      )}

      <h3 className="jz-bg__title">分段 · 当前播放头在第 {currentLine + 1} 行</h3>
      {data.segments.length ? (
        <div className="jz-bg__segs">
          {data.segments.map((seg) => {
            const open = openSeg === seg.id;
            const mid = seg.videoId || seg.imageId || null;
            const segIsVideo = seg.kind === 'video';
            return (
              <section key={seg.id} className={`jz-bg__seg${open ? ' is-open' : ''}`}>
                <button
                  type="button"
                  className="jz-bg__seghead"
                  onClick={() => setOpenSeg(open ? null : seg.id)}
                  aria-expanded={open}
                >
                  <span className="jz-bg__thumb jz-bg__thumb--sm">
                    {thumbOf(mid) ? <img src={thumbOf(mid)} alt="" /> : <i>?</i>}
                    {segIsVideo ? <i className="jz-bg__badge">视频</i> : null}
                  </span>
                  <span className="jz-bg__segtext">
                    <b>
                      {lineLabel(lines, seg.from)} → {lineLabel(lines, seg.to)}
                    </b>
                    <small>{nameOf(mid)}</small>
                  </span>
                  <span className="jz-bg__chev">{open ? '收起' : '调整'}</span>
                </button>
                {open ? (
                  <div className="jz-bg__segbody">
                    <div className="jz-bg__rangerow">
                      <span>行范围</span>
                      <select
                        className="jz-input"
                        value={seg.from}
                        onChange={(e) =>
                          getApp()?.actions.setBackgroundSegment?.(
                            Object.assign({}, seg, { from: Number(e.target.value), to: Math.max(Number(e.target.value), seg.to) }),
                          )
                        }
                        aria-label="分段起始行"
                      >
                        {lines.map((_ln, i) => (
                          <option key={i} value={i}>
                            {lineLabel(lines, i)}
                          </option>
                        ))}
                      </select>
                      <span>～</span>
                      <select
                        className="jz-input"
                        value={seg.to}
                        onChange={(e) => getApp()?.actions.setBackgroundSegment?.(Object.assign({}, seg, { to: Number(e.target.value) }))}
                        aria-label="分段结束行"
                      >
                        {lines.map((_ln, i) => (
                          <option key={i} value={i}>
                            {lineLabel(lines, i)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="jz-row">
                      <span className="jz-row__label">适配</span>
                      <Segmented<'cover' | 'contain'>
                        value={seg.fit}
                        options={[
                          { value: 'cover', label: '铺满' },
                          { value: 'contain', label: '完整' },
                        ]}
                        onChange={(v) => patchSeg(seg, { fit: v })}
                        ariaLabel="背景适配方式"
                      />
                    </div>
                    <SliderRow label="透明度" value={seg.opacity} min={0} max={1} step={0.01} format={(v) => String(Math.round(v * 100))} onChange={(v) => patchSeg(seg, { opacity: v })} />
                    <SliderRow label="压暗" value={seg.dim} min={0} max={0.9} step={0.01} format={(v) => String(Math.round(v * 100))} onChange={(v) => patchSeg(seg, { dim: v })} />
                    <SliderRow label="模糊" value={seg.blur} min={0} max={24} step={0.5} format={(v) => String(v)} onChange={(v) => patchSeg(seg, { blur: v })} />
                    <SliderRow label="淡入淡出" value={seg.fade} min={0} max={3} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => patchSeg(seg, { fade: v })} />
                    {segIsVideo ? (
                      <>
                        <SliderRow
                          label="视频起点"
                          value={Number(seg.offset) || 0}
                          min={0}
                          max={Math.max(0.5, Number((images.find((m) => m.id === mid) || {}).duration || 1))}
                          step={0.1}
                          format={(v) => v.toFixed(1) + 's'}
                          onChange={(v) => patchSeg(seg, { offset: v })}
                        />
                        <SliderRow
                          label="播放速度"
                          value={Number(seg.speed) || 1}
                          min={0.25}
                          max={3}
                          step={0.05}
                          format={(v) => v.toFixed(2) + '×'}
                          onChange={(v) => patchSeg(seg, { speed: v })}
                        />
                      </>
                    ) : null}
                    <div className="jz-sheet-actions">
                      <button
                        type="button"
                        className="jz-chip jz-chip--danger"
                        onClick={() => {
                          getApp()?.actions.removeBackgroundSegment?.(seg.id);
                          setOpenSeg(null);
                        }}
                      >
                        删除这一段
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : (
        <p className="jz-hint">还没有分段。把播放头停在要换背景的那一行，点「用当前行新建分段」；整段会跟随歌词行，改歌词或调歌词偏移也不会错位。</p>
      )}

      <p className="jz-hint">
        分段按歌词行锚定：从起始行开始，到结束行唱完为止。分段之间按「淡入淡出」秒数交叉过渡。
        {t('tab.style') === '风格' ? '' : ''}
      </p>
    </div>
  );
}

export default BackgroundPanel;
