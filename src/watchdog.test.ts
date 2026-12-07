import { describe, expect, test } from "bun:test";
import { type Item, backInCharge, describe as row, eventRecords, heldText, historyCss, isProblem, isShown, openProblem, pairEntries, parseEntries, renderEventSheet, renderHistoryButton, renderRow, renderRows, tierOf } from "./history";
import { renderResults } from "./activity";
import { clock } from "./util";

// The watchdog take-over and Air control's own active rows (owner, 2026-12-05: "Fallback: Auto"; Air control 0.10.0-beta.3)
const T = Math.floor(new Date(2026, 11, 5, 15, 12).getTime() / 1000); // 3:12 PM local
const at = (o: object, s = 0) => ({ s: JSON.stringify({ ...o, at: T + s }), lc: T + s });
const kitchen = { room: "Kitchen", device: "Purifier", type: "purifier" };
const watchdog = { t: "cmd", req: "auto", why: "watchdog", by: "watchdog" };
const toAuto = { t: "chg", from: "Manual · Medium speed", to: "Auto · Low speed", src: "" };
const echoAuto = { t: "chg", from: "Manual · Medium speed", to: "Manual · Low speed", src: "winix_unit" }; // the purifier stayed in Manual: not applied
const items = (rows: ReturnType<typeof at>[], now = (T + 3600) * 1000, src = "k") => pairEntries(parseEntries(rows, src), now);
const takeover = (extra: ReturnType<typeof at>[] = [], now?: number) => items([at(watchdog), at(toAuto, 4), ...extra], now);

describe("the watchdog take-over", () => {
  const all = takeover();
  const i = all[0]!;
  test("applied: Fallback: Auto, Air control stopped responding, by the Air control watchdog", () => {
    expect(row(i)).toMatchObject({ flag: "Fallback", what: "Auto", cause: { text: "Air control stopped responding" }, by: "Air control watchdog", note: "applied in 4 s", level: "caution" });
  });
  test("a prominent row with Home's amber Caution marker", () => {
    const html = renderRow(i, kitchen);
    expect(tierOf(i, kitchen)).toBe("prominent");
    expect(html).toContain('<li class="ev normal prom caution">');
    expect(html).toContain('<ha-icon icon="mdi:alert-circle-outline"></ha-icon>');
    expect(html).toContain('<span class="w"><span class="lead normal">Fallback:</span> <span class="what">Auto</span></span>');
    expect(html).toContain('<span class="c">Air control stopped responding</span><span class="b">Air control watchdog · applied in 4 s</span>');
  });
  test("VoiceOver keeps the order used for Not applied (only air rows lead with their level)", () => {
    expect(renderRow(i, kitchen)).toContain(`aria-label="Purifier · Kitchen. Fallback. Auto. Air control stopped responding. Air control watchdog · applied in 4 s. ${clock((T + 4) * 1000)}. Details"`);
  });
  test("not applied within 6 min: red Not applied, as for any command; waiting before that", () => {
    const na = items([at(watchdog), at(echoAuto, 1)])[0]!;
    expect(row(na)).toMatchObject({ flag: "Not applied", tone: "alert" });
    expect(row(na).level).toBeUndefined();
    expect(renderRow(na, kitchen)).toContain('<ha-icon icon="mdi:alert-outline"></ha-icon>');
    expect(row(items([at(watchdog)], (T + 60) * 1000)[0]!)).toMatchObject({ flag: "Waiting" });
  });
  test("the sheet: the take-over and when Air control was back in charge", () => {
    expect(renderEventSheet(i, kitchen, (T + 3600) * 1000, all)).toContain('<h2 id="sh-t" tabindex="-1">Fallback: Auto · applied in 4 s</h2>');
    expect(renderEventSheet(i, kitchen, (T + 3600) * 1000, all)).toContain('<p class="shwas">Air control not back in charge yet</p>');
    const back = takeover([at({ t: "plan", req: "medium", why: "voc_burst", voc: 260, base: 60, by: "air_control", mode: "active" }, 1680)]);
    const t = back.find((x) => x.kind === "cmd")!;
    expect(renderEventSheet(t, kitchen, (T + 3600) * 1000, back)).toContain(`<p class="shwas">Air control back in charge at ${clock((T + 1680) * 1000)}</p>`);
  });
});

