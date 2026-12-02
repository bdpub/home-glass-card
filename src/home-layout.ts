// Home layout ("overview first, details on demand"), from the layout-B prototype:
// a Status panel in a fixed top slot ("All OK" when quiet; otherwise problems as an aligned
// where · what · value table grouped Warning / Caution / Offline), then one line per room
// (temperature largest), then quiet tiles two-up: Lights, Sunset; Weather full width with wind, humidity,
// pressure and UV.
// Tiles follow HA's Filter-tile pattern: grey icon when OK, coloured icon + word when not.
// Every interactive element carries data-go: "path:/x", "more-info:entity", or "run:script.x".
import { type CardConfig, type HomeView, type Limit, type Problem, type Reading, type Severity, actionsOf } from "./model";

export const homeCss = `
  .home { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
  .full { grid-column: 1 / -1; }
  .panel, .rooms, .tile { background: var(--ha-card-background, var(--card-background-color)); border-radius: 12px; color: var(--primary-text-color); }
  button { font: inherit; color: inherit; text-align: left; border: 0; background: none; cursor: pointer; padding: 0; width: 100%; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; border-radius: 8px; }

  /* tile head (HA tile pattern) */
  .tile, .ph { display: flex; align-items: center; gap: 12px; padding: 12px; min-height: 64px; }
  .ic { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center;
        background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); color: var(--secondary-text-color); --mdc-icon-size: 22px; }
  .caution .ic, .ic.caution { background: rgba(255,166,0,.20); color: var(--warning-color); }
  .warning .ic, .ic.warning { background: rgba(219,68,55,.16); color: var(--error-color); }
  .on .ic { background: rgba(255,193,7,.22); color: #e0a800; }
  .tx { display: grid; min-width: 0; }
  .tn { font-size: 14px; line-height: 20px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ts { font-size: 16px; line-height: 22px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { color: var(--secondary-text-color); }
  .ts .sub { display: block; font-size: 14px; line-height: 20px; overflow: hidden; text-overflow: ellipsis; }
  /* tiles wrap rather than truncate: a label cut to "Adaptive Lig…" hides meaning */
  .tile .tn, .tile .ts { white-space: normal; overflow-wrap: anywhere; }
  .strong { font-weight: 700; }

  /* status panel: problems as an aligned table */
  .panel { padding-bottom: 4px; }
  .pt { display: grid; grid-template-columns: max-content max-content minmax(0, 1fr); column-gap: 16px; padding: 0 12px 4px; }
  .sec { grid-column: 1 / -1; font-size: 14px; line-height: 24px; font-weight: 700; padding-top: 4px; border-top: 1px solid var(--divider-color); }
  .gl { display: inline-block; width: 1.2em; }
  .sec.warning .gl { color: var(--error-color); } .sec.caution .gl { color: var(--warning-color); } .sec.offline .gl { color: var(--secondary-text-color); }
  .pr { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: baseline; min-height: 32px; }
  .pw, .pk, .pv { font-size: 15px; line-height: 24px; white-space: nowrap; }
  .pw { font-weight: 600; padding-left: 1.25em; overflow: hidden; text-overflow: ellipsis; }
  .pv { font-weight: 700; font-variant-numeric: tabular-nums; }
  .pv small { font-size: 14px; margin-left: 3px; font-weight: 400; }
  .more .pk { color: var(--secondary-text-color); }
  /* ⓘ on a section heading: shows each problem's limit and source underneath it */
  .info { display: inline-grid; place-items: center; width: 32px; height: 32px; margin: -4px 0 -4px 4px; vertical-align: middle;
          border-radius: 50%; color: var(--secondary-text-color); --mdc-icon-size: 20px; }
  .info[aria-expanded="true"] { color: var(--primary-color); }
  .lim a { color: var(--primary-color); text-decoration: underline; text-underline-offset: 2px; padding: 2px 0; }
  .lim { grid-column: 1 / -1; padding-left: 1.25em; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); margin: -4px 0 4px; }

  /* rooms: one line per room, temperature largest */
  .rooms { padding: 4px 12px; display: grid; }
  .rc { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: baseline; gap: 12px; min-height: 44px; padding: 6px 0; }
  .rc + .rc { border-top: 1px solid var(--divider-color); }
  .rn { font-size: 16px; line-height: 24px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rh { font-size: 14px; white-space: nowrap; }
  .rt { font-size: 24px; line-height: 32px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rt small { font-size: .58em; margin-left: 2px; }
  /* weather: full width, the current line then labelled outdoor values two-up */
  .wx { flex-direction: column; align-items: stretch; gap: 8px; }
  .wh { display: flex; align-items: center; gap: 12px; }
  .wg { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
  /* each value in its own recessed well, so the four read as separate readings */
  .wd { display: grid; min-width: 0; padding: 8px 12px; border-radius: 8px; background: rgba(var(--rgb-primary-text-color, 95,99,104), .06); }
  .wl { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .wv { font-size: 16px; line-height: 22px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .flag { font-weight: 700; text-decoration: underline 3px var(--warning-color); text-underline-offset: 4px; }
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (name: string, cls = "") => `<span class="ic ${cls}"><ha-icon icon="${name}"></ha-icon></span>`;

const SECTION: Record<Severity, { glyph: string; word: string }> = {
  warning: { glyph: "▲", word: "Warning" },
  caution: { glyph: "●", word: "Caution" },
  offline: { glyph: "◌", word: "Offline" },
};

function statusPanel(v: HomeView, statusGo: string, limits: boolean): string {
  const head = (inner: string, cls: string, label: string) =>
    `<button class="ph" data-go="${statusGo}" aria-label="${esc(label)}">${icon(v.problems.length ? "mdi:alert" : "mdi:check-circle-outline", cls)}<span class="tx"><span class="tn">Status</span><span class="ts">${inner}</span></span></button>`;
  if (!v.problems.length) return `<div class="panel full">${head(`All OK <span class="sub">air and purifiers</span>`, "", "Status: all OK")}</div>`;

  const cls = v.worst === "offline" ? "" : v.worst;
  let body = "";
  let lastSec: Severity | undefined;
  let lastWhere: string | undefined;
  for (const p of v.shown) {
    if (p.severity !== lastSec) {
      body += `<div class="sec ${p.severity}"><span class="gl" aria-hidden="true">${SECTION[p.severity].glyph}</span>${SECTION[p.severity].word}<button class="info" data-go="toggle:limits" data-sec="${p.severity}" aria-expanded="${limits}" aria-label="${limits ? "Hide" : "Show"} limits"><ha-icon icon="mdi:information-outline"></ha-icon></button></div>`;
      lastSec = p.severity;
      lastWhere = undefined;
    }
    body += problemRow(p, p.where === lastWhere);
    if (limits && p.limit.text) body += `<div class="lim">${limitLine(p.limit)}</div>`;
    lastWhere = p.where;
  }
  if (v.more) body += `<button class="pr more" data-go="${statusGo}"><span class="pw">+${v.more} more</span><span class="pk">on the Air screen</span><span class="pv"></span></button>`;
  return `<div class="panel full">${head(`<span class="strong">${esc(v.counts)}</span>`, cls, "Status: " + v.counts)}<div class="pt">${body}</div></div>`;
}

/** "Limit 2000 ppm · Germany's UBA" with the source linked to the standard itself (opens in the browser). */
function limitLine(l: Limit): string {
  const src = l.source ? (l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.source)}</a>` : esc(l.source)) : "";
  const tail = [src, l.note ? esc(l.note) : ""].filter(Boolean).join(", ");
  return esc(l.text) + (tail ? ` · ${tail}` : "");
}

