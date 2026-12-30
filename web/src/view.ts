/** Was dieses Gerät gerade zeigt. Nichts davon geht an den Server. */
import type { Feature } from "geojson";
import type { WeatherVar } from "./catalog";
import { type At, type Remaining, narrow } from "./facts";
import { emit, state } from "./api";
import { gps } from "./gps";
import { current, valid } from "./rules";
import type { Hit } from "./map";
import type { Room } from "./types";

export type Panel = "map" | "ask" | "layers" | "log" | "score" | "info";
interface View {
  panel: Panel; side: Panel; stops: boolean; lines: boolean; clues: boolean; goneStops: boolean; zones: boolean; pois: string[]; admin: number[]; borders: string[]; land: boolean;
  weather: WeatherVar | null; heights: boolean; hit: Hit | null; preview: Feature[]; left: Remaining | null;
}
const KEEP = ["stops", "lines", "clues", "goneStops", "zones", "pois"] as const;
export const view: View = { panel: "ask", side: "log", stops: true, lines: true, clues: true, goneStops: true, zones: false, pois: [], admin: [], borders: [], land: false, weather: null, heights: false, hit: null, preview: [], left: null };
try { Object.assign(view, JSON.parse(localStorage.getItem("hide-and-seek-view") ?? "{}")); } catch { /* egal */ }
export function setView(v: Partial<View>) {
  Object.assign(view, v);
  try { localStorage.setItem("hide-and-seek-view", JSON.stringify(Object.fromEntries(KEEP.map((k) => [k, view[k]])))); } catch { /* egal */ }
  emit();
}
export const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

let job = "";
/** Rechnet die verbliebene Karte neu, sobald sich Antworten, eigene Flächen oder Ausschlüsse ändern. */
export function refreshLeft(room: Room) {
  const w = state.world, r = room.rounds[room.rounds.length - 1];
  if (!w || !r) return;
  const asked = valid(room, r), key = JSON.stringify([w.data.at, asked.map((q) => [q.id, q.answeredAt]), room.private, room.settings.zone]);
  if (key === job) return;
  job = key;
  narrow(asked, room.private.marks, room.private.stops, room.settings.zone, w).then((left) => { if (job === key) { view.left = left; emit(); } }, (e) => console.error(e));
}
export function resetView() { job = ""; Object.assign(view, { panel: "ask", hit: null, preview: [], left: null, weather: null, heights: false }); }

/** Standort des Verstecks: gesetzter Punkt, dann eigenes GPS, dann das eines Teammitglieds */
export function mySpot(room: Room, now: number): { at: At; from: "pin" | "gps" | "team"; seen?: number; acc?: number } | null {
  const pin = current(room, now).round.pin;
  if (pin) return { at: pin, from: "pin" };
  if (gps.on && gps.fix && Date.now() - gps.fix.seen < 180000) return { at: gps.fix, from: "gps", seen: gps.fix.seen, acc: gps.fix.acc };
  const mate = state.positions.filter((p) => p.team === room.me.team && p.m !== room.me.id && now - p.seen < 300000).sort((a, b) => b.seen - a.seen)[0];
  return mate ? { at: mate, from: "team", seen: mate.seen, acc: mate.acc } : null;
}
