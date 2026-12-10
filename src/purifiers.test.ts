import { describe, expect, test } from "bun:test";
import { type Item, type Meta, describe as row, pairEntries, parseEntries, renderRow, setMe } from "./history";
import { renderHome } from "./home-layout";
import { homeView, validate, watched } from "./model";
import {
  type PurState, type PurUi, type PurifierItem, NOT_SAVED, PUR_FOCUS, contextId, purArriving, purCalled, purFailed, purServiceCall, purHomeLine, purSettle, purState, purStatus, purTap, renderPurifierAll, renderPurifierRow,
} from "./purifiers";
import { buildStories, renderStorySheet, storyFor, storySummary } from "./story";
import { clock } from "./util";

// Made-up rooms and people (this repo is public). Times local.
const t = (h: number, m: number, s = 0) => new Date(2026, 11, 9, h, m, s).getTime() / 1000;
const iso = (sec: number) => new Date(sec * 1000).toISOString();
const NOW = t(10, 19) * 1000;
const item = (room: string, name: string): PurifierItem => ({
  room, name, fan: `fan.${room}`, mode: `input_select.air_control_${room}`, paused: `input_select.purifier_${room}_paused`, resume: `input_text.purifier_${room}_resume`, log: `input_text.${room}_log`,
});
const DEN = item("den", "Den");
const OFFICE = item("office", "Office");
const LOFT = item("loft", "Loft");
type Opt = { mode?: string; paused?: string; resume?: string; on?: boolean; preset?: string; pausedAt?: number; fanAt?: number };
function states(cfg: PurifierItem, o: Opt = {}) {
  return {
    [cfg.fan]: { state: o.on === false ? "off" : "on", attributes: { preset_mode: o.preset ?? "Auto (PlasmaWave off)" }, last_changed: iso(o.fanAt ?? t(7, 0)) },
    [cfg.mode]: { state: o.mode ?? "shadow" },
    [cfg.paused]: { state: o.paused ?? "no", last_changed: iso(o.pausedAt ?? t(7, 0)) },
    [cfg.resume]: { state: o.resume ?? "" },
  };
}
const at = (o: object, sec: number) => ({ s: JSON.stringify({ ...o, at: sec }), lc: sec });
const rows = (cfg: PurifierItem, r: ReturnType<typeof at>[]) => parseEntries(r, cfg.log);
const state = (cfg: PurifierItem, o: Opt = {}, r: ReturnType<typeof at>[] = []) => purState(cfg, states(cfg, o), rows(cfg, r));
const PAUSE_ROW = at({ t: "mode", from: "shadow", to: "off", why: "pause", by: "user", who: "Alex" }, t(9, 44));
const paused = (cfg = DEN, o: Opt = {}) => state(cfg, { mode: "off", paused: "off", resume: "shadow", on: false, pausedAt: t(10, 15), ...o }, [PAUSE_ROW]);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, " ").trim();

