import { describe, expect, it, vi } from "vitest";
import type { Multi, P } from "../src/geo";
import { boxOf, boxPoly, circle, contains, destination, distanceTo, metres, squareKm, union } from "../src/geo";

// Höhe steigt gleichmäßig nach Osten, damit sich Höhenfragen nachrechnen lassen.
vi.mock("../src/elevation", () => {
  const h = (p: [number, number]) => 50 + (p[0] - 6.7) * 300;
  return { heights: async () => h, heightAt: async (p: [number, number]) => h(p), TILE_URL: "" };
});
const { effect, suggest, narrow, toAt } = await import("../src/facts");
import type { Asked, World } from "../src/facts";
import { QUESTIONS, available, suggestSize } from "../src/catalog";

const HOME: P = [6.96, 50.94];
const area: Multi = [boxPoly([6.7, 50.8, 7.2, 51.1])];
let n = 0;
const poi = (k: string, lon: number, lat: number) => ({ id: `${k}${n++}`, k, n: `${k} ${n}`, p: [lon, lat] as P });
const stop = (id: string, name: string, p: P) => ({ id, n: name, p, m: ["tram"], l: [] });
const kinds = ["museum", "bibliothek", "kino", "krankenhaus", "park", "zoo", "aquarium", "freizeitpark", "golf", "konsulat", "flughafen", "berg", "bahnhof", "stadt"];
const west: P[] = [[6.98, 50.7], [6.99, 50.9], [6.97, 51.0], [6.99, 51.2]];
const world: World = {
  area, size: "L",
  seas: async () => [{ n: "Nordsee", g: [boxPoly([4, 53, 8, 55])] }, { n: "Ostsee", g: [boxPoly([9, 53, 12, 55])] }, { n: "Kanal", g: [boxPoly([0, 48, 4.5, 50.5])] }],
  data: {
    v: 1, at: 0, missing: [], unknown: [],
    stops: [stop("a", "Mitte", HOME), stop("b", "Nord", destination(HOME, 0, 5300)), stop("c", "Süden", destination(HOME, 180, 5700))],
    lines: [{ k: "u1", m: "metro", r: "U1", n: "", c: null, s: [], w: [0] }, { k: "u2", m: "metro", r: "U2", n: "", c: null, s: [], w: [1] }],
    ways: [[[6.7, 50.9], [7.1, 50.92]], [[6.8, 51.05], [7.15, 51.0]]],
    pois: kinds.flatMap((k, i) => [poi(k, 6.95 + i * 0.001, 50.945), poi(k, 6.97, 50.93 + i * 0.001), ...[0, 1, 2, 3, 4].map((j) => poi(k, 6.75 + ((i * 37 + j * 53) % 40) / 100, 50.83 + ((i * 23 + j * 41) % 24) / 100))]),
    admin: [4, 6, 8, 9].map((level, i) => ({ level, units: [{ id: `w${i}`, n: "West", g: [boxPoly([6.7, 50.8, 6.9 + i * 0.05, 51.1])] }, { id: `o${i}`, n: "Ost", g: [boxPoly([6.9 + i * 0.05, 50.8, 7.2, 51.1])] }] })),
    borders: { water: [west], coast: [[[6.7, 51.05], [6.9, 51.1]]], hsr: [[[6.9, 50.8], [6.8, 51.1]]], intl: [[[7.15, 50.8], [7.18, 51.1]]], admin1: [west], admin2: [[[7.05, 50.8], [7.05, 51.1]]] },
    land: [boxPoly([6.7, 50.8, 6.98, 51.1]), boxPoly([6.9803, 50.8, 7.2, 51.1])],
    countries: [{ n: "Belgien", w: [[[6.3, 50.3], [6.2, 50.6]]] }, { n: "Niederlande", w: [[[6.2, 51.2], [6.3, 51.6]]] }],
  },
};
const snap = { box: [6.7, 50.8, 7.2, 51.1] as [number, number, number, number], n: 3, at: 0, v: [1, 2, 3, 2, 3.5, 5, 3, 5, 9] };

const ask = (id: string, more: Partial<Asked> = {}): Asked => {
  const q = QUESTIONS.find((x) => x.id === id)!;
  return { id: `q${n++}`, round: 0, epoch: 0, q: id, cat: q.cat, tool: q.tool, team: "", by: "", askedAt: 0, readyAt: 0, answeredAt: 1, state: "answered", answer: null, reward: null, late: false, times: 1, swapped: null, snap,
    params: { at: toAt(HOME), from: toAt([6.9, 50.9]), m: q.tool.t === "radar" ? q.tool.m ?? 7000 : undefined, value: 128 }, ...more };
};

