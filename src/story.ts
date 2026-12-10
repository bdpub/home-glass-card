// The Activity sheet as one purifier's story (owner, 2026-12-06: "tapping a row should show the full history"):
// everything that happened in one episode, oldest first, the tapped row marked "This row". Phase 1 joins today's rows
// by time; ids (cid, st, n, opt / state_source, trc) are used when present and never required. Presentation only:
// nothing is stored. Design: home-assistant docs/activity-trace-design.md (rounds 1–3).
//
// A story belongs to one purifier. It starts at its first row away from Auto (a decision, a command, a person's change)
// or, earlier, at the start of an air rise on the purifier's monitor that overlaps it. It ends when the purifier is back
// in Auto (a report, not the echo) and no air rise is open on its monitor; when a person takes over ("what follows is a
// new story"); when the purifier goes offline or is switched off; or 12 h after it started.
import { readingLabel, readingUnit } from "./air-change";
import {
  type Entry, type Item, type Meta, type MetaOf, CONTROL, ECHO_MS, winWho, askText, byText, causeOf, dayHeading, describe, diffActivity, fulfils, heldText, isEcho, parseActivity,
  placeOf, reasonText,
} from "./history";
import { clock, clockRange, duration, esc } from "./util";

type Cmd = Extract<Entry, { kind: "cmd" }>;
type Chg = Extract<Entry, { kind: "chg" }>;
type Plan = Extract<Entry, { kind: "plan" }>;
type Obs = Extract<Entry, { kind: "obs" }>;
type Trc = Extract<Entry, { kind: "trc" }>;
type Start = Extract<Entry, { kind: "start" }>;
type CmdItem = Extract<Item, { kind: "cmd" }>;

export const CAP_MS = 12 * 3600e3; // a story that never ends is cut at 12 h (owner, round 2)
const AIR_OPEN_MS = 60 * 60e3; // a rise without its back-down row is over 60 min after it was noticed
const FOLLOWED = ["pm25", "voc"]; // what the purifiers answer; a CO₂ rise (air the room) is not part of their story
const VERDICT_MS = 360_000; // a command's verdict window (Winix's cloud is polled about every 5 min)
const SLOW_MS = 5000; // Winix's servers: its own step when slower than this

/** One air rise on a monitor: its rise row and its back-down row (joined exactly: what + since). */
export interface Air {
  what: string;
  room: string; // the monitor's room
  up?: Obs;
  down?: Obs;
  open: number; // ms: when it began rising
  close?: number; // ms: when it was over; undefined while it is still open
}

export type StepKind = "air" | "plan" | "cmd" | "report" | "auto" | "person" | "device" | "verdict" | "servers" | "version" | "window";
export interface Step {
  t: number; // where it sits in the timeline (ms)
  kind: StepKind;
  name: string; // "Air rose", "Command sent", …; "" for a quiet annotation
  what: string;
  notes: string[]; // grey lines
  quiet?: boolean;
  spoken?: string; // what VoiceOver hears, when the visible order isn't status first
  records: { e: Entry; label: string }[]; // the rows behind it (Details)
  gapFrom?: boolean; // a command: its first note gets "<gap> after <the step before>"
  by?: string;
}

export interface Story {
  source: string;
  meta: Meta; // the purifier's
  monitor: string; // the room whose air it follows
  start: number;
  end?: number; // undefined: still going
  ended?: "auto" | "person" | "offline" | "off" | "cap";
  backInAuto?: number;
  members: Entry[]; // the purifier's rows in the story, oldest first
  air: Air[];
  cut: boolean; // earlier rows are older than the loaded window
  windowStart?: number; // ms: the loaded window's start (a row dated there is the state the purifier had then)
  days?: number; // the loaded window in days
  steps: Step[];
  mixed: boolean; // some rows carry ids (cid / st): only steps without them say "linked by time"
  windowGap?: boolean; // a window was found open or closed during it: the moment it changed wasn't recorded
  pauseGap?: number; // #50: automatic control was paused this long during it
  pauseBack?: number; // #50: when it went back to automatic (a resume, or the pause's Undo)
  versions?: { at: number; v: Record<string, string> };
}

const lower = (s: string) => s.toLowerCase();
const isAutoState = (s: string) => s.startsWith("Auto");
const away = (e: Cmd | Plan) => !["auto", "notify", "clear", "plasmawave_off"].includes(lower(e.req)) && !lower(e.req).startsWith("auto") && !lower(e.req).startsWith("notify");
const shadow = (p: Plan) => p.d?.mode === "shadow" || /shadow/i.test(p.by);
const idsOf = (e: Entry): string[] => {
  const d = (e as { d?: Record<string, unknown> }).d ?? {};
  const out: string[] = [];
  if (typeof d.st === "number") out.push(`st ${d.st}`);
  if (typeof d.cid === "string") out.push(`cid ${d.cid}`);
  if (typeof d.n === "number") out.push(`try ${d.n}`);
  if (d.opt === 1 || d.state_source === "optimistic") out.push("opt");
  return out;
};
const hasIds = (e: Entry) => idsOf(e).some((x) => x.startsWith("st ") || x.startsWith("cid "));

