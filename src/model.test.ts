import { describe, expect, test } from "bun:test";
import { gradeOf, validate, view, watched } from "./model";

const states = {
  "sensor.t": { state: "72.6", attributes: { unit_of_measurement: "°F" } },
  "sensor.h": { state: "54.2", attributes: { unit_of_measurement: "%" } },
  "sensor.c": { state: "444", attributes: { unit_of_measurement: "ppm" } },
  "sensor.g": { state: "Moderate", attributes: {} },
  "sensor.x": { state: "unavailable", attributes: { unit_of_measurement: "ppm" } },
};

describe("model", () => {
  test("rounds numbers and keeps HA units", () => {
    const [room] = view(validate({ rooms: [{ name: "Living Room", temperature: "sensor.t", humidity: "sensor.h", co2: "sensor.c", grade: "sensor.g" }] }), states);
    expect(room.readings).toEqual([
      { value: "73", unit: "°F" },
      { value: "54", unit: "%" },
      { value: "444", unit: "ppm" },
    ]);
    expect(room.grade).toBe("moderate");
    expect(room.gradeLabel).toBe("Moderate");
  });

  test("unavailable or missing entities show a dash, not NaN", () => {
    const [room] = view(validate({ rooms: [{ name: "R", co2: "sensor.x", humidity: "sensor.missing" }] }), states);
    expect(room.readings.map((r) => r.value)).toEqual(["–", "–"]);
    expect(room.grade).toBe("unknown");
    expect(room.gradeLabel).toBe("");
  });

  test("only configured readings are shown", () => {
    const [room] = view(validate({ rooms: [{ name: "R", co2: "sensor.c" }] }), states);
    expect(room.readings).toHaveLength(1);
  });

  test("grades map Winix and our labels alike", () => {
    expect(["Good", "Fair", "Moderate", "Poor", "Very Poor", "unknown"].map(gradeOf)).toEqual(["good", "moderate", "moderate", "poor", "poor", "unknown"]);
  });

  test("watched lists exactly the configured entities", () => {
    expect(watched(validate({ rooms: [{ name: "A", co2: "sensor.c" }, { name: "B", temperature: "sensor.t", grade: "sensor.g" }] }))).toEqual(["sensor.c", "sensor.t", "sensor.g"]);
  });

  test("rejects configs without rooms", () => {
    expect(() => validate({})).toThrow();
    expect(() => validate({ rooms: [{}] })).toThrow();
  });
});
