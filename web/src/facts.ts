/**
 * Was eine Frage bedeutet. Dieselben Regeln beantworten sie für das Versteck-Team (`suggest`)
 * und verkleinern die Karte der Suchenden (`narrow`).
 */
import { LOCALE, degrees, known, tx } from "./i18n";
import { type Question, type Size, type WeatherVar, byId } from "./catalog";
import { type Multi, type P, Segments, boxOf, cell, circle, contains, distanceTo, farText, inPoly, intersect, metres, polygons, region, subtract, union } from "./geo";
import type { GameData, Stop } from "./osm";
import { heightAt, heights } from "./elevation";

export interface At { lat: number; lon: number }
export const toP = (a: At): P => [a.lon, a.lat];
export const toAt = (p: P): At => ({ lat: p[1], lon: p[0] });

export interface Snapshot { box: [number, number, number, number]; n: number; at: number; v: number[] }
export interface Params {
  at?: At; from?: At; m?: number;
  /** Orte, die die Suchenden nicht mitzählen */
  without?: string[];
  /** Haltestellen einer Linie, an denen das Verkehrsmittel noch hält */
  stops?: string[]; line?: string;
  length?: number; value?: number;
  /** Fläche, auf die sich die Frage bezieht, wenn die Karte sie nicht kennt */
  area?: { name: string; geometry: unknown };
  dice?: { dir: number; look: number; part: number };
}
export interface Answer { value: "yes" | "no" | "null" | "target"; target?: string; name?: string; note?: string }
export interface Asked {
  id: string; round: number; epoch: number; q: string; cat: Question["cat"]; tool: Question["tool"]; team: string; by: string;
  askedAt: number; readyAt: number | null; answeredAt: number | null;
  state: "thermo" | "open" | "detail" | "answered" | "veto" | "cancelled" | "dropped";
  params: Params; answer: Answer | null; reward: { draw: number; keep: number; times: number } | null; late: boolean; times: number; swapped: string | null; snap?: Snapshot;
}

export interface World { area: Multi; data: GameData; size: Size; seas: () => Promise<{ n: string; g: Multi }[]> }

export const UNITS: Record<WeatherVar, string> = { temp: "°C", wind: "km/h", aqi: "AQI", rain: "%", hum: "%" };
export const NO_PLACE = tx("Davon gibt es im Spielgebiet nichts. Die Frage ergibt eine Nullantwort.");

// ------------------------------------------------------------------ Bausteine

export function weatherAt(s: Snapshot, [x, y]: P): number {
  const clamp = (v: number) => Math.min(s.n - 1.000001, Math.max(0, v));
  const fx = clamp(((x - s.box[0]) / (s.box[2] - s.box[0])) * (s.n - 1)), fy = clamp(((y - s.box[1]) / (s.box[3] - s.box[1])) * (s.n - 1));
  const [i, j] = [Math.floor(fx), Math.floor(fy)], [a, b] = [fx - i, fy - j], v = (c: number, r: number) => s.v[r * s.n + c];
  return (v(i, j) * (1 - a) + v(i + 1, j) * a) * (1 - b) + (v(i, j + 1) * (1 - a) + v(i + 1, j + 1) * a) * b;
}

export const degreeStep = (size: Size) => (size === "L" ? 1 : 0.1);
/** 71,1 ist im Rechner knapp weniger als 711 Zehntel, daher der kleine Zuschlag. */
export const degree = (v: number, step: number) => Math.floor(v / step + 1e-9);
export const nameLength = (s: string) => [...s].length;

export const placesOf = (d: GameData, kinds: string[], without: string[] = []) => d.pois.filter((p) => kinds.includes(p.k) && !without.includes(p.id));
export function nearest<T extends { p: P }>(list: T[], at: P): { it: T; d: number } | null {
  let best: { it: T; d: number } | null = null;
  for (const it of list) { const d = metres(it.p, at); if (!best || d < best.d) best = { it, d }; }
  return best;
}

