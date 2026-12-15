import { useEffect, useRef, useState } from "react";
import type { DotSkyWeatherKind, WeatherBgMode } from "@/types";

type WeatherLayer =
  | "off"
  | "sun"
  | "heat"
  | "snow"
  | "rain"
  | "bolt"
  | "cloud"
  | "cloudDark"
  | "fog"
  | "wind";

interface WeatherCloud {
  x: number;
  y: number;
  size: number;
  dark?: boolean;
}

interface WeatherSky {
  clouds?: WeatherCloud[];
  overcast?: boolean;
  rain?: number;
  snow?: number;
  thunder?: boolean;
  mist?: number;
  wind?: number;
  windFrom?: 1 | -1;
  heat?: number;
}

interface WeatherDotCanvasProps {
  mode: WeatherBgMode;
  city: string;
  theme: "light" | "dark";
  paused?: boolean;
  onResolvedWeather?: (info: {
    kind: DotSkyWeatherKind;
    tempC?: number;
    cityLabel?: string;
  }) => void;
}

const CACHE_KEY = "enditor_weather_cache_v2";
const CACHE_TTL_MS = 30 * 60 * 1000;

// DotSky dot-matrix dimensions: 8px pitch, 6px square dot, 1px offset, 3 FPS
const PITCH = 8;
const DOT = 6;
const OFFSET = (PITCH - DOT) / 2;
const COLS = 40;
const ROWS = 24;
const FRAME_MS = 333; // 3 FPS

const WEATHER_SKIES: Record<DotSkyWeatherKind, WeatherSky> = {
  clear: {},
  partly: {
    clouds: [
      { x: 0.2, y: 0.34, size: 3 },
      { x: 0.62, y: 0.56, size: 5 },
    ],
  },
  cloud: {
    overcast: true,
    clouds: [
      { x: 0.12, y: 0.26, size: 4 },
      { x: 0.48, y: 0.46, size: 5, dark: true },
      { x: 0.82, y: 0.24, size: 4 },
      { x: 0.66, y: 0.7, size: 3 },
    ],
  },
  drizzle: {
    overcast: true,
    rain: 0.3,
    clouds: [
      { x: 0.3, y: 0.22, size: 5 },
      { x: 0.75, y: 0.3, size: 4 },
    ],
  },
  rain: {
    overcast: true,
    rain: 0.6,
    clouds: [
      { x: 0.24, y: 0.22, size: 5, dark: true },
      { x: 0.7, y: 0.3, size: 5, dark: true },
    ],
  },
  storm: {
    overcast: true,
    rain: 1,
    thunder: true,
    wind: 0.5,
    clouds: [
      { x: 0.14, y: 0.2, size: 6, dark: true },
      { x: 0.52, y: 0.26, size: 6, dark: true },
      { x: 0.9, y: 0.18, size: 5, dark: true },
    ],
  },
  snow: {
    overcast: true,
    snow: 0.8,
    clouds: [
      { x: 0.25, y: 0.18, size: 5 },
      { x: 0.74, y: 0.24, size: 4 },
    ],
  },
  sleet: {
    overcast: true,
    snow: 0.4,
    rain: 0.4,
    clouds: [
      { x: 0.26, y: 0.2, size: 5, dark: true },
      { x: 0.72, y: 0.26, size: 4 },
    ],
  },
  mist: { mist: 0.8 },
  windy: { wind: 0.9, clouds: [{ x: 0.42, y: 0.3, size: 3 }] },
  heat: { heat: 1 },
};

const LAYERS: WeatherLayer[] = [
  "off",
  "sun",
  "heat",
  "snow",
  "rain",
  "bolt",
  "cloud",
  "cloudDark",
  "fog",
  "wind",
];

const wrap = (v: number, n: number) => ((v % n) + n) % n;
const clamp = (v: number | undefined) => Math.min(1, Math.max(0, v ?? 0));

