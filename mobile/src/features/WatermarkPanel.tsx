/**
 * src/features/WatermarkPanel.tsx —— 水印
 * ---------------------------------------------------------------------------
 * 两类水印（数据与绘制都在 core/edit-ext.js，本文件只做界面）：
 *   · PNG 图片：经 J.CUSTOM_BG 入库（IndexedDB），项目只存 imageId；透明度 / 横向 / 纵向 / 大小
 *   · 文字    ：文本 / 字体（J.FONTS）/ 颜色 / 大小 / 透明度 / 横向 / 纵向
 *
 * 启用规则与桌面一致：
 *   勾选启用 → 有 imageId 走 image，否则走 text 且文字为空时自动填 'JIZURA'
 *   （否则 wmNorm 会把 mode 归一化回 off，表现为「点了没反应」）。
 */

import { useMemo, useState } from 'react';
import { getApp, getEngine, getHost } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { Segmented } from '../components/Segmented';
import { SliderRow } from '../components/SliderRow';
import { SwitchRow } from '../components/SwitchRow';
import { useI18n } from '../i18n';

/** 勾选「启用」时若没有图片也没有文字，自动填入的默认文字 */
const WM_DEFAULT_TEXT = 'JIZURA';

interface WmImage {
  imageId: string | null;
  opacity: number;
  x: number;
  y: number;
  scale: number;
}
interface WmText {
  text: string;
  font: string;
  color: string;
  size: number;
  opacity: number;
  x: number;
  y: number;
}
interface WmState {
  mode: 'off' | 'image' | 'text';
  image: WmImage;
  text: WmText;
}
type WmPatch = { mode?: WmState['mode']; image?: Partial<WmImage>; text?: Partial<WmText> };

function toast(msg: string): void {
  getApp()?.view?.onToast?.(msg);
}

function wmNormalize(raw: unknown): WmState {
  const api = getEngine()?.WATERMARK;
  if (api && typeof api.normalize === 'function') return api.normalize(raw) as WmState;
  /* edit-ext 未加载时的兜底（与 core 同值，仅保证界面不崩） */
  return {
    mode: 'off',
    image: { imageId: null, opacity: 1, x: 0.97, y: 0.96, scale: 0.18 },
    text: { text: '', font: '', color: '#ffffff', size: 28, opacity: 0.8, x: 0.5, y: 0.94 },
  };
}

