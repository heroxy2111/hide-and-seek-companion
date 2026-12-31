/** Seite des Versteck-Teams: Haltestelle, Standort, Antworten freigeben */
import { known, tx } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { act, state } from "./api";
import { CATEGORIES, byId } from "./catalog";
import { clockText, timeOfDay } from "./clock";
import { detail, title } from "./describe";
import { type Answer, type Asked, type Suggestion, metroGroups, placesOf, suggest, toAt, toP } from "./facts";
import { circle, destination, farText, metres } from "./geo";
import { gps, startSharing } from "./gps";
import { area as areaFeature, lines, point } from "./map";
import { pickPoint } from "./maptool";
import { type Now, answerLeft, cardsText, cost } from "./rules";
import type { Room, Station } from "./types";
import { CatIcon, Do, Field, Foot, Icon, confirmBox } from "./ui";
import { mySpot, setView } from "./view";

const COMPASS = [tx("Norden"), tx("Nordosten"), tx("Osten"), tx("Südosten"), tx("Süden"), tx("Südwesten"), tx("Westen"), tx("Nordwesten")];
/** Zufälliger Ort nach dem Regelwerk: Richtung und Entfernung in Schritten von 100 m, dazu die Blickrichtung */
export function dicePoint(q: Asked, station: Station, size: string) {
  const d = q.params.dice!, steps = size === "L" ? 9 : 5, far = Math.min(steps - 1, Math.floor(d.part * steps)) * 100;
  return { to: destination(toP(station), (d.dir - 1) * 45, far), text: tx("{0} m nach {1}, Blick nach {2}", far, COMPASS[d.dir - 1], COMPASS[d.look - 1]) };
}

export function HidePanel({ room, now, t }: { room: Room; now: Now; t: number }) {
  const r = now.round, spot = mySpot(room, t), mine = spot ? toP(spot.at) : null, zone = room.settings.zone;
  const seekers = state.positions.filter((p) => p.team !== room.me.team && t - p.seen < 180000);
  const closest = r.station && seekers.length ? Math.min(...seekers.map((p) => metres(toP(p), toP(r.station!)))) : null;

  if (now.phase === "plan") return <div class="stack">
    <h2>{tx("Ihr versteckt euch als Nächstes")}</h2>
    <p>{tx("Startet die Versteckphase, sobald ihr losgeht. Spätestens zehn Minuten nach dem Ende der letzten Runde beginnt sie von selbst.")}</p>
    <Foot><Do kind="primary big" disabled={now.paused} on={() => act("go")}>{tx("Versteckphase starten")}</Do></Foot>
  </div>;
  if (now.phase === "wait" && now.pause) return <p class="empty">{tx("Das Spiel ist pausiert. Der Beginn verschiebt sich um die Pause.")}</p>;
  if (now.phase === "wait") return <p class="empty">{tx("Eure Versteckphase beginnt um {0} Uhr. Bis dahin könnt ihr euch auf der Karte umsehen.", timeOfDay(r.hidingStart!))}</p>;

  return <div class="stack loose">
    {now.open && <AnswerCard key={now.open.id + now.open.q} room={room} now={now} q={now.open} t={t} />}
    {closest !== null && closest <= zone && <p class="callout strong">{tx("Suchende sind in eurer Zone. Sobald sie nicht mehr im Verkehrsmittel sitzen, beginnt das Endspiel, und ihr bleibt, wo ihr seid.")}</p>}
    {closest !== null && closest > zone && <p class="hint">{tx("Die Suchenden sind {0} von eurer Zone entfernt.", farText(closest - zone))}</p>}
    <section>
      <h2>{tx("Haltestelle eurer Zone")}</h2>
      {r.station ? <>
        <p><strong>{r.station.n}</strong>{tx(", Radius {0}", farText(zone))}{mine && metres(mine, toP(r.station)) > zone && <span class="warn">{tx(" Ihr seid {0} außerhalb der Zone.", farText(metres(mine, toP(r.station)) - zone))}</span>}</p>
        <div class="row"><Do kind="small" on={async () => { if (now.phase === "hiding" || await confirmBox({ title: tx("Haltestelle ändern?"), body: tx("Nach der Versteckphase darf die Zone laut Regeln nur mit der Karte „Move“ wechseln."), yes: tx("Trotzdem ändern") })) await act("station", { station: null }); }}>{tx("Ändern")}</Do></div>
      </> : <>
        <p class={now.phase === "seeking" && !now.moving ? "callout" : ""}>{tx("{0}Tippt auf der Karte auf eure Haltestelle oder wählt eine in der Nähe. Nur euer Team sieht sie.", now.phase === "seeking" && !now.moving ? tx("Die Versteckphase ist vorbei. ") : "")}</p>
        <NearStops room={room} t={t} />
      </>}
    </section>
    <section>
      <h2>{tx("Euer Standort")}</h2>
      <p>{!spot ? tx("Noch nicht bekannt. Ohne ihn gibt es keine Antwortvorschläge.") : spot.from === "pin" ? tx("Von Hand gesetzt. Er gilt, bis ihr ihn ändert.") : tx("{0}, auf {1} m genau, Stand {2} Uhr.", spot.from === "gps" ? tx("GPS dieses Geräts") : tx("GPS aus eurem Team"), Math.round(spot.acc ?? 0), timeOfDay(spot.seen!))}</p>
      <div class="row wrap">
        {!gps.on && <Do kind="small" on={startSharing}>{tx("GPS einschalten")}</Do>}
        {spot?.from === "pin" && <Do kind="small" on={async () => { await act("pin", { at: null }); startSharing(); }}>{tx("Lieber GPS nutzen")}</Do>}
        <Do kind="small" on={async () => { const p = await pickPoint(tx("Euren Standort setzen.")); if (p) await act("pin", { at: toAt(p) }); }}>{tx("Auf der Karte setzen")}</Do>
      </div>
      {gps.error && <p class="warn">{gps.error}</p>}
      <p class="hint">{tx("Die Suchenden sehen euren Standort nie, auch nicht mit eingeschaltetem GPS.")}</p>
    </section>
    <Extras room={room} now={now} />
  </div>;
}