/** "15.7", "344": readings as Air control wrote them (one decimal below 100). */
const reading = (x: number) => (Number.isInteger(x) || Math.abs(x) >= 100 ? String(Math.round(x)) : String(Math.round(x * 10) / 10));
/** "16" in a summary: whole numbers from 10 on. */
const peak = (x: number) => (Math.abs(x) >= 10 ? String(Math.round(x)) : String(Math.round(x * 10) / 10));
/** "0.1 s", "6 s", "13 min", "1 h 4 min" */
export function gap(ms: number): string {
  if (ms < 1000) return `${Math.max(0.1, Math.round(ms / 100) / 10)} s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  return duration(ms);
}
/** "Low" from "Manual · Low speed"; "Auto" from "Auto · Sleep speed"; a plain state as written. */
const short = (state: string) => {
  const a = parseActivity(state);
  if (!a) return state;
  return a.mode === "Auto" ? "Auto" : a.speed.replace(/ speed$/, "");
};
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
const cap1 = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** "12:11:04 AM" */
export const clockS = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
/** "12:11:04.155 AM" */
export const clockMs = (ms: number) => clockS(ms).replace(/(:\d{2})(?!.*:\d{2})/, `$1.${String(Math.floor(ms) % 1000).padStart(3, "0")}`);

/** What VoiceOver hears for a line: no symbols, units in words. */
export function say(x: string): string {
  return x
    .replace(/ · /g, ", ")
    .replace(/ → /g, " to ")
    .replace(/–/g, " to ")
    .replace(/µg\/m³/g, "micrograms per cubic metre")
    .replace(/[\s\u00a0]*≥[\s\u00a0]*/g, " at or above ")
    .replace(/[\s\u00a0]+<[\s\u00a0]+/g, " below ")
    .replace(/₂/g, "2")
    .replace(/\b(\d+(?:\.\d+)?) s\b/g, (_, n: string) => `${n} ${n === "1" ? "second" : "seconds"}`)
    .replace(/\b(\d+) min\b/g, (_, n: string) => `${n} ${n === "1" ? "minute" : "minutes"}`)
    .replace(/\b(\d+) h\b/g, (_, n: string) => `${n} ${n === "1" ? "hour" : "hours"}`);
}

const metaBy = (metaOf: MetaOf) => (source?: string) => metaOf({ kind: "chg", entry: { kind: "chg", time: 0, from: "", to: "", why: "", source } });

/** Every air rise on one monitor room, from the logs of that room (the first room on a monitor carries its rows). */
function airOf(entries: Entry[], room: string, meta: (s?: string) => Meta, now: number): Air[] {
  const by = new Map<string, Air>();
  for (const o of entries) {
    if (o.kind !== "obs" || !FOLLOWED.includes(o.what) || meta(o.source).room !== room) continue;
    const key = `${o.what}|${o.since ?? o.time}`;
    const a = by.get(key) ?? { what: o.what, room, open: o.since ?? o.time };
    if (o.dir === "down") a.down = o;
    else a.up = o;
    by.set(key, a);
  }
  const out = [...by.values()];
  for (const a of out) {
    if (a.down) a.close = a.down.time;
    else if (a.up && a.up.time + AIR_OPEN_MS <= now) a.close = a.up.time + AIR_OPEN_MS;
  }
  return out.sort((x, y) => x.open - y.open);
}

/**
 * Every story in the loaded logs. `entries`: all parsed rows (oldest first); `items`: pairEntries(entries) (its
 * command verdicts are the list's, so the sheet and the list agree); `windowStart`: the loaded window's start (ms).
 */
export function buildStories(entries: Entry[], items: Item[], metaOf: MetaOf, now: number, windowStart?: number, opts: { only?: (source: string) => boolean; days?: number } = {}): Story[] {
  const meta = metaBy(metaOf);
  const stories: Story[] = [];
  const sources = [...new Set(entries.map((e) => e.source ?? ""))].filter((x) => !opts.only || opts.only(x));
  const maps = cmdMaps(items);
  for (const src of sources) {
    const source = src || undefined;
    const m = meta(source);
    const P = entries.filter((e) => (e.source ?? "") === src && e.kind !== "obs").sort((a, b) => a.time - b.time);
    if (!(m.type === "purifier" || (m.type === "" && P.some((e) => e.kind === "cmd")))) continue;
    const monitor = m.monitor || m.room;
    const air = airOf(entries, monitor, meta, now);
    const cmds = P.filter((e): e is Cmd => e.kind === "cmd");
    const echo = (c: Chg) => isEcho(c, cmds.find((e) => c.time >= e.time && c.time - e.time <= ECHO_MS));
    // a person: someone in Home Assistant; at the unit or in the Winix app only when no command of ours is settling
    // (a purifier dropping back to Low seconds after our High is a command not applied, not a person)
    const person = (c: Chg) => {
      const k = causeOf(c).kind;
      if (k === "person") return true;
      return (k === "unit" || k === "outside") && !cmds.some((e) => c.time >= e.time && c.time - e.time <= VERDICT_MS);
    };
    const trigger = (e: Entry) =>
      ((e.kind === "cmd" || e.kind === "plan") && away(e) && !(e.kind === "plan" && e.d?.held === "satisfied")) ||
      (e.kind === "chg" && person(e) && !isAutoState(e.to) && e.to !== "Off" && e.to !== "Offline") ||
      // the loaded window starts mid-story: the purifier is away from Auto at the window's start
      (e.kind === "chg" && windowStart !== undefined && e.time <= windowStart + 1000 && !!parseActivity(e.to) && !isAutoState(e.to));

    // `resumed`: a pause's story (#50) has reached its resume
    type Cur = { trigger: Entry; start: number; members: Entry[]; inAuto?: number; echoAuto?: number; resumed?: boolean };
    const pausing = (c: Cur) => c.trigger.kind === "cmd" && c.trigger.why === "pause";
    let cur: Cur | undefined;
    const startOf = (t: number) => Math.min(t, ...air.filter((a) => a.open <= t && (a.close ?? Infinity) >= t).map((a) => a.open));
    // when the story is over by `t`: back in Auto (a report; an unanswered echo after 6 min) and no air rise open
    const over = (c: Cur, t: number): { at: number; why: Story["ended"] } | undefined => {
      const auto = c.inAuto ?? (c.echoAuto !== undefined && t - c.echoAuto > VERDICT_MS ? c.echoAuto : undefined);
      if (auto !== undefined) {
        let end: number | undefined = auto;
        for (let changed = true; changed && end !== undefined; ) {
          changed = false;
          for (const a of air) {
            if (end === undefined || a.open > end || (a.close !== undefined && a.close <= end)) continue;
            end = a.close; // undefined: still open
            changed = true;
          }
        }
        if (end !== undefined && end - c.start <= CAP_MS && end < t) return { at: end, why: "auto" };
      }
      if (t - c.start > CAP_MS) return { at: c.start + CAP_MS, why: "cap" };
      return undefined;
    };
    const close = (c: Cur, end: number | undefined, why: Story["ended"]) => {
      stories.push(finish(c, end, why));
      cur = undefined;
    };
    const finish = (c: Cur, end: number | undefined, why: Story["ended"]): Story => {
      const until = end ?? now;
      const inAir = air.filter((a) => a.open <= until && (a.close ?? Infinity) >= c.start);
      const start = Math.min(c.start, ...inAir.map((a) => a.open));
      const cut = windowStart !== undefined && (start < windowStart || c.members.some((e) => e.time <= windowStart + 1000));
      const starts = P.filter((e): e is Start => e.kind === "start" && e.time <= start);
      const ver = starts.length ? { at: starts[starts.length - 1]!.time, v: Object.assign({}, ...starts.map((s) => s.v)) as Record<string, string> } : undefined;
      const s: Story = {
        source: src, meta: m, monitor, start, end, ended: why, backInAuto: c.inAuto ?? c.echoAuto, members: c.members, air: inAir, cut, windowStart,
        days: opts.days ?? (windowStart !== undefined ? Math.round((now - windowStart) / 86400e3) : undefined), steps: [],
        mixed: c.members.some(hasIds), versions: ver,
      };
      s.steps = stepsOf(s, maps, P, echo, person, now);
      // the room's windows (window buttons, #43): their recorded changes during the story are steps
      const wins = windowSteps(entries, meta, s, now);
      s.steps = [...s.steps, ...wins.steps].sort((a, b) => a.t - b.t);
      s.windowGap = wins.gap;
      // #50: the purifier's pause and resume (its control mode rows) are steps; the time between is said once
      const modes = (P as Entry[]).filter((e): e is Extract<Entry, { kind: "mode" }> => e.kind === "mode" && e.time >= start - 60_000 && e.time <= until);
      for (const e of modes) {
        const title =
          e.why === "pause" ? "Off, paused" : e.why === "resume" ? `Back to automatic: ${CONTROL[e.to] ?? e.to}` : e.why === "undo"
              ? `Undone: ${e.to === "off" ? "off, paused" : "back to automatic"}`
              : e.why === "not_resumed"
                ? "Back to automatic didn't finish"
                : `Automatic control: ${CONTROL[e.to] ?? e.to}${e.why === "elsewhere" ? ", pause ended" : ""}`;
        s.steps.push({ t: e.time, kind: "person", name: title, what: m.device || "Purifier", notes: [winWho(e)], records: [{ e, label: title }] });
      }
      s.steps.sort((a, b) => a.t - b.t);
      const p = modes.find((e) => e.why === "pause");
      const r = p && modes.find((e) => (e.why === "resume" || e.why === "elsewhere" || (e.why === "undo" && e.to !== "off")) && e.time > p.time);
      if (p) {
        s.pauseGap = (r?.time ?? until) - p.time;
        s.pauseBack = r?.time;
      }
      return s;
    };
    for (const e of P) {
      // a resume (or the Undo of the pause) ends the pause; what follows is the usual run back to Auto
      // (a change elsewhere ends it too; a resume that didn't finish doesn't: still paused)
      if (cur && e.kind === "mode" && (e.why === "resume" || e.why === "elsewhere" || (e.why === "undo" && e.to !== "off"))) {
        cur.resumed = true;
        // already back in Auto (the resume waits for it), or never turned off (an undone pause): it ends here
        const last = [...cur.members].reverse().find((x): x is Extract<Entry, { kind: "chg" }> => x.kind === "chg");
        if (!last || isAutoState(last.to)) {
          cur.members.push(e);
          close(cur, e.time, "auto");
          continue;
        }
      }
      // a new pause after a resume is a new story (an undone pause may leave the unit as it was: no run back to Auto)
      if (cur?.resumed && e.kind === "mode" && e.why === "pause") close(cur, e.time - 1, "person");
      if (cur) {
        const x = over(cur, e.time);
        if (x) close(cur, x.at, x.why);
      }
      if (!cur) {
        if (trigger(e)) cur = { trigger: e, start: startOf(e.time), members: [e] };
        continue;
      }
      cur.members.push(e);
      if ((e.kind === "cmd" || e.kind === "plan") && away(e)) cur.inAuto = cur.echoAuto = undefined;
      if (e.kind === "conf" && isAutoState(e.to)) cur.inAuto ??= e.time;
      if (e.kind !== "chg") continue;
      // #50: during a pause a unit press is a step ("Paused, but on"), not the end; a pause switches the purifier
      // off on purpose, and Auto during it (a unit press) isn't the end either: its story runs on to the resume
      const inPause = pausing(cur) && !cur.resumed;
      if (person(e) && !inPause) {
        close(cur, e.time, "person");
        if (trigger(e)) cur = { trigger: e, start: e.time, members: [e] }; // what follows is a new story
        continue;
      }
      if (e.to === "Offline") { close(cur, e.time, "offline"); continue; }
      if (e.to === "Off" && !pausing(cur)) { close(cur, e.time, "off"); continue; }
      if (isAutoState(e.to) && inPause) continue;
      if (isAutoState(e.to)) {
        if (echo(e)) cur.echoAuto ??= e.time;
        else cur.inAuto ??= e.time;
      } else cur.inAuto = cur.echoAuto = undefined;
    }
    if (cur) {
      const x = over(cur, now);
      close(cur, x?.at, x?.why);
    }
  }
  return stories;
}

/** The steps of one story, oldest first (Details: the rows behind each). */
type CmdMaps = { itemOf: Map<Entry, CmdItem>; repeatOf: Map<Entry, { item: CmdItem; k: number }> };
/** Each command's list item, and each resend's first send (built once per build). */
function cmdMaps(items: Item[]): CmdMaps {
  const itemOf = new Map<Entry, CmdItem>();
  const repeatOf = new Map<Entry, { item: CmdItem; k: number }>();
  for (const i of items) {
    if (i.kind !== "cmd") continue;
    itemOf.set(i.entry, i);
    i.repeats.forEach((r, k) => repeatOf.set(r, { item: i, k }));
  }
  return { itemOf, repeatOf };
}

function stepsOf(s: Story, { itemOf, repeatOf }: CmdMaps, P: Entry[], echo: (c: Chg) => boolean, person: (c: Chg) => boolean, now: number): Step[] {
  const steps: Step[] = [];
  const used = new Set<Entry>();
  const shared = s.monitor !== s.meta.room && !!s.meta.room;
  const room = s.meta.room;
  // the air: a rise sits where it began, said once when it was noticed; its return counts only from the rise
  for (const a of s.air) {
    const label = readingLabel(a.what);
    const unit = readingUnit(a.what);
    const nums = (from: number, to: number) => `${label} ${reading(from)} → ${reading(to)}${unit ? " " + unit : ""}`;
    const where = shared ? `In the ${s.monitor}, the ${room}'s monitor` : "";
    if (a.up) {
      const noticed = a.up.since !== undefined ? `noticed at ${clockS(a.up.time)}` : "";
      steps.push({ t: a.open, kind: "air", name: "Air rose", what: nums(a.up.from, a.up.to), notes: [cap1([where, noticed].filter(Boolean).join(" · "))].filter(Boolean), records: [{ e: a.up, label: "Air rose" }] });
    }
    if (a.down && (s.end === undefined || a.down.time <= s.end)) {
      const after = `${duration(a.down.time - a.open)} after it rose`;
      steps.push({ t: a.down.time, kind: "air", name: "Air back down", what: nums(a.down.from, a.down.to), notes: [cap1([shared ? `In the ${s.monitor}` : "", after].filter(Boolean).join(" · "))], records: [{ e: a.down, label: "Air back down" }] });
    }
  }
  let lastV: Record<string, string> | undefined = s.versions?.v;
  for (const e of s.members) {
    if (used.has(e)) continue;
    used.add(e);
    if (s.windowStart !== undefined && e.time <= s.windowStart + 1000 && (e.kind === "chg" || e.kind === "cmd" || e.kind === "plan")) {
      // Home Assistant dates the value a log had when the loaded window begins to that moment: not when it happened
      const what =
        e.kind === "chg" ? `Purifier already on ${e.to}`
        : e.kind === "cmd" ? `Command already sent: ${askText(e)}`
        : `${byText({ ...e, d: { ...e.d, mode: undefined } })} had already chosen ${askText(e)}${shadow(e) ? ", shadow mode" : ""}`;
      const it = e.kind === "cmd" ? itemOf.get(e) : undefined;
      for (const c of it ? [...it.between, ...(it.result ? [it.result] : []), ...(it.conf ? [it.conf] : [])] : []) used.add(c);
      steps.push({ t: e.time, kind: "device", name: "Before these records", what, notes: [`The loaded ${s.days ?? 10} days begin here`], records: [{ e, label: "Before these records" }] });
      continue;
    }
    if (e.kind === "plan") {
      const ask = askText(e);
      const why = reasonText(e);
      const who = byText({ ...e, d: { ...e.d, mode: undefined } });
      if (shadow(e)) {
        steps.push({
          t: e.time, kind: "plan", name: "", quiet: true, what: `${who} would have chosen ${ask}`, notes: [["Not sent, shadow mode", why].filter(Boolean).join(" · ")],
          spoken: `${clockS(e.time)}. Not sent: ${who} would have chosen ${ask}, shadow mode.${why ? ` ${say(why)}.` : ""}`, records: [{ e, label: `${who} would have chosen ${ask}` }],
        });
      } else if (heldText(e.d ?? {})) {
        steps.push({ t: e.time, kind: "plan", name: "", quiet: true, what: `Not sent: ${ask}`, notes: [[cap1(heldText(e.d ?? {})), why].filter(Boolean).join(" · ")], records: [{ e, label: `${who}: not sent` }] });
      } else if (e.d?.held !== "satisfied") {
        steps.push({ t: e.time, kind: "plan", name: `${who} chose`, what: [ask, why].filter(Boolean).join(" · "), notes: [], records: [{ e, label: `${who} chose` }] });
      }
      continue;
    }
    if (e.kind === "cmd") {
      steps.push(...cmdSteps(e, itemOf.get(e), repeatOf.get(e), steps, P, used, echo, now));
      continue;
    }
    if (e.kind === "chg") {
      const cause = causeOf(e).text;
      if (person(e)) {
        const ends = s.ended === "person" && e.time === s.end;
        steps.push({ t: e.time, kind: "person", name: "Person changed", what: diffActivity(e.from, e.to), notes: [cause, ends ? "The story ends here; Air control's next step starts a new one" : ""].filter(Boolean), records: [{ e, label: "Person changed" }] });
      } else if (e.to === "Offline" || e.to === "Off") {
        steps.push({ t: e.time, kind: "device", name: "Purifier", what: e.to === "Off" ? "Turned off" : "Went offline", notes: [cause].filter(Boolean), records: [{ e, label: "Purifier" }] });
      } else if (echo(e)) {
        steps.push({ t: e.time, kind: "report", name: "", quiet: true, what: `Home Assistant showed ${short(e.to)}`, notes: ["Its own display, not a report from the purifier"], records: [{ e, label: "Home Assistant's display" }] });
      } else if (causeOf(e).kind === "auto") {
        steps.push({ t: e.time, kind: "auto", name: "", quiet: true, what: e.to, notes: ["Winix Auto"], spoken: `${clockS(e.time)}. Purifier reported: ${say(e.to)}. Winix Auto.`, records: [{ e, label: "Purifier reported (Winix Auto)" }] });
      } else {
        steps.push({ t: e.time, kind: "report", name: "Purifier reported", what: e.to, notes: [cause].filter(Boolean), records: [{ e, label: "Purifier reported" }] });
      }
      continue;
    }
    if (e.kind === "start") {
      // a version change during the story is a step
      const changed = Object.entries(e.v).filter(([k, v]) => lastV && lastV[k] !== undefined && lastV[k] !== v);
      lastV = { ...(lastV ?? {}), ...e.v };
      if (changed.length) steps.push({ t: e.time, kind: "version", name: "Updated", what: changed.map(([k, v]) => `${COMPONENT[k] ?? k} ${v}`).join(" · "), notes: [], records: [{ e, label: "Updated" }] });
    }
  }
  steps.sort((a, b) => a.t - b.t);
  // gaps say what they follow ("13 min after the air rose", "0.1 s after Air control's decision")
  for (const [k, st] of steps.entries()) {
    if (!st.gapFrom) continue;
    const prev = steps.slice(0, k).reverse().find((p) => ["air", "plan", "cmd", "report", "auto", "person", "device", "window"].includes(p.kind));
    const g = prev ? `${gap(st.t - prev.t)} after ${follows(prev)}` : "";
    st.notes[0] = [st.by, g].filter(Boolean).join(" · ");
    if (!st.notes[0]) st.notes.shift();
  }
  // in a story where some rows carry ids, the steps without them say how they were placed
  if (s.mixed)
    for (const st of steps)
      if (!["air", "verdict", "servers", "version"].includes(st.kind) && st.records.length && !st.records.some((r) => hasIds(r.e))) {
        if (st.notes.length) st.notes[0] = `${st.notes[0]} · linked by time`;
        else st.notes.push("Linked by time");
      }
  return steps;
}

