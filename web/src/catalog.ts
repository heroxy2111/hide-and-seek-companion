/** Fragenbuch beider Spielmodi. Quelle sind die Regelwerke; der Server liest dieselbe Liste als JSON. */

import { number, tx } from "./i18n.ts";
export type Mode = "base" | "expert";
export type Size = "S" | "M" | "L";
export type Category = "matching" | "measuring" | "radar" | "thermometer" | "tentacle" | "photo" | "weather";

export type Tool =
  | { t: "radar"; m: number | null }
  | { t: "thermometer"; m: number }
  | { t: "nearest"; kinds: string[] }
  | { t: "closer"; kinds: string[] }
  | { t: "closerLine"; layer: LineLayer }
  | { t: "seaLevel" }
  | { t: "line" }
  | { t: "nameLength" }
  | { t: "street" }
  | { t: "admin"; level: 1 | 2 | 3 | 4 }
  | { t: "country" }
  | { t: "sea" }
  | { t: "ownArea" }
  | { t: "landmass" }
  | { t: "degree"; lat: boolean }
  | { t: "band" }
  | { t: "tentacle"; kinds: string[]; m: number }
  | { t: "metro"; m: number }
  | { t: "photo" }
  | { t: "weather"; v: WeatherVar };

export type LineLayer = "hsr" | "intl" | "admin1" | "admin2" | "water" | "coast";
export type WeatherVar = "temp" | "wind" | "aqi" | "rain" | "hum";

export interface Question {
  id: string;
  cat: Category;
  label: string;
  /** Was laut Regeln dabei gilt, in ein bis drei Sätzen */
  help?: string;
  tool: Tool;
  /** Spielgrößen, in denen es die Frage gibt */
  base?: string;
  expert?: string;
}

export const CATEGORIES: Record<Category, { label: string; ask: string; yes: string; no: string }> = {
  matching: { label: tx("Zuordnung"), ask: tx("Ist dein nächstes … dasselbe wie meins?"), yes: tx("Ja"), no: tx("Nein") },
  measuring: { label: tx("Messen"), ask: tx("Bist du näher an … als ich?"), yes: tx("Näher dran"), no: tx("Weiter weg") },
  radar: { label: "Radar", ask: tx("Bist du im Umkreis von … um mich?"), yes: tx("Ja"), no: tx("Nein") },
  thermometer: { label: "Thermometer", ask: tx("Bin ich nach … heißer oder kälter?"), yes: tx("Heißer"), no: tx("Kälter") },
  tentacle: { label: tx("Tentakel"), ask: tx("Welchem … in meiner Reichweite bist du am nächsten?"), yes: "", no: tx("Außer Reichweite") },
  photo: { label: tx("Foto"), ask: tx("Schick mir ein Foto von …"), yes: tx("Foto geschickt"), no: "" },
  weather: { label: tx("Wetter"), ask: tx("Ist dein … höher oder niedriger als mein …?"), yes: tx("Höher"), no: tx("Niedriger") },
};

const ICON = tx("Gemessen wird bis zum Punkt auf der Karte. Orte außerhalb des Spielgebiets zählen nicht.");
const GOLF = tx("Nur Plätze im Freien. Minigolf und Driving Ranges zählen nicht. ") + ICON;
const PLACES: [string, string][] = [
  ["freizeitpark", tx("Freizeitpark")], ["zoo", tx("Zoo")], ["aquarium", tx("Aquarium")], ["golf", tx("Golfplatz")],
  ["museum", tx("Museum")], ["kino", tx("Kino")], ["krankenhaus", tx("Krankenhaus")], ["bibliothek", tx("Bibliothek")], ["konsulat", tx("Konsulat")],
];
const out: Question[] = [];
const add = (cat: Category, id: string, label: string, tool: Tool, sizes: { base?: string; expert?: string }, help?: string) =>
  out.push({ id: `${cat}-${id}`, cat, label, tool, help, ...sizes });
const ALL = { base: "SML", expert: "SML" };
const BASE = { base: "SML" };
const EXPERT = { expert: "SML" };

