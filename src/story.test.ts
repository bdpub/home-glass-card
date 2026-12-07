import { describe, expect, test } from "bun:test";
import { type Item, type Meta, isProblem, openProblem, pairEntries, parseEntries, describe as row } from "./history";
import { type Story, buildStories, renderStorySheet, storyFor, storySummary } from "./story";
import { clock } from "./util";

// The two chains behind the design (activity-trace-design.md), with made-up rooms: the rows, times and readings are
// as recorded on one night. Times are local, so the clock words in the tests are too.
const day = (h: number, m: number, s = 0, ms = 0) => new Date(2026, 11, 6, h, m, s, ms).getTime() / 1000;
const at = (o: object, t: number) => ({ s: JSON.stringify({ ...o, at: Math.floor(t) }), lc: t });
const purifier = (room: string, monitor?: string): Meta => ({ room, device: "Purifier", type: "purifier", ...(monitor ? { monitor } : {}) });
const ROOMS: Record<string, Meta> = { bed: purifier("Bedroom"), den: purifier("Den"), office: purifier("Office", "Den") };
const metaOf = (i: Item) => ROOMS[i.entry.source ?? ""] ?? { room: "", device: "", type: "" };
const NOW = day(9, 10) * 1000;

function load(logs: Record<string, ReturnType<typeof at>[]>, now = NOW, windowStart?: number) {
  const entries = Object.entries(logs).flatMap(([src, rows]) => parseEntries(rows, src, { durations: true, windowStart }));
  const items = pairEntries(entries, now);
  const stories = buildStories(entries, items, metaOf, now, windowStart, { days: 10 });
  return { entries, items, stories };
}
const cmdAt = (items: Item[], t: number) => items.find((i) => i.kind === "cmd" && i.entry.time === t * 1000)!;
const names = (s: Story) => s.steps.map((x) => x.name || x.what);

// one PM2.5 rise in a bedroom: shadow plan Medium, legacy command High, Home Assistant's echo, the purifier back on Low
const BED = [
  at({ t: "chg", from: "Auto", to: "Auto · Sleep speed", src: "winix_auto" }, day(0, 5)),
  at({ t: "plan", req: "medium", pm: 16.2, op: "ge", lim: 15, ref: "WHO", by: "air_control", mode: "shadow" }, day(0, 11, 3, 956)),
  at({ t: "cmd", req: "high", pm: 17.3, op: "ge", lim: 15, ref: "WHO", by: "pm25_auto" }, day(0, 11, 4, 155)),
  at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · High speed", src: "" }, day(0, 11, 4, 993)),
  at({ t: "chg", from: "Manual · High speed", to: "Manual · Low speed", src: "winix_unit" }, day(0, 11, 10, 533)),
  at({ t: "obs", what: "pm25", dir: "up", from: 0, to: 15.7, since: day(0, 9, 9) }, day(0, 13, 9, 626)),
  at({ t: "plan", req: "auto", pm: 6.5, op: "lt", lim: 10, by: "air_control", mode: "shadow" }, day(0, 25, 4, 48)),
  at({ t: "cmd", req: "auto", by: "pm25_auto", pm: 6.3, op: "lt", lim: 10 }, day(0, 28, 4, 186)),
  at({ t: "chg", from: "Manual · Low speed", to: "Auto", src: "" }, day(0, 28, 5, 396)),
  at({ t: "chg", from: "Auto", to: "Auto · Sleep speed", src: "winix_auto" }, day(0, 28, 16, 470)),
  at({ t: "obs", what: "voc", dir: "up", from: 1, to: 1, since: day(23, 0) }, day(23, 0)), // another day's noise: not this story
  at({ t: "obs", what: "pm25", dir: "down", from: 15.7, to: 4.5, since: day(0, 9, 9) }, day(0, 39, 9, 668)),
].filter((r) => !r.s.includes('"voc"'));

