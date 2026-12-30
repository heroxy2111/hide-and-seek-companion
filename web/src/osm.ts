/**
 * Lädt vor dem Spiel alles aus OpenStreetMap, was Fragen brauchen, und macht daraus einen kompakten Datensatz.
 * Abfrage und Zuordnung der Linien folgen MapGen (crates/mapgen-core: osm.rs, network.rs, classify.rs, poi.rs).
 */
import { tx } from "./i18n";
import { type Box, type Multi, type P, boxOf, boxPoly, contains, distanceTo, grow, inflate, intersect, metres, polygons, rings, round5, simplify, simplifyMulti, squareKm, subtract, union } from "./geo";
import profiles from "./profiles.json";
import type { Mode, Size } from "./catalog";

export interface Stop { id: string; n: string; p: P; m: string[]; l: number[] }
export interface Line { k: string; m: string; r: string; n: string; c: string | null; s: number[]; w: number[] }
export interface Poi { id: string; k: string; n: string; p: P }
export interface Unit { id: string; n: string; g: Multi }
export interface GameData {
  v: 1;
  at: number;
  stops: Stop[]; lines: Line[]; ways: P[][]; pois: Poi[];
  /** Verwaltungsebenen 1 bis 4: OSM-Ebene und Einheiten, auf das Spielgebiet zugeschnitten */
  admin: { level: number; units: Unit[] }[];
  borders: Record<string, P[][]>;
  land: Multi;
  /** n ist der deutsche, e der englische Name */
  countries: { n: string; e?: string; w: P[][] }[];
  /** Ebenen, die nicht geladen werden konnten */
  missing: string[];
  unknown: string[];
}

export const TRANSIT: Record<string, { label: string; one: string; colour: string; routes: string[]; rail: boolean }> = {
  fernverkehr: { label: tx("Fernzüge (ICE, IC)"), one: tx("Fernzug"), colour: "#8c1d2f", routes: ["train"], rail: true },
  regional: { label: tx("Regionalzüge (RE, RB)"), one: tx("Regionalzug"), colour: "#d8402f", routes: ["train", "light_rail"], rail: true },
  nahverkehr: { label: tx("S-Bahn"), one: tx("S-Bahn"), colour: "#2c8a43", routes: ["train", "light_rail"], rail: true },
  tram: { label: tx("Straßen- und Stadtbahn"), one: tx("Straßenbahn"), colour: "#dd7f1c", routes: ["tram", "light_rail"], rail: true },
  metro: { label: tx("U-Bahn"), one: tx("U-Bahn"), colour: "#1c64b4", routes: ["subway", "monorail"], rail: true },
  bus: { label: tx("Bus"), one: tx("Bus"), colour: "#87409a", routes: ["bus", "trolleybus"], rail: false },
  fernbus: { label: tx("Fernbus"), one: tx("Fernbus"), colour: "#5d9c23", routes: ["bus", "coach"], rail: false },
  faehre: { label: tx("Fähre"), one: tx("Fähre"), colour: "#178ba3", routes: ["ferry"], rail: false },
};

export const PLACES: Record<string, { label: string; one: string; colour: string; tags: [string, string][] }> = {
  museum: { label: tx("Museen"), one: tx("Museum"), colour: "#87409a", tags: [["tourism", "museum"]] },
  bibliothek: { label: tx("Bibliotheken"), one: tx("Bibliothek"), colour: "#1c64b4", tags: [["amenity", "library"]] },
  kino: { label: tx("Kinos"), one: tx("Kino"), colour: "#c2185b", tags: [["amenity", "cinema"]] },
  krankenhaus: { label: tx("Krankenhäuser"), one: tx("Krankenhaus"), colour: "#d8402f", tags: [["amenity", "hospital"]] },
  park: { label: tx("Parks"), one: tx("Park"), colour: "#2c8a43", tags: [["leisure", "park"]] },
  zoo: { label: tx("Zoos"), one: tx("Zoo"), colour: "#8a6d1f", tags: [["tourism", "zoo"]] },
  aquarium: { label: tx("Aquarien"), one: tx("Aquarium"), colour: "#178ba3", tags: [["tourism", "aquarium"]] },
  freizeitpark: { label: tx("Freizeitparks"), one: tx("Freizeitpark"), colour: "#e0662a", tags: [["tourism", "theme_park"]] },
  golf: { label: tx("Golfplätze"), one: tx("Golfplatz"), colour: "#5f9b2f", tags: [["leisure", "golf_course"]] },
  konsulat: { label: tx("Konsulate"), one: tx("Konsulat"), colour: "#5d4037", tags: [["office", "diplomatic"], ["diplomatic", "consulate"]] },
  flughafen: { label: tx("Flughäfen"), one: tx("Flughafen"), colour: "#3b4a5c", tags: [["aeroway", "aerodrome"], ["iata", ""]] },
  berg: { label: tx("Berge"), one: tx("Berg"), colour: "#7b5b55", tags: [["natural", "peak"]] },
  bahnhof: { label: tx("Bahnhöfe"), one: tx("Bahnhof"), colour: "#4a5568", tags: [["railway", "station"]] },
  stadt: { label: tx("Größte Städte"), one: tx("Großstadt"), colour: "#111827", tags: [["place", ""]] },
};

