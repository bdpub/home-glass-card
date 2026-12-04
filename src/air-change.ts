// Air changes: a reading that rose sharply in the last hour, as Air control reports it (data), worded here
// (presentation). Two sources, one wording:
//   the room's change sensor  sensor.<monitor>_air_change: state "none" or the main reading; attribute
//                             changes: [{reading, dir: "up", from, from_at, now, peak, peak_at, also_in, unit}]
//                             and, for 10 min after a rise returns to normal ("close the loop"; the state stays
//                             "none" when only these remain): {reading, dir: "down", from: <peak>, now: <at end>,
//                             since: <ended_at>, rose_from, rose_at, unit}. Air control drops them; the card times nothing.
//   the room's log            {"t":"obs","what":"voc","dir":"up","from":130,"to":485,"since":<s>,"also":[…],"at":<s>}
//                             and its return to normal (ISA-18.2 style), logged when the rise has decayed:
//                             {"t":"obs","what":"voc","dir":"down","from":<peak>,"to":<at end>,"since":<rise start>,"at":<end>}
// Facts in, words out: "VOC rose sharply in 2 rooms", "up from 130 since 10:54", "130 → 485 since 10:54, also in
// Living Room". Clock times, the reading's own unit, no percentages.
import { clock } from "./util";

/** The readings Air control watches, main reading first (its own ranking: pm25 > co2 > nox > voc). */
const READINGS: Record<string, { label: string; unit: string }> = {
  pm25: { label: "PM2.5", unit: "µg/m³" },
  co2: { label: "CO₂", unit: "ppm" },
  nox: { label: "NOx", unit: "" }, // Sensirion index: no unit
  voc: { label: "VOC", unit: "" },
};
const ORDER = Object.keys(READINGS);
const rank = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length);

export const readingLabel = (key: string) => READINGS[key]?.label ?? key.toUpperCase();
/** The reading's own unit: what the data says, else the reading's usual one (VOC and NOx have none). */
export const readingUnit = (key: string, given?: unknown) =>
  typeof given === "string" && given.trim() && given !== "None" ? given.trim() : (READINGS[key]?.unit ?? "");

/** Epoch seconds, epoch milliseconds or an ISO date → milliseconds (undefined when it isn't a time). */
export function toMs(x: unknown): number | undefined {
  if (typeof x === "number" && Number.isFinite(x)) return x < 1e11 ? x * 1000 : x;
  if (typeof x === "string" && x) {
    const t = Date.parse(x);
    return Number.isFinite(t) ? t : undefined;
  }
  return undefined;
}

/** One rise, as the card needs it. */
export interface AirChange {
  dir: "up" | "down"; // a rise, or its return to normal
  reading: string; // pm25 | co2 | nox | voc
  label: string; // PM2.5
  unit: string; // µg/m³, "" for the indexes
  from: number; // up: where it rose from; down: its peak
  since: number; // ms. up: when it was still at `from`; down: when it was back to normal
  now?: number; // up: the reading now; down: the reading when it was back to normal
  also: string[]; // other rooms where the same reading rose at about the same time
}

/**
 * The change sensor → its rises and recent recoveries, rises first, then main reading first. The state can be "none"
 * while recoveries remain, so the list is read whatever the state; unavailable, unknown or malformed → nothing.
 */
export function parseChanges(s?: { state: string; attributes: Record<string, unknown> }): AirChange[] {
  if (!s || ["unknown", "unavailable"].includes(s.state)) return [];
  const list = Array.isArray(s.attributes.changes) ? (s.attributes.changes as Record<string, unknown>[]) : [];
  const out: AirChange[] = [];
  const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  for (const c of list) {
    if (!c || typeof c.reading !== "string" || (c.dir !== "up" && c.dir !== "down")) continue;
    const since = toMs(c.dir === "up" ? c.from_at : c.since);
    if (!num(c.from) || since === undefined || (c.dir === "down" && !num(c.now))) continue;
    out.push({
      dir: c.dir,
      reading: c.reading,
      label: readingLabel(c.reading),
      unit: readingUnit(c.reading, c.unit),
      from: c.from as number,
      since,
      now: typeof c.now === "number" && Number.isFinite(c.now) ? c.now : undefined,
      also: Array.isArray(c.also_in) ? c.also_in.filter((x): x is string => typeof x === "string") : [],
    });
  }
  return out.sort((a, b) => Number(a.dir === "down") - Number(b.dir === "down") || rank(a.reading) - rank(b.reading));
}