export const unitAt = (d: GameData, level: number, at: P) => {
  const units = d.admin[level - 1]?.units ?? [];
  return units.find((u) => contains(u.g, at)) ?? null;
};
/** Landmasse am Punkt. Wer auf einer Brücke steht, gehört zur nächsten. */
export function landAt(d: GameData, at: P): number {
  const hit = d.land.findIndex((poly) => inPoly(poly, at));
  if (hit >= 0) return hit;
  let best = -1, far = Infinity;
  d.land.forEach((poly, i) => { const m = distanceTo([poly], at); if (m < far) { far = m; best = i; } });
  return best;
}
/** Inseln innerhalb der Landmasse zählen laut Regeln als gleich, deshalb ohne Löcher. */
export const filledLand = (d: GameData, i: number): Multi => [[d.land[i][0]]];

const segCache = new WeakMap<object, Segments>();
const segments = (lines: P[][]) => segCache.get(lines) ?? (segCache.set(lines, new Segments(lines)), segCache.get(lines)!);
const outline = (g: Multi): P[][] => g.flatMap((p) => p.map((r) => [...r, r[0]]));

export interface Group { n: string; s: Segments }
export const nearestGroup = (list: Group[], at: P) => list.map((g) => ({ g, d: g.s.distance(at) })).sort((a, b) => a.d - b.d)[0] ?? null;
let countryCache: [GameData, Group[]] | null = null;
export function countryGroups(d: GameData): Group[] {
  if (countryCache?.[0] !== d) countryCache = [d, d.countries.map((c) => ({ n: c.n, s: new Segments(c.w) }))];
  return countryCache[1];
}
let seaCache: [World, Group[]] | null = null;
export async function seaGroups(w: World): Promise<Group[]> {
  if (seaCache?.[0] !== w) {
    const box = boxOf(w.area), mid: P = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    const all = (await w.seas()).map((s) => ({ n: s.n, s: new Segments(outline(s.g)) }));
    // Nur die acht nächsten können im Spielgebiet eine Rolle spielen.
    seaCache = [w, all.map((g) => ({ g, d: g.s.distance(mid) })).sort((a, b) => a.d - b.d).slice(0, 8).map((x) => x.g)];
  }
  return seaCache[1];
}
export function metroGroups(d: GameData): (Group & { id: string })[] {
  return d.lines.filter((l) => l.m === "metro" && l.w.length).map((l) => ({ id: l.k, n: l.r || l.n, s: new Segments(l.w.map((i) => d.ways[i])) }));
}

// ------------------------------------------------------------------ Antwortvorschlag

export interface Suggestion { answer: Answer | null; why: string }
const yes = (b: boolean, why: string): Suggestion => ({ answer: { value: b ? "yes" : "no" }, why });
const none = (why: string): Suggestion => ({ answer: { value: "null" }, why });
const manual = (why: string): Suggestion => ({ answer: null, why });

