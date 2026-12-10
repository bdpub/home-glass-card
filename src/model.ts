// Pure data layer: config + Home Assistant states → what to draw. No DOM, so it's testable.
import { type AirChange, parseChanges, readingUnit, whole } from "./air-change";
import { purifierConfig } from "./purifiers";

export interface RoomConfig {
  name: string;
  co2?: string;
  pm25?: string;
  temperature?: string;
  humidity?: string;
  voc?: string;
  purifier?: string; // fan entity: "unavailable" → Offline
  filter_life?: string; // % sensor: < 10 → Caution
  path?: string; // dashboard path to open on tap
  change?: string; // Air control's change sensor (sensor.<monitor>_air_change): a reading that rose sharply
}

export interface CardConfig {
  layout?: "rooms" | "home" | "nav" | "history" | "purifier";
  // nav layout only: the app's bottom tab bar (put it in each view's `footer.card`)
  tabs?: import("./nav").NavTab[];
  label?: string; // accessible name of the tab bar
  hide_tabs?: boolean; // hide HA's view tabs in the top row while the bar is on screen (default true); ☰ and ⋮ stay
  // history layout only: an append-only log kept in a text helper (see history.ts)
  entity?: string; // the helper, e.g. input_text.winix_living_room_log
  logs?: LogConfig[]; // several logs merged into one view (e.g. the house-wide Activity)
  // button: newest event + tap to `path`; list: the whole log; log: the house-wide log with search and Room/Show menus
  mode?: "button" | "list" | "log";
  status?: string; // button only: makes it the device's Status tile (current state, then why · when), e.g. fan.winix_bedroom
  status_content?: string[]; // what the status line shows, as HA's tile `state_content` (default ["state"])
  name?: string;
  path?: string;
  hours?: number; // how far back the list reads (default 240 = HA's 10-day recorder default)
  rooms: RoomConfig[];
  // home layout only
  status_path?: string; // where the Status head and "+N more" go (e.g. /air-quality)
  max_problems?: number; // problem lines shown before "+N more" (default 5)
  lights?: { entities: string[]; path?: string };
  weather?: string;
  sunset?: string; // script to run from the Sunset tile (shorthand for one `actions` entry)
  actions?: ActionConfig[]; // one-tap tiles that run a script
  // Home Assistant's own health, shown only when something needs attention (dark cockpit), in its own panel
  system?: SystemWatch[];
  // Activity button, drawn above Weather. show "problems": only while a problem is unresolved (dark cockpit), with
  // `problems_path` as its link (e.g. the log filtered to problems); "always" (default): the newest event.
  activity?: { name?: string; path?: string; problems_path?: string; logs: LogConfig[]; show?: "always" | "problems"; problem_hours?: number };
  // the window buttons (#43): a plain Windows tile, always on Home, and its sheet (one Closed | Open switch per window)
  windows?: import("./windows").WindowsConfig;
  // the Outside air panel (#51): shown only at caution, warning or missing (dark cockpit)
  outdoor?: import("./outdoor").OutdoorConfig;
  // pausing purifiers (#50). Home: { path, items }: one line while any is paused, to `path` (the Purifiers tab).
  // layout purifier: built by validate() from the card's own fields (one purifier, or `all: true` with `items`)
  purifiers?: import("./purifiers").PurifiersConfig;
}

/** A number about Home Assistant itself (e.g. storage wear): a caution / warning line on Home only at or above. */
export interface SystemWatch {
  name: string; // "Storage wear"
  entity: string; // sensor.home_assistant_host_disk_lifetime
  caution: number;
  warning: number;
  unit?: string; // shown after the value, e.g. "% used"
  note?: string; // what to do, shown with the limit
}

/** One append-only log. `room` names where it is (filter key and row text); `label` is used when there's no room. */
export interface LogConfig {
  entity: string; // the log (an input_text helper)
  label?: string; // older configs: where it is, when there's no room
  target?: string; // the device the log is about (e.g. light.hallway_front_door): tapping a row opens it
  room?: string;
  device?: string; // shown in rows next to the room, e.g. "Front door" (a room with several lights)
  type?: string; // what kind of device: "light", "purifier" (the Show menu filters on it)
  monitor?: string; // the room whose air monitor this device follows, when not its own (e.g. a kitchen read from the living room)
}