function buildDotSkyPaths(kind: DotSkyWeatherKind, tick: number): Record<WeatherLayer, string> {
  const sky = WEATHER_SKIES[kind];
  const grid = new Map<string, WeatherLayer>();
  const hz = ROWS;
  const big = COLS > 30;

  const put = (x: number, y: number, layer: WeatherLayer) => {
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (rx < 0 || ry < 0 || rx >= COLS || ry >= hz) return;
    grid.set(`${rx},${ry}`, layer);
  };

  const rain = clamp(sky.rain);
  const snow = clamp(sky.snow);
  const mist = clamp(sky.mist);
  const wind = clamp(sky.wind);
  const heat = clamp(sky.heat);
  const dir = sky.windFrom ?? 1;
  const covered = Boolean(sky.overcast);

  // Compact static 5x5 sun in top-right corner when not overcast (no rays, no animation)
  if (!covered) {
    const sx = COLS - 8;
    const sy = 6;
    const r = 2.1;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        if (dx * dx + dy * dy <= r * r + 0.2) {
          put(sx + dx, sy + dy, "sun");
        }
      }
    }
  }

  if (heat > 0) {
    for (let x = 1; x < COLS; x += Math.max(2, Math.round(6 - heat * 2))) {
      for (let y = hz - Math.round(3 + heat * 4); y < hz; y++) {
        if (wrap(y + tick, 3) === 0) put(x + wrap(y + tick, 2), y, "heat");
      }
    }
  }

  if (snow > 0) {
    const flakes = Math.round(snow * (big ? 38 : 15));
    for (let f = 0; f < flakes; f++) {
      const sway =
        Math.round(Math.sin(tick / 3 + f)) +
        dir * Math.round((wind * 3 * Math.floor(tick / 2)) / 2);
      put(wrap(f * 13 + sway, COLS), wrap(f * 7 + Math.floor(tick / 2), hz), "snow");
    }
  }

  const drift = dir * tick * (0.25 + wind * 0.7);
  const clouds = (sky.clouds ?? []).map((c) => {
    const w = Math.max(2, Math.round(c.size * (0.55 + (0.45 * COLS) / 46)));
    const cx = wrap(Math.round(c.x * COLS + drift), COLS + 2 * w + 4) - w - 2;
    return {
      cx,
      cy: Math.round(c.y * hz),
      w,
      layer: (c.dark ? "cloudDark" : "cloud") as WeatherLayer,
    };
  });

  if (rain > 0) {
    const step = rain > 0.7 ? 1 : 2;
    const fast = rain > 0.7 ? 2 : 1;
    const gap = rain < 0.4 ? 6 : 4;
    const slant = rain > 0.7 || wind > 0.4;
    for (const { cx, cy, w } of clouds) {
      for (let x = cx - w + 1; x <= cx + w - 1; x++) {
        if (wrap(x, step) !== 0) continue;
        for (let y = cy + 2; y < hz; y++) {
          if (wrap(y - tick * fast + x * 3, gap) === 0) {
            put(x - (slant ? dir * wrap(y, 2) : 0), y, "rain");
          }
        }
      }
    }
  }

  if (sky.thunder && clouds.length && wrap(tick, 18) < 3 && wrap(tick, 18) !== 1) {
    const c0 = clouds[1] ?? clouds[0];
    let lx = c0.cx;
    for (let y = c0.cy + 2, step = 0; y < hz; y++, step++) {
      lx += wrap(step, 6) < 3 ? -1 : 1;
      put(lx, y, "bolt");
      put(lx + 1, y, "bolt");
    }
  }

  for (const { cx, cy, w, layer } of clouds) {
    for (let x = cx - w + 1; x <= cx + w - 1; x++) put(x, cy + 1, layer);
    for (let x = cx - w; x <= cx + w; x++) put(x, cy, layer);
    for (let x = cx - w + 1; x <= cx + w - 2; x++) put(x, cy - 1, layer);
    for (let x = cx - 1; x <= cx + 2; x++) put(x, cy - 2, layer);
    put(cx - w + 2, cy - 2, layer);
    put(cx - w + 3, cy - 2, layer);
    put(cx, cy - 3, layer);
    put(cx + 1, cy - 3, layer);
  }

  if (mist > 0) {
    const bands = [2, 5, 8, 11].slice(0, Math.max(1, Math.round(mist * 4)));
    bands.forEach((d, i) => {
      const way = i % 2 ? -1 : 1;
      for (let x = 0; x < COLS; x++) {
        if (wrap(x + way * Math.floor(tick / 2) + i * 3, 9) < 5) {
          put(x, hz - d, "fog");
        }
      }
    });
  }

  if (wind > 0.3) {
    const gusts = Math.round(wind * (big ? 8 : 4));
    for (let g = 0; g < gusts; g++) {
      const wy = 2 + wrap(g * 5, hz - 4);
      const len = 3 + (g % 3);
      const wx =
        dir > 0
          ? wrap(g * 17 + tick * 2, COLS + 8) - 4
          : COLS - (wrap(g * 17 + tick * 2, COLS + 8) - 4) - len;
      for (let k = 0; k < len; k++) put(wx + k, wy, "wind");
      put(dir > 0 ? wx + len : wx - 1, wy - 1, "wind");
    }
  }

  const out = Object.fromEntries(LAYERS.map((l) => [l, ""])) as Record<WeatherLayer, string>;
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const layer = grid.get(`${x},${y}`) ?? "off";
      out[layer] += `M${x * PITCH + OFFSET} ${y * PITCH + OFFSET}h${DOT}v${DOT}h-${DOT}Z`;
    }
  }
  return out;
}

