// The "Outside air" panel on Home (#51). Facts only (owner decision 4): the outdoor PM2.5 30-minute average and the
// latest reading, the windows recorded open, and the inside PM2.5 when it is within limits. No advice.
// The level comes from one sensor (config `outdoor.level`: ok | unknown | caution | warning | missing), the one owner
// of every level, hysteresis and "missing" included; the card never works a level out itself.
// Order on Home (home-layout.ts): by level, indoor first at the same level (owner decision 2); the grey "missing"
// panel below every indoor panel; no panel at ok or unknown.
import { type CardConfig, type Problem, readingLevel } from "./model";
import type { RawState } from "./history";
import { type WinState, stateText } from "./windows";
import { chem, clock, esc } from "./util";

export interface OutdoorConfig {
  name?: string; // the panel's name (default "Outside air")
  level: string; // the level sensor's state: ok | unknown | caution | warning | missing (it has no attributes)
  average: string; // the 30-minute average sensor (µg/m³)
  latest?: string; // the source sensor: the latest reading (µg/m³)
  log?: string; // the level log (input_text): "since" and the missing panel's time, from its `lvl` rows
  source?: string; // the source, in words, for the Limits sheet (kept in the private config, never in this repo)
}

export type OutLevel = "caution" | "warning" | "missing";
export interface OutdoorView {
  name: string;
  level: OutLevel;
  avg?: number;
  latest?: number;
  since?: number; // ms: when the average went above this level's limit (the log's lvl rows)
  last?: number; // ms: the newest sample (missing)
  inside?: { value: number; where: string }; // only when every room's PM2.5 has a value within limits
  windows?: WinState[]; // undefined: windows not configured
  source?: string;
  // the level sensor itself is unavailable or gone (a broken helper never reads as "fine"); `last`: since when
  gone?: boolean;
}

/**
 * The panel's words for a level; the same in Activity and the push's row. "Above 15, the WHO 24-hour guideline value":
 * the number first, and what it is (a 24-hour value, applied here to a 30-minute average; the Limits sheet says so).
 */
export const OUT_WORDS: Record<"caution" | "warning", { word: string; what: string; limit: number }> = {
  caution: { word: "Caution", what: "PM2.5 above 15, the WHO 24-hour guideline value", limit: 15 },
  warning: { word: "Warning", what: "PM2.5 above 25, the EU daily limit value", limit: 25 },
};
const WORDS = OUT_WORDS;
/** How long the level sensor may be unavailable before the panel says so (a restart's few seconds stay quiet). */
export const GONE_AFTER = 5 * 60_000;
const UNIT = "µg/m³";
const SPOKEN_UNIT = "micrograms per cubic metre";
const r0 = (x: number) => String(Math.round(x));
// separators at line ends, times and units kept whole: "… 22 min ·" / "found open 9:57 AM"
const NB = " ";
const nb = (html: string) => html.replace(/ · /g, `${NB}· `).replace(/(\d) (AM|PM|min|h)\b/g, `$1${NB}$2`);
/** One spoken form everywhere (mockup review 5): "PM 2.5", "30-minute", minutes and hours in words. */
export const sayOut = (t: string) =>
  t
    .replace(/PM2\.5/g, "PM 2.5")
    .replace(/30-min\b/g, "30-minute")
    .replace(/\b1 min\b/g, "1 minute")
    .replace(/(\d) min\b/g, "$1 minutes")
    .replace(/\b1 h\b/g, "1 hour")
    .replace(/(\d) h\b/g, "$1 hours");

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(+x) ? +x : undefined);

/**
 * When the average went above the level's limit: the first row of the run of `lvl` rows at or above it (Caution:
 * caution or warning; Warning: warning), so a step Warning → Caution keeps the Caution's start. Other rows (start
 * rows, a restart's copy) don't break the run. Undefined when the log doesn't say.
 */
export function levelSince(rows: RawState[], level: "caution" | "warning"): number | undefined {
  const at = level === "warning" ? ["warning"] : ["caution", "warning"];
  let since: number | undefined;
  for (const r of rows) {
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(r.s);
    } catch {
      continue;
    }
    if (e?.t !== "lvl" || typeof e.to !== "string") continue;
    const t = typeof e.at === "number" ? e.at * 1000 : (r.lc ?? r.lu ?? 0) * 1000;
    if (at.includes(e.to)) since ??= t;
    else since = undefined;
  }
  return since;
}

/**
 * The newest reading's time while the level is missing: the `last` (epoch s) of the log's newest `lvl` row, when that
 * row is the one to missing; undefined otherwise (then the panel says "Outdoor reading missing" with no time).
 */
export function missingSince(rows: RawState[]): number | undefined {
  let last: number | undefined;
  for (const r of rows) {
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(r.s);
    } catch {
      continue;
    }
    if (e?.t !== "lvl" || typeof e.to !== "string") continue;
    last = e.to === "missing" && typeof e.last === "number" ? e.last * 1000 : undefined;
  }
  return last;
}