// a VOC rise in the den, read by the den's monitor; the office purifier follows the den's air (its monitor)
const VOC_UP = { t: "obs", what: "voc", dir: "up", from: 91, to: 344, since: day(2, 12, 9) };
const VOC_DOWN = { t: "obs", what: "voc", dir: "down", from: 344, to: 163, since: day(2, 12, 9) };
const DEN = [
  at({ t: "cmd", req: "medium", why: "voc_burst", voc: 175, base: 89, by: "pm25_auto" }, day(2, 25, 10, 197)),
  at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "" }, day(2, 25, 11, 269)),
  at({ t: "plan", req: "medium", why: "voc_burst", voc: 179, base: 89, by: "air_control", mode: "shadow" }, day(2, 26, 10, 113)),
  at(VOC_UP, day(2, 41, 9, 841)),
  at(VOC_DOWN, day(3, 16, 9, 883)),
  at({ t: "plan", req: "auto", why: "voc_vent", voc: 155, by: "air_control", mode: "shadow" }, day(3, 20, 25, 519)),
  at({ t: "cmd", req: "auto", by: "pm25_auto", why: "voc_vent", voc: 155 }, day(3, 20, 26, 535)),
  at({ t: "chg", from: "Manual · Medium speed", to: "Auto", src: "" }, day(3, 20, 27, 614)),
  at({ t: "chg", from: "Auto", to: "Auto · Sleep speed", src: "winix_auto" }, day(3, 20, 56, 322)),
];
const OFFICE = [
  at({ t: "cmd", req: "medium", why: "voc_burst", voc: 179, base: 89, by: "pm25_auto" }, day(2, 25, 11, 328)),
  at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "" }, day(2, 25, 12, 208)),
  at({ t: "chg", from: "Manual · Medium speed", to: "Manual · Low speed", src: "winix_unit" }, day(2, 25, 24, 125)),
  at({ t: "plan", req: "medium", why: "voc_burst", voc: 179, base: 89, by: "air_control", mode: "shadow" }, day(2, 26, 10, 120)),
  at({ t: "cmd", req: "medium", why: "voc_burst", voc: 307, base: 92, by: "pm25_auto" }, day(2, 45, 0, 429)),
  at({ t: "chg", from: "Manual · Low speed", to: "Manual · Medium speed", src: "" }, day(2, 45, 1, 169)),
  at({ t: "plan", req: "auto", why: "voc_vent", voc: 155, by: "air_control", mode: "shadow" }, day(3, 20, 25, 493)),
  at({ t: "cmd", req: "auto", by: "pm25_auto", why: "voc_vent", voc: 155 }, day(3, 20, 25, 622)),
  at({ t: "chg", from: "Manual · Medium speed", to: "Auto", src: "" }, day(3, 20, 26, 379)),
  at({ t: "chg", from: "Auto", to: "Auto · Sleep speed", src: "winix_auto" }, day(3, 20, 56, 301)),
];

describe("the echo never confirms (#32): one verdict for the list and the sheet", () => {
  const { items } = load({ bed: BED, den: DEN, office: OFFICE });
  test("High, echoed at once and reported Low 6 s later: Not applied (the list said applied before)", () => {
    expect(row(cmdAt(items, day(0, 11, 4, 155)))).toMatchObject({ flag: "Not applied", what: "High", tone: "alert" });
  });
  test("Auto, echoed at once, then reported by Winix 12 s later: applied in 12 s", () => {
    expect(row(cmdAt(items, day(0, 28, 4, 186)))).toMatchObject({ flag: "", what: "Auto", note: "applied in 12 s" });
  });
  test("Medium with only the echo, no report in 6 min: Not confirmed, quiet (not red)", () => {
    expect(row(cmdAt(items, day(2, 25, 10, 197)))).toMatchObject({ flag: "Not confirmed", tone: "unconfirmed" });
  });
  test("rows that say what they are: opt / state_source optimistic is the echo; poll is a report", () => {
    const t = day(1, 0);
    const opt = load({ bed: [at({ t: "cmd", req: "medium", by: "air_control" }, t), at({ t: "chg", from: "Auto", to: "Manual · Medium speed", src: "", opt: 1 }, t + 3)] }).items[0]!;
    expect(row(opt).flag).toBe("Not confirmed"); // only Home Assistant's display, nothing from the purifier: never red
    const poll = load({ bed: [at({ t: "cmd", req: "medium", by: "air_control" }, t), at({ t: "chg", from: "Auto", to: "Manual · Medium speed", src: "", state_source: "poll" }, t + 1)] }).items[0]!;
    expect(row(poll)).toMatchObject({ flag: "", note: "applied in 1 s" });
    const late = load({ bed: [at({ t: "cmd", req: "medium", by: "air_control" }, t), at({ t: "chg", from: "Auto", to: "Manual · Medium speed", src: "" }, t + 3)] }).items[0]!;
    expect(row(late).note).toBe("applied in 3 s"); // older rows: an empty cause after 2 s is the purifier's report
  });
});

