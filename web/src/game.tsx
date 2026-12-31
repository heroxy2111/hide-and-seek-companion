/** Spielansicht: links Uhr und Fragen, in der Mitte die Karte, rechts Log, Rangliste und Infos */
import { LOCALE, known, tx } from "./i18n";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Feature } from "geojson";
import { act, onChange, state, useStore } from "./api";
import { AskPanel } from "./ask";
import { clockText, timeOfDay } from "./clock";
import { answerText, title } from "./describe";
import { toP } from "./facts";
import { type P, circle, farText, metres, subtract, unionAll } from "./geo";
import { gps } from "./gps";
import { HidePanel, StationAsk } from "./hide";
import { EMPTY, type GameMap, type Hit, area as areaFeature, collection, startMark, lines, point } from "./map";
import { MapBox, stopTool, tool } from "./maptool";
import { PLACES, TRANSIT } from "./osm";
import { InfoPanel, LayersPanel, Legend, LogPanel, ScorePanel, refreshWeather, weatherImage } from "./panels";
import { type Now, answerLeft, countdown, current, leaderboard, score, teamOf, valid } from "./rules";
import type { Room } from "./types";
import { Do, Foot, Icon, Stripes, confirmBox, toast, useClock } from "./ui";
import { type Panel, mySpot, refreshLeft, resetView, setView, toggle, view } from "./view";

// ------------------------------------------------------------------ Mitteilungen

function tell(text: string, tag: string, quiet = false) {
  if (!quiet) toast(text);
  navigator.vibrate?.([180, 80, 180]);
  if (document.hidden && "Notification" in window && Notification.permission === "granted") {
    // Auf Android darf eine Seite Mitteilungen nicht direkt erzeugen. Dann bleibt es beim Vibrieren.
    try { new Notification("Hide and Seek", { body: text, tag, icon: "./icon-192.png" }); } catch { /* egal */ }
  }
}
function news(before: Room | null, after: Room) {
  if (!before || before.code !== after.code || after.status === "lobby") return;
  const old = new Map(before.questions.map((q) => [q.id, q]));
  for (const q of after.questions) {
    const was = old.get(q.id), hider = after.rounds[q.round]?.team === after.me.team;
    if (was?.state === q.state && was.q === q.q) continue;
    if (hider && q.state === "open") tell(tx("Neue Frage. {0}", title(q)), "frage");
    else if (hider && q.state === "thermo" && !was) tell(tx("Die Suchenden starten ein Thermometer. {0}", title(q)), "frage");
    else if (!hider && was && ["answered", "veto"].includes(q.state)) tell(tx("{0}. Antwort: {1}", title(q), answerText(q)), "antwort");
    else if (!hider && was && was.q !== q.q) tell(tx("Das Versteck-Team hat Randomize gespielt."), "antwort");
  }
  for (const l of after.log.slice(before.log.length)) if (["pause", "resume", "found", "end", "move", "hide", "load"].includes(l.type) && (l.team !== after.me.team || l.type === "hide")) tell(known(l.text), l.type);
}

function useAwake(): [boolean, (v: boolean) => void] {
  const [on, set] = useState(false);
  useEffect(() => {
    if (!on) return;
    let lock: WakeLockSentinel | null = null, live = true;
    const take = () => { if (!document.hidden) navigator.wakeLock?.request("screen").then((l) => { if (live) lock = l; else void l.release(); }, () => {}); };
    if (!navigator.wakeLock) { toast(tx("Dieser Browser kann den Bildschirm nicht anlassen."), true); set(false); return; }
    take();
    document.addEventListener("visibilitychange", take);
    return () => { live = false; document.removeEventListener("visibilitychange", take); void lock?.release(); };
  }, [on]);
  return [on, set];
}

// ------------------------------------------------------------------ Karte füllen

