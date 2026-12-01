// home-glass-card: each room's comfort and air at a glance — big numbers, small labels.
import { type CardConfig, type States, validate, view, watched } from "./model";

interface Hass {
  states: States;
}

const css = `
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

class HomeGlassCard extends HTMLElement {
  private config?: CardConfig;
  private last: unknown[] = [];
  private root = this.attachShadow({ mode: "open" });

  setConfig(config: unknown) {
    this.config = validate(config);
    this.last = [];
  }

  set hass(hass: Hass) {
    if (!this.config) return;
    // redraw only when one of our own entities changed (HA hands us a new object per change)
    const now = watched(this.config).map((e) => hass.states[e]);
    if (now.length === this.last.length && now.every((s, i) => s === this.last[i])) return;
    this.last = now;
    this.render(hass);
  }

  private render(hass: Hass) {
    const rooms = view(this.config!, hass.states);
    this.root.innerHTML = `<style>${css}</style><div class="card">${rooms
      .map(
        (r, i) => `
        <button class="room ${r.grade}" data-i="${i}" aria-label="${esc(
          [r.name, ...r.readings.map((x) => x.value + " " + x.unit), r.gradeLabel && "air " + r.gradeLabel].filter(Boolean).join(", "),
        )}">
          <div class="label"><span>${esc(r.name)}</span>${r.gradeLabel ? `<span class="grade"><span class="dot"></span>${esc(r.gradeLabel)}</span>` : ""}</div>
          <div class="numbers">${r.readings
            .map((x) => `<span><span class="value">${esc(x.value)}</span><span class="unit">${esc(x.unit)}</span></span>`)
            .join("")}</div>
        </button>`,
      )
      .join("")}</div>`;
    this.root.querySelectorAll<HTMLButtonElement>(".room").forEach((b) =>
      b.addEventListener("click", () => {
        const path = rooms[Number(b.dataset.i)]?.path;
        if (!path) return;
        history.pushState(null, "", path);
        window.dispatchEvent(new CustomEvent("location-changed"));
      }),
    );
  }

  getCardSize() {
    return (this.config?.rooms.length ?? 1) * 2;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }
}

customElements.define("home-glass-card", HomeGlassCard);
(window as unknown as { customCards?: unknown[] }).customCards ??= [];
(window as unknown as { customCards: unknown[] }).customCards.push({
  type: "home-glass-card",
  name: "Home Glass Card",
  description: "Each room's comfort and air at a glance.",
});
