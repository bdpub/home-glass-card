// layout: history — an append-only event log kept in a text helper (each value = one JSON entry; the helper's
// recorded history is the log). Data and presentation are separate: entries hold facts only (what was asked,
// what was observed, why); everything shown — "→", "waiting…", "not applied", times — is derived here.
//
// Entry kinds (keys kept short to fit a 255-char input_text):
//   command: {"t":"cmd","req":"Turbo","why":"PM2.5 32 µg/m³ ≥ EU limit 25","by":"Purifiers follow PM2.5","at":…}
//   change:  {"t":"chg","from":"Auto · Low speed","to":"Manual · Turbo","why":"Winix Auto (odor)","at":…}
//   plan:    {"t":"plan","req":"Turbo","why":"PM2.5 105 µg/m³ ≥ 37.5","by":"Air control (shadow)","at":…}
//            (what a controller WOULD do; nothing was sent, so it is never paired with a change)
// "at" (epoch seconds) only makes consecutive identical entries distinct; the event time is the recorded time.

export interface RawState {
  s: string; // state
  lu?: number; // last updated (epoch seconds) — HA's compressed history format
  lc?: number; // last changed
}

// `source` (e.g. "Living Room purifier") is presentation context added when several logs are merged; not stored.
export type Entry =
  | { kind: "cmd"; time: number; req: string; why: string; by: string; source?: string }
  | { kind: "chg"; time: number; from: string; to: string; why: string; source?: string }
  | { kind: "plan"; time: number; req: string; why: string; by: string; source?: string };

export type Status = "applied" | "waiting" | "not-applied";

/** A command with its observed result (if any), or a change no command explains. */
export type Item =
  | { kind: "cmd"; entry: Extract<Entry, { kind: "cmd" }>; status: Status; result?: Extract<Entry, { kind: "chg" }> }
  | { kind: "chg"; entry: Extract<Entry, { kind: "chg" }> }
  | { kind: "plan"; entry: Extract<Entry, { kind: "plan" }> };

/** Parse recorded helper values into entries (oldest first); anything that isn't one of ours is skipped. */
export function parseEntries(rows: RawState[], source?: string): Entry[] {
  const out: Entry[] = [];
  for (const r of rows) {
    const time = (r.lc ?? r.lu ?? 0) * 1000;
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(r.s);
    } catch {
      continue;
    }
    const str = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
    if (v.t === "cmd" && str("req")) out.push({ kind: "cmd", time, req: str("req"), why: str("why"), by: str("by"), source });
    else if (v.t === "chg" && str("to")) out.push({ kind: "chg", time, from: str("from"), to: str("to"), why: str("why"), source });
    else if (v.t === "plan" && str("req")) out.push({ kind: "plan", time, req: str("req"), why: str("why"), by: str("by"), source });
  }
  return out.sort((a, b) => a.time - b.time);
}

/**
 * Pair each command with the first observed change within `windowMs` after it (that change is its result).
 * A command without one is "waiting" until the window passes, then "not-applied". Newest first.
 */
export function pairEntries(entries: Entry[], now: number, windowMs = 120_000): Item[] {
  const used = new Set<Entry>();
  const items: Item[] = [];
  for (const e of entries) {
    if (e.kind !== "cmd") continue;
    // a command's result is the first change of the SAME log (device) observed within the window
    const result = entries.find((c) => c.kind === "chg" && c.source === e.source && !used.has(c) && c.time >= e.time && c.time - e.time <= windowMs) as
      | Extract<Entry, { kind: "chg" }>
      | undefined;
    if (result) used.add(result);
    items.push({ kind: "cmd", entry: e, result, status: result ? "applied" : now - e.time > windowMs ? "not-applied" : "waiting" });
  }
  for (const e of entries) if (e.kind === "chg" && !used.has(e)) items.push({ kind: "chg", entry: e });
  for (const e of entries) if (e.kind === "plan") items.push({ kind: "plan", entry: e });
  const t = (i: Item) => (i.kind === "cmd" ? (i.result?.time ?? i.entry.time) : i.entry.time);
  return items.sort((a, b) => t(b) - t(a));
}