describe("a resend after 'not applied'", () => {
  test("its report counts up to 6 min after the resend; the first send's own answer reads Not applied, then Resent", () => {
    const t = day(4, 0);
    const rows = [
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 179, base: 89, by: "air_control" }, t),
      at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "", opt: 1 }, t + 1),
      at({ t: "chg", from: "Manual · Medium speed", to: "Manual · Low speed", src: "winix_unit" }, t + 13),
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 182, base: 89, by: "air_control", n: 2 }, t + 80),
      at({ t: "chg", from: "Manual · Low speed", to: "Manual · Medium speed", src: "", opt: 1 }, t + 81),
      at({ t: "chg", from: "Manual · Medium speed", to: "Manual · Medium speed", src: "", state_source: "poll" }, t + 80 + 300),
    ];
    const { items, stories } = load({ bed: rows }, (t + 3600) * 1000);
    expect(items).toHaveLength(1);
    expect(row(items[0]!)).toMatchObject({ what: "Medium", note: "applied on the 2nd try" });
    expect(stories[0]!.steps.map((x) => x.what)).toEqual([
      "Medium · VOC burst · 179 (usual 89)", "Not applied: Medium, reported Low", "Resent: Medium, 2nd try", "Manual · Medium speed",
    ]);
    expect(stories[0]!.steps[3]!.notes).toEqual(["Medium applied, 5 min after the resend"]);
  });
});

describe("one PM2.5 rise: the story of the bedroom purifier", () => {
  const { items, stories } = load({ bed: BED });
  const s = stories[0]!;
  test("one story, from the rise's start (12:09:09) to the air back down (12:39:09): 30 min", () => {
    expect(stories).toHaveLength(1);
    expect([s.start, s.end, s.ended]).toEqual([day(0, 9, 9) * 1000, day(0, 39, 9, 668) * 1000, "auto"]);
    expect(s.members.some((e) => e.time === day(0, 5) * 1000)).toBe(false); // the Winix Auto change before it
  });
  test("the steps, oldest first: the air at its start, quiet shadow plans, the echo a line on the command", () => {
    expect(names(s)).toEqual([
      "Air rose", "Air control would have chosen Medium", "Command sent", "Purifier reported", "Air control would have chosen Auto", "Command sent", "Purifier reported", "Air back down",
    ]);
    const [rose, plan, cmd, low] = s.steps;
    expect(rose).toMatchObject({ what: "PM2.5 0 → 15.7 µg/m³", notes: [`Noticed at ${new Date(day(0, 13, 9, 626) * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`] });
    expect(plan).toMatchObject({ quiet: true, notes: ["Not sent, shadow mode · PM2.5 16 µg/m³ ≥ WHO 15"] });
    expect(cmd!.what).toBe("High · PM2.5 17 µg/m³ ≥ WHO 15");
    expect(cmd!.notes).toEqual(["Purifier speed · 0.2 s after Air control's shadow plan", "Home Assistant showed High at once"]);
    expect(low).toMatchObject({ what: "Not applied: High, reported Low", notes: ["6 s after the command · Winix app or unit"] });
    expect(s.steps[6]).toMatchObject({ what: "Auto · Sleep speed", notes: ["Auto applied, 12 s after the command · Winix Auto (odor)"] });
    expect(s.steps[7]).toMatchObject({ what: "PM2.5 15.7 → 4.5 µg/m³", notes: ["30 min after it rose"] });
  });
  test("the summary opens with the story's status", () => {
    expect(storySummary(s, items, NOW)).toBe(`Ended after 30 min: PM2.5 rose to 16, High not applied, back in Auto at ${clock(day(0, 28, 16) * 1000)}, air back down at ${clock(day(0, 39, 9) * 1000)}`);
  });
  test("the sheet: the tapped row's status as title, the step marked This row, the linking said once", () => {
    const tapped = cmdAt(items, day(0, 11, 4, 155));
    expect(storyFor(tapped, stories)).toBe(s);
    const html = renderStorySheet(s, tapped, items, NOW);
    expect(html).toContain('<h2 id="sh-t" tabindex="-1">Not applied: High</h2>');
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="step"><span class="vh">[^<]*, this row\. Command sent: High/);
    expect(html.match(/Linked by time, not by record\./g)).toHaveLength(1);
    expect(html).not.toContain("linked by time"); // never per step when nothing has ids
    expect(html).toContain('data-go="details:" aria-expanded="false"');
    expect(html).toContain('id="st-dt" hidden');
    expect(html).toContain("Version not recorded");
    // VoiceOver: a verdict is heard status first
    expect(html).toMatch(/Not applied: High\. The purifier reported Low, 6 seconds after the command, Winix app or unit\./);
    // every air row and the shadow plan open the same story
    for (const i of items) expect(storyFor(i, stories)).toBe(i.entry.time === day(0, 5) * 1000 ? undefined : s);
  });
});