describe("Karte und Antwort gehören zusammen", () => {
  const map = QUESTIONS.filter((q) => !["photo", "line", "nameLength", "street", "ownArea"].includes(q.tool.t));
  it.each(map.map((q) => q.id))("%s", async (id) => {
    let seed = 7, hits = 0;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const byAnswer = new Map<string, Multi | null>();
    for (let i = 0; i < 250; i++) {
      const p: P = [6.71 + random() * 0.48, 50.81 + random() * 0.28];
      const q = ask(id), told = (await suggest(q, p, null, world)).answer;
      if (!told) continue;
      // Direkt an der Grenze entscheidet die Genauigkeit der Fläche.
      const around = await Promise.all([0, 90, 180, 270].map(async (b) => (await suggest(q, destination(p, b, 60), null, world)).answer));
      if (around.some((a) => a?.value !== told.value || a?.target !== told.target)) continue;
      const key = `${told.value}${told.target ?? ""}`;
      if (!byAnswer.has(key)) byAnswer.set(key, (await effect({ ...q, answer: told }, world)).area);
      const left = byAnswer.get(key);
      if (left) { expect(contains(left, p), `${key} bei ${p}`).toBe(true); hits++; }
      // Jede andere Antwort muss den Punkt ausschließen.
      for (const [other, shape] of byAnswer) if (other !== key && shape) expect(contains(shape, p), `${other} statt ${key} bei ${p}`).toBe(false);
    }
    expect(hits).toBeGreaterThan(id.startsWith("tentacle") ? 3 : 100);
  });
});

describe("Haltestellen", () => {
  const radar = (value: "yes" | "no") => ask("radar-5000", { params: { at: toAt(HOME), m: 5000 }, answer: { value } });
  const left = async (...q: Asked[]) => [...(await narrow(q, [], [], 500, world)).stops].sort().join("");
  it("bleiben im Rennen, solange ihre Zone zur Antwort passt", async () => {
    // Nord liegt 300 m außerhalb des Radars, Süden 700 m.
    expect(await left(radar("yes"))).toBe("ab");
    expect(await left(radar("no"))).toBe("bc");
    expect(await left(radar("yes"), radar("no"))).toBe("b");
  });
  it("fallen über Name und Linie heraus", async () => {
    expect(await left(ask("matching-namenslaenge", { params: { at: toAt(HOME), length: 5 }, answer: { value: "yes" } }))).toBe("ac");
    expect(await left(ask("matching-linie", { params: { at: toAt(HOME), stops: ["a"] }, answer: { value: "no" } }))).toBe("bc");
  });
  it("lassen sich ausschließen", async () => {
    expect([...(await narrow([], [], ["a"], 500, world)).stops]).toEqual(["b", "c"]);
  });
  it("Nullantworten und Vetos ändern nichts", async () => {
    expect(await left({ ...radar("yes"), answer: { value: "null" } }, { ...radar("yes"), state: "veto" })).toBe("abc");
  });
});

it("Orte, die die Suchenden nicht mitzählen, gibt es auch für die Antwort nicht", async () => {
  const mine = world.data.pois.filter((p) => p.k === "museum"), at = mine[0].p;
  const q = ask("matching-museum", { params: { at: toAt(at), without: [mine[0].id] } });
  expect((await suggest(q, at, null, world)).why).not.toContain(mine[0].n);
});

it("Fragenzahl wie im Regelwerk", () => {
  expect(available("base", "L")).toHaveLength(80);
  expect(["S", "M", "L"].map((s) => available("expert", s as "S").filter((q) => q.cat === "photo").length)).toEqual([10, 16, 20]);
  expect(available("base", "S").some((q) => q.cat === "tentacle")).toBe(false);
  expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
});

it("Köln an einem Tag ist ein mittleres Spiel", () => {
  expect(suggestSize(405, 10, 270).size).toBe("M");
  expect(suggestSize(405, null, null).votes.length).toBe(1);
  expect(suggestSize(80, 6, 60).size).toBe("S");
  expect(suggestSize(41000, 72, 1800).size).toBe("L");
});

it("Flächen", () => {
  expect(squareKm([circle(HOME, 5000, 360)])).toBeCloseTo(78.5, 0);
  expect(union([circle(HOME, 1000), circle(destination(HOME, 90, 500), 1000)])).toHaveLength(1);
  expect(distanceTo([circle(HOME, 1000, 360)], destination(HOME, 0, 3000))).toBeCloseTo(2000, -1);
  expect(metres(HOME, destination(HOME, 45, 1234))).toBeCloseTo(1234, 3);
  expect(boxOf(area)).toEqual([6.7, 50.8, 7.2, 51.1]);
});
