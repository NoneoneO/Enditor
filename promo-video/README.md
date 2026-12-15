# Enditor Promo Video (Remotion)

独立于主工程的 Remotion 介绍视频工程，时长 30 秒，分辨率 1920 × 1080、60fps，自带 120 BPM 极简电子配乐。

## 快速开始

```powershell
cd promo-video
npm install
npm run dev           # 启动 Remotion Studio 实时预览
npm run build         # TypeScript 类型检查
npm run render        # 渲染成片到 out/enditor-promo.mp4
npm run render:preview
```

## 真实素材清单（`public/real/`）

| 文件 | 尺寸 / 时长 | 镜头内容 |
| --- | --- | --- |
| `app-overview.png` | 2383 × 1508 | 开场总览：浅色三栏主界面 |
| `dark-focus.png` | 2383 × 1508 | 暗色写作：`welcome.md` 所见即所得、代码块全角分号提示、点阵晴天 |
| `yaml-validation.jpg` | 2000 × 1082 | 零配置 YAML 实时校验：第 6 行标红 + 状态栏 `YAML ✕1` |
| `notification.mp4` | 2384 × 1508 / 9.54s | 实拍录屏：便签提醒触发 → 逐项勾选 → 全部完成后自动消除并顺延 |

## 配乐说明

- 当前成片默认启用 `public/bgm.mp3`（由 `scripts/generate-bgm.mjs` 按 120 BPM 合成的纯背景电子配乐，不含额外提醒音效）。
- 如需替换为自定义音乐或外部 AI 生成配乐，直接覆盖 `public/bgm.mp3` 后重新运行 `npm run render` 即可；如需静音渲染，可在 `src/Root.tsx` 将 `enableBgm` 改为 `false`。
