// Pausing a purifier (#50): "Off, paused" — nothing turns it on until someone chooses Automatic again.
// On the Purifiers tab, `layout: purifier` draws one row under each room's heading: the status line (status first)
// and a two-part switch Automatic | Off (the state is the control). With `all: true` it draws "Back to automatic:
// all N" (two or more paused). Home shows one neutral line while any is paused. Pure functions; no DOM.
//
// Home Assistant's side (the design: home-assistant docs/purifier-maintenance-design.md):
//   paused helper   input_select: no | off | resuming   (resuming: the resume script is waiting for the purifier)
//   resume helper   input_text: the stored mode (active | shadow | fallback | off); a resume restores it, but off,
//                   empty or unknown restore shadow
//   mode helper     input_select: active (Air control) | shadow (Purifier speed, Air control watching) | fallback | off
//   pause script    { rooms: [room], again?: true, undo_cid?, undo_of? }   resume script  { rooms: [...], undo_cid?, undo_of? }
//                   undo_cid: the context id Home Assistant returned for the tap's own script call, which is the `cid`
//                   of that tap's rows; undo_of: the `at` of its mode row (epoch s, exactly as the row has it)
//   the call: script.turn_on {entity_id, variables}: it returns once the script has started (calling the script itself
//   would answer only when it ends, up to 3 min for a resume), with the same context as the run
//   the purifier's log rows {"t":"mode",…} say when it was paused; {"t":"chg",…,"src":"winix_unit"} a unit press
import type { Entry } from "./history";
import { clock, duration, durationSpoken, esc } from "./util";

export interface PurifierItem {
  room: string; // the slug the scripts take ("kitchen"); also the deep link's ?room=
  name: string; // "Kitchen": the row is "Kitchen purifier"
  label?: string; // the purifier's own name when it isn't "<name> purifier"
  fan: string;
  mode: string;
  paused: string;
  resume?: string;
  log?: string;
}
export interface PurifiersConfig {
  items: PurifierItem[];
  all?: boolean; // the "Back to automatic: all N" card
  pause_script?: string;
  resume_script?: string;
  path?: string; // Home's line goes here (the Purifiers tab)
}
export const PAUSE_SCRIPT = "script.purifier_pause";
export const RESUME_SCRIPT = "script.purifier_resume";

type St = { state: string; attributes?: Record<string, unknown>; last_changed?: string } | undefined;

export interface PurState {
  cfg: PurifierItem;
  label: string; // "Kitchen purifier"
  mode: string;
  paused: "no" | "off" | "resuming";
  on: boolean;
  preset: string; // "Auto + PlasmaWave"
  since?: number; // paused since
  onSince?: number; // the unit came on while paused
  stored: string; // the mode a resume restores
  notResumed?: boolean; // the last resume's run died: paused again (the row says so; every client shows it)
}

// the Winix presets as the Activity log says them (tools/log-rows.ts ACTIVITY_MODES)
const PRESET: Record<string, string> = { "Auto (PlasmaWave off)": "Auto", Auto: "Auto + PlasmaWave", "Manual (PlasmaWave off)": "Manual", Manual: "Manual + PlasmaWave", Sleep: "Sleep" };
const lc = (s: St) => (s?.last_changed ? Date.parse(s.last_changed) : undefined);

/**
 * One purifier's state. `rows`: its log's entries, oldest first (optional): a restart resets a helper's
 * last_changed, so the pause's own row says since when, and the unit press its own row; else last_changed.
 */