/** Antwort aus Sicht des Verstecks. `station` ist die Haltestelle der Versteckzone. */
export async function suggest(q: Asked, me: P | null, station: { id: string; n: string } | null, w: World): Promise<Suggestion> {
  const { tool, params } = q, d = w.data;
  if (tool.t === "photo") return manual(tx("Schick das Foto über euren üblichen Chat und bestätige es dann hier."));
  if (tool.t === "line") {
    if (!station) return manual(tx("Lege zuerst deine Haltestelle fest."));
    return yes(!!params.stops?.includes(station.id), tx("Deine Haltestelle ist {0}.", station.n));
  }
  if (tool.t === "nameLength") {
    if (!station) return manual(tx("Lege zuerst deine Haltestelle fest."));
    return yes(nameLength(station.n) === params.length, tx("{0} hat {1} Zeichen, die Haltestelle der Suchenden {2}.", station.n, nameLength(station.n), params.length));
  }
  if (!me) return manual(tx("Teile deinen Standort oder setze ihn auf der Karte, dann rechne ich die Antwort aus."));
  const at = params.at ? toP(params.at) : null;
  if (!at) return manual(tx("Zu dieser Frage fehlt der Standort der Suchenden."));
  if (params.area) return yes(contains(polygons(params.area.geometry), me), tx("Gefragt ist nach dem Gebiet „{0}“.", known(params.area.name)));

  switch (tool.t) {
    case "radar": { const m = metres(at, me); return yes(m <= params.m!, tx("Du bist {0} von den Suchenden entfernt.", farText(m))); }
    case "thermometer": {
      const a = metres(toP(params.from!), me), b = metres(at, me);
      return yes(b < a, tx("Vorher waren die Suchenden {0} entfernt, jetzt {1}.", farText(a), farText(b)));
    }
    case "nearest": {
      const list = placesOf(d, tool.kinds, params.without), theirs = nearest(list, at), mine = nearest(list, me);
      if (!theirs || !mine) return none(NO_PLACE);
      return yes(theirs.it.id === mine.it.id, tx("Dein nächster Ort ist {0} ({1}), der der Suchenden {2}.", mine.it.n, farText(mine.d), theirs.it.n));
    }
    case "closer": {
      const list = placesOf(d, tool.kinds, params.without), theirs = nearest(list, at), mine = nearest(list, me);
      if (!theirs || !mine) return none(NO_PLACE);
      return yes(mine.d < theirs.d, tx("Du bist {0} von {1} entfernt, die Suchenden {2} von {3}.", farText(mine.d), mine.it.n, farText(theirs.d), theirs.it.n));
    }
    case "closerLine": {
      const s = segments(d.borders[tool.layer] ?? []);
      if (s.empty) return none(NO_PLACE);
      const a = s.distance(at), b = s.distance(me);
      return yes(b < a, tx("Du bist {0} entfernt, die Suchenden {1}.", farText(b), farText(a)));
    }
    case "tentacle": {
      const near = placesOf(d, tool.kinds, params.without).filter((p) => metres(p.p, at) <= tool.m);
      const m = metres(at, me);
      if (m > tool.m || !near.length) return { answer: { value: "no" }, why: near.length ? tx("Du bist {0} von den Suchenden entfernt.", farText(m)) : tx("In Reichweite der Suchenden liegt kein solcher Ort.") };
      const mine = nearest(near, me)!;
      return { answer: { value: "target", target: mine.it.id, name: mine.it.n }, why: tx("Von den Orten in Reichweite ist dir {0} am nächsten ({1}).", mine.it.n, farText(mine.d)) };
    }
    case "metro": {
      const near = metroGroups(d).filter((g) => g.s.distance(at) <= tool.m), m = metres(at, me);
      if (m > tool.m || !near.length) return { answer: { value: "no" }, why: near.length ? tx("Du bist {0} von den Suchenden entfernt.", farText(m)) : tx("In Reichweite der Suchenden gibt es keine U-Bahn-Linie.") };
      const mine = nearestGroup(near, me)! as { g: Group & { id: string }; d: number };
      return { answer: { value: "target", target: mine.g.id, name: mine.g.n }, why: tx("Am nächsten ist dir die Linie {0} ({1}).", mine.g.n, farText(mine.d)) };
    }
    case "admin": {
      const a = unitAt(d, tool.level, at), b = unitAt(d, tool.level, me);
      if (!a || !b) return none(tx("Auf dieser Ebene gibt es hier keine Einheit in den Kartendaten."));
      return yes(a.id === b.id, tx("Du bist in {0}, die Suchenden in {1}.", b.n, a.n));
    }
    case "country": {
      const a = nearestGroup(countryGroups(d), at), b = nearestGroup(countryGroups(d), me);
      return a && b ? yes(a.g === b.g, tx("Dein nächstes Ausland ist {0}, das der Suchenden {1}.", b.g.n, a.g.n)) : manual(tx("Dafür fehlen die Grenzen der Nachbarländer."));
    }
    case "sea": {
      const list = await seaGroups(w), a = nearestGroup(list, at), b = nearestGroup(list, me);
      return a && b ? yes(a.g === b.g, tx("Dein nächstes Meeresgebiet ist {0}, das der Suchenden {1}.", b.g.n, a.g.n)) : manual(tx("Dafür fehlen die Meeresgebiete."));
    }
    case "landmass": {
      const a = landAt(d, at);
      if (a < 0) return manual(tx("Dafür fehlen die Gewässerdaten."));
      return yes(landAt(d, me) === a || contains(filledLand(d, a), me), tx("Verglichen werden die Landflächen zwischen den Flüssen und Kanälen im Spielgebiet."));
    }
    case "degree": {
      const s = degreeStep(w.size), i = tool.lat ? 1 : 0;
      return yes(degree(at[i], s) === degree(me[i], s), tx("Du bist bei {0}°, die Suchenden bei {1}°.", degrees(me[i]), degrees(at[i])));
    }
    case "seaLevel": case "band": {
      const mine = await heightAt(me), theirs = params.value!, r = Math.round;
      const text = tx("Du bist auf {0} m Höhe, die Suchenden auf {1} m.", r(mine), r(theirs));
      return tool.t === "band" ? yes(Math.abs(mine - theirs) <= Math.abs(theirs) * 0.3, text) : yes(Math.abs(mine) < Math.abs(theirs), text);
    }
    case "weather": {
      if (!q.snap) return manual(tx("Zu dieser Frage fehlen die Wetterdaten."));
      const a = weatherAt(q.snap, at), b = weatherAt(q.snap, me), t = (v: number) => `${v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} ${UNITS[tool.v]}`;
      if (Math.abs(a - b) < 0.05) return manual(tx("Beide Werte sind gleich ({0}). Du darfst wählen.", t(b)));
      return yes(b > a, tx("Bei dir sind es {0}, bei den Suchenden {1}.", t(b), t(a)));
    }
    case "street": case "ownArea": return manual(tx("Beantworte diese Frage selbst."));
  }
}

