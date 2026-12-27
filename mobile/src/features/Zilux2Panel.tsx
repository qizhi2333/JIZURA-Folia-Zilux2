/**
 * src/features/Zilux2Panel.tsx —— Zilux2 歌词动画面板（手机端独立模式）
 * ---------------------------------------------------------------------------
 * 动画渲染与桌面端同源（core/zilux2.js 的 J.ZILUX2）：
 *   · 预览直接由 PreviewCanvas 的 J.Renderer 绘制（无需 iframe，全屏也直接生效）
 *   · 导出 MP4 / PNG 序列同样走 J.Renderer，成片即所见
 *   · 独立「Zilux2 随机」：只改 Zilux2 模式/参数/配色/种子，不碰原生风格池与 Folia 参数
 *   · 三套引擎切换：原生动画 / Folia 动画 / Zilux2 动画（沿用 Folia 设置不丢失）
 */

import { useMemo } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { PresetGrid, type PresetItem } from './PresetGrid';
import { SliderRow } from '../components/SliderRow';

export function Zilux2Panel() {
  const project = useEngineSelector((s) => s.project);
  const J = getEngine();
  const Z = J?.ZILUX2;

  const modes = useMemo<PresetItem[]>(() => {
    if (!Z || !project) return [];
    const Zmod = Z;
    return Z.ORDER.map((id: string) => {
      const def = Zmod.MODES[id];
      return {
        key: id,
        label: def.name || id,
        sub: (def.label || '').replace(/^Zilux2 · /, ''),
        paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => {
          const ps = Zmod.palettes();
          const pal = ps[project.zilux2Palette] || ps.nocturne || { bg: '#111', fg: '#fff', accent: '#e6c184', accent2: '#7af' };
          ctx.save();
          ctx.fillStyle = pal.bg;
          ctx.fillRect(0, 0, w, h);
          const fake = Object.assign({}, project, {
            mode: 'zilux2',
            zilux2Mode: id,
            zilux2Params: Zmod.defaultParams(id),
            zilux2Seed: 20261227,
            zilux2Palette: project.zilux2Palette || 'nocturne',
            title: '',
            artist: '',
            lyrics: '[00:00.10]女娲娘娘手一抖\n[00:03.00]捏了个凡夫不入流',
          });
          // 缩略图样例行：给卡片各自的代表性时刻
          const fakePlan = {
            W: 640, H: 360, keyBg: '', timeline: null,
            zilux2: Zmod.makeConfig(fake),
            lines: [
              { index: 0, text: '女娲娘娘手一抖', start: 0.1, end: 3.0, seed: 101 },
              { index: 1, text: '捏了个凡夫不入流', start: 3.0, end: 6.0, seed: 202 },
            ],
          };
          // 让 t=0.95（第二字刚唱完、前字已落定）形成完整构图
          Zmod.render(null, ctx, fakePlan, 1.05, { scale: ctx.canvas.width / 640 });
          ctx.restore();
        },
      };
    });
  }, [Z, project]);

  const palettes = useMemo<PresetItem[]>(() => {
    if (!Z) return [];
    const Zmod = Z;
    const ps = Zmod.palettes();
    return Zmod.PALETTE_KEYS.filter((k: string) => !!ps[k]).map((id: string) => {
      const p = ps[id];
      return {
        key: id,
        label: p.name || id,
        paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => {
          ctx.fillStyle = p.bg;
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = p.accent;
          ctx.fillRect(w * 0.12, h * 0.72, w * 0.24, 5);
          ctx.fillStyle = p.fg;
          ctx.font = `700 ${Math.round(h * 0.3)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('字面', w / 2, h / 2);
          ctx.fillStyle = p.accent;
          ctx.fillText('光', w / 2 + w * 0.22, h / 2);
        },
      };
    });
  }, [Z]);

  if (!Z) {
    return <div className="jz-placeholder">Zilux2 引擎未加载（请检查 core/zilux2.js）</div>;
  }
  if (!project) return <div className="jz-placeholder">正在初始化…</div>;

  const mode = Z.MODES[project.zilux2Mode] ? project.zilux2Mode : Z.ORDER[0];
  const def = Z.MODES[mode];
  const values: Record<string, number | boolean> = Object.assign(Z.defaultParams(mode), project.zilux2Params || {});
  const schema = (def && def.params) || {};

  const pickEngine = (m: 'native' | 'folia' | 'zilux2'): void => {
    getApp()?.actions.setRenderMode?.(m);
  };

  return (
    <div className="jz-folia jz-zilux2">
      <div className="jz-seg jz-seg--full" role="radiogroup" aria-label="动画引擎">
        <button type="button" role="radio" aria-checked={project.mode === 'native'} className="jz-seg__item" onClick={() => pickEngine('native')}>
          原生动画
        </button>
        <button type="button" role="radio" aria-checked={project.mode === 'folia'} className="jz-seg__item" onClick={() => pickEngine('folia')}>
          Folia 动画
        </button>
        <button type="button" role="radio" aria-checked={project.mode === 'zilux2'} className="jz-seg__item" onClick={() => pickEngine('zilux2')}>
          Zilux2 动画
        </button>
      </div>

      <button type="button" className="jz-folia__random jz-zilux2__random" data-testid="zilux2-random" onClick={() => getApp()?.actions.zilux2Random?.()}>
        <span aria-hidden="true">🎨</span>
        <b>Zilux2 随机</b>
        <small>模式 · 配色 · 参数 · 种子</small>
      </button>

      {project.mode !== 'zilux2' ? (
        <p className="jz-hint">
          当前尚未启用 Zilux2 动画。点上方「🎨 Zilux2 随机」一键随机整套并启用，或点下方任意模式卡直接套用。
          原生与 Folia 的设置都会完整保留。
        </p>
      ) : null}

      <PresetGrid
        title="Zilux2 模式（10）"
        items={modes}
        value={project.mode === 'zilux2' ? mode : null}
        onPick={(id) => getApp()?.actions.setZilux2Mode?.(id)}
        onRandom={() => getApp()?.actions.zilux2Random?.()}
      />

      <PresetGrid
        title="Zilux2 调色板"
        items={palettes}
        value={project.zilux2Palette || null}
        onPick={(id) => getApp()?.actions.zilux2Palette?.(id)}
      />

      <section className="jz-folia__params">
        <h3>{def?.name || mode} · 参数</h3>
        {Object.keys(schema).map((k) => {
          const s = schema[k];
          if (s.type === 'number') {
            const v = typeof values[k] === 'number' ? (values[k] as number) : s.def;
            return (
              <SliderRow
                key={`${mode}:${k}`}
                label={s.label || k}
                value={v}
                min={s.min}
                max={s.max}
                step={s.step || 0.05}
                format={(x) => Number(x).toFixed(2)}
                onChange={(x) => getApp()?.actions.zilux2Param?.(k, x)}
              />
            );
          }
          if (s.type === 'bool') {
            const on = values[k] != null ? !!values[k] : !!s.def;
            return (
              <div key={`${mode}:${k}`} className="jz-row">
                <span className="jz-row__label"><span>{s.label || k}</span></span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={s.label || k}
                  className={`jz-chip${on ? ' is-on' : ''}`}
                  onClick={() => getApp()?.actions.zilux2Param?.(k, !on)}
                >
                  {on ? '开启' : '关闭'}
                </button>
              </div>
            );
          }
          return null;
        })}
        <div className="jz-row">
          <span className="jz-row__label">种子</span>
          <span className="jz-badge">{project.zilux2Seed || 0}</span>
          <button
            type="button"
            className="jz-chip jz-chip--sm"
            onClick={() => {
              const app = getApp();
              if (!app) return;
              app.state.project.mode = 'zilux2';
              app.state.project.zilux2Seed = (Math.random() * 0xffffffff) >>> 0;
              app.actions.replan();
            }}
          >
            新种子
          </button>
        </div>
        <p className="jz-hint">
          Zilux2 动画由 Canvas2D 原生绘制，预览与导出 MP4 完全一致（无需联网）。原作者：KaFuuChino2006（AGPL-3.0）。
        </p>
      </section>
    </div>
  );
}

export default Zilux2Panel;