export function purState(cfg: PurifierItem, states: Record<string, St>, rows: Entry[] = []): PurState {
  const p = states[cfg.paused]?.state;
  const f = states[cfg.fan];
  const paused = p === "off" || p === "resuming" ? p : "no";
  const pm = f?.attributes?.preset_mode;
  let since: number | undefined;
  let onSince: number | undefined;
  let notResumed = false;
  if (paused !== "no") {
    // since the last mode row that paused it (a pause, or an undone resume); a resume that didn't finish doesn't move it
    const modes = rows.filter((e): e is Extract<Entry, { kind: "mode" }> => e.kind === "mode");
    const m = [...modes].reverse().find((e) => e.to === "off" && (e.why === "pause" || e.why === "undo"));
    if (m) since = m.at;
    since ??= lc(states[cfg.paused]);
    notResumed = paused === "off" && modes.at(-1)?.why === "not_resumed";
    // the unit or app press that turned it on (or changed its mode) during this pause
    const c = [...rows].reverse().find((e) => e.kind === "chg" && !!e.whilePaused);
    if (c && (since === undefined || c.time >= since)) onSince = c.time;
  }
  const on = f?.state === "on";
  return {
    cfg,
    label: cfg.label ?? `${cfg.name} purifier`,
    mode: states[cfg.mode]?.state ?? "unknown",
    paused,
    on,
    preset: typeof pm === "string" ? (PRESET[pm] ?? pm) : "",
    since,
    onSince: on ? (onSince ?? lc(f)) : undefined,
    // a stored off (it was off in Settings), empty or unknown: a resume restores shadow
    ...(notResumed ? { notResumed } : {}),
    stored: BACK_TO[(cfg.resume && states[cfg.resume]?.state) || ""] ? states[cfg.resume!]!.state : "shadow",
  };
}

const BACK: Record<string, string> = { active: "Air control", shadow: "Purifier speed, Air control watching", fallback: "Fallback (Winix Auto)" };
const BACK_TO: Record<string, true> = { active: true, shadow: true, fallback: true };

/** The status line, status first; `back`: what Automatic restores, said before the tap when it isn't automatic. */
export function purStatus(s: PurState, now: number): { line: string; back?: string; butOn?: boolean } {
  if (s.paused === "resuming") return { line: "Resuming… Winix can take a few minutes" };
  if (s.paused === "off" && s.on) return { line: `Paused, but on: ${s.preset || "on"}${s.onSince ? ` since ${clock(s.onSince)}` : ""} · Winix app or unit`, butOn: true };
  if (s.paused === "off")
    return { line: `Off, paused${s.since ? ` · ${duration(now - s.since)}` : ""}`, back: s.stored === "fallback" ? `Back to: ${BACK.fallback}` : undefined };
  if (s.mode === "off") return { line: `Automatic control off · set in Settings · unit ${s.on ? `on: ${s.preset || "on"}` : "off"}`, back: `Automatic: ${BACK.shadow} (no earlier setting stored)` };
  if (s.mode === "active") return { line: "Automatic · Air control runs it" };
  if (s.mode === "shadow") return { line: "Automatic · Purifier speed runs it, Air control watching" };
  if (s.mode === "fallback") return { line: "Fallback · Winix Auto, Air control not responding" };
  return { line: "Not known: Home Assistant hasn't said" };
}

// ---- the row's own state: a tap in flight, then what it did, with Undo until the next action or leaving the tab ----
export interface PurUi {
  // `ids`: the rooms an "all" tap resumes; `undo`: this tap is an Undo
  // `cid`: the context id Home Assistant returned for this tap's script call (Undo names the tap by it)
  saving?: { id: string; to: "auto" | "off"; again?: boolean; undo?: boolean; ids?: string[]; since: number; cid?: string };
  status?: { id: string; text: string; undo?: "auto" | "off"; of?: number; since?: number; cid?: string };
  announce?: string;
}
export interface PurCall {
  script: string;
  data: Record<string, unknown>;
}
export const NOT_SAVED = "Not saved: try again";
const isAuto = (s: PurState) => s.paused === "resuming" || (s.paused === "no" && s.mode !== "off" && s.mode !== "unknown");

/**
 * A tap: the new row state and the script to call (none when the tap changes nothing or another is in flight).
 * go: "pur-set:<room>:auto|off" | "pur-undo:<room>" | "pur-again:<room>" | "pur-all:"
 */
