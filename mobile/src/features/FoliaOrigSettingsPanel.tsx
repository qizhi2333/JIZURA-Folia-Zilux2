/**
 * src/features/FoliaOrigSettingsPanel.tsx —— 原版 Folia 可调面板（手机端，内嵌在 Folia 页）
 * ---------------------------------------------------------------------------
 * 桌面端同名能力在 desktop/renderer/folia-orig-settings.js 的内嵌面板里；手机端用同一份
 * 字段表（features/foliaOrigSettings.ts）重画成移动原生控件（SliderRow / SwitchRow 兼容，
 * 枚举用横向 chip 组，避免 MUI Segmented 在窄屏挤爆）。
 *
 * 分区与桌面一致：
 *   歌词动画 · 底部字幕 · 和声字幕（顶部） · 背景与动态背景（按背景类型显示对应参数组）
 * 任何改动即时写入 localStorage 并经订阅通知 FoliaOrigFrame 重推 config。
 */

import { useState, useSyncExternalStore } from 'react';
import { SliderRow } from '../components/SliderRow';
import { SwitchRow } from '../components/SwitchRow';
import {
  getOrigSettings,
  origSettingsDirtyCount,
  ORIG_SETTINGS_DEFAULTS,
  resetOrigSettings,
  setOrigSetting,
  subscribeOrigSettings,
  type OrigSettingsState,
} from './foliaOrigSettings';

/** 订阅设置（useSyncExternalStore 的快照必须是稳定引用：state 每次变更换新对象） */
function useOrigSettings(): OrigSettingsState {
  return useSyncExternalStore(subscribeOrigSettings, getOrigSettings, getOrigSettings);
}

const pct = (v: number): string => Math.round(v * 100) + '%';
const times = (v: number): string => v.toFixed(2) + '×';
const f1 = (v: number): string => v.toFixed(1);
const f2 = (v: number): string => v.toFixed(2);