/**
 * The panel's facts from Home Assistant, or undefined (no panel: ok, unknown, not configured). A level sensor that is
 * unavailable, or gone, for GONE_AFTER shows a grey "Outdoor level not known" panel (`goneSince`: when the card first
 * saw it gone, as a gone entity has no time of its own).
 */
export function outdoorView(
  config: CardConfig,
  states: Record<string, { state: string; attributes?: Record<string, unknown>; last_changed?: string } | undefined>,
  log: RawState[],
  windows: WinState[] | undefined,
  now = Date.now(),
  goneSince?: number,
): OutdoorView | undefined {
  const c = config.outdoor;
  if (!c) return undefined;
  const lv = states[c.level];
  const level = lv?.state;
  if (lv === undefined || level === "unavailable") {
    const since = lv ? Date.parse(lv.last_changed ?? "") : goneSince;
    if (since === undefined || Number.isNaN(since) || now - since < GONE_AFTER) return undefined;
    return { name: c.name ?? "Outside air", level: "missing", gone: true, last: lv ? since : undefined, windows, source: c.source };
  }
  if (level !== "caution" && level !== "warning" && level !== "missing") return undefined;
  // "Inside: within limits" only when every room with a PM2.5 sensor has a value and it is within limits
  const pm = config.rooms.filter((r) => r.pm25).map((r) => ({ where: r.name, value: num(states[r.pm25!]?.state) }));
  const known = pm.every((x) => x.value !== undefined) ? (pm as { where: string; value: number }[]).sort((x, y) => y.value - x.value) : [];
  const top = known.length && known.every((x) => readingLevel("pm25", x.value) === "ok") ? known[0] : undefined;
  return {
    name: c.name ?? "Outside air",
    level,
    // never an old average as current (decision 5): a missing panel shows none
    avg: level === "missing" ? undefined : num(states[c.average]?.state),
    latest: level === "missing" || !c.latest ? undefined : num(states[c.latest]?.state),
    since: level === "missing" ? undefined : levelSince(log, level),
    last: level === "missing" ? missingSince(log) : undefined,
    // the Air panel has an inside PM2.5 above its limit; this row is only for "inside is fine"
    inside: top,
    windows,
    source: c.source,
  };
}

/** The window's row: "Bedroom · Window recorded open", then "Open for at least 22 min · found open 9:57 AM". */
function winRow(s: WinState, now: number): string {
  const name = s.cfg.name;
  if (s.state === "unknown")
    return `<button class="pr" data-go="sheet:windows" aria-label="${esc(`${name} window, record not known. Opens the window buttons`)}"><span class="pw">${esc(name)}</span><span class="pk">Window record not known</span><span class="pv"></span></button>`;
  const st = stateText(s, now); // "Open for at least 22 min"
  const how = s.last?.how === "found" && s.last.to === "open" ? `found open ${clock(s.last.at)}` : s.since !== undefined ? `opened ${clock(s.since)}` : "";
  const line = [st, how].filter(Boolean).join(" · ");
  const label = sayOut(`${name} window, recorded ${st.charAt(0).toLowerCase() + st.slice(1)}${how ? `, ${how}` : ""}. Opens the window buttons`);
  return `<button class="pr" data-go="sheet:windows" aria-label="${esc(label)}"><span class="pw">${esc(name)}</span><span class="pk">Window recorded open</span><span class="pv"></span><span class="pc">${nb(esc(line))}</span></button>`;
}

/** "latest 30 · average above 25 since 9:48 AM"; while the level is held below its limit: "at Warning since …". */
function outsideLine(o: OutdoorView, limit: number, word: string): string {
  const since = o.since === undefined ? "" : o.avg !== undefined && o.avg < limit ? `at ${word} since ${clock(o.since)}` : `average above ${limit} since ${clock(o.since)}`;
  return [o.latest !== undefined ? `latest ${r0(o.latest)}` : "", since].filter(Boolean).join(" · ");
}

