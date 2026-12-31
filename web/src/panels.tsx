/** Ebenen, Log, Rangliste und Infos */
import { Language } from "./language";
import { known, knownArea, number, tx } from "./i18n";
import { useEffect, useState } from "preact/hooks";
import { act, saveGame, serverNow, state, weather } from "./api";
import { SIZES, type WeatherVar, available } from "./catalog";
import { clockText, dayAndTime, timeOfDay } from "./clock";
import { answerText, detail, title } from "./describe";
import type { Asked } from "./facts";
import { geometry } from "./geo";
import { gps, startSharing, stopSharing } from "./gps";
import { rewardText } from "./hide";
import { HEIGHTS } from "./map";
import { drawArea } from "./maptool";
import { PLACES, TRANSIT } from "./osm";
import { type Now, leaderboard, teamOf } from "./rules";
import { copy, share } from "./share";
import type { Room } from "./types";
import { CatIcon, Check, Choice, Do, NumberField, confirmBox, fail } from "./ui";
import { setView, toggle, view } from "./view";
import { WEATHER, type Overlay, overlay } from "./weather";

export const weatherImage: { v: WeatherVar | null; o: Overlay | null } = { v: null, o: null };

export function LayersPanel({ room }: { room: Room }) {
  const d = state.world?.data, kinds = d ? Object.keys(PLACES).filter((k) => d.pois.some((p) => p.k === k)) : [];
  const priv = room.private, gone = priv.stops.length + priv.pois.length;
  const names = [["water", tx("Gewässer"), "#1c64b4"], ["coast", tx("Küste"), "#178ba3"], ["hsr", tx("Schnellfahrstrecken"), "#d8402f"], ["intl", tx("Staatsgrenze"), "#202f40"]] as const;
  return <div class="stack loose">
    <section><h2>{tx("Karte")}</h2>
      <Check label={tx("Haltestellen")} on={view.stops} set={(stops) => setView({ stops })} hint={view.left && d ? tx("{0} von {1} noch möglich", view.left.stops.size, d.stops.length) : undefined} />
      <Check label={tx("Ausgeschiedene Haltestellen blass zeigen")} on={view.stops && view.goneStops} set={(goneStops) => setView(goneStops ? { goneStops, stops: true } : { goneStops })} hint={view.left && d && view.left.stops.size === d.stops.length && !priv.stops.length ? tx("Bisher ist keine ausgeschieden") : undefined} />
      <Check label={tx("Versteckzonen")} on={view.zones} set={(zones) => setView({ zones })} hint={tx("{0} m um jede Haltestelle, die noch möglich ist", room.settings.zone)} />
      <Check label={tx("Linien")} on={view.lines} set={(lines) => setView({ lines })} />
      <Check label={tx("Ausgeschlossene Fläche abdunkeln")} on={view.clues} set={(clues) => setView({ clues })} hint={tx("Was nach allen Antworten nicht mehr in Frage kommt")} />
    </section>
    <section><h2>{tx("Wetter und Höhe")}</h2>
      <Choice<WeatherVar | "off"> label={tx("Wetterkarte")} value={view.weather ?? "off"} set={(v) => setView({ weather: v === "off" ? null : v })} options={[["off", tx("Aus")], ...(Object.entries(WEATHER).map(([k, x]) => [k as WeatherVar, x.label]) as [WeatherVar, string][])]} />
      <p class="hint">{tx("Aktuelle Werte von Open-Meteo, höchstens 15 Minuten alt. Alle Teams sehen dieselben.")}</p>
      <Check label={tx("Höhenkarte")} on={view.heights} set={(heights) => setView({ heights })} />
    </section>
    <section><h2>{tx("Orte")}</h2>
      <div class="row"><button class="btn small" onClick={() => setView({ pois: kinds })}>{tx("Alle")}</button><button class="btn small" onClick={() => setView({ pois: [] })}>{tx("Keine")}</button></div>
      <div class="checks">{kinds.map((k) => <Check key={k} label={PLACES[k].label} hint={d!.pois.filter((p) => p.k === k).length} colour={PLACES[k].colour} on={view.pois.includes(k)} set={() => setView({ pois: toggle(view.pois, k) })} />)}</div>
      {!d && <p class="loading">{tx("Kartendaten werden geladen")}</p>}
    </section>
    {d && <section><h2>{tx("Grenzen und Wasser")}</h2>
      <div class="checks">{d.admin.map((a, i) => a.units.length > 0 && <Check key={i} label={tx("{0}. Verwaltungsebene", i + 1)} hint={a.units.length === 1 ? a.units[0].n : tx("{0} Einheiten", a.units.length)} on={view.admin.includes(i)} set={() => setView({ admin: toggle(view.admin, i) })} />)}
        {names.map(([k, label, c]) => d.borders[k]?.length > 0 && <Check key={k} label={label} colour={c} on={view.borders.includes(k)} set={() => setView({ borders: toggle(view.borders, k) })} />)}
        {d.land.length > 1 && <Check label={tx("Landmassen")} hint={tx("{0} Stück", d.land.length)} on={view.land} set={(land) => setView({ land })} />}</div>
    </section>}
    <section><h2>{tx("Eigene Ausschlüsse")}</h2>
      <p class="hint">{tx("Tippt auf der Karte auf eine Haltestelle oder einen Ort, um ihn auszuschließen. Ausgeschlossene Orte zählen in euren Fragen nicht mit. Das alles sieht nur euer Team.")}</p>
      {gone > 0 && <><p>{tx("{0} Haltestellen und {1} Orte ausgeschlossen.", priv.stops.length, priv.pois.length)}</p><Do kind="small" on={async () => { if (await confirmBox({ title: tx("Alles wieder einblenden?"), yes: tx("Einblenden") })) await act("private", { stops: [], pois: [] }); }}>{tx("Alle wieder einblenden")}</Do></>}
      {priv.marks.map((m) => <p key={m.id} class="split"><span>{known(m.name)}<small>{m.inside ? tx("Nur innerhalb suchen") : tx("Ausgeschlossen")}</small></span><Do kind="small" on={() => act("private", { marks: priv.marks.filter((x) => x.id !== m.id) })}>{tx("Löschen")}</Do></p>)}
      <div class="row wrap">{([[false, tx("Fläche ausschließen")], [true, tx("Auf Fläche eingrenzen")]] as const).map(([inside, label]) => <Do key={label} kind="small" on={async () => { const g = await drawArea(`${label}.`, state.area); if (g?.length) await act("private", { marks: [...priv.marks, { id: `f${Date.now()}`, name: `Eigene Fläche ${priv.marks.length + 1}`, inside, geometry: geometry(g) }] }); }}>{label}</Do>)}</div>
    </section>
  </div>;
}

