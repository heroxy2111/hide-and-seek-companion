import { describe, expect, it } from "vitest";
import { type Multi, type P, contains, squareKm } from "../src/geo";
import type { Line, Stop } from "../src/osm";
import { type Part, areaTitle, merge, without } from "../src/parts";
import { hops, suggestStart } from "../src/start";
import { knownArea } from "../src/i18n";

const box = (w: number, s: number, e: number, n: number): Multi => [[[[w, s], [e, s], [e, n], [w, n]]]];
const part = (name: string, g: Multi, cut = false): Part => ({ name, g, cut });

describe("Gebiete verschmelzen", () => {
  const a = part("Köln", box(7, 50, 7.1, 50.1)), b = part("Bonn", box(7.1001, 50, 7.2, 50.1)), far = part("Aachen", box(6, 50, 6.1, 50.1));
  it("schließt den Spalt zwischen Nachbarn", () => {
    const m = merge([a, b]);
    expect(m.length).toBe(1);
    expect(m[0].length).toBe(1);
    expect(contains(m, [7.10005, 50.05])).toBe(true);
    expect(squareKm(m)).toBeCloseTo(squareKm(box(7, 50, 7.2, 50.1)), 1);
  });
  it("lässt entfernte Teile getrennt", () => expect(merge([a, far]).length).toBe(2));
  it("zieht nur ab, was vorher da war", () => {
    const cut = part("Eigenes Gebiet", box(7.05, 50, 7.15, 50.1), true);
    expect(contains(merge([a, b, cut]), [7.12, 50.05])).toBe(false);
    expect(contains(merge([a, cut, b]), [7.12, 50.05])).toBe(true);
    expect(without([a, cut, b], 0)).toEqual([b]);
    expect(without([a, cut], 0)).toEqual([]);
  });
  it("benennt das Ganze", () => {
    const many = ["A", "B", "C", "D", "E"].map((n) => part(n, a.g));
    expect(areaTitle([a, b])).toBe("Köln und Bonn");
    expect(areaTitle([a, b, far])).toBe("Köln, Bonn und Aachen");
    expect(areaTitle(many)).toBe("A, B, C und 2 weitere");
    expect(areaTitle([a, part("Eigenes Gebiet", b.g, true)])).toBe("Köln ohne Eigenes Gebiet");
    expect(areaTitle(many.map((p) => ({ ...p, name: "x".repeat(80) }))).length).toBeLessThanOrEqual(120);
    expect(knownArea("Köln, 10 km um Bonn und 2 weitere ohne Eigenes Gebiet", "en")).toBe("Köln, 10 km around Bonn and 2 more without Custom area");
  });
});

/** Netz aus Namen und Orten in Kilometern um einen Punkt */
function net(places: Record<string, P>, routes: [string, string[]][]) {
  const names = Object.keys(places);
  const stops: Stop[] = names.map((n) => ({ id: n, n, p: [7 + places[n][0] / 71.5, 50 + places[n][1] / 111.3], m: [], l: [] }));
  const lines: Line[] = routes.map(([m, list], i) => ({ k: String(i), m, r: String(i), n: "", c: null, w: [], s: list.map((n) => names.indexOf(n)) }));
  lines.forEach((l, i) => l.s.forEach((s) => stops[s].l.push(i)));
  return { stops, lines };
}

