import { describe, expect, test } from "bun:test";
import { changeLine, changeSentence, downLine, lasted, obsLine, parseChanges } from "./air-change";
import { describe as row, eventRecords, pairEntries, parseEntries, renderEventSheet, renderHistoryButton, renderRow, summary } from "./history";
import { matches, parseFilter } from "./activity";
import { homeView, validate, watched } from "./model";
import { renderHome, rowLabel } from "./home-layout";
import { clock } from "./util";

// 2026-12-04 (the event that started this): Bedroom VOC 130 → 485 since 10:54, the Living Room 6 min later.
const S = (h: number, m: number) => new Date(2026, 11, 4, h, m).getTime() / 1000; // epoch s, local time
const at1054 = S(10, 54);
const t = (s: number) => clock(s * 1000); // the clock in the test's locale ("10:54 AM")
const st = (state: string, unit?: string, extra: Record<string, unknown> = {}) => ({ state, attributes: { ...(unit ? { unit_of_measurement: unit } : {}), ...extra } });
const change = (reading: string, from: number, fromAt: number, now: number, also: string[] = [], unit?: string) => ({
  reading, dir: "up", from, from_at: fromAt, now, peak: now, peak_at: fromAt + 600, also_in: also, ...(unit ? { unit } : {}),
});
const sensor = (main: string, ...changes: object[]) => st(main, undefined, { changes, room: "x" });

describe("wording: Home's sentence and the line under a reading", () => {
  const c = (reading: string, from = 100) => parseChanges(sensor(reading, change(reading, from, at1054, 400)))[0]!;
  test("one reading, one room: named", () => {
    expect(changeSentence([{ where: "Office", change: c("pm25") }])).toBe("PM2.5 rose sharply in Office");
  });
  test("one reading, several rooms: counted (the rows name them)", () => {
    expect(changeSentence([{ where: "Bedroom", change: c("voc") }, { where: "Living Room", change: c("voc") }])).toBe("VOC rose sharply in 2 rooms");
  });
  test("several readings in one room, and in different rooms (main reading first)", () => {
    expect(changeSentence([{ where: "Bedroom", change: c("voc") }, { where: "Bedroom", change: c("pm25") }])).toBe("PM2.5 and VOC rose sharply in Bedroom");
    expect(changeSentence([{ where: "Bedroom", change: c("voc") }, { where: "Living Room", change: c("voc") }, { where: "Office", change: c("pm25") }])).toBe(
      "PM2.5 rose sharply in Office, VOC in 2 rooms",
    );
    expect(changeSentence([])).toBe("");
  });
  test("the line: clock time, the reading's own unit, whole numbers, no percentages", () => {
    expect(changeLine(c("voc", 130))).toBe(`up from 130 since ${t(at1054)}`);
    expect(changeLine(c("pm25", 0.4))).toBe(`up from 0 µg/m³ since ${t(at1054)}`);
    expect(changeLine(c("co2", 612))).toBe(`up from 612 ppm since ${t(at1054)}`);
    expect(changeLine(c("voc", 130))).not.toMatch(/%|ago/);
  });
  test("the Activity line: from → to since, also in", () => {
    expect(obsLine(130, 485, "", at1054 * 1000, ["Living Room"])).toBe(`130 → 485 since ${t(at1054)}, also in Living Room`);
    expect(obsLine(0, 12.4, "µg/m³", at1054 * 1000, [])).toBe(`0 → 12 µg/m³ since ${t(at1054)}`);
    expect(obsLine(130, 485, "", undefined, ["Living Room", "Bedroom"])).toBe("130 → 485, also in Living Room and Bedroom");
  });
});