function mapWmoCodeToKind(code: number, tempC?: number, windKmh?: number): DotSkyWeatherKind {
  if (code >= 95) return "storm";
  if (code === 66 || code === 67 || code === 77) return "sleet";
  if ((code >= 71 && code <= 75) || code === 85 || code === 86) return "snow";
  if ((code >= 61 && code <= 65) || (code >= 80 && code <= 82)) return "rain";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code === 45 || code === 48) return "mist";
  if (code === 3) return "cloud";
  if (code === 1 || code === 2) return "partly";
  if (typeof tempC === "number" && tempC >= 35) return "heat";
  if (typeof windKmh === "number" && windKmh >= 35) return "windy";
  return "clear";
}

function normalizeActiveKind(mode: WeatherBgMode, autoKind: DotSkyWeatherKind): DotSkyWeatherKind | null {
  if (mode === "off") return null;
  if (mode === "auto") return autoKind;
  if (mode === "sunny") return "clear";
  if (mode === "cloudy") return "partly";
  return mode;
}

async function fetchAutoWeather(
  city: string
): Promise<{ kind: DotSkyWeatherKind; tempC?: number; cityLabel?: string } | null> {
  const normalizedCity = city.trim();
  try {
    const rawCache = localStorage.getItem(CACHE_KEY);
    if (rawCache) {
      const parsed = JSON.parse(rawCache) as {
        city: string;
        ts: number;
        kind: DotSkyWeatherKind;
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
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,wind_speed_10m&timezone=auto`
    );
    if (!wRes.ok) return null;
    const wData = (await wRes.json()) as {
      current?: { temperature_2m?: number; weather_code?: number; wind_speed_10m?: number };
    };
    const code = wData.current?.weather_code ?? 2;
    const tempC =
      typeof wData.current?.temperature_2m === "number"
        ? Math.round(wData.current.temperature_2m)
        : undefined;
    const windKmh =
      typeof wData.current?.wind_speed_10m === "number"
        ? wData.current.wind_speed_10m
        : undefined;
    const kind = mapWmoCodeToKind(code, tempC, windKmh);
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
 * Full 11-mode DotSky dot-matrix weather backdrop:
 * 8px pitch / 6px crisp square dots, 3 FPS, 20% opacity, tinted palette,
 * dot-grid backdrop, 225deg soft edge feathering, and a static 5x5 sun with no rays/glow.
 */
export function WeatherDotCanvas({
  mode,
  city,
  theme,
  paused = false,
  onResolvedWeather,
}: WeatherDotCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [autoKind, setAutoKind] = useState<DotSkyWeatherKind>("partly");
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

  const activeKind = normalizeActiveKind(mode, autoKind);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !activeKind || paused) return;

    const pathMap = new Map<WeatherLayer, SVGPathElement>();
    for (const layer of LAYERS) {
      const el = svg.querySelector<SVGPathElement>(`path[data-layer="${layer}"]`);
      if (el) pathMap.set(layer, el);
    }

    let tick = 0;
    const paint = () => {
      const paths = buildDotSkyPaths(activeKind, tick);
      for (const [layer, el] of pathMap) {
        const d = paths[layer] || "";
        if (el.getAttribute("d") !== d) {
          if (d) el.setAttribute("d", d);
          else el.removeAttribute("d");
        }
      }
    };

    paint();
    // Clear sky is a static 5x5 sun with no rays or animation -> zero timer overhead
    if (activeKind === "clear") return;

    const timer = window.setInterval(() => {
      if (document.hidden) return;
      tick++;
      paint();
    }, FRAME_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [activeKind, theme, paused]);

  if (!activeKind || paused) return null;

  return (
    <div className="weather-dot-canvas" data-theme={theme} aria-hidden="true">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${COLS * PITCH} ${ROWS * PITCH}`}
        shapeRendering="crispEdges"
      >
        {LAYERS.map((layer) => (
          <path key={layer} data-layer={layer} className={`wx-l-${layer}`} />
        ))}
      </svg>
    </div>
  );
}