export interface ActionConfig {
  name: string;
  script: string;
  description?: string;
  icon?: string;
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

// Thresholds (pinned 2026-12-01; US EPA deliberately not used). Sources:
//   CO₂   caution ≥ 1000 ppm: Health Canada residential long-term limit (2021); UBA "hygienically conspicuous"
//         warning ≥ 2000 ppm: German UBA indoor guide value, "hygienically unacceptable"
//   PM2.5 caution ≥ 15 µg/m³: WHO 2021 24-hour guideline
//         warning ≥ 25 µg/m³: EU Directive 2024/2881 daily limit (2030), = WHO interim target 4
//   Humidity 30–50 %: Health Canada (mould). Shown on the room line only, never in the Status panel.
//   Temperature < 64 °F (18 °C): WHO housing guidelines (2018); > 78 °F is a comfort band, no agency source.
//   VOC index: relative to the sensor's own 24 h average (Sensirion: 100 = average); no agency limit,
//         so it can reach Caution but never Warning.
const METRICS: Record<Key, MetricDef> = {
  co2: { key: "co2", label: "CO₂", unit: "ppm", level: (v) => (v >= 2000 ? "warning" : v >= 1000 ? "caution" : "ok"), word: () => "high" },
  pm25: { key: "pm25", label: "PM2.5", unit: "µg/m³", level: (v) => (v >= 25 ? "warning" : v >= 15 ? "caution" : "ok"), word: () => "high" },
  temperature: { key: "temperature", label: "Temp", unit: "°F", level: (v) => (v < 64 || v > 78 ? "caution" : "ok"), word: (v) => (v < 64 ? "low" : "high") },
  humidity: { key: "humidity", label: "Humidity", unit: "%", level: (v) => (v < 30 || v > 50 ? "caution" : "ok"), word: (v) => (v < 30 ? "low" : "high") },
  voc: { key: "voc", label: "VOC", unit: "", level: (v) => (v >= 150 ? "caution" : "ok"), word: () => "high" },
};

/**
 * The level of an air reading at a value, from the pinned thresholds above (one source for Home and the Activity
 * log): CO₂ and PM2.5 can reach warning, VOC caution at most; NOx (and anything else) has no limit → "ok".
 */
export function readingLevel(key: string, v: number): "ok" | "caution" | "warning" {
  return key === "co2" || key === "pm25" || key === "voc" ? (METRICS[key].level(v) as "ok" | "caution" | "warning") : "ok";
}

/** Readings flagged on their own line but kept out of the Status panel (chronic, not act-now). */
const LINE_ONLY: Key[] = ["humidity"];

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
  if (c?.layout === "history") {
    const multi = Array.isArray(c.logs) && c.logs.length && c.logs.every((l) => l && typeof l.entity === "string");
    if (!multi && (typeof c.entity !== "string" || !c.entity)) throw new Error("home-glass-card: layout history needs `entity` or `logs` (an entity each)");
    return c as CardConfig;
  }
  if (c?.layout === "nav") {
    if (!Array.isArray(c.tabs) || !c.tabs.length || c.tabs.some((t) => !t || typeof t.name !== "string" || typeof t.path !== "string" || typeof t.icon !== "string"))
      throw new Error("home-glass-card: layout nav needs `tabs`, each with name, icon and path");
    return c as CardConfig;
  }
  if ((c as { layout?: string } | undefined)?.layout === "purifier") {
    // its own fields (`mode` here is the purifier's control mode helper, not the history card's mode)
    return { layout: "purifier", rooms: [], hours: typeof c!.hours === "number" ? c!.hours : undefined, purifiers: purifierConfig(c as Record<string, unknown>) };
  }
  if (!c || !Array.isArray(c.rooms) || c.rooms.length === 0) throw new Error("home-glass-card: add at least one entry under `rooms`");
  if (c.purifiers !== undefined) c.purifiers = { ...purifierConfig({ all: true, items: c.purifiers?.items }), path: c.purifiers?.path };
  if (c.windows !== undefined && (!Array.isArray(c.windows.items) || c.windows.items.some((w) => !w || typeof w.id !== "string" || typeof w.entity !== "string" || typeof w.name !== "string")))
    throw new Error("home-glass-card: `windows.items` needs an id, entity and name for each window");
  for (const r of c.rooms) if (!r || typeof r.name !== "string") throw new Error("home-glass-card: every room needs a `name`");
  if (c.outdoor !== undefined && (!c.outdoor || typeof c.outdoor.level !== "string" || typeof c.outdoor.average !== "string"))
    throw new Error("home-glass-card: `outdoor` needs `level` (the level sensor) and `average` (the 30-minute average)");
  return c as CardConfig;
}