type Tags = Record<string, string>;
interface El {
  type: "node" | "way" | "relation"; id: number; tags?: Tags; lat?: number; lon?: number; center?: { lat: number; lon: number };
  geometry?: ({ lat: number; lon: number } | null)[]; members?: { type: string; ref: number; role: string; geometry?: ({ lat: number; lon: number } | null)[] }[]; nodes?: number[];
}

// ------------------------------------------------------------------ Abruf

const SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://ovp.dresel.systems/api/interpreter"];
let preferred = 0;

/** Ein Server, der nur Europa kennt, würde anderswo leere Antworten geben. */
const covers = (i: number, [w, s, e, n]: Box) => i < 2 || (w > -11 && e < 40 && s > 35 && n < 71);

export async function overpass(query: string, box: Box, fetcher: typeof fetch = fetch): Promise<El[]> {
  let last = "";
  for (let round = 0; round < 3; round++) {
    for (let k = 0; k < SERVERS.length; k++) {
      const i = (preferred + k) % SERVERS.length;
      if (!covers(i, box)) continue;
      try {
        const r = await fetcher(SERVERS[i], { method: "POST", body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(200_000) });
        if (!r.ok) { last = tx("Fehler {0}", r.status); continue; }
        const answer = await r.json();
        // Abbrüche meldet Overpass mit Status 200 und einem Hinweis. Halbe Daten nie verwenden.
        if (/error/.test(answer.remark ?? "")) { last = tx("zu viele Daten"); continue; }
        preferred = i;
        return answer.elements;
      } catch (e) { last = e instanceof Error ? e.message : String(e); }
    }
    await new Promise((done) => setTimeout(done, 8000 * (round + 1)));
  }
  throw new Error(tx("OpenStreetMap antwortet nicht ({0}).", last));
}

const bb = ([w, s, e, n]: Box) => `(${[s, w, n, e].map((v) => v.toFixed(5)).join(",")})`;
const head = "[out:json][timeout:170][maxsize:1000000000];";

export function transitQuery(box: Box, modes: string[], geometry: boolean, metro: boolean): string {
  const b = bb(box);
  const routes = [...new Set([...modes.flatMap((m) => TRANSIT[m].routes), ...(metro ? ["subway"] : [])])].sort().join("|");
  return `${head}rel["type"="route"]["route"~"^(${routes})$"]${b}->.r;.r out body;rel(br.r)["type"="route_master"];out body;`
    + (geometry ? `way(r.r)["highway"!~"."]["public_transport"!="platform"]${b};out tags geom;` : "")
    + `node(r.r)${b};out body;node["railway"~"^(station|halt)$"]["name"]${b};out body;`;
}

export function placesQuery(box: Box, cities: boolean): string {
  const parts = Object.entries(PLACES).filter(([k]) => k !== "stadt" && k !== "bahnhof")
    .map(([, k]) => `nwr${k.tags.map(([key, v]) => (v ? `["${key}"="${v}"]` : `["${key}"]`)).join("")}["name"]${bb(box)};`).join("");
  const more = `node["railway"~"^(station|halt)$"]["name"]["station"!="miniature"]${bb(box)};` + (cities ? `node["place"~"^(city|town)$"]["population"]${bb(box)};` : "");
  return `${head}(${parts}${more});out tags center;`;
}

const adminQuery = (box: Box, levels: number[]) =>
  `${head}rel["boundary"="administrative"]["admin_level"~"^(${levels.join("|")})$"]${bb(box)}->.a;.a out body;way(r.a);out geom;`;