export function purTap(ui: PurUi, go: string, states: PurState[], cfg: Pick<PurifiersConfig, "pause_script" | "resume_script">, now: number): { ui: PurUi; call?: PurCall } {
  if (ui.saving) return { ui };
  const [kind, id = "", to] = go.split(":") as [string, string?, string?];
  const pause = cfg.pause_script ?? PAUSE_SCRIPT;
  const resume = cfg.resume_script ?? RESUME_SCRIPT;
  const s = states.find((x) => x.cfg.room === id);
  if (kind === "pur-set" && s) {
    if (to === "off" && s.paused !== "off") return { ui: { saving: { id, to: "off", since: now } }, call: { script: pause, data: { rooms: [id] } } };
    if (to === "auto" && !isAuto(s)) return { ui: { saving: { id, to: "auto", since: now } }, call: { script: resume, data: { rooms: [id] } } };
    return { ui };
  }
  if (kind === "pur-undo" && s && ui.status?.id === id && ui.status.undo) {
    const back = ui.status.undo;
    const st = ui.status;
    const named = { ...(st.cid ? { undo_cid: st.cid } : {}), ...(st.of !== undefined ? { undo_of: st.of } : {}) };
    return { ui: { saving: { id, to: back, undo: true, since: now } }, call: { script: back === "off" ? pause : resume, data: { rooms: [id], ...named } } };
  }
  if (kind === "pur-again" && s && s.paused === "off" && s.on) return { ui: { saving: { id, to: "off", again: true, since: now } }, call: { script: pause, data: { rooms: [id], again: true } } };
  if (kind === "pur-all") {
    const ids = states.filter((x) => x.paused === "off").map((x) => x.cfg.room);
    if (ids.length) return { ui: { saving: { id: "all", to: "auto", ids, since: now } }, call: { script: resume, data: { rooms: ids } } };
  }
  return { ui };
}

/**
 * New states (or log rows): a tap in flight that Home Assistant now confirms. `rowsOf`: a room's log entries, so
 * Undo can name the row it takes back (`of`, the row's own `at` in seconds).
 */
