// home-glass-card: each room as a raised console module; readings sit in recessed wells.
// Dark-cockpit rule: normal is quiet; only abnormal readings light up (amber caution, red warning).
// Layout and sizes from the C1 "raised panel" wireframe: 4/8/12/16/24 spacing, 4 px baseline,
// primary wells (CO₂, PM2.5) large, secondary (temp, humidity, VOC) small.
import { type CardConfig, type Header, type Reading, type States, validate, view, watched } from "./model";

interface Hass {
  states: States;
  themes?: { darkMode?: boolean };
}

const css = `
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const header = (h: Header) =>
  h.kind === "alert"
    ? `<span class="chip ${h.level}">${h.level === "warning" ? "Warning" : "Caution"}</span>`
    : h.kind === "offline"
      ? `<span class="chip offline">Sensor offline</span>`
      : `<span class="quiet">Air ${h.grade}</span>`;

const well = (r: Reading) => {
  const lit = r.level === "caution" || r.level === "warning";
  return `<div class="w ${r.level}${lit ? " lit" : ""}"><div class="wi"><span class="lb">${esc(r.label)}</span><span class="vl"><span class="n">${esc(r.value)}</span>${
    r.unit ? `<span class="u">${esc(r.unit)}</span>` : ""
  }</span></div></div>`;
};

const row = (cls: string, rs: Reading[]) => (rs.length ? `<div class="row ${cls}" style="--n:${rs.length}">${rs.map(well).join("")}</div>` : "");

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
    const dark = !!hass.themes?.darkMode;
    // redraw only when one of our own entities (or the theme mode) changed
    const now = [dark, ...watched(this.config).map((e) => hass.states[e])];
    if (now.length === this.last.length && now.every((s, i) => s === this.last[i])) return;
    this.last = now;
    this.classList.toggle("dark", dark);
    this.render(hass);
  }

  private render(hass: Hass) {
    const rooms = view(this.config!, hass.states);
    this.root.innerHTML = `<style>${css}</style><div class="rooms">${rooms
      .map(
        (r, i) =>
          `<button class="room" data-i="${i}" aria-label="${esc(r.label)}"><div class="hd"><span class="nm">${esc(r.name)}</span>${header(r.header)}</div><div class="wells">${row(
            "r1",
            r.primary,
          )}${row("r2", r.secondary)}</div></button>`,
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
    return (this.config?.rooms.length ?? 1) * 4;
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
  description: "Each room as a raised console module; only abnormal readings light up.",
});
