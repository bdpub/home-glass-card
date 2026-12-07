import { describe, expect, test } from "bun:test";
import { describe as row, eventRecords, pairEntries, parseEntries, renderEventSheet, renderHistoryButton, renderRow, sheetWas, stateName, summary, wasSpoken, wasText } from "./history";
import { matches, parseFilter, renderResults } from "./activity";
import { clock, duration, durationSpoken } from "./util";

// "It is not clear at a glance how long a fan ran on High" (owner, 2026-12-04), as revised by the review: how long
// the state a purifier left had lasted ("Was High for 12 min"), worked out from the log's own times. After beta.3
// ("the line's getting a little crowded") it is in the details sheet's header only, never on the row.
const T = Math.floor(new Date(2026, 11, 4, 15, 27).getTime() / 1000); // 3:27 PM local, epoch s
const at = (o: object, min: number, sec = 0) => ({ s: JSON.stringify(o), lc: T + min * 60 + sec });
const chg = (from: string | number, to: string | number, src = "winix_auto") => ({ t: "chg", from, to, src });
const meta = { room: "Kitchen", device: "Purifier", type: "purifier" };
const now = (T + 600 * 60) * 1000;
const P = { durations: true };
const was = (i: Parameters<typeof row>[0]) => {
  const w = row(i).was;
  return w ? wasText(w) : undefined;
};

describe("duration wording", () => {
  test("minutes, hours, hours and minutes; days from 48 h; rounded down", () => {
    expect([59_000, 60_000, 12 * 60_000 + 50_000, 3600_000, 125 * 60_000, 47 * 3600_000 + 59 * 60_000, 48 * 3600_000, 214 * 3600_000 + 5 * 60_000].map(duration)).toEqual([
      "under a minute", "1 min", "12 min", "1 h", "2 h 5 min", "47 h 59 min", "2 days", "8 days 22 h",
    ]);
  });
  test("VoiceOver hears full words", () => {
    expect([60_000, 12 * 60_000, 3600_000, 125 * 60_000, 214 * 3600_000].map(durationSpoken)).toEqual([
      "1 minute", "12 minutes", "1 hour", "2 hours 5 minutes", "8 days 22 hours",
    ]);
  });
  test("only the field the row changed is named; never a · inside", () => {
    expect(stateName("Auto · High speed", "Auto · Medium speed")).toBe("High");
    expect(stateName("Auto · Low speed", "Manual · Low speed")).toBe("Auto");
    expect(stateName("Auto · Low speed", "Manual · Turbo")).toBe("Auto, Low speed");
    expect(stateName("Auto · Low speed", "Auto + PlasmaWave · Low speed")).toBe("PlasmaWave off");
    expect(stateName("Manual · Turbo", "Off")).toBe("Manual, Turbo");
    expect(stateName("Off", "Auto · Low speed")).toBe("Off");
    expect(stateName("Offline", "Auto · Low speed")).toBe("Offline");
  });
});

describe("Was <state> for <duration>", () => {
  const log = [
    at(chg("Auto · Low speed", "Auto · High speed"), 0),
    at({ t: "obs", what: "voc", dir: "up", from: 130, to: 485, since: T, at: T + 300 }, 5), // the air, not the device
    at({ t: "plan", req: "medium", why: "odor", by: "air_control", mode: "shadow" }, 6), // nothing changed
    at(chg("Auto · High speed", "Auto · Medium speed"), 12),
    at(chg("Auto · Medium speed", "Manual · Turbo", "user"), 137),
    at(chg("Manual · Turbo", "Off", "winix_unit"), 137, 40),
  ];
  const items = pairEntries(parseEntries(log, "kitchen", P), now);
  const byWhat = (w: string) => items.find((i) => row(i).what === w)!;
  test("from the same purifier's previous change; observations and plans don't count", () => {
    expect(was(byWhat("High → Medium speed"))).toBe("Was High for 12 min");
    expect(was(byWhat("Auto · Medium speed → Manual · Turbo"))).toBe("Was Auto, Medium speed for 2 h 5 min");
  });
  test("a stretch under a minute shows no duration", () => {
    expect(was(byWhat("Turned off"))).toBeUndefined();
  });
  test("the ongoing state has none (the newest row ends nothing), and the first known start isn't guessed", () => {
    expect(was(byWhat("Low → High speed"))).toBeUndefined();
    expect(items.map((i) => row(i).was?.start)).not.toContain((T + 137 * 60 + 40) * 1000); // Off is still going
  });
  test("a state dated at the window's start began earlier: no duration", () => {
    const w = pairEntries(parseEntries([at(chg("Auto · Low speed", "Auto · High speed"), 0), at(chg("Auto · High speed", "Auto · Medium speed"), 12)], "k", { durations: true, windowStart: T * 1000 }), now);
    expect(w.map(was)).toEqual([undefined, undefined]);
  });
  test("a gap (the previous change ended in another state): no duration", () => {
    const gap = pairEntries(parseEntries([at(chg("Auto · Low speed", "Auto · Sleep speed"), 0), at(chg("Auto · High speed", "Auto · Medium speed"), 12)], "k", P), now);
    expect(gap.map(was)).toEqual([undefined, undefined]);
  });
  test("another purifier's changes never count", () => {
    const two = pairEntries([...parseEntries([at(chg("Auto · Low speed", "Auto · High speed"), 0)], "a", P), ...parseEntries([at(chg("Auto · High speed", "Auto · Medium speed"), 12)], "b", P)], now);
    expect(two.map(was)).toEqual([undefined, undefined]);
  });
  test("purifiers only: lights (no durations option) get none", () => {
    const l = pairEntries(parseEntries([at(chg("off", 100, "outside"), 0), at(chg(100, "off", "outside"), 40)], "light"), now);
    expect(l.map(was)).toEqual([undefined, undefined]);
  });
});

