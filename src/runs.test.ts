import { describe, expect, test } from "bun:test";
import { type Item, type Meta, collapseRuns, describe as row, eventRecords, isProblem, itemKey, pairEntries, parseEntries, renderEventSheet, renderRow, sheetWas, tierOf } from "./history";
import { renderResults } from "./activity";
import { clock } from "./util";

// Collapsed runs (owner, 2026-12-04, with the specialist's changes): Winix Auto's own speed changes on one purifier
// become one quiet row; every change stays in the log and in the run's sheet.
const T = Math.floor(new Date(2026, 11, 4, 16, 29).getTime() / 1000); // 4:29 PM local
const at = (o: object, min: number, sec = 0) => ({ s: JSON.stringify(o), lc: T + min * 60 + sec });
const auto = (from: string, to: string) => ({ t: "chg", from: `Auto · ${from} speed`, to: `Auto · ${to} speed`, src: "winix_auto" });
const now = (T + 3 * 3600) * 1000;
const META: Record<string, Meta> = {
  kitchen: { room: "Kitchen", device: "Purifier", type: "purifier", monitor: "Living Room" },
  lr: { room: "Living Room", device: "Purifier", type: "purifier" },
  br: { room: "Bedroom", device: "Purifier", type: "purifier" },
  lamp: { room: "Bedroom", device: "Bedroom lamp", type: "light" },
};
const metaOf = (i: Item) => META[i.entry.source ?? ""] ?? { room: "", device: "", type: "" };
const build = (logs: Record<string, ReturnType<typeof at>[]>) => pairEntries(Object.entries(logs).flatMap(([src, rows]) => parseEntries(rows, src)), now);
const runs = (items: Item[]) => collapseRuns(items, metaOf).filter((i): i is Extract<Item, { kind: "run" }> => i.kind === "run");
const kitchen = [at(auto("Low", "Medium"), 2), at(auto("Medium", "Sleep"), 4), at(auto("Sleep", "Medium"), 4, 20), at(auto("Medium", "High"), 6)];

describe("what a run is", () => {
  test("2+ Winix Auto changes of one purifier become one row at the newest change; a single change stays a row", () => {
    const items = build({ kitchen, br: [at(auto("Low", "Medium"), 23)] });
    const out = collapseRuns(items, metaOf);
    expect(out.map((i) => i.kind)).toEqual(["chg", "run"]);
    const r = out[1] as Extract<Item, { kind: "run" }>;
    expect(r.members).toHaveLength(4);
    expect(r.entry.time).toBe((T + 360) * 1000);
  });
  test("each change within 15 min of the one before", () => {
    expect(runs(build({ lr: [at(auto("Low", "Medium"), 0), at(auto("Medium", "High"), 15)] }))).toHaveLength(1);
    expect(runs(build({ lr: [at(auto("Low", "Medium"), 0), at(auto("Medium", "High"), 16)] }))).toHaveLength(0);
  });
  test("a run spans 60 min at most (a long evening still shows in the list)", () => {
    const rows = [0, 10, 20, 30, 40, 50, 60, 70].map((m, k) => at(k % 2 ? auto("Medium", "Low") : auto("Low", "Medium"), m));
    expect(runs(build({ lr: rows })).map((r) => r.members.length)).toEqual([7]); // 0–60 min; the 70-min change stands alone
  });
  test("a command, a person's change, offline or online from that purifier ends it", () => {
    for (const breaker of [
      { t: "cmd", req: "medium", why: "odor", odor: 2, by: "air_control" },
      { t: "chg", from: "Auto · Medium speed", to: "Manual · Turbo", src: "user", who: "Sam" },
      { t: "chg", from: "Auto · Medium speed", to: "Offline", src: "offline" },
    ]) {
      const items = build({ lr: [at(auto("Low", "Medium"), 0), at(breaker, 2, 30), at(auto("Medium", "High"), 5)] });
      expect(runs(items)).toHaveLength(0);
    }
  });
  test("other devices, plans and air within limits don't break it; a Caution in its own air room does", () => {
    const base = [at(auto("Low", "Medium"), 0), at(auto("Medium", "High"), 6)];
    const between = (o: object, src: string) => build(src === "lr" ? { lr: [...base, at(o, 3)] } : { lr: base, [src]: [at(o, 3)] });
    expect(runs(between(auto("Low", "Medium"), "br"))).toHaveLength(1);
    expect(runs(between({ t: "chg", from: "off", to: 100, src: "outside" }, "lamp"))).toHaveLength(1);
    expect(runs(between({ t: "plan", req: "medium", why: "odor", by: "air_control", mode: "shadow" }, "lr"))).toHaveLength(1);
    const air = (to: number) => ({ t: "obs", what: "voc", dir: "up", from: 40, to, since: T, also: [] });
    expect(runs(build({ lr: [...base, at(air(120), 3)] }))).toHaveLength(1); // within limits
    expect(runs(build({ lr: [...base, at(air(425), 3)] }))).toHaveLength(0); // Caution in the Living Room
    expect(runs(build({ lr: base, br: [at(air(425), 3)] }))).toHaveLength(1); // another room's air
  });
  test("a purifier that follows another room's air stops at that room's Caution (Kitchen ← Living Room)", () => {
    const k = [at(auto("Low", "Medium"), 0), at(auto("Medium", "High"), 6)];
    const air = { t: "obs", what: "voc", dir: "up", from: 31, to: 427, since: T, also: [] };
    expect(runs(build({ kitchen: k, lr: [at(air, 3)] }))).toHaveLength(0);
    expect(runs(build({ kitchen: k, br: [at(air, 3)] }))).toHaveLength(1);
  });
  test("lights never form runs; a run is quiet and never a problem", () => {
    expect(runs(build({ lamp: [at({ t: "chg", from: 40, to: 60, src: "outside" }, 0), at({ t: "chg", from: 60, to: 80, src: "outside" }, 2)] }))).toHaveLength(0);
    const r = runs(build({ kitchen }))[0]!;
    expect(tierOf(r, META.kitchen!)).toBe("quiet");
    expect(isProblem(r, row(r), META.kitchen!)).toBe(false);
    expect(itemKey(r)).toEndWith("|run");
  });
  test("not across midnight", () => {
    const late = Math.floor(new Date(2026, 11, 4, 23, 55).getTime() / 1000);
    const rows = [{ s: JSON.stringify(auto("Low", "Medium")), lc: late }, { s: JSON.stringify(auto("Medium", "High")), lc: late + 600 }];
    expect(runs(pairEntries(parseEntries(rows, "lr"), (late + 3600) * 1000))).toHaveLength(0);
  });
  test("a flip back within 60 s belongs to the run but isn't a step; a flip-back pair alone is no run", () => {
    expect(row(runs(build({ kitchen }))[0]!).what).toBe("Low → Medium → High speed");
    expect(runs(build({ lr: [at(auto("High", "Sleep"), 0), at(auto("Sleep", "High"), 0, 20)] }))).toHaveLength(0);
  });
});