/** Irgendein Punkt, der sicher im Gebiet liegt */
function innerPoint(area: Multi): P {
  const [w, s, e, n] = boxOf(area);
  for (const k of [2, 5, 13, 47]) for (let y = 1; y < k; y++) for (let x = 1; x < k; x++) {
    const p: P = [w + ((e - w) * x) / k, s + ((n - s) * y) / k];
    if (contains(area, p)) return p;
  }
  return area[0][0][0];
}
/** Einheiten, deren Grenze den Ausschnitt nicht berührt, umschließen ihn ganz. */
const aroundQuery = ([lon, lat]: P) => `${head}is_in(${lat.toFixed(5)},${lon.toFixed(5)})->.i;rel(pivot.i)["boundary"="administrative"]["admin_level"];out tags;`;

function waterQuery(box: Box, big: boolean): string {
  const b = bb(box);
  return `${head}(${big ? `rel["natural"="water"]["name"]${b};` : `wr["natural"="water"]${b};`}way["waterway"~"^(river|canal)$"]["name"]${b};`
    + `way["natural"="coastline"]${b};way["railway"="rail"]["highspeed"="yes"]${b};way["boundary"="administrative"]["admin_level"="2"]["maritime"!="yes"]${b};);out geom;`;
}

// ------------------------------------------------------------------ Linien zuordnen

interface Rule { route: string[]; gattung?: string[]; contains?: string[]; network?: string; network_not?: string; service?: string[]; mode: string; product: string }
const RULES = profiles as unknown as Record<string, Rule[]>;
const regex = new Map<string, RegExp>();
const test = (pattern: string, text: string) => (regex.get(pattern) ?? regex.set(pattern, new RegExp(pattern, "i")).get(pattern)!).test(text);