add("matching", "flughafen", tx("Verkehrsflughafen"), { t: "nearest", kinds: ["flughafen"] }, ALL, tx("Nur Flughäfen mit Linienflügen. ") + ICON);
add("matching", "linie", tx("Verkehrslinie"), { t: "line" }, ALL, tx("Ihr müsst gerade im fahrenden Verkehrsmittel sitzen. Ja heißt: Es hält an der Haltestelle der Versteckzone. Im Expert Mode zählen bereits passierte Halte nicht."));
add("matching", "namenslaenge", tx("Länge des Haltestellennamens"), { t: "nameLength" }, BASE, tx("Leerzeichen und Bindestriche zählen mit."));
add("matching", "strasse", tx("Straße oder Weg"), { t: "street" }, BASE, tx("Eine Straße endet, wo sie anders heißt. Wege ohne Namen reichen von Kreuzung zu Kreuzung."));
for (const level of [1, 2, 3, 4] as const) {
  add("matching", `ebene-${level}`, tx("{0}. Verwaltungsebene", level), { t: "admin", level }, ALL, tx("Es zählt die Einheit, in der ihr gerade seid."));
}
add("matching", "grossstadt", tx("Großstadt"), { t: "nearest", kinds: ["stadt"] }, EXPERT, tx("Die zehn Städte mit den meisten Einwohnern im Spielgebiet. Gibt es weniger als zehn, ist die Frage nicht erlaubt."));
add("matching", "ausland", tx("Ausland"), { t: "country" }, EXPERT, tx("Gemessen wird bis zur nächsten Land- oder Flussgrenze, auch außerhalb des Spielgebiets."));
add("matching", "laengengrad", tx("Längengrad"), { t: "degree", lat: false }, EXPERT, tx("Ohne Rundung. In kleinen und mittleren Spielen muss auch die erste Nachkommastelle gleich sein."));
add("matching", "breitengrad", tx("Breitengrad"), { t: "degree", lat: true }, EXPERT, tx("Ohne Rundung. In kleinen und mittleren Spielen muss auch die erste Nachkommastelle gleich sein."));
add("matching", "oekoregion", tx("Terrestrische Ökoregion"), { t: "ownArea" }, EXPERT, tx("WWF-Ökoregionen von 2017. Zeichnet eure Region auf der Karte ein."));
add("matching", "meer", tx("Großes äußeres Gewässer"), { t: "sea" }, EXPERT, tx("Meeresgebiete nach IHO, vereinfachte Grenzen. Für eigene Einteilungen könnt ihr stattdessen ein Gebiet zeichnen."));
add("matching", "hoehenband", tx("Höhenband"), { t: "band" }, EXPERT, tx("30 % über und unter eurer Höhe."));
add("matching", "berg", tx("Berg"), { t: "nearest", kinds: ["berg"] }, BASE, ICON);
add("matching", "landmasse", tx("Landmasse"), { t: "landmass" }, ALL, tx("Land, das kein Wasserweg teilt. Liegt das Versteck auf einer Insel in eurer Landmasse, zählt das als gleich."));
add("matching", "park", tx("Park"), { t: "nearest", kinds: ["park"] }, ALL, ICON);
for (const [id, label] of PLACES) {
  if (id === "zoo" || id === "aquarium" || id === "konsulat") {
    add("matching", id, label, { t: "nearest", kinds: [id] }, BASE, id === "konsulat" ? tx("Ohne Honorarkonsulate. ") + ICON : ICON);
  } else add("matching", id, label, { t: "nearest", kinds: [id] }, ALL, id === "golf" ? GOLF : ICON);
}
add("matching", "zoo-aquarium", tx("Zoo oder Aquarium"), { t: "nearest", kinds: ["zoo", "aquarium"] }, EXPERT, ICON);

