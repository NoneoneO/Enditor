import React from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { COLORS, FONT_MONO, FONT_UI, SCENE_DURATIONS } from "../theme";

// Exact aspect ratio of real/app-overview.png (2383 x 1508)
const FRAME_HEIGHT = 900;
const FRAME_WIDTH = Math.round((FRAME_HEIGHT * 2383) / 1508); // 1422px

export const IntroScene: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const total = SCENE_DURATIONS.intro;

  // Phase 1 (0..120): Industrial kinetic title
  const scanWidth = interpolate(frame, [0, 30], [0, 620], {
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const titleText = "▼// ENDITOR";
  const typedChars = Math.floor(
    interpolate(frame, [10, 44], [0, titleText.length], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    })
  );
  const subOpacity = interpolate(frame, [44, 64], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const subY = interpolate(frame, [44, 64], [14, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const heroFadeOut = interpolate(frame, [100, 118], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Phase 2 (116..360): Real app-overview.png full uncropped showcase
  const revealSpring = spring({
    frame: Math.max(0, frame - 116),
    fps,
    config: { damping: 20, stiffness: 120 },
  });
  const overviewOpacity = interpolate(frame, [114, 134], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const exitFade = interpolate(frame, [total - 14, total], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const cardY = interpolate(revealSpring, [0, 1], [24, 0]);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#0C0C0C",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT_UI,
        overflow: "hidden",
      }}
    >
      {/* Subtle industrial grid */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.032) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.032) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      {/* Phase 1: Kinetic Title */}
      {frame < 124 && (
        <div
          style={{
            position: "absolute",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            opacity: heroFadeOut,
          }}
        >
          <div
            style={{
              width: scanWidth,
              height: 4,
              backgroundColor: COLORS.signal,
              marginBottom: 28,
            }}
          />
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 96,
              fontWeight: 800,
              color: "#FFFFFF",
              letterSpacing: "0.08em",
              display: "flex",
              alignItems: "center",
            }}
          >
            <span>{titleText.slice(0, typedChars)}</span>
            <span
              style={{
                display: "inline-block",
                width: 14,
                height: 78,
                backgroundColor: COLORS.signal,
                marginLeft: 10,
                opacity: Math.floor(frame / 12) % 2 === 0 ? 1 : 0,
              }}
            />
          </div>
          <div
            style={{
              marginTop: 22,
              fontSize: 30,
              color: "#C8C8C2",
              letterSpacing: "0.04em",
              opacity: subOpacity,
              transform: `translateY(${subY}px)`,
            }}
          >
            Windows 轻量极速文本与 Markdown 编辑器
          </div>
          <div
            style={{
              marginTop: 26,
              display: "flex",
              gap: 14,
              opacity: subOpacity,
              transform: `translateY(${subY}px)`,
            }}
          >
            {["Tauri v2 · Rust", "CodeMirror 6", "工业极简"].map((tag) => (
              <span
                key={tag}
                style={{
                  padding: "6px 14px",
                  border: "1px solid #303030",
                  backgroundColor: "#151515",
                  color: COLORS.signal,
                  fontFamily: FONT_MONO,
                  fontSize: 15,
                }}
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Phase 2: Full Interface Overview */}
      {frame >= 112 && (
        <div
          style={{
            opacity: overviewOpacity * exitFade,
            transform: `translateY(${cardY}px)`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            zIndex: 1,
          }}
        >
          <div
            style={{
              width: FRAME_WIDTH,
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
                00 // OVERVIEW
              </span>
              <span style={{ fontSize: 24, fontWeight: 700, color: "#F2F2F0" }}>
                轻量三栏工作区
              </span>
            </div>
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 14,
                color: "#8C8C86",
                letterSpacing: "0.04em",
              }}
            >
              EXPLORER · MARKDOWN LIVE PREVIEW · NOTES
            </span>
          </div>

          <div
            style={{
              width: FRAME_WIDTH,
              height: FRAME_HEIGHT,
              border: `1.5px solid ${COLORS.signal}`,
              boxShadow: "0 36px 100px rgba(0,0,0,0.78)",
              overflow: "hidden",
              backgroundColor: "#FFFFFF",
            }}
          >
            <Img
              src={staticFile("real/app-overview.png")}
              style={{ width: "100%", height: "100%", display: "block" }}
            />
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
};
