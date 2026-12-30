/** Seite der Suchenden: Frage aussuchen, Angaben machen, stellen */
import { LOCALE, degrees, german, known, number, tx } from "./i18n";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Feature } from "geojson";
import { act, state, weather } from "./api";
import { CATEGORIES, type Category, type Question, available, byId } from "./catalog";
import { clockText, timeOfDay } from "./clock";
import { detail, title } from "./describe";
import { type Answer, type At, type Asked, type Params, UNITS, type World, countryGroups, degree, degreeStep, effect, landAt, metroGroups, nameLength, nearest, nearestGroup, placesOf, seaGroups, toAt, toP, unitAt, weatherAt } from "./facts";
import { type P, circle, contains, distanceTo, farText, geometry, intersect, metres, squareKm } from "./geo";
import { gps, locate } from "./gps";
import { drawArea, pickPoint } from "./maptool";
import { area as areaFeature, lines, point } from "./map";
import { heightAt } from "./elevation";
import { PLACES } from "./osm";
import { type Now, answerLeft, askedTimes } from "./rules";
import { streetArea } from "./street";
import type { Room } from "./types";
import { CatIcon, Check, Do, Field, Foot, Icon, confirmBox, fail } from "./ui";
import { setView, view } from "./view";

export const SpotField = ({ at, set, label }: { at: At | null; set: (a: At) => void; label: string }) => (
  <div class="spot">
    <p><span>{label}</span><strong>{at ? `${degrees(at.lat)}, ${degrees(at.lon)}` : tx("noch nicht bekannt")}</strong></p>
    <div class="row">
      <Do kind="small" on={async () => { const f = await locate(); set({ lat: f.lat, lon: f.lon }); }}>{tx("GPS messen")}</Do>
      <Do kind="small" on={async () => { const p = await pickPoint(tx("{0} setzen.", label)); if (p) set(toAt(p)); }}>{tx("Auf der Karte setzen")}</Do>
    </div>
  </div>
);

/** Kosten vor dem Stellen. Im Expert Mode hängen sie bei manchen Fragen von der Antwort ab. */
function cost(room: Room, cat: Category, times: number): string {
  const expert = room.settings.mode === "expert";
  const [d, k] = ({ photo: [1, 1], tentacle: [4, 2], measuring: [3, 1], matching: expert ? [2, 1] : [3, 1], radar: [2, 1], thermometer: [2, 1], weather: [2, 1] } as Record<Category, [number, number]>)[cat];
  const more = expert && ["matching", "radar", "thermometer"].includes(cat) ? tx(", bei „{0}“ 4 ziehen, 2 behalten", CATEGORIES[cat].no) : "";
  return tx("{0}{1} ziehen, {2} behalten{3}", times > 1 ? tx("{0}-mal ", times) : "", d, k, more);
}

export function AskPanel({ room, now, t, foot, found }: { room: Room; now: Now; t: number; foot: ComponentChildren; found: ComponentChildren }) {
  const [cat, setCat] = useState<Category>("radar"), [id, setId] = useState<string | null>(null);
  const list = useMemo(() => available(room.settings.mode, room.settings.size), [room.settings.mode, room.settings.size]);
  const cats = (Object.keys(CATEGORIES) as Category[]).filter((c) => list.some((q) => q.cat === c));
  const expert = room.settings.mode === "expert", times = (q: string) => askedTimes(room, now.round, q);
  const allGone = expert && list.every((q) => times(q.id) > 0);
  useEffect(() => () => setView({ preview: [] }), []);

  if (now.open) return <><OpenForSeekers room={room} now={now} q={now.open} t={t} found={found} />{now.open.state === "open" && foot}</>;
  if (now.phase !== "seeking") return <p class="empty">{tx("Fragen könnt ihr stellen, sobald die Versteckphase vorbei ist{0}. Bis dahin könnt ihr auf der Karte Haltestellen und Orte ausschließen, die ihr nicht mitspielen wollt.", now.hidingEnd ? tx(", also ab {0} Uhr", timeOfDay(now.hidingEnd)) : "")}</p>;
  if (now.moving) return <><p class="empty">{tx("Das Versteck-Team zieht gerade um{0}. Bleibt, wo ihr seid. Fragen gehen danach wieder, und die Karte beginnt von vorn.", now.movingUntil ? tx(" und hat dafür bis {0} Uhr Zeit", timeOfDay(now.movingUntil)) : "")}</p>{foot}</>;

  const q = id ? byId.get(id)! : null;
  if (q) return <AskForm key={q.id} room={room} q={q} times={times(q.id) + 1} back={() => { setId(null); setView({ preview: [] }); }} />;
  return <>
    <div class="cats" role="tablist" aria-label={tx("Kategorie")}>{cats.map((c) => <button key={c} role="tab" aria-selected={c === cat} class={c === cat ? "on" : ""} onClick={() => setCat(c)}><Icon name={c} size={18} />{CATEGORIES[c].label}</button>)}</div>
    <p class="hint">{tx("{0} Das Versteck-Team darf {1}.{2}", CATEGORIES[cat].ask, cost(room, cat, 1), !expert && tx(" Wiederholte Fragen kosten entsprechend mehr."))}</p>
    <ul class="questions">{list.filter((x) => x.cat === cat).map((x) => {
      const n = times(x.id), gone = expert && n > 0 && !allGone;
      return <li key={x.id}><button disabled={gone} onClick={() => setId(x.id)}><strong>{x.label}</strong>{n > 0 && <span>{gone ? tx("schon gestellt") : tx("kostet jetzt {0}-fach", n + 1)}</span>}</button></li>;
    })}</ul>
    {foot}
  </>;
}

