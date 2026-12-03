// home-glass-card: each room as a raised console module; readings sit in recessed wells.
// Dark-cockpit rule: normal is quiet; only abnormal readings light up (amber caution, red warning).
// Layout and sizes from the C1 "raised panel" wireframe: 4/8/12/16/24 spacing, 4 px baseline,
// primary wells (CO₂, PM2.5) large, secondary (temp, humidity, VOC) small.
import { chem, homeCss, renderHome, renderSheet, spoken } from "./home-layout";
import { hideTabs, navCss, releaseTabs, renderNav } from "./nav";
import { type RawState, historyCss, pairEntries, parseEntries, renderHistoryButton, renderHistoryList } from "./history";
import { type CardConfig, type Header, type Reading, type States, homeView, validate, view, watched } from "./model";

interface Hass {
  states: States;
  callWS?: <T>(msg: Record<string, unknown>) => Promise<T>;
  themes?: { darkMode?: boolean };
  callService?: (domain: string, service: string, data?: Record<string, unknown>) => Promise<unknown>;
  connection?: {
    subscribeMessage: (cb: (msg: { forecast?: { temperature?: number; templow?: number }[] }) => void, msg: Record<string, unknown>) => Promise<() => void>;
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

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
      const go = (e.target as HTMLElement).closest<HTMLElement>("[data-go]")?.dataset.go;
      if (!go) return;
      const [kind, arg] = [go.slice(0, go.indexOf(":")), go.slice(go.indexOf(":") + 1)];
      if (kind === "path") {
        e.preventDefault(); // the tab bar uses real links (<a href>); navigate in-app instead of reloading
        if (this.config?.layout === "nav" && location.pathname === arg) {
          window.scrollTo({ top: 0, behavior: "smooth" }); // iOS convention: tapping the current tab returns to its top
          return;
        }
        this.root.querySelector<HTMLDialogElement>("dialog.sheet")?.close();
        history.pushState(null, "", arg);
        window.dispatchEvent(new CustomEvent("location-changed"));
      } else if (kind === "more-info") {
        this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: arg }, bubbles: true, composed: true }));
      } else if (kind === "sheet") {
        const d = this.root.querySelector<HTMLDialogElement>("dialog.sheet");
        if (!d || !this._hass || !this.config) return;
        // content is a snapshot taken on open; hass updates re-render the page behind it, not the sheet
        d.innerHTML = renderSheet(homeView(this.config, this._hass.states, this.today), this.config.status_path ? "path:" + this.config.status_path : "");
        d.showModal();
        d.querySelector<HTMLElement>("#sh-t")?.focus(); // the title, not Close: announces the sheet, no focus ring on touch
      } else if (kind === "close") {
        this.root.querySelector<HTMLDialogElement>("dialog.sheet")?.close();
      } else if (kind === "run") {
        void this._hass?.callService?.(arg.split(".")[0], "turn_on", { entity_id: arg });
      }
    });
  }

  /** Backdrop tap closes the sheet (Esc is native); focus returns to the Status head. */
  private wireSheet(d: HTMLDialogElement) {
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
    d.addEventListener("close", () => this.root.querySelector<HTMLElement>('[data-go="sheet:limits"]')?.focus());
  }

  // ---- layout: nav (bottom tab bar) ----
  private hiding = false; // is this card currently hiding HA's view tabs?
  private onLocation = () => {
    if (this.config?.layout === "nav") this.renderNavBar();
  };
  private renderNavBar() {
    const c = this.config!;
    this.root.innerHTML = `<style>${navCss}</style>${renderNav(c.tabs!, location.pathname, c.label)}`;
  }
  /** Hide HA's view tabs while a nav card is on screen (counted across cards, so view changes don't flicker). */
  private syncTabs() {
    const want = this.isConnected && this.config?.layout === "nav" && this.config.hide_tabs !== false;
    if (want && !this.hiding) hideTabs(this);
    if (!want && this.hiding) releaseTabs(this);
    this.hiding = !!want;
  }

  // ---- layout: history (append-only log in a text helper) ----
  private hist: Record<string, RawState[]> = {};
  private histState: unknown[] = [];
  private logsOf() {
    const c = this.config!;
    if (c.layout === "home") return c.activity?.logs ?? [];
    return c.logs?.length ? c.logs : [{ entity: c.entity!, label: "" }];
  }
  private historyItems() {
    const c = this.config!;
    // merging several logs is presentation: each keeps its own entries; the label says where an event happened
    const multi = c.layout === "home" || !!c.logs?.length;
    return pairEntries(this.logsOf().flatMap((l) => parseEntries(this.hist[l.entity] ?? [], multi ? l.label : undefined)), Date.now());
  }
  /** Home layout: the Activity button (newest event across the activity logs). */
  private activityHtml(): string {
    const a = this.config?.activity;
    if (!a?.logs?.length) return "";
    return renderHistoryButton(this.historyItems(), Date.now(), a.name ?? "Activity log", a.path ? "path:" + a.path : "");
  }
  private timer?: number;
  private async loadHistory() {
    const c = this.config!;
    const h = this._hass;
    if (!h?.callWS) return;
    const ids = this.logsOf().map((l) => l.entity);
    const start = new Date(Date.now() - (c.hours ?? 240) * 3600e3).toISOString();
    try {
      const r = await h.callWS<Record<string, RawState[]>>({
        type: "history/history_during_period", start_time: start, entity_ids: ids,
        include_start_time_state: true, significant_changes_only: false, minimal_response: false, no_attributes: true,
      });
      this.hist = Object.fromEntries(ids.map((id) => [id, r[id] ?? []]));
    } catch {
      this.hist = {};
    }
    this.mergeCurrent();
    this.renderHistory();
  }
  /** The newest entry may not be in the recorder yet: append the live state if it's missing. */
  private mergeCurrent() {
    for (const { entity } of this.logsOf()) {
      const s = this._hass?.states[entity];
      if (!s) continue;
      const rows = (this.hist[entity] ??= []);
      const t = Date.parse((s as unknown as { last_changed?: string }).last_changed ?? "") / 1000;
      const last = rows[rows.length - 1];
      if (!last || (last.s !== s.state && Math.abs((last.lc ?? last.lu ?? 0) - t) > 0.5)) rows.push({ s: s.state, lc: t });
    }
  }
  private renderHistory() {
    const c = this.config!;
    if (c.layout === "home") {
      if (this._hass) this.render(this._hass);
      return;
    }
    const now = Date.now();
    const items = this.historyItems();
    this.root.innerHTML = `<style>${historyCss}</style>${
      c.mode === "list" ? renderHistoryList(items, now, c.name ?? "Activity log") : renderHistoryButton(items, now, c.name ?? "Activity log", c.path ? "path:" + c.path : "")
    }`;
  }

  setConfig(config: unknown) {
    this.config = validate(config);
    this.syncTabs();
    if (this.config.layout === "history") {
      this.histState = [];
      if (this.isConnected && this.timer == null) this.timer = window.setInterval(() => this.renderHistory(), 60_000);
      if (this._hass) void this.loadHistory();
      else this.renderHistory();
      return;
    }
    if (this.config.layout === "nav") {
      this.renderNavBar();
      return;
    }
    this.last = [];
    this.histState = [];
    if (this.config.activity?.logs?.length && this.isConnected && this.timer == null) this.timer = window.setInterval(() => this.renderHistory(), 60_000);
    this.stopForecast();
  }

  set hass(hass: Hass) {
    this._hass = hass;
    if (!this.config || this.config.layout === "nav") return;
    if (this.config.layout === "history") {
      const now = this.logsOf().map((l) => hass.states[l.entity]);
      if (now.length !== this.histState.length || now.some((x, i) => x !== this.histState[i])) {
        this.histState = now;
        void this.loadHistory();
      }
      return;
    }
    if (this.config.layout === "home" && this.config.weather && !this.unsubscribe && this.isConnected) this.startForecast();
    if (this.config.layout === "home" && this.config.activity?.logs?.length) {
      const logs = this.logsOf().map((l) => hass.states[l.entity]);
      if (logs.length !== this.histState.length || logs.some((x, i) => x !== this.histState[i])) {
        this.histState = logs;
        void this.loadHistory(); // re-renders when the history arrives
      }
    }
    const dark = !!hass.themes?.darkMode;
    // redraw only when one of our own entities (or the theme mode) changed
    const now = [dark, ...watched(this.config).map((e) => hass.states[e])];
    if (now.length === this.last.length && now.every((s, i) => s === this.last[i])) return;
    this.last = now;
    this.classList.toggle("dark", dark);
    this.render(hass);
  }

  connectedCallback() {
    this.syncTabs();
    // relative times and "waiting…" → "not applied" move with the clock
    if ((this.config?.layout === "history" || this.config?.activity?.logs?.length) && this.timer == null)
      this.timer = window.setInterval(() => this.renderHistory(), 60_000);
    window.addEventListener("location-changed", this.onLocation);
    window.addEventListener("popstate", this.onLocation);
    this.onLocation();
    if (this._hass && this.config?.layout === "home" && this.config.weather && !this.unsubscribe) this.startForecast();
  }

  disconnectedCallback() {
    this.syncTabs();
    if (this.timer != null) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    window.removeEventListener("location-changed", this.onLocation);
    window.removeEventListener("popstate", this.onLocation);
    this.root.querySelector<HTMLDialogElement>("dialog.sheet")?.close();
    this.stopForecast();
  }

  /** Today's high/low come from the weather entity's daily forecast (a subscription, not a state attribute). */
  private startForecast() {
    const conn = this._hass?.connection;
    if (!conn || !this.config?.weather) return;
    this.unsubscribe = conn
      .subscribeMessage(
        (msg) => {
          this.today = msg.forecast?.[0];
          if (this._hass) this.render(this._hass);
        },
        { type: "weather/subscribe_forecast", forecast_type: "daily", entity_id: this.config.weather },
      )
      .catch(() => () => {});
  }

  private stopForecast() {
    void this.unsubscribe?.then((u) => u());
    this.unsubscribe = undefined;
  }

  private render(hass: Hass) {
    const config = this.config!;
    if (config.layout === "home") {
      // the dialog lives outside the re-rendered part, so a state update never closes an open sheet
      if (!this.root.querySelector("#home")) {
        this.root.innerHTML = `<style>${homeCss}${historyCss}</style><div id="home"></div><dialog class="sheet" aria-labelledby="sh-t"></dialog>`;
        this.wireSheet(this.root.querySelector<HTMLDialogElement>("dialog.sheet")!);
      }
      this.root.querySelector("#home")!.innerHTML = renderHome(homeView(config, hass.states, this.today), config, this.activityHtml());
      return;
    }
    const rooms = view(config, hass.states);
    this.root.innerHTML = `<style>${css}</style><div class="rooms">${rooms
      .map(
        (r) =>
          `<button class="room" data-go="${r.path ? "path:" + r.path : ""}" aria-label="${esc(spoken(r.label))}"><div class="hd"><span class="nm">${esc(r.name)}</span>${header(
            r.header,
          )}</div><div class="wells">${row("r1", r.primary)}${row("r2", r.secondary)}</div></button>`,
      )
      .join("")}</div>`;
  }

  getCardSize() {
    if (this.config?.layout === "nav") return 1;
    if (this.config?.layout === "history") return this.config.mode === "list" ? 6 : 1;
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
