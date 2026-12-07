import { expect, test } from "bun:test";
import { filterQuery, matches, parseFilter, slug } from "./activity";
import { pairEntries, parseEntries } from "./history";

const T0 = 1_800_000_000;
const r = (o: object, t: number) => ({ s: JSON.stringify(o), lc: T0 + t });
const now = (T0 + 600) * 1000;
const items = pairEntries(
  [
    ...parseEntries([r({ t: "cmd", req: "Turbo", why: "PM2.5 28 µg/m³ ≥ EU limit 25", by: "Purifiers follow PM2.5" }, 0), r({ t: "chg", from: "Auto · Low speed", to: "Manual · Low speed", src: "winix_unit" }, 5)], "Living Room"),
    ...parseEntries([r({ t: "chg", from: "Auto · Low speed", to: "Offline", why: "went offline (power or Wi-Fi)" }, 10)], "Bedroom"),
    ...parseEntries([r({ t: "chg", from: "Auto · Low speed", to: "Auto · Sleep speed", why: "Winix Auto (odor)" }, 20)], "Kids' Room"),
    ...parseEntries([r({ t: "plan", req: "High", why: "PM2.5 105", by: "Air control (shadow)" }, 30)], "Living Room"),
  ],
  now,
);
const roomOf = (i: (typeof items)[number]) => ({ room: i.entry.source ?? "", device: "", type: "purifier" });
const pick = (q: string) => items.filter((i) => matches(i, parseFilter(q), roomOf)).map((i) => i.kind);

test("filters: URL round trip, defaults omitted, junk ignored", () => {
  expect(parseFilter("?room=living-room&show=problems&q=turbo")).toEqual({ room: "living-room", show: "problems", q: "turbo" });
  expect(parseFilter("?show=bogus")).toEqual({ room: "", show: "all", q: "" });
  expect(filterQuery({ room: "", show: "all", q: "" })).toBe("");
  expect(filterQuery({ room: "bedroom", show: "plans", q: "" })).toBe("?room=bedroom&show=plans");
  expect(slug("Kids' Room")).toBe("kids-room");
});
test("filters: room, kind, problems, search (all words, rendered text)", () => {
  expect(pick("")).toHaveLength(4);
  expect(pick("?room=living-room")).toEqual(["plan", "cmd"]);
  expect(pick("?show=problems")).toEqual(["chg", "cmd"]); // offline + not applied
  expect(pick("?show=plans")).toEqual(["plan"]);
  expect(pick("?q=sleep%20winix")).toEqual(["chg"]);
  expect(pick("?q=not%20applied")).toEqual(["cmd"]);
  expect(pick("?room=bedroom&show=commands")).toEqual([]);
});

import { renderResults } from "./activity";
import { openProblem } from "./history";

test("results: the room is left out when one room is picked; empty state names the filter and offers Clear", () => {
  const rooms = ["Living Room", "Bedroom", "Kids' Room"];
  const all = renderResults(items, now, parseFilter(""), rooms, roomOf);
  expect(all).toContain('<span class="pl">Bedroom</span>');
  expect(all).toContain('class="res" role="status" hidden'); // no count line when nothing is filtered
  const one = renderResults(items, now, parseFilter("?room=living-room"), rooms, roomOf);
  expect(one).toContain('<span class="pl"></span>'); // purifier rows in a one-room list: nothing to add
  expect(one).toContain("2 events");
  const none = renderResults(items, now, parseFilter("?room=bedroom&show=commands"), rooms, roomOf);
  expect(none).toContain("No commands in Bedroom");
  expect(none).toContain("in the last 10 days.");
  expect(none).toContain('data-f="clear"');
});

test("Home shows a problem only while it is unresolved", () => {
  const T = 1_800_000_000;
  const at = (o: object, t: number, src: string) => parseEntries([{ s: JSON.stringify(o), lc: T + t }], src);
  const off = at({ t: "chg", from: "Auto · Low speed", to: "Offline", why: "went offline (power or Wi-Fi)" }, 0, "Bedroom");
  const back = at({ t: "chg", from: "Offline", to: "Auto · Low speed", why: "reconnected" }, 60, "Bedroom");
  const failed = [...at({ t: "cmd", req: "Turbo", why: "PM2.5 28", by: "P" }, 0, "Living Room"), ...at({ t: "chg", from: "Auto · Low speed", to: "Manual · Low speed", src: "winix_unit" }, 5, "Living Room")];
  const ok = [...at({ t: "cmd", req: "Auto", why: "PM2.5 8", by: "P" }, 600, "Living Room"), ...at({ t: "chg", from: "Manual · Turbo", to: "Auto · Low speed", why: "" }, 602, "Living Room")];
  const n = (T + 900) * 1000;
  expect(openProblem(pairEntries(off, n), n)?.entry.source).toBe("Bedroom");
  expect(openProblem(pairEntries([...off, ...back], n), n)).toBeUndefined();
  expect(openProblem(pairEntries(failed, n), n)?.kind).toBe("cmd");
  expect(openProblem(pairEntries([...failed, ...ok], n), n)).toBeUndefined();
  expect(openProblem(pairEntries(failed, n + 25 * 3600e3), n + 25 * 3600e3)).toBeUndefined(); // older than 24 h
});

test("lights: Show filters by device type; rows name the device next to the room", () => {
  const T = 1_800_000_000;
  const n = (T + 600) * 1000;
  const lights = pairEntries(
    [
      ...parseEntries([{ s: JSON.stringify({ t: "chg", from: "Off", to: "100%", why: "Scene Concentrate · outside Home Assistant (Hue app, Apple Home or Siri)" }), lc: T }], "Front door light"),
      ...parseEntries([{ s: JSON.stringify({ t: "chg", from: "Auto · Low speed", to: "Auto · Sleep speed", why: "Winix Auto (odor)" }), lc: T + 5 }], "Living Room purifier"),
    ],
    n,
  );
  const meta = (i: (typeof lights)[number]) =>
    i.entry.source === "Front door light" ? { room: "Hallway", device: "Front door", type: "light" } : { room: "Living Room", device: "", type: "purifier" };
  expect(lights.filter((i) => matches(i, parseFilter("?show=lights"), meta)).map((i) => i.entry.source)).toEqual(["Front door light"]);
  expect(lights.filter((i) => matches(i, parseFilter("?show=purifiers"), meta)).map((i) => i.entry.source)).toEqual(["Living Room purifier"]);
  expect(lights.filter((i) => matches(i, parseFilter("?q=front%20door"), meta))).toHaveLength(1);
  const html = renderResults(lights, n, parseFilter(""), ["Hallway", "Living Room"], meta);
  expect(html).toContain('<span class="what">Turned on · 100%</span>');
  expect(html).toContain('<span class="seg">Front door · Hallway\u00a0·</span>'); // lights are quiet rows: place · cause (the separator ends the part)
  expect(renderResults(lights, n, parseFilter("?room=hallway"), ["Hallway"], meta)).toContain('<span class="seg">Front door\u00a0·</span>');
});
