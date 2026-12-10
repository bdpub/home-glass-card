// Home layout ("overview first, details on demand"), from the layout-B prototype:
// an "Air" panel only when something needs attention (dark cockpit: nothing when all is OK), showing the worst
// severity and problems as an aligned where · what · value table, then one line per room
// (temperature largest), then quiet tiles two-up: Lights, Sunset; Weather full width with wind, humidity,
// pressure and UV.
// Tiles follow HA's Filter-tile pattern: grey icon when OK, coloured icon + word when not.
// Every interactive element carries data-go: "path:/x", "more-info:entity", "run:script.x", "sheet:limits" or "close:sheet".
import { type CardConfig, type HomeView, type Problem, type Reading, type Severity, actionsOf } from "./model";
import { chem, esc, spoken } from "./util";
import { sheetCss } from "./sheet";
import { changeLine, changeSentence, changeSpoken } from "./air-change";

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
  /* the Air panel is an annunciator: it lights in its severity's colour and stands apart from the rest of Home */
  .panel.caution, .panel.warning, .panel.offline { margin-bottom: 8px; }
  .panel.caution { background: color-mix(in srgb, var(--warning-color) 12%, var(--card-background-color));
                   box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--warning-color) 60%, transparent); }
  .panel.warning { background: color-mix(in srgb, var(--error-color) 10%, var(--card-background-color));
                   box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--error-color) 60%, transparent); }
  .panel.offline { box-shadow: inset 0 0 0 2px var(--divider-color); }
  .pt { display: grid; grid-template-columns: max-content minmax(0, max-content) minmax(max-content, 1fr); column-gap: 16px;
        margin: 0 12px; padding: 0 0 4px; border-top: 1px solid var(--divider-color); }
  .sub2 { font-size: .72em; position: relative; top: .22em; line-height: 0; margin-left: .03em; }
  .gl { display: inline-block; width: 1.2em; }
  /* every row is a 44 px target (Apple HIG); the "what" column wraps before the value can overflow */
  .pr { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: baseline; align-content: center; min-height: 44px; }
  .pw, .pk, .pv { font-size: 15px; line-height: 24px; white-space: nowrap; }
  .pk { white-space: normal; overflow-wrap: anywhere; }
  .pw { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
  .pv { font-weight: 700; font-variant-numeric: tabular-nums; }
  .pv small { font-size: 14px; margin-left: 3px; font-weight: 400; }
  /* "+N more · on the Air screen" spans the value column too, so it never widens the label column */
  .more .pk { grid-column: 2 / -1; color: var(--secondary-text-color); }
  /* a reading that rose sharply: "up from 130 since 10:54" under the reading, quiet, wrapping (never cut) */
  /* width 0 + min-width 100 %: it fills the two columns but never sizes them (else "PM2.5" is squeezed to a letter a line) */
  .pc { grid-column: 2 / -1; width: 0; min-width: 100%; box-sizing: border-box; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); white-space: normal; overflow-wrap: anywhere; padding-bottom: 6px; }
  /* the head's status line wraps: "Caution: VOC rose sharply in 2 rooms" is never cut */
  .ts.say { white-space: normal; overflow: visible; }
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
  /* Air head (only shown with problems): the whole head opens the sheet; "Limits ›" says so */
  .tx.grow { flex: 1; }
  .tn.eb { display: flex; justify-content: space-between; gap: 8px; }
  .hint { font-weight: 500; color: var(--secondary-text-color); }
  .sha { display: flex; justify-content: space-between; align-items: center; min-height: 48px; margin-top: 8px; padding: 0 16px; border-radius: 12px;
         background: rgba(var(--rgb-primary-text-color, 95,99,104), .08); font-size: 15px; font-weight: 600; }
  /* "Limits crossed" bottom sheet (native <dialog>, outside the re-rendered part) */
  ${sheetCss}
  .shs { font-size: 14px; line-height: 20px; font-weight: 700; margin: 0; padding: 12px 0 0; }
  .shs.warning .gl { color: var(--error-color); } .shs.caution .gl { color: var(--warning-color); } .shs.offline .gl { color: var(--secondary-text-color); }
  .shi { padding: 8px 0 0 1.25em; border-bottom: 1px solid var(--divider-color); }
  .shi:last-child { border-bottom: 0; }
  .shl.nolink { padding: 2px 0 12px; }
  .shn { color: var(--secondary-text-color); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .shs + .shi { border-top: 0; }
  .shp { font-size: 15px; line-height: 24px; }
  .shp b { font-weight: 600; } .shp .v { font-weight: 700; font-variant-numeric: tabular-nums; }
  .shl { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  a.src { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 0 -8px; padding: 0 8px; border-radius: 8px;
          color: var(--primary-text-color); text-decoration: none; font-size: 14px; line-height: 20px; }
  a.src .shl { color: var(--secondary-text-color); }
  a.src .sn { color: var(--primary-color); text-decoration: underline; text-underline-offset: 2px; font-weight: 600; }
  a.src .ar { margin-left: auto; color: var(--secondary-text-color); font-size: 16px; }
  a.src:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }

  /* Large text (#44): when Home is narrow for its text (200 % text on a phone), restructure, never drop a label:
     tiles and weather wells go one column; a room's name takes its own line above its humidity and temperature; a
     panel row stacks where · what · value; the panel's name and "Limits ›" wrap. Same threshold as the stories, the
     Windows sheet and the Outside air panel. */
  .hm { container: home / inline-size; }
  @container home (max-width: 300px) {
    .home { grid-template-columns: minmax(0, 1fr); }
    .wg { grid-template-columns: minmax(0, 1fr); }
    .wv { white-space: normal; overflow-wrap: break-word; }
    .rc { grid-template-columns: minmax(0, 1fr) auto; row-gap: 2px; }
    .rn { grid-column: 1 / -1; white-space: normal; overflow-wrap: break-word; }
    .pt { display: block; }
    .pr { display: grid; grid-template-columns: minmax(0, 1fr); padding: 6px 0; }
    .pr + .pr { border-top: 1px solid var(--divider-color); }
    .pw, .pk, .pv { white-space: normal; overflow-wrap: break-word; }
    .pw:empty, .pv:empty { display: none; }
    .pc { grid-column: 1; width: auto; min-width: 0; }
    .more .pk { grid-column: 1; }
    .tn.eb { flex-wrap: wrap; column-gap: 8px; }
  }
`;

export { chem, spoken } from "./util";
const icon = (name: string, cls = "") => `<span class="ic ${cls}"><ha-icon icon="${name}"></ha-icon></span>`;

type Section = Severity | "ok";
const SECTION: Record<Section, { glyph: string; word: string }> = {
  warning: { glyph: "▲", word: "Warning" },
  caution: { glyph: "●", word: "Caution" },
  offline: { glyph: "◌", word: "Offline" },
  ok: { glyph: "", word: "Within limits" }, // a reading that rose sharply, still under its limits
};

/** The head icon's shape differs per level, so severity never rests on colour alone. */
const LEVEL_ICON: Record<Section, string> = { warning: "mdi:alert", caution: "mdi:alert-circle-outline", offline: "mdi:wifi-off", ok: "mdi:air-filter" };
const plural = (n: number, w: string) => `${n} ${w.toLowerCase()}${n === 1 || w === "Offline" ? "" : "s"}`;

// Annunciator: one lit panel per severity present (red Warning, amber Caution, grey Offline), worst first.
// Each names its level once; no headings inside. Only the first carries the name "Air" and the "Limits ›" hint;
// every head still opens the sheet. The max_problems cap applies worst-first, and a panel whose rows are all
// over the cap still shows, with "+N more", so no level ever disappears from Home. Nothing wrong: no panel.
// Air changes (a reading that rose sharply): the panel's status line says what happened after its level
// ("Caution: VOC rose sharply in 2 rooms"), those rows come first with "up from 130 since 10:54" under the reading.
// A rise still within the limits gets a quiet, unlit panel of its own ("Within limits: PM2.5 rose sharply in …"):
// no colour, no new level; its head is not a button (no limit was crossed, so there is no sheet to show).
// Closing the loop: for 10 min after a rise is over (Air control keeps the entry that long), its row says "back down
// to 160 since 11:46" and sorts after rises; the head names recoveries only when nothing rose.
function statusPanel(v: HomeView, statusGo: string): { sev: Section; html: string }[] {
  const shown = new Set(v.shown);
  const sections: Section[] = (["warning", "caution", "offline"] as Severity[]).filter((sev) => v.problems.some((p) => p.severity === sev));
  if (v.within.length) sections.push("ok");
  return sections
    .map((sev, i) => {
      const all = sev === "ok" ? v.within : v.problems.filter((p) => p.severity === sev);
      const rows = sev === "ok" ? all : all.filter((p) => shown.has(p));
      const hidden = all.length - rows.length;
      const word = SECTION[sev].word;
      const said = changeSentence(all.filter((p) => p.change).map((p) => ({ where: p.where, change: p.change! })));
      const status = said ? `<span class="strong">${word}:</span> ${esc(said)}` : `<span class="strong">${word}</span>`;
      const limits = sev !== "ok" && v.problems.length > 0;
      const text =
        i === 0
          ? `<span class="tx grow"><span class="tn eb"><span>Air</span>${limits ? `<span class="hint">Limits ›</span>` : ""}</span><span class="ts${said ? " say" : ""}">${status}</span></span>`
          : `<span class="tx"><span class="ts${said ? " say" : ""}">${status}</span></span>`;
      const spokenHead = sev === "ok" ? `Air, ${word.toLowerCase()}: ${said}` : `Air ${word.toLowerCase()}: ${plural(all.length, word)}.${said ? ` ${said}.` : ""} Show limits and sources`;
      const ic = icon(LEVEL_ICON[sev], sev === "offline" || sev === "ok" ? "" : sev);
      const head =
        sev === "ok"
          ? `<div class="ph" role="heading" aria-level="2" aria-label="${esc(spoken(spokenHead))}">${ic}${text}</div>`
          : `<button class="ph" data-go="sheet:limits" aria-haspopup="dialog" aria-label="${esc(spoken(spokenHead))}">${ic}${text}</button>`;
      let body = "";
      let lastWhere: string | undefined;
      for (const p of rows) {
        body += problemRow(p, p.where === lastWhere);
        lastWhere = p.where;
      }
      if (hidden) body += `<button class="pr more" data-go="${statusGo}"><span class="pw">+${hidden} more</span><span class="pk">on the Air screen</span></button>`;
      return { sev, html: `<div class="panel full ${sev}" data-key="air-${sev}">${head}${body ? `<div class="pt">${body}</div>` : ""}</div>` };
    });
}
/**
 * The Outside air panel (#51) among the indoor ones: by level, indoor first at the same level (owner decision 2); the
 * grey "missing" panel below every indoor panel (an unlit "within limits" one included).
 */
function panels(v: HomeView, statusGo: string, outdoor?: { level: "caution" | "warning" | "missing"; html: string }): string {
  const indoor = statusPanel(v, statusGo);
  if (!outdoor?.html) return indoor.map((p) => p.html).join("");
  const rank: Record<Section, number> = { warning: 0, caution: 1, offline: 2, ok: 3 };
  const mine = outdoor.level === "missing" ? 9 : rank[outdoor.level];
  const at = indoor.findIndex((p) => rank[p.sev] > mine);
  const parts = indoor.map((p) => p.html);
  parts.splice(at < 0 ? parts.length : at, 0, outdoor.html);
  return parts.join("");
}

/** Home Assistant's own health, in its own panel (never under "Air"): only when something needs attention. */
function systemPanel(v: HomeView): string {
  return (["warning", "caution"] as Severity[])
    .filter((sev) => v.system.some((p) => p.severity === sev))
    .map((sev) => {
      const rows = v.system.filter((p) => p.severity === sev);
      const word = SECTION[sev].word;
      const head = `<div class="ph" role="heading" aria-level="2" aria-label="${esc(`Home Assistant ${word.toLowerCase()}: ${plural(rows.length, word)}`)}">${icon(
        sev === "warning" ? "mdi:alert" : "mdi:alert-circle-outline",
        sev,
      )}<span class="tx grow"><span class="tn eb"><span>Home Assistant</span></span><span class="ts"><span class="strong">${word}</span></span></span></div>`;
      const body = rows
        .map((p) => {
          const label = `${word}: ${p.what} ${p.value}${p.unit}${p.limit.note ? `. ${p.limit.note}` : ""}`;
          return `<div class="pr" role="text" aria-label="${esc(label)}"><span class="pw">${esc(p.what)}</span><span class="pk">${esc(p.limit.note ?? "")}</span><span class="pv">${esc(p.value)}${
            p.unit ? `<small>${esc(p.unit)}</small>` : ""
          }</span></div>`;
        })
        .join("");
      return `<div class="panel full ${sev}" data-key="system-${sev}">${head}<div class="pt">${body}</div></div>`;
    })
    .join("");
}

/** VoiceOver: "Caution: Bedroom, VOC 478, up from 130 since 10:54 AM", "Within limits: Bedroom, VOC 120, back down
 *  from 485 since 11:46 AM" (level first, then the row as read). */
export function rowLabel(p: Problem): string {
  const line = p.change ? `, ${changeSpoken(p.change)}` : "";
  return spoken(`${SECTION[p.severity].word}: ${p.where}, ${p.what} ${p.value}${p.unit ? " " + p.unit : ""}${line}`);
}

function problemRow(p: Problem, sameWhere: boolean): string {
  const line = p.change ? `<span class="pc">${esc(changeLine(p.change))}</span>` : "";
  return `<button class="pr" data-go="${p.path ? "path:" + p.path : ""}" aria-label="${esc(rowLabel(p))}"><span class="pw">${sameWhere ? "" : esc(p.where)}</span><span class="pk">${chem(p.what)}</span><span class="pv">${esc(p.value)}${p.unit ? `<small>${esc(p.unit)}</small>` : ""}</span>${line}</button>`;
}

/** The "Limits crossed" sheet — every problem (not only the shown ones), its limit, and a full-width link to the standard. */
export function renderSheet(v: HomeView, statusGo = "", outdoor: Problem[] = []): string {
  let body = "";
  let lastSec: Severity | undefined;
  // the outdoor entry after the indoor ones of its level (indoor first, owner decision 2)
  const rank: Record<string, number> = { warning: 0, caution: 1, offline: 2, ok: 3 };
  const all = [...v.problems, ...outdoor].map((p, i) => ({ p, i })).sort((a, b) => rank[a.p.severity]! - rank[b.p.severity]! || a.i - b.i).map((x) => x.p);
  for (const p of all) {
    if (p.severity === "ok") continue;
    if (p.severity !== lastSec) {
      body += `<h3 class="shs ${p.severity}"><span class="gl" aria-hidden="true">${SECTION[p.severity].glyph}</span>${SECTION[p.severity].word}</h3>`;
      lastSec = p.severity;
    }
    const l = p.limit;
    const tail = l.note ? `<span class="shn">, ${esc(l.note)}</span>` : "";
    const line =
      l.url && l.source
        ? `<a class="src" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer"><span class="shl">${esc(l.text)} · <span class="sn">${esc(l.source)}</span>${tail}</span><span class="ar" aria-hidden="true">↗</span><span class="vh"> (opens in a new window)</span></a>`
        : `<div class="shl nolink">${esc([l.text, l.source ?? "", l.note ?? ""].filter(Boolean).join(" · "))}</div>`;
    body += `<div class="shi"><div class="shp"><b>${esc(p.where)}</b> · ${chem(p.what)} <span class="v">${esc(p.value)}${p.unit ? " " + esc(p.unit) : ""}</span></div>${line}</div>`;
  }
  return `<div class="sh"><div class="shh"><h2 id="sh-t" tabindex="-1">Limits crossed</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb">${body}${statusGo ? `<button class="sha" data-go="${statusGo}">Open the Air screen<span aria-hidden="true">›</span></button>` : ""}</div></div>`;
}

