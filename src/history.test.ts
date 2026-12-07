import { describe, expect, test } from "bun:test";
import { causeOf, classifyCause, describe as row, diffActivity, eventRecords, fulfils, pairEntries, parseEntries, relative, renderEventSheet, renderRow, setMe, summary } from "./history";

describe("activity log presentation", () => {
  test("diffActivity", () => {
    expect(diffActivity("Auto · Low speed", "Auto · Sleep speed")).toBe("Low → Sleep speed");
    expect(diffActivity("Auto · Low speed", "Auto · Turbo")).toBe("Low speed → Turbo");
    expect(diffActivity("Auto · Low speed", "Manual · Low speed")).toBe("Auto → Manual");
    expect(diffActivity("Auto · Low speed", "Manual · Turbo")).toBe("Auto · Low speed → Manual · Turbo");
    expect(diffActivity("Manual · Medium speed", "Auto · Low speed")).toBe("Manual · Medium → Auto · Low speed");
    expect(diffActivity("Auto · Low speed", "Auto + PlasmaWave · Low speed")).toBe("PlasmaWave on");
    expect(diffActivity("Auto + PlasmaWave · Low speed", "Auto · Sleep speed")).toBe("Low → Sleep speed · PlasmaWave off");
    expect(diffActivity("Auto · Low speed", "Off")).toBe("Turned off");
    expect(diffActivity("Off", "Auto · Low speed")).toBe("Turned on · Auto · Low speed");
    expect(diffActivity("Auto · Low speed", "Offline")).toBe("Went offline");
    expect(diffActivity("Offline", "Auto · Low speed")).toBe("Back online · Auto · Low speed");
    expect(diffActivity("Sleep", "Auto · Low speed")).toBe("Sleep → Auto · Low speed");
    expect(diffActivity("", "Auto · Low speed")).toBe("Auto · Low speed");
  });
  test("classifyCause", () => {
    setMe("Sam");
    expect(classifyCause("Winix Auto (odor)")).toEqual({ kind: "auto", label: "Winix Auto", text: "Winix Auto (odor)" });
    expect(classifyCause("Winix app or unit buttons").text).toBe("Winix app or unit");
    expect(classifyCause("switched off (Winix app or unit)")).toMatchObject({ kind: "unit", text: "Winix app or unit" });
    expect(classifyCause("Sam in Home Assistant").text).toBe("You in Home Assistant");
    expect(classifyCause("Alex in Home Assistant")).toMatchObject({ kind: "person", label: "Alex" });
    expect(classifyCause("went offline (power or Wi-Fi)")).toMatchObject({ kind: "connection", text: "Power or Wi-Fi" });
    expect(classifyCause("reconnected")).toMatchObject({ kind: "connection", text: "" });
    expect(classifyCause("something new")).toEqual({ kind: "other", label: "", text: "Something new" });
    expect(classifyCause("")).toMatchObject({ kind: "none", text: "" });
  });
  test("relative", () => {
    const n = 1e12;
    expect([0.5, 2, 59, 61, 60 * 23, 60 * 25, 60 * 50].map((m) => relative(n - m * 60_000, n))).toEqual(["Just now", "2 min ago", "59 min ago", "1 h ago", "23 h ago", "Yesterday", "2 days ago"]);
  });
  test("cause codes are worded here, not stored as sentences; numbers are light levels", () => {
    setMe("Sam");
    const e = parseEntries([
      { s: JSON.stringify({ t: "chg", from: "off", to: 100, src: "outside", scene: "Concentrate" }), lc: 1 },
      { s: JSON.stringify({ t: "chg", from: 100, to: 73, src: "user", who: "Sam" }), lc: 2 },
      { s: JSON.stringify({ t: "chg", from: 73, to: "off", src: "automation", name: "Sunset", scene: "Read" }), lc: 3 },
      { s: JSON.stringify({ t: "chg", from: "off", to: "offline", src: "offline" }), lc: 4 },
      { s: JSON.stringify({ t: "chg", from: "offline", to: 100, src: "online" }), lc: 5 },
      { s: JSON.stringify({ t: "chg", from: "Auto · Low speed", to: "Auto · Sleep speed", src: "winix_auto" }), lc: 6 },
    ]) as any[];
    expect(e.map((c) => [c.from, c.to])).toEqual([["Off", "100%"], ["100%", "73%"], ["73%", "Off"], ["Off", "Offline"], ["Offline", "100%"], ["Auto · Low speed", "Auto · Sleep speed"]]);
    expect(e.map((c) => causeOf(c).text)).toEqual([
      "Scene Concentrate · Hue app, Apple Home or Siri",
      "You in Home Assistant",
      "Automation: Sunset", // a scene isn't named when the light went off
      "Power or connection lost",
      "Power restored (bulbs come back at full brightness)",
      "Winix Auto (odor)",
    ]);
    expect(e.map((c) => diffActivity(c.from, c.to))).toEqual(["Turned on · 100%", "100% → 73%", "Turned off", "Went offline", "Back online · 100%", "Low → Sleep speed"]);
  });
  test("commands and plans: codes and numbers are worded here; older text entries read as written", () => {
    const at = (o: object, t: number) => ({ s: JSON.stringify(o), lc: 1_800_000_000 + t });
    const e = parseEntries([
      at({ t: "cmd", req: "turbo", pm: 32.4, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }, 0),
      at({ t: "cmd", req: "auto", pm: 8.04, op: "lt", lim: 10, by: "pm25_auto" }, 1000),
      at({ t: "cmd", req: "auto", on: 1, why: "fan_off", by: "pm25_auto" }, 2000),
      at({ t: "plan", req: "turbo", pm: 105, op: "ge", lim: 37.5, ref: "WHO-IT3", by: "air_control", mode: "shadow" }, 3000),
      at({ t: "plan", req: "notify", tier: "Very high", lvl: "critical", all: 1, pm: 123.4, avg: "1h", by: "air_control", mode: "shadow" }, 4000),
      at({ t: "plan", req: "medium", why: "night_cap", pm: 30, by: "air_control", mode: "shadow" }, 5000),
      at({ t: "cmd", req: "Turbo", why: "PM2.5 32 µg/m³ ≥ EU limit 25", by: "Purifiers follow PM2.5" }, 6000),
      at({ t: "plan", req: "medium", why: "odor", voc: 211, by: "air_control", mode: "shadow" }, 7000),
      at({ t: "plan", req: "auto", why: "odor_clear", voc: 105, by: "air_control", mode: "shadow" }, 8000),
    ]);
    const v5 = pairEntries(parseEntries([
      at({ t: "cmd", req: "medium", why: "voc_burst", voc: 262, base: 89, by: "pm25_auto" }, 0),
      at({ t: "cmd", req: "auto", why: "voc_clear", voc: 118, by: "pm25_auto" }, 600),
      at({ t: "cmd", req: "auto", why: "voc_vent", voc: 240, by: "pm25_auto" }, 1200),
      at({ t: "cmd", req: "medium", why: "odor", odor: 2, by: "pm25_auto" }, 1800),
      at({ t: "cmd", req: "auto", why: "odor_cap", by: "pm25_auto" }, 4500),
    ]), 1_800_000_000_000 + 9_000_000).map((i) => row(i).cause.text).reverse();
    expect(v5).toEqual([
      "VOC burst · 262 (usual 89)",
      "VOC back to usual · VOC 118",
      "VOC still high after 45 min: air the room",
      "Smell in a dark room · Winix odor Fair",
      "Smell in a dark room: 45 min limit",
    ]);
    const rows = pairEntries(e, 1_800_000_000_000 + 10_000_000).map((i) => row(i)); // entries 1000 s apart: separate events
    expect(rows.map((r) => [r.what, r.cause.text, r.by]).reverse().slice(-2)).toEqual([
      ["Medium", "Smell in a dark room · VOC 211", "Air control, shadow mode"],
      ["Auto", "Smell cleared · VOC 105", "Air control, shadow mode"],
    ]);
    expect(rows.map((r) => [r.what, r.cause.text, r.by]).reverse().slice(0, -2)).toEqual([
      ["Turbo", "PM2.5 32 µg/m³ ≥\u00a0EU\u00a0limit\u00a025", "Purifier speed"], // the comparison never wraps (non-breaking)
      ["Auto", "PM2.5 8 µg/m³ <\u00a010", "Purifier speed"],
      ["Turn on · Auto", "Was switched off; purifiers are kept on", "Purifier speed"],
      ["Turbo", "PM2.5 105 µg/m³ ≥\u00a0WHO\u00a0interim\u00a0target\u00a037.5", "Air control, shadow mode"],
      ["Notify: Very high (critical, everyone)", "PM2.5 1-hour mean 123 µg/m³", "Air control, shadow mode"],
      ["Medium", "Night: bedrooms stay quiet", "Air control, shadow mode"],
      ["Turbo", "PM2.5 32 µg/m³ ≥ EU limit 25", "Purifiers follow PM2.5"],
    ]);
  });
  test("timeline row: device · room first, time, what, why; a tap opens the event's details (read-only, no controls)", () => {
    // a person's change to a purifier: a standard row
    const [i] = pairEntries(parseEntries([{ s: JSON.stringify({ t: "chg", from: "Auto · Low speed", to: "Manual · Turbo", src: "user", who: "Alex" }), lc: 1_800_000_000 }]), 1_800_000_600_000);
    const html = renderRow(i!, { room: "Bedroom", device: "Purifier", type: "purifier", entity: "fan.winix_bedroom" });
    expect(html).toContain('data-go="event:|1800000000000|chg"');
    expect(html).not.toContain("more-info");
    expect(html).toContain('<span class="pl">Purifier · Bedroom</span>');
    expect(html).toContain('mdi:air-purifier');
    expect(html).toContain('aria-label="Purifier · Bedroom. Auto · Low speed to Manual · Turbo. Alex in Home Assistant.');
  });
  test("a light row is a quiet annotation: dot, what and time, then place · cause; the source detail is in the sheet", () => {
    const [i] = pairEntries(parseEntries([{ s: JSON.stringify({ t: "chg", from: 40, to: "off", src: "outside", scene: "Read" }), lc: 1_800_000_000 }]), 1_800_000_600_000);
    const m = { room: "Hallway", device: "Front door", type: "light", entity: "light.hallway_front_door" };
    const html = renderRow(i!, m);
    expect(html).toContain('<li class="ev quiet"><button class="evb" data-go="event:|1800000000000|chg"');
    expect(html).toContain('<span class="mk" aria-hidden="true"></span>'); // a dot, no device icon
    expect(html).toContain('<span class="c"><span class="seg">Front door · Hallway</span></span>'); // "Hue app, Apple Home or Siri" moved to the sheet
    expect(html).toContain('aria-label="Front door · Hallway. Turned off. Hue app, Apple Home or Siri.'); // VoiceOver: the full sentence
    expect(html).not.toContain("opacity");
    expect(renderEventSheet(i!, m, 1_800_000_600_000)).toContain("Hue app, Apple Home or Siri");
  });
  test("summary reads as sentences", () => {
    const T0 = 1_800_000_000;
    const r = (o: object, t: number) => ({ s: JSON.stringify(o), lc: T0 + t });
    const items = pairEntries(parseEntries([r({ t: "chg", from: "Auto · Low speed", to: "Auto · Sleep speed", why: "Winix Auto (odor)" }, 0)], "Living Room purifier"), (T0 + 120) * 1000);
    expect(summary(items, (T0 + 120) * 1000, () => ({ room: "Living Room", device: "Purifier", type: "purifier" }))).toBe("Purifier · Living Room. Low to Sleep speed. Winix Auto (odor). 2 min ago");
    const c = pairEntries(parseEntries([r({ t: "cmd", req: "Turbo", why: "PM2.5 32", by: "P" }, 0), r({ t: "chg", from: "Auto · Low speed", to: "Manual · Turbo", why: "" }, 2)]), (T0 + 60) * 1000);
    expect(row(c[0]!)).toMatchObject({ what: "Turbo", note: "applied in 2 s", tone: "normal" });
  });
});