describe("the status line, status first", () => {
  test("automatic: who runs it", () => {
    expect(purStatus(state(DEN, { mode: "active" }), NOW).line).toBe("Automatic · Air control runs it");
    expect(purStatus(state(DEN, { mode: "shadow" }), NOW).line).toBe("Automatic · Purifier speed runs it, Air control watching");
    expect(purStatus(state(DEN, { mode: "fallback" }), NOW).line).toBe("Fallback · Winix Auto, Air control not responding");
  });
  test("off, paused: how long, from the pause's own row (a restart resets the helper's time)", () => {
    const s = paused();
    expect(s.since).toBe(t(9, 44) * 1000);
    expect(purStatus(s, NOW)).toEqual({ line: "Off, paused · 35 min", back: undefined });
  });
  test("without the row (older than the window), the helper's own time", () => {
    expect(purStatus(state(DEN, { mode: "off", paused: "off", on: false, pausedAt: t(9, 49) }), NOW).line).toBe("Off, paused · 30 min");
  });
  test("a stored Fallback is named before the tap; a stored off (it was off in Settings) resumes as Purifier speed", () => {
    expect(purStatus(paused(DEN, { resume: "fallback" }), NOW).back).toBe("Back to: Fallback (Winix Auto)");
    expect(purStatus(paused(DEN, { resume: "active" }), NOW).back).toBeUndefined();
    expect(paused(DEN, { resume: "off" }).stored).toBe("shadow");
    expect(paused(DEN, { resume: "" }).stored).toBe("shadow");
    expect(purStatus(paused(DEN, { resume: "off" }), NOW).back).toBeUndefined();
  });
  test("resuming, on every client", () => {
    expect(purStatus(state(DEN, { mode: "off", paused: "resuming", on: false }), NOW).line).toBe("Resuming… Winix can take a few minutes");
  });
  test("paused, but on: the unit's real state since the unit press (its row)", () => {
    const press = at({ t: "chg", from: "Off", to: "Auto + PlasmaWave", src: "winix_unit", paused: 1 }, t(10, 2));
    const s = state(DEN, { mode: "off", paused: "off", on: true, preset: "Auto", fanAt: t(10, 18) }, [PAUSE_ROW, press]);
    expect(purStatus(s, NOW)).toEqual({ line: `Paused, but on: Auto + PlasmaWave since ${clock(t(10, 2) * 1000)} · Winix app or unit`, butOn: true });
  });
  test("automatic control off in Settings (no pause): neither part selected; what Automatic restores, said first", () => {
    const s = state(DEN, { mode: "off", paused: "no", on: true, preset: "Auto (PlasmaWave off)" });
    expect(purStatus(s, NOW)).toEqual({ line: "Automatic control off · set in Settings · unit on: Auto", back: "Automatic: Purifier speed, Air control watching (no earlier setting stored)" });
    expect(renderPurifierRow(s, {}, NOW)).not.toContain('aria-pressed="true"');
  });
});

describe("the switch: Automatic | Off, the state is the control", () => {
  test("paused: Off is selected; the group is named for the purifier (VoiceOver: Den purifier, Off, selected)", () => {
    const h = renderPurifierRow(paused(), {}, NOW);
    expect(h).toContain('role="group" aria-label="Den purifier"');
    expect(h).toMatch(/class="sg on" data-go="pur-set:den:off" aria-pressed="true"/);
    expect(h).toMatch(/class="sg" data-go="pur-set:den:auto" aria-pressed="false"/);
    expect(text(h)).toBe("Off, paused · 35 min Automatic ✓ Off");
  });
  test("automatic: Automatic is selected", () => {
    expect(renderPurifierRow(state(DEN, { mode: "active" }), {}, NOW)).toMatch(/class="sg on" data-go="pur-set:den:auto" aria-pressed="true"/);
  });
});