/** Whole numbers, like every reading on Home. */
export const whole = (n: number) => String(Math.round(n));
const withUnit = (n: number, unit: string) => `${whole(n)}${unit ? " " + unit : ""}`;

/** "VOC rose sharply": the event, in words (Home's sentence and the Activity row both start this way). */
export const rose = (label: string) => `${label} rose sharply`;

/** "VOC back down": the end of a rise (Home's recovery sentence and the Activity row). */
export const backDown = (label: string) => `${label} back down`;

/**
 * Home's line under a reading (the reading's unit when it has one, clock time, no colour):
 * a rise "up from 130 since 10:54 AM", a recovery "back down from 485 since 11:46 AM" (from the peak; the row's own
 * number already says where it is now).
 */
export const changeLine = (c: AirChange) =>
  c.dir === "down" ? `back down from ${withUnit(c.from, c.unit)} since ${clock(c.since)}` : `up from ${withUnit(c.from, c.unit)} since ${clock(c.since)}`;

/** VoiceOver's part for it: the value is already read out just before, so a recovery says "back down since 11:46 AM". */
export const changeSpoken = (c: AirChange) => changeLine(c);

const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * The Air panel's sentence for its changed rows: "VOC rose sharply in 2 rooms", "PM2.5 rose sharply in Office",
 * "VOC and PM2.5 rose sharply in Bedroom", "PM2.5 rose sharply in Office, VOC in 2 rooms". Rooms are counted
 * from the rows shown, so the sentence and the rows always agree. Rises lead: recoveries are said only when nothing
 * rose ("VOC back down in Bedroom", "VOC back down in 2 rooms"). "" when nothing changed.
 */
export function changeSentence(rows: { where: string; change: AirChange }[]): string {
  const ups = rows.filter((r) => r.change.dir === "up");
  const these = ups.length ? ups : rows.filter((r) => r.change.dir === "down");
  const verb = ups.length ? rose : backDown;
  const byReading = new Map<string, { label: string; rooms: string[] }>();
  for (const { where, change } of [...these].sort((a, b) => rank(a.change.reading) - rank(b.change.reading))) {
    const g = byReading.get(change.reading) ?? { label: change.label, rooms: [] };
    if (!g.rooms.includes(where)) g.rooms.push(where);
    byReading.set(change.reading, g);
  }
  const groups = [...byReading.values()];
  if (!groups.length) return "";
  const where = (rooms: string[]) => (rooms.length === 1 ? rooms[0]! : `${rooms.length} rooms`);
  const same = groups.every((g) => g.rooms.join("|") === groups[0]!.rooms.join("|"));
  if (same) return `${verb(andList(groups.map((g) => g.label)))} in ${where(groups[0]!.rooms)}`;
  return groups.map((g, i) => (i === 0 ? `${verb(g.label)} in ${where(g.rooms)}` : `${g.label} in ${where(g.rooms)}`)).join(", ");
}

/** An Activity row's detail line: "130 → 485 since 10:54 AM, also in Living Room". */
export function obsLine(from: number, to: number, unit: string, since: number | undefined, also: string[]): string {
  const span = `${whole(from)} → ${withUnit(to, unit)}`;
  return [since !== undefined ? `${span} since ${clock(since)}` : span, also.length ? `also in ${andList(also)}` : ""].filter(Boolean).join(", ");
}

/** How long something lasted: "52 min", "1 h", "1 h 5 min" (whole minutes, at least 1). */
export function lasted(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** A return-to-normal row's detail line: "485 → 160 · lasted 52 min" (from the rise's start to its end). */
export function downLine(from: number, to: number, unit: string, since: number | undefined, end: number): string {
  const span = `${whole(from)} → ${withUnit(to, unit)}`;
  return since !== undefined && end >= since ? `${span} · lasted ${lasted(end - since)}` : span;
}
