/** Verbindung zum Server. Ein gemeinsamer Zustand, der alle paar Sekunden abgeglichen wird. */
import { SEAS } from "./en";
import { LANG, known, tx } from "./i18n";
import { useEffect, useState } from "preact/hooks";
import { type Multi, geometry, polygons } from "./geo";
import type { GameData } from "./osm";
import type { Part } from "./parts";
import type { World } from "./facts";
import type { Position, Room, Weather } from "./types";

export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }

async function request(a: string, code: string | null, token: string | null, body?: unknown, query = ""): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers["X-Token"] = token;
  if (body !== undefined) headers["X-Game"] = "1";
  let r: Response;
  try {
    r = await fetch(`./api.php?a=${a}${code ? `&code=${code}` : ""}${query}`, {
      headers, method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body), signal: AbortSignal.timeout(body instanceof Blob ? 180_000 : 40_000),
    });
  } catch { throw new ApiError(tx("Keine Verbindung zum Server. Prüfe dein Netz."), 0); }
  if (!r.ok) { const said = (await r.json().catch(() => null))?.error; throw new ApiError(said ? known(said) : tx("Der Server meldet Fehler {0}.", r.status), r.status); }
  return r;
}

const pack = async (v: unknown) => new Response(new Blob([JSON.stringify(v)]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
async function unpack(r: Response) {
  const bytes = new Uint8Array(await r.arrayBuffer());
  // Manche Server entpacken unterwegs von selbst.
  if (bytes[0] !== 0x1f) return JSON.parse(new TextDecoder().decode(bytes));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

// ------------------------------------------------------------------ Gemerkte Räume

export interface Saved { code: string; token: string; title: string; at: number;
  /** Der Raum ist gelöscht. Der Schlüssel bleibt, damit das Gerät nach dem Laden eines Spielstands wieder dabei ist. */
  lost?: boolean }
const KEY = "hide-and-seek";
export function saved(): Saved[] { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } }
export function remember(s: Saved) { try { localStorage.setItem(KEY, JSON.stringify([s, ...saved().filter((x) => x.code !== s.code)].slice(0, 8))); } catch { /* privates Fenster */ } }
export function forget(code: string) { try { localStorage.setItem(KEY, JSON.stringify(saved().filter((x) => x.code !== code))); } catch { /* egal */ } }

// ------------------------------------------------------------------ Zustand

export interface State {
  room: Room | null; positions: Position[]; area: Multi | null; parts: Part[]; world: World | null; offline: boolean; gone: string | null; loadError: string | null;
}
export const state: State = { room: null, positions: [], area: null, parts: [], world: null, offline: false, gone: null, loadError: null };
const listeners = new Set<() => void>();
export const emit = () => listeners.forEach((f) => f());
export function useStore(): State {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((v) => v + 1); listeners.add(f); return () => void listeners.delete(f); }, []);
  return state;
}

let session: Saved | null = null, version = 0, offset = 0, bestTrip = Infinity, timer: ReturnType<typeof setTimeout> | undefined, areaV = 0, dataV = 0, run = 0;
/** Uhrzeit des Servers. Handys gehen oft einige Sekunden falsch, und alle sollen dieselbe Uhr sehen. */
export const serverNow = () => Date.now() + offset;

const changed = new Set<(before: Room | null, after: Room) => void>();
export const onChange = (f: (before: Room | null, after: Room) => void) => { changed.add(f); return () => void changed.delete(f); };

interface Sync { v: number; now: number; room?: Room; positions: Position[]; left?: boolean }
function take(r: Sync, sent: number) {
  const trip = Date.now() - sent;
  if (trip <= bestTrip * 1.5) { bestTrip = Math.min(bestTrip, trip); offset = r.now + trip / 2 - Date.now(); }
  if (r.v < version) return;
  version = r.v;
  state.positions = r.positions ?? state.positions;
  state.offline = false;
  if (session?.lost) { const { lost: _, ...found } = session; session = found; remember(session); }
  if (r.room) {
    const before = state.room;
    state.room = r.room;
    if (session && session.title !== r.room.title) { session.title = r.room.title; remember(session); }
    changed.forEach((f) => f(before, r.room!));
    void loadBlobs(r.room);
  }
  emit();
}