describe("a tap: Saving…, then what it did with Undo; Not saved after 10 s", () => {
  const auto = state(DEN, { mode: "shadow" });
  test("Off: Saving… on the part tapped, one script call; a second tap waits", () => {
    const { ui, call } = purTap({}, "pur-set:den:off", [auto], {}, NOW);
    expect(call).toEqual({ script: "script.purifier_pause", data: { rooms: ["den"] } });
    expect(ui.saving).toEqual({ id: "den", to: "off", since: NOW });
    const h = renderPurifierRow(auto, ui, NOW);
    expect(h).toContain('data-go="pur-set:den:off" aria-pressed="false" aria-disabled="true"><span class="ck" aria-hidden="true"></span>Saving…</button>');
    expect(purTap(ui, "pur-set:den:off", [auto], {}, NOW).call).toBeUndefined();
  });
  test("the part already selected does nothing", () => {
    expect(purTap({}, "pur-set:den:auto", [auto], {}, NOW).call).toBeUndefined();
    expect(purTap({}, "pur-set:den:off", [paused()], {}, NOW).call).toBeUndefined();
  });
  test("the helper says paused: Off, paused, with Undo; announced once, status first; Undo names the pause row", () => {
    const ui: PurUi = { saving: { id: "den", to: "off", since: t(9, 44) * 1000 } };
    const next = purSettle(ui, [paused()], () => rows(DEN, [PAUSE_ROW]));
    expect(next).toEqual({ status: { id: "den", text: "Off, paused", undo: "auto", since: t(9, 44) * 1000, of: t(9, 44) }, announce: "Off, paused: Den purifier. Nothing turns it on until you resume." });
    expect(text(renderPurifierRow(paused(), next, NOW))).toBe("Off, paused · 35 min Automatic ✓ Off Off, paused Undo");
    expect(renderPurifierRow(paused(), next, NOW)).toContain('aria-label="Undo: Off, paused, Den purifier"');
  });
  test("Undo: the opposite script with undo_of, the row it takes back; then Undone, no second Undo", () => {
    const st: PurUi = { status: { id: "den", text: "Off, paused", undo: "auto", of: t(9, 44) } };
    const { ui, call } = purTap(st, "pur-undo:den", [paused()], {}, NOW);
    expect(call).toEqual({ script: "script.purifier_resume", data: { rooms: ["den"], undo_of: t(9, 44) } });
    const done = purSettle(ui, [state(DEN, { mode: "off", paused: "resuming", on: false })]);
    expect(done).toEqual({ status: { id: "den", text: "Undone: back to automatic" }, announce: "Den purifier: undone: back to automatic." });
    expect(renderPurifierRow(state(DEN, { paused: "resuming", mode: "off" }), done, NOW)).not.toContain("pur-undo");
  });
  test("a resume's Undo before its row has arrived (the wait): the row is named once it is in the log", () => {
    const ui: PurUi = { saving: { id: "den", to: "auto", since: t(10, 0) * 1000 } };
    const r = state(DEN, { mode: "off", paused: "resuming", on: false });
    const next = purSettle(ui, [r], () => []);
    expect(next.status?.of).toBeUndefined();
    const row = at({ t: "mode", from: "off", to: "shadow", why: "resume", ok: 1, by: "user", who: "Alex" }, t(10, 0, 50.25));
    expect(purSettle({ status: next.status }, [state(DEN)], () => rows(DEN, [row])).status?.of).toBe(t(10, 0, 50.25));
  });
  test("Undo names the tap by the context id Home Assistant returned for its call: the cid of the tap's own rows", async () => {
    // the call: script.turn_on (answers once the run has started), the tap's fields as variables
    const { ui, call } = purTap({}, "pur-set:den:auto", [paused()], {}, NOW);
    expect(purServiceCall(call!)).toEqual(["script", "turn_on", { entity_id: "script.purifier_resume", variables: { rooms: ["den"] } }]);
    // Home Assistant's answer: { context: { id, parent_id, user_id } }; the card keeps exactly that id
    const CID = "01JEXAMPLECONTEXT0000000001";
    const fake = async (..._a: unknown[]) => ({ context: { id: CID, parent_id: null, user_id: "u1" } });
    const cid = contextId(await fake(...purServiceCall(call!)));
    expect(cid).toBe(CID);
    expect(contextId(undefined)).toBeUndefined();
    expect(contextId({ context: {} })).toBeUndefined();
    // the answer can come before or after the helper changes: either way the tap keeps it
    const resuming = state(DEN, { mode: "off", paused: "resuming", on: false });
    const early = purSettle(purCalled(ui, ui.saving!.since, cid), [resuming]);
    const late = purCalled(purSettle(ui, [resuming]), ui.saving!.since, cid);
    expect(early.status?.cid).toBe(CID);
    expect(late.status?.cid).toBe(CID);
    expect(purCalled(ui, ui.saving!.since + 1, "other").saving?.cid).toBeUndefined(); // another tap's answer
    // Undo during the wait (no mode row yet): undo_cid always
    const u = purTap(late, "pur-undo:den", [resuming], {}, NOW);
    expect(u.call).toEqual({ script: "script.purifier_pause", data: { rooms: ["den"], undo_cid: CID } });
    // the rows the tap and its Undo wrote: the tap's cmd and mode rows share that cid and fold into one row; the undo
    // row names it by of_cid: one "Back to automatic and undone" row
    const R = [
      at({ t: "cmd", req: "auto", on: 1, why: "resume", by: "purifier_resume", cid: CID }, t(10, 0)),
      at({ t: "cmd", req: "off", why: "undo", by: "purifier_pause", cid: "01JUNDO" }, t(10, 0, 30)),
      at({ t: "mode", from: "off", to: "off", why: "undo", of_cid: CID, by: "user", who: "Alex", cid: "01JUNDO" }, t(10, 0, 30)),
      at({ t: "mode", from: "off", to: "shadow", why: "resume", ok: 1, by: "user", who: "Alex", cid: CID }, t(10, 0, 40)),
    ];
    const items = pairEntries(parseEntries(R, LOG), t(10, 5) * 1000);
    expect(items.map((i) => row(i).what)).toEqual(["Back to automatic and undone"]);
  });
  test("Not saved: try again; the switch shows the real state again", () => {
    const ui = purFailed({ saving: { id: "den", to: "off", since: NOW } });
    expect(ui).toEqual({ status: { id: "den", text: NOT_SAVED }, announce: NOT_SAVED });
    const h = renderPurifierRow(auto, ui, NOW);
    expect(text(h)).toBe("Automatic · Purifier speed runs it, Air control watching ✓ Automatic Off Not saved: try again");
    expect(h).not.toContain("aria-disabled");
  });
  test("script names come from the config", () => {
    expect(purTap({}, "pur-set:den:off", [auto], { pause_script: "script.pause_x" }, NOW).call?.script).toBe("script.pause_x");
  });
});

