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
    const v = one({ ...base, "sensor.t": st("58", "°F"), "sensor.h": st("61", "%") });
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
