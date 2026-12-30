/** Umschalter für die Sprache. Sie gilt nur für dieses Gerät. */
import { stopSharing, gps, startSharing } from "./gps";
import { type Lang, LANG, setLang, tx } from "./i18n";
import { Choice } from "./ui";

const flag = "hide-and-seek-share";
function change(lang: Lang) {
  // Der Wechsel lädt die Seite neu. Geteilte Standorte sollen dabei nicht unbemerkt ausgehen.
  if (gps.on) { try { sessionStorage.setItem(flag, "1"); } catch { /* Dann muss man das Teilen wieder einschalten. */ } stopSharing(false); }
  setLang(lang);
}
/** Setzt nach dem Neuladen das Teilen fort */
export function resumeSharing() {
  try { if (sessionStorage.getItem(flag)) { sessionStorage.removeItem(flag); startSharing(); } } catch { /* egal */ }
}
export const Language = ({ short }: { short?: boolean }) => <div class={short ? "language short" : "language"} lang="en">
  <Choice<Lang> label={tx("Sprache")} value={LANG} set={change} options={short ? [["de", "DE"], ["en", "EN"]] : [["de", "Deutsch"], ["en", "English"]]} />
</div>;