/** Haltestellen, in deren Zone das Team gerade steht. Weiter entfernte kommen als eigene Zone nicht in Frage. */
function NearStops({ room, t }: { room: Room; t: number }) {
  const w = state.world, spot = mySpot(room, t), mine = spot ? toP(spot.at) : null, zone = room.settings.zone;
  const list = useMemo(() => (w && mine ? w.data.stops.map((s) => ({ s, m: metres(s.p, mine) })).sort((a, b) => a.m - b.m) : []), [w, mine?.[0], mine?.[1]]), inside = list.filter((x) => x.m <= zone).slice(0, 8);
  if (!list.length) return null;
  if (!inside.length) return <p class="hint">{tx("Im Umkreis von {0} um euch liegt keine Haltestelle. Am nächsten ist {1}, {2} entfernt.", farText(zone), list[0].s.n, farText(list[0].m))}</p>;
  return <>{inside.map(({ s, m }) => <Do key={s.id} kind="line" on={() => act("station", { station: { id: s.id, n: s.n, ...toAt(s.p) } })}><strong>{s.n}</strong><span>{farText(m)}</span></Do>)}</>;
}

/** Fragt nach Ablauf der Versteckzeit, an welcher Haltestelle das Team ist. */
export function StationAsk({ room, t, close }: { room: Room; t: number; close: () => void }) {
  return <div class="veil"><div class="lot ask-station" role="alertdialog" aria-label={tx("An welcher Haltestelle seid ihr?")}>
    <h2>{tx("An welcher Haltestelle seid ihr?")}</h2>
    <p>{tx("Die Zeit zum Verstecken ist um. Eure Haltestelle legt eure Zone fest. Die Suchenden sehen sie nicht.")}</p>
    <NearStops room={room} t={t} />
    {!mySpot(room, t) && !gps.on && <Do on={startSharing}>{tx("Mit GPS vorschlagen")}</Do>}
    {gps.error && <p class="warn">{gps.error}</p>}
    <Do on={close}>{tx("Auf der Karte wählen")}</Do>
  </div></div>;
}