describe("a VOC rise in the den: command before plan, air back down before Auto", () => {
  const { items, stories } = load({ den: DEN });
  const s = stories[0]!;
  test("the legacy command comes first; the shadow plan a minute later is its own quiet step", () => {
    expect(names(s)).toEqual(["Air rose", "Command sent", "Air control would have chosen Medium", "No report", "Air back down", "Air control would have chosen Auto", "Command sent", "Purifier reported"]);
    expect(s.steps[1]!.notes[0]).toBe("Purifier speed · 13 min after the air rose");
    expect(s.steps[3]).toMatchObject({ what: "Not confirmed: Medium", quiet: true });
  });
  test("it ends at the purifier's own report of Auto (the echo isn't one), after the air was back down", () => {
    expect([s.end, s.ended]).toEqual([day(3, 20, 56, 322) * 1000, "auto"]);
    expect(storySummary(s, items, NOW)).toBe(`Ended after 1 h 8 min: VOC rose to 344, Medium not confirmed, air back down at ${clock(day(3, 16, 9) * 1000)}, back in Auto at ${clock(day(3, 20, 56) * 1000)}`);
  });
});

describe("a shared monitor: the office purifier follows the den's air", () => {
  const { items, stories } = load({ den: DEN, office: OFFICE });
  const office = stories.find((x) => x.source === "office")!;
  const den = stories.find((x) => x.source === "den")!;
  test("both stories hold the den's rise; the office says whose monitor it is", () => {
    expect(den.air).toHaveLength(1);
    expect(office.air).toHaveLength(1);
    expect(office.steps[0]).toMatchObject({ name: "Air rose", notes: [expect.stringMatching(/^In the Den, the Office's monitor · noticed at /)] });
    expect(storySummary(office, items, NOW)).toMatch(/^Ended after 1 h 8 min: VOC rose to 344 in the Den, Medium not applied, Medium not confirmed, /);
  });
  test("tapping the den's air row opens the den's story (the log it is in)", () => {
    const up = items.find((i) => i.kind === "obs" && i.entry.dir === "up")!;
    expect(storyFor(up, stories)).toBe(den);
  });
});

describe("the end rule's exits", () => {
  const t = day(10, 0);
  const cmd = (s: number, req = "high") => at({ t: "cmd", req, pm: 30, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }, t + s);
  const chg = (s: number, from: string, to: string, src: string, extra = {}) => at({ t: "chg", from, to, src, ...extra }, t + s);
  test("a person takes over: the story ends there; their change starts the next one", () => {
    const { stories } = load({ bed: [cmd(0), chg(5, "Auto · Low speed", "Manual · Low speed", "winix_unit"), chg(1200, "Manual · Low speed", "Manual · Medium speed", "user", { who: "Alex" }), cmd(3000, "auto"), chg(3005, "Manual · Medium speed", "Auto · Low speed", "winix_auto")] }, (t + 7200) * 1000);
    expect(stories.map((s) => [s.ended, (s.end! - s.start) / 1000])).toEqual([["person", 1200], ["auto", 3005 - 1200]]);
    expect(stories[0]!.steps.at(-1)).toMatchObject({ name: "Person changed", what: "Low → Medium speed", notes: ["Alex in Home Assistant", "The story ends here; Air control's next step starts a new one"] });
    expect(storySummary(stories[0]!, [], (t + 7200) * 1000)).toMatch(/^Ended after 20 min: a person took over at /);
    // the purifier dropping back seconds after our command is the command not applied, not a person
    expect(stories[0]!.steps.find((s) => s.what.startsWith("Not applied"))).toBeDefined();
  });
  test("offline or switched off ends it", () => {
    const off = load({ bed: [cmd(0), chg(8, "Auto · Low speed", "Manual · High speed", "winix_unit"), chg(900, "Manual · High speed", "Offline", "offline")] }, (t + 3600) * 1000).stories[0]!;
    expect([off.ended, storySummary(off, [], (t + 3600) * 1000)]).toEqual(["offline", expect.stringMatching(/^Ended after 15 min: the purifier went offline at /)]);
  });
  test("12 h: a story that never ends is cut; before that it is still going", () => {
    const rows = [cmd(0), chg(8, "Auto · Low speed", "Manual · High speed", "winix_unit")];
    const going = load({ bed: rows }, (t + 3 * 3600) * 1000).stories[0]!;
    expect([going.ended, going.end]).toEqual([undefined, undefined]);
    expect(storySummary(going, [], (t + 3 * 3600) * 1000)).toBe("Still going after 3 h: purifier on High");
    const capped = load({ bed: rows }, (t + 13 * 3600) * 1000).stories[0]!;
    expect([capped.ended, (capped.end! - capped.start) / 3600e3]).toEqual(["cap", 12]);
    expect(storySummary(capped, [], (t + 13 * 3600) * 1000)).toBe("Still going after 12 h");
  });
  test("an air rise still open keeps the story going after Auto; Winix Auto changes then belong to it", () => {
    const up = at({ t: "obs", what: "voc", dir: "up", from: 90, to: 400, since: t - 60 }, t + 120);
    const rows = [cmd(0, "medium"), chg(30, "Auto · Low speed", "Manual · Medium speed", "winix_unit"), up, cmd(600, "auto"), chg(630, "Manual · Medium speed", "Auto · Low speed", "winix_auto"), chg(1200, "Auto · Low speed", "Auto · High speed", "winix_auto")];
    const s = load({ bed: rows }, (t + 1800) * 1000).stories[0]!;
    expect(s.ended).toBeUndefined(); // noticed at +2 min: open until its back-down row, or 60 min after it was noticed
    expect(s.members.some((e) => e.time === (t + 1200) * 1000)).toBe(true);
    const later = load({ bed: rows }, (t + 7200) * 1000).stories[0]!;
    expect([later.ended, later.end]).toEqual(["auto", (t + 120 + 3600) * 1000]);
  });
});

describe("cut by the purge, versions, and ids when Air control writes them", () => {
  test("the loaded window starts mid-story: 'Earlier steps are older than 10 days', no version recorded", () => {
    const ws = day(9, 10) * 1000 - 0;
    const rows = [
      at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Low speed", src: "winix_unit" }, ws / 1000), // HA dates the state it had to the window's start
      at({ t: "cmd", req: "auto", by: "pm25_auto", pm: 6.3, op: "lt", lim: 10 }, ws / 1000 + 300),
      at({ t: "chg", from: "Manual · Low speed", to: "Auto · Sleep speed", src: "winix_auto" }, ws / 1000 + 312),
      at({ t: "obs", what: "pm25", dir: "down", from: 15.7, to: 4.5, since: ws / 1000 - 840 }, ws / 1000 + 960),
    ];
    const { items, stories } = load({ bed: rows }, ws + 7200e3, ws);
    const s = stories[0]!;
    expect([s.cut, s.ended, s.start]).toEqual([true, "auto", ws - 840e3]);
    expect(s.steps.find((x) => x.kind !== "air")).toMatchObject({ name: "Before these records", what: "Purifier already on Manual · Low speed", notes: ["The loaded 10 days begin here"] }); // a state, not a person's change
    const html = renderStorySheet(s, items.find((i) => i.kind === "obs")!, items, ws + 7200e3, 10);
    expect(html).toContain("Earlier steps are older than 10 days.");
    expect(html).toContain("Version not recorded");
    expect(html).toContain('<h2 id="sh-t" tabindex="-1">PM2.5 back down</h2>');
  });
  test("phase 3: cid joins a command to its trace; slow servers and a missing trace are steps; only steps without ids say 'linked by time'", () => {
    const t = day(2, 25, 11);
    const cid1 = "01JFA3K8Q2M7VZP4X9C6B2D1E5", cid2 = "01JFA4ZZQ2M7VZP4X9C6B2D1E6";
    const rows = [
      at({ t: "start", by: "air_control", v: { ha: "2026.12.0", air_control: "0.10.0-beta.5", winix: "2.0.3-bd.6-beta.2" } }, t - 20000),
      at({ t: "plan", req: "medium", why: "voc_burst", voc: 179, base: 89, by: "air_control", mode: "active", st: t }, t + 0.214),
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 179, base: 89, by: "air_control", st: t, cid: cid1 }, t + 0.328),
      at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "", opt: 1, cid: cid1 }, t + 1.208),
      at({ t: "trc", cid: cid1, req: 3, ok: 3, ms: 6400, rep_ms: 5500, got: "manual/low" }, t + 6.728),
      at({ t: "chg", from: "Manual · Medium speed", to: "Manual · Low speed", src: "winix_unit" }, t + 13.125),
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 182, base: 89, by: "air_control", st: t, cid: cid2, n: 2 }, t + 75),
      at({ t: "chg", from: "Manual · Low speed", to: "Manual · Medium speed", src: "", opt: 1, cid: cid2 }, t + 76),
      at({ t: "trc", cid: cid2, req: 0, none: 1 }, t + 75 + 420),
      at({ t: "start", by: "air_control", v: { ha: "2026.12.0", air_control: "0.10.0-beta.6", winix: "2.0.3-bd.6-beta.2" } }, t + 600),
    ];
    const { items, stories } = load({ bed: rows }, (t + 1800) * 1000);
    const s = stories[0]!;
    expect(items.every((i) => i.kind === "cmd" || i.kind === "plan" || i.kind === "chg")).toBe(true); // trc and start rows aren't list rows
    expect(s.mixed).toBe(true);
    const by = (w: string) => s.steps.find((x) => x.what.startsWith(w) || x.name === w)!;
    expect(by("Slow")).toMatchObject({ name: "Winix's servers", what: "Slow: accepted after 6.4 s", notes: ["3 requests, all accepted · then reported Low"] });
    expect(by("No record")).toMatchObject({ name: "Winix's servers", what: "No record within 7 min" });
    expect(by("Not applied: Medium")).toMatchObject({ notes: ["13 s after the command · Winix app or unit · linked by time"] });
    expect(by("Resent")).toMatchObject({ what: "Resent: Medium, 2nd try" });
    expect(s.steps.filter((x) => x.notes.some((n) => /linked by time/i.test(n)))).toHaveLength(1);
    expect(s.steps.find((x) => x.name === "Command sent")!.notes[0]).toBe("Air control · 0.1 s after Air control's decision");
    expect(by("Updated")).toMatchObject({ what: "Air control 0.10.0-beta.6" });
    const html = renderStorySheet(s, items.find((i) => i.kind === "cmd")!, items, (t + 1800) * 1000);
    expect(html).not.toContain("Linked by time, not by record.");
    expect(html).toContain("Air control 0.10.0-beta.5");
    expect(html).toContain(`cid ${cid1}`);
    expect(html).toContain(",<wbr>"); // long rows wrap after a comma; a copied row stays exact
  });
});

