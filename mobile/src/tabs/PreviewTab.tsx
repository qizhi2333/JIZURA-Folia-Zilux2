/**
 * src/tabs/PreviewTab.tsx —— 「预览 / 编辑」域
 * ---------------------------------------------------------------------------
 * 画布吸顶 + 画幅速切 chips + 播放控制 + **底部常驻单行时间轴** +
 * 方案历史 ◀▶ / 当前方案摘要 / 2×2 快捷重抽；全屏时间轴为可选第二形态。
 * 选中时间轴某行 → 行详情上下文抽屉。
 */

import { useState } from 'react';
import { useSheet } from '../components/SheetHost';
import { AspectChips } from '../features/AspectChips';
import { PreviewCanvas } from '../features/PreviewCanvas';
import { QuickGrid } from '../features/QuickGrid';
import { TimelineFull } from '../features/TimelineFull';
import { TimelineStrip } from '../features/TimelineStrip';
import { Transport } from '../features/Transport';
import { useEngineSelector } from '../engine/useEngine';

export default function PreviewTab({ active = true }: { active?: boolean }) {
  const sheet = useSheet();
  const aspect = useEngineSelector((s) => s.project?.aspect ?? '16:9');
  const [fullTl, setFullTl] = useState(false);

  const selectLine = (index: number): void => {
    setFullTl(false);
    sheet.open('line', { index });
  };

  return (
    <section className="jz-pane jz-pane--preview">
      {/* active 传给画布：本 tab 不在前台时容器尺寸为 0，画布适配会跳过测量，
          避免把画布写成 0 而永久无法恢复（见 viewport.ts 的说明） */}
      <PreviewCanvas aspect={aspect} active={active} />
      <AspectChips />
      <Transport />
      <TimelineStrip onOpenFull={() => setFullTl(true)} onSelectLine={selectLine} />
      <QuickGrid />
      {fullTl ? <TimelineFull onClose={() => setFullTl(false)} onSelectLine={selectLine} /> : null}
    </section>
  );
}