/** Namen, die in den Kartendaten auf Deutsch stehen. Eigennamen aus OpenStreetMap bleiben. */
function inLanguage(d: GameData) {
  if (LANG === "de") return;
  for (const c of d.countries) c.n = c.e ?? c.n;
  for (const a of d.admin) for (const u of a.units) u.n = known(u.n);
}

async function loadBlobs(room: Room) {
  const s = session!, mine = run;
  try {
    if (!room.areaV && (state.area || areaV)) { areaV = dataV = 0; state.area = state.world = null; state.parts = []; emit(); }
    if (room.areaV && room.areaV !== areaV) {
      areaV = room.areaV;
      const g = await unpack(await request("area", s.code, s.token, undefined, `&v=${room.areaV}`));
      // Inzwischen kann ein anderer Raum offen sein.
      if (mine !== run) return;
      state.area = polygons(g);
      state.parts = (g.parts ?? []).map((p: { name: string; cut: boolean; geometry: unknown }) => ({ name: p.name, cut: p.cut, g: polygons(p.geometry) }));
      state.world = null; dataV = 0;
      emit();
    }
    if (room.dataV && room.dataV !== dataV && state.area && room.status !== "lobby") {
      dataV = room.dataV;
      const data: GameData = await unpack(await request("data", s.code, s.token, undefined, `&v=${room.dataV}`));
      if (mine !== run) return;
      inLanguage(data);
      let seas: Promise<{ n: string; g: Multi }[]> | null = null;
      state.world = {
        area: state.area, data, size: room.settings.size,
        seas: () => (seas ??= fetch("./data/seas.json").then((r) => r.json()).then((c) => c.features.map((f: any) => ({ n: LANG === "de" ? f.properties.name : SEAS[f.properties.name] ?? f.properties.name, g: polygons(f.geometry) })))),
      };
      emit();
    }
    state.loadError = null;
  } catch (e) {
    if (mine !== run) return;
    // Beim nächsten Abgleich wird es noch einmal versucht.
    if (!state.area) areaV = 0;
    if (!state.world) dataV = 0;
    state.loadError = e instanceof Error ? e.message : String(e);
    emit();
  }
}

export async function syncNow() {
  const s = session, mine = run;
  if (!s) return;
  clearTimeout(timer);
  try {
    const sent = Date.now(), r: Sync = await (await request("sync", s.code, s.token, undefined, `&since=${version}`)).json();
    if (mine !== run) return;
    take(r, sent);
    if (state.room && ((state.room.areaV && !state.area) || (state.room.dataV && !state.world && state.room.status !== "lobby")) && state.loadError) void loadBlobs(state.room);
  } catch (e) {
    if (mine !== run) return;
    if (e instanceof ApiError && (e.status === 401 || e.status === 404)) { state.gone = e.message; if (e.status === 404) remember({ ...s, lost: true }); else forget(s.code); session = null; emit(); return; }
    if (!state.offline) { state.offline = true; emit(); }
  }
  clearTimeout(timer);
  timer = setTimeout(syncNow, document.hidden ? 15000 : 3000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) void syncNow(); });
addEventListener("online", () => void syncNow());

export function open(s: Saved) {
  close();
  session = s;
  if (!s.lost) remember({ ...s, at: Date.now() });
  void syncNow();
}
export function close() {
  run++;
  clearTimeout(timer);
  session = null; version = areaV = dataV = 0;
  Object.assign(state, { room: null, positions: [], area: null, parts: [], world: null, offline: false, gone: null, loadError: null });
}

// ------------------------------------------------------------------ Anfragen