export function classify(tags: Tags, country: string | null): string | null {
  const rules = [...(country ? RULES[country] ?? [] : []), ...RULES.common];
  const owner = ["network", "operator", "brand", "network:short"].map((k) => tags[k] ?? "").join(" | ");
  const services = (tags.service ?? "").split(";").map((s) => s.trim());
  // Die Liniennummer ist verlässlicher als der Name.
  for (const [first, text] of [[true, tags.ref ?? ""], [false, tags.name ?? ""]] as const) {
    const kind = (text.trimStart().match(/^\p{L}+/u)?.[0] ?? "").toUpperCase();
    for (const r of rules) {
      if (!r.route.includes(tags.route) || (r.gattung && !r.gattung.includes(kind)) || (r.contains && !r.contains.some((c) => text.includes(c)))
        || (r.network && !test(r.network, owner)) || (r.network_not && test(r.network_not, owner)) || (r.service && !r.service.some((s) => services.includes(s)))) continue;
      if (first && !r.gattung && !r.contains && tags.route === "train") continue;
      return r.mode === "unassigned" ? "ausflug" : r.mode;
    }
  }
  return null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const linePoints = (g: El["geometry"]): P[] => (g ?? []).filter((p) => p !== null).map((p) => [p!.lon, p!.lat]);
/** Linie ohne Lücken: Punkte außerhalb des Ausschnitts fehlen und trennen sie. */
function pieces(g: El["geometry"]): P[][] {
  const out: P[][] = [[]];
  for (const p of g ?? []) { if (p) out[out.length - 1].push([p.lon, p.lat]); else if (out[out.length - 1].length) out.push([]); }
  return out.filter((l) => l.length > 1);
}

function lineKey(t: Tags): string | null {
  let label = norm(t.ref ?? "");
  if (!label) {
    const ends = [norm(t.from ?? ""), norm(t.to ?? "")].sort();
    if (!ends[0]) return null;
    label = ends.join("-");
  }
  return `${t.route}|${label}|${norm(t.network || t.operator || "")}`;
}

export function buildTransit(els: El[], area: Multi, modes: string[], countryAt: (p: P) => string | null) {
  const nodes = new Map<number, El>(), ways = new Map<number, El>();
  const routes: El[] = [], masters: El[] = [];
  for (const e of els) {
    if (e.type === "node") nodes.set(e.id, e);
    else if (e.type === "way") ways.set(e.id, e);
    else if (e.tags?.type === "route") routes.push(e);
    else if (e.tags?.type === "route_master") masters.push(e);
  }
  const stations = [...nodes.values()].filter((n) => /^(station|halt)$/.test(n.tags?.railway ?? "") && n.tags?.name)
    .map((n) => ({ n: n.tags!.name, p: [n.lon!, n.lat!] as P, urban: /^(subway|light_rail|monorail)$/.test(n.tags!.station ?? "") }));

  /** Haltepunkte auf der Strecke gehen vor, Bahnsteige sind Ersatz. */
  const halts = (r: El): { n: string; p: P }[] => {
    const list: { n: string; p: P }[] = [], platforms: { n: string; p: P }[] = [];
    const members = r.members ?? [];
    members.forEach((m, i) => {
      if (m.type !== "node") return;
      const node = nodes.get(m.ref);
      if (!node) return;
      const halt = { n: node.tags?.name ?? "", p: [node.lon!, node.lat!] as P };
      if (m.role.includes("platform")) { platforms.push(halt); return; }
      const next = members[i + 1];
      if (!halt.n && next?.role.includes("platform") && next.type === "node") halt.n = nodes.get(next.ref)?.tags?.name ?? "";
      list.push(halt);
    });
    return list.length ? list : platforms;
  };

  // Varianten einer Linie zusammenfassen: über die Klammer in OSM oder über Nummer, Netz und gemeinsame Halte.
  const parent = routes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a: number, b: number) => { const [x, y] = [find(a), find(b)]; parent[Math.max(x, y)] = Math.min(x, y); };
  const index = new Map(routes.map((r, i) => [r.id, i]));
  for (const m of masters) {
    const own = (m.members ?? []).map((x) => index.get(x.ref)).filter((x) => x !== undefined);
    own.slice(1).forEach((x) => join(own[0]!, x!));
  }
  const allHalts = routes.map(halts);
  const seen = new Map<string, number>();
  routes.forEach((r, i) => {
    const key = lineKey(r.tags!);
    if (!key) return;
    const marks = [...allHalts[i].filter((h) => h.n).map((h) => `${norm(h.n)}@${Math.round(h.p[0] * 20)},${Math.round(h.p[1] * 20)}`),
      ...(r.members ?? []).filter((m) => m.type === "way" && ways.has(m.ref)).map((m) => `w${m.ref}`)];
    for (const mark of marks) {
      const other = seen.get(`${key}|${mark}`);
      if (other === undefined) seen.set(`${key}|${mark}`, i); else join(other, i);
    }
  });
  const groups = new Map<number, number[]>();
  routes.forEach((_, i) => (groups.get(find(i)) ?? groups.set(find(i), []).get(find(i))!).push(i));

  const stops: (Stop & { count: number })[] = [], byName = new Map<string, number[]>();
  const within = new Map<string, boolean>();
  const inArea = (p: P) => { const k = p.join(); let v = within.get(k); if (v === undefined) within.set(k, (v = contains(area, p))); return v; };
  const addStop = (h: { n: string; p: P }, mode: string): number => {
    const key = norm(h.n) || `@${Math.round(h.p[0] * 500)},${Math.round(h.p[1] * 800)}`;
    const near = (byName.get(key) ?? []).map((i) => ({ i, d: metres(stops[i].p, h.p) })).filter((x) => x.d <= (h.n ? 400 : 60)).sort((a, b) => a.d - b.d)[0];
    if (near) {
      const s = stops[near.i];
      s.p = [(s.p[0] * s.count + h.p[0]) / (s.count + 1), (s.p[1] * s.count + h.p[1]) / (s.count + 1)];
      s.count++;
      if (!s.m.includes(mode)) s.m.push(mode);
      return near.i;
    }
    const i = stops.push({ id: "", n: h.n || "Haltestelle ohne Namen", p: h.p, m: [mode], l: [], count: 1 }) - 1;
    (byName.get(key) ?? byName.set(key, []).get(key)!).push(i);
    return i;
  };

  const lines: Line[] = [], pool: P[][] = [], poolIndex = new Map<number, number>(), unknown = new Set<string>(), keys = new Set<string>();
  for (const group of groups.values()) {
    const variants = group.map((i) => routes[i]).sort((a, b) => (b.members?.length ?? 0) - (a.members?.length ?? 0));
    const own = group.slice().sort((a, b) => allHalts[b].length - allHalts[a].length).flatMap((i) => allHalts[i]);
    const first = variants[0].tags!;
    const middle = own[own.length >> 1]?.p ?? linePoints(ways.get((variants[0].members ?? []).find((m) => ways.has(m.ref))?.ref ?? -1)?.geometry)[0];
    const country = middle ? countryAt(middle) : null;
    const votes = variants.map((v) => classify(v.tags!, country));
    const mode = votes.slice().sort((a, b) => votes.filter((v) => v === b).length - votes.filter((v) => v === a).length)[0];
    const label = first.ref || first.name || "";
    if (mode === null) { if (own.some((h) => inArea(h.p))) unknown.add(label || "ohne Nummer"); continue; }
    const wanted = modes.includes(mode);
    if (!wanted && mode !== "metro") continue;
    const inside = own.filter((h) => inArea(h.p));
    if (wanted && !inside.length) continue;
    let key = lineKey(first) ?? `${first.route}|#${variants[0].id}`;
    if (keys.has(key)) key += `|#${variants[0].id}`;
    keys.add(key);
    const line: Line = { k: key, m: mode, r: first.ref ?? "", n: first.from && first.to ? `${first.from} – ${first.to}` : first.name ?? "", c: null, s: [], w: [] };
    const colour = [...variants, ...masters.filter((m) => m.members?.some((x) => variants.some((v) => v.id === x.ref)))].map((v) => v.tags?.colour ?? "").find((c) => /^#[0-9a-f]{6}$/i.test(c));
    line.c = colour?.toLowerCase() ?? null;
    if (wanted) {
      const urban = mode === "tram" || mode === "metro";
      for (const h of inside) {
        if (!h.n && TRANSIT[mode].rail) h.n = stations.filter((s) => s.urban === urban).map((s) => ({ s, d: metres(s.p, h.p) })).filter((x) => x.d <= 350).sort((a, b) => a.d - b.d)[0]?.s.n ?? "";
        const i = addStop(h, mode);
        if (!line.s.includes(i)) { line.s.push(i); stops[i].l.push(lines.length); }
      }
    }
    for (const v of variants) for (const m of v.members ?? []) {
      if (m.type !== "way" || m.role.includes("platform") || !ways.has(m.ref)) continue;
      if (!poolIndex.has(m.ref)) {
        const pts = linePoints(ways.get(m.ref)!.geometry);
        if (pts.length < 2) continue;
        poolIndex.set(m.ref, pool.push(simplify(pts, 8).map(round5)) - 1);
      }
      const i = poolIndex.get(m.ref)!;
      if (!line.w.includes(i)) line.w.push(i);
    }
    lines.push(line);
  }
  // Kennung aus Name und Lage, damit Ausschlüsse ein erneutes Laden überstehen.
  const out: Stop[] = stops.map(({ count: _, ...s }) => ({ ...s, p: round5(s.p), id: `${norm(s.n).slice(0, 20)}${Math.round(s.p[0] * 200)}_${Math.round(s.p[1] * 200)}` }));
  const ids = new Map<string, number>();
  out.forEach((s) => { const k = ids.get(s.id) ?? 0; ids.set(s.id, k + 1); if (k) s.id += `_${k}`; });
  return { stops: out, lines, ways: pool, unknown: [...unknown] };
}

// ------------------------------------------------------------------ Orte

export function buildPlaces(els: El[], area: Multi, stops: Stop[]): Poi[] {
  const out: Poi[] = [], seen = new Set<string>();
  const cities: { poi: Poi; people: number }[] = [];
  for (const e of els) {
    const t = e.tags ?? {}, lon = e.lon ?? e.center?.lon, lat = e.lat ?? e.center?.lat;
    if (lon === undefined || lat === undefined || !t.name) continue;
    const p = round5([lon, lat]);
    if (!contains(area, p)) continue;
    const id = `${e.type[0]}${e.id}`;
    if (t.place) {
      const people = parseInt((t.population ?? "").replace(/\D/g, ""), 10);
      if (people) cities.push({ poi: { id, k: "stadt", n: t.name, p }, people });
      continue;
    }
    for (const [k, kind] of Object.entries(PLACES)) {
      if (k === "stadt" || !(k === "bahnhof" ? /^(station|halt)$/.test(t.railway ?? "") : kind.tags.every(([key, v]) => (v ? t[key] === v : key in t)))) continue;
      if (k === "konsulat" && /honorar|honorary/i.test(`${t.name} ${t.consulate ?? ""}`)) continue;
      // Eingang und Gebäude sind oft beide eingetragen. Ein Raster von rund 300 m fasst sie zusammen.
      const spot = (x: number, y: number) => `${k}|${t.name.toLowerCase()}|${Math.round(p[0] * 240) + x}|${Math.round(p[1] * 370) + y}`;
      if ([-1, 0, 1].some((x) => [-1, 0, 1].some((y) => seen.has(spot(x, y))))) continue;
      seen.add(spot(0, 0));
      out.push({ id, k, n: t.name, p });
    }
  }
  // Auch U-Bahn- und Stadtbahnhalte zählen als Bahnhaltestelle.
  const known = out.filter((o) => o.k === "bahnhof");
  for (const s of stops) if (s.m.some((m) => TRANSIT[m]?.rail) && !known.some((o) => metres(o.p, s.p) < 150)) out.push({ id: `s${s.id}`, k: "bahnhof", n: s.n, p: s.p });
  const top = cities.sort((a, b) => b.people - a.people);
  if (top.length >= 10) out.push(...top.slice(0, 10).map((c) => c.poi));
  return out;
}

// ------------------------------------------------------------------ Grenzen und Wasser

/** Teile einer Linie, die im Gebiet liegen. 60 m Spielraum, weil Gebietsgrenze und Verwaltungsgrenze oft dieselbe sind. */
function linesIn(area: Multi, lines: P[][], tolerance: number): P[][] {
  const box = grow(boxOf(area), 60), out: P[][] = [];
  for (const line of lines) {
    let part: P[] = [];
    const l = simplify(line, tolerance);
    for (let i = 1; i < l.length; i++) {
      const mid: P = [(l[i - 1][0] + l[i][0]) / 2, (l[i - 1][1] + l[i][1]) / 2];
      const ok = mid[0] > box[0] && mid[0] < box[2] && mid[1] > box[1] && mid[1] < box[3] && (contains(area, mid) || distanceTo(area, mid) < 60 + tolerance);
      if (ok) part.push(...(part.length ? [l[i]] : [l[i - 1], l[i]]));
      else if (part.length) { out.push(part.map(round5)); part = []; }
    }
    if (part.length) out.push(part.map(round5));
  }
  return out;
}

export function buildAdmin(els: El[], area: Multi, tolerance: number) {
  const ways = new Map(els.filter((e) => e.type === "way").map((e) => [e.id, simplify(linePoints(e.geometry), tolerance)]));
  const levels = new Map<number, { units: Unit[]; lines: P[][] }>();
  const box = boxOf(area);
  for (const r of els) {
    if (r.type !== "relation") continue;
    const level = Number(r.tags?.admin_level);
    const own = (r.members ?? []).filter((m) => m.type === "way" && ways.has(m.ref));
    const ring = (role: RegExp) => rings(own.filter((m) => role.test(m.role)).map((m) => ways.get(m.ref)!).filter((w) => w.length > 1));
    const shape = subtract(union(ring(/^(outer|)$/).map((x) => [x])), ring(/^inner$/).map((x) => [x]));
    if (!shape.length) continue;
    const b = boxOf(shape);
    if (b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1]) continue;
    const g = intersect(shape, area).filter((p) => squareKm([p]) > 0.002);
    // Schmale Reste entstehen, wo Nachbargrenzen nicht exakt aufeinanderliegen.
    if (squareKm(g) < 0.02) continue;
    const entry = levels.get(level) ?? levels.set(level, { units: [], lines: [] }).get(level)!;
    entry.units.push({ id: `r${r.id}`, n: r.tags?.name ?? "ohne Namen", g });
    entry.lines.push(...own.filter((m) => !/^(subarea|admin_centre|label)$/.test(m.role)).map((m) => ways.get(m.ref)!));
  }
  return levels;
}