add("measuring", "flughafen", tx("Verkehrsflughafen"), { t: "closer", kinds: ["flughafen"] }, BASE, ICON);
add("measuring", "schnellfahrstrecke", tx("Schnellfahrstrecke"), { t: "closerLine", layer: "hsr" }, BASE, tx("Strecken, die in OpenStreetMap als Schnellfahrstrecke eingetragen sind."));
add("measuring", "bahnhof", tx("Bahnhaltestelle"), { t: "closer", kinds: ["bahnhof"] }, BASE, tx("Bahnhöfe, U-Bahn und Stadtbahn."));
add("measuring", "staatsgrenze", tx("Staatsgrenze"), { t: "closerLine", layer: "intl" }, BASE, tx("Nur Grenzen im Spielgebiet."));
add("measuring", "grenze-1", tx("Grenze der 1. Verwaltungsebene"), { t: "closerLine", layer: "admin1" }, BASE);
add("measuring", "grenze-2", tx("Grenze der 2. Verwaltungsebene"), { t: "closerLine", layer: "admin2" }, BASE);
add("measuring", "meereshoehe", tx("Meereshöhe"), { t: "seaLevel" }, BASE, tx("Verglichen wird die Höhe über dem Meer."));
add("measuring", "gewaesser", tx("Gewässer"), { t: "closerLine", layer: "water" }, BASE, tx("Jedes Gewässer mit Namen, außer Schwimmbecken. Bäche zählen hier nicht mit."));
add("measuring", "kueste", tx("Küste"), { t: "closerLine", layer: "coast" }, BASE);
add("measuring", "berg", tx("Berg"), { t: "closer", kinds: ["berg"] }, BASE, ICON);
add("measuring", "park", tx("Park"), { t: "closer", kinds: ["park"] }, BASE, ICON);
for (const [id, label] of PLACES) add("measuring", id, label, { t: "closer", kinds: [id] }, BASE, id === "golf" ? GOLF : ICON);

const km = (m: number) => (m < 1000 ? `${m} m` : `${m / 1000} km`);
const RADAR = tx("Es zählt der Standort im Moment der Antwort, nicht die Versteckzone.");
for (const [m, base, expert] of [
  [500, "SML", "SML"], [1000, "SML", "SM"], [2000, "SML", "SM"], [5000, "SML", "SM"], [10000, "SML", "SML"],
  [15000, "SML", "L"], [40000, "SML", "L"], [80000, "SML", "L"], [160000, "SML", ""],
] as const) add("radar", String(m), km(m), { t: "radar", m }, { base, expert }, RADAR);
add("radar", "frei", tx("Freie Entfernung"), { t: "radar", m: null }, BASE, RADAR);

for (const [m, base, expert] of [
  [1000, "SML", ""], [3000, "", "SML"], [5000, "SML", ""], [10000, "", "SML"], [15000, "ML", "ML"], [40000, "", "L"], [75000, "L", ""], [80000, "", "L"],
] as const) add("thermometer", String(m), km(m), { t: "thermometer", m }, { base, expert }, tx("Gemessen wird Luftlinie vom Start. Solange das Thermometer läuft, sind keine anderen Fragen möglich."));

for (const [id, label] of [["museum", tx("Museen")], ["bibliothek", tx("Bibliotheken")], ["kino", tx("Kinos")], ["krankenhaus", tx("Krankenhäuser")]]) {
  add("tentacle", id, tx("{0} im Umkreis von 2 km", label), { t: "tentacle", kinds: [id], m: 2000 }, { base: "ML" }, ICON);
}
add("tentacle", "metro", tx("U-Bahn-Linien im Umkreis von 25 km"), { t: "metro", m: 25000 }, { base: "L" });
for (const [id, label] of [["zoo", tx("Zoos")], ["aquarium", tx("Aquarien")], ["freizeitpark", tx("Freizeitparks")]]) {
  add("tentacle", id, tx("{0} im Umkreis von 25 km", label), { t: "tentacle", kinds: [id], m: 25000 }, { base: "L" }, ICON);
}

