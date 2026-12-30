import { tx } from "./i18n";
import { toast } from "./ui";
export const roomLink = (code: string) => `${location.origin}${location.pathname}#${code}`;
export async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast(tx("{0} kopiert.", what)); } catch { toast(tx("Kopieren ging nicht. {0}: {1}", what, text), true); }
}
export async function share(code: string, title: string) {
  const url = roomLink(code);
  if (navigator.share && matchMedia("(pointer: coarse)").matches) { try { await navigator.share({ title, text: tx("Spiel mit bei „{0}“. Raumcode: {1}", title, code), url }); } catch { /* abgebrochen */ } }
  else await copy(url, "Link");
}
