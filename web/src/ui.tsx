/** Kleine Bausteine der Oberfläche */
import { LANG, tx } from "./i18n";
import { type ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { serverNow } from "./api";
import type { Category } from "./catalog";

const PATHS: Record<string, string> = {
  matching: "M4 7h16M4 17h16M8 3v8M16 13v8", measuring: "M3 8h18v8H3zM7 8v3M11 8v4M15 8v3M19 8v4", radar: "M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 12L18 6",
  thermometer: "M10 4a2 2 0 0 1 4 0v9a4.5 4.5 0 1 1-4 0zM12 9v8", tentacle: "M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 10V3M10.3 13L4 17M13.7 13L20 17M12 3l-2 0M12 3h2M4 17v2.500M20 17v2.500",
  photo: "M4 7h4l1.500-2.500h5L16 7h4v12H4zM12 13m-3.500 0a3.500 3.500 0 1 0 7 0a3.500 3.500 0 1 0-7 0", weather: "M7 18h10a4 4 0 0 0 .5-8a6 6 0 0 0-11.300 1.500A3.300 3.300 0 0 0 7 18z",
  map: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14", layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5", log: "M5 5h14M5 10h14M5 15h9M5 20h6", trophy: "M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 4 3 4M17 6h3c0 3-1 4-3 4M12 14v4M8 21h8M9 18h6",
  info: "M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 11v6M12 7v.5", ask: "M4 5h16v11h-9l-4 4v-4H4zM12 13v.3M10 8.500a2 2 0 1 1 2.800 1.900c-.6.3-.8.5-.8 1.100",
  pause: "M8 5v14M16 5v14", play: "M7 5l12 7-12 7z", gps: "M12 12m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M12 2v4M12 18v4M2 12h4M18 12h4", close: "M6 6l12 12M18 6L6 18", check: "M4 12l6 6L20 6",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z", fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5", back: "M15 5l-7 7 7 7", pin: "M12 21s7-6.500 7-12a7 7 0 0 0-14 0c0 5.500 7 12 7 12zM12 9m-2.500 0a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0",
};
export const Icon = ({ name, size = 20 }: { name: string; size?: number }) => (
  <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name] ?? ""} /></svg>
);
export const CAT_COLOUR: Record<Category, string> = { matching: "#1c64b4", measuring: "#2c8a43", radar: "#d8402f", thermometer: "#dd7f1c", tentacle: "#87409a", photo: "#178ba3", weather: "#6f7b87" };
export const CatIcon = ({ cat, size = 34 }: { cat: Category; size?: number }) => <span class="cat" style={{ background: CAT_COLOUR[cat], width: size, height: size }}><Icon name={cat} size={size * 0.6} /></span>;

/** Zeichnet im Takt neu, für alles, was mitläuft. */
export function useClock(ms = 1000): number {
  const [now, set] = useState(serverNow);
  useEffect(() => { const t = setInterval(() => set(serverNow()), ms); return () => clearInterval(t); }, [ms]);
  return Math.max(now, 0);
}

/** Die drei Streifen. Sie laufen, solange geladen oder gewartet wird. */
export const Stripes = ({ run = false }: { run?: boolean }) => <div class={run ? "stripes running" : "stripes"} aria-hidden="true" />;
/** Bleibt am unteren Rand der Leiste stehen und trägt die wichtigste Aktion. */
export const Foot = ({ run, children }: { run?: boolean; children: ComponentChildren }) => <footer class="foot"><Stripes run={run} />{children}</footer>;
export function Tabs<T extends string>({ label, value, options, set }: { label: string; value: T; options: [T, string][]; set: (v: T) => void }) {
  return <div class="tabs" role="tablist" aria-label={label}>{options.map(([v, text]) => <button key={v} type="button" role="tab" aria-selected={v === value} class={v === value ? "on" : ""} onClick={() => set(v)}><span>{text}</span></button>)}</div>;
}

// ------------------------------------------------------------------ Hinweise

interface Toast { id: number; text: string; bad: boolean }
let toasts: Toast[] = [], redraw: () => void = () => {}, count = 0;
export function toast(text: string, bad = false) {
  const t = { id: ++count, text, bad };
  toasts = [...toasts.slice(-2), t];
  redraw();
  setTimeout(() => { toasts = toasts.filter((x) => x !== t); redraw(); }, bad ? 7000 : 5000);
}
export const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), true);