export function purSettle(ui: PurUi, states: PurState[], rowsOf: (room: string) => Entry[] = () => []): PurUi {
  const sv = ui.saving;
  if (!sv) {
    // a row the change wrote has arrived since: Undo names it
    const st = ui.status;
    const s = st && states.find((x) => x.cfg.room === st.id);
    if (st?.undo && s && (st.undo === "off" ? s.paused === "off" : s.paused === "no")) return {};
    if (st?.undo && st.of === undefined) {
      const of = undoOf(rowsOf(st.id), st.undo === "auto" ? "pause" : "resume", st.since);
      if (of !== undefined) return { ...ui, status: { ...st, of } };
    }
    return ui;
  }
  if (sv.id === "all") {
    const ids = sv.ids ?? [];
    if (!states.some((s) => ids.includes(s.cfg.room) && s.paused === "off")) {
      const say = `Back to automatic: ${ids.length === 2 ? "both" : `all ${ids.length}`}.`;
      return { status: { id: "all", text: say.slice(0, -1) }, announce: `${say} Winix can take a few minutes.` };
    }
    return ui;
  }
  const s = states.find((x) => x.cfg.room === sv.id);
  if (!s) return ui;
  if (sv.again) return s.on ? ui : { status: { id: sv.id, text: "Off, paused" }, announce: `Off, paused: ${s.label}.` };
  const done = sv.to === "off" ? s.paused === "off" : s.paused !== "off" && (s.paused === "resuming" || s.mode !== "off");
  if (!done) return ui;
  if (sv.undo) {
    const text = sv.to === "off" ? "Undone: off, paused" : "Undone: back to automatic";
    return { status: { id: sv.id, text }, announce: `${s.label}: ${text.toLowerCase()}.` };
  }
  if (sv.to === "off") {
    const of = undoOf(rowsOf(sv.id), "pause", sv.since);
    return { status: { id: sv.id, text: "Off, paused", undo: "auto", since: sv.since, ...(sv.cid ? { cid: sv.cid } : {}), ...(of !== undefined ? { of } : {}) }, announce: `Off, paused: ${s.label}. Nothing turns it on until you resume.` };
  }
  // a resume writes its mode row once the purifier is on (up to 3 min): Undo names it if it has arrived by then
  const of = undoOf(rowsOf(sv.id), "resume", sv.since);
  return { status: { id: sv.id, text: "Back to automatic", undo: "off", since: sv.since, ...(sv.cid ? { cid: sv.cid } : {}), ...(of !== undefined ? { of } : {}) }, announce: `Back to automatic: ${s.label}.${s.paused === "resuming" ? " Winix can take a few minutes." : ""}` };
}
/** The script call: script.turn_on, so Home Assistant answers once the run has started (its context is the run's). */
export function purServiceCall(call: PurCall): [string, string, Record<string, unknown>] {
  return ["script", "turn_on", { entity_id: call.script, variables: call.data }];
}
/** The context id in Home Assistant's answer to a service call ({context: {id}}), if it has one. */
export function contextId(res: unknown): string | undefined {
  const id = (res as { context?: { id?: unknown } } | null | undefined)?.context?.id;
  return typeof id === "string" && id ? id : undefined;
}
/** The call's answer arrived: its context id goes with the tap it belongs to (`since`), in flight or already settled. */
export function purCalled(ui: PurUi, since: number, cid: string | undefined): PurUi {
  if (!cid) return ui;
  if (ui.saving?.since === since) return { ...ui, saving: { ...ui.saving, cid } };
  if (ui.status && ui.status.since === since && ui.status.undo) return { ...ui, status: { ...ui.status, cid } };
  return ui;
}
/** Nothing from Home Assistant in time (or the call failed): say so; the switch shows the real state again. */
export function purFailed(ui: PurUi): PurUi {
  return ui.saving ? { status: { id: ui.saving.id, text: NOT_SAVED }, announce: NOT_SAVED } : ui;
}
/** The newest mode row a pause or resume wrote (at or after the tap): its own `at`, in seconds, as Undo's `of`. */
export function undoOf(rows: Entry[], why: "pause" | "resume", after = 0): number | undefined {
  const m = [...rows].reverse().find((e) => e.kind === "mode");
  if (m?.kind !== "mode" || m.why !== why || m.at < after - 5_000) return undefined;
  // exactly as the row has it (the script matches it exactly)
  try {
    const at = (JSON.parse(m.raw ?? "") as { at?: unknown }).at;
    return typeof at === "number" ? at : undefined;
  } catch {
    return undefined;
  }
}

// ---- drawing ----
const NB = " ";
// keep "· 35 min", "10:02 AM" together when a line wraps
const dots = (x: string) => esc(x).replace(/ · /g, `${NB}· `).replace(/(\d) (min|h|AM|PM)\b/g, `$1${NB}$2`);

function switchHtml(s: PurState, ui: PurUi): string {
  const auto = isAuto(s);
  const off = s.paused === "off";
  const busy = ui.saving?.id === s.cfg.room && !ui.saving.again ? ui.saving.to : undefined;
  const part = (to: "auto" | "off", word: string, on: boolean) => {
    const resuming = to === "auto" && s.paused === "resuming";
    const label = busy === to ? "Saving…" : resuming ? "Resuming…" : word;
    const dis = busy !== undefined || resuming ? ' aria-disabled="true"' : "";
    return `<button class="sg${on ? " on" : ""}" data-go="pur-set:${esc(s.cfg.room)}:${to}" aria-pressed="${on}"${dis}><span class="ck" aria-hidden="true">${on ? "✓" : ""}</span>${label}</button>`;
  };
  return `<span class="seg2" role="group" aria-label="${esc(s.label)}">${part("auto", "Automatic", auto)}${part("off", "Off", off)}</span>`;
}

