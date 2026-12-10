import { chem, clock, clockRange, duration, durationSpoken, esc } from "./util";
import { OUT_WORDS, sayOut } from "./outdoor";
import { backDown, downLine, lasted, obsLine, readingLabel, readingUnit, rose } from "./air-change";
import { readingLevel } from "./model";
export { clock };
// layout: history — an append-only event log kept in a text helper (each value = one JSON entry; the helper's
// recorded history is the log). Data and presentation are separate: entries hold facts only (what was asked,
// what was observed, why); everything shown — "→", "waiting…", "not applied", times — is derived here.
//
// Entry kinds (keys kept short to fit a 255-char input_text):
//   command: {"t":"cmd","req":"turbo","pm":32,"op":"ge","lim":25,"ref":"EU","by":"pm25_auto","at":…}
//            req: auto | medium | high | turbo | plasmawave_off | notify (+ tier, lvl, all) | clear; "on":1 = turn on too
//            the reason as data: a reading (pm, op ge|lt, lim, ref: EU | WHO | WHO-IT3 | AQHI+, avg: 1h) or a code
//            (why: fan_off | plasmawave | night_cap | sensor_offline | alert | normal | voc_burst (+ voc, base) |
//            voc_clear | voc_vent (+ voc) | odor (+ odor) | odor_clear | odor_cap); by: pm25_auto | air_control
//            (+ mode: shadow). The card words all of it. Older entries carry text (req "Turbo", why "PM2.5 …"): read as is.
//   change:  {"t":"chg","from":"Auto · Low speed","to":"Manual · Turbo","src":"winix_auto","at":…}
//            {"t":"chg","from":"off","to":100,"src":"outside","scene":"Concentrate","at":…}   (a light: level 0–100 %)
//            src (the cause, a code; the card words it): user (+who), automation / script (+name), ha, outside,
//            winix_auto, winix_unit, offline, online, "" (the result of a command just before). Older entries carry
//            the cause as text in "why" instead; both are read.
//   plan:    {"t":"plan","req":"turbo","pm":105,"op":"ge","lim":37.5,"ref":"WHO-IT3","by":"air_control","mode":"shadow","at":…}
//            (what a controller WOULD do; nothing was sent, so it is never paired with a change)
//   obs:     {"t":"obs","what":"voc","dir":"up","from":130,"to":485,"since":<epoch s>,"also":["Living Room"],"at":…}
//            (Air control saw a reading rise sharply: from → to since <since>; the same reading rose in `also` too.
//            An observation of the air, not of a device: it stands alone, never pairs with a command)
//            {"t":"obs","what":"voc","dir":"down","from":<peak>,"to":<at end>,"since":<rise start>,"at":<end>}
//            (the same rise back to normal, by decay: "VOC back down · 485 → 160 · lasted 52 min")
//   trc:     {"t":"trc","cid":"…","req":3,"ok":3,"ms":1210,"rep_ms":5500,"got":"manual/low","v":"…","at":…} (+ err, or
//            "req":0,"none":1): Winix's servers for one command (Air control, later beta); joined to its command by cid
//   start:   {"t":"start","by":"air_control","v":{"ha":"…","air_control":"…","winix":"…","card":"…"},"at":…}: the versions
//            that ran from then on. Neither is a row of the list; the story sheet uses them.
// Optional ids (Air control 0.10.0-beta.4 on): cid (the call's context), st (the story's first row), n (attempt), and
// on a change opt:1 / state_source ("optimistic" | "poll"): used when present, never required.
// "at" (epoch seconds) only makes consecutive identical entries distinct; the event time is the recorded time.

export interface RawState {
  s: string; // state
  lu?: number; // last updated (epoch seconds) — HA's compressed history format
  lc?: number; // last changed
}

// `source` (e.g. "Living Room purifier") is presentation context added when several logs are merged; not stored.
// `raw`: the row as recorded (the story sheet's Details); `ss`: a change's state source when the row says it
// ("optimistic": Home Assistant's own display right after a command; "poll": the purifier's report)
export type Entry =
  | { kind: "cmd"; time: number; req: string; why: string; by: string; d?: Record<string, unknown>; source?: string; raw?: string }
  | { kind: "chg"; time: number; from: string; to: string; why: string; src?: string; who?: string; name?: string; scene?: string; source?: string; stretch?: Stretch; blip?: "out" | "back"; ss?: "optimistic" | "poll"; d?: Record<string, unknown>; raw?: string; whilePaused?: boolean }
  | { kind: "plan"; time: number; req: string; why: string; by: string; d?: Record<string, unknown>; source?: string; raw?: string }
  | { kind: "obs"; time: number; what: string; dir: string; from: number; to: number; since?: number; end?: number; also: string[]; source?: string; raw?: string }
  | { kind: "trc"; time: number; cid: string; d: Record<string, unknown>; source?: string; raw?: string }
  | { kind: "start"; time: number; by: string; v: Record<string, string>; source?: string; raw?: string }
  | { kind: "conf"; time: number; to: string; d: Record<string, unknown>; source?: string; raw?: string }
  // a window's recorded change (window buttons, #43): event (how now), correction (found; with `of`, re-timed), undo
  | { kind: "win"; time: number; to: "open" | "closed"; how: string; by: string; who: string; name: string; nb?: number; of?: number; at: number; source?: string; raw?: string }
  // the left-open push was sent (once per opening): `why` smoky | cold | cool | dry, `min` the minutes it had been open
  | { kind: "nudge"; time: number; why: string; min?: number; since?: number; avg?: number; source?: string; raw?: string }
  // a purifier's control mode changed (#50, the purifier's own log): from, to (active | shadow | fallback | off); why
  // pause | resume | undo (+ `of_cid` / `of`, the tap it takes back) | not_resumed (a resume whose run died: paused
  // again) | elsewhere (a change outside the scripts ended a pause) | "" (Settings, the watchdog)
  // `cid`: shared with its tap's cmd row; `ok`: a resume's row says whether the purifier reported on (1) or 3 min ran out (0)
  | { kind: "mode"; time: number; from: string; to: string; why: string; by: string; who: string; name: string; of?: number; ofCid?: string; at: number; cid?: string; ok?: number; source?: string; raw?: string }
  // the outdoor level changed (#51, the outdoor level log): from, to (ok | caution | warning | missing), the 30-min
  // average then; missing adds `last` (the newest sample)
  | { kind: "lvl"; time: number; from: string; to: string; avg?: number; last?: number; source?: string; raw?: string };

// not-confirmed: no report from the purifier within 6 min, from records that can't tell an echo from a report
export type Status = "applied" | "waiting" | "not-applied" | "not-confirmed";

type Cmd = Extract<Entry, { kind: "cmd" }>;
type Chg = Extract<Entry, { kind: "chg" }>;
type Plan = Extract<Entry, { kind: "plan" }>;
type Conf = Extract<Entry, { kind: "conf" }>;
type Win = Extract<Entry, { kind: "win" }>;

/**
 * One event: a command with everything that belongs to it (the decision behind it, repeats sent while it settled,
 * the states observed on the way, and the observed state that confirms it), or a change / plan nothing explains.
 */
export type Item =
  | { kind: "cmd"; entry: Cmd; status: Status; result?: Chg; conf?: Conf; plans: Plan[]; between: Chg[]; repeats: Cmd[] }
  | { kind: "chg"; entry: Extract<Entry, { kind: "chg" }> }
  | { kind: "plan"; entry: Extract<Entry, { kind: "plan" }> }
  | { kind: "obs"; entry: Extract<Entry, { kind: "obs" }> }
  // presentation only: a run of Winix Auto changes on one purifier shown as one row (entry: its newest change)
  | { kind: "run"; entry: Chg; members: Chg[] }
  // a window's change; `undone`: the row an undo took back (one "Recorded by mistake" row); `opened`: the open row a
  // close ends (for "open 17 min")
  | { kind: "win"; entry: Win; undone?: Win; opened?: Win }
  | { kind: "nudge"; entry: Extract<Entry, { kind: "nudge" }>; found?: boolean }
  // #50: a control mode change; `undone`: the Undo that took it back (one row); `applied`: its command's outcome
  | { kind: "mode"; entry: Extract<Entry, { kind: "mode" }>; undone?: Extract<Entry, { kind: "mode" }>; applied?: string }
  | { kind: "lvl"; entry: Extract<Entry, { kind: "lvl" }> };

/**
 * How long the state a change left had lasted (presentation, derived from the log's own times; nothing is stored).
 * `start`: when that state began; `breaks`: brief interruptions merged into it (a flip back within 60 s, or a restore
 * to the same state after a short time offline, e.g. a Home Assistant restart).
 */
export interface Stretch {
  start: number;
  breaks: { state: string; at: number; until: number }[];
}
export interface ParseOptions {
  /** Work out how long each state lasted (purifier logs; lights' level changes are noise). */
  durations?: boolean;
  /** ms: the loaded window's start. HA dates the state it had then to the window's start, not when it began. */
  windowStart?: number;
}
const BLIP_MS = 60_000; // a flip back to the same state within a minute is one stretch (Winix's cloud catching up)
const RESTORE_MS = 15 * 60_000; // back to the same state after this long offline at most: one stretch (a restart)

/**
 * Each change's `stretch`: the state it left, from that state's start (the same log's previous change that ended in
 * it), never guessed: no such change, a gap (the previous change ended in another state), or a start at the window's
 * start, and there is none. Interruptions that return to the same state (a flip back within 60 s; a restore after
 * a short time offline) don't start a new stretch: the change that left is marked `blip: "out"` (its row shows no
 * duration), the one that came back `blip: "back"`.
 */
function stretches(out: Entry[], windowStart?: number) {
  type Cur = { state: string; start?: number; breaks: Stretch["breaks"] };
  let cur: Cur | undefined;
  let before: (Cur & { leftAt: number; left: Chg }) | undefined; // the stretch the last change left
  for (const e of out) {
    if (e.kind !== "chg") continue;
    if (cur && cur.state === e.from && cur.start !== undefined) e.stretch = { start: cur.start, breaks: cur.breaks };
    const gap = before ? e.time - before.leftAt : Infinity;
    const resumes = !!before && before.left.to === e.from && e.to === before.state && (gap <= BLIP_MS || (e.from === "Offline" && gap <= RESTORE_MS));
    const left = cur;
    if (resumes) {
      before!.left.blip = "out";
      e.blip = "back";
      cur = { state: e.to, start: before!.start, breaks: [...before!.breaks, { state: e.from, at: before!.leftAt, until: e.time }] };
    } else {
      const dated = windowStart === undefined || e.time > windowStart + 1000;
      cur = { state: e.to, start: dated ? e.time : undefined, breaks: [] };
    }
    before = left ? { ...left, leftAt: e.time, left: e } : undefined;
  }
}