describe("interruptions that return to the same state are one stretch (presentation only)", () => {
  test("a flip back within 60 s merges; the sheet says Winix briefly reported it", () => {
    const items = pairEntries(parseEntries([
      at(chg("Auto · Low speed", "Auto · High speed"), 0),
      at(chg("Auto · High speed", "Auto · Sleep speed"), 4),
      at(chg("Auto · Sleep speed", "Auto · High speed"), 4, 20),
      at(chg("Auto · High speed", "Auto · Medium speed"), 12),
    ], "k", P), now);
    expect(items.map((i) => [row(i).what, was(i)])).toEqual([
      ["High → Medium speed", "Was High for 12 min"],
      ["Sleep → High speed", undefined], // 20 s of Sleep: nothing to add
      ["High → Sleep speed", undefined], // High didn't end here
      ["Low → High speed", undefined],
    ]);
    expect(sheetWas(items[0]!, now)?.text).toBe(`Was High for 12 min, since ${clock(T * 1000)}`);
    expect(eventRecords(items[0]!, undefined, now)[0]!.more).toEqual([`Winix briefly reported Sleep at ${clock((T + 240) * 1000)}`]); // the duration isn't repeated
  });
  test("a restore to the same state after a short time offline (a restart) doesn't start a new stretch", () => {
    const items = pairEntries(parseEntries([
      at(chg("Auto · Low speed", "Auto · High speed"), 0),
      at(chg("Auto · High speed", "Offline", "offline"), 60),
      at(chg("Offline", "Auto · High speed", "online"), 63),
      at(chg("Auto · High speed", "Auto · Medium speed"), 180),
    ], "k", P), now);
    expect(items.map((i) => [row(i).what, was(i)])).toEqual([
      ["High → Medium speed", "Was High for 3 h"],
      ["Back online · Auto · High speed", "Was Offline for 3 min"],
      ["Went offline", undefined],
      ["Low → High speed", undefined],
    ]);
    expect(eventRecords(items[0]!, undefined, now)[0]!.more?.[0]).toBe(`Includes 3 min offline, ${clock((T + 3600) * 1000)} to ${clock((T + 3780) * 1000)}`);
  });
  test("a long time offline is its own stretch", () => {
    const items = pairEntries(parseEntries([
      at(chg("Auto · Low speed", "Auto · High speed"), 0),
      at(chg("Auto · High speed", "Offline", "offline"), 60),
      at(chg("Offline", "Auto · High speed", "online"), 480),
      at(chg("Auto · High speed", "Auto · Medium speed"), 500),
    ], "k", P), now);
    expect(items.map(was)).toEqual(["Was High for 20 min", "Was Offline for 7 h", "Was Auto, High speed for 1 h", undefined]);
  });
});

