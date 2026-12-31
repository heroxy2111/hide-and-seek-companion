// @ts-expect-error Node-Typen sind nicht eingebunden, vitest läuft trotzdem in Node.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAVED, UI } from "../src/en";
import { german, known, tx } from "../src/i18n";

const holes = (s: string) => (s.match(/\{\d\}/g) ?? []).sort().join();
describe("Englische Texte", () => {
  it("deckt jeden Text der Oberfläche ab", () => {
    const dir = new URL("../src/", import.meta.url), missing: string[] = [];
    let n = 0;
    for (const f of readdirSync(dir)) {
      if (/^(en|i18n)\./.test(f) || !/\.tsx?$/.test(f)) continue;
      for (const [, key] of readFileSync(new URL(f, dir), "utf8").matchAll(/\btx\(("(?:[^"\\]|\\.)*")/g)) { n++; if (!((JSON.parse(key) as string).trim() in UI)) missing.push(`${f}: ${key}`); }
    }
    expect(missing).toEqual([]);
    expect(n).toBeGreaterThan(600);
  });
  it("behält alle Platzhalter", () => {
    for (const [de, en] of [...Object.entries(UI), ...Object.entries(SAVED)]) expect(holes(en), de).toBe(holes(de));
  });
  it("kennt jede Fehlermeldung des Servers", () => {
    const missing: string[] = [];
    for (const f of ["api", "game", "store"]) {
      const php = readFileSync(new URL(`../../app/lib/${f}.php`, import.meta.url), "utf8");
      const texts = [...php.matchAll(/new Problem\((['"])(.*?)\1/g)].map((m) => m[2]);
      for (const [, name] of php.matchAll(/\b(?:self|Game)::text\([^;]*?'([A-ZÄÖÜ][^']*)'/g)) texts.push(`${name} fehlt.`);
      for (const t of texts.filter((x) => !x.endsWith(" "))) { const sample = t.replace(/\{?\$[\w>\-[\]']+\}?/g, "7"); if (known(sample, "en") === sample) missing.push(sample); }
    }
    expect(missing).toEqual([]);
  });
  it("kennt die Meldungen der Einrichtung", () => {
    for (const t of ["Auf dem Server läuft PHP 7.4. Gebraucht wird PHP 8.1 oder neuer.", "Die PHP-Erweiterung „curl“ ist nicht eingeschaltet.", "PHP darf nicht in den Ordner „app“ schreiben."]) expect(known(t, "en")).not.toBe(t);
    const php = readFileSync(new URL("../../public/api.php", import.meta.url), "utf8");
    for (const [, t] of php.matchAll(/\$out\[\] = '([^']{40,})';/g)) expect(known(t, "en"), t).not.toBe(t);
  });
  it("übersetzt Protokolltexte des Servers", () => {
    expect(known("Ausgelost: Rot, dann Blau, dann Grün", "en")).toBe("Drawn: Rot, then Blau, then Grün");
    expect(known("Runde 2 beginnt. Im Versteck: Rot", "en")).toBe("Round 2 begins. Hiding: Rot");
    expect(known("Runde 2 beginnt. Gesucht: Rot", "en")).toBe("Round 2 begins. Looking for: Rot");
    expect(known("Time Bonus in Runde 1: 5 Minuten und 10 %", "en")).toBe("Time bonuses in round 1: 5 minutes and 10%");
    expect(known("Time Trap an Köln Hbf ausgelöst: 1 Minuten mehr Versteckzeit.", "en")).toBe("Time trap at Köln Hbf triggered: 1 minute of extra hiding time.");
    expect(known("Zeitboni in Runde 1: 5 Minuten und 10 %", "en")).toBe("Time bonuses in round 1: 5 minutes and 10%");
    expect(known("Zeitboni in Runde 1: 10 %", "en")).toBe("Time bonuses in round 1: 10%");
    expect(known("Zeitboni in Runde 1: keine", "en")).toBe("Time bonuses in round 1: none");
    expect(known("Noch nicht weit genug: 0,4 km von 1 km Luftlinie.", "en")).toBe("Not far enough yet: 0.4 km of 1 km as the crow flies.");
    expect(known("Zeitfalle an Köln Hbf ausgelöst: 1 Minuten mehr Versteckzeit.", "en")).toBe("Time trap at Köln Hbf triggered: 1 minute of extra hiding time.");
    expect(known("Pause: Mittagessen", "en")).toBe("Pause: Mittagessen");
  });
  it("speichert auf Deutsch", () => {
    expect(german("Administrative division, level 2", "en")).toBe("2. Verwaltungsebene");
    expect(german("Street or path", "en")).toBe("Straße oder Weg");
    expect(tx(" {0} ziehen", 3)).toBe(" 3 ziehen");
  });
});