export function Legend() {
  const o = weatherImage.o;
  if (!view.weather && !view.heights) return null;
  return <div class="legend">
    {view.weather && o && <div><strong>{WEATHER[view.weather].label}</strong><i style={{ background: `linear-gradient(90deg, ${WEATHER[view.weather].colours.join(",")})` }} /><span><b>{o.low}</b><b>{o.high}</b></span></div>}
    {view.heights && <div><strong>{tx("Höhe")}</strong><i style={{ background: `linear-gradient(90deg, ${HEIGHTS.slice(1, 9).map(([, c]) => c).join(",")})` }} /><span><b>0 m</b><b>200 m</b><b>900 m</b></span></div>}
  </div>;
}
export async function refreshWeather(done: () => void) {
  const v = view.weather;
  if (!v) { weatherImage.v = weatherImage.o = null; done(); return; }
  try {
    const o = overlay(await weather(), v);
    if (view.weather !== v) return;
    if (!o) { setView({ weather: null }); throw new Error(tx("Dafür gibt es gerade keine Wetterdaten.")); }
    weatherImage.v = v; weatherImage.o = o;
  } catch (e) { fail(e); setView({ weather: null }); }
  done();
}

// ------------------------------------------------------------------ Log

export function LogPanel({ room }: { room: Room }) {
  const [only, setOnly] = useState<"all" | "questions">("all");
  type Item = { at: number; q?: Asked; text?: string; type?: string; team?: string | null };
  const items: Item[] = [...room.questions.map((q) => ({ at: q.askedAt, q })), ...(only === "all" ? room.log : [])].sort((a, b) => b.at - a.at);
  const day = (t: number) => new Date(t).toDateString(), many = new Set(items.map((i) => day(i.at))).size > 1;
  return <div class="stack">
    <h1>{tx("Log")}</h1>
    <Choice label={tx("Was das Log zeigt")} value={only} set={setOnly} options={[["all", tx("Alles")], ["questions", tx("Nur Fragen")]]} />
    {!items.length && <p class="empty">{tx("Noch keine Fragen. Sobald die Suche beginnt, stehen sie hier.")}</p>}
    <ol class="log">{items.map((i, k) => <li key={i.q?.id ?? `${i.at}${k}`} class={i.type}>
      <time dateTime={new Date(i.at).toISOString()}>{many && day(i.at) !== day(serverNow()) ? dayAndTime(i.at) : timeOfDay(i.at)}</time>
      {i.q ? <div class="log-q"><CatIcon cat={i.q.cat} size={26} /><div>
        <strong>{title(i.q)}</strong>
        {detail(i.q, room.settings.size) && <small>{detail(i.q, room.settings.size)}</small>}
        <p class={`a ${i.q.state} ${i.q.answer?.value ?? ""}`}>{answerText(i.q)}</p>
        {i.q.answer?.note && <small>„{i.q.answer.note}“</small>}
        <small>{i.q.by}, {teamOf(room, i.q.team).name}{i.q.answeredAt && i.q.state === "answered" ? tx(", beantwortet {0}", timeOfDay(i.q.answeredAt)) : ""}{rewardText(i.q) && i.q.state !== "dropped" && i.q.answeredAt && i.q.state !== "veto" ? `. ${rewardText(i.q)[0].toUpperCase() + rewardText(i.q).slice(1)}` : ""}</small>
        {i.q.params.at && <button class="link" onClick={() => setView({ hit: { source: "asked", id: i.q!.id }, panel: "map" })}>{tx("Auf der Karte zeigen")}</button>}
      </div></div> : <div class="log-e">{i.team && <b class="dot" style={{ background: teamOf(room, i.team).colour }} title={teamOf(room, i.team).name} />}<p>{known(i.text ?? "")}{i.type === "pause" && <small>{teamOf(room, i.team!).name}</small>}</p></div>}
    </li>)}</ol>
  </div>;
}

