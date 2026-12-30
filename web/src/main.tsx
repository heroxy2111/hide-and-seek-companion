import { tx } from "./i18n";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import "@fontsource/quicksand/latin-500.css";
import "@fontsource/quicksand/latin-600.css";
import "@fontsource/quicksand/latin-700.css";
import "@fontsource/quicksand/latin-ext-500.css";
import "@fontsource/quicksand/latin-ext-600.css";
import "@fontsource/quicksand/latin-ext-700.css";
import "./style.css";
import { close, forget, open, saved, useStore } from "./api";
import { stopSharing } from "./gps";
import { Home, Join, Notice } from "./home";
import { Lobby } from "./lobby";
import { Game } from "./game";
import { resumeSharing } from "./language";
import { Overlays } from "./ui";

const codeInUrl = () => { const c = location.hash.replace(/[^a-z0-9]/gi, "").toUpperCase(); return c.length === 6 ? c : null; };

function App() {
  const [code, setCode] = useState(codeInUrl), [joined, setJoined] = useState(0), state = useStore();
  useEffect(() => { const f = () => setCode(codeInUrl()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const mine = code ? saved().find((s) => s.code === code) : undefined;
  useEffect(() => {
    if (mine) { open(mine); resumeSharing(); }
    return () => { stopSharing(false); close(); };
  }, [code, joined, mine?.token]);
  useEffect(() => { document.title = state.room ? `${state.room.title} (${state.room.code})` : "Hide and Seek"; });

  if (!code) return <Home />;
  if (state.gone) return <Notice title={tx("Raum {0}", code)} text={mine?.lost ? tx("{0} Habt ihr den Spielstand gesichert, könnt ihr ihn auf der Startseite laden.", state.gone) : state.gone}>{!mine?.lost && <button class="btn primary" onClick={() => { forget(code); state.gone = null; setJoined((v) => v + 1); }}>{tx("Neu beitreten")}</button>}<a class="btn" href="#">{tx("Zur Startseite")}</a></Notice>;
  if (!mine) return <Join code={code} done={() => setJoined((v) => v + 1)} />;
  if (!state.room || state.room.code !== code) return <Notice busy title={tx("Raum {0}", code)} text={state.offline ? tx("Keine Verbindung. Es wird weiter versucht.") : tx("Der Raum wird geöffnet.")}><a class="btn" href="#">{tx("Zur Startseite")}</a></Notice>;
  return state.room.status === "lobby" ? <Lobby room={state.room} /> : <Game room={state.room} />;
}

render(<><App /><Overlays /></>, document.getElementById("app")!);