describe("events: one row per event, every record behind it in the details", () => {
  // last night's 1:07 AM burst, as recorded: decision, command, three observations (one of them stale), confirmed
  const T = 1_800_000_000;
  const at = (o: object, t: number) => ({ s: JSON.stringify(o), lc: T + t });
  const rows = [
    at({ t: "cmd", req: "medium", why: "voc_burst", voc: 203, base: 113, by: "pm25_auto" }, 0),
    at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Low speed", src: "" }, 1),
    at({ t: "plan", req: "medium", why: "voc_burst", voc: 212, base: 113, by: "air_control", mode: "shadow" }, 50),
    at({ t: "chg", from: "Manual · Low speed", to: "Auto · Sleep speed", src: "winix_unit" }, 20),
    at({ t: "chg", from: "Auto · Sleep speed", to: "Manual · Medium speed", src: "winix_unit" }, 61),
  ];
  const now = (T + 900) * 1000;
  const items = pairEntries(parseEntries(rows, "lr"), now);

  test("the list shows one row: Medium · VOC burst · applied in 61 s", () => {
    expect(items).toHaveLength(1);
    const r = row(items[0]!);
    expect([r.what, r.cause.text, r.note]).toEqual(["Medium", "VOC burst · 203 (usual 113)", "applied in 61 s"]);
  });

  test("applied means the first observation that carries the request out (not the first change)", () => {
    const i = items[0] as Extract<(typeof items)[number], { kind: "cmd" }>;
    expect(i.result?.to).toBe("Manual · Medium speed");
    expect(i.between.map((c) => c.to)).toEqual(["Manual · Low speed", "Auto · Sleep speed"]);
    expect(i.plans).toHaveLength(1);
  });

  test("the details list every record in time order, read-only", () => {
    const recs = eventRecords(items[0]!);
    expect(recs.map((x) => x.kind)).toEqual(["Command sent", "Observed", "Observed", "Decided", "Observed"]);
    expect(recs.at(-1)).toMatchObject({ text: "Manual · Medium speed", note: "confirmed", ok: true });
    expect(recs[2]).toMatchObject({ text: "Auto · Sleep speed", note: "on the way (Winix catching up)" });
    expect(recs[3]!.text).toBe("Air control: Medium · VOC burst · 212 (usual 113)"); // carried out: not "(shadow)"
    const html = renderEventSheet(items[0]!, { room: "Living Room", device: "Purifier", type: "purifier", entity: "fan.winix_living_room" }, now);
    expect(html).toContain("Medium · applied in 61 s");
    expect(html).toContain("Purifier · Living Room");
    expect(html).not.toContain("more-info"); // no controls in the Activity log
    expect(html).toContain('data-go="close:sheet"');
  });

  test("a command never confirmed keeps its observations and says so", () => {
    const lone = pairEntries(parseEntries([at({ t: "cmd", req: "medium", why: "voc_burst", voc: 203, base: 113, by: "pm25_auto" }, 0),
      at({ t: "chg", from: "Auto · Sleep speed", to: "Auto · Low speed", src: "winix_auto" }, 30)], "lr"), now);
    expect(lone).toHaveLength(1);
    expect(eventRecords(lone[0]!).at(-1)).toMatchObject({ kind: "Not applied" });
  });

  test("fulfils: speeds, Auto, PlasmaWave off, older text requests", () => {
    const c = (req: string, extra: object = {}) => parseEntries([at({ t: "cmd", req, by: "x", ...extra }, 0)])[0] as any;
    expect(fulfils(c("medium"), "Manual · Medium speed")).toBe(true);
    expect(fulfils(c("medium"), "Manual · Low speed")).toBe(false);
    expect(fulfils(c("turbo"), "Manual · Turbo")).toBe(true);
    expect(fulfils(c("High speed"), "Manual · High speed")).toBe(true);
    expect(fulfils(c("auto"), "Auto · Sleep speed")).toBe(true);
    expect(fulfils(c("auto", { on: 1 }), "Auto · Low speed")).toBe(true);
    expect(fulfils(c("On (Auto)"), "Auto · Low speed")).toBe(true);
    expect(fulfils(c("plasmawave_off"), "Auto · Low speed")).toBe(true);
    expect(fulfils(c("plasmawave_off"), "Auto + PlasmaWave · Low speed")).toBe(false);
  });
});

