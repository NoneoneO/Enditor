export const VIDEO_FPS = 60;
export const VIDEO_WIDTH = 1920;
export const VIDEO_HEIGHT = 1080;

// 120 BPM aligned timeline (1 beat = 0.5s = 30f, 1 bar = 2.0s = 120f)
export const SCENE_DURATIONS = {
  intro: 360, // 0.0s - 6.0s  (2s title + 4s app-overview.png)
  darkFocus: 360, // 6.0s - 12.0s (dark-focus.png)
  yamlLint: 300, // 12.0s - 17.0s (yaml-validation.jpg)
  notification: 540, // 17.0s - 26.0s (notification.mp4 live capture)
  outro: 240, // 26.0s - 30.0s (industrial end card)
} as const;

export const TOTAL_DURATION =
  SCENE_DURATIONS.intro +
  SCENE_DURATIONS.darkFocus +
  SCENE_DURATIONS.yamlLint +
  SCENE_DURATIONS.notification +
  SCENE_DURATIONS.outro; // 1800 frames = 30.0s

export const REPO_URL = "github.com/NoneoneO/Enditor";

export const FONT_UI =
  '"Microsoft YaHei UI", "PingFang SC", "Segoe UI", system-ui, -apple-system, sans-serif';
export const FONT_MONO =
  '"JetBrains Mono", "Cascadia Mono", "Consolas", "Courier New", monospace';

export const COLORS = {
  signal: "#FFE600",
  signalDeep: "#B59B00",
  light: {
    canvas: "#F2F2F0",
    window: "#FFFFFF",
    border: "#D8D8D4",
    borderStrong: "#141414",
    text: "#141414",
    textSecondary: "#5A5A56",
    textMuted: "#8C8C86",
  },
  dark: {
    canvas: "#080808",
    window: "#121212",
    border: "#2B2B2B",
    borderStrong: "#FFE600",
    text: "#F2F2F0",
    textSecondary: "#A8A8A2",
    textMuted: "#6B6B66",
  },
} as const;
