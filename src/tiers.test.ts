import { describe, expect, test } from "bun:test";
import { type Item, describe as row, historyCss, isProblem, openProblem, pairEntries, parseEntries, renderRow, tierOf } from "./history";
import { matches, parseFilter } from "./activity";
import { readingLevel } from "./model";

// Option C (owner, 2026-12-04): VOC rising sharply had "the same visual prominence as someone turning on a light".
// Prominent rows stand out, routine rows recede into quiet annotations; words carry every meaning.
const T = 1_800_000_000;
const now = (T + 3 * 3600) * 1000; // 3 h later: the rows are history
const at = (o: object, s = 0) => ({ s: JSON.stringify(o), lc: T + s });
const purifier = { room: "Bedroom", device: "Purifier", type: "purifier" };
const light = { room: "Bedroom", device: "Bedroom lamp", type: "light" };
const one = (o: object, src = "br") => pairEntries(parseEntries([at(o)], src), now)[0]!;
const chg = (from: string | number, to: string | number, src: string, extra = {}) => ({ t: "chg", from, to, src, ...extra });
const obs = (what: string, from: number, to: number, dir = "up") => ({ t: "obs", what, dir, from, to, since: T - 1800, also: [] });

describe("the pinned thresholds decide an air rise's level (one source with Home)", () => {
  test("Caution and Warning by reading; VOC never Warning; NOx has no limit", () => {
    expect([readingLevel("voc", 149), readingLevel("voc", 150), readingLevel("voc", 900)]).toEqual(["ok", "caution", "caution"]);
    expect([readingLevel("pm25", 14.9), readingLevel("pm25", 15), readingLevel("pm25", 25)]).toEqual(["ok", "caution", "warning"]);
    expect([readingLevel("co2", 999), readingLevel("co2", 1000), readingLevel("co2", 2000)]).toEqual(["ok", "caution", "warning"]);
    expect(readingLevel("nox", 300)).toBe("ok");
  });
  test("worded as on Home, every time (the log is history: a rise past a limit keeps its marker)", () => {
    expect([obs("voc", 48, 425), obs("co2", 600, 2100), obs("pm25", 0, 12), obs("voc", 500, 60, "down")].map((o) => [row(one(o)).flag, row(one(o)).level])).toEqual([
      ["Caution", "caution"], ["Warning", "warning"], ["Within limits", undefined], ["", undefined],
    ]);
  });
});

describe("tier per row type", () => {
  const cases: [string, Item, typeof purifier, string][] = [
    ["air rise past a limit", one(obs("voc", 48, 425)), purifier, "prominent"],
    ["air rise within limits", one(obs("pm25", 0, 12)), purifier, "standard"],
    ["air back down", one(obs("voc", 425, 60, "down")), purifier, "quiet"],
    ["command not applied", pairEntries(parseEntries([at({ t: "cmd", req: "turbo", pm: 30, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }), at({ t: "chg", from: "Auto · Low speed", to: "Manual · Low speed", src: "winix_unit" }, 6)], "br"), now)[0]!, purifier, "prominent"],
    ["command not confirmed (no report, only the echo or nothing): quiet, not red", one({ t: "cmd", req: "turbo", pm: 30, op: "ge", lim: 25, ref: "EU", by: "pm25_auto" }), purifier, "quiet"],
    ["purifier went offline", one(chg("Auto · Low speed", "Offline", "offline")), purifier, "prominent"],
    ["purifier back online", one(chg("Offline", "Auto · Low speed", "online")), purifier, "quiet"],
    ["Winix Auto speed change", one(chg("Auto · Low speed", "Auto · Medium speed", "winix_auto")), purifier, "quiet"],
    ["a person's change to a purifier", one(chg("Auto · Low speed", "Manual · Turbo", "user", { who: "Alex" })), purifier, "standard"],
    ["someone at the unit or the Winix app", one(chg("Auto · Low speed", "Off", "winix_unit")), purifier, "standard"],
    ["a light", one(chg("off", 100, "outside", { scene: "Read" })), light, "quiet"],
    ["a light going offline (a wall switch)", one(chg("off", "offline", "offline")), light, "quiet"],
    ["a shadow plan", one({ t: "plan", req: "medium", why: "odor", by: "air_control", mode: "shadow" }), purifier, "quiet"],
  ];
  for (const [name, item, m, tier] of cases) test(`${name}: ${tier}`, () => expect(tierOf(item, m)).toBe(tier));
  test("our applied command: standard; still waiting: prominent", () => {
    const applied = pairEntries(parseEntries([at({ t: "cmd", req: "medium", why: "odor", odor: 2, by: "air_control" }), at(chg("Auto · Low speed", "Manual · Medium speed", ""), 5)], "br"), now)[0]!;
    expect(tierOf(applied, purifier)).toBe("standard");
    const waiting = pairEntries(parseEntries([at({ t: "cmd", req: "medium", why: "odor", odor: 2, by: "air_control" })], "br"), (T + 60) * 1000)[0]!;
    expect(tierOf(waiting, purifier)).toBe("prominent");
  });
});

