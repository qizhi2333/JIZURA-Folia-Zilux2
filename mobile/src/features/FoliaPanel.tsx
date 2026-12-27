/**
 * src/features/FoliaPanel.tsx —— Folia 动画模式（原版 Folia 引擎）
 * ---------------------------------------------------------------------------
 * 预览画面由原版 Folia 0.7.23 的构建产物（/folia-orig/，同源 iframe）渲染：
 * 见 features/FoliaOrigFrame.tsx。
 * 本面板只负责：
 *   · 原生动画 ↔ Folia 动画 切换
 *   · 原版 15 个内建模式 + 旧版模式别名（cinerama/jump/miside/vinyl/rings）
 *   · 调色板 / 种子
 *   · 提示：参数在预览里由原版引擎呈现（原版没有暴露逐参数 SDK，这里只切模式/配色/种子）
 *
 * ★ 与原生风格网格完全隔离：Folia 模式不进 STYLE_ORDER，不进 omakase 池。
 */

import { useEffect, useMemo, useState } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { PresetGrid, type PresetItem } from './PresetGrid';
import { FOLIA_ORIG_MODES, resolveOrigMode } from './foliaOrigBridge';
import { FoliaOrigSettingsPanel } from './FoliaOrigSettingsPanel';

/** 原版构建里的 15 个内建模式中文名（与桌面端 folia-ui.js 的 ORIG_LABEL 一致） */
const ORIG_LABEL: Record<string, string> = {
  sonnet: '商籁', tempera: '拼贴', lumiere: '绘光', hanabi: '花火', pendolo: '时计',
  diorama: '镜台', partita: '云阶', cadenza: '心象', cappella: '群唱', claddagh: '环誓',
  fume: '浮名', monet: '莫奈', classic: '经典', still: '静帧', tilt: '倾斜',
};

/** 旧版自研模式 id → 原版最近的内建模式（老项目直接切过来也能出画） */
const LEGACY_LABEL: Record<string, string> = {
  cinerama: '巨幕 → 商籁', jump: '跳一跳 → 倾斜', miside: '立体掉落 → 经典',
  vinyl: '黑胶 → 莫奈', rings: '年轮 → 时计',
};