// ------------------------------------------------------------------ Rangliste

export function ScorePanel({ room, t }: { room: Room; t: number }) {
  const rows = leaderboard(room, t), host = room.host === room.me.id;
  return <div class="stack">
    <h1>{tx("Rangliste")}</h1>
    <ol class="ranks">{rows.map((x, i) => <li key={x.team.id}>
      <div class="rank"><i>{x.best ? i + 1 : ""}</i><b class="dot" style={{ background: x.team.colour }} /><strong>{x.team.name}{x.running && <small>{tx("versteckt sich gerade")}</small>}</strong><span class="digits">{x.rounds.length ? clockText(x.best) : "–"}</span></div>
      {x.rounds.map(({ r, s }) => <div key={r.n} class="rank-round">
        <span>{tx("Runde {0}{1}", r.n + 1, r.foundAt && r.station ? `, ${r.station.n}` : "")}</span><span class="digits">{clockText(s.total)}</span>
        {Math.abs(s.total - s.hidden) > 999 && <small>{tx("Versteckzeit {0}{1}{2}{3}", clockText(s.hidden), s.credits ? tx(", Gutschriften {0}", clockText(s.credits)) : "", s.bonus ? tx(", Time Bonus {0}", clockText(s.bonus)) : "", s.percent ? tx(", Time Bonus in Prozent {0}", clockText(s.percent)) : "")}</small>}
        {r.foundAt && (r.team === room.me.team || host) && <Bonus room={room} n={r.n} />}
      </div>)}
    </li>)}</ol>
    <p class="hint">{tx("Es zählt die beste einzelne Runde jedes Teams. Pausen, Umzüge und überfällige Antworten sind schon abgezogen.")}</p>
  </div>;
}
function Bonus({ room, n }: { room: Room; n: number }) {
  const b = room.rounds[n].bonus, [open, setOpen] = useState(false), [m, setM] = useState(b.minutes), [p, setP] = useState(b.percent);
  if (!open) return <button class="link" onClick={() => setOpen(true)}>{b.set ? tx("Time Bonus ändern") : tx("Time Bonus von der Hand eintragen")}</button>;
  return <form class="fields inset" onSubmit={(e) => e.preventDefault()}>
    <NumberField label={tx("Time Bonus")} unit={tx("Minuten")} value={m} min={0} max={3000} onChange={setM} />
    {room.settings.expansion && <NumberField label={tx("Time Bonus in Prozent")} unit="%" value={p} min={0} max={500} onChange={setP} />}
    <Do kind="primary" on={async () => { await act("bonus", { round: n, minutes: m, percent: p }); setOpen(false); }}>{tx("Speichern")}</Do>
  </form>;
}

