/**
 * src/features/TimelineStrip.tsx —— 底部常驻单行时间轴（T04 核心改动）
 * ---------------------------------------------------------------------------
 * 原设计「折叠成概览条」被对标研究推翻（MOBILE-UI-BENCHMARK §3 问题 1）：
 * 业界主流是**底部常驻单行时间轴 + pinch 缩放 + 选中出上下文抽屉**。
 * 本组件只负责「常驻单行」语义（64–72px），交互与绘制复用 TimelineCanvas。
 */

import { TimelineCanvas } from './TimelineCanvas';

export interface TimelineStripProps {
  /** 打开全屏时间轴（可选第二形态） */
  onOpenFull: () => void;
  /** 选中某行 → 打开行详情上下文抽屉 */
  onSelectLine: (index: number) => void;
}

export function TimelineStrip({ onOpenFull, onSelectLine }: TimelineStripProps) {
  return (
    <div className="jz-tl-strip">
      <TimelineCanvas height={68} onSelectLine={onSelectLine} onOpenFull={onOpenFull} />
    </div>
  );
}

export default TimelineStrip;