/**
 * Welche OSM-Ebenen die vier Verwaltungsebenen sind. In Deutschland: Bundesland, Kreis, Gemeinde, Stadtbezirk.
 * Im Expert Mode ist die erste Ebene die größte, die das Spielgebiet überhaupt teilt.
 */
export function pickLevels(own: number[], mode: Mode, counts: Map<number, number>): number[] {
  const standard = [4, 6, 8, 9];
  const splitting = [...counts].filter(([, n]) => n > 1).map(([l]) => l).sort((a, b) => a - b);
  const auto = mode === "expert" && splitting.length ? [0, 1, 2, 3].map((i) => splitting[i] ?? 0) : standard;
  return own.map((l, i) => l || auto[i]);
}

export function buildWater(els: El[], area: Multi, tolerance: number) {
  const water: P[][] = [], coast: P[][] = [], hsr: P[][] = [], intl: P[][] = [];
  const wet: Multi = [];
  for (const e of els) {
    const t = e.tags ?? {};
    if (t.natural === "water") {
      const parts = e.type === "way" ? pieces(e.geometry) : (e.members ?? []).filter((m) => m.type === "way").flatMap((m) => pieces(m.geometry));
      if (t.name && !/pool|basin|wastewater/.test(t.water ?? "")) water.push(...parts);
      if (/^(river|canal|harbour|dock|lagoon|strait|oxbow|riverbank)$/.test(t.water ?? "") || t.waterway === "riverbank") {
        const outer = e.type === "way" ? parts : (e.members ?? []).filter((m) => m.role !== "inner").flatMap((m) => pieces(m.geometry));
        const inner = e.type === "way" ? [] : (e.members ?? []).filter((m) => m.role === "inner").flatMap((m) => pieces(m.geometry));
        wet.push(...subtract(union(rings(outer).map((r) => [r])), rings(inner).map((r) => [r])));
      }
    } else if (t.waterway) water.push(...pieces(e.geometry));
    else if (t.natural === "coastline") coast.push(...pieces(e.geometry));
    else if (t.highspeed) hsr.push(...pieces(e.geometry));
    else if (t.boundary) intl.push(...pieces(e.geometry));
  }
  // Fünf Meter Zugabe schließen die Fugen zwischen benachbarten Flussflächen.
  const land = subtract(area, intersect(inflate(simplifyMulti(union(wet), Math.min(tolerance, 8)), 5), area)).filter((p) => squareKm([p]) > 0.005);
  return {
    borders: { water: linesIn(area, water, tolerance), coast: linesIn(area, coast, tolerance), hsr: linesIn(area, hsr, tolerance), intl: linesIn(area, intl, tolerance) },
    land: simplifyMulti(land, tolerance).map((p) => p.map((r) => r.map(round5))),
  };
}