describe("a long story folds runs of Winix Auto changes", () => {
  test("4 changes fold into one line with 'Show all 4'; the first, tapped and last steps never fold", () => {
    const t = day(3, 0);
    const rows = [
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 300, base: 90, by: "pm25_auto" }, t),
      at({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "" }, t + 5),
      at({ t: "cmd", req: "auto", by: "pm25_auto", why: "voc_vent", voc: 155 }, t + 1200),
      at({ t: "chg", from: "Manual · Medium speed", to: "Auto · Sleep speed", src: "winix_auto" }, t + 1230),
      ...["Low", "Medium", "Low", "Sleep"].map((x, k) => at({ t: "chg", from: "Auto · Sleep speed", to: `Auto · ${x} speed`, src: "winix_auto" }, t + 1500 + k * 300)),
      at({ t: "obs", what: "voc", dir: "up", from: 91, to: 344, since: t - 600 }, t + 300),
      at({ t: "obs", what: "voc", dir: "down", from: 344, to: 160, since: t - 600 }, t + 3000),
    ];
    const { items, stories } = load({ den: rows }, (t + 7200) * 1000);
    const s = stories[0]!;
    const down = items.find((i) => i.kind === "obs" && i.entry.dir === "down")!;
    const html = renderStorySheet(s, down, items, (t + 7200) * 1000);
    expect(html).toContain('data-go="fold:0" data-n="4">Show all 4</button>');
    expect(html.match(/data-fold="0" hidden/g)).toHaveLength(4);
    expect(html).toMatch(/4 changes by Winix Auto, /);
    // tapping one of them keeps it out of the fold (3 still fold)
    const third = items.find((i) => i.kind === "chg" && i.entry.time === (t + 2100) * 1000) ?? items.find((i) => i.kind === "run")!;
    expect(renderStorySheet(s, third, items, (t + 7200) * 1000)).toMatch(/aria-current="step"/);
  });
});

