import { useEffect, useRef, useState } from "react";
import {
  BellRing,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Flame,
  Minus,
  Moon,
  Plus,
  Sun,
  Type,
  Wind,
} from "lucide-react";
import type { DotSkyWeatherKind, WeatherBgMode } from "@/types";
import {
  detectLspLanguage,
  getDiagnosticsCount,
  pathToFileUri,
  subscribeDiagnostics,
} from "@/editor/lspBridge";
import {
  getYamlErrorCount,
  isYamlFileName,
  subscribeYamlDiagnostics,
} from "@/editor/yamlLinter";
import { useNotesStore } from "@/stores/notesStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const ENCODINGS = ["UTF-8", "UTF-8-BOM", "GB18030", "GBK", "UTF-16LE"];
const DEFAULT_FONT_SIZE = 14;
const FONT_PRESETS: Array<{ label: string; value: string; hint: string }> = [
  { label: "默认", value: "ui", hint: "UI 字体" },
  {
    label: "微软雅黑",
    value: '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    hint: "无衬线",
  },
  {
    label: "思源 / 鸿蒙黑体",
    value: '"HarmonyOS Sans SC", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", sans-serif',
    hint: "无衬线",
  },
  {
    label: "宋体 / 衬线",
    value: '"Source Han Serif SC", "SimSun", Georgia, serif',
    hint: "衬线",
  },
  { label: "等宽代码体", value: "mono", hint: "等宽" },
];

const WEATHER_MODES: Array<{ value: WeatherBgMode; label: string }> = [
  { value: "auto", label: "自动" },
  { value: "clear", label: "晴朗" },
  { value: "partly", label: "多云" },
  { value: "cloud", label: "阴天" },
  { value: "drizzle", label: "小雨" },
  { value: "rain", label: "中雨" },
  { value: "storm", label: "雷暴" },
  { value: "snow", label: "下雪" },
  { value: "sleet", label: "雨夹雪" },
  { value: "mist", label: "大雾" },
  { value: "windy", label: "大风" },
  { value: "heat", label: "炎热" },
  { value: "off", label: "关闭" },
];

function normalizeWeatherMode(mode?: WeatherBgMode): WeatherBgMode {
  if (!mode) return "auto";
  if (mode === "sunny") return "clear";
  if (mode === "cloudy") return "partly";
  return mode;
}

interface StatusBarProps {
  isPortable: boolean;
  resolvedWeather?: { kind: DotSkyWeatherKind; tempC?: number; cityLabel?: string } | null;
}

