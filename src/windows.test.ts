import { describe, expect, test } from "bun:test";
import { matches, parseFilter } from "./activity";
import { type Item, type Meta, pairEntries, parseEntries, renderRow, setMe } from "./history";
import { renderHome } from "./home-layout";
import { homeView, validate } from "./model";
import { buildStories, renderStorySheet } from "./story";
import { clock } from "./util";
import { type WindowConfig, WIN_LIVE, fixChoices, parseWinRows, renderWindowsSheet, renderWindowsTile, rowsBefore, rowsWritten, standing, stateText, tileText, undoTargets, windowState } from "./windows";

// Made-up rooms and windows (this repo is public). Times local.
const t = (h: number, m: number, s = 0) => new Date(2026, 11, 9, h, m, s).getTime() / 1000;
const row = (o: object, at: number) => ({ s: JSON.stringify({ t: "win", ...o, at }), lc: at });
const DEN: WindowConfig = { id: "den_south", entity: "input_boolean.window_den_south", log: "input_text.window_den_south_log", name: "Den", label: "Den south window", room: "Den" };
const OFFICE: WindowConfig = { id: "office_east", entity: "input_boolean.window_office_east", log: "input_text.window_office_east_log", name: "Office", label: "Office east window", room: "Office" };
const STUDIO: WindowConfig = { id: "studio", entity: "input_boolean.window_studio", name: "Studio" };
const NOW = t(14, 19) * 1000;

describe("a window's state: the helper says open or closed, the log says since when and how it is known", () => {
  test("an event: open for 12 min, opened 2:07 PM by Apple Home", () => {
    const s = windowState(DEN, "on", parseWinRows([row({ to: "open", how: "now", by: "apple_home" }, t(14, 7))]), NOW);
    expect([stateText(s, NOW), s.line]).toEqual(["Open for 12 min", `Opened ${clock(t(14, 7) * 1000)} · Apple Home`]);
  });
  test("found open: 'at least', from when it was found; the opening time not known", () => {
    const rows = parseWinRows([row({ to: "closed", how: "now", by: "user", who: "Alex" }, t(11, 2)), row({ to: "open", how: "found", nb: t(11, 2), by: "user", who: "Alex" }, t(13, 39))]);
    const s = windowState(DEN, "on", rows, NOW);
    expect(stateText(s, NOW)).toBe("Open for at least 40 min");
    expect(s.line).toBe(`Found open ${clock(t(13, 39) * 1000)} · opened after ${clock(t(11, 2) * 1000)}, time not known`);
  });
  test("closed after an exact opening: the time it was open; after a found one: 'at least'", () => {
    setMe("Alex");
    const exact = windowState(DEN, "off", parseWinRows([row({ to: "open", by: "user", who: "Alex" }, t(13, 30)), row({ to: "closed", by: "user", who: "Alex" }, t(13, 47))]), NOW, "Alex");
    expect([stateText(exact, NOW), exact.line]).toEqual(["Closed", `Closed ${clock(t(13, 47) * 1000)}, after 17 min`]);
    const found = windowState(DEN, "off", parseWinRows([row({ to: "open", how: "found", by: "user" }, t(13, 39)), row({ to: "closed", by: "user" }, t(14, 19))]), NOW);
    expect(found.line).toBe(`Closed ${clock(t(14, 19) * 1000)}, after at least 40 min`);
    const fc = windowState(DEN, "off", parseWinRows([row({ to: "closed", how: "found", by: "user" }, t(13, 39))]), NOW);
    expect(fc.line).toBe(`Found closed ${clock(t(13, 39) * 1000)}, closing time not known`);
  });
  test("an undo and the row it took back drop out; a restart's copy of the last row is skipped", () => {
    const opened = row({ to: "open", by: "user" }, t(12, 50));
    const rows = parseWinRows([opened, { ...opened, lc: t(12, 55) }, row({ to: "closed", how: "undo", of: t(12, 50), by: "user" }, t(12, 50, 40))]);
    expect(rows).toHaveLength(2);
    expect(standing(rows)).toHaveLength(0);
    expect(stateText(windowState(DEN, "off", rows, NOW), NOW)).toBe("Closed");
  });
  test("no row: 'Open', no duration; the helper unavailable: 'Not known'", () => {
    expect(stateText(windowState(STUDIO, "on", [], NOW), NOW)).toBe("Open");
    expect(stateText(windowState(STUDIO, "unavailable", [], NOW), NOW)).toBe("Not known");
  });
});