describe("review of beta.4: a command's window ends at the next command (M1)", () => {
  // a bedroom purifier at noon, as recorded: Turbo, its echo, nothing for 4 min, then Auto and Winix Auto's report
  const noon = (m: number, s: number, ms = 0) => day(12, m, s, ms);
  const NOON = [
    at({ t: "chg", from: "Auto · Sleep speed", to: "Auto · Low speed", src: "winix_auto" }, noon(8, 27, 186)),
    at({ t: "plan", req: "high", pm: 33.5, op: "ge", lim: 25, ref: "EU", by: "air_control", mode: "shadow" }, noon(11, 3, 986)),
    at({ t: "cmd", req: "turbo", pm: 31.1, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }, noon(11, 4, 82)),
    at({ t: "chg", from: "Auto · Low speed", to: "Manual · Turbo", src: "" }, noon(11, 5, 199)),
    at({ t: "obs", what: "pm25", dir: "up", from: 0, to: 14.9, since: noon(9, 10) }, noon(13, 10, 630)),
    at({ t: "plan", req: "medium", pm: 9.7, op: "lt", lim: 15, ref: "WHO", by: "air_control", mode: "shadow" }, noon(14, 3, 982)),
    at({ t: "cmd", req: "auto", by: "pm25_auto", pm: 6.6, op: "lt", lim: 10 }, noon(15, 0, 327)),
    at({ t: "chg", from: "Manual · Turbo", to: "Auto", src: "" }, noon(15, 0, 841)),
    at({ t: "chg", from: "Auto", to: "Auto · High speed", src: "winix_auto" }, noon(15, 12, 374)),
    at({ t: "obs", what: "pm25", dir: "down", from: 14.9, to: 4.4, since: noon(9, 10) }, noon(17, 10, 638)),
  ];
  test("Turbo with only its echo before the Auto command: Not confirmed, not a red Not applied, not a Home problem", () => {
    const { items } = load({ bed: NOON }, day(14, 0) * 1000);
    const turbo = cmdAt(items, noon(11, 4, 82));
    expect(row(turbo)).toMatchObject({ flag: "Not confirmed", tone: "unconfirmed" });
    expect(isProblem(turbo)).toBe(false);
    expect(openProblem(items, day(14, 0) * 1000)).toBeUndefined();
  });
  test("the Auto command keeps its own rows: applied in 12 s by Winix Auto's report", () => {
    const { items } = load({ bed: NOON }, day(14, 0) * 1000);
    expect(row(cmdAt(items, noon(15, 0, 327)))).toMatchObject({ what: "Auto", note: "applied in 12 s" });
  });
  test("the next command's echo never applies an earlier one: PlasmaWave off reads Not confirmed, not 'applied in 262 s'", () => {
    const t = (m: number, s: number, ms = 0) => new Date(2026, 11, 4, 8, m, s, ms).getTime() / 1000;
    const rows = [
      at({ t: "cmd", req: "high", pm: 16.6, op: "ge", lim: 15, ref: "WHO", by: "pm25_auto" }, t(8, 56, 170)),
      at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · High speed", src: "winix_unit" }, t(8, 57, 599)),
      at({ t: "chg", from: "Manual · High speed", to: "Manual + PlasmaWave · High speed", src: "winix_unit" }, t(9, 9, 758)),
      at({ t: "cmd", req: "plasmawave_off", why: "plasmawave", by: "pm25_auto" }, t(10, 39, 911)),
      at({ t: "chg", from: "Manual + PlasmaWave · High speed", to: "Manual · High speed", src: "" }, t(10, 40, 356)),
      at({ t: "cmd", req: "auto", by: "pm25_auto", pm: 6.5, op: "lt", lim: 10 }, t(15, 0, 633)),
      at({ t: "chg", from: "Manual · High speed", to: "Auto", src: "" }, t(15, 2, 239)),
      at({ t: "chg", from: "Auto", to: "Auto · Sleep speed", src: "winix_auto" }, t(15, 28, 958)),
    ];
    const { items } = load({ bed: rows }, new Date(2026, 11, 4, 9, 0).getTime());
    expect(row(cmdAt(items, t(10, 39, 911)))).toMatchObject({ flag: "Not confirmed", what: "PlasmaWave off" });
    expect(row(cmdAt(items, t(15, 0, 633)))).toMatchObject({ what: "Auto", note: "applied in 28 s" });
  });
  test("the story's verdict sits where the window ended: before the next command", () => {
    const { stories } = load({ bed: NOON }, day(14, 0) * 1000);
    const v = stories[0]!.steps.find((x) => x.name === "No report")!;
    expect(v).toMatchObject({ what: "Not confirmed: Turbo", quiet: true, notes: ["Nothing from the purifier before the next command"] });
    expect(v.t).toBe(noon(15, 0, 327) * 1000 - 1);
  });
});