describe("the run row", () => {
  const items = build({ kitchen });
  const r = runs(items)[0]!;
  test("the speed path, then place · Winix Auto · the count from its first change; the newest time on the right", () => {
    const html = renderRow(r, META.kitchen!);
    expect(html).toContain('<li class="ev quiet">');
    expect(html).toContain('<span class="what">Low → Medium → High speed</span>');
    expect(html).toContain(`<span class="c"><span class="seg">Purifier · Kitchen\u00a0·</span> <span class="seg">Winix Auto (odor)\u00a0·</span> <span class="seg">2 changes from ${clock((T + 120) * 1000)}</span></span>`);
    expect(html).toContain(`<span class="tm">${clock((T + 360) * 1000)}</span>`);
    expect(html).not.toContain("–"); // no repeated time range on the row
  });
  test("from 5 speeds on, or ending where it began: the count and where it ended", () => {
    const five = build({ lr: [at(auto("Low", "Medium"), 0), at(auto("Medium", "High"), 3), at(auto("High", "Medium"), 6), at(auto("Medium", "High"), 9)] });
    expect(row(runs(five)[0]!).what).toBe("4 speed changes, ended on High");
    const back = build({ lr: [at(auto("Medium", "High"), 0), at(auto("High", "Medium"), 5)] });
    expect(row(runs(back)[0]!).what).toBe("2 speed changes, ended on Medium");
  });
  test("VoiceOver reads it in order, arrows as to", () => {
    expect(renderRow(r, META.kitchen!)).toContain(`aria-label="Purifier · Kitchen. Low to Medium to High speed. Winix Auto (odor) · 2 changes from ${clock((T + 120) * 1000)}. ${clock((T + 360) * 1000)}. Details"`);
  });
  test("search: a match on any change shows the whole run as one row", () => {
    const html = renderResults(items, now, { room: "", show: "all", q: "sleep" }, ["Kitchen"], metaOf); // only the blip says Sleep
    expect(html).toContain("<span>1 event</span>");
    expect(html).toContain("Low → Medium → High speed");
    expect(renderResults(items, now, { room: "", show: "changes", q: "" }, ["Kitchen"], metaOf)).toContain("Low → Medium → High speed");
    expect(renderResults(items, now, { room: "", show: "problems", q: "" }, ["Kitchen"], metaOf)).not.toContain("speed");
  });
});

describe("the run's sheet", () => {
  const r = runs(build({ kitchen }))[0]!;
  test("header: how many changes, by whom, from when to when", () => {
    expect(sheetWas(r, now)?.text).toBe(`2 changes by Winix Auto (odor), ${clock((T + 120) * 1000).replace(/\s?[AP]M$/, "")}–${clock((T + 360) * 1000)}`);
    expect(renderEventSheet(r, META.kitchen!, now)).toContain('<h2 id="sh-t" tabindex="-1">Low → Medium → High speed</h2>');
  });
  test("every change listed; the flip-out and back marked not counted", () => {
    expect(eventRecords(r).map((x) => [x.text, x.note])).toEqual([
      ["Auto · Low speed → Auto · Medium speed", "Winix Auto (odor)"],
      ["Auto · Medium speed → Auto · Sleep speed", "Winix briefly reported Sleep, not counted"],
      ["Auto · Sleep speed → Auto · Medium speed", "Back 20 s later, not counted"],
      ["Auto · Medium speed → Auto · High speed", "Winix Auto (odor)"],
    ]);
    expect(renderEventSheet(r, META.kitchen!, now)).not.toMatch(/<(input|select)|data-go="(run|more-info)/);
  });
});