/** Parse recorded helper values (one log) into entries (oldest first); anything that isn't one of ours is skipped. */
export function parseEntries(rows: RawState[], source?: string, opts: ParseOptions = {}): Entry[] {
  const out: Entry[] = [];
  let before: string | undefined;
  for (const r of rows) {
    // Home Assistant re-writes a helper's last value when it restarts: the same text again is that copy, not a new row
    // (every writer puts "at" in the row, so two real rows never read the same)
    if (r.s === before) continue;
    before = r.s;
    const time = (r.lc ?? r.lu ?? 0) * 1000;
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(r.s);
    } catch {
      continue;
    }
    const str = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
    // a device state: text as written, a number is a light level (%), "off" / "offline" are words to capitalise
    const level = (k: string) => {
      const x = v[k];
      if (typeof x === "number") return `${Math.round(x)}%`;
      if (x === "off" || x === "offline" || x === "on") return x[0]!.toUpperCase() + x.slice(1);
      return typeof x === "string" ? x : "";
    };
    const raw = r.s;
    if (v.t === "cmd" && str("req")) out.push({ kind: "cmd", time, req: str("req"), why: str("why"), by: str("by"), d: v, source, raw });
    else if (v.t === "chg" && level("to")) {
      const c: Extract<Entry, { kind: "chg" }> = { kind: "chg", time, from: level("from"), to: level("to"), why: str("why"), source, d: v, raw };
      if (typeof v.src === "string") Object.assign(c, { src: v.src, who: str("who"), name: str("name"), scene: str("scene") });
      const ss = v.opt === 1 || v.state_source === "optimistic" ? "optimistic" : v.state_source === "poll" ? "poll" : undefined;
      if (ss) c.ss = ss;
      // #50: a unit or app press while paused (the row says so: a turn-on or a mode change, never Winix Auto's speed
      // moves, a change to Off or offline): "On while paused"
      if (v.paused === 1 && c.to !== "Off" && c.to !== "Offline") c.whilePaused = true;
      out.push(c);
    }
    else if (v.t === "plan" && str("req")) out.push({ kind: "plan", time, req: str("req"), why: str("why"), by: str("by"), d: v, source, raw });
    else if (v.t === "obs" && str("what") && typeof v.from === "number" && typeof v.to === "number") {
      const since = typeof v.since === "number" ? v.since * 1000 : undefined;
      const also = Array.isArray(v.also) ? v.also.filter((x): x is string => typeof x === "string") : [];
      const end = typeof v.at === "number" ? v.at * 1000 : undefined; // a return to normal: when it ended
      out.push({ kind: "obs", time, what: str("what"), dir: str("dir") === "down" ? "down" : "up", from: v.from, to: v.to, since, end, also, source, raw });
    }
    else if (v.t === "trc" && str("cid")) out.push({ kind: "trc", time, cid: str("cid"), d: v, source, raw });
    else if (v.t === "conf" && level("to")) out.push({ kind: "conf", time, to: level("to"), d: v, source, raw });
    else if (v.t === "nudge") out.push({ kind: "nudge", time, why: str("why"), min: typeof v.min === "number" ? v.min : undefined, since: typeof v.since === "number" ? v.since * 1000 : undefined, avg: typeof v.avg === "number" ? v.avg : undefined, source, raw });
    else if (v.t === "lvl" && str("to")) out.push({ kind: "lvl", time, from: str("from"), to: str("to"), avg: typeof v.avg === "number" ? v.avg : undefined, last: typeof v.last === "number" ? v.last * 1000 : undefined, source, raw });
    else if (v.t === "win" && (v.to === "open" || v.to === "closed")) {
      const ms = (k: string) => (typeof v[k] === "number" ? (v[k] as number) * 1000 : undefined);
      out.push({ kind: "win", time, to: v.to, how: str("how") || "now", by: str("by"), who: str("who"), name: str("name"), nb: ms("nb"), of: ms("of"), at: ms("at") ?? time, source, raw });
    }
    else if (v.t === "mode" && str("to"))
      out.push({
        kind: "mode", time, from: str("from"), to: str("to"), why: str("why"), by: str("by"), who: str("who"), name: str("name"), of: typeof v.of === "number" ? v.of * 1000 : undefined,
        ofCid: str("of_cid") || undefined, at: typeof v.at === "number" ? v.at * 1000 : time, cid: str("cid") || undefined, ok: typeof v.ok === "number" ? v.ok : undefined, source, raw,
      });
    else if (v.t === "start" && v.v && typeof v.v === "object") {
      const ver = Object.fromEntries(Object.entries(v.v as Record<string, unknown>).filter((x): x is [string, string] => typeof x[1] === "string"));
      out.push({ kind: "start", time, by: str("by"), v: ver, source, raw });
    }
  }
  out.sort((a, b) => a.time - b.time);
  if (opts.durations) stretches(out, opts.windowStart);
  return out;
}

/** Does an observed state carry out a request? ("Medium" ← "Manual · Medium speed"; "Auto" ← "Auto · Sleep speed") */
export function fulfils(e: Cmd, to: string): boolean {
  const w = askText(e).toLowerCase();
  if (e.req === "off") return to === "Off"; // a pause's turn-off (#50)
  if (w.includes("plasmawave off")) return !to.includes("PlasmaWave") && to !== "Off" && to !== "Offline";
  if (w.endsWith("auto") || w.includes("(auto)")) return to.startsWith("Auto");
  const speed = ["sleep", "low", "medium", "high", "turbo"].find((x) => w.split(/[^a-z]+/).includes(x));
  return !!speed && new RegExp(`\\b${speed}\\b`, "i").test(to);
}

/**
 * Home Assistant's optimistic echo of a command: the state it shows at once, before the purifier has said anything.
 * It never confirms a command (#32). Known when the row says so (opt / state_source); otherwise a change with an
 * empty cause ("the result of a command just before") within 2 s of a fan action (the legacy automation, the
 * dashboard, Apple Home) from the same log. Air control's own sends assume nothing, so they have no echo.
 */
export const ECHO_MS = 2000;
// Air control sends through winix.set_state, which assumes no state: the first change after its command is a report
const NO_ECHO = new Set(["air_control"]);
export function isEcho(c: Chg, cmd?: { time: number; by?: string }): boolean {
  if (c.ss) return c.ss === "optimistic";
  if (cmd?.by && NO_ECHO.has(cmd.by)) return false;
  return c.src === "" && !!cmd && c.time >= cmd.time && c.time - cmd.time <= ECHO_MS;
}

/**
 * Group the log into events. A command owns: the decision behind it (a plan with the same request from the same
 * log within 2 min), repeats sent while it settled, every state observed after it up to the first one that carries
 * it out (its result; "applied"), all within `windowMs`. An echo never carries it out. Without a result it is
 * "waiting", then "not-applied" when the purifier reported something else (or the rows can tell an echo from a report),
 * else "not-confirmed" (nothing from the purifier, only the echo or nothing). Everything else stands alone. Newest first. Nothing is dropped: grouping is presentation.
 */
// 6 min: Home Assistant polls Winix's cloud about every 5 min, so an applied command can take that long to show
export function pairEntries(entries: Entry[], now: number, windowMs = 360_000): Item[] {
  const used = new Set<Entry>();
  const items: Item[] = [];
  let prev: Extract<Item, { kind: "cmd" }> | undefined;
  // every command of each log, oldest first: a command's window ends at the next one, and a change that echoes any of
  // them is an echo (review M1: the next command's echo must never answer an earlier one)
  const cmdsOf = new Map<string, Cmd[]>();
  for (const e of entries) if (e.kind === "cmd") cmdsOf.set(e.source ?? "", [...(cmdsOf.get(e.source ?? "") ?? []), e]);
  for (const list of cmdsOf.values()) list.sort((a, b) => a.time - b.time);
  // what a command (and any resend of it) saw: its log's changes from the first send until 6 min after the last one or
  // the log's next command, whichever comes first. Its result is the first that carries it out and isn't an echo; a
  // `conf` row (the purifier confirming the state Home Assistant assumed) carrying it out also applies it.
  const verdict = (item: Extract<Item, { kind: "cmd" }>) => {
    const e = item.entry;
    const sends = [e, ...item.repeats];
    const last = sends[sends.length - 1]!;
    const cmds = cmdsOf.get(e.source ?? "") ?? [];
    const next = cmds.find((x) => x.time > last.time && !sends.includes(x));
    const end = Math.min(last.time + windowMs, next ? next.time : Infinity);
    for (const c of [...item.between, ...(item.result ? [item.result] : []), ...(item.conf ? [item.conf] : [])]) used.delete(c);
    const echo = (c: Chg) => cmds.some((x) => isEcho(c, x));
    const inWindow = (c: Entry) => c.source === e.source && !used.has(c) && c.time >= e.time && (c.time < end || (!next && c.time <= end));
    const seen = entries.filter((c): c is Chg => c.kind === "chg" && inWindow(c));
    const conf = entries.find((c): c is Conf => c.kind === "conf" && inWindow(c) && fulfils(e, c.to));
    const report = seen.find((c) => fulfils(e, c.to) && !echo(c));
    // confirmed first: the result is the state it confirms (Home Assistant's echo of it, when there is one)
    const byConf = !!conf && (!report || conf.time < report.time);
    const result = byConf ? [...seen].reverse().find((c) => c.time <= conf!.time && fulfils(e, c.to)) : report;
    const confirmed = byConf ? conf : undefined;
    const doneAt = confirmed ? confirmed.time : result?.time;
    const between = doneAt !== undefined ? seen.filter((c) => c.time <= doneAt && c !== result) : seen;
    for (const c of [...between, ...(result ? [result] : []), ...(confirmed ? [confirmed] : [])]) used.add(c);
    Object.assign(item, {
      result, between, conf: confirmed,
      // without a report: still waiting while the window is open; then "not applied" only when the purifier reported
      // another state, else "not confirmed" (an echo alone, opt or not, says nothing about the purifier)
      status: report || confirmed ? "applied" : now < end ? "waiting" : seen.some((c) => !echo(c)) ? "not-applied" : "not-confirmed",
    });
  };
  for (const e of entries) {
    if (e.kind !== "cmd") continue;
    // the same request again from the same writer and log while the first settled (or Air control's resend after "not
    // applied"): part of the first event, whose verdict then waits for the last send. Another writer's is its own.
    const lastSend = prev ? (prev.repeats[prev.repeats.length - 1] ?? prev.entry) : undefined;
    if (prev && lastSend && prev.entry.source === e.source && prev.entry.by === e.by && askText(prev.entry) === askText(e) && e.time - lastSend.time <= windowMs) {
      prev.repeats.push(e);
      used.add(e);
      verdict(prev);
      continue;
    }
    const mine = (c: Entry) => c.source === e.source && !used.has(c);
    // the decision behind it: a plan with the same request, sent (a plan that says why it wasn't sent stays its own row)
    const plans = entries.filter((p): p is Plan => p.kind === "plan" && mine(p) && !p.d?.held && askText(p) === askText(e) && Math.abs(p.time - e.time) <= 120_000);
    for (const p of plans) used.add(p);
    const item: Extract<Item, { kind: "cmd" }> = { kind: "cmd", entry: e, result: undefined, plans, between: [], repeats: [], status: "waiting" };
    verdict(item);
    items.push(item);
    prev = item;
  }
  for (const e of entries) if (e.kind === "chg" && !used.has(e)) items.push({ kind: "chg", entry: e });
  for (const e of entries) if (e.kind === "plan" && !used.has(e)) items.push({ kind: "plan", entry: e });
  for (const e of entries) if (e.kind === "obs") items.push({ kind: "obs", entry: e });
  items.push(...winItems(entries));
  for (const e of entries) if (e.kind === "lvl") items.push({ kind: "lvl", entry: e });
  // #50: a pause or resume taken back by Undo is one row with its undo (the undo row names it by `of_cid`, the tap's
  // cid, and/or `of`, its mode row's at in seconds)
  const undos = entries.filter((e): e is Extract<Entry, { kind: "mode" }> => e.kind === "mode" && e.why === "undo");
  for (const e of entries)
    if (e.kind === "mode" && e.why !== "undo") items.push({ kind: "mode", entry: e, undone: undos.find((u) => u.source === e.source && ((!!u.ofCid && u.ofCid === e.cid) || (u.of !== undefined && Math.abs(u.of - e.at) < 1))) });
  // a reminder: was the opening it counts from found (then "at least")? the win row at its `since`
  for (const e of entries)
    if (e.kind === "nudge") {
      const o = e.since === undefined ? undefined : entries.find((w) => w.kind === "win" && w.source === e.source && w.to === "open" && (Math.abs(w.at - e.since!) < 1 || (w.of !== undefined && Math.abs(w.of - e.since!) < 1)));
      items.push({ kind: "nudge", entry: e, found: o?.kind === "win" && o.how === "found" });
    }
  // #50: one row per tap. A pause's turn-off and a resume's turn-on (and their reports) are said on the mode row; an
  // undo's command goes with the row it took back. A pause writes its mode row first; a resume writes it after the
  // wait for the purifier (up to 3 min), so its command comes first.
  const folded = new Set<Item>();
  // the tap's cmd row: the one sharing its `cid`; for rows without one, the nearest by that script in time
  const near = (m: Extract<Entry, { kind: "mode" }>, by: string, before: number, after: number) =>
    items.find((c): c is Extract<Item, { kind: "cmd" }> => c.kind === "cmd" && !folded.has(c) && c.entry.by === by && c.entry.source === m.source && !!m.cid && c.entry.d?.cid === m.cid) ??
    items.find((c): c is Extract<Item, { kind: "cmd" }> => c.kind === "cmd" && !folded.has(c) && c.entry.by === by && c.entry.why !== "again" && c.entry.source === m.source && (!m.cid || !c.entry.d?.cid) && c.entry.time >= m.time - before && c.entry.time <= m.time + after);
  for (const m of items) {
    if (m.kind !== "mode") continue;
    const e = m.entry;
    if (e.why === "pause" || e.why === "resume" || e.why === "not_resumed") {
      // not_resumed: the resume's run died (4 min in resuming); its command goes with this row
      const c = e.why === "pause" ? near(e, "purifier_pause", 5_000, 120_000) : near(e, "purifier_resume", e.why === "resume" ? 240_000 : 600_000, 5_000);
      if (c) {
        const note = describe(c).note;
        m.applied = e.why === "not_resumed" ? "" : e.why === "resume" ? (e.ok === 0 ? "no report from the purifier in 3 min; restored anyway" : note ? `on in Auto, ${note}` : "turning on") : note;
        folded.add(c);
      }
    }
    const u = m.undone;
    if (u) {
      // the undo is the opposite script: a pause's undo resumes (its command comes before its row), a resume's pauses
      const c = e.why === "pause" ? near(u, "purifier_resume", 240_000, 5_000) : near(u, "purifier_pause", 5_000, 120_000);
      if (c) folded.add(c);
    }
  }
  return items.filter((i) => !folded.has(i)).sort((a, b) => itemTime(b) - itemTime(a));
}
/**
 * A window log's rows as list items: an undo and the row it took back are one "Recorded by mistake" item; a close
 * carries the open it ends (the rows that stand, per log, oldest first).
 */
