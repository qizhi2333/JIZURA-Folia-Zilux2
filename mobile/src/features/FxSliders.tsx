/**
 * src/features/FxSliders.tsx —— 特效参数（滑块 + 抽帧 + 闪光 + HUD + 种子 + 参数锁）
 * ---------------------------------------------------------------------------
 * 对应桌面 fx tab。每个滑块/开关旁有「参数锁」（锁定后一键随机不会改动它）。
 * 低频项（HUD / 抽帧 / 闪光 / 装饰数字 / 种子）也在此，符合渐进式披露。
 */

import { getApp } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { Segmented } from '../components/Segmented';
import { SliderRow } from '../components/SliderRow';
import { Stepper } from '../components/Stepper';
import { SwitchRow } from '../components/SwitchRow';

const FX: Array<[string, string]> = [
  ['motion', 'fx.motion'],
  ['glitch', 'fx.glitch'],
  ['chroma', 'fx.chroma'],
  ['decor', 'fx.decor'],
  ['density', 'fx.density'],
  ['texture', 'fx.texture'],
  ['bgSwitch', 'fx.bgSwitch'],
];

const KOMA_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'style.koma.full' },
  { value: 12, label: 'style.koma.2' },
  { value: 8, label: 'style.koma.3' },
  { value: 6, label: '一拍四' },
];

export function FxSliders() {
  const { t } = useI18n();
  const fx = useEngineSelector((s) => s.project?.fx ?? null);
  const seed = useEngineSelector((s) => s.project?.seed ?? 0);
  const locks = useEngineSelector((s) => s.project?.locks ?? null);

  if (!fx) return null;

  const setFx = (k: string, v: number): void => getApp()?.actions.setFx?.(k, v);
  const paramLocked = (k: string): boolean => !!locks?.params?.[k];
  const toggleLock = (k: string): void => getApp()?.actions.toggleParamLock?.(k);

  const komaValue = fx.koma != null ? +fx.koma : fx.onTwos === false ? 0 : 12;

  const lockBtn = (k: string) => (
    <button
      type="button"
      className="jz-icon-btn jz-icon-btn--sm"
      aria-pressed={paramLocked(k)}
      aria-label={t('common.lock')}
      title={paramLocked(k) ? t('common.unlock') : t('common.lock')}
      onClick={() => toggleLock(k)}
    >
      {paramLocked(k) ? '🔒' : '🔓'}
    </button>
  );

  return (
    <div className="jz-fx">
      {FX.map(([k, labelKey]) => (
        <div key={k} className="jz-fx__row">
          <SliderRow
            label={t(labelKey as never)}
            value={fx[k] ?? 0.5}
            min={0}
            max={1}
            step={0.01}
            format={(v) => String(Math.round(v * 100))}
            onChange={(v) => setFx(k, v)}
          />
          {lockBtn(k)}
        </div>
      ))}

      <div className="jz-row">
        <span className="jz-row__label">
          <span>{t('style.koma')}</span>
        </span>
        <Segmented<number>
          value={komaValue}
          options={KOMA_OPTIONS.map((o) => ({ value: o.value, label: t(o.label as never) }))}
          onChange={(v) => {
            const app = getApp();
            if (!app) return;
            app.state.project.fx.koma = v;
            app.state.project.fx.onTwos = v > 0;
            app.state.project.mood = null;
            app.actions.replan();
          }}
          ariaLabel={t('style.koma')}
        />
        {lockBtn('koma')}
      </div>

      <SwitchRow
        label={t('style.flash')}
        checked={!!fx.flash}
        onChange={(on) => {
          const app = getApp();
          if (!app) return;
          app.state.project.fx.flash = on;
          app.actions.replan();
        }}
      />

      <div className="jz-row">
        <span className="jz-row__label">
          <span>{t('style.hud')}</span>
        </span>
        <Segmented<string>
          value={fx.hud || 'auto'}
          options={[
            { value: 'auto', label: t('common.auto') },
            { value: 'on', label: t('common.on') },
            { value: 'off', label: t('common.off') },
          ]}
          onChange={(v) => {
            const app = getApp();
            if (!app) return;
            app.state.project.fx.hud = v;
            app.actions.replan();
          }}
          ariaLabel={t('style.hud')}
        />
      </div>

      <SwitchRow
        label={t('style.hideNo')}
        checked={!!fx.hideNo}
        onChange={(on) => {
          const app = getApp();
          if (!app) return;
          app.actions.remember?.();
          app.state.project.fx.hideNo = on;
          app.actions.replan();
          app.actions.commit?.();
        }}
      />
      <SwitchRow
        label={t('style.hideTime')}
        checked={!!fx.hideTime}
        onChange={(on) => {
          const app = getApp();
          if (!app) return;
          app.actions.remember?.();
          app.state.project.fx.hideTime = on;
          app.actions.replan();
          app.actions.commit?.();
        }}
      />

      <div className="jz-row">
        <span className="jz-row__label">
          <span>{t('style.seed')}</span>
        </span>
        <Stepper value={seed} min={0} max={1e9} step={1} ariaLabel={t('style.seed')} onChange={(v) => getApp()?.actions.setSeed?.(v)} />
        <button type="button" className="jz-chip jz-chip--sm" onClick={() => getApp()?.actions.shuffle?.()}>
          {t('style.newSeed')}
        </button>
      </div>
    </div>
  );
}

export default FxSliders;
