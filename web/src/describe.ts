/** Fragen und Antworten in Worten */
import { LOCALE, known, tx } from "./i18n";
import { CATEGORIES, byId } from "./catalog";
import type { Asked } from "./facts";
import { degree, degreeStep } from "./facts";
import { farText } from "./geo";
import type { Size } from "./catalog";

export const title = (q: Pick<Asked, "q" | "cat" | "params" | "tool">) => {
  const label = byId.get(q.q)?.label ?? q.q;
  return `${CATEGORIES[q.cat].label}: ${q.tool.t === "radar" && q.tool.m === null && q.params.m ? farText(q.params.m) : label}`;
};
/** Was die Suchenden angegeben haben */
export function detail(q: Asked, size: Size): string {
  const p = q.params, t = q.tool;
  if (p.area) return tx("Gefragt ist das Gebiet „{0}“.", known(p.area.name));
  if (t.t === "line") return tx("{0} mit {1} Halten im Spielgebiet.", p.line ? known(p.line) : tx("Linie"), p.stops?.length ?? 0);
  if (t.t === "nameLength") return tx("{0} Zeichen.", p.length);
  if (t.t === "band" && p.value !== undefined) return tx("Zwischen {0} m und {1} m.", Math.round(p.value * 0.7), Math.round(p.value * 1.3));
  if (t.t === "seaLevel" && p.value !== undefined) return tx("Die Suchenden sind auf {0} m.", Math.round(p.value));
  if (t.t === "degree" && p.at) { const s = degreeStep(size); return `${(degree(t.lat ? p.at.lat : p.at.lon, s) * s).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}° ${t.lat ? tx("Breite") : tx("Länge")}.`; }
  return "";
}
export function answerText(q: Asked): string {
  if (q.state === "thermo") return tx("Thermometer läuft");
  if (q.state === "detail") return tx("Wartet auf Angaben der Suchenden");
  if (q.state === "open") return tx("Wartet auf Antwort");
  if (q.state === "veto") return tx("Veto, keine Antwort");
  if (q.state === "cancelled") return tx("Abgebrochen");
  if (q.state === "dropped") return tx("Mit dem Rundenende verfallen");
  const a = q.answer!;
  if (a.value === "null") return tx("Nicht beantwortbar");
  if (a.value === "target") return a.name ?? tx("Ort");
  return a.value === "yes" ? CATEGORIES[q.cat].yes : CATEGORIES[q.cat].no;
}