const STATION = tx("Direkt vor einem Eingang der Haltestelle. Dach und beide Seiten müssen zu sehen sein, die Oberkante im oberen Drittel.");
const photo = (id: string, label: string, sizes: { base?: string; expert?: string }, help: string) => add("photo", id, label, { t: "photo" }, sizes, help);
photo("gebaeude", tx("Gebäude, von der Haltestelle sichtbar"), ALL, STATION);
photo("breiteste", tx("Breiteste Straße"), { base: "SML", expert: "ML" }, tx("Beide Straßenseiten müssen zu sehen sein. Im Expert Mode quer zur Straße, auf Augenhöhe und mit 0,5x, falls vorhanden."));
photo("baum", tx("Baum"), BASE, tx("Der ganze Baum muss zu sehen sein."));
photo("bauwerk", tx("Höchstes Bauwerk in deiner Sichtlinie"), ALL, tx("Aus deiner Perspektive am höchsten. Spitze im oberen Drittel, beide Seiten sichtbar."));
photo("selfie", tx("Du selbst"), BASE, tx("Selfie, Handy senkrecht, Arm ausgestreckt, ohne Zoom."));
photo("himmel", tx("Himmel"), BASE, tx("Handy auf den Boden legen und ohne Zoom gerade nach oben fotografieren."));
photo("hoechstes", tx("Höchstes Gebäude, von der Haltestelle sichtbar"), { base: "ML" }, tx("Aus deiner Perspektive am höchsten. ") + STATION);
photo("nachgezeichnet", tx("Nächste Straße nachgezeichnet"), { base: "ML" }, tx("Von Kreuzung zu Kreuzung. Die Straße muss in der Karten-App zu sehen sein."));
photo("zwei-gebaeude", tx("Zwei Gebäude"), { base: "ML" }, tx("Unterer Teil und bis zu vier Stockwerke."));
photo("restaurant", tx("Restaurant von innen"), { base: "ML" }, tx("Von außen durchs Fenster, ohne Zoom."));
photo("park", tx("Park"), { base: "ML" }, tx("Ohne Zoom, Handy senkrecht, 2 m Abstand zu Hindernissen."));
photo("supermarkt", tx("Gang im Supermarkt"), { base: "ML" }, tx("Vom Ende des Gangs, ohne Zoom."));
photo("gotteshaus", tx("Gotteshaus"), { base: "ML" }, tx("Ein Ausschnitt von 2 × 2 m mit drei eindeutigen Merkmalen."));
photo("gleis", tx("Bahnsteig"), { base: "ML" }, tx("Ein Ausschnitt von 2 × 2 m mit drei eindeutigen Merkmalen."));
photo("strassen-km", tx("1 km Straßen nachgezeichnet"), { base: "L" }, tx("Durchgehend, fünf Abbiegungen, nicht doppelt, Norden oben."));
photo("berg", tx("Höchster Berg, von der Haltestelle sichtbar"), { base: "L", expert: "L" }, tx("Höchstens 3x-Zoom, Gipfel im oberen Drittel."));
photo("gewaesser", tx("Größtes Gewässer deiner Zone"), { base: "L" }, tx("Höchstens 3x-Zoom. Beide Ufer oder der Horizont müssen zu sehen sein."));
photo("fuenf-gebaeude", tx("Fünf Gebäude"), { base: "L" }, tx("Unterer Teil und bis zu vier Stockwerke."));
photo("zufall", tx("Zufälliger Ort"), EXPERT, tx("Richtung, Entfernung und Blickrichtung werden ausgewürfelt. Geh zum nächsten zugänglichen Punkt und fotografiere auf Augenhöhe mit 1x."));
photo("drei-baeume", tx("Die drei nächsten Bäume"), EXPERT, tx("Von der Haltestelle aus. Drei einzelne Fotos sind erlaubt."));
photo("naechste-strasse", tx("Nächstgelegene Straße"), EXPERT, tx("Die Straße, der du beim Antworten am nächsten bist. Beide Seiten, so gut es geht."));
photo("selfie-vorne", tx("Selfie von vorne"), EXPERT, tx("Handy senkrecht, Arm ausgestreckt, ohne Zoom."));
photo("selfie-oben", tx("Selfie von oben"), EXPERT, tx("Handy direkt über dir, parallel zum Boden."));
photo("selfie-unten", tx("Selfie von unten"), EXPERT, tx("Handy unter dir, parallel zum Boden. Du füllst höchstens 25 % des Bildes."));
photo("zeitraffer", tx("Zeitraffer des Himmels"), EXPERT, tx("5 Minuten, mindestens 75 % Himmel, 0,5x falls vorhanden. Darf nicht vorher aufgenommen sein."));
photo("hoechstes-3", tx("Höchstes Gebäude über drei Stockwerke"), EXPERT, tx("Ohne ein solches Gebäude gilt: nicht beantwortbar. ") + STATION);
photo("bahnsteig", tx("Bahnsteig deiner Haltestelle"), { expert: "ML" }, tx("Höchstens 7,5 m von der Mitte des Bahnsteigs, Rücken zum Gleis, 2x-Zoom."));
photo("kreisverkehr", tx("Kreisverkehr"), { expert: "ML" }, tx("Vom Rand zur Mitte, Handy senkrecht."));
photo("kueste", tx("Küste"), { expert: "ML" }, tx("Möglichst mit Horizont und der Linie, an der Wasser auf Land trifft."));
photo("binnengewaesser", tx("Größtes Binnengewässer"), { expert: "ML" }, tx("Höchstens 3x-Zoom. Beide Ufer an der breitesten Stelle deiner Zone oder der Horizont."));
photo("drei-gebaeude", tx("Drei Gebäude, von der Haltestelle sichtbar"), { expert: "ML" }, tx("Ein Foto vom Eingang, unterer Teil und bis zu vier Stockwerke."));
photo("innen", tx("Inneres deiner Haltestelle"), { expert: "L" }, tx("Der größte Innenraum, so viel wie möglich."));
photo("sportplatz", tx("Sportplatz"), { expert: "L" }, tx("Vom Rand in Richtung Mitte."));
photo("schienenhalte", tx("Jede Schienenhaltestelle deiner Zone"), { expert: "L" }, tx("Je ein Eingang, ohne deine eigene Haltestelle."));