describe("a take-over is a problem until Air control writes again for that room", () => {
  const meta = () => kitchen;
  const now = (T + 3600) * 1000;
  test("open: shown on Home's Activity button and under Problems", () => {
    const all = takeover();
    expect(isProblem(all[0]!)).toBe(true);
    expect(openProblem(all, now, 24, meta)?.kind).toBe("cmd");
    expect(renderResults(all, now, { room: "", show: "problems", q: "" }, ["Kitchen"], meta)).toContain("Fallback:");
  });
  test("ends at any later Air control plan or command for that room (a satisfied plan too, though it isn't shown)", () => {
    for (const later of [
      { t: "plan", req: "auto", pm: 2, op: "lt", lim: 10, by: "air_control", mode: "active", held: "satisfied" },
      { t: "plan", req: "medium", why: "voc_burst", voc: 260, base: 60, by: "air_control", mode: "active", held: "spacing" },
      { t: "cmd", req: "medium", why: "voc_burst", voc: 260, base: 60, by: "air_control" },
    ]) {
      // a command Air control sends is applied here (one not applied would be its own problem)
      const all = takeover([at(later, 600), ...(later.t === "cmd" ? [at({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "" }, 602)] : [])]);
      expect(openProblem(all, now, 24, meta)).toBeUndefined();
      expect(backInCharge(all.find((x) => x.kind === "cmd" && x.entry.by === "watchdog")!, all)).toBe((T + 600) * 1000);
    }
  });
  test("another room's Air control entries or a person's change don't end it; older than 24 h it's no longer raised", () => {
    const other = pairEntries([...parseEntries([at(watchdog), at(toAuto, 4)], "k"), ...parseEntries([at({ t: "cmd", req: "medium", why: "voc_burst", voc: 260, base: 60, by: "air_control" }, 600), at({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "" }, 602)], "lr")], now);
    expect(openProblem(other, now, 24, meta)?.entry.source).toBe("k");
    const person = takeover([at({ t: "chg", from: "Auto · Low speed", to: "Manual · High speed", src: "user", who: "Sam" }, 600)]);
    expect(openProblem(person, now, 24, meta)).toBeDefined();
    const day = (T + 25 * 3600) * 1000;
    expect(openProblem(takeover([], day), day, 24, meta)).toBeUndefined();
  });
});

describe("Air control's active rows", () => {
  test("its commands: standard rows from 'Air control', reasons worded like the legacy ones", () => {
    const cmd = items([at({ t: "cmd", req: "medium", pm: 18.2, op: "ge", lim: 15, ref: "WHO", by: "air_control" }), at({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "", state_source: "poll" }, 1)])[0]!;
    expect(row(cmd)).toMatchObject({ what: "Medium", cause: { text: "PM2.5 18 µg/m³ ≥\u00a0WHO\u00a015" } /* the comparison never wraps */, by: "Air control", note: "applied in 1 s" });
    expect(tierOf(cmd, kitchen)).toBe("standard");
    const pw = items([at({ t: "cmd", req: "plasmawave_off", why: "plasmawave", by: "air_control" })], (T + 30) * 1000)[0]!;
    expect([row(pw).what, row(pw).cause.text]).toEqual(["PlasmaWave off", "PlasmaWave is always kept off"]);
    const on = items([at({ t: "cmd", req: "auto", on: 1, why: "fan_off", by: "air_control" })], (T + 30) * 1000)[0]!;
    expect(row(on).what).toBe("Turn on · Auto");
  });
  test("a sent plan folds into its command; a held plan stays its own row", () => {
    const plan = { t: "plan", req: "medium", why: "voc_burst", voc: 255, base: 48, by: "air_control", mode: "active" };
    const sent = items([at(plan), at({ t: "cmd", req: "medium", why: "voc_burst", voc: 255, base: 48, by: "air_control" }, 1), at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "", state_source: "poll" }, 2)]);
    expect(sent.map((x) => x.kind)).toEqual(["cmd"]);
    expect(eventRecords(sent[0]!).map((r) => r.kind)).toEqual(["Decided", "Command sent", "Observed"]);
    const held = items([at({ ...plan, held: "waiting" }), at({ t: "cmd", req: "medium", why: "voc_burst", voc: 255, base: 48, by: "air_control" }, 30)], (T + 60) * 1000);
    expect(held.map((x) => x.kind).sort()).toEqual(["cmd", "plan"]);
  });
  test("why a plan wasn't sent, in words", () => {
    const until = T + 3480;
    expect([
      heldText({ held: "person", until }), heldText({ held: "budget", until }), heldText({ held: "spacing" }),
      heldText({ held: "unavailable" }), heldText({ held: "waiting" }), heldText({ held: "satisfied" }), heldText({}),
    ]).toEqual([
      `a person's change, held until ${clock(until * 1000)}`, `hourly limit, until ${clock(until * 1000)}`, "too soon after the last change",
      "purifier offline", "waiting for the purifier's report", "", "",
    ]);
  });
  test("a held plan: a quiet 'Not sent' annotation (no Shadow mode label), its reason on the quiet line and in the sheet", () => {
    const p = items([at({ t: "plan", req: "turbo", pm: 31, op: "ge", lim: 25, ref: "EU", by: "air_control", mode: "active", held: "budget", until: T + 1800 })])[0]!;
    const html = renderRow(p, kitchen);
    expect(html).toContain('<li class="ev plan note">');
    expect(html).toContain('<span class="lead plan">Not sent:</span> <span class="what">Turbo</span>');
    expect(html).not.toContain("Shadow mode");
    expect(html).toContain(`<span class="seg">hourly limit, until ${clock((T + 1800) * 1000)}</span>`);
    expect(eventRecords(p)[0]!.note).toBe(`Not sent: hourly limit, until ${clock((T + 1800) * 1000)}`);
  });
  test("a satisfied plan (the purifier already does it) isn't shown anywhere, and isn't counted", () => {
    const all = items([at({ t: "plan", req: "auto", pm: 2, op: "lt", lim: 10, by: "air_control", mode: "active", held: "satisfied" }), at({ t: "chg", from: "Auto · Low speed", to: "Auto · Sleep speed", src: "winix_auto" }, 60)]);
    expect(all.filter(isShown).map((x) => x.kind)).toEqual(["chg"]);
    expect(renderRows(all, (T + 3600) * 1000, () => kitchen, "Activity")).not.toContain("Not sent");
    const res = renderResults(all, (T + 3600) * 1000, { room: "", show: "all", q: "auto" }, ["Kitchen"], () => kitchen);
    expect(res).toContain("<span>1 event</span>");
    expect(renderHistoryButton([...all].reverse() as Item[], (T + 3600) * 1000, "Activity log", "path:/x")).not.toContain("Not sent");
  });
});