describe("Resuming…", () => {
  test("Automatic from paused: the resume script; the helper says resuming: Back to automatic, Winix can take a few minutes", () => {
    const { ui, call } = purTap({}, "pur-set:den:auto", [paused()], {}, NOW);
    expect(call).toEqual({ script: "script.purifier_resume", data: { rooms: ["den"] } });
    const r = state(DEN, { mode: "off", paused: "resuming", on: false });
    const next = purSettle(ui, [r]);
    expect(next.status).toMatchObject({ id: "den", text: "Back to automatic", undo: "off" });
    expect(next.announce).toBe("Back to automatic: Den purifier. Winix can take a few minutes.");
  });
  test("while resuming: Resuming… on Automatic (selected, not a button to press again), the line says so", () => {
    const r = state(DEN, { mode: "off", paused: "resuming", on: false });
    const h = renderPurifierRow(r, {}, NOW);
    expect(h).toContain('data-go="pur-set:den:auto" aria-pressed="true" aria-disabled="true"><span class="ck" aria-hidden="true">✓</span>Resuming…</button>');
    expect(text(h).startsWith("Resuming… Winix can take a few minutes")).toBe(true);
    expect(purTap({}, "pur-set:den:auto", [r], {}, NOW).call).toBeUndefined();
  });
  test("automatic control off in Settings: Automatic resumes (stored nothing: Purifier speed)", () => {
    const s = state(DEN, { mode: "off", paused: "no" });
    const { ui, call } = purTap({}, "pur-set:den:auto", [s], {}, NOW);
    expect(call?.script).toBe("script.purifier_resume");
    expect(purSettle(ui, [state(DEN, { mode: "shadow", paused: "no" })]).status?.text).toBe("Back to automatic");
  });
});

describe("Paused, but on: Turn it off again", () => {
  const on = state(DEN, { mode: "off", paused: "off", on: true, preset: "Auto" }, [PAUSE_ROW]);
  test("a 44 pt text button before the switch; it calls the pause script with again: true", () => {
    const h = renderPurifierRow(on, {}, NOW);
    expect(h).toContain('<button class="wu again" data-go="pur-again:den">Turn it off again</button>');
    const { ui, call } = purTap({}, "pur-again:den", [on], {}, NOW);
    expect(call).toEqual({ script: "script.purifier_pause", data: { rooms: ["den"], again: true } });
    expect(renderPurifierRow(on, ui, NOW)).toContain(">Saving…</button>");
    expect(purSettle(ui, [on])).toBe(ui); // still on: still saving
    expect(purSettle(ui, [paused()])).toEqual({ status: { id: "den", text: "Off, paused" }, announce: "Off, paused: Den purifier." });
  });
  test("not offered when the paused unit is off", () => {
    expect(renderPurifierRow(paused(), {}, NOW)).not.toContain("pur-again");
    expect(purTap({}, "pur-again:den", [paused()], {}, NOW).call).toBeUndefined();
  });
});