describe("design rule: status first, in words (CLAUDE.md)", () => {
  // anything that did not happen (yet) says so at the start of the row's main line, at full size; never a small
  // tag, a bracket, a colour or a secondary line alone. Same for the sheet title, the spoken label and the summary.
  const T = 1_800_000_000;
  const at = (o: object, t: number) => ({ s: JSON.stringify(o), lc: T + t });
  const cases: [string, object, string][] = [
    ["plan without a shadow label (not carried out)", { t: "plan", req: "medium", why: "voc_burst", voc: 212, base: 113, by: "air_control" }, "Not sent"],
    ["command not confirmed", { t: "cmd", req: "turbo", pm: 28, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }, "Not confirmed"],
  ];
  for (const [name, entry, words] of cases) {
    test(name, () => {
      const [i] = pairEntries(parseEntries([at(entry, 0)], "x"), (T + 3600) * 1000);
      const html = renderRow(i!, { room: "Room", device: "Purifier", type: "purifier" });
      const main = html.slice(html.indexOf('<span class="w">'), html.indexOf("</span></span>", html.indexOf('<span class="w">')));
      expect(main.startsWith(`<span class="w"><span class="lead`)).toBe(true);
      expect(main).toContain(`>${words}:</span>`);
      expect(html).not.toMatch(/\((shadow|plan)\)/i);
      expect(html).toContain(`aria-label="Purifier · Room. ${words}. `);
      expect(renderEventSheet(i!, { room: "Room", device: "Purifier", type: "purifier" }, (T + 3600) * 1000)).toContain(`<h2 id="sh-t" tabindex="-1">${words}: `);
      expect(summary([i!], (T + 3600) * 1000)).toMatch(new RegExp(`^${words}: `));
    });
  }
  test("waiting", () => {
    const [i] = pairEntries(parseEntries([at({ t: "cmd", req: "medium", why: "voc_burst", voc: 200, base: 100, by: "pm25_auto" }, 0)], "x"), (T + 60) * 1000);
    expect(renderRow(i!, { room: "Room", device: "Purifier", type: "purifier" })).toContain('<span class="w"><span class="lead waiting">Waiting:</span>');
  });
});

describe("squint test: a shadow plan is a quiet annotation", () => {
  const T = 1_800_000_000;
  const [i] = pairEntries(parseEntries([{ s: JSON.stringify({ t: "plan", req: "turbo", pm: 41, op: "ge", lim: 37.5, ref: "WHO-IT3", by: "air_control", mode: "shadow" }), lc: T }], "x"), (T + 60) * 1000);
  const html = renderRow(i!, { room: "Bedroom", device: "Purifier", type: "purifier" });
  test("an annotation row, labelled Shadow mode, no device icon", () => {
    expect(html).toContain('class="ev plan note"');
    expect(html).toContain('<span class="pill">Shadow mode</span>');
    expect(html).not.toContain("<ha-icon icon=");
  });
  test("the label carries it on screen; VoiceOver still hears Not sent", () => {
    expect(html).not.toContain(">Not sent:</span>");
    expect(html).toContain('aria-label="Purifier · Bedroom. Not sent. Turbo. Shadow mode.');
  });
});