const NEEDS_VALUE = new Set(["seaLevel", "band"]);
const CAN_DRAW = new Set(["admin", "landmass", "sea", "country", "ownArea", "street"]);

export function AskForm({ room, q, times, back, open, found }: { room: Room; q: Question; times: number; back?: () => void; open?: Asked; found?: ComponentChildren }) {
  const w = state.world, d = w?.data, [at, setAt] = useState<At | null>(() => (gps.fix && Date.now() - gps.fix.seen < 60000 ? { lat: gps.fix.lat, lon: gps.fix.lon } : null));
  const [m, setM] = useState("3"), [line, setLine] = useState<number | null>(null), [halts, setHalts] = useState<string[]>([]), [stop, setStop] = useState<string | null>(null);
  const [area, setArea] = useState<Params["area"] | null>(null), [areaName, setAreaName] = useState(""), [value, setValue] = useState<number | null>(null);
  const [odds, setOdds] = useState<{ answer: string; stops: number; share: number }[] | null>(null);
  /** Warum die Frage gerade nichts bringt: Jede Antwort lässt die ganze Karte übrig. */
  const [idle, setIdle] = useState<string | null>(null);
  const tool = q.tool, photo = tool.t === "photo", p = at ? toP(at) : null;
  useEffect(() => { if (!at && !photo) locate().then((f) => setAt((old) => old ?? { lat: f.lat, lon: f.lon })).catch(() => {}); }, []);

  useEffect(() => {
    setValue(null);
    if (!at || !NEEDS_VALUE.has(tool.t)) return;
    let live = true;
    heightAt(toP(at)).then((v) => live && setValue(Math.round(v * 10) / 10), fail);
    return () => { live = false; };
  }, [at]);

  const near = useMemo(() => (d && p ? [...d.stops].map((s) => ({ s, m: metres(s.p, p) })).sort((a, b) => a.m - b.m) : []), [d, at]);
  const theStop = stop ?? near[0]?.s.id ?? null;
  const lineList = useMemo(() => {
    if (!d || tool.t !== "line") return [];
    const far = (i: number) => (p ? Math.min(...d.lines[i].s.map((s) => metres(d.stops[s].p, p))) : 0);
    return d.lines.map((l, i) => ({ l, i, m: l.s.length ? far(i) : Infinity })).filter((x) => x.l.s.length).sort((a, b) => a.m - b.m || a.l.r.localeCompare(b.l.r, "de", { numeric: true }));
  }, [d, at]);

  const without = "kinds" in tool && d ? d.pois.filter((x) => tool.kinds.includes(x.k) && room.private.pois.includes(x.id)).map((x) => x.id) : [];
  const params: Params | null = (() => {
    if (photo) return {};
    if (!at) return null;
    const out: Params = { at };
    if (tool.t === "radar") { const v = tool.m ?? Number(m.replace(",", ".")) * 1000; if (!(v >= 10 && v <= 2e6)) return null; out.m = Math.round(v); }
    if (without.length) out.without = without;
    if (tool.t === "line") { if (line === null || !d || !halts.length) return null; const l = d.lines[line]; out.stops = halts; out.line = `Linie ${l.r || l.n}`; }
    if (tool.t === "nameLength") { const s = d?.stops.find((x) => x.id === theStop); if (!s) return null; out.length = nameLength(s.n); }
    if (NEEDS_VALUE.has(tool.t)) { if (value === null) return null; out.value = value; }
    if (area) out.area = { ...area, name: areaName.trim() || area.name };
    else if (tool.t === "ownArea" || tool.t === "street") return null;
    return out;
  })();
  const key = JSON.stringify(params);

  // Vorschau: Was bliebe bei welcher Antwort übrig?
  useEffect(() => {
    setOdds(null); setIdle(null);
    if (!w || !params || photo || tool.t === "thermometer") { setView({ preview: p && !photo ? [point(p)] : [] }); return; }
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const fake: Asked = { tool, params } as Asked;
        if (tool.t === "weather") { const s = await weather(), v = s.vars[tool.v]; if (!v) return; fake.snap = { box: s.box, n: s.n, at: s.at, v }; }
        const left = view.left, base = left ? squareKm(left.area) : squareKm(w.area), kept = w.data.stops.filter((s) => (left ? left.stops.has(s.id) : true));
        let clear = q.cat !== "tentacle";
        const out = [], shown: Feature[] = [point(p!)];
        for (const value of (q.cat === "tentacle" ? ["no"] : ["yes", "no"]) as Answer["value"][]) {
          const e = await effect({ ...fake, answer: { value } }, w);
          if (!live) return;
          // Ohne Fläche und Haltestellen muss jemand von Hand auswerten. Das heißt nicht, dass die Frage nichts bringt.
          if (!e.area && !e.stop) clear = false;
          const stops = kept.filter((s) => (e.stop ? e.stop(s) : !e.area || (e.area.length > 0 && distanceTo(e.area, s.p) <= room.settings.zone))).length;
          out.push({ answer: value === "yes" ? CATEGORIES[q.cat].yes : CATEGORIES[q.cat].no, stops, share: e.area ? squareKm(intersect(left?.area ?? w.area, e.area)) / Math.max(base, 1e-9) : 1 });
          if (value === "yes" && e.area) shown.push(areaFeature(e.area));
          if (e.stop && value === "yes") shown.push(...kept.filter(e.stop).map((s) => areaFeature([circle(s.p, room.settings.zone, 32)])));
        }
        if (tool.t === "tentacle" || tool.t === "metro") shown.push(areaFeature([circle(p!, tool.m, 90)]));
        if (!live) return;
        if (clear && out.every((o) => o.stops === kept.length && o.share > 0.999)) {
          const v = fake.snap?.v, same = v && Math.max(...v) - Math.min(...v) < 0.05;
          setIdle(same && tool.t === "weather" ? tx("Im ganzen Spielgebiet gilt gerade derselbe Wert, {0} {1}.", number(v[0], 1), UNITS[tool.v]) : tx("Beide Antworten lassen die ganze Karte übrig."));
          setView({ preview: [point(p!)] });
          return;
        }
        // Lässt eine Antwort alles übrig und die andere nichts, kann nur die eine kommen.
        const sure = clear && out.find((o) => o.stops === kept.length && o.share > 0.999);
        if (sure && out.every((o) => o === sure || o.stops === 0)) setIdle(tx("Die Antwort steht schon fest: {0}.", sure.answer));
        setOdds(out);
        setView({ preview: shown });
      } catch (e) { console.warn(e); }
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [key, w, view.left]);

  const send = async () => {
    if (!params) return;
    if (tool.t === "line" && open === undefined && !(await confirmBox({ title: tx("Sitzt ihr gerade in dieser Linie?"), body: tx("Laut Regeln dürft ihr nur nach der Linie fragen, in der ihr fahrt, während sie sich bewegt."), yes: tx("Ja, Frage stellen") }))) return;
    if (idle && !(await confirmBox({ title: tx("Trotzdem fragen?"), body: tx("{0} Die Frage schließt nichts aus, und das Versteck-Team bekommt trotzdem Karten.", idle), yes: tx("Trotzdem fragen") }))) return;
    const body = { params, ...(tool.t === "weather" ? { weather: true } : {}) };
    if (open) await act("detail", { id: open.id, ...body }); else await act("ask", { q: q.id, ...body });
    setView({ preview: [] });
    back?.();
  };
  return (
    <div class="stack">
      {back && <button class="btn small plain-btn" onClick={back}>{tx("Andere Frage")}</button>}
      <div class="q-head"><CatIcon cat={q.cat} size={42} /><div><h2>{CATEGORIES[q.cat].label}: {q.label}</h2>{!open && <p>{tx("Kostet: {0}", cost(room, q.cat, room.settings.mode === "expert" ? 1 : times))}</p>}</div></div>
      {q.help && <p class="hint">{q.help}</p>}
      {tool.t === "radar" && tool.m === null && <Field label={tx("Umkreis")}><span class="unit"><input type="number" inputMode="decimal" min={0.01} step={0.1} value={m} onInput={(e) => setM(e.currentTarget.value)} /><i>km</i></span></Field>}
      {!photo && <SpotField label={tool.t === "thermometer" ? tx("Startpunkt") : tx("Euer Standort")} at={at} set={setAt} />}
      {!photo && !w && <p class="loading">{tx("Kartendaten werden geladen")}</p>}
      {w && p && <Facts q={q} p={p} w={w} without={without} value={value} area={area} />}
      {tool.t === "nameLength" && near.length > 0 && <Field label={tx("Eure Haltestelle")}><select value={theStop ?? ""} onChange={(e) => setStop(e.currentTarget.value)}>{near.slice(0, 12).map((x) => <option key={x.s.id} value={x.s.id}>{tx("{0} ({1} Zeichen)", x.s.n, nameLength(x.s.n))}</option>)}</select></Field>}
      {tool.t === "line" && d && <>
        <Field label={tx("Linie")}><select value={line ?? ""} onChange={(e) => { const i = Number(e.currentTarget.value); setLine(i); setHalts(d.lines[i].s.map((s) => d.stops[s].id)); }}><option value="" disabled>{tx("Bitte wählen")}</option>{lineList.map((x) => <option key={x.i} value={x.i}>{x.l.r ? `${x.l.r} (${x.l.n})` : x.l.n}</option>)}</select></Field>
        {line !== null && <details open={room.settings.mode === "expert"}><summary>{tx("{0} Halte zählen", halts.length)}</summary><p class="hint">{tx("Hak ab, wo euer Zug nicht hält{0}.", room.settings.mode === "expert" ? tx(" oder schon war") : "")}</p><div class="checks">{d.lines[line].s.map((s) => <Check key={s} label={d.stops[s].n} on={halts.includes(d.stops[s].id)} set={(on) => setHalts(on ? [...halts, d.stops[s].id] : halts.filter((h) => h !== d.stops[s].id))} />)}</div></details>}
      </>}
      {CAN_DRAW.has(tool.t) && w && <div class="stack">
        {area ? <><Field label={tx("Name des Gebiets")}><input value={areaName} maxLength={60} placeholder={known(area.name)} onInput={(e) => setAreaName(e.currentTarget.value)} /></Field><button class="btn small" onClick={() => setArea(null)}>{tx("Gebiet verwerfen")}</button></>
          : <div class="row wrap">
            {tool.t === "street" && at && <Do kind="small primary" on={async () => { const s = await streetArea(toP(at)); setArea({ name: s.name, geometry: geometry(s.geometry) }); setAreaName(s.name); }}>{tx("Straße hier bestimmen")}</Do>}
            <Do kind="small" on={async () => { const g = await drawArea(tool.t === "ownArea" ? tx("Eure Ökoregion einzeichnen.") : tx("Gebiet einzeichnen, in dem die Antwort Ja wäre."), w.area); if (g?.length) { setArea({ name: german(q.label), geometry: geometry(g) }); setAreaName(""); if (p && !contains(g, p)) fail(tx("Ihr selbst seid nicht in diesem Gebiet. Prüft, ob das so stimmt.")); } }}>{tool.t === "ownArea" ? tx("Gebiet einzeichnen") : tx("Selbst einzeichnen")}</Do>
          </div>}
      </div>}
      {idle && <p class="callout"><strong>{tx("Diese Frage bringt euch gerade nichts.")}</strong> {idle}</p>}
      {odds && <ul class="odds">{odds.map((o) => <li key={o.answer}><strong>{o.answer}</strong><meter min={0} max={1} value={o.share} aria-label={tx("Anteil der verbliebenen Karte")} /><span>{tx("{0}{1} Haltestellen", o.share < 1 ? tx("{0} % der Karte, ", Math.round(o.share * 100)) : "", o.stops)}</span></li>)}</ul>}
      <Foot><Do kind="primary big" disabled={!params} on={send}>{tool.t === "thermometer" ? tx("Thermometer starten") : open ? tx("Angaben senden") : tx("Frage stellen")}</Do>{found}</Foot>
    </div>
  );
}

