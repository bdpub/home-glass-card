import { describe, expect, test } from "bun:test";
import { validate, view, watched } from "./model";

const st = (state: string, unit?: string) => ({ state, attributes: unit ? { unit_of_measurement: unit } : {} });

const base = {
  "sensor.co2": st("438", "ppm"),
  "sensor.pm": st("0.0", "µg/m³"),
  "sensor.t": st("72.32", "°F"),
  "sensor.h": st("45.2", "%"),
  "sensor.voc": st("34"),
};
const room = { name: "Living Room", co2: "sensor.co2", pm25: "sensor.pm", temperature: "sensor.t", humidity: "sensor.h", voc: "sensor.voc", path: "/x" };
const one = (states: Record<string, ReturnType<typeof st>>, r = room) => view(validate({ rooms: [r] }), states)[0];

describe("model", () => {
  test("all normal: quiet header, whole numbers, primary/secondary split", () => {
    const v = one(base);
    expect(v.header).toEqual({ kind: "air", grade: "good" });
    expect(v.primary.map((x) => `${x.label} ${x.value}${x.unit}`)).toEqual(["CO₂ 438ppm", "PM2.5 0µg/m³"]);
    expect(v.secondary.map((x) => `${x.label} ${x.value}${x.unit}`)).toEqual(["Temp 72°F", "Humidity 45%", "VOC 34"]);
    expect([...v.primary, ...v.secondary].every((x) => x.level === "ok" && x.word === "")).toBe(true);
  });

  test("CO₂ 1050 caution, PM2.5 30 warning: header shows the worst", () => {
    const v = one({ ...base, "sensor.co2": st("1050", "ppm"), "sensor.pm": st("30", "µg/m³") });
    expect(v.primary[0]).toMatchObject({ level: "caution", word: "high" });
    expect(v.primary[1]).toMatchObject({ level: "warning", word: "high" });
    expect(v.header).toEqual({ kind: "alert", level: "warning" });
  });

  test("pinned limits: CO₂ 1000/2000 (Health Canada, UBA), PM2.5 15/25 (WHO, EU)", () => {
    const lv = (k: string, s: string) => one({ ...base, [k]: st(s) });
    expect(["999", "1000", "1999", "2000"].map((s) => lv("sensor.co2", s).primary[0].level)).toEqual(["ok", "caution", "caution", "warning"]);
    expect(["14.9", "15", "24.9", "25"].map((s) => lv("sensor.pm", s).primary[1].level)).toEqual(["ok", "caution", "caution", "warning"]);
  });

  test("VOC has no agency limit: caution at most", () => {
    expect(["149", "150", "500"].map((s) => one({ ...base, "sensor.voc": st(s) }).secondary[2].level)).toEqual(["ok", "caution", "caution"]);
  });

  test("comfort bands say low or high", () => {
    const v = one({ ...base, "sensor.t": st("58", "°F"), "sensor.h": st("70", "%") });
    expect(v.secondary[0]).toMatchObject({ level: "caution", word: "low" });
    expect(v.secondary[1]).toMatchObject({ level: "caution", word: "high" });
    expect(v.header).toEqual({ kind: "alert", level: "caution" });
  });

  test("unavailable sensor shows a dash and a Sensor offline header", () => {
    const v = one({ ...base, "sensor.pm": st("unavailable", "µg/m³") });
    expect(v.primary[1]).toMatchObject({ value: "–", unit: "", level: "offline" });
    expect(v.header).toEqual({ kind: "offline" });
    expect(v.label).toContain("PM2.5 – offline");
  });

  test("an alert outranks an offline sensor in the header", () => {
    const v = one({ ...base, "sensor.pm": st("unavailable"), "sensor.co2": st("2100", "ppm") });
    expect(v.header).toEqual({ kind: "alert", level: "warning" });
  });

  test("only configured readings appear", () => {
    const v = one(base, { name: "R", co2: "sensor.co2" } as typeof room);
    expect(v.primary).toHaveLength(1);
    expect(v.secondary).toHaveLength(0);
  });

  test("accessible label reads every value with its label", () => {
    expect(one(base).label).toBe("Living Room, air good, CO₂ 438 ppm, PM2.5 0 µg/m³, Temp 72 °F, Humidity 45 %, VOC 34");
  });

  test("watched lists exactly the configured entities", () => {
    expect(watched(validate({ rooms: [room] }))).toEqual(["sensor.co2", "sensor.pm", "sensor.t", "sensor.h", "sensor.voc"]);
  });

  test("rejects configs without rooms", () => {
    expect(() => validate({})).toThrow();
    expect(() => validate({ rooms: [{}] })).toThrow();
  });
});