describe("the change sensor (data contract)", () => {
  test("none, unavailable and junk show nothing; main reading first; times in s, ms or ISO", () => {
    expect(parseChanges(undefined)).toEqual([]);
    expect(parseChanges(st("none", undefined, { changes: [] }))).toEqual([]);
    expect(parseChanges(st("unavailable"))).toEqual([]);
    expect(parseChanges(sensor("voc", { reading: "voc", dir: "down", from: 400, from_at: at1054, now: 100 }, { reading: "voc", dir: "up", from: "x" }))).toEqual([]);
    const cs = parseChanges(sensor("pm25", change("voc", 130, at1054, 485, ["Living Room"]), change("pm25", 0, new Date(at1054 * 1000).toISOString(), 12, [], "µg/m³")));
    expect(cs.map((c) => [c.reading, c.label, c.unit, c.from, c.since, c.also])).toEqual([
      ["pm25", "PM2.5", "µg/m³", 0, at1054 * 1000, []],
      ["voc", "VOC", "", 130, at1054 * 1000, ["Living Room"]],
    ]);
  });
});

// Home: three monitor rooms, as the generator configures them
const rooms = ["living_room:Living Room", "bedroom:Bedroom", "office:Office"].map((x) => {
  const [k, name] = x.split(":") as [string, string];
  return { name, path: `/${k}`, co2: `c.${k}`, pm25: `p.${k}`, temperature: `t.${k}`, humidity: `h.${k}`, voc: `v.${k}`, change: `sensor.${k}_air_change` };
});
const cfg = validate({ layout: "home", status_path: "/air-quality", rooms });
const steady = (over: Record<string, ReturnType<typeof st>> = {}) => {
  const s: Record<string, ReturnType<typeof st>> = {};
  for (const k of ["living_room", "bedroom", "office"]) {
    Object.assign(s, { [`c.${k}`]: st("520", "ppm"), [`p.${k}`]: st("1", "µg/m³"), [`t.${k}`]: st("70", "°F"), [`h.${k}`]: st("45", "%"), [`v.${k}`]: st("90"), [`sensor.${k}_air_change`]: st("none", undefined, { changes: [] }) });
  }
  return { ...s, ...over };
};
// today: Bedroom and Living Room VOC rose; Office has a steady CO₂ and VOC caution
const today = steady({
  "v.bedroom": st("478"), "sensor.bedroom_air_change": sensor("voc", change("voc", 130, at1054, 478, ["Living Room"])),
  "v.living_room": st("352"), "sensor.living_room_air_change": sensor("voc", change("voc", 110, S(11, 0), 352, ["Bedroom"])),
  "c.office": st("1033", "ppm"), "v.office": st("486"),
});
// a single PM2.5 rise below the caution level (15): nothing is over a limit
const pmOnly = steady({ "p.office": st("12", "µg/m³"), "sensor.office_air_change": sensor("pm25", change("pm25", 0, at1054, 12, [], "µg/m³")) });

