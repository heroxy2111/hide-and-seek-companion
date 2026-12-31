/** Geometrie auf der Kugel und Flächenrechnung. Koordinaten sind immer [Länge, Breite]. */
import { number } from "./i18n";
import Clipper from "clipper-lib";
import { contours } from "d3-contour";

export type P = [number, number];
export type Ring = P[];
export type Poly = Ring[];
export type Multi = Poly[];
/** west, süd, ost, nord */
export type Box = [number, number, number, number];

export const R = 6371008.8;
const rad = Math.PI / 180;

export function metres(a: P, b: P): number {
  const s = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function destination([lon, lat]: P, bearing: number, m: number): P {
  const [la, lo, b, d] = [lat * rad, lon * rad, bearing * rad, m / R];
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  return [(lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2))) / rad, la2 / rad];
}

export const circle = (c: P, m: number, n = 128): Poly => [Array.from({ length: n }, (_, i) => destination(c, (i * 360) / n, m))];

export function boxOf(m: Multi): Box {
  const b: Box = [180, 90, -180, -90];
  for (const poly of m) for (const [x, y] of poly[0]) {
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  return b;
}
export const boxPoly = ([w, s, e, n]: Box): Poly => [[[w, s], [e, s], [e, n], [w, n]]];
export function grow([w, s, e, n]: Box, m: number): Box {
  const dy = m / R / rad, dx = dy / Math.max(0.05, Math.cos(((s + n) / 2) * rad));
  return [w - dx, s - dy, e + dx, n + dy];
}

export function squareKm(m: Multi): number {
  const ring = (r: Ring) => Math.abs(r.reduce((sum, a, i) => {
    const b = r[(i + 1) % r.length];
    return sum + (b[0] - a[0]) * rad * (2 + Math.sin(a[1] * rad) + Math.sin(b[1] * rad));
  }, 0) * (R / 1000) ** 2 / 2);
  return m.reduce((s, [outer, ...holes]) => s + ring(outer) - holes.reduce((h, r) => h + ring(r), 0), 0);
}

// ------------------------------------------------------------------ Punkt in Fläche

function inRing(r: Ring, [x, y]: P): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export const inPoly = (poly: Poly, p: P) => inRing(poly[0], p) && !poly.slice(1).some((h) => inRing(h, p));
export const contains = (m: Multi, p: P) => m.some((poly) => inPoly(poly, p));

/** Abstand zum Rand oder null, wenn der Punkt darin liegt */
export function distanceTo(m: Multi, p: P): number {
  if (contains(m, p)) return 0;
  let best = Infinity;
  for (const poly of m) for (const r of poly) for (let i = 0; i < r.length; i++) best = Math.min(best, toSegment(p, r[i], r[(i + 1) % r.length]));
  return best;
}

/** Abstand zur Strecke, gerechnet auf der Ebene um den Punkt */
export function toSegment(p: P, a: P, b: P): number {
  const ky = rad * R, kx = ky * Math.cos(((p[1] + (a[1] + b[1]) / 2) / 2) * rad);
  const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + dx * t, ay + dy * t);
}

// ------------------------------------------------------------------ Flächenrechnung (Clipper, ganze Zahlen)

const SCALE = 1e7;
type Path = { X: number; Y: number }[];
const toPaths = (m: Multi): Path[] => m.flatMap((poly) => poly.map((r, i) => {
  const path = r.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
  // Clipper unterscheidet Fläche und Loch an der Drehrichtung.
  if (Clipper.Clipper.Orientation(path) !== (i === 0)) path.reverse();
  return path;
}));

function fromTree(tree: any): Multi {
  const out: Multi = [];
  const ring = (n: any): Ring => n.Contour().map((p: any) => [p.X / SCALE, p.Y / SCALE]);
  const walk = (node: any) => {
    for (const outer of node.Childs()) {
      out.push([ring(outer), ...outer.Childs().map(ring)]);
      for (const hole of outer.Childs()) walk(hole);
    }
  };
  walk(tree);
  return out.filter((p) => p[0].length >= 3);
}