describe("Startpunkt", () => {
  it("nimmt den Knoten in der Mitte", () => {
    const { stops, lines } = net({ W: [-4, 0], w: [-2, 0], M: [0, 0], e: [2, 0], E: [4, 0], N: [0, 4], n: [0, 2], s: [0, -2], S: [0, -4] }, [["tram", ["W", "w", "M", "e", "E"]], ["tram", ["N", "n", "M", "s", "S"]]]);
    const [first, ...rest] = suggestStart(stops, lines);
    expect(first.stop.n).toBe("M");
    expect(first.lines).toBe(2);
    expect(rest.length).toBe(2);
    expect(rest[0].minutes).toBeGreaterThan(first.minutes);
  });
  it("zieht Lage den vielen Linien am Rand vor", () => {
    const { stops, lines } = net({ A: [0, 0], B: [3, 0], C: [6, 0], D: [9, 0], E: [12, 0], F: [15, 0], X: [16, 0] },
      [["tram", ["A", "B", "C", "D", "E", "F"]], ["bus", ["F", "X"]], ["bus", ["F", "X"]], ["bus", ["F", "X"]]]);
    expect(["C", "D"]).toContain(suggestStart(stops, lines)[0].stop.n);
  });
  it("zieht einen großen Knoten der bloßen Mitte vor", () => {
    // M liegt genau in der Mitte, hat aber nur eine Linie. Am Knoten K daneben treffen sich vier.
    const { stops, lines } = net({ A: [-30, 0], B: [-15, 0], M: [0, 0], K: [6, 0], C: [18, 0], D: [30, 0], N: [6, 20], S: [6, -20], P: [-10, 20], Q: [-10, -20] },
      [["regional", ["A", "B", "M", "K", "C", "D"]], ["regional", ["N", "K", "S"]], ["regional", ["P", "K", "D"]], ["regional", ["Q", "K", "C"]]]);
    const [first] = suggestStart(stops, lines);
    expect(first.stop.n).toBe("K");
    expect(first.direct).toBe(9);
  });
  it("rechnet mit kürzerer Wartezeit, wo mehrere Linien halten", () => {
    const places: Record<string, P> = { A: [0, 0], B: [5, 0], C: [10, 0] }, all = ["A", "B", "C"];
    const at = (n: number) => { const { stops, lines } = net(places, Array.from({ length: n }, () => ["regional", all] as [string, string[]])); return suggestStart(stops, lines)[0].minutes; };
    expect(at(4)).toBeLessThan(at(1));
    expect(at(50)).toBeGreaterThan(at(1) - 13 * 2 / 3);
  });
  it("verteilt die Vorschläge in großen Gebieten", () => {
    const places: Record<string, P> = {};
    for (let i = 0; i <= 100; i++) places[i] = [i, 0];
    const { stops, lines } = net(places, [["regional", Object.keys(places)]]), list = suggestStart(stops, lines);
    expect(list.length).toBe(3);
    list.forEach((a, i) => list.slice(i + 1).forEach((b) => expect(Math.abs(a.stop.p[0] - b.stop.p[0]) * 71.5).toBeGreaterThan(2)));
  });
  it("hängt angehängte Halte an den nächsten Halt", () => {
    const { stops, lines } = net({ A: [0, 0], B: [2, 0], C: [4, 0], D: [6, 0], Z: [2, 1] }, [["tram", ["A", "B", "C", "D", "Z"]]]);
    expect(hops(lines[0], stops)[3].slice(0, 2)).toEqual([1, 4]);
  });
  it("kommt mit einem leeren Netz zurecht", () => expect(suggestStart([], [])).toEqual([]));
  it("schafft auch ein großes Busnetz", () => {
    const places: Record<string, P> = {}, routes: [string, string[]][] = [];
    for (let x = 0; x < 70; x++) for (let y = 0; y < 70; y++) places[`${x},${y}`] = [x * 0.6, y * 0.6];
    for (let k = 0; k < 70; k++) for (const mode of ["bus", "tram"]) for (const twice of [0, 1]) {
      routes.push([mode, Array.from({ length: 70 }, (_, i) => `${i},${(k + twice) % 70}`)], [mode, Array.from({ length: 70 }, (_, i) => `${(k + twice) % 70},${i}`)]);
    }
    const { stops, lines } = net(places, routes), before = performance.now(), [first] = suggestStart(stops, lines);
    expect(performance.now() - before).toBeLessThan(15000);
    expect(Math.hypot(first.stop.p[0] - 7 - 20.7 / 71.5, first.stop.p[1] - 50 - 20.7 / 111.3)).toBeLessThan(0.05);
  }, 30000);
});