const COMPONENT: Record<string, string> = { ha: "Home Assistant", air_control: "Air control", winix: "Winix", card: "This card", swipe: "Swipe navigation", generator: "Generator" };

type Win = Extract<Entry, { kind: "win" }>;
/** The story's room's windows: each recorded change during the story a step; a found one says its time isn't known. */
function windowSteps(entries: Entry[], meta: (s?: string) => Meta, s: Story, now: number): { steps: Step[]; gap: boolean } {
  const rooms = new Set([s.meta.room, s.monitor].filter(Boolean));
  const end = s.end ?? now;
  const steps: Step[] = [];
  let gap = false;
  const bySource = new Map<string, Win[]>();
  for (const e of entries) if (e.kind === "win" && meta(e.source).type === "window" && rooms.has(meta(e.source).room)) bySource.set(e.source ?? "", [...(bySource.get(e.source ?? "") ?? []), e]);
  for (const [src, rows] of bySource) {
    rows.sort((a, b) => a.at - b.at);
    const gone = new Set<Win>();
    for (const u of rows) if (u.how === "undo") { gone.add(u); const r = rows.find((x) => x !== u && u.of !== undefined && Math.abs(x.at - u.of) < 1); if (r) gone.add(r); }
    const standing = rows.filter((r) => !gone.has(r));
    const name = meta(src || undefined).device || "Window";
    let open: Win | undefined;
    for (const r of standing) {
      const prevOpen = open;
      open = r.to === "open" ? r : undefined;
      if (r.how === "found" && r.nb !== undefined && r.nb <= end && r.at >= s.start) gap = true;
      if (r.at < s.start || r.at > end) continue;
      const who = winWho(r);
      const found = r.how === "found";
      const step = (title: string, notes: string[]): Step => ({ t: r.at, kind: "window", name: title, what: name, notes, records: [{ e: r, label: title }] });
      if (found && r.of !== undefined) steps.push(step(`Window already ${r.to}`, [`Before ${clockS(r.of)}, time not known · ${who}`]));
      else if (found && r.to === "open") steps.push(step("Window found open", [`${r.nb !== undefined ? `Opened after ${clock(r.nb)}, time not known` : "Opening time not known"} · ${who}`]));
      else if (found) steps.push(step("Window found closed", [`Closing time not known · ${who}`]));
      else if (r.to === "open") steps.push(step("Window opened", [who]));
      else {
        const from = prevOpen ? (prevOpen.how === "found" && prevOpen.of !== undefined ? prevOpen.of : prevOpen.at) : undefined;
        steps.push(step("Window closed", [[from !== undefined ? `Open ${prevOpen!.how === "found" ? "at least " : ""}${duration(r.at - from)}` : "", who].filter(Boolean).join(" · ")]));
      }
    }
  }
  return { steps, gap };
}

