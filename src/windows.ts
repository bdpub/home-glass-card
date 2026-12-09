// Window buttons (issue #43): the windows' state as recorded by people, on Home (a plain tile, always there) and in a
// sheet with one Closed | Open switch per window. A record only: nothing moves a window. The state of record is a
// boolean helper per window; its log (t:"win" rows) says when and how each change was recorded: an event ("I
// opened / closed it now", how:"now"), a correction ("found open / closed", how:"found", the time not known; with
// `of`, "already … before the last change"), or an undo (how:"undo", of: the undone row's at). Nothing here is
// stored: durations and wording are derived from the rows. Owner decisions 1–9, window-buttons-design.md.
import type { RawState } from "./history";
import { clock, duration, durationSpoken, esc } from "./util";

export interface WindowConfig {
  id: string; // as the helpers and the fix script name it (input_boolean.window_<id>)
  entity: string; // the state of record: input_boolean (on = open)
  log?: string; // the window's log: input_text with t:"win" rows
  name: string; // short, on the tile and in Activity: "Living room"
  label?: string; // in the sheet and stories: "Living room south glass"
  room?: string; // the room it airs (stories)
}
export interface WindowsConfig {
  items: WindowConfig[];
  fix?: string; // the script that writes corrections and undos (default script.window_fix)
}

/** One recorded change, as the log holds it (times in ms). */
export interface WinRow {
  to: "open" | "closed";
  how: string; // now | found | undo
  by: string;
  who: string;
  name: string;
  nb?: number; // found: not before (the previous row's at): the change lies between nb and at
  of?: number; // found: the row it re-times ("already … before the last change"); undo: the row it undoes
  at: number; // when it was recorded
  atS?: number; // the same, in seconds exactly as the row has it: what script.window_fix's undo `of` must match
  raw: string;
}

const sec = (x: unknown) => (typeof x === "number" ? x * 1000 : undefined);
/** The log's rows, oldest first; a restart's restored copy (the same text again) skipped. */
export function parseWinRows(rows: RawState[]): WinRow[] {
  const out: WinRow[] = [];
  let before: string | undefined;
  for (const r of rows) {
    if (r.s === before) continue;
    before = r.s;
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(r.s);
    } catch {
      continue;
    }
    if (v.t !== "win" || (v.to !== "open" && v.to !== "closed")) continue;
    const str = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
    out.push({ to: v.to, how: str("how") || "now", by: str("by"), who: str("who"), name: str("name"), nb: sec(v.nb), of: sec(v.of), at: sec(v.at) ?? (r.lc ?? r.lu ?? 0) * 1000, atS: typeof v.at === "number" ? v.at : undefined, raw: r.s });
  }
  return out.sort((a, b) => a.at - b.at);
}

const same = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1;
/** The rows that stand: an undo and the row it undoes both drop out. */
export function standing(rows: WinRow[]): WinRow[] {
  const undone = new Set<WinRow>();
  for (const u of rows) {
    if (u.how !== "undo") continue;
    const r = rows.find((x) => x !== u && x.how !== "undo" && same(u.of, x.at));
    if (r) undone.add(r);
  }
  return rows.filter((r) => r.how !== "undo" && !undone.has(r));
}

/** How many rows a change writes: "It was open, and I closed it just now" writes two (found open, then closed now). */
export const rowsWritten = (fix: string) => (fix === "closed_now" ? 2 : 1);
/** A sanity bound only: rows recorded this long before the tap (the phone's clock against Home Assistant's) never count. */
export const CLOCK_MARGIN = 30_000;
/** The log's rows at the tap (their text; each carries its `at` with ms, so no two match): not the change's own. */
export const rowsBefore = (rows: WinRow[]): string[] => rows.map((r) => r.raw);
/**
 * The rows a change wrote, for Undo: the newest `want` standing rows that weren't in the log at the tap (`before`),
 * newest first, as their `at` in seconds exactly as written (script.window_fix's undo takes one `of`; undoing a
 * two-row correction is two undos, newest first). Undefined until all have landed. `since` (the tap, the phone's
 * clock) less CLOCK_MARGIN is only a sanity bound.
 */
export function undoTargets(rows: WinRow[], since: number, want: number, before: readonly string[]): number[] | undefined {
  const had = new Set(before);
  const mine = standing(rows).filter((r) => !had.has(r.raw) && r.at >= since - CLOCK_MARGIN).reverse().slice(0, want);
  if (mine.length < want || mine.some((r) => r.atS === undefined)) return undefined;
  return mine.map((r) => r.atS!);
}