describe("review of beta.4: a restart's restored copy of the last row (M2)", () => {
  test("the same row text again is skipped: an echo copied minutes later never applies a command", () => {
    const t = day(5, 0);
    const echo = { s: JSON.stringify({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "", at: t + 1 }), lc: t + 1 };
    const rows = [at({ t: "cmd", req: "medium", why: "voc_burst", voc: 200, base: 90, by: "pm25_auto" }, t), echo, { ...echo, lc: t + 120 }];
    expect(parseEntries(rows, "bed")).toHaveLength(2);
    const { items } = load({ bed: rows }, (t + 3600) * 1000);
    expect(row(items[0]!)).toMatchObject({ flag: "Not confirmed", what: "Medium" });
    // a copied command isn't a resend either
    const cmd = at({ t: "cmd", req: "medium", why: "voc_burst", voc: 200, base: 90, by: "pm25_auto" }, t);
    expect(parseEntries([cmd, { ...cmd, lc: t + 200 }], "bed")).toHaveLength(1);
  });
});

describe("conf rows and Air control's own sends (owner, 2026-12-06)", () => {
  const t = day(6, 0);
  test("a fan action: echo, then conf (the purifier confirms the assumed state): applied; conf is never a list row", () => {
    const rows = [
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 200, base: 90, by: "pm25_auto" }, t),
      at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "" }, t + 0.8),
      at({ t: "conf", to: "Manual · Medium speed" }, t + 14),
    ];
    const { items, stories } = load({ bed: rows }, (t + 3600) * 1000);
    expect(items).toHaveLength(1);
    expect(row(items[0]!)).toMatchObject({ flag: "", what: "Medium", note: "applied in 14 s" });
    expect(stories[0]!.steps.find((x) => x.name === "Purifier confirmed")).toMatchObject({ what: "Medium", notes: ["Applied, confirmed 14 s after the command"] });
  });
  test("a conf after the next command, or of another state, doesn't apply it", () => {
    const rows = [
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 200, base: 90, by: "pm25_auto" }, t),
      at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "" }, t + 1),
      at({ t: "conf", to: "Manual · Low speed" }, t + 10),
      at({ t: "cmd", req: "auto", by: "pm25_auto", pm: 6, op: "lt", lim: 10 }, t + 60),
      at({ t: "conf", to: "Manual · Medium speed" }, t + 70),
    ];
    const { items } = load({ bed: rows }, (t + 3600) * 1000);
    expect(row(cmdAt(items, t))).toMatchObject({ flag: "Not confirmed" });
  });
  test("Air control's send assumes nothing: the first change after it, empty cause and all, is the report", () => {
    const rows = [at({ t: "cmd", req: "medium", why: "voc_burst", voc: 200, base: 90, by: "air_control" }, t), at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "" }, t + 1)];
    const { items, stories } = load({ bed: rows }, (t + 3600) * 1000);
    expect(row(items[0]!)).toMatchObject({ flag: "", note: "applied in 1 s" });
    expect(stories[0]!.steps.map((x) => x.name)).toEqual(["Command sent", "Purifier reported"]);
  });
});