/** A `layout: purifier` card's config: one purifier (flat), or `all: true` with `items`. Throws when something is missing. */
export function purifierConfig(c: Record<string, unknown>): PurifiersConfig {
  const item = (x: unknown): PurifierItem => {
    const o = (x ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof o[k] === "string" && o[k] ? (o[k] as string) : undefined);
    const room = s("room"), name = s("name"), fan = s("fan"), mode = s("mode"), paused = s("paused");
    if (!room || !name || !fan || !mode || !paused) throw new Error("home-glass-card: a purifier needs room, name, fan, mode and paused");
    return { room, name, fan, mode, paused, resume: s("resume"), log: s("log"), ...(s("label") ? { label: s("label") } : {}) };
  };
  const scripts = { pause_script: typeof c.pause_script === "string" ? c.pause_script : undefined, resume_script: typeof c.resume_script === "string" ? c.resume_script : undefined };
  if (c.all === true) {
    if (!Array.isArray(c.items) || !c.items.length) throw new Error("home-glass-card: `all: true` needs `items`, one per purifier");
    return { items: c.items.map(item), all: true, ...scripts };
  }
  return { items: [item(c)], ...scripts };
}

/** The `layout: purifier` card: the status line, Turn it off again (paused, but on), the switch, then what a tap did. */
export function renderPurifierRow(s: PurState, ui: PurUi, now: number): string {
  const st = purStatus(s, now);
  const status = ui.status?.id === s.cfg.room ? ui.status : undefined;
  const again = st.butOn
    ? `<button class="wu again" data-go="pur-again:${esc(s.cfg.room)}">${ui.saving?.id === s.cfg.room && ui.saving.again ? "Saving…" : "Turn it off again"}</button>`
    : "";
  // a resume that didn't finish, on every client, until the next tap here
  const done = !status && ui.saving?.id !== s.cfg.room && s.notResumed && !s.on
    ? `<span class="wsl"><span class="wst">Not resumed: try again</span></span>`
    : status
    ? `<span class="wsl"><span class="wst">${dots(status.text)}</span>${status.undo ? `<button class="wu" data-go="pur-undo:${esc(s.cfg.room)}" aria-label="Undo: ${esc(status.text)}, ${esc(s.label)}">Undo</button>` : ""}</span>`
    : "";
  return `<div class="wsh prow" data-row="${esc(s.cfg.room)}"><div class="wr"><span class="wt"><span class="ws">${dots(st.line)}</span>${st.back ? `<span class="wlc">${dots(st.back)}</span>` : ""}</span>${again}${switchHtml(s, ui)}${done}</div></div>`;
}

/** The `all: true` card, only while two or more are paused (Home Assistant hides it too): "Back to automatic: all 3". */
export function renderPurifierAll(states: PurState[], ui: PurUi): string {
  const paused = states.filter((s) => s.paused === "off");
  if (paused.length < 2) return "";
  const fb = paused.filter((s) => s.stored === "fallback");
  const n = paused.length === 2 ? "both" : `all ${paused.length}`;
  const note = fb.length ? `<span class="psub">${fb.map((s) => `${dots(s.label)} goes back to Fallback (Winix Auto)`).join("; ")}</span>` : "";
  const failed = ui.status?.id === "all" && ui.status.text === NOT_SAVED;
  const label = ui.saving?.id === "all" ? "Saving…" : `Back to automatic: ${n}`;
  return `<div class="wsh pall-card"><button class="pall" data-go="pur-all:"${ui.saving?.id === "all" ? ' aria-disabled="true"' : ""}><span class="ptx"><span class="pal">${label}</span>${note}</span><span class="par" aria-hidden="true">›</span></button>${
    failed ? `<span class="wsl"><span class="wst">${NOT_SAVED}</span></span>` : ""
  }</div>`;
}

