// layout: history — an append-only event log kept in a text helper (each value = one JSON entry; the helper's
// recorded history is the log). Data and presentation are separate: entries hold facts only (what was asked,
// what was observed, why); everything shown — "→", "waiting…", "not applied", times — is derived here.
//
// Entry kinds (keys kept short to fit a 255-char input_text):
//   command: {"t":"cmd","req":"Turbo","why":"PM2.5 32 µg/m³ ≥ EU limit 25","by":"Purifiers follow PM2.5","at":…}
//   change:  {"t":"chg","from":"Auto · Low speed","to":"Manual · Turbo","why":"Winix Auto (odor)","at":…}
//   plan:    {"t":"plan","req":"Turbo","why":"PM2.5 105 µg/m³ ≥ 37.5","by":"Air control (shadow)","at":…}
//            (what a controller WOULD do; nothing was sent, so it is never paired with a change)
// "at" (epoch seconds) only makes consecutive identical entries distinct; the event time is the recorded time.

export interface RawState {
  s: string; // state
  lu?: number; // last updated (epoch seconds) — HA's compressed history format
  lc?: number; // last changed
}

// `source` (e.g. "Living Room purifier") is presentation context added when several logs are merged; not stored.
export type Entry =
  | { kind: "cmd"; time: number; req: string; why: string; by: string; source?: string }
  | { kind: "chg"; time: number; from: string; to: string; why: string; source?: string }
  | { kind: "plan"; time: number; req: string; why: string; by: string; source?: string };

export type Status = "applied" | "waiting" | "not-applied";

/** A command with its observed result (if any), or a change no command explains. */
export type Item =
  | { kind: "cmd"; entry: Extract<Entry, { kind: "cmd" }>; status: Status; result?: Extract<Entry, { kind: "chg" }> }
  | { kind: "chg"; entry: Extract<Entry, { kind: "chg" }> }
  | { kind: "plan"; entry: Extract<Entry, { kind: "plan" }> };

/** Parse recorded helper values into entries (oldest first); anything that isn't one of ours is skipped. */
export function parseEntries(rows: RawState[], source?: string): Entry[] {
  const out: Entry[] = [];
  for (const r of rows) {
    const time = (r.lc ?? r.lu ?? 0) * 1000;
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(r.s);
    } catch {
      continue;
    }
    const str = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
    if (v.t === "cmd" && str("req")) out.push({ kind: "cmd", time, req: str("req"), why: str("why"), by: str("by"), source });
    else if (v.t === "chg" && str("to")) out.push({ kind: "chg", time, from: str("from"), to: str("to"), why: str("why"), source });
    else if (v.t === "plan" && str("req")) out.push({ kind: "plan", time, req: str("req"), why: str("why"), by: str("by"), source });
  }
  return out.sort((a, b) => a.time - b.time);
}

/**
 * Pair each command with the first observed change within `windowMs` after it (that change is its result).
 * A command without one is "waiting" until the window passes, then "not-applied". Newest first.
 */
export function pairEntries(entries: Entry[], now: number, windowMs = 120_000): Item[] {
  const used = new Set<Entry>();
  const items: Item[] = [];
  for (const e of entries) {
    if (e.kind !== "cmd") continue;
    // a command's result is the first change of the SAME log (device) observed within the window
    const result = entries.find((c) => c.kind === "chg" && c.source === e.source && !used.has(c) && c.time >= e.time && c.time - e.time <= windowMs) as
      | Extract<Entry, { kind: "chg" }>
      | undefined;
    if (result) used.add(result);
    items.push({ kind: "cmd", entry: e, result, status: result ? "applied" : now - e.time > windowMs ? "not-applied" : "waiting" });
  }
  for (const e of entries) if (e.kind === "chg" && !used.has(e)) items.push({ kind: "chg", entry: e });
  for (const e of entries) if (e.kind === "plan") items.push({ kind: "plan", entry: e });
  const t = (i: Item) => (i.kind === "cmd" ? (i.result?.time ?? i.entry.time) : i.entry.time);
  return items.sort((a, b) => t(b) - t(a));
}

