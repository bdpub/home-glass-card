// src/model.ts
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
  return config.rooms.flatMap((r) => [r.temperature, r.humidity, r.co2, r.grade].filter((e) => !!e));
}
function number(states, entity, unitFallback) {
  if (!entity)
    return;
  const s = states[entity];
  const n = s ? Number.parseFloat(s.state) : Number.NaN;
  const unit = s?.attributes.unit_of_measurement ?? unitFallback;
  return { value: Number.isFinite(n) ? String(Math.round(n)) : "–", unit };
}
function gradeOf(state) {
  switch ((state ?? "").toLowerCase()) {
    case "good":
      return "good";
    case "moderate":
    case "fair":
      return "moderate";
    case "poor":
    case "very poor":
      return "poor";
    default:
      return "unknown";
  }
}
function view(config, states) {
  return config.rooms.map((r) => {
    const gradeState = r.grade ? states[r.grade]?.state : undefined;
    const grade = gradeOf(gradeState);
    const readings = [
      number(states, r.temperature, "°"),
      number(states, r.humidity, "%"),
      number(states, r.co2, "ppm")
    ].filter((x) => !!x);
    return { name: r.name, grade, gradeLabel: grade === "unknown" ? "" : gradeState, readings, path: r.path };
  });
}

// src/home-glass-card.ts
var css = `
  :host { display: block; }
  .card { padding: 8px 16px; background: var(--ha-card-background, var(--card-background-color)); border-radius: var(--ha-card-border-radius, 12px); }
  .room { display: block; width: 100%; padding: 12px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .room + .room { border-top: 1px solid var(--divider-color); }
  .label { display: flex; justify-content: space-between; align-items: baseline; font-size: 15px; color: var(--primary-text-color); }
  .grade { display: inline-flex; align-items: center; gap: 6px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--disabled-text-color); }
  .good .dot { background: var(--success-color, #43a047); }
  .moderate .dot { background: var(--warning-color, #ffa600); }
  .poor .dot { background: var(--error-color, #db4437); }
  .numbers { display: flex; gap: 24px; margin-top: 2px; color: var(--primary-text-color); }
  .value { font-size: 40px; line-height: 1.1; font-weight: 400; font-variant-numeric: tabular-nums; }
  .unit { font-size: 16px; margin-left: 2px; }
  .room:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: 8px; }
`;
var esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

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
    const now = watched(this.config).map((e) => hass.states[e]);
    if (now.length === this.last.length && now.every((s, i) => s === this.last[i]))
      return;
    this.last = now;
    this.render(hass);
  }
  render(hass) {
    const rooms = view(this.config, hass.states);
    this.root.innerHTML = `<style>${css}</style><div class="card">${rooms.map((r, i) => `
        <button class="room ${r.grade}" data-i="${i}" aria-label="${esc([r.name, ...r.readings.map((x) => x.value + " " + x.unit), r.gradeLabel && "air " + r.gradeLabel].filter(Boolean).join(", "))}">
          <div class="label"><span>${esc(r.name)}</span>${r.gradeLabel ? `<span class="grade"><span class="dot"></span>${esc(r.gradeLabel)}</span>` : ""}</div>
          <div class="numbers">${r.readings.map((x) => `<span><span class="value">${esc(x.value)}</span><span class="unit">${esc(x.unit)}</span></span>`).join("")}</div>
        </button>`).join("")}</div>`;
    this.root.querySelectorAll(".room").forEach((b) => b.addEventListener("click", () => {
      const path = rooms[Number(b.dataset.i)]?.path;
      if (!path)
        return;
      history.pushState(null, "", path);
      window.dispatchEvent(new CustomEvent("location-changed"));
    }));
  }
  getCardSize() {
    return (this.config?.rooms.length ?? 1) * 2;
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
  description: "Each room's comfort and air at a glance."
});