function winItems(entries: Entry[]): Item[] {
  const out: Item[] = [];
  const bySource = new Map<string, Win[]>();
  for (const e of entries) if (e.kind === "win") bySource.set(e.source ?? "", [...(bySource.get(e.source ?? "") ?? []), e]);
  for (const rows of bySource.values()) {
    rows.sort((a, b) => a.at - b.at);
    const undone = new Map<Win, Win>(); // row → its undo
    for (const u of rows) {
      if (u.how !== "undo" || u.of === undefined) continue;
      const r = rows.find((x) => x !== u && x.how !== "undo" && Math.abs(x.at - u.of!) < 1);
      if (r) undone.set(r, u);
    }
    let open: Win | undefined;
    for (const r of rows) {
      if (r.how === "undo") {
        const r0 = [...undone].find(([, u]) => u === r)?.[0];
        out.push({ kind: "win", entry: r, ...(r0 ? { undone: r0 } : {}) });
        continue;
      }
      if (undone.has(r)) continue;
      out.push({ kind: "win", entry: r, ...(r.to === "closed" && open ? { opened: open } : {}) });
      open = r.to === "open" ? r : undefined;
    }
  }
  return out;
}

/** Where an item sits in the list: a command at its result (or its confirmation), everything else at its own time. */
export const itemTime = (i: Item) => (i.kind === "cmd" ? (i.conf?.time ?? i.result?.time ?? i.entry.time) : i.entry.time);

// ---------- presentation ----------
// Everything below derives text from entries; nothing here is stored.