describe("the Home tile: plain, always there (owner decisions 1 and 9)", () => {
  const st = (c: WindowConfig, h: string, rows: ReturnType<typeof row>[] = []) => windowState(c, h, parseWinRows(rows), NOW);
  test("all closed, one, two, all three, over 24 h, not known", () => {
    expect(tileText([st(DEN, "off"), st(OFFICE, "off")], NOW).text).toBe("All closed");
    expect(tileText([st(DEN, "on", [row({ to: "open" }, t(14, 7))]), st(OFFICE, "off")], NOW)).toEqual({ text: "Den open for 12 min", spoken: "Windows: Den open for 12 minutes", open: true });
    expect(tileText([st(DEN, "on", [row({ to: "open" }, t(14, 7))]), st(OFFICE, "on", [row({ to: "open" }, t(14, 16))])], NOW).text).toBe("Den open for 12 min · Office open for 3 min");
    expect(tileText([st(DEN, "on", [row({ to: "open" }, t(13, 39))]), st(OFFICE, "on", [row({ to: "open" }, t(14, 16))]), st(STUDIO, "on")], NOW).text).toBe("All three open, the longest for 40 min");
    expect(tileText([st(DEN, "on", [row({ to: "open" }, t(14, 7) - 86400 * 2)])], NOW).text).toMatch(/^Den open since \w{3} /);
    expect(tileText([st(DEN, "unavailable"), st(OFFICE, "unavailable")], NOW).text).toBe("Not known");
  });
  test("on Home: beside Lights when all are closed, full width above Lights when one is open; never coloured", () => {
    const cfg = validate({ layout: "home", rooms: [{ name: "Den" }], lights: { entities: ["light.a"] }, windows: { items: [DEN] } });
    const v = homeView(cfg, { "light.a": { state: "on", attributes: {} } } as never);
    const closed = renderHome(v, cfg, "", { html: renderWindowsTile({ text: "All closed", spoken: "Windows: all closed", open: false }), open: false });
    expect(closed.indexOf(">Lights<")).toBeLessThan(closed.indexOf(">Windows<"));
    const open = renderHome(v, cfg, "", { html: renderWindowsTile({ text: "Den open for 12 min", spoken: "x", open: true }), open: true });
    expect(open.indexOf(">Windows<")).toBeLessThan(open.indexOf(">Lights<"));
    expect(open).toContain('class="tile full" data-go="sheet:windows"');
    expect(open).not.toMatch(/tile[^"]*(caution|amber|warning)/);
  });
  test("config: each window needs an id, entity and name", () => {
    expect(() => validate({ layout: "home", rooms: [{ name: "Den" }], windows: { items: [{ id: "x", name: "X" }] } })).toThrow();
  });
});

describe("the sheet: one Closed | Open switch per window, Fix the record as a quiet link (owner decisions 6–8)", () => {
  const states = [windowState(DEN, "on", parseWinRows([row({ to: "open", by: "apple_home" }, t(14, 7))]), NOW), windowState(OFFICE, "off", [], NOW)];
  test("the current part is pressed, bold, checked; the other plain; both 44 pt buttons that record a change", () => {
    const html = renderWindowsSheet(states, {}, NOW);
    expect(html).toContain('role="group" aria-label="Den south window"');
    expect(html).toContain('data-go="win-set:den_south:open" aria-pressed="true"><span class="ck" aria-hidden="true">✓</span>Open');
    expect(html).toContain('data-go="win-set:den_south:closed" aria-pressed="false"');
    expect(html).toContain("A record only: nothing moves the window. Tap when you open or close one.");
    expect(html).toContain('data-go="win-fix:open">Something not right? Fix the record');
    expect(html).not.toContain("Mark ");
  });
  test("Saving… on the tapped part, then Recorded with Undo; Not saved after 10 s", () => {
    expect(renderWindowsSheet(states, { saving: { id: "office_east", to: "open", since: NOW } }, NOW)).toContain('aria-disabled="true"><span class="ck" aria-hidden="true"></span>Saving…');
    // Undo names the row the change wrote (script.window_fix's `of`): it appears once that row is in the log
    const early = renderWindowsSheet(states, { status: { id: "office_east", kind: "saved", text: "Recorded", since: NOW } }, NOW);
    expect(early).not.toContain("win-undo:");
    const saved = renderWindowsSheet(states, { status: { id: "office_east", kind: "saved", text: "Recorded", since: NOW, want: 1, ofs: [NOW / 1000 + 0.8] }, announce: "Recorded: Office east window open" }, NOW);
    expect(saved).toContain('data-go="win-undo:office_east"');
    // a correction: "Saving…" until its rows are in the log, no Undo yet
    const fixing = renderWindowsSheet(states, { status: { id: "office_east", kind: "saving", text: "Saving…", since: NOW, want: 2, done: "Recorded: found open, closed now" } }, NOW);
    expect(fixing).toContain('<span class="wst">Saving…</span></span>');
    expect(fixing).not.toContain("win-undo:");
    // one live region beside the sheet, never redrawn with it: the card sets its text once
    expect(saved).not.toContain("aria-live");
    expect(WIN_LIVE).toBe('<p class="vh wlive" aria-live="polite"></p>');
  });
  test("Fix the record: a card over the sheet, the sheet behind inert; which window, then what you found (no time estimates)", () => {
    const pick = renderWindowsSheet(states, { over: { step: "pick" } }, NOW);
    expect(pick).toContain('class="shb" aria-hidden="true" inert');
    expect(pick).toContain('role="dialog" aria-modal="true" aria-labelledby="sl-t"');
    expect(pick).toContain("Which window?");
    expect(pick).toContain('data-go="win-fix:pick:office_east"');
    expect(fixChoices(states[1]!).map((c) => c.text)).toEqual(["It's open", "It was open, and I closed it just now", "It was already closed before the last change"]);
    expect(fixChoices(states[0]!).map((c) => c.text)).toEqual(["It's closed", "It was already open before the last change"]);
    const choose = renderWindowsSheet(states, { over: { step: "choose", id: "office_east" } }, NOW);
    expect(choose).toContain('data-go="win-fix:do:office_east:closed_now"');
    expect(choose).toContain("‹ Back");
    expect(choose).not.toMatch(/about \d|approx/i);
  });
});

describe("Activity: quiet window rows; a window step in the room's story (owner decision 4)", () => {
  const meta: Record<string, Meta> = {
    den: { room: "Den", device: "Purifier", type: "purifier" },
    "w-den": { room: "Den", device: "Den window", type: "window" },
  };
  const metaOf = (i: Item) => meta[i.entry.source ?? ""] ?? { room: "", device: "", type: "" };
  const W = [
    row({ to: "open", how: "now", by: "apple_home" }, t(13, 30)),
    row({ to: "closed", how: "now", by: "user", who: "Alex" }, t(13, 47)),
    row({ to: "open", how: "found", nb: t(13, 47), by: "user", who: "Alex" }, t(14, 5)),
    row({ to: "closed", how: "now", by: "user", who: "Alex" }, t(14, 15)),
    row({ to: "open", how: "now", by: "user", who: "Alex" }, t(14, 16)),
    row({ to: "closed", how: "undo", of: t(14, 16), by: "user", who: "Alex" }, t(14, 16, 30)),
  ];
  test("opened; closed · open 17 min; found open (time not known); closed · open at least; Recorded by mistake", () => {
    setMe("");
    const items = pairEntries(parseEntries(W, "w-den"), NOW);
    const text = items.map((i) => renderRow(i, metaOf(i)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    expect(text).toEqual([
      expect.stringMatching(/^Recorded by mistake: Den window .* Den · Recorded and undone · Alex in Home Assistant$/),
      expect.stringMatching(/^Den window closed · open at least 10 min /),
      expect.stringMatching(/^Den window found open .* Opened after .*, time not known · Alex in Home Assistant$/),
      expect.stringMatching(/^Den window closed · open 17 min /),
      expect.stringMatching(/^Den window opened .* Den · Apple Home$/),
    ]);
    expect(items.every((i) => renderRow(i, metaOf(i)).startsWith('<li class="ev quiet win">'))).toBe(true);
    expect(items.filter((i) => matches(i, parseFilter("?show=windows"), metaOf))).toHaveLength(5);
  });
  test("the left-open push's row is a quiet reminder, not a window change; start rows are no rows; a script says so", () => {
    const rows = [
      row({ to: "open", how: "now", by: "script", name: "Window fix" }, t(13, 30)),
      { s: JSON.stringify({ t: "nudge", why: "cold", since: t(13, 30), min: 30, by: "window_left_open", at: t(14, 0) }), lc: t(14, 0) },
      { s: JSON.stringify({ t: "start", by: "generator", v: { generator: "abc" }, at: t(14, 1) }), lc: t(14, 1) },
    ];
    const items = pairEntries(parseEntries(rows, "w-den"), NOW);
    expect(items.map((i) => i.kind)).toEqual(["nudge", "win"]);
    const text = items.map((i) => renderRow(i, metaOf(i)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    expect(text[0]).toMatch(/^Reminder sent: Den window open 30 min .* Den · Cold outside$/);
    expect(text[1]).toMatch(/^Den window opened .* Den · Script: Window fix$/);
    expect(standing(parseWinRows(rows))).toHaveLength(1); // the sheet reads only t:"win" rows
  });
  test("a reminder says what's known: how long since the opening, 'at least' when found, else the rule's minutes 'or more'", () => {
    const say = (rows: { s: string; lc: number }[]) => {
      const i = pairEntries(parseEntries(rows, "w-den"), NOW).find((x) => x.kind === "nudge")!;
      return renderRow(i, metaOf(i)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    };
    const nudge = (o: object, at: number) => ({ s: JSON.stringify({ t: "nudge", why: "cold", min: 30, by: "window_left_open", ...o, at }), lc: at });
    // held overnight: sent at 7:00 for an opening at 9:40 PM
    const night = t(7, 0) - 9 * 3600 - 20 * 60;
    expect(say([row({ to: "open", how: "now", by: "user", who: "Alex" }, night), nudge({ since: night }, t(7, 0))])).toMatch(/^Reminder sent: Den window open 9 h 20 min /);
    expect(say([row({ to: "open", how: "found", nb: t(9, 0), by: "user", who: "Alex" }, t(13, 0)), nudge({ since: t(13, 0) }, t(13, 30))])).toMatch(/^Reminder sent: Den window open at least 30 min /);
    expect(say([nudge({}, t(13, 30))])).toMatch(/^Reminder sent: Den window open 30 min or more /);
  });
  test("M1: Undo after 'It was open, and I closed it just now' takes back both rows the script wrote, newest first, `of` exact", () => {
    setMe("Alex");
    const before = [row({ to: "open", how: "now", by: "user", who: "Alex" }, t(10, 45)), row({ to: "closed", how: "now", by: "user", who: "Alex" }, t(11, 2))];
    // script.window_fix closed_now: a found-open row (nb: the last change), then an event row closed now, ms apart
    const found = t(14, 10) + 0.412, closing = t(14, 10) + 0.431;
    const fixRows = [
      row({ to: "open", how: "found", nb: t(11, 2), by: "user", who: "Alex", cid: "c1" }, found),
      row({ to: "closed", how: "now", by: "user", who: "Alex", cid: "c1" }, closing),
    ];
    expect(rowsWritten("closed_now")).toBe(2);
    expect(rowsWritten("found_open")).toBe(1);
    // the phone's clock 20 s ahead of Home Assistant's: still found
    const tapped = (t(14, 10) + 20) * 1000;
    const had = rowsBefore(parseWinRows(before));
    expect(undoTargets(parseWinRows([...before, fixRows[0]!]), tapped, 2, had)).toBeUndefined(); // one row in: no Undo yet
    const ofs = undoTargets(parseWinRows([...before, ...fixRows]), tapped, 2, had)!;
    expect(ofs).toEqual([closing, found]);
    expect(ofs[0]).toBe(closing); // exactly as written, no rounding
    // after the correction: closed, and no "after at least under a minute"
    const mid = windowState(DEN, "off", parseWinRows([...before, ...fixRows]), NOW, "Alex");
    expect(mid.line).toBe(`Closed ${clock(closing * 1000)}, had been open, time not known`);
    const act = pairEntries(parseEntries([...before, ...fixRows], "w-den"), NOW).find((i) => i.kind === "win")!;
    expect(renderRow(act, metaOf(act)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain("Den window closed · had been open, time not known");
    // the two undos as the script writes them (each restores the state of the row before the one it undoes)
    const undos = [row({ to: "open", how: "undo", of: ofs[0], by: "user", who: "Alex" }, t(14, 11)), row({ to: "closed", how: "undo", of: ofs[1], by: "user", who: "Alex" }, t(14, 11) + 0.3)];
    const after = windowState(DEN, "off", parseWinRows([...before, ...fixRows, ...undos]), NOW, "Alex");
    expect([stateText(after, NOW), after.line]).toEqual(["Closed", `Closed ${clock(t(11, 2) * 1000)}, after 17 min`]);
    // a clock more than 30 s ahead: no Undo (rather than naming the wrong row)
    expect(undoTargets(parseWinRows([...before, ...fixRows]), (t(14, 10) + 40) * 1000, 2, had)).toBeUndefined();
    setMe("");
  });
  test("R1: Undo never names a row the log had at the tap (opened, then Closed tapped 10 s later)", () => {
    const opening = row({ to: "open", how: "now", by: "user", who: "Alex" }, t(14, 10) + 0.25);
    const tap = (t(14, 10) + 10) * 1000;
    const had = rowsBefore(parseWinRows([opening]));
    // the helper says closed before the closing row lands: no Undo yet (not the opening)
    expect(undoTargets(parseWinRows([opening]), tap, 1, had)).toBeUndefined();
    const closing = row({ to: "closed", how: "now", by: "user", who: "Alex" }, t(14, 10) + 10.4);
    expect(undoTargets(parseWinRows([opening, closing]), tap, 1, had)).toEqual([t(14, 10) + 10.4]);
  });
  test("R1: 'closed just now' 10 s after another change: one of its rows landed is not enough; never the earlier change", () => {
    const earlier = row({ to: "closed", how: "now", by: "user", who: "Alex" }, t(14, 10));
    const tap = (t(14, 10) + 10) * 1000;
    const had = rowsBefore(parseWinRows([earlier]));
    const found = row({ to: "open", how: "found", nb: t(14, 10), by: "user", who: "Alex" }, t(14, 10) + 10.2);
    expect(undoTargets(parseWinRows([earlier, found]), tap, 2, had)).toBeUndefined();
    const closing = row({ to: "closed", how: "now", by: "user", who: "Alex" }, t(14, 10) + 10.22);
    expect(undoTargets(parseWinRows([earlier, found, closing]), tap, 2, had)).toEqual([t(14, 10) + 10.22, t(14, 10) + 10.2]);
  });
  test("a story in that room gets its window steps; a found one adds 'A window may have been open during this'", () => {
    const P = [
      { s: JSON.stringify({ t: "cmd", req: "medium", why: "voc_burst", voc: 300, base: 90, by: "pm25_auto", at: t(13, 25) }), lc: t(13, 25) },
      { s: JSON.stringify({ t: "chg", from: "Auto · Low speed", to: "Manual · Medium speed", src: "winix_unit", at: t(13, 25, 30) }), lc: t(13, 25, 30) },
    ];
    const entries = [...parseEntries(P, "den"), ...parseEntries(W.slice(0, 3), "w-den")];
    const items = pairEntries(entries, NOW);
    const s = buildStories(entries, items, metaOf, NOW)[0]!;
    expect(s.steps.filter((x) => x.kind === "window").map((x) => [x.name, x.what])).toEqual([["Window opened", "Den window"], ["Window closed", "Den window"], ["Window found open", "Den window"]]);
    expect(s.steps.find((x) => x.name === "Window closed")!.notes).toEqual(["Open 17 min · Alex in Home Assistant"]);
    expect(s.windowGap).toBe(true);
    expect(renderStorySheet(s, items.find((i) => i.kind === "cmd")!, items, NOW)).toContain("A window may have been open during this: it wasn't recorded.");
  });
});