describe("the row and the sheet", () => {
  const items = pairEntries(parseEntries([at(chg("Auto · Low speed", "Auto · High speed"), 0), at(chg("Auto · High speed", "Auto · Medium speed"), 12)], "kitchen", P), now);
  const i = items[0]!;
  test("the row: cause only, as before beta.3; VoiceOver doesn't hear a duration", () => {
    const html = renderRow(i, meta);
    expect(html).toContain('<span class="c"><span class="seg">Purifier · Kitchen\u00a0·</span> <span class="seg">Winix Auto (odor)</span></span>'); // a quiet row
    expect(html).not.toContain("Was ");
    expect(html).toContain('aria-label="Purifier · Kitchen. High to Medium speed. Winix Auto (odor). ');
  });
  test("the sheet: a header line right under the place line, full words for VoiceOver; no record, no note, no brackets", () => {
    const sheet = renderEventSheet(i, meta, now);
    const since = clock(T * 1000);
    expect(sheet).toContain(`</p><p class="shwas"><span aria-hidden="true">Was High for 12 min, since ${since}</span><span class="vh">Was High for 12 minutes, since ${since}</span></p><ol class="rec"`);
    expect(sheet).toContain('<p class="shsub">Purifier · Kitchen · ');
    expect(wasSpoken(row(i).was!)).toBe("Was High for 12 minutes");
    const recs = eventRecords(i, undefined, now);
    expect(recs.map((r) => r.kind)).toEqual(["Changed"]);
    expect(recs[0]!.more).toBeUndefined();
    expect(sheet).not.toContain("Previous state");
    expect(sheet).not.toMatch(/\(\d+ min\)/);
  });
  test("no duration: no header line", () => {
    const first = pairEntries(parseEntries([at(chg("Auto · Low speed", "Auto · High speed"), 0)], "kitchen", P), now)[0]!;
    expect(sheetWas(first, now)).toBeUndefined();
    expect(renderEventSheet(first, meta, now)).not.toContain("shwas");
  });
  test("across midnight the sheet names the start's day", () => {
    const late = Math.floor(new Date(2026, 11, 3, 23, 40).getTime() / 1000);
    const x = pairEntries(parseEntries([{ s: JSON.stringify(chg("Auto · Low speed", "Auto · High speed")), lc: late }, { s: JSON.stringify(chg("Auto · High speed", "Auto · Medium speed")), lc: late + 3600 }], "k", P), new Date(2026, 11, 4, 9).getTime())[0]!;
    expect(sheetWas(x, new Date(2026, 11, 4, 9).getTime())).toEqual({ text: `Was High for 1 h, since yesterday ${clock(late * 1000)}`, spoken: `Was High for 1 hour, since yesterday ${clock(late * 1000)}` });
  });
  test("worked out before any filter (the filtered row's sheet still has it); search doesn't match text the row doesn't show", () => {
    const shown = items.filter((x) => matches(x, parseFilter("?room=kitchen&show=changes&q=medium"), () => meta));
    expect(shown).toHaveLength(1);
    expect(sheetWas(shown[0]!, now)?.text).toStartWith("Was High for 12 min");
    expect(renderResults(items, now, parseFilter("?show=changes"), ["Kitchen"], () => meta)).not.toContain("Was ");
    expect(matches(i, parseFilter("?q=was high"), () => meta)).toBe(false);
  });
  test("Status tiles and the Home button stay as they were", () => {
    expect(renderHistoryButton(items, now, "Activity log", "path:/x", { text: "On · Auto · Medium speed", on: true })).not.toContain("Was ");
    expect(summary(items, now)).not.toContain("Was ");
  });
});

describe("grouped command rows: the state before the command", () => {
  test("applied: the sheet header says how long the state the command changed had lasted; the row stays clean", () => {
    const items = pairEntries(parseEntries([
      at(chg("Auto · Low speed", "Auto · High speed"), 0),
      at({ t: "cmd", req: "medium", why: "odor", odor: 2, by: "air_control" }, 12),
      at(chg("Auto · High speed", "Manual · Medium speed", ""), 12, 3),
    ], "kitchen", P), now);
    const cmd = items.find((i) => i.kind === "cmd")!;
    expect(was(cmd)).toBe("Was High for 12 min"); // the command asked for a speed: the speed it left
    expect(renderRow(cmd, meta)).toContain('<span class="c">Smell in a dark room · Winix odor Fair</span>');
    const recs = eventRecords(cmd, undefined, now);
    expect(recs.map((r) => r.kind)).toEqual(["Command sent", "Observed"]);
    expect(recs[1]!.more).toBeUndefined();
    expect(renderEventSheet(cmd, meta, now)).toContain(`<p class="shwas"><span aria-hidden="true">Was High for 12 min, since ${clock(T * 1000)}</span>`);
  });
  test("an Auto command names the mode it left; a Turbo command the speed (even when both changed)", () => {
    const items = pairEntries(parseEntries([
      at(chg("Auto · Sleep speed", "Auto · Low speed"), 0),
      at({ t: "cmd", req: "turbo", pm: 31, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }, 125),
      at(chg("Auto · Low speed", "Manual · Turbo", ""), 125, 3),
      at({ t: "cmd", req: "auto", pm: 8, op: "lt", lim: 10, by: "pm25_auto" }, 170),
      at(chg("Manual · Turbo", "Auto · Low speed", ""), 170, 4),
    ], "lr", P), now).filter((i) => i.kind === "cmd");
    expect(items.map((i) => [row(i).what, was(i)])).toEqual([["Auto", "Was Manual for 45 min"], ["Turbo", "Was Low for 2 h 5 min"]]);
  });
  test("stale observations on the way: the state before the command, not the stale one", () => {
    const stale = pairEntries(parseEntries([
      at(chg("Auto · Low speed", "Auto · High speed"), 0),
      at({ t: "cmd", req: "medium", why: "odor", odor: 2, by: "air_control" }, 12),
      at(chg("Auto · High speed", "Auto · Sleep speed", ""), 12, 30),
      at(chg("Auto · Sleep speed", "Manual · Medium speed", ""), 14),
    ], "kitchen", P), now).find((i) => i.kind === "cmd")!;
    expect(was(stale)).toBe("Was High for 12 min");
  });
  test("not applied: nothing changed, so no duration", () => {
    const echo = { t: "chg", from: "Auto · High speed", to: "Manual · High speed", src: "winix_unit" }; // the purifier reported another state
    const na = pairEntries(parseEntries([at(chg("Auto · Low speed", "Auto · High speed"), 0), at({ t: "cmd", req: "turbo", pm: 30, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }, 12), at(echo, 12, 1)], "k", P), now);
    const r = row(na.find((i) => i.kind === "cmd")!);
    expect([r.flag, r.was]).toEqual(["Not applied", undefined]);
  });
});
