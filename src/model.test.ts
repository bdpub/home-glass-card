import { describe, expect, test } from "bun:test";
import { validate, view, watched } from "./model";

const st = (state: string, unit?: string) => ({ state, attributes: unit ? { unit_of_measurement: unit } : {} });

const base = {
  "sensor.co2": st("438", "ppm"),
  "sensor.pm": st("0.0", "µg/m³"),
  "sensor.t": st("72.32", "°F"),
  "sensor.h": st("53.87", "%"),
  "sensor.voc": st("34"),
};
const room = { name: "Living Room", co2: "sensor.co2", pm25: "sensor.pm", temperature: "sensor.t", humidity: "sensor.h", voc: "sensor.voc", path: "/x" };
const one = (states: Record<string, ReturnType<typeof st>>, r = room) => view(validate({ rooms: [r] }), states)[0];

describe("model", () => {
  test("all normal: quiet header, whole numbers, primary/secondary split", () => {
    const v = one(base);
    expect(v.header).toEqual({ kind: "air", grade: "good" });
    expect(v.primary.map((x) => `${x.label} ${x.value}${x.unit}`)).toEqual(["CO₂ 438ppm", "PM2.5 0µg/m³"]);
    expect(v.secondary.map((x) => `${x.label} ${x.value}${x.unit}`)).toEqual(["Temp 72°F", "Humidity 54%", "VOC 34"]);
    expect([...v.primary, ...v.secondary].every((x) => x.level === "ok" && x.word === "")).toBe(true);
  });

  test("CO₂ 950 and VOC 260: caution + warning lights, header shows the worst", () => {
    const v = one({ ...base, "sensor.co2": st("950", "ppm"), "sensor.voc": st("260") });
    expect(v.primary[0]).toMatchObject({ level: "caution", word: "high" });
    expect(v.secondary[2]).toMatchObject({ level: "warning", word: "high" });
    expect(v.header).toEqual({ kind: "alert", level: "warning" });
  });

  test("PM2.5 41 is a warning", () => {
    expect(one({ ...base, "sensor.pm": st("41", "µg/m³") }).primary[1].level).toBe("warning");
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
    const v = one({ ...base, "sensor.pm": st("unavailable"), "sensor.co2": st("1300", "ppm") });
    expect(v.header).toEqual({ kind: "alert", level: "warning" });
  });

  test("only configured readings appear", () => {
    const v = one(base, { name: "R", co2: "sensor.co2" } as typeof room);
    expect(v.primary).toHaveLength(1);
    expect(v.secondary).toHaveLength(0);
  });

  test("accessible label reads every value with its label", () => {
    expect(one(base).label).toBe("Living Room, air good, CO₂ 438 ppm, PM2.5 0 µg/m³, Temp 72 °F, Humidity 54 %, VOC 34");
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
    expect(v.rooms.map((r) => `${r.name} ${r.temperature?.value ?? "-"} ${r.humidity?.value}`)).toEqual(["Living Room 72 54", "Bedroom - 58"]);
    expect(v.lights).toEqual({ path: "/lights", on: ["Kitchen", "Front door"] });
    expect(v.weather).toEqual({ condition: "Partly cloudy", temperature: "55", unit: "°F", high: "61", low: "53" });
  });

  test("problems: one per line, worst first, then room order; comfort keeps its direction", () => {
    const ps = problems(validate(home), {
      ...hs,
      "sensor.co2b": st("950", "ppm"),
      "sensor.voc": st("260"),
      "sensor.hb": st("70", "%"),
      "sensor.pm": st("unavailable"),
      "sensor.f": st("6", "%"),
      "fan.lr": st("unavailable"),
    });
    expect(ps.map((p) => `${p.severity} | ${p.where} | ${p.what} | ${p.value}${p.unit ? " " + p.unit : ""}`)).toEqual([
      "warning | Living Room | VOC | 260",
      "caution | Living Room | Filter | 6 % left",
      "caution | Bedroom | CO₂ | 950 ppm",
      "caution | Bedroom | Humidity high | 70 %",
      "offline | Living Room | PM2.5 | no data",
      "offline | Living Room | Purifier | offline",
    ]);
  });

  test("humidity limit is 65 %", () => {
    expect(problems(validate(home), { ...hs, "sensor.hb": st("61", "%") })).toEqual([]);
  });

  test("cap: +N more, but never hide a single line", () => {
    const many = { ...hs, "sensor.co2": st("1300", "ppm"), "sensor.pm": st("40"), "sensor.voc": st("300"), "sensor.co2b": st("900", "ppm"), "sensor.t": st("90", "°F") };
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