// ------------------------------------------------------------------ Karte verkleinern

export interface Effect {
  /** Übrig gebliebener Teil des Spielgebiets, null ohne Einschränkung */
  area: Multi | null;
  stop: ((s: Stop) => boolean) | null;
}
const NOTHING: Effect = { area: null, stop: null };

export async function effect(q: Pick<Asked, "tool" | "params" | "answer" | "snap">, w: World): Promise<Effect> {
  const { tool, params, answer } = q, d = w.data;
  if (!answer || answer.value === "null" || tool.t === "photo") return NOTHING;
  const good = answer.value === "yes";
  if (tool.t === "line") return params.stops ? { area: null, stop: (s) => params.stops!.includes(s.id) === good } : NOTHING;
  if (tool.t === "nameLength") return { area: null, stop: (s) => (nameLength(s.n) === params.length) === good };
  const at = params.at ? toP(params.at) : null;
  if (!at) return NOTHING;
  const cut = (shape: Multi, inside = good): Effect => ({ area: inside ? intersect(w.area, shape) : subtract(w.area, shape), stop: null });
  const box = boxOf(w.area);
  if (params.area) return cut(polygons(params.area.geometry));

  switch (tool.t) {
    case "radar": return cut([circle(at, params.m!, 180)]);
    case "thermometer": { const from = toP(params.from!); return cut([good ? cell(at, [from]) : cell(from, [at])], true); }
    case "nearest": {
      const list = placesOf(d, tool.kinds, params.without), mine = nearest(list, at);
      return mine ? cut([cell(mine.it.p, list.map((p) => p.p))]) : NOTHING;
    }
    case "closer": {
      const list = placesOf(d, tool.kinds, params.without), mine = nearest(list, at);
      return mine ? cut(union(list.map((p) => circle(p.p, Math.max(1, mine.d), 72)))) : NOTHING;
    }
    case "closerLine": {
      const s = segments(d.borders[tool.layer] ?? []);
      if (s.empty) return NOTHING;
      const reach = s.distance(at);
      return cut(region(box, (p) => reach - s.distance(p), 260));
    }
    case "tentacle": {
      const reach: Multi = [circle(at, tool.m, 180)];
      const near = placesOf(d, tool.kinds, params.without).filter((p) => metres(p.p, at) <= tool.m);
      if (answer.value === "no") return near.length ? cut(reach, false) : NOTHING;
      const hit = near.find((p) => p.id === answer.target);
      return hit ? cut(intersect(reach, [cell(hit.p, near.map((p) => p.p))]), true) : cut(reach, true);
    }
    case "metro": {
      const reach: Multi = [circle(at, tool.m, 180)], near = metroGroups(d).filter((g) => g.s.distance(at) <= tool.m);
      if (answer.value === "no") return near.length ? cut(reach, false) : NOTHING;
      const hit = near.find((g) => g.id === answer.target), others = near.filter((g) => g !== hit);
      return cut(hit && others.length ? intersect(reach, region(box, closest(hit, others))) : reach, true);
    }
    case "admin": { const u = unitAt(d, tool.level, at); return u ? cut(u.g) : NOTHING; }
    case "country": return classes(countryGroups(d), at, box, cut);
    case "sea": return classes(await seaGroups(w), at, box, cut);
    case "landmass": {
      const i = landAt(d, at);
      if (i < 0) return NOTHING;
      const own = filledLand(d, i);
      // Auf dem Wasser gilt die nächste Landmasse, deshalb fällt bei Ja nur das übrige Land weg.
      return good ? cut(d.land.filter((l, k) => k !== i && !contains(own, l[0][0])), false) : cut(own);
    }
    case "degree": {
      const s = degreeStep(w.size), i = tool.lat ? 1 : 0, from = degree(at[i], s) * s;
      return cut([tool.lat ? [[[-180, from], [180, from], [180, from + s], [-180, from + s]]] : [[[from, -89], [from + s, -89], [from + s, 89], [from, 89]]]]);
    }
    case "seaLevel": case "band": {
      const h = await heights(box), v = Math.abs(params.value!);
      return cut(region(box, tool.t === "band" ? (p) => v * 0.3 - Math.abs(h(p) - params.value!) : (p) => v - Math.abs(h(p)), 320));
    }
    case "weather": {
      if (!q.snap) return NOTHING;
      const snap = q.snap, mine = weatherAt(snap, at);
      return cut(region(box, (p) => (good ? 1 : -1) * (weatherAt(snap, p) - mine) + 0.05, 200), true);
    }
    case "street": case "ownArea": return NOTHING;
  }
}