function problemRow(p: Problem, sameWhere: boolean): string {
  const label = `${SECTION[p.severity].word}: ${p.where}, ${p.what} ${p.value}${p.unit ? " " + p.unit : ""}`;
  return `<button class="pr" data-go="${p.path ? "path:" + p.path : ""}" aria-label="${esc(label)}"><span class="pw">${sameWhere ? "" : esc(p.where)}</span><span class="pk">${esc(
    p.what,
  )}</span><span class="pv">${esc(p.value)}${p.unit ? `<small>${esc(p.unit)}</small>` : ""}</span></button>`;
}

const flagged = (r?: Reading) => !!r && (r.level === "caution" || r.level === "warning");

function roomsBlock(v: HomeView): string {
  return `<div class="rooms full">${v.rooms
    .map((r) => {
      const t = r.temperature;
      const h = r.humidity;
      const label = [r.name, t && `${t.value} ${t.unit}${t.word ? " " + t.word : ""}`, h && `humidity ${h.value} %${h.word ? " " + h.word : ""}`].filter(Boolean).join(", ");
      return `<button class="rc" data-go="${r.path ? "path:" + r.path : ""}" aria-label="${esc(label)}"><span class="rn">${esc(r.name)}</span><span class="rh${
        flagged(h) ? " flag" : ""
      }">${h ? `${esc(h.value)}% humidity` : ""}</span><span class="rt${flagged(t) ? " flag" : ""}">${t ? `${esc(t.value)}<small>${esc(t.unit)}</small>` : ""}</span></button>`;
    })
    .join("")}</div>`;
}

const tile = (go: string, ic: string, name: string, state: string, label: string, cls = "") =>
  `<button class="tile ${cls}" data-go="${go}" aria-label="${esc(label)}">${icon(ic)}<span class="tx"><span class="tn">${esc(name)}</span><span class="ts">${state}</span></span></button>`;

/** limits: whether the ⓘ details under each problem are open. */
export function renderHome(v: HomeView, config: CardConfig, limits = false): string {
  const statusGo = config.status_path ? "path:" + config.status_path : "";
  let tiles = "";
  if (v.lights) {
    const n = v.lights.on.length;
    tiles += tile(
      v.lights.path ? "path:" + v.lights.path : "",
      n ? "mdi:lightbulb-group" : "mdi:lightbulb-group-off-outline",
      "Lights",
      n ? `${n} on` : "All off", // which ones: tap through to the Lights screen
      n ? `Lights: ${n} on, ${v.lights.on.join(", ")}` : "Lights: all off",
      n ? "on" : "",
    );
  }
  for (const a of actionsOf(config))
    tiles += tile("run:" + a.script, a.icon ?? "mdi:play-circle-outline", a.name, esc(a.description ?? ""), `${a.name}${a.description ? ": " + a.description : ""}`);
  if (v.weather && config.weather) {
    const w = v.weather;
    const hl = w.high && w.low ? ` <span class="sub">H ${esc(w.high)}° L ${esc(w.low)}°</span>` : "";
    const label = [`Weather: ${w.temperature} ${w.unit}, ${w.condition}`, w.high && w.low ? `high ${w.high}, low ${w.low}` : "", ...w.details.map((d) => d.spoken)]
      .filter(Boolean)
      .join(", ");
    const grid = w.details.length
      ? `<span class="wg">${w.details.map((d) => `<span class="wd"><span class="wl">${esc(d.label)}</span><span class="wv">${esc(d.value)}</span></span>`).join("")}</span>`
      : "";
    tiles += `<button class="tile wx full" data-go="more-info:${config.weather}" aria-label="${esc(label)}"><span class="wh">${icon(
      "mdi:weather-partly-cloudy",
    )}<span class="tx"><span class="tn">Weather</span><span class="ts">${esc(w.temperature)}${esc(w.unit)} ${esc(w.condition)}${hl}</span></span></span>${grid}</button>`;
  }
  return `<div class="home">${statusPanel(v, statusGo, limits)}${roomsBlock(v)}${tiles}</div>`;
}