/** Zeigt, wovon die Frage am gewählten Ort ausgeht. So fallen falsche Kartendaten vor dem Stellen auf. */
function Facts({ q, p, w, without, value, area }: { q: Question; p: P; w: World; without: string[]; value: number | null; area: Params["area"] | null }) {
  const d = w.data, t = q.tool, [far, setFar] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setFar(null);
    if (t.t === "sea") seaGroups(w).then((l) => live && setFar(nearestGroup(l, p)?.g.n ?? null));
    if (t.t === "weather") weather().then((s) => { const v = s.vars[t.v]; if (live) setFar(v ? `${weatherAt({ box: s.box, n: s.n, at: s.at, v }, p).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} ${UNITS[t.v]}` : tx("keine Werte")); }, fail);
    return () => { live = false; };
  }, [p[0], p[1]]);
  if (area) return null;
  let text: string | null = null;
  if (t.t === "nearest" || t.t === "closer") {
    const list = placesOf(d, t.kinds, without), n = nearest(list, p);
    text = n ? tx("Am nächsten: {0}, {1}. Insgesamt zählen {2}{3}.", n.it.n, farText(n.d), list.length, without.length ? tx(", {0} habt ihr ausgeschlossen", without.length) : "") : tx("Im Spielgebiet gibt es nichts davon. Die Frage ergibt eine Nullantwort.");
  } else if (t.t === "tentacle") {
    const near = placesOf(d, t.kinds, without).filter((x) => metres(x.p, p) <= t.m);
    text = near.length ? tx("In Reichweite: {0}.", near.map((x) => x.n).join(", ")) : tx("In Reichweite gibt es kein {0}.", PLACES[t.kinds[0]]?.one ?? tx("Ziel"));
  } else if (t.t === "metro") { const near = metroGroups(d).filter((g) => g.s.distance(p) <= t.m); text = near.length ? tx("In Reichweite: {0}.", near.map((x) => x.n).join(", ")) : tx("In Reichweite gibt es keine U-Bahn-Linie."); }
  else if (t.t === "admin") text = unitAt(d, t.level, p) ? tx("Ihr seid in: {0}.", unitAt(d, t.level, p)!.n) : tx("Auf dieser Ebene kennt die Karte hier keine Einheit. Zeichnet sie ein oder nehmt eine andere Frage.");
  else if (t.t === "closerLine") { const n = d.borders[t.layer]?.length ?? 0; text = n ? null : tx("Davon gibt es im Spielgebiet nichts. Die Frage ergibt eine Nullantwort."); }
  else if (t.t === "country") text = tx("Nächstes Ausland: {0}.", nearestGroup(countryGroups(d), p)?.g.n ?? tx("unbekannt"));
  else if (t.t === "landmass") { const i = landAt(d, p); text = i < 0 ? tx("Die Gewässerdaten fehlen. Zeichnet eure Landmasse ein.") : tx("Eure Landmasse hat im Spielgebiet {0} km².", squareKm([d.land[i]]).toLocaleString(LOCALE, { maximumFractionDigits: 1 })); }
  else if (t.t === "degree") { const s = degreeStep(w.size); text = tx("Gefragt wird nach {0}°.", (degree(t.lat ? p[1] : p[0], s) * s).toLocaleString(LOCALE, { maximumFractionDigits: 1 })); }
  else if (t.t === "seaLevel" || t.t === "band") text = value === null ? tx("Höhe wird geladen.") : tx("Ihr seid auf {0} m{1}.", Math.round(value), t.t === "band" ? tx(", gefragt wird nach {0} bis {1} m", Math.round(value * 0.7), Math.round(value * 1.3)) : "");
  else if (t.t === "sea") text = far && tx("Nächstes Meeresgebiet: {0}.", far);
  else if (t.t === "weather") text = far ? tx("Bei euch: {0}.", far) : tx("Wetter wird geladen.");
  return text ? <p class="fact">{text}</p> : null;
}

