import { describe, expect, test } from "bun:test";
import { pairEntries, parseEntries, renderRow, setMe } from "./history";
import { renderHome, renderSheet } from "./home-layout";
import { homeView, validate } from "./model";
import { levelSince, missingSince, outdoorPanel, outdoorProblem, outdoorView } from "./outdoor";
import { clock } from "./util";
import { type WindowConfig, parseWinRows, windowState } from "./windows";

// Made-up rooms and windows (this repo is public). Times local.
const t = (h: number, m: number) => new Date(2026, 11, 9, h, m).getTime() / 1000;
const NOW = t(10, 19) * 1000;
const st = (state: string, unit?: string, attributes: Record<string, unknown> = {}) => ({ state, attributes: { ...(unit ? { unit_of_measurement: unit } : {}), ...attributes } });
const lvl = (from: string, to: string, at: number, x: object = {}) => ({ s: JSON.stringify({ t: "lvl", from, to, avg: 16.4, by: "outdoor_air_log", ...x, at }), lc: at });
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const labels = (html: string) => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]!.replace(/&#39;/g, "'"));

const OUT = { level: "sensor.out_level", average: "sensor.out_avg", latest: "sensor.out_pm", log: "input_text.out_log" };
const config = (o: object = {}) =>
  validate({
    layout: "home",
    rooms: [
      { name: "Den", co2: "sensor.den_co2", pm25: "sensor.den_pm" },
      { name: "Office", co2: "sensor.office_co2", pm25: "sensor.office_pm" },
    ],
    outdoor: OUT,
    ...o,
  });
const states = (level: string, x: Record<string, unknown> = {}) => ({
  "sensor.den_co2": st("620", "ppm"),
  "sensor.office_co2": st("640", "ppm"),
  "sensor.den_pm": st("6", "µg/m³"),
  "sensor.office_pm": st("8", "µg/m³"),
  "sensor.out_level": st(level),
  "sensor.out_avg": st("18.3", "µg/m³"),
  "sensor.out_pm": st("21", "µg/m³"),
  ...x,
});
const MISSING = [lvl("ok", "missing", t(10, 12), { why: "stale", last: t(9, 12), avg: undefined })];
const DEN: WindowConfig = { id: "den_south", entity: "input_boolean.window_den_south", log: "input_text.window_den_south_log", name: "Den", label: "Den south window" };

describe("the level and since when (one level sensor; the log says since when)", () => {
  test("Caution counts from the run's start, through a step up to Warning and back; Warning from its own row; ok breaks the run", () => {
    const rows = [lvl("ok", "caution", t(9, 31)), lvl("caution", "warning", t(9, 48)), { s: JSON.stringify({ t: "start", by: "generator", v: { g: "1" }, at: t(9, 50) }), lc: t(9, 50) }, lvl("warning", "caution", t(10, 42))];
    expect(levelSince(rows, "caution")).toBe(t(9, 31) * 1000);
    expect(levelSince(rows.slice(0, 2), "warning")).toBe(t(9, 48) * 1000);
    expect(levelSince([...rows, lvl("caution", "ok", t(11, 25)), lvl("ok", "caution", t(12, 0))], "caution")).toBe(t(12, 0) * 1000);
    expect(levelSince([], "caution")).toBeUndefined();
  });
  test("no panel at ok, unknown or without config; missing shows no old number, its time from the log's missing row", () => {
    expect(outdoorView(config(), states("ok"), [], undefined)).toBeUndefined();
    expect(outdoorView(config(), states("unknown"), [], undefined)).toBeUndefined();
    expect(outdoorView(config({ outdoor: undefined }), states("caution"), [], undefined)).toBeUndefined();
    const m = outdoorView(config(), states("missing"), MISSING, undefined)!;
    expect([m.level, m.avg, m.latest, m.last]).toEqual(["missing", undefined, undefined, t(9, 12) * 1000]);
    // no missing row (or a newer row since): no time
    expect(outdoorView(config(), states("missing"), [], undefined)!.last).toBeUndefined();
    expect(missingSince([...MISSING, lvl("missing", "caution", t(10, 30))])).toBeUndefined();
  });
  test("the average and the latest come from their own sensors (the level has no attributes)", () => {
    const o = outdoorView(config(), states("caution", { "sensor.out_avg": st("unknown"), "sensor.out_pm": st("unavailable") }), [], undefined)!;
    expect([o.avg, o.latest]).toEqual([undefined, undefined]);
    expect(outdoorView(config({ outdoor: { level: OUT.level, average: OUT.average } }), states("caution"), [], undefined)!.latest).toBeUndefined();
  });
  test("the Inside row only while every room's PM2.5 is within limits (else the Air panel has it)", () => {
    expect(outdoorView(config(), states("caution"), [], undefined)!.inside).toEqual({ where: "Office", value: 8 });
    expect(outdoorView(config(), states("caution", { "sensor.office_pm": st("16", "µg/m³") }), [], undefined)!.inside).toBeUndefined();
  });
  test("Inside: not 'within limits' while a room's PM2.5 has no value (offline)", () => {
    expect(outdoorView(config(), states("caution", { "sensor.office_pm": st("unavailable") }), [], undefined)!.inside).toBeUndefined();
  });
  test("a broken level sensor is never silent: unavailable for 5 min, or gone, shows 'Outdoor level not known'", () => {
    const now = t(10, 19) * 1000;
    const un = (min: number) => ({ "sensor.out_level": { state: "unavailable", attributes: {}, last_changed: new Date(now - min * 60_000).toISOString() } });
    expect(outdoorView(config(), states("ok", un(2)), [], undefined, now)).toBeUndefined(); // a restart's moment: quiet
    const o = outdoorView(config(), states("ok", un(6)), [], [windowState(DEN, "off", [], NOW)], now)!;
    expect([o.level, o.gone, o.last]).toEqual(["missing", true, now - 6 * 60_000]);
    const html = outdoorPanel(o, now);
    expect(plain(html)).toBe(`Outside air Outdoor level not known since ${clock(now - 6 * 60_000)} Windows All recorded closed`);
    expect(html).toContain("mdi:help-circle-outline");
    expect(labels(html)[0]).toBe(`Outdoor level not known since ${clock(now - 6 * 60_000)}: Outside air.`);
    const gone = { ...states("ok") } as Record<string, unknown>;
    delete gone["sensor.out_level"];
    const g = gone as Parameters<typeof outdoorView>[1];
    expect(outdoorView(config(), g, [], undefined, now, now - 60_000)).toBeUndefined();
    expect(plain(outdoorPanel(outdoorView(config(), g, [], undefined, now, now - 10 * 60_000)!, now))).toBe("Outside air Outdoor level not known");
  });
  test("`outdoor` needs a level and an average", () => {
    expect(() => config({ outdoor: { level: "sensor.x" } })).toThrow(/outdoor/);
  });
});

describe("the panel: facts only, neutral words (owner decisions 1, 4, 5)", () => {
  const closed = [windowState(DEN, "off", [], NOW)];
  test("Caution: the average, the latest, since when the average is above 15; windows; inside", () => {
    const o = outdoorView(config(), states("caution"), [lvl("ok", "caution", t(9, 31))], closed)!;
    const html = outdoorPanel(o, NOW);
    expect(plain(html)).toBe(
      `Outside air Limits › Caution: PM2.5 above 15, the WHO 24-hour guideline value Outside PM2.5, 30-min average 18 µg/m³ latest 21 · average above 15 since ${clock(t(9, 31) * 1000)} Windows All recorded closed Inside PM2.5 within limits 8 µg/m³ highest: Office`,
    );
    expect(html).toContain("· average above 15 since"); // the separator ends a line, never starts one
    expect(labels(html)).toEqual([
      "Caution: Outside air. PM 2.5 above 15, the WHO 24-hour guideline value, 30-minute average 18 micrograms per cubic metre. Windows all recorded closed. Show limits and sources.",
      `Caution: Outside, PM 2.5 30-minute average 18, latest 21, average above 15 since ${clock(t(9, 31) * 1000)}`,
      "Windows, all recorded closed. Opens the window buttons",
      "Inside, PM 2.5 within limits, 8 micrograms per cubic metre, highest Office",
    ]);
    expect(html).not.toMatch(/smok|close the|keep/i); // no advice, no "smoky"
  });
  test("Warning with a window found open: 'at least'; held below 25 by the hysteresis: 'at Warning since'", () => {
    const rows = parseWinRows([
      { s: JSON.stringify({ t: "win", to: "closed", how: "now", by: "user", who: "Alex", at: t(8, 40) }), lc: t(8, 40) },
      { s: JSON.stringify({ t: "win", to: "open", how: "found", nb: t(8, 40), by: "user", who: "Alex", at: t(9, 57) }), lc: t(9, 57) },
    ]);
    const open = [windowState(DEN, "on", rows, NOW)];
    const log = [lvl("ok", "caution", t(9, 31)), lvl("caution", "warning", t(9, 48))];
    const html = outdoorPanel(outdoorView(config(), states("warning", { "sensor.out_avg": st("27.1"), "sensor.out_pm": st("30") }), log, open)!, NOW);
    expect(plain(html)).toContain("Warning: PM2.5 above 25, the EU daily limit value");
    expect(plain(html)).toContain(`Den Window recorded open Open for at least 22 min · found open ${clock(t(9, 57) * 1000)}`);
    expect(labels(html)[2]).toBe(`Den window, recorded open for at least 22 minutes, found open ${clock(t(9, 57) * 1000)}. Opens the window buttons`);
    const held = outdoorPanel(outdoorView(config(), states("warning", { "sensor.out_avg": st("23.6") }), log, open)!, NOW);
    expect(plain(held)).toContain(`latest 21 · at Warning since ${clock(t(9, 48) * 1000)}`);
  });
  test("windows not configured: no window rows; a window whose record isn't known says so", () => {
    expect(plain(outdoorPanel(outdoorView(config(), states("caution"), [], undefined)!, NOW))).not.toContain("Window");
    const unknown = [windowState(DEN, undefined, [], NOW)];
    expect(plain(outdoorPanel(outdoorView(config(), states("caution"), [], unknown)!, NOW))).toContain("Den Window record not known");
  });
  test("missing: grey, a heading (no limit crossed), no old number, the window rows", () => {
    const html = outdoorPanel(outdoorView(config(), states("missing"), MISSING, [windowState(DEN, "off", [], NOW)])!, NOW);
    expect(html).toContain('class="panel full offline out"');
    expect(html).not.toContain("sheet:limits");
    expect(html).not.toContain("µg");
    expect(plain(html)).toBe(`Outside air Outdoor reading missing since ${clock(t(9, 12) * 1000)} Windows All recorded closed`);
    expect(labels(html)[0]).toBe(`Outdoor reading missing since ${clock(t(9, 12) * 1000)}: Outside air.`);
    const notime = outdoorPanel(outdoorView(config(), states("missing"), [], undefined)!, NOW);
    expect(plain(notime)).toBe("Outside air Outdoor reading missing");
    expect(labels(notime)[0]).toBe("Outdoor reading missing: Outside air.");
  });
});

describe("order on Home: by level, indoor first at the same level (decision 2), missing below every indoor panel", () => {
  const order = (level: string, indoorCo2?: string) => {
    const c = config();
    const s = states(level, indoorCo2 ? { "sensor.den_co2": st(indoorCo2, "ppm") } : {});
    const o = outdoorView(c, s, [lvl("ok", level, t(9, 31))], undefined);
    const html = renderHome(homeView(c, s), c, "", undefined, o ? { level: o.level, html: outdoorPanel(o, NOW) } : undefined);
    return [...html.matchAll(/class="panel full (\w+)( out)?"/g)].map((m) => `${m[2] ? "outdoor" : "indoor"} ${m[1]}`);
  };
  test("nothing outdoor: today's Home", () => expect(order("ok")).toEqual([]));
  test("outdoor alone tops Home", () => expect(order("caution")).toEqual(["outdoor caution"]));
  test("same level: indoor Caution, then outdoor Caution", () => expect(order("caution", "1240")).toEqual(["indoor caution", "outdoor caution"]));
  test("by level: indoor Warning over outdoor Caution", () => expect(order("caution", "2140")).toEqual(["indoor warning", "outdoor caution"]));
  test("by level: outdoor Warning over indoor Caution", () => expect(order("warning", "1240")).toEqual(["outdoor warning", "indoor caution"]));
  test("missing: below the indoor panels", () => expect(order("missing", "1240")).toEqual(["indoor caution", "outdoor offline"]));
  test("the Limits sheet: the outdoor entry after the indoor ones of its level, WHO / EU, 30-minute average, the station", () => {
    const c = config({ outdoor: { ...OUT, source: "a public monitor nearby" } });
    const s = states("caution", { "sensor.den_co2": st("1240", "ppm") });
    const sheet = plain(renderSheet(homeView(c, s), "", [outdoorProblem(outdoorView(c, s, [], undefined)!)!]));
    expect(sheet.indexOf("Den")).toBeLessThan(sheet.indexOf("Outside"));
    expect(sheet).toContain("Outside · PM2.5, 30-min average 18 µg/m³ Limit 15 µg/m³ · WHO 24-hour guideline , applied here to a 30-minute average; reading: a public monitor nearby");
  });
});

describe("Activity: the outdoor level's rows and the left-open push's row, neutral words, one spoken form", () => {
  const meta = { room: "Outside", device: "Outside air", type: "outdoor" };
  const rows = [lvl("ok", "caution", t(9, 31)), lvl("caution", "warning", t(9, 48), { avg: 25.3 }), lvl("warning", "ok", t(11, 25), { avg: 13.4 }), lvl("ok", "missing", t(12, 12), { why: "stale", last: t(11, 12), avg: undefined })];
  test("quiet rows, room Outside; the level first for VoiceOver", () => {
    const items = pairEntries(parseEntries(rows, "o"), NOW);
    expect(items.map((i) => plain(renderRow(i, meta)))).toEqual([
      `Outdoor reading missing since ${clock(t(11, 12) * 1000)} ${clock(t(12, 12) * 1000)} Outside`,
      `Back within limits ${clock(t(11, 25) * 1000)} Outside · 30-min average 13`,
      `Warning: PM2.5 above 25, the EU daily limit value ${clock(t(9, 48) * 1000)} Outside · 30-min average 25`,
      `Caution: PM2.5 above 15, the WHO 24-hour guideline value ${clock(t(9, 31) * 1000)} Outside · 30-min average 16`,
    ]);
    expect(items.every((i) => renderRow(i, meta).includes('class="ev quiet'))).toBe(true);
    expect(labels(renderRow(items[3]!, meta))[0]).toBe(`Caution: Outside. PM 2.5 above 15, the WHO 24-hour guideline value. 30-minute average 16. ${clock(t(9, 31) * 1000)}. Details`);
  });
  test("the push's row: the code smoky in neutral words with the panel's number; never 'Smoky'", () => {
    setMe("Alex");
    const w = [
      { s: JSON.stringify({ t: "win", to: "open", how: "now", by: "user", who: "Alex", at: t(9, 50) }), lc: t(9, 50) },
      { s: JSON.stringify({ t: "nudge", why: "smoky", since: t(9, 50), min: 10, avg: 26.1, by: "window_left_open", at: t(10, 0) }), lc: t(10, 0) },
      { s: JSON.stringify({ t: "nudge", why: "smoky", since: t(9, 50), min: 10, by: "window_left_open", at: t(10, 1) }), lc: t(10, 1) },
    ];
    const items = pairEntries(parseEntries(w, "w"), NOW).filter((i) => i.kind === "nudge");
    const m = { room: "Den", device: "Den window", type: "window" };
    expect(plain(renderRow(items[1]!, m))).toBe(`Reminder sent: Den window open 10 min ${clock(t(10, 0) * 1000)} Den · Outdoor PM2.5 above 25, the EU daily limit value · 30-min average 26`);
    expect(plain(renderRow(items[0]!, m))).toContain("Den · Outdoor PM2.5 above 25, the EU daily limit value"); // no avg yet: no number
    expect(labels(renderRow(items[1]!, m))[0]).toBe(`Window, Den. Reminder sent: Den window open 10 minutes. Outdoor PM 2.5 above 25, the EU daily limit value, 30-minute average 26. ${clock(t(10, 0) * 1000)}. Details`);
    expect(items.map((i) => renderRow(i, m)).join("")).not.toMatch(/smoky/i);
    setMe("");
  });
});