/** The signed-in person's name (hass.user.name), so "<name> in Home Assistant" can read "You". */
let ME = "";
export function setMe(name: string) {
  ME = name;
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
/** "2nd", "3rd", "11th" */
export const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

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

export type CauseKind = "auto" | "unit" | "person" | "automation" | "outside" | "plan" | "connection" | "reading" | "other" | "none";
export interface Cause {
  kind: CauseKind;
  label: string; // who/what acted, short
  text: string; // the visible cause line
}

/** The cause of an observed change: from its code (src) when it has one, else from older entries' text (why). */
export function causeOf(c: Extract<Entry, { kind: "chg" }>): Cause {
  if (c.src === undefined) return classifyCause(c.why);
  const scene = c.scene && !["Off", "Offline"].includes(c.to) ? `Scene ${c.scene} · ` : "";
  const who = c.who && ME && c.who === ME ? "You" : c.who || "Someone";
  const base: Record<string, Cause> = {
    user: { kind: "person", label: who, text: `${who} in Home Assistant` },
    automation: { kind: "automation", label: "Automation", text: `Automation: ${c.name}` },
    script: { kind: "automation", label: "Script", text: `Script: ${c.name}` },
    ha: { kind: "automation", label: "Home Assistant", text: "Home Assistant" },
    outside: { kind: "outside", label: "Outside Home Assistant", text: "Hue app, Apple Home or Siri" },
    winix_auto: { kind: "auto", label: "Winix Auto", text: "Winix Auto (odor)" },
    winix_unit: { kind: "unit", label: "Winix app or unit", text: "Winix app or unit" },
    offline: { kind: "connection", label: "Connection", text: "Power or connection lost" },
    online: { kind: "connection", label: "Connection", text: c.to === "100%" ? "Power restored (bulbs come back at full brightness)" : "" },
    "": { kind: "none", label: "", text: "" },
  };
  const k = base[c.src] ?? { kind: "other", label: "", text: cap(c.src) };
  return scene ? { ...k, text: scene + k.text } : k;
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

// ---- commands and plans: codes → words ----

type Ask = Extract<Entry, { kind: "cmd" | "plan" }>;
const REQ: Record<string, string> = { off: "Turn off", auto: "Auto", medium: "Medium", high: "High", turbo: "Turbo", plasmawave_off: "PlasmaWave off", clear: "Clear alert" };
const REF: Record<string, string> = { EU: "EU limit", WHO: "WHO", "WHO-IT3": "WHO interim target", "AQHI+": "Canada AQHI+" };
const WHY: Record<string, string> = {
  pause: "Off, paused", again: "Turn it off again (paused)", resume: "Back to automatic", // #50
  fan_off: "Was switched off; purifiers are kept on",
  plasmawave: "PlasmaWave is always kept off",
  night_cap: "Night: bedrooms stay quiet",
  sensor_offline: "Room sensor offline",
  alert: "PM2.5 alert active (1-hour mean)",
  normal: "Back to normal",
  odor: "Smell in a dark room",
  odor_clear: "Smell cleared",
  odor_cap: "Smell in a dark room: 45 min limit",
  watchdog: "Air control stopped responding",
};
/** The status word of an applied watchdog take-over (owner, 2026-12-05): it matches the room's `fallback` mode. */
export const TAKEOVER = "Fallback";
/**
 * Why an active plan wasn't sent (Air control 0.10.0-beta.3: `held`, with `until` for a person's hold and the hourly
 * limit). `satisfied` (the purifier already does it) isn't shown at all: see isShown.
 */
export function heldText(d: Record<string, unknown>): string {
  const until = typeof d.until === "number" ? clock(d.until * 1000) : "";
  if (d.held === "person") return until ? `a person's change, held until ${until}` : "a person's change";
  if (d.held === "budget") return until ? `hourly limit, until ${until}` : "hourly limit";
  if (d.held === "spacing") return "too soon after the last change";
  if (d.held === "unavailable") return "purifier offline";
  if (d.held === "waiting") return "waiting for the purifier's report";
  return "";
}
const BY: Record<string, string> = { pm25_auto: "Purifier speed", air_control: "Air control", watchdog: "Air control watchdog", purifier_pause: "Purifiers tab", purifier_resume: "Purifiers tab" }; // pm25_auto: the automation "Purifier speed" (named "Purifiers follow PM2.5" until 2026-12-02)
const num = (x: unknown) => (typeof x === "number" ? (Math.abs(x) >= 10 ? String(Math.round(x)) : String(Math.round(x * 10) / 10)) : "");

/** What was asked: "Turbo", "Turn on · Auto", "Notify: Very high (critical, everyone)"; older entries as written. */
export function askText(e: Ask): string {
  const d = e.d ?? {};
  if (e.req === "notify") return `Notify: ${d.tier ?? "alert"} (${[d.lvl, d.all ? "everyone" : ""].filter(Boolean).join(", ")})`;
  const w = REQ[e.req] ?? e.req;
  return d.on ? `Turn on · ${w}` : w;
}
/** Why: "PM2.5 32 µg/m³ ≥ EU limit 25", "PM2.5 1-hour mean 123 µg/m³", a coded reason, or older text as written. */
export function reasonText(e: Ask): string {
  const d = e.d ?? {};
  // floors (Air control v0.5): the reading that matters, with the room's usual level for a burst
  const vocN = typeof d.voc === "number" ? Math.round(d.voc) : undefined;
  if (e.why === "voc_burst") return `VOC burst · ${vocN ?? "?"}${typeof d.base === "number" ? ` (usual ${Math.round(d.base)})` : ""}`;
  if (e.why === "voc_clear") return ["VOC back to usual", vocN !== undefined ? `VOC ${vocN}` : ""].filter(Boolean).join(" · ");
  if (e.why === "voc_vent") return "VOC still high after 45 min: air the room";
  if (e.why === "odor" || e.why === "odor_clear" || e.why === "odor_cap") {
    const odor = d.odor === 3 ? "Winix odor Poor" : d.odor === 2 ? "Winix odor Fair" : vocN !== undefined ? `VOC ${vocN}` : ""; // v0.3 entries carried VOC
    return [WHY[e.why], odor].filter(Boolean).join(" · ");
  }
  if (WHY[e.why]) return WHY[e.why]!; // a coded reason says more than the reading that came with it
  if (typeof d.pm === "number") {
    const head = d.avg === "1h" ? `PM2.5 1-hour mean ${num(d.pm)} µg/m³` : `PM2.5 ${num(d.pm)} µg/m³`;
    if (typeof d.lim !== "number") return head;
    const ref = typeof d.ref === "string" ? `${REF[d.ref] ?? d.ref} ` : "";
    // the comparison never wraps mid-way ("< 10", "≥ EU limit 25" stay together: non-breaking spaces)
    return `${head} ${`${d.op === "lt" ? "<" : "≥"} ${ref}${d.lim}`.replace(/ /g, "\u00a0")}`; // limits exactly as set (37.5)
  }
  return cap(e.why);
}
/** Who asked: "Purifier speed", "Air control, shadow mode"; older text as written. */
export function byText(e: Ask): string {
  const mode = e.d?.mode === "shadow" ? ", shadow mode" : "";
  return (BY[e.by] ?? e.by) + mode;
}

export type Tone = "normal" | "waiting" | "alert" | "plan" | "unconfirmed";
/** Everything a row shows, derived from one item. */
export interface Row {
  tone: Tone;
  flag: string; // the status in words, leading the main line: "", "Not sent", "Waiting", "Not applied", "Not confirmed"
  what: string; // what changed, or what was asked
  cause: Cause;
  by: string; // the automation or controller that asked ("" for observed changes)
  note: string; // "applied in 2 s", ""
  tag?: string; // a small label beside the status, e.g. "Shadow mode" (repeats what the words say; never alone)
  was?: Was; // the state the device left and how long it had lasted: "Was High for 12 min" (rows only)
  level?: "caution" | "warning"; // an air rise past a limit (from the pinned thresholds on its `to`; presentation only)
  time: number;
  source?: string;
}

/** The state a change left, how long it lasted and what briefly interrupted it. */
export interface Was {
  name: string; // "High", "Auto", "Auto, Low speed", "Off"
  start: number;
  end: number;
  breaks: Stretch["breaks"];
}

/**
 * The state a change left, naming only what the row changed (never a "·" inside): speed only → "High"; mode only →
 * "Auto"; both → "Auto, Low speed"; PlasmaWave only → "PlasmaWave on"; to Off / Offline → the whole state
 * ("Auto, Low speed"); a plain state → as written ("Off", "Offline").
 */
export function stateName(from: string, to: string): string {
  const a = parseActivity(from);
  const b = parseActivity(to);
  if (!a) return from.replace(/ · /g, ", ");
  const whole = `${a.mode}, ${a.speed}`;
  if (!b) return whole;
  const mode = a.mode !== b.mode;
  const speed = a.speed !== b.speed;
  if (mode && speed) return whole;
  if (mode) return a.mode;
  if (speed) return a.speed.replace(/ speed$/, "");
  return a.pw !== b.pw ? `PlasmaWave ${a.pw ? "on" : "off"}` : whole;
}

/** A change's Was, or none: no known start, a sub-minute stretch (adds nothing), or a change that only briefly interrupted a stretch. */
export function previousState(c?: Chg): Was | undefined {
  const s = c?.stretch;
  if (!c || !s || c.blip === "out" || c.time - s.start < 60_000) return undefined;
  return { name: stateName(c.from, c.to), start: s.start, end: c.time, breaks: s.breaks };
}
/** "Was High for 12 min" (on screen) / "Was High for 12 minutes" (VoiceOver). */
export const wasText = (w: Was) => `Was ${w.name} for ${duration(w.end - w.start)}`;
export const wasSpoken = (w: Was) => `Was ${w.name} for ${durationSpoken(w.end - w.start)}`;
/** A command's state before it: the one its first real observed change left (stale flips that came back skipped). */
const firstChange = (i: Extract<Item, { kind: "cmd" }>) => [...i.between, ...(i.result ? [i.result] : [])].find((c) => !c.blip);
/**
 * A command row names the field the command asked for: "Auto" (a mode) → the mode it left ("Was Manual"); a speed
 * ("Turbo") → the speed it left ("Was Low"); PlasmaWave off → "Was PlasmaWave on". Otherwise as for a change.
 */
function cmdWas(e: Cmd, c?: Chg): Was | undefined {
  const w = previousState(c);
  const a = c ? parseActivity(c.from) : undefined;
  if (!w || !a) return w;
  const ask = askText(e).toLowerCase();
  if (ask.endsWith("auto")) return { ...w, name: a.mode };
  if (ask.includes("plasmawave off")) return { ...w, name: `PlasmaWave ${a.pw ? "on" : "off"}` };
  if (["sleep", "low", "medium", "high", "turbo"].some((x) => ask.split(/[^a-z]+/).includes(x))) return { ...w, name: a.speed.replace(/ speed$/, "") };
  return w;
}

type Obs = Extract<Entry, { kind: "obs" }>;
const obsWhat = (o: Obs) => (o.dir === "down" ? backDown(readingLabel(o.what)) : rose(readingLabel(o.what)));
const obsDetail = (o: Obs) =>
  o.dir === "down" ? downLine(o.from, o.to, readingUnit(o.what), o.since, o.end ?? o.time) : obsLine(o.from, o.to, readingUnit(o.what), o.since, o.also);

export const CONTROL: Record<string, string> = { active: "Air control", shadow: "Purifier speed", fallback: "Fallback (Winix Auto)", off: "off" };
export function describe(i: Item): Row {
  if (i.kind === "mode") {
    const e = i.entry;
    const what = i.undone
      ? e.why === "pause"
        ? "Paused and undone"
        : "Back to automatic and undone"
      : e.why === "pause"
        ? "Off, paused"
        : e.why === "resume"
          ? `Back to automatic: ${CONTROL[e.to] ?? e.to}`
          : e.why === "not_resumed"
            ? "Back to automatic didn't finish"
            : `Automatic control: ${CONTROL[e.to] ?? e.to} (was ${CONTROL[e.from] ?? e.from})`;
    return { tone: "normal", flag: "", what, cause: { kind: e.by === "user" ? "person" : "other", label: "", text: [e.by === "automation" && e.name === "purifier_paused_reminder" ? "From the reminder" : winWho(e), e.why === "elsewhere" ? "pause ended" : e.why === "not_resumed" ? "still off, paused" : "", i.applied].filter(Boolean).join(" · ") }, by: "", note: "", time: e.time, source: e.source };
  }
  if (i.kind === "lvl") {
    const e = i.entry;
    const what =
      e.to === "caution" || e.to === "warning" ? `${OUT_WORDS[e.to].word}: ${OUT_WORDS[e.to].what}` : e.to === "missing" ? `Outdoor reading missing${e.last !== undefined ? ` since ${clock(e.last)}` : ""}` : "Back within limits";
    return { tone: "normal", flag: "", what, cause: { kind: "other", label: "", text: e.avg !== undefined && e.to !== "missing" ? `30-min average ${Math.round(e.avg)}` : "" }, by: "", note: "", time: e.time, source: e.source };
  }
  if (i.kind === "nudge") {
    // #51 (owner decision 1): neutral words; the code `smoky` stays, with the 30-min average the panel shows
    const why: Record<string, string> = { smoky: `Outdoor ${OUT_WORDS.warning.what}${i.entry.avg !== undefined ? ` · 30-min average ${Math.round(i.entry.avg)}` : ""}`, cold: "Cold outside", cool: "Cool outside", dry: "Dry air inside" };
    const e = i.entry;
    // what's known: open since the opening (the row's `since`), "at least" when it was found; else the rule's minutes "or more"
    const open = e.since !== undefined ? ` ${i.found ? "at least " : ""}${duration(e.time - e.since)}` : e.min ? ` ${duration(e.min * 60_000)} or more` : "";
    if (e.why === "paused")
      return { tone: "normal", flag: "", what: `Reminder sent: Purifier off, paused${e.since !== undefined ? ` ${duration(e.time - e.since)}` : ""}`, cause: { kind: "other", label: "", text: "" }, by: "", note: "", time: e.time, source: e.source };
    return { tone: "normal", flag: "", what: `Reminder sent: Window open${open}`, cause: { kind: "other", label: "", text: why[e.why] ?? "" }, by: "", note: "", time: e.time, source: e.source };
  }
  if (i.kind === "win") {
    const w = winWords(i);
    return { tone: "normal", flag: "", what: w.what, cause: { kind: w.person ? "person" : "other", label: "", text: w.sub }, by: "", note: "", time: i.entry.time, source: i.entry.source };
  }
  if (i.kind === "run") {
    const r = runText(i);
    return { tone: "normal", flag: "", what: r.what, cause: { ...causeOf(i.entry), text: `${causeOf(i.entry).text} · ${r.count}` }, by: "", note: "", time: i.entry.time, source: i.entry.source };
  }
  if (i.kind === "obs") {
    // an observation of the air: what happened leads ("VOC rose sharply", "VOC back down"); the numbers and when
    // (or how long it lasted) are the detail line
    // A rise is worded with its level, as on Home: "Caution: VOC rose sharply" (past a limit, every time: it's history),
    // "Within limits: VOC rose sharply" (no colour). A return to normal needs no level: the words say it.
    const o = i.entry;
    const lvl = o.dir === "up" ? readingLevel(o.what, o.to) : undefined;
    const flag = lvl === "warning" ? "Warning" : lvl === "caution" ? "Caution" : lvl === "ok" ? "Within limits" : "";
    const level = lvl === "warning" || lvl === "caution" ? lvl : undefined;
    return { tone: "normal", flag, what: obsWhat(o), cause: { kind: "reading", label: "Air", text: obsDetail(o) }, by: "", note: "", time: o.time, source: o.source, ...(level ? { level } : {}) };
  }
  if (i.kind === "plan") {
    const p = i.entry;
    const shadow = p.d?.mode === "shadow" || /shadow/i.test(p.by);
    const held = heldText(p.d ?? {});
    return { tone: "plan", flag: "Not sent", what: askText(p), cause: { kind: "plan", label: "Plan", text: [reasonText(p), held].filter(Boolean).join(" · ") }, by: byText(p), note: "", time: p.time, source: p.source, ...(shadow ? { tag: "Shadow mode" } : {}) };
  }
  if (i.kind === "chg") {
    const c = i.entry;
    if (c.whilePaused) return { tone: "normal", flag: "", what: `On while paused: ${c.to}`, cause: { kind: "outside", label: "", text: "Winix app or unit" }, by: "", note: "", time: c.time, source: c.source };
    return { tone: "normal", flag: "", what: diffActivity(c.from, c.to), cause: causeOf(c), by: "", note: "", was: previousState(c), time: c.time, source: c.source };
  }
  const c = i.entry;
  const cause: Cause = { kind: "automation", label: "Automation", text: reasonText(c) };
  const what = askText(c);
  const by = byText(c);
  if (i.status === "applied") {
    const done = i.conf?.time ?? i.result!.time;
    const s = Math.round((done - c.time) / 1000);
    // after a resend: which try did it ("applied on the 2nd try"); a long wait in minutes
    const tries = 1 + i.repeats.filter((r) => r.time <= done).length;
    const note = tries >= 2 ? `applied on the ${ordinal(tries)} try` : s > 90 ? `applied in ${duration(done - c.time)}` : s >= 1 ? `applied in ${s} s` : "applied";
    const takeover = c.by === "watchdog";
    return { tone: "normal", flag: takeover ? TAKEOVER : "", what, cause, by, note, was: cmdWas(c, firstChange(i)), time: done, source: c.source, ...(takeover ? { level: "caution" as const } : {}) };
  }
  if (i.status === "waiting") return { tone: "waiting", flag: "Waiting", what, cause, by, note: "", time: c.time, source: c.source };
  // no word from the purifier (only Home Assistant's own echo): quiet, not red; the records can't say it failed
  if (i.status === "not-confirmed") return { tone: "unconfirmed", flag: "Not confirmed", what, cause, by, note: "", time: c.time, source: c.source };
  return { tone: "alert", flag: "Not applied", what, cause, by, note: "", time: c.time, source: c.source };
}

/** A window row's words: "Window opened", "Window closed · open 17 min", "Window found open", "Recorded by mistake: Window". */
export function winWords(i: Extract<Item, { kind: "win" }>): { what: string; sub: string; person: boolean } {
  const e = i.entry;
  const who = winWho(i.undone ?? e);
  const person = e.by === "user";
  if (i.undone) return { what: "Recorded by mistake: Window", sub: `Recorded and undone · ${who}`, person };
  if (e.how === "undo") return { what: "Window: a record undone", sub: who, person };
  if (e.how === "found" && e.of !== undefined) return { what: `Window already ${e.to} before ${clock(e.of)}`, sub: who, person };
  if (e.how === "found")
    return e.to === "open"
      ? { what: "Window found open", sub: [e.nb !== undefined ? `Opened after ${clock(e.nb)}, time not known` : "Opening time not known", who].join(" · "), person }
      : { what: "Window found closed", sub: ["Closing time not known", who].join(" · "), person };
  if (e.to === "open") return { what: "Window opened", sub: who, person };
  const o = i.opened;
  const atLeast = !!o && o.how === "found";
  const from = o ? (o.how === "found" && o.of !== undefined ? o.of : o.at) : undefined;
  // closed just after it was found open: that span says nothing
  if (from !== undefined && atLeast && e.at - from < 60_000) return { what: "Window closed · had been open, time not known", sub: who, person };
  return { what: from !== undefined ? `Window closed · open ${atLeast ? "at least " : ""}${duration(e.at - from)}` : "Window closed", sub: who, person };
}
/** Who recorded a window change: "You in Home Assistant", "Apple Home", "Automation: …", "Home Assistant". */
export function winWho(e: { by: string; who: string; name: string }): string {
  if (e.by === "apple_home") return "Apple Home";
  if (e.by === "user") return e.who ? (ME && e.who === ME ? "You in Home Assistant" : `${e.who} in Home Assistant`) : "Home Assistant";
  if (e.by === "automation") return e.name ? `Automation: ${e.name}` : "An automation";
  if (e.by === "script") return e.name ? `Script: ${e.name}` : "A script";
  if (e.by === "contact") return "Contact sensor";
  return "Home Assistant";
}

/** A problem: a command that wasn't applied, or the device dropping off the network. */
/**
 * A problem: a command that wasn't applied, or a device dropping off the network where that stands out (the tiers:
 * a purifier offline is prominent; a light going offline, e.g. at a wall switch, is quiet and not a problem).
 */
export const isProblem = (i: Item, r: Row = describe(i), m: Meta = NO_META) =>
  r.tone === "alert" || isTakeover(i) || (i.kind === "chg" && i.entry.to === "Offline" && tierOf(i, m, r) === "prominent");
/** The watchdog took a room over (its command was applied). */
export const isTakeover = (i: Item) => i.kind === "cmd" && i.entry.by === "watchdog" && i.status === "applied";
/** Air control back in charge of a take-over's room: its first later entry there (a plan or a command), or undefined. */
export function backInCharge(p: Item, items: Item[]): number | undefined {
  const t = items
    .filter((i) => i.entry.source === p.entry.source && (i.kind === "cmd" || i.kind === "plan") && (i.entry as { by?: string }).by === "air_control" && i.entry.time > p.entry.time)
    .map((i) => i.entry.time);
  return t.length ? Math.min(...t) : undefined;
}

/**
 * The worst problem still unresolved (within `hours`), or undefined: a command not applied (red) before a watchdog
 * take-over (amber) before a purifier offline, the newest first within each, as Home orders its levels. A not-applied
 * command is resolved by a later applied command from the same source; going offline by any later change from that
 * source; a take-over by Air control writing again for that room.
 */
export function openProblem(items: Item[], now: number, hours = 24, metaOf: MetaOf = noMeta): Item | undefined {
  const t = (i: Item) => describe(i).time;
  const rank = (p: Item) => (describe(p).tone === "alert" ? 0 : isTakeover(p) ? 1 : 2);
  let worst: Item | undefined;
  for (const p of items) {
    if (now - t(p) > hours * 3600e3) break; // items are newest first
    if (!isProblem(p, describe(p), metaOf(p))) continue;
    const later = items.filter((i) => i.entry.source === p.entry.source && t(i) > t(p));
    const offline = p.kind === "chg";
    const fixed = isTakeover(p) ? backInCharge(p, items) !== undefined : later.some((i) => (offline ? i.kind === "chg" : i.kind === "cmd" && i.status === "applied"));
    if (!fixed && (!worst || rank(p) < rank(worst))) worst = p; // newest first, so a tie keeps the newer
  }
  return worst;
}

/** Where an item happened and on what — from the log it came from (card config), never from the entry. */
export interface Meta {
  room: string;
  device: string; // e.g. "Front door"; "" when there's nothing to add to the room
  type: string; // "light", "purifier", …
  entity?: string; // the device itself: tapping a row opens it
  monitor?: string; // the room whose air this device follows, when not its own room
}
export type MetaOf = (i: Item) => Meta;
const NO_META: Meta = { room: "", device: "", type: "" };
export const noMeta: MetaOf = () => NO_META;

/** "Front door · Hallway" (room left out when the list is already one room). */
export const placeOf = (m: Meta, withRoom = true) => [m.device, withRoom ? m.room : ""].filter(Boolean).join(" · ");
/** An air observation is about the room's air, not the device whose log carries it: "Air · Bedroom". */
export const metaFor = (i: Item, m: Meta): Meta => (i.kind === "obs" ? { ...m, device: "Air", type: "air" } : m);

/**
 * Rows the log shows. An active plan held as `satisfied` (the purifier already does what Air control wants, e.g.
 * Winix Auto at a higher speed) says nothing worth reading and isn't shown; it still counts as Air control being
 * back in charge after a take-over.
 */
export const isShown = (i: Item) => !(i.kind === "plan" && i.entry.d?.held === "satisfied");

/** Plain sentences for the newest item: the button's accessible name (no symbols that read badly). */
export function summary(items: Item[], now: number, metaOf: MetaOf = noMeta): string {
  const i = items.find(isShown);
  if (!i) return "No changes recorded yet";
  const r = describe(i);
  const head = r.flag ? `${r.flag}: ${r.what}` : r.what;
  return [placeOf(metaFor(i, metaOf(i))), head, r.cause.text, relative(r.time, now)].filter(Boolean).join(". ").replace(/ → /g, " to ");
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
  .hb.caution .ic { background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--ha-card-background, var(--card-background-color))); color: var(--hgc-caution-glyph, #b26b00); }
  .hb .tx { display: grid; min-width: 0; flex: 1; }
  .hb .r1 { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .hb .tn { font-size: 14px; line-height: 20px; font-weight: 600; }
  .hb .tm { font-size: 13px; line-height: 20px; color: var(--secondary-text-color); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .chev { color: var(--secondary-text-color); --mdc-icon-size: 20px; flex: none; }
  .hb .chev { margin-right: -4px; }
  .hb .one { font-size: 16px; line-height: 22px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* the second line wraps, never cut ("Air control stopped responding" in full) */
  .hb .sub { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .hb .sub2 { display: flex; min-width: 0; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .hb .sub2 .why { flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hb .sub2 .when { flex: none; white-space: nowrap; }
  .hb .sub2.alert .why { color: var(--primary-text-color); font-weight: 600; } /* red text fails contrast: the red icon carries the colour */
  .what { font-weight: 500; }
  .rm { color: var(--primary-text-color); font-weight: 500; }
  .plan .what { font-weight: 400; color: var(--secondary-text-color); }
  .lead { font-weight: 700; color: var(--primary-text-color); }
  .lead.alert { color: var(--primary-text-color); } /* "Not applied:" in red fails contrast at 17 px (3.97:1 dark); the red marker carries it */
  /* squint test: what didn't happen is a quiet annotation (still said in words); what happened stands out */
  .ev.note .evb { padding-top: 4px; padding-bottom: 4px; min-height: 44px; }
  .ev.note .mk { grid-row: 1 / span 2; width: 14px; height: 14px; margin: 4px 9px 0; border: 1.5px dashed var(--secondary-text-color);
                 background: var(--ha-card-background, var(--card-background-color)); opacity: .8; }
  .ev.note .w, .ev.note .what, .ev.note .lead, .ev.note .tm { font-size: 14px; line-height: 20px; font-weight: 400; color: var(--secondary-text-color); }
  .ev.note .top { align-items: center; }
  .ev.note .c { font-size: 13px; line-height: 18px; color: var(--secondary-text-color); }
  .ev.note .chev { --mdc-icon-size: 18px; opacity: .7; }
  .pill { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 8px; border: 1px solid var(--divider-color);
          font-size: 12px; line-height: 16px; font-weight: 500; color: var(--secondary-text-color); vertical-align: 1px; white-space: nowrap; }
  /* the timeline: day bands, then one row per event on a rail of device icons */
  .hl { background: var(--ha-card-background, var(--card-background-color)); border-radius: 12px; padding: 0 0 4px; color: var(--primary-text-color); overflow: hidden; }
  .hl h3 { font-size: 14px; line-height: 20px; font-weight: 700; margin: 0; padding: 10px 16px; color: var(--secondary-text-color);
           background: rgba(var(--rgb-primary-text-color, 95,99,104), .06); }
  .hl ol { list-style: none; margin: 0; padding: 4px 0; }
  .ev { position: relative; }
  .ev::before { content: ""; position: absolute; left: 31px; top: 0; bottom: 0; width: 2px; background: var(--divider-color); }
  .ev:first-child::before { top: 24px; }
  .ev:last-child::before { bottom: calc(100% - 24px); }
  .ev:only-child::before { display: none; }
  .evb { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; column-gap: 12px; align-items: start; width: 100%; box-sizing: border-box;
         padding: 8px 12px 8px 16px; min-height: 48px; border: 0; background: none; color: inherit; font: inherit; text-align: left; }
  button.evb { cursor: pointer; }
  button.evb:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .mk { grid-row: 1 / span 3; position: relative; z-index: 1; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; box-sizing: border-box;
        background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color); color: var(--secondary-text-color); --mdc-icon-size: 18px; }
  .ev.alert .mk { border-color: var(--error-color); color: var(--error-color); }
  .ev.plan .mk { border-style: dashed; }
  .ev .top { grid-column: 2; display: flex; justify-content: space-between; align-items: baseline; gap: 8px; min-width: 0; }
  .ev .pl { font-size: 14px; line-height: 20px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ev .tm { flex: none; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ev .w { grid-column: 2; font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .ev .w .what { font-weight: 400; } /* one bold line per row: the device; the change reads as its state */
  .ev.plan .w .what { color: var(--secondary-text-color); }
  .ev .c, .ev .b { grid-column: 2; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  /* tiers (option C): prominent rows lead with their level and stand out; quiet rows recede into annotations */
  .ev.prom .w { font-size: 17px; line-height: 24px; }
  .ev.prom .w .what { font-weight: 600; }
  .ev.prom .lead { font-weight: 700; }
  .ev.prom.air .c { font-size: 16px; line-height: 22px; color: var(--primary-text-color); } /* the numbers */
  .ev.prom.caution .mk, .ev.prom.warning .mk { width: 36px; height: 36px; margin-left: -2px; border: 0; --mdc-icon-size: 22px; }
  /* Home's Caution / Warning marker, opaque so the rail doesn't show through; light-mode amber darkened for 3:1 */
  .ev.prom.caution .mk { background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--ha-card-background, var(--card-background-color)));
                         color: var(--hgc-caution-glyph, #b26b00); }
  .ev.prom.warning .mk { background: color-mix(in srgb, var(--error-color, #db4437) 16%, var(--ha-card-background, var(--card-background-color)));
                         color: var(--error-color); }
  :host(.dark) { --hgc-caution-glyph: var(--warning-color, #ffa600); }
  /* the rail repeats the word, from the marker down (the row's top padding keeps the plain rail) */
  .ev.prom.caution::before { background: linear-gradient(var(--divider-color) 8px, var(--hgc-caution-glyph, #b26b00) 8px); }
  .ev.prom.warning::before { background: linear-gradient(var(--divider-color) 8px, var(--error-color) 8px); }
  .ev.quiet .evb { padding-top: 4px; padding-bottom: 4px; min-height: 44px; align-content: center; }
  .ev.quiet .mk { grid-row: 1 / span 2; width: 10px; height: 10px; margin: 5px 11px 0; border: 0; border-radius: 50%; background: var(--secondary-text-color); }
  .ev.quiet .top { align-items: baseline; }
  .ev.quiet .w, .ev.quiet .what, .ev.quiet .tm { font-size: 14px; line-height: 20px; font-weight: 400; color: var(--secondary-text-color); }
  .ev.quiet .c { font-size: 13px; line-height: 18px; color: var(--secondary-text-color); }
  .ev.quiet .chev { --mdc-icon-size: 18px; }
  .ev.quiet .lead { font-weight: 600; color: var(--secondary-text-color); } /* "Not confirmed:" leads, quietly */
  .ev .seg { white-space: nowrap; }
  .sub2 { font-size: .72em; position: relative; top: .22em; line-height: 0; margin-left: .03em; }
  .ev .chev { grid-column: 3; grid-row: 1 / span 3; align-self: center; }
  .empty { padding: 16px; margin: 0; color: var(--secondary-text-color); }
`;

/**
 * The status in words, leading the main line at full size ("Not sent: Medium", "Not applied: Turbo"). Whether
 * something happened is the most important fact in a row: never a small tag, a bracket, a colour or a shape alone
 * (design principles, CLAUDE.md in this repo). Colour and the marker shape only repeat it.
 */
export const flagHtml = (r: Row) => (r.flag ? `<span class="lead ${r.tone}">${esc(r.flag)}:</span> ` : "");

/** The marker on the rail: what kind of device, and (for lights) on or off; problems get an alert sign. */
export function markerIcon(r: Row, m: Meta): string {
  if (r.level) return r.level === "warning" ? "mdi:alert" : "mdi:alert-circle-outline"; // Home's level markers
  if (r.tone === "alert") return "mdi:alert-outline";
  if (r.what === "Went offline") return "mdi:wifi-off";
  if (r.cause.kind === "reading") return "mdi:air-filter"; // the air, not the device whose log it is in
  if (m.type === "light") return /^(Turned off|Went offline)/.test(r.what) ? "mdi:lightbulb-outline" : "mdi:lightbulb";
  if (m.type === "purifier") return "mdi:air-purifier";
  return "mdi:history";
}

/** The live state of the device a Status button describes (formatted by HA, e.g. "On · Auto · Sleep speed"). */
export interface StatusText {
  text: string;
  on: boolean;
}

/**
 * The activity button: name + time, what changed (flag first), then where · why.
 * With `status` it is the device's Status tile: the current state, then why it is so and since when (plans skipped:
 * a plan can't explain the current state); the chevron says a tap opens the log.
 */
export function renderHistoryButton(items: Item[], now: number, name: string, go: string, status?: StatusText, metaOf: MetaOf = noMeta): string {
  if (status) {
    const real = items.filter((i) => i.kind !== "plan" && i.kind !== "obs"); // neither explains the device's state
    const r = real[0] ? describe(real[0]) : undefined;
    const alert = r?.tone === "alert";
    const why = !r ? "" : alert ? `⚠ ${r.what} not applied` : r.tone === "waiting" ? `${r.what} requested, waiting…` : r.cause.text || r.what;
    // the name is spoken ("Opens Activity log"), not shown; without `go` it is a plain status display (not a button)
    const label = [`Status: ${status.text}`, r ? summary(real, now) : "", go ? `Opens ${name}` : ""].filter(Boolean).join(". ");
    const tag = go ? "button" : "div";
    return `<${tag} class="hb${status.on ? " on" : ""}${alert ? " alert" : ""}${go ? "" : " ro"}"${go ? ` data-go="${esc(go)}"` : ' role="group"'} aria-label="${esc(label)}"><span class="ic"><ha-icon icon="${
      alert ? "mdi:alert-outline" : "mdi:air-purifier"
    }"></ha-icon></span><span class="tx"><span class="r1"><span class="tn">Status</span></span><span class="one">${esc(status.text)}</span>${
      r ? `<span class="sub2${alert ? " alert" : ""}"><span class="why">${esc(why)}</span><span class="when">&nbsp;· ${esc(relative(r.time, now))}</span></span>` : ""
    }</span>${go ? '<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon>' : ""}</${tag}>`;
  }
  const i = items.find(isShown);
  const r = i ? describe(i) : undefined;
  const label = `${name}. ${summary(items, now, metaOf)}`;
  let body: string;
  if (!i || !r) body = `<span class="r1"><span class="tn">${esc(name)}</span></span><span class="one">No changes recorded yet</span>`;
  else {
    const why = r.cause.text || r.by;
    const where = placeOf(metaFor(i, metaOf(i)));
    const sub = [where ? `<span class="rm">${esc(where)}</span>` : "", why ? esc(why) : ""].filter(Boolean).join(" · ");
    body = `<span class="r1"><span class="tn">${esc(name)}</span><span class="tm">${esc(relative(r.time, now))}</span></span><span class="one">${flagHtml(r)}<span class="what">${esc(
      r.what,
    )}</span></span>${sub ? `<span class="sub">${sub}</span>` : ""}`;
  }
  // a take-over shows Home's amber Caution marker (the failsafe worked); not applied keeps the red alert
  return `<button class="hb ${r?.tone ?? ""}${r?.level === "caution" ? " caution" : ""}" data-go="${esc(go)}" aria-label="${esc(label)}"><span class="ic"><ha-icon icon="${
    r?.tone === "alert" ? "mdi:alert-outline" : r?.level === "caution" ? "mdi:alert-circle-outline" : "mdi:history"
  }"></ha-icon></span><span class="tx">${body}</span></button>`;
}

/** A stable key for an event (its log, time and kind), so a tap can find it again after a re-render. */
// a run (Winix Auto's changes) is keyed by its first change, so its row keeps its node (and VoiceOver its place) as it grows
export const itemKey = (i: Item) => {
  const e = i.kind === "run" ? (i.members[0] ?? i.entry) : i.entry;
  return `${e.source ?? ""}|${e.time}|${i.kind}`;
};

/**
 * One event on the timeline: device · room and the time, what changed (flag first), why, who asked · result.
 * A tap opens the event's details: every record behind it, read-only.
 */
/**
 * How much a row stands out (squint test; the Activity log's option C, owner 2026-12-04):
 *  prominent: the air rose past a limit (Caution; Warning for CO₂ / PM2.5), a command not applied or still waiting,
 *             a purifier going offline: what someone should notice, the same things that light Home's panel;
 *  standard:  a rise within limits, our commands, a person's change to a purifier;
 *  quiet:     Winix Auto's own speed changes, lights, back online, "back down", plans (their own annotation).
 */
export type Tier = "prominent" | "standard" | "quiet";
export function tierOf(i: Item, m: Meta, r: Row = describe(i)): Tier {
  if (i.kind === "plan" || i.kind === "run" || i.kind === "win" || i.kind === "nudge" || i.kind === "lvl" || i.kind === "mode" || r.tone === "unconfirmed") return "quiet"; // windows: owner decision 4
  if (r.level || r.tone === "alert" || r.tone === "waiting") return "prominent";
  if (i.kind === "obs") return i.entry.dir === "down" ? "quiet" : "standard";
  if (i.kind === "cmd") return "standard";
  const c = i.entry;
  if (m.type === "light") return "quiet"; // the person who turned it on knows; a bulb at a wall switch goes offline daily
  if (c.to === "Offline") return "prominent";
  if (c.from === "Offline") return "quiet"; // back online: good news
  return causeOf(c).kind === "auto" ? "quiet" : "standard";
}

// ---- runs: Winix Auto's own speed changes on one purifier, shown as one quiet row (presentation only) ----
// A run: 2 or more changes of ONE purifier, every one by Winix Auto, each within 15 min of the one before, all within
// 60 min and on one day. A command, a person's change, offline or online from that purifier ends it, and so does an air
// rise past a limit (Caution / Warning) in the room whose air the purifier follows: collapsing across it would hide that
// the purifier answered the rise. Other rows (other devices, air within limits, plans) stay where they are and don't
// break it. A flip back to the same state within 60 s (Winix's cloud catching up) belongs to the run but isn't a step.
// The run sits where its newest change was. Every change stays in the log and in the run's sheet.
const RUN_GAP = 15 * 60_000;
const RUN_SPAN = 60 * 60_000;
const FLIP = 60_000;

const isAuto = (c: Chg) => causeOf(c).kind === "auto";
/** The changes that are steps (a flip out and back within 60 s is not), oldest first. */
export function runSteps(members: Chg[]): Chg[] {
  return members.filter((c, k) => {
    const next = members[k + 1];
    const prev = members[k - 1];
    const out = !!next && next.to === c.from && next.time - c.time <= FLIP;
    const back = !!prev && prev.from === c.to && c.time - prev.time <= FLIP;
    return !out && !back;
  });
}
const speedOf = (state: string) => parseActivity(state)?.speed.replace(/ speed$/, "") ?? state;
/**
 * A run's words: the speed path ("Low → Medium → High speed"), or from 5 speeds on, or when it ends where it began,
 * "4 speed changes, ended on Medium"; and the count ("2 changes from 4:31 PM").
 */
export function runText(i: Extract<Item, { kind: "run" }>): { what: string; count: string; steps: Chg[] } {
  const steps = runSteps(i.members);
  const path = [speedOf(steps[0]!.from), ...steps.map((c) => speedOf(c.to))];
  const last = path[path.length - 1]!;
  const what = path.length >= 5 || path[0] === last ? `${steps.length} speed changes, ended on ${last}` : `${path.join(" → ")} speed`;
  const n = steps.length;
  return { what, count: `${n} ${n === 1 ? "change" : "changes"} from ${clock(i.members[0]!.time)}`, steps };
}

/** Items (newest first) with each purifier's Winix Auto runs collapsed into one run item each. */
export function collapseRuns(items: Item[], metaOf: MetaOf): Item[] {
  const runs: Chg[][] = [];
  const open = new Map<string, Chg[]>(); // per purifier log: the run being built
  const close = (src: string) => {
    const m = open.get(src);
    if (m && m.length >= 2 && runSteps(m).length >= 1) runs.push(m);
    open.delete(src);
  };
  const purifiers = new Map<string, string>(); // log → the room whose air it follows
  for (const i of items) {
    const m = metaOf(i);
    if (m.type === "purifier") purifiers.set(i.entry.source ?? "", m.monitor || m.room);
  }
  for (const i of [...items].reverse()) {
    const src = i.entry.source ?? "";
    if (i.kind === "obs") {
      // an air rise past a limit ends the runs of every purifier following that room's air
      if (describe(i).level) for (const [p, room] of purifiers) if (room === metaOf(i).room) close(p);
      continue;
    }
    if (!purifiers.has(src) || i.kind === "plan") continue;
    if (i.kind !== "chg" || !isAuto(i.entry)) {
      close(src); // a command, a person's change, offline / online
      continue;
    }
    const c = i.entry;
    const cur = open.get(src);
    const first = cur?.[0];
    const prev = cur?.[cur.length - 1];
    if (!cur || !prev || !first || c.time - prev.time > RUN_GAP || c.time - first.time > RUN_SPAN || new Date(c.time).toDateString() !== new Date(first.time).toDateString()) {
      close(src);
      open.set(src, [c]);
    } else cur.push(c);
  }
  for (const src of [...open.keys()]) close(src);
  if (!runs.length) return items;
  const runOf = new Map<Chg, Chg[]>();
  for (const r of runs) for (const c of r) runOf.set(c, r);
  const out: Item[] = [];
  for (const i of items) {
    const r = i.kind === "chg" ? runOf.get(i.entry) : undefined;
    if (!r) out.push(i);
    else if (i.entry === r[r.length - 1]) out.push({ kind: "run", entry: i.entry, members: r }); // at its newest change
  }
  return out;
}

/** A quiet row's detail: the cause without its source detail ("Scene Read", not "… · Hue app, Apple Home or Siri"); the sheet keeps it. */
const shortCause = (r: Row) => (r.cause.kind === "outside" ? r.cause.text.replace(/(?:^| · )Hue app, Apple Home or Siri$/, "") : r.cause.text);
/** " · "-joined parts, each kept on one line ("lasted 25 min" never breaks); a long part may still wrap. */
// each part carries the separator after it ("10 ·"), so a wrapped line never starts with "·"
const segs = (place: string, detail: string) => {
  const parts = [place, ...(detail ? detail.split(" · ") : [])].filter(Boolean);
  return parts
    .map((p, k) => {
      const t = esc(p) + (k < parts.length - 1 ? "\u00a0·" : "");
      return p.length <= 28 ? `<span class="seg">${t}</span>` : t;
    })
    .join(" ");
};

export function renderRow(i: Item, m: Meta, withRoom = true): string {
  if (i.kind === "win" || i.kind === "nudge") return renderWinRow(i, m, withRoom);
  if (i.kind === "mode") {
    const r = describe(i);
    const sub = segs(withRoom ? m.room : "", r.cause.text);
    const spoken = [`Purifier, ${m.room}`, r.what, r.cause.text, clock(r.time)].filter(Boolean).join(". ");
    return `<li class="ev quiet"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w"><span class="what">${esc(r.what)}</span></span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  if (i.kind === "lvl") {
    // the outdoor level (#51): a quiet row, its room the log's ("Outside"); VoiceOver hears the level first
    const r = describe(i);
    const sub = segs(withRoom ? m.room : "", r.cause.text);
    const lead = r.what.match(/^(Caution|Warning): (.*)$/);
    const spoken = sayOut((lead ? [`${lead[1]}: ${m.room}`, lead[2], r.cause.text, clock(r.time)] : [m.room, r.what, r.cause.text, clock(r.time)]).filter(Boolean).join(". "));
    return `<li class="ev quiet win"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w"><span class="what">${esc(r.what)}</span></span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  const r = describe(i);
  const place = placeOf(metaFor(i, m), withRoom);
  const b = [r.by, r.note].filter(Boolean).join(" · ");
  const tier = tierOf(i, m, r);
  // how long the previous state lasted is in the details sheet's header, not on the row (owner, after beta.3: "the
  // line's getting a little crowded")
  // an air level leads what VoiceOver hears, as on Home: "Caution: Air, Bedroom. VOC rose sharply. …"
  const spoken = (
    r.level && i.kind === "obs"
      ? [`${r.flag}: ${place.replace(/ · /g, ", ")}`, r.what, r.cause.text, clock(r.time)]
      : [place, r.flag, r.what, r.tag, r.cause.text, b, clock(r.time)]
  ).filter(Boolean).join(". ").replace(/ → /g, " to ").replace(/₂/g, "2");
  if (r.tone === "plan") {
    // squint test: what didn't happen is an annotation on the timeline, not an event: a small dashed dot and two
    // quiet lines ("Not sent: Turbo [Shadow mode]" · where and why); still in words, details a tap away
    const tag = r.tag ? ` <span class="pill">${esc(r.tag)}</span>` : "";
    const sub = segs(place, r.cause.text); // "427 (usual 31)" stays together, as on quiet rows
    // the "Shadow mode" label says nothing was sent (owner, 2026-12-03); without one, the words say it. VoiceOver
    // always hears "Not sent" (the spoken label leads with it).
    const lead = r.tag ? "" : flagHtml(r);
    return `<li class="ev plan note"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w">${lead}<span class="what">${esc(r.what)}</span>${tag}</span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  if (tier === "quiet") {
    // an annotation: a small solid dot, what happened with its time, then place · cause, all quiet (never opacity);
    // the full sentence is still what VoiceOver hears
    const go = `<button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}">`;
    const sub = segs(place, shortCause(r));
    return `<li class="ev quiet">${go}<span class="mk" aria-hidden="true"></span><span class="top"><span class="w">${flagHtml(r)}<span class="what">${esc(r.what)}</span></span><span class="tm">${esc(
      clock(r.time),
    )}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  const inner = `<span class="mk" aria-hidden="true"><ha-icon icon="${markerIcon(r, m)}"></ha-icon></span><span class="top"><span class="pl">${esc(place)}</span><span class="tm">${esc(
    clock(r.time),
  )}</span></span><span class="w">${flagHtml(r)}<span class="what">${chem(r.what)}</span></span>${r.cause.text ? `<span class="c">${esc(r.cause.text)}</span>` : ""}${
    b ? `<span class="b">${esc(b)}</span>` : ""
  }`;
  const row = `<button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}">${inner}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button>`;
  const cls = ["ev", r.tone, tier === "prominent" ? "prom" : "", r.level ?? "", i.kind === "obs" ? "air" : ""].filter(Boolean).join(" ");
  return `<li class="${cls}">${row}</li>`;
}

/** A window row (quiet, owner decision 4): "Living room window opened" / "Living Room · Apple Home". */
function renderWinRow(i: Extract<Item, { kind: "win" | "nudge" }>, m: Meta, withRoom: boolean): string {
  const r = describe(i);
  const purifier = r.what.startsWith("Reminder sent: Purifier");
  const what = purifier ? r.what.replace("Purifier", `${m.room} purifier`) : r.what.replace(/\bWindow\b/, m.device || "Window");
  const sub = segs(withRoom ? m.room : "", r.cause.text);
  // one spoken form with the outdoor panel: "PM 2.5", "30-minute", minutes in words
  const spoken = sayOut([`${purifier ? "Purifier" : "Window"}, ${m.room}`, what, r.cause.text, clock(r.time)].filter(Boolean).join(". ").replace(/ · /g, ", "));
  return `<li class="ev quiet win"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w"><span class="what">${esc(
    what,
  )}</span></span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
}

/** "Today · December 2", "Yesterday · December 1", "Monday · November 30". */
export function dayHeading(ms: number, now: number): string {
  const date = new Date(ms).toLocaleDateString([], { month: "long", day: "numeric" });
  const d = day(ms, now);
  return d === "Today" || d === "Yesterday" ? `${d} · ${date}` : `${new Date(ms).toLocaleDateString([], { weekday: "long" })} · ${date}`;
}

/** Rows grouped by day (a band per day), newest first. */
export function renderRows(items: Item[], now: number, metaOf: MetaOf, title: string, withRoom = true): string {
  let html = "";
  let last = "";
  for (const i of items.filter(isShown)) {
    const d = dayHeading(describe(i).time, now);
    if (d !== last) {
      const day = new Date(describe(i).time).toDateString(); // the day itself, not its heading ("Today" moves at midnight)
      html += `${last ? "</ol>" : ""}<h3 data-key="h ${esc(day)}">${esc(d)}</h3><ol data-key="o ${esc(day)}">`;
      last = d;
    }
    html += renderRow(i, metaOf(i), withRoom);
  }
  return `<div class="hl" aria-label="${esc(title)}">${html}</ol></div>`;
}

/** The whole log of one device (or several merged), newest first. */
export function renderHistoryList(items: Item[], now: number, title: string, metaOf: MetaOf = noMeta): string {
  if (!items.length) return `<div class="hl"><p class="empty">No changes recorded yet.</p></div>`;
  return renderRows(items, now, metaOf, title);
}

// ---------- an event's details (read-only) ----------

const clockS = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });

interface Record_ {
  t: number;
  kind: string; // Decided, Command sent, Sent again, Observed, Changed
  text: string;
  note?: string;
  more?: string[]; // further notes, each on its own line ("Was High for 12 min, since 3:27 PM")
  ok?: boolean;
}

/** "3:27 PM", or with its day when the stretch began on another day: "yesterday 11:40 PM", "Monday, Nov 30 11:40 PM". */
function sinceText(start: number, end: number, now: number): string {
  const sameDay = new Date(start).toDateString() === new Date(end).toDateString();
  if (sameDay) return clock(start);
  const d = day(start, now);
  return `${d === "Today" || d === "Yesterday" ? d.toLowerCase() : d} ${clock(start)}`;
}
/** The state an event's device left and how long it lasted (a change: its own; an applied command: the state before it). */
function eventWas(i: Item): { w: Was; c: Chg } | undefined {
  if (i.kind === "chg") {
    const w = previousState(i.entry);
    return w && { w, c: i.entry };
  }
  if (i.kind !== "cmd" || !i.result) return undefined;
  const c = firstChange(i);
  const w = cmdWas(i.entry, c);
  return w && c && { w, c };
}
/**
 * The sheet header's summary line: "Was High for 12 min, since 3:27 PM" ("since yesterday 11:40 PM"), and the same in
 * full words for VoiceOver. Undefined when there's no duration.
 */
export function sheetWas(i: Item, now: number): { text: string; spoken: string } | undefined {
  if (i.kind === "run") {
    // a run's summary: "2 changes by Winix Auto (odor), 4:31–4:35 PM"
    const n = runSteps(i.members).length;
    const text = `${n} ${n === 1 ? "change" : "changes"} by ${causeOf(i.entry).text}, ${clockRange(i.members[0]!.time, i.entry.time)}`;
    return { text, spoken: text.replace("–", " to ") };
  }
  const x = eventWas(i);
  if (!x) return undefined;
  const since = sinceText(x.w.start, x.w.end, now);
  return { text: `${wasText(x.w)}, since ${since}`, spoken: `${wasSpoken(x.w)}, since ${since}` };
}
/** Grey notes under the record that ended a stretch: what briefly interrupted it (the duration itself is in the header). */
function wasNotes(c: Chg | undefined, now: number, named?: Was): string[] {
  const w = named ?? previousState(c);
  if (!w) return [];
  return [
    ...w.breaks.map((b) =>
      b.state === "Offline"
        ? `Includes ${duration(b.until - b.at)} offline, ${clock(b.at)} to ${clock(b.until)}`
        : `Winix briefly reported ${stateName(b.state, c!.from)} at ${clock(b.at)}`,
    ),
  ];
}

/** Every record behind one event, in time order: what was decided, sent, observed, and what confirmed it. */
export function eventRecords(i: Item, windowMs = 360_000, now = Date.now()): Record_[] {
  const ask = (e: Cmd | Plan) => [askText(e), reasonText(e)].filter(Boolean).join(" · ");
  if (i.kind === "mode") return [{ t: i.entry.time, kind: "Control", text: describe(i).what, note: describe(i).cause.text || undefined }];
  if (i.kind === "lvl") return [{ t: i.entry.time, kind: "Outdoor level", text: describe(i).what, note: describe(i).cause.text || undefined }];
  if (i.kind === "nudge") return [{ t: i.entry.time, kind: "Reminder sent", text: describe(i).what.replace(/^Reminder sent: /, ""), note: describe(i).cause.text || undefined }];
  if (i.kind === "win") {
    const w = (e: Win) => ({ t: e.at, kind: e.how === "undo" ? "Undone" : e.how === "found" ? "Found" : "Recorded", text: e.how === "undo" ? "The record before it was taken back" : e.to === "open" ? "Open" : "Closed", note: winWho(e) });
    return [...(i.undone ? [w(i.undone)] : []), ...(i.opened ? [w(i.opened)] : []), w(i.entry)].sort((a, b) => a.t - b.t);
  }
  if (i.kind === "run") {
    // every change in the run; a flip out and back isn't counted, and says so
    const steps = new Set(runSteps(i.members));
    return i.members.map((c, k) => {
      const next = i.members[k + 1];
      const note = steps.has(c)
        ? causeOf(c).text || undefined
        : next && next.to === c.from && next.time - c.time <= 60_000
          ? `Winix briefly reported ${speedOf(c.to)}, not counted`
          : `Back ${Math.round((c.time - i.members[k - 1]!.time) / 1000)} s later, not counted`;
      return { t: c.time, kind: "Changed", text: `${c.from} → ${c.to}`, note };
    });
  }
  // what briefly interrupted the state it left is a note under the change (derived, so never a record of its own)
  if (i.kind === "chg") {
    const c = i.entry;
    const more = wasNotes(c, now);
    return [{ t: c.time, kind: "Changed", text: c.from ? `${c.from} → ${c.to}` : c.to, note: causeOf(c).text || undefined, ...(more.length ? { more } : {}) }];
  }
  if (i.kind === "obs") {
    const o = i.entry;
    const unit = readingUnit(o.what);
    if (o.dir === "down")
      return [
        ...(o.since !== undefined ? [{ t: o.since, kind: "Rise began", text: readingLabel(o.what) }] : []),
        { t: o.time, kind: "Observed", text: `${obsWhat(o)}: ${Math.round(o.from)} → ${Math.round(o.to)}${unit ? " " + unit : ""}`, note: o.since !== undefined && (o.end ?? o.time) >= o.since ? `Lasted ${lasted((o.end ?? o.time) - o.since)}` : undefined },
      ];
    return [
      ...(o.since !== undefined ? [{ t: o.since, kind: "Before", text: `${readingLabel(o.what)} ${Math.round(o.from)}${unit ? " " + unit : ""}` }] : []),
      { t: o.time, kind: "Observed", text: `${obsWhat(o)}: ${Math.round(o.from)} → ${Math.round(o.to)}${unit ? " " + unit : ""}`, note: o.also.length ? `Also in ${o.also.join(", ")}` : undefined },
    ];
  }
  if (i.kind === "plan") return [{ t: i.entry.time, kind: "Decided", text: `${byText(i.entry)}: ${ask(i.entry)}`, note: heldText(i.entry.d ?? {}) ? `Not sent: ${heldText(i.entry.d ?? {})}` : "Not sent: nothing was changed" }];
  const out: Record_[] = [
    // a decision that was carried out isn't "shadow" any more: name who decided, without the mode
    ...i.plans.map((p) => ({ t: p.time, kind: "Decided", text: `${byText({ ...p, d: { ...p.d, mode: undefined } })}: ${ask(p)}` })),
    { t: i.entry.time, kind: "Command sent", text: `${byText(i.entry)}: ${ask(i.entry)}` },
    ...i.repeats.map((c) => ({ t: c.time, kind: "Sent again", text: askText(c), note: "while the first was still settling" })),
    ...i.between.map((c) => ({ t: c.time, kind: "Observed", text: c.to, note: "on the way (Winix catching up)" })),
    ...(i.result ? [{ t: i.result.time, kind: "Observed", text: i.result.to, note: "confirmed", ok: true }] : []),
  ];
  out.sort((a, b) => a.t - b.t);
  const first = i.result ? firstChange(i) : undefined;
  const more = wasNotes(first, now, i.result ? cmdWas(i.entry, first) : undefined);
  const at = first ? out.find((x) => x.kind === "Observed" && x.t === first.time) : undefined;
  if (at && more.length) at.more = more;
  if (i.status === "waiting") out.push({ t: i.entry.time + windowMs, kind: "Waiting", text: "for Winix to report the new state (about every 5 min)" });
  if (i.status === "not-applied") out.push({ t: i.entry.time + windowMs, kind: "Not applied", text: "no matching state seen within 6 min" });
  if (i.status === "not-confirmed") out.push({ t: i.entry.time + windowMs, kind: "Not confirmed", text: "nothing from the purifier within 6 min" });
  return out;
}

export const eventSheetCss = `
  .shx { border: 0; font: inherit; font-size: 15px; font-weight: 600; cursor: pointer; color: var(--primary-text-color);
         background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); }
  .shx:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .rec { list-style: none; margin: 0; padding: 4px 0 8px; }
  .rec li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 12px; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .rec li:first-child { border-top: 0; }
  .rec .rt { font-size: 14px; line-height: 22px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rec .rk { font-size: 14px; line-height: 22px; font-weight: 600; }
  .rec .rx { grid-column: 2; font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .rec .rn { grid-column: 2; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .rec .ok .rn { color: var(--primary-text-color); font-weight: 600; }
  .rec .rn.x, .rec .ok .rn.x { color: var(--secondary-text-color); font-weight: 400; } /* derived notes: "Was High for 12 min, since …" */
  .shsub { margin: 0; padding: 8px 0 0; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .shwas { margin: 0; padding: 4px 0 4px; font-size: 16px; line-height: 22px; color: var(--primary-text-color); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

/** The sheet for one event: title says what it did; the list shows every record behind it. No controls. */
export function renderEventSheet(i: Item, m: Meta, now: number, items: Item[] = []): string {
  const r = describe(i);
  const title = [r.flag ? `${r.flag}: ${r.what}` : r.what, r.note].filter(Boolean).join(" · ");
  const sub = [placeOf(metaFor(i, m)), `${dayHeading(r.time, now)}`].filter(Boolean).join(" · ");
  const recs = eventRecords(i, undefined, now)
    .map((x) => `<li class="${x.ok ? "ok" : ""}"><span class="rt">${esc(clockS(x.t))}</span><span class="rk">${esc(x.kind)}</span><span class="rx">${esc(x.text)}</span>${
      x.note ? `<span class="rn">${x.ok ? "✓ " : ""}${esc(x.note)}</span>` : ""
    }${(x.more ?? []).map((n) => `<span class="rn x">${esc(n)}</span>`).join("")}</li>`)
    .join("");
  // a summary of the event, not a record: under the place line, body size, primary colour; VoiceOver in full words
  const was = sheetWas(i, now);
  const back = isTakeover(i) ? backInCharge(i, items) : undefined;
  const head =
    (was ? `<p class="shwas"><span aria-hidden="true">${esc(was.text)}</span><span class="vh">${esc(was.spoken)}</span></p>` : "") +
    (isTakeover(i) ? `<p class="shwas">${esc(back ? `Air control back in charge at ${clock(back)}` : "Air control not back in charge yet")}</p>` : "");
  return `<div class="sh"><div class="shh"><h2 id="sh-t" tabindex="-1">${esc(title)}</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb"><p class="shsub">${esc(
    sub,
  )}</p>${head}<ol class="rec" aria-label="Records">${recs}</ol></div></div>`;
}
