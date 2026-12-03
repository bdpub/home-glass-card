import { describe, expect, test } from "bun:test";
import { classifyCause, describe as row, diffActivity, pairEntries, parseEntries, relative, setMe, shortSources, summary } from "./history";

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
  test("shortSources", () => {
    const s = shortSources(["Living Room purifier", "Bedroom purifier"]);
    expect(s("Living Room purifier")).toBe("Living Room");
    expect(shortSources(["Living Room purifier", "Hall lights"])("Hall lights")).toBe("Hall lights");
  });
  test("summary reads as sentences", () => {
    const T0 = 1_800_000_000;
    const r = (o: object, t: number) => ({ s: JSON.stringify(o), lc: T0 + t });
    const items = pairEntries(parseEntries([r({ t: "chg", from: "Auto · Low speed", to: "Auto · Sleep speed", why: "Winix Auto (odor)" }, 0)], "Living Room purifier"), (T0 + 120) * 1000);
    expect(summary(items, (T0 + 120) * 1000)).toBe("Living Room purifier. Low to Sleep speed. Winix Auto (odor). 2 min ago");
    const c = pairEntries(parseEntries([r({ t: "cmd", req: "Turbo", why: "PM2.5 32", by: "P" }, 0), r({ t: "chg", from: "Auto · Low speed", to: "Manual · Turbo", why: "" }, 2)]), (T0 + 60) * 1000);
    expect(row(c[0]!)).toMatchObject({ what: "Turbo", note: "applied in 2 s", tone: "normal" });
  });
});