export function buildCountries(els: El[], own: Set<string>): { n: string; e?: string; w: P[][] }[] {
  const ways = new Map(els.filter((e) => e.type === "way").map((e) => [e.id, simplify(linePoints(e.geometry), 60).map(round5)]));
  return els.filter((e) => e.type === "relation" && !own.has(e.tags?.["ISO3166-1"] ?? e.tags?.["ISO3166-1:alpha2"] ?? ""))
    .map((r) => ({ n: r.tags?.["name:de"] ?? r.tags?.name ?? "?", e: r.tags?.["name:en"], w: (r.members ?? []).map((m) => ways.get(m.ref)).filter((w): w is P[] => !!w && w.length > 1) }))
    .filter((c) => c.w.length);
}

// ------------------------------------------------------------------ Alles zusammen

export interface LoadOptions { area: Multi; modes: string[]; mode: Mode; size: Size; levels: number[] }
export type Progress = (label: string, step: number, of: number) => void;

let countriesCache: { code: string; g: Multi; b: Box }[] | null = null;
export async function countryFinder(base = "./data/countries.json"): Promise<(p: P) => string | null> {
  if (!countriesCache) {
    const list = await (await fetch(base)).json();
    countriesCache = list.features.map((f: any) => { const g = polygons(f.geometry); return { code: f.properties.code, g, b: boxOf(g) }; });
  }
  return (p) => countriesCache!.find((c) => p[0] >= c.b[0] && p[0] <= c.b[2] && p[1] >= c.b[1] && p[1] <= c.b[3] && contains(c.g, p))?.code ?? null;
}