const closest = (own: Group, others: Group[]) => (p: P) => Math.min(...others.map((o) => o.s.distance(p))) - own.s.distance(p);
function classes(list: Group[], at: P, box: ReturnType<typeof boxOf>, cut: (m: Multi) => Effect): Effect {
  const mine = nearestGroup(list, at);
  if (!mine) return NOTHING;
  const others = list.filter((g) => g !== mine.g);
  return cut(others.length ? region(box, closest(mine.g, others), 120) : [[[[-180, -89], [180, -89], [180, 89], [-180, 89]]]]);
}

export interface Mark { id: string; name: string; inside: boolean; geometry: unknown }
export interface Remaining { area: Multi; stops: Set<string>; broken: string[] }
const effects = new WeakMap<GameData, Map<string, Promise<Effect>>>();

/**
 * Was nach allen Antworten übrig bleibt. Das Versteck-Team bewegt sich zwischen zwei Fragen in seiner Zone,
 * deshalb bleibt eine Haltestelle im Rennen, solange ihre Zone jede einzelne Antwort für sich erlaubt.
 */
export async function narrow(asked: Asked[], marks: Mark[], excluded: string[], zone: number, w: World): Promise<Remaining> {
  let area = w.area, stops = w.data.stops.filter((s) => !excluded.includes(s.id));
  const broken: string[] = [];
  const cache = effects.get(w.data) ?? (effects.set(w.data, new Map()), effects.get(w.data)!);
  const apply = (e: Effect) => {
    if (e.stop) stops = stops.filter(e.stop);
    if (e.area) {
      const left = e.area, b = left.length ? boxOf(left) : null;
      const pad = zone / 60000;
      stops = stops.filter((s) => b && s.p[0] > b[0] - pad && s.p[0] < b[2] + pad && s.p[1] > b[1] - pad && s.p[1] < b[3] + pad && distanceTo(left, s.p) <= zone);
      area = intersect(area, left);
    }
  };
  for (const q of asked) {
    if (q.state !== "answered") continue;
    // Nach dem Laden eines Spielstands kann dieselbe Frage eine andere Antwort haben.
    const id = `${q.id}/${q.answeredAt}`;
    if (!cache.has(id)) cache.set(id, effect(q, w));
    try { apply(await cache.get(id)!); } catch (e) { console.warn(q.q, e); cache.delete(id); broken.push(byId.get(q.q)?.label ?? q.q); }
  }
  for (const m of marks) { const g = polygons(m.geometry); if (g.length) apply({ area: m.inside ? intersect(w.area, g) : subtract(w.area, g), stop: null }); }
  return { area, stops: new Set(stops.map((s) => s.id)), broken };
}
