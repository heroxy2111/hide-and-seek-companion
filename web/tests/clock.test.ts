import { expect, it } from "vitest";
import cases from "../../tests/clock.json";
import { active, after, clockText, type Pause } from "../src/clock";

it("rechnet wie der Server", () => {
  for (const c of cases.active) expect(active(c.from, c.to, c.pauses as Pause[]), JSON.stringify(c)).toBe(c.ms);
  for (const c of cases.after) expect(after(c.from, c.ms, c.pauses as Pause[]), JSON.stringify(c)).toBe(c.at);
});
it("schreibt Zeiten", () => {
  expect(clockText(59_999)).toBe("0:59");
  expect(clockText(3_661_000)).toBe("1:01:01");
  expect(clockText(-61_000)).toBe("−1:01");
});