/** The panel's HTML (one `.panel`), or "" when there is none. */
export function outdoorPanel(o: OutdoorView, now: number): string {
  const open = (o.windows ?? []).filter((s) => s.state === "open" || s.state === "unknown");
  const winHtml =
    o.windows === undefined
      ? ""
      : open.length
        ? open.map((s) => winRow(s, now)).join("")
        : `<button class="pr" data-go="sheet:windows" aria-label="Windows, all recorded closed. Opens the window buttons"><span class="pw">Windows</span><span class="pk">All recorded closed</span><span class="pv"></span></button>`;

  if (o.level === "missing") {
    // grey, no old number (decision 5); not a button: no limit was crossed. A broken level sensor says so, in words
    // and with its own icon: it is not the station that is quiet.
    const since = o.last !== undefined ? ` since ${clock(o.last)}` : "";
    const what = o.gone ? "Outdoor level not known" : "Outdoor reading missing";
    const head = `<div class="ph" role="heading" aria-level="2" aria-label="${esc(`${what}${since}: ${o.name}.`)}"><span class="ic"><ha-icon icon="${o.gone ? "mdi:help-circle-outline" : "mdi:wifi-off"}"></ha-icon></span><span class="tx grow"><span class="tn">${esc(o.name)}</span><span class="ts say"><span class="strong">${what}</span>${nb(esc(since))}</span></span></div>`;
    return `<div class="panel full offline out" data-key="outdoor">${head}${winHtml ? `<div class="pt">${winHtml}</div>` : ""}</div>`;
  }

  const w = WORDS[o.level];
  const avg = o.avg !== undefined ? r0(o.avg) : "";
  const winSpoken = o.windows === undefined ? "" : open.length ? open.map((s) => `${s.cfg.name} window ${s.state === "unknown" ? "record not known" : "recorded open"}`).join(". ") + "." : "Windows all recorded closed.";
  const headSpoken = sayOut(`${w.word}: ${o.name}. ${w.what}${avg ? `, 30-minute average ${avg} ${SPOKEN_UNIT}` : ""}.${winSpoken ? ` ${winSpoken}` : ""} Show limits and sources.`);
  const ic = o.level === "warning" ? "mdi:alert" : "mdi:alert-circle-outline";
  const head = `<button class="ph" data-go="sheet:limits" aria-haspopup="dialog" aria-label="${esc(headSpoken)}"><span class="ic ${o.level}"><ha-icon icon="${ic}"></ha-icon></span><span class="tx grow ohd"><span class="tn">${esc(o.name)}</span><span class="hint ohint">Limits ›</span><span class="ts say"><span class="strong">${w.word}:</span> ${chem(w.what)}</span></span></button>`;

  const sub = outsideLine(o, w.limit, w.word);
  const outSpoken = sayOut(`${w.word}: Outside, PM2.5 30-minute average ${avg || "not known"}${sub ? `, ${sub.replace(/ · /g, ", ")}` : ""}`);
  const outside = `<div class="pr" role="text" aria-label="${esc(outSpoken)}"><span class="pw">Outside</span><span class="pk">${chem("PM2.5, 30-min average")}</span><span class="pv">${esc(avg || "–")}${avg ? `<small>${UNIT}</small>` : ""}</span>${sub ? `<span class="pc">${nb(esc(sub))}</span>` : ""}</div>`;
  const inside = o.inside
    ? `<div class="pr" role="text" aria-label="${esc(`Inside, PM 2.5 within limits, ${r0(o.inside.value)} ${SPOKEN_UNIT}, highest ${o.inside.where}`)}"><span class="pw">Inside</span><span class="pk">${chem("PM2.5 within limits")}</span><span class="pv">${r0(o.inside.value)}<small>${UNIT}</small></span><span class="pc">highest: ${esc(o.inside.where)}</span></div>`
    : "";
  return `<div class="panel full ${o.level} out" data-key="outdoor">${head}<div class="pt">${outside}${winHtml}${inside}</div></div>`;
}

const SRC_WHO = "https://www.who.int/publications/i/item/9789240034228";
const SRC_EU = "https://eur-lex.europa.eu/eli/dir/2024/2881/oj";
/** The Limits sheet's entry for the outdoor level (WHO and EU only; both applied here to a 30-minute average). */
export function outdoorProblem(o: OutdoorView): Problem | undefined {
  if (o.level === "missing") return undefined;
  const note = [o.level === "warning" ? "Directive 2024/2881, from 2030" : "", "applied here to a 30-minute average", o.source ? `reading: ${o.source}` : ""].filter(Boolean).join("; ");
  return {
    severity: o.level,
    where: "Outside",
    what: "PM2.5, 30-min average",
    value: o.avg !== undefined ? r0(o.avg) : "–",
    unit: o.avg !== undefined ? UNIT : "",
    limit:
      o.level === "warning"
        ? { text: "Limit 25 µg/m³", source: "EU daily limit", url: SRC_EU, note }
        : { text: "Limit 15 µg/m³", source: "WHO 24-hour guideline", url: SRC_WHO, note },
  };
}

/** The head's "Limits ›" sits at the end of the head when the panel is narrow (200 % text); rows stack there too. */
export const outdoorCss = `
  .panel.out { container: outp / inline-size; }
  .out .ohd { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; }
  .out .ohd .tn { grid-column: 1; grid-row: 1; white-space: normal; }
  .out .ohint { grid-column: 2; grid-row: 1; font-size: 14px; line-height: 20px; white-space: nowrap; }
  .out .ohd .ts { grid-column: 1 / -1; grid-row: 2; }
  .out .tx.grow > .tn { white-space: normal; }
  @container outp (max-width: 300px) {
    .out .ohint { grid-column: 1 / -1; grid-row: 3; }
    .out .pt { display: block; }
    .out .pr { display: grid; grid-template-columns: minmax(0, 1fr); padding: 6px 0; }
    .out .pr + .pr { border-top: 1px solid var(--divider-color); }
    .out .pw, .out .pk, .out .pv { white-space: normal; overflow-wrap: anywhere; }
    .out .pv:empty { display: none; }
    .out .pc { grid-column: 1; width: auto; min-width: 0; }
  }
`;