/** What a gap follows, in words. */
function follows(p: Step): string {
  if (p.kind === "air") return p.name === "Air rose" ? "the air rose" : "the air went back down";
  if (p.kind === "plan") return p.quiet ? (p.what.startsWith("Not sent") ? "Air control's decision not to send" : "Air control's shadow plan") : "Air control's decision";
  if (p.kind === "cmd") return "the command before";
  if (p.kind === "person") return "the person's change";
  if (p.kind === "window") return p.name === "Window opened" ? "the window opened" : p.name === "Window closed" ? "the window closed" : "the window's record";
  if (p.kind === "device") return "the purifier's report";
  return "the purifier's report";
}

/** A command's steps: the command (with its echo and servers lines), the purifier's answer, and its verdict. */
function cmdSteps(e: Cmd, item: CmdItem | undefined, rep: { item: CmdItem; k: number } | undefined, prior: Step[], P: Entry[], used: Set<Entry>, echo: (c: Chg) => boolean, now: number): Step[] {
  const out: Step[] = [];
  const ask = askText(e);
  const why = reasonText(e);
  const by = byText(e);
  const n = typeof e.d?.n === "number" ? e.d.n : rep ? rep.k + 2 : 1;
  // the decision just before it, linked: the command needn't repeat its reason
  const decided = prior.some((p) => p.kind === "plan" && !p.quiet && e.time - p.t >= 0 && e.time - p.t <= 120_000 && p.what.startsWith(ask));
  const cmd: Step = {
    t: e.time, kind: "cmd", name: "Command sent", what: n >= 2 ? `Resent: ${ask}, ${ordinal(n)} try` : decided ? ask : [ask, why].filter(Boolean).join(" · "),
    notes: [""], gapFrom: true, by, records: [{ e, label: n >= 2 ? "Command sent again" : "Command sent" }],
  };
  out.push(cmd);
  // Winix's servers (a trace row per command, joined by cid): a grey line when fine, its own step when not
  const cid = typeof e.d?.cid === "string" ? e.d.cid : "";
  const trc = cid ? P.find((x): x is Trc => x.kind === "trc" && x.cid === cid) : undefined;
  if (trc) {
    used.add(trc);
    const d = trc.d;
    const req = typeof d.req === "number" ? d.req : 0;
    const ok = typeof d.ok === "number" ? d.ok : 0;
    const ms = typeof d.ms === "number" ? d.ms : 0;
    const reqs = `${req} ${req === 1 ? "request" : "requests"}`;
    const secs = (x: number) => (x < 10_000 ? `${Math.round(x / 100) / 10} s` : gap(x)); // the servers' time: one decimal
    const got = typeof d.got === "string" && d.got ? short(cap1(d.got.split("/").pop() ?? "")) : "";
    const rec = [{ e: trc as Entry, label: "Winix's servers" }];
    if (d.none === 1 || req === 0) out.push({ t: trc.time, kind: "servers", name: "Winix's servers", what: "No record within 7 min", notes: ["Air control found no trace of this command"], records: rec });
    else if (typeof d.err === "string" && d.err) out.push({ t: e.time + ms, kind: "servers", name: "Winix's servers", what: `Failed: ${d.err === "timeout" ? "no answer in time" : d.err === "http_5xx" ? "server error" : d.err}`, notes: [`${reqs}, ${ok} accepted`], records: rec });
    else if (ms > SLOW_MS) out.push({ t: e.time + ms, kind: "servers", name: "Winix's servers", what: `Slow: accepted after ${secs(ms)}`, notes: [[ok === req ? `${reqs}, all accepted` : `${reqs}, ${ok} accepted`, got ? `then reported ${got}` : ""].filter(Boolean).join(" · ")], records: rec });
    else cmd.notes.push(`Winix's servers accepted ${reqs} in ${secs(ms)}`);
  }
  const it = item ?? rep?.item;
  if (!item) return out; // a resend: its answer belongs to the first send's verdict
  const seen = [...it!.between, ...(it!.result ? [it!.result] : [])];
  const echoes = seen.filter((c) => echo(c));
  for (const c of echoes) {
    used.add(c);
    cmd.records.push({ e: c, label: `Home Assistant showed ${short(c.to)}` });
  }
  if (echoes.length) cmd.notes.push(`Home Assistant showed ${ask} at once`);
  let said = false;
  // a resend (Air control after a "not applied", or the same request again while the first settled): the reports
  // before it answer the first send, so a report of another state there is that send's "not applied"
  const resent = it!.repeats.length ? it!.repeats[0]!.time : undefined;
  for (const c of seen.filter((x) => !echo(x))) {
    used.add(c);
    const cause = causeOf(c).text;
    const last = [...it!.repeats].reverse().find((r) => r.time <= c.time);
    const after = last ? `${gap(c.time - last.time)} after the resend` : `${gap(c.time - e.time)} after the command`;
    if (c === it!.result) {
      out.push({ t: c.time, kind: "report", name: "Purifier reported", what: c.to, notes: [[`${ask} applied, ${after}`, cause].filter(Boolean).join(" · ")], records: [{ e: c, label: "Purifier reported" }] });
    } else if (!said && (it!.status === "not-applied" || (resent !== undefined && c.time < resent)) && !fulfils(e, c.to)) {
      said = true;
      out.push({
        t: c.time, kind: "report", name: "Purifier reported", what: `Not applied: ${ask}, reported ${short(c.to)}`, notes: [[after, cause].filter(Boolean).join(" · ")],
        spoken: `${clockS(c.time)}. Not applied: ${ask}. The purifier reported ${short(c.to)}, ${say(after)}${cause ? `, ${cause}` : ""}.`, records: [{ e: c, label: "Purifier reported" }],
      });
    } else out.push({ t: c.time, kind: "report", name: "Purifier reported", what: c.to, notes: [[after, cause].filter(Boolean).join(" · ")], records: [{ e: c, label: "Purifier reported" }] });
  }
  if (it!.conf) {
    // the purifier's own report confirmed the state Home Assistant assumed (a `conf` row)
    const c = it!.conf;
    used.add(c);
    const last = [...it!.repeats].reverse().find((r) => r.time <= c.time);
    const after = last ? `${gap(c.time - last.time)} after the resend` : `${gap(c.time - e.time)} after the command`;
    out.push({ t: c.time, kind: "report", name: "Purifier confirmed", what: ask, notes: [`Applied, confirmed ${after}`], records: [{ e: c, label: "Purifier confirmed" }] });
  }
  const sends = [e, ...it!.repeats];
  const lastSend = sends[sends.length - 1]!;
  const next = P.find((x): x is Cmd => x.kind === "cmd" && x.time > lastSend.time && !sends.includes(x));
  const cut = !!next && next.time < lastSend.time + VERDICT_MS; // the window ended at the next command
  const until = cut ? next!.time - 1 : lastSend.time + VERDICT_MS;
  const nothing = cut ? "Nothing from the purifier before the next command" : `Nothing from the purifier within 6 min of the ${it!.repeats.length ? "resend" : "command"}`;
  const reported = seen.some((c) => !echo(c));
  if (!reported && (it!.status === "not-applied" || it!.status === "not-confirmed")) {
    const flag = it!.status === "not-applied" ? "Not applied" : "Not confirmed";
    out.push({ t: until, kind: "verdict", name: "No report", quiet: it!.status === "not-confirmed", what: `${flag}: ${ask}`, notes: [nothing], spoken: `${clockS(until)}. ${flag}: ${ask}. ${say(nothing)}.`, records: [] });
  }
  if (it!.status === "waiting") out.push({ t: Math.min(now, until), kind: "verdict", name: "No report yet", what: `Waiting: ${ask}`, notes: ["Winix reports about every 5 min"], spoken: `Waiting: ${ask}. No report yet; Winix reports about every 5 minutes.`, records: [] });
  return out;
}