/** Home's line while any purifier is paused (neutral: an exception, not a fault), or "". */
export function purHomeLine(states: PurState[], path: string | undefined, now: number): string {
  const p = states.filter((s) => s.paused !== "no");
  if (!p.length) return "";
  const one = p.length === 1 ? p[0]! : undefined;
  const first = Math.min(...p.map((s) => s.since ?? now));
  let text: string;
  let spoken: string;
  if (one) {
    const lead = one.paused === "resuming" ? "Resuming" : one.on ? "Paused, but on" : "Off, paused";
    text = one.paused === "resuming" ? `${one.label} resuming…` : one.on ? `${one.label} paused, but on` : `${one.label} off, paused${one.since ? ` · ${duration(now - one.since)}` : ""}`;
    spoken = `${lead}: ${one.label}${one.paused === "off" && !one.on && one.since ? `, ${durationSpoken(now - one.since)}` : ""}`;
  } else {
    const on = p.filter((s) => s.paused === "off" && s.on).length;
    text = `${p.length} purifiers off, paused since ${clock(first)}${on ? ` · ${on} on` : ""}`;
    spoken = `Off, paused: ${p.length} purifiers, since ${clock(first)}${on ? `, ${on} on` : ""}`;
  }
  // one paused: straight to its row (?room=, focus on its switch); several: the top of the tab, where "all N" is
  const go = path ? `path:${path}${one ? `?room=${encodeURIComponent(one.cfg.room)}` : ""}` : "";
  const body = `<span class="ic"><ha-icon icon="mdi:fan-off"></ha-icon></span><span class="tx"><span class="tn">Purifiers</span><span class="ts">${dots(text)}</span></span>`;
  return go
    ? `<button class="tile full pline" data-go="${esc(go)}" data-key="purifiers" aria-label="${esc(`${spoken}. Opens ${one ? "its row on " : ""}the Purifiers tab`)}">${body}</button>`
    : `<div class="tile full pline" data-key="purifiers" role="group" aria-label="${esc(spoken)}">${body}</div>`;
}

/** Arriving at the tab by a deep link (`?room=<room>`): is it this row, not yet acted on for this address? */
export function purArriving(search: string, href: string, arrived: string, cfg: PurifiersConfig | undefined): boolean {
  const room = cfg && !cfg.all ? cfg.items[0]?.room : undefined;
  return !!room && new URLSearchParams(search).get("room") === room && arrived !== href;
}
/** Where focus goes on arrival: the switch's current part (none selected: its first part). */
export const PUR_FOCUS = [".sg.on", ".sg"];

export const PUR_LIVE = '<p class="vh plive" aria-live="polite"></p>';
export const purifierCss = `
  .pr { display: block; }
  .prow, .pall-card { background: var(--ha-card-background, var(--card-background-color)); border-radius: 12px; color: var(--primary-text-color); }
  /* the row is its own container: the switch stacks only when the row is narrow for its text (200 % text) */
  .prow { container: prow / inline-size; padding: 0 12px 4px; }
  @container prow (max-width: 230px) { .prow .seg2 { width: 100%; grid-template-columns: 1fr; } }
  .prow .wr { border-top: 0; }
  .prow .again { justify-self: start; }
  .pall-card { padding: 4px 12px; }
  .pall { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 56px; padding: 6px 0; border: 0; background: none;
          font: inherit; color: inherit; text-align: left; cursor: pointer; }
  .pall .ptx { display: grid; }
  .pall .pal { font-size: 16px; line-height: 22px; font-weight: 600; }
  .pall .psub { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .pall .par { color: var(--secondary-text-color); font-size: 20px; }
  .pall:focus-visible, .prow .wu:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: 8px; }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;
/** Home's line wraps rather than cut a word (a status line; large text). */
export const purHomeCss = `
  .pline .ts { white-space: normal; overflow-wrap: break-word; }
`;
