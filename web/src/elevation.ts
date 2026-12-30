/** Höhen aus den freien Terrain-Kacheln auf AWS (Mapzen/Tilezen, Format Terrarium). */
import { tx } from "./i18n";
import type { Box, P } from "./geo";

export const TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const rad = Math.PI / 180, SIZE = 256;
const cache = new Map<string, Promise<Uint8ClampedArray>>();

function tile(z: number, x: number, y: number): Promise<Uint8ClampedArray> {
  const url = TILE_URL.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
  let hit = cache.get(url);
  if (!hit) {
    hit = (async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(tx("Höhendaten sind gerade nicht erreichbar."));
      const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const canvas = new OffscreenCanvas(SIZE, SIZE), ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, SIZE, SIZE).data;
    })();
    hit.catch(() => cache.delete(url));
    cache.set(url, hit);
  }
  return hit;
}

const px = ([lon, lat]: P, z: number): P => {
  const n = 2 ** z * SIZE;
  return [((lon + 180) / 360) * n, ((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2) * n];
};

/** Lädt alle Kacheln für einen Ausschnitt und liefert eine Funktion Punkt → Meter. */
export async function heights(box: Box, maxZoom = 12): Promise<(p: P) => number> {
  let z = maxZoom;
  const span = (zoom: number) => {
    const [x0, y0] = px([box[0], box[3]], zoom), [x1, y1] = px([box[2], box[1]], zoom);
    return [x0, y0, x1, y1].map((v) => Math.floor(v / SIZE));
  };
  while (z > 4) { const [a, b, c, d] = span(z); if ((c - a + 1) * (d - b + 1) <= 30) break; z--; }
  const [x0, y0, x1, y1] = span(z), tiles = new Map<string, Uint8ClampedArray>();
  const jobs: Promise<void>[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(tile(z, x, y).then((d) => void tiles.set(`${x},${y}`, d)));
  await Promise.all(jobs);
  const at = (x: number, y: number) => {
    const d = tiles.get(`${Math.min(x1, Math.max(x0, Math.floor(x / SIZE)))},${Math.min(y1, Math.max(y0, Math.floor(y / SIZE)))}`)!;
    const i = ((((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE)) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  };
  return (p) => {
    const [x, y] = px(p, z).map((v) => v - 0.5) as P, [ix, iy] = [Math.floor(x), Math.floor(y)], [fx, fy] = [x - ix, y - iy];
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
  };
}

/** Höhe an einem Punkt. Suchende und Versteck-Team nutzen dieselbe Zoomstufe und damit dieselben Werte. */
export async function heightAt(p: P): Promise<number> {
  const d = 1e-4;
  return (await heights([p[0] - d, p[1] - d, p[0] + d, p[1] + d]))(p);
}