import { homeView, problems } from "./model";

const home = {
  layout: "home" as const,
  status_path: "/air-quality",
  rooms: [
    { name: "Living Room", co2: "sensor.co2", pm25: "sensor.pm", temperature: "sensor.t", humidity: "sensor.h", voc: "sensor.voc", purifier: "fan.lr", filter_life: "sensor.f", path: "/lr" },
    { name: "Bedroom", co2: "sensor.co2b", humidity: "sensor.hb", path: "/br" },
  ],
  lights: { entities: ["light.a", "light.b", "light.c"], path: "/lights" },
  weather: "weather.home",
};
const hs = {
  ...base,
  "fan.lr": st("on"),
  "sensor.f": st("98", "%"),
  "sensor.co2b": st("420", "ppm"),
  "sensor.hb": st("58", "%"),
  "light.a": { state: "on", attributes: { friendly_name: "Kitchen" } },
  "light.b": { state: "off", attributes: { friendly_name: "Couch" } },
  "light.c": { state: "on", attributes: { friendly_name: "Front door" } },
  "weather.home": { state: "partlycloudy", attributes: { temperature: 55.4, temperature_unit: "°F" } },
};

describe("home view", () => {
  test("all normal: no problems, rooms, lights on by name, weather", () => {
    const v = homeView(validate(home), hs, { temperature: 61, templow: 53 });
    expect(v.problems).toEqual([]);
    expect(v.worst).toBe("ok");
    expect(v.rooms.map((r) => `${r.name} ${r.temperature?.value ?? "-"} ${r.humidity?.value}`)).toEqual(["Living Room 72 45", "Bedroom - 58"]);
    expect(v.lights).toEqual({ path: "/lights", on: ["Kitchen", "Front door"] });
    expect(v.weather).toEqual({ condition: "Partly cloudy", temperature: "55", unit: "°F", high: "61", low: "53", details: [] });
  });

  test("problems: one per line, worst first, then room order; comfort keeps its direction", () => {
    const ps = problems(validate(home), {
      ...hs,
      "sensor.co2b": st("1100", "ppm"),
      "sensor.pm": st("30"),
      "sensor.hb": st("70", "%"),
      "sensor.voc": st("unavailable"),
      "sensor.f": st("6", "%"),
      "fan.lr": st("unavailable"),
    });
    expect(ps.map((p) => `${p.severity} | ${p.where} | ${p.what} | ${p.value}${p.unit ? " " + p.unit : ""}`)).toEqual([
      "warning | Living Room | PM2.5 | 30 µg/m³",
      "caution | Living Room | Filter | 6 % left",
      "caution | Bedroom | CO₂ | 1100 ppm",
      "offline | Living Room | VOC | no data",
      "offline | Living Room | Purifier | offline",
    ]);
  });

  test("humidity above 50 % flags the room line only, not the Status panel", () => {
    const v = homeView(validate(home), { ...hs, "sensor.hb": st("62", "%") });
    expect(v.problems).toEqual([]);
    expect(v.rooms[1].humidity).toMatchObject({ value: "62", level: "caution", word: "high" });
    expect(homeView(validate(home), { ...hs, "sensor.hb": st("unavailable") }).problems.map((p) => p.what)).toEqual(["Humidity"]);
    const r = one({ ...base, "sensor.h": st("62", "%") });
    expect(r.secondary[1].level).toBe("caution");
    expect(r.header).toEqual({ kind: "air", grade: "good" });
  });

  test("cap: +N more, but never hide a single line", () => {
    const many = { ...hs, "sensor.co2": st("2100", "ppm"), "sensor.pm": st("40"), "sensor.co2b": st("2500", "ppm"), "sensor.voc": st("300"), "sensor.t": st("90", "°F") };
    const v = homeView(validate({ ...home, max_problems: 3 }), many);
    expect(v.problems).toHaveLength(5);
    expect(v.shown).toHaveLength(3);
    expect(v.more).toBe(2);
    expect(v.counts).toBe("3 warnings, 2 cautions");
    expect(v.worst).toBe("warning");
    const four = homeView(validate({ ...home, max_problems: 3 }), { ...many, "sensor.t": st("72", "°F") });
    expect([four.shown.length, four.more]).toEqual([4, 0]);
  });

  test("watched includes purifier, filter, lights and weather", () => {
    const w = watched(validate(home));
    for (const e of ["fan.lr", "sensor.f", "light.a", "light.c", "weather.home"]) expect(w).toContain(e);
  });
});

