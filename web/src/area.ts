/** Spielgebiet aus einer Datei: GeoJSON oder KML (zum Beispiel aus Google My Maps) */
import { tx } from "./i18n";
import { type Multi, type P, polygons, union } from "./geo";

export function parseArea(text: string): Multi {
  let shape: Multi;
  if (text.trimStart().startsWith("{")) shape = polygons(JSON.parse(text));
  else {
    const xml = new DOMParser().parseFromString(text, "text/xml");
    if (xml.querySelector("parsererror")) throw new Error(tx("Die Datei ist weder GeoJSON noch KML."));
    const ring = (e: Element | null): P[] => (e?.textContent ?? "").trim().split(/\s+/).map((c) => c.split(",").map(Number)).filter((c) => c.length >= 2 && c.every(Number.isFinite)).map((c) => [c[0], c[1]] as P).slice(0, -1);
    shape = [...xml.getElementsByTagNameNS("*", "Polygon")].map((p) => {
      const outer = p.getElementsByTagNameNS("*", "outerBoundaryIs")[0], inner = [...p.getElementsByTagNameNS("*", "innerBoundaryIs")];
      const pts = (b?: Element) => ring(b?.getElementsByTagNameNS("*", "coordinates")[0] ?? null);
      return [pts(outer), ...inner.map(pts)].filter((r) => r.length > 2);
    }).filter((p) => p.length);
  }
  if (!shape.length) throw new Error(tx("In der Datei steckt keine Fläche. Gebraucht wird ein Polygon."));
  return union(shape);
}