/** #rgb / #rrggbb → <input type=color> 可接受的 #rrggbb */
function toColorInput(c: string): string {
  const s = String(c || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s;
  if (/^#[0-9a-f]{3}$/i.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  return '#ffffff';
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;

export function WatermarkPanel() {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  /* ★ 必须同时订阅 plan：project.watermark 是就地修改、引用恒定，
     只订阅 project 的话 setWatermark → replan 后本组件不会重渲染（开关/滑块显示不刷新）。
     replan() 会把 state.plan 换成新引用，以它作为「水印已变更」的触发源。 */
  const plan = useEngineSelector((s) => s.plan);
  const [busy, setBusy] = useState(false);

  const wm: WmState = useMemo(() => wmNormalize(project?.watermark), [project?.watermark, plan]);
  const J = getEngine();
  const fonts: Record<string, { label?: string }> = (J?.FONTS as Record<string, { label?: string }>) || {};
  const isImage = wm.mode === 'image';
  const on = wm.mode !== 'off';

  const previewOf = (id: string | null | undefined): string => {
    const eng = getEngine();
    if (!id || !eng?.CUSTOM_BG?.get) return '';
    const img = eng.CUSTOM_BG.get(id);
    if (!img || !img.width) return '';
    try {
      const c = document.createElement('canvas');
      const k = 96 / Math.max(img.width, img.height);
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    } catch {
      return '';
    }
  };

  /** 按 patch 推导 mode（与桌面 wm-ui.js 的 applyMode 同语义） */
  const applyMode = (patch: WmPatch): WmPatch => {
    const p: WmPatch = { ...patch };
    const img = { ...wm.image, ...(p.image || {}) };
    const txt = { ...wm.text, ...(p.text || {}) };
    if (p.mode === 'off') return p;
    if (p.mode === 'image' && !img.imageId) p.mode = 'text';
    if (p.mode === 'text' && !String(txt.text || '').trim()) p.text = { ...txt, text: WM_DEFAULT_TEXT };
    return p;
  };

  const setWm = (patch: WmPatch): void => {
    getApp()?.actions.setWatermark?.(patch);
  };

  const importPng = async (): Promise<void> => {
    if (busy) return;
    const host = getHost();
    if (!host || typeof host.openFile !== 'function') {
      toast(t('watermark.noPicker'));
      return;
    }
    setBusy(true);
    try {
      const file = await host.openFile('image/png');
      if (!file) return;
      if (!/\.png$/i.test(file.name || '') && file.type !== 'image/png') {
        toast(t('watermark.pngOnly'));
        return;
      }
      const api = getEngine()?.CUSTOM_BG;
      if (!api?.importFile) {
        toast(t('watermark.notLoaded'));
        return;
      }
      const meta = (await api.importFile(file)) as { id: string; name: string };
      setWm({ mode: 'image', image: { imageId: meta.id } });
      getApp()?.actions.replan?.();
      getApp()?.view?.onToast?.(`水印图片已导入：${meta.name}`);
    } catch (e) {
      toast(`水印导入失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const clearImage = (): void => {
    setWm({ mode: wm.text.text.trim() ? 'text' : 'off', image: { imageId: null } });
  };

  if (!J?.WATERMARK) {
    return <div className="jz-placeholder">{t('watermark.notLoaded')}</div>;
  }
  if (!project) return null;

  return (
    <div className="jz-wm">
      <SwitchRow
        label={t('watermark.enable')}
        checked={on}
        onChange={(checked) => setWm(checked ? applyMode({ mode: wm.image.imageId ? 'image' : 'text' }) : { mode: 'off' })}
      />
      <div className="jz-row">
        <span className="jz-row__label">
          <span>{t('watermark.kind')}</span>
        </span>
        <Segmented<'image' | 'text'>
          value={isImage ? 'image' : 'text'}
          onChange={(v) => setWm(applyMode({ mode: v }))}
          ariaLabel={t('watermark.kind')}
          options={[
            { value: 'image', label: t('watermark.kindImage'), disabled: !on },
            { value: 'text', label: t('watermark.kindText'), disabled: !on },
          ]}
        />
      </div>
      <div hidden={!on}>
        {isImage ? (
          <>
            <div className="jz-bg__card">
              <div className="jz-bg__row">
                <button
                  type="button"
                  className="jz-bg__thumb jz-bg__thumb--wide"
                  onClick={() => void importPng()}
                  disabled={busy}
                  aria-label={t('watermark.importPng')}
                  title={t('watermark.importPng')}
                >
                  {wm.image.imageId && previewOf(wm.image.imageId) ? (
                                       <img src={previewOf(wm.image.imageId)} alt="" />
                  ) : (
                    <span>{busy ? '…' : '＋'}</span>
                  )}
                </button>
                <div className="jz-bg__meta">
                  <b>{wm.image.imageId ? t('watermark.imageReady') : t('watermark.imageNone')}</b>
                  <small>{t('watermark.pngTip')}</small>
                </div>
                {wm.image.imageId ? (
                  <button type="button" className="jz-chip jz-chip--sm" onClick={clearImage}>
                    {t('common.delete')}
                  </button>
                ) : null}
              </div>
            </div>
            <SliderRow label={t('watermark.opacity')} value={wm.image.opacity} min={0.05} max={1} step={0.01} format={pct} onChange={(v) => setWm({ image: { opacity: v } })} />
            <SliderRow label={t('watermark.scale')} value={wm.image.scale} min={0.05} max={1} step={0.01} format={pct} onChange={(v) => setWm({ image: { scale: v } })} />
            <SliderRow label={t('watermark.x')} value={wm.image.x} min={0} max={1} step={0.01} format={pct} onChange={(v) => setWm({ image: { x: v } })} />
            <SliderRow label={t('watermark.y')} value={wm.image.y} min={0} max={1} step={0.01} format={pct} onChange={(v) => setWm({ image: { y: v } })} />
          </>
        ) : (
          <>
            <label className="jz-field">
              <span>{t('watermark.text')}</span>
              <input
                type="text"
                maxLength={200}
                value={wm.text.text}
                placeholder={t('watermark.textPlaceholder')}
                onChange={(e) => setWm({ mode: 'text', text: { text: e.target.value } })}
              />
            </label>
            <label className="jz-field">
              <span>{t('watermark.font')}</span>
              <select
                value={wm.text.font}
                onChange={(e) => setWm({ mode: 'text', text: { font: e.target.value } })}
                className="jz-input"
                style={{ minHeight: 44, padding: '8px 10px', background: 'var(--raised)', border: '1px solid var(--line)', borderRadius: 'var(--r)' }}
              >
                <option value="">{t('watermark.fontDefault')}</option>
                {Object.entries(fonts).map(([key, def]) => (
                  <option key={key} value={key}>
                    {def.label || key}
                  </option>
                ))}
              </select>
            </label>
            <label className="jz-field">
              <span>{t('watermark.color')}</span>
              <input
                type="color"
                value={toColorInput(wm.text.color)}
                onChange={(e) => setWm({ mode: 'text', text: { color: e.target.value } })}
                style={{ minHeight: 44, padding: 0, border: '1px solid var(--line2)', borderRadius: 'var(--r)', background: 'var(--raised)' }}
              />
            </label>
            <SliderRow label={t('watermark.size')} value={wm.text.size} min={6} max={250} step={1} format={(v) => String(Math.round(v))} onChange={(v) => setWm({ mode: 'text', text: { size: v } })} />
            <SliderRow label={t('watermark.opacity')} value={wm.text.opacity} min={0.05} max={1} step={0.01} format={pct} onChange={(v) => setWm({ mode: 'text', text: { opacity: v } })} />
            <SliderRow label={t('watermark.x')} value={wm.text.x} min={0} max={1} step={0.01} format={pct} onChange={(v) => setWm({ mode: 'text', text: { x: v } })} />
            <SliderRow label={t('watermark.y')} value={wm.text.y} min={0} max={1} step={0.01} format={pct} onChange={(v) => setWm({ mode: 'text', text: { y: v } })} />
          </>
        )}
      </div>
      <p className="jz-hint">{isImage ? t('watermark.pngTip') : t('watermark.textTip')}</p>
    </div>
  );
}

export default WatermarkPanel;
