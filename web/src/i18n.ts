/** Sprache der Oberfläche. Jedes Gerät wählt sie selbst, gespeichert wird alles auf Deutsch. */
import { SAVED, UI } from "./en.ts";

export type Lang = "de" | "en";
const KEY = "hide-and-seek-lang";
function choose(): Lang {
  // Ohne Browser, also in Tests und beim Bauen, bleibt es bei Deutsch.
  if (typeof document === "undefined") return "de";
  try { const kept = localStorage.getItem(KEY); if (kept === "de" || kept === "en") return kept; } catch { /* Dann entscheidet der Browser. */ }
  return navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
}
export const LANG: Lang = choose();
export const LOCALE = LANG === "de" ? "de-DE" : "en-GB";
if (typeof document !== "undefined") document.documentElement.lang = LANG;
/** Viele Texte entstehen beim Laden der Seite, deshalb lädt ein Wechsel sie neu. */
export function setLang(lang: Lang) {
  try { localStorage.setItem(KEY, lang); } catch { return; }
  location.reload();
}

type Value = string | number | boolean | null | undefined;
const fill = (text: string, values: Value[]) => text.replace(/\{(\d)\}/g, (_, i) => { const v = values[Number(i)]; return v === null || v === undefined || typeof v === "boolean" ? "" : String(v); });
const single = (text: string) => text.replace(/(^|[^\d.,:])1 (hour|day|minute|station|stop|question|character|line|division|place)s\b/g, "$11 $2").replace(/(^|\s)1 times\b/g, "$1once");

/** Text der Oberfläche. Leerzeichen am Rand gehören nicht zum Schlüssel und bleiben stehen. */
export function tx(text: string, ...values: Value[]): string {
  if (LANG === "de") return fill(text, values);
  const key = text.trim(), en = UI[key];
  return single(fill(en === undefined ? text : text.replace(key, () => en), values));
}

/** Sucht das Muster, nach dem ein fertiger Text gebaut ist, und baut ihn nach dem Gegenstück neu. */
function rebuild(text: string, pairs: [string, string][], change: (v: string) => string = (v) => v): string | null {
  for (const [from, to] of pairs) {
    if (!from.includes("{")) { if (from === text) return to; continue; }
    const order: number[] = [];
    const rule = from.split(/\{(\d)\}/).map((part, i) => { if (i % 2) { order.push(Number(part)); return "(.+?)"; } return part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"); }).join("");
    const found = new RegExp(`^${rule}$`, "s").exec(text);
    if (!found) continue;
    const values: string[] = [];
    order.forEach((at, i) => { values[at] = change(found[i + 1]); });
    return fill(to, values);
  }
  return null;
}
const saved = Object.entries(SAVED);
const back = Object.entries(UI).map(([de, en]) => [en, de] as [string, string]).filter(([en]) => !en.includes("{") || en.startsWith("Administrative division"));
/** Zahlen und die Reihenfolge der Auslosung innerhalb gespeicherter Texte */
const inside = (v: string) => (/^\d+,\d+( k?m)?$/.test(v) ? v.replace(",", ".") : v.replaceAll(", dann ", ", then "));

/** Übersetzt, was der Server schickt oder was gespeichert ist. Eigene Namen der Spieler bleiben, wie sie sind. */
export const known = (text: string, lang: Lang = LANG): string => (lang === "de" ? text : ((t) => (t === null ? null : single(t)))(rebuild(text, saved, inside)) ?? UI[text] ?? text);
/** Ein Spielgebiet aus mehreren Teilen heißt zum Beispiel „Köln und Bonn“ oder „Köln ohne Eigenes Gebiet“. */
export const knownArea = (name: string, lang: Lang = LANG): string => (lang === "de" ? name : name.split(/( und | ohne |, )/).map((part) => (part === " und " ? " and " : part === " ohne " ? " without " : known(part, lang))).join(""));
/** Deutscher Text zu einem Text der Oberfläche, für alles, was gespeichert wird */
export const german = (text: string, lang: Lang = LANG): string => (lang === "de" ? text : rebuild(text, back) ?? text);

export const number = (v: number, digits = 0) => v.toLocaleString(LOCALE, { maximumFractionDigits: digits });
export const degrees = (v: number) => (LANG === "de" ? v.toFixed(4).replace(".", ",") : v.toFixed(4));