import { actionsOf } from "./model";

describe("actions", () => {
  test("sunset shorthand comes first, then configured actions; scripts are watched", () => {
    const c = validate({ ...home, sunset: "script.sunset", actions: [{ name: "Adaptive Lighting", script: "script.adaptive_lighting", description: "Back to Apple's adaptive white" }] });
    expect(actionsOf(c).map((a) => a.name)).toEqual(["Sunset", "Adaptive Lighting"]);
    expect(watched(c)).toContain("script.adaptive_lighting");
  });
  test("incomplete actions are ignored", () => {
    expect(actionsOf(validate({ ...home, actions: [{ name: "x" } as never] }))).toEqual([]);
  });
});

import { weatherDetails } from "./model";

describe("weather details", () => {
  test("wind, humidity, pressure, UV with units, labels and spoken text", () => {
    const d = weatherDetails({ wind_speed: 8.08, wind_speed_unit: "mph", wind_bearing: 281.2, humidity: 90, pressure: 29.63, pressure_unit: "inHg", uv_index: 0.0 });
    expect(d.map((x) => `${x.label}: ${x.value}`)).toEqual(["Wind: 8 mph W", "Humidity: 90%", "Pressure: 29.63 inHg", "UV index: 0"]);
    expect(d[0].spoken).toBe("wind 8 mph from the west");
  });
  test("calm wind, hPa pressure, north wraps at 360", () => {
    expect(weatherDetails({ wind_speed: 0.3, wind_speed_unit: "km/h", wind_bearing: 10 })[0].value).toBe("Calm");
    expect(weatherDetails({ wind_speed: 12, wind_speed_unit: "km/h", wind_bearing: 350 })[0].value).toBe("12 km/h N");
    expect(weatherDetails({ pressure: 1013.4, pressure_unit: "hPa" })[0].value).toBe("1013 hPa");
  });
  test("missing values are left out", () => {
    expect(weatherDetails({ humidity: 50 }).map((x) => x.label)).toEqual(["Humidity"]);
  });
});

