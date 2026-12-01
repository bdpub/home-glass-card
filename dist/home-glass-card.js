// src/model.ts
var METRICS = {
  co2: { key: "co2", label: "CO₂", unit: "ppm", level: (v) => v >= 1200 ? "warning" : v >= 800 ? "caution" : "ok", word: () => "high" },
  pm25: { key: "pm25", label: "PM2.5", unit: "µg/m³", level: (v) => v >= 35 ? "warning" : v >= 12 ? "caution" : "ok", word: () => "high" },
  temperature: { key: "temperature", label: "Temp", unit: "°F", level: (v) => v < 64 || v > 78 ? "caution" : "ok", word: (v) => v < 64 ? "low" : "high" },
  humidity: { key: "humidity", label: "Humidity", unit: "%", level: (v) => v < 30 || v > 60 ? "caution" : "ok", word: (v) => v < 30 ? "low" : "high" },
  voc: { key: "voc", label: "VOC", unit: "", level: (v) => v >= 250 ? "warning" : v >= 150 ? "caution" : "ok", word: () => "high" }
};
var PRIMARY = ["co2", "pm25"];
var SECONDARY = ["temperature", "humidity", "voc"];
function validate(config) {
  const c = config;
  if (!c || !Array.isArray(c.rooms) || c.rooms.length === 0)
    throw new Error("home-glass-card: add at least one entry under `rooms`");
  for (const r of c.rooms)
    if (!r || typeof r.name !== "string")
      throw new Error("home-glass-card: every room needs a `name`");
  return c;
}
function watched(config) {
  return config.rooms.flatMap((r) => [...PRIMARY, ...SECONDARY].map((k) => r[k]).filter((e) => !!e));
}
function read(states, key, entity) {
  const m = METRICS[key];
  const s = states[entity];
  const n = s ? Number.parseFloat(s.state) : Number.NaN;
  if (!Number.isFinite(n))
    return { label: m.label, value: "–", unit: "", level: "offline", word: "" };
  const level = m.level(n);
  const unit = key === "voc" ? "" : s.attributes.unit_of_measurement ?? m.unit;
  return { label: m.label, value: String(Math.round(n)), unit, level, word: level === "ok" ? "" : m.word(n) };
}
var RANK = { ok: 0, offline: 0, caution: 1, warning: 2 };
function view(config, states) {
  return config.rooms.map((r) => {
    const pick = (keys) => keys.filter((k) => r[k]).map((k) => read(states, k, r[k]));
    const primary = pick(PRIMARY);
    const secondary = pick(SECONDARY);
    const all = [...primary, ...secondary];
    const worst = all.reduce((w, x) => Math.max(w, RANK[x.level]), 0);
    const g = primary.reduce((w, x) => Math.max(w, RANK[x.level]), 0);
    const header = worst ? { kind: "alert", level: worst === 2 ? "warning" : "caution" } : all.some((x) => x.level === "offline") ? { kind: "offline" } : { kind: "air", grade: ["good", "moderate", "poor"][g] };
    const spoken = all.map((x) => `${x.label} ${x.value}${x.unit ? " " + x.unit : ""}${x.word ? " " + x.word : ""}${x.level === "offline" ? " offline" : ""}`);
    const status = header.kind === "alert" ? header.level : header.kind === "offline" ? "sensor offline" : `air ${header.grade}`;
    return { name: r.name, path: r.path, header, primary, secondary, label: [r.name, status, ...spoken].join(", ") };
  });
}