describe("Back to automatic: all N (two or more paused)", () => {
  const p3 = [paused(DEN), paused(OFFICE), paused(LOFT)];
  test("one paused: nothing; two: both; three: all 3", () => {
    expect(renderPurifierAll([paused(DEN), state(OFFICE)], {})).toBe("");
    expect(text(renderPurifierAll([paused(DEN), paused(OFFICE)], {}))).toBe("Back to automatic: both ›");
    expect(text(renderPurifierAll(p3, {}))).toBe("Back to automatic: all 3 ›");
  });
  test("a room going back to Fallback says so", () => {
    expect(text(renderPurifierAll([paused(DEN), paused(OFFICE, { resume: "fallback" })], {}))).toBe("Back to automatic: both Office purifier goes back to Fallback (Winix Auto) ›");
    expect(text(renderPurifierAll([paused(DEN), paused(OFFICE, { resume: "off" })], {}))).toBe("Back to automatic: both ›");
  });
  test("one call for every paused room; Saving… until none is paused; announced", () => {
    const { ui, call } = purTap({}, "pur-all:", p3, {}, NOW);
    expect(call).toEqual({ script: "script.purifier_resume", data: { rooms: ["den", "office", "loft"] } });
    expect(text(renderPurifierAll(p3, ui))).toBe("Saving… ›");
    const r = (c: PurifierItem) => state(c, { mode: "off", paused: "resuming", on: false });
    expect(purSettle(ui, [r(DEN), r(OFFICE), paused(LOFT)])).toBe(ui);
    expect(purSettle(ui, [r(DEN), r(OFFICE), r(LOFT)]).announce).toBe("Back to automatic: all 3. Winix can take a few minutes.");
  });
  test("Not saved is said under it", () => {
    expect(text(renderPurifierAll(p3, purFailed({ saving: { id: "all", to: "auto", ids: [], since: NOW } })))).toBe("Back to automatic: all 3 › Not saved: try again");
  });
});

describe("Home's line and the deep link", () => {
  test("one paused: its row on the tab (?room=); spoken status first", () => {
    const h = purHomeLine([paused(), state(OFFICE)], "/home-x/purifiers", NOW);
    expect(h).toContain('data-go="path:/home-x/purifiers?room=den"');
    expect(text(h)).toBe("Purifiers Den purifier off, paused · 35 min");
    expect(h).toContain('aria-label="Off, paused: Den purifier, 35 minutes. Opens its row on the Purifiers tab"');
  });
  test("several: the top of the tab; paused, but on is counted", () => {
    const on = state(OFFICE, { mode: "off", paused: "off", on: true, preset: "Auto", pausedAt: t(9, 50) }, []);
    const h = purHomeLine([paused(), on], "/home-x/purifiers", NOW);
    expect(h).toContain('data-go="path:/home-x/purifiers"');
    expect(text(h)).toBe(`Purifiers 2 purifiers off, paused since ${clock(t(9, 44) * 1000)} · 1 on`);
  });
  test("none paused: no line; Home puts it first, full width", () => {
    expect(purHomeLine([state(DEN)], "/p", NOW)).toBe("");
    const cfg = validate({ layout: "home", rooms: [{ name: "Den" }], purifiers: { path: "/p", items: [DEN] } });
    const html = renderHome(homeView(cfg, {}), cfg, "", undefined, undefined, purHomeLine([paused()], "/p", NOW));
    expect(html.indexOf("pline")).toBeLessThan(html.indexOf("Weather") === -1 ? Infinity : html.indexOf("Weather"));
    expect(html).toContain("Den purifier off, paused");
  });
  test("arriving by ?room= focuses this row's switch, once per address; not the all card", () => {
    const cfg = validate({ layout: "purifier", ...DEN }).purifiers;
    expect(purArriving("?room=den", "x?room=den", "", cfg)).toBe(true);
    expect(purArriving("?room=den", "x?room=den", "x?room=den", cfg)).toBe(false);
    expect(purArriving("?room=office", "x?room=office", "", cfg)).toBe(false);
    expect(purArriving("?room=den", "x?room=den", "", validate({ layout: "purifier", all: true, items: [DEN] }).purifiers)).toBe(false);
    expect(PUR_FOCUS).toEqual([".sg.on", ".sg"]); // the selected part; none selected (Settings off): the first
  });
});