const key = (...v: unknown[]) => JSON.stringify(v);
function useMapData(map: GameMap | null, room: Room, now: Now, t: number) {
  const w = state.world, d = w?.data, left = view.left, r = now.round, zone = room.settings.zone;
  const put = (deps: unknown[], f: () => void) => useEffect(() => { if (map) f(); }, [map, ...deps]);
  put([state.area], () => void map!.setArea(state.area).then(() => map!.fit(undefined, false)));
  put([room.settings.start?.id], () => void map!.set("start", startMark(room.settings.start)));
  put([d, view.lines], () => void map!.set("lines", d && view.lines ? collection(d.lines.map((l) => lines(l.w.map((i) => d.ways[i]), { c: l.c ?? TRANSIT[l.m]?.colour ?? "#6f7b87" }))) : EMPTY));
  put([d, view.stops, view.goneStops, left, room.private.stops.join()], () => void map!.set("stops", d && view.stops ? collection(d.stops.map((s) => ({ s, off: room.private.stops.includes(s.id) || (left ? !left.stops.has(s.id) : false) })).filter((x) => view.goneStops || !x.off)
    .map(({ s, off }) => point(s.p, { id: s.id, n: s.n, off, lit: !!left && left.stops.size < d.stops.length }))) : EMPTY));
  // Nur Haltestellen, die noch in Frage kommen. Ihre Zonen verschmelzen, sonst werden sie in der Stadt immer dunkler.
  put([d, view.zones, left, room.private.stops.join(), zone], () => void map!.set("zones", d && view.zones ? areaFeature(unionAll(d.stops.filter((s) => !room.private.stops.includes(s.id) && (!left || left.stops.has(s.id))).map((s) => circle(s.p, zone, d.stops.length > 1000 ? 32 : 64)))) : EMPTY));
  put([d, view.pois.join(), room.private.pois.join()], () => void map!.set("pois", d ? collection(d.pois.filter((p) => view.pois.includes(p.k)).map((p) => point(p.p, { id: p.id, n: p.n, c: PLACES[p.k].colour, off: room.private.pois.includes(p.id) }))) : EMPTY));
  put([left, view.clues, w], () => { const gone = w && left && view.clues ? subtract(w.area, left.area) : []; void map!.set("out", gone.length ? areaFeature(gone) : EMPTY); });
  put([d, view.admin.join(), view.borders.join(), view.land], () => {
    const f: Feature[] = [], tone = ["#87409a", "#8a6d1f", "#178ba3", "#c2185b"];
    for (const i of view.admin) f.push(...(d?.admin[i]?.units ?? []).map((u) => areaFeature(u.g, { c: tone[i] })));
    const c: Record<string, string> = { water: "#1c64b4", coast: "#178ba3", hsr: "#d8402f", intl: "#202f40" };
    for (const k of view.borders) if (d?.borders[k]) f.push(lines(d.borders[k], { c: c[k] }));
    if (view.land && d) f.push(...d.land.map((p) => areaFeature([p], { c: "#5d9c23" })));
    void map!.set("borders", collection(f));
  });
  put([key(room.private.marks)], () => void map!.set("marks", collection(room.private.marks.map((m) => ({ type: "Feature", properties: { c: m.inside ? "#2c8a43" : "#e63337" }, geometry: m.geometry }) as Feature))));
  put([key(valid(room, r).map((q) => q.id), r.epoch)], () => void map!.set("asked", collection(valid(room, r).filter((q) => q.params.at).map((q) => point(toP(q.params.at!), { id: q.id })))));
  put([view.preview], () => void map!.set("preview", collection(view.preview)));
  // Kreis um die eigene Haltestelle, um die angetippte und um offene Zeitfallen
  const picked = view.hit?.source === "stops" ? d?.stops.find((s) => s.id === view.hit!.id) : null;
  put([key(r.station, picked?.id, zone, r.traps, r.moves.length, now.phase)], () => void map!.set("zone", collection([
    ...(r.station ? [areaFeature([circle(toP(r.station), zone)], { c: "#f37a3a" })] : []), ...(picked && picked.id !== r.station?.id ? [areaFeature([circle(picked.p, zone)], { c: "#202f40" })] : []),
    ...r.traps.filter((x) => !x.hit).map((x) => areaFeature([circle(toP(x), 60, 24)], { c: "#e63337" })),
  ])));
  const spot = now.hider ? mySpot(room, t) : null;
  put([key(spot?.from === "pin" && spot.at)], () => void map!.set("pin", spot?.from === "pin" ? point(toP(spot.at), { c: "#e63337" }) : EMPTY));
  const people = state.positions.filter((p) => t - p.seen < 900000), me = gps.on ? gps.fix : null;
  put([key(people, me?.lat, me?.lon, Math.floor(t / 30000))], () => void map!.set("people", collection([
    ...people.filter((p) => !(me && p.m === room.me.id)).map((p) => point(toP(p), { id: p.m, n: room.members.find((m) => m.id === p.m)?.name ?? "", c: teamOf(room, p.team).colour, old: t - p.seen > 120000 })),
    ...(me ? [areaFeature([circle(toP(me), Math.max(5, Math.min(me.acc, 3000)), 48)], { c: "#1c64b4" }), point(toP(me), { id: room.me.id, n: tx("Du"), c: "#1c64b4", old: false })] : []),
  ])));
  put([view.heights], () => void map!.show(["hoehe", "hoehe-schatten"], view.heights));
  put([view.weather, Math.floor(t / 900000)], () => { void refreshWeather(() => { const o = weatherImage.o; void map!.setImage(o?.url ?? null, o?.box); setView({}); }); });
}