/** The story a tapped row belongs to (a command, change or plan of that purifier; an air row of its monitor). */
export function storyFor(i: Item, stories: Story[]): Story | undefined {
  const own = (e: Entry) => stories.find((s) => s.members.includes(e));
  if (i.kind === "obs") {
    const inIt = (s: Story) => s.air.some((a) => a.up === i.entry || a.down === i.entry);
    return stories.find((s) => inIt(s) && s.source === (i.entry.source ?? "")) ?? stories.find(inIt);
  }
  if (i.kind === "run") return i.members.map(own).find(Boolean);
  // a pause or resume row (#50): the story it is a step of
  if (i.kind === "mode") return own(i.entry) ?? stories.find((s) => s.steps.some((st) => st.records.some((r) => r.e === i.entry)));
  return own(i.entry);
}

// ---------- the sheet ----------

/** The story's status, first: "Ended after 30 min: PM2.5 rose to 16, High not applied, air back down at 12:39 AM". */
export function storySummary(s: Story, items: Item[], now: number): string {
  // #50: a pause's story: how long, and when it went back
  if (s.pauseGap !== undefined) {
    return s.pauseBack !== undefined ? `Paused ${duration(s.pauseGap)} · back to automatic ${clock(s.pauseBack)}` : `Paused ${duration(s.pauseGap)} so far`;
  }
  const parts: [number, string][] = [];
  for (const a of s.air) {
    const top = a.up ? a.up.to : a.down ? a.down.from : undefined;
    if (top !== undefined) parts.push([a.open, `${readingLabel(a.what)} rose to ${peak(top)}${s.monitor !== s.meta.room && s.meta.room ? ` in the ${s.monitor}` : ""}`]);
  }
  const verdicts = new Map<string, { t: number; n: number; text: string }>();
  for (const i of items) {
    if (i.kind !== "cmd" || !s.members.includes(i.entry)) continue;
    const ask = askText(i.entry);
    const w = i.status === "not-applied" ? "not applied" : i.status === "not-confirmed" ? "not confirmed" : i.status === "waiting" ? "waiting for the purifier" : "";
    if (!w) continue;
    const k = `${ask}|${w}`;
    const v = verdicts.get(k) ?? { t: i.entry.time, n: 0, text: `${ask} ${w}` };
    v.n++;
    verdicts.set(k, v);
  }
  for (const v of verdicts.values()) parts.push([v.t, v.n === 1 ? v.text : `${v.text} ${v.n === 2 ? "twice" : `${v.n} times`}`]);
  if (s.ended === "auto" && s.backInAuto !== undefined) parts.push([s.backInAuto, `back in Auto at ${clock(s.backInAuto)}`]);
  const downs = s.air.filter((a) => a.down && (s.end === undefined || a.down.time <= s.end)).map((a) => a.down!.time);
  if (downs.length) parts.push([Math.max(...downs), `air back down at ${clock(Math.max(...downs))}`]);
  parts.sort((a, b) => a[0] - b[0]);
  const body = parts.map((p) => p[1]).join(", ");
  const len = duration((s.end ?? now) - s.start);
  if (s.ended === "person") return `Ended after ${len}: a person took over at ${clock(s.end!)}${body ? `. ${cap1(body)}` : ""}`;
  if (s.ended === "offline" || s.ended === "off") return `Ended after ${len}: the purifier ${s.ended === "off" ? "was switched off" : "went offline"} at ${clock(s.end!)}${body ? `. ${cap1(body)}` : ""}`;
  if (s.ended === "cap") return `Still going after 12 h${body ? `: ${body}` : ""}`;
  if (s.ended === "auto") return `Ended after ${len}${body ? `: ${body}` : ""}`;
  const last = [...s.members].reverse().find((e): e is Chg => e.kind === "chg");
  const state = last ? (isAutoState(last.to) ? "purifier in Auto" : parseActivity(last.to) ? `purifier on ${short(last.to)}` : `purifier ${lower(last.to)}`) : "";
  return `Still going after ${len}${body || state ? `: ${[body, state].filter(Boolean).join(", ")}` : ""}`;
}

