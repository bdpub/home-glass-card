// The fake Home Assistant around one card: states, user, formatEntityState, history (callWS), the weather forecast
// subscription, light/dark, a frozen clock, and a variant (CSS / config / flags / script) laid over the real build.
// Fixture format: README "Mockups". Loaded by harness.html; data comes from the run.js that mock/mock.ts writes.
/* global window, document, location, history, customElements, CSSStyleSheet, MutationObserver, HTMLElement */
(function () {
  const q = new URLSearchParams(location.search);
  // run.js sets window.MOCK = {scenario, variants}; written synchronously so it runs before the card loads
  if (q.get("run")) document.write(`<script src="${q.get("run").replace(/"/g, "%22")}"><\/script>`);

  // <ha-icon icon="mdi:x">: Material Design Icons from icons.js (a missing icon is reported, never guessed)
  customElements.define("ha-icon", class extends HTMLElement {
    static get observedAttributes() { return ["icon"]; }
    connectedCallback() { this.draw(); }
    attributeChangedCallback() { this.draw(); }
    draw() {
      const n = (this.getAttribute("icon") || "").replace("mdi:", "");
      this.style.cssText = "display:inline-block;width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px);fill:currentColor;vertical-align:middle";
      const svg = (window.ICONS || {})[n];
      if (!svg && n) console.warn("mock: missing icon mdi:" + n + " (bun mock/icons.ts)");
      this.innerHTML = (svg || "").replace("<svg", '<svg width="100%" height="100%" style="display:block"');
    }
  });

  /** "@HH:MM[:SS]" → epoch seconds on the scenario's day; "@-1d HH:MM" the day before; "@iso …" → an ISO string. */
  function times(x, day) {
    if (Array.isArray(x)) return x.map((v) => times(v, day));
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, times(v, day)]));
    if (typeof x !== "string" || x[0] !== "@") return x;
    const m = /^@(iso )?(?:-(\d+)d )?(\d{1,2}):(\d\d)(?::(\d\d))?$/.exec(x);
    if (!m) return x;
    const d = new Date(day);
    d.setDate(d.getDate() - Number(m[2] || 0));
    d.setHours(Number(m[3]), Number(m[4]), Number(m[5] || 0), 0);
    return m[1] ? d.toISOString() : d.getTime() / 1000;
  }

  /** Freeze the clock at the scenario's "now" so every render of a scenario is the same. */
  function freeze(now) {
    const Real = Date;
    class MockDate extends Real {
      constructor(...a) { super(...(a.length ? a : [now])); }
      static now() { return now; }
    }
    window.Date = MockDate;
  }

  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  /** A state: 690 | "on" | {state, unit, attributes, last_changed}. */
  function state(v) {
    if (v && typeof v === "object") {
      const { state: s, unit, attributes = {}, ...rest } = v;
      return { state: String(s), attributes: { ...attributes, ...(unit ? { unit_of_measurement: unit } : {}) }, ...rest };
    }
    return { state: String(v), attributes: {} };
  }

  /** `rooms` shorthand (Home): readings by name → entities + config.rooms. */
  const ROOM_KEYS = { temperature: "°F", humidity: "%", co2: "ppm", pm25: "µg/m³", voc: "", purifier: "", filter_life: "%" };
  function expandRooms(sc, states, config) {
    if (!Array.isArray(sc.rooms)) return;
    config.rooms = sc.rooms.map((r) => {
      const k = slug(r.name);
      const room = { name: r.name, path: r.path || `/home/${k.replace(/_/g, "-")}` };
      for (const [key, unit] of Object.entries(ROOM_KEYS)) {
        if (r[key] === undefined) continue;
        const id = key === "purifier" ? `fan.${k}` : `sensor.${k}_${key}`;
        states[id] = state(typeof r[key] === "object" ? r[key] : { state: r[key], unit });
        room[key] = id;
      }
      if (r.change !== undefined) {
        const list = r.change || [];
        const up = list.find((c) => c.dir === "up");
        states[`sensor.${k}_air_change`] = { state: up ? up.reading : "none", attributes: { changes: list, room: r.name } };
        room.change = `sensor.${k}_air_change`;
      }
      return room;
    });
  }

  function start() {
    const el = document.getElementById("card");
    const fail = (msg) => { document.querySelector(".wrap").innerHTML = `<div class="err"></div>`; document.querySelector(".err").textContent = "mock: " + msg; };
    const M = window.MOCK;
    if (!M) return fail("no run data (open a sheet made by scripts/mock.sh, or pass ?run=<file URL of run.js>)");
    const v = M.variants[Number(q.get("v") || 0)] || { name: "today" };
    const dark = q.get("theme") === "dark";
    if (dark) document.body.classList.add("dark");

    const day = new Date(M.scenario.now || Date.now()).getTime();
    freeze(day);
    const sc = times(M.scenario, day);
    document.getElementById("title").textContent = sc.title || "";
    // the address the card sees (Activity filters live in the query)
    if (sc.url) history.replaceState(null, "", location.pathname + location.search + "&" + String(sc.url).replace(/^\?/, ""));

    const states = {};
    const config = JSON.parse(JSON.stringify(sc.config || {}));
    expandRooms(sc, states, config);
    for (const [id, s] of Object.entries(sc.states || {})) states[id] = state(s);
    // logs: entries (data, with "at") → the helper's recorded history and its current state
    const hist = {};
    for (const [id, rows] of Object.entries(sc.logs || {})) {
      hist[id] = rows.map((e) => ({ s: JSON.stringify(e), lc: e.at }));
      const last = hist[id][hist[id].length - 1];
      if (last) states[id] = { state: last.s, last_changed: new Date(last.lc * 1000).toISOString(), attributes: {} };
    }
    Object.assign(config, v.config || {});
    window.MOCK_FLAGS = v.flags || {};
    for (const [k, val] of Object.entries(window.MOCK_FLAGS)) el.dataset[k] = String(val);
    el.dataset.variant = v.name;

    // variant CSS: adopted by the card's shadow root, so it survives every re-render and wins over the card's own
    if (v.css) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(v.css);
      el.shadowRoot.adoptedStyleSheets = [sheet];
    }
    // sheets (<dialog>) pinned to the bottom of the 390 px phone, as on iOS
    new MutationObserver(() => {
      const d = el.shadowRoot.querySelector("dialog");
      if (d && !d.dataset.pinned) { d.dataset.pinned = "1"; d.style.cssText = "inset:auto auto 0 0;width:390px;max-width:390px;margin:0"; }
    }).observe(el.shadowRoot, { childList: true, subtree: true });

    const fmt = (s) => {
      const u = s && s.attributes && s.attributes.unit_of_measurement;
      return s ? (u ? `${s.state} ${u}` : s.state) : "";
    };
    try {
      el.setConfig(config);
      el.hass = {
        states,
        user: { name: sc.user || "Sam" },
        themes: { darkMode: dark },
        language: "en",
        formatEntityState: fmt,
        formatEntityAttributeValue: (s, a) => String((s && s.attributes && s.attributes[a]) ?? ""),
        callWS: async (msg) => Object.fromEntries((msg.entity_ids || Object.keys(hist)).map((id) => [id, hist[id] || []])),
        callService: async () => {},
        connection: {
          subscribeMessage: async (cb) => { setTimeout(() => cb({ forecast: [sc.forecast || {}] }), 10); return () => {}; },
        },
      };
    } catch (e) {
      return fail(e && e.message ? e.message : String(e));
    }

    // after the card has drawn (history and forecast are async): open a sheet, then the variant's script
    setTimeout(() => {
      if (sc.open) {
        const t = el.shadowRoot.querySelector(sc.open);
        if (t) t.click(); else console.warn("mock: nothing matches open: " + sc.open);
      }
      if (v.script) {
        try { new Function("root", "card", "flags", v.script)(el.shadowRoot, el, window.MOCK_FLAGS); }
        catch (e) { console.error("mock: variant script " + v.name + ": " + e); }
      }
      document.body.dataset.ready = "1";
    }, sc.settle_ms || 300);
  }

  window.MOCK_HARNESS = { start };
})();