// ------------------------------------------------------------------ Anzeigetafel

const Digits = ({ text }: { text: string }) => <span class="digits big" aria-hidden="true">{[...text].map((c, i) => <i key={text.length - i} class={/\d/.test(c) ? "" : "sep"}>{c}</i>)}</span>;

function Board({ room, now, t }: { room: Room; now: Now; t: number }) {
  const r = now.round, end = now.hidingEnd, name = now.hidingTeam.name;
  let big = "", head = "", sub = "";
  if (room.status === "finished") { const top = leaderboard(room, t)[0]; big = clockText(top?.best ?? 0); head = top?.best ? tx("Sieg für {0}", top.team.name) : tx("Spiel beendet"); sub = tx("Beste Versteckzeit. Alle Zeiten stehen in der Rangliste."); }
  else if (now.phase === "plan") { big = clockText(countdown(room, r, now.phase, t)); head = tx("Runde {0}: {1} versteckt sich", r.n + 1, name); sub = tx("Zehn Minuten zum Planen, dann geht es von selbst los"); }
  else if (now.phase === "wait") { big = clockText(countdown(room, r, now.phase, t)); head = tx("{0} versteckt sich zuerst", name); sub = now.pause ? tx("Der Beginn verschiebt sich um die Pause") : tx("Beginn {0} Uhr", timeOfDay(r.hidingStart!)); }
  else if (now.phase === "hiding") {
    big = clockText(countdown(room, r, now.phase, t)); head = now.hider ? tx("Sucht euch ein Versteck") : tx("Gesucht: {0}", name); sub = end ? tx("Die Suche beginnt um {0} Uhr", timeOfDay(end)) : tx("Danach beginnt die Suche");
  } else {
    big = clockText(score(room, r.n, t).total); head = now.hider ? tx("Ihr werdet gesucht") : tx("Gesucht: {0}", name);
    const best = leaderboard(room, t).filter((x) => x.team.id !== r.team && x.best)[0];
    sub = now.moving ? tx("Umzug{0}, die Versteckuhr steht", now.movingUntil ? tx(" bis {0} Uhr", timeOfDay(now.movingUntil)) : "") : best ? tx("Zu schlagen: {0} von {1}", clockText(best.best), best.team.name) : tx("Runde {0} von {1}", r.n + 1, room.order.length * room.settings.rounds);
  }
  const rest = now.paused && !now.pause, late = now.open && now.deadline !== null && now.deadline < t;
  return <>
    <header class="head">
      <div class="clock" role="timer" aria-label={`${head}, ${big}`}><Digits text={big} /></div>
      <div class="head-main"><h1>{head}</h1><p>{state.offline ? tx("Keine Verbindung. Die Uhr läuft weiter, neue Fragen kommen später.") : sub}</p></div>
      {room.status === "running" && (now.pause
        ? <Do kind="primary" on={() => act("resume")}><Icon name="play" />{tx("Weiter")}</Do>
        : <Do on={async () => { const why = await confirmBox({ title: tx("Spiel pausieren?"), body: tx("Alle Uhren stehen dann still. Die Begründung sehen alle Teams."), input: { label: tx("Begründung"), max: 200 }, yes: tx("Pausieren") }); if (why) await act("pause", { reason: why }); }}><Icon name="pause" />{tx("Pause")}</Do>)}
    </header>
    <Stripes run={!!now.open && !now.paused} />
    {(now.pause || rest) && <div class="ticker still" role="alert"><p><strong>{now.pause ? tx("Pause") : tx("Ruhezeit")}</strong> {now.pause ? tx(t - now.pause.from > 20 * 3600000 ? "{0} ({1}, {2}, seit {4})" : "{0} ({1}, {2}, seit {3} Uhr)", known(now.pause.reason), now.pause.by, teamOf(room, now.pause.team).name, timeOfDay(now.pause.from), new Date(now.pause.from).toLocaleDateString(LOCALE, { day: "numeric", month: "long" })) : tx("Die Uhren stehen bis {0} Uhr.", room.settings.rest?.to)}</p></div>}
    {now.open && !now.pause && !rest && <button class={late ? "ticker late" : "ticker"} onClick={() => setView({ panel: "ask" })}><p><strong>{title(now.open)}</strong> {answerText(now.open)}</p>{answerLeft(room, now.open, t) !== null && <span class="digits">{clockText(answerLeft(room, now.open, t)!)}</span>}</button>}
  </>;
}

