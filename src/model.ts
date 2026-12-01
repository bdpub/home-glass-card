// Pure data layer: config + Home Assistant states → what to draw. No DOM, so it's testable.

export interface RoomConfig {
  name: string;
  co2?: string;
  pm25?: string;
  temperature?: string;
  humidity?: string;
  voc?: string;
  path?: string; // dashboard path to open on tap
}

export interface CardConfig {
  rooms: RoomConfig[];
}

export interface EntityState {
  state: string;
  attributes: Record<string, unknown>;
}

export type States = Record<string, EntityState | undefined>;

/** ok = normal (quiet), caution = amber, warning = red, offline = sensor unavailable. */
export type Level = "ok" | "caution" | "warning" | "offline";

type Key = "co2" | "pm25" | "temperature" | "humidity" | "voc";

interface MetricDef {
  key: Key;
  label: string;
  unit: string;
  /** Level for a value. Dark-cockpit rule: only abnormal values get a level other than ok. */
  level: (v: number) => Level;
  /** Word read out / shown with an abnormal value. */
  word: (v: number) => "high" | "low";
}

// Thresholds: CO₂ and PM2.5 from common indoor guidance / US EPA 24 h bands; VOC index per Sensirion
// (100 = the sensor's own 24 h average); comfort bands for temperature and humidity.
const METRICS: Record<Key, MetricDef> = {
  co2: { key: "co2", label: "CO₂", unit: "ppm", level: (v) => (v >= 1200 ? "warning" : v >= 800 ? "caution" : "ok"), word: () => "high" },
  pm25: { key: "pm25", label: "PM2.5", unit: "µg/m³", level: (v) => (v >= 35 ? "warning" : v >= 12 ? "caution" : "ok"), word: () => "high" },
  temperature: { key: "temperature", label: "Temp", unit: "°F", level: (v) => (v < 64 || v > 78 ? "caution" : "ok"), word: (v) => (v < 64 ? "low" : "high") },
  humidity: { key: "humidity", label: "Humidity", unit: "%", level: (v) => (v < 30 || v > 60 ? "caution" : "ok"), word: (v) => (v < 30 ? "low" : "high") },
  voc: { key: "voc", label: "VOC", unit: "", level: (v) => (v >= 250 ? "warning" : v >= 150 ? "caution" : "ok"), word: () => "high" },
};

/** Primary readings get the large wells; secondary the small ones (owner's size hierarchy). */
const PRIMARY: Key[] = ["co2", "pm25"];
const SECONDARY: Key[] = ["temperature", "humidity", "voc"];

export interface Reading {
  label: string;
  value: string; // whole number, or "–" when unavailable
  unit: string; // empty when unavailable
  level: Level;
  word: string; // "high" / "low" for abnormal values, else ""
}

export type Header =
  | { kind: "air"; grade: "good" | "moderate" | "poor" } // quiet text: "Air good"
  | { kind: "alert"; level: "caution" | "warning" } // chip: Caution / Warning
  | { kind: "offline" }; // chip: Sensor offline

export interface RoomView {
  name: string;
  path?: string;
  header: Header;
  primary: Reading[];
  secondary: Reading[];
  label: string; // accessible summary
}

export function validate(config: unknown): CardConfig {
  const c = config as Partial<CardConfig> | undefined;
  if (!c || !Array.isArray(c.rooms) || c.rooms.length === 0) throw new Error("home-glass-card: add at least one entry under `rooms`");
  for (const r of c.rooms) if (!r || typeof r.name !== "string") throw new Error("home-glass-card: every room needs a `name`");
  return c as CardConfig;
}

/** Every entity the card reads, so it can skip redraws when none of them changed. */
export function watched(config: CardConfig): string[] {
  return config.rooms.flatMap((r) => [...PRIMARY, ...SECONDARY].map((k) => r[k]).filter((e): e is string => !!e));
}

function read(states: States, key: Key, entity: string): Reading {
  const m = METRICS[key];
  const s = states[entity];
  const n = s ? Number.parseFloat(s.state) : Number.NaN;
  if (!Number.isFinite(n)) return { label: m.label, value: "–", unit: "", level: "offline", word: "" };
  const level = m.level(n);
  const unit = key === "voc" ? "" : ((s!.attributes.unit_of_measurement as string | undefined) ?? m.unit);
  return { label: m.label, value: String(Math.round(n)), unit, level, word: level === "ok" ? "" : m.word(n) };
}

const RANK: Record<Level, number> = { ok: 0, offline: 0, caution: 1, warning: 2 };

export function view(config: CardConfig, states: States): RoomView[] {
  return config.rooms.map((r) => {
    const pick = (keys: Key[]) => keys.filter((k) => r[k]).map((k) => read(states, k, r[k]!));
    const primary = pick(PRIMARY);
    const secondary = pick(SECONDARY);
    const all = [...primary, ...secondary];

    const worst = all.reduce((w, x) => Math.max(w, RANK[x.level]), 0);
    // grade: worst of the action readings (CO₂, PM2.5); quiet text when nothing is flagged
    const g = primary.reduce((w, x) => Math.max(w, RANK[x.level]), 0);
    const header: Header = worst
      ? { kind: "alert", level: worst === 2 ? "warning" : "caution" }
      : all.some((x) => x.level === "offline")
        ? { kind: "offline" }
        : { kind: "air", grade: (["good", "moderate", "poor"] as const)[g] };

    const spoken = all.map((x) => `${x.label} ${x.value}${x.unit ? " " + x.unit : ""}${x.word ? " " + x.word : ""}${x.level === "offline" ? " offline" : ""}`);
    const status = header.kind === "alert" ? header.level : header.kind === "offline" ? "sensor offline" : `air ${header.grade}`;
    return { name: r.name, path: r.path, header, primary, secondary, label: [r.name, status, ...spoken].join(", ") };
  });
}
