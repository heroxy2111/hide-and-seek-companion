/** Die Karte: Untergrund, Ebenen, Auswahl und Zeichnen. Kennt keine Spielregeln. */
import { LANG, tx } from "./i18n";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, FeatureCollection } from "geojson";
import { type Box, type Multi, type P, boxOf, geometry } from "./geo";
import { TILE_URL } from "./elevation";

maplibregl.setWorkerUrl(workerUrl);
const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const NAVY = "#202f40", INK = "#1b1d20", YELLOW = "#fbb936";
export const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
export const collection = (features: Feature[]): FeatureCollection => ({ type: "FeatureCollection", features });
export const area = (m: Multi, properties: Record<string, unknown> = {}): Feature => ({ type: "Feature", properties, geometry: geometry(m) as Feature["geometry"] });
/** Der gemeinsame Startpunkt, den der Raum festgelegt hat */
export const startMark = (s?: { n: string; lat: number; lon: number } | null) => (s ? point([s.lon, s.lat], { n: tx("Start: {0}", s.n) }) : EMPTY);
export const point = (p: P, properties: Record<string, unknown> = {}): Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: p } });
export const lines = (l: P[][], properties: Record<string, unknown> = {}): Feature => ({ type: "Feature", properties, geometry: { type: "MultiLineString", coordinates: l } });

