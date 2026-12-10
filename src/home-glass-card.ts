// home-glass-card: each room as a raised console module; readings sit in recessed wells.
// Dark-cockpit rule: normal is quiet; only abnormal readings light up (amber caution, red warning).
// Layout and sizes from the C1 "raised panel" wireframe: 4/8/12/16/24 spacing, 4 px baseline,
// primary wells (CO₂, PM2.5) large, secondary (temp, humidity, VOC) small.
import { chem, homeCss, renderHome, renderSheet, spoken } from "./home-layout";
import { hideTabs, navCss, releaseTabs, renderNav } from "./nav";
import { type Entry, type Item, type Meta, type MetaOf, type RawState, type StatusText, collapseRuns, eventSheetCss, historyCss, itemKey, openProblem, pairEntries, parseEntries, renderEventSheet, renderHistoryButton, renderHistoryList, setMe } from "./history";
import { sheetCss } from "./sheet";
import { type Story, buildStories, renderStorySheet, storyCss, storyFor } from "./story";
import { type Filter, activityCss, filterQuery, parseFilter, renderControls, renderResults } from "./activity";
import { type CardConfig, type Header, type Reading, type States, homeView, validate, view, watched } from "./model";
import { esc } from "./util";
import { outdoorCss, outdoorPanel, outdoorProblem, outdoorView } from "./outdoor";
import { type FeedConnection, HistoryFeed, Ticker, announce } from "./feed";
import { morphElement, morphInto } from "./morph";
import { type PurState, type PurUi, PUR_FOCUS, PUR_LIVE, contextId, purArriving, purCalled, purFailed, purServiceCall, purHomeCss, purHomeLine, purSettle, purState, purTap, purifierCss, renderPurifierAll, renderPurifierRow } from "./purifiers";
import { type WinState, type WinUi, WIN_LIVE, fixAnnounce, parseWinRows, renderWindowsSheet, renderWindowsTile, rowsBefore, rowsWritten, tileText, undoTargets, windowState, windowsCss } from "./windows";

interface Hass {
  states: States;
  user?: { name?: string };
  formatEntityState?: (stateObj: unknown) => string;
  formatEntityAttributeValue?: (stateObj: unknown, attribute: string) => string;
  callWS?: <T>(msg: Record<string, unknown>) => Promise<T>;
  themes?: { darkMode?: boolean };
  callService?: (domain: string, service: string, data?: Record<string, unknown>) => Promise<unknown>;
  // Home Assistant's websocket connection: subscriptions (history/stream, the forecast) and its "ready" event
  connection?: FeedConnection & {
    subscribeMessage: (cb: (msg: never) => void, msg: Record<string, unknown>, opts?: { resubscribe?: boolean }) => Promise<() => void>;
  };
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


const header = (h: Header) =>
  h.kind === "alert"
    ? `<span class="chip ${h.level}">${h.level === "warning" ? "Warning" : "Caution"}</span>`
    : h.kind === "offline"
      ? `<span class="chip offline">Sensor offline</span>`
      : `<span class="quiet">Air ${h.grade}</span>`;

const well = (r: Reading) => {
  const lit = r.level === "caution" || r.level === "warning";
  return `<div class="w ${r.level}${lit ? " lit" : ""}"><div class="wi"><span class="lb">${chem(r.label)}</span><span class="vl"><span class="n">${esc(r.value)}</span>${
    r.unit ? `<span class="u">${esc(r.unit)}</span>` : ""
  }</span></div></div>`;
};

const row = (cls: string, rs: Reading[]) => (rs.length ? `<div class="row ${cls}" style="--n:${rs.length}">${rs.map(well).join("")}</div>` : "");

class HomeGlassCard extends HTMLElement {
  private config?: CardConfig;
  private last: unknown[] = [];
  private root = this.attachShadow({ mode: "open" });
  private _hass?: Hass;
  private today?: { temperature?: number; templow?: number };
  private unsubscribe?: Promise<() => void>;

