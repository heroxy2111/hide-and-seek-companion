/** Rechnet mit Spielzeit statt Uhrzeit. Gegenstück zu app/lib/clock.php. */
import { LOCALE } from "./i18n";
export type Pause = [number, number | null];

export function merge(pauses: Pause[]): [number, number][] {
  const out: [number, number][] = [];
  const list = pauses.map(([a, b]) => [a, b ?? Infinity] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  for (const [a, b] of list) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function active(from: number, to: number, pauses: Pause[]): number {
  return merge(pauses).reduce((sum, [a, b]) => sum - Math.max(0, Math.min(b, to) - Math.max(a, from)), Math.max(0, to - from));
}

/** Zeitpunkt, an dem `ms` Spielzeit vergangen sind. null, solange eine Pause das verhindert. */
export function after(from: number, ms: number, pauses: Pause[]): number | null {
  let at = from;
  for (const [a, b] of merge(pauses)) {
    if (b <= at) continue;
    if (a >= at + ms) break;
    ms -= Math.max(0, a - at);
    if (b === Infinity) return null;
    at = b;
  }
  return at + ms;
}

/** Verbleibende Spielzeit. Steht während einer Pause still. */
export const left = (from: number, ms: number, now: number, pauses: Pause[]) => ms - active(from, now, pauses);
export const pausedAt = (now: number, pauses: Pause[]) => pauses.some(([a, b]) => a <= now && (b === null || b > now));

export function clockText(ms: number): string {
  const s = Math.floor(Math.abs(ms) / 1000);
  const two = (v: number) => String(v).padStart(2, "0");
  return `${ms < -999 ? "−" : ""}${s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}`;
}
export const timeOfDay = (t: number) => new Date(t).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
export const dayAndTime = (t: number) => new Date(t).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
