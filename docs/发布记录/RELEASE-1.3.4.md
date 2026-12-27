# JIZURA 1.3.4 — SRT / VTT 字幕直接作为歌词载入

日期：2026-12-03

## 上游状态

- 上游 `852wa/JIZURA` 远端 HEAD = `4c8278c`（v0.13.0，2026-11-10），最新 release = `v0.13.0`。
- 与 1.3.3 已合并的版本一致，**本次无上游更新**，未拉取新提交。

## 新增

### 歌词文件支持 SRT / VTT

- 引擎 v0.13.0 已自带 `J.srtToLyrics` / `J.isSubtitleText`，但两端的载入入口都没有调用。
- 1.3.4 在三处载入入口接入自动转换：
  - `core/app.js` `loadLrc` → `normalizeLyricsInput`
  - `desktop/renderer/legacy-ui.js` `loadLrc` → `normalizeLyricsInput`
  - 安卓端复用 `core/app.js` 的 `loadLrc`
- 规则：检测到字幕时间轴（`hh:mm:ss,mmm --> hh:mm:ss,mmm` 或 VTT 格式）→ 每条字幕转为 `[mm:ss.xx]文本`；多行字幕合并为一行；字幕间隔 ≥1 s 自动插入 `[间奏]`；末尾补 `[间奏 1]`。
- 文件选择：PC「读取 LRC」与安卓「载入 LRC」均接受 `.lrc` / `.srt` / `.vtt` / `.txt`；PC 命令行/拖入的文件名匹配同步加入 `srt|vtt`。
- 载入提示区分「已读取字幕（n 行 · SRT/VTT 已转为带时间歌词）」与原 LRC 提示。

## 验证

- 引擎转换（源码 + 最终 `app.asar` 内 `engine.js`）对同一 SRT 样本输出一致：

```
[00:03.50]第一行歌词
[00:08.00]第二行歌词 换行的第二段
[00:12.00][间奏]
[00:20.00]第三行歌词
[00:24.50][间奏 1]
```

- VTT 样本同样通过。
- 桌面 asar：`engine.js` / `app.js` / `legacy-ui.js` / `index.html` 均含本次改动。
- 安卓 APK：web 资源已更新（`index-Dsg1qVmV.js` 含 `.srt,.vtt`），原生库 8 项齐全，`versionCode=8` / `versionName=1.3.4`。
- 便携版启动 + 导出冒烟通过（`tools/portable-smoke.mjs`）。

## 产物

| 产物 | 字节数 | SHA256 |
|---|---:|---|
| `JIZURA-Setup-1.3.4.exe` | 353,147,171 | `363757616A72A72EC7DD4F014081369824614B3FF831E98054886FFC9CF0BB09` |
| `JIZURA-portable-1.3.4.exe` | 352,994,024 | `09BF04AB75C4CEFC5B69A7F17A724E9BA0BE8E79AE8F1A806D443942B67E71EC` |
| `JIZURA-android-1.3.4.apk` | 254,573,510 | `444465B034433BBB28BE411C0FB87B15CDE07EE9CB93B09DA6072EF647D40A1E` |

## 未执行

- PC GUI 手动点按「读取 LRC」选 SRT：未执行（转换逻辑已在 asar 内实测）。
- 安卓真机载入 SRT：未执行（无 ADB 设备）。
- 安装包未代码签名，SmartScreen 会提示。