describe("config", () => {
  test("layout purifier: one purifier from its own fields (mode is the helper here); all: true with items", () => {
    const c = validate({ type: "custom:home-glass-card", layout: "purifier", ...DEN });
    expect(c.purifiers).toEqual({ items: [DEN], pause_script: undefined, resume_script: undefined });
    expect(watched(c)).toEqual([DEN.fan, DEN.mode, DEN.paused, DEN.resume!]);
    expect(validate({ layout: "purifier", all: true, items: [DEN, OFFICE] }).purifiers?.items.length).toBe(2);
  });
  test("label: the purifier's own name", () => {
    const c = validate({ layout: "purifier", ...LOFT, label: "Sky purifier" }).purifiers!.items[0]!;
    expect(purState(c, states(c)).label).toBe("Sky purifier");
  });
  test("a missing helper is an error, not a blank row", () => {
    expect(() => validate({ layout: "purifier", room: "den", name: "Den", fan: "fan.den" })).toThrow("room, name, fan, mode and paused");
    expect(() => validate({ layout: "purifier", all: true })).toThrow("items");
  });
});

// ---- Activity: one row per tap; the story ----
const LOG = "input_text.den_log";
const ROWS = [
  at({ t: "mode", from: "active", to: "shadow", why: "", by: "ha" }, t(7, 30)),
  at({ t: "mode", from: "shadow", to: "off", why: "pause", by: "user", who: "Alex" }, t(8, 10)),
  at({ t: "cmd", req: "off", why: "pause", by: "purifier_pause" }, t(8, 10, 1)),
  at({ t: "cmd", req: "auto", on: 1, why: "resume", by: "purifier_resume" }, t(8, 10, 19)),
  at({ t: "mode", from: "off", to: "shadow", why: "undo", of: t(8, 10), by: "user", who: "Alex" }, t(8, 10, 20)),
  at({ t: "mode", from: "shadow", to: "off", why: "pause", by: "user", who: "Alex" }, t(9, 44)),
  at({ t: "cmd", req: "off", why: "pause", by: "purifier_pause" }, t(9, 44, 1)),
  at({ t: "chg", from: "Auto · Sleep speed", to: "Off", src: "" }, t(9, 44, 30)),
  at({ t: "chg", from: "Off", to: "Auto + PlasmaWave", src: "winix_unit", paused: 1 }, t(10, 2)),
  at({ t: "nudge", why: "paused", since: t(9, 44), min: 60, by: "purifier_paused_reminder" }, t(10, 44)),
  at({ t: "cmd", req: "auto", on: 1, why: "resume", by: "purifier_resume" }, t(11, 20)),
  at({ t: "chg", from: "Auto + PlasmaWave", to: "Auto", src: "" }, t(11, 20, 40)),
  at({ t: "mode", from: "off", to: "shadow", why: "resume", by: "user", who: "Alex" }, t(11, 20, 41)),
];
const META: Meta = { room: "Den", device: "Purifier", type: "purifier" };
const LATER = t(11, 40) * 1000;
function load() {
  const entries = parseEntries(ROWS, LOG, { durations: true });
  const items = pairEntries(entries, LATER);
  return { entries, items, stories: buildStories(entries, items, () => META, LATER, undefined, { days: 10 }) };
}

describe("Activity: one row per tap", () => {
  test("pause, undo, unit press, reminder, resume: each once, newest first; the commands are said on their rows", () => {
    setMe("Alex");
    const { items } = load();
    const lines = items.map((i: Item) => {
      const r = row(i);
      return [r.what, r.cause.text].filter(Boolean).join(" | ");
    });
    expect(lines).toEqual([
      "Back to automatic: Purifier speed | You in Home Assistant · on in Auto, applied in 40 s",
      "Reminder sent: Purifier off, paused 1 h",
      "On while paused: Auto + PlasmaWave | Winix app or unit",
      "Off, paused | You in Home Assistant · applied in 29 s",
      "Paused and undone | You in Home Assistant",
      "Automatic control: Purifier speed (was Air control) | Home Assistant",
    ]);
  });
  test("the reminder row names the purifier; mode rows are quiet", () => {
    const { items } = load();
    const html = items.map((i) => renderRow(i, META)).join("");
    expect(html).toContain("Reminder sent: Den purifier off, paused 1 h");
    expect(html.match(/class="ev quiet"/g)?.length).toBe(4);
  });
  test("a unit press during the pause is the only standard row", () => {
    const { items } = load();
    const html = items.map((i) => renderRow(i, META)).join("");
    expect(text(html)).toContain("On while paused: Auto + PlasmaWave");
  });
});