describe("Home's Air panel: what changed comes first", () => {
  test("the change sensors are watched, so the card redraws", () => {
    expect(watched(cfg)).toContain("sensor.bedroom_air_change");
  });
  test("rows with a change sort first within their level, then the steady rows (unchanged)", () => {
    const v = homeView(cfg, today);
    expect(v.problems.map((p) => `${p.where} ${p.what} ${p.value}${p.change ? " *" : ""}`)).toEqual([
      "Living Room VOC 352 *", "Bedroom VOC 478 *", "Office CO₂ 1033", "Office VOC 486",
    ]);
    expect(v.within).toEqual([]);
    expect(v.counts).toBe("4 cautions");
  });
  test("today: the head says what happened after its level; the line sits under the reading", () => {
    const html = renderHome(homeView(cfg, today), cfg);
    expect(html).toContain('<span class="strong">Caution:</span> VOC rose sharply in 2 rooms');
    expect(html).toContain(`<span class="pc">up from 130 since ${t(at1054)}</span>`);
    expect(html).toContain('aria-label="Air caution: 4 cautions. VOC rose sharply in 2 rooms. Show limits and sources"');
    expect(html.match(/class="pc"/g)?.length).toBe(2); // steady rows unchanged
    for (const m of html.matchAll(/class="pc">([^<]*)</g)) expect(m[1]).not.toMatch(/%|ago|[↑↗]/); // no percentages, no "N min ago", no bare arrows
  });
  test("VoiceOver: level, room, reading, value, then the change", () => {
    const v = homeView(cfg, today);
    expect(v.problems.map(rowLabel)).toEqual([
      `Caution: Living Room, VOC 352, up from 110 since ${t(S(11, 0))}`,
      `Caution: Bedroom, VOC 478, up from 130 since ${t(at1054)}`,
      "Caution: Office, CO2 1033 ppm",
      "Caution: Office, VOC 486",
    ]);
  });
  test("a rise within the limits: its own quiet panel, honest level in words, no colour, no limits sheet", () => {
    const v = homeView(cfg, pmOnly);
    expect(v.problems).toEqual([]);
    expect(v.worst).toBe("ok");
    expect(v.within.map((p) => `${p.where} ${p.what} ${p.value} ${p.unit}`)).toEqual(["Office PM2.5 12 µg/m³"]);
    const html = renderHome(v, cfg);
    expect(html).toContain('class="panel full ok"');
    expect(html).not.toMatch(/panel full (caution|warning)/);
    expect(html).toContain('<span class="strong">Within limits:</span> PM2.5 rose sharply in Office');
    expect(html).not.toContain("Limits ›");
    expect(html).not.toContain("sheet:limits");
    expect(html).toContain('role="heading" aria-level="2" aria-label="Air, within limits: PM2.5 rose sharply in Office"');
    expect(rowLabel(v.within[0]!)).toBe(`Within limits: Office, PM2.5 12 µg/m³, up from 0 µg/m³ since ${t(at1054)}`);
  });
  test("a rise within the limits next to a caution: the caution panel first, then the quiet one", () => {
    const html = renderHome(homeView(cfg, { ...pmOnly, "c.bedroom": st("1100", "ppm") }), cfg);
    expect([...html.matchAll(/class="panel full (\w+)"/g)].map((m) => m[1])).toEqual(["caution", "ok"]);
    expect(html.match(/<span>Air<\/span>/g)?.length).toBe(1);
  });
  test("no changes: Home looks exactly as without change sensors", () => {
    const plain = validate({ layout: "home", status_path: "/air-quality", rooms: rooms.map(({ change: _, ...r }) => r) });
    const calm = steady({ "c.office": st("1033", "ppm"), "v.office": st("486") });
    expect(renderHome(homeView(cfg, calm), cfg)).toBe(renderHome(homeView(plain, calm), plain));
    expect(renderHome(homeView(cfg, steady()), cfg)).not.toContain('class="panel');
  });
  test("NOx (not otherwise on Home) takes its value from the change", () => {
    const v = homeView(cfg, steady({ "sensor.bedroom_air_change": sensor("nox", change("nox", 1, at1054, 14)) }));
    expect(v.within.map((p) => `${p.what} ${p.value}|${p.unit}`)).toEqual(["NOx 14|"]);
  });
});