export async function loadTransit(area: Multi, modes: string[], metro = false) {
  const box = boxOf(area), countryAt = await countryFinder();
  const isRail = (m: string) => TRANSIT[m].rail;
  // Den Verlauf der Buslinien braucht keine Frage, und er wäre um ein Vielfaches größer als alles andere.
  const rail = modes.filter(isRail), road = modes.filter((m) => !isRail(m));
  const els: El[] = [];
  if (rail.length || metro) els.push(...await overpass(transitQuery(box, rail, true, metro), box));
  if (road.length) els.push(...await overpass(transitQuery(box, road, false, false), box));
  const unique = new Map(els.map((e) => [`${e.type}${e.id}`, e]));
  return buildTransit([...unique.values()], area, modes, countryAt);
}

export async function loadAll(o: LoadOptions, progress: Progress): Promise<GameData> {
  const box = boxOf(o.area), km2 = squareKm(o.area), expert = o.mode === "expert";
  const tolerance = km2 < 1500 ? 10 : km2 < 10000 ? 30 : 80;
  const steps = expert ? 5 : 4;
  const missing: string[] = [];
  const attempt = async <T>(label: string, step: number, job: () => Promise<T>, fallback: T): Promise<T> => {
    progress(tx(label), step, steps);
    try { return await job(); } catch (e) { console.warn(label, e); missing.push(label); return fallback; }
  };
  progress(tx("Haltestellen und Linien"), 1, steps);
  // Ohne Haltestellen gibt es kein Spiel, hier darf also nichts still fehlen.
  const transit = await loadTransit(o.area, o.modes, o.mode === "base" && o.size === "L");
  if (!transit.stops.length) throw new Error(tx("Für diese Verkehrsmittel gibt es im Spielgebiet keine Haltestellen. Prüfe Gebiet und Auswahl."));
  const pois = await attempt("Orte", 2, async () => buildPlaces(await overpass(placesQuery(box, expert), box), o.area, transit.stops), [] as Poi[]);
  const wanted = [...new Set([...o.levels.filter(Boolean), 4, 5, 6, ...(km2 < 12000 ? [7, 8] : []), ...(km2 < 4000 ? [9, 10] : [])])].sort((a, b) => a - b);
  const levels = await attempt("Verwaltungsgrenzen", 3, async () => buildAdmin(await overpass(adminQuery(box, wanted), box), o.area, tolerance), new Map() as ReturnType<typeof buildAdmin>);
  if (levels.size && wanted.some((l) => !levels.has(l))) {
    await attempt("Verwaltungsgrenzen rund um das Gebiet", 3, async () => {
      const at = innerPoint(o.area);
      for (const e of await overpass(aroundQuery(at), box)) {
        const level = Number(e.tags?.admin_level);
        if (wanted.includes(level) && !levels.has(level)) levels.set(level, { units: [{ id: `r${e.id}`, n: e.tags?.name ?? "ohne Namen", g: o.area }], lines: [] });
      }
    }, undefined);
  }
  const chosen = pickLevels(o.levels, o.mode, new Map([...levels].map(([l, v]) => [l, v.units.length])));
  const admin = chosen.map((level) => ({ level, units: unitsAt(levels, level) }));
  const empty = { borders: { water: [], coast: [], hsr: [], intl: [] } as Record<string, P[][]>, land: [] as Multi };
  const water = await attempt("Gewässer, Küste und Schnellfahrstrecken", 4, async () => buildWater(await overpass(waterQuery(box, km2 > 5000), box), o.area, tolerance), empty);
  const lines = (i: number) => linesIn(o.area, [...new Set(levels.get(chosen[i])?.lines ?? [])], tolerance);
  let countries: GameData["countries"] = [];
  if (expert) countries = await attempt("Nachbarländer", 5, () => loadCountries(o.area), []);
  return {
    v: 1, at: Date.now(), ...transit, pois, admin, land: water.land, countries, missing,
    borders: { ...water.borders, admin1: lines(0), admin2: lines(1) },
  };
}