export const storyCss = `
  .story { container: story / inline-size; }
  .story .shh { border-bottom: 0; align-items: flex-start; }
  .story .shh h2 { padding-top: 10px; }
  .story .shb { position: relative; }
  .story .stm { position: sticky; top: 0; z-index: 2; margin: 0 -16px; padding: 0 16px 12px; background: var(--card-background-color);
                border-bottom: 1px solid var(--divider-color); }
  .story .stm .shsub { padding-top: 0; }
  .story .stn { margin: 0; padding: 12px 0 2px; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .story .stn + .stn { padding-top: 4px; }
  .story ol.st { list-style: none; margin: 0; padding: 4px 0 8px; }
  .story ol.st li { position: relative; display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 0 12px; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .story ol.st li:first-child { border-top: 0; }
  .story ol.st li[hidden] { display: none; }
  .story .rt { font-size: 14px; line-height: 22px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .story .rb { display: flex; flex-direction: column; min-width: 0; }
  .story .rk { font-size: 14px; line-height: 22px; font-weight: 600; }
  .story .rx { font-size: 16px; line-height: 22px; overflow-wrap: break-word; }
  .story .rn { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: break-word; }
  .story .nb { white-space: nowrap; }
  /* quiet steps (a shadow plan, Winix Auto, not confirmed): smaller and grey, still in words */
  .story li.q { padding: 8px 0; }
  .story li.q .rx { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .story li.q .rt { line-height: 20px; }
  /* the tapped step: the words "This row", repeated by a bar in the gutter */
  .story li.here::before { content: ""; position: absolute; left: -12px; top: 8px; bottom: 8px; width: 4px; border-radius: 2px; background: var(--primary-text-color); }
  .story li.here .rt { color: var(--primary-text-color); font-weight: 600; }
  .story .more, .story .dt { font: inherit; color: var(--primary-text-color); cursor: pointer; }
  .story .more { align-self: flex-start; margin-top: 6px; min-height: 44px; padding: 0 14px; border: 0; border-radius: 22px; font-size: 15px; font-weight: 600;
                 background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); }
  .story .more:focus-visible, .story .dt:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  /* Details: a full-width disclosure, closed */
  .story .dt { display: flex; width: 100%; min-height: 48px; align-items: center; justify-content: space-between; gap: 8px; padding: 0; border: 0;
               border-top: 1px solid var(--divider-color); background: none; font-size: 16px; font-weight: 600; text-align: left; }
  .story .dt ha-icon { --mdc-icon-size: 22px; color: var(--secondary-text-color); }
  .story .dts { padding: 0 0 8px; }
  .story .ver { display: flex; flex-direction: column; margin: 0 0 8px; }
  .story .vk, .story .rh { font-size: 14px; line-height: 20px; font-weight: 600; }
  .story .vv { font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .story .raw { display: flex; flex-direction: column; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .story .ri { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .story .rj { display: block; margin-top: 6px; padding: 8px 10px; border-radius: 8px; background: rgba(var(--rgb-primary-text-color, 95,99,104), .06);
               font: 13px/19px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--primary-text-color); white-space: pre-wrap; overflow-wrap: anywhere;
               -webkit-user-select: text; user-select: text; }
  /* large text (a narrow sheet in CSS pixels): the time goes above each step, and only the title stays pinned */
  @container story (max-width: 300px) {
    .story ol.st li { grid-template-columns: minmax(0, 1fr); }
    .story .stm { position: static; margin: 0; padding: 8px 0 4px; border-bottom: 0; }
    .story .shh { border-bottom: 1px solid var(--divider-color); flex-wrap: wrap; }
  }
`;

