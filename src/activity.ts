// mode: log — one house-wide activity log with search and two labelled menus (Room, Show). Filters live in the URL
// (?room=living-room&show=problems&q=turbo), so other cards can link to the log already filtered.
import { type Item, describe, historyCss, isProblem, renderRows } from "./history";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type Show = "all" | "problems" | "lights" | "purifiers" | "changes" | "commands" | "plans";
export const SHOW: [Show, string][] = [
  ["all", "Everything"],
  ["problems", "Problems"],
  ["lights", "Lights"],
  ["purifiers", "Purifiers"],
  ["changes", "Changes"],
  ["commands", "Commands"],
  ["plans", "Plans"],
];
export interface Filter {
  room: string; // slug, "" = all rooms
  show: Show;
  q: string;
}
export const NO_FILTER: Filter = { room: "", show: "all", q: "" };
export const slug = (s: string) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** ?room=living-room&show=problems&q=turbo → Filter (unknown values fall back to the defaults). */
export function parseFilter(search: string): Filter {
  const p = new URLSearchParams(search);
  const show = p.get("show") as Show;
  return { room: p.get("room") ?? "", show: SHOW.some(([k]) => k === show) ? show : "all", q: (p.get("q") ?? "").trim() };
}
/** Filter → "?room=…&show=…&q=…", defaults omitted ("" when nothing is filtered). */
export function filterQuery(f: Filter): string {
  const p = new URLSearchParams();
  if (f.room) p.set("room", f.room);
  if (f.show !== "all") p.set("show", f.show);
  if (f.q) p.set("q", f.q);
  const s = p.toString();
  return s ? "?" + s : "";
}
export const isFiltered = (f: Filter) => !!(f.room || f.show !== "all" || f.q);

/** Where an item happened and on what: from the log it came from (config), not from the entry. */
export interface Meta {
  room: string;
  device: string; // shown in rows when set (e.g. "Front door"); "" when the room says it all
  type: string; // "light", "purifier", …
}
export type MetaOf = (i: Item) => Meta;