export function StatusBar({ isPortable, resolvedWeather }: StatusBarProps) {
  const {
    tabs,
    activeTabId,
    cursorInfo,
    reopenActiveWithEncoding,
    convertActiveEncoding,
    setActiveLineEnding,
    toggleRightPanel,
  } = useWorkspaceStore();
  const { settings, toggleTheme, updateSettings } = useSettingsStore();
  const { notes } = useNotesStore();

  const footerRef = useRef<HTMLElement | null>(null);
  const [encodingMenuOpen, setEncodingMenuOpen] = useState(false);
  const [fontMenuOpen, setFontMenuOpen] = useState(false);
  const [weatherMenuOpen, setWeatherMenuOpen] = useState(false);
  const [customFontInput, setCustomFontInput] = useState("");
  const [cityInput, setCityInput] = useState(settings.weatherCity || "");
  const [, setTick] = useState(0);

  useEffect(() => {
    setCityInput(settings.weatherCity || "");
  }, [settings.weatherCity]);

  useEffect(() => {
    if (!encodingMenuOpen && !fontMenuOpen && !weatherMenuOpen) return;
    const closeAll = () => {
      setEncodingMenuOpen(false);
      setFontMenuOpen(false);
      setWeatherMenuOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (footerRef.current && !footerRef.current.contains(e.target as Node)) {
        closeAll();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("blur", closeAll);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("blur", closeAll);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [encodingMenuOpen, fontMenuOpen, weatherMenuOpen]);

  const normalizedMode = normalizeWeatherMode(settings.weatherBgMode);
  const effectiveWeather =
    normalizedMode === "off"
      ? "off"
      : normalizedMode === "auto"
        ? resolvedWeather?.kind || "partly"
        : normalizedMode;

  const weatherLabel =
    normalizedMode === "off"
      ? "背景关"
      : normalizedMode === "auto" && resolvedWeather?.tempC !== undefined
        ? `${WEATHER_MODES.find((m) => m.value === effectiveWeather)?.label ?? "多云"} ${resolvedWeather.tempC}°`
        : WEATHER_MODES.find((m) => m.value === effectiveWeather)?.label ?? "天气";

  const zoomPercent = Math.round((settings.fontSize / DEFAULT_FONT_SIZE) * 100);
  const currentFontLabel =
    FONT_PRESETS.find((p) => p.value === (settings.fontFamily || "ui"))?.label ||
    settings.fontFamily.replace(/["']/g, "").split(",")[0] ||
    "默认";

  const adjustFontSize = (delta: number) => {
    const next = Math.max(10, Math.min(32, settings.fontSize + delta));
    if (next !== settings.fontSize) {
      void updateSettings({ fontSize: next });
    }
  };

  useEffect(() => {
    const unsubLsp = subscribeDiagnostics(() => setTick((t) => t + 1));
    const unsubYaml = subscribeYamlDiagnostics(() => setTick((t) => t + 1));
    return () => {
      unsubLsp();
      unsubYaml();
    };
  }, []);

  const active = tabs.find((t) => t.id === activeTabId);
  const isYaml = Boolean(active && !active.isLargeFile && isYamlFileName(active.filePath || active.title));
  const yamlErrors = isYaml && active ? getYamlErrorCount(active.filePath || active.id) : 0;
  const lspLang = active?.filePath ? detectLspLanguage(active.filePath) : null;
  const diag =
    lspLang && active?.filePath
      ? getDiagnosticsCount(pathToFileUri(active.filePath))
      : { errors: 0, warnings: 0 };

  const triggeredCount = notes.filter((n) => n.remindStatus === "triggered").length;

  return (
    <footer ref={footerRef} className="statusbar" style={{ position: "relative" }}>
      <div className="status-group">
        {isPortable && <span>PORTABLE</span>}
        {isYaml && (
          <span>
            YAML {yamlErrors > 0 ? `✕${yamlErrors}` : "OK"}
          </span>
        )}
        {lspLang && (
          <span>
            LSP:{lspLang.toUpperCase()} {diag.errors > 0 ? `✕${diag.errors}` : "OK"}
            {diag.warnings > 0 ? ` ▲${diag.warnings}` : ""}
          </span>
        )}
        {active?.isLargeFile && <span>LARGE FILE MODE</span>}
      </div>

      <div className="status-group">
        {triggeredCount > 0 && (
          <span
            className="status-item status-signal"
            onClick={toggleRightPanel}
            title="有到期的便签提醒"
          >
            <BellRing size={11} />
            REMIND ({triggeredCount})
          </span>
        )}

        <span>
          Ln {cursorInfo.line}, Col {cursorInfo.col} ({cursorInfo.chars} chars)
        </span>

        {active && active.kind !== "diff" && (
          <>
            <span
              className="status-item"
              onClick={() =>
                setActiveLineEnding(active.lineEnding === "CRLF" ? "LF" : "CRLF")
              }
              title="点击切换换行符"
            >
              {active.lineEnding}
            </span>

            <span
              className="status-item"
              onClick={() => {
                setFontMenuOpen(false);
                setWeatherMenuOpen(false);
                setEncodingMenuOpen((v) => !v);
              }}
              title="切换或重新读取编码"
            >
              {active.encoding}
            </span>
          </>
        )}

        <span
          className="status-item"
          onClick={() => {
            setEncodingMenuOpen(false);
            setWeatherMenuOpen(false);
            setFontMenuOpen((v) => !v);
          }}
          title="修改正文字体"
        >
          <Type size={11} />
          <span>{currentFontLabel}</span>
        </span>

        <span className="status-zoom-group" title="缩放正文（也支持 Ctrl + 滚轮）">
          <button
            type="button"
            className="status-zoom-btn"
            onClick={() => adjustFontSize(-1)}
            title="缩小字体"
          >
            <Minus size={10} />
          </button>
          <button
            type="button"
            className="status-zoom-pct"
            onClick={() => void updateSettings({ fontSize: DEFAULT_FONT_SIZE })}
            title="点击重置为 100% (14px)"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className="status-zoom-btn"
            onClick={() => adjustFontSize(1)}
            title="放大字体"
          >
            <Plus size={10} />
          </button>
        </span>

        <span
          className="status-item"
          onClick={() => {
            setEncodingMenuOpen(false);
            setFontMenuOpen(false);
            setWeatherMenuOpen((v) => !v);
          }}
          title="动态点阵天气背景设置"
        >
          {effectiveWeather === "clear" ? (
            <Sun size={11} />
          ) : effectiveWeather === "drizzle" ? (
            <CloudDrizzle size={11} />
          ) : effectiveWeather === "rain" ? (
            <CloudRain size={11} />
          ) : effectiveWeather === "storm" ? (
            <CloudLightning size={11} />
          ) : effectiveWeather === "snow" || effectiveWeather === "sleet" ? (
            <CloudSnow size={11} />
          ) : effectiveWeather === "mist" ? (
            <CloudFog size={11} />
          ) : effectiveWeather === "windy" ? (
            <Wind size={11} />
          ) : effectiveWeather === "heat" ? (
            <Flame size={11} />
          ) : (
            <Cloud size={11} />
          )}
          <span>{weatherLabel}</span>
        </span>

        <span className="status-item" onClick={() => void toggleTheme()} title="切换亮/暗主题">
          {settings.theme === "light" ? <Moon size={12} /> : <Sun size={12} />}
        </span>
      </div>

      {weatherMenuOpen && (
        <div
          className="status-popover"
          style={{ right: 12, bottom: 26, width: 276 }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6 }}>
            ■ 点阵天气背景
            {normalizedMode === "auto" && resolvedWeather?.cityLabel
              ? ` (${resolvedWeather.cityLabel})`
              : ""}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4 }}>
            {WEATHER_MODES.map((m) => {
              const activeMode = normalizedMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  className={activeMode ? "solid-btn" : "ghost-btn"}
                  style={{ height: 24, fontSize: 11 }}
                  onClick={() => {
                    void updateSettings({ weatherBgMode: m.value });
                  }}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          {settings.weatherBgMode === "auto" && (
            <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
              <input
                className="status-popover-input"
                placeholder="城市名（留空自动定位）"
                value={cityInput}
                onChange={(e) => setCityInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    void updateSettings({ weatherCity: cityInput.trim() });
                    setWeatherMenuOpen(false);
                  }
                }}
              />
              <button
                className="ghost-btn"
                onClick={() => {
                  void updateSettings({ weatherCity: cityInput.trim() });
                  setWeatherMenuOpen(false);
                }}
              >
                确定
              </button>
            </div>
          )}
        </div>
      )}

      {fontMenuOpen && (
        <div
          className="status-popover"
          style={{ right: 44, bottom: 26, width: 260 }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6 }}>■ 正文字体设置</div>
          {FONT_PRESETS.map((preset) => {
            const selected = (settings.fontFamily || "ui") === preset.value;
            return (
              <div
                key={preset.value}
                className={`status-popover-row ${selected ? "is-selected" : ""}`}
                onClick={() => {
                  void updateSettings({ fontFamily: preset.value });
                  setFontMenuOpen(false);
                }}
              >
                <span>{preset.label}</span>
                <span style={{ opacity: 0.65, fontSize: 10 }}>{preset.hint}</span>
              </div>
            );
          })}
          <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
            <input
              className="status-popover-input"
              placeholder="输入本机字体名，如 霞鹜文楷"
              value={customFontInput}
              onChange={(e) => setCustomFontInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && customFontInput.trim()) {
                  void updateSettings({ fontFamily: `"${customFontInput.trim()}", var(--font-ui)` });
                  setCustomFontInput("");
                  setFontMenuOpen(false);
                }
              }}
            />
            <button
              className="ghost-btn"
              onClick={() => {
                if (!customFontInput.trim()) return;
                void updateSettings({ fontFamily: `"${customFontInput.trim()}", var(--font-ui)` });
                setCustomFontInput("");
                setFontMenuOpen(false);
              }}
            >
              应用
            </button>
          </div>
        </div>
      )}

      {encodingMenuOpen && active && (
        <div
          style={{
            position: "absolute",
            right: 12,
            bottom: 26,
            width: 240,
            background: "var(--bg-editor)",
            border: "1px solid var(--border-strong)",
            padding: 8,
            zIndex: 900,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6 }}>
            ■ 编码控制 ({active.encoding})
          </div>
          {ENCODINGS.map((enc) => (
            <div
              key={enc}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "4px 0",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <span>{enc}</span>
              <span style={{ display: "flex", gap: 4 }}>
                {active.filePath && (
                  <button
                    className="ghost-btn"
                    onClick={() => {
                      void reopenActiveWithEncoding(enc);
                      setEncodingMenuOpen(false);
                    }}
                  >
                    重开
                  </button>
                )}
                <button
                  className="ghost-btn"
                  onClick={() => {
                    convertActiveEncoding(enc);
                    setEncodingMenuOpen(false);
                  }}
                >
                  转码
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </footer>
  );
}