/** Was die offene Frage dem Versteck-Team einbringt */
const Cards = ({ room, q, late = false }: { room: Room; q: Asked; late?: boolean }) => <p class="earn">{late ? tx("Zu spät. Für diese Antwort gibt es keine Karten mehr.") : <>{tx("Eure Karten dafür:")} <strong>{cost(room, q.cat, room.settings.mode === "expert" ? 1 : q.times)}</strong></>}</p>;

function AnswerCard({ room, now, q, t }: { room: Room; now: Now; q: Asked; t: number }) {
  const w = state.world, spot = mySpot(room, t), st = now.round.station, [s, setS] = useState<Suggestion | null>(null), [note, setNote] = useState(""), [target, setTarget] = useState(""), chosen = useRef(false);
  const me = spot ? toP(spot.at) : null, at = q.params.at ? toP(q.params.at) : null, tool = q.tool, cat = CATEGORIES[q.cat], dice = q.params.dice && st ? dicePoint(q, st, room.settings.size) : null;
  useEffect(() => {
    if (!w || q.state !== "open") return;
    let live = true;
    suggest(q, me, st, w).then((x) => { if (live) { setS(x); if (x.answer?.target && !chosen.current) setTarget(x.answer.target); } }, (e) => live && setS({ answer: null, why: e.message }));
    return () => { live = false; };
  }, [w, q.id, q.q, q.state, me?.[0], me?.[1], st?.id]);
  useEffect(() => {
    if (q.state === "thermo") return;
    const shown = at ? [point(at)] : [];
    if (at && (tool.t === "radar" || tool.t === "tentacle" || tool.t === "metro")) shown.push(areaFeature([circle(at, tool.t === "radar" ? q.params.m! : tool.m, 90)]));
    if (at && q.params.from) shown.push(lines([[toP(q.params.from), at]]), point(toP(q.params.from)));
    if (dice) shown.push(point(dice.to), lines([[toP(st!), dice.to]]));
    setView({ preview: shown });
    return () => setView({ preview: [] });
  }, [q.id, q.q, q.state, st?.id]);

  const options = useMemo(() => {
    if (!w || !at) return [];
    if (tool.t === "tentacle") return placesOf(w.data, tool.kinds, q.params.without).filter((p) => metres(p.p, at) <= tool.m).map((p) => ({ id: p.id, n: p.n }));
    if (tool.t === "metro") return metroGroups(w.data).filter((g) => g.s.distance(at) <= tool.m).map((g) => ({ id: g.id, n: g.n }));
    return [];
  }, [w, q.id, q.q]);
  const send = async (a: Answer) => {
    const best = s?.answer;
    if (best && (best.value !== a.value || best.target !== a.target) && !(await confirmBox({ title: tx("Anders als berechnet?"), body: tx("{0} Eure Antwort weicht davon ab. Die Karte der Suchenden richtet sich nach eurer Antwort.", s!.why), yes: tx("Trotzdem freigeben"), danger: true }))) return;
    await act("answer", { id: q.id, value: a.value, target: a.target, name: a.name, note });
  };
  const button = (value: Answer["value"], text: string, a: Answer = { value }) => <Do key={value} kind={s?.answer?.value === value ? "primary big" : "big"} on={() => send(a)}>{s?.answer?.value === value && <Icon name="check" />}{text}</Do>;
  const left = answerLeft(room, q, t), photo = q.cat === "photo";

  if (q.state !== "open") return <section class="answer"><div class="q-head"><CatIcon cat={q.cat} size={42} /><div><h2>{title(q)}</h2><p>{q.state === "thermo" ? tx("Die Suchenden fahren seit {0} Uhr. Beantworten könnt ihr, sobald sie das Thermometer beenden.", timeOfDay(q.askedAt)) : tx("Die Suchenden ergänzen gerade ihre Angaben zur Zufallsfrage.")}</p></div></div>
    <Cards room={room} q={q} />
    <div class="row wrap"><Do kind="small" on={async () => { if (await confirmBox({ title: tx("Veto spielen?"), body: tx("Dafür braucht ihr die Karte. Die Suchenden bekommen keine Antwort, und ihr zieht nichts."), yes: tx("Veto spielen") })) await act("veto", { id: q.id }); }}>Veto</Do></div></section>;
  return <section class="answer">
    <div class="q-head"><CatIcon cat={q.cat} size={42} /><div><h2>{title(q)}</h2><p class={left !== null && left < 60000 ? "warn" : ""}>{now.paused || left === null ? tx("Antwortzeit steht still") : left > 0 ? tx("Noch {0}", clockText(left)) : tx("{0} überfällig, eure Versteckuhr steht", clockText(-left))}</p></div></div>
    <Cards room={room} q={q} late={left !== null && left < 0} />
    {detail(q, room.settings.size) && <p>{detail(q, room.settings.size)}</p>}
    {photo && <p class="hint">{byId.get(q.q)?.help}</p>}
    {q.params.dice && <p class="fact">{dice ? tx("Ausgewürfelt: {0}. Der Punkt ist auf der Karte markiert.", dice.text) : tx("Legt zuerst eure Haltestelle fest, dann seht ihr den ausgewürfelten Ort.")}</p>}
    <p class="fact">{s ? s.why : w ? tx("Antwort wird berechnet.") : tx("Kartendaten werden geladen.")}</p>
    {photo ? <div class="row wrap">{button("yes", tx("Foto geschickt"))}{button("null", tx("Nicht beantwortbar"))}</div>
      : q.cat === "tentacle" ? <>
        {options.length > 0 && <Field label={tx("Am nächsten ist euch")}><select value={target} onChange={(e) => { chosen.current = true; setTarget(e.currentTarget.value); }}><option value="" disabled>{tx("Bitte wählen")}</option>{options.map((o) => <option key={o.id} value={o.id}>{o.n}</option>)}</select></Field>}
        <div class="row wrap">{options.length > 0 && target && button("target", tx("{0} freigeben", options.find((o) => o.id === target)?.n), { value: "target", target, name: options.find((o) => o.id === target)?.n })}{button("no", tx("Außer Reichweite"))}{button("null", tx("Nullantwort"))}</div>
      </> : <div class="row wrap">{button("yes", cat.yes)}{button("no", cat.no)}{button("null", tx("Nullantwort"))}</div>}
    <Field label={tx("Notiz für alle, wenn nötig")}><input value={note} maxLength={300} onInput={(e) => setNote(e.currentTarget.value)} /></Field>
    <div class="row wrap">
      <Do kind="small" on={async () => { if (await confirmBox({ title: tx("Veto spielen?"), body: tx("Dafür braucht ihr die Karte. Die Suchenden bekommen keine Antwort, und ihr zieht nichts."), yes: tx("Veto spielen") })) await act("veto", { id: q.id }); }}>Veto</Do>
      {!q.swapped && <Do kind="small" on={async () => { if (await confirmBox({ title: tx("Randomize spielen?"), body: tx("Dafür braucht ihr die Karte. Die Seite lost eine andere Frage derselben Kategorie aus, die noch nicht gestellt wurde."), yes: tx("Randomize spielen") })) await act("random", { id: q.id }); }}>Randomize</Do>}
    </div>
  </section>;
}