describe("rows as Home Assistant writes them (As built): cid, paused:1, ok", () => {
  const R = [
    at({ t: "mode", from: "active", to: "off", why: "pause", by: "user", who: "Alex", cid: "c1" }, t(9, 0)),
    at({ t: "cmd", req: "off", why: "pause", by: "purifier_pause", cid: "c1" }, t(9, 0, 1)),
    at({ t: "chg", from: "Auto", to: "Off", src: "", paused: 1 }, t(9, 0, 20)),
    at({ t: "chg", from: "Off", to: "Manual + PlasmaWave", src: "winix_app", paused: 1 }, t(9, 30)),
    at({ t: "cmd", req: "off", why: "again", by: "purifier_pause", cid: "c2" }, t(9, 31)),
    at({ t: "chg", from: "Manual + PlasmaWave", to: "Off", src: "", paused: 1 }, t(9, 31, 15)),
    at({ t: "cmd", req: "auto", on: 1, why: "resume", by: "purifier_resume", cid: "c3" }, t(10, 0)),
    at({ t: "mode", from: "off", to: "active", why: "resume", ok: 0, by: "automation", name: "purifier_paused_reminder", cid: "c3" }, t(10, 3)),
  ];
  test("a tap's cmd folds by cid; an app change during the pause; Turn it off again stays a row; no report in 3 min said", () => {
    const items = pairEntries(parseEntries(R, LOG), t(10, 10) * 1000);
    const lines = items.map((i) => [row(i).what, row(i).cause.text].filter(Boolean).join(" | "));
    expect(lines[0]).toBe("Back to automatic: Air control | From the reminder · no report from the purifier in 3 min; restored anyway");
    expect(lines).toContain("On while paused: Manual + PlasmaWave | Winix app or unit");
    expect(lines.some((l) => l.startsWith("Turn off"))).toBe(true);
    expect(lines.at(-1)).toBe("Off, paused | You in Home Assistant · applied in 19 s");
    expect(lines.length).toBe(4);
  });
  test("since: the pause row's own at", () => {
    const s = purState(DEN, states(DEN, { mode: "off", paused: "off", on: false, pausedAt: t(10, 5) }), rows(DEN, [at({ t: "mode", from: "active", to: "off", why: "pause", by: "user" }, t(9, 0))]));
    expect(s.since).toBe(t(9, 0) * 1000);
  });
});

