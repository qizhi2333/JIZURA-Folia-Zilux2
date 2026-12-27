# JIZURA × Folia 双端移植版 · v2.0.0

在原有 JIZURA 双端封装基础上，Folia 模式整体换成 **原版 Folia 0.7.23 构建产物**（15 个内建模式：动画 / 背景 / 运镜全部来自原版），PC 与手机端预览同一套引擎。

## 直接使用

**Windows 安装版**

```
dist\JIZURA-Setup-2.0.0.exe
```

**安卓版**

```
mobile\android\app\build\outputs\apk\debug\app-debug.apk
```

首次启动若提示未知发布者，选「仍要运行」/「仍要安装」。

## 怎么用 Folia

1. 打开软件 → 右侧「风格」页
2. 顶部「动画引擎」切到 **Folia 动画**
3. 选模式 / 调色板 / 参数
4. 点 **✦ Folia 随机**（顶栏或面板内）一键随机整套外观
5. 想回到原生动画：切回「原生动画」，原有设置完整保留

**原生随机按钮不会碰 Folia**，两套随机完全隔离。

## 想混搭？

在「手法」页手动选择带 `Folia` 字样的项，就能把 Folia 的布局 / 装饰 / 入场 / 退场
单独用到原生动画的某个镜头上。

## 15 个内建模式（原版）

商籁 · 拼贴 · 绘光 · 花火 · 时计 · 镜台 · 云阶 · 心象 · 群唱 · 环誓 · 浮名 · 莫奈 · 经典 · 静帧 · 倾斜

旧版的 5 个自研模式名自动映射到最接近的内建模式：巨幕→商籁、跳一跳→倾斜、立体掉落→经典、黑胶→莫奈、年轮→时计。

原版可调项（歌词动画不透明度 / 字号 / 静态模式 / 日间亮色；底部字幕开关与透明度 / 缩放 / 光晕 / 未唱模糊；和声字幕；背景类型 common / latent / monet / nomand / sora 及各自的参数）在 Folia 页的「原版 Folia 设置」里，PC 与手机端同名字段、同默认值。

导出（MP4 / PNG）仍走 JIZURA 自己的 core 引擎渲染；原版 Folia 只负责预览画面。

## 许可

JIZURA 原项目 MIT（作者 hakoniwa）：<https://github.com/852wa/JIZURA>

Folia 原项目 AGPL-3.0（作者 chthollyphile）：<https://github.com/chthollyphile/folia-major>

v2.0.0 起 Folia 模式**直接内嵌原版 Folia 0.7.23 的构建产物**（`core/folia-orig/`，15 个内建模式的动画 / 背景 / 渲染），
按原项目许可证使用；**感谢 Folia 作者与所有贡献者**。
JIZURA 原项目与 Folia 原项目均为独立开源项目，本仓库只是移植整合，请前往原项目点星支持。

## 开发文档

见 [`docs/FOLIA.md`](docs/FOLIA.md)。