describe("limits in the sheet", () => {
  test("each problem names its limit and source", () => {
    const ps = problems(validate(home), { ...hs, "sensor.co2b": st("2100", "ppm"), "sensor.pm": st("18"), "sensor.voc": st("458"), "sensor.t": st("60", "°F"), "sensor.f": st("6", "%"), "fan.lr": st("unavailable") });
    const line = (l: (typeof ps)[number]["limit"]) => l.text + ([l.source, l.note].filter(Boolean).length ? " · " + [l.source, l.note].filter(Boolean).join(", ") : "");
    expect(ps.map((p) => `${p.what}: ${line(p.limit)}`)).toEqual([
      "CO₂: Limit 2000 ppm · Germany's UBA",
      "PM2.5: Limit 15 µg/m³ · WHO 24-hour guideline",
      "Temp low: Limit 64 °F · WHO housing minimum",
      "VOC: Limit 150 · Sensirion index, no agency limit",
      "Filter: Limit 10 % left · time to replace it",
      "Purifier: Not reachable: check its power and Wi-Fi",
    ]);
    expect(ps.filter((p) => p.limit.source).every((p) => p.limit.url?.startsWith("https://"))).toBe(true);
  });
});

import { renderHome, renderSheet } from "./home-layout";

describe("Air panel and limits sheet", () => {
  const bad = { ...hs, "sensor.co2b": st("2100", "ppm"), "sensor.voc": st("458"), "fan.lr": st("unavailable") };
  const cautions = { ...hs, "sensor.co2": st("1033", "ppm"), "sensor.voc": st("486") }; // the owner's screenshot
  test("all OK: no panel at all (dark cockpit)", () => {
    const html = renderHome(homeView(validate(home), hs), validate(home));
    expect(html).not.toContain('class="panel');
    expect(html).not.toContain("All OK");
    expect(html).not.toContain("sheet:limits");
  });
  test("one severity: one lit panel, level named once, no headings, no counts on screen", () => {
    const html = renderHome(homeView(validate(home), cautions), validate(home));
    expect(html.match(/class="panel full /g)?.length).toBe(1);
    expect(html).toContain('class="panel full caution"');
    expect(html).toContain("<span>Air</span>");
    expect(html).toContain("Limits ›");
    expect(html).toContain('aria-label="Air caution: 2 cautions. Show limits and sources"');
    expect(html).toContain('icon="mdi:alert-circle-outline"');
    expect(html).toContain('<span class="strong">Caution</span>');
    expect(html).not.toContain('class="sec');
    expect(html).not.toContain(">2 cautions<");
  });
  test("mixed: one panel per level, worst first; Air and Limits only on the first; every head opens the sheet", () => {
    const html = renderHome(homeView(validate(home), bad), validate(home));
    const panels = [...html.matchAll(/class="panel full (\w+)"/g)].map((m) => m[1]);
    expect(panels).toEqual(["warning", "caution", "offline"]);
    expect(html.match(/<span>Air<\/span>/g)?.length).toBe(1);
    expect(html.match(/Limits ›/g)?.length).toBe(1);
    expect(html.match(/data-go="sheet:limits"/g)?.length).toBe(3);
    for (const i of ["mdi:alert\"", "mdi:alert-circle-outline", "mdi:wifi-off"]) expect(html).toContain(`icon="${i}`);
    expect(html).not.toContain('class="sec');
    expect(html).toContain('data-go="path:/br"');
    for (const m of html.matchAll(/class="pr" data-go="[^"]*" aria-label="([^"]*)"/g)) expect(m[1]).toMatch(/^(Warning|Caution|Offline): /);
  });
  test("a level whose rows are all over the cap still gets its panel, with +N more", () => {
    const html = renderHome(homeView(validate({ ...home, max_problems: 1 }), bad), validate(home));
    expect([...html.matchAll(/class="panel full (\w+)"/g)].map((m) => m[1])).toEqual(["warning", "caution", "offline"]);
    expect(html.match(/\+1 more/g)?.length).toBe(2);
  });
  test("CO₂ is drawn with the font's own 2 and spoken as CO2", () => {
    const html = renderHome(homeView(validate(home), bad), validate(home));
    expect(html).toContain('CO<span class="sub2">2</span>');
    expect(html).toContain("Bedroom, CO2 2100 ppm");
    expect(html.replace(/aria-label="[^"]*"/g, "")).not.toContain("₂");
  });
  test("the sheet lists every problem, even behind +N more; links open safely; offline has no link", () => {
    const v = homeView(validate({ ...home, max_problems: 1 }), bad);
    expect(v.more).toBeGreaterThan(0);
    const sheet = renderSheet(v, "path:/air-quality");
    for (const p of v.problems) expect(sheet).toContain(p.what.replace("₂", '<span class="sub2">2</span>'));
    const links = sheet.match(/<a [^>]*>/g) ?? [];
    expect(links.length).toBe(2); // CO₂ (UBA) and VOC (Sensirion); the offline purifier has none
    for (const a of links) expect(a).toContain('target="_blank" rel="noopener noreferrer"');
    expect(sheet).toContain('data-go="path:/air-quality"');
    expect(renderSheet(v, "")).not.toContain("Open the Air screen");
  });
});

import { HIDE_TABS_CSS, activeTab, renderNav } from "./nav";

describe("bottom tab bar (layout: nav)", () => {
  const tabs = [
    { name: "Home", icon: "mdi:home-outline", active_icon: "mdi:home", path: "/my-home/home", match: ["/my-home/living-room", "/my-home/bedroom", "/my-home/office"] },
    { name: "Lights", icon: "mdi:lightbulb-group-outline", active_icon: "mdi:lightbulb-group", path: "/my-home/lights" },
    { name: "Air", icon: "mdi:air-filter", path: "/air-quality" },
  ];
  test("current tab: exact path, a room under Home, a sub-view under Air, none", () => {
    expect(activeTab(tabs, "/my-home/home")).toBe(0);
    expect(activeTab(tabs, "/my-home/bedroom")).toBe(0);
    expect(activeTab(tabs, "/my-home/lights")).toBe(1);
    expect(activeTab(tabs, "/air-quality/compare")).toBe(2);
    expect(activeTab(tabs, "/air-quality-x")).toBe(-1);
    expect(activeTab(tabs, "/config")).toBe(-1);
  });
  test("one current tab, marked by aria-current and the filled icon; labels visible; compact with 3 tabs", () => {
    const html = renderNav(tabs, "/my-home/living-room", "My Home");
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
    expect(html).toContain('aria-current="page"><ha-icon icon="mdi:home"');
    for (const t of tabs) expect(html).toContain(`<span class="tl">${t.name}</span>`);
    expect(html).toContain('class="bar compact"');
    expect(html).toContain('aria-label="My Home"');
    expect(renderNav([...tabs, tabs[0], tabs[1]], "/my-home/home")).not.toContain("compact");
  });
  test("the bar is pinned to the screen, with an in-flow spacer keeping the footer's height", () => {
    const html = renderNav(tabs, "/my-home/home");
    expect(html.startsWith('<div class="slot" aria-hidden="true"></div><div class="pin">')).toBe(true);
  });
  test("tabs are real links that navigate in-app", () => {
    expect(renderNav(tabs, "/my-home/home")).toContain('<a class="tab" href="/my-home/lights" data-go="path:/my-home/lights"');
  });
  test("only HA's view tabs are hidden, never in edit mode", () => {
    expect(HIDE_TABS_CSS).toContain("div:not(.edit-mode)");
    expect(HIDE_TABS_CSS).toContain(".toolbar > ha-tab-group");
  });
  test("validate: nav needs tabs with name, icon and path (no rooms needed)", () => {
    expect(validate({ layout: "nav", tabs }).layout).toBe("nav");
    expect(() => validate({ layout: "nav" })).toThrow();
    expect(() => validate({ layout: "nav", tabs: [{ name: "x", path: "/x" }] })).toThrow();
  });
});

import { pairEntries, parseEntries, renderHistoryButton, renderHistoryList, summary } from "./history";

describe("append-only purifier log (layout: history)", () => {
  const T0 = Date.UTC(2026, 11, 2, 20, 0, 0) / 1000; // epoch seconds, as HA's history returns
  const row = (s: object | string, t: number) => ({ s: typeof s === "string" ? s : JSON.stringify(s), lc: T0 + t });
  const cmd = (req: string, why: string, t: number) => row({ t: "cmd", req, why, by: "Purifiers follow PM2.5", at: T0 + t }, t);
  const chg = (from: string, to: string, why: string, t: number) => row({ t: "chg", from, to, why, at: T0 + t }, t);
  const now = (T0 + 3600) * 1000;

  test("skips anything that isn't a log entry (e.g. the helper's initial text)", () => {
    expect(parseEntries([row("No change recorded yet", 0), chg("Auto · Low speed", "Auto · Medium speed", "Winix Auto (odor)", 10)])).toHaveLength(1);
  });
  test("a command is paired with the change observed after it; that change isn't listed twice", () => {
    const items = pairEntries(parseEntries([cmd("Turbo", "PM2.5 32 µg/m³ ≥ EU limit 25", 100), chg("Auto · Low speed", "Manual · Turbo", "", 102)]), now);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "cmd", status: "applied" });
    expect(summary(items, now)).toBe("Turbo. PM2.5 32 µg/m³ ≥ EU limit 25. 58 min ago");
  });
  test("a command with no observed change: waiting within 6 minutes (Winix's cloud is polled ~5 min), then not confirmed", () => {
    const e = parseEntries([cmd("Turbo", "PM2.5 alert", 100)]);
    expect(pairEntries(e, (T0 + 400) * 1000)[0]).toMatchObject({ status: "waiting" });
    expect(pairEntries(e, (T0 + 500) * 1000)[0]).toMatchObject({ status: "not-confirmed" });
    expect(summary(pairEntries(e, (T0 + 500) * 1000), (T0 + 500) * 1000)).toBe("Not confirmed: Turbo. PM2.5 alert. 6 min ago");
    // an echo marked as such is still only Home Assistant's display: not confirmed; a report of another state: not applied
    const opt = parseEntries([cmd("Turbo", "PM2.5 alert", 100), row({ t: "chg", from: "Auto · Low speed", to: "Manual · Turbo", src: "", opt: 1 }, 101)]);
    expect(summary(pairEntries(opt, (T0 + 500) * 1000), (T0 + 500) * 1000)).toBe("Not confirmed: Turbo. PM2.5 alert. 6 min ago");
    const other = parseEntries([cmd("Turbo", "PM2.5 alert", 100), row({ t: "chg", from: "Auto · Low speed", to: "Manual · Low speed", src: "winix_unit" }, 105)]);
    expect(summary(pairEntries(other, (T0 + 500) * 1000), (T0 + 500) * 1000)).toBe("Not applied: Turbo. PM2.5 alert. 6 min ago");
  });
  test("a hand-back seen 5½ min later (one Winix poll) still counts as applied", () => {
    const e = parseEntries([cmd("Auto", "x", 0), chg("Manual · Medium speed", "Auto · Sleep speed", "", 337)]);
    expect(pairEntries(e, (T0 + 600) * 1000)[0]).toMatchObject({ kind: "cmd", status: "applied" });
  });
  test("a command repeated while the first was still settling is shown once, applied", () => {
    const items = pairEntries(parseEntries([cmd("Medium", "x", 0), cmd("Medium", "x", 64), chg("Auto · Sleep speed", "Manual · Medium speed", "", 65)]), now);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "cmd", status: "applied" });
  });
  test("a change long after a command is not its result; newest first", () => {
    const items = pairEntries(parseEntries([cmd("Auto", "PM2.5 8 µg/m³ < 10", 0), chg("Auto · Low speed", "Auto · Medium speed", "Winix Auto (odor)", 900)]), now);
    expect(items.map((i) => i.kind)).toEqual(["chg", "cmd"]);
    expect(items[1]).toMatchObject({ status: "not-confirmed" });
  });
  test("presentation: the button and the list say the same thing; labels and status words are visible", () => {
    const items = pairEntries(parseEntries([cmd("Turbo", "PM2.5 32 µg/m³ ≥ EU limit 25", 100), chg("Auto · Low speed", "Manual · Turbo", "", 102)]), now);
    const btn = renderHistoryButton(items, now, "Activity log", "path:/x");
    expect(btn).toContain('data-go="path:/x"');
    expect(btn).toContain('<span class="what">Turbo</span>');
    expect(btn).toContain("58 min ago");
    const list = renderHistoryList(items, now, "Living Room purifier activity log");
    expect(list).toContain('<span class="what">Turbo</span>');
    expect(list).toContain("Purifiers follow PM2.5 · applied in 2 s");
    const failed = renderHistoryList(pairEntries(parseEntries([cmd("Turbo", "x", 0), row({ t: "chg", from: "Auto · Low speed", to: "Manual · Low speed", src: "winix_unit" }, 5)]), now), now, "h");
    expect(failed).toContain('<span class="w"><span class="lead alert">Not applied:</span> <span class="what">Turbo</span>');
    // the Status tile: current state first, then why and when; a tap opens the log
    const st = renderHistoryButton(items, now, "Activity log", "path:/x", { text: "On · Manual · Turbo", on: true });
    expect(st).toContain('<span class="tn">Status</span>');
    expect(st).not.toContain(">Activity log<"); // spoken, not shown
    expect(st).toContain("chevron-right");
    expect(st).toContain("On · Manual · Turbo");
    expect(st).toContain("PM2.5 32 µg/m³ ≥ EU limit 25");
    expect(st).toContain('aria-label="Status: On · Manual · Turbo. Turbo. PM2.5 32 µg/m³ ≥ EU limit 25. 58 min ago. Opens Activity log"');
    // no path: a plain status display, not a button
    const plain = renderHistoryButton(items, now, "Activity log", "", { text: "On · Manual · Turbo", on: true });
    expect(plain.startsWith("<div")).toBe(true);
    expect(plain).not.toContain("Activity log");
    expect(plain).not.toContain("chevron");
    expect(renderHistoryList([], now, "h")).toContain("No changes recorded yet.");
  });
});

