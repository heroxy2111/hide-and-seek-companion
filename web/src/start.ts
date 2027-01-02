/**
 * Empfiehlt einen gemeinsamen Startpunkt: eine Haltestelle, von der aus man schnell und möglichst ohne Umstieg zu den anderen kommt.
 * Fahrpläne gibt es in OpenStreetMap nicht. Die Zeiten sind deshalb aus Strecke, Verkehrsmittel und Wartezeit geschätzt.
 */
import { type P, metres } from "./geo";
import type { Line, Stop } from "./osm";

/** direct zählt die anderen Haltestellen, die ohne Umstieg erreichbar sind. */
export interface Idea { stop: Stop; lines: number; direct: number; minutes: number }

/** Reisetempo in km/h zwischen zwei Halten und Minuten, die Warten und Umsteigen im Mittel kosten */
const PACE: Record<string, [number, number]> = {
  fernverkehr: [120, 20], regional: [70, 13], nahverkehr: [50, 8], tram: [25, 5], metro: [35, 4], bus: [22, 8], fernbus: [70, 30], faehre: [15, 15],
};
const WALK = 70, REACH = 300;
/** So viel der Fahrzeit erlässt die Wertung der Haltestelle mit den meisten Direktzielen, den anderen anteilig. */
const DIRECT = 0.25;
/** Wo mehrere Linien halten, fährt öfter etwas. Ein Drittel der Wartezeit bleibt immer. */
const waiting = (wait: number, lines: number) => wait * (1 / 3 + 2 / 3 / Math.sqrt(lines));

/** Halte je Linie als Kanten. Halte anderer Varianten stehen am Ende der Liste und hängen am nächstgelegenen Halt. */
export function hops(line: Line, stops: Stop[]): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 1; i < line.s.length; i++) {
    const p = stops[line.s[i]].p;
    let from = i - 1, d = metres(stops[line.s[from]].p, p), best = from, short = d;
    for (let k = 0; k < i - 1; k++) { const x = metres(stops[line.s[k]].p, p); if (x < short) { short = x; best = k; } }
    if (short < d / 2) { from = best; d = short; }
    out.push([from, i, d]);
  }
  return out;
}

function neighbours(stops: Stop[]): [number, number][][] {
  const grid = new Map<string, number[]>(), at = ([x, y]: P): [number, number] => [Math.floor(x * 111320 * Math.cos((stops[0].p[1] * Math.PI) / 180) / (REACH * 1.5)), Math.floor(y * 111320 / (REACH * 1.5))];
  stops.forEach((s, i) => { const k = at(s.p).join(); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
  return stops.map((s, i) => {
    const [x, y] = at(s.p), out: [number, number][] = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const k of grid.get(`${x + a},${y + b}`) ?? []) {
      const d = k === i ? Infinity : metres(s.p, stops[k].p);
      if (d <= REACH) out.push([k, d]);
    }
    return out;
  });
}

export function suggestStart(stops: Stop[], lines: Line[], most = 3): Idea[] {
  const used = stops.map((_, i) => i).filter((i) => stops[i].l.length);
  if (!used.length) return [];
  const near = neighbours(stops), n = stops.length;

  /** Linien an der Haltestelle und an denen, die zu Fuß dazugehören */
  const around = stops.map((_, i) => [...new Set([i, ...near[i].map(([k]) => k)].flatMap((k) => stops[k].l))]);
  const same = around.map((list) => list.reduce((all, k) => all.set(lines[k].m, (all.get(lines[k].m) ?? 0) + 1), new Map<string, number>()));

  // Knoten: erst die Haltestellen, dann jeder Halt jeder Linie. Einsteigen kostet Wartezeit, Aussteigen nichts.
  const base: number[] = [];
  let size = n;
  for (const l of lines) { base.push(size); size += l.s.length; }
  const edges: [number, number][][] = Array.from({ length: size }, () => []);
  near.forEach((list, i) => list.forEach(([k, d]) => edges[i].push([k, d / WALK])));
  lines.forEach((l, i) => {
    const [speed, wait] = PACE[l.m] ?? PACE.bus;
    l.s.forEach((s, k) => { edges[s].push([base[i] + k, waiting(wait, same[s].get(l.m)!)]); edges[base[i] + k].push([s, 0]); });
    for (const [a, b, d] of hops(l, stops)) {
      const t = (d * 1.2) / 1000 / speed * 60 + 0.3;
      edges[base[i] + a].push([base[i] + b, t]);
      edges[base[i] + b].push([base[i] + a, t]);
    }
  });

  const times = new Float64Array(size);
  const travel = (from: number) => {
    times.fill(Infinity);
    times[from] = 0;
    const heap: [number, number][] = [[0, from]];
    while (heap.length) {
      const [t, node] = heap[0], last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = last;
      }
      if (t > times[node]) continue;
      for (const [to, cost] of edges[node]) {
        const sum = t + cost;
        if (sum >= times[to]) continue;
        times[to] = sum;
        let i = heap.push([sum, to]) - 1;
        while (i) { const up = (i - 1) >> 1; if (heap[up][0] <= sum) break; heap[i] = heap[up]; i = up; }
        heap[i] = [sum, to];
      }
    }
  };

  // Alle Haltestellen durchzurechnen dauert bei großen Busnetzen zu lange. Die mit den meisten Linien und die mittigsten reichen.
  const count = Math.min(used.length, Math.max(20, Math.min(150, Math.round(6e6 / size))));
  const middle: P = [0, 1].map((k) => used.reduce((sum, i) => sum + stops[i].p[k], 0) / used.length) as P;
  const weight = new Map(used.map((i) => [i, around[i].length])), far = new Map(used.map((i) => [i, metres(stops[i].p, middle)]));
  const busy = used.slice().sort((a, b) => weight.get(b)! - weight.get(a)! || far.get(a)! - far.get(b)!), central = used.slice().sort((a, b) => far.get(a)! - far.get(b)!);
  const pick = new Set([...busy.slice(0, Math.ceil(count * 0.75)), ...central.slice(0, Math.floor(count * 0.25))]);

  const found = [...pick].map((i) => {
    travel(i);
    // Wohin keine Linie führt, dorthin muss man laufen.
    const sum = used.reduce((all, k) => all + Math.min(times[k], (metres(stops[i].p, stops[k].p) * 1.3) / WALK), 0);
    const direct = new Set(around[i].flatMap((k) => lines[k].s));
    direct.delete(i);
    return { i, minutes: sum / Math.max(1, used.length - 1), direct: direct.size };
  });
  const top = Math.max(1, ...found.map((x) => x.direct)), score = (x: typeof found[number]) => x.minutes * (1 - (DIRECT * x.direct) / top);
  const ranked = found.sort((a, b) => score(a) - score(b) || weight.get(b.i)! - weight.get(a.i)!);

  // In einem großen Gebiet sollen die Vorschläge nicht alle in derselben Stadt liegen.
  const apart = Math.max(400, used.reduce((sum, i) => sum + far.get(i)!, 0) / used.length * 0.1);
  const out: Idea[] = [];
  for (const { i, minutes, direct } of ranked) {
    if (out.length === most) break;
    if (out.some((o) => metres(o.stop.p, stops[i].p) < apart)) continue;
    out.push({ stop: stops[i], lines: weight.get(i)!, direct, minutes });
  }
  return out;
}
