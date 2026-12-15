import React from "react";
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { IntroScene } from "./scenes/IntroScene";
import {
  COLORS,
  FONT_MONO,
  FONT_UI,
  REPO_URL,
  SCENE_DURATIONS,
  TOTAL_DURATION,
} from "./theme";

export interface EnditorPromoProps {
  enableBgm?: boolean;
}

interface ShotHeaderProps {
  badge: string;
  title: string;
  tag?: string;
  width: number;
  dark?: boolean;
  liveDot?: boolean;
}

const ShotHeader: React.FC<ShotHeaderProps> = ({
  badge,
  title,
  tag,
  width,
  dark = false,
  liveDot = false,
}) => {
  const frame = useCurrentFrame();
  const blink = Math.floor(frame / 22) % 2 === 0 ? 1 : 0.3;

  return (
    <div
      style={{
        width,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        marginBottom: 16,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span
          style={{
            padding: "4px 10px",
            backgroundColor: COLORS.signal,
            color: "#111111",
            fontFamily: FONT_MONO,
            fontWeight: 700,
            fontSize: 14,
            letterSpacing: "0.06em",
          }}
        >
          {badge}
        </span>
        <span
          style={{
            fontSize: 24,
            fontWeight: 700,
            color: dark ? COLORS.dark.text : COLORS.light.text,
            letterSpacing: "-0.01em",
          }}
        >
          {title}
        </span>
      </div>

      {tag && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontFamily: FONT_MONO,
            fontSize: 14,
            color: dark ? COLORS.dark.textMuted : COLORS.light.textSecondary,
            letterSpacing: "0.04em",
          }}
        >
          {liveDot && (
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                backgroundColor: "#EF4444",
                opacity: blink,
                display: "inline-block",
              }}
            />
          )}
          <span>{tag}</span>
        </div>
      )}
    </div>
  );
};