describe("prominent air rows", () => {
  const html = renderRow(one(obs("voc", 48, 425)), purifier);
  test("Home's Caution marker, the level leading a larger main line, the numbers in primary text", () => {
    expect(html).toContain('<li class="ev normal prom caution air">');
    expect(html).toContain('<ha-icon icon="mdi:alert-circle-outline"></ha-icon>');
    expect(html).toContain('<span class="w"><span class="lead normal">Caution:</span> <span class="what">VOC rose sharply</span></span>');
    expect(historyCss).toContain(".ev.prom .w { font-size: 17px; line-height: 24px; }");
    expect(historyCss).toContain(".ev.prom.air .c { font-size: 16px; line-height: 22px; color: var(--primary-text-color); }");
  });
  test("Warning for CO₂ / PM2.5 past Warning, with Home's red marker", () => {
    const w = renderRow(one(obs("co2", 600, 2100)), purifier);
    expect(w).toContain('<li class="ev normal prom warning air">');
    expect(w).toContain('<ha-icon icon="mdi:alert"></ha-icon>');
    expect(w).toContain('<span class="lead normal">Warning:</span>');
    expect(w).toContain('<span class="what">CO<span class="sub2">2</span> rose sharply</span>'); // the font's own 2, as on Home
    expect(w).toMatch(/aria-label="Warning: Air, Bedroom\. CO2 rose sharply\. 600 to 2100 ppm since/);
  });
  test("a rise within limits: no colour, no marker change, worded so", () => {
    const s = renderRow(one(obs("pm25", 0, 12)), purifier);
    expect(s).toContain('<li class="ev normal air">');
    expect(s).toContain('<span class="lead normal">Within limits:</span> <span class="what">PM2.5 rose sharply</span>');
    expect(s).toContain('icon="mdi:air-filter"');
  });
  test("VoiceOver leads with the level, as Home does", () => {
    expect(html).toMatch(/aria-label="Caution: Air, Bedroom\. VOC rose sharply\. 48 to 425 since [^"]+\. [^"]+\. Details"/);
  });
  test("the marker is opaque over the rail; the light-mode glyph is darkened amber", () => {
    expect(historyCss).toContain("color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--ha-card-background, var(--card-background-color)))");
    expect(historyCss).toContain("color: var(--hgc-caution-glyph, #b26b00)");
    expect(historyCss).toContain(":host(.dark) { --hgc-caution-glyph: var(--warning-color, #ffa600); }");
  });
});

describe("quiet rows", () => {
  test("a dot, what happened with its time, then place · cause, quiet text; never opacity", () => {
    const html = renderRow(one(chg("Auto · Low speed", "Auto · Medium speed", "winix_auto")), purifier);
    expect(html).toContain('<li class="ev quiet">');
    expect(html).toMatch(/<span class="mk" aria-hidden="true"><\/span><span class="top"><span class="w"><span class="what">Low → Medium speed<\/span><\/span><span class="tm">[^<]+<\/span><\/span><span class="c"><span class="seg">Purifier · Bedroom\u00a0·<\/span> <span class="seg">Winix Auto \(odor\)<\/span><\/span>/);
    const quietCss = historyCss.split("\n").filter((l) => l.includes(".ev.quiet")).join("\n");
    expect(quietCss).not.toContain("opacity");
    expect(quietCss).toContain("min-height: 44px");
    expect(quietCss).toContain("width: 10px; height: 10px;");
  });
  test("phrases stay whole: 'lasted 25 min' never breaks", () => {
    const d = pairEntries(parseEntries([at({ t: "obs", what: "voc", dir: "down", from: 210, to: 60, since: T - 1500, at: T })], "ar"), now)[0]!;
    expect(renderRow(d, purifier)).toContain('<span class="seg">lasted 25 min</span>');
    expect(historyCss).toContain(".ev .seg { white-space: nowrap; }");
  });
  test("VoiceOver hears the full sentence, source included", () => {
    expect(renderRow(one(chg("off", 100, "outside", { scene: "Read" })), light)).toContain('aria-label="Bedroom lamp · Bedroom. Turned on · 100%. Scene Read · Hue app, Apple Home or Siri.');
  });
});

describe("problems follow the tiers", () => {
  const lightOff = one(chg("off", "offline", "offline"), "lamp");
  const purifierOff = one(chg("Auto · Low speed", "Offline", "offline"));
  const metaOf = (i: Item) => (i.entry.source === "lamp" ? light : purifier);
  test("a purifier going offline is a problem; a light going offline (quiet) is not", () => {
    expect(isProblem(purifierOff, row(purifierOff), purifier)).toBe(true);
    expect(isProblem(lightOff, row(lightOff), light)).toBe(false);
  });
  test("the Problems filter and Home's Activity button agree", () => {
    expect(matches(lightOff, parseFilter("?show=problems"), metaOf)).toBe(false);
    expect(matches(purifierOff, parseFilter("?show=problems"), metaOf)).toBe(true);
    const items = pairEntries([...parseEntries([at(chg("off", "offline", "offline"), 60)], "lamp"), ...parseEntries([at(chg("Auto · Low speed", "Offline", "offline"))], "br")], now);
    expect(openProblem(items, now, 24, metaOf)?.entry.source).toBe("br");
    expect(openProblem(items.filter((i) => i.entry.source === "lamp"), now, 24, metaOf)).toBeUndefined();
  });
});

describe("render details from the review", () => {
  test("the coloured rail starts at the marker, not in the row's top padding", () => {
    expect(historyCss).toContain(".ev.prom.caution::before { background: linear-gradient(var(--divider-color) 8px, var(--hgc-caution-glyph, #b26b00) 8px); }");
    expect(historyCss).toContain(".ev.prom.warning::before { background: linear-gradient(var(--divider-color) 8px, var(--error-color) 8px); }");
  });
  test("a plan annotation keeps each part together: '427 (usual 31)' never splits", () => {
    const plan = one({ t: "plan", req: "medium", why: "voc_burst", voc: 427, base: 31, by: "air_control", mode: "shadow" });
    expect(renderRow(plan, { room: "Living Room", device: "Purifier", type: "purifier" })).toContain(
      '<span class="c"><span class="seg">Purifier · Living Room\u00a0·</span> <span class="seg">VOC burst\u00a0·</span> <span class="seg">427 (usual 31)</span></span>',
    );
  });
});
