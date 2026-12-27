# FEATURE-PARITY — 功能零丢失核对（P0-2 验收凭据）

> **本文件由 `node tools/parity-check.mjs` 自动生成，请勿手工编辑。**
> 基线 = 原 DOM（`jizura-src/zh-hans/index.html` L469–779）全部 `id` ∪ legacy UI（`desktop/renderer/legacy-ui.js`）全部 `$('…')` / `getElementById('…')` 引用。
> 映射表 = `docs/parity-map.json`（人工维护的唯一映射表，架构文档附录 A）。

## 结论

- 基线控件数：**134**
- 映射条目数：**134**
- 两端入口齐备：**134/134**（100.0%）
- 可达深度分布：depth 0 = 11，depth 1 = 90，depth 2 = 33（全部 ≤2）
- 带「有意差异」说明的条目：6
- 生成时间：2026-10-07T17:28:59.981Z

## 逐项可达性表

| # | 控件 id | 桌面入口 | 移动入口 | 深度 | 状态 |
| ---: | --- | --- | --- | :---: | :---: |
| 1 | `accentOn` | renderer/index.html#accentOn | mobile/src/sheets/ColorSheet.tsx#accentOn | 2 | ✅ |
| 2 | `app` | renderer/index.html#app | mobile/src/App.tsx#AppShell | 0 | ✅ |
| 3 | `audioFile` | renderer/index.html#audioFile | mobile/src/tabs/LyricsTab.tsx#loadAudioFile | 1 | ✅ |
| 4 | `audioName` | renderer/index.html#audioName | mobile/src/tabs/LyricsTab.tsx#audioNote | 1 | ✅ |
| 5 | `bpm` | renderer/index.html#bpm | mobile/src/tabs/LyricsTab.tsx#setBpm | 1 | ✅ |
| 6 | `btnAE` | renderer/index.html#btnAE | mobile/src/features/ExportPanel.tsx#export.exportAe | 1 | ✅ |
| 7 | `btnAddFont` | renderer/index.html#btnAddFont | mobile/src/sheets/FontSheet.tsx#FontSheet | 2 | ✅ |
| 8 | `btnClearLyrics` | renderer/index.html#btnClearLyrics | mobile/src/tabs/LyricsTab.tsx#clearLyrics | 1 | ✅ |
| 9 | `btnLRC` | renderer/index.html#btnLRC | mobile/src/tabs/LyricsTab.tsx#saveLrc | 1 | ✅ |
| 10 | `btnLoop` | renderer/index.html#btnLoop | mobile/src/features/Transport.tsx#cycleLoop | 1 | ✅ |
| 11 | `btnMP4` | renderer/index.html#btnMP4 | mobile/src/features/ExportPanel.tsx#export.exportMp4 | 1 | ✅ |
| 12 | `btnMP4File` | renderer/index.html#btnMP4File | mobile/src/features/ExportPanel.tsx#export.exportMp4File | 1 | ✅ |
| 13 | `btnMenu` | renderer/index.html#btnMenu | mobile/src/components/AppBar.tsx#onOpenMenu | 0 | ✅ |
| 14 | `btnMute` | renderer/index.html#btnMute | mobile/src/features/Transport.tsx#mute | 1 | ✅ |
| 15 | `btnNext` | renderer/index.html#btnNext | mobile/src/features/QuickGrid.tsx#histNext | 1 | ✅ |
| 16 | `btnNext2` | renderer/index.html#btnNext2 | mobile/src/features/QuickGrid.tsx#histNext | 1 | ✅ |
| 17 | `btnOmakase` | renderer/index.html#btnOmakase | mobile/src/components/TabBar.tsx#onOmakase | 0 | ✅ |
| 18 | `btnOmakaseBig` | renderer/index.html#btnOmakaseBig | mobile/src/components/TabBar.tsx#onOmakase | 0 | ✅ |
| 19 | `btnOmakaseTop` | renderer/index.html#btnOmakaseTop | mobile/src/components/TabBar.tsx#onOmakase | 0 | ✅ |
| 20 | `btnPNG` | renderer/index.html#btnPNG | mobile/src/features/ExportPanel.tsx#export.exportPng | 1 | ✅ |
| 21 | `btnPNGA` | renderer/index.html#btnPNGA | mobile/src/features/ExportPanel.tsx#export.exportPngAlpha | 1 | ✅ |
| 22 | `btnPNGL` | renderer/index.html#btnPNGL | mobile/src/features/ExportPanel.tsx#export.exportPngLayers | 1 | ✅ |
| 23 | `btnPlay` | renderer/index.html#btnPlay | mobile/src/features/Transport.tsx#toggle | 1 | ✅ |
| 24 | `btnPrev` | renderer/index.html#btnPrev | mobile/src/features/QuickGrid.tsx#histPrev | 1 | ✅ |
| 25 | `btnPrev2` | renderer/index.html#btnPrev2 | mobile/src/features/QuickGrid.tsx#histPrev | 1 | ✅ |
| 26 | `btnRandPalette` | renderer/index.html#btnRandPalette | mobile/src/sheets/ColorSheet.tsx#randomPalette | 2 | ✅ |
| 27 | `btnReset` | renderer/index.html#btnReset | mobile/src/sheets/ResetSheet.tsx#ResetSheet | 2 | ✅ |
| 28 | `btnResetTimes` | renderer/index.html#btnResetTimes | mobile/src/tabs/LyricsTab.tsx#setTimingLineTimesEmpty | 1 | ✅ |
| 29 | `btnSave` | renderer/index.html#btnSave | mobile/src/sheets/MenuSheet.tsx#saveProject | 2 | ✅ |
| 30 | `btnSeed` | renderer/index.html#btnSeed | mobile/src/features/FxSliders.tsx#shuffle | 1 | ✅ |
| 31 | `btnShuffle` | renderer/index.html#btnShuffle | mobile/src/features/QuickGrid.tsx#rerollPart | 1 | ✅ |
| 32 | `btnSyntax` | renderer/index.html#btnSyntax | mobile/src/tabs/LyricsTab.tsx#syntaxHelp | 1 | ✅ |
| 33 | `btnTap` | renderer/index.html#btnTap | mobile/src/features/TapPanel.tsx#TapPanel | 1 | ✅ |
| 34 | `btnTerms` | renderer/index.html#btnTerms | mobile/src/sheets/TermsSheet.tsx#TermsSheet | 2 | ✅ |
| 35 | `btnTour` | renderer/index.html#btnTour | mobile/src/sheets/TapHelpSheet.tsx#TapHelpSheet | 2 | ✅ |
| 36 | `btnUndoEdit` | renderer/index.html#btnUndoEdit | mobile/src/tabs/LyricsTab.tsx#undo | 1 | ✅ |
| 37 | `codecNote` | renderer/index.html#codecNote | mobile/src/features/ExportPanel.tsx#export.codecNote | 1 | ✅ |
| 38 | `colorOn` | renderer/index.html#colorOn | mobile/src/sheets/ColorSheet.tsx#enabled | 2 | ✅ |
| 39 | `colorRow` | renderer/index.html#colorRow | mobile/src/sheets/ColorSheet.tsx#BASE | 2 | ✅ |
| 40 | `colorRowAccent` | renderer/index.html#colorRowAccent | mobile/src/sheets/ColorSheet.tsx#ACCENT | 2 | ✅ |
| 41 | `cutInfo` | renderer/index.html#cutInfo | mobile/src/sheets/LineSheet.tsx#LineSheet | 2 | ✅ |
| 42 | `cutPick` | renderer/index.html#cutPick | mobile/src/sheets/CutPickSheet.tsx#CutPickSheet | 2 | ✅ |
| 43 | `cutPickAuto` | renderer/index.html#cutPickAuto | mobile/src/sheets/CutPickSheet.tsx#cutPick.auto | 2 | ✅ |
| 44 | `cutPickClose` | renderer/index.html#cutPickClose | mobile/src/components/BottomSheet.tsx#onClose | 2 | ✅ |
| 45 | `cutPickGrid` | renderer/index.html#cutPickGrid | mobile/src/sheets/CutPickSheet.tsx#setCutTech | 2 | ✅ |
| 46 | `cutPickHint` | renderer/index.html#cutPickHint | mobile/src/sheets/CutPickSheet.tsx#cutPick.hint | 2 | ✅ |
| 47 | `cutPickTitle` | renderer/index.html#cutPickTitle | mobile/src/sheets/CutPickSheet.tsx#CutPickSheet | 2 | ✅ |
| 48 | `eAspect` | renderer/index.html#eAspect | mobile/src/features/AspectChips.tsx#setAspect | 1 | ✅ |
| 49 | `eCenter` | renderer/index.html#eCenter | mobile/src/features/ExportPanel.tsx#export.centerFree | 1 | ✅ |
| 50 | `eCut` | renderer/index.html#eCut | mobile/src/features/QuickGrid.tsx#rerollPart | 1 | ✅ |
| 51 | `eExtra` | renderer/index.html#eExtra | mobile/src/sheets/AdvancedSheet.tsx#extra | 2 | ✅ |
| 52 | `eFps` | renderer/index.html#eFps | mobile/src/features/ExportPanel.tsx#export.fps | 1 | ✅ |
| 53 | `eKey` | renderer/index.html#eKey | mobile/src/features/ExportPanel.tsx#export.keyBg | 1 | ✅ |
| 54 | `eLRC` | renderer/index.html#eLRC | mobile/src/tabs/LyricsTab.tsx#saveLrc | 1 | ✅ |
| 55 | `eMP4` | renderer/index.html#eMP4 | mobile/src/features/ExportPanel.tsx#export.exportMp4 | 1 | ✅ |
| 56 | `eMP4File` | renderer/index.html#eMP4File | mobile/src/features/ExportPanel.tsx#export.exportMp4File | 1 | ✅ |
| 57 | `eMood` | renderer/index.html#eMood | mobile/src/features/QuickGrid.tsx#rerollPart | 1 | ✅ |
| 58 | `ePNG` | renderer/index.html#ePNG | mobile/src/features/ExportPanel.tsx#export.exportPng | 1 | ✅ |
| 59 | `ePNGA` | renderer/index.html#ePNGA | mobile/src/features/ExportPanel.tsx#export.exportPngAlpha | 1 | ✅ |
| 60 | `ePNGL` | renderer/index.html#ePNGL | mobile/src/features/ExportPanel.tsx#export.exportPngLayers | 1 | ✅ |
| 61 | `ePalette` | renderer/index.html#ePalette | mobile/src/features/QuickGrid.tsx#randomPalette | 1 | ✅ |
| 62 | `eRes` | renderer/index.html#eRes | mobile/src/features/ExportPanel.tsx#export.res | 1 | ✅ |
| 63 | `eStyle` | renderer/index.html#eStyle | mobile/src/features/QuickGrid.tsx#rerollPart | 1 | ✅ |
| 64 | `eWa` | renderer/index.html#eWa | mobile/src/sheets/AdvancedSheet.tsx#wa | 2 | ✅ |
| 65 | `easyNow` | renderer/index.html#easyNow | mobile/src/features/QuickGrid.tsx#currentLook | 1 | ✅ |
| 66 | `easyPanel` | renderer/index.html#easyPanel | mobile/src/App.tsx#AppShell | 0 | ✅ |
| 67 | `fileLrc` | renderer/index.html#fileLrc | mobile/src/tabs/LyricsTab.tsx#loadLrc | 1 | ✅ |
| 68 | `fileProject` | renderer/index.html#fileProject | mobile/src/sheets/MenuSheet.tsx#onProjectFile | 2 | ✅ |
| 69 | `fontFile` | renderer/index.html#fontFile | mobile/src/sheets/FontSheet.tsx#FontSheet | 2 | ✅ |
| 70 | `fontRoles` | renderer/index.html#fontRoles | mobile/src/sheets/FontSheet.tsx#style.fontRoles | 2 | ✅ |
| 71 | `fxFlash` | renderer/index.html#fxFlash | mobile/src/features/FxSliders.tsx#style.flash | 1 | ✅ |
| 72 | `fxHideNo` | renderer/index.html#fxHideNo | mobile/src/features/FxSliders.tsx#style.hideNo | 1 | ✅ |
| 73 | `fxHideTime` | renderer/index.html#fxHideTime | mobile/src/features/FxSliders.tsx#style.hideTime | 1 | ✅ |
| 74 | `fxHud` | renderer/index.html#fxHud | mobile/src/features/FxSliders.tsx#style.hud | 1 | ✅ |
| 75 | `fxKoma` | renderer/index.html#fxKoma | mobile/src/features/FxSliders.tsx#style.koma | 1 | ✅ |
| 76 | `fxSliders` | renderer/index.html#fxSliders | mobile/src/features/FxSliders.tsx#FxSliders | 1 | ✅ |
| 77 | `histPos` | renderer/index.html#histPos | mobile/src/features/QuickGrid.tsx#histIndex | 1 | ✅ |
| 78 | `keyBadge` | renderer/index.html#keyBadge | mobile/src/features/PreviewCanvas.tsx#badge | 1 | ✅ |
| 79 | `langNote` | renderer/index.html#langNote | mobile/src/tabs/LyricsTab.tsx#langAuto | 1 | ✅ |
| 80 | `lineList` | renderer/index.html#lineList | mobile/src/features/LineList.tsx#LineList | 1 | ✅ |
| 81 | `lineScale` | renderer/index.html#lineScale | mobile/src/tabs/LyricsTab.tsx#setLineScale | 1 | ✅ |
| 82 | `linesInfo` | renderer/index.html#linesInfo | mobile/src/features/LineList.tsx#linesInfo | 1 | ✅ |
| 83 | `localFont` | renderer/index.html#localFont | mobile/src/sheets/FontSheet.tsx#FontSheet | 2 | ✅ |
| 84 | `lyricLang` | renderer/index.html#lyricLang | mobile/src/tabs/LyricsTab.tsx#setLang | 1 | ✅ |
| 85 | `lyrics` | renderer/index.html#lyrics | mobile/src/tabs/LyricsTab.tsx#lyricText | 1 | ✅ |
| 86 | `modeEasy` | renderer/index.html#modeEasy | mobile/src/App.tsx#AppShell | 0 | ✅ |
| 87 | `modeMobile` | renderer/index.html#modeEasy | mobile/src/App.tsx#AppShell | 0 | ✅ |
| 88 | `modePro` | renderer/index.html#modePro | mobile/src/App.tsx#AppShell | 0 | ✅ |
| 89 | `offset` | renderer/index.html#offset | mobile/src/tabs/LyricsTab.tsx#setOffset | 1 | ✅ |
| 90 | `outAspect` | renderer/index.html#outAspect | mobile/src/features/ExportPanel.tsx#export.aspect | 1 | ✅ |
| 91 | `outAudio` | renderer/index.html#outAudio | mobile/src/features/ExportPanel.tsx#export.includeAudio | 1 | ✅ |
| 92 | `outCenter` | renderer/index.html#outCenter | mobile/src/features/ExportPanel.tsx#export.centerFree | 1 | ✅ |
| 93 | `outFps` | renderer/index.html#outFps | mobile/src/features/ExportPanel.tsx#export.fps | 1 | ✅ |
| 94 | `outKey` | renderer/index.html#outKey | mobile/src/features/ExportPanel.tsx#export.keyBg | 1 | ✅ |
| 95 | `outQuality` | renderer/index.html#outQuality | mobile/src/features/ExportPanel.tsx#export.quality | 1 | ✅ |
| 96 | `outRes` | renderer/index.html#outRes | mobile/src/features/ExportPanel.tsx#export.res | 1 | ✅ |
| 97 | `paletteSwatch` | renderer/index.html#paletteSwatch | mobile/src/features/QuickGrid.tsx#swatch | 1 | ✅ |
| 98 | `resetDlg` | renderer/index.html#resetDlg | mobile/src/sheets/ResetSheet.tsx#ResetSheet | 2 | ✅ |
| 99 | `resetTitle` | renderer/index.html#resetTitle | mobile/src/sheets/ResetSheet.tsx#ResetSheet | 2 | ✅ |
| 100 | `scrub` | renderer/index.html#scrub | mobile/src/features/Transport.tsx#scrub | 1 | ✅ |
| 101 | `seed` | renderer/index.html#seed | mobile/src/features/FxSliders.tsx#setSeed | 1 | ✅ |
| 102 | `snap` | renderer/index.html#snap | mobile/src/tabs/LyricsTab.tsx#setSnap | 1 | ✅ |
| 103 | `songArtist` | renderer/index.html#songArtist | mobile/src/sheets/MetaSheet.tsx#setArtist | 2 | ✅ |
| 104 | `songTitle` | renderer/index.html#songTitle | mobile/src/sheets/MetaSheet.tsx#setTitle | 2 | ✅ |
| 105 | `styleGrid` | renderer/index.html#styleGrid | mobile/src/features/StyleGrid.tsx#StyleGrid | 1 | ✅ |
| 106 | `syntax` | renderer/index.html#syntax | mobile/src/tabs/LyricsTab.tsx#syntaxHelp | 1 | ✅ |
| 107 | `tExtra` | renderer/index.html#tExtra | mobile/src/sheets/AdvancedSheet.tsx#extra | 2 | ✅ |
| 108 | `tWa` | renderer/index.html#tWa | mobile/src/sheets/AdvancedSheet.tsx#wa | 2 | ✅ |
| 109 | `tapBack` | renderer/index.html#tapBack | mobile/src/features/TapPanel.tsx#tapUndo | 1 | ✅ |
| 110 | `tapBtn` | renderer/index.html#tapBtn | mobile/src/features/TapPanel.tsx#tapHit | 1 | ✅ |
| 111 | `tapCount` | renderer/index.html#tapCount | mobile/src/features/TapPanel.tsx#setTapCount | 1 | ✅ |
| 112 | `tapCountNum` | renderer/index.html#tapCountNum | mobile/src/features/TapPanel.tsx#count | 1 | ✅ |
| 113 | `tapLine` | renderer/index.html#tapLine | mobile/src/features/TapPanel.tsx#jz-tap__line | 1 | ✅ |
| 114 | `tapPanel` | renderer/index.html#tapPanel | mobile/src/features/TapPanel.tsx#TapPanel | 1 | ✅ |
| 115 | `tapRate` | renderer/index.html#tapRate | mobile/src/features/TapPanel.tsx#setTapRate | 1 | ✅ |
| 116 | `tapStop` | renderer/index.html#tapStop | mobile/src/features/TapPanel.tsx#tapStop | 1 | ✅ |
| 117 | `techFilter` | renderer/index.html#techFilter | mobile/src/features/TechLists.tsx#filter | 1 | ✅ |
| 118 | `techLists` | renderer/index.html#techLists | mobile/src/features/TechLists.tsx#TechLists | 1 | ✅ |
| 119 | `techTotal` | renderer/index.html#techTotal | mobile/src/features/TechLists.tsx#style.techTotal | 1 | ✅ |
| 120 | `termsDlg` | renderer/index.html#termsDlg | mobile/src/sheets/TermsSheet.tsx#TermsSheet | 2 | ✅ |
| 121 | `termsTitle` | renderer/index.html#termsTitle | mobile/src/sheets/TermsSheet.tsx#TermsSheet | 2 | ✅ |
| 122 | `timeDur` | renderer/index.html#timeDur | mobile/src/features/Transport.tsx#duration | 1 | ✅ |
| 123 | `timeNow` | renderer/index.html#timeNow | mobile/src/features/Transport.tsx#fmt | 1 | ✅ |
| 124 | `timeline` | renderer/index.html#timeline | mobile/src/features/TimelineCanvas.tsx#TimelineCanvas | 1 | ✅ |
| 125 | `tlFit` | renderer/index.html#tlFit | mobile/src/features/TimelineCanvas.tsx#TimelineCanvas | 1 | ✅ |
| 126 | `tlIn` | renderer/index.html#tlIn | mobile/src/features/TimelineCanvas.tsx#zoomIn | 1 | ✅ |
| 127 | `tlOut` | renderer/index.html#tlOut | mobile/src/features/TimelineCanvas.tsx#zoomOut | 1 | ✅ |
| 128 | `toast` | renderer/index.html#toast | mobile/src/App.tsx#ToastHost | 0 | ✅ |
| 129 | `tour` | renderer/index.html#tour | mobile/src/sheets/TapHelpSheet.tsx#TapHelpSheet | 2 | ✅ |
| 130 | `tourTitle` | renderer/index.html#tourTitle | mobile/src/sheets/TapHelpSheet.tsx#TapHelpSheet | 2 | ✅ |
| 131 | `view` | renderer/index.html#view | mobile/src/features/PreviewCanvas.tsx#canvas | 1 | ✅ |
| 132 | `viewMsg` | renderer/index.html#viewMsg | mobile/src/App.tsx#ToastHost | 0 | ✅ |
| 133 | `viewport` | renderer/index.html#viewport | mobile/src/features/PreviewCanvas.tsx#PreviewCanvas | 1 | ✅ |
| 134 | `vol` | renderer/index.html#vol | mobile/src/features/Transport.tsx#setVol | 1 | ✅ |

## 有意差异说明（两端语义等价，非功能丢失）

- `easyPanel`：移动端即「简洁优先」的统一版面
- `modeEasy`：移动端为统一版面，简易/详细由 StyleGrid 的深度分段承载
- `modeMobile`：桌面端按 PRD §5.2 有意移除「手机」按钮；手机版面由独立移动 App 承载，非功能丢失
- `modePro`：移动端为统一版面，简易/详细由 StyleGrid 的深度分段承载
- `tour`：导览/上手说明在移动端合并为「打轴说明」抽屉
- `viewMsg`：预览区提示统一走 toast 宿主
