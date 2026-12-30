/** Ein Spielgebiet aus mehreren Teilen: Orte, Kreise und Zeichnungen verschmelzen der Reihe nach zu einer Fläche. */
import { type Multi, inflate, intersect, subtract, union } from "./geo";

export interface Part { name: string; cut: boolean; g: Multi }

/** Gemeinsame Grenzen kommen einzeln vereinfacht aus OpenStreetMap und klaffen dann um einige Meter. */
const GAP = 15;
function add(a: Multi, b: Multi): Multi {
  if (!a.length) return union(b);
  return union([...a, ...b, ...intersect(inflate(a, GAP), inflate(b, GAP))]);
}

export const merge = (parts: Part[]): Multi => parts.reduce<Multi>((sum, p) => (!p.cut ? add(sum, p.g) : sum.length ? subtract(sum, p.g) : sum), []);

/** Nimmt einen Teil heraus. Abzüge, vor denen nichts mehr steht, fallen mit weg. */
export function without(parts: Part[], i: number): Part[] {
  const rest = parts.filter((_, k) => k !== i), first = rest.findIndex((p) => !p.cut);
  return first < 0 ? [] : rest.slice(first);
}

function list(names: string[], most: number): string {
  if (names.length < 2) return names.join("");
  if (names.length <= most) return `${names.slice(0, -1).join(", ")} und ${names[names.length - 1]}`;
  return `${names.slice(0, most - 1).join(", ")} und ${names.length - most + 1} weitere`;
}
/** Name des ganzen Gebiets auf Deutsch, höchstens 120 Zeichen. `knownArea` übersetzt ihn. */
export function areaTitle(parts: Part[]): string {
  const names = (cut: boolean) => parts.filter((p) => p.cut === cut).map((p) => p.name.slice(0, 60));
  const more = names(false), less = names(true);
  for (let most = 4; ; most--) {
    const title = list(more, Math.max(2, most)) + (less.length ? ` ohne ${list(less, Math.max(2, most))}` : "");
    if (title.length <= 120 || most <= 2) return title.slice(0, 120);
  }
}
