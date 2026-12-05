// ha-mockup hook for this card: the Home scenarios' `rooms` shorthand → sensor entities and config.rooms.
//   "rooms": [{ "name": "Office", "temperature": 70.6, "humidity": 47, "co2": 690, "pm25": 1, "voc": 96,
//               "purifier": "on", "filter_life": 90, "change": [ …Air control's change entries… ] }]
MOCK_HARNESS.hooks.push(({ scenario, states, config, state, slug }) => {
  if (!Array.isArray(scenario.rooms)) return;
  const UNITS = { temperature: "°F", humidity: "%", co2: "ppm", pm25: "µg/m³", voc: "", purifier: "", filter_life: "%" };
  config.rooms = scenario.rooms.map((r) => {
    const k = slug(r.name);
    const room = { name: r.name, path: r.path || `/home/${k.replace(/_/g, "-")}` };
    for (const [key, unit] of Object.entries(UNITS)) {
      if (r[key] === undefined) continue;
      const id = key === "purifier" ? `fan.${k}` : `sensor.${k}_${key}`;
      states[id] = state(typeof r[key] === "object" ? r[key] : { state: r[key], unit });
      room[key] = id;
    }
    if (r.change !== undefined) {
      const list = r.change || [];
      const up = list.find((c) => c.dir === "up");
      states[`sensor.${k}_air_change`] = state({ state: up ? up.reading : "none", attributes: { changes: list, room: r.name } });
      room.change = `sensor.${k}_air_change`;
    }
    return room;
  });
});