/** 横向单选 chip 组（窄屏友好的 Segmented 替身） */
function ChipPick<T extends string>({ value, options, onChange, ariaLabel }: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="jz-fos__chips" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={`jz-chip jz-chip--sm${o.value === value ? ' is-on' : ''}`}
          onClick={() => { if (o.value !== value) onChange(o.value); }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Sub({ title }: { title: string }) {
  return <h4 className="jz-fos__sub">{title}</h4>;
}

export function FoliaOrigSettingsPanel() {
  const s = useOrigSettings();
  const dirty = origSettingsDirtyCount(s);
  const set = setOrigSetting;
  /* 面板很长（13 滑杆 + 13 开关 + 若干 chip），默认收起，点标题展开（节省手机滚动） */
  const [open, setOpen] = useState(false);

  return (
    <section className={`jz-fos${open ? '' : ' is-folded'}`} aria-label="原版 Folia 设置">
      <div className="jz-fos__head">
        <button type="button" className="jz-fos__fold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <b>原版 Folia 设置</b>
          {dirty > 0 ? <span className="jz-fos__badge">已改 {dirty} 项</span> : <span className="jz-fos__badge jz-fos__badge--off">默认</span>}
          <span className={`jz-fos__caret${open ? ' is-open' : ''}`} aria-hidden="true">▾</span>
        </button>
        <button
          type="button"
          className="jz-chip jz-chip--sm"
          disabled={dirty === 0}
          onClick={() => resetOrigSettings()}
        >
          恢复默认
        </button>
      </div>
      {!open && dirty > 0 ? (
        <p className="jz-fos__summary">已修改 {dirty} 项原版设置（背景动画 / 底部字幕透明度等），展开可调。</p>
      ) : null}
      {open ? (
      <div className="jz-fos__body">
      <p className="jz-hint">
        这些是原版 Folia 的背景元素动画、底部歌词字幕（含透明度 / 字号 / 光晕）等开关，
        改动立刻作用到上方预览。默认值与桌面端一致。
      </p>

      {/* ---- 歌词动画 ---- */}
      <Sub title="歌词动画" />
      <SliderRow
        label="歌词动画不透明度"
        value={s.visualizerOpacity}
        min={0.2} max={1} step={0.05}
        format={pct}
        onChange={(v) => set('visualizerOpacity', v)}
      />
      <SliderRow
        label="歌词字号"
        value={s.lyricsFontScale}
        min={0.85} max={1.4} step={0.05}
        format={times}
        onChange={(v) => set('lyricsFontScale', v)}
      />
      <SwitchRow
        label="静态模式"
        hint="冻结动态背景与微动效，降低占用"
        checked={s.staticMode}
        onChange={(on) => set('staticMode', on)}
      />
      <SwitchRow
        label="日间亮色"
        hint="切换主题亮色版本（isDaylight）"
        checked={s.isDaylight}
        onChange={(on) => set('isDaylight', on)}
      />

      {/* ---- 底部字幕 ---- */}
      <Sub title="底部字幕" />
      <SwitchRow
        label="显示底部字幕"
        hint="关闭＝把字幕透明度设为 0"
        checked={s.showBottomSubtitle}
        onChange={(on) => set('showBottomSubtitle', on)}
      />
      <SliderRow
        label="字幕透明度"
        value={s.subtitleOverlayOpacity}
        min={0.2} max={1} step={0.05}
        format={pct}
        disabled={!s.showBottomSubtitle}
        onChange={(v) => set('subtitleOverlayOpacity', v)}
      />
      <SliderRow
        label="字幕缩放"
        value={s.subtitleFontScale}
        min={0.85} max={1.4} step={0.05}
        format={times}
        onChange={(v) => set('subtitleFontScale', v)}
      />
      <div className="jz-fos__row">
        <span className="jz-row__label">副字幕内容</span>
        <ChipPick
          ariaLabel="副字幕内容"
          value={s.subtitleContentMode}
          onChange={(v) => set('subtitleContentMode', v)}
          options={[
            { value: 'translation', label: '翻译' },
            { value: 'romanization', label: '罗马音' },
            { value: 'both', label: '罗马音+翻译' },
            { value: 'none', label: '不显示' },
          ]}
        />
      </div>
      <SwitchRow
        label="显示歌词翻译"
        checked={s.showSubtitleTranslation}
        onChange={(on) => set('showSubtitleTranslation', on)}
      />
      <SwitchRow
        label="隐藏翻译字幕"
        hint="原版 hideTranslationSubtitle"
        checked={s.hideTranslationSubtitle}
        onChange={(on) => set('hideTranslationSubtitle', on)}
      />
      <SwitchRow
        label="字幕光晕背景"
        checked={s.subtitleOverlayBackground}
        onChange={(on) => set('subtitleOverlayBackground', on)}
      />
      <SwitchRow
        label="未唱到的歌词模糊"
        checked={s.subtitleUpcomingLyricsBlur}
        onChange={(on) => set('subtitleUpcomingLyricsBlur', on)}
      />

      {/* ---- 和声字幕 ---- */}
      <Sub title="和声字幕（顶部）" />
      <SwitchRow
        label="显示和声字幕"
        checked={s.showHarmonySubtitle}
        onChange={(on) => set('showHarmonySubtitle', on)}
      />
      <SwitchRow
        label="和声字幕光晕背景"
        checked={s.harmonySubtitleBackground}
        disabled={!s.showHarmonySubtitle}
        onChange={(on) => set('harmonySubtitleBackground', on)}
      />

      {/* ---- 背景与动态背景 ---- */}
      <Sub title="背景与动态背景" />
      <div className="jz-fos__row">
        <span className="jz-row__label">背景类型</span>
        <ChipPick
          ariaLabel="背景类型"
          value={s.backgroundMode}
          onChange={(v) => set('backgroundMode', v)}
          options={[
            { value: 'common', label: '通用几何' },
            { value: 'latent', label: '隐现动态' },
            { value: 'monet', label: '莫奈' },
            { value: 'nomand', label: '漫游' },
            { value: 'sora', label: '星空' },
          ]}
        />
      </div>
      <SwitchRow
        label="透明背景"
        hint="不绘制背景层，只保留歌词动画"
        checked={s.transparentBackground}
        onChange={(on) => set('transparentBackground', on)}
      />

      {s.backgroundMode === 'common' ? (
        <div className="jz-fos__group">
          <h5>通用背景（common）</h5>
          <SwitchRow label="封面取色背景" hint="用封面生成背景底色" checked={s.useCoverColorBg} onChange={(on) => set('useCoverColorBg', on)} />
          <SliderRow label="封面底色不透明度" value={s.commonOpacity} min={0} max={1} step={0.05} format={pct} disabled={!s.useCoverColorBg} onChange={(v) => set('commonOpacity', v)} />
          <SwitchRow label="隐藏通用几何背景" checked={s.disableGeometricBackground} onChange={(on) => set('disableGeometricBackground', on)} />
          <SwitchRow label="关闭背景暗角" checked={s.disableVignette} onChange={(on) => set('disableVignette', on)} />
        </div>
      ) : null}

      {s.backgroundMode === 'latent' ? (
        <div className="jz-fos__group">
          <h5>隐现背景（latent 动态着色器）</h5>
          <div className="jz-fos__row">
            <span className="jz-row__label">显示模式</span>
            <ChipPick
              ariaLabel="隐现显示模式"
              value={s.latentDisplayMode}
              onChange={(v) => set('latentDisplayMode', v)}
              options={[
                { value: 'both', label: '抖动+网格' },
                { value: 'dithering', label: '仅抖动' },
                { value: 'mesh', label: '仅网格' },
              ]}
            />
          </div>
          <div className="jz-fos__row">
            <span className="jz-row__label">颜色来源</span>
            <ChipPick
              ariaLabel="隐现颜色来源"
              value={s.latentColorSource}
              onChange={(v) => set('latentColorSource', v)}
              options={[
                { value: 'cover-theme', label: '封面+主题色' },
                { value: 'cover-only', label: '仅封面' },
              ]}
            />
          </div>
          <SwitchRow label="仅播放页动态" hint="关闭＝预览中也持续动画" checked={s.latentDynamicOnlyInPlayer} onChange={(on) => set('latentDynamicOnlyInPlayer', on)} />
          <SwitchRow label="增强节拍响应" checked={s.latentEnhancedBeatResponse} onChange={(on) => set('latentEnhancedBeatResponse', on)} />
          <SliderRow label="抖动速度" value={s.latentDitheringSpeed} min={0} max={2} step={0.05} format={f2} onChange={(v) => set('latentDitheringSpeed', v)} />
          <SliderRow label="抖动音频响应" value={s.latentDitheringAudioSpeed} min={0} max={2} step={0.05} format={f2} onChange={(v) => set('latentDitheringAudioSpeed', v)} />
          <SliderRow label="抖动颗粒大小" value={s.latentDitheringSize} min={0.5} max={8} step={0.1} format={f1} onChange={(v) => set('latentDitheringSize', v)} />
          <SliderRow label="抖动不透明度" value={s.latentDitheringOpacity} min={0} max={1} step={0.05} format={pct} onChange={(v) => set('latentDitheringOpacity', v)} />
          <SliderRow label="网格运动速度" value={s.latentMeshSpeed} min={0} max={2} step={0.05} format={f2} onChange={(v) => set('latentMeshSpeed', v)} />
          <SliderRow label="网格音频响应" value={s.latentMeshAudioSpeed} min={0} max={2} step={0.05} format={f2} onChange={(v) => set('latentMeshAudioSpeed', v)} />
          <SliderRow label="网格扭曲" value={s.latentMeshDistortion} min={0} max={2} step={0.05} format={f2} onChange={(v) => set('latentMeshDistortion', v)} />
          <SliderRow label="网格旋涡" value={s.latentMeshSwirl} min={0} max={1} step={0.05} format={f2} onChange={(v) => set('latentMeshSwirl', v)} />
          <SwitchRow label="启用叠加层" checked={s.latentOverlayEnabled} onChange={(on) => set('latentOverlayEnabled', on)} />
          <SliderRow label="叠加层不透明度" value={s.latentOverlayOpacity} min={0} max={1} step={0.05} format={pct} disabled={!s.latentOverlayEnabled} onChange={(v) => set('latentOverlayOpacity', v)} />
        </div>
      ) : null}

      {s.backgroundMode === 'sora' ? (
        <div className="jz-fos__group">
          <h5>星空背景（sora）</h5>
          <SwitchRow label="纯色空背景" hint="隐藏星空（原版 sora blank）" checked={s.soraBlank} onChange={(on) => set('soraBlank', on)} />
        </div>
      ) : null}

      <p className="jz-hint">
        当前为默认值的项：{Object.keys(ORIG_SETTINGS_DEFAULTS).length - dirty} / {Object.keys(ORIG_SETTINGS_DEFAULTS).length}。
        设置仅保存在本机（localStorage），不会上传。
      </p>
      </div>
      ) : null}
    </section>
  );
}

export default FoliaOrigSettingsPanel;