describe("Activity: an air observation (obs) row", () => {
  const T = S(11, 18);
  const obs = { t: "obs", what: "voc", dir: "up", from: 130, to: 485, since: at1054, also: ["Living Room"], at: T };
  const at = (o: object, s: number) => ({ s: JSON.stringify(o), lc: s });
  const now = (T + 600) * 1000;
  const meta = { room: "Bedroom", device: "Purifier", type: "purifier", entity: "fan.winix_bedroom" };
  const items = pairEntries(
    parseEntries([at({ t: "cmd", req: "medium", why: "voc_burst", voc: 300, base: 120, by: "air_control" }, T + 5), at(obs, T), at({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "" }, T + 8)], "br"),
    now,
  );
  const o = items.find((i) => i.kind === "obs")!;
  test("parsed as an observation; stands alone, never pairs with a command", () => {
    expect(items.map((i) => i.kind).sort()).toEqual(["cmd", "obs"]);
    expect(items.find((i) => i.kind === "cmd")).toMatchObject({ status: "applied" });
    expect(parseEntries([at({ t: "obs", what: "voc" }, T)])).toEqual([]); // no numbers: not one of ours
  });
  test("the event leads the main line in words, with its level as on Home; the numbers and when are the detail line", () => {
    expect(row(o)).toMatchObject({ flag: "Caution", level: "caution", what: "VOC rose sharply", cause: { text: `130 → 485 since ${t(at1054)}, also in Living Room` } });
    const html = renderRow(o, meta);
    expect(html).toContain('<span class="pl">Air · Bedroom</span>');
    expect(html).toContain('<span class="w"><span class="lead normal">Caution:</span> <span class="what">VOC rose sharply</span></span>');
    expect(html).toContain(`aria-label="Caution: Air, Bedroom. VOC rose sharply. 130 to 485 since ${t(at1054)}, also in Living Room. ${t(T)}. Details"`);
    expect(renderRow(o, meta, false)).toContain('<span class="pl">Air</span>');
    const pm = pairEntries(parseEntries([at({ t: "obs", what: "pm25", dir: "up", from: 0, to: 12, since: at1054, also: [], at: T }, T)], "ar"), now)[0]!;
    expect(row(pm).what + " · " + row(pm).cause.text).toBe(`PM2.5 rose sharply · 0 → 12 µg/m³ since ${t(at1054)}`);
    expect(row(pm)).toMatchObject({ flag: "Within limits" });
    expect(row(pm).level).toBeUndefined();
  });
  test("tapping opens the read-only details: before and observed", () => {
    expect(eventRecords(o).map((r) => [r.kind, r.text, r.note])).toEqual([
      ["Before", "VOC 130", undefined],
      ["Observed", "VOC rose sharply: 130 → 485", "Also in Living Room"],
    ]);
    const sheet = renderEventSheet(o, meta, now);
    expect(sheet).toContain('<h2 id="sh-t" tabindex="-1">Caution: VOC rose sharply</h2>');
    expect(sheet).not.toMatch(/<(input|select)|data-go="(run|more-info)/);
  });
  test("filters: Changes and Everything show it; Problems, Purifiers and Lights don't; search finds it", () => {
    const pick = (q: string) => matches(o, parseFilter(q), () => meta);
    expect(["", "?show=changes", "?room=bedroom", "?q=voc rose"].map(pick)).toEqual([true, true, true, true]);
    expect(["?show=problems", "?show=purifiers", "?show=lights", "?show=commands", "?room=living-room"].map(pick)).toEqual([false, false, false, false, false]);
  });
  test("a purifier's Status tile never explains its state with the air", () => {
    const html = renderHistoryButton(items, now, "Activity log", "path:/x", { text: "On · Manual · Medium speed", on: true });
    expect(html).not.toContain("rose sharply");
    expect(summary([o], now, () => meta)).toBe(`Air · Bedroom. Caution: VOC rose sharply. 130 to 485 since ${t(at1054)}, also in Living Room. 10 min ago`);
  });
});

describe("Activity: the return to normal (dir down, ISA-18.2 style)", () => {
  const start = at1054, end = S(11, 46); // rose at 10:54, decayed by 11:46: 52 min
  const down = { t: "obs", what: "voc", dir: "down", from: 485, to: 160, since: start, at: end };
  const rise = { t: "obs", what: "voc", dir: "up", from: 130, to: 485, since: start, also: [], at: S(11, 18) };
  const at = (o: object, s: number) => ({ s: JSON.stringify(o), lc: s });
  const meta = { room: "Bedroom", device: "Purifier", type: "purifier" };
  const items = pairEntries(parseEntries([at(rise, S(11, 18)), at(down, end)], "br"), (end + 60) * 1000);
  const d = items[0]!;
  test("how long it lasted: minutes, then hours and minutes", () => {
    expect([52, 1, 0.2, 60, 65, 125].map((m) => lasted(m * 60_000))).toEqual(["52 min", "1 min", "under a minute", "1 h", "1 h 5 min", "2 h 5 min"]);
    expect(downLine(485, 160, "", start * 1000, end * 1000)).toBe("485 → 160 · lasted 52 min");
    expect(downLine(31, 9, "µg/m³", start * 1000, (start + 3900) * 1000)).toBe("31 → 9 µg/m³ · lasted 1 h 5 min");
    expect(downLine(485, 160, "", undefined, end * 1000)).toBe("485 → 160");
  });
  test("parsed as its own observation, newest first after its rise; never paired", () => {
    expect(items.map((i) => [i.kind, row(i).what])).toEqual([["obs", "VOC back down"], ["obs", "VOC rose sharply"]]);
  });
  test("the row: a quiet annotation (good news), Air · room · numbers · duration kept whole; VoiceOver reads the arrow as to", () => {
    expect(row(d)).toMatchObject({ flag: "", what: "VOC back down", cause: { text: "485 → 160 · lasted 52 min" } });
    const html = renderRow(d, meta);
    expect(html).toContain('<li class="ev quiet">');
    expect(html).toContain('<span class="c"><span class="seg">Air · Bedroom\u00a0·</span> <span class="seg">485 → 160\u00a0·</span> <span class="seg">lasted 52 min</span></span>');
    expect(html).toContain('<span class="w"><span class="what">VOC back down</span></span>');
    expect(html).toContain(`aria-label="Air · Bedroom. VOC back down. 485 to 160 · lasted 52 min. ${t(end)}. Details"`);
  });
  test("same filters as a rise; read-only details", () => {
    const pick = (q: string) => matches(d, parseFilter(q), () => meta);
    expect(["", "?show=changes", "?q=back down"].map(pick)).toEqual([true, true, true]);
    expect(["?show=problems", "?show=purifiers", "?show=lights"].map(pick)).toEqual([false, false, false]);
    expect(eventRecords(d).map((r) => [r.kind, r.text, r.note])).toEqual([
      ["Rise began", "VOC", undefined],
      ["Observed", "VOC back down: 485 → 160", "Lasted 52 min"],
    ]);
    expect(renderEventSheet(d, meta, (end + 60) * 1000)).not.toMatch(/<(input|select)|data-go="(run|more-info)/);
  });
  test("Home never reads the log: a recovery reaches Home only through the change sensor", () => {
    // a sensor entry without its end time (`since`) is not one of Air control's recoveries
    const s = steady({ "sensor.bedroom_air_change": sensor("none", { reading: "voc", dir: "down", from: 485, from_at: start, now: 160 }) });
    const v = homeView(cfg, s);
    expect([v.problems.length, v.within.length]).toEqual([0, 0]);
    expect(renderHome(v, cfg)).not.toContain('class="panel');
  });
});

describe("Home closes the loop: a recovery for 10 min after a rise is over", () => {
  const ended = S(11, 46);
  // Air control's recovery entry: from = peak, now = value at the end, since = when it ended (ISO), state stays none
  const rec = (reading: string, peak: number, now: number, unit?: string) => ({
    reading, dir: "down", from: peak, now, since: new Date(ended * 1000).toISOString(), rose_from: 130, rose_at: new Date(at1054 * 1000).toISOString(), ...(unit ? { unit } : {}),
  });
  const alone = steady({ "v.bedroom": st("120"), "sensor.bedroom_air_change": sensor("none", rec("voc", 485, 120)) });
  test("the line: back down from its peak since the clock time, in the reading's unit", () => {
    const [c] = parseChanges(sensor("none", rec("pm25", 31, 9, "µg/m³")));
    expect(c).toMatchObject({ dir: "down", from: 31, now: 9, since: ended * 1000 });
    expect(changeLine(c!)).toBe(`back down from 31 µg/m³ since ${t(ended)}`);
    expect(changeLine(parseChanges(sensor("none", rec("voc", 485, 160)))[0]!)).toBe(`back down from 485 since ${t(ended)}`);
    expect(parseChanges(sensor("none", { ...rec("voc", 485, 160), now: undefined }))).toEqual([]); // no end value: not shown
  });
  test("alone: the quiet panel says it in words; VoiceOver hears it once", () => {
    const v = homeView(cfg, alone);
    expect(v.problems).toEqual([]);
    const html = renderHome(v, cfg);
    expect(html).toContain('class="panel full ok"');
    expect(html).toContain('<span class="strong">Within limits:</span> VOC back down in Bedroom');
    expect(html).toContain(`<span class="pc">back down from 485 since ${t(ended)}</span>`);
    expect(rowLabel(v.within[0]!)).toBe(`Within limits: Bedroom, VOC 120, back down from 485 since ${t(ended)}`);
    expect(html).not.toContain("rose sharply");
  });
  test("several and mixed recoveries: worded like the rise sentence", () => {
    const d = (where: string, reading: string) => ({ where, change: parseChanges(sensor("none", rec(reading, 300, 100)))[0]! });
    expect(changeSentence([d("Bedroom", "voc"), d("Living Room", "voc")])).toBe("VOC back down in 2 rooms");
    expect(changeSentence([d("Office", "pm25"), d("Bedroom", "voc"), d("Living Room", "voc")])).toBe("PM2.5 back down in Office, VOC in 2 rooms");
  });
  test("a recovery never reads as a rise", () => {
    const d = { where: "Bedroom", change: parseChanges(sensor("none", rec("voc", 485, 120)))[0]! };
    expect(changeSentence([d])).not.toContain("rose");
    expect(changeLine(d.change)).not.toContain("up from");
  });
  test("a rise and a recovery: the head leads with the rise; the recovery row sorts after it", () => {
    const both = steady({
      "p.office": st("18", "µg/m³"), "sensor.office_air_change": sensor("pm25", change("pm25", 2, S(11, 40), 18, [], "µg/m³")),
      "v.bedroom": st("160"), "sensor.bedroom_air_change": sensor("none", rec("voc", 485, 160)),
    });
    const v = homeView(cfg, both);
    expect(v.problems.map((p) => `${p.where} ${p.what} ${p.change?.dir ?? "-"}`)).toEqual(["Office PM2.5 up", "Bedroom VOC down"]);
    const html = renderHome(v, cfg);
    expect(html).toContain('<span class="strong">Caution:</span> PM2.5 rose sharply in Office</span>');
    expect(html).not.toContain("back down in");
    expect(html.indexOf("up from 2")).toBeLessThan(html.indexOf("back down from 485"));
  });
  test("a room still past its limit stays in the Caution panel, with the recovery line instead of up from", () => {
    const still = steady({ "v.bedroom": st("160"), "sensor.bedroom_air_change": sensor("none", rec("voc", 485, 160)) });
    const v = homeView(cfg, still);
    expect(v.within).toEqual([]);
    expect(v.problems.map(rowLabel)).toEqual([`Caution: Bedroom, VOC 160, back down from 485 since ${t(ended)}`]);
    const html = renderHome(v, cfg);
    expect(html).toContain('<span class="strong">Caution:</span> VOC back down in Bedroom');
    expect(html).not.toContain("up from");
  });
  test("a rise and a recovery of the same reading in one room: the rise wins (one row)", () => {
    const s2 = steady({ "v.bedroom": st("90"), "sensor.bedroom_air_change": sensor("voc", rec("voc", 485, 120), change("voc", 80, S(11, 50), 90)) });
    expect(homeView(cfg, s2).within.map((p) => p.change!.dir)).toEqual(["up"]);
  });
});
