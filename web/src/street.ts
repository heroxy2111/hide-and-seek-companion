/** Straßenfrage: Die Fläche, von der aus die Straße der Suchenden die nächste ist, kommt frisch aus OpenStreetMap. */
import { tx } from "./i18n";
import { type Box, type Multi, type P, Segments, boxOf, grow, region, simplifyMulti } from "./geo";
import { overpass } from "./osm";

const ROADS = "^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|service|track|footway|path|cycleway|steps|bridleway|road)(_link)?$";

export async function streetArea(at: P): Promise<{ name: string; geometry: Multi }> {
  const here: Box = grow([at[0], at[1], at[0], at[1]], 400);
  const around = `(around:200,${at[1].toFixed(6)},${at[0].toFixed(6)})`;
  const near = await overpass(`[out:json][timeout:60];way["highway"~"${ROADS}"]["area"!="yes"]${around};out tags geom;`, here);
  const roads = near.map((e) => ({ id: e.id, name: e.tags?.name ?? "", w: (e.geometry ?? []).filter((p) => p).map((p) => [p!.lon, p!.lat] as P) })).filter((r) => r.w.length > 1);
  const mine = roads.map((r) => ({ r, d: new Segments([r.w]).distance(at) })).sort((a, b) => a.d - b.d)[0]?.r;
  if (!mine) throw new Error(tx("Im Umkreis von 200 m gibt es keine Straße in OpenStreetMap."));
  let own = [mine.w], ids = new Set([mine.id]);
  if (mine.name) {
    const same = await overpass(`[out:json][timeout:60];way["highway"]["name"="${mine.name.replace(/["\\]/g, "\\$&")}"](around:4000,${at[1].toFixed(6)},${at[0].toFixed(6)});out geom;`, here);
    const parts = same.map((e) => ({ id: e.id, w: (e.geometry ?? []).filter((p) => p).map((p) => [p!.lon, p!.lat] as P) })).filter((p) => p.w.length > 1);
    // Gleichnamige Straßen im Nachbarort gehören nicht dazu. 60 m überbrücken Plätze und Kreisverkehre.
    const todo = [mine.w];
    while (todo.length) {
      const s = new Segments([todo.pop()!]);
      for (const p of parts) if (!ids.has(p.id) && p.w.some((v) => s.distance(v) < 60)) { ids.add(p.id); own.push(p.w); todo.push(p.w); }
    }
  }
  const box = grow(boxOf(own.map((w) => [w])), 250);
  const [w, s, e, n] = box;
  const all = await overpass(`[out:json][timeout:90];way["highway"~"${ROADS}"]["area"!="yes"](${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)});out geom;`, box);
  const others = new Segments(all.filter((x) => !ids.has(x.id)).map((x) => (x.geometry ?? []).filter((p) => p).map((p) => [p!.lon, p!.lat] as P)));
  const street = new Segments(own);
  const shape = region(box, (p) => { const d = street.distance(p); return Math.min(250 - d, others.distance(p) - d); }, 320);
  if (!shape.length) throw new Error(tx("Die Straße ließ sich nicht abgrenzen. Zeichne das Gebiet selbst ein."));
  return { name: mine.name || "Weg ohne Namen", geometry: simplifyMulti(shape, 4) };
}