function clip(type: number, a: Multi, b: Multi): Multi {
  const c = new Clipper.Clipper();
  c.StrictlySimple = true;
  c.AddPaths(toPaths(a), Clipper.PolyType.ptSubject, true);
  if (b.length) c.AddPaths(toPaths(b), Clipper.PolyType.ptClip, true);
  const tree = new Clipper.PolyTree();
  const fill = Clipper.PolyFillType.pftNonZero;
  c.Execute(type, tree, fill, fill);
  return fromTree(tree);
}
export const intersect = (a: Multi, b: Multi) => clip(Clipper.ClipType.ctIntersection, a, b);
export const subtract = (a: Multi, b: Multi) => (b.length ? clip(Clipper.ClipType.ctDifference, a, b) : a);
export const union = (a: Multi) => clip(Clipper.ClipType.ctUnion, a, []);
/** Verschmilzt sehr viele Flächen. In räumlichen Hälften gerechnet fallen innere Kanten früh weg, das ist bei Tausenden Kreisen viel schneller. */
export function unionAll(polys: Poly[]): Multi {
  const at = (p: Poly, k: number) => p[0][0][k];
  const merge = (list: Poly[], k: number): Multi => {
    if (list.length <= 12) return union(list);
    const sorted = [...list].sort((a, b) => at(a, k) - at(b, k)), half = list.length >> 1;
    return union([...merge(sorted.slice(0, half), 1 - k), ...merge(sorted.slice(half), 1 - k)]);
  };
  return merge(polys, 0);
}

/** Vergrößert Flächen um einige Meter. Längen werden dafür auf die mittlere Breite gestreckt. */
export function inflate(m: Multi, by: number): Multi {
  if (!m.length) return m;
  const box = boxOf(m), k = Math.cos(((box[1] + box[3]) / 2) * rad), unit = 100;
  const paths = m.flatMap((poly) => poly.map((r, i) => {
    const path = r.map(([x, y]) => ({ X: Math.round(x * k * rad * R * unit), Y: Math.round(y * rad * R * unit) }));
    if (Clipper.Clipper.Orientation(path) !== (i === 0)) path.reverse();
    return path;
  }));
  const co = new Clipper.ClipperOffset(2, 50);
  co.AddPaths(paths, Clipper.JoinType.jtMiter, Clipper.EndType.etClosedPolygon);
  const tree = new Clipper.PolyTree();
  co.Execute(tree, by * unit);
  const back = SCALE / unit / R / rad;
  const fix = (n: any) => { n.Contour().forEach((p: any) => { p.X *= back / k; p.Y *= back; }); n.Childs().forEach(fix); };
  tree.Childs().forEach(fix);
  return fromTree(tree);
}

/** Alle Punkte, die näher an `seed` liegen als an jedem anderen. Gnomonisch gerechnet, wie in MapGen. */
export function cell(seed: P, others: P[]): Poly {
  const EDGE = 0.35;
  const unit = ([x, y]: P) => [Math.cos(y * rad) * Math.cos(x * rad), Math.cos(y * rad) * Math.sin(x * rad), Math.sin(y * rad)];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const c = unit(seed), [lo, la] = [seed[0] * rad, seed[1] * rad];
  const east = [-Math.sin(lo), Math.cos(lo), 0];
  const north = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
  let shape: P[] = [[-EDGE, -EDGE], [EDGE, -EDGE], [EDGE, EDGE], [-EDGE, EDGE]];
  for (const o of others.map(unit).sort((a, b) => dot(b, c) - dot(a, c))) {
    const reach = Math.max(...shape.map((p) => Math.hypot(p[0], p[1])));
    if (Math.tan(Math.acos(Math.min(1, dot(o, c))) / 2) > reach) break;
    const a = 1 - dot(o, c), b = -dot(o, east), d = -dot(o, north);
    if (Math.hypot(b, d) < 1e-9) continue;
    const side = (p: P) => a + b * p[0] + d * p[1];
    const kept: P[] = [];
    shape.forEach((p, i) => {
      const q = shape[(i + 1) % shape.length], sp = side(p), sq = side(q);
      if (sp >= 0) kept.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        kept.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    });
    shape = kept;
  }
  const ring: Ring = [];
  shape.forEach((p, i) => {
    const q = shape[(i + 1) % shape.length];
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (10000 / R)));
    for (let k = 0; k < n; k++) {
      const x = p[0] + ((q[0] - p[0]) * k) / n, y = p[1] + ((q[1] - p[1]) * k) / n;
      const v = [0, 1, 2].map((j) => c[j] + x * east[j] + y * north[j]);
      ring.push([Math.atan2(v[1], v[0]) / rad, Math.atan2(v[2], Math.hypot(v[0], v[1])) / rad]);
    }
  });
  return [ring];
}