describe("house-wide Activity (several logs merged)", () => {
  const T0 = Date.UTC(2026, 11, 2, 20, 0, 0) / 1000;
  const row = (o: object, t: number) => ({ s: JSON.stringify(o), lc: T0 + t });
  const now = (T0 + 3600) * 1000;
  test("each entry says where; a command pairs only with a change from the same device", () => {
    const lr = parseEntries([row({ t: "cmd", req: "Turbo", why: "PM2.5 32 µg/m³ ≥ EU limit 25", by: "Purifiers follow PM2.5" }, 100), row({ t: "chg", from: "Auto · Low speed", to: "Manual · Low speed", src: "winix_unit" }, 105)], "Living Room purifier");
    const br = parseEntries([row({ t: "chg", from: "Auto · Low speed", to: "Auto · Medium speed", why: "Winix Auto (odor)" }, 101)], "Bedroom purifier");
    const items = pairEntries([...lr, ...br], now);
    expect(items.map((i) => i.kind)).toEqual(["chg", "cmd"]); // the bedroom change is not the living room command's result
    expect(items[1]).toMatchObject({ status: "not-applied" });
    const meta = (i: (typeof items)[number]) => ({ room: (i.entry.source ?? "").replace(" purifier", ""), device: "", type: "purifier" });
    expect(summary(items, now, meta)).toBe("Bedroom. Low to Medium speed. Winix Auto (odor). 58 min ago");
    const list = renderHistoryList(items, now, "Activity", meta);
    expect(list).toContain('<span class="c"><span class="seg">Bedroom\u00a0·</span> <span class="seg">Winix Auto (odor)</span></span>'); // quiet: place · cause
    expect(list).toContain('<span class="pl">Living Room</span>'); // the command not applied stands out
  });
  test("validate: logs (entity + label each) instead of entity", () => {
    expect(validate({ layout: "history", logs: [{ entity: "input_text.a", label: "A" }] }).layout).toBe("history");
    expect(() => validate({ layout: "history", logs: [{ label: "A" }] })).toThrow();
  });
});