describe("Home's Activity button", () => {
  const all = takeover();
  const html = renderHistoryButton([all[0]!], (T + 3600) * 1000, "Activity log", "path:/a", undefined, () => kitchen);
  test("a take-over: the same words, with the amber Caution marker", () => {
    expect(html).toContain('<button class="hb normal caution"');
    expect(html).toContain('<ha-icon icon="mdi:alert-circle-outline"></ha-icon>');
    expect(html).toContain('<span class="lead normal">Fallback:</span> <span class="what">Auto</span>');
    expect(html).toContain("Air control stopped responding");
  });
  test("the second line wraps; it is never cut", () => {
    const rule = historyCss.split("\n").find((l) => l.includes(".hb .sub {"))!;
    expect(rule).not.toContain("ellipsis");
    expect(rule).not.toContain("nowrap");
    expect(rule).toContain("overflow-wrap: anywhere");
  });
});

describe("render check fixes (review §9)", () => {
  const now = (T + 2 * 3600) * 1000;
  const meta = () => kitchen;
  const applied = (s: number) => at({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "" }, s);
  test("Home shows the worst open problem: a resolved take-over isn't shown; the open Not applied is", () => {
    // the screenshot's data: Kitchen taken over at 3:12, Air control back at 3:40; Bedroom's take-over not applied at 3:20
    const all = pairEntries([
      ...parseEntries([at(watchdog), at(toAuto, 4), at({ t: "cmd", req: "medium", why: "voc_burst", voc: 260, base: 60, by: "air_control" }, 1680), applied(1684)], "k"),
      ...parseEntries([at(watchdog, 480), at(echoAuto, 481)], "br"),
    ], now);
    expect(openProblem(all, now, 24, meta)?.entry.source).toBe("br");
  });
  test("an open Not applied (red) outranks a newer open Fallback (amber)", () => {
    const all = pairEntries([...parseEntries([at(watchdog, 600), at(toAuto, 604)], "k"), ...parseEntries([at(watchdog), at(echoAuto, 1)], "br")], now);
    const p = openProblem(all, now, 24, meta)!;
    expect([p.entry.source, row(p).flag]).toEqual(["br", "Not applied"]);
    const fallbackOnly = pairEntries(parseEntries([at(watchdog, 600), at(toAuto, 604)], "k"), now);
    expect(row(openProblem(fallbackOnly, now, 24, meta)!).flag).toBe("Fallback");
  });
  test("red lead words use primary text (red text fails contrast at 17 px); the red marker carries the colour", () => {
    expect(historyCss).toContain(".lead.alert { color: var(--primary-text-color); }");
    expect(historyCss).toContain(".hb .sub2.alert .why { color: var(--primary-text-color); font-weight: 600; }");
    expect(historyCss).not.toMatch(/\.lead\.alert \{ color: var\(--error-color\)/);
  });
  test("a wrapped quiet line never starts with '·': each part carries the separator after it", () => {
    const p = items([at({ t: "plan", req: "auto", pm: 8, op: "lt", lim: 10, by: "air_control", mode: "active", held: "spacing" })])[0]!;
    const html = renderRow(p, kitchen);
    expect(html).toContain('<span class="seg">Purifier · Kitchen ·</span> ');
    expect(html).toContain('10 ·</span> too soon after the last change</span>'); // the separator ends the line before; a long last part may wrap
    expect(html).not.toMatch(/<span class="seg">·|> · </);
  });
  test("held reasons read the same on the row and in the sheet (the row is history)", () => {
    const until = T + 2580;
    const p = items([at({ t: "plan", req: "turbo", pm: 31, op: "ge", lim: 25, ref: "EU", by: "air_control", mode: "active", held: "budget", until })])[0]!;
    const words = `hourly limit, until ${clock(until * 1000)}`;
    expect(renderRow(p, kitchen)).toContain(words);
    expect(renderEventSheet(p, kitchen, now)).toContain(`Not sent: ${words}`);
  });
});