// Shot 1: Dark Theme — Markdown Live Preview, Fullwidth Code Guard & Dot-Matrix Weather
// Asset: real/dark-focus.png (2383 x 1508 -> 1422 x 900 uncropped)
const DarkFocusScene: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const total = SCENE_DURATIONS.darkFocus;

  const width = 1422;
  const height = 900;

  const enter = spring({ frame, fps, config: { damping: 20, stiffness: 120 } });
  const fadeIn = interpolate(frame, [0, 14], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = interpolate(frame, [total - 14, total], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Show full dark UI first (0..100), then smoothly glide toward code block & tasks (100..260)
  const zoomIn = interpolate(frame, [95, 245], [1, 1.24], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const gentleDrift = interpolate(frame, [245, total], [0, -0.04], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.quad),
  });
  const scale = zoomIn + gentleDrift;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.dark.canvas,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT_UI,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.028) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.028) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />
      <div
        style={{
          opacity: fadeIn * fadeOut,
          transform: `translateY(${interpolate(enter, [0, 1], [22, 0])}px)`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          zIndex: 1,
        }}
      >
        <ShotHeader
          badge="01 // DARK & WRITE"
          title="暗色写作 · 所见即所得 & 代码全角防错"
          tag="LIVE PREVIEW · FULLWIDTH GUARD · DOT WEATHER"
          width={width}
          dark
        />
        <div
          style={{
            width,
            height,
            overflow: "hidden",
            border: `1.5px solid ${COLORS.signal}`,
            boxShadow: "0 34px 96px rgba(0,0,0,0.8)",
            backgroundColor: COLORS.dark.window,
          }}
        >
          <Img
            src={staticFile("real/dark-focus.png")}
            style={{
              width: "100%",
              height: "100%",
              display: "block",
              transform: `scale(${scale})`,
              transformOrigin: "36% 74%",
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};

// Shot 2: Zero-Config YAML Validation
// Asset: real/yaml-validation.jpg (2000 x 1082 -> 1620 x 876 uncropped)
const YamlLintScene: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const total = SCENE_DURATIONS.yamlLint;

  const width = 1620;
  const height = Math.round((width * 1082) / 2000); // 876px

  const enter = spring({ frame, fps, config: { damping: 20, stiffness: 120 } });
  const fadeIn = interpolate(frame, [0, 14], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = interpolate(frame, [total - 14, total], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Hold full uncropped view (showing YAML x1 statusbar & cloud weather), then focus line 6 error
  const scale = interpolate(frame, [82, 225], [1, 1.28], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.light.canvas,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT_UI,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          opacity: fadeIn * fadeOut,
          transform: `translateY(${interpolate(enter, [0, 1], [22, 0])}px)`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          zIndex: 1,
        }}
      >
        <ShotHeader
          badge="02 // YAML LINT"
          title="零配置 YAML 实时校验 · 缩进报错即刻标红"
          tag="BUILT-IN JS-YAML · ZERO PLUGINS"
          width={width}
        />
        <div
          style={{
            width,
            height,
            overflow: "hidden",
            border: `1.5px solid ${COLORS.light.borderStrong}`,
            boxShadow: "0 28px 80px rgba(0,0,0,0.14)",
            backgroundColor: COLORS.light.window,
          }}
        >
          <Img
            src={staticFile("real/yaml-validation.jpg")}
            style={{
              width: "100%",
              height: "100%",
              display: "block",
              transform: `scale(${scale})`,
              transformOrigin: "14% 16%",
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};

// Shot 3: Real Screen Recording — Notes Reminder Trigger & Auto-Dismiss
// Asset: real/notification.mp4 (2384 x 1508 -> 1422 x 900 uncropped, 9.54s @ 30fps)
// startFrom={30} skips 0.50s idle lead-in -> 9.04s left >= 540f (9.0s)
const NotificationScene: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const total = SCENE_DURATIONS.notification;

  const width = 1422;
  const height = 900;

  const enter = spring({ frame, fps, config: { damping: 20, stiffness: 120 } });
  const fadeIn = interpolate(frame, [0, 14], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = interpolate(frame, [total - 16, total], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Choreographed camera synced to real screen recording:
  // 0..120f: full window — yellow REMIND 10:30 + bottom REMIND (1) trigger at ~90f
  // 120..185f: smooth push toward right NOTES // 3 panel so checkbox clicks are crystal clear
  // 185..465f: stay focused on Notes as user ticks remaining tasks
  // 465..515f: pull back smoothly to full window right as last task auto-dismisses & reveals README
  const pushIn = interpolate(frame, [120, 190], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const pullOut = interpolate(frame, [465, 515], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const zoomFactor = pushIn * (1 - pullOut);
  const scale = 1 + zoomFactor * 0.32;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.light.canvas,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT_UI,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          opacity: fadeIn * fadeOut,
          transform: `translateY(${interpolate(enter, [0, 1], [22, 0])}px)`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          zIndex: 1,
        }}
      >
        <ShotHeader
          badge="03 // NOTES & REMIND"
          title="连续流便签 · 提醒触发与勾完自动消除"
          tag="LIVE RECORDING"
          width={width}
          liveDot
        />
        <div
          style={{
            width,
            height,
            overflow: "hidden",
            border: `1.5px solid ${COLORS.light.borderStrong}`,
            boxShadow: "0 28px 80px rgba(0,0,0,0.14)",
            backgroundColor: COLORS.light.window,
          }}
        >
          <OffthreadVideo
            src={staticFile("real/notification.mp4")}
            startFrom={30}
            muted
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              display: "block",
              transform: `scale(${scale})`,
              transformOrigin: "96% 24%",
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};

// Outro Card (26.0s - 30.0s)
const OutroScene: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const total = SCENE_DURATIONS.outro;

  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 110 } });
  const fadeOut = interpolate(frame, [total - 24, total], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const pills = ["Tauri v2 · Rust", "单文件绿色便携", "NSIS 安装版", "MIT 开源"];

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.dark.canvas,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT_UI,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          opacity: enter * fadeOut,
          transform: `scale(${interpolate(enter, [0, 1], [0.95, 1])})`,
          zIndex: 1,
        }}
      >
        <div
          style={{
            width: 140,
            height: 4,
            backgroundColor: COLORS.signal,
            marginBottom: 28,
          }}
        />
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 88,
            fontWeight: 800,
            color: "#FFFFFF",
            letterSpacing: "0.08em",
          }}
        >
          <span style={{ color: COLORS.signal }}>▼//</span> ENDITOR
        </div>
        <div style={{ marginTop: 16, fontSize: 28, color: "#C8C8C2" }}>
          Windows 轻量极速文本与 Markdown 编辑器
        </div>
        <div style={{ display: "flex", gap: 16, marginTop: 34 }}>
          {pills.map((pill) => (
            <span
              key={pill}
              style={{
                padding: "8px 18px",
                border: "1px solid #333333",
                backgroundColor: "#141414",
                color: "#F2F2F0",
                fontFamily: FONT_MONO,
                fontSize: 16,
              }}
            >
              {pill}
            </span>
          ))}
        </div>
        <div
          style={{
            marginTop: 40,
            padding: "12px 28px",
            backgroundColor: COLORS.signal,
            color: "#111111",
            fontFamily: FONT_MONO,
            fontWeight: 800,
            fontSize: 24,
            letterSpacing: "0.03em",
          }}
        >
          {REPO_URL}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const EnditorPromo: React.FC<EnditorPromoProps> = ({ enableBgm = true }) => {
  const sIntro = 0;
  const sDark = sIntro + SCENE_DURATIONS.intro;
  const sYaml = sDark + SCENE_DURATIONS.darkFocus;
  const sNotif = sYaml + SCENE_DURATIONS.yamlLint;
  const sOutro = sNotif + SCENE_DURATIONS.notification;

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.dark.canvas }}>
      {enableBgm && (
        <Audio
          src={staticFile("bgm.mp3")}
          startFrom={15}
          volume={(f) =>
            interpolate(
              f,
              [0, 15, TOTAL_DURATION - 150, TOTAL_DURATION],
              [0, 0.85, 0.85, 0],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            )
          }
        />
      )}

      <Sequence from={sIntro} durationInFrames={SCENE_DURATIONS.intro}>
        <IntroScene />
      </Sequence>

      <Sequence from={sDark} durationInFrames={SCENE_DURATIONS.darkFocus}>
        <DarkFocusScene />
      </Sequence>

      <Sequence from={sYaml} durationInFrames={SCENE_DURATIONS.yamlLint}>
        <YamlLintScene />
      </Sequence>

      <Sequence from={sNotif} durationInFrames={SCENE_DURATIONS.notification}>
        <NotificationScene />
      </Sequence>

      <Sequence from={sOutro} durationInFrames={SCENE_DURATIONS.outro}>
        <OutroScene />
      </Sequence>
    </AbsoluteFill>
  );
};