/** Who recorded it, in words. */
export function whoText(r: { by: string; who: string; name?: string }, me = ""): string {
  if (r.by === "apple_home") return "Apple Home";
  if (r.by === "user") return r.who && me && r.who === me ? "You in Home Assistant" : r.who ? `${r.who} in Home Assistant` : "Home Assistant";
  if (r.by === "automation") return r.name ? `Automation: ${r.name}` : "An automation";
  if (r.by === "script") return r.name ? `Script: ${r.name}` : "A script";
  if (r.by === "contact") return "Contact sensor";
  return "Home Assistant";
}

/** "2:07 PM", "yesterday 9:12 PM", "Sun 2:07 PM". */
export function when(ms: number, now: number): string {
  const d = new Date(ms), n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86_400_000);
  if (diff === 0) return clock(ms);
  if (diff === 1) return `yesterday ${clock(ms)}`;
  return `${d.toLocaleDateString([], { weekday: "short" })} ${clock(ms)}`;
}

export interface WinState {
  cfg: WindowConfig;
  state: "open" | "closed" | "unknown";
  since?: number; // open: from when (exact), or from when it was found (at least)
  exact: boolean; // since is when it opened (false: it was found open, or re-timed: "at least")
  line: string; // the last change: "Opened 2:07 PM · Apple Home", "Found open 1:39 PM · opened after 11:02 AM, time not known"
  last?: WinRow;
}

/** A window's state: the helper says open or closed; the log says since when and how it is known. */
export function windowState(cfg: WindowConfig, helper: string | undefined, rows: WinRow[], now: number, me = ""): WinState {
  const st = standing(rows);
  const last = st[st.length - 1];
  const state = helper === "on" ? "open" : helper === "off" ? "closed" : "unknown";
  const k = st.length - 1;
  const lastOpen = [...st].reverse().find((r) => r.to === "open");
  const s: WinState = { cfg, state, exact: true, line: "", last };
  if (state === "open" && lastOpen && (!last || last === lastOpen || last.to === "open")) {
    const found = lastOpen.how === "found";
    s.since = found && lastOpen.of !== undefined ? lastOpen.of : lastOpen.at;
    s.exact = !found;
    s.line = !found
      ? `Opened ${when(lastOpen.at, now)} · ${whoText(lastOpen, me)}`
      : lastOpen.of !== undefined
        ? `Open since before ${when(lastOpen.of, now)} · ${whoText(lastOpen, me)}`
        : `Found open ${when(lastOpen.at, now)} · ${lastOpen.nb !== undefined ? `opened after ${when(lastOpen.nb, now)}, time not known` : "opening time not known"}`;
  } else if (state === "closed" && last && last.to === "closed") {
    const prev = [...st.slice(0, k)].reverse().find((r) => r.to === "open");
    if (last.how === "found") s.line = last.of !== undefined ? `Closed since before ${when(last.of, now)}` : `Found closed ${when(last.at, now)}, closing time not known`;
    else if (prev) {
      const span = last.at - (prev.how === "found" && prev.of !== undefined ? prev.of : prev.at);
      s.line =
        prev.how === "found" && span < 60_000
          ? `Closed ${when(last.at, now)}, had been open, time not known`
          : `Closed ${when(last.at, now)}, after ${prev.how === "found" ? "at least " : ""}${duration(span)}`;
    }
    else s.line = `Closed ${when(last.at, now)}`;
  }
  return s;
}

/** "Open for 12 min", "Open for at least 40 min", "Open since Sun 2:07 PM" (over 24 h), "Open", "Closed", "Not known". */
export function stateText(s: WinState, now: number): string {
  if (s.state === "unknown") return "Not known";
  if (s.state === "closed") return "Closed";
  if (s.since === undefined) return "Open";
  if (now - s.since >= 24 * 3600e3) return `Open since ${when(s.since, now)}`;
  return `Open for ${s.exact ? "" : "at least "}${duration(now - s.since)}`;
}
const spokenDur = (s: WinState, now: number) =>
  s.since === undefined ? "" : now - s.since >= 24 * 3600e3 ? ` since ${when(s.since, now)}` : ` for ${s.exact ? "" : "at least "}${durationSpoken(now - s.since)}`;
const short = (s: WinState, now: number) => (s.since === undefined ? "" : now - s.since >= 24 * 3600e3 ? ` since ${when(s.since, now)}` : ` for ${s.exact ? "" : "at least "}${duration(now - s.since)}`);

const NUM = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/**
 * The Home tile (plain, always there; owner decisions 1 and 9): "All closed", "Living room open for 12 min",
 * "Living room open for 12 min · Bedroom for 3 min", "All three open, the longest for 40 min", "Not known".
 */