describe("a resume that didn't finish; a pause ended elsewhere; what carries paused:1", () => {
  const RES = at({ t: "cmd", req: "auto", on: 1, why: "resume", by: "purifier_resume", cid: "r1" }, t(10, 0));
  const NOT = at({ t: "mode", from: "off", to: "off", why: "not_resumed", by: "ha" }, t(10, 4));
  test("not_resumed: the tab says Not resumed: try again under Off, paused (since the pause, not the failed resume)", () => {
    const s = state(DEN, { mode: "off", paused: "off", on: false, pausedAt: t(10, 4) }, [PAUSE_ROW, RES, NOT]);
    expect(s.notResumed).toBe(true);
    expect(purStatus(s, NOW).line).toBe("Off, paused · 35 min");
    expect(text(renderPurifierRow(s, {}, NOW))).toBe("Off, paused · 35 min Automatic ✓ Off Not resumed: try again");
    // Automatic is a fresh tap again; the tap's own status takes the place of the note
    const { ui, call } = purTap({}, "pur-set:den:auto", [s], {}, NOW);
    expect(call?.script).toBe("script.purifier_resume");
    expect(text(renderPurifierRow(s, ui, NOW))).not.toContain("Not resumed");
  });
  test("a tap's Back to automatic (with Undo) that didn't finish goes; so does Off, paused when the pause ended elsewhere", () => {
    const back: PurUi = { status: { id: "den", text: "Back to automatic", undo: "off", since: t(10, 0) * 1000, cid: "r1" } };
    expect(purSettle(back, [state(DEN, { mode: "off", paused: "off", on: false }, [PAUSE_ROW, RES, NOT])])).toEqual({});
    expect(purSettle(back, [state(DEN, { mode: "off", paused: "resuming", on: false })])).toBe(back);
    const off: PurUi = { status: { id: "den", text: "Off, paused", undo: "auto", of: t(9, 44) } };
    expect(purSettle(off, [state(DEN, { mode: "active", paused: "no" })])).toEqual({});
    expect(purSettle(off, [paused()])).toBe(off);
  });
  test("Activity: one quiet row, the resume's command with it; the story stays paused", () => {
    const items = pairEntries(parseEntries([PAUSE_ROW, at({ t: "cmd", req: "off", why: "pause", by: "purifier_pause" }, t(9, 44, 1)), RES, NOT], LOG), t(10, 10) * 1000);
    const lines = items.map((i) => [row(i).what, row(i).cause.text].filter(Boolean).join(" | "));
    expect(lines[0]).toBe("Back to automatic didn't finish | Home Assistant · still off, paused");
    expect(lines.some((l) => l.includes("Turn on"))).toBe(false);
    expect(renderRow(items[0]!, META)).toContain('class="ev quiet"');
    const entries = parseEntries([PAUSE_ROW, at({ t: "cmd", req: "off", why: "pause", by: "purifier_pause" }, t(9, 44, 1)), RES, NOT], LOG);
    const st = buildStories(entries, pairEntries(entries, t(10, 10) * 1000), () => META, t(10, 10) * 1000, undefined, { days: 10 });
    const s = st.find((x) => x.pauseGap !== undefined)!;
    expect(s.steps.map((x) => x.name)).toContain("Back to automatic didn't finish");
    expect(storySummary(s, [], t(10, 10) * 1000)).toBe("Paused 26 min so far");
  });
  test("elsewhere: the row says the pause ended; the story ends there", () => {
    const ELSE = at({ t: "mode", from: "off", to: "active", why: "elsewhere", by: "user", who: "Alex" }, t(10, 30));
    const entries = parseEntries([PAUSE_ROW, at({ t: "cmd", req: "off", why: "pause", by: "purifier_pause" }, t(9, 44, 1)), ELSE], LOG);
    const items = pairEntries(entries, t(10, 40) * 1000);
    expect([row(items[0]!).what, row(items[0]!).cause.text]).toEqual(["Automatic control: Air control (was off)", "You in Home Assistant · pause ended"]);
    const s = buildStories(entries, items, () => META, t(10, 40) * 1000, undefined, { days: 10 }).find((x) => x.pauseGap !== undefined)!;
    expect(storySummary(s, [], t(10, 40) * 1000)).toBe(`Paused 46 min · back to automatic ${clock(t(10, 30) * 1000)}`);
    expect(s.steps.at(-1)?.name).toBe("Automatic control: Air control, pause ended");
  });
  test("only a turn-on or mode change carries paused:1: a speed move during the pause is no 'On while paused'", () => {
    const rows2 = [PAUSE_ROW, at({ t: "chg", from: "Off", to: "Manual + PlasmaWave", src: "winix_unit", paused: 1 }, t(10, 2)), at({ t: "chg", from: "Manual + PlasmaWave", to: "Manual + PlasmaWave · High speed", src: "winix_unit" }, t(10, 5))];
    const items = pairEntries(parseEntries(rows2, LOG), t(10, 10) * 1000);
    expect(items.filter((i) => row(i).what.startsWith("On while paused")).length).toBe(1);
    const s = state(DEN, { mode: "off", paused: "off", on: true, preset: "Manual", fanAt: t(10, 9) }, rows2);
    expect(s.onSince).toBe(t(10, 2) * 1000); // the press, not the later speed move
  });
});

describe("the pause's story", () => {
  test("runs from the pause to the resume; the unit press is a step; the gap is said once", () => {
    const { items, stories } = load();
    const pause = items.find((i) => i.kind === "mode" && i.entry.why === "pause" && !i.undone)!;
    const s = storyFor(pause, stories)!;
    expect(s).toBeDefined();
    expect(storySummary(s, items, LATER)).toBe(`Paused 1 h 36 min · back to automatic ${clock(t(11, 20, 41) * 1000)}`);
    const names = s.steps.map((x) => x.name);
    expect(names[0]).toBe("Off, paused");
    expect(names.at(-1)).toBe("Back to automatic: Purifier speed");
    expect(s.steps.some((x) => x.records.some((r) => r.e.kind === "chg" && r.e.src === "winix_unit"))).toBe(true);
    expect(text(renderStorySheet(s, pause, items, LATER))).toContain("Automatic control paused for 1 h 36 min: no plans or commands.");
  });
});

// keep the helper used (a typed list of states)
export type _S = PurState;