describe("Home: Activity button above Weather", () => {
  test("the activity HTML is placed full width just before the Weather tile", () => {
    const html = renderHome(homeView(validate(home), hs), validate(home), '<button class="hb">ACT</button>');
    expect(html).toContain('<div class="full"><button class="hb">ACT</button></div>');
    expect(html.indexOf("ACT")).toBeLessThan(html.indexOf("Weather"));
    expect(renderHome(homeView(validate(home), hs), validate(home))).not.toContain('class="hb"');
  });
});

describe("plan entries (a controller's shadow decisions)", () => {
  const T0 = Date.UTC(2026, 11, 2, 20, 0, 0) / 1000;
  const row = (o: object, t: number) => ({ s: JSON.stringify(o), lc: T0 + t });
  const now = (T0 + 600) * 1000;
  test("listed as plans, never paired with a change, labelled with who planned it", () => {
    const e = parseEntries([
      row({ t: "plan", req: "Turbo", why: "PM2.5 105 µg/m³ ≥ 37.5", by: "Air control (shadow)" }, 100),
      row({ t: "chg", from: "Auto · Low speed", to: "Auto · Medium speed", why: "Winix Auto (odor)" }, 102),
    ]);
    const items = pairEntries(e, now);
    expect(items.map((i) => i.kind)).toEqual(["chg", "plan"]);
    const list = renderHistoryList(items, now, "Activity log");
    expect(list).toContain('<span class="w"><span class="what">Turbo</span> <span class="pill">Shadow mode</span></span>'); // an annotation
    expect(summary(pairEntries(e.slice(0, 1), now), now)).toBe("Not sent: Turbo. PM2.5 105 µg/m³ ≥ 37.5. 8 min ago");
  });
});