export function tileText(states: WinState[], now: number): { text: string; spoken: string; open: boolean } {
  const open = states.filter((s) => s.state === "open");
  const unknown = states.filter((s) => s.state === "unknown");
  if (states.length && unknown.length === states.length) return { text: "Not known", spoken: "Windows: not known", open: false };
  const tail = unknown.length ? ` · ${unknown.map((s) => s.cfg.name).join(", ")} not known` : "";
  const spokenTail = unknown.length ? `. ${unknown.map((s) => s.cfg.name).join(", ")} not known` : "";
  if (!open.length) return { text: `All closed${tail}`, spoken: `Windows: all closed${spokenTail}`, open: false };
  if (open.length > 2 && open.length === states.length) {
    const longest = open.reduce((a, b) => ((a.since ?? now) <= (b.since ?? now) ? a : b));
    return { text: `All ${NUM[open.length] ?? open.length} open, the longest${short(longest, now)}`, spoken: `Windows: all ${NUM[open.length] ?? open.length} open, the longest${spokenDur(longest, now)}`, open: true };
  }
  // each window says "open" (names are used as written, so a second one can't lean on the first's verb)
  const text = open.map((s) => `${s.cfg.name} open${short(s, now)}`).join(" · ") + tail;
  const spoken = "Windows: " + open.map((s) => `${s.cfg.name} open${spokenDur(s, now)}`).join(", ") + spokenTail;
  return { text, spoken, open: true };
}

/** The Home tile: plain (no colour; owner decision 9), the state in words, full width when a window is open. */
export function renderWindowsTile(t: { text: string; spoken: string; open: boolean }): string {
  return `<button class="tile${t.open ? " full" : ""}" data-go="sheet:windows" aria-label="${esc(t.spoken)}"><span class="ic"><ha-icon icon="${t.open ? "mdi:window-open" : "mdi:window-closed"}"></ha-icon></span><span class="tx"><span class="tn">Windows</span><span class="ts">${dots(t.text)}</span></span></button>`;
}

/** The sheet's passing state: a save in flight, its outcome, the Fix the record card over the sheet. */
export interface WinUi {
  saving?: { id: string; to: "open" | "closed"; since: number; before: string[] };
  // since: when the change was asked for (the phone's clock); want: how many rows it writes; ofs: those rows' at
  // (seconds, as written), newest first, which Undo names (script.window_fix needs them). A correction says
  // "Saving…" until its rows are in the log (then `done`, spoken as `say`); there is no Undo until then.
  // before: the log's rows at the tap (rowsBefore), never the change's own
  status?: { id: string; kind: "saving" | "saved" | "failed" | "undone"; text: string; since?: number; want?: number; before?: string[]; ofs?: number[]; done?: string; say?: string };
  over?: { step: "pick" } | { step: "choose"; id: string };
  announce?: string;
}

const NB = " ";
const dots = (x: string) => esc(x).replace(/ · /g, `${NB}· `).replace(/(\d) (min|h|s|AM|PM)\b/g, `$1${NB}$2`);
const voice = (s: WinState) => `${s.cfg.label ?? s.cfg.name}`;

/** Closed | Open: the current part filled, bold, with a check mark; the other part plain; tapping it records the change. */
function switchHtml(s: WinState, ui: WinUi): string {
  const busy = ui.saving?.id === s.cfg.id;
  const part = (to: "closed" | "open", word: string) => {
    const on = s.state === to;
    const saving = busy && ui.saving!.to === to;
    return `<button class="sg${on ? " on" : ""}" data-go="win-set:${esc(s.cfg.id)}:${to}"${on ? ' aria-pressed="true"' : ' aria-pressed="false"'}${saving ? ' aria-disabled="true"' : ""}><span class="ck" aria-hidden="true">${on ? "✓" : ""}</span>${saving ? "Saving…" : word}</button>`;
  };
  return `<span class="seg2" role="group" aria-label="${esc(voice(s))}">${part("closed", "Closed")}${part("open", "Open")}</span>`;
}

/** The choices for a window, by what the record says (owner decision 7: no time estimates). */
export function fixChoices(s: WinState): { fix: string; text: string; sub?: string }[] {
  return s.state === "open"
    ? [
        { fix: "found_closed", text: "It's closed", sub: "Found closed; since when not known" },
        { fix: "already_open", text: "It was already open before the last change" },
      ]
    : [
        { fix: "found_open", text: "It's open", sub: "Found open; since when not known" },
        { fix: "closed_now", text: "It was open, and I closed it just now" },
        { fix: "already_closed", text: "It was already closed before the last change" },
      ];
}