/** Ruhiger Untergrund: Land hell, Wasser blau, keine Bahnlinien und Symbole, die mit den eigenen Ebenen verwechselt werden. */
function restyle(style: StyleSpecification): StyleSpecification {
  const hidden = /railway|shield|building|aeroway|airport|path|boundary_3/;
  const fills: Record<string, string> = { background: "#f5f4f4", park: "#eeeeed", water: "#82b0dc", landuse_residential: "#ecebea", landcover_wood: "#ebebea", road_area_pier: "#f5f4f4" };
  style.layers = style.layers.filter((l) => !hidden.test(l.id));
  for (const layer of style.layers) {
    const paint = (layer.paint ??= {}) as Record<string, unknown>;
    if (layer.type === "background") paint["background-color"] = fills.background;
    if (layer.type === "fill" && fills[layer.id]) paint["fill-color"] = fills[layer.id];
    if (layer.id === "waterway") paint["line-color"] = "#9dc1e4";
    if (/casing|subtle/.test(layer.id)) paint["line-color"] = "#e4e2e2";
    if (/(motorway|major).*inner/.test(layer.id)) paint["line-color"] = "#ffffff";
    if (layer.type === "symbol") {
      paint["text-color"] = layer["source-layer"]?.startsWith("water") ? "#4d7fb3" : "#8b929a";
      paint["text-halo-color"] = "#f5f4f4";
      if (layer.layout?.["text-field"]) layer.layout["text-field"] = ["coalesce", ["get", `name:${LANG}`], ["get", "name"]];
    }
  }
  return style;
}
async function loadStyle(): Promise<StyleSpecification> {
  try {
    const r = await fetch(STYLE_URL);
    if (!r.ok) throw new Error(String(r.status));
    return restyle(await r.json());
  } catch {
    // Ohne Untergrund bleibt alles andere benutzbar.
    return { version: 8, sources: {}, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf", layers: [{ id: "background", type: "background", paint: { "background-color": "#f5f4f4" } }] };
  }
}

export const HEIGHTS: [number, string][] = [
  [-5, "#3f7f93"], [0, "#5a9e86"], [40, "#86bd84"], [80, "#b9d58b"], [130, "#e6e29a"], [200, "#f0cd83"], [300, "#e0a765"],
  [500, "#c07f50"], [900, "#96603f"], [1500, "#7b5b55"], [2500, "#b7b0b3"], [4000, "#ffffff"],
];
const SOURCES = ["mask", "out", "area", "borders", "lines", "ways", "marks", "zones", "zone", "preview", "stops", "pois", "start", "asked", "people", "draw", "pin"] as const;
export type Source = (typeof SOURCES)[number];
export interface Hit { source: "stops" | "pois" | "asked" | "people"; id: string }

export class GameMap {
  readonly map: maplibregl.Map;
  readonly ready: Promise<void>;
  onTap: (p: P, hit: Hit | null) => void = () => {};
  private box: Box | null = null;

  constructor(el: HTMLElement) {
    this.map = new maplibregl.Map({
      container: el, center: [10.2, 51.2], zoom: 5, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 18,
      locale: { "NavigationControl.ZoomIn": tx("Vergrößern"), "NavigationControl.ZoomOut": tx("Verkleinern"), "AttributionControl.ToggleAttribution": tx("Quellen anzeigen"), "Map.Title": tx("Spielkarte") },
    });
    const m = this.map;
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: tx("Spieldaten © OpenStreetMap-Mitwirkende") }), "bottom-right");
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    m.addControl(new maplibregl.ScaleControl({ maxWidth: 110 }), "bottom-left");
    this.ready = loadStyle().then((style) => new Promise<void>((done) => {
      m.once("style.load", () => { this.layers(); done(); });
      m.setStyle(style, { diff: false });
    }));
    // Die Quellen stehen am Anfang offen da und klappen dann hinter das i-Zeichen.
    setTimeout(() => el.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"), 6000);
    m.on("click", (e) => this.onTap([e.lngLat.lng, e.lngLat.lat], this.hit(e.point)));
    m.on("mousemove", (e) => { if (!m.getCanvas().dataset.cross) m.getCanvas().style.cursor = this.hit(e.point) ? "pointer" : ""; });
  }

  private hit(at: { x: number; y: number }): Hit | null {
    const layers = ["people", "asked", "pois", "stops"].filter((l) => this.map.getLayer(l));
    const pad = matchMedia("(pointer: coarse)").matches ? 14 : 5;
    const found = this.map.queryRenderedFeatures([[at.x - pad, at.y - pad], [at.x + pad, at.y + pad]], { layers });
    let best: Hit | null = null, far = Infinity;
    for (const f of found) {
      if (f.geometry.type !== "Point") continue;
      const p = this.map.project(f.geometry.coordinates as P), d = Math.hypot(p.x - at.x, p.y - at.y);
      if (d < far) { far = d; best = { source: f.source as Hit["source"], id: String(f.properties.id) }; }
    }
    return best;
  }

  cross(on: boolean) {
    const c = this.map.getCanvas();
    if (on) c.dataset.cross = "1"; else delete c.dataset.cross;
    c.style.cursor = on ? "crosshair" : "";
  }

  private layers() {
    const m = this.map, font = ["Noto Sans Regular"], bold = ["Noto Sans Bold"];
    for (const s of SOURCES) m.addSource(s, { type: "geojson", data: EMPTY });
    m.addSource("hoehe", {
      type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 13, tiles: [TILE_URL],
      attribution: tx("Höhen: Mapzen, Copernicus EU-DEM, SRTM, GMTED (USGS), ETOPO1 (NOAA)"),
    });
    const get = (k: string) => ["get", k] as any;
    const round = { "line-join": "round", "line-cap": "round" } as const;
    const size = (small: number, big: number) => ["interpolate", ["linear"], ["zoom"], 9, small, 15, big] as any;
    const text = (id: string, source: Source, minzoom: number, colour: any, more: object = {}) => m.addLayer({
      id, type: "symbol", source, minzoom,
      layout: { "text-field": get("n"), "text-font": font, "text-size": 12, "text-anchor": "top", "text-offset": [0, 0.6], "text-max-width": 9, "text-optional": true, ...more },
      paint: { "text-color": colour, "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
    });
    m.addLayer({ id: "hoehe", type: "color-relief", source: "hoehe", layout: { visibility: "none" }, paint: { "color-relief-opacity": 0.6, "color-relief-color": ["interpolate", ["linear"], ["elevation"], ...HEIGHTS.flat()] as any } });
    m.addLayer({ id: "hoehe-schatten", type: "hillshade", source: "hoehe", layout: { visibility: "none" }, paint: { "hillshade-shadow-color": "#3a3f45", "hillshade-exaggeration": 0.35 } });
    m.addLayer({ id: "mask", type: "fill", source: "mask", paint: { "fill-color": "#c9cdd2", "fill-opacity": 0.55 } });
    m.addLayer({ id: "marks", type: "fill", source: "marks", paint: { "fill-color": get("c"), "fill-opacity": 0.12 } });
    m.addLayer({ id: "out", type: "fill", source: "out", paint: { "fill-color": NAVY, "fill-opacity": 0.42, "fill-antialias": false } });
    m.addLayer({ id: "out-line", type: "line", source: "out", paint: { "line-color": NAVY, "line-width": 1.5 } });
    m.addLayer({ id: "area", type: "line", source: "area", layout: round, paint: { "line-color": NAVY, "line-width": 2.5 } });
    m.addLayer({ id: "borders", type: "line", source: "borders", paint: { "line-color": get("c"), "line-width": 1.6, "line-dasharray": [3, 2] } });
    // Zonen überlappen sich in der Stadt stark, deshalb nur ein Hauch Farbe.
    m.addLayer({ id: "zones", type: "fill", source: "zones", paint: { "fill-color": YELLOW, "fill-opacity": 0.1, "fill-antialias": false } });
    m.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#d98a12", "line-width": size(0.6, 1.8), "line-opacity": 0.75 } });
    m.addLayer({ id: "lines-rim", type: "line", source: "lines", layout: round, paint: { "line-color": "#ffffff", "line-width": size(3, 8) } });
    m.addLayer({ id: "lines", type: "line", source: "lines", layout: round, paint: { "line-color": get("c"), "line-width": size(1.8, 5) } });
    m.addLayer({ id: "ways", type: "line", source: "ways", paint: { "line-color": get("c"), "line-width": 3 } });
    m.addLayer({ id: "zone", type: "fill", source: "zone", paint: { "fill-color": get("c"), "fill-opacity": 0.13 } });
    m.addLayer({ id: "zone-line", type: "line", source: "zone", paint: { "line-color": get("c"), "line-width": 2.5 } });
    m.addLayer({ id: "preview", type: "fill", source: "preview", filter: ["!=", ["geometry-type"], "LineString"], paint: { "fill-color": YELLOW, "fill-opacity": 0.25 } });
    m.addLayer({ id: "preview-line", type: "line", source: "preview", paint: { "line-color": NAVY, "line-width": 2, "line-dasharray": [2, 1.5] } });
    m.addLayer({ id: "stops", type: "circle", source: "stops", paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, ["case", get("off"), 1.6, 3], 15, ["case", get("off"), 4, 7.5]] as any,
      "circle-color": ["case", get("off"), "#dfe3e7", get("lit"), YELLOW, "#ffffff"], "circle-stroke-color": ["case", get("off"), "#56636f", INK],
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, ["case", get("off"), 0.8, 1.2], 15, ["case", get("off"), 1, 2.4]] as any,
    } });
    m.addLayer({ id: "pois", type: "circle", source: "pois", paint: {
      "circle-radius": size(3, 7), "circle-color": ["case", get("off"), "#ffffff", get("c")], "circle-stroke-color": ["case", get("off"), "#8b929a", "#ffffff"], "circle-stroke-width": 1.5,
    } });
    text("stops-text", "stops", 12.5, ["case", get("off"), "#8b929a", NAVY], { "text-font": bold });
    text("pois-text", "pois", 13.5, ["case", get("off"), "#8b929a", get("c")]);
    m.addLayer({ id: "start", type: "circle", source: "start", paint: { "circle-radius": size(8, 13), "circle-color": YELLOW, "circle-stroke-color": NAVY, "circle-stroke-width": 3.5 } });
    m.addLayer({ id: "start-text", type: "symbol", source: "start", layout: { "text-field": get("n"), "text-font": bold, "text-size": 14, "text-anchor": "bottom", "text-offset": [0, -1.1], "text-allow-overlap": true }, paint: { "text-color": NAVY, "text-halo-color": "#ffffff", "text-halo-width": 2.5 } });
    m.addLayer({ id: "asked", type: "circle", source: "asked", paint: { "circle-radius": 6, "circle-color": YELLOW, "circle-stroke-color": NAVY, "circle-stroke-width": 2 } });
    m.addLayer({ id: "draw-fill", type: "fill", source: "draw", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": YELLOW, "fill-opacity": 0.25 } });
    m.addLayer({ id: "draw-line", type: "line", source: "draw", paint: { "line-color": NAVY, "line-width": 2.5 } });
    m.addLayer({ id: "draw-dots", type: "circle", source: "draw", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": YELLOW, "circle-stroke-color": NAVY, "circle-stroke-width": 2 } });
    m.addLayer({ id: "people-acc", type: "fill", source: "people", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": get("c"), "fill-opacity": 0.12 } });
    m.addLayer({ id: "people", type: "circle", source: "people", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 8, "circle-color": get("c"), "circle-stroke-color": "#ffffff", "circle-stroke-width": 3, "circle-opacity": ["case", get("old"), 0.45, 1] } });
    m.addLayer({ id: "people-text", type: "symbol", source: "people", filter: ["==", ["geometry-type"], "Point"], layout: { "text-field": get("n"), "text-font": bold, "text-size": 12, "text-anchor": "top", "text-offset": [0, 0.8], "text-allow-overlap": true }, paint: { "text-color": NAVY, "text-halo-color": "#ffffff", "text-halo-width": 2 } });
    m.addLayer({ id: "pin", type: "circle", source: "pin", paint: { "circle-radius": 10, "circle-color": get("c"), "circle-stroke-color": "#ffffff", "circle-stroke-width": 4 } });
  }

  async set(source: Source, data: FeatureCollection | Feature) {
    await this.ready;
    (this.map.getSource(source) as GeoJSONSource | undefined)?.setData(data as any);
  }
  async show(layers: string[], on: boolean) {
    await this.ready;
    for (const l of layers) if (this.map.getLayer(l)) this.map.setLayoutProperty(l, "visibility", on ? "visible" : "none");
  }

  /** Alles außerhalb des Spielgebiets wird abgedunkelt. */
  async setArea(m: Multi | null) {
    this.box = m?.length ? boxOf(m) : null;
    void this.set("area", m ? area(m) : EMPTY);
    void this.set("mask", m?.length ? { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ...m.map((p) => [...p[0], p[0][0]])] } } : EMPTY);
  }
  fit(box: Box | null = this.box, animate = true) {
    if (!box) return;
    this.map.resize();
    this.map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 28, animate: animate && !matchMedia("(prefers-reduced-motion: reduce)").matches, maxZoom: 16, duration: 700 });
  }
  goTo(p: P, zoom = 13.5) { this.map.easeTo({ center: p, zoom: Math.max(zoom, this.map.getZoom()) }); }

  /** Bild über einem Ausschnitt, zum Beispiel die Wetterkarte */
  async setImage(url: string | null, [w, s, e, n]: Box = [0, 0, 1, 1]) {
    await this.ready;
    const m = this.map;
    if (m.getLayer("wetter")) m.removeLayer("wetter");
    if (m.getSource("wetter")) m.removeSource("wetter");
    if (!url) return;
    m.addSource("wetter", { type: "image", url, coordinates: [[w, n], [e, n], [e, s], [w, s]] });
    m.addLayer({ id: "wetter", type: "raster", source: "wetter", paint: { "raster-opacity": 0.6, "raster-fade-duration": 0 } }, "mask");
  }
  destroy() { this.map.remove(); }
}
