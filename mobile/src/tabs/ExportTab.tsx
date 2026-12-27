/**
 * src/tabs/ExportTab.tsx —— 「导出」域
 * ---------------------------------------------------------------------------
 * 画幅 / 分辨率 / 帧率 / 画质 / 背景键色 / 留出中央(+竖屏分法) / 包含音乐 / 导出范围
 * + 导出按钮组 + 能力提示 + 真实进度浮层 + 结果交付 / 失败三选。
 */

import { useSheet } from '../components/SheetHost';
import { ExportPanel } from '../features/ExportPanel';

export default function ExportTab() {
  const sheet = useSheet();
  return (
    <section className="jz-pane jz-pane--export">
      <ExportPanel onOpenSheet={(name, props) => sheet.open(name, props)} />
    </section>
  );
}