const NB = " ";
/** Separators stay at line ends; a limit or a reading keeps its number and unit together ("WHO 15", "15.7 µg/m³"). */
const dots = (x: string) =>
  esc(x)
    .replace(/ · /g, `${NB}· `)
    .replace(/\b(WHO|EU|UBA) (\d)/g, `$1${NB}$2`)
    .replace(/(\d) (µg\/m³|s\b|min\b|h\b|AM\b|PM\b)/g, `$1${NB}$2`)
    .replace(/\b(usual|at) (\d|once)/g, `$1${NB}$2`)
    .replace(/(\d{1,2}:\d{2}–\d{1,2}:\d{2}(?:\u00a0[AP]M)?)/g, `<span class="nb">$1</span>`); // "3:25–3:40 AM" on one line

const FOLD_MIN = 3;

/**
 * The sheet for a tapped row's story. Title: the tapped row's status (as in the list); pinned under it the place and
 * the story's own status; the steps oldest first; Details closed. Read-only: the only buttons show more records.
 */
export function renderStorySheet(s: Story, i: Item, items: Item[], now: number, days = 10): string {
  const r = describe(i);
  const title = [r.flag ? `${r.flag}: ${r.what}` : r.what, r.note].filter(Boolean).join(" · ");
  const place = [placeOf(s.meta), dayHeading(r.time, now)].filter(Boolean).join(" · ");
  const summary = storySummary(s, items, now);
  const tapped = new Set<Entry>(i.kind === "run" ? i.members : [i.entry]);
  const steps = s.steps;
  const here = steps.findIndex((st) => st.records.some((x) => tapped.has(x.e)));
  // runs of 3+ Winix Auto changes fold into one line; the first, tapped and last steps never fold
  const fold: number[] = steps.map(() => -1);
  let g = 0;
  for (let k = 0; k < steps.length; ) {
    let j = k;
    while (j < steps.length && steps[j]!.kind === "auto" && j !== 0 && j !== steps.length - 1 && j !== here) j++;
    if (j - k >= FOLD_MIN) {
      for (let x = k; x < j; x++) fold[x] = g;
      g++;
    }
    k = Math.max(j, k + 1);
  }
  const li = (st: Step, k: number) => {
    const quiet = st.quiet ? "q" : "";
    const isHere = k === here;
    const head = st.name
      ? `<span class="rk">${dots(st.name)}${isHere ? `<span>${NB}· This row</span>` : ""}</span>`
      : isHere ? `<span class="rk">This row</span>` : "";
    const lead = /^(Not applied|Not confirmed|Not sent|Slow|Failed|Waiting):/.test(st.what);
    const said = st.spoken ?? `${clockS(st.t)}. ${say(!st.name ? st.what : lead ? `${st.what}. ${st.name}` : `${st.name}: ${st.what}`)}.${st.notes.map((n) => ` ${say(n)}.`).join("")}`;
    // the tapped step: "12:11:04 AM, this row. …" (a step's own sentence starts with its time)
    const spoken = isHere ? said.replace(/^[^.]*\. /, `${clockS(st.t)}, this row. `) : said;
    const cls = [quiet, isHere ? "here" : ""].filter(Boolean).join(" ");
    const f = fold[k]! >= 0 ? ` data-fold="${fold[k]}" hidden` : "";
    return `<li${cls ? ` class="${cls}"` : ""}${isHere ? ' aria-current="step"' : ""}${f}><span class="vh">${esc(spoken)}</span><span class="rt" aria-hidden="true">${esc(clockS(st.t))}</span><span class="rb" aria-hidden="true">${head}<span class="rx">${dots(st.what)}</span>${st.notes
      .map((n) => `<span class="rn">${dots(n)}</span>`)
      .join("")}</span></li>`;
  };
  let html = "";
  for (let k = 0; k < steps.length; k++) {
    const gid = fold[k]!;
    if (gid >= 0 && (k === 0 || fold[k - 1] !== gid)) {
      const last = steps.findLastIndex((_, x) => fold[x] === gid);
      const n = last - k + 1;
      const text = `${n} changes by Winix Auto, ${clockRange(steps[k]!.t, steps[last]!.t)}`;
      html += `<li class="q fold"><span class="rt">${esc(clockS(steps[k]!.t))}</span><span class="rb"><span class="rx">${dots(text)}</span><button class="more" data-go="fold:${gid}" data-n="${n}">Show all ${n}</button></span></li>`;
    }
    html += li(steps[k]!, k);
  }
  const top = `<div class="stm"><p class="shsub">${dots(place)}</p><p class="shwas"><span aria-hidden="true">${dots(summary)}</span><span class="vh">${esc(say(summary))}</span></p></div>`;
  const lines =
    (s.cut ? `<p class="stn">Earlier steps are older than ${days} days.</p>` : "") +
    (!s.mixed ? `<p class="stn">Linked by time, not by record.</p>` : "") +
    (s.windowGap ? `<p class="stn">A window may have been open during this: it wasn't recorded.</p>` : "") +
    (s.pauseGap !== undefined ? `<p class="stn">Automatic control paused for ${dots(duration(s.pauseGap))}: no plans or commands.</p>` : "");
  return `<div class="sh story"><div class="shh"><h2 id="sh-t" tabindex="-1">${dots(title)}</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb">${top}${lines}<ol class="st" aria-label="Steps">${html}</ol>${details(s)}</div></div>`;
}