/** Zeigt einmal, wen das Los getroffen hat. */
function Draw({ room, done }: { room: Room; done: () => void }) {
  const names = room.teams.map((t) => t.name), winner = teamOf(room, room.order[0]), calm = matchMedia("(prefers-reduced-motion: reduce)").matches, [i, setI] = useState(calm ? -1 : 0);
  useEffect(() => {
    if (i < 0) return;
    if (i > 14) { setI(-1); return; }
    const timer = setTimeout(() => setI(i + 1), 60 + i * 16);
    return () => clearTimeout(timer);
  }, [i]);
  return <div class="veil"><div class="lot" role="alertdialog" aria-label={tx("Auslosung")}>
    <p>{tx("Dieses Team versteckt sich zuerst")}</p><h1 key={i} class={i < 0 ? "drawn" : "flip"}>{i < 0 ? winner.name : names[i % names.length]}</h1><Stripes run={i >= 0} />
    {i < 0 && <><p>{room.order.length > 1 && tx("Danach {0}.", room.order.slice(1).map((x) => teamOf(room, x).name).join(tx(", dann ")))}</p><button class="btn primary big" autofocus onClick={done}>{winner.id === room.me.team ? tx("Los geht’s") : tx("Zur Karte")}</button></>}
  </div></div>;
}

// ------------------------------------------------------------------ Angetipptes

function HitCard({ room, now, t }: { room: Room; now: Now; t: number }) {
  const h = view.hit, d = state.world?.data;
  if (!h || !d) return null;
  const close = <button class="btn small icon-btn" aria-label={tx("Schließen")} onClick={() => setView({ hit: null })}><Icon name="close" size={16} /></button>;
  const flip = (k: "stops" | "pois", id: string) => act("private", { [k]: toggle(room.private[k], id) });
  if (h.source === "stops") {
    const s = d.stops.find((x) => x.id === h.id);
    if (!s) return null;
    const off = room.private.stops.includes(s.id), out = view.left && !off && !view.left.stops.has(s.id), can = now.hider && ["hiding", "seeking"].includes(now.phase) && !now.round.station;
    return <div class="hit"><div class="split"><h2>{s.n}</h2>{close}</div>
      <p>{s.l.map((i) => d.lines[i]).slice(0, 14).map((l) => <b key={l.k} class="line-no" style={{ background: TRANSIT[l.m]?.colour }}>{l.r || TRANSIT[l.m]?.one}</b>)}</p>
      {out && <p class="hint">{tx("Nach den bisherigen Antworten nicht mehr möglich.")}</p>}
      <div class="row wrap">{can && <Do kind="primary" on={async () => { await act("station", { station: { id: s.id, n: s.n, lat: s.p[1], lon: s.p[0] } }); setView({ hit: null }); }}>{tx("Hier ist unsere Zone")}</Do>}
        <Do on={() => flip("stops", s.id)}>{off ? tx("Wieder einblenden") : tx("Ausschließen")}</Do></div></div>;
  }
  if (h.source === "pois") {
    const p = d.pois.find((x) => x.id === h.id);
    if (!p) return null;
    const off = room.private.pois.includes(p.id);
    return <div class="hit"><div class="split"><h2>{p.n}</h2>{close}</div><p>{PLACES[p.k].one}{off && tx(", zählt in euren Fragen nicht mit")}</p><div class="row"><Do on={() => flip("pois", p.id)}>{off ? tx("Wieder mitzählen") : tx("Ausschließen")}</Do></div></div>;
  }
  if (h.source === "people") {
    const p = state.positions.find((x) => x.m === h.id), m = room.members.find((x) => x.id === h.id);
    return m ? <div class="hit"><div class="split"><h2>{m.name}</h2>{close}</div><p>{teamOf(room, m.team).name}{p && tx(", Stand {0} Uhr", timeOfDay(p.seen))}{p && now.hider && now.round.station && tx(", {0} von eurer Haltestelle", farText(metres(toP(p), toP(now.round.station))))}{p && t - p.seen > 120000 && tx(". Der Standort ist veraltet.")}</p></div> : null;
  }
  const q = room.questions.find((x) => x.id === h.id);
  return q ? <div class="hit"><div class="split"><h2>{title(q)}</h2>{close}</div><p>{tx("{0}. Gestellt um {1} Uhr von {2}.", answerText(q), timeOfDay(q.askedAt), q.by)}</p></div> : null;
}