// src/home-glass-card.ts
var css = `
  :host {
    display: block;
    --mod-top: #ffffff; --mod-bot: #f8f9fb; --hl: rgba(255,255,255,.9); --sh: 16,24,40;
    --well: #edf0f3; --well-hl: rgba(255,255,255,.8);
    --on-warning: #1a1a1a; --on-error: #fff;
  }
  :host(.dark) {
    --mod-top: #2a2d31; --mod-bot: #232629; --hl: rgba(255,255,255,.07); --sh: 0,0,0;
    --well: #16181b; --well-hl: rgba(255,255,255,.05);
  }
  .rooms { display: grid; gap: 12px; }
  .room {
    display: block; width: 100%; border: 0; font: inherit; text-align: left; cursor: pointer;
    border-radius: 12px; padding: 12px; color: var(--primary-text-color);
    background: linear-gradient(var(--mod-top), var(--mod-bot));
    box-shadow: inset 0 1px 0 var(--hl), 0 1px 2px rgba(var(--sh), .10), 0 4px 12px rgba(var(--sh), .10);
  }
  .room:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .hd { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 0 8px; min-height: 24px; }
  .nm { font-size: 17px; line-height: 24px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .quiet { font-size: 15px; line-height: 20px; white-space: nowrap; }
  .chip { font-size: 14px; line-height: 20px; font-weight: 700; padding: 2px 8px; border-radius: 6px; white-space: nowrap; }
  .chip.offline { border: 2px dashed var(--secondary-text-color); padding: 0 6px; font-weight: 600; }
  .wells { display: grid; gap: 8px; margin-top: 8px; }
  .row { display: grid; gap: 8px; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); }
  .w {
    border-radius: 8px; padding: 8px; background: var(--well);
    box-shadow: inset 0 1px 3px rgba(var(--sh), .18), inset 0 -1px 0 var(--well-hl);
  }
  .wi { container-type: inline-size; display: grid; }
  .lb { font-size: min(14px, 22cqi); line-height: 20px; font-weight: 500; white-space: nowrap; }
  .vl { display: flex; align-items: baseline; gap: 2px; white-space: nowrap; }
  .n { font-variant-numeric: tabular-nums; font-weight: 400; }
  .r1 .n { font-size: min(36px, 29cqi); line-height: 40px; }
  .r1 .u { font-size: min(16px, 11.5cqi); }
  .r2 .n { font-size: min(24px, 34cqi); line-height: 32px; }
  .r2 .u { font-size: min(14px, 17cqi); }
  .r2 .lit .n { font-size: min(30px, 34cqi); }
  .lit .n, .lit .lb { font-weight: 700; }
  .caution { background: var(--warning-color); color: var(--on-warning); }
  .warning { background: var(--error-color); color: var(--on-error); }
  .w.caution, .w.warning { box-shadow: inset 0 -1px 0 rgba(0,0,0,.15); }
  .w.offline { background: none; box-shadow: none; border: 2px dashed var(--secondary-text-color); padding: 6px; }
  .w.offline .n { color: var(--secondary-text-color); }
  @media (prefers-contrast: more) {
    .room, .w { box-shadow: none; border: 1px solid currentColor; }
  }
`;
var esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
var header = (h) => h.kind === "alert" ? `<span class="chip ${h.level}">${h.level === "warning" ? "Warning" : "Caution"}</span>` : h.kind === "offline" ? `<span class="chip offline">Sensor offline</span>` : `<span class="quiet">Air ${h.grade}</span>`;
var well = (r) => {
  const lit = r.level === "caution" || r.level === "warning";
  return `<div class="w ${r.level}${lit ? " lit" : ""}"><div class="wi"><span class="lb">${esc(r.label)}</span><span class="vl"><span class="n">${esc(r.value)}</span>${r.unit ? `<span class="u">${esc(r.unit)}</span>` : ""}</span></div></div>`;
};
var row = (cls, rs) => rs.length ? `<div class="row ${cls}" style="--n:${rs.length}">${rs.map(well).join("")}</div>` : "";

class HomeGlassCard extends HTMLElement {
  config;
  last = [];
  root = this.attachShadow({ mode: "open" });
  setConfig(config) {
    this.config = validate(config);
    this.last = [];
  }
  set hass(hass) {
    if (!this.config)
      return;
    const dark = !!hass.themes?.darkMode;
    const now = [dark, ...watched(this.config).map((e) => hass.states[e])];
    if (now.length === this.last.length && now.every((s, i) => s === this.last[i]))
      return;
    this.last = now;
    this.classList.toggle("dark", dark);
    this.render(hass);
  }
  render(hass) {
    const rooms = view(this.config, hass.states);
    this.root.innerHTML = `<style>${css}</style><div class="rooms">${rooms.map((r, i) => `<button class="room" data-i="${i}" aria-label="${esc(r.label)}"><div class="hd"><span class="nm">${esc(r.name)}</span>${header(r.header)}</div><div class="wells">${row("r1", r.primary)}${row("r2", r.secondary)}</div></button>`).join("")}</div>`;
    this.root.querySelectorAll(".room").forEach((b) => b.addEventListener("click", () => {
      const path = rooms[Number(b.dataset.i)]?.path;
      if (!path)
        return;
      history.pushState(null, "", path);
      window.dispatchEvent(new CustomEvent("location-changed"));
    }));
  }
  getCardSize() {
    return (this.config?.rooms.length ?? 1) * 4;
  }
  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }
}
customElements.define("home-glass-card", HomeGlassCard);
window.customCards ??= [];
window.customCards.push({
  type: "home-glass-card",
  name: "Home Glass Card",
  description: "Each room as a raised console module; only abnormal readings light up."
});