// ---------- presentation ----------
// Everything below derives text from entries; nothing here is stored.

/** The signed-in person's name (hass.user.name), so "<name> in Home Assistant" can read "You". */
let ME = "";
export function setMe(name: string) {
  ME = name;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** "2 min ago" for buttons; the list uses clock times under day headings. Floor, so 59 min never reads "1 h". */
export function relative(ms: number, now: number): string {
  const m = Math.floor((now - ms) / 60_000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "Yesterday" : `${d} days ago`;
}

export const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function day(ms: number, now: number): string {
  const d = new Date(ms);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((midnight(new Date(now)) - midnight(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}

// ---- what changed ----

/** "Auto + PlasmaWave · Low speed" → { mode: "Auto", pw: true, speed: "Low speed" }; "Off" / "Offline" → undefined. */
export function parseActivity(s: string): { mode: string; pw: boolean; speed: string } | undefined {
  const parts = s.split(" · ");
  if (parts.length !== 2) return undefined;
  const PW = " + PlasmaWave";
  const pw = parts[0]!.endsWith(PW);
  return { mode: pw ? parts[0]!.slice(0, -PW.length) : parts[0]!, pw, speed: parts[1]! };
}

/** "Low speed", "Sleep speed" → "Low → Sleep speed" (say "speed" once). */
function arrow(a: string, b: string): string {
  const S = " speed";
  return a.endsWith(S) && b.endsWith(S) ? `${a.slice(0, -S.length)} → ${b}` : `${a} → ${b}`;
}

/**
 * Only what changed, with at most one arrow:
 *  speed only → "Low → Sleep speed"; mode only → "Auto → Manual"; both → "Manual · Medium → Auto · Low speed";
 *  PlasmaWave only → "PlasmaWave on"; Off/Offline → "Turned off", "Turned on · Auto · Low speed", "Went offline", "Back online · …".
 */
export function diffActivity(from: string, to: string): string {
  if (!from || from === to) return to;
  if (to === "Off") return "Turned off";
  if (to === "Offline") return "Went offline";
  if (from === "Off") return `Turned on · ${to}`;
  if (from === "Offline") return `Back online · ${to}`;
  const a = parseActivity(from);
  const b = parseActivity(to);
  if (!a || !b) return `${from} → ${to}`;
  const pw = a.pw !== b.pw ? `PlasmaWave ${b.pw ? "on" : "off"}` : "";
  const mode = a.mode !== b.mode;
  const speed = a.speed !== b.speed;
  const m = (x: typeof a) => (pw ? x.mode : `${x.mode}${x.pw ? " + PlasmaWave" : ""}`);
  let core = "";
  if (mode && speed) core = `${m(a)} · ${arrow(a.speed, `${m(b)} · ${b.speed}`)}`;
  else if (mode) core = `${m(a)} → ${m(b)}`;
  else if (speed) core = arrow(a.speed, b.speed);
  return [core, pw].filter(Boolean).join(" · ") || to;
}

// ---- why ----

export type CauseKind = "auto" | "unit" | "person" | "automation" | "plan" | "connection" | "other" | "none";
export interface Cause {
  kind: CauseKind;
  label: string; // who/what acted, short
  text: string; // the visible cause line
}

/** Classify an observed change's stored `why`. Unknown text is shown as written (capitalised), never mislabelled. */
export function classifyCause(why: string): Cause {
  const w = why.trim();
  let m: RegExpMatchArray | null;
  if (!w) return { kind: "none", label: "", text: "" };
  if (/^Winix Auto(?: \(.+\))?$/.test(w)) return { kind: "auto", label: "Winix Auto", text: w };
  if (/^Winix app or unit( buttons)?$/.test(w) || /^switched off \(Winix app or unit\)$/.test(w)) return { kind: "unit", label: "Winix app or unit", text: "Winix app or unit" };
  if ((m = w.match(/^(.+) in Home Assistant$/))) {
    const who = ME && m[1] === ME ? "You" : m[1]!;
    return { kind: "person", label: who, text: `${who} in Home Assistant` };
  }
  if ((m = w.match(/^went offline \((.+)\)$/))) return { kind: "connection", label: "Connection", text: cap(m[1]!) };
  if (w === "reconnected") return { kind: "connection", label: "Connection", text: "" };
  return { kind: "other", label: "", text: cap(w) };
}

export type Tone = "normal" | "waiting" | "alert" | "plan";
/** Everything a row shows, derived from one item. */
export interface Row {
  tone: Tone;
  flag: string; // visible status label: "", "Plan", "Waiting…", "Not applied"
  what: string; // what changed, or what was asked
  cause: Cause;
  by: string; // the automation or controller that asked ("" for observed changes)
  note: string; // "applied in 2 s", "not sent", ""
  time: number;
  source?: string;
}

export function describe(i: Item): Row {
  if (i.kind === "plan") {
    const p = i.entry;
    return { tone: "plan", flag: "Plan", what: p.req, cause: { kind: "plan", label: "Plan", text: cap(p.why) }, by: p.by, note: "not sent", time: p.time, source: p.source };
  }
  if (i.kind === "chg") {
    const c = i.entry;
    return { tone: "normal", flag: "", what: diffActivity(c.from, c.to), cause: classifyCause(c.why), by: "", note: "", time: c.time, source: c.source };
  }
  const c = i.entry;
  const cause: Cause = { kind: "automation", label: "Automation", text: cap(c.why) };
  if (i.result) {
    const s = Math.round((i.result.time - c.time) / 1000);
    return { tone: "normal", flag: "", what: c.req, cause, by: c.by, note: s >= 1 ? `applied in ${s} s` : "applied", time: i.result.time, source: c.source };
  }
  return i.status === "waiting"
    ? { tone: "waiting", flag: "Waiting…", what: c.req, cause, by: c.by, note: "", time: c.time, source: c.source }
    : { tone: "alert", flag: "Not applied", what: c.req, cause, by: c.by, note: "", time: c.time, source: c.source };
}

/** A problem: a command that wasn't applied, or the device dropping off the network. */
export const isProblem = (i: Item, r: Row = describe(i)) => r.tone === "alert" || (i.kind === "chg" && i.entry.to === "Offline");

/**
 * The newest problem still unresolved (within `hours`), or undefined. A not-applied command is resolved by a later
 * applied command from the same source; going offline by any later change from that source.
 */
export function openProblem(items: Item[], now: number, hours = 24): Item | undefined {
  const t = (i: Item) => describe(i).time;
  for (const p of items) {
    if (now - t(p) > hours * 3600e3) break; // items are newest first
    if (!isProblem(p)) continue;
    const later = items.filter((i) => i.entry.source === p.entry.source && t(i) > t(p));
    const offline = p.kind === "chg";
    const fixed = later.some((i) => (offline ? i.kind === "chg" : i.kind === "cmd" && !!i.result));
    if (!fixed) return p;
  }
  return undefined;
}

/** "Living Room purifier" → "Living Room" when every merged label ends with the same word. */
export function shortSources(labels: string[]): (l: string) => string {
  const words = labels.map((l) => l.split(" "));
  const last = words[0]?.[words[0].length - 1];
  const common = new Set(labels).size > 1 && !!last && words.every((w) => w.length > 1 && w[w.length - 1] === last);
  return (l) => (common ? l.slice(0, -(last!.length + 1)) : l);
}

/** Plain sentences for the newest item: the button's accessible name (no symbols that read badly). */
export function summary(items: Item[], now: number, short: (l: string) => string = (l) => l): string {
  const i = items[0];
  if (!i) return "No changes recorded yet";
  const r = describe(i);
  const what = r.what.replace(/ → /g, " to ");
  const head = r.tone === "plan" ? `Plan, not sent: ${what}` : r.tone === "alert" ? `${what} not applied` : r.tone === "waiting" ? `${what} requested, waiting` : what;
  return [r.source ? short(r.source) : "", head, r.cause.text, relative(r.time, now)].filter(Boolean).join(". ");
}

export const historyCss = `
  .hb { display: flex; align-items: center; gap: 12px; padding: 12px; min-height: 64px; width: 100%; box-sizing: border-box; border-radius: 12px;
        background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); font: inherit; text-align: left;
        border: 0; cursor: pointer; }
  .hb.ro { cursor: default; }
  .hb:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .hb .ic { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center;
            background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); color: var(--secondary-text-color); --mdc-icon-size: 22px; }
  .hb.on .ic { background: rgba(var(--rgb-primary-color, 3,169,244), .15); color: var(--primary-color); }
  .hb.alert .ic { background: rgba(var(--rgb-error-color, 219,68,55), .15); color: var(--error-color); }
  .hb .tx { display: grid; min-width: 0; flex: 1; }
  .hb .r1 { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .hb .tn { font-size: 14px; line-height: 20px; font-weight: 600; }
  .hb .tm { font-size: 13px; line-height: 20px; color: var(--secondary-text-color); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .hb .chev { color: var(--secondary-text-color); --mdc-icon-size: 20px; flex: none; margin-right: -4px; }
  .hb .one { font-size: 16px; line-height: 22px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hb .sub { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hb .sub2 { display: flex; min-width: 0; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .hb .sub2 .why { flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hb .sub2 .when { flex: none; white-space: nowrap; }
  .hb .sub2.alert .why { color: var(--error-color); font-weight: 600; }
  .what { font-weight: 500; }
  .rm { color: var(--primary-text-color); font-weight: 500; }
  .plan .what { font-weight: 400; color: var(--secondary-text-color); }
  .lbl { display: inline-block; font-size: 12px; line-height: 16px; font-weight: 600; padding: 1px 6px; border-radius: 6px; margin-right: 6px; vertical-align: 1px;
         border: 1px solid var(--divider-color); color: var(--secondary-text-color); white-space: nowrap; }
  .lbl.plan { border-style: dashed; }
  .lbl.alert { border-color: var(--error-color); color: var(--error-color); }
  .hl { background: var(--ha-card-background, var(--card-background-color)); border-radius: 12px; padding: 4px 16px 12px; color: var(--primary-text-color); }
  .hl h3 { font-size: 14px; line-height: 20px; font-weight: 700; margin: 12px 0 4px; color: var(--secondary-text-color); }
  .hl ol { list-style: none; margin: 0; padding: 0; }
  .ev { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .ev:first-child { border-top: 0; }
  .ev .w { font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .ev .w .what { font-weight: 600; }
  .ev.plan .w .what { font-weight: 400; }
  .ev .tm { font-size: 14px; line-height: 22px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ev .c, .ev .b { grid-column: 1 / -1; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .empty { padding: 16px 0 4px; color: var(--secondary-text-color); }
`;

export const flagHtml = (r: Row) => (r.flag ? `<span class="lbl ${r.tone}">${r.tone === "alert" ? "⚠ " : ""}${esc(r.flag)}</span>` : "");

/** The live state of the device a Status button describes (formatted by HA, e.g. "On · Auto · Sleep speed"). */
export interface StatusText {
  text: string;
  on: boolean;
}

/**
 * The activity button: name + time, what changed (flag first), then where · why.
 * With `status` it is the device's Status tile: the current state, then why it is so and since when (plans skipped:
 * a plan can't explain the current state); "name ›" says where a tap goes.
 */
export function renderHistoryButton(items: Item[], now: number, name: string, go: string, status?: StatusText): string {
  const short = shortSources(items.map((i) => i.entry.source ?? "").filter(Boolean));
  if (status) {
    const real = items.filter((i) => i.kind !== "plan");
    const r = real[0] ? describe(real[0]) : undefined;
    const alert = r?.tone === "alert";
    const why = !r ? "" : alert ? `⚠ ${r.what} not applied` : r.tone === "waiting" ? `${r.what} requested, waiting…` : r.cause.text || r.what;
    // the name is spoken ("Opens Activity log"), not shown: the chevron says it opens something; without `go` it is a
    // plain status display (not a button)
    const label = [`Status: ${status.text}`, r ? summary(real, now, short) : "", go ? `Opens ${name}` : ""].filter(Boolean).join(". ");
    const tag = go ? "button" : "div";
    return `<${tag} class="hb${status.on ? " on" : ""}${alert ? " alert" : ""}${go ? "" : " ro"}"${go ? ` data-go="${esc(go)}"` : ' role="group"'} aria-label="${esc(label)}"><span class="ic"><ha-icon icon="${
      alert ? "mdi:alert-outline" : "mdi:air-purifier"
    }"></ha-icon></span><span class="tx"><span class="r1"><span class="tn">Status</span></span><span class="one">${esc(status.text)}</span>${
      r ? `<span class="sub2${alert ? " alert" : ""}"><span class="why">${esc(why)}</span><span class="when">&nbsp;· ${esc(relative(r.time, now))}</span></span>` : ""
    }</span>${go ? '<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon>' : ""}</${tag}>`;
  }
  const r = items[0] ? describe(items[0]) : undefined;
  const label = `${name}. ${summary(items, now, short)}`;
  let body: string;
  if (!r) body = `<span class="r1"><span class="tn">${esc(name)}</span></span><span class="one">No changes recorded yet</span>`;
  else {
    const why = r.tone === "plan" ? [r.cause.text, "not sent"].filter(Boolean).join(" · ") : r.cause.text || r.by;
    const sub = [r.source ? `<span class="rm">${esc(short(r.source))}</span>` : "", why ? esc(why) : ""].filter(Boolean).join(" · ");
    body = `<span class="r1"><span class="tn">${esc(name)}</span><span class="tm">${esc(relative(r.time, now))}</span></span><span class="one">${flagHtml(r)}<span class="what">${esc(
      r.what,
    )}</span></span>${sub ? `<span class="sub">${sub}</span>` : ""}`;
  }
  return `<button class="hb ${r?.tone ?? ""}" data-go="${esc(go)}" aria-label="${esc(label)}"><span class="ic"><ha-icon icon="${
    r?.tone === "alert" ? "mdi:alert-outline" : "mdi:history"
  }"></ha-icon></span><span class="tx">${body}</span></button>`;
}

/** One row of a list: what (flag first) + clock; then where · why; then who asked · result. */
export function renderRow(i: Item, room: string): string {
  const r = describe(i);
  const c = [room ? `<span class="rm">${esc(room)}</span>` : "", r.cause.text ? esc(r.cause.text) : ""].filter(Boolean).join(" · ");
  const b = [r.by, r.note].filter(Boolean).join(" · ");
  return `<li class="ev ${r.tone}"><span class="w">${flagHtml(r)}<span class="what">${esc(r.what)}</span></span><span class="tm">${esc(clock(r.time))}</span>${
    c ? `<span class="c">${c}</span>` : ""
  }${b ? `<span class="b">${esc(b)}</span>` : ""}</li>`;
}

/** Rows grouped by day, newest first. */
export function renderRows(items: Item[], now: number, roomOf: (i: Item) => string, title: string): string {
  let html = "";
  let last = "";
  for (const i of items) {
    const d = day(describe(i).time, now);
    if (d !== last) {
      html += `${last ? "</ol>" : ""}<h3>${esc(d)}</h3><ol>`;
      last = d;
    }
    html += renderRow(i, roomOf(i));
  }
  return `<div class="hl" aria-label="${esc(title)}">${html}</ol></div>`;
}

/** The whole log of one device (or several merged), newest first. */
export function renderHistoryList(items: Item[], now: number, title: string): string {
  if (!items.length) return `<div class="hl"><p class="empty">No changes recorded yet.</p></div>`;
  const short = shortSources(items.map((i) => i.entry.source ?? "").filter(Boolean));
  return renderRows(items, now, (i) => (i.entry.source ? short(i.entry.source) : ""), title);
}
