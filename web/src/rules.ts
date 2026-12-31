/** Spielstand auswerten: Phase, Uhren und Rangliste. Rechnet genauso wie app/lib/game.php. */
import { tx } from "./i18n";
import { CATEGORIES, type Category } from "./catalog";
import { type Pause, active, after, left, pausedAt } from "./clock";
import type { Asked } from "./facts";
import type { Room, Round, Team } from "./types";

export type Phase = "plan" | "wait" | "hiding" | "seeking" | "over";
export interface Now {
  round: Round; phase: Phase; hider: boolean; hidingTeam: Team; hidingEnd: number | null; paused: boolean;
  pause: Room["pauses"][number] | null; movingUntil: number | null; moving: boolean; open: Asked | null; deadline: number | null;
}
const MIN = 60000;
const PLAN = 10 * MIN;

export const teamOf = (room: Room, id: string | null): Team => room.teams.find((t) => t.id === id) ?? { id: "", name: tx("Unbekannt"), colour: "#5b6470" };
export const hidingEnd = (room: Room, r: Round) => (r.hidingStart ? after(r.hidingStart, room.settings.hiding * MIN, room.allPauses) : null);
export const limit = (room: Room, q: Asked) => (q.cat === "photo" ? room.settings.photo : 5) * MIN;
export const isOpen = (q: Asked) => q.state === "open" || q.state === "thermo" || q.state === "detail";

export function current(room: Room, now: number): Now {
  const round = room.rounds[room.rounds.length - 1], end = hidingEnd(room, round), last = room.questions[room.questions.length - 1];
  const open = room.status === "running" && last && isOpen(last) ? last : null;
  const move = round.moves[round.moves.length - 1], pause = room.pauses[room.pauses.length - 1];
  const movingUntil = move ? after(move.from, move.min * MIN, room.allPauses) : null;
  // Eine Pause vor dem vereinbarten Beginn schiebt ihn hinaus.
  const held = !!round.hidingStart && !!pause && pause.to === null && pause.from < round.hidingStart;
  return {
    round, open, movingUntil, hidingEnd: end, hider: round.team === room.me.team, hidingTeam: teamOf(room, round.team),
    phase: room.status === "finished" || round.foundAt ? "over" : !round.hidingStart ? "plan" : held || round.hidingStart > now ? "wait" : end === null || end > now ? "hiding" : "seeking",
    paused: room.status === "running" && pausedAt(now, room.allPauses), pause: pause && pause.to === null ? pause : null,
    moving: !!move && (movingUntil === null || movingUntil > now),
    deadline: open?.readyAt ? after(open.readyAt, limit(room, open), room.allPauses) : null,
  };
}

/** Restzeit der laufenden Phase vor der Suche. Steht in jeder Pause und Ruhezeit still. */
export function countdown(room: Room, r: Round, phase: Phase, now: number): number {
  if (phase === "plan") return Math.max(0, left(r.planFrom, PLAN, now, room.allPauses));
  if (phase === "wait") { const p = room.pauses[room.pauses.length - 1]; return Math.max(0, r.hidingStart! - (p && p.to === null ? Math.min(now, p.from) : now)); }
  return Math.max(0, left(r.hidingStart!, room.settings.hiding * MIN, now, room.allPauses));
}
/** Restliche Antwortzeit, nach Ablauf negativ */
export const answerLeft = (room: Room, q: Asked, now: number): number | null => (q.readyAt ? left(q.readyAt, limit(room, q), now, room.allPauses) : null);

/** Zeiträume, in denen die Versteckuhr steht: Pausen, Bewegen und verspätete Antworten */
export function stops(room: Room, n: number, now: number): Pause[] {
  const out: Pause[] = [...room.allPauses];
  for (const m of room.rounds[n].moves) out.push([m.from, after(m.from, m.min * MIN, room.allPauses)]);
  for (const q of room.questions) {
    if (q.round !== n || !q.readyAt) continue;
    const deadline = after(q.readyAt, limit(room, q), room.allPauses);
    if (deadline !== null && deadline < (q.answeredAt ?? now)) out.push([deadline, q.answeredAt]);
  }
  return out;
}

export interface Score { hidden: number; credits: number; bonus: number; percent: number; total: number }
export function score(room: Room, n: number, now: number): Score {
  const r = room.rounds[n], from = hidingEnd(room, r);
  const hidden = from === null ? 0 : active(from, r.foundAt ?? now, stops(room, n, now));
  const credits = r.credits.reduce((s, c) => s + c.minutes, 0) * MIN, bonus = r.bonus.minutes * MIN, percent = (hidden * r.bonus.percent) / 100;
  return { hidden, credits, bonus, percent, total: Math.max(0, Math.round(hidden + credits + bonus + percent)) };
}

/** Es zählt die beste einzelne Runde jedes Teams. */
export function leaderboard(room: Room, now: number) {
  const rows = room.teams.map((team) => {
    const rounds = room.rounds.filter((r) => r.team === team.id && r.hidingStart).map((r) => ({ r, s: score(room, r.n, now) }));
    return { team, rounds, best: Math.max(0, ...rounds.map((x) => x.s.total)), running: rounds.some((x) => !x.r.foundAt) };
  });
  return rows.sort((a, b) => b.best - a.best);
}

/** Antworten, die für die Karte dieser Runde noch gelten. Nach dem Bewegen beginnt die Suche von vorn. */
export const valid = (room: Room, r: Round) => room.questions.filter((q) => q.round === r.n && q.epoch === r.epoch && q.state === "answered");
export const askedTimes = (room: Room, r: Round, id: string) => room.questions.filter((q) => q.round === r.n && q.q === id && q.state !== "dropped").length;
export const cardsText = (r: { draw: number; keep: number; times: number }) => tx("{0} ziehen, {1} behalten{2}", r.draw, r.keep, r.times > 1 ? tx(", das Ganze {0}-mal", r.times) : "");
/** Karten, die eine Antwort bringt, bevor sie feststeht. Im Expert Mode hängen sie bei manchen Fragen von der Antwort ab. */
export function cost(room: Room, cat: Category, times: number): string {
  const expert = room.settings.mode === "expert";
  const [d, k] = ({ photo: [1, 1], tentacle: [4, 2], measuring: [3, 1], matching: expert ? [2, 1] : [3, 1], radar: [2, 1], thermometer: [2, 1], weather: [2, 1] } as Record<Category, [number, number]>)[cat];
  const more = expert && ["matching", "radar", "thermometer"].includes(cat) ? tx(", bei „{0}“ 4 ziehen, 2 behalten", CATEGORIES[cat].no) : "";
  return tx("{0}{1} ziehen, {2} behalten{3}", times > 1 ? tx("{0}-mal ", times) : "", d, k, more);
}
