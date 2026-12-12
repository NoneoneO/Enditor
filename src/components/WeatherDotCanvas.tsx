import { useEffect, useRef, useState } from "react";
import type { WeatherBgMode } from "@/types";

type ActiveWeatherKind = "sunny" | "cloudy" | "rain" | "snow";

interface WeatherDotCanvasProps {
  mode: WeatherBgMode;
  city: string;
  theme: "light" | "dark";
  paused?: boolean;
  onResolvedWeather?: (info: { kind: ActiveWeatherKind; tempC?: number; cityLabel?: string }) => void;
}

const CACHE_KEY = "enditor_weather_cache_v1";
const CACHE_TTL_MS = 30 * 60 * 1000;

function mapWmoCodeToKind(code: number): ActiveWeatherKind {
  if (code === 0 || code === 1) return "sunny";
  if (code === 2 || code === 3 || code === 45 || code === 48) return "cloudy";
  if (
    (code >= 71 && code <= 77) ||
    code === 85 ||
    code === 86
  ) {
    return "snow";
  }
  if (
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    code >= 95
  ) {
    return "rain";
  }
  return "cloudy";
}

async function fetchAutoWeather(
  city: string
): Promise<{ kind: ActiveWeatherKind; tempC?: number; cityLabel?: string } | null> {
  const normalizedCity = city.trim();
  try {
    const rawCache = localStorage.getItem(CACHE_KEY);
    if (rawCache) {
      const parsed = JSON.parse(rawCache) as {
        city: string;
        ts: number;
        kind: ActiveWeatherKind;
        tempC?: number;
        cityLabel?: string;
      };
      if (parsed.city === normalizedCity && Date.now() - parsed.ts < CACHE_TTL_MS) {
        return { kind: parsed.kind, tempC: parsed.tempC, cityLabel: parsed.cityLabel };
      }
    }
  } catch {
    // ignore cache errors
  }

  try {
    let lat = 39.9042;
    let lon = 116.4074;
    let cityLabel = normalizedCity || "本地";

    if (normalizedCity) {
      const geoRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
          normalizedCity
        )}&count=1&language=zh&format=json`
      );
      if (geoRes.ok) {
        const geo = (await geoRes.json()) as {
          results?: Array<{ latitude: number; longitude: number; name: string }>;
        };
        if (geo.results && geo.results.length > 0) {
          lat = geo.results[0].latitude;
          lon = geo.results[0].longitude;
          cityLabel = geo.results[0].name;
        }
      }
    } else {
      // Lightweight IP-based approximate coordinates (falls back gracefully if blocked/offline)
      const ipRes = await fetch("https://get.geojs.io/v1/ip/geo.json").catch(() => null);
      if (ipRes && ipRes.ok) {
        const ipData = (await ipRes.json()) as {
          latitude?: string;
          longitude?: string;
          city?: string;
        };
        const parsedLat = Number(ipData.latitude);
        const parsedLon = Number(ipData.longitude);
        if (!Number.isNaN(parsedLat) && !Number.isNaN(parsedLon)) {
          lat = parsedLat;
          lon = parsedLon;
          cityLabel = ipData.city || "本地";
        }
      }
    }

    const wRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`
    );
    if (!wRes.ok) return null;
    const wData = (await wRes.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const code = wData.current?.weather_code ?? 2;
    const tempC =
      typeof wData.current?.temperature_2m === "number"
        ? Math.round(wData.current.temperature_2m)
        : undefined;
    const kind = mapWmoCodeToKind(code);
    const result = { kind, tempC, cityLabel };

    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({ city: normalizedCity, ts: Date.now(), ...result })
      );
    } catch {
      // ignore
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * Whisper-quiet Nothing OS / Teenage Engineering style animated dot-matrix weather backdrop.
 * Throttled to ~14 FPS and auto-paused when hidden or disabled so CPU stays negligible.
 */
export function WeatherDotCanvas({
  mode,
  city,
  theme,
  paused = false,
  onResolvedWeather,
}: WeatherDotCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [autoKind, setAutoKind] = useState<ActiveWeatherKind>("cloudy");
  const onResolvedRef = useRef(onResolvedWeather);
  onResolvedRef.current = onResolvedWeather;

  useEffect(() => {
    if (mode !== "auto") return;
    let cancelled = false;
    void fetchAutoWeather(city).then((res) => {
      if (cancelled || !res) return;
      setAutoKind(res.kind);
      onResolvedRef.current?.(res);
    });
    const timer = window.setInterval(() => {
      void fetchAutoWeather(city).then((res) => {
        if (cancelled || !res) return;
        setAutoKind(res.kind);
        onResolvedRef.current?.(res);
      });
    }, CACHE_TTL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [mode, city]);

  const activeKind: ActiveWeatherKind | null =
    mode === "off" ? null : mode === "auto" ? autoKind : mode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeKind || paused) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    const GAP = 16;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(width / GAP) + 1;
      rows = Math.ceil(height / GAP) + 1;
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    // Deterministic pseudo-random helper for grid cells
    const hash2D = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
      return n - Math.floor(n);
    };

    const MINI_GLYPHS: Record<ActiveWeatherKind, string[]> = {
      sunny: ["00100", "01110", "11111", "01110", "00100"],
      cloudy: ["00000", "01100", "11110", "11111", "00000"],
      rain: ["01110", "11111", "00000", "10101", "01010"],
      snow: ["10101", "01110", "11011", "01110", "10101"],
    };

    const sampleField = (
      kind: ActiveWeatherKind,
      col: number,
      row: number,
      totalCols: number,
      totalRows: number,
      t: number
    ) => {
      const nx = totalCols > 1 ? col / (totalCols - 1) : 0;
      const ny = totalRows > 1 ? row / (totalRows - 1) : 0;

      if (kind === "sunny") {
        const dx = 1.08 - nx;
        const dy = ny + 0.08;
        const dist = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        const ray = 0.5 + 0.5 * Math.sin(angle * 7 - t * 0.55);
        const breath = 0.5 + 0.5 * Math.sin(dist * 7 - t * 0.9);
        const falloff = Math.max(0, 1 - dist * 0.85);
        const val = falloff * (0.38 + 0.36 * ray + 0.26 * breath);
        const warm = falloff > 0.35 && ray * 0.6 + breath * 0.4 > 0.58;
        return { v: val, warm };
      }

      if (kind === "cloudy") {
        const w1 = Math.sin(nx * 5.2 - t * 0.32 + Math.sin(ny * 3.1) * 0.9);
        const w2 = Math.cos(nx * 2.9 - t * 0.18 + ny * 4.4);
        const raw = (w1 * 0.55 + w2 * 0.45 + 1) * 0.5;
        const band = Math.pow(Math.max(0, raw - 0.18) / 0.82, 1.5);
        return { v: band, warm: false };
      }

      if (kind === "rain") {
        const slant = 0.28;
        const colKey = Math.floor(col + row * slant);
        const seed = hash2D(colKey, 13.7);
        const speed = 4.2 + seed * 3.8;
        const period = 10 + Math.floor(seed * 9);
        const phase = (((row - t * speed + seed * 37) % period) + period) % period;
        const trailLen = 4.2;
        if (phase < trailLen) {
          const head = 1 - phase / trailLen;
          return { v: 0.18 + head * 0.82, warm: false };
        }
        return { v: 0.05, warm: false };
      }

      const driftX = Math.sin(t * 0.65 + row * 0.35) * 0.6;
      const cellX = Math.round(col - driftX);
      const speed = 1.05 + hash2D(cellX, 7.1) * 0.8;
      const period = 11 + Math.floor(hash2D(cellX, 29.3) * 8);
      const offset = hash2D(cellX, 53.9) * period;
      const pos = (((row - t * speed + offset) % period) + period) % period;
      const distToFlake = Math.min(pos, period - pos);
      if (distToFlake < 0.72) {
        const twinkle = 0.65 + 0.35 * Math.sin(t * 2.4 + cellX * 1.7);
        return { v: (1 - distToFlake / 0.72) * twinkle, warm: false };
      }
      return { v: 0.04, warm: false };
    };

    let rafId = 0;
    let lastDraw = 0;
    const FRAME_MS = 72; // ~14 FPS

    const isDark = theme === "dark";
    const baseRgb = isDark ? "230, 234, 242" : "20, 22, 26";
    const warmRgb = isDark ? "255, 230, 0" : "212, 178, 0";
    const rainRgb = isDark ? "148, 178, 214" : "48, 76, 114";
    const mult = isDark ? 1.15 : 1.0;

    const draw = (now: number) => {
      rafId = window.requestAnimationFrame(draw);
      if (document.hidden || now - lastDraw < FRAME_MS) return;
      lastDraw = now;

      const t = now * 0.001;
      ctx.clearRect(0, 0, width, height);

      const halfW = width * 0.5;
      const halfH = height * 0.5;
      const startCol = Math.max(0, Math.floor(halfW / GAP));
      const endRow = Math.min(rows, Math.ceil(halfH / GAP) + 1);

      // Scheme D: top-right quarter only with smooth fade toward quarter boundary
      for (let r = 0; r < endRow; r++) {
        const y = r * GAP + 8;
        if (y > halfH) continue;
        const qy = 1 - y / Math.max(1, halfH);

        for (let c = startCol; c < cols; c++) {
          const x = c * GAP + 8;
          if (x < halfW) continue;
          const qx = (x - halfW) / Math.max(1, halfW);
          const edgeMask = Math.min(1, Math.pow(qx * qy, 0.55) * 1.15);
          if (edgeMask < 0.02) continue;

          const sample = sampleField(activeKind, c, r, cols, rows, t);
          const v = sample.v * edgeMask;

          const colorRgb = sample.warm
            ? warmRgb
            : activeKind === "rain" && sample.v > 0.25
              ? rainRgb
              : baseRgb;

          const alpha = Math.min(0.45, (0.016 + v * 0.088) * mult);
          const radius = 0.9 + v * 1.55;
          ctx.fillStyle = `rgba(${colorRgb}, ${alpha.toFixed(4)})`;
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Subtle 5x5 dot-matrix weather emblem in top-right corner
      const glyph = MINI_GLYPHS[activeKind];
      const gStep = 6;
      const startX = width - 18 - 5 * gStep;
      const startY = 16;
      const pulse = 0.78 + 0.22 * Math.sin(t * 1.6);
      const glyphRgb = activeKind === "sunny" ? warmRgb : baseRgb;
      const gAlpha = Math.min(0.5, 0.14 * mult * pulse);

      for (let gy = 0; gy < 5; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          const on = glyph[gy][gx] === "1";
          ctx.fillStyle = `rgba(${glyphRgb}, ${(on ? gAlpha : gAlpha * 0.18).toFixed(4)})`;
          ctx.beginPath();
          ctx.arc(startX + gx * gStep, startY + gy * gStep, on ? 1.7 : 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [activeKind, theme, paused]);

  if (!activeKind || paused) return null;
  return <canvas ref={canvasRef} className="weather-dot-canvas" aria-hidden="true" />;
}