// ------------------------------------------------------------------ Seite

const TABS: Record<Panel, [string, string]> = { map: [tx("Karte"), "map"], ask: [tx("Fragen"), "ask"], layers: [tx("Ebenen"), "layers"], log: [tx("Log"), "log"], score: [tx("Rangliste"), "trophy"], info: [tx("Infos"), "info"] };
const drawn = new Set<string>();

export function Game({ room }: { room: Room }) {
  useStore();
  const t = useClock(1000), now = current(room, t), map = useRef<GameMap | null>(null), [ready, setReady] = useState(false), [awake, setAwake] = useAwake();
  const fresh = room.rounds.length === 1 && !room.questions.length && room.log.length > 0 && t - room.log[0].at < 60000 && !drawn.has(room.code), [showDraw, setShowDraw] = useState(fresh);
  const wide = useMedia("(min-width: 1180px)"), phone = useMedia("(max-width: 799px)");
  useEffect(() => { resetView(); setView({ panel: matchMedia("(max-width: 799px)").matches ? "map" : "ask" }); const off = onChange(news); return () => { off(); stopTool(); }; }, [room.code]);
  useEffect(() => refreshLeft(room));
  useMapData(ready ? map.current : null, room, now, t);
  useEffect(() => {
    const h = view.hit;
    if (h?.source !== "asked") return;
    const q = room.questions.find((x) => x.id === h.id);
    if (q?.params.at) map.current?.goTo(toP(q.params.at));
  }, [view.hit]);

  // Nach der Versteckzeit und nach jedem Move braucht die Runde eine Haltestelle.
  const homeless = now.hider && now.phase === "seeking" && !now.moving && !now.round.station && !!state.world, place = `${room.code}${now.round.n}.${now.round.epoch}`, [later, setLater] = useState("");
  useEffect(() => { if (homeless) tell(tx("Die Zeit zum Verstecken ist um. Gebt eure Haltestelle an."), "haltestelle", true); }, [homeless, place]);

  const tap = (_: P, h: Hit | null) => setView({ hit: h });
  const over = room.status === "finished", last = room.rounds[room.rounds.length - (now.phase === "plan" ? 2 : 1)];
  const undo = last?.ended === "found" && <Do kind="small" on={async () => { if (await confirmBox({ title: tx("Doch nicht gefunden?"), body: tx("Die Runde von {0} läuft dann weiter, als wäre nichts gewesen.", teamOf(room, last.team).name), yes: tx("Runde fortsetzen") })) await act("unfound"); }}>{tx("Doch nicht gefunden")}</Do>;
  const asking = over ? <div class="stack"><p class="empty">{tx("Das Spiel ist vorbei. Alle Fragen stehen im Log.")}</p>{undo}</div> : <>
    {undo && <div class="undo">{undo}</div>}{now.hider ? <HidePanel room={room} now={now} t={t} /> : <AskPanel room={room} now={now} t={t} foot={now.phase === "seeking" && <SeekerActions room={room} now={now} />} found={now.phase === "seeking" && <Found now={now} />} />}</>;
  const body = (p: Panel) => p === "ask" ? asking : p === "layers" ? <LayersPanel room={room} /> : p === "log" ? <LogPanel room={room} /> : p === "score" ? <ScorePanel room={room} t={t} /> : p === "info" ? <InfoPanel room={room} now={now} awake={awake} setAwake={setAwake} /> : null;
  const label = (p: Panel) => (p === "ask" && now.hider && !over ? tx("Versteck") : TABS[p][0]);
  const tabs = (list: Panel[], on: Panel, set: (p: Panel) => void) => <nav class="tabs" aria-label={tx("Bereiche")}>{list.map((p) => <button key={p} class={on === p ? "on" : ""} aria-current={on === p ? "page" : undefined} onClick={() => { set(p); }}><Icon name={TABS[p][1]} /><span>{label(p)}</span>{p === "ask" && now.open && (now.hider ? now.open.state === "open" : now.open.state !== "open") && <b class="badge" aria-label={tx("Offene Frage")} />}</button>)}</nav>;
  const main = (wide && !["ask", "layers"].includes(view.panel)) || (!phone && view.panel === "map") ? "ask" : view.panel;
  const surface = (p: Panel) => (["log", "score", "info"].includes(p) ? "panel-body paper" : "panel-body");
  return (
    <div class={`game ${tool.now ? "picking" : ""} ${main === "map" ? "map-only" : ""}`}>
      <div class="top"><Board room={room} now={now} t={t} /></div>
      <aside class="panel">
        {tabs(wide ? ["ask", "layers"] : [...(phone ? ["map" as const] : []), "ask", "layers", "log", "score", "info"], main, (panel) => setView({ panel }))}
        <div class={surface(main)} key={main}>{state.loadError && <p class="warn">{state.loadError}</p>}{body(main)}</div>
      </aside>
      <MapBox onMap={(m) => { map.current = m; setReady(true); }} onTap={tap}>
        <div class="map-buttons">
          <button class="btn icon-btn" title={tx("Ganzes Spielgebiet")} aria-label={tx("Ganzes Spielgebiet")} onClick={() => map.current?.fit()}><Icon name="fit" /></button>
          {gps.on && gps.fix && <button class="btn icon-btn" title={tx("Zu mir")} aria-label={tx("Zu mir")} onClick={() => map.current?.goTo(toP(gps.fix!), 14)}><Icon name="gps" /></button>}
        </div>
        <Legend />
        {view.left && state.world && now.phase === "seeking" && !view.hit && <p class="count"><strong>{view.left.stops.size}</strong>{tx(" von {0} Haltestellen möglich", state.world.data.stops.length)}</p>}
        {view.left && view.left.stops.size === 0 && now.phase === "seeking" && <p class="mapnote">{tx("Keine Haltestelle passt mehr zu allen Antworten. Prüft im Log, ob eine Antwort falsch war, und eure eigenen Ausschlüsse.")}</p>}
        {homeless && !view.hit && !tool.now && <p class="mapnote">{tx("Tippt auf eure Haltestelle.")}</p>}
        {!state.world && <p class="mapnote">{state.loadError ?? tx("Kartendaten werden geladen")}</p>}
        <HitCard room={room} now={now} t={t} />
      </MapBox>
      {wide && <aside class="panel right paper">{tabs(["log", "score", "info"], view.side, (side) => setView({ side }))}<div class="panel-body paper" key={view.side}>{body(view.side)}</div></aside>}
      {homeless && later !== place && !showDraw && !tool.now && <StationAsk room={room} t={t} close={() => { setLater(place); if (phone) setView({ panel: "map" }); }} />}
      {showDraw && <Draw room={room} done={() => { drawn.add(room.code); setShowDraw(false); }} />}
    </div>
  );
}

const Found = ({ now, kind = "" }: { now: Now; kind?: string }) => <Do kind={kind} on={async () => { if (await confirmBox({ title: tx("{0} gefunden?", now.hidingTeam.name), body: tx("Die Versteckuhr stoppt sofort. Aus Versehen gedrückt lässt es sich zurücknehmen, solange die nächste Runde noch nicht läuft."), yes: tx("Gefunden") })) await act("found"); }}>{tx("Gefunden")}</Do>;
function SeekerActions({ room, now }: { room: Room; now: Now }) {
  const traps = now.round.traps.filter((x) => !x.hit);
  return <Foot>
    {traps.length > 0 && <p class="hint">{tx("Offene Time Traps: {0}", traps.map((x) => `${x.n} (${x.minutes} min)`).join(", "))}</p>}
    <Found now={now} kind="primary big" />
  </Foot>;
}
function useMedia(q: string) {
  const [wide, set] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => set(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return wide;
}