describe("review of beta.4: should-fixes", () => {
  test("another writer's same request is its own command, not 'Resent'", () => {
    const t = day(0, 9);
    const rows = [
      at({ t: "cmd", req: "turbo", pm: 60, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }, t),
      at({ t: "cmd", req: "turbo", why: "alert", by: "alerts" }, t + 40),
      at({ t: "chg", from: "Auto · Low speed", to: "Manual · Turbo", src: "winix_unit" }, t + 300),
    ];
    const { items, stories } = load({ bed: rows }, (t + 3600) * 1000);
    expect(items.filter((i) => i.kind === "cmd")).toHaveLength(2);
    expect(stories[0]!.steps.filter((x) => x.name === "Command sent").map((x) => x.what.startsWith("Resent"))).toEqual([false, false]);
  });
  test("a CO₂ rise on the monitor neither starts, back-dates nor holds a purifier's story", () => {
    const t = day(7, 0);
    const rows = [
      at({ t: "obs", what: "co2", dir: "up", from: 600, to: 1400, since: t - 1800 }, t - 600),
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 200, base: 90, by: "pm25_auto" }, t),
      at({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "winix_unit" }, t + 30),
      at({ t: "cmd", req: "auto", by: "pm25_auto", why: "voc_clear", voc: 90 }, t + 900),
      at({ t: "chg", from: "Manual · Medium speed", to: "Auto · Low speed", src: "winix_auto" }, t + 930),
    ];
    const s = load({ bed: rows }, (t + 7200) * 1000).stories[0]!;
    expect([s.start, s.end, s.air.length]).toEqual([t * 1000, (t + 930) * 1000, 0]);
  });
});
