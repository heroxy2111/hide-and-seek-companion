/** Standort dieses Geräts. Gesendet wird er nur, solange das Teilen eingeschaltet ist. */
import { tx } from "./i18n";
import { type At } from "./facts";
import { emit, sendPosition, state } from "./api";

export interface Fix extends At { acc: number; seen: number }
export const gps: { on: boolean; fix: Fix | null; error: string | null } = { on: false, fix: null, error: null };
let watch: number | null = null, sent = 0, timer: ReturnType<typeof setInterval> | undefined;

const explain = (e: GeolocationPositionError) =>
  !isSecureContext ? tx("Diese Seite ist ohne HTTPS geöffnet. Dein Browser gibt deshalb keinen Standort frei.") : e.code === 1 ? tx("Der Browser darf deinen Standort nicht lesen. Erlaube es in den Einstellungen der Seite.") : tx("Dein Standort ist gerade nicht verfügbar.");
const toFix = (p: GeolocationPosition): Fix => ({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, seen: Date.now() });

function send() {
  if (!gps.on || !gps.fix || Date.now() - sent < 9000 || Date.now() - gps.fix.seen > 120000) return;
  sent = Date.now();
  sendPosition(gps.fix).catch(() => { sent = 0; });
}
export function startSharing() {
  if (gps.on) return;
  if (!navigator.geolocation) { gps.error = tx("Dieses Gerät kennt seinen Standort nicht."); emit(); return; }
  gps.on = true; gps.error = null;
  watch = navigator.geolocation.watchPosition((p) => { gps.fix = toFix(p); gps.error = null; send(); emit(); }, (e) => { gps.error = explain(e); if (e.code === 1) stopSharing(); emit(); }, { enableHighAccuracy: true, maximumAge: 5000 });
  timer = setInterval(send, 10000);
  emit();
}
export function stopSharing(tell = true) {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  clearInterval(timer);
  watch = null; sent = 0;
  if (gps.on && tell && state.room) sendPosition(null).catch(() => {});
  gps.on = false;
  emit();
}
/** Einmalige Messung, ohne sie zu teilen */
export function locate(): Promise<Fix> {
  if (gps.on && gps.fix && Date.now() - gps.fix.seen < 15000) return Promise.resolve(gps.fix);
  return new Promise((done, fail) => {
    if (!navigator.geolocation) return fail(new Error(tx("Dieses Gerät kennt seinen Standort nicht.")));
    navigator.geolocation.getCurrentPosition((p) => { gps.fix = toFix(p); emit(); done(gps.fix); }, (e) => fail(new Error(explain(e))), { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  });
}