/** Every entity the card reads, so it can skip redraws when none of them changed. */
export function watched(config: CardConfig): string[] {
  const rooms = config.rooms.flatMap((r) =>
    [...PRIMARY, ...SECONDARY, "purifier" as const, "filter_life" as const, "change" as const].map((k) => r[k]).filter((e): e is string => !!e),
  );
  return [
    ...rooms,
    ...(config.lights?.entities ?? []),
    ...(config.system ?? []).map((w) => w.entity),
    ...[config.weather, ...actionsOf(config).map((a) => a.script)].filter((e): e is string => !!e),
    ...(config.windows?.items ?? []).flatMap((w) => [w.entity, w.log].filter((e): e is string => !!e)),
    ...[config.outdoor?.level, config.outdoor?.average, config.outdoor?.latest, config.outdoor?.log].filter((e): e is string => !!e),
    ...(config.purifiers?.items ?? []).flatMap((p) => [p.fan, p.mode, p.paused, p.resume].filter((e): e is string => !!e)),
  ];
}

/** Action tiles in display order; `sunset:` is kept as a shorthand for the first one. */
export function actionsOf(config: CardConfig): ActionConfig[] {
  const sunset: ActionConfig[] = config.sunset
    ? [{ name: "Sunset", script: config.sunset, description: "30-min fade", icon: "mdi:weather-sunset-down" }]
    : [];
  return [...sunset, ...(config.actions ?? []).filter((a) => a && a.name && a.script)];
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
    const keysOf = (room: RoomConfig) => [...PRIMARY, ...SECONDARY].filter((k) => room[k]);
    const primary = pick(PRIMARY);
    const secondary = pick(SECONDARY);
    const all = [...primary, ...secondary];
    // line-only readings (humidity) light their own well but don't raise the room's chip
    const raises = keysOf(r).filter((k) => !LINE_ONLY.includes(k)).map((k) => all.find((x) => x.label === METRICS[k].label)!);

    const worst = raises.reduce((w, x) => Math.max(w, RANK[x.level]), 0);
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

// ---------- home layout: overview first, details on demand ----------

export type Severity = "warning" | "caution" | "offline";

/** One line in the Air panel: where · what · value. "ok": a reading that rose sharply but is within its limits. */
export interface Problem {
  severity: Severity | "ok";
  where: string;
  what: string;
  value: string;
  unit: string;
  path?: string;
  /** The limit that was crossed and who sets it, shown on request (ⓘ). */
  limit: Limit;
  /** This reading rose sharply, or recently came back down (Air control): the row sorts first and says
   *  "up from 130 since 10:54" / "back down from 485 since 11:46". */
  change?: AirChange;
}

/** "Limit 2000 ppm" · <a href=url>Germany's UBA</a>, note */
export interface Limit {
  text: string;
  source?: string;
  url?: string;
  note?: string;
}

const SRC = {
  hcCo2: "https://www.canada.ca/en/health-canada/services/publications/healthy-living/residential-indoor-air-quality-guidelines-carbon-dioxide.html",
  uba: "https://www.umweltbundesamt.de/en/topics/health/commissions-working-groups/german-committee-on-indoor-air-guide-values#hygienic-guide-values-for-indoor-air",
  whoAir: "https://www.who.int/publications/i/item/9789240034228",
  eu: "https://eur-lex.europa.eu/eli/dir/2024/2881/oj",
  whoHousing: "https://www.who.int/publications/i/item/9789241550376",
  hcMould: "https://www.canada.ca/en/health-canada/services/air-quality/indoor-air-contaminants/reduce-humidity-moisture-mould.html",
  sensirion: "https://sensirion.com/media/documents/02232963/6294E043/Info_Note_VOC_Index.pdf",
};

// Same numbers and sources as METRICS above, in words, for the Status panel's ⓘ.
const LIMITS: Record<Key, Partial<Record<"caution" | "warning", Limit>>> = {
  co2: {
    caution: { text: "Limit 1000 ppm", source: "Health Canada", url: SRC.hcCo2 },
    warning: { text: "Limit 2000 ppm", source: "Germany's UBA", url: SRC.uba },
  },
  pm25: {
    caution: { text: "Limit 15 µg/m³", source: "WHO 24-hour guideline", url: SRC.whoAir },
    warning: { text: "Limit 25 µg/m³", source: "EU daily limit", url: SRC.eu },
  },
  temperature: {},
  humidity: { caution: { text: "Limits 30–50 %", source: "Health Canada (mould)", url: SRC.hcMould } },
  voc: { caution: { text: "Limit 150", source: "Sensirion index", url: SRC.sensirion, note: "no agency limit" } },
};

function limitOf(key: Key, level: "caution" | "warning", word: string): Limit {
  if (key === "temperature")
    return word === "low"
      ? { text: "Limit 64 °F", source: "WHO housing minimum", url: SRC.whoHousing }
      : { text: "Limit 78 °F", note: "comfort band, no agency limit" };
  return LIMITS[key][level] ?? { text: "" };
}

export interface RoomLine {
  name: string;
  path?: string;
  temperature?: Reading;
  humidity?: Reading;
}

export interface HomeView {
  system: Problem[]; // Home Assistant's own health (its own panel), worst first
  problems: Problem[]; // all of them, worst first (a reading that rose sharply first within its level)
  within: Problem[]; // readings that rose sharply but are within their limits (shown, never counted as problems)
  shown: Problem[]; // the ones that fit
  more: number; // how many are behind "+N more"
  counts: string; // "1 warning, 2 cautions, 1 offline"
  worst: Severity | "ok";
  rooms: RoomLine[];
  lights?: { on: string[]; path?: string };
  weather?: { condition: string; temperature: string; unit: string; high?: string; low?: string; details: Detail[] };
}

/** One labelled outdoor value under the weather line ("Wind" / "8 mph W"). */
export interface Detail {
  label: string;
  value: string;
  spoken: string; // for the screen-reader label
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const WORDS: Record<string, string> = { N: "north", NE: "northeast", E: "east", SE: "southeast", S: "south", SW: "southwest", W: "west", NW: "northwest" };

/** Wind, humidity, pressure and UV from the weather entity; anything it doesn't report is left out. */
export function weatherDetails(a: Record<string, unknown>): Detail[] {
  const num = (k: string) => (typeof a[k] === "number" && Number.isFinite(a[k]) ? (a[k] as number) : undefined);
  const out: Detail[] = [];
  const ws = num("wind_speed");
  if (ws !== undefined) {
    const unit = (a.wind_speed_unit as string | undefined) ?? "";
    const b = num("wind_bearing");
    const dir = b === undefined ? "" : COMPASS[Math.round((((b % 360) + 360) % 360) / 45) % 8];
    const calm = Math.round(ws) === 0;
    out.push({
      label: "Wind",
      value: calm ? "Calm" : `${Math.round(ws)} ${unit}${dir ? " " + dir : ""}`,
      spoken: calm ? "wind calm" : `wind ${Math.round(ws)} ${unit}${dir ? " from the " + WORDS[dir] : ""}`,
    });
  }
  const h = num("humidity");
  if (h !== undefined) out.push({ label: "Humidity", value: `${Math.round(h)}%`, spoken: `humidity ${Math.round(h)} %` });
  const p = num("pressure");
  if (p !== undefined) {
    const unit = (a.pressure_unit as string | undefined) ?? "";
    const v = unit === "inHg" ? p.toFixed(2) : /hPa|mbar/.test(unit) ? String(Math.round(p)) : String(Math.round(p * 10) / 10);
    out.push({ label: "Pressure", value: `${v} ${unit}`.trim(), spoken: `pressure ${v} ${unit}` });
  }
  const uv = num("uv_index");
  if (uv !== undefined) out.push({ label: "UV index", value: String(Math.round(uv)), spoken: `UV index ${Math.round(uv)}` });
  return out;
}

const SEV_ORDER: Record<Severity | "ok", number> = { warning: 0, caution: 1, offline: 2, ok: 3 };

export function problems(config: CardConfig, states: States): Problem[] {
  const out: Problem[] = [];
  for (const r of config.rooms) {
    const changes = parseChanges(r.change ? states[r.change] : undefined);
    for (const key of [...PRIMARY, ...SECONDARY]) {
      const entity = r[key];
      if (!entity) continue;
      const x = read(states, key, entity);
      if (x.level === "ok" || (x.level !== "offline" && LINE_ONLY.includes(key))) continue;
      if (x.level === "offline")
        out.push({ severity: "offline", where: r.name, what: x.label, value: "no data", unit: "", path: r.path, limit: { text: "No reading from the sensor" } });
      // comfort readings keep their direction word ("Humidity high"); air readings don't need it
      else
        out.push({
          severity: x.level,
          where: r.name,
          what: key === "temperature" || key === "humidity" ? `${x.label} ${x.word}` : x.label,
          value: x.value,
          unit: x.unit,
          path: r.path,
          limit: limitOf(key, x.level, x.word),
          change: changes.find((c) => c.reading === key),
        });
    }
    if (r.purifier && (!states[r.purifier] || states[r.purifier]!.state === "unavailable"))
      out.push({ severity: "offline", where: r.name, what: "Purifier", value: "offline", unit: "", path: r.path, limit: { text: "Not reachable: check its power and Wi-Fi" } });
    if (r.filter_life) {
      const n = Number.parseFloat(states[r.filter_life]?.state ?? "");
      if (Number.isFinite(n) && n < 10) out.push({ severity: "caution", where: r.name, what: "Filter", value: String(Math.round(n)), unit: "% left", path: r.path, limit: { text: "Limit 10 % left", note: "time to replace it" } });
    }
  }
  return sortRows(config, out);
}

/** Worst first; within a level, rises first, then recoveries, then steady rows; then room order (stable). */
function sortRows(config: CardConfig, rows: Problem[]): Problem[] {
  const order = (p: Problem) => config.rooms.findIndex((r) => r.name === p.where);
  const moved = (p: Problem) => (!p.change ? 2 : p.change.dir === "down" ? 1 : 0);
  return rows.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || moved(a) - moved(b) || order(a) - order(b));
}

/**
 * Readings that rose sharply, or came back down, and are within their limits (e.g. PM2.5 0 → 12; VOC back down to
 * 120): their own rows, level "ok". One row per reading: a rise wins over a recovery of the same reading. The level
 * stays honest (no Caution for a reading under its limit); the change is what's worth seeing. A reading Home doesn't
 * otherwise show (NOx) takes its value from the change itself.
 */
export function withinRows(config: CardConfig, states: States): Problem[] {
  const out: Problem[] = [];
  for (const r of config.rooms) {
    const seen = new Set<string>();
    for (const c of parseChanges(r.change ? states[r.change] : undefined)) {
      if (seen.has(c.reading)) continue; // rises come first
      seen.add(c.reading);
      const key = c.reading as Key;
      const entity = METRICS[key] ? r[key] : undefined;
      const x = entity ? read(states, key, entity) : undefined;
      if (x && x.level !== "ok") continue; // a problem row already carries it (or the sensor is offline)
      if (!x && c.now === undefined) continue;
      out.push({
        severity: "ok", where: r.name, what: c.label, value: x ? x.value : whole(c.now!), unit: x ? x.unit : readingUnit(c.reading, c.unit),
        path: r.path, limit: { text: "" }, change: c,
      });
    }
  }
  return sortRows(config, out);
}

const CONDITIONS: Record<string, string> = {
  "clear-night": "Clear", cloudy: "Cloudy", exceptional: "Exceptional", fog: "Fog", hail: "Hail", lightning: "Lightning",
  "lightning-rainy": "Thunderstorms", partlycloudy: "Partly cloudy", pouring: "Pouring", rainy: "Rain", snowy: "Snow",
  "snowy-rainy": "Sleet", sunny: "Sunny", windy: "Windy", "windy-variant": "Windy",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 || word === "offline" ? "" : "s"}`;

/** forecastToday: today's daily forecast entry, if the card has subscribed to it. */
/** Home Assistant's own health: a line per watched number at or above its caution level (unknown values stay quiet). */
export function systemProblems(config: CardConfig, states: States): Problem[] {
  const out: Problem[] = [];
  for (const w of config.system ?? []) {
    const v = Number.parseFloat(states[w.entity]?.state ?? "");
    if (!Number.isFinite(v) || v < w.caution) continue;
    const severity: Severity = v >= w.warning ? "warning" : "caution";
    const unit = w.unit ?? "";
    out.push({
      severity, where: "Home Assistant", what: w.name, value: String(Math.round(v)), unit,
      limit: { text: `Caution from ${w.caution}${unit.startsWith("%") ? "" : " "}${unit}, warning from ${w.warning}${unit.startsWith("%") ? "" : " "}${unit}`, note: w.note },
    });
  }
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "warning" ? -1 : 1));
}

export function homeView(config: CardConfig, states: States, forecastToday?: { temperature?: number; templow?: number }): HomeView {
  const all = problems(config, states);
  const system = systemProblems(config, states);
  const cap = Math.max(1, config.max_problems ?? 5);
  // never hide just one line behind "+1 more": show it instead
  const shown = all.length <= cap + 1 ? all : all.slice(0, cap);
  const n = (s: Severity) => all.filter((p) => p.severity === s).length;
  const counts = (["warning", "caution", "offline"] as Severity[])
    .filter((s) => n(s))
    .map((s) => plural(n(s), s))
    .join(", ");
  const worst: HomeView["worst"] = all[0]?.severity ?? "ok";

  const rooms = config.rooms.map((r) => ({
    name: r.name,
    path: r.path,
    temperature: r.temperature ? read(states, "temperature", r.temperature) : undefined,
    humidity: r.humidity ? read(states, "humidity", r.humidity) : undefined,
  }));

  const lights = config.lights && {
    path: config.lights.path,
    on: config.lights.entities
      .filter((e) => states[e]?.state === "on")
      .map((e) => (states[e]!.attributes.friendly_name as string | undefined) ?? e),
  };

  let weather: HomeView["weather"];
  const w = config.weather ? states[config.weather] : undefined;
  if (w) {
    const t = Number(w.attributes.temperature);
    const r = (v?: number) => (v == null || !Number.isFinite(v) ? undefined : String(Math.round(v)));
    weather = {
      condition: CONDITIONS[w.state] ?? w.state,
      temperature: Number.isFinite(t) ? String(Math.round(t)) : "–",
      unit: (w.attributes.temperature_unit as string | undefined) ?? "°",
      high: r(forecastToday?.temperature),
      low: r(forecastToday?.templow),
      details: weatherDetails(w.attributes),
    };
  }

  return { system, problems: all, within: withinRows(config, states), shown, more: all.length - shown.length, counts, worst, rooms, lights, weather };
}