interface Box { title: string; body?: ComponentChildren; yes: string; no?: string; danger?: boolean; only?: boolean; input?: { label: string; max: number }; done: (v: string | null) => void }
let box: Box | null = null;
/** Fragt nach und liefert null beim Abbrechen, sonst den Text des Eingabefelds oder "ja". */
export const confirmBox = (b: Omit<Box, "done">) => new Promise<string | null>((done) => { box?.done(null); box = { ...b, done }; redraw(); });

export function Overlays() {
  const [, set] = useState(0);
  redraw = () => set((v) => v + 1);
  return <>
    <div class="toasts" role="status" aria-live="polite">{toasts.map((t) => <p key={t.id} class={t.bad ? "toast bad" : "toast"}>{t.text}</p>)}</div>
    {box && <ConfirmBox key={box.title} b={box} />}
  </>;
}
function ConfirmBox({ b }: { b: Box }) {
  const ref = useRef<HTMLDialogElement>(null), [text, setText] = useState("");
  useEffect(() => { ref.current!.showModal(); }, []);
  const end = (v: string | null) => { if (box === b) box = null; b.done(v); redraw(); };
  return (
    <dialog ref={ref} class="dialog" onCancel={(e) => { e.preventDefault(); end(null); }}>
      <form onSubmit={(e) => { e.preventDefault(); end(b.input ? text.trim() : "ja"); }}>
        <h1>{b.title}</h1>
        {b.body && <div class="stack">{typeof b.body === "string" ? <p>{b.body}</p> : b.body}</div>}
        {b.input && <label class="field"><span>{b.input.label}</span><textarea rows={3} maxLength={b.input.max} value={text} required onInput={(e) => setText(e.currentTarget.value)} /></label>}
        <div class="row end">
          {!b.only && <button type="button" class="btn" onClick={() => end(null)}>{b.no ?? tx("Abbrechen")}</button>}
          <button class={b.danger ? "btn danger" : "btn primary"} disabled={!!b.input && !text.trim()}>{b.yes}</button>
        </div>
      </form>
    </dialog>
  );
}

/** Knopf für Aktionen mit Server: sperrt sich, solange sie laufen, und meldet Fehler. */
export function Do({ on, children, kind = "", disabled, title, label, type = "button" }: { on: () => unknown; label?: string; children: ComponentChildren; kind?: string; disabled?: boolean; title?: string; type?: "button" | "submit" }) {
  const [busy, setBusy] = useState(false), alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  return (
    <button type={type} class={`btn ${kind}`} disabled={disabled || busy} aria-busy={busy} title={title ?? label} aria-label={label} onClick={async (e) => {
      e.preventDefault();
      setBusy(true);
      try { await on(); } catch (x) { fail(x); }
      if (alive.current) setBusy(false);
    }}>{children}</button>
  );
}

export const Field = ({ label, hint, children }: { label: string; hint?: ComponentChildren; children: ComponentChildren }) => <label class="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
export function NumberField({ label, unit, value, min, max, step = 1, onChange, disabled, hint }: { label: string; unit?: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; disabled?: boolean; hint?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const take = () => { const v = Number(text.replace(",", ".")); if (text.trim() && v >= min && v <= max) { if (v !== value) onChange(v); } else { toast(tx("Erlaubt sind Werte von {0} bis {1}.", min, max), true); setText(String(value)); } };
  return <Field label={label} hint={hint}><span class="unit"><input type="number" inputMode="decimal" value={text} min={min} max={max} step={step} disabled={disabled} onInput={(e) => setText(e.currentTarget.value)} onBlur={take} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />{unit && <i>{LANG === "en" ? unit.toLowerCase() : unit}</i>}</span></Field>;
}
export const Check = ({ label, on, set, disabled, hint, colour }: { label: ComponentChildren; on: boolean; set: (v: boolean) => void; disabled?: boolean; hint?: ComponentChildren; colour?: string }) => (
  <label class="check"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.currentTarget.checked)} />{colour && <b class="dot" style={{ background: colour }} />}<span>{label}{hint && <small>{hint}</small>}</span></label>
);
export function Choice<T extends string>({ label, value, options, set, disabled }: { label: string; value: T; options: [T, string][]; set: (v: T) => void; disabled?: boolean }) {
  return <div class="choice" role="radiogroup" aria-label={label}>{options.map(([v, text]) => <button type="button" role="radio" aria-checked={v === value} disabled={disabled} class={v === value ? "on" : ""} onClick={() => v !== value && set(v)}>{text}</button>)}</div>;
}