/** The Windows sheet: a grey line, one row per window (name, state, last change, Closed | Open), a quiet Fix link. */
export function renderWindowsSheet(states: WinState[], ui: WinUi, now: number): string {
  const rows = states
    .map((s) => {
      const st = ui.status?.id === s.cfg.id ? ui.status : undefined;
      const status = st
        ? `<span class="wsl"><span class="wst">${dots(st.text)}</span>${st.kind === "saved" && st.ofs?.length ? `<button class="wu" data-go="win-undo:${esc(s.cfg.id)}" aria-label="Undo: ${esc(st.text)}">Undo</button>` : ""}</span>`
        : "";
      return `<div class="wr" data-win="${esc(s.cfg.id)}"><span class="wt"><span class="wn">${dots(s.cfg.label ?? s.cfg.name)}</span><span class="ws">${dots(stateText(s, now))}</span>${
        s.line ? `<span class="wlc">${dots(s.line)}</span>` : ""
      }</span>${switchHtml(s, ui)}${status}</div>`;
    })
    .join("");
  const under = ui.over ? ' aria-hidden="true" inert' : "";
  return `<div class="sh wsh${ui.over ? " covered" : ""}"><div class="shh"${under}><h2 id="sh-t" tabindex="-1">Windows</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb"${under}><p class="wnote">A record only: nothing moves the window. Tap when you open or close one.</p>${rows}<button class="flink" data-go="win-fix:open">Something not right? Fix the record<span aria-hidden="true"> ›</span></button></div>${
    ui.over ? overHtml(states, ui.over, now) : ""
  }</div>`;
}
/** The sheet's one live region: beside the sheet, never redrawn; the card sets its text once per announcement. */
export const WIN_LIVE = '<p class="vh wlive" aria-live="polite"></p>';

/** Fix the record: a card that slides in over the sheet (owner decision 8): which window, then what you found. */
function overHtml(states: WinState[], o: NonNullable<WinUi["over"]>, now: number): string {
  const row = (go: string, text: string, sub?: string) => `<button class="oc" data-go="${esc(go)}"><span class="ocn">${dots(text)}</span>${sub ? `<span class="ocs">${dots(sub)}</span>` : ""}</button>`;
  let body: string;
  let back: string;
  if (o.step === "pick") {
    back = `<button class="back" data-go="win-fix:close">‹ Windows</button>`;
    body = `<p class="slq">Which window?</p>${states.map((s) => row(`win-fix:pick:${s.cfg.id}`, s.cfg.label ?? s.cfg.name, `Recorded: ${stateText(s, now).replace(/^Open/, "open").replace(/^Closed/, "closed").replace(/^Not known/, "not known")}`)).join("")}`;
  } else {
    const s = states.find((x) => x.cfg.id === o.id)!;
    back = `<button class="back" data-go="win-fix:back">‹ Back</button>`;
    body = `<p class="slq"><b>${dots(s.cfg.label ?? s.cfg.name)}</b><br>Recorded ${s.state === "open" ? "open" : "closed"}. What did you find?</p>${fixChoices(s)
      .map((c) => row(`win-fix:do:${s.cfg.id}:${c.fix}`, c.text, c.sub))
      .join("")}`;
  }
  return `<div class="ovl" data-go="win-fix:close"></div><div class="slide" role="dialog" aria-modal="true" aria-labelledby="sl-t"><div class="grab" aria-hidden="true"></div><div class="slh">${back}<h3 id="sl-t" tabindex="-1">Fix the record</h3><span aria-hidden="true"></span></div><div class="slb">${body}</div></div>`;
}

/** What is announced after a correction (owner decision: only this is announced). */
export function fixAnnounce(s: WinState, fix: string): { status: string; announce: string } {
  const n = s.cfg.label ?? s.cfg.name;
  const m: Record<string, [string, string]> = {
    found_open: ["Recorded: found open", `Recorded: ${n} found open, opening time not known`],
    found_closed: ["Recorded: found closed", `Recorded: ${n} found closed, closing time not known`],
    closed_now: ["Recorded: found open, closed now", `Recorded: ${n} found open and closed now`],
    already_open: ["Recorded: already open before the last change", `Recorded: ${n} was already open before the last change`],
    already_closed: ["Recorded: already closed before the last change", `Recorded: ${n} was already closed before the last change`],
  };
  const [status, announce] = m[fix] ?? ["Recorded", `Recorded: ${n}`];
  return { status, announce };
}