export const createRoom = async (b: { title: string; name: string; teamName: string }) =>
  (await request("create", null, null, { ...b, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })).json() as Promise<{ code: string; token: string }>;
/** Hält das Spiel an und lädt es als Datei herunter. */
export async function saveGame(title: string) {
  const bytes = await (await request("save", session!.code, session!.token, {})).blob(), url = URL.createObjectURL(bytes), a = document.createElement("a"), d = new Date();
  a.href = url;
  a.download = `${title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "Hide and Seek"} ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.hns`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  await syncNow();
}
export interface Loaded { code: string; was: string; title: string; state: "same" | "newer" | "loaded"; host: boolean }
/** Welcher gemerkte Schlüssel passt, steht erst fest, wenn der Server die Datei gelesen hat. Deshalb fragt der zweite Aufruf mit ihm nach. */
export async function loadGame(file: Blob, over?: string): Promise<Loaded> {
  const send = async (token: string | null) => (await request("load", null, token, file, over ? "&over=1" : "")).json() as Promise<Loaded>;
  const own = (code: string) => saved().find((s) => s.code === code);
  if (over) return send(own(over)?.token ?? null);
  const first = await send(null), known = own(first.was);
  const r = first.state === "newer" && known ? await send(known.token) : first;
  if (known) remember({ code: r.code, token: known.token, title: r.title, at: Date.now() });
  return r;
}
export interface Info { title: string; status: Room["status"]; teams: { id: string; name: string; colour: string; members: string[] }[] }
export const roomInfo = async (code: string) => (await request("info", code, null)).json() as Promise<Info>;
export const joinRoom = async (code: string, b: { name: string; team?: string; teamName?: string; pin?: string }) =>
  (await request("join", code, null, b)).json() as Promise<{ code: string; token: string }>;

export async function act(what: string, more: Record<string, unknown> = {}): Promise<void> {
  const s = session;
  if (!s) return;
  const sent = Date.now(), r: Sync = await (await request("act", s.code, s.token, { ...more, do: what })).json();
  if (r.left) { forget(s.code); location.hash = ""; return; }
  if (session === s) take(r, sent);
}
export const sendPosition = (p: { lat: number; lon: number; acc: number } | null) => request("position", session!.code, session!.token, p ?? {});
export interface Place { name: string; detail: string; lat: number; lon: number; geometry: unknown; ref?: string }
export const searchPlace = async (q: string) => (await (await request("search", session!.code, session!.token, { q, lang: LANG })).json()).places as Place[];
/** Vorschläge beim Tippen. Fällt der Dienst aus, bleibt die Suche über den Knopf. */
export const suggestPlace = async (q: string) => (await (await request("suggest", session!.code, session!.token, { q, lang: LANG })).json()).places as Place[];
export const placeShape = async (ref: string) => (await (await request("place", session!.code, session!.token, { ref })).json()).geometry as unknown;
export async function uploadArea(name: string, m: Multi, parts: Part[], km2: number, [w, s, e, n]: number[]) {
  await request("area", session!.code, session!.token, await pack({ ...geometry(m), ...(parts.length > 1 && { parts: parts.map((p) => ({ name: p.name, cut: p.cut, geometry: geometry(p.g) })) }) }), `&name=${encodeURIComponent(name)}&km2=${km2.toFixed(3)}&w=${w}&s=${s}&e=${e}&n=${n}`);
  await syncNow();
}
export async function uploadData(d: GameData) { await request("data", session!.code, session!.token, await pack(d)); await syncNow(); }

let weatherCache: { code: string; until: number; w: Promise<Weather> } | null = null;
export function weather(): Promise<Weather> {
  if (weatherCache && weatherCache.code === session!.code && weatherCache.until > Date.now()) return weatherCache.w;
  const w = request("weather", session!.code, session!.token).then((r) => r.json() as Promise<Weather>);
  weatherCache = { code: session!.code, until: Date.now() + 5 * 60000, w };
  w.catch(() => { weatherCache = null; });
  return w;
}