function OpenForSeekers({ room, now, q, t, found }: { room: Room; now: Now; q: Asked; t: number; found: ComponentChildren }) {
  const [at, setAt] = useState<At | null>(null), from = q.params.from, here = at ?? (gps.on && gps.fix ? gps.fix : null);
  useEffect(() => {
    if (q.state !== "thermo" || !from) return;
    const m = (q.tool as { m: number }).m;
    setView({ preview: [point(toP(from)), { ...areaFeature([circle(toP(from), m, 90)]) }, ...(here ? [lines([[toP(from), toP(here)]])] : [])] });
    return () => setView({ preview: [] });
  }, [q.id, q.state, here?.lat, here?.lon]);
  if (q.state === "detail") return <><p class="callout">{tx("Das Versteck-Team hat Zufall gespielt. Statt {0} gilt jetzt diese Frage. Ergänzt eure Angaben.", title({ ...q, q: q.swapped! }))}</p><AskForm key={q.q} room={room} q={byId.get(q.q)!} times={q.times} open={q} found={found} /></>;
  if (q.state === "thermo" && from) {
    const need = (q.tool as { m: number }).m, gone = here ? metres(toP(from), toP(here)) : 0;
    return <div class="stack">
      <div class="q-head"><CatIcon cat="thermometer" size={42} /><div><h2>{title(q)}</h2><p>{tx("Gestartet um {0} Uhr", timeOfDay(q.askedAt))}</p></div></div>
      {q.swapped && <p class="callout">{tx("Das Versteck-Team hat Zufall gespielt, deshalb gilt jetzt dieses Thermometer.")}</p>}
      <p class="fact">{here ? tx("{0} von {1} Luftlinie geschafft.", farText(gone), farText(need)) : tx("Fahrt mindestens {0} Luftlinie vom Startpunkt weg.", farText(need))}</p>
      <meter min={0} max={need} value={Math.min(gone, need)} aria-label={tx("Zurückgelegte Luftlinie")} />
      <SpotField label={tx("Endpunkt")} at={here} set={setAt} />
      <Foot run={gone < need - 20}><Do kind="primary big" disabled={!here || gone < need - 20} on={() => act("thermoEnd", { id: q.id, at: { lat: here!.lat, lon: here!.lon } })}>{tx("Thermometer beenden")}</Do>
      <Do on={async () => { if (await confirmBox({ title: tx("Thermometer abbrechen?"), body: tx("Es gibt dann keine Antwort, das Versteck-Team bekommt aber trotzdem seine Karten."), yes: tx("Abbrechen"), no: tx("Weiterlaufen lassen"), danger: true })) await act("thermoStop", { id: q.id }); }}>{tx("Abbrechen")}</Do>{found}</Foot>
    </div>;
  }
  const left = answerLeft(room, q, t);
  return <div class="stack">
    <div class="q-head"><CatIcon cat={q.cat} size={42} /><div><h2>{title(q)}</h2><p>{tx("Gestellt von {0} um {1} Uhr", q.by, timeOfDay(q.askedAt))}</p></div></div>
    {detail(q, room.settings.size) && <p>{detail(q, room.settings.size)}</p>}
    <p class="fact">{left === null || now.paused ? tx("Die Antwortzeit steht still.") : left > 0 ? tx("Das Versteck-Team hat noch {0}.", clockText(left)) : tx("Die Antwort ist {0} überfällig. So lange steht die Versteckuhr.", clockText(-left))}</p>
    {q.cat === "photo" && <p class="hint">{tx("Das Foto kommt über euren üblichen Chat. Hier wird nur bestätigt, dass es unterwegs ist.")}</p>}
  </div>;
}