// ------------------------------------------------------------------ Infos

export function InfoPanel({ room, now, awake, setAwake }: { room: Room; now: Now; awake: boolean; setAwake: (v: boolean) => void }) {
  const s = room.settings, d = state.world?.data, host = room.host === room.me.id, can = "Notification" in window, [ask, setAsk] = useState(can ? Notification.permission : "denied");
  useEffect(() => { if (can) setAsk(Notification.permission); }, []);
  const facts: [string, string][] = [
    [tx("Spielart"), `${s.mode === "expert" ? "Expert Mode" : "Hide and Seek"}${s.expansion ? tx(" mit Erweiterung") : ""}`],
    [tx("Spielgebiet"), `${knownArea(s.areaName)}, ${number(s.km2)} km²`], ...(s.start ? [[tx("Startpunkt"), s.start.n] as [string, string]] : []), [tx("Größe"), tx("{0}, {1} Fragen", SIZES[s.size].label, available(s.mode, s.size).length)],
    [tx("Verkehrsmittel"), s.modes.map((m) => TRANSIT[m].label).join(", ")], [tx("Versteckzone"), tx("{0} m Radius", s.zone)], [tx("Versteckphase"), tx("{0} Minuten", s.hiding)],
    [tx("Antwortzeit"), tx("5 Minuten, Fotos {0} Minuten", s.photo)], [tx("Zeit für Move"), tx("{0} Minuten", s.move)], [tx("Runden"), tx("{0} je Team", s.rounds)],
    ...(s.endAt ? [[tx("Spielende"), dayAndTime(s.endAt)] as [string, string]] : []), ...(s.rest ? [[tx("Ruhezeit"), tx("{0} bis {1} Uhr", s.rest.from, s.rest.to)] as [string, string]] : []),
    [tx("Reihenfolge"), room.order.map((x) => teamOf(room, x).name).join(tx(", dann "))],
  ];
  return <div class="stack loose">
    <h1>{tx("Infos")}</h1>
    <section><h2>{tx("Dieses Gerät")}</h2>
      <Language />
      <Check label={tx("Standort mit dem Team teilen")} on={gps.on} set={(on) => (on ? startSharing() : stopSharing())} hint={now.hider ? tx("Sieht nur euer Team.") : tx("Sehen euer Team, die anderen Suchenden und das Versteck-Team.")} />
      {gps.error && <p class="warn">{gps.error}</p>}
      <Check label={tx("Bildschirm anlassen")} on={awake} set={setAwake} />
      {can && <Check label={tx("Mitteilungen bei Fragen, Antworten und Pausen")} on={ask === "granted"} disabled={ask !== "default"} hint={ask === "denied" ? tx("Im Browser gesperrt.") : tx("Solange diese Seite offen ist.")} set={() => Notification.requestPermission().then(setAsk)} />}
    </section>
    <section><h2>{tx("Raum")}</h2>
      <p class="split"><span>{tx("Raumcode")}<small>{tx("Zum Nachkommen braucht man auch die Team-PIN")}</small></span><button class="code" onClick={() => copy(room.code, tx("Raumcode"))}>{room.code}</button></p>
      <p class="split"><span>{tx("PIN von {0}", teamOf(room, room.me.team).name)}<small>{tx("Nur für euer Team")}</small></span><strong class="digits">{room.pin}</strong></p>
      <Do kind="small" on={() => share(room.code, room.title)}>{tx("Link teilen")}</Do>
    </section>
    <section><h2>{tx("Spielstand")}</h2>
      <p>{tx("Werdet ihr heute nicht fertig? Sichert das Spiel und setzt es später fort.")}</p>
      <Do kind="small" on={async () => { if (room.status !== "running" || await confirmBox({ title: tx("Spielstand sichern?"), body: tx("Das Spiel wird dabei pausiert, bis jemand auf „Weiter“ drückt. Das Versteck kann aus der Datei niemand auslesen. Notiert euch eure Team-PIN {0}, damit kommt ihr auch mit einem neuen Gerät wieder ins Team.", room.pin), yes: tx("Sichern") })) await saveGame(room.title); }}>{tx("Spielstand sichern")}</Do>
    </section>
    <section><h2>{tx("Spielregeln dieser Runde")}</h2><dl class="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
    <section><h2>{tx("Karten je Antwort")}</h2>
      <dl class="facts">{(s.mode === "expert" ? [[tx("Zuordnung"), tx("2 ziehen, 1 behalten, bei Nein 4 und 2")], [tx("Radar, Thermometer"), tx("2 ziehen, 1 behalten, bei Nein oder Kälter 4 und 2")], [tx("Wetter"), tx("2 ziehen, 1 behalten")], [tx("Foto"), tx("1 ziehen")]] : [[tx("Zuordnung, Messen"), tx("3 ziehen, 1 behalten")], [tx("Radar, Thermometer"), tx("2 ziehen, 1 behalten")], [tx("Tentakel"), tx("4 ziehen, 2 behalten")], [tx("Foto"), tx("1 ziehen")]]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p class="hint">{tx("Wer zu spät antwortet, zieht nichts, und die Versteckuhr steht bis zur Antwort.")}</p>
    </section>
    <section><h2>Teams</h2><ul class="plain">{room.teams.map((x) => <li key={x.id} class="team-row still"><b class="dot" style={{ background: x.colour }} /><span><strong>{x.name}</strong><small>{room.members.filter((m) => m.team === x.id).map((m) => m.name).join(", ")}</small></span></li>)}</ul></section>
    {d && <section><h2>{tx("Kartendaten")}</h2><p>{tx("Stand {0} Uhr: {1} Haltestellen, {2} Linien, {3} Orte.", dayAndTime(d.at), d.stops.length, d.lines.length, d.pois.length)}</p>
      {d.missing.length > 0 && <p class="warn">{tx("Nicht geladen: {0}.", d.missing.map((x) => known(x)).join(", "))}</p>}
      {d.unknown.length > 0 && <details><summary>{tx("{0} Linien ohne Zuordnung", d.unknown.length)}</summary><p class="hint">{tx("Sie fehlen auf der Karte: {0}", d.unknown.slice(0, 60).join(", "))}</p></details>}</section>}
    <section><div class="row wrap">
      {room.status === "running" && host && <Do on={async () => { if (await confirmBox({ title: tx("Spiel beenden?"), body: tx("Die laufende Runde wird mit der bisherigen Zeit gewertet. Das lässt sich nicht zurücknehmen."), yes: tx("Spiel beenden"), danger: true })) await act("finish"); }}>{tx("Spiel beenden")}</Do>}
      <a class="btn" href="#">{tx("Zur Startseite")}</a>
      <Do on={async () => { if (await confirmBox({ title: tx("Raum verlassen?"), body: tx("Zurück kommst du nur mit Raumcode und Team-PIN."), yes: tx("Verlassen"), danger: true })) await act("remove", { member: room.me.id }); }}>{tx("Raum verlassen")}</Do>
    </div></section>
  </div>;
}