export function FoliaPanel() {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  const J = getEngine();
  const [seedDraft, setSeedDraft] = useState<string>('');

  const isFolia = project?.mode === 'folia';
  const currentMode = project?.foliaMode ?? null;
  const engineMode = resolveOrigMode(currentMode);

  useEffect(() => {
    setSeedDraft(String(project?.foliaSeed ?? ''));
  }, [project?.foliaSeed]);

  /** 模式卡片：原版 15 个（缩略图用 ENGINE 里同名模式的一帧画面近似 + 名称） */
  const modes = useMemo<PresetItem[]>(() => {
    if (!project) return [];
    return FOLIA_ORIG_MODES.map((id) => {
      const def = J?.FOLIA?.MODES?.[id];
      return {
        key: id,
        label: ORIG_LABEL[id] || def?.name || id,
        sub: def?.desc ? String(def.desc).slice(0, 16) + '…' : '',
        paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => {
          /* 简版缩略图：底色 + 原版中文名字形，避免加载 15 个 iframe（手机性能） */
          const pal = J?.FOLIA?.PALETTES?.[project.foliaPalette] || { bg: '#0b0b10', fg: '#f5eeea', accent: '#f5a50c', ghostA: '#f5a50c' };
          ctx.fillStyle = pal.bg || '#0b0b10';
          ctx.fillRect(0, 0, w, h);
          ctx.save();
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = pal.ghostA || pal.accent || '#f5a50c';
          ctx.font = `800 ${Math.round(h * 0.42)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ORIG_LABEL[id] || id, w / 2 + 5, h / 2 + 4);
          ctx.restore();
          ctx.fillStyle = pal.fg || '#ffffff';
          ctx.font = `700 ${Math.round(h * 0.42)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ORIG_LABEL[id] || id, w / 2, h / 2);
        },
      };
    });
  }, [J, project]);

  /** 调色板：沿用引擎的 FOLIA.PALETTES（原版主题色由它推导） */
  const palettes = useMemo<PresetItem[]>(() => {
    if (!J?.FOLIA) return [];
    return J.FOLIA.PALETTE_ORDER.map((id: string) => {
      const p = J.FOLIA.PALETTES[id];
      return {
        key: id,
        label: p.name,
        paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => {
          ctx.fillStyle = p.bg;
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = p.accent;
          ctx.fillRect(w * 0.14, h * 0.62, w * 0.28, 4);
          ctx.fillStyle = p.fg;
          ctx.font = `700 ${Math.round(h * 0.3)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('字面', w / 2, h / 2);
          ctx.fillStyle = p.ghostA;
          ctx.globalAlpha = 0.5;
          ctx.fillText('字面', w / 2 - 3, h / 2 + 1);
          ctx.globalAlpha = 1;
        },
      };
    });
  }, [J]);

  if (!J?.FOLIA || !project) {
    return <div className="jz-placeholder">Folia 运行时未加载</div>;
  }

  const setMode = (id: string): void => getApp()?.actions.setFoliaMode?.(id);
  const random = (): void => getApp()?.actions.foliaRandom?.();
  const setPalette = (id: string): void => getApp()?.actions.foliaPalette?.(id);

  return (
    <div className="jz-folia">
      {/* 渲染层切换 */}
      <div className="jz-seg jz-seg--full" role="radiogroup" aria-label="动画引擎">
        <button
          type="button"
          role="radio"
          aria-checked={!isFolia}
          className="jz-seg__item"
          onClick={() => getApp()?.actions.setRenderMode?.('native')}
        >
          原生动画
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={isFolia}
          className="jz-seg__item"
          onClick={() => getApp()?.actions.setRenderMode?.('folia')}
        >
          Folia 动画
        </button>
      </div>

      {isFolia ? (
        <>
          <button type="button" className="jz-folia__random" onClick={random}>
            <span aria-hidden="true">✦</span>
            <b>Folia 随机</b>
            <small>模式 · 调色板 · 种子（原版 Folia 引擎）</small>
          </button>

          <PresetGrid
            title="Folia 模式（原版 15）"
            items={modes}
            value={engineMode}
            onPick={setMode}
            onRandom={random}
          />

          <PresetGrid
            title="Folia 调色板"
            items={palettes}
            value={project.foliaPalette}
            onPick={setPalette}
          />

          {/* 原版 Folia 可调项：背景元素动画 / 底部歌词字幕（含透明度）/ 和声字幕 / 背景类型（与桌面端一致） */}
          <FoliaOrigSettingsPanel />

          <section className="jz-folia__params">
            <h3>当前模式</h3>
            <p className="jz-hint">
              {ORIG_LABEL[engineMode] || engineMode}{currentMode && LEGACY_LABEL[currentMode] ? '（' + LEGACY_LABEL[currentMode] + '）' : ''}
              ：动画、背景与镜头运镜由原版 Folia 引擎实时渲染在预览画面里。
              想换外观请直接点上面的模式卡片 / 调色板，或按「Folia 随机」重抽整套。
            </p>

            <div className="jz-row">
              <span className="jz-row__label">种子</span>
              <input
                className="jz-input jz-input--mono"
                type="text"
                inputMode="numeric"
                value={seedDraft}
                onChange={(e) => setSeedDraft(e.target.value.replace(/[^\d]/g, ''))}
                onBlur={() => {
                  const n = parseInt(seedDraft, 10);
                  const app = getApp();
                  if (!app || !Number.isFinite(n)) return;
                  app.state.project.foliaSeed = n | 0;
                  app.actions.replan();
                }}
                aria-label="Folia 种子"
              />
              <button
                type="button"
                className="jz-chip jz-chip--sm"
                onClick={() => {
                  const app = getApp();
                  if (!app) return;
                  app.state.project.foliaSeed = (Math.random() * 1e9) | 0;
                  app.actions.replan();
                }}
              >
                新种子
              </button>
            </div>

            <p className="jz-hint">
              原生「一键随机」不会改动 Folia 模式；Folia 也不进原生风格池。
              想把 Folia 的技法混进原生动画，请到「手法」页手动选择带「Folia」字样的项。
            </p>
          </section>
        </>
      ) : (
        <p className="jz-hint">
          当前使用原生动画引擎。切到「Folia 动画」可使用原版 Folia 的 15 个内建模式
          （动画 / 背景 / 运镜全部来自原版构建，与桌面端一致）。
          原生设置会完整保留，随时切回。
        </p>
      )}
    </div>
  );
}

export default FoliaPanel;