export function matches(i: Item, f: Filter, metaOf: MetaOf): boolean {
  const r = describe(i);
  const m = metaOf(i);
  if (f.room && slug(m.room) !== f.room) return false;
  if (f.show === "problems" && !isProblem(i, r)) return false;
  if (f.show === "lights" && m.type !== "light") return false;
  if (f.show === "purifiers" && m.type !== "purifier") return false;
  if (f.show === "changes" && i.kind !== "chg") return false;
  if (f.show === "commands" && i.kind !== "cmd") return false;
  if (f.show === "plans" && i.kind !== "plan") return false;
  if (f.q) {
    const hay = [m.room, m.device, m.type, r.flag, r.what, r.cause.text, r.by, r.note].join(" ").toLowerCase();
    if (!f.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

export const activityCss = `
  ${historyCss}
  .gl { display: grid; gap: 8px; }
  .flt { display: grid; gap: 8px; }
  .srch { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; border-radius: 12px;
          background: rgba(var(--rgb-primary-text-color, 95,99,104), .08); color: var(--secondary-text-color); --mdc-icon-size: 20px; }
  .srch input { flex: 1; min-width: 0; border: 0; background: none; font: inherit; font-size: 16px; color: var(--primary-text-color); outline: none; }
  .srch input::placeholder { color: var(--secondary-text-color); }
  .srch:focus-within { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .pick { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .pb { position: relative; display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; min-height: 52px; padding: 6px 10px 6px 12px; box-sizing: border-box;
        border-radius: 12px; background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color); }
  .pb .pl { grid-column: 1; font-size: 12px; line-height: 16px; color: var(--secondary-text-color); }
  .pb .pv { grid-column: 1; font-size: 16px; line-height: 22px; font-weight: 500; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pb ha-icon { grid-column: 2; grid-row: 1 / 3; color: var(--secondary-text-color); --mdc-icon-size: 20px; }
  .pb.set { border-color: var(--primary-text-color); }
  .pb.set .pv { font-weight: 700; }
  .pb select { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; font-size: 16px; cursor: pointer; }
  .pb:focus-within { outline: 2px solid var(--primary-color); outline-offset: 1px; }
  .res { display: flex; justify-content: space-between; align-items: center; min-height: 44px; padding: 0 4px; font-size: 14px; color: var(--secondary-text-color); }
  .res[hidden] { display: none; }
  .res button { font: inherit; font-size: 14px; font-weight: 600; color: var(--primary-color); background: none; border: 0; min-height: 44px; padding: 0 4px; cursor: pointer; }
  .ev .c .rm { color: var(--primary-text-color); font-weight: 500; }
  .none { padding: 24px 8px 16px; margin: 0; text-align: center; color: var(--secondary-text-color); font-size: 16px; line-height: 22px; }
  .none b { display: block; color: var(--primary-text-color); font-size: 17px; margin-bottom: 4px; }
  .none button { margin-top: 8px; font: inherit; font-size: 16px; font-weight: 600; color: var(--primary-color); background: none; border: 0; min-height: 44px; cursor: pointer; }
`;

/** Search + the two menus. Rendered once; the list below re-renders on its own so typing keeps focus. */
export function renderControls(f: Filter, rooms: string[]): string {
  const roomName = rooms.find((r) => slug(r) === f.room) ?? "";
  const showName = SHOW.find(([k]) => k === f.show)![1];
  const sel = (key: string, label: string, opts: [string, string][], cur: string, shown: string, set: boolean) =>
    `<label class="pb${set ? " set" : ""}"><span class="pl">${label}</span><span class="pv">${esc(shown)}</span><ha-icon icon="mdi:chevron-down"></ha-icon><select data-f="${key}" aria-label="${label}">${opts
      .map(([v, t]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(t)}</option>`)
      .join("")}</select></label>`;
  return `<div class="flt" role="search"><label class="srch"><ha-icon icon="mdi:magnify"></ha-icon><input type="search" placeholder="Search" aria-label="Search activity" enterkeyhint="search" autocomplete="off" value="${esc(
    f.q,
  )}" data-f="q"></label><div class="pick">${sel("room", "Room", [["", "All rooms"], ...rooms.map((r) => [slug(r), r] as [string, string])], f.room, roomName || "All rooms", !!f.room)}${sel(
    "show",
    "Show",
    SHOW,
    f.show,
    showName,
    f.show !== "all",
  )}</div></div>`;
}

/** The count line ("4 events · Clear filters", only when filtered) and the rows; room left out when one room is picked. */
export function renderResults(all: Item[], now: number, f: Filter, rooms: string[], metaOf: MetaOf, days = 10): string {
  const items = all.filter((i) => matches(i, f, metaOf));
  const filtered = isFiltered(f);
  const res = `<div class="res" role="status"${filtered && items.length ? "" : " hidden"}><span>${items.length} ${items.length === 1 ? "event" : "events"}</span><button data-f="clear">Clear filters</button></div>`;
  if (!items.length) {
    const showName = SHOW.find(([k]) => k === f.show)![1];
    const roomName = rooms.find((r) => slug(r) === f.room) ?? "";
    const what = f.show === "all" ? "activity" : showName.toLowerCase();
    const head = `No ${what}${roomName ? ` in ${roomName}` : ""}${f.q ? ` matching “${f.q}”` : ""}`;
    return `${res}<div class="hl"><p class="none" role="status"><b>${esc(head)}</b>in the last ${days} days.${filtered ? `<br><button data-f="clear">Clear filters</button>` : ""}</p></div>`;
  }
  // where: the room (left out when one room is picked), then the device when the room alone doesn't say it
  const where = (i: Item) => {
    const m = metaOf(i);
    return [f.room ? "" : m.room, m.device].filter(Boolean).join(" · ");
  };
  return res + renderRows(items, now, where, "Activity");
}