/** Einheiten einer Ebene. Kreisfreie Städte sind keine Gemeinde, deshalb füllt die nächsthöhere Ebene die Lücken. */
export function unitsAt(levels: Map<number, { units: Unit[] }>, level: number): Unit[] {
  const units = [...(levels.get(level)?.units ?? [])];
  if (!level || level > 8) return units;
  let covered = units.flatMap((u) => u.g);
  for (const above of [...levels.keys()].filter((l) => l < level && l >= 6).sort((a, b) => b - a)) {
    for (const u of levels.get(above)!.units) {
      const rest = covered.length ? subtract(u.g, union(covered)) : u.g;
      if (squareKm(rest) > 0.5 * squareKm(u.g)) { units.push({ ...u, g: rest }); covered = [...covered, ...rest]; }
    }
  }
  return units;
}

async function loadCountries(area: Multi): Promise<GameData["countries"]> {
  const at = await countryFinder(), box = boxOf(area);
  const corners: P[] = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]], [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]];
  const own = new Set(corners.filter((c) => contains(area, c)).map(at).filter((c): c is string => !!c));
  if (!own.size) { const c = at(area[0][0][0]); if (c) own.add(c); }
  for (const km of [100, 300, 800]) {
    const wide = grow(box, km * 1000);
    const els = await overpass(`${head}rel["boundary"="administrative"]["admin_level"="2"]["ISO3166-1"]${bb(wide)}->.c;.c out body;way(r.c)["maritime"!="yes"]${bb(wide)};out geom;`, wide);
    const list = buildCountries(els, own);
    // Weiter suchen, bis klar ist, dass kein anderes Land näher liegt als das gefundene.
    if (list.length > 1 || (list.length && km >= 300)) return list;
  }
  return [];
}

export const areaFromBox = (b: Box): Multi => [boxPoly(b)];