const WEATHER = tx("Bei gleichem Wert darf das Versteck-Team wählen. Alle nutzen dieselben Werte von Open-Meteo.");
for (const [id, v, label] of [["temperatur", "temp", tx("Temperatur")], ["wind", "wind", tx("Windgeschwindigkeit")], ["luft", "aqi", tx("Luftqualität")], ["regen", "rain", tx("Regenwahrscheinlichkeit")], ["feuchte", "hum", tx("Luftfeuchtigkeit")]] as const) {
  add("weather", id, label, { t: "weather", v }, EXPERT, WEATHER + (v === "rain" ? tx(" Es zählt der ganze heutige Tag.") : ""));
}

export const QUESTIONS: Question[] = out;
export const byId = new Map(out.map((q) => [q.id, q]));
export const available = (mode: Mode, size: Size) => out.filter((q) => (q[mode] ?? "").includes(size));

/** Wartezeiten und Maße je Spielgröße, in Minuten und Metern */
export const SIZES: Record<Size, { label: string; hiding: number; zone: number; photo: number; move: number }> = {
  S: { label: tx("Klein"), hiding: 30, zone: 500, photo: 10, move: 10 },
  M: { label: tx("Mittel"), hiding: 60, zone: 500, photo: 10, move: 20 },
  L: { label: tx("Groß"), hiding: 180, zone: 1000, photo: 20, move: 60 },
};

export const spanText = (hours: number) => (hours < 48 ? tx("{0} Stunden", number(hours, 1)) : tx("{0} Tage", number(hours / 24, 1)));

/** Vorschlag nach den Tabellen im Regelwerk: Fläche, Haltestellen und Dauer zählen gleich viel, soweit sie feststehen. */
export function suggestSize(km2: number, hours: number | null, stations: number | null): { size: Size; votes: [string, Size][] } {
  const pick = (v: number, a: number, b: number): Size => (v < a ? "S" : v < b ? "M" : "L");
  const votes: [string, Size][] = [[`${number(Math.round(km2))} km²`, pick(km2, 250, 2500)]];
  if (hours !== null) votes.push([spanText(hours), pick(hours, 8.01, 36)]);
  if (stations !== null) votes.push([tx("{0} Haltestellen", number(stations)), pick(stations, 100, 500)]);
  const mean = votes.reduce((s, [, v]) => s + "SML".indexOf(v), 0) / votes.length;
  return { size: "SML"[Math.round(mean)] as Size, votes };
}