// ------------------------------------------------------------------ Linien

/** Nächster Abstand zu vielen Strecken, über ein Raster beschleunigt */
export class Segments {
  private cells = new Map<number, number[]>();
  private segs: [P, P][] = [];
  private box: Box = [180, 90, -180, -90];
  private nx = 1; private ny = 1; private dx = 1; private dy = 1;
  constructor(lines: P[][]) {
    for (const l of lines) for (let i = 1; i < l.length; i++) this.segs.push([l[i - 1], l[i]]);
    for (const s of this.segs) for (const [x, y] of s) {
      this.box = [Math.min(this.box[0], x), Math.min(this.box[1], y), Math.max(this.box[2], x), Math.max(this.box[3], y)];
    }
    if (!this.segs.length) return;
    this.nx = this.ny = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(this.segs.length))));
    this.dx = Math.max(1e-6, (this.box[2] - this.box[0]) / this.nx);
    this.dy = Math.max(1e-6, (this.box[3] - this.box[1]) / this.ny);
    this.segs.forEach(([a, b], i) => {
      const [x0, y0] = this.at([Math.min(a[0], b[0]), Math.min(a[1], b[1])]), [x1, y1] = this.at([Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const k = y * 1000 + x, list = this.cells.get(k);
        if (list) list.push(i); else this.cells.set(k, [i]);
      }
    });
  }
  get empty() { return !this.segs.length; }
  private at([x, y]: P): [number, number] {
    const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(v)));
    return [clamp((x - this.box[0]) / this.dx, this.nx), clamp((y - this.box[1]) / this.dy, this.ny)];
  }
  distance(p: P): number {
    if (this.empty) return Infinity;
    const [cx, cy] = this.at(p);
    const ky = rad * R, kx = ky * Math.cos((Math.min(85, Math.max(Math.abs(this.box[1]), Math.abs(this.box[3]), Math.abs(p[1])))) * rad);
    let best = Infinity;
    for (let ring = 0; ring < this.nx + this.ny; ring++) {
      for (let y = cy - ring; y <= cy + ring; y++) {
        if (y < 0 || y >= this.ny) continue;
        const edge = y === cy - ring || y === cy + ring;
        for (let x = cx - ring; x <= cx + ring; x += edge ? 1 : Math.max(1, 2 * ring)) {
          if (x < 0 || x >= this.nx) continue;
          for (const i of this.cells.get(y * 1000 + x) ?? []) best = Math.min(best, toSegment(p, this.segs[i][0], this.segs[i][1]));
        }
      }
      // Alles in den nächsten Ringen liegt mindestens so weit weg.
      const outX = Math.min(p[0] - (this.box[0] + (cx - ring) * this.dx), this.box[0] + (cx + ring + 1) * this.dx - p[0]) * kx;
      const outY = Math.min(p[1] - (this.box[1] + (cy - ring) * this.dy), this.box[1] + (cy + ring + 1) * this.dy - p[1]) * ky;
      if (best <= Math.min(outX, outY)) break;
    }
    return best;
  }
}