/** Details: the versions that ran, then each step's rows as recorded (selectable), ids and time to the millisecond. */
function details(s: Story): string {
  const v = s.versions;
  const ver = v
    ? [...Object.entries(v.v).map(([k, x]) => `${COMPONENT[k] ?? k} ${x}`), `Started ${new Date(v.at).toLocaleDateString([], { month: "short", day: "numeric" })} at ${clock(v.at)}`]
    : ["Version not recorded"];
  const rows = s.steps.flatMap((st) =>
    st.records.map(({ e, label }) => {
      const ids = idsOf(e);
      const idText = ids.length ? ids.join(" · ") : e.kind === "obs" ? (s.mixed ? "No ids: air rows are joined by monitor and time" : "No ids yet") : s.mixed ? "No ids: linked by time" : "No ids yet";
      let fields = "";
      try {
        fields = Object.entries(JSON.parse(e.raw ?? "{}") as Record<string, unknown>).map(([k, x]) => `${k} ${typeof x === "object" ? JSON.stringify(x) : String(x)}`).join(", ");
      } catch {
        fields = e.raw ?? "";
      }
      const spoken = `${label}, ${clockMs(e.time)}. ${idText}. Record: ${fields}.`;
      return `<div class="raw"><span class="vh">${esc(spoken)}</span><span class="rh" aria-hidden="true">${dots(`${clockMs(e.time)} · ${label}`)}</span><span class="ri" aria-hidden="true">${dots(idText)}</span><code class="rj" aria-hidden="true">${esc(e.raw ?? "").replace(/,/g, ",<wbr>")}</code></div>`;
    }),
  );
  return `<button class="dt" data-go="details:" aria-expanded="false" aria-controls="st-dt"><span>Details</span><ha-icon icon="mdi:chevron-down"></ha-icon></button><div class="dts" id="st-dt" hidden><p class="ver"><span class="vk">Versions</span>${ver
    .map((x) => `<span class="vv">${dots(x)}</span>`)
    .join("")}</p>${rows.join("")}</div>`;
}