describe("Home: Home Assistant's own health (system watch)", () => {
  const cfg = validate({
    layout: "home",
    rooms: [{ name: "Living Room" }],
    system: [{ name: "Storage wear", entity: "sensor.disk_lifetime", caution: 80, warning: 90, unit: "% used", note: "Keep backups current; plan a replacement" }],
  });
  const st = (v: string) => ({ "sensor.disk_lifetime": { state: v, attributes: {} } }) as any;
  test("quiet below the caution level, and when the value is unknown (dark cockpit)", () => {
    expect(homeView(cfg, st("0")).system).toEqual([]);
    expect(homeView(cfg, st("79")).system).toEqual([]);
    expect(homeView(cfg, st("unavailable")).system).toEqual([]);
    expect(renderHome(homeView(cfg, st("0")), cfg)).not.toContain("Home Assistant");
  });
  test("caution at 80, warning at 90, in its own panel (not under Air), status in words", () => {
    expect(homeView(cfg, st("80")).system[0]).toMatchObject({ severity: "caution", what: "Storage wear", value: "80", unit: "% used" });
    expect(homeView(cfg, st("93")).system[0]).toMatchObject({ severity: "warning" });
    const html = renderHome(homeView(cfg, st("85")), cfg);
    expect(html).toContain("<span>Home Assistant</span>");
    expect(html).toContain('<span class="strong">Caution</span>');
    expect(html).toContain("Storage wear");
    expect(html).not.toContain("<span>Air</span>");
  });
  test("watched, so the card redraws when it changes", () => {
    expect(watched(cfg)).toContain("sensor.disk_lifetime");
  });
});