/** Fläche, auf der `f` mindestens null ist. Dazwischen wird linear geschätzt, `f` sollte also stetig sein. */
export function region(box: Box, f: (p: P) => number, cells = 200): Multi {
  const k = Math.cos(((box[1] + box[3]) / 2) * rad);
  const step = Math.max((box[2] - box[0]) * k, box[3] - box[1]) / cells;
  const sx = step / k, sy = step;
  const nx = Math.ceil((box[2] - box[0]) / sx) + 3, ny = Math.ceil((box[3] - box[1]) / sy) + 3;
  const values = new Float64Array(nx * ny);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) values[y * nx + x] = f([box[0] + (x - 1) * sx, box[1] + (y - 1) * sy]);
  const [shape] = contours().size([nx, ny]).thresholds([0])(values as unknown as number[]);
  return (shape.coordinates as unknown as Multi).map((poly) => poly.map((r) => r.slice(0, -1).map(([x, y]) => [box[0] + (x - 1.5) * sx, box[1] + (y - 1.5) * sy] as P)));
}

/** Douglas-Peucker mit Toleranz in Metern */
export function simplify(line: P[], tolerance: number): P[] {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = toSegment(line[i], line[a], line[b]);
      if (d > far) { far = d; at = i; }
    }
    if (far > tolerance) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return line.filter((_, i) => keep[i]);
}
export function simplifyMulti(m: Multi, tolerance: number): Multi {
  // Ringe beginnen und enden am selben Punkt, deshalb wird die Mitte als zweiter Festpunkt behalten.
  const ring = (r: Ring) => {
    if (r.length < 8) return r;
    const half = r.length >> 1;
    return [...simplify(r.slice(0, half + 1), tolerance).slice(0, -1), ...simplify([...r.slice(half), r[0]], tolerance).slice(0, -1)];
  };
  return m.map((p) => p.map(ring).filter((r) => r.length >= 3)).filter((p) => p.length);
}
export const round5 = (p: P): P => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];

/** Hängt Linienstücke mit gleichen Enden zu Ringen zusammen. */
export function rings(ways: P[][]): Ring[] {
  const key = (p: P) => `${p[0]},${p[1]}`;
  const ends = new Map<string, Set<number>>();
  const add = (p: P, i: number) => { const k = key(p); (ends.get(k) ?? ends.set(k, new Set()).get(k)!).add(i); };
  ways.forEach((w, i) => { add(w[0], i); add(w[w.length - 1], i); });
  const used = new Set<number>(), out: Ring[] = [];
  ways.forEach((w, i) => {
    if (used.has(i)) return;
    used.add(i);
    const ring = [...w];
    while (key(ring[0]) !== key(ring[ring.length - 1])) {
      const tail = ring[ring.length - 1];
      const next = [...(ends.get(key(tail)) ?? [])].find((j) => !used.has(j));
      if (next === undefined) return;
      used.add(next);
      const n = ways[next];
      ring.push(...(key(n[0]) === key(tail) ? n.slice(1) : [...n].reverse().slice(1)));
    }
    if (ring.length >= 4) out.push(ring.slice(0, -1));
  });
  return out;
}

/** Sammelt Flächen aus beliebigem GeoJSON. */
export function polygons(g: any): Multi {
  const ring = (r: any): Ring => { const p = r.map((c: any) => [Number(c[0]), Number(c[1])] as P); return p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1] ? p.slice(0, -1) : p; };
  switch (g?.type) {
    case "FeatureCollection": return g.features.flatMap(polygons);
    case "Feature": return polygons(g.geometry);
    case "GeometryCollection": return g.geometries.flatMap(polygons);
    case "Polygon": return [g.coordinates.map(ring)];
    case "MultiPolygon": return g.coordinates.map((p: any) => p.map(ring));
    default: return [];
  }
}
export const geometry = (m: Multi) => ({ type: "MultiPolygon" as const, coordinates: m.map((p) => p.map((r) => [...r, r[0]])) });

export const farText = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${number(m / 1000, 1)} km`);