export const windowsCss = `
  .wsh { container: wsh / inline-size; position: relative; }
  .wsh .wnote { margin: 0; padding: 8px 0 4px; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .wsh .wr { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 12px 0; border-top: 1px solid var(--divider-color); }
  .wsh .wnote + .wr { border-top: 0; }
  .wsh .wt { display: flex; flex-direction: column; min-width: 0; }
  .wsh .wn { font-size: 17px; line-height: 24px; font-weight: 700; overflow-wrap: break-word; }
  .wsh .ws { font-size: 16px; line-height: 22px; overflow-wrap: break-word; }
  .wsh .wlc { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: break-word; }
  .wsh .wsl { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; margin-top: 4px; }
  .wsh .wst { font-size: 15px; line-height: 20px; font-weight: 600; }
  .wsh .wu { width: auto; min-width: 88px; min-height: 44px; padding: 0 16px; border: 0; border-radius: 22px; font: inherit; font-size: 15px; font-weight: 600;
             color: var(--primary-text-color); background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); cursor: pointer; }
  /* the state is the control: Closed | Open, the current part filled and bold with a check mark (owner decision 6) */
  .seg2 { display: inline-grid; grid-template-columns: 1fr 1fr; justify-self: start; margin-top: 8px; border-radius: 12px;
          box-shadow: inset 0 0 0 1px var(--secondary-text-color); width: 248px; max-width: 100%; }
  .seg2 .sg { width: auto; min-height: 44px; padding: 0 12px; border: 0; border-radius: 12px; font: inherit; font-size: 16px; font-weight: 400; cursor: pointer;
              color: var(--primary-text-color); background: none; display: flex; align-items: center; justify-content: center; gap: 4px; white-space: nowrap; }
  .seg2 .sg.on { background: var(--primary-text-color); color: var(--card-background-color); font-weight: 700; }
  .seg2 .sg .ck { display: inline-block; width: 1em; text-align: center; }
  .seg2 .sg:not(.on) .ck { display: none; }
  .seg2 .sg:focus-visible, .wsh .flink:focus-visible, .wsh .oc:focus-visible, .wsh .back:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  /* Fix the record: a small quiet link, then a card that slides in over the sheet (owner decision 8) */
  .wsh .flink { display: block; width: auto; min-height: 44px; margin: 8px 0 4px; padding: 0; border: 0; background: none; font: inherit; font-size: 15px;
                line-height: 20px; color: var(--secondary-text-color); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; text-align: left; }
  .wsh .ovl { position: absolute; inset: 0; background: rgba(0,0,0,.35); z-index: 3; }
  .wsh .slide { position: absolute; left: 0; right: 0; bottom: 0; max-height: calc(100% - 56px); z-index: 4; display: flex; flex-direction: column;
                border-radius: 16px 16px 0 0; background: var(--card-background-color); box-shadow: 0 -2px 16px rgba(0,0,0,.25); animation: wslide .2s ease-out; }
  @keyframes wslide { from { transform: translateY(24px); opacity: .6; } }
  @media (prefers-reduced-motion: reduce) { .wsh .slide { animation: none; } }
  .wsh .grab { width: 36px; height: 5px; border-radius: 3px; margin: 6px auto 0; background: var(--divider-color); }
  .wsh .slh { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; padding: 2px 8px 6px; border-bottom: 1px solid var(--divider-color); }
  .wsh .slh h3 { margin: 0; font-size: 17px; line-height: 24px; font-weight: 700; text-align: center; }
  .wsh .slh h3:focus { outline: none; }
  .wsh .back { justify-self: start; width: auto; min-height: 44px; padding: 0 10px; border: 0; background: none; font: inherit; font-size: 16px; font-weight: 600;
               color: var(--primary-text-color); cursor: pointer; white-space: nowrap; }
  .wsh .slb { overflow-y: auto; padding: 8px 16px 16px; display: grid; gap: 8px; align-content: start; }
  .wsh .slq { margin: 0 0 4px; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .wsh .slq b { color: var(--primary-text-color); font-size: 16px; line-height: 22px; }
  .wsh .oc { display: grid; width: 100%; min-height: 44px; padding: 10px 14px; border: 0; border-radius: 12px; text-align: left; font: inherit; cursor: pointer;
             color: var(--primary-text-color); background: rgba(var(--rgb-primary-text-color, 95,99,104), .08); }
  .wsh .ocn { font-size: 16px; line-height: 22px; font-weight: 600; }
  .wsh .ocs { font-size: 14px; line-height: 20px; }
  /* large text (a narrow sheet in CSS px): the switch's parts stack, each full width */
  @container wsh (max-width: 300px) {
    .seg2 { width: 100%; grid-template-columns: 1fr; }
    .wsh .shh { flex-wrap: wrap; }
  }
`;
