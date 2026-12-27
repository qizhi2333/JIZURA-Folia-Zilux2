/**
 * src/tabs/StyleTab.tsx —— 「风格」域
 * ---------------------------------------------------------------------------
 * 子视图分段：预设（风格/氛围卡片 + 收藏）/ 特效（滑块 + 抽帧 + 闪光 + HUD + 种子）/
 * 手法（分组启用停用 + 整组锁定 + 全开全关反选 + 筛选）。
 * 低频项（颜色 / 字体 / 高级）下沉抽屉，入口带状态摘要。
 */

import { useState } from 'react';
import { useSheet } from '../components/SheetHost';
import { Segmented } from '../components/Segmented';
import { FxSliders } from '../features/FxSliders';
import { FoliaPanel } from '../features/FoliaPanel';
import { Zilux2Panel } from '../features/Zilux2Panel';
import { StyleGrid } from '../features/StyleGrid';
import { TechLists } from '../features/TechLists';
import { BackgroundPanel } from '../features/BackgroundPanel';
import { WatermarkPanel } from '../features/WatermarkPanel';
import { useI18n } from '../i18n';

type Sub = 'style' | 'bg' | 'wm' | 'fx' | 'tech' | 'folia' | 'zilux2';

export default function StyleTab() {
  const { t } = useI18n();
  const sheet = useSheet();
  const [sub, setSub] = useState<Sub>('style');

  return (
    <section className="jz-pane jz-pane--style">
      <Segmented<Sub>
        value={sub}
        fullWidth={false}
        className="jz-seg--scroll"
        options={[
          { value: 'style', label: t('style.seg.style') },
          { value: 'bg', label: '背景' },
          { value: 'wm', label: t('style.seg.watermark') },
          { value: 'folia', label: t('style.seg.folia') },
          { value: 'zilux2', label: 'Zilux2' },
          { value: 'fx', label: t('style.seg.fx') },
          { value: 'tech', label: t('style.seg.tech') },
        ]}
        onChange={setSub}
        ariaLabel={t('tab.style')}
      />

      {sub === 'style' ? <StyleGrid onOpenSheet={(name, props) => sheet.open(name, props)} /> : null}
      {sub === 'bg' ? <BackgroundPanel /> : null}
      {sub === 'wm' ? <WatermarkPanel /> : null}
      {sub === 'folia' ? <FoliaPanel /> : null}
      {sub === 'zilux2' ? <Zilux2Panel /> : null}
      {sub === 'fx' ? <FxSliders /> : null}
      {sub === 'tech' ? <TechLists /> : null}
    </section>
  );
}
