/** Karte als Baustein, dazu Punkt wählen und Fläche zeichnen */
import { LOCALE, tx } from "./i18n";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { type Multi, type P, intersect, squareKm, union } from "./geo";
import { EMPTY, GameMap, type Hit, collection, lines, point } from "./map";
import { emit } from "./api";

type Tool = { kind: "pick" | "draw"; label: string; points: P[]; done: (points: P[] | null) => void };
export const tool: { now: Tool | null } = { now: null };
function begin(kind: Tool["kind"], label: string) {
  tool.now?.done(null);
  return new Promise<P[] | null>((resolve) => { tool.now = { kind, label, points: [], done: (p) => { tool.now = null; emit(); resolve(p); } }; emit(); });
}
export const pickPoint = async (label: string): Promise<P | null> => (await begin("pick", label))?.[0] ?? null;
/** Liefert die gezeichnete Fläche. `within` beschneidet sie, zum Beispiel auf das Spielgebiet. */
export async function drawArea(label: string, within?: Multi | null): Promise<Multi | null> {
  const p = await begin("draw", label);
  if (!p || p.length < 3) return null;
  const clean = union([[p]]);
  return within ? intersect(clean, within) : clean;
}
export const stopTool = () => tool.now?.done(null);

export function MapBox({ onMap, onTap, children }: { onMap: (m: GameMap) => void; onTap: (p: P, h: Hit | null) => void; children?: ComponentChildren }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<GameMap | null>(null), [error, setError] = useState(false), tap = useRef(onTap);
  tap.current = onTap;
  useEffect(() => {
    try {
      const m = (map.current = new GameMap(el.current!));
      m.onTap = (p, h) => {
        const t = tool.now;
        if (!t) return tap.current(p, h);
        t.points = t.kind === "pick" ? [p] : [...t.points, p];
        emit();
      };
      onMap(m);
      const watch = new ResizeObserver(() => m.map.resize());
      watch.observe(el.current!);
      return () => { watch.disconnect(); stopTool(); m.destroy(); };
    } catch (e) { console.error(e); setError(true); }
  }, []);
  const t = tool.now;
  useEffect(() => {
    map.current?.cross(!!t);
    const p = t?.points ?? [];
    void map.current?.set("draw", !p.length ? EMPTY : collection([
      ...(p.length > 2 ? [{ type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [[...p, p[0]]] } }] : p.length > 1 ? [lines([p])] : []), ...p.map((x) => point(x)),
    ]));
  });
  return (
    <div class="mapbox">
      <div class="map" ref={el} />
      {error && <p class="mapnote">{tx("Dieser Browser kann die Karte nicht anzeigen (WebGL fehlt). Fragen und Uhr funktionieren trotzdem.")}</p>}
      {t ? <div class="toolbar">
        <p><strong>{t.label}</strong>{t.kind === "draw" ? (t.points.length < 3 ? tx(" Tippe die Ecken nacheinander an, mindestens drei.") : ` ${squareKm([[t.points]]).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} km²`) : t.points.length ? "" : tx(" Tippe auf die Karte.")}</p>
        <div class="row">
          <button class="btn" onClick={() => t.done(null)}>{tx("Abbrechen")}</button>
          {t.kind === "draw" && <button class="btn" disabled={!t.points.length} onClick={() => { t.points = t.points.slice(0, -1); emit(); }}>{tx("Punkt zurück")}</button>}
          <button class="btn primary" disabled={t.points.length < (t.kind === "pick" ? 1 : 3)} onClick={() => t.done(t.points)}>{t.kind === "pick" ? tx("Hier") : tx("Fertig")}</button>
        </div>
      </div> : children}
    </div>
  );
}