// ---------- presentation ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function relative(ms: number, now: number): string {
  const m = Math.round((now - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function day(ms: number, now: number): string {
  const d = new Date(ms);
  const t = new Date(now);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((midnight(t) - midnight(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}

const STATUS: Record<Status, string> = { applied: "applied", waiting: "waiting…", "not-applied": "⚠ not applied" };

/** One-line summary of the newest item, for the History button. */
export function summary(items: Item[], now: number): string {
  const i = items[0];
  if (!i) return "No changes recorded yet";
  const src = i.entry.source ? `${i.entry.source}: ` : "";
  return src + summaryOf(i, now);
}
function summaryOf(i: Item, now: number): string {
  if (i.kind === "plan") return `Plan: ${i.entry.req} · ${i.entry.why} · ${relative(i.entry.time, now)}`;
  if (i.kind === "chg") return `${i.entry.from} → ${i.entry.to} · ${i.entry.why || "change"} · ${relative(i.entry.time, now)}`;
  if (i.result) return `${i.result.from} → ${i.result.to} · ${i.entry.why} · ${relative(i.result.time, now)}`;
  return i.status === "waiting" ? `${i.entry.req} requested · waiting… · ${relative(i.entry.time, now)}` : `⚠ ${i.entry.req} not applied · ${relative(i.entry.time, now)}`;
}

export const historyCss = `
  .hb { display: flex; align-items: center; gap: 12px; padding: 12px; min-height: 64px; width: 100%; box-sizing: border-box; border-radius: 12px;
        background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); font: inherit; text-align: left;
        border: 0; cursor: pointer; }
  .hb:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .hb .ic { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center;
            background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); color: var(--secondary-text-color); --mdc-icon-size: 22px; }
  .hb .tx { display: grid; min-width: 0; }
  .hb .tn { font-size: 14px; line-height: 20px; font-weight: 600; }
  .hb .ts { font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .hl { background: var(--ha-card-background, var(--card-background-color)); border-radius: 12px; padding: 4px 16px 12px; color: var(--primary-text-color); }
  .hl h3 { font-size: 14px; line-height: 20px; font-weight: 700; margin: 12px 0 4px; color: var(--secondary-text-color); }
  .hl ol { list-style: none; margin: 0; padding: 0; }
  .ev { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 2px 12px; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .ev:first-child { border-top: 0; }
  .ev .tm { grid-row: 1; font-size: 14px; line-height: 22px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .ev .l1 { grid-column: 2; font-size: 16px; line-height: 22px; font-weight: 600; overflow-wrap: anywhere; }
  .ev .src { grid-column: 2; font-size: 14px; line-height: 20px; font-weight: 700; }
  .ev .src + .l1 { font-weight: 500; }
  .ev .l2, .ev .l3 { grid-column: 2; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .ev .l3 { color: var(--primary-text-color); }
  .st { font-weight: 600; } .st.not-applied { color: var(--error-color); } .st.waiting { color: var(--warning-color); }
  .ev.plan .l1 { font-weight: 500; font-style: italic; }
  .empty { padding: 16px 0 4px; color: var(--secondary-text-color); }
`;

/** The activity log button: name + the newest event. */
export function renderHistoryButton(items: Item[], now: number, name: string, go: string): string {
  const text = summary(items, now);
  return `<button class="hb" data-go="${esc(go)}" aria-label="${esc(`${name}: ${text}`)}"><span class="ic"><ha-icon icon="mdi:history"></ha-icon></span><span class="tx"><span class="tn">${esc(
    name,
  )}</span><span class="ts">${esc(text)}</span></span></button>`;
}

/** The full log, newest first, grouped by day; a command shows its observed result (or that there was none). */
export function renderHistoryList(items: Item[], now: number, title: string): string {
  if (!items.length) return `<div class="hl"><p class="empty">No changes recorded yet.</p></div>`;
  let html = "";
  let lastDay = "";
  for (const i of items) {
    const time = i.kind === "cmd" ? (i.result?.time ?? i.entry.time) : i.entry.time;
    const d = day(time, now);
    if (d !== lastDay) {
      html += `${lastDay ? "</ol>" : ""}<h3>${esc(d)}</h3><ol>`;
      lastDay = d;
    }
    const src = i.entry.source ? `<span class="src">${esc(i.entry.source)}</span>` : "";
    if (i.kind === "plan") {
      const p = i.entry;
      html += `<li class="ev plan"><span class="tm">${esc(clock(p.time))}</span>${src}<span class="l1">${esc(`Plan: ${p.req}`)}</span><span class="l2">${esc(
        [p.why, p.by].filter(Boolean).join(" · "),
      )}</span></li>`;
    } else if (i.kind === "chg") {
      html += `<li class="ev"><span class="tm">${esc(clock(i.entry.time))}</span>${src}<span class="l1">${esc(`${i.entry.from} → ${i.entry.to}`)}</span><span class="l2">${esc(
        i.entry.why || "change",
      )}</span></li>`;
    } else {
      const c = i.entry;
      const res = i.result
        ? `<span class="l3">Result${i.result.time - c.time >= 1000 ? ` ${Math.round((i.result.time - c.time) / 1000)} s later` : ""}: ${esc(`${i.result.from} → ${i.result.to}`)}</span>`
        : `<span class="l3"><span class="st ${i.status}">${esc(STATUS[i.status])}</span></span>`;
      html += `<li class="ev"><span class="tm">${esc(clock(c.time))}</span>${src}<span class="l1">${esc(`Command: ${c.req}`)}</span><span class="l2">${esc(
        [c.why, c.by].filter(Boolean).join(" · "),
      )}</span>${res}</li>`;
    }
  }
  return `<div class="hl" aria-label="${esc(title)}">${html}</ol></div>`;
}