function Extras({ room, now }: { room: Room; now: Now }) {
  const r = now.round, [what, setWhat] = useState<"" | "trap" | "credit">(""), [minutes, setMinutes] = useState("10"), [reason, setReason] = useState(""), [stop, setStop] = useState(""), [open, setOpen] = useState(true);
  const stops = useMemo(() => [...(state.world?.data.stops ?? [])].sort((a, b) => a.n.localeCompare(b.n, "de")), [state.world]);
  const until = now.moving && now.movingUntil ? timeOfDay(now.movingUntil) : null;
  return <section>
    <h2>{tx("Karten und Zeit")}</h2>
    {now.moving && <p class="callout">{tx("Ihr zieht um. {0} Eure Versteckuhr läuft solange nicht.", until ? tx("Legt bis {0} Uhr eine neue Haltestelle fest.", until) : tx("Die Zeit steht gerade still."))}</p>}
    {r.traps.length > 0 && <ul class="plain">{r.traps.map((x) => <li key={x.id} class="split"><span><strong>{x.n}</strong><small>{tx("{0} Minuten, {1}", x.minutes, x.open ? tx("offen gelegt") : tx("verdeckt"))}</small></span>{x.hit ? <span>{tx("ausgelöst")}</span> : <Do kind="small" on={() => act("trap", { hit: x.id })}>{tx("Ausgelöst")}</Do>}</li>)}</ul>}
    {r.credits.length > 0 && <ul class="plain">{r.credits.map((c) => <li key={c.id} class="split"><span>{known(c.reason)}</span><strong>{c.minutes > 0 ? "+" : "−"}{Math.abs(c.minutes)} min</strong></li>)}</ul>}
    <div class="row wrap">
      <Do kind="small" disabled={now.phase !== "seeking" || now.moving || !!now.open || !r.station} on={async () => { if (await confirmBox({ title: tx("Move spielen?"), yes: tx("Move spielen"), body: tx("Dafür braucht ihr die Karte. Die Suchenden erfahren eure jetzige Haltestelle ({0}) und bleiben stehen. Ihr habt {1} Minuten für eine neue Zone.", r.station?.n, room.settings.move) })) await act("move"); }}>Move</Do>
      {room.settings.expansion && <button class="btn small" aria-expanded={what === "trap"} onClick={() => setWhat(what === "trap" ? "" : "trap")}>{tx("Time Trap legen")}</button>}
      <button class="btn small" aria-expanded={what === "credit"} onClick={() => setWhat(what === "credit" ? "" : "credit")}>{tx("Zeit gutschreiben")}</button>
    </div>
    {what && <form class="stack inset" onSubmit={(e) => e.preventDefault()}>
      {what === "trap" && <><Field label={tx("Haltestelle")}><select value={stop} onChange={(e) => setStop(e.currentTarget.value)}><option value="" disabled>{tx("Bitte wählen")}</option>{stops.map((s) => <option key={s.id} value={s.id}>{s.n}</option>)}</select></Field>
        <label class="check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.currentTarget.checked)} /><span>{tx("Den Suchenden zeigen")}</span></label></>}
      {what === "credit" && <Field label={tx("Grund")}><input value={reason} maxLength={120} placeholder={tx("z. B. Curse, Strafe")} onInput={(e) => setReason(e.currentTarget.value)} /></Field>}
      <Field label={tx("Minuten")} hint={what === "credit" ? tx("Negative Zahlen ziehen Zeit ab.") : undefined}><input type="number" value={minutes} onInput={(e) => setMinutes(e.currentTarget.value)} /></Field>
      <Do type="submit" kind="primary" disabled={what === "trap" ? !stop : !reason.trim()} on={async () => {
        const s = stops.find((x) => x.id === stop);
        if (what === "trap") await act("trap", { n: s!.n, ...toAt(s!.p), minutes: Number(minutes), open }); else await act("credit", { minutes: Number(minutes), reason });
        setWhat(""); setReason("");
      }}>{what === "trap" ? tx("Time Trap legen") : tx("Gutschreiben")}</Do>
    </form>}
  </section>;
}
export const rewardText = (q: Asked) => (q.reward ? cardsText(q.reward) : q.late ? tx("Zu spät, keine Karten") : "");
