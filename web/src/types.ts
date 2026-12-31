import type { Mode, Size } from "./catalog";
import type { Asked, At, Mark } from "./facts";

export interface Settings {
  mode: Mode; expansion: boolean; areaName: string; km2: number; modes: string[]; size: Size; autoSize: boolean;
  zone: number; hiding: number; photo: number; move: number; rounds: number;
  /** Mit festem Beginn, Ende, Ruhezeit oder mehreren Runden. Sonst geht es sofort los, und jedes Team ist einmal dran. */
  plan: boolean;
  startAt: number | null; endAt: number | null; rest: { from: string; to: string } | null; tz: string; levels: number[];
  /** Räume von früher kennen keinen Startpunkt. */
  start?: Station | null;
}
export interface Station extends At { id: string; n: string }
export interface Trap extends At { id: string; n: string; minutes: number; open: boolean; hit: number | null }
export interface Credit { id: string; at: number; minutes: number; reason: string; team: string }
export interface Move { from: number; min: number; station: Station }
export interface Round {
  n: number; team: string; planFrom: number; hidingStart: number | null; foundAt: number | null; ended: "found" | "time" | null;
  station: Station | null; pin: At | null; epoch: number; moves: Move[]; traps: Trap[]; credits: Credit[]; bonus: { minutes: number; percent: number; set: boolean };
}
export interface Team { id: string; name: string; colour: string }
export interface Member { id: string; name: string; team: string }
export interface LogEntry { at: number; type: string; text: string; team: string | null }
export interface PauseEntry { from: number; to: number | null; reason: string; team: string; by: string }
export interface Private { stops: string[]; pois: string[]; marks: Mark[] }
export interface Room {
  code: string; title: string; status: "lobby" | "running" | "finished"; settings: Settings; areaV: number; dataV: number; host: string;
  me: Member; teams: Team[]; pin: string; private: Private; members: Member[]; order: string[]; rounds: Round[]; questions: Asked[];
  log: LogEntry[]; pauses: PauseEntry[]; allPauses: [number, number | null][];
}
export interface Position extends At { m: string; team: string; acc: number; seen: number }
export interface Weather { box: [number, number, number, number]; n: number; at: number; vars: Record<string, number[] | null> }