  constructor() {
    super();
    // one click handler for every target: data-go = "path:/x" | "more-info:entity" | "run:script.x" | "sheet:limits" | "close:sheet" (nav tabs use path:)
    this.root.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest<HTMLElement>('[data-f="clear"]')) {
        this.setFilter({ room: "", show: "all", q: "" }, true);
        return;
      }
      const go = (e.target as HTMLElement).closest<HTMLElement>("[data-go]")?.dataset.go;
      if (!go) return;
      const [kind, arg] = [go.slice(0, go.indexOf(":")), go.slice(go.indexOf(":") + 1)];
      if (kind === "path") {
        e.preventDefault(); // the tab bar uses real links (<a href>); navigate in-app instead of reloading
        if (this.config?.layout === "nav" && location.pathname === arg) {
          if (location.search) {
            // the current tab, filtered (e.g. the Activity log opened for one room): tapping it shows everything again
            history.replaceState(history.state, "", arg);
            window.dispatchEvent(new CustomEvent("location-changed"));
          }
          window.scrollTo({ top: 0, behavior: "smooth" }); // iOS convention: tapping the current tab returns to its top
          return;
        }
        this.root.querySelector<HTMLDialogElement>("dialog.sheet")?.close();
        history.pushState(null, "", arg);
        window.dispatchEvent(new CustomEvent("location-changed"));
      } else if (kind === "more-info") {
        this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: arg }, bubbles: true, composed: true }));
      } else if (kind === "sheet" && arg === "windows") {
        const d = this.root.querySelector<HTMLDialogElement>("dialog.sheet");
        if (!d || !this._hass || !this.config?.windows) return;
        this.opener = (e.target as HTMLElement).closest<HTMLElement>("[data-go]") ?? undefined;
        this.openerGo = go;
        this.winUi = {};
        this.sheetKind = "windows";
        d.innerHTML = renderWindowsSheet(this.windowStates(), this.winUi, Date.now()) + WIN_LIVE;
        d.showModal();
        d.querySelector<HTMLElement>("#sh-t")?.focus();
      } else if (kind === "win-set" || kind === "win-undo" || kind === "win-fix") {
        this.onWindow(kind, arg);
      } else if (kind === "pur-set" || kind === "pur-undo" || kind === "pur-again" || kind === "pur-all") {
        this.onPurifier(go);
      } else if (kind === "sheet") {
        const d = this.root.querySelector<HTMLDialogElement>("dialog.sheet");
        if (!d || !this._hass || !this.config) return;
        this.sheetKind = "limits";
        // content is a snapshot taken on open; hass updates re-render the page behind it, not the sheet
        const o = this.outdoor();
        const out = o ? outdoorProblem(o) : undefined;
        d.innerHTML = renderSheet(homeView(this.config, this._hass.states, this.today), this.config.status_path ? "path:" + this.config.status_path : "", out ? [out] : []);
        d.showModal();
        d.querySelector<HTMLElement>("#sh-t")?.focus(); // the title, not Close: announces the sheet, no focus ring on touch
      } else if (kind === "event") {
        // an Activity row: the story it belongs to (one purifier's episode, the row marked "This row"), or, for a row
        // outside any story, every record behind that event; read-only
        const d = this.root.querySelector<HTMLDialogElement>("dialog.sheet");
        const now = Date.now();
        const entries = this.historyEntries();
        const all = pairEntries(entries, now);
        const item = [...collapseRuns(all, this.metaOf()), ...all].find((i) => itemKey(i) === arg); // a run row, or any event
        if (!d || !item) return;
        this.opener = (e.target as HTMLElement).closest<HTMLElement>("[data-go]") ?? undefined;
        this.openerGo = go;
        const story = storyFor(item, this.stories(entries, all, now));
        d.innerHTML = story ? renderStorySheet(story, item, all, now, Math.round((this.config?.hours ?? 240) / 24)) : renderEventSheet(item, this.metaOf()(item), now, all);
        d.showModal();
        d.querySelector<HTMLElement>("#sh-t")?.focus();
        // the tapped step scrolls into view under the pinned header
        const here = d.querySelector<HTMLElement>('[aria-current="step"]');
        const body = d.querySelector<HTMLElement>(".shb");
        if (here && body) {
          const pin = d.querySelector<HTMLElement>(".stm");
          const pinned = pin && getComputedStyle(pin).position === "sticky" ? pin.offsetHeight : 0;
          if (here.offsetTop + here.offsetHeight > body.scrollTop + body.clientHeight) body.scrollTop = Math.max(0, here.offsetTop - pinned - 8);
        }
      } else if (kind === "fold" || kind === "details") {
        // the story sheet's disclosures: show the folded Winix Auto changes, or Details (records only; nothing changes)
        const b = (e.target as HTMLElement).closest<HTMLElement>("[data-go]")!;
        const d = b.closest("dialog");
        if (kind === "fold") {
          // the label says what it does ("Show all 4" / "Show fewer")
          const open = b.dataset.open !== "1";
          b.dataset.open = open ? "1" : "";
          d?.querySelectorAll<HTMLElement>(`[data-fold="${CSS.escape(arg)}"]`).forEach((x) => (x.hidden = !open));
          b.textContent = open ? "Show fewer" : `Show all ${b.dataset.n ?? ""}`.trim();
        } else {
          const open = b.getAttribute("aria-expanded") !== "true";
          b.setAttribute("aria-expanded", String(open));
          const x = d?.querySelector<HTMLElement>("#st-dt");
          if (x) x.hidden = !open;
          b.querySelector("ha-icon")?.setAttribute("icon", open ? "mdi:chevron-up" : "mdi:chevron-down");
        }
      } else if (kind === "close") {
        this.root.querySelector<HTMLDialogElement>("dialog.sheet")?.close();
      } else if (kind === "run") {
        void this._hass?.callService?.(arg.split(".")[0], "turn_on", { entity_id: arg });
      }
    });
    // mode: log — the Room / Show menus and the search field
    this.root.addEventListener("change", (e) => {
      const el = e.target as HTMLSelectElement;
      const key = el.dataset?.f;
      if (key === "room" || key === "show") this.setFilter({ ...this.filter, [key]: el.value } as Filter, true);
    });
    this.root.addEventListener("input", (e) => {
      const el = e.target as HTMLInputElement;
      if (el.dataset?.f !== "q") return;
      clearTimeout(this.typing);
      this.typing = window.setTimeout(() => this.setFilter({ ...this.filter, q: el.value.trim() }, false), 150);
    });
  }

  // ---- mode: log (filters live in the URL) ----
  private filter: Filter = { room: "", show: "all", q: "" };
  private typing?: number;
  private isLog = () => this.config?.layout === "history" && this.config.mode === "log";
  /** Apply a filter: the URL is replaced (not pushed), so Back leaves the log; controls redraw unless the user is typing. */
  private setFilter(f: Filter, redrawControls: boolean) {
    this.filter = f;
    history.replaceState(history.state, "", location.pathname + filterQuery(f));
    this.renderLog(redrawControls);
  }
  private rooms(): string[] {
    return [...new Set(this.logsOf().map((l) => l.room ?? l.label ?? ""))].sort((a, b) => a.localeCompare(b));
  }
  private renderLog(redrawControls: boolean) {
    const c = this.config!;
    const out = this.root.querySelector(".out");
    const results = renderResults(this.historyItems(), Date.now(), this.filter, this.rooms(), this.metaOf(), Math.round((c.hours ?? 240) / 24));
    // redraws keep the nodes that stay (focus, the VoiceOver cursor, the result count's live region)
    if (!out || redrawControls) {
      const key = (this.root.activeElement as HTMLElement | null)?.dataset?.f;
      morphInto(this.frame(`<style>${activityCss}${sheetCss}${eventSheetCss}${storyCss}</style>`, "gl"), `${renderControls(this.filter, this.rooms())}<div class="out">${results}</div>`);
      if (key && !this.root.activeElement) this.root.querySelector<HTMLElement>(`[data-f="${key}"]`)?.focus(); // the menu, if it was replaced
    } else morphInto(out, results);
  }

  /** Backdrop tap closes the sheet (Esc is native); focus returns to what opened it (the row, or the Status head). */
  private opener?: HTMLElement;
  private openerGo?: string; // the opener's data-go: the row is found again if the list redrew under the sheet
  private storyCache?: { key: string; stories: Story[] };
  /** Every purifier's stories, built on a tap and kept while the loaded rows and the minute stay the same. */
  private stories(entries: Entry[], items: Item[], now: number): Story[] {
    const key = [this.histStart, Math.floor(now / 60_000), entries.length, this.feed?.buf.version ?? 0].join("|");
    if (this.storyCache?.key !== key) this.storyCache = { key, stories: buildStories(entries, items, this.metaOf(), now, this.histStart, { days: Math.round((this.config?.hours ?? 240) / 24) }) };
    return this.storyCache.stories;
  }
  // ---- the window buttons (#43): a record only; the switch records an event, Fix the record a correction ----
  private sheetKind?: "limits" | "windows";
  private winUi: WinUi = {};
  private winTimer?: number;
  /** Each configured window's state: the helper says open or closed; its log says since when and how it is known. */
  private windowStates(now = Date.now()): WinState[] {
    const w = this.config?.windows;
    const h = this._hass;
    if (!w || !h) return [];
    return w.items.map((c) => windowState(c, h.states[c.entity]?.state, this.winRows(c.log), now, h.user?.name ?? ""));
  }
  /** A window log's rows, parsed once per change of that log. */
  private winRowCache = new Map<string, { v: number; rows: ReturnType<typeof parseWinRows> }>();
  private winRows(log?: string) {
    if (!log) return [];
    const v = this.feed?.buf.ver[log] ?? -1;
    const c = this.winRowCache.get(log);
    if (c && c.v === v) return c.rows;
    const rows = parseWinRows(this.hist[log] ?? []);
    this.winRowCache.set(log, { v, rows });
    return rows;
  }
  /**
   * Redraw the open Windows sheet in place (nodes that stay keep focus and the VoiceOver cursor). `focus`: after the
   * person's own action, the control to focus; otherwise focus moves only if the focused node is gone.
   */
  private refreshWindows(focus?: string) {
    const d = this.root.querySelector<HTMLDialogElement>("dialog.sheet");
    if (!d?.open || this.sheetKind !== "windows") return;
    this.winKey = this.windowsKey();
    const had = (this.root.activeElement as HTMLElement | null)?.dataset?.go;
    const sh = d.querySelector<HTMLElement>(".wsh");
    if (sh) morphElement(sh, renderWindowsSheet(this.windowStates(), this.winUi, Date.now())); // the live region stays
    else d.innerHTML = renderWindowsSheet(this.windowStates(), this.winUi, Date.now()) + WIN_LIVE;
    // an announcement is spoken once (cleared, then set on the next frame, so a repeat is spoken too), then forgotten
    if (this.winUi.announce) {
      const live = d.querySelector<HTMLElement>(".wlive");
      if (live) announce(live, this.winUi.announce, (fn) => requestAnimationFrame(fn));
      this.winUi.announce = undefined;
    }
    const want = focus === "#sl-t" ? d.querySelector<HTMLElement>("#sl-t") : focus ? d.querySelector<HTMLElement>(`[data-go="${CSS.escape(focus)}"]`) : null;
    const active = this.root.activeElement as HTMLElement | null;
    if (want && want !== active) want.focus();
    else if (!want && (!active || !active.isConnected) && had) d.querySelector<HTMLElement>(`[data-go="${CSS.escape(had)}"]`)?.focus();
  }
  /** What the Windows sheet shows depends on: the helpers, their logs, the sheet's own state, the minute. */
  private winKey: unknown[] = [];
  private windowsKey(): unknown[] {
    const items = this.config?.windows?.items ?? [];
    return [this.winUi, Math.floor(Date.now() / 60_000), ...items.flatMap((c) => [this._hass?.states[c.entity], c.log ? (this.feed?.buf.ver[c.log] ?? -1) : -1])];
  }
  private onWindow(kind: string, arg: string) {
    const h = this._hass;
    const w = this.config?.windows;
    if (!h || !w) return;
    const [script, service] = (w.fix ?? "script.window_fix").split(".");
    const states = this.windowStates();
    const byId = (id: string) => states.find((s) => s.cfg.id === id);
    // the log's rows at the tap: Undo never names one of these
    const had = (id: string) => {
      const log = w.items.find((x) => x.id === id)?.log;
      return rowsBefore(this.winRows(log));
    };
    // `of`: the row's at in seconds exactly as the row has it (the script matches it exactly)
    const fix = (id: string, what: string, of?: number) => Promise.resolve(h.callService?.(script!, service!, { window: id, fix: what, ...(of !== undefined ? { of } : {}) }));
    const failAfter = (id: string, focus: string) => {
      clearTimeout(this.winTimer);
      this.winTimer = window.setTimeout(() => {
        if (this.winUi.status?.id !== id || this.winUi.status.kind !== "saving") return;
        this.winUi = { status: { id, kind: "failed", text: "Not saved: try again" }, announce: "Not saved: try again" };
        this.refreshWindows(focus);
      }, 10_000);
    };
    if (kind === "win-set") {
      // the switch: turn_on / turn_off (never toggle); "Saving…" until the helper says so, "Not saved" after 10 s
      const [id, to] = arg.split(":") as [string, "open" | "closed"];
      const s = byId(id);
      if (!s || s.state === to || this.winUi.saving) return;
      this.winUi = { saving: { id, to, since: Date.now(), before: had(id) } };
      void h.callService?.("input_boolean", to === "open" ? "turn_on" : "turn_off", { entity_id: s.cfg.entity });
      clearTimeout(this.winTimer);
      this.winTimer = window.setTimeout(() => {
        if (this.winUi.saving?.id !== id) return;
        this.winUi = { status: { id, kind: "failed", text: "Not saved: try again" }, announce: "Not saved: try again" };
        this.refreshWindows(`win-set:${id}:${to}`);
      }, 10_000);
      this.refreshWindows(`win-set:${id}:${to}`);
    } else if (kind === "win-undo") {
      const s = byId(arg);
      if (!s) return;
      const st = this.winUi.status;
      const ofs = st?.id === arg && st.kind === "saved" ? st.ofs : undefined;
      if (!ofs?.length) return; // the rows aren't in the log yet: nothing to name
      // the whole change: every row it wrote, newest first, one after the other (the script is queued; each undo
      // restores the state before its row), so a two-row correction ends where the record was before it
      const back = st!.text === "Recorded" ? `Undone: back to ${s.state === "open" ? "closed" : "open"}` : "Undone";
      const focus = `win-set:${arg}:${s.state === "open" ? "closed" : "open"}`;
      this.winUi = { status: { id: arg, kind: "saving", text: "Saving…" } };
      this.refreshWindows(focus);
      void (async () => {
        try {
          for (const of of ofs) await fix(arg, "undo", of);
          this.winUi = { status: { id: arg, kind: "undone", text: back }, announce: `${s.cfg.label ?? s.cfg.name}: ${back.toLowerCase()}` };
        } catch {
          this.winUi = { status: { id: arg, kind: "failed", text: "Not undone: try again" }, announce: "Not undone: try again" };
        }
        this.refreshWindows(focus);
      })();
    } else if (kind === "win-fix") {
      const [step, id, what] = arg.split(":");
      if (step === "open") { this.winUi = { over: { step: "pick" } }; this.refreshWindows("#sl-t"); }
      else if (step === "close") { this.winUi = {}; this.refreshWindows("win-fix:open"); }
      else if (step === "back") { this.winUi = { over: { step: "pick" } }; this.refreshWindows("#sl-t"); }
      else if (step === "pick" && id) { this.winUi = { over: { step: "choose", id } }; this.refreshWindows("#sl-t"); }
      else if (step === "do" && id && what) {
        const s = byId(id);
        if (!s) return;
        // "Saving…" until the rows it writes are in the log; "Not saved" after 10 s or when the call fails
        const a = fixAnnounce(s, what);
        this.winUi = { status: { id, kind: "saving", text: "Saving…", since: Date.now(), want: rowsWritten(what), before: had(id), done: a.status, say: a.announce } };
        failAfter(id, "win-fix:open");
        fix(id, what).then(
          () => {
            // the script has run: recorded, whether or not its rows have reached the card yet (Undo follows them)
            const st = this.winUi.status;
            if (st?.id !== id || st.kind !== "saving") return;
            clearTimeout(this.winTimer);
            this.winUi = { status: { ...st, kind: "saved", text: st.done ?? "Recorded" }, announce: st.say };
            this.winUndoRow();
            this.refreshWindows();
          },
          () => {
            if (this.winUi.status?.id !== id || this.winUi.status.kind !== "saving") return;
            clearTimeout(this.winTimer);
            this.winUi = { status: { id, kind: "failed", text: "Not saved: try again" }, announce: "Not saved: try again" };
            this.refreshWindows("win-fix:open");
          },
        );
        this.refreshWindows("win-fix:open");
      }
    }
  }
  /** A new state or row: a save in flight that the helper now confirms; the sheet redraws only if its inputs changed. */
  private windowsChanged() {
    const sv = this.winUi.saving;
    if (sv) {
      const s = this.windowStates().find((x) => x.cfg.id === sv.id);
      if (s && s.state === sv.to) {
        clearTimeout(this.winTimer);
        this.winUi = { status: { id: sv.id, kind: "saved", text: "Recorded", since: sv.since, want: 1, before: sv.before }, announce: `Recorded: ${s.cfg.label ?? s.cfg.name} ${sv.to}` };
      }
    }
    this.winUndoRow();
    const k = this.windowsKey();
    if (k.length === this.winKey.length && k.every((x, i) => x === this.winKey[i])) return; // nothing it shows changed
    this.refreshWindows();
  }
  /** The rows a change wrote are in the log: Undo can name them (script.window_fix's `of`); a correction is recorded. */
  private winUndoRow() {
    const st = this.winUi.status;
    if (!st || (st.kind !== "saved" && st.kind !== "saving") || st.ofs || st.since === undefined || !st.want || !st.before) return;
    const cfg = this.config?.windows?.items.find((w) => w.id === st.id);
    const ofs = cfg?.log ? undoTargets(this.winRows(cfg.log), st.since, st.want, st.before) : undefined;
    if (!ofs) return;
    if (st.kind === "saving") {
      clearTimeout(this.winTimer);
      this.winUi = { status: { ...st, kind: "saved", text: st.done ?? "Recorded", ofs }, announce: st.say };
    } else st.ofs = ofs;
  }

  // ---- pausing purifiers (#50): layout purifier (a row on the Purifiers tab, or "all N"), and Home's line ----
  private purUi: PurUi = {};
  private purTimer?: number;
  private purKey: unknown[] = [];
  private purArrived = ""; // the deep link (?room=) already acted on
  private purEntryCache = new Map<string, { v: number; rows: Entry[] }>();
  /** A purifier log's entries, parsed once per change of that log. */
  private purRows(log?: string): Entry[] {
    if (!log) return [];
    const v = this.feed?.buf.ver[log] ?? -1;
    const c = this.purEntryCache.get(log);
    if (c && c.v === v) return c.rows;
    const rows = parseEntries(this.hist[log] ?? [], log);
    this.purEntryCache.set(log, { v, rows });
    return rows;
  }
  private purStates(): PurState[] {
    const h = this._hass;
    if (!h) return [];
    const st = h.states as unknown as Parameters<typeof purState>[1];
    return (this.config?.purifiers?.items ?? []).map((c) => purState(c, st, this.purRows(c.log)));
  }
  private purRowsOf = (room: string) => this.purRows(this.config?.purifiers?.items.find((x) => x.room === room)?.log);
  /** What the row shows depends on: the helpers, the logs, its own state, the minute. */
  private purifierKey(): unknown[] {
    const items = this.config?.purifiers?.items ?? [];
    return [this.purUi, Math.floor(Date.now() / 60_000), ...items.flatMap((c) => [c.fan, c.mode, c.paused, c.resume].map((e) => (e ? this._hass?.states[e] : undefined))), ...items.map((c) => (c.log ? (this.feed?.buf.ver[c.log] ?? -1) : -1))];
  }
  /** New states or rows: a tap in flight that Home Assistant now confirms; redraw only if something it shows changed. */
  private purifierChanged() {
    const next = purSettle(this.purUi, this.purStates(), this.purRowsOf);
    if (next !== this.purUi) {
      if (!next.saving) clearTimeout(this.purTimer);
      this.purUi = next;
    }
    const k = this.purifierKey();
    if (k.length === this.purKey.length && k.every((x, i) => x === this.purKey[i])) return;
    this.renderPurifier();
  }
  private renderPurifier() {
    const p = this.config?.purifiers;
    if (!p || !this._hass) return;
    this.purKey = this.purifierKey();
    const states = this.purStates();
    const region = this.frame(`<style>${windowsCss}${purifierCss}</style>`, "pr", false);
    if (!this.root.querySelector(".plive")) region.insertAdjacentHTML("afterend", PUR_LIVE); // outside the redraws
    const had = (this.root.activeElement as HTMLElement | null)?.dataset?.go;
    morphInto(region, p.all ? renderPurifierAll(states, this.purUi) : states[0] ? renderPurifierRow(states[0], this.purUi, Date.now()) : "");
    // a part that a redraw replaced keeps focus (its data-go is the same)
    const active = this.root.activeElement as HTMLElement | null;
    if ((!active || !active.isConnected) && had) this.root.querySelector<HTMLElement>(`[data-go="${CSS.escape(had)}"]`)?.focus();
    // announced once, status first (cleared, then set on the next frame, so a repeat is spoken too)
    if (this.purUi.announce) {
      const live = this.root.querySelector<HTMLElement>(".plive");
      if (live) announce(live, this.purUi.announce, (fn) => requestAnimationFrame(fn));
      this.purUi = { ...this.purUi, announce: undefined };
    }
    this.purArrive();
  }
  /** Arriving by `?room=<room>` (Home's line, a room's Control ›): this row scrolls into view, focus on its switch. */
  private purArrive() {
    if (!this.isConnected || !purArriving(location.search, location.href, this.purArrived, this.config?.purifiers)) return;
    this.purArrived = location.href;
    requestAnimationFrame(() => {
      this.scrollIntoView({ block: "center" });
      PUR_FOCUS.map((q) => this.root.querySelector<HTMLElement>(q)).find(Boolean)?.focus({ preventScroll: true });
    });
  }
  private onPurifier(go: string) {
    const h = this._hass;
    const p = this.config?.purifiers;
    if (!h || !p) return;
    const { ui, call } = purTap(this.purUi, go, this.purStates(), p, Date.now());
    if (!call) return;
    this.purUi = ui;
    const since = ui.saving!.since;
    const fail = () => {
      if (!this.purUi.saving) return;
      this.purUi = purFailed(this.purUi);
      this.renderPurifier();
    };
    clearTimeout(this.purTimer);
    this.purTimer = window.setTimeout(fail, 10_000); // "Saving…" until the helper changes; "Not saved" after 10 s
    // Undo names this tap by the context id Home Assistant returns for the call (the `cid` of the rows it writes)
    Promise.resolve(h.callService?.(...purServiceCall(call))).then((res) => {
      this.purUi = purCalled(this.purUi, since, contextId(res));
    }, fail);
    this.renderPurifier();
    this.purifierChanged(); // already so (another client, a fast reply)
  }

  private levelGone?: number;
  /** The Outside air panel's facts (#51): the level sensor, the averages, the level log, the windows. */
  private outdoor() {
    const c = this.config;
    if (!c?.outdoor || !this._hass) return undefined;
    const states = this._hass.states as unknown as Parameters<typeof outdoorView>[1];
    const now = Date.now();
    // a level sensor that isn't there has no time of its own: since the card first saw it gone
    if (states[c.outdoor.level]) this.levelGone = undefined;
    else this.levelGone ??= now;
    return outdoorView(c, states, c.outdoor.log ? (this.hist[c.outdoor.log] ?? []) : [], c.windows?.items.length ? this.windowStates() : undefined, now, this.levelGone);
  }
  private outdoorHtml(): { level: "caution" | "warning" | "missing"; html: string } | undefined {
    const o = this.outdoor();
    return o ? { level: o.level, html: outdoorPanel(o, Date.now()) } : undefined;
  }

  /** The Home tile's HTML (always there when windows are configured; plain). */
  private windowsTile(): { html: string; open: boolean } | undefined {
    if (!this.config?.windows?.items.length) return undefined;
    const t = tileText(this.windowStates(), Date.now());
    return { html: renderWindowsTile(t), open: t.open };
  }

  private wireSheet(d: HTMLDialogElement) {
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
    d.addEventListener("close", () => {
      this.sheetKind = undefined;
      this.winUi = {};
      clearTimeout(this.winTimer);
      const again = this.openerGo ? this.root.querySelector<HTMLElement>(`[data-go="${CSS.escape(this.openerGo)}"]`) : null;
      const back = this.opener?.isConnected ? this.opener : (again ?? this.root.querySelector<HTMLElement>('[data-go="sheet:limits"]'));
      this.opener = undefined;
      this.openerGo = undefined;
      back?.focus();
    });
  }

  // ---- layout: nav (bottom tab bar) ----
  private hiding = false; // is this card currently hiding HA's view tabs?
  private purPath = "";
  private onLocation = () => {
    if (this.config?.layout === "nav") this.renderNavBar();
    if (this.config?.layout === "purifier") {
      // Undo lasts until the next action or until the person leaves the tab
      if (this.purPath && this.purPath !== location.pathname && this.purUi.status) this.purUi = {};
      this.purPath = location.pathname;
      if (this._hass) this.renderPurifier();
    }
    if (this.isLog()) {
      const f = parseFilter(location.search);
      if (filterQuery(f) !== filterQuery(this.filter)) {
        this.filter = f;
        this.renderLog(true);
      }
    }
  };
  private renderNavBar() {
    const c = this.config!;
    morphInto(this.frame(`<style>${navCss}</style>`, "nv", false), renderNav(c.tabs!, location.pathname, c.label));
  }
  /** Hide HA's view tabs while a nav card is on screen (counted across cards, so view changes don't flicker). */
  private syncTabs() {
    const want = this.isConnected && this.config?.layout === "nav" && this.config.hide_tabs !== false;
    if (want && !this.hiding) hideTabs(this);
    if (!want && this.hiding) releaseTabs(this);
    this.hiding = !!want;
  }

  // ---- layout: history (append-only log in a text helper) ----
  // the logs' rows: one history/stream subscription (feed.ts), started on connect, stopped on disconnect
  private feed?: HistoryFeed;
  private get hist(): Record<string, RawState[]> {
    return this.feed?.buf.rows ?? {};
  }
  private get histStart(): number | undefined {
    return this.feed?.buf.start; // ms: the window's start (a state dated there began earlier: no duration)
  }
  private statusState: unknown;
  private ticker?: Ticker;
  private frameKey = "";
  /**
   * The card's fixed frame: its styles, one region that is redrawn in place (returned), and the sheet (a <dialog>
   * that redraws never touch). Rebuilt only when the layout changes.
   */
  private frame(style: string, region: string, dialog = true): HTMLElement {
    const key = style.length + "|" + region;
    let el = this.root.querySelector<HTMLElement>(`.${region}`);
    if (this.frameKey !== key || !el) {
      this.root.innerHTML = `${style}<div class="${region}"></div>${dialog ? `<dialog class="sheet" data-keep aria-labelledby="sh-t"></dialog>` : ""}`;
      if (dialog) this.wireSheet(this.root.querySelector<HTMLDialogElement>("dialog.sheet")!);
      this.frameKey = key;
      el = this.root.querySelector<HTMLElement>(`.${region}`)!;
    }
    return el;
  }
  private logsOf() {
    const c = this.config!;
    if (c.layout === "home") return c.activity?.logs ?? [];
    return c.logs?.length ? c.logs : [{ entity: c.entity!, label: "" }];
  }
  private entryCache?: { v: number; start?: number; entries: Entry[] };
  /** Every loaded row of every log, parsed once per change (rows of the list and the rows only stories use). */
  private historyEntries(): Entry[] {
    const v = this.feed?.buf.version ?? -1;
    if (this.entryCache && this.entryCache.v === v && this.entryCache.start === this.histStart) return this.entryCache.entries;
    const entries = this.parseAll();
    this.entryCache = { v, start: this.histStart, entries };
    return entries;
  }
  private parseAll(): Entry[] {
    const c = this.config!;
    // merging several logs is presentation: each keeps its own entries
    const multi = c.layout === "home" || !!c.logs?.length;
    // an entry's source is its log (the helper's entity id); where and on what come from the log's config (metaOf)
    return this.logsOf().flatMap((l) => parseEntries(this.hist[l.entity] ?? [], multi ? l.entity : undefined, {
      // how long each state lasted (the details sheet's header): purifiers only (lights' brightness stretches are noise), from the device's
      // whole loaded log, before any Room / Show / search filter
      durations: (l.type ?? "purifier") === "purifier",
      windowStart: this.histStart,
    }));
  }
  private historyItems() {
    return pairEntries(this.historyEntries(), Date.now());
  }
  /** Room / device / type / device entity of an item, from the config of the log it came from. */
  private metaOf(): MetaOf {
    const by = new Map<string, Meta>(this.logsOf().map((l) => [l.entity, { room: l.room ?? l.label ?? "", device: l.device ?? "", type: l.type ?? "", entity: l.target, monitor: l.monitor }]));
    const none: Meta = { room: "", device: "", type: "" };
    return (i: Item) => by.get(i.entry.source ?? "") ?? none;
  }
  /** Home layout: the Activity button (newest event across the activity logs). */
  private activityHtml(): string {
    const a = this.config?.activity;
    if (!a?.logs?.length) return "";
    const now = Date.now();
    const items = this.historyItems();
    if (a.show === "problems") {
      // dark cockpit: Home shows the log only while something is wrong
      const p = openProblem(items, now, a.problem_hours ?? 24, this.metaOf());
      const to = a.problems_path ?? a.path;
      return p ? renderHistoryButton([p], now, a.name ?? "Activity log", to ? "path:" + to : "", undefined, this.metaOf()) : "";
    }
    return renderHistoryButton(items, now, a.name ?? "Activity log", a.path ? "path:" + a.path : "", undefined, this.metaOf());
  }
  /** The device's live state for a Status button, formatted by HA like a tile's state_content. */
  private statusText(): StatusText | undefined {
    const c = this.config!;
    const h = this._hass;
    const st = c.status ? (h?.states[c.status] as unknown as { state: string } | undefined) : undefined;
    if (!c.status || !st) return undefined;
    const parts = (c.status_content ?? ["state"]).map((k) =>
      k === "state" ? (h?.formatEntityState?.(st) ?? st.state) : (h?.formatEntityAttributeValue?.(st, k) ?? String((st as unknown as { attributes: Record<string, unknown> }).attributes?.[k] ?? "")),
    );
    return { text: parts.filter((x) => x && x !== "unknown").join(" · "), on: st.state === "on" };
  }
  /** New rows arrived (or the window moved): redraw what shows them. */
  private histChanged() {
    this.renderHistory();
    if (this.sheetKind === "windows") this.windowsChanged(); // the row a change wrote: Undo can name it; its lines
  }
  /** Start the stream for the card's logs (on connect, and when the connection or the logs change). */
  private startFeed() {
    const c = this.config;
    const conn = this._hass?.connection;
    const ids = c && c.layout !== "nav" ? this.histIds() : [];
    if (!c || !this.isConnected || !ids.length) return;
    const windowMs = (c.hours ?? 240) * 3600e3;
    this.feed ??= new HistoryFeed({ now: () => Date.now(), setTimeout: (f, ms) => window.setTimeout(f, ms), clearTimeout: (t) => window.clearTimeout(t as number) }, windowMs, () => this.histChanged());
    if (conn?.subscribeMessage) this.feed.start(conn, ids);
  }
  /** The minute: times and durations move on; rows that left the window go. */
  private onTick = () => {
    this.feed?.trim();
    if (this.config?.layout === "purifier") {
      this.purifierChanged(); // "Off, paused · 35 min" moves on
      return;
    }
    this.renderHistory();
    if (this.sheetKind === "windows") this.windowsChanged();
  };
  private onVisible = () => {
    if (!document.hidden) this.ticker?.visible();
  };
  /** Every log the card reads history for: the Activity logs and, on Home, the windows' logs. */
  private histIds(): string[] {
    const c = this.config;
    // a purifier's log says since when it is paused (a restart resets the helper's own time)
    const pur = (c?.purifiers?.items ?? []).map((x) => x.log).filter((e): e is string => !!e);
    if (c?.layout === "purifier") return [...new Set(pur)];
    const w = c?.layout === "home" ? [...(c.windows?.items ?? []).map((x) => x.log), c.outdoor?.log, ...pur].filter((e): e is string => !!e) : [];
    return [...new Set([...this.logsOf().map((l) => l.entity), ...w])];
  }
  private renderHistory() {
    const c = this.config!;
    if (c.layout === "purifier") {
      this.purifierChanged();
      return;
    }
    if (c.layout === "home") {
      if (this._hass) this.render(this._hass);
      return;
    }
    if (c.mode === "log") {
      this.renderLog(false);
      return;
    }
    const now = Date.now();
    const items = this.historyItems();
    const region = this.frame(`<style>${historyCss}${sheetCss}${eventSheetCss}${storyCss}</style>`, "hv", c.mode === "list");
    morphInto(
      region,
      c.mode === "list" ? renderHistoryList(items, now, c.name ?? "Activity log", this.metaOf()) : renderHistoryButton(items, now, c.name ?? "Activity log", c.path ? "path:" + c.path : "", this.statusText()),
    );
  }

  setConfig(config: unknown) {
    this.config = validate(config);
    this.syncTabs();
    this.feed?.stop();
    this.feed = undefined;
    this.entryCache = undefined;
    this.winRowCache.clear();
    this.purEntryCache.clear();
    this.purUi = {};
    this.purKey = [];
    if (this.isConnected) this.startTicker();
    if (this.config.layout === "history") {
      if (this.config.mode === "log") this.filter = parseFilter(location.search);
      this.startFeed();
      this.renderHistory();
      return;
    }
    if (this.config.layout === "nav") {
      this.renderNavBar();
      return;
    }
    if (this.config.layout === "purifier") {
      this.startFeed();
      if (this._hass) this.renderPurifier();
      return;
    }
    this.last = [];
    this.startFeed();
    this.stopForecast();
  }

  set hass(hass: Hass) {
    this._hass = hass;
    if (hass.user?.name) setMe(hass.user.name);
    if (!this.config || this.config.layout === "nav") return;
    if (this.config.layout === "history") {
      this.classList.toggle("dark", !!hass.themes?.darkMode); // the Caution glyph's amber differs per theme
      this.startFeed(); // new rows come from the stream, not from these state updates
      const st = this.config.status ? hass.states[this.config.status] : undefined;
      if (st !== this.statusState) {
        this.statusState = st; // the device changed: redraw the status line
        this.renderHistory();
      }
      return;
    }
    if (this.config.layout === "purifier") {
      this.startFeed();
      this.classList.toggle("dark", !!hass.themes?.darkMode);
      this.purifierChanged();
      return;
    }
    if (this.config.layout === "home" && this.config.weather && !this.unsubscribe && this.isConnected) this.startForecast();
    if (this.config.layout === "home") this.startFeed();
    const dark = !!hass.themes?.darkMode;
    // redraw only when one of our own entities (or the theme mode) changed
    const now = [dark, ...watched(this.config).map((e) => hass.states[e])];
    if (now.length === this.last.length && now.every((s, i) => s === this.last[i])) return;
    this.last = now;
    this.classList.toggle("dark", dark);
    this.render(hass);
    if (this.sheetKind === "windows") this.windowsChanged();
  }

  connectedCallback() {
    this.syncTabs();
    this.startTicker();
    document.addEventListener("visibilitychange", this.onVisible);
    this.startFeed();
    window.addEventListener("location-changed", this.onLocation);
    window.addEventListener("popstate", this.onLocation);
    this.onLocation();
    if (this._hass && this.config?.layout === "home" && this.config.weather && !this.unsubscribe) this.startForecast();
  }

  disconnectedCallback() {
    this.syncTabs();
    this.ticker?.stop();
    this.ticker = undefined;
    document.removeEventListener("visibilitychange", this.onVisible);
    this.feed?.stop();
    window.removeEventListener("location-changed", this.onLocation);
    window.removeEventListener("popstate", this.onLocation);
    this.root.querySelector<HTMLDialogElement>("dialog.sheet")?.close();
    this.stopForecast();
    // leaving the tab: Undo goes; a tap in flight keeps its "Not saved" timer only while on screen
    clearTimeout(this.purTimer);
    if (this.purUi.status || this.purUi.saving) this.purUi = {};
    this.purArrived = "";
  }

  /** Relative times, durations and "waiting…" → "not applied" move with the clock: one minute-aligned ticker. */
  private startTicker() {
    const c = this.config;
    const timed = c?.layout === "history" || c?.layout === "purifier" || !!c?.activity?.logs?.length || !!c?.windows?.items.length || !!c?.outdoor || !!c?.purifiers?.items.length;
    this.ticker?.stop();
    this.ticker = timed ? new Ticker({ now: () => Date.now(), setTimeout: (f, ms) => window.setTimeout(f, ms), clearTimeout: (t) => window.clearTimeout(t as number), hidden: () => document.hidden }, this.onTick) : undefined;
    this.ticker?.start();
  }
  private forecastRetry?: number;
  /** Today's high/low come from the weather entity's daily forecast (a subscription, not a state attribute). */
  private startForecast() {
    const conn = this._hass?.connection;
    if (!conn || !this.config?.weather) return;
    this.unsubscribe = conn
      .subscribeMessage(
        (msg: { forecast?: { temperature?: number; templow?: number }[] }) => {
          this.today = msg.forecast?.[0];
          if (this._hass) this.render(this._hass);
        },
        { type: "weather/subscribe_forecast", forecast_type: "daily", entity_id: this.config.weather },
      )
      .catch(() => {
        // try again in a minute (the socket may have been closed while the app was in the background)
        this.unsubscribe = undefined;
        clearTimeout(this.forecastRetry);
        this.forecastRetry = window.setTimeout(() => {
          if (this.isConnected && this._hass && !this.unsubscribe) this.startForecast();
        }, 60_000);
        return () => {};
      });
  }

  private stopForecast() {
    clearTimeout(this.forecastRetry);
    void this.unsubscribe?.then((u) => u());
    this.unsubscribe = undefined;
  }

  private render(hass: Hass) {
    const config = this.config!;
    if (config.layout === "home") {
      // the dialog lives outside the redrawn part, so a state update never closes an open sheet; the redraw keeps the
      // nodes that stay (focus, the VoiceOver cursor)
      const pur = config.purifiers?.items.length ? purHomeLine(this.purStates(), config.purifiers.path, Date.now()) : "";
      morphInto(
        this.frame(`<style>${homeCss}${historyCss}${windowsCss}${outdoorCss}${purHomeCss}</style>`, "hm"),
        renderHome(homeView(config, hass.states, this.today), config, this.activityHtml(), this.windowsTile(), this.outdoorHtml(), pur),
      );
      return;
    }
    const rooms = view(config, hass.states);
    morphInto(this.frame(`<style>${css}</style>`, "rooms", false), `${rooms
      .map(
        (r) =>
          `<button class="room" data-go="${r.path ? "path:" + r.path : ""}" aria-label="${esc(spoken(r.label))}"><div class="hd"><span class="nm">${esc(r.name)}</span>${header(
            r.header,
          )}</div><div class="wells">${row("r1", r.primary)}${row("r2", r.secondary)}</div></button>`,
      )
      .join("")}`);
  }

  getCardSize() {
    if (this.config?.layout === "nav") return 1;
    if (this.config?.layout === "purifier") return 2;
    if (this.config?.layout === "history") return this.config.mode === "button" || !this.config.mode ? 1 : 6;
    return this.config?.layout === "home" ? 10 : (this.config?.rooms.length ?? 1) * 4;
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
