import { describe, expect, it } from "vitest";
import { answerLeft, countdown, current, score } from "../src/rules";
import type { Room } from "../src/types";

const MIN = 60000, ZERO = 1;
/** Ein Raum mit einer Runde. Zeiten in Minuten, eine offene Pause hat kein Ende. */
function room(round: object, pause: [number, number | null] | null, rests: [number, number][] = [], questions: object[] = []): Room {
  const own = pause ? [{ from: pause[0] * MIN + ZERO, to: pause[1] === null ? null : pause[1] * MIN + ZERO, reason: "", team: "a", by: "" }] : [];
  return {
    status: "running", settings: { hiding: 30, photo: 10, move: 10 }, me: { team: "a" }, teams: [], questions, log: [], pauses: own,
    allPauses: [...own.map((p) => [p.from, p.to]), ...rests.map(([a, b]) => [a * MIN + ZERO, b * MIN + ZERO])],
    rounds: [{ n: 0, team: "a", planFrom: ZERO, hidingStart: null, foundAt: null, moves: [], credits: [], bonus: { minutes: 0, percent: 0 }, ...round }],
  } as unknown as Room;
}
/** Uhr zu zwei Zeitpunkten derselben Unterbrechung */
const clock = (r: Room, min: number) => { const t = min * MIN + ZERO, now = current(r, t); return [now.phase, (now.phase === "seeking" ? score(r, 0, t).total : countdown(r, r.rounds[0], now.phase, t)) / MIN]; };

describe("Uhren in der Pause", () => {
  it("steht beim Planen", () => { const r = room({}, [4, null]); expect(clock(r, 5)).toEqual(["plan", 6]); expect(clock(r, 50)).toEqual(["plan", 6]); });
  it("steht vor dem vereinbarten Beginn", () => { const r = room({ hidingStart: 20 * MIN + ZERO }, [5, null]); expect(clock(r, 6)).toEqual(["wait", 15]); expect(clock(r, 40)).toEqual(["wait", 15]); });
  it("steht in der Versteckphase", () => { const r = room({ hidingStart: ZERO }, [10, null]); expect(clock(r, 11)).toEqual(["hiding", 20]); expect(clock(r, 90)).toEqual(["hiding", 20]); });
  it("steht bei der Suche", () => { const r = room({ hidingStart: ZERO }, [50, null]); expect(clock(r, 51)).toEqual(["seeking", 20]); expect(clock(r, 90)).toEqual(["seeking", 20]); });
  it("steht in der Ruhezeit", () => { const r = room({ hidingStart: ZERO }, null, [[10, 60]]); expect(clock(r, 9)).toEqual(["hiding", 21]); expect(clock(r, 11)).toEqual(["hiding", 20]); expect(clock(r, 59)).toEqual(["hiding", 20]); expect(clock(r, 61)).toEqual(["hiding", 19]); });
  it("hält die Antwortzeit an", () => {
    const q = { cat: "radar", state: "open", round: 0, readyAt: 50 * MIN + ZERO, answeredAt: null } as never, r = room({ hidingStart: ZERO }, [52, null], [], [q]);
    expect(answerLeft(r, q, 53 * MIN + ZERO)).toBe(3 * MIN); expect(answerLeft(r, q, 99 * MIN + ZERO)).toBe(3 * MIN);
  });
});
