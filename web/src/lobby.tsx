import { Language } from "./language";
import { knownArea, known, number, tx } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Place, act, placeShape, searchPlace, serverNow, state, suggestPlace, uploadArea, uploadData, useStore } from "./api";
import { parseArea } from "./area";
import { SIZES, type Size, available, spanText, suggestSize } from "./catalog";
import { toAt } from "./facts";
import { type Multi, type P, boxOf, circle, polygons, squareKm } from "./geo";
import { type GameMap, startMark } from "./map";
import { MapBox, drawArea, pickPoint } from "./maptool";
import { type Part, areaTitle, merge, without } from "./parts";
import { type Idea, suggestStart } from "./start";
import { TRANSIT, loadAll, loadTransit } from "./osm";
import type { Room } from "./types";
import { Check, Choice, Do, Field, Foot, Icon, NumberField, confirmBox, fail, toast } from "./ui";
import { copy, share } from "./share";
import { dayAndTime } from "./clock";

const local = (t: number | null) => { if (!t) return ""; const d = new Date(t); return new Date(t - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

export function Lobby({ room }: { room: Room }) {
  const store = useStore(), host = room.host === room.me.id, s = room.settings, map = useRef<GameMap | null>(null);
  const [loading, setLoading] = useState<{ label: string; step: number; of: number } | null>(null);
  const [counted, setCounted] = useState<{ key: string; n: number } | null>(null);
  const set = (more: Record<string, unknown>) => act("settings", more).catch(fail);
  const key = `${room.areaV}|${s.modes.join()}`, stations = counted?.key === key ? counted.n : null;
  const hours = s.startAt && s.endAt && s.endAt > s.startAt ? (s.endAt - s.startAt) / 3600000 : null;
  const idea = useMemo(() => (room.areaV ? suggestSize(s.km2, hours, stations) : null), [room.areaV, s.km2, hours, stations]);

  useEffect(() => { void map.current?.setArea(store.area).then(() => map.current?.fit()); }, [store.area]);
  useEffect(() => { void map.current?.set("start", startMark(s.start)); }, [s.start?.id]);
  const net = useRef<{ key: string; t: ReturnType<typeof loadTransit> } | null>(null);
  /** Haltestellen für Größe und Startpunkt, für dieselbe Auswahl nur einmal geladen */
  const transit = async () => {
    if (net.current?.key !== key) net.current = { key, t: loadTransit(state.area!, s.modes) };
    const mine = net.current;
    try {
      const t = await mine.t;
      setCounted({ key, n: t.stops.length });
      return t;
    } catch (e) { if (net.current === mine) net.current = null; throw e; }
  };
  // Solange niemand die Größe selbst gewählt hat, folgt sie dem Vorschlag.
  useEffect(() => { if (host && s.autoSize && idea && idea.size !== s.size) void set({ size: idea.size, autoSize: true }); }, [host, s.autoSize, idea?.size, s.size]);

  const start = async () => {
    if (!s.modes.length) throw new Error(tx("Wähle mindestens ein Verkehrsmittel."));
    if (!room.dataV) {
      setLoading({ label: tx("Vorbereitung"), step: 0, of: 4 });
      let missing: string[];
      try {
        const data = await loadAll({ area: state.area!, modes: s.modes, mode: s.mode, size: s.size, levels: s.levels }, (label, step, of) => setLoading({ label, step, of }));
        setLoading({ label: tx("Daten werden für alle gespeichert"), step: 5, of: 5 });
        setCounted({ key, n: data.stops.length });
        missing = data.missing;
        if (!missing.length) await uploadData(data);
        else {
          setLoading(null);
          const go = await confirmBox({ title: tx("Nicht alles geladen"), yes: tx("Trotzdem starten"), no: tx("Später noch einmal"), body: tx("OpenStreetMap hat nicht alles geliefert. Es fehlt: {0}. Fragen dazu müsst ihr dann selbst beantworten.", missing.map((x) => known(x)).join(", ")) });
          if (!go) return;
          await uploadData(data);
        }
      } finally { setLoading(null); }
    }
    await act("start");
  };

  return (
    <div class="lobby">
      <main class="panel">
        <header class="head">
          <div class="head-main"><h1>{room.title}</h1><p>{store.offline ? tx("Keine Verbindung zum Server") : host ? tx("Stell das Spiel ein und lade die anderen ein") : tx("Warten auf den Start")}</p></div>
          <a class="btn icon-btn" href="#" aria-label={tx("Zur Startseite")} title={tx("Zur Startseite")}><Icon name="home" /></a>
        </header>
        <div class="panel-body lobby-form stack loose" inert={!!loading}>
          {host && <AreaForm room={room} />}
          {!host && room.areaV > 0 && <section><h2>{tx("Spielgebiet")}</h2><p><strong>{knownArea(s.areaName)}</strong>, {number(s.km2)} km²</p></section>}
          <section>
            <h2>{tx("Spielart")}</h2>
            <Choice label={tx("Spielart")} disabled={!host} value={s.mode} set={(mode) => set({ mode })} options={[["base", "Hide and Seek"], ["expert", "Expert Mode"]]} />
            <Check label={tx("Mit Erweiterung")} hint={tx("Time Traps und Time Bonus in Prozent")} on={s.expansion} disabled={!host} set={(expansion) => set({ expansion })} />
          </section>
          <section>
            <h2>{tx("Verkehrsmittel")}</h2>
            <div class="checks">{Object.entries(TRANSIT).map(([k, t]) => <Check key={k} label={t.label} colour={t.colour} on={s.modes.includes(k)} disabled={!host} set={(on) => set({ modes: on ? [...s.modes, k] : s.modes.filter((m) => m !== k) })} />)}</div>
          </section>
          {(host || s.start) && <section>
            <h2>{tx("Startpunkt")}</h2>
            {host ? <StartForm key={key} room={room} load={transit} show={(p) => map.current?.goTo(p, 12)} /> : <p><strong>{s.start!.n}</strong></p>}
          </section>}
          <section>
            <h2>{tx("Zeit")}</h2>
            <Choice label={tx("Zeit")} disabled={!host} value={s.plan ? "plan" : "now"} set={(v) => set({ plan: v === "plan" })} options={[["now", tx("Jetzt spielen")], ["plan", tx("Spiel planen")]]} />
            {!s.plan ? <p class="hint">{tx("Es geht sofort nach der Auslosung los. Das Spiel endet, wenn sich jedes Team einmal versteckt hat.")}</p> : <>
              <div class="fields">
                <Field label={tx("Start")} hint={tx("Leer lassen, um sofort zu beginnen")}><input type="datetime-local" value={local(s.startAt)} disabled={!host} onChange={(e) => set({ startAt: e.currentTarget.value ? new Date(e.currentTarget.value).getTime() : null })} /></Field>
                <Field label={tx("Ende")} hint={tx("Leer lassen, um alle Runden zu Ende zu spielen")}><input type="datetime-local" value={local(s.endAt)} disabled={!host} onChange={(e) => set({ endAt: e.currentTarget.value ? new Date(e.currentTarget.value).getTime() : null })} /></Field>
                <NumberField label={tx("Runden je Team")} unit={tx("mal")} value={s.rounds} min={1} max={10} disabled={!host} onChange={(rounds) => set({ rounds })} />
              </div>
              {s.endAt && s.endAt <= Math.max(s.startAt ?? 0, serverNow()) ? <p class="warn">{s.startAt && s.endAt <= s.startAt ? tx("Das Ende liegt vor dem Start.") : tx("Das Ende liegt in der Vergangenheit.")}</p>
                : s.endAt && <p class="hint">{hours && tx("Das sind {0}. ", spanText(hours))}{tx("Am Ende wird die laufende Runde mit ihrer bisherigen Zeit gewertet.")}</p>}
              <Check label={tx("Tägliche Ruhezeit")} hint={tx("Alle Uhren stehen dann still")} on={!!s.rest} disabled={!host} set={(on) => set({ rest: on ? { from: "22:00", to: "08:00" } : null })} />
              {s.rest && <div class="fields">
                <Field label={tx("Von")}><input type="time" value={s.rest.from} disabled={!host} onChange={(e) => e.currentTarget.value && set({ rest: { ...s.rest!, from: e.currentTarget.value } })} /></Field>
                <Field label={tx("Bis")}><input type="time" value={s.rest.to} disabled={!host} onChange={(e) => e.currentTarget.value && set({ rest: { ...s.rest!, to: e.currentTarget.value } })} /></Field>
              </div>}
            </>}
          </section>
          <section>
            <h2>{tx("Spielgröße")}</h2>
            {idea ? <div class="idea">
              <p><strong>{tx("Vorschlag: {0}", SIZES[idea.size].label)}</strong></p>
              <p>{idea.votes.map(([what, v]) => tx("{0} sprechen für {1}", what, SIZES[v].label)).join(", ")}.</p>
              {host && <div class="row">
                {stations === null && <Do on={async () => {
                  const t = await transit();
                  toast(tx("{0} Haltestellen gefunden.", t.stops.length));
                }} disabled={!s.modes.length}>{tx("Haltestellen mitzählen")}</Do>}
                {(s.size !== idea.size || !s.autoSize) && <button class="btn" onClick={() => set({ size: idea.size, autoSize: true })}>{tx("Vorschlag übernehmen")}</button>}
              </div>}
            </div> : <p>{tx("Sobald das Gebiet feststeht, gibt es hier einen Vorschlag.")}</p>}
            <Choice<Size> label={tx("Spielgröße")} disabled={!host} value={s.size} set={(size) => set({ size, autoSize: false })} options={[["S", tx("Klein")], ["M", tx("Mittel")], ["L", tx("Groß")]]} />
            <p class="hint">{tx("{0} Fragen. Eine andere Größe setzt die Werte darunter auf die Regeln zurück, danach kannst du jeden ändern.", available(s.mode, s.size).length)}</p>
            <div class="fields">
              <NumberField label={tx("Radius der Versteckzone")} unit={tx("Meter")} value={s.zone} min={50} max={10000} step={50} disabled={!host} onChange={(zone) => set({ zone })} />
              <NumberField label={tx("Versteckphase")} unit={tx("Minuten")} value={s.hiding} min={1} max={1440} disabled={!host} onChange={(hiding) => set({ hiding })} />
              <NumberField label={tx("Zeit für Fotos")} unit={tx("Minuten")} value={s.photo} min={1} max={120} disabled={!host} onChange={(photo) => set({ photo })} />
              <NumberField label={tx("Zeit für neue Zone (Karte Move)")} unit={tx("Minuten")} value={s.move} min={1} max={1440} disabled={!host} onChange={(move) => set({ move })} />
            </div>
            <details><summary>{tx("Verwaltungsebenen anpassen")}</summary>
              <p class="hint">{tx("Jede Verwaltungsebene bekommt eine Zahl aus OpenStreetMap. 0 wählt automatisch.")} <button type="button" class="help" aria-label={tx("Was bedeuten die Zahlen?")} title={tx("Was bedeuten die Zahlen?")} onClick={() => void confirmBox({ title: tx("Was bedeuten die Zahlen?"), body: <Levels />, yes: tx("Schließen"), only: true })}>?</button></p>
              <div class="fields">{s.levels.map((l, i) => <NumberField key={i} label={tx("{0}. Ebene", i + 1)} value={l} min={0} max={11} disabled={!host} onChange={(v) => set({ levels: s.levels.map((x, k) => (k === i ? v : x)) })} />)}</div>
            </details>
          </section>
        </div>
        <Foot run={!!loading}>
          {loading ? <p role="status"><strong>{tx("Kartendaten werden geladen")}</strong><small>{tx("{0}, Schritt {1} von {2}. Lass diese Seite offen.", loading.label, Math.min(loading.step + 1, loading.of + 1), loading.of + 1)}</small></p> : host ? <>
            <p class="hint">{!room.areaV ? tx("Es fehlt noch das Spielgebiet.") : !s.modes.length ? tx("Wähle mindestens ein Verkehrsmittel.") : room.teams.length < 2 ? tx("Es braucht mindestens zwei Teams.") : tx("Vorher werden Haltestellen, Orte und Grenzen aus OpenStreetMap geladen. Das dauert meist ein bis drei Minuten.")}</p>
            {s.startAt && s.startAt > serverNow() && <p class="hint">{tx("Die erste Versteckphase beginnt {0}.", dayAndTime(s.startAt))}</p>}
          </> : <p>{tx("Sobald alle da sind, startet {0} das Spiel.", room.members.find((m) => m.id === room.host)?.name)}</p>}
          {host && <Do kind="primary big" on={start} disabled={!room.areaV || !store.area || !s.modes.length || room.teams.length < 2 || !!loading}>{tx("Auslosen und starten")}</Do>}
        </Foot>
      </main>
      <MapBox onMap={(m) => { map.current = m; void m.setArea(state.area).then(() => m.fit(undefined, false)); void m.set("start", startMark(state.room?.settings.start)); }} onTap={() => {}}>
        {!room.areaV && <p class="mapnote">{host ? tx("Lege zuerst das Spielgebiet fest.") : tx("Das Spielgebiet steht noch nicht fest.")}</p>}
      </MapBox>
      <aside class="panel right paper">
        <div class="panel-body paper stack loose">
          <section>
            <h1>{tx("Raumcode")}</h1>
            <button class="code" title={tx("Code kopieren")} onClick={() => copy(room.code, tx("Raumcode"))}>{room.code}</button>
            <p class="hint">{tx("Wer mitspielen will, gibt ihn auf der Startseite ein oder öffnet deinen Link.")}</p>
            <button class="btn primary" onClick={() => share(room.code, room.title)}>{tx("Einladen")}</button>
          </section>
          <Teams room={room} host={host} />
          <section><h2>{tx("Sprache")}</h2><Language /></section>
        </div>
      </aside>
    </div>
  );
}

function Teams({ room, host }: { room: Room; host: boolean }) {
  const mine = room.teams.find((t) => t.id === room.me.team)!, [name, setName] = useState<string | null>(null);
  return <section>
    <h2>Teams</h2>
    <ul class="plain">{room.teams.map((t) => <li key={t.id} class="team-row still"><b class="dot" style={{ background: t.colour }} /><span><strong>{t.name}</strong>
      <small>{room.members.filter((m) => m.team === t.id).map((m, i) => <span key={m.id}>{i > 0 && ", "}{m.name}{m.id === room.me.id && tx(" (du)")}{host && m.id !== room.me.id && <button class="tiny" title={tx("{0} entfernen", m.name)} aria-label={tx("{0} entfernen", m.name)} onClick={async () => { if (await confirmBox({ title: tx("{0} entfernen?", m.name), yes: tx("Entfernen"), danger: true })) act("remove", { member: m.id }).catch(fail); }}><Icon name="close" size={12} /></button>}</span>)}</small></span></li>)}</ul>
    {name === null ? <button class="link" onClick={() => setName(mine.name)}>{tx("Team umbenennen")}</button>
      : <form class="row" onSubmit={(e) => { e.preventDefault(); act("renameTeam", { name }).then(() => setName(null), fail); }}><input aria-label={tx("Neuer Teamname")} value={name} maxLength={30} onInput={(e) => setName(e.currentTarget.value)} /><button class="btn primary" disabled={!name.trim()}>{tx("Speichern")}</button></form>}
  </section>;
}

/** Bedeutung der Zahlen laut OpenStreetMap-Wiki. Fehlende Zahlen werden in dem Land nicht verwendet oder sind dort nicht beschrieben. */
const LEVELS: [number, string, string, string][] = [
  [2, tx("Staat"), tx("Staat"), tx("Staat")],
  [4, tx("Bundesland"), tx("Bundesland"), tx("Region")],
  [5, tx("Regierungsbezirk"), "", ""],
  [6, tx("Kreis, kreisfreie Stadt"), tx("Bezirk"), tx("Provinz")],
  [7, tx("Gemeindeverband"), "", tx("Arrondissement")],
  [8, tx("Gemeinde"), tx("Gemeinde"), tx("Gemeinde")],
  [9, tx("Stadtbezirk"), tx("Gemeindebezirk"), tx("Teilgemeinde")],
  [10, tx("Stadtteil"), tx("Stadtteil, Katastralgemeinde"), ""],
  [11, tx("Stadtviertel"), "", ""],
];
function Levels() {
  const [land, setLand] = useState<"1" | "2" | "3">("1");
  return <>
    <Choice label={tx("Land")} value={land} set={setLand} options={[["1", tx("Deutschland")], ["2", tx("Österreich")], ["3", tx("Belgien")]]} />
    <table class="levels"><tbody>{LEVELS.filter((l) => l[land]).map((l) => <tr key={l[0]}><th>{l[0]}</th><td>{l[land]}</td></tr>)}</tbody></table>
    <p class="hint">{tx("Ab 9 unterscheiden sich die Städte. Automatisch gelten 4, 6, 8 und 9, im Expert Mode die ersten vier Ebenen, die das Gebiet teilen.")}</p>
    <p class="hint"><a href="https://wiki.openstreetmap.org/wiki/Tag:boundary%3Dadministrative" target="_blank" rel="noreferrer">{tx("Andere Länder im OpenStreetMap-Wiki")}</a></p>
  </>;
}

function StartForm({ room, load, show }: { room: Room; load: () => ReturnType<typeof loadTransit>; show: (p: P) => void }) {
  const s = room.settings, [ideas, setIdeas] = useState<Idea[] | null>(null);
  const take = ({ stop: x }: Idea) => { show(x.p); return act("settings", { start: { id: x.id, n: x.n, lat: x.p[1], lon: x.p[0] } }); };
  const suggest = async () => {
    const t = await load(), list = suggestStart(t.stops, t.lines);
    if (!list.length) throw new Error(tx("Für diese Verkehrsmittel gibt es im Spielgebiet keine Haltestellen. Prüfe Gebiet und Auswahl."));
    setIdeas(list);
    await take(list[0]);
  };
  return <>
    {s.start ? <div class="split"><p><strong>{s.start.n}</strong></p><Do kind="small" on={() => act("settings", { start: null })}>{tx("Entfernen")}</Do></div>
      : <p>{tx("Hier trefft ihr euch, bevor es losgeht. Der Vorschlag liegt zentral und ist gut angebunden.")}</p>}
    {ideas ? <>
      <ul class="places">{ideas.map((x) => <li key={x.stop.id} class={s.start?.id === x.stop.id ? "on" : ""}><Do kind="line" on={() => take(x)}><strong>{x.stop.n}</strong><span>{x.lines === 1 ? tx("1 Linie") : tx("{0} Linien", x.lines)}{tx(", {0} Haltestellen ohne Umstieg, im Schnitt etwa {1} Minuten Fahrt zu allen", x.direct, Math.round(x.minutes))}</span></Do></li>)}</ul>
      <p class="hint">{tx("Große Knoten mit vielen Direktverbindungen zählen mehr. Die Zeiten sind nach Strecke, Verkehrsmittel und Zahl der Linien geschätzt, ohne Fahrplan.")}</p>
    </> : <Do disabled={!room.areaV || !state.area || !s.modes.length} on={suggest}>{tx("Startpunkt vorschlagen")}</Do>}
    {!ideas && <p class="hint">{!room.areaV || !s.modes.length ? tx("Dafür braucht es das Spielgebiet und mindestens ein Verkehrsmittel.") : tx("Dafür werden die Haltestellen aus OpenStreetMap geladen. Das dauert meist ein bis zwei Minuten.")}</p>}
  </>;
}

function AreaForm({ room }: { room: Room }) {
  const [q, setQ] = useState(""), [hits, setHits] = useState<Place[] | null>(null), [how, setHow] = useState<"add" | "cut">("add"), [km, setKm] = useState(10), file = useRef<HTMLInputElement>(null), asked = useRef(0);
  // Vorschläge erst nach einer kurzen Tipp-Pause, das schont den freien Dienst.
  useEffect(() => {
    const mine = ++asked.current, text = q.trim();
    if (text.length < 3) { setHits(null); return; }
    const wait = setTimeout(() => suggestPlace(text).then((list) => { if (mine === asked.current) setHits(list.length ? list : null); }, () => {}), 350);
    return () => clearTimeout(wait);
  }, [q]);
  const has = room.areaV > 0 && !!state.area;
  const parts: Part[] = !has ? [] : state.parts.length ? state.parts : [{ name: room.settings.areaName, cut: false, g: state.area! }];
  const use = async (m: Multi, name: string) => {
    const cut = has && how === "cut";
    if (parts.some((p) => p.name === name && p.cut === cut && Math.abs(squareKm(p.g) - squareKm(m)) < 1e-6)) { toast(tx("{0} ist schon dabei.", known(name))); setQ(""); return; }
    await save([...parts, { name, cut, g: m }]);
    setHits(null); setQ("");
  };
  const save = async (next: Part[]) => {
    if (!next.length) return act("removeArea");
    const shape = merge(next);
    if (!shape.length) throw new Error(tx("Davon bliebe kein Spielgebiet übrig."));
    const km2 = squareKm(shape);
    if (km2 > 400000) throw new Error(tx("Das Gebiet ist zu groß. Mehr als 400.000 km² schaffen die Kartenserver nicht."));
    await uploadArea(areaTitle(next), shape, next, km2, boxOf(shape));
  };
  const choose = async (h: Place) => {
    const shape = h.geometry ?? (h.ref ? await placeShape(h.ref) : null);
    if (shape) return use(polygons(shape), h.name);
    await use([circle([h.lon, h.lat], km * 1000)], `${km} km um ${h.name}`);
    if (h.ref) toast(tx("Von {0} gibt es keine Grenze. Das Gebiet ist jetzt ein Kreis mit {1} km Radius.", h.name, km));
  };
  const remove = async () => { if (await confirmBox({ title: tx("Spielgebiet entfernen?"), yes: tx("Entfernen"), danger: true })) { await act("removeArea"); setHow("add"); } };
  return <section>
    <h2>{tx("Spielgebiet")}</h2>
    {has && <div class="split"><p><strong>{knownArea(room.settings.areaName)}</strong>, {number(room.settings.km2)} km²</p><Do kind="small" on={remove}>{tx("Entfernen")}</Do></div>}
    {parts.length > 1 && <ul class="plain parts">{parts.map((p, i) => { const name = p.cut ? tx("ohne {0}", known(p.name)) : known(p.name); return <li key={`${i}${p.name}`} class="split"><span>{name}</span><Do kind="small icon-btn" label={tx("{0} entfernen", name)} on={() => save(without(parts, i))}><Icon name="close" size={14} /></Do></li>; })}</ul>}
    {has && <Choice label={tx("Was mit dem nächsten Gebiet passiert")} value={how} set={setHow} options={[["add", tx("Verschmelzen")], ["cut", tx("Abziehen")]]} />}
    {has && <p class="hint">{how === "add" ? tx("Such den nächsten Ort, und er verschmilzt mit dem Spielgebiet.") : tx("Such oder zeichne, was nicht zum Spielgebiet gehören soll.")}</p>}
    <form class="search" onSubmit={(e) => e.preventDefault()}>
      <input type="search" aria-label={tx("Stadt, Kreis oder Land")} placeholder={tx("Stadt, Kreis oder Land")} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      <Do type="submit" kind="primary" disabled={q.trim().length < 2} on={async () => { asked.current++; setHits(await searchPlace(q)); }}>{tx("Suchen")}</Do>
    </form>
    {hits && !hits.length && <p>{tx("Dazu gibt es keinen Treffer. Versuch es mit dem amtlichen Namen.")}</p>}
    {hits && hits.length > 0 && <ul class="places">{hits.map((h) => <li key={h.ref ?? `${h.lat}${h.lon}${h.detail}`}><Do kind="line" on={() => choose(h)}><strong>{h.geometry || h.ref ? h.name : tx("{0} km um {1}", km, h.name)}</strong><span>{h.detail}</span></Do></li>)}</ul>}
    <div class="tools">
      <Do on={async () => { const m = await drawArea(tx("Spielgebiet zeichnen.")); if (m) await use(m, "Eigenes Gebiet"); }}>{tx("Zeichnen")}</Do>
      <Do on={async () => { const p = await pickPoint(tx("Mittelpunkt des Kreises.")); if (p) await use([circle([toAt(p).lon, toAt(p).lat], km * 1000)], `Kreis mit ${km} km Radius`); }}>{tx("Kreis")}</Do>
      <button class="btn" onClick={() => file.current!.click()}>{tx("Datei")}</button>
      <input ref={file} type="file" hidden accept=".geojson,.json,.kml" onChange={async (e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) try { await use(parseArea(await f.text()), f.name.replace(/\.\w+$/, "").slice(0, 60)); } catch (x) { fail(x); } }} />
    </div>
    <Field label={tx("Radius für Kreise")}><span class="unit"><input type="number" min={0.2} max={300} step={0.1} value={km} onInput={(e) => setKm(Math.min(300, Math.max(0.2, Number(e.currentTarget.value) || 1)))} /><i>km</i></span></Field>
    <p class="hint">{tx("Als Datei gehen GeoJSON und KML, zum Beispiel aus Google My Maps.")}</p>
  </section>;
}