const flagged = (r?: Reading) => !!r && (r.level === "caution" || r.level === "warning");

function roomsBlock(v: HomeView): string {
  return `<div class="rooms full" data-key="rooms">${v.rooms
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

/** activity: the Activity button's HTML (from history.ts), placed full width just above Weather. */
/**
 * purifiers: the line while a purifier is paused (#50), full width first.
 * windows: the Windows tile (window buttons, #43; plain, owner decision 9): beside Lights when all are closed, full
 * width above Lights when one is open (what's open first).
 */
export function renderHome(v: HomeView, config: CardConfig, activity = "", windows?: { html: string; open: boolean }, outdoor?: { level: "caution" | "warning" | "missing"; html: string }, purifiers = ""): string {
  const statusGo = config.status_path ? "path:" + config.status_path : "";
  // a paused purifier's line (#50), full width above the tiles: what's paused first
  let tiles = purifiers + (windows?.open ? windows.html : "");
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
  if (windows && !windows.open) tiles += windows.html;
  for (const a of actionsOf(config))
    tiles += tile("run:" + a.script, a.icon ?? "mdi:play-circle-outline", a.name, esc(a.description ?? ""), `${a.name}${a.description ? ": " + a.description : ""}`);
  if (activity) tiles += `<div class="full">${activity}</div>`;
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
  return `<div class="home">${panels(v, statusGo, outdoor)}${systemPanel(v)}${roomsBlock(v)}${tiles}</div>`;
}
