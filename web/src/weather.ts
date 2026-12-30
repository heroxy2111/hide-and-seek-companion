/** Wetterkarte aus den Rasterwerten, die auch die Wetterfragen beantworten. */
import { LOCALE, tx } from "./i18n";
import type { WeatherVar } from "./catalog";
import type { Box } from "./geo";
import { UNITS, weatherAt } from "./facts";
import type { Weather } from "./types";

export const WEATHER: Record<WeatherVar, { label: string; colours: string[] }> = {
  temp: { label: tx("Temperatur"), colours: ["#2c5aa0", "#6fa8d6", "#f3efc0", "#f0a04b", "#b3261e"] },
  wind: { label: "Wind", colours: ["#f1f6f4", "#a9d5cb", "#4f9fa0", "#2b5f86", "#33246b"] },
  rain: { label: tx("Regenrisiko"), colours: ["#f7f7ee", "#b9d6ea", "#5e9bd0", "#1f5fae", "#0a2a6b"] },
  hum: { label: tx("Feuchte"), colours: ["#f4ead2", "#cfe0c3", "#82bfae", "#3b8ea5", "#1c4e80"] },
  aqi: { label: tx("Luftqualität"), colours: ["#3f9f6b", "#a9cf6a", "#f2d54e", "#e88a3a", "#a5273a"] },
};
/** Kleinste Spanne, die über alle Farben gestreckt wird. Sonst sähen 0,2 °C Unterschied dramatisch aus. */
const SPAN: Record<WeatherVar, number> = { temp: 2, wind: 4, rain: 10, hum: 10, aqi: 10 };

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export interface Overlay { url: string; box: Box; low: string; high: string }

export function overlay(w: Weather, v: WeatherVar): Overlay | null {
  const values = w.vars[v];
  if (!values || values.some((x) => x === null)) return null;
  let low = Math.min(...values), high = Math.max(...values);
  if (high - low < SPAN[v]) { const mid = (low + high) / 2; low = mid - SPAN[v] / 2; high = mid + SPAN[v] / 2; if (low < 0 && v !== "temp") { high -= low; low = 0; } }
  const W = 160, H = 160, canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!;
  canvas.width = W; canvas.height = H;
  const image = ctx.createImageData(W, H), stops = WEATHER[v].colours.map(rgb), [x0, y0, x1, y1] = w.box;
  // Die Karte ist eine Mercatorkarte, die Zeilen des Bildes müssen es also auch sein.
  const merc = (lat: number) => Math.asinh(Math.tan((lat * Math.PI) / 180)), top = merc(y1), bottom = merc(y0);
  for (let y = 0; y < H; y++) {
    const lat = (Math.atan(Math.sinh(top + ((bottom - top) * (y + 0.5)) / H)) * 180) / Math.PI;
    for (let x = 0; x < W; x++) {
      const t = Math.min(0.9999, Math.max(0, (weatherAt({ box: w.box, n: w.n, at: 0, v: values }, [x0 + ((x1 - x0) * (x + 0.5)) / W, lat]) - low) / (high - low))) * (stops.length - 1);
      const [a, b] = [stops[Math.floor(t)], stops[Math.floor(t) + 1]], f = t % 1;
      for (let c = 0; c < 3; c++) image.data[(y * W + x) * 4 + c] = a[c] * (1 - f) + b[c] * f;
      image.data[(y * W + x) * 4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const text = (n: number) => `${n.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} ${UNITS[v]}`;
  return { url: canvas.toDataURL(), box: w.box, low: text(low), high: text(high) };
}
