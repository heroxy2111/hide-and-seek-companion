import { expect, it } from "vitest";
import { type P, circle, contains, squareKm, unionAll } from "../src/geo";

it("verschmilzt Zonen, die sich überlagern", () => {
  const row = Array.from({ length: 40 }, (_, i) => [7 + i * 0.008, 50] as P), m = unionAll([...row, [8, 51] as P].map((p) => circle(p, 500, 64)));
  expect(m.length).toBe(2);
  for (const p of row) expect(contains(m, p)).toBe(true);
  expect(squareKm(m)).toBeLessThan(41 * Math.PI * 0.25);
  expect(unionAll([])).toEqual([]);
});
