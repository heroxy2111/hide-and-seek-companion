import { tx } from "./i18n";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Info, createRoom, joinRoom, loadGame, remember, roomInfo, saved } from "./api";
import { GameMap } from "./map";
import { Do, Field, Foot, Tabs, confirmBox, fail, toast } from "./ui";
import { dayAndTime } from "./clock";
import { Language } from "./language";

const nameKey = "hide-and-seek-name";
const lastName = () => { try { return localStorage.getItem(nameKey) ?? ""; } catch { return ""; } };
const keepName = (n: string) => { try { localStorage.setItem(nameKey, n); } catch { /* egal */ } };
const enter = (r: { code: string; token: string }, title: string) => { remember({ ...r, title, at: Date.now() }); location.hash = r.code; };

/** Leere Karte neben den Formularen. Auf dem Handy ist dafür kein Platz. */
function Poster() {
  const el = useRef<HTMLDivElement>(null), [show] = useState(() => matchMedia("(min-width: 800px)").matches);
  useEffect(() => {
    if (!show) return;
    let map: GameMap;
    try { map = new GameMap(el.current!); } catch { return; }
    return () => map.destroy();
  }, []);
  return show ? <div class="mapbox" aria-hidden="true"><div class="map" ref={el} /></div> : null;
}
/** Ohne HTTPS verweigern Browser den Standort, deshalb steht das schon vor dem Spiel da. */
const Insecure = () => (isSecureContext ? null : <p class="warn">{tx("Diese Seite ist ohne HTTPS geöffnet. Dein Browser gibt deshalb keinen Standort frei.")} <a href={location.href.replace(/^http:/, "https:")}>{tx("Mit HTTPS öffnen")}</a></p>);
const Shell = ({ children }: { children: ComponentChildren }) => <div class="shell"><main class="panel">{children}</main><Poster /></div>;
export const Notice = ({ title, text, busy, children }: { title: string; text: string; busy?: boolean; children?: ComponentChildren }) => <Shell>
  <header class="head"><div class="head-main"><h1>{title}</h1></div></header>
  <div class="panel-body"><p role="status">{text}</p></div>
  <Foot run={busy}>{children}</Foot>
</Shell>;

export function Home() {
  const [what, setWhat] = useState<"join" | "new">("join"), [code, setCode] = useState(""), [title, setTitle] = useState(""), [name, setName] = useState(lastName), [team, setTeam] = useState("");
  const rooms = saved().filter((r) => !r.lost), clean = code.replace(/[^a-z0-9]/gi, "").toUpperCase();
  return <Shell>
    <header class="head"><div class="head-main"><h1>Hide and Seek</h1><p>{tx("Fragen, Karte und Uhr für eure Runde")}</p></div><Language short /></header>
    <Tabs label={tx("Was möchtest du tun?")} value={what} set={setWhat} options={[["join", tx("Mitspielen")], ["new", tx("Neues Spiel")]]} />
    {what === "join" ? <form class="form" onSubmit={(e) => { e.preventDefault(); if (clean.length === 6) location.hash = clean; }}>
      <div class="panel-body stack loose">
        <Insecure />
        <Field label={tx("Raumcode")} hint={tx("Du bekommst ihn von der Person, die das Spiel angelegt hat.")}><input class="code-input" value={code} maxLength={8} autoCapitalize="characters" autoComplete="off" spellcheck={false} placeholder={tx("z. B. K7P2QX")} onInput={(e) => setCode(e.currentTarget.value)} /></Field>
        {rooms.length > 0 && <section>
          <h2>{tx("Deine Räume")}</h2>
          <ul class="plain">{rooms.map((r) => <li key={r.code}><a class="line" href={`#${r.code}`}><strong>{r.title}</strong><span>{tx("{0}, zuletzt {1}", r.code, dayAndTime(r.at))}</span></a></li>)}</ul>
        </section>}
        <section>
          <h2>{tx("Gesichertes Spiel")}</h2>
          <p>{tx("Mit der Datei geht es weiter, wo ihr aufgehört habt, auch wenn der Raum schon gelöscht ist.")}</p>
          <LoadButton />
        </section>
        <Fine />
      </div>
      <Foot><button class="btn primary big" disabled={clean.length !== 6}>{tx("Raum öffnen")}</button></Foot>
    </form> : <form class="form" onSubmit={(e) => e.preventDefault()}>
      <div class="panel-body stack loose">
        <Insecure />
        <div class="stack">
          <Field label={tx("Name des Spiels")}><input value={title} maxLength={60} placeholder={tx("z. B. Neujahrsrunde")} onInput={(e) => setTitle(e.currentTarget.value)} /></Field>
          <Field label={tx("Dein Name")}><input value={name} maxLength={30} autoComplete="nickname" onInput={(e) => setName(e.currentTarget.value)} /></Field>
          <Field label={tx("Dein Team")}><input value={team} maxLength={30} placeholder={tx("Teamname")} onInput={(e) => setTeam(e.currentTarget.value)} /></Field>
        </div>
        <Fine />
      </div>
      <Foot><Do type="submit" kind="primary big" disabled={!title.trim() || !name.trim() || !team.trim()} on={async () => { keepName(name); enter(await createRoom({ title, name, teamName: team }), title); }}>{tx("Raum erstellen")}</Do></Foot>
    </form>}
  </Shell>;
}
function LoadButton() {
  const file = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  const load = async (f: File) => {
    const r = await loadGame(f);
    if (r.state === "newer" && r.host && await confirmBox({ title: tx("Alten Stand laden?"), body: tx("Den Raum gibt es noch, und seit dem Sichern hat sich etwas geändert. Laden setzt ihn für alle auf den gesicherten Stand zurück."), yes: tx("Zurücksetzen"), no: tx("Raum nur öffnen"), danger: true })) await loadGame(f, r.was);
    else if (r.state === "newer" && !r.host) toast(tx("Den Raum gibt es noch, hier ist der neueste Stand. Zurücksetzen kann ihn nur, wer ihn erstellt hat."));
    else if (r.code !== r.was) toast(tx("Der alte Raumcode ist vergeben. Der neue ist {0}.", r.code));
    location.hash = r.code;
  };
  return <>
    <button type="button" class="btn" disabled={busy} aria-busy={busy} onClick={() => file.current!.click()}>{tx("Spielstand laden")}</button>
    <input ref={file} type="file" hidden onChange={async (e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (!f) return; setBusy(true); try { await load(f); } catch (x) { fail(x); } setBusy(false); }} />
  </>;
}
const Fine = () => <div class="fine">
  <p>{tx("Inoffizielles Hilfsmittel von Fans. Karten zieht und spielt ihr mit eurem eigenen Kartensatz.")}</p>
  <p>{tx("Räume werden 30 Tage nach der letzten Änderung gelöscht. Standorte werden nur geteilt, wenn du es einschaltest. Kartendaten © ")}<a href="https://www.openstreetmap.org/copyright">{tx("OpenStreetMap-Mitwirkende")}</a>{tx(", Wetter von ")}<a href="https://open-meteo.com/">Open-Meteo</a>.</p>
</div>;

export function Join({ code, done }: { code: string; done: () => void }) {
  const [info, setInfo] = useState<Info | null>(null), [error, setError] = useState(""), [name, setName] = useState(lastName), [team, setTeam] = useState<string | null>(null), [teamName, setTeamName] = useState(""), [pin, setPin] = useState("");
  const load = () => roomInfo(code).then((i) => { setInfo(i); setError(""); }, (e) => setError(e.message));
  useEffect(() => { void load(); const t = setInterval(load, 8000); return () => clearInterval(t); }, [code]);
  if (error && !info) return <Notice title={tx("Raum {0}", code)} text={error}><a class="btn" href="#">{tx("Zur Startseite")}</a></Notice>;
  if (!info) return <Notice busy title={tx("Raum {0}", code)} text={tx("Der Raum wird gesucht.")} />;
  const lobby = info.status === "lobby", fresh = team === "";
  const ready = name.trim() && team !== null && (fresh ? teamName.trim() : lobby || pin.trim().length === 4);
  return (
    <Shell>
      <header class="head"><div class="head-main"><h1>{info.title}</h1><p>{lobby ? tx("Wähle ein Team oder gründe ein neues.") : info.status === "running" ? tx("Das Spiel läuft schon. Mit der PIN deines Teams kommst du trotzdem dazu.") : tx("Das Spiel ist vorbei. Mit der PIN deines Teams kannst du es noch ansehen.")}</p></div><Language short /></header>
      <form class="form" onSubmit={(e) => e.preventDefault()}><div class="panel-body stack">
        <Insecure />
        <Field label={tx("Dein Name")}><input value={name} maxLength={30} autoComplete="nickname" onInput={(e) => setName(e.currentTarget.value)} /></Field>
        <fieldset class="teams-pick"><legend>Team</legend>
          {info.teams.map((t) => <label key={t.id} class={team === t.id ? "team-row on" : "team-row"}><input type="radio" name="team" checked={team === t.id} onChange={() => setTeam(t.id)} /><b class="dot" style={{ background: t.colour }} /><span><strong>{t.name}</strong><small>{t.members.join(", ")}</small></span></label>)}
          {lobby && info.teams.length < 8 && <label class={fresh ? "team-row on" : "team-row"}><input type="radio" name="team" checked={fresh} onChange={() => setTeam("")} /><b class="dot plus" /><span><strong>{tx("Neues Team")}</strong></span></label>}
        </fieldset>
        {fresh && <Field label={tx("Teamname")}><input value={teamName} maxLength={30} onInput={(e) => setTeamName(e.currentTarget.value)} /></Field>}
        {!lobby && team && <Field label={tx("Team-PIN")} hint={tx("Vier Ziffern. Dein Team findet sie unter Infos.")}><input inputMode="numeric" maxLength={4} value={pin} onInput={(e) => setPin(e.currentTarget.value)} /></Field>}
        </div><Foot><Do type="submit" kind="primary big" disabled={!ready} on={async () => {
          keepName(name);
          try { remember({ ...await joinRoom(code, { name, ...(fresh ? { teamName } : { team: team! }), pin }), title: info.title, at: Date.now() }); done(); } catch (e) { fail(e); void load(); }
        }}>{tx("Beitreten")}</Do><a class="btn" href="#">{tx("Zur Startseite")}</a></Foot>
      </form>
    </Shell>
  );
}
