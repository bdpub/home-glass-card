// src/util.ts
var esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
var clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1)
    return "under a minute";
  if (m < 60)
    return `${m} min`;
  const h = Math.floor(m / 60);
  if (h >= 48)
    return h % 24 ? `${Math.floor(h / 24)} days ${h % 24} h` : `${Math.floor(h / 24)} days`;
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
function durationSpoken(ms) {
  const n = (x, w) => `${x} ${w}${x === 1 ? "" : "s"}`;
  const m = Math.floor(ms / 60000);
  if (m < 1)
    return "under a minute";
  if (m < 60)
    return n(m, "minute");
  const h = Math.floor(m / 60);
  if (h >= 48)
    return [n(Math.floor(h / 24), "day"), h % 24 ? n(h % 24, "hour") : ""].filter(Boolean).join(" ");
  return [n(h, "hour"), m % 60 ? n(m % 60, "minute") : ""].filter(Boolean).join(" ");
}
var chem = (t) => esc(t).replace(/₂/g, `<span class="sub2">2</span>`);
var spoken = (t) => t.replace(/₂/g, "2");
function clockRange(a, b) {
  const x = clock(a), y = clock(b);
  const px = x.match(/\s?[AP]M$/i)?.[0], py = y.match(/\s?[AP]M$/i)?.[0];
  return px && px === py ? `${x.slice(0, -px.length)}–${y}` : `${x}–${y}`;
}

// src/air-change.ts
var READINGS = {
  pm25: { label: "PM2.5", unit: "µg/m³" },
  co2: { label: "CO₂", unit: "ppm" },
  nox: { label: "NOx", unit: "" },
  voc: { label: "VOC", unit: "" }
};
var ORDER = Object.keys(READINGS);
var rank = (k) => ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length;
var readingLabel = (key) => READINGS[key]?.label ?? key.toUpperCase();
var readingUnit = (key, given) => typeof given === "string" && given.trim() && given !== "None" ? given.trim() : READINGS[key]?.unit ?? "";
function toMs(x) {
  if (typeof x === "number" && Number.isFinite(x))
    return x < 100000000000 ? x * 1000 : x;
  if (typeof x === "string" && x) {
    const t = Date.parse(x);
    return Number.isFinite(t) ? t : undefined;
  }
  return;
}
function parseChanges(s) {
  if (!s || ["unknown", "unavailable"].includes(s.state))
    return [];
  const list = Array.isArray(s.attributes.changes) ? s.attributes.changes : [];
  const out = [];
  const num = (x) => typeof x === "number" && Number.isFinite(x);
  for (const c of list) {
    if (!c || typeof c.reading !== "string" || c.dir !== "up" && c.dir !== "down")
      continue;
    const since = toMs(c.dir === "up" ? c.from_at : c.since);
    if (!num(c.from) || since === undefined || c.dir === "down" && !num(c.now))
      continue;
    out.push({
      dir: c.dir,
      reading: c.reading,
      label: readingLabel(c.reading),
      unit: readingUnit(c.reading, c.unit),
      from: c.from,
      since,
      now: typeof c.now === "number" && Number.isFinite(c.now) ? c.now : undefined,
      also: Array.isArray(c.also_in) ? c.also_in.filter((x) => typeof x === "string") : []
    });
  }
  return out.sort((a, b) => Number(a.dir === "down") - Number(b.dir === "down") || rank(a.reading) - rank(b.reading));
}
var whole = (n) => String(Math.round(n));
var withUnit = (n, unit) => `${whole(n)}${unit ? " " + unit : ""}`;
var rose = (label) => `${label} rose sharply`;
var backDown = (label) => `${label} back down`;
var changeLine = (c) => c.dir === "down" ? `back down from ${withUnit(c.from, c.unit)} since ${clock(c.since)}` : `up from ${withUnit(c.from, c.unit)} since ${clock(c.since)}`;
var changeSpoken = (c) => changeLine(c);
var andList = (xs) => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
function changeSentence(rows) {
  const ups = rows.filter((r) => r.change.dir === "up");
  const these = ups.length ? ups : rows.filter((r) => r.change.dir === "down");
  const verb = ups.length ? rose : backDown;
  const byReading = new Map;
  for (const { where, change } of [...these].sort((a, b) => rank(a.change.reading) - rank(b.change.reading))) {
    const g = byReading.get(change.reading) ?? { label: change.label, rooms: [] };
    if (!g.rooms.includes(where))
      g.rooms.push(where);
    byReading.set(change.reading, g);
  }
  const groups = [...byReading.values()];
  if (!groups.length)
    return "";
  const where = (rooms) => rooms.length === 1 ? rooms[0] : `${rooms.length} rooms`;
  const same = groups.every((g) => g.rooms.join("|") === groups[0].rooms.join("|"));
  if (same)
    return `${verb(andList(groups.map((g) => g.label)))} in ${where(groups[0].rooms)}`;
  return groups.map((g, i) => i === 0 ? `${verb(g.label)} in ${where(g.rooms)}` : `${g.label} in ${where(g.rooms)}`).join(", ");
}
function obsLine(from, to, unit, since, also) {
  const span = `${whole(from)} → ${withUnit(to, unit)}`;
  return [since !== undefined ? `${span} since ${clock(since)}` : span, also.length ? `also in ${andList(also)}` : ""].filter(Boolean).join(", ");
}
var lasted = duration;
function downLine(from, to, unit, since, end) {
  const span = `${whole(from)} → ${withUnit(to, unit)}`;
  return since !== undefined && end >= since ? `${span} · lasted ${lasted(end - since)}` : span;
}

// src/purifiers.ts
var PAUSE_SCRIPT = "script.purifier_pause";
var RESUME_SCRIPT = "script.purifier_resume";
var PRESET = { "Auto (PlasmaWave off)": "Auto", Auto: "Auto + PlasmaWave", "Manual (PlasmaWave off)": "Manual", Manual: "Manual + PlasmaWave", Sleep: "Sleep" };
var lc = (s) => s?.last_changed ? Date.parse(s.last_changed) : undefined;
function purState(cfg, states, rows = []) {
  const p = states[cfg.paused]?.state;
  const f = states[cfg.fan];
  const paused = p === "off" || p === "resuming" ? p : "no";
  const pm = f?.attributes?.preset_mode;
  let since;
  let onSince;
  let notResumed = false;
  if (paused !== "no") {
    const modes = rows.filter((e) => e.kind === "mode");
    const m = [...modes].reverse().find((e) => e.to === "off" && (e.why === "pause" || e.why === "undo"));
    if (m)
      since = m.at;
    since ??= lc(states[cfg.paused]);
    notResumed = paused === "off" && modes.at(-1)?.why === "not_resumed";
    const c = [...rows].reverse().find((e) => e.kind === "chg" && !!e.whilePaused);
    if (c && (since === undefined || c.time >= since))
      onSince = c.time;
  }
  const on = f?.state === "on";
  return {
    cfg,
    label: cfg.label ?? `${cfg.name} purifier`,
    mode: states[cfg.mode]?.state ?? "unknown",
    paused,
    on,
    preset: typeof pm === "string" ? PRESET[pm] ?? pm : "",
    since,
    onSince: on ? onSince ?? lc(f) : undefined,
    ...notResumed ? { notResumed } : {},
    stored: BACK_TO[cfg.resume && states[cfg.resume]?.state || ""] ? states[cfg.resume].state : "shadow"
  };
}
var BACK = { active: "Air control", shadow: "Purifier speed, Air control watching", fallback: "Fallback (Winix Auto)" };
var BACK_TO = { active: true, shadow: true, fallback: true };
function purStatus(s, now) {
  if (s.paused === "resuming")
    return { line: "Resuming… Winix can take a few minutes" };
  if (s.paused === "off" && s.on)
    return { line: `Paused, but on: ${s.preset || "on"}${s.onSince ? ` since ${clock(s.onSince)}` : ""} · Winix app or unit`, butOn: true };
  if (s.paused === "off")
    return { line: `Off, paused${s.since ? ` · ${duration(now - s.since)}` : ""}`, back: s.stored === "fallback" ? `Back to: ${BACK.fallback}` : undefined };
  if (s.mode === "off")
    return { line: `Automatic control off · set in Settings · unit ${s.on ? `on: ${s.preset || "on"}` : "off"}`, back: `Automatic: ${BACK.shadow} (no earlier setting stored)` };
  if (s.mode === "active")
    return { line: "Automatic · Air control runs it" };
  if (s.mode === "shadow")
    return { line: "Automatic · Purifier speed runs it, Air control watching" };
  if (s.mode === "fallback")
    return { line: "Fallback · Winix Auto, Air control not responding" };
  return { line: "Not known: Home Assistant hasn't said" };
}
var NOT_SAVED = "Not saved: try again";
var isAuto = (s) => s.paused === "resuming" || s.paused === "no" && s.mode !== "off" && s.mode !== "unknown";
function purTap(ui, go, states, cfg, now) {
  if (ui.saving)
    return { ui };
  const [kind, id = "", to] = go.split(":");
  const pause = cfg.pause_script ?? PAUSE_SCRIPT;
  const resume = cfg.resume_script ?? RESUME_SCRIPT;
  const s = states.find((x) => x.cfg.room === id);
  if (kind === "pur-set" && s) {
    if (to === "off" && s.paused !== "off")
      return { ui: { saving: { id, to: "off", since: now } }, call: { script: pause, data: { rooms: [id] } } };
    if (to === "auto" && !isAuto(s))
      return { ui: { saving: { id, to: "auto", since: now } }, call: { script: resume, data: { rooms: [id] } } };
    return { ui };
  }
  if (kind === "pur-undo" && s && ui.status?.id === id && ui.status.undo) {
    const back = ui.status.undo;
    const st = ui.status;
    const named = { ...st.cid ? { undo_cid: st.cid } : {}, ...st.of !== undefined ? { undo_of: st.of } : {} };
    return { ui: { saving: { id, to: back, undo: true, since: now } }, call: { script: back === "off" ? pause : resume, data: { rooms: [id], ...named } } };
  }
  if (kind === "pur-again" && s && s.paused === "off" && s.on)
    return { ui: { saving: { id, to: "off", again: true, since: now } }, call: { script: pause, data: { rooms: [id], again: true } } };
  if (kind === "pur-all") {
    const ids = states.filter((x) => x.paused === "off").map((x) => x.cfg.room);
    if (ids.length)
      return { ui: { saving: { id: "all", to: "auto", ids, since: now } }, call: { script: resume, data: { rooms: ids } } };
  }
  return { ui };
}
function purSettle(ui, states, rowsOf = () => []) {
  const sv = ui.saving;
  if (!sv) {
    const st = ui.status;
    const s = st && states.find((x) => x.cfg.room === st.id);
    if (st?.undo && s && (st.undo === "off" ? s.paused === "off" : s.paused === "no"))
      return {};
    if (st?.undo && st.of === undefined) {
      const of = undoOf(rowsOf(st.id), st.undo === "auto" ? "pause" : "resume", st.since);
      if (of !== undefined)
        return { ...ui, status: { ...st, of } };
    }
    return ui;
  }
  if (sv.id === "all") {
    const ids = sv.ids ?? [];
    if (!states.some((s) => ids.includes(s.cfg.room) && s.paused === "off")) {
      const say = `Back to automatic: ${ids.length === 2 ? "both" : `all ${ids.length}`}.`;
      return { status: { id: "all", text: say.slice(0, -1) }, announce: `${say} Winix can take a few minutes.` };
    }
    return ui;
  }
  const s = states.find((x) => x.cfg.room === sv.id);
  if (!s)
    return ui;
  if (sv.again)
    return s.on ? ui : { status: { id: sv.id, text: "Off, paused" }, announce: `Off, paused: ${s.label}.` };
  const done = sv.to === "off" ? s.paused === "off" : s.paused !== "off" && (s.paused === "resuming" || s.mode !== "off");
  if (!done)
    return ui;
  if (sv.undo) {
    const text = sv.to === "off" ? "Undone: off, paused" : "Undone: back to automatic";
    return { status: { id: sv.id, text }, announce: `${s.label}: ${text.toLowerCase()}.` };
  }
  if (sv.to === "off") {
    const of = undoOf(rowsOf(sv.id), "pause", sv.since);
    return { status: { id: sv.id, text: "Off, paused", undo: "auto", since: sv.since, ...sv.cid ? { cid: sv.cid } : {}, ...of !== undefined ? { of } : {} }, announce: `Off, paused: ${s.label}. Nothing turns it on until you resume.` };
  }
  const of = undoOf(rowsOf(sv.id), "resume", sv.since);
  return { status: { id: sv.id, text: "Back to automatic", undo: "off", since: sv.since, ...sv.cid ? { cid: sv.cid } : {}, ...of !== undefined ? { of } : {} }, announce: `Back to automatic: ${s.label}.${s.paused === "resuming" ? " Winix can take a few minutes." : ""}` };
}
function purServiceCall(call) {
  return ["script", "turn_on", { entity_id: call.script, variables: call.data }];
}
function contextId(res) {
  const id = res?.context?.id;
  return typeof id === "string" && id ? id : undefined;
}
function purCalled(ui, since, cid) {
  if (!cid)
    return ui;
  if (ui.saving?.since === since)
    return { ...ui, saving: { ...ui.saving, cid } };
  if (ui.status && ui.status.since === since && ui.status.undo)
    return { ...ui, status: { ...ui.status, cid } };
  return ui;
}
function purFailed(ui) {
  return ui.saving ? { status: { id: ui.saving.id, text: NOT_SAVED }, announce: NOT_SAVED } : ui;
}
function undoOf(rows, why, after = 0) {
  const m = [...rows].reverse().find((e) => e.kind === "mode");
  if (m?.kind !== "mode" || m.why !== why || m.at < after - 5000)
    return;
  try {
    const at = JSON.parse(m.raw ?? "").at;
    return typeof at === "number" ? at : undefined;
  } catch {
    return;
  }
}
var NB = " ";
var dots = (x) => esc(x).replace(/ · /g, `${NB}· `).replace(/(\d) (min|h|AM|PM)\b/g, `$1${NB}$2`);
function switchHtml(s, ui) {
  const auto = isAuto(s);
  const off = s.paused === "off";
  const busy = ui.saving?.id === s.cfg.room && !ui.saving.again ? ui.saving.to : undefined;
  const part = (to, word, on) => {
    const resuming = to === "auto" && s.paused === "resuming";
    const label = busy === to ? "Saving…" : resuming ? "Resuming…" : word;
    const dis = busy !== undefined || resuming ? ' aria-disabled="true"' : "";
    return `<button class="sg${on ? " on" : ""}" data-go="pur-set:${esc(s.cfg.room)}:${to}" aria-pressed="${on}"${dis}><span class="ck" aria-hidden="true">${on ? "✓" : ""}</span>${label}</button>`;
  };
  return `<span class="seg2" role="group" aria-label="${esc(s.label)}">${part("auto", "Automatic", auto)}${part("off", "Off", off)}</span>`;
}
function purifierConfig(c) {
  const item = (x) => {
    const o = x ?? {};
    const s = (k) => typeof o[k] === "string" && o[k] ? o[k] : undefined;
    const room = s("room"), name = s("name"), fan = s("fan"), mode = s("mode"), paused = s("paused");
    if (!room || !name || !fan || !mode || !paused)
      throw new Error("home-glass-card: a purifier needs room, name, fan, mode and paused");
    return { room, name, fan, mode, paused, resume: s("resume"), log: s("log"), ...s("label") ? { label: s("label") } : {} };
  };
  const scripts = { pause_script: typeof c.pause_script === "string" ? c.pause_script : undefined, resume_script: typeof c.resume_script === "string" ? c.resume_script : undefined };
  if (c.all === true) {
    if (!Array.isArray(c.items) || !c.items.length)
      throw new Error("home-glass-card: `all: true` needs `items`, one per purifier");
    return { items: c.items.map(item), all: true, ...scripts };
  }
  return { items: [item(c)], ...scripts };
}
function renderPurifierRow(s, ui, now) {
  const st = purStatus(s, now);
  const status = ui.status?.id === s.cfg.room ? ui.status : undefined;
  const again = st.butOn ? `<button class="wu again" data-go="pur-again:${esc(s.cfg.room)}">${ui.saving?.id === s.cfg.room && ui.saving.again ? "Saving…" : "Turn it off again"}</button>` : "";
  const done = !status && ui.saving?.id !== s.cfg.room && s.notResumed && !s.on ? `<span class="wsl"><span class="wst">Not resumed: try again</span></span>` : status ? `<span class="wsl"><span class="wst">${dots(status.text)}</span>${status.undo ? `<button class="wu" data-go="pur-undo:${esc(s.cfg.room)}" aria-label="Undo: ${esc(status.text)}, ${esc(s.label)}">Undo</button>` : ""}</span>` : "";
  return `<div class="wsh prow" data-row="${esc(s.cfg.room)}"><div class="wr"><span class="wt"><span class="ws">${dots(st.line)}</span>${st.back ? `<span class="wlc">${dots(st.back)}</span>` : ""}</span>${again}${switchHtml(s, ui)}${done}</div></div>`;
}
function renderPurifierAll(states, ui) {
  const paused = states.filter((s) => s.paused === "off");
  if (paused.length < 2)
    return "";
  const fb = paused.filter((s) => s.stored === "fallback");
  const n = paused.length === 2 ? "both" : `all ${paused.length}`;
  const note = fb.length ? `<span class="psub">${fb.map((s) => `${dots(s.label)} goes back to Fallback (Winix Auto)`).join("; ")}</span>` : "";
  const failed = ui.status?.id === "all" && ui.status.text === NOT_SAVED;
  const label = ui.saving?.id === "all" ? "Saving…" : `Back to automatic: ${n}`;
  return `<div class="wsh pall-card"><button class="pall" data-go="pur-all:"${ui.saving?.id === "all" ? ' aria-disabled="true"' : ""}><span class="ptx"><span class="pal">${label}</span>${note}</span><span class="par" aria-hidden="true">›</span></button>${failed ? `<span class="wsl"><span class="wst">${NOT_SAVED}</span></span>` : ""}</div>`;
}
function purHomeLine(states, path, now) {
  const p = states.filter((s) => s.paused !== "no");
  if (!p.length)
    return "";
  const one = p.length === 1 ? p[0] : undefined;
  const first = Math.min(...p.map((s) => s.since ?? now));
  let text;
  let spoken;
  if (one) {
    const lead = one.paused === "resuming" ? "Resuming" : one.on ? "Paused, but on" : "Off, paused";
    text = one.paused === "resuming" ? `${one.label} resuming…` : one.on ? `${one.label} paused, but on` : `${one.label} off, paused${one.since ? ` · ${duration(now - one.since)}` : ""}`;
    spoken = `${lead}: ${one.label}${one.paused === "off" && !one.on && one.since ? `, ${durationSpoken(now - one.since)}` : ""}`;
  } else {
    const on = p.filter((s) => s.paused === "off" && s.on).length;
    text = `${p.length} purifiers off, paused since ${clock(first)}${on ? ` · ${on} on` : ""}`;
    spoken = `Off, paused: ${p.length} purifiers, since ${clock(first)}${on ? `, ${on} on` : ""}`;
  }
  const go = path ? `path:${path}${one ? `?room=${encodeURIComponent(one.cfg.room)}` : ""}` : "";
  const body = `<span class="ic"><ha-icon icon="mdi:fan-off"></ha-icon></span><span class="tx"><span class="tn">Purifiers</span><span class="ts">${dots(text)}</span></span>`;
  return go ? `<button class="tile full pline" data-go="${esc(go)}" data-key="purifiers" aria-label="${esc(`${spoken}. Opens ${one ? "its row on " : ""}the Purifiers tab`)}">${body}</button>` : `<div class="tile full pline" data-key="purifiers" role="group" aria-label="${esc(spoken)}">${body}</div>`;
}
function purArriving(search, href, arrived, cfg) {
  const room = cfg && !cfg.all ? cfg.items[0]?.room : undefined;
  return !!room && new URLSearchParams(search).get("room") === room && arrived !== href;
}
var PUR_FOCUS = [".sg.on", ".sg"];
var PUR_LIVE = '<p class="vh plive" aria-live="polite"></p>';
var purifierCss = `
  .pr { display: block; }
  .prow, .pall-card { background: var(--ha-card-background, var(--card-background-color)); border-radius: 12px; color: var(--primary-text-color); }
  /* the row is its own container: the switch stacks only when the row is narrow for its text (200 % text) */
  .prow { container: prow / inline-size; padding: 0 12px 4px; }
  @container prow (max-width: 230px) { .prow .seg2 { width: 100%; grid-template-columns: 1fr; } }
  .prow .wr { border-top: 0; }
  .prow .again { justify-self: start; }
  .pall-card { padding: 4px 12px; }
  .pall { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 56px; padding: 6px 0; border: 0; background: none;
          font: inherit; color: inherit; text-align: left; cursor: pointer; }
  .pall .ptx { display: grid; }
  .pall .pal { font-size: 16px; line-height: 22px; font-weight: 600; }
  .pall .psub { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .pall .par { color: var(--secondary-text-color); font-size: 20px; }
  .pall:focus-visible, .prow .wu:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: 8px; }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;
var purHomeCss = `
  .pline .ts { white-space: normal; overflow-wrap: break-word; }
`;

// src/model.ts
var METRICS = {
  co2: { key: "co2", label: "CO₂", unit: "ppm", level: (v) => v >= 2000 ? "warning" : v >= 1000 ? "caution" : "ok", word: () => "high" },
  pm25: { key: "pm25", label: "PM2.5", unit: "µg/m³", level: (v) => v >= 25 ? "warning" : v >= 15 ? "caution" : "ok", word: () => "high" },
  temperature: { key: "temperature", label: "Temp", unit: "°F", level: (v) => v < 64 || v > 78 ? "caution" : "ok", word: (v) => v < 64 ? "low" : "high" },
  humidity: { key: "humidity", label: "Humidity", unit: "%", level: (v) => v < 30 || v > 50 ? "caution" : "ok", word: (v) => v < 30 ? "low" : "high" },
  voc: { key: "voc", label: "VOC", unit: "", level: (v) => v >= 150 ? "caution" : "ok", word: () => "high" }
};
function readingLevel(key, v) {
  return key === "co2" || key === "pm25" || key === "voc" ? METRICS[key].level(v) : "ok";
}
var LINE_ONLY = ["humidity"];
var PRIMARY = ["co2", "pm25"];
var SECONDARY = ["temperature", "humidity", "voc"];
function validate(config) {
  const c = config;
  if (c?.layout === "history") {
    const multi = Array.isArray(c.logs) && c.logs.length && c.logs.every((l) => l && typeof l.entity === "string");
    if (!multi && (typeof c.entity !== "string" || !c.entity))
      throw new Error("home-glass-card: layout history needs `entity` or `logs` (an entity each)");
    return c;
  }
  if (c?.layout === "nav") {
    if (!Array.isArray(c.tabs) || !c.tabs.length || c.tabs.some((t) => !t || typeof t.name !== "string" || typeof t.path !== "string" || typeof t.icon !== "string"))
      throw new Error("home-glass-card: layout nav needs `tabs`, each with name, icon and path");
    return c;
  }
  if (c?.layout === "purifier") {
    return { layout: "purifier", rooms: [], hours: typeof c.hours === "number" ? c.hours : undefined, purifiers: purifierConfig(c) };
  }
  if (!c || !Array.isArray(c.rooms) || c.rooms.length === 0)
    throw new Error("home-glass-card: add at least one entry under `rooms`");
  if (c.purifiers !== undefined)
    c.purifiers = { ...purifierConfig({ all: true, items: c.purifiers?.items }), path: c.purifiers?.path };
  if (c.windows !== undefined && (!Array.isArray(c.windows.items) || c.windows.items.some((w) => !w || typeof w.id !== "string" || typeof w.entity !== "string" || typeof w.name !== "string")))
    throw new Error("home-glass-card: `windows.items` needs an id, entity and name for each window");
  for (const r of c.rooms)
    if (!r || typeof r.name !== "string")
      throw new Error("home-glass-card: every room needs a `name`");
  if (c.outdoor !== undefined && (!c.outdoor || typeof c.outdoor.level !== "string" || typeof c.outdoor.average !== "string"))
    throw new Error("home-glass-card: `outdoor` needs `level` (the level sensor) and `average` (the 30-minute average)");
  return c;
}
function watched(config) {
  const rooms = config.rooms.flatMap((r) => [...PRIMARY, ...SECONDARY, "purifier", "filter_life", "change"].map((k) => r[k]).filter((e) => !!e));
  return [
    ...rooms,
    ...config.lights?.entities ?? [],
    ...(config.system ?? []).map((w) => w.entity),
    ...[config.weather, ...actionsOf(config).map((a) => a.script)].filter((e) => !!e),
    ...(config.windows?.items ?? []).flatMap((w) => [w.entity, w.log].filter((e) => !!e)),
    ...[config.outdoor?.level, config.outdoor?.average, config.outdoor?.latest, config.outdoor?.log].filter((e) => !!e),
    ...(config.purifiers?.items ?? []).flatMap((p) => [p.fan, p.mode, p.paused, p.resume].filter((e) => !!e))
  ];
}
function actionsOf(config) {
  const sunset = config.sunset ? [{ name: "Sunset", script: config.sunset, description: "30-min fade", icon: "mdi:weather-sunset-down" }] : [];
  return [...sunset, ...(config.actions ?? []).filter((a) => a && a.name && a.script)];
}
function read(states, key, entity) {
  const m = METRICS[key];
  const s = states[entity];
  const n = s ? Number.parseFloat(s.state) : Number.NaN;
  if (!Number.isFinite(n))
    return { label: m.label, value: "–", unit: "", level: "offline", word: "" };
  const level = m.level(n);
  const unit = key === "voc" ? "" : s.attributes.unit_of_measurement ?? m.unit;
  return { label: m.label, value: String(Math.round(n)), unit, level, word: level === "ok" ? "" : m.word(n) };
}
var RANK = { ok: 0, offline: 0, caution: 1, warning: 2 };
function view(config, states) {
  return config.rooms.map((r) => {
    const pick = (keys) => keys.filter((k) => r[k]).map((k) => read(states, k, r[k]));
    const keysOf = (room) => [...PRIMARY, ...SECONDARY].filter((k) => room[k]);
    const primary = pick(PRIMARY);
    const secondary = pick(SECONDARY);
    const all = [...primary, ...secondary];
    const raises = keysOf(r).filter((k) => !LINE_ONLY.includes(k)).map((k) => all.find((x) => x.label === METRICS[k].label));
    const worst = raises.reduce((w, x) => Math.max(w, RANK[x.level]), 0);
    const g = primary.reduce((w, x) => Math.max(w, RANK[x.level]), 0);
    const header = worst ? { kind: "alert", level: worst === 2 ? "warning" : "caution" } : all.some((x) => x.level === "offline") ? { kind: "offline" } : { kind: "air", grade: ["good", "moderate", "poor"][g] };
    const spoken = all.map((x) => `${x.label} ${x.value}${x.unit ? " " + x.unit : ""}${x.word ? " " + x.word : ""}${x.level === "offline" ? " offline" : ""}`);
    const status = header.kind === "alert" ? header.level : header.kind === "offline" ? "sensor offline" : `air ${header.grade}`;
    return { name: r.name, path: r.path, header, primary, secondary, label: [r.name, status, ...spoken].join(", ") };
  });
}
var SRC = {
  hcCo2: "https://www.canada.ca/en/health-canada/services/publications/healthy-living/residential-indoor-air-quality-guidelines-carbon-dioxide.html",
  uba: "https://www.umweltbundesamt.de/en/topics/health/commissions-working-groups/german-committee-on-indoor-air-guide-values#hygienic-guide-values-for-indoor-air",
  whoAir: "https://www.who.int/publications/i/item/9789240034228",
  eu: "https://eur-lex.europa.eu/eli/dir/2024/2881/oj",
  whoHousing: "https://www.who.int/publications/i/item/9789241550376",
  hcMould: "https://www.canada.ca/en/health-canada/services/air-quality/indoor-air-contaminants/reduce-humidity-moisture-mould.html",
  sensirion: "https://sensirion.com/media/documents/02232963/6294E043/Info_Note_VOC_Index.pdf"
};
var LIMITS = {
  co2: {
    caution: { text: "Limit 1000 ppm", source: "Health Canada", url: SRC.hcCo2 },
    warning: { text: "Limit 2000 ppm", source: "Germany's UBA", url: SRC.uba }
  },
  pm25: {
    caution: { text: "Limit 15 µg/m³", source: "WHO 24-hour guideline", url: SRC.whoAir },
    warning: { text: "Limit 25 µg/m³", source: "EU daily limit", url: SRC.eu }
  },
  temperature: {},
  humidity: { caution: { text: "Limits 30–50 %", source: "Health Canada (mould)", url: SRC.hcMould } },
  voc: { caution: { text: "Limit 150", source: "Sensirion index", url: SRC.sensirion, note: "no agency limit" } }
};
function limitOf(key, level, word) {
  if (key === "temperature")
    return word === "low" ? { text: "Limit 64 °F", source: "WHO housing minimum", url: SRC.whoHousing } : { text: "Limit 78 °F", note: "comfort band, no agency limit" };
  return LIMITS[key][level] ?? { text: "" };
}
var COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
var WORDS = { N: "north", NE: "northeast", E: "east", SE: "southeast", S: "south", SW: "southwest", W: "west", NW: "northwest" };
function weatherDetails(a) {
  const num = (k) => typeof a[k] === "number" && Number.isFinite(a[k]) ? a[k] : undefined;
  const out = [];
  const ws = num("wind_speed");
  if (ws !== undefined) {
    const unit = a.wind_speed_unit ?? "";
    const b = num("wind_bearing");
    const dir = b === undefined ? "" : COMPASS[Math.round((b % 360 + 360) % 360 / 45) % 8];
    const calm = Math.round(ws) === 0;
    out.push({
      label: "Wind",
      value: calm ? "Calm" : `${Math.round(ws)} ${unit}${dir ? " " + dir : ""}`,
      spoken: calm ? "wind calm" : `wind ${Math.round(ws)} ${unit}${dir ? " from the " + WORDS[dir] : ""}`
    });
  }
  const h = num("humidity");
  if (h !== undefined)
    out.push({ label: "Humidity", value: `${Math.round(h)}%`, spoken: `humidity ${Math.round(h)} %` });
  const p = num("pressure");
  if (p !== undefined) {
    const unit = a.pressure_unit ?? "";
    const v = unit === "inHg" ? p.toFixed(2) : /hPa|mbar/.test(unit) ? String(Math.round(p)) : String(Math.round(p * 10) / 10);
    out.push({ label: "Pressure", value: `${v} ${unit}`.trim(), spoken: `pressure ${v} ${unit}` });
  }
  const uv = num("uv_index");
  if (uv !== undefined)
    out.push({ label: "UV index", value: String(Math.round(uv)), spoken: `UV index ${Math.round(uv)}` });
  return out;
}
var SEV_ORDER = { warning: 0, caution: 1, offline: 2, ok: 3 };
function problems(config, states) {
  const out = [];
  for (const r of config.rooms) {
    const changes = parseChanges(r.change ? states[r.change] : undefined);
    for (const key of [...PRIMARY, ...SECONDARY]) {
      const entity = r[key];
      if (!entity)
        continue;
      const x = read(states, key, entity);
      if (x.level === "ok" || x.level !== "offline" && LINE_ONLY.includes(key))
        continue;
      if (x.level === "offline")
        out.push({ severity: "offline", where: r.name, what: x.label, value: "no data", unit: "", path: r.path, limit: { text: "No reading from the sensor" } });
      else
        out.push({
          severity: x.level,
          where: r.name,
          what: key === "temperature" || key === "humidity" ? `${x.label} ${x.word}` : x.label,
          value: x.value,
          unit: x.unit,
          path: r.path,
          limit: limitOf(key, x.level, x.word),
          change: changes.find((c) => c.reading === key)
        });
    }
    if (r.purifier && (!states[r.purifier] || states[r.purifier].state === "unavailable"))
      out.push({ severity: "offline", where: r.name, what: "Purifier", value: "offline", unit: "", path: r.path, limit: { text: "Not reachable: check its power and Wi-Fi" } });
    if (r.filter_life) {
      const n = Number.parseFloat(states[r.filter_life]?.state ?? "");
      if (Number.isFinite(n) && n < 10)
        out.push({ severity: "caution", where: r.name, what: "Filter", value: String(Math.round(n)), unit: "% left", path: r.path, limit: { text: "Limit 10 % left", note: "time to replace it" } });
    }
  }
  return sortRows(config, out);
}
function sortRows(config, rows) {
  const order = (p) => config.rooms.findIndex((r) => r.name === p.where);
  const moved = (p) => !p.change ? 2 : p.change.dir === "down" ? 1 : 0;
  return rows.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || moved(a) - moved(b) || order(a) - order(b));
}
function withinRows(config, states) {
  const out = [];
  for (const r of config.rooms) {
    const seen = new Set;
    for (const c of parseChanges(r.change ? states[r.change] : undefined)) {
      if (seen.has(c.reading))
        continue;
      seen.add(c.reading);
      const key = c.reading;
      const entity = METRICS[key] ? r[key] : undefined;
      const x = entity ? read(states, key, entity) : undefined;
      if (x && x.level !== "ok")
        continue;
      if (!x && c.now === undefined)
        continue;
      out.push({
        severity: "ok",
        where: r.name,
        what: c.label,
        value: x ? x.value : whole(c.now),
        unit: x ? x.unit : readingUnit(c.reading, c.unit),
        path: r.path,
        limit: { text: "" },
        change: c
      });
    }
  }
  return sortRows(config, out);
}
var CONDITIONS = {
  "clear-night": "Clear",
  cloudy: "Cloudy",
  exceptional: "Exceptional",
  fog: "Fog",
  hail: "Hail",
  lightning: "Lightning",
  "lightning-rainy": "Thunderstorms",
  partlycloudy: "Partly cloudy",
  pouring: "Pouring",
  rainy: "Rain",
  snowy: "Snow",
  "snowy-rainy": "Sleet",
  sunny: "Sunny",
  windy: "Windy",
  "windy-variant": "Windy"
};
var plural = (n, word) => `${n} ${word}${n === 1 || word === "offline" ? "" : "s"}`;
function systemProblems(config, states) {
  const out = [];
  for (const w of config.system ?? []) {
    const v = Number.parseFloat(states[w.entity]?.state ?? "");
    if (!Number.isFinite(v) || v < w.caution)
      continue;
    const severity = v >= w.warning ? "warning" : "caution";
    const unit = w.unit ?? "";
    out.push({
      severity,
      where: "Home Assistant",
      what: w.name,
      value: String(Math.round(v)),
      unit,
      limit: { text: `Caution from ${w.caution}${unit.startsWith("%") ? "" : " "}${unit}, warning from ${w.warning}${unit.startsWith("%") ? "" : " "}${unit}`, note: w.note }
    });
  }
  return out.sort((a, b) => a.severity === b.severity ? 0 : a.severity === "warning" ? -1 : 1);
}
function homeView(config, states, forecastToday) {
  const all = problems(config, states);
  const system = systemProblems(config, states);
  const cap = Math.max(1, config.max_problems ?? 5);
  const shown = all.length <= cap + 1 ? all : all.slice(0, cap);
  const n = (s) => all.filter((p) => p.severity === s).length;
  const counts = ["warning", "caution", "offline"].filter((s) => n(s)).map((s) => plural(n(s), s)).join(", ");
  const worst = all[0]?.severity ?? "ok";
  const rooms = config.rooms.map((r) => ({
    name: r.name,
    path: r.path,
    temperature: r.temperature ? read(states, "temperature", r.temperature) : undefined,
    humidity: r.humidity ? read(states, "humidity", r.humidity) : undefined
  }));
  const lights = config.lights && {
    path: config.lights.path,
    on: config.lights.entities.filter((e) => states[e]?.state === "on").map((e) => states[e].attributes.friendly_name ?? e)
  };
  let weather;
  const w = config.weather ? states[config.weather] : undefined;
  if (w) {
    const t = Number(w.attributes.temperature);
    const r = (v) => v == null || !Number.isFinite(v) ? undefined : String(Math.round(v));
    weather = {
      condition: CONDITIONS[w.state] ?? w.state,
      temperature: Number.isFinite(t) ? String(Math.round(t)) : "–",
      unit: w.attributes.temperature_unit ?? "°",
      high: r(forecastToday?.temperature),
      low: r(forecastToday?.templow),
      details: weatherDetails(w.attributes)
    };
  }
  return { system, problems: all, within: withinRows(config, states), shown, more: all.length - shown.length, counts, worst, rooms, lights, weather };
}

// src/sheet.ts
var sheetCss = `
  dialog.sheet { box-sizing: border-box; width: 100%; max-width: 480px; max-height: 85vh; margin: auto auto 0; padding: 0; border: 0;
                 border-radius: 16px 16px 0 0; background: var(--card-background-color); color: var(--primary-text-color);
                 font-family: inherit; overflow: hidden; }
  dialog.sheet::backdrop { background: rgba(0,0,0,.45); }
  .sh { display: flex; flex-direction: column; max-height: 85vh; }
  .shh { display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--divider-color); }
  .shh h2:focus { outline: none; }
  .shh h2 { flex: 1; margin: 0; font-size: 17px; line-height: 24px; font-weight: 700; }
  .shx { width: auto; min-height: 44px; padding: 0 14px; border-radius: 22px; font-size: 15px; font-weight: 600; }
  .shb { overflow-y: auto; padding: 0 16px max(16px, env(safe-area-inset-bottom)); }
`;

// src/home-layout.ts
var homeCss = `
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
var icon = (name, cls = "") => `<span class="ic ${cls}"><ha-icon icon="${name}"></ha-icon></span>`;
var SECTION = {
  warning: { glyph: "▲", word: "Warning" },
  caution: { glyph: "●", word: "Caution" },
  offline: { glyph: "◌", word: "Offline" },
  ok: { glyph: "", word: "Within limits" }
};
var LEVEL_ICON = { warning: "mdi:alert", caution: "mdi:alert-circle-outline", offline: "mdi:wifi-off", ok: "mdi:air-filter" };
var plural2 = (n, w) => `${n} ${w.toLowerCase()}${n === 1 || w === "Offline" ? "" : "s"}`;
function statusPanel(v, statusGo) {
  const shown = new Set(v.shown);
  const sections = ["warning", "caution", "offline"].filter((sev) => v.problems.some((p) => p.severity === sev));
  if (v.within.length)
    sections.push("ok");
  return sections.map((sev, i) => {
    const all = sev === "ok" ? v.within : v.problems.filter((p) => p.severity === sev);
    const rows = sev === "ok" ? all : all.filter((p) => shown.has(p));
    const hidden = all.length - rows.length;
    const word = SECTION[sev].word;
    const said = changeSentence(all.filter((p) => p.change).map((p) => ({ where: p.where, change: p.change })));
    const status = said ? `<span class="strong">${word}:</span> ${esc(said)}` : `<span class="strong">${word}</span>`;
    const limits = sev !== "ok" && v.problems.length > 0;
    const text = i === 0 ? `<span class="tx grow"><span class="tn eb"><span>Air</span>${limits ? `<span class="hint">Limits ›</span>` : ""}</span><span class="ts${said ? " say" : ""}">${status}</span></span>` : `<span class="tx"><span class="ts${said ? " say" : ""}">${status}</span></span>`;
    const spokenHead = sev === "ok" ? `Air, ${word.toLowerCase()}: ${said}` : `Air ${word.toLowerCase()}: ${plural2(all.length, word)}.${said ? ` ${said}.` : ""} Show limits and sources`;
    const ic = icon(LEVEL_ICON[sev], sev === "offline" || sev === "ok" ? "" : sev);
    const head = sev === "ok" ? `<div class="ph" role="heading" aria-level="2" aria-label="${esc(spoken(spokenHead))}">${ic}${text}</div>` : `<button class="ph" data-go="sheet:limits" aria-haspopup="dialog" aria-label="${esc(spoken(spokenHead))}">${ic}${text}</button>`;
    let body = "";
    let lastWhere;
    for (const p of rows) {
      body += problemRow(p, p.where === lastWhere);
      lastWhere = p.where;
    }
    if (hidden)
      body += `<button class="pr more" data-go="${statusGo}"><span class="pw">+${hidden} more</span><span class="pk">on the Air screen</span></button>`;
    return { sev, html: `<div class="panel full ${sev}" data-key="air-${sev}">${head}${body ? `<div class="pt">${body}</div>` : ""}</div>` };
  });
}
function panels(v, statusGo, outdoor) {
  const indoor = statusPanel(v, statusGo);
  if (!outdoor?.html)
    return indoor.map((p) => p.html).join("");
  const rank = { warning: 0, caution: 1, offline: 2, ok: 3 };
  const mine = outdoor.level === "missing" ? 9 : rank[outdoor.level];
  const at = indoor.findIndex((p) => rank[p.sev] > mine);
  const parts = indoor.map((p) => p.html);
  parts.splice(at < 0 ? parts.length : at, 0, outdoor.html);
  return parts.join("");
}
function systemPanel(v) {
  return ["warning", "caution"].filter((sev) => v.system.some((p) => p.severity === sev)).map((sev) => {
    const rows = v.system.filter((p) => p.severity === sev);
    const word = SECTION[sev].word;
    const head = `<div class="ph" role="heading" aria-level="2" aria-label="${esc(`Home Assistant ${word.toLowerCase()}: ${plural2(rows.length, word)}`)}">${icon(sev === "warning" ? "mdi:alert" : "mdi:alert-circle-outline", sev)}<span class="tx grow"><span class="tn eb"><span>Home Assistant</span></span><span class="ts"><span class="strong">${word}</span></span></span></div>`;
    const body = rows.map((p) => {
      const label = `${word}: ${p.what} ${p.value}${p.unit}${p.limit.note ? `. ${p.limit.note}` : ""}`;
      return `<div class="pr" role="text" aria-label="${esc(label)}"><span class="pw">${esc(p.what)}</span><span class="pk">${esc(p.limit.note ?? "")}</span><span class="pv">${esc(p.value)}${p.unit ? `<small>${esc(p.unit)}</small>` : ""}</span></div>`;
    }).join("");
    return `<div class="panel full ${sev}" data-key="system-${sev}">${head}<div class="pt">${body}</div></div>`;
  }).join("");
}
function rowLabel(p) {
  const line = p.change ? `, ${changeSpoken(p.change)}` : "";
  return spoken(`${SECTION[p.severity].word}: ${p.where}, ${p.what} ${p.value}${p.unit ? " " + p.unit : ""}${line}`);
}
function problemRow(p, sameWhere) {
  const line = p.change ? `<span class="pc">${esc(changeLine(p.change))}</span>` : "";
  return `<button class="pr" data-go="${p.path ? "path:" + p.path : ""}" aria-label="${esc(rowLabel(p))}"><span class="pw">${sameWhere ? "" : esc(p.where)}</span><span class="pk">${chem(p.what)}</span><span class="pv">${esc(p.value)}${p.unit ? `<small>${esc(p.unit)}</small>` : ""}</span>${line}</button>`;
}
function renderSheet(v, statusGo = "", outdoor = []) {
  let body = "";
  let lastSec;
  const rank = { warning: 0, caution: 1, offline: 2, ok: 3 };
  const all = [...v.problems, ...outdoor].map((p, i) => ({ p, i })).sort((a, b) => rank[a.p.severity] - rank[b.p.severity] || a.i - b.i).map((x) => x.p);
  for (const p of all) {
    if (p.severity === "ok")
      continue;
    if (p.severity !== lastSec) {
      body += `<h3 class="shs ${p.severity}"><span class="gl" aria-hidden="true">${SECTION[p.severity].glyph}</span>${SECTION[p.severity].word}</h3>`;
      lastSec = p.severity;
    }
    const l = p.limit;
    const tail = l.note ? `<span class="shn">, ${esc(l.note)}</span>` : "";
    const line = l.url && l.source ? `<a class="src" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer"><span class="shl">${esc(l.text)} · <span class="sn">${esc(l.source)}</span>${tail}</span><span class="ar" aria-hidden="true">↗</span><span class="vh"> (opens in a new window)</span></a>` : `<div class="shl nolink">${esc([l.text, l.source ?? "", l.note ?? ""].filter(Boolean).join(" · "))}</div>`;
    body += `<div class="shi"><div class="shp"><b>${esc(p.where)}</b> · ${chem(p.what)} <span class="v">${esc(p.value)}${p.unit ? " " + esc(p.unit) : ""}</span></div>${line}</div>`;
  }
  return `<div class="sh"><div class="shh"><h2 id="sh-t" tabindex="-1">Limits crossed</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb">${body}${statusGo ? `<button class="sha" data-go="${statusGo}">Open the Air screen<span aria-hidden="true">›</span></button>` : ""}</div></div>`;
}
var flagged = (r) => !!r && (r.level === "caution" || r.level === "warning");
function roomsBlock(v) {
  return `<div class="rooms full" data-key="rooms">${v.rooms.map((r) => {
    const t = r.temperature;
    const h = r.humidity;
    const label = [r.name, t && `${t.value} ${t.unit}${t.word ? " " + t.word : ""}`, h && `humidity ${h.value} %${h.word ? " " + h.word : ""}`].filter(Boolean).join(", ");
    return `<button class="rc" data-go="${r.path ? "path:" + r.path : ""}" aria-label="${esc(label)}"><span class="rn">${esc(r.name)}</span><span class="rh${flagged(h) ? " flag" : ""}">${h ? `${esc(h.value)}% humidity` : ""}</span><span class="rt${flagged(t) ? " flag" : ""}">${t ? `${esc(t.value)}<small>${esc(t.unit)}</small>` : ""}</span></button>`;
  }).join("")}</div>`;
}
var tile = (go, ic, name, state, label, cls = "") => `<button class="tile ${cls}" data-go="${go}" aria-label="${esc(label)}">${icon(ic)}<span class="tx"><span class="tn">${esc(name)}</span><span class="ts">${state}</span></span></button>`;
function renderHome(v, config, activity = "", windows, outdoor, purifiers = "") {
  const statusGo = config.status_path ? "path:" + config.status_path : "";
  let tiles = purifiers + (windows?.open ? windows.html : "");
  if (v.lights) {
    const n = v.lights.on.length;
    tiles += tile(v.lights.path ? "path:" + v.lights.path : "", n ? "mdi:lightbulb-group" : "mdi:lightbulb-group-off-outline", "Lights", n ? `${n} on` : "All off", n ? `Lights: ${n} on, ${v.lights.on.join(", ")}` : "Lights: all off", n ? "on" : "");
  }
  if (windows && !windows.open)
    tiles += windows.html;
  for (const a of actionsOf(config))
    tiles += tile("run:" + a.script, a.icon ?? "mdi:play-circle-outline", a.name, esc(a.description ?? ""), `${a.name}${a.description ? ": " + a.description : ""}`);
  if (activity)
    tiles += `<div class="full">${activity}</div>`;
  if (v.weather && config.weather) {
    const w = v.weather;
    const hl = w.high && w.low ? ` <span class="sub">H ${esc(w.high)}° L ${esc(w.low)}°</span>` : "";
    const label = [`Weather: ${w.temperature} ${w.unit}, ${w.condition}`, w.high && w.low ? `high ${w.high}, low ${w.low}` : "", ...w.details.map((d) => d.spoken)].filter(Boolean).join(", ");
    const grid = w.details.length ? `<span class="wg">${w.details.map((d) => `<span class="wd"><span class="wl">${esc(d.label)}</span><span class="wv">${esc(d.value)}</span></span>`).join("")}</span>` : "";
    tiles += `<button class="tile wx full" data-go="more-info:${config.weather}" aria-label="${esc(label)}"><span class="wh">${icon("mdi:weather-partly-cloudy")}<span class="tx"><span class="tn">Weather</span><span class="ts">${esc(w.temperature)}${esc(w.unit)} ${esc(w.condition)}${hl}</span></span></span>${grid}</button>`;
  }
  return `<div class="home">${panels(v, statusGo, outdoor)}${systemPanel(v)}${roomsBlock(v)}${tiles}</div>`;
}

// src/nav.ts
var navCss = `
  :host { display: block; }
  /* Pinned to the screen like an iOS tab bar: scrolling never moves it (HA's sticky footer alone rides up with the
     content at the end of a view). The in-flow spacer keeps the footer's height, so the last cards can scroll
     clear of the bar. Nothing between the footer and the page creates a containing block (HA 2026.12). */
  .slot { height: 58px; }
  .pin { position: fixed; left: 0; right: 0; z-index: 5; display: flex; justify-content: center; padding: 0 16px;
         bottom: max(8px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))); pointer-events: none; }
  .pin .bar { pointer-events: auto; width: 100%; max-width: 600px; box-sizing: border-box; }
  .bar { display: flex; gap: 8px; align-items: stretch; }
  .bar .tabbar { flex: 1; min-width: 0; }
  .tabbar { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 2px; padding: 4px; border-radius: 24px;
            background: color-mix(in srgb, var(--card-background-color, #fff) 86%, transparent);
            -webkit-backdrop-filter: blur(20px) saturate(1.4); backdrop-filter: blur(20px) saturate(1.4);
            border: 1px solid var(--divider-color); box-shadow: var(--ha-box-shadow-l, 0 4px 14px rgba(0,0,0,.16)); }
  .bar.compact { justify-content: center; }
  .bar.compact .tabbar { flex: 0 1 auto; grid-template-columns: repeat(var(--n), 88px); }
  .tab ha-icon { display: block; }
  .tab { display: grid; justify-items: center; align-content: center; gap: 2px; min-height: 48px; padding: 3px 2px; border-radius: 20px;
         color: var(--secondary-text-color); text-decoration: none; --mdc-icon-size: 24px; -webkit-tap-highlight-color: transparent; min-width: 0; }
  .tl { font-size: 11px; line-height: 13px; font-weight: 500; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
  .tab[aria-current="page"] { color: var(--primary-text-color); background: rgba(var(--rgb-primary-text-color, 95,99,104), .12); }
  .tab[aria-current="page"] .tl { font-weight: 700; }
  .tab:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  @media (prefers-contrast: more) { .tabbar { background: var(--card-background-color); } .tab[aria-current="page"] { outline: 2px solid currentColor; outline-offset: -2px; } }
`;
function activeTab(tabs, pathname) {
  let best = -1;
  let len = -1;
  tabs.forEach((t, i) => {
    for (const p of [t.path, ...t.match ?? []]) {
      const hit = pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/");
      if (hit && p.length > len) {
        best = i;
        len = p.length;
      }
    }
  });
  return best;
}
function renderNav(tabs, pathname, label = "Sections") {
  const cur = activeTab(tabs, pathname);
  return `<div class="slot" aria-hidden="true"></div><div class="pin"><div class="bar${tabs.length <= 3 ? " compact" : ""}"><nav class="tabbar" aria-label="${esc(label)}" style="--n:${tabs.length}">${tabs.map((t, i) => {
    const on = i === cur;
    return `<a class="tab" href="${esc(t.path)}" data-go="path:${esc(t.path)}"${on ? ' aria-current="page"' : ""}><ha-icon icon="${esc(on ? t.active_icon ?? t.icon : t.icon)}" aria-hidden="true"></ha-icon><span class="tl">${esc(t.name)}</span></a>`;
  }).join("")}</nav></div></div>`;
}
var HIDE_TABS_CSS = `div:not(.edit-mode) > .header .toolbar > ha-tab-group { visibility: hidden; }`;
function findHuiRoot(el) {
  let n = el;
  while (n) {
    const r = n.getRootNode();
    if (!(r instanceof ShadowRoot))
      return;
    if (r.host.localName === "hui-root")
      return r.host;
    n = r.host;
  }
  return;
}
var users = 0;
function hideTabs(el) {
  users++;
  const sr = findHuiRoot(el)?.shadowRoot;
  if (sr && !sr.getElementById("hgc-hide-tabs")) {
    const st = document.createElement("style");
    st.id = "hgc-hide-tabs";
    st.textContent = HIDE_TABS_CSS;
    sr.appendChild(st);
  }
}
function releaseTabs(el) {
  users = Math.max(0, users - 1);
  const sr = findHuiRoot(el)?.shadowRoot;
  requestAnimationFrame(() => {
    if (!users)
      sr?.getElementById("hgc-hide-tabs")?.remove();
  });
}

// src/windows.ts
var sec = (x) => typeof x === "number" ? x * 1000 : undefined;
function parseWinRows(rows) {
  const out = [];
  let before;
  for (const r of rows) {
    if (r.s === before)
      continue;
    before = r.s;
    let v;
    try {
      v = JSON.parse(r.s);
    } catch {
      continue;
    }
    if (v.t !== "win" || v.to !== "open" && v.to !== "closed")
      continue;
    const str = (k) => typeof v[k] === "string" ? v[k] : "";
    out.push({ to: v.to, how: str("how") || "now", by: str("by"), who: str("who"), name: str("name"), nb: sec(v.nb), of: sec(v.of), at: sec(v.at) ?? (r.lc ?? r.lu ?? 0) * 1000, atS: typeof v.at === "number" ? v.at : undefined, raw: r.s });
  }
  return out.sort((a, b) => a.at - b.at);
}
var same = (a, b) => a !== undefined && Math.abs(a - b) < 1;
function standing(rows) {
  const undone = new Set;
  for (const u of rows) {
    if (u.how !== "undo")
      continue;
    const r = rows.find((x) => x !== u && x.how !== "undo" && same(u.of, x.at));
    if (r)
      undone.add(r);
  }
  return rows.filter((r) => r.how !== "undo" && !undone.has(r));
}
var rowsWritten = (fix) => fix === "closed_now" ? 2 : 1;
var CLOCK_MARGIN = 30000;
var rowsBefore = (rows) => rows.map((r) => r.raw);
function undoTargets(rows, since, want, before) {
  const had = new Set(before);
  const mine = standing(rows).filter((r) => !had.has(r.raw) && r.at >= since - CLOCK_MARGIN).reverse().slice(0, want);
  if (mine.length < want || mine.some((r) => r.atS === undefined))
    return;
  return mine.map((r) => r.atS);
}
function whoText(r, me = "") {
  if (r.by === "apple_home")
    return "Apple Home";
  if (r.by === "user")
    return r.who && me && r.who === me ? "You in Home Assistant" : r.who ? `${r.who} in Home Assistant` : "Home Assistant";
  if (r.by === "automation")
    return r.name ? `Automation: ${r.name}` : "An automation";
  if (r.by === "script")
    return r.name ? `Script: ${r.name}` : "A script";
  if (r.by === "contact")
    return "Contact sensor";
  return "Home Assistant";
}
function when(ms, now) {
  const d = new Date(ms), n = new Date(now);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86400000);
  if (diff === 0)
    return clock(ms);
  if (diff === 1)
    return `yesterday ${clock(ms)}`;
  return `${d.toLocaleDateString([], { weekday: "short" })} ${clock(ms)}`;
}
function windowState(cfg, helper, rows, now, me = "") {
  const st = standing(rows);
  const last = st[st.length - 1];
  const state = helper === "on" ? "open" : helper === "off" ? "closed" : "unknown";
  const k = st.length - 1;
  const lastOpen = [...st].reverse().find((r) => r.to === "open");
  const s = { cfg, state, exact: true, line: "", last };
  if (state === "open" && lastOpen && (!last || last === lastOpen || last.to === "open")) {
    const found = lastOpen.how === "found";
    s.since = found && lastOpen.of !== undefined ? lastOpen.of : lastOpen.at;
    s.exact = !found;
    s.line = !found ? `Opened ${when(lastOpen.at, now)} · ${whoText(lastOpen, me)}` : lastOpen.of !== undefined ? `Open since before ${when(lastOpen.of, now)} · ${whoText(lastOpen, me)}` : `Found open ${when(lastOpen.at, now)} · ${lastOpen.nb !== undefined ? `opened after ${when(lastOpen.nb, now)}, time not known` : "opening time not known"}`;
  } else if (state === "closed" && last && last.to === "closed") {
    const prev = [...st.slice(0, k)].reverse().find((r) => r.to === "open");
    if (last.how === "found")
      s.line = last.of !== undefined ? `Closed since before ${when(last.of, now)}` : `Found closed ${when(last.at, now)}, closing time not known`;
    else if (prev) {
      const span = last.at - (prev.how === "found" && prev.of !== undefined ? prev.of : prev.at);
      s.line = prev.how === "found" && span < 60000 ? `Closed ${when(last.at, now)}, had been open, time not known` : `Closed ${when(last.at, now)}, after ${prev.how === "found" ? "at least " : ""}${duration(span)}`;
    } else
      s.line = `Closed ${when(last.at, now)}`;
  }
  return s;
}
function stateText(s, now) {
  if (s.state === "unknown")
    return "Not known";
  if (s.state === "closed")
    return "Closed";
  if (s.since === undefined)
    return "Open";
  if (now - s.since >= 24 * 3600000)
    return `Open since ${when(s.since, now)}`;
  return `Open for ${s.exact ? "" : "at least "}${duration(now - s.since)}`;
}
var spokenDur = (s, now) => s.since === undefined ? "" : now - s.since >= 24 * 3600000 ? ` since ${when(s.since, now)}` : ` for ${s.exact ? "" : "at least "}${durationSpoken(now - s.since)}`;
var short = (s, now) => s.since === undefined ? "" : now - s.since >= 24 * 3600000 ? ` since ${when(s.since, now)}` : ` for ${s.exact ? "" : "at least "}${duration(now - s.since)}`;
var NUM = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
function tileText(states, now) {
  const open = states.filter((s) => s.state === "open");
  const unknown = states.filter((s) => s.state === "unknown");
  if (states.length && unknown.length === states.length)
    return { text: "Not known", spoken: "Windows: not known", open: false };
  const tail = unknown.length ? ` · ${unknown.map((s) => s.cfg.name).join(", ")} not known` : "";
  const spokenTail = unknown.length ? `. ${unknown.map((s) => s.cfg.name).join(", ")} not known` : "";
  if (!open.length)
    return { text: `All closed${tail}`, spoken: `Windows: all closed${spokenTail}`, open: false };
  if (open.length > 2 && open.length === states.length) {
    const longest = open.reduce((a, b) => (a.since ?? now) <= (b.since ?? now) ? a : b);
    return { text: `All ${NUM[open.length] ?? open.length} open, the longest${short(longest, now)}`, spoken: `Windows: all ${NUM[open.length] ?? open.length} open, the longest${spokenDur(longest, now)}`, open: true };
  }
  const text = open.map((s) => `${s.cfg.name} open${short(s, now)}`).join(" · ") + tail;
  const spoken = "Windows: " + open.map((s) => `${s.cfg.name} open${spokenDur(s, now)}`).join(", ") + spokenTail;
  return { text, spoken, open: true };
}
function renderWindowsTile(t) {
  return `<button class="tile${t.open ? " full" : ""}" data-go="sheet:windows" aria-label="${esc(t.spoken)}"><span class="ic"><ha-icon icon="${t.open ? "mdi:window-open" : "mdi:window-closed"}"></ha-icon></span><span class="tx"><span class="tn">Windows</span><span class="ts">${dots2(t.text)}</span></span></button>`;
}
var NB2 = " ";
var dots2 = (x) => esc(x).replace(/ · /g, `${NB2}· `).replace(/(\d) (min|h|s|AM|PM)\b/g, `$1${NB2}$2`);
var voice = (s) => `${s.cfg.label ?? s.cfg.name}`;
function switchHtml2(s, ui) {
  const busy = ui.saving?.id === s.cfg.id;
  const part = (to, word) => {
    const on = s.state === to;
    const saving = busy && ui.saving.to === to;
    return `<button class="sg${on ? " on" : ""}" data-go="win-set:${esc(s.cfg.id)}:${to}"${on ? ' aria-pressed="true"' : ' aria-pressed="false"'}${saving ? ' aria-disabled="true"' : ""}><span class="ck" aria-hidden="true">${on ? "✓" : ""}</span>${saving ? "Saving…" : word}</button>`;
  };
  return `<span class="seg2" role="group" aria-label="${esc(voice(s))}">${part("closed", "Closed")}${part("open", "Open")}</span>`;
}
function fixChoices(s) {
  return s.state === "open" ? [
    { fix: "found_closed", text: "It's closed", sub: "Found closed; since when not known" },
    { fix: "already_open", text: "It was already open before the last change" }
  ] : [
    { fix: "found_open", text: "It's open", sub: "Found open; since when not known" },
    { fix: "closed_now", text: "It was open, and I closed it just now" },
    { fix: "already_closed", text: "It was already closed before the last change" }
  ];
}
function renderWindowsSheet(states, ui, now) {
  const rows = states.map((s) => {
    const st = ui.status?.id === s.cfg.id ? ui.status : undefined;
    const status = st ? `<span class="wsl"><span class="wst">${dots2(st.text)}</span>${st.kind === "saved" && st.ofs?.length ? `<button class="wu" data-go="win-undo:${esc(s.cfg.id)}" aria-label="Undo: ${esc(st.text)}">Undo</button>` : ""}</span>` : "";
    return `<div class="wr" data-win="${esc(s.cfg.id)}"><span class="wt"><span class="wn">${dots2(s.cfg.label ?? s.cfg.name)}</span><span class="ws">${dots2(stateText(s, now))}</span>${s.line ? `<span class="wlc">${dots2(s.line)}</span>` : ""}</span>${switchHtml2(s, ui)}${status}</div>`;
  }).join("");
  const under = ui.over ? ' aria-hidden="true" inert' : "";
  return `<div class="sh wsh${ui.over ? " covered" : ""}"><div class="shh"${under}><h2 id="sh-t" tabindex="-1">Windows</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb"${under}><p class="wnote">A record only: nothing moves the window. Tap when you open or close one.</p>${rows}<button class="flink" data-go="win-fix:open">Something not right? Fix the record<span aria-hidden="true"> ›</span></button></div>${ui.over ? overHtml(states, ui.over, now) : ""}</div>`;
}
var WIN_LIVE = '<p class="vh wlive" aria-live="polite"></p>';
function overHtml(states, o, now) {
  const row = (go, text, sub) => `<button class="oc" data-go="${esc(go)}"><span class="ocn">${dots2(text)}</span>${sub ? `<span class="ocs">${dots2(sub)}</span>` : ""}</button>`;
  let body;
  let back;
  if (o.step === "pick") {
    back = `<button class="back" data-go="win-fix:close">‹ Windows</button>`;
    body = `<p class="slq">Which window?</p>${states.map((s) => row(`win-fix:pick:${s.cfg.id}`, s.cfg.label ?? s.cfg.name, `Recorded: ${stateText(s, now).replace(/^Open/, "open").replace(/^Closed/, "closed").replace(/^Not known/, "not known")}`)).join("")}`;
  } else {
    const s = states.find((x) => x.cfg.id === o.id);
    back = `<button class="back" data-go="win-fix:back">‹ Back</button>`;
    body = `<p class="slq"><b>${dots2(s.cfg.label ?? s.cfg.name)}</b><br>Recorded ${s.state === "open" ? "open" : "closed"}. What did you find?</p>${fixChoices(s).map((c) => row(`win-fix:do:${s.cfg.id}:${c.fix}`, c.text, c.sub)).join("")}`;
  }
  return `<div class="ovl" data-go="win-fix:close"></div><div class="slide" role="dialog" aria-modal="true" aria-labelledby="sl-t"><div class="grab" aria-hidden="true"></div><div class="slh">${back}<h3 id="sl-t" tabindex="-1">Fix the record</h3><span aria-hidden="true"></span></div><div class="slb">${body}</div></div>`;
}
function fixAnnounce(s, fix) {
  const n = s.cfg.label ?? s.cfg.name;
  const m = {
    found_open: ["Recorded: found open", `Recorded: ${n} found open, opening time not known`],
    found_closed: ["Recorded: found closed", `Recorded: ${n} found closed, closing time not known`],
    closed_now: ["Recorded: found open, closed now", `Recorded: ${n} found open and closed now`],
    already_open: ["Recorded: already open before the last change", `Recorded: ${n} was already open before the last change`],
    already_closed: ["Recorded: already closed before the last change", `Recorded: ${n} was already closed before the last change`]
  };
  const [status, announce] = m[fix] ?? ["Recorded", `Recorded: ${n}`];
  return { status, announce };
}
var windowsCss = `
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

// src/outdoor.ts
var OUT_WORDS = {
  caution: { word: "Caution", what: "PM2.5 above 15, the WHO 24-hour guideline value", limit: 15 },
  warning: { word: "Warning", what: "PM2.5 above 25, the EU daily limit value", limit: 25 }
};
var WORDS2 = OUT_WORDS;
var GONE_AFTER = 5 * 60000;
var UNIT = "µg/m³";
var SPOKEN_UNIT = "micrograms per cubic metre";
var r0 = (x) => String(Math.round(x));
var NB3 = " ";
var nb = (html) => html.replace(/ · /g, `${NB3}· `).replace(/(\d) (AM|PM|min|h)\b/g, `$1${NB3}$2`);
var sayOut = (t) => t.replace(/PM2\.5/g, "PM 2.5").replace(/30-min\b/g, "30-minute").replace(/\b1 min\b/g, "1 minute").replace(/(\d) min\b/g, "$1 minutes").replace(/\b1 h\b/g, "1 hour").replace(/(\d) h\b/g, "$1 hours");
var num = (x) => typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(+x) ? +x : undefined;
function levelSince(rows, level) {
  const at = level === "warning" ? ["warning"] : ["caution", "warning"];
  let since;
  for (const r of rows) {
    let e;
    try {
      e = JSON.parse(r.s);
    } catch {
      continue;
    }
    if (e?.t !== "lvl" || typeof e.to !== "string")
      continue;
    const t = typeof e.at === "number" ? e.at * 1000 : (r.lc ?? r.lu ?? 0) * 1000;
    if (at.includes(e.to))
      since ??= t;
    else
      since = undefined;
  }
  return since;
}
function missingSince(rows) {
  let last;
  for (const r of rows) {
    let e;
    try {
      e = JSON.parse(r.s);
    } catch {
      continue;
    }
    if (e?.t !== "lvl" || typeof e.to !== "string")
      continue;
    last = e.to === "missing" && typeof e.last === "number" ? e.last * 1000 : undefined;
  }
  return last;
}
function outdoorView(config, states, log, windows, now = Date.now(), goneSince) {
  const c = config.outdoor;
  if (!c)
    return;
  const lv = states[c.level];
  const level = lv?.state;
  if (lv === undefined || level === "unavailable") {
    const since = lv ? Date.parse(lv.last_changed ?? "") : goneSince;
    if (since === undefined || Number.isNaN(since) || now - since < GONE_AFTER)
      return;
    return { name: c.name ?? "Outside air", level: "missing", gone: true, last: lv ? since : undefined, windows, source: c.source };
  }
  if (level !== "caution" && level !== "warning" && level !== "missing")
    return;
  const pm = config.rooms.filter((r) => r.pm25).map((r) => ({ where: r.name, value: num(states[r.pm25]?.state) }));
  const known = pm.every((x) => x.value !== undefined) ? pm.sort((x, y) => y.value - x.value) : [];
  const top = known.length && known.every((x) => readingLevel("pm25", x.value) === "ok") ? known[0] : undefined;
  return {
    name: c.name ?? "Outside air",
    level,
    avg: level === "missing" ? undefined : num(states[c.average]?.state),
    latest: level === "missing" || !c.latest ? undefined : num(states[c.latest]?.state),
    since: level === "missing" ? undefined : levelSince(log, level),
    last: level === "missing" ? missingSince(log) : undefined,
    inside: top,
    windows,
    source: c.source
  };
}
function winRow(s, now) {
  const name = s.cfg.name;
  if (s.state === "unknown")
    return `<button class="pr" data-go="sheet:windows" aria-label="${esc(`${name} window, record not known. Opens the window buttons`)}"><span class="pw">${esc(name)}</span><span class="pk">Window record not known</span><span class="pv"></span></button>`;
  const st = stateText(s, now);
  const how = s.last?.how === "found" && s.last.to === "open" ? `found open ${clock(s.last.at)}` : s.since !== undefined ? `opened ${clock(s.since)}` : "";
  const line = [st, how].filter(Boolean).join(" · ");
  const label = sayOut(`${name} window, recorded ${st.charAt(0).toLowerCase() + st.slice(1)}${how ? `, ${how}` : ""}. Opens the window buttons`);
  return `<button class="pr" data-go="sheet:windows" aria-label="${esc(label)}"><span class="pw">${esc(name)}</span><span class="pk">Window recorded open</span><span class="pv"></span><span class="pc">${nb(esc(line))}</span></button>`;
}
function outsideLine(o, limit, word) {
  const since = o.since === undefined ? "" : o.avg !== undefined && o.avg < limit ? `at ${word} since ${clock(o.since)}` : `average above ${limit} since ${clock(o.since)}`;
  return [o.latest !== undefined ? `latest ${r0(o.latest)}` : "", since].filter(Boolean).join(" · ");
}
function outdoorPanel(o, now) {
  const open = (o.windows ?? []).filter((s) => s.state === "open" || s.state === "unknown");
  const winHtml = o.windows === undefined ? "" : open.length ? open.map((s) => winRow(s, now)).join("") : `<button class="pr" data-go="sheet:windows" aria-label="Windows, all recorded closed. Opens the window buttons"><span class="pw">Windows</span><span class="pk">All recorded closed</span><span class="pv"></span></button>`;
  if (o.level === "missing") {
    const since = o.last !== undefined ? ` since ${clock(o.last)}` : "";
    const what = o.gone ? "Outdoor level not known" : "Outdoor reading missing";
    const head = `<div class="ph" role="heading" aria-level="2" aria-label="${esc(`${what}${since}: ${o.name}.`)}"><span class="ic"><ha-icon icon="${o.gone ? "mdi:help-circle-outline" : "mdi:wifi-off"}"></ha-icon></span><span class="tx grow"><span class="tn">${esc(o.name)}</span><span class="ts say"><span class="strong">${what}</span>${nb(esc(since))}</span></span></div>`;
    return `<div class="panel full offline out" data-key="outdoor">${head}${winHtml ? `<div class="pt">${winHtml}</div>` : ""}</div>`;
  }
  const w = WORDS2[o.level];
  const avg = o.avg !== undefined ? r0(o.avg) : "";
  const winSpoken = o.windows === undefined ? "" : open.length ? open.map((s) => `${s.cfg.name} window ${s.state === "unknown" ? "record not known" : "recorded open"}`).join(". ") + "." : "Windows all recorded closed.";
  const headSpoken = sayOut(`${w.word}: ${o.name}. ${w.what}${avg ? `, 30-minute average ${avg} ${SPOKEN_UNIT}` : ""}.${winSpoken ? ` ${winSpoken}` : ""} Show limits and sources.`);
  const ic = o.level === "warning" ? "mdi:alert" : "mdi:alert-circle-outline";
  const head = `<button class="ph" data-go="sheet:limits" aria-haspopup="dialog" aria-label="${esc(headSpoken)}"><span class="ic ${o.level}"><ha-icon icon="${ic}"></ha-icon></span><span class="tx grow ohd"><span class="tn">${esc(o.name)}</span><span class="hint ohint">Limits ›</span><span class="ts say"><span class="strong">${w.word}:</span> ${chem(w.what)}</span></span></button>`;
  const sub = outsideLine(o, w.limit, w.word);
  const outSpoken = sayOut(`${w.word}: Outside, PM2.5 30-minute average ${avg || "not known"}${sub ? `, ${sub.replace(/ · /g, ", ")}` : ""}`);
  const outside = `<div class="pr" role="text" aria-label="${esc(outSpoken)}"><span class="pw">Outside</span><span class="pk">${chem("PM2.5, 30-min average")}</span><span class="pv">${esc(avg || "–")}${avg ? `<small>${UNIT}</small>` : ""}</span>${sub ? `<span class="pc">${nb(esc(sub))}</span>` : ""}</div>`;
  const inside = o.inside ? `<div class="pr" role="text" aria-label="${esc(`Inside, PM 2.5 within limits, ${r0(o.inside.value)} ${SPOKEN_UNIT}, highest ${o.inside.where}`)}"><span class="pw">Inside</span><span class="pk">${chem("PM2.5 within limits")}</span><span class="pv">${r0(o.inside.value)}<small>${UNIT}</small></span><span class="pc">highest: ${esc(o.inside.where)}</span></div>` : "";
  return `<div class="panel full ${o.level} out" data-key="outdoor">${head}<div class="pt">${outside}${winHtml}${inside}</div></div>`;
}
var SRC_WHO = "https://www.who.int/publications/i/item/9789240034228";
var SRC_EU = "https://eur-lex.europa.eu/eli/dir/2024/2881/oj";
function outdoorProblem(o) {
  if (o.level === "missing")
    return;
  const note = [o.level === "warning" ? "Directive 2024/2881, from 2030" : "", "applied here to a 30-minute average", o.source ? `reading: ${o.source}` : ""].filter(Boolean).join("; ");
  return {
    severity: o.level,
    where: "Outside",
    what: "PM2.5, 30-min average",
    value: o.avg !== undefined ? r0(o.avg) : "–",
    unit: o.avg !== undefined ? UNIT : "",
    limit: o.level === "warning" ? { text: "Limit 25 µg/m³", source: "EU daily limit", url: SRC_EU, note } : { text: "Limit 15 µg/m³", source: "WHO 24-hour guideline", url: SRC_WHO, note }
  };
}
var outdoorCss = `
  .panel.out { container: outp / inline-size; }
  .out .ohd { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; }
  .out .ohd .tn { grid-column: 1; grid-row: 1; white-space: normal; }
  .out .ohint { grid-column: 2; grid-row: 1; font-size: 14px; line-height: 20px; white-space: nowrap; }
  .out .ohd .ts { grid-column: 1 / -1; grid-row: 2; }
  .out .tx.grow > .tn { white-space: normal; }
  @container outp (max-width: 300px) {
    .out .ohint { grid-column: 1 / -1; grid-row: 3; }
    .out .pt { display: block; }
    .out .pr { display: grid; grid-template-columns: minmax(0, 1fr); padding: 6px 0; }
    .out .pr + .pr { border-top: 1px solid var(--divider-color); }
    .out .pw, .out .pk, .out .pv { white-space: normal; overflow-wrap: anywhere; }
    .out .pv:empty { display: none; }
    .out .pc { grid-column: 1; width: auto; min-width: 0; }
  }
`;

// src/history.ts
var BLIP_MS = 60000;
var RESTORE_MS = 15 * 60000;
function stretches(out, windowStart) {
  let cur;
  let before;
  for (const e of out) {
    if (e.kind !== "chg")
      continue;
    if (cur && cur.state === e.from && cur.start !== undefined)
      e.stretch = { start: cur.start, breaks: cur.breaks };
    const gap = before ? e.time - before.leftAt : Infinity;
    const resumes = !!before && before.left.to === e.from && e.to === before.state && (gap <= BLIP_MS || e.from === "Offline" && gap <= RESTORE_MS);
    const left = cur;
    if (resumes) {
      before.left.blip = "out";
      e.blip = "back";
      cur = { state: e.to, start: before.start, breaks: [...before.breaks, { state: e.from, at: before.leftAt, until: e.time }] };
    } else {
      const dated = windowStart === undefined || e.time > windowStart + 1000;
      cur = { state: e.to, start: dated ? e.time : undefined, breaks: [] };
    }
    before = left ? { ...left, leftAt: e.time, left: e } : undefined;
  }
}
function parseEntries(rows, source, opts = {}) {
  const out = [];
  let before;
  for (const r of rows) {
    if (r.s === before)
      continue;
    before = r.s;
    const time = (r.lc ?? r.lu ?? 0) * 1000;
    let v;
    try {
      v = JSON.parse(r.s);
    } catch {
      continue;
    }
    const str = (k) => typeof v[k] === "string" ? v[k] : "";
    const level = (k) => {
      const x = v[k];
      if (typeof x === "number")
        return `${Math.round(x)}%`;
      if (x === "off" || x === "offline" || x === "on")
        return x[0].toUpperCase() + x.slice(1);
      return typeof x === "string" ? x : "";
    };
    const raw = r.s;
    if (v.t === "cmd" && str("req"))
      out.push({ kind: "cmd", time, req: str("req"), why: str("why"), by: str("by"), d: v, source, raw });
    else if (v.t === "chg" && level("to")) {
      const c = { kind: "chg", time, from: level("from"), to: level("to"), why: str("why"), source, d: v, raw };
      if (typeof v.src === "string")
        Object.assign(c, { src: v.src, who: str("who"), name: str("name"), scene: str("scene") });
      const ss = v.opt === 1 || v.state_source === "optimistic" ? "optimistic" : v.state_source === "poll" ? "poll" : undefined;
      if (ss)
        c.ss = ss;
      if (v.paused === 1 && c.to !== "Off" && c.to !== "Offline")
        c.whilePaused = true;
      out.push(c);
    } else if (v.t === "plan" && str("req"))
      out.push({ kind: "plan", time, req: str("req"), why: str("why"), by: str("by"), d: v, source, raw });
    else if (v.t === "obs" && str("what") && typeof v.from === "number" && typeof v.to === "number") {
      const since = typeof v.since === "number" ? v.since * 1000 : undefined;
      const also = Array.isArray(v.also) ? v.also.filter((x) => typeof x === "string") : [];
      const end = typeof v.at === "number" ? v.at * 1000 : undefined;
      out.push({ kind: "obs", time, what: str("what"), dir: str("dir") === "down" ? "down" : "up", from: v.from, to: v.to, since, end, also, source, raw });
    } else if (v.t === "trc" && str("cid"))
      out.push({ kind: "trc", time, cid: str("cid"), d: v, source, raw });
    else if (v.t === "conf" && level("to"))
      out.push({ kind: "conf", time, to: level("to"), d: v, source, raw });
    else if (v.t === "nudge")
      out.push({ kind: "nudge", time, why: str("why"), min: typeof v.min === "number" ? v.min : undefined, since: typeof v.since === "number" ? v.since * 1000 : undefined, avg: typeof v.avg === "number" ? v.avg : undefined, source, raw });
    else if (v.t === "lvl" && str("to"))
      out.push({ kind: "lvl", time, from: str("from"), to: str("to"), avg: typeof v.avg === "number" ? v.avg : undefined, last: typeof v.last === "number" ? v.last * 1000 : undefined, source, raw });
    else if (v.t === "win" && (v.to === "open" || v.to === "closed")) {
      const ms = (k) => typeof v[k] === "number" ? v[k] * 1000 : undefined;
      out.push({ kind: "win", time, to: v.to, how: str("how") || "now", by: str("by"), who: str("who"), name: str("name"), nb: ms("nb"), of: ms("of"), at: ms("at") ?? time, source, raw });
    } else if (v.t === "mode" && str("to"))
      out.push({
        kind: "mode",
        time,
        from: str("from"),
        to: str("to"),
        why: str("why"),
        by: str("by"),
        who: str("who"),
        name: str("name"),
        of: typeof v.of === "number" ? v.of * 1000 : undefined,
        ofCid: str("of_cid") || undefined,
        at: typeof v.at === "number" ? v.at * 1000 : time,
        cid: str("cid") || undefined,
        ok: typeof v.ok === "number" ? v.ok : undefined,
        source,
        raw
      });
    else if (v.t === "start" && v.v && typeof v.v === "object") {
      const ver = Object.fromEntries(Object.entries(v.v).filter((x) => typeof x[1] === "string"));
      out.push({ kind: "start", time, by: str("by"), v: ver, source, raw });
    }
  }
  out.sort((a, b) => a.time - b.time);
  if (opts.durations)
    stretches(out, opts.windowStart);
  return out;
}
function fulfils(e, to) {
  const w = askText(e).toLowerCase();
  if (e.req === "off")
    return to === "Off";
  if (w.includes("plasmawave off"))
    return !to.includes("PlasmaWave") && to !== "Off" && to !== "Offline";
  if (w.endsWith("auto") || w.includes("(auto)"))
    return to.startsWith("Auto");
  const speed = ["sleep", "low", "medium", "high", "turbo"].find((x) => w.split(/[^a-z]+/).includes(x));
  return !!speed && new RegExp(`\\b${speed}\\b`, "i").test(to);
}
var ECHO_MS = 2000;
var NO_ECHO = new Set(["air_control"]);
function isEcho(c, cmd) {
  if (c.ss)
    return c.ss === "optimistic";
  if (cmd?.by && NO_ECHO.has(cmd.by))
    return false;
  return c.src === "" && !!cmd && c.time >= cmd.time && c.time - cmd.time <= ECHO_MS;
}
function pairEntries(entries, now, windowMs = 360000) {
  const used = new Set;
  const items = [];
  let prev;
  const cmdsOf = new Map;
  for (const e of entries)
    if (e.kind === "cmd")
      cmdsOf.set(e.source ?? "", [...cmdsOf.get(e.source ?? "") ?? [], e]);
  for (const list of cmdsOf.values())
    list.sort((a, b) => a.time - b.time);
  const verdict = (item) => {
    const e = item.entry;
    const sends = [e, ...item.repeats];
    const last = sends[sends.length - 1];
    const cmds = cmdsOf.get(e.source ?? "") ?? [];
    const next = cmds.find((x) => x.time > last.time && !sends.includes(x));
    const end = Math.min(last.time + windowMs, next ? next.time : Infinity);
    for (const c of [...item.between, ...item.result ? [item.result] : [], ...item.conf ? [item.conf] : []])
      used.delete(c);
    const echo = (c) => cmds.some((x) => isEcho(c, x));
    const inWindow = (c) => c.source === e.source && !used.has(c) && c.time >= e.time && (c.time < end || !next && c.time <= end);
    const seen = entries.filter((c) => c.kind === "chg" && inWindow(c));
    const conf = entries.find((c) => c.kind === "conf" && inWindow(c) && fulfils(e, c.to));
    const report = seen.find((c) => fulfils(e, c.to) && !echo(c));
    const byConf = !!conf && (!report || conf.time < report.time);
    const result = byConf ? [...seen].reverse().find((c) => c.time <= conf.time && fulfils(e, c.to)) : report;
    const confirmed = byConf ? conf : undefined;
    const doneAt = confirmed ? confirmed.time : result?.time;
    const between = doneAt !== undefined ? seen.filter((c) => c.time <= doneAt && c !== result) : seen;
    for (const c of [...between, ...result ? [result] : [], ...confirmed ? [confirmed] : []])
      used.add(c);
    Object.assign(item, {
      result,
      between,
      conf: confirmed,
      status: report || confirmed ? "applied" : now < end ? "waiting" : seen.some((c) => !echo(c)) ? "not-applied" : "not-confirmed"
    });
  };
  for (const e of entries) {
    if (e.kind !== "cmd")
      continue;
    const lastSend = prev ? prev.repeats[prev.repeats.length - 1] ?? prev.entry : undefined;
    if (prev && lastSend && prev.entry.source === e.source && prev.entry.by === e.by && askText(prev.entry) === askText(e) && e.time - lastSend.time <= windowMs) {
      prev.repeats.push(e);
      used.add(e);
      verdict(prev);
      continue;
    }
    const mine = (c) => c.source === e.source && !used.has(c);
    const plans = entries.filter((p) => p.kind === "plan" && mine(p) && !p.d?.held && askText(p) === askText(e) && Math.abs(p.time - e.time) <= 120000);
    for (const p of plans)
      used.add(p);
    const item = { kind: "cmd", entry: e, result: undefined, plans, between: [], repeats: [], status: "waiting" };
    verdict(item);
    items.push(item);
    prev = item;
  }
  for (const e of entries)
    if (e.kind === "chg" && !used.has(e))
      items.push({ kind: "chg", entry: e });
  for (const e of entries)
    if (e.kind === "plan" && !used.has(e))
      items.push({ kind: "plan", entry: e });
  for (const e of entries)
    if (e.kind === "obs")
      items.push({ kind: "obs", entry: e });
  items.push(...winItems(entries));
  for (const e of entries)
    if (e.kind === "lvl")
      items.push({ kind: "lvl", entry: e });
  const undos = entries.filter((e) => e.kind === "mode" && e.why === "undo");
  for (const e of entries)
    if (e.kind === "mode" && e.why !== "undo")
      items.push({ kind: "mode", entry: e, undone: undos.find((u) => u.source === e.source && (!!u.ofCid && u.ofCid === e.cid || u.of !== undefined && Math.abs(u.of - e.at) < 1)) });
  for (const e of entries)
    if (e.kind === "nudge") {
      const o = e.since === undefined ? undefined : entries.find((w) => w.kind === "win" && w.source === e.source && w.to === "open" && (Math.abs(w.at - e.since) < 1 || w.of !== undefined && Math.abs(w.of - e.since) < 1));
      items.push({ kind: "nudge", entry: e, found: o?.kind === "win" && o.how === "found" });
    }
  const folded = new Set;
  const near = (m, by, before, after) => items.find((c) => c.kind === "cmd" && !folded.has(c) && c.entry.by === by && c.entry.source === m.source && !!m.cid && c.entry.d?.cid === m.cid) ?? items.find((c) => c.kind === "cmd" && !folded.has(c) && c.entry.by === by && c.entry.why !== "again" && c.entry.source === m.source && (!m.cid || !c.entry.d?.cid) && c.entry.time >= m.time - before && c.entry.time <= m.time + after);
  for (const m of items) {
    if (m.kind !== "mode")
      continue;
    const e = m.entry;
    if (e.why === "pause" || e.why === "resume" || e.why === "not_resumed") {
      const c = e.why === "pause" ? near(e, "purifier_pause", 5000, 120000) : near(e, "purifier_resume", e.why === "resume" ? 240000 : 600000, 5000);
      if (c) {
        const note = describe(c).note;
        m.applied = e.why === "not_resumed" ? "" : e.why === "resume" ? e.ok === 0 ? "no report from the purifier in 3 min; restored anyway" : note ? `on in Auto, ${note}` : "turning on" : note;
        folded.add(c);
      }
    }
    const u = m.undone;
    if (u) {
      const c = e.why === "pause" ? near(u, "purifier_resume", 240000, 5000) : near(u, "purifier_pause", 5000, 120000);
      if (c)
        folded.add(c);
    }
  }
  return items.filter((i) => !folded.has(i)).sort((a, b) => itemTime(b) - itemTime(a));
}
function winItems(entries) {
  const out = [];
  const bySource = new Map;
  for (const e of entries)
    if (e.kind === "win")
      bySource.set(e.source ?? "", [...bySource.get(e.source ?? "") ?? [], e]);
  for (const rows of bySource.values()) {
    rows.sort((a, b) => a.at - b.at);
    const undone = new Map;
    for (const u of rows) {
      if (u.how !== "undo" || u.of === undefined)
        continue;
      const r = rows.find((x) => x !== u && x.how !== "undo" && Math.abs(x.at - u.of) < 1);
      if (r)
        undone.set(r, u);
    }
    let open;
    for (const r of rows) {
      if (r.how === "undo") {
        const r0 = [...undone].find(([, u]) => u === r)?.[0];
        out.push({ kind: "win", entry: r, ...r0 ? { undone: r0 } : {} });
        continue;
      }
      if (undone.has(r))
        continue;
      out.push({ kind: "win", entry: r, ...r.to === "closed" && open ? { opened: open } : {} });
      open = r.to === "open" ? r : undefined;
    }
  }
  return out;
}
var itemTime = (i) => i.kind === "cmd" ? i.conf?.time ?? i.result?.time ?? i.entry.time : i.entry.time;
var ME = "";
function setMe(name) {
  ME = name;
}
var cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;
var ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
function relative(ms, now) {
  const m = Math.floor((now - ms) / 60000);
  if (m < 1)
    return "Just now";
  if (m < 60)
    return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24)
    return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "Yesterday" : `${d} days ago`;
}
function day(ms, now) {
  const d = new Date(ms);
  const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((midnight(new Date(now)) - midnight(d)) / 86400000);
  if (diff === 0)
    return "Today";
  if (diff === 1)
    return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}
function parseActivity(s) {
  const parts = s.split(" · ");
  if (parts.length !== 2)
    return;
  const PW = " + PlasmaWave";
  const pw = parts[0].endsWith(PW);
  return { mode: pw ? parts[0].slice(0, -PW.length) : parts[0], pw, speed: parts[1] };
}
function arrow(a, b) {
  const S = " speed";
  return a.endsWith(S) && b.endsWith(S) ? `${a.slice(0, -S.length)} → ${b}` : `${a} → ${b}`;
}
function diffActivity(from, to) {
  if (!from || from === to)
    return to;
  if (to === "Off")
    return "Turned off";
  if (to === "Offline")
    return "Went offline";
  if (from === "Off")
    return `Turned on · ${to}`;
  if (from === "Offline")
    return `Back online · ${to}`;
  const a = parseActivity(from);
  const b = parseActivity(to);
  if (!a || !b)
    return `${from} → ${to}`;
  const pw = a.pw !== b.pw ? `PlasmaWave ${b.pw ? "on" : "off"}` : "";
  const mode = a.mode !== b.mode;
  const speed = a.speed !== b.speed;
  const m = (x) => pw ? x.mode : `${x.mode}${x.pw ? " + PlasmaWave" : ""}`;
  let core = "";
  if (mode && speed)
    core = `${m(a)} · ${arrow(a.speed, `${m(b)} · ${b.speed}`)}`;
  else if (mode)
    core = `${m(a)} → ${m(b)}`;
  else if (speed)
    core = arrow(a.speed, b.speed);
  return [core, pw].filter(Boolean).join(" · ") || to;
}
function causeOf(c) {
  if (c.src === undefined)
    return classifyCause(c.why);
  const scene = c.scene && !["Off", "Offline"].includes(c.to) ? `Scene ${c.scene} · ` : "";
  const who = c.who && ME && c.who === ME ? "You" : c.who || "Someone";
  const base = {
    user: { kind: "person", label: who, text: `${who} in Home Assistant` },
    automation: { kind: "automation", label: "Automation", text: `Automation: ${c.name}` },
    script: { kind: "automation", label: "Script", text: `Script: ${c.name}` },
    ha: { kind: "automation", label: "Home Assistant", text: "Home Assistant" },
    outside: { kind: "outside", label: "Outside Home Assistant", text: "Hue app, Apple Home or Siri" },
    winix_auto: { kind: "auto", label: "Winix Auto", text: "Winix Auto (odor)" },
    winix_unit: { kind: "unit", label: "Winix app or unit", text: "Winix app or unit" },
    offline: { kind: "connection", label: "Connection", text: "Power or connection lost" },
    online: { kind: "connection", label: "Connection", text: c.to === "100%" ? "Power restored (bulbs come back at full brightness)" : "" },
    "": { kind: "none", label: "", text: "" }
  };
  const k = base[c.src] ?? { kind: "other", label: "", text: cap(c.src) };
  return scene ? { ...k, text: scene + k.text } : k;
}
function classifyCause(why) {
  const w = why.trim();
  let m;
  if (!w)
    return { kind: "none", label: "", text: "" };
  if (/^Winix Auto(?: \(.+\))?$/.test(w))
    return { kind: "auto", label: "Winix Auto", text: w };
  if (/^Winix app or unit( buttons)?$/.test(w) || /^switched off \(Winix app or unit\)$/.test(w))
    return { kind: "unit", label: "Winix app or unit", text: "Winix app or unit" };
  if (m = w.match(/^(.+) in Home Assistant$/)) {
    const who = ME && m[1] === ME ? "You" : m[1];
    return { kind: "person", label: who, text: `${who} in Home Assistant` };
  }
  if (m = w.match(/^went offline \((.+)\)$/))
    return { kind: "connection", label: "Connection", text: cap(m[1]) };
  if (w === "reconnected")
    return { kind: "connection", label: "Connection", text: "" };
  return { kind: "other", label: "", text: cap(w) };
}
var REQ = { off: "Turn off", auto: "Auto", medium: "Medium", high: "High", turbo: "Turbo", plasmawave_off: "PlasmaWave off", clear: "Clear alert" };
var REF = { EU: "EU limit", WHO: "WHO", "WHO-IT3": "WHO interim target", "AQHI+": "Canada AQHI+" };
var WHY = {
  pause: "Off, paused",
  again: "Turn it off again (paused)",
  resume: "Back to automatic",
  fan_off: "Was switched off; purifiers are kept on",
  plasmawave: "PlasmaWave is always kept off",
  night_cap: "Night: bedrooms stay quiet",
  sensor_offline: "Room sensor offline",
  alert: "PM2.5 alert active (1-hour mean)",
  normal: "Back to normal",
  odor: "Smell in a dark room",
  odor_clear: "Smell cleared",
  odor_cap: "Smell in a dark room: 45 min limit",
  watchdog: "Air control stopped responding"
};
var TAKEOVER = "Fallback";
function heldText(d) {
  const until = typeof d.until === "number" ? clock(d.until * 1000) : "";
  if (d.held === "person")
    return until ? `a person's change, held until ${until}` : "a person's change";
  if (d.held === "budget")
    return until ? `hourly limit, until ${until}` : "hourly limit";
  if (d.held === "spacing")
    return "too soon after the last change";
  if (d.held === "unavailable")
    return "purifier offline";
  if (d.held === "waiting")
    return "waiting for the purifier's report";
  return "";
}
var BY = { pm25_auto: "Purifier speed", air_control: "Air control", watchdog: "Air control watchdog", purifier_pause: "Purifiers tab", purifier_resume: "Purifiers tab" };
var num2 = (x) => typeof x === "number" ? Math.abs(x) >= 10 ? String(Math.round(x)) : String(Math.round(x * 10) / 10) : "";
function askText(e) {
  const d = e.d ?? {};
  if (e.req === "notify")
    return `Notify: ${d.tier ?? "alert"} (${[d.lvl, d.all ? "everyone" : ""].filter(Boolean).join(", ")})`;
  const w = REQ[e.req] ?? e.req;
  return d.on ? `Turn on · ${w}` : w;
}
function reasonText(e) {
  const d = e.d ?? {};
  const vocN = typeof d.voc === "number" ? Math.round(d.voc) : undefined;
  if (e.why === "voc_burst")
    return `VOC burst · ${vocN ?? "?"}${typeof d.base === "number" ? ` (usual ${Math.round(d.base)})` : ""}`;
  if (e.why === "voc_clear")
    return ["VOC back to usual", vocN !== undefined ? `VOC ${vocN}` : ""].filter(Boolean).join(" · ");
  if (e.why === "voc_vent")
    return "VOC still high after 45 min: air the room";
  if (e.why === "odor" || e.why === "odor_clear" || e.why === "odor_cap") {
    const odor = d.odor === 3 ? "Winix odor Poor" : d.odor === 2 ? "Winix odor Fair" : vocN !== undefined ? `VOC ${vocN}` : "";
    return [WHY[e.why], odor].filter(Boolean).join(" · ");
  }
  if (WHY[e.why])
    return WHY[e.why];
  if (typeof d.pm === "number") {
    const head = d.avg === "1h" ? `PM2.5 1-hour mean ${num2(d.pm)} µg/m³` : `PM2.5 ${num2(d.pm)} µg/m³`;
    if (typeof d.lim !== "number")
      return head;
    const ref = typeof d.ref === "string" ? `${REF[d.ref] ?? d.ref} ` : "";
    return `${head} ${`${d.op === "lt" ? "<" : "≥"} ${ref}${d.lim}`.replace(/ /g, " ")}`;
  }
  return cap(e.why);
}
function byText(e) {
  const mode = e.d?.mode === "shadow" ? ", shadow mode" : "";
  return (BY[e.by] ?? e.by) + mode;
}
function stateName(from, to) {
  const a = parseActivity(from);
  const b = parseActivity(to);
  if (!a)
    return from.replace(/ · /g, ", ");
  const whole = `${a.mode}, ${a.speed}`;
  if (!b)
    return whole;
  const mode = a.mode !== b.mode;
  const speed = a.speed !== b.speed;
  if (mode && speed)
    return whole;
  if (mode)
    return a.mode;
  if (speed)
    return a.speed.replace(/ speed$/, "");
  return a.pw !== b.pw ? `PlasmaWave ${a.pw ? "on" : "off"}` : whole;
}
function previousState(c) {
  const s = c?.stretch;
  if (!c || !s || c.blip === "out" || c.time - s.start < 60000)
    return;
  return { name: stateName(c.from, c.to), start: s.start, end: c.time, breaks: s.breaks };
}
var wasText = (w) => `Was ${w.name} for ${duration(w.end - w.start)}`;
var wasSpoken = (w) => `Was ${w.name} for ${durationSpoken(w.end - w.start)}`;
var firstChange = (i) => [...i.between, ...i.result ? [i.result] : []].find((c) => !c.blip);
function cmdWas(e, c) {
  const w = previousState(c);
  const a = c ? parseActivity(c.from) : undefined;
  if (!w || !a)
    return w;
  const ask = askText(e).toLowerCase();
  if (ask.endsWith("auto"))
    return { ...w, name: a.mode };
  if (ask.includes("plasmawave off"))
    return { ...w, name: `PlasmaWave ${a.pw ? "on" : "off"}` };
  if (["sleep", "low", "medium", "high", "turbo"].some((x) => ask.split(/[^a-z]+/).includes(x)))
    return { ...w, name: a.speed.replace(/ speed$/, "") };
  return w;
}
var obsWhat = (o) => o.dir === "down" ? backDown(readingLabel(o.what)) : rose(readingLabel(o.what));
var obsDetail = (o) => o.dir === "down" ? downLine(o.from, o.to, readingUnit(o.what), o.since, o.end ?? o.time) : obsLine(o.from, o.to, readingUnit(o.what), o.since, o.also);
var CONTROL = { active: "Air control", shadow: "Purifier speed", fallback: "Fallback (Winix Auto)", off: "off" };
function describe(i) {
  if (i.kind === "mode") {
    const e = i.entry;
    const what = i.undone ? e.why === "pause" ? "Paused and undone" : "Back to automatic and undone" : e.why === "pause" ? "Off, paused" : e.why === "resume" ? `Back to automatic: ${CONTROL[e.to] ?? e.to}` : e.why === "not_resumed" ? "Back to automatic didn't finish" : `Automatic control: ${CONTROL[e.to] ?? e.to} (was ${CONTROL[e.from] ?? e.from})`;
    return { tone: "normal", flag: "", what, cause: { kind: e.by === "user" ? "person" : "other", label: "", text: [e.by === "automation" && e.name === "purifier_paused_reminder" ? "From the reminder" : winWho(e), e.why === "elsewhere" ? "pause ended" : e.why === "not_resumed" ? "still off, paused" : "", i.applied].filter(Boolean).join(" · ") }, by: "", note: "", time: e.time, source: e.source };
  }
  if (i.kind === "lvl") {
    const e = i.entry;
    const what = e.to === "caution" || e.to === "warning" ? `${OUT_WORDS[e.to].word}: ${OUT_WORDS[e.to].what}` : e.to === "missing" ? `Outdoor reading missing${e.last !== undefined ? ` since ${clock(e.last)}` : ""}` : "Back within limits";
    return { tone: "normal", flag: "", what, cause: { kind: "other", label: "", text: e.avg !== undefined && e.to !== "missing" ? `30-min average ${Math.round(e.avg)}` : "" }, by: "", note: "", time: e.time, source: e.source };
  }
  if (i.kind === "nudge") {
    const why = { smoky: `Outdoor ${OUT_WORDS.warning.what}${i.entry.avg !== undefined ? ` · 30-min average ${Math.round(i.entry.avg)}` : ""}`, cold: "Cold outside", cool: "Cool outside", dry: "Dry air inside" };
    const e = i.entry;
    const open = e.since !== undefined ? ` ${i.found ? "at least " : ""}${duration(e.time - e.since)}` : e.min ? ` ${duration(e.min * 60000)} or more` : "";
    if (e.why === "paused")
      return { tone: "normal", flag: "", what: `Reminder sent: Purifier off, paused${e.since !== undefined ? ` ${duration(e.time - e.since)}` : ""}`, cause: { kind: "other", label: "", text: "" }, by: "", note: "", time: e.time, source: e.source };
    return { tone: "normal", flag: "", what: `Reminder sent: Window open${open}`, cause: { kind: "other", label: "", text: why[e.why] ?? "" }, by: "", note: "", time: e.time, source: e.source };
  }
  if (i.kind === "win") {
    const w = winWords(i);
    return { tone: "normal", flag: "", what: w.what, cause: { kind: w.person ? "person" : "other", label: "", text: w.sub }, by: "", note: "", time: i.entry.time, source: i.entry.source };
  }
  if (i.kind === "run") {
    const r = runText(i);
    return { tone: "normal", flag: "", what: r.what, cause: { ...causeOf(i.entry), text: `${causeOf(i.entry).text} · ${r.count}` }, by: "", note: "", time: i.entry.time, source: i.entry.source };
  }
  if (i.kind === "obs") {
    const o = i.entry;
    const lvl = o.dir === "up" ? readingLevel(o.what, o.to) : undefined;
    const flag = lvl === "warning" ? "Warning" : lvl === "caution" ? "Caution" : lvl === "ok" ? "Within limits" : "";
    const level = lvl === "warning" || lvl === "caution" ? lvl : undefined;
    return { tone: "normal", flag, what: obsWhat(o), cause: { kind: "reading", label: "Air", text: obsDetail(o) }, by: "", note: "", time: o.time, source: o.source, ...level ? { level } : {} };
  }
  if (i.kind === "plan") {
    const p = i.entry;
    const shadow = p.d?.mode === "shadow" || /shadow/i.test(p.by);
    const held = heldText(p.d ?? {});
    return { tone: "plan", flag: "Not sent", what: askText(p), cause: { kind: "plan", label: "Plan", text: [reasonText(p), held].filter(Boolean).join(" · ") }, by: byText(p), note: "", time: p.time, source: p.source, ...shadow ? { tag: "Shadow mode" } : {} };
  }
  if (i.kind === "chg") {
    const c = i.entry;
    if (c.whilePaused)
      return { tone: "normal", flag: "", what: `On while paused: ${c.to}`, cause: { kind: "outside", label: "", text: "Winix app or unit" }, by: "", note: "", time: c.time, source: c.source };
    return { tone: "normal", flag: "", what: diffActivity(c.from, c.to), cause: causeOf(c), by: "", note: "", was: previousState(c), time: c.time, source: c.source };
  }
  const c = i.entry;
  const cause = { kind: "automation", label: "Automation", text: reasonText(c) };
  const what = askText(c);
  const by = byText(c);
  if (i.status === "applied") {
    const done = i.conf?.time ?? i.result.time;
    const s = Math.round((done - c.time) / 1000);
    const tries = 1 + i.repeats.filter((r) => r.time <= done).length;
    const note = tries >= 2 ? `applied on the ${ordinal(tries)} try` : s > 90 ? `applied in ${duration(done - c.time)}` : s >= 1 ? `applied in ${s} s` : "applied";
    const takeover = c.by === "watchdog";
    return { tone: "normal", flag: takeover ? TAKEOVER : "", what, cause, by, note, was: cmdWas(c, firstChange(i)), time: done, source: c.source, ...takeover ? { level: "caution" } : {} };
  }
  if (i.status === "waiting")
    return { tone: "waiting", flag: "Waiting", what, cause, by, note: "", time: c.time, source: c.source };
  if (i.status === "not-confirmed")
    return { tone: "unconfirmed", flag: "Not confirmed", what, cause, by, note: "", time: c.time, source: c.source };
  return { tone: "alert", flag: "Not applied", what, cause, by, note: "", time: c.time, source: c.source };
}
function winWords(i) {
  const e = i.entry;
  const who = winWho(i.undone ?? e);
  const person = e.by === "user";
  if (i.undone)
    return { what: "Recorded by mistake: Window", sub: `Recorded and undone · ${who}`, person };
  if (e.how === "undo")
    return { what: "Window: a record undone", sub: who, person };
  if (e.how === "found" && e.of !== undefined)
    return { what: `Window already ${e.to} before ${clock(e.of)}`, sub: who, person };
  if (e.how === "found")
    return e.to === "open" ? { what: "Window found open", sub: [e.nb !== undefined ? `Opened after ${clock(e.nb)}, time not known` : "Opening time not known", who].join(" · "), person } : { what: "Window found closed", sub: ["Closing time not known", who].join(" · "), person };
  if (e.to === "open")
    return { what: "Window opened", sub: who, person };
  const o = i.opened;
  const atLeast = !!o && o.how === "found";
  const from = o ? o.how === "found" && o.of !== undefined ? o.of : o.at : undefined;
  if (from !== undefined && atLeast && e.at - from < 60000)
    return { what: "Window closed · had been open, time not known", sub: who, person };
  return { what: from !== undefined ? `Window closed · open ${atLeast ? "at least " : ""}${duration(e.at - from)}` : "Window closed", sub: who, person };
}
function winWho(e) {
  if (e.by === "apple_home")
    return "Apple Home";
  if (e.by === "user")
    return e.who ? ME && e.who === ME ? "You in Home Assistant" : `${e.who} in Home Assistant` : "Home Assistant";
  if (e.by === "automation")
    return e.name ? `Automation: ${e.name}` : "An automation";
  if (e.by === "script")
    return e.name ? `Script: ${e.name}` : "A script";
  if (e.by === "contact")
    return "Contact sensor";
  return "Home Assistant";
}
var isProblem = (i, r = describe(i), m = NO_META) => r.tone === "alert" || isTakeover(i) || i.kind === "chg" && i.entry.to === "Offline" && tierOf(i, m, r) === "prominent";
var isTakeover = (i) => i.kind === "cmd" && i.entry.by === "watchdog" && i.status === "applied";
function backInCharge(p, items) {
  const t = items.filter((i) => i.entry.source === p.entry.source && (i.kind === "cmd" || i.kind === "plan") && i.entry.by === "air_control" && i.entry.time > p.entry.time).map((i) => i.entry.time);
  return t.length ? Math.min(...t) : undefined;
}
function openProblem(items, now, hours = 24, metaOf = noMeta) {
  const t = (i) => describe(i).time;
  const rank = (p) => describe(p).tone === "alert" ? 0 : isTakeover(p) ? 1 : 2;
  let worst;
  for (const p of items) {
    if (now - t(p) > hours * 3600000)
      break;
    if (!isProblem(p, describe(p), metaOf(p)))
      continue;
    const later = items.filter((i) => i.entry.source === p.entry.source && t(i) > t(p));
    const offline = p.kind === "chg";
    const fixed = isTakeover(p) ? backInCharge(p, items) !== undefined : later.some((i) => offline ? i.kind === "chg" : i.kind === "cmd" && i.status === "applied");
    if (!fixed && (!worst || rank(p) < rank(worst)))
      worst = p;
  }
  return worst;
}
var NO_META = { room: "", device: "", type: "" };
var noMeta = () => NO_META;
var placeOf = (m, withRoom = true) => [m.device, withRoom ? m.room : ""].filter(Boolean).join(" · ");
var metaFor = (i, m) => i.kind === "obs" ? { ...m, device: "Air", type: "air" } : m;
var isShown = (i) => !(i.kind === "plan" && i.entry.d?.held === "satisfied");
function summary(items, now, metaOf = noMeta) {
  const i = items.find(isShown);
  if (!i)
    return "No changes recorded yet";
  const r = describe(i);
  const head = r.flag ? `${r.flag}: ${r.what}` : r.what;
  return [placeOf(metaFor(i, metaOf(i))), head, r.cause.text, relative(r.time, now)].filter(Boolean).join(". ").replace(/ → /g, " to ");
}
var historyCss = `
  .hb { display: flex; align-items: center; gap: 12px; padding: 12px; min-height: 64px; width: 100%; box-sizing: border-box; border-radius: 12px;
        background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); font: inherit; text-align: left;
        border: 0; cursor: pointer; }
  .hb.ro { cursor: default; }
  .hb:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .hb .ic { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center;
            background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); color: var(--secondary-text-color); --mdc-icon-size: 22px; }
  .hb.on .ic { background: rgba(var(--rgb-primary-color, 3,169,244), .15); color: var(--primary-color); }
  .hb.alert .ic { background: rgba(var(--rgb-error-color, 219,68,55), .15); color: var(--error-color); }
  .hb.caution .ic { background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--ha-card-background, var(--card-background-color))); color: var(--hgc-caution-glyph, #b26b00); }
  .hb .tx { display: grid; min-width: 0; flex: 1; }
  .hb .r1 { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .hb .tn { font-size: 14px; line-height: 20px; font-weight: 600; }
  .hb .tm { font-size: 13px; line-height: 20px; color: var(--secondary-text-color); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .chev { color: var(--secondary-text-color); --mdc-icon-size: 20px; flex: none; }
  .hb .chev { margin-right: -4px; }
  .hb .one { font-size: 16px; line-height: 22px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* the second line wraps, never cut ("Air control stopped responding" in full) */
  .hb .sub { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .hb .sub2 { display: flex; min-width: 0; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .hb .sub2 .why { flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hb .sub2 .when { flex: none; white-space: nowrap; }
  .hb .sub2.alert .why { color: var(--primary-text-color); font-weight: 600; } /* red text fails contrast: the red icon carries the colour */
  .what { font-weight: 500; }
  .rm { color: var(--primary-text-color); font-weight: 500; }
  .plan .what { font-weight: 400; color: var(--secondary-text-color); }
  .lead { font-weight: 700; color: var(--primary-text-color); }
  .lead.alert { color: var(--primary-text-color); } /* "Not applied:" in red fails contrast at 17 px (3.97:1 dark); the red marker carries it */
  /* squint test: what didn't happen is a quiet annotation (still said in words); what happened stands out */
  .ev.note .evb { padding-top: 4px; padding-bottom: 4px; min-height: 44px; }
  .ev.note .mk { grid-row: 1 / span 2; width: 14px; height: 14px; margin: 4px 9px 0; border: 1.5px dashed var(--secondary-text-color);
                 background: var(--ha-card-background, var(--card-background-color)); opacity: .8; }
  .ev.note .w, .ev.note .what, .ev.note .lead, .ev.note .tm { font-size: 14px; line-height: 20px; font-weight: 400; color: var(--secondary-text-color); }
  .ev.note .top { align-items: center; }
  .ev.note .c { font-size: 13px; line-height: 18px; color: var(--secondary-text-color); }
  .ev.note .chev { --mdc-icon-size: 18px; opacity: .7; }
  .pill { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 8px; border: 1px solid var(--divider-color);
          font-size: 12px; line-height: 16px; font-weight: 500; color: var(--secondary-text-color); vertical-align: 1px; white-space: nowrap; }
  /* the timeline: day bands, then one row per event on a rail of device icons */
  .hl { background: var(--ha-card-background, var(--card-background-color)); border-radius: 12px; padding: 0 0 4px; color: var(--primary-text-color); overflow: hidden; }
  .hl h3 { font-size: 14px; line-height: 20px; font-weight: 700; margin: 0; padding: 10px 16px; color: var(--secondary-text-color);
           background: rgba(var(--rgb-primary-text-color, 95,99,104), .06); }
  .hl ol { list-style: none; margin: 0; padding: 4px 0; }
  .ev { position: relative; }
  .ev::before { content: ""; position: absolute; left: 31px; top: 0; bottom: 0; width: 2px; background: var(--divider-color); }
  .ev:first-child::before { top: 24px; }
  .ev:last-child::before { bottom: calc(100% - 24px); }
  .ev:only-child::before { display: none; }
  .evb { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; column-gap: 12px; align-items: start; width: 100%; box-sizing: border-box;
         padding: 8px 12px 8px 16px; min-height: 48px; border: 0; background: none; color: inherit; font: inherit; text-align: left; }
  button.evb { cursor: pointer; }
  button.evb:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .mk { grid-row: 1 / span 3; position: relative; z-index: 1; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; box-sizing: border-box;
        background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color); color: var(--secondary-text-color); --mdc-icon-size: 18px; }
  .ev.alert .mk { border-color: var(--error-color); color: var(--error-color); }
  .ev.plan .mk { border-style: dashed; }
  .ev .top { grid-column: 2; display: flex; justify-content: space-between; align-items: baseline; gap: 8px; min-width: 0; }
  .ev .pl { font-size: 14px; line-height: 20px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ev .tm { flex: none; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ev .w { grid-column: 2; font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .ev .w .what { font-weight: 400; } /* one bold line per row: the device; the change reads as its state */
  .ev.plan .w .what { color: var(--secondary-text-color); }
  .ev .c, .ev .b { grid-column: 2; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  /* tiers (option C): prominent rows lead with their level and stand out; quiet rows recede into annotations */
  .ev.prom .w { font-size: 17px; line-height: 24px; }
  .ev.prom .w .what { font-weight: 600; }
  .ev.prom .lead { font-weight: 700; }
  .ev.prom.air .c { font-size: 16px; line-height: 22px; color: var(--primary-text-color); } /* the numbers */
  .ev.prom.caution .mk, .ev.prom.warning .mk { width: 36px; height: 36px; margin-left: -2px; border: 0; --mdc-icon-size: 22px; }
  /* Home's Caution / Warning marker, opaque so the rail doesn't show through; light-mode amber darkened for 3:1 */
  .ev.prom.caution .mk { background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--ha-card-background, var(--card-background-color)));
                         color: var(--hgc-caution-glyph, #b26b00); }
  .ev.prom.warning .mk { background: color-mix(in srgb, var(--error-color, #db4437) 16%, var(--ha-card-background, var(--card-background-color)));
                         color: var(--error-color); }
  :host(.dark) { --hgc-caution-glyph: var(--warning-color, #ffa600); }
  /* the rail repeats the word, from the marker down (the row's top padding keeps the plain rail) */
  .ev.prom.caution::before { background: linear-gradient(var(--divider-color) 8px, var(--hgc-caution-glyph, #b26b00) 8px); }
  .ev.prom.warning::before { background: linear-gradient(var(--divider-color) 8px, var(--error-color) 8px); }
  .ev.quiet .evb { padding-top: 4px; padding-bottom: 4px; min-height: 44px; align-content: center; }
  .ev.quiet .mk { grid-row: 1 / span 2; width: 10px; height: 10px; margin: 5px 11px 0; border: 0; border-radius: 50%; background: var(--secondary-text-color); }
  .ev.quiet .top { align-items: baseline; }
  .ev.quiet .w, .ev.quiet .what, .ev.quiet .tm { font-size: 14px; line-height: 20px; font-weight: 400; color: var(--secondary-text-color); }
  .ev.quiet .c { font-size: 13px; line-height: 18px; color: var(--secondary-text-color); }
  .ev.quiet .chev { --mdc-icon-size: 18px; }
  .ev.quiet .lead { font-weight: 600; color: var(--secondary-text-color); } /* "Not confirmed:" leads, quietly */
  .ev .seg { white-space: nowrap; }
  .sub2 { font-size: .72em; position: relative; top: .22em; line-height: 0; margin-left: .03em; }
  .ev .chev { grid-column: 3; grid-row: 1 / span 3; align-self: center; }
  .empty { padding: 16px; margin: 0; color: var(--secondary-text-color); }
`;
var flagHtml = (r) => r.flag ? `<span class="lead ${r.tone}">${esc(r.flag)}:</span> ` : "";
function markerIcon(r, m) {
  if (r.level)
    return r.level === "warning" ? "mdi:alert" : "mdi:alert-circle-outline";
  if (r.tone === "alert")
    return "mdi:alert-outline";
  if (r.what === "Went offline")
    return "mdi:wifi-off";
  if (r.cause.kind === "reading")
    return "mdi:air-filter";
  if (m.type === "light")
    return /^(Turned off|Went offline)/.test(r.what) ? "mdi:lightbulb-outline" : "mdi:lightbulb";
  if (m.type === "purifier")
    return "mdi:air-purifier";
  return "mdi:history";
}
function renderHistoryButton(items, now, name, go, status, metaOf = noMeta) {
  if (status) {
    const real = items.filter((i) => i.kind !== "plan" && i.kind !== "obs");
    const r = real[0] ? describe(real[0]) : undefined;
    const alert = r?.tone === "alert";
    const why = !r ? "" : alert ? `⚠ ${r.what} not applied` : r.tone === "waiting" ? `${r.what} requested, waiting…` : r.cause.text || r.what;
    const label = [`Status: ${status.text}`, r ? summary(real, now) : "", go ? `Opens ${name}` : ""].filter(Boolean).join(". ");
    const tag = go ? "button" : "div";
    return `<${tag} class="hb${status.on ? " on" : ""}${alert ? " alert" : ""}${go ? "" : " ro"}"${go ? ` data-go="${esc(go)}"` : ' role="group"'} aria-label="${esc(label)}"><span class="ic"><ha-icon icon="${alert ? "mdi:alert-outline" : "mdi:air-purifier"}"></ha-icon></span><span class="tx"><span class="r1"><span class="tn">Status</span></span><span class="one">${esc(status.text)}</span>${r ? `<span class="sub2${alert ? " alert" : ""}"><span class="why">${esc(why)}</span><span class="when">&nbsp;· ${esc(relative(r.time, now))}</span></span>` : ""}</span>${go ? '<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon>' : ""}</${tag}>`;
  }
  const i = items.find(isShown);
  const r = i ? describe(i) : undefined;
  const label = `${name}. ${summary(items, now, metaOf)}`;
  let body;
  if (!i || !r)
    body = `<span class="r1"><span class="tn">${esc(name)}</span></span><span class="one">No changes recorded yet</span>`;
  else {
    const why = r.cause.text || r.by;
    const where = placeOf(metaFor(i, metaOf(i)));
    const sub = [where ? `<span class="rm">${esc(where)}</span>` : "", why ? esc(why) : ""].filter(Boolean).join(" · ");
    body = `<span class="r1"><span class="tn">${esc(name)}</span><span class="tm">${esc(relative(r.time, now))}</span></span><span class="one">${flagHtml(r)}<span class="what">${esc(r.what)}</span></span>${sub ? `<span class="sub">${sub}</span>` : ""}`;
  }
  return `<button class="hb ${r?.tone ?? ""}${r?.level === "caution" ? " caution" : ""}" data-go="${esc(go)}" aria-label="${esc(label)}"><span class="ic"><ha-icon icon="${r?.tone === "alert" ? "mdi:alert-outline" : r?.level === "caution" ? "mdi:alert-circle-outline" : "mdi:history"}"></ha-icon></span><span class="tx">${body}</span></button>`;
}
var itemKey = (i) => {
  const e = i.kind === "run" ? i.members[0] ?? i.entry : i.entry;
  return `${e.source ?? ""}|${e.time}|${i.kind}`;
};
function tierOf(i, m, r = describe(i)) {
  if (i.kind === "plan" || i.kind === "run" || i.kind === "win" || i.kind === "nudge" || i.kind === "lvl" || i.kind === "mode" || r.tone === "unconfirmed")
    return "quiet";
  if (r.level || r.tone === "alert" || r.tone === "waiting")
    return "prominent";
  if (i.kind === "obs")
    return i.entry.dir === "down" ? "quiet" : "standard";
  if (i.kind === "cmd")
    return "standard";
  const c = i.entry;
  if (m.type === "light")
    return "quiet";
  if (c.to === "Offline")
    return "prominent";
  if (c.from === "Offline")
    return "quiet";
  return causeOf(c).kind === "auto" ? "quiet" : "standard";
}
var RUN_GAP = 15 * 60000;
var RUN_SPAN = 60 * 60000;
var FLIP = 60000;
var isAuto2 = (c) => causeOf(c).kind === "auto";
function runSteps(members) {
  return members.filter((c, k) => {
    const next = members[k + 1];
    const prev = members[k - 1];
    const out = !!next && next.to === c.from && next.time - c.time <= FLIP;
    const back = !!prev && prev.from === c.to && c.time - prev.time <= FLIP;
    return !out && !back;
  });
}
var speedOf = (state) => parseActivity(state)?.speed.replace(/ speed$/, "") ?? state;
function runText(i) {
  const steps = runSteps(i.members);
  const path = [speedOf(steps[0].from), ...steps.map((c) => speedOf(c.to))];
  const last = path[path.length - 1];
  const what = path.length >= 5 || path[0] === last ? `${steps.length} speed changes, ended on ${last}` : `${path.join(" → ")} speed`;
  const n = steps.length;
  return { what, count: `${n} ${n === 1 ? "change" : "changes"} from ${clock(i.members[0].time)}`, steps };
}
function collapseRuns(items, metaOf) {
  const runs = [];
  const open = new Map;
  const close = (src) => {
    const m = open.get(src);
    if (m && m.length >= 2 && runSteps(m).length >= 1)
      runs.push(m);
    open.delete(src);
  };
  const purifiers = new Map;
  for (const i of items) {
    const m = metaOf(i);
    if (m.type === "purifier")
      purifiers.set(i.entry.source ?? "", m.monitor || m.room);
  }
  for (const i of [...items].reverse()) {
    const src = i.entry.source ?? "";
    if (i.kind === "obs") {
      if (describe(i).level) {
        for (const [p, room] of purifiers)
          if (room === metaOf(i).room)
            close(p);
      }
      continue;
    }
    if (!purifiers.has(src) || i.kind === "plan")
      continue;
    if (i.kind !== "chg" || !isAuto2(i.entry)) {
      close(src);
      continue;
    }
    const c = i.entry;
    const cur = open.get(src);
    const first = cur?.[0];
    const prev = cur?.[cur.length - 1];
    if (!cur || !prev || !first || c.time - prev.time > RUN_GAP || c.time - first.time > RUN_SPAN || new Date(c.time).toDateString() !== new Date(first.time).toDateString()) {
      close(src);
      open.set(src, [c]);
    } else
      cur.push(c);
  }
  for (const src of [...open.keys()])
    close(src);
  if (!runs.length)
    return items;
  const runOf = new Map;
  for (const r of runs)
    for (const c of r)
      runOf.set(c, r);
  const out = [];
  for (const i of items) {
    const r = i.kind === "chg" ? runOf.get(i.entry) : undefined;
    if (!r)
      out.push(i);
    else if (i.entry === r[r.length - 1])
      out.push({ kind: "run", entry: i.entry, members: r });
  }
  return out;
}
var shortCause = (r) => r.cause.kind === "outside" ? r.cause.text.replace(/(?:^| · )Hue app, Apple Home or Siri$/, "") : r.cause.text;
var segs = (place, detail) => {
  const parts = [place, ...detail ? detail.split(" · ") : []].filter(Boolean);
  return parts.map((p, k) => {
    const t = esc(p) + (k < parts.length - 1 ? " ·" : "");
    return p.length <= 28 ? `<span class="seg">${t}</span>` : t;
  }).join(" ");
};
function renderRow(i, m, withRoom = true) {
  if (i.kind === "win" || i.kind === "nudge")
    return renderWinRow(i, m, withRoom);
  if (i.kind === "mode") {
    const r = describe(i);
    const sub = segs(withRoom ? m.room : "", r.cause.text);
    const spoken = [`Purifier, ${m.room}`, r.what, r.cause.text, clock(r.time)].filter(Boolean).join(". ");
    return `<li class="ev quiet"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w"><span class="what">${esc(r.what)}</span></span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  if (i.kind === "lvl") {
    const r = describe(i);
    const sub = segs(withRoom ? m.room : "", r.cause.text);
    const lead = r.what.match(/^(Caution|Warning): (.*)$/);
    const spoken = sayOut((lead ? [`${lead[1]}: ${m.room}`, lead[2], r.cause.text, clock(r.time)] : [m.room, r.what, r.cause.text, clock(r.time)]).filter(Boolean).join(". "));
    return `<li class="ev quiet win"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w"><span class="what">${esc(r.what)}</span></span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  const r = describe(i);
  const place = placeOf(metaFor(i, m), withRoom);
  const b = [r.by, r.note].filter(Boolean).join(" · ");
  const tier = tierOf(i, m, r);
  const spoken = (r.level && i.kind === "obs" ? [`${r.flag}: ${place.replace(/ · /g, ", ")}`, r.what, r.cause.text, clock(r.time)] : [place, r.flag, r.what, r.tag, r.cause.text, b, clock(r.time)]).filter(Boolean).join(". ").replace(/ → /g, " to ").replace(/₂/g, "2");
  if (r.tone === "plan") {
    const tag = r.tag ? ` <span class="pill">${esc(r.tag)}</span>` : "";
    const sub = segs(place, r.cause.text);
    const lead = r.tag ? "" : flagHtml(r);
    return `<li class="ev plan note"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w">${lead}<span class="what">${esc(r.what)}</span>${tag}</span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  if (tier === "quiet") {
    const go = `<button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}">`;
    const sub = segs(place, shortCause(r));
    return `<li class="ev quiet">${go}<span class="mk" aria-hidden="true"></span><span class="top"><span class="w">${flagHtml(r)}<span class="what">${esc(r.what)}</span></span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
  }
  const inner = `<span class="mk" aria-hidden="true"><ha-icon icon="${markerIcon(r, m)}"></ha-icon></span><span class="top"><span class="pl">${esc(place)}</span><span class="tm">${esc(clock(r.time))}</span></span><span class="w">${flagHtml(r)}<span class="what">${chem(r.what)}</span></span>${r.cause.text ? `<span class="c">${esc(r.cause.text)}</span>` : ""}${b ? `<span class="b">${esc(b)}</span>` : ""}`;
  const row = `<button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}">${inner}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button>`;
  const cls = ["ev", r.tone, tier === "prominent" ? "prom" : "", r.level ?? "", i.kind === "obs" ? "air" : ""].filter(Boolean).join(" ");
  return `<li class="${cls}">${row}</li>`;
}
function renderWinRow(i, m, withRoom) {
  const r = describe(i);
  const purifier = r.what.startsWith("Reminder sent: Purifier");
  const what = purifier ? r.what.replace("Purifier", `${m.room} purifier`) : r.what.replace(/\bWindow\b/, m.device || "Window");
  const sub = segs(withRoom ? m.room : "", r.cause.text);
  const spoken = sayOut([`${purifier ? "Purifier" : "Window"}, ${m.room}`, what, r.cause.text, clock(r.time)].filter(Boolean).join(". ").replace(/ · /g, ", "));
  return `<li class="ev quiet win"><button class="evb" data-go="event:${esc(itemKey(i))}" aria-label="${esc(spoken + ". Details")}"><span class="mk" aria-hidden="true"></span><span class="top"><span class="w"><span class="what">${esc(what)}</span></span><span class="tm">${esc(clock(r.time))}</span></span>${sub ? `<span class="c">${sub}</span>` : ""}<ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></button></li>`;
}
function dayHeading(ms, now) {
  const date = new Date(ms).toLocaleDateString([], { month: "long", day: "numeric" });
  const d = day(ms, now);
  return d === "Today" || d === "Yesterday" ? `${d} · ${date}` : `${new Date(ms).toLocaleDateString([], { weekday: "long" })} · ${date}`;
}
function renderRows(items, now, metaOf, title, withRoom = true) {
  let html = "";
  let last = "";
  for (const i of items.filter(isShown)) {
    const d = dayHeading(describe(i).time, now);
    if (d !== last) {
      const day = new Date(describe(i).time).toDateString();
      html += `${last ? "</ol>" : ""}<h3 data-key="h ${esc(day)}">${esc(d)}</h3><ol data-key="o ${esc(day)}">`;
      last = d;
    }
    html += renderRow(i, metaOf(i), withRoom);
  }
  return `<div class="hl" aria-label="${esc(title)}">${html}</ol></div>`;
}
function renderHistoryList(items, now, title, metaOf = noMeta) {
  if (!items.length)
    return `<div class="hl"><p class="empty">No changes recorded yet.</p></div>`;
  return renderRows(items, now, metaOf, title);
}
var clockS = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
function sinceText(start, end, now) {
  const sameDay = new Date(start).toDateString() === new Date(end).toDateString();
  if (sameDay)
    return clock(start);
  const d = day(start, now);
  return `${d === "Today" || d === "Yesterday" ? d.toLowerCase() : d} ${clock(start)}`;
}
function eventWas(i) {
  if (i.kind === "chg") {
    const w = previousState(i.entry);
    return w && { w, c: i.entry };
  }
  if (i.kind !== "cmd" || !i.result)
    return;
  const c = firstChange(i);
  const w = cmdWas(i.entry, c);
  return w && c && { w, c };
}
function sheetWas(i, now) {
  if (i.kind === "run") {
    const n = runSteps(i.members).length;
    const text = `${n} ${n === 1 ? "change" : "changes"} by ${causeOf(i.entry).text}, ${clockRange(i.members[0].time, i.entry.time)}`;
    return { text, spoken: text.replace("–", " to ") };
  }
  const x = eventWas(i);
  if (!x)
    return;
  const since = sinceText(x.w.start, x.w.end, now);
  return { text: `${wasText(x.w)}, since ${since}`, spoken: `${wasSpoken(x.w)}, since ${since}` };
}
function wasNotes(c, now, named) {
  const w = named ?? previousState(c);
  if (!w)
    return [];
  return [
    ...w.breaks.map((b) => b.state === "Offline" ? `Includes ${duration(b.until - b.at)} offline, ${clock(b.at)} to ${clock(b.until)}` : `Winix briefly reported ${stateName(b.state, c.from)} at ${clock(b.at)}`)
  ];
}
function eventRecords(i, windowMs = 360000, now = Date.now()) {
  const ask = (e) => [askText(e), reasonText(e)].filter(Boolean).join(" · ");
  if (i.kind === "mode")
    return [{ t: i.entry.time, kind: "Control", text: describe(i).what, note: describe(i).cause.text || undefined }];
  if (i.kind === "lvl")
    return [{ t: i.entry.time, kind: "Outdoor level", text: describe(i).what, note: describe(i).cause.text || undefined }];
  if (i.kind === "nudge")
    return [{ t: i.entry.time, kind: "Reminder sent", text: describe(i).what.replace(/^Reminder sent: /, ""), note: describe(i).cause.text || undefined }];
  if (i.kind === "win") {
    const w = (e) => ({ t: e.at, kind: e.how === "undo" ? "Undone" : e.how === "found" ? "Found" : "Recorded", text: e.how === "undo" ? "The record before it was taken back" : e.to === "open" ? "Open" : "Closed", note: winWho(e) });
    return [...i.undone ? [w(i.undone)] : [], ...i.opened ? [w(i.opened)] : [], w(i.entry)].sort((a, b) => a.t - b.t);
  }
  if (i.kind === "run") {
    const steps = new Set(runSteps(i.members));
    return i.members.map((c, k) => {
      const next = i.members[k + 1];
      const note = steps.has(c) ? causeOf(c).text || undefined : next && next.to === c.from && next.time - c.time <= 60000 ? `Winix briefly reported ${speedOf(c.to)}, not counted` : `Back ${Math.round((c.time - i.members[k - 1].time) / 1000)} s later, not counted`;
      return { t: c.time, kind: "Changed", text: `${c.from} → ${c.to}`, note };
    });
  }
  if (i.kind === "chg") {
    const c = i.entry;
    const more = wasNotes(c, now);
    return [{ t: c.time, kind: "Changed", text: c.from ? `${c.from} → ${c.to}` : c.to, note: causeOf(c).text || undefined, ...more.length ? { more } : {} }];
  }
  if (i.kind === "obs") {
    const o = i.entry;
    const unit = readingUnit(o.what);
    if (o.dir === "down")
      return [
        ...o.since !== undefined ? [{ t: o.since, kind: "Rise began", text: readingLabel(o.what) }] : [],
        { t: o.time, kind: "Observed", text: `${obsWhat(o)}: ${Math.round(o.from)} → ${Math.round(o.to)}${unit ? " " + unit : ""}`, note: o.since !== undefined && (o.end ?? o.time) >= o.since ? `Lasted ${lasted((o.end ?? o.time) - o.since)}` : undefined }
      ];
    return [
      ...o.since !== undefined ? [{ t: o.since, kind: "Before", text: `${readingLabel(o.what)} ${Math.round(o.from)}${unit ? " " + unit : ""}` }] : [],
      { t: o.time, kind: "Observed", text: `${obsWhat(o)}: ${Math.round(o.from)} → ${Math.round(o.to)}${unit ? " " + unit : ""}`, note: o.also.length ? `Also in ${o.also.join(", ")}` : undefined }
    ];
  }
  if (i.kind === "plan")
    return [{ t: i.entry.time, kind: "Decided", text: `${byText(i.entry)}: ${ask(i.entry)}`, note: heldText(i.entry.d ?? {}) ? `Not sent: ${heldText(i.entry.d ?? {})}` : "Not sent: nothing was changed" }];
  const out = [
    ...i.plans.map((p) => ({ t: p.time, kind: "Decided", text: `${byText({ ...p, d: { ...p.d, mode: undefined } })}: ${ask(p)}` })),
    { t: i.entry.time, kind: "Command sent", text: `${byText(i.entry)}: ${ask(i.entry)}` },
    ...i.repeats.map((c) => ({ t: c.time, kind: "Sent again", text: askText(c), note: "while the first was still settling" })),
    ...i.between.map((c) => ({ t: c.time, kind: "Observed", text: c.to, note: "on the way (Winix catching up)" })),
    ...i.result ? [{ t: i.result.time, kind: "Observed", text: i.result.to, note: "confirmed", ok: true }] : []
  ];
  out.sort((a, b) => a.t - b.t);
  const first = i.result ? firstChange(i) : undefined;
  const more = wasNotes(first, now, i.result ? cmdWas(i.entry, first) : undefined);
  const at = first ? out.find((x) => x.kind === "Observed" && x.t === first.time) : undefined;
  if (at && more.length)
    at.more = more;
  if (i.status === "waiting")
    out.push({ t: i.entry.time + windowMs, kind: "Waiting", text: "for Winix to report the new state (about every 5 min)" });
  if (i.status === "not-applied")
    out.push({ t: i.entry.time + windowMs, kind: "Not applied", text: "no matching state seen within 6 min" });
  if (i.status === "not-confirmed")
    out.push({ t: i.entry.time + windowMs, kind: "Not confirmed", text: "nothing from the purifier within 6 min" });
  return out;
}
var eventSheetCss = `
  .shx { border: 0; font: inherit; font-size: 15px; font-weight: 600; cursor: pointer; color: var(--primary-text-color);
         background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); }
  .shx:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .rec { list-style: none; margin: 0; padding: 4px 0 8px; }
  .rec li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 12px; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .rec li:first-child { border-top: 0; }
  .rec .rt { font-size: 14px; line-height: 22px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rec .rk { font-size: 14px; line-height: 22px; font-weight: 600; }
  .rec .rx { grid-column: 2; font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .rec .rn { grid-column: 2; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .rec .ok .rn { color: var(--primary-text-color); font-weight: 600; }
  .rec .rn.x, .rec .ok .rn.x { color: var(--secondary-text-color); font-weight: 400; } /* derived notes: "Was High for 12 min, since …" */
  .shsub { margin: 0; padding: 8px 0 0; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .shwas { margin: 0; padding: 4px 0 4px; font-size: 16px; line-height: 22px; color: var(--primary-text-color); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;
function renderEventSheet(i, m, now, items = []) {
  const r = describe(i);
  const title = [r.flag ? `${r.flag}: ${r.what}` : r.what, r.note].filter(Boolean).join(" · ");
  const sub = [placeOf(metaFor(i, m)), `${dayHeading(r.time, now)}`].filter(Boolean).join(" · ");
  const recs = eventRecords(i, undefined, now).map((x) => `<li class="${x.ok ? "ok" : ""}"><span class="rt">${esc(clockS(x.t))}</span><span class="rk">${esc(x.kind)}</span><span class="rx">${esc(x.text)}</span>${x.note ? `<span class="rn">${x.ok ? "✓ " : ""}${esc(x.note)}</span>` : ""}${(x.more ?? []).map((n) => `<span class="rn x">${esc(n)}</span>`).join("")}</li>`).join("");
  const was = sheetWas(i, now);
  const back = isTakeover(i) ? backInCharge(i, items) : undefined;
  const head = (was ? `<p class="shwas"><span aria-hidden="true">${esc(was.text)}</span><span class="vh">${esc(was.spoken)}</span></p>` : "") + (isTakeover(i) ? `<p class="shwas">${esc(back ? `Air control back in charge at ${clock(back)}` : "Air control not back in charge yet")}</p>` : "");
  return `<div class="sh"><div class="shh"><h2 id="sh-t" tabindex="-1">${esc(title)}</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb"><p class="shsub">${esc(sub)}</p>${head}<ol class="rec" aria-label="Records">${recs}</ol></div></div>`;
}

// src/story.ts
var CAP_MS = 12 * 3600000;
var AIR_OPEN_MS = 60 * 60000;
var FOLLOWED = ["pm25", "voc"];
var VERDICT_MS = 360000;
var SLOW_MS = 5000;
var lower = (s) => s.toLowerCase();
var isAutoState = (s) => s.startsWith("Auto");
var away = (e) => !["auto", "notify", "clear", "plasmawave_off"].includes(lower(e.req)) && !lower(e.req).startsWith("auto") && !lower(e.req).startsWith("notify");
var shadow = (p) => p.d?.mode === "shadow" || /shadow/i.test(p.by);
var idsOf = (e) => {
  const d = e.d ?? {};
  const out = [];
  if (typeof d.st === "number")
    out.push(`st ${d.st}`);
  if (typeof d.cid === "string")
    out.push(`cid ${d.cid}`);
  if (typeof d.n === "number")
    out.push(`try ${d.n}`);
  if (d.opt === 1 || d.state_source === "optimistic")
    out.push("opt");
  return out;
};
var hasIds = (e) => idsOf(e).some((x) => x.startsWith("st ") || x.startsWith("cid "));
var reading = (x) => Number.isInteger(x) || Math.abs(x) >= 100 ? String(Math.round(x)) : String(Math.round(x * 10) / 10);
var peak = (x) => Math.abs(x) >= 10 ? String(Math.round(x)) : String(Math.round(x * 10) / 10);
function gap(ms) {
  if (ms < 1000)
    return `${Math.max(0.1, Math.round(ms / 100) / 10)} s`;
  if (ms < 60000)
    return `${Math.round(ms / 1000)} s`;
  return duration(ms);
}
var short2 = (state) => {
  const a = parseActivity(state);
  if (!a)
    return state;
  return a.mode === "Auto" ? "Auto" : a.speed.replace(/ speed$/, "");
};
var ordinal2 = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
var cap1 = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;
var clockS2 = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
var clockMs = (ms) => clockS2(ms).replace(/(:\d{2})(?!.*:\d{2})/, `$1.${String(Math.floor(ms) % 1000).padStart(3, "0")}`);
function say(x) {
  return x.replace(/ · /g, ", ").replace(/ → /g, " to ").replace(/–/g, " to ").replace(/µg\/m³/g, "micrograms per cubic metre").replace(/[\s\u00a0]*≥[\s\u00a0]*/g, " at or above ").replace(/[\s\u00a0]+<[\s\u00a0]+/g, " below ").replace(/₂/g, "2").replace(/\b(\d+(?:\.\d+)?) s\b/g, (_, n) => `${n} ${n === "1" ? "second" : "seconds"}`).replace(/\b(\d+) min\b/g, (_, n) => `${n} ${n === "1" ? "minute" : "minutes"}`).replace(/\b(\d+) h\b/g, (_, n) => `${n} ${n === "1" ? "hour" : "hours"}`);
}
var metaBy = (metaOf) => (source) => metaOf({ kind: "chg", entry: { kind: "chg", time: 0, from: "", to: "", why: "", source } });
function airOf(entries, room, meta, now) {
  const by = new Map;
  for (const o of entries) {
    if (o.kind !== "obs" || !FOLLOWED.includes(o.what) || meta(o.source).room !== room)
      continue;
    const key = `${o.what}|${o.since ?? o.time}`;
    const a = by.get(key) ?? { what: o.what, room, open: o.since ?? o.time };
    if (o.dir === "down")
      a.down = o;
    else
      a.up = o;
    by.set(key, a);
  }
  const out = [...by.values()];
  for (const a of out) {
    if (a.down)
      a.close = a.down.time;
    else if (a.up && a.up.time + AIR_OPEN_MS <= now)
      a.close = a.up.time + AIR_OPEN_MS;
  }
  return out.sort((x, y) => x.open - y.open);
}
function buildStories(entries, items, metaOf, now, windowStart, opts = {}) {
  const meta = metaBy(metaOf);
  const stories = [];
  const sources = [...new Set(entries.map((e) => e.source ?? ""))].filter((x) => !opts.only || opts.only(x));
  const maps = cmdMaps(items);
  for (const src of sources) {
    const source = src || undefined;
    const m = meta(source);
    const P = entries.filter((e) => (e.source ?? "") === src && e.kind !== "obs").sort((a, b) => a.time - b.time);
    if (!(m.type === "purifier" || m.type === "" && P.some((e) => e.kind === "cmd")))
      continue;
    const monitor = m.monitor || m.room;
    const air = airOf(entries, monitor, meta, now);
    const cmds = P.filter((e) => e.kind === "cmd");
    const echo = (c) => isEcho(c, cmds.find((e) => c.time >= e.time && c.time - e.time <= ECHO_MS));
    const person = (c) => {
      const k = causeOf(c).kind;
      if (k === "person")
        return true;
      return (k === "unit" || k === "outside") && !cmds.some((e) => c.time >= e.time && c.time - e.time <= VERDICT_MS);
    };
    const trigger = (e) => (e.kind === "cmd" || e.kind === "plan") && away(e) && !(e.kind === "plan" && e.d?.held === "satisfied") || e.kind === "chg" && person(e) && !isAutoState(e.to) && e.to !== "Off" && e.to !== "Offline" || e.kind === "chg" && windowStart !== undefined && e.time <= windowStart + 1000 && !!parseActivity(e.to) && !isAutoState(e.to);
    const pausing = (c) => c.trigger.kind === "cmd" && c.trigger.why === "pause";
    let cur;
    const startOf = (t) => Math.min(t, ...air.filter((a) => a.open <= t && (a.close ?? Infinity) >= t).map((a) => a.open));
    const over = (c, t) => {
      const auto = c.inAuto ?? (c.echoAuto !== undefined && t - c.echoAuto > VERDICT_MS ? c.echoAuto : undefined);
      if (auto !== undefined) {
        let end = auto;
        for (let changed = true;changed && end !== undefined; ) {
          changed = false;
          for (const a of air) {
            if (end === undefined || a.open > end || a.close !== undefined && a.close <= end)
              continue;
            end = a.close;
            changed = true;
          }
        }
        if (end !== undefined && end - c.start <= CAP_MS && end < t)
          return { at: end, why: "auto" };
      }
      if (t - c.start > CAP_MS)
        return { at: c.start + CAP_MS, why: "cap" };
      return;
    };
    const close = (c, end, why) => {
      stories.push(finish(c, end, why));
      cur = undefined;
    };
    const finish = (c, end, why) => {
      const until = end ?? now;
      const inAir = air.filter((a) => a.open <= until && (a.close ?? Infinity) >= c.start);
      const start = Math.min(c.start, ...inAir.map((a) => a.open));
      const cut = windowStart !== undefined && (start < windowStart || c.members.some((e) => e.time <= windowStart + 1000));
      const starts = P.filter((e) => e.kind === "start" && e.time <= start);
      const ver = starts.length ? { at: starts[starts.length - 1].time, v: Object.assign({}, ...starts.map((s) => s.v)) } : undefined;
      const s = {
        source: src,
        meta: m,
        monitor,
        start,
        end,
        ended: why,
        backInAuto: c.inAuto ?? c.echoAuto,
        members: c.members,
        air: inAir,
        cut,
        windowStart,
        days: opts.days ?? (windowStart !== undefined ? Math.round((now - windowStart) / 86400000) : undefined),
        steps: [],
        mixed: c.members.some(hasIds),
        versions: ver
      };
      s.steps = stepsOf(s, maps, P, echo, person, now);
      const wins = windowSteps(entries, meta, s, now);
      s.steps = [...s.steps, ...wins.steps].sort((a, b) => a.t - b.t);
      s.windowGap = wins.gap;
      const modes = P.filter((e) => e.kind === "mode" && e.time >= start - 60000 && e.time <= until);
      for (const e of modes) {
        const title = e.why === "pause" ? "Off, paused" : e.why === "resume" ? `Back to automatic: ${CONTROL[e.to] ?? e.to}` : e.why === "undo" ? `Undone: ${e.to === "off" ? "off, paused" : "back to automatic"}` : e.why === "not_resumed" ? "Back to automatic didn't finish" : `Automatic control: ${CONTROL[e.to] ?? e.to}${e.why === "elsewhere" ? ", pause ended" : ""}`;
        s.steps.push({ t: e.time, kind: "person", name: title, what: m.device || "Purifier", notes: [winWho(e)], records: [{ e, label: title }] });
      }
      s.steps.sort((a, b) => a.t - b.t);
      const p = modes.find((e) => e.why === "pause");
      const r = p && modes.find((e) => (e.why === "resume" || e.why === "elsewhere" || e.why === "undo" && e.to !== "off") && e.time > p.time);
      if (p) {
        s.pauseGap = (r?.time ?? until) - p.time;
        s.pauseBack = r?.time;
      }
      return s;
    };
    for (const e of P) {
      if (cur && e.kind === "mode" && (e.why === "resume" || e.why === "elsewhere" || e.why === "undo" && e.to !== "off")) {
        cur.resumed = true;
        const last = [...cur.members].reverse().find((x) => x.kind === "chg");
        if (!last || isAutoState(last.to)) {
          cur.members.push(e);
          close(cur, e.time, "auto");
          continue;
        }
      }
      if (cur?.resumed && e.kind === "mode" && e.why === "pause")
        close(cur, e.time - 1, "person");
      if (cur) {
        const x = over(cur, e.time);
        if (x)
          close(cur, x.at, x.why);
      }
      if (!cur) {
        if (trigger(e))
          cur = { trigger: e, start: startOf(e.time), members: [e] };
        continue;
      }
      cur.members.push(e);
      if ((e.kind === "cmd" || e.kind === "plan") && away(e))
        cur.inAuto = cur.echoAuto = undefined;
      if (e.kind === "conf" && isAutoState(e.to))
        cur.inAuto ??= e.time;
      if (e.kind !== "chg")
        continue;
      const inPause = pausing(cur) && !cur.resumed;
      if (person(e) && !inPause) {
        close(cur, e.time, "person");
        if (trigger(e))
          cur = { trigger: e, start: e.time, members: [e] };
        continue;
      }
      if (e.to === "Offline") {
        close(cur, e.time, "offline");
        continue;
      }
      if (e.to === "Off" && !pausing(cur)) {
        close(cur, e.time, "off");
        continue;
      }
      if (isAutoState(e.to) && inPause)
        continue;
      if (isAutoState(e.to)) {
        if (echo(e))
          cur.echoAuto ??= e.time;
        else
          cur.inAuto ??= e.time;
      } else
        cur.inAuto = cur.echoAuto = undefined;
    }
    if (cur) {
      const x = over(cur, now);
      close(cur, x?.at, x?.why);
    }
  }
  return stories;
}
function cmdMaps(items) {
  const itemOf = new Map;
  const repeatOf = new Map;
  for (const i of items) {
    if (i.kind !== "cmd")
      continue;
    itemOf.set(i.entry, i);
    i.repeats.forEach((r, k) => repeatOf.set(r, { item: i, k }));
  }
  return { itemOf, repeatOf };
}
function stepsOf(s, { itemOf, repeatOf }, P, echo, person, now) {
  const steps = [];
  const used = new Set;
  const shared = s.monitor !== s.meta.room && !!s.meta.room;
  const room = s.meta.room;
  for (const a of s.air) {
    const label = readingLabel(a.what);
    const unit = readingUnit(a.what);
    const nums = (from, to) => `${label} ${reading(from)} → ${reading(to)}${unit ? " " + unit : ""}`;
    const where = shared ? `In the ${s.monitor}, the ${room}'s monitor` : "";
    if (a.up) {
      const noticed = a.up.since !== undefined ? `noticed at ${clockS2(a.up.time)}` : "";
      steps.push({ t: a.open, kind: "air", name: "Air rose", what: nums(a.up.from, a.up.to), notes: [cap1([where, noticed].filter(Boolean).join(" · "))].filter(Boolean), records: [{ e: a.up, label: "Air rose" }] });
    }
    if (a.down && (s.end === undefined || a.down.time <= s.end)) {
      const after = `${duration(a.down.time - a.open)} after it rose`;
      steps.push({ t: a.down.time, kind: "air", name: "Air back down", what: nums(a.down.from, a.down.to), notes: [cap1([shared ? `In the ${s.monitor}` : "", after].filter(Boolean).join(" · "))], records: [{ e: a.down, label: "Air back down" }] });
    }
  }
  let lastV = s.versions?.v;
  for (const e of s.members) {
    if (used.has(e))
      continue;
    used.add(e);
    if (s.windowStart !== undefined && e.time <= s.windowStart + 1000 && (e.kind === "chg" || e.kind === "cmd" || e.kind === "plan")) {
      const what = e.kind === "chg" ? `Purifier already on ${e.to}` : e.kind === "cmd" ? `Command already sent: ${askText(e)}` : `${byText({ ...e, d: { ...e.d, mode: undefined } })} had already chosen ${askText(e)}${shadow(e) ? ", shadow mode" : ""}`;
      const it = e.kind === "cmd" ? itemOf.get(e) : undefined;
      for (const c of it ? [...it.between, ...it.result ? [it.result] : [], ...it.conf ? [it.conf] : []] : [])
        used.add(c);
      steps.push({ t: e.time, kind: "device", name: "Before these records", what, notes: [`The loaded ${s.days ?? 10} days begin here`], records: [{ e, label: "Before these records" }] });
      continue;
    }
    if (e.kind === "plan") {
      const ask = askText(e);
      const why = reasonText(e);
      const who = byText({ ...e, d: { ...e.d, mode: undefined } });
      if (shadow(e)) {
        steps.push({
          t: e.time,
          kind: "plan",
          name: "",
          quiet: true,
          what: `${who} would have chosen ${ask}`,
          notes: [["Not sent, shadow mode", why].filter(Boolean).join(" · ")],
          spoken: `${clockS2(e.time)}. Not sent: ${who} would have chosen ${ask}, shadow mode.${why ? ` ${say(why)}.` : ""}`,
          records: [{ e, label: `${who} would have chosen ${ask}` }]
        });
      } else if (heldText(e.d ?? {})) {
        steps.push({ t: e.time, kind: "plan", name: "", quiet: true, what: `Not sent: ${ask}`, notes: [[cap1(heldText(e.d ?? {})), why].filter(Boolean).join(" · ")], records: [{ e, label: `${who}: not sent` }] });
      } else if (e.d?.held !== "satisfied") {
        steps.push({ t: e.time, kind: "plan", name: `${who} chose`, what: [ask, why].filter(Boolean).join(" · "), notes: [], records: [{ e, label: `${who} chose` }] });
      }
      continue;
    }
    if (e.kind === "cmd") {
      steps.push(...cmdSteps(e, itemOf.get(e), repeatOf.get(e), steps, P, used, echo, now));
      continue;
    }
    if (e.kind === "chg") {
      const cause = causeOf(e).text;
      if (person(e)) {
        const ends = s.ended === "person" && e.time === s.end;
        steps.push({ t: e.time, kind: "person", name: "Person changed", what: diffActivity(e.from, e.to), notes: [cause, ends ? "The story ends here; Air control's next step starts a new one" : ""].filter(Boolean), records: [{ e, label: "Person changed" }] });
      } else if (e.to === "Offline" || e.to === "Off") {
        steps.push({ t: e.time, kind: "device", name: "Purifier", what: e.to === "Off" ? "Turned off" : "Went offline", notes: [cause].filter(Boolean), records: [{ e, label: "Purifier" }] });
      } else if (echo(e)) {
        steps.push({ t: e.time, kind: "report", name: "", quiet: true, what: `Home Assistant showed ${short2(e.to)}`, notes: ["Its own display, not a report from the purifier"], records: [{ e, label: "Home Assistant's display" }] });
      } else if (causeOf(e).kind === "auto") {
        steps.push({ t: e.time, kind: "auto", name: "", quiet: true, what: e.to, notes: ["Winix Auto"], spoken: `${clockS2(e.time)}. Purifier reported: ${say(e.to)}. Winix Auto.`, records: [{ e, label: "Purifier reported (Winix Auto)" }] });
      } else {
        steps.push({ t: e.time, kind: "report", name: "Purifier reported", what: e.to, notes: [cause].filter(Boolean), records: [{ e, label: "Purifier reported" }] });
      }
      continue;
    }
    if (e.kind === "start") {
      const changed = Object.entries(e.v).filter(([k, v]) => lastV && lastV[k] !== undefined && lastV[k] !== v);
      lastV = { ...lastV ?? {}, ...e.v };
      if (changed.length)
        steps.push({ t: e.time, kind: "version", name: "Updated", what: changed.map(([k, v]) => `${COMPONENT[k] ?? k} ${v}`).join(" · "), notes: [], records: [{ e, label: "Updated" }] });
    }
  }
  steps.sort((a, b) => a.t - b.t);
  for (const [k, st] of steps.entries()) {
    if (!st.gapFrom)
      continue;
    const prev = steps.slice(0, k).reverse().find((p) => ["air", "plan", "cmd", "report", "auto", "person", "device", "window"].includes(p.kind));
    const g = prev ? `${gap(st.t - prev.t)} after ${follows(prev)}` : "";
    st.notes[0] = [st.by, g].filter(Boolean).join(" · ");
    if (!st.notes[0])
      st.notes.shift();
  }
  if (s.mixed) {
    for (const st of steps)
      if (!["air", "verdict", "servers", "version"].includes(st.kind) && st.records.length && !st.records.some((r) => hasIds(r.e))) {
        if (st.notes.length)
          st.notes[0] = `${st.notes[0]} · linked by time`;
        else
          st.notes.push("Linked by time");
      }
  }
  return steps;
}
var COMPONENT = { ha: "Home Assistant", air_control: "Air control", winix: "Winix", card: "This card", swipe: "Swipe navigation", generator: "Generator" };
function windowSteps(entries, meta, s, now) {
  const rooms = new Set([s.meta.room, s.monitor].filter(Boolean));
  const end = s.end ?? now;
  const steps = [];
  let gap = false;
  const bySource = new Map;
  for (const e of entries)
    if (e.kind === "win" && meta(e.source).type === "window" && rooms.has(meta(e.source).room))
      bySource.set(e.source ?? "", [...bySource.get(e.source ?? "") ?? [], e]);
  for (const [src, rows] of bySource) {
    rows.sort((a, b) => a.at - b.at);
    const gone = new Set;
    for (const u of rows)
      if (u.how === "undo") {
        gone.add(u);
        const r = rows.find((x) => x !== u && u.of !== undefined && Math.abs(x.at - u.of) < 1);
        if (r)
          gone.add(r);
      }
    const standing = rows.filter((r) => !gone.has(r));
    const name = meta(src || undefined).device || "Window";
    let open;
    for (const r of standing) {
      const prevOpen = open;
      open = r.to === "open" ? r : undefined;
      if (r.how === "found" && r.nb !== undefined && r.nb <= end && r.at >= s.start)
        gap = true;
      if (r.at < s.start || r.at > end)
        continue;
      const who = winWho(r);
      const found = r.how === "found";
      const step = (title, notes) => ({ t: r.at, kind: "window", name: title, what: name, notes, records: [{ e: r, label: title }] });
      if (found && r.of !== undefined)
        steps.push(step(`Window already ${r.to}`, [`Before ${clockS2(r.of)}, time not known · ${who}`]));
      else if (found && r.to === "open")
        steps.push(step("Window found open", [`${r.nb !== undefined ? `Opened after ${clock(r.nb)}, time not known` : "Opening time not known"} · ${who}`]));
      else if (found)
        steps.push(step("Window found closed", [`Closing time not known · ${who}`]));
      else if (r.to === "open")
        steps.push(step("Window opened", [who]));
      else {
        const from = prevOpen ? prevOpen.how === "found" && prevOpen.of !== undefined ? prevOpen.of : prevOpen.at : undefined;
        steps.push(step("Window closed", [[from !== undefined ? `Open ${prevOpen.how === "found" ? "at least " : ""}${duration(r.at - from)}` : "", who].filter(Boolean).join(" · ")]));
      }
    }
  }
  return { steps, gap };
}
function follows(p) {
  if (p.kind === "air")
    return p.name === "Air rose" ? "the air rose" : "the air went back down";
  if (p.kind === "plan")
    return p.quiet ? p.what.startsWith("Not sent") ? "Air control's decision not to send" : "Air control's shadow plan" : "Air control's decision";
  if (p.kind === "cmd")
    return "the command before";
  if (p.kind === "person")
    return "the person's change";
  if (p.kind === "window")
    return p.name === "Window opened" ? "the window opened" : p.name === "Window closed" ? "the window closed" : "the window's record";
  if (p.kind === "device")
    return "the purifier's report";
  return "the purifier's report";
}
function cmdSteps(e, item, rep, prior, P, used, echo, now) {
  const out = [];
  const ask = askText(e);
  const why = reasonText(e);
  const by = byText(e);
  const n = typeof e.d?.n === "number" ? e.d.n : rep ? rep.k + 2 : 1;
  const decided = prior.some((p) => p.kind === "plan" && !p.quiet && e.time - p.t >= 0 && e.time - p.t <= 120000 && p.what.startsWith(ask));
  const cmd = {
    t: e.time,
    kind: "cmd",
    name: "Command sent",
    what: n >= 2 ? `Resent: ${ask}, ${ordinal2(n)} try` : decided ? ask : [ask, why].filter(Boolean).join(" · "),
    notes: [""],
    gapFrom: true,
    by,
    records: [{ e, label: n >= 2 ? "Command sent again" : "Command sent" }]
  };
  out.push(cmd);
  const cid = typeof e.d?.cid === "string" ? e.d.cid : "";
  const trc = cid ? P.find((x) => x.kind === "trc" && x.cid === cid) : undefined;
  if (trc) {
    used.add(trc);
    const d = trc.d;
    const req = typeof d.req === "number" ? d.req : 0;
    const ok = typeof d.ok === "number" ? d.ok : 0;
    const ms = typeof d.ms === "number" ? d.ms : 0;
    const reqs = `${req} ${req === 1 ? "request" : "requests"}`;
    const secs = (x) => x < 1e4 ? `${Math.round(x / 100) / 10} s` : gap(x);
    const got = typeof d.got === "string" && d.got ? short2(cap1(d.got.split("/").pop() ?? "")) : "";
    const rec = [{ e: trc, label: "Winix's servers" }];
    if (d.none === 1 || req === 0)
      out.push({ t: trc.time, kind: "servers", name: "Winix's servers", what: "No record within 7 min", notes: ["Air control found no trace of this command"], records: rec });
    else if (typeof d.err === "string" && d.err)
      out.push({ t: e.time + ms, kind: "servers", name: "Winix's servers", what: `Failed: ${d.err === "timeout" ? "no answer in time" : d.err === "http_5xx" ? "server error" : d.err}`, notes: [`${reqs}, ${ok} accepted`], records: rec });
    else if (ms > SLOW_MS)
      out.push({ t: e.time + ms, kind: "servers", name: "Winix's servers", what: `Slow: accepted after ${secs(ms)}`, notes: [[ok === req ? `${reqs}, all accepted` : `${reqs}, ${ok} accepted`, got ? `then reported ${got}` : ""].filter(Boolean).join(" · ")], records: rec });
    else
      cmd.notes.push(`Winix's servers accepted ${reqs} in ${secs(ms)}`);
  }
  const it = item ?? rep?.item;
  if (!item)
    return out;
  const seen = [...it.between, ...it.result ? [it.result] : []];
  const echoes = seen.filter((c) => echo(c));
  for (const c of echoes) {
    used.add(c);
    cmd.records.push({ e: c, label: `Home Assistant showed ${short2(c.to)}` });
  }
  if (echoes.length)
    cmd.notes.push(`Home Assistant showed ${ask} at once`);
  let said = false;
  const resent = it.repeats.length ? it.repeats[0].time : undefined;
  for (const c of seen.filter((x) => !echo(x))) {
    used.add(c);
    const cause = causeOf(c).text;
    const last = [...it.repeats].reverse().find((r) => r.time <= c.time);
    const after = last ? `${gap(c.time - last.time)} after the resend` : `${gap(c.time - e.time)} after the command`;
    if (c === it.result) {
      out.push({ t: c.time, kind: "report", name: "Purifier reported", what: c.to, notes: [[`${ask} applied, ${after}`, cause].filter(Boolean).join(" · ")], records: [{ e: c, label: "Purifier reported" }] });
    } else if (!said && (it.status === "not-applied" || resent !== undefined && c.time < resent) && !fulfils(e, c.to)) {
      said = true;
      out.push({
        t: c.time,
        kind: "report",
        name: "Purifier reported",
        what: `Not applied: ${ask}, reported ${short2(c.to)}`,
        notes: [[after, cause].filter(Boolean).join(" · ")],
        spoken: `${clockS2(c.time)}. Not applied: ${ask}. The purifier reported ${short2(c.to)}, ${say(after)}${cause ? `, ${cause}` : ""}.`,
        records: [{ e: c, label: "Purifier reported" }]
      });
    } else
      out.push({ t: c.time, kind: "report", name: "Purifier reported", what: c.to, notes: [[after, cause].filter(Boolean).join(" · ")], records: [{ e: c, label: "Purifier reported" }] });
  }
  if (it.conf) {
    const c = it.conf;
    used.add(c);
    const last = [...it.repeats].reverse().find((r) => r.time <= c.time);
    const after = last ? `${gap(c.time - last.time)} after the resend` : `${gap(c.time - e.time)} after the command`;
    out.push({ t: c.time, kind: "report", name: "Purifier confirmed", what: ask, notes: [`Applied, confirmed ${after}`], records: [{ e: c, label: "Purifier confirmed" }] });
  }
  const sends = [e, ...it.repeats];
  const lastSend = sends[sends.length - 1];
  const next = P.find((x) => x.kind === "cmd" && x.time > lastSend.time && !sends.includes(x));
  const cut = !!next && next.time < lastSend.time + VERDICT_MS;
  const until = cut ? next.time - 1 : lastSend.time + VERDICT_MS;
  const nothing = cut ? "Nothing from the purifier before the next command" : `Nothing from the purifier within 6 min of the ${it.repeats.length ? "resend" : "command"}`;
  const reported = seen.some((c) => !echo(c));
  if (!reported && (it.status === "not-applied" || it.status === "not-confirmed")) {
    const flag = it.status === "not-applied" ? "Not applied" : "Not confirmed";
    out.push({ t: until, kind: "verdict", name: "No report", quiet: it.status === "not-confirmed", what: `${flag}: ${ask}`, notes: [nothing], spoken: `${clockS2(until)}. ${flag}: ${ask}. ${say(nothing)}.`, records: [] });
  }
  if (it.status === "waiting")
    out.push({ t: Math.min(now, until), kind: "verdict", name: "No report yet", what: `Waiting: ${ask}`, notes: ["Winix reports about every 5 min"], spoken: `Waiting: ${ask}. No report yet; Winix reports about every 5 minutes.`, records: [] });
  return out;
}
function storyFor(i, stories) {
  const own = (e) => stories.find((s) => s.members.includes(e));
  if (i.kind === "obs") {
    const inIt = (s) => s.air.some((a) => a.up === i.entry || a.down === i.entry);
    return stories.find((s) => inIt(s) && s.source === (i.entry.source ?? "")) ?? stories.find(inIt);
  }
  if (i.kind === "run")
    return i.members.map(own).find(Boolean);
  if (i.kind === "mode")
    return own(i.entry) ?? stories.find((s) => s.steps.some((st) => st.records.some((r) => r.e === i.entry)));
  return own(i.entry);
}
function storySummary(s, items, now) {
  if (s.pauseGap !== undefined) {
    return s.pauseBack !== undefined ? `Paused ${duration(s.pauseGap)} · back to automatic ${clock(s.pauseBack)}` : `Paused ${duration(s.pauseGap)} so far`;
  }
  const parts = [];
  for (const a of s.air) {
    const top = a.up ? a.up.to : a.down ? a.down.from : undefined;
    if (top !== undefined)
      parts.push([a.open, `${readingLabel(a.what)} rose to ${peak(top)}${s.monitor !== s.meta.room && s.meta.room ? ` in the ${s.monitor}` : ""}`]);
  }
  const verdicts = new Map;
  for (const i of items) {
    if (i.kind !== "cmd" || !s.members.includes(i.entry))
      continue;
    const ask = askText(i.entry);
    const w = i.status === "not-applied" ? "not applied" : i.status === "not-confirmed" ? "not confirmed" : i.status === "waiting" ? "waiting for the purifier" : "";
    if (!w)
      continue;
    const k = `${ask}|${w}`;
    const v = verdicts.get(k) ?? { t: i.entry.time, n: 0, text: `${ask} ${w}` };
    v.n++;
    verdicts.set(k, v);
  }
  for (const v of verdicts.values())
    parts.push([v.t, v.n === 1 ? v.text : `${v.text} ${v.n === 2 ? "twice" : `${v.n} times`}`]);
  if (s.ended === "auto" && s.backInAuto !== undefined)
    parts.push([s.backInAuto, `back in Auto at ${clock(s.backInAuto)}`]);
  const downs = s.air.filter((a) => a.down && (s.end === undefined || a.down.time <= s.end)).map((a) => a.down.time);
  if (downs.length)
    parts.push([Math.max(...downs), `air back down at ${clock(Math.max(...downs))}`]);
  parts.sort((a, b) => a[0] - b[0]);
  const body = parts.map((p) => p[1]).join(", ");
  const len = duration((s.end ?? now) - s.start);
  if (s.ended === "person")
    return `Ended after ${len}: a person took over at ${clock(s.end)}${body ? `. ${cap1(body)}` : ""}`;
  if (s.ended === "offline" || s.ended === "off")
    return `Ended after ${len}: the purifier ${s.ended === "off" ? "was switched off" : "went offline"} at ${clock(s.end)}${body ? `. ${cap1(body)}` : ""}`;
  if (s.ended === "cap")
    return `Still going after 12 h${body ? `: ${body}` : ""}`;
  if (s.ended === "auto")
    return `Ended after ${len}${body ? `: ${body}` : ""}`;
  const last = [...s.members].reverse().find((e) => e.kind === "chg");
  const state = last ? isAutoState(last.to) ? "purifier in Auto" : parseActivity(last.to) ? `purifier on ${short2(last.to)}` : `purifier ${lower(last.to)}` : "";
  return `Still going after ${len}${body || state ? `: ${[body, state].filter(Boolean).join(", ")}` : ""}`;
}
var storyCss = `
  .story { container: story / inline-size; }
  .story .shh { border-bottom: 0; align-items: flex-start; }
  .story .shh h2 { padding-top: 10px; }
  .story .shb { position: relative; }
  .story .stm { position: sticky; top: 0; z-index: 2; margin: 0 -16px; padding: 0 16px 12px; background: var(--card-background-color);
                border-bottom: 1px solid var(--divider-color); }
  .story .stm .shsub { padding-top: 0; }
  .story .stn { margin: 0; padding: 12px 0 2px; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .story .stn + .stn { padding-top: 4px; }
  .story ol.st { list-style: none; margin: 0; padding: 4px 0 8px; }
  .story ol.st li { position: relative; display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 0 12px; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .story ol.st li:first-child { border-top: 0; }
  .story ol.st li[hidden] { display: none; }
  .story .rt { font-size: 14px; line-height: 22px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .story .rb { display: flex; flex-direction: column; min-width: 0; }
  .story .rk { font-size: 14px; line-height: 22px; font-weight: 600; }
  .story .rx { font-size: 16px; line-height: 22px; overflow-wrap: break-word; }
  .story .rn { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: break-word; }
  .story .nb { white-space: nowrap; }
  /* quiet steps (a shadow plan, Winix Auto, not confirmed): smaller and grey, still in words */
  .story li.q { padding: 8px 0; }
  .story li.q .rx { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .story li.q .rt { line-height: 20px; }
  /* the tapped step: the words "This row", repeated by a bar in the gutter */
  .story li.here::before { content: ""; position: absolute; left: -12px; top: 8px; bottom: 8px; width: 4px; border-radius: 2px; background: var(--primary-text-color); }
  .story li.here .rt { color: var(--primary-text-color); font-weight: 600; }
  .story .more, .story .dt { font: inherit; color: var(--primary-text-color); cursor: pointer; }
  .story .more { align-self: flex-start; margin-top: 6px; min-height: 44px; padding: 0 14px; border: 0; border-radius: 22px; font-size: 15px; font-weight: 600;
                 background: rgba(var(--rgb-primary-text-color, 95,99,104), .10); }
  .story .more:focus-visible, .story .dt:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  /* Details: a full-width disclosure, closed */
  .story .dt { display: flex; width: 100%; min-height: 48px; align-items: center; justify-content: space-between; gap: 8px; padding: 0; border: 0;
               border-top: 1px solid var(--divider-color); background: none; font-size: 16px; font-weight: 600; text-align: left; }
  .story .dt ha-icon { --mdc-icon-size: 22px; color: var(--secondary-text-color); }
  .story .dts { padding: 0 0 8px; }
  .story .ver { display: flex; flex-direction: column; margin: 0 0 8px; }
  .story .vk, .story .rh { font-size: 14px; line-height: 20px; font-weight: 600; }
  .story .vv { font-size: 16px; line-height: 22px; overflow-wrap: anywhere; }
  .story .raw { display: flex; flex-direction: column; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .story .ri { font-size: 14px; line-height: 20px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .story .rj { display: block; margin-top: 6px; padding: 8px 10px; border-radius: 8px; background: rgba(var(--rgb-primary-text-color, 95,99,104), .06);
               font: 13px/19px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--primary-text-color); white-space: pre-wrap; overflow-wrap: anywhere;
               -webkit-user-select: text; user-select: text; }
  /* large text (a narrow sheet in CSS pixels): the time goes above each step, and only the title stays pinned */
  @container story (max-width: 300px) {
    .story ol.st li { grid-template-columns: minmax(0, 1fr); }
    .story .stm { position: static; margin: 0; padding: 8px 0 4px; border-bottom: 0; }
    .story .shh { border-bottom: 1px solid var(--divider-color); flex-wrap: wrap; }
  }
`;
var NB4 = " ";
var dots3 = (x) => esc(x).replace(/ · /g, `${NB4}· `).replace(/\b(WHO|EU|UBA) (\d)/g, `$1${NB4}$2`).replace(/(\d) (µg\/m³|s\b|min\b|h\b|AM\b|PM\b)/g, `$1${NB4}$2`).replace(/\b(usual|at) (\d|once)/g, `$1${NB4}$2`).replace(/(\d{1,2}:\d{2}–\d{1,2}:\d{2}(?:\u00a0[AP]M)?)/g, `<span class="nb">$1</span>`);
var FOLD_MIN = 3;
function renderStorySheet(s, i, items, now, days = 10) {
  const r = describe(i);
  const title = [r.flag ? `${r.flag}: ${r.what}` : r.what, r.note].filter(Boolean).join(" · ");
  const place = [placeOf(s.meta), dayHeading(r.time, now)].filter(Boolean).join(" · ");
  const summary = storySummary(s, items, now);
  const tapped = new Set(i.kind === "run" ? i.members : [i.entry]);
  const steps = s.steps;
  const here = steps.findIndex((st) => st.records.some((x) => tapped.has(x.e)));
  const fold = steps.map(() => -1);
  let g = 0;
  for (let k = 0;k < steps.length; ) {
    let j = k;
    while (j < steps.length && steps[j].kind === "auto" && j !== 0 && j !== steps.length - 1 && j !== here)
      j++;
    if (j - k >= FOLD_MIN) {
      for (let x = k;x < j; x++)
        fold[x] = g;
      g++;
    }
    k = Math.max(j, k + 1);
  }
  const li = (st, k) => {
    const quiet = st.quiet ? "q" : "";
    const isHere = k === here;
    const head = st.name ? `<span class="rk">${dots3(st.name)}${isHere ? `<span>${NB4}· This row</span>` : ""}</span>` : isHere ? `<span class="rk">This row</span>` : "";
    const lead = /^(Not applied|Not confirmed|Not sent|Slow|Failed|Waiting):/.test(st.what);
    const said = st.spoken ?? `${clockS2(st.t)}. ${say(!st.name ? st.what : lead ? `${st.what}. ${st.name}` : `${st.name}: ${st.what}`)}.${st.notes.map((n) => ` ${say(n)}.`).join("")}`;
    const spoken = isHere ? said.replace(/^[^.]*\. /, `${clockS2(st.t)}, this row. `) : said;
    const cls = [quiet, isHere ? "here" : ""].filter(Boolean).join(" ");
    const f = fold[k] >= 0 ? ` data-fold="${fold[k]}" hidden` : "";
    return `<li${cls ? ` class="${cls}"` : ""}${isHere ? ' aria-current="step"' : ""}${f}><span class="vh">${esc(spoken)}</span><span class="rt" aria-hidden="true">${esc(clockS2(st.t))}</span><span class="rb" aria-hidden="true">${head}<span class="rx">${dots3(st.what)}</span>${st.notes.map((n) => `<span class="rn">${dots3(n)}</span>`).join("")}</span></li>`;
  };
  let html = "";
  for (let k = 0;k < steps.length; k++) {
    const gid = fold[k];
    if (gid >= 0 && (k === 0 || fold[k - 1] !== gid)) {
      const last = steps.findLastIndex((_, x) => fold[x] === gid);
      const n = last - k + 1;
      const text = `${n} changes by Winix Auto, ${clockRange(steps[k].t, steps[last].t)}`;
      html += `<li class="q fold"><span class="rt">${esc(clockS2(steps[k].t))}</span><span class="rb"><span class="rx">${dots3(text)}</span><button class="more" data-go="fold:${gid}" data-n="${n}">Show all ${n}</button></span></li>`;
    }
    html += li(steps[k], k);
  }
  const top = `<div class="stm"><p class="shsub">${dots3(place)}</p><p class="shwas"><span aria-hidden="true">${dots3(summary)}</span><span class="vh">${esc(say(summary))}</span></p></div>`;
  const lines = (s.cut ? `<p class="stn">Earlier steps are older than ${days} days.</p>` : "") + (!s.mixed ? `<p class="stn">Linked by time, not by record.</p>` : "") + (s.windowGap ? `<p class="stn">A window may have been open during this: it wasn't recorded.</p>` : "") + (s.pauseGap !== undefined ? `<p class="stn">Automatic control paused for ${dots3(duration(s.pauseGap))}: no plans or commands.</p>` : "");
  return `<div class="sh story"><div class="shh"><h2 id="sh-t" tabindex="-1">${dots3(title)}</h2><button class="shx" data-go="close:sheet">Close</button></div><div class="shb">${top}${lines}<ol class="st" aria-label="Steps">${html}</ol>${details(s)}</div></div>`;
}
function details(s) {
  const v = s.versions;
  const ver = v ? [...Object.entries(v.v).map(([k, x]) => `${COMPONENT[k] ?? k} ${x}`), `Started ${new Date(v.at).toLocaleDateString([], { month: "short", day: "numeric" })} at ${clock(v.at)}`] : ["Version not recorded"];
  const rows = s.steps.flatMap((st) => st.records.map(({ e, label }) => {
    const ids = idsOf(e);
    const idText = ids.length ? ids.join(" · ") : e.kind === "obs" ? s.mixed ? "No ids: air rows are joined by monitor and time" : "No ids yet" : s.mixed ? "No ids: linked by time" : "No ids yet";
    let fields = "";
    try {
      fields = Object.entries(JSON.parse(e.raw ?? "{}")).map(([k, x]) => `${k} ${typeof x === "object" ? JSON.stringify(x) : String(x)}`).join(", ");
    } catch {
      fields = e.raw ?? "";
    }
    const spoken = `${label}, ${clockMs(e.time)}. ${idText}. Record: ${fields}.`;
    return `<div class="raw"><span class="vh">${esc(spoken)}</span><span class="rh" aria-hidden="true">${dots3(`${clockMs(e.time)} · ${label}`)}</span><span class="ri" aria-hidden="true">${dots3(idText)}</span><code class="rj" aria-hidden="true">${esc(e.raw ?? "").replace(/,/g, ",<wbr>")}</code></div>`;
  }));
  return `<button class="dt" data-go="details:" aria-expanded="false" aria-controls="st-dt"><span>Details</span><ha-icon icon="mdi:chevron-down"></ha-icon></button><div class="dts" id="st-dt" hidden><p class="ver"><span class="vk">Versions</span>${ver.map((x) => `<span class="vv">${dots3(x)}</span>`).join("")}</p>${rows.join("")}</div>`;
}

// src/activity.ts
var SHOW = [
  ["all", "Everything"],
  ["problems", "Problems"],
  ["lights", "Lights"],
  ["purifiers", "Purifiers"],
  ["windows", "Windows"],
  ["changes", "Changes"],
  ["commands", "Commands"],
  ["plans", "Plans"]
];
var slug = (s) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function parseFilter(search) {
  const p = new URLSearchParams(search);
  const show = p.get("show");
  return { room: p.get("room") ?? "", show: SHOW.some(([k]) => k === show) ? show : "all", q: (p.get("q") ?? "").trim() };
}
function filterQuery(f) {
  const p = new URLSearchParams;
  if (f.room)
    p.set("room", f.room);
  if (f.show !== "all")
    p.set("show", f.show);
  if (f.q)
    p.set("q", f.q);
  const s = p.toString();
  return s ? "?" + s : "";
}
var isFiltered = (f) => !!(f.room || f.show !== "all" || f.q);
function matches(i, f, metaOf) {
  if (i.kind === "run")
    return i.members.some((c) => matches({ kind: "chg", entry: c }, f, () => metaOf(i)));
  const r = describe(i);
  const m = metaFor(i, metaOf(i));
  if (f.room && slug(m.room) !== f.room)
    return false;
  if (f.show === "problems" && !isProblem(i, r, m))
    return false;
  if (f.show === "lights" && m.type !== "light")
    return false;
  if (f.show === "purifiers" && m.type !== "purifier")
    return false;
  if (f.show === "windows" && m.type !== "window")
    return false;
  if (f.show === "changes" && i.kind !== "chg" && i.kind !== "obs")
    return false;
  if (f.show === "commands" && i.kind !== "cmd")
    return false;
  if (f.show === "plans" && i.kind !== "plan")
    return false;
  if (f.q) {
    const hay = [m.room, m.device, m.type, r.flag, r.what, r.cause.text, r.by, r.note].join(" ").toLowerCase();
    if (!f.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w)))
      return false;
  }
  return true;
}
var activityCss = `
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
  .none { padding: 24px 16px 16px; margin: 0; text-align: center; color: var(--secondary-text-color); font-size: 16px; line-height: 22px; }
  .none b { display: block; color: var(--primary-text-color); font-size: 17px; margin-bottom: 4px; }
  .none button { margin-top: 8px; font: inherit; font-size: 16px; font-weight: 600; color: var(--primary-color); background: none; border: 0; min-height: 44px; cursor: pointer; }
`;
function renderControls(f, rooms) {
  const roomName = rooms.find((r) => slug(r) === f.room) ?? "";
  const showName = SHOW.find(([k]) => k === f.show)[1];
  const sel = (key, label, opts, cur, shown, set) => `<label class="pb${set ? " set" : ""}"><span class="pl">${label}</span><span class="pv">${esc(shown)}</span><ha-icon icon="mdi:chevron-down"></ha-icon><select data-f="${key}" aria-label="${label}">${opts.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  return `<div class="flt" role="search"><label class="srch"><ha-icon icon="mdi:magnify"></ha-icon><input type="search" placeholder="Search" aria-label="Search activity" enterkeyhint="search" autocomplete="off" value="${esc(f.q)}" data-f="q"></label><div class="pick">${sel("room", "Room", [["", "All rooms"], ...rooms.map((r) => [slug(r), r])], f.room, roomName || "All rooms", !!f.room)}${sel("show", "Show", SHOW, f.show, showName, f.show !== "all")}</div></div>`;
}
function renderResults(all, now, f, rooms, metaOf, days = 10) {
  const items = collapseRuns(all, metaOf).filter((i) => isShown(i) && matches(i, f, metaOf));
  const filtered = isFiltered(f);
  const res = `<div class="res" role="status"${filtered && items.length ? "" : " hidden"}><span>${items.length} ${items.length === 1 ? "event" : "events"}</span><button data-f="clear">Clear filters</button></div>`;
  if (!items.length) {
    const showName = SHOW.find(([k]) => k === f.show)[1];
    const roomName = rooms.find((r) => slug(r) === f.room) ?? "";
    const what = f.show === "all" ? "activity" : showName.toLowerCase();
    const head = `No ${what}${roomName ? ` in ${roomName}` : ""}${f.q ? ` matching “${f.q}”` : ""}`;
    return `${res}<div class="hl"><p class="none" role="status"><b>${esc(head)}</b>in the last ${days} days.${filtered ? `<br><button data-f="clear">Clear filters</button>` : ""}</p></div>`;
  }
  return res + renderRows(items, now, metaOf, "Activity", !f.room);
}

// src/feed.ts
var at = (r) => r.lc ?? r.lu ?? 0;

class LogBuffer {
  rows = {};
  version = 0;
  ver = {};
  start;
  fresh = true;
  begin() {
    this.fresh = true;
  }
  apply(msg, entities) {
    const st = msg.states ?? {};
    if (this.fresh) {
      this.fresh = false;
      if (typeof msg.start_time === "number")
        this.start = msg.start_time * 1000;
      for (const e of entities) {
        this.rows[e] = [...st[e] ?? []].sort((a, b) => at(a) - at(b));
        this.ver[e] = (this.ver[e] ?? 0) + 1;
      }
    } else
      for (const [e, add] of Object.entries(st)) {
        const rows = this.rows[e] ??= [];
        let changed = false;
        for (const r of add) {
          let i = rows.length;
          while (i > 0 && at(rows[i - 1]) > at(r))
            i--;
          if (rows.slice(Math.max(0, i - 3), Math.min(rows.length, i + 3)).some((x) => x.s === r.s && at(x) === at(r)))
            continue;
          rows.splice(i, 0, r);
          changed = true;
        }
        if (changed)
          this.ver[e] = (this.ver[e] ?? 0) + 1;
      }
    this.version++;
  }
  trim(startMs) {
    let any = false;
    for (const [e, rows] of Object.entries(this.rows)) {
      const t = (r) => (r.lc ?? r.lu ?? 0) * 1000;
      let i = 0;
      while (i + 1 < rows.length && t(rows[i + 1]) <= startMs)
        i++;
      if (i > 0) {
        this.rows[e] = rows.slice(i);
        this.ver[e] = (this.ver[e] ?? 0) + 1;
        any = true;
      }
    }
    this.start = startMs;
    if (any)
      this.version++;
  }
}

class HistoryFeed {
  env;
  windowMs;
  changed;
  retryMs;
  buf = new LogBuffer;
  unsub;
  retry;
  conn;
  ids = [];
  gen = 0;
  constructor(env, windowMs, changed, retryMs = 30000) {
    this.env = env;
    this.windowMs = windowMs;
    this.changed = changed;
    this.retryMs = retryMs;
  }
  onReady = () => this.subscribe();
  start(conn, ids) {
    if (this.conn === conn && this.ids.join("|") === ids.join("|") && this.unsub)
      return;
    this.stop();
    this.conn = conn;
    this.ids = ids;
    conn.addEventListener?.("ready", this.onReady);
    this.subscribe();
  }
  stop() {
    this.env.clearTimeout(this.retry);
    this.retry = undefined;
    this.conn?.removeEventListener?.("ready", this.onReady);
    this.unsub?.then((u) => u?.());
    this.unsub = undefined;
    this.conn = undefined;
    this.gen++;
  }
  subscribe() {
    const conn = this.conn;
    if (!conn || !this.ids.length)
      return;
    this.unsub?.then((u) => u?.());
    this.env.clearTimeout(this.retry);
    const gen = ++this.gen;
    const ids = this.ids;
    this.buf.begin();
    this.unsub = conn.subscribeMessage((msg) => {
      if (gen !== this.gen)
        return;
      this.buf.apply(msg, ids);
      this.changed();
    }, {
      type: "history/stream",
      entity_ids: ids,
      start_time: new Date(this.env.now() - this.windowMs).toISOString(),
      include_start_time_state: true,
      significant_changes_only: false,
      minimal_response: true,
      no_attributes: true
    }, { resubscribe: false }).catch(() => {
      if (gen === this.gen)
        this.retry = this.env.setTimeout(() => this.subscribe(), this.retryMs);
      return;
    });
  }
  trim() {
    this.buf.trim(this.env.now() - this.windowMs);
  }
}
var toNextMinute = (now) => 60000 - now % 60000 + 20;

class Ticker {
  env;
  tick;
  t;
  shown = -1;
  constructor(env, tick) {
    this.env = env;
    this.tick = tick;
  }
  start() {
    this.stop();
    this.shown = Math.floor(this.env.now() / 60000);
    this.schedule();
  }
  stop() {
    this.env.clearTimeout(this.t);
    this.t = undefined;
  }
  schedule() {
    this.t = this.env.setTimeout(() => {
      if (!this.env.hidden())
        this.run();
      this.schedule();
    }, toNextMinute(this.env.now()));
  }
  run() {
    this.shown = Math.floor(this.env.now() / 60000);
    this.tick();
  }
  visible() {
    if (this.t === undefined)
      return;
    if (Math.floor(this.env.now() / 60000) !== this.shown)
      this.run();
    this.stop();
    this.schedule();
  }
}
function announce(live, text, nextFrame) {
  live.textContent = "";
  nextFrame(() => {
    live.textContent = text;
  });
}

// src/morph.ts
var el = (n) => n.nodeType === 1;
var ownKey = (n) => el(n) ? n.getAttribute("data-key") || n.getAttribute("data-go") || n.getAttribute("id") || null : null;
function keyOf(n) {
  const k = ownKey(n);
  if (k !== null || !el(n) || n.nodeName.includes("-"))
    return k;
  let c = n.firstChild;
  while (c && c.nodeType !== 1)
    c = c.nextSibling;
  const ck = c ? ownKey(c) : null;
  return ck === null ? null : "^" + ck;
}
var same2 = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName;
var focused = (n) => n.getRootNode?.()?.activeElement === n;
function patch(a, b) {
  if (!el(a) || !el(b)) {
    if (a.nodeValue !== b.nodeValue)
      a.nodeValue = b.nodeValue;
    return;
  }
  if (a.hasAttribute("data-keep"))
    return;
  const want = new Map(Array.from(b.attributes, (x) => [x.name, x.value]));
  for (const x of Array.from(a.attributes))
    if (!want.has(x.name))
      a.removeAttribute(x.name);
  for (const [k, v] of want)
    if (a.getAttribute(k) !== v)
      a.setAttribute(k, v);
  if (a.nodeName.includes("-"))
    return;
  morphChildren(a, b);
  const f = a;
  if ((a.nodeName === "INPUT" || a.nodeName === "TEXTAREA") && !focused(a)) {
    const v = b.getAttribute("value") ?? (a.nodeName === "TEXTAREA" ? b.value ?? "" : "");
    if (f.value !== v)
      f.value = v;
    if (a.nodeName === "INPUT" && f.checked !== b.hasAttribute("checked"))
      f.checked = b.hasAttribute("checked");
  } else if (a.nodeName === "OPTION") {
    if (f.selected !== b.hasAttribute("selected"))
      f.selected = b.hasAttribute("selected");
  }
}
function move(parent, n, ref) {
  const p = parent;
  if (typeof p.moveBefore === "function")
    try {
      p.moveBefore(n, ref);
      return;
    } catch {}
  parent.insertBefore(n, ref);
}
function lis(xs) {
  const tails = [];
  const prev = new Array(xs.length).fill(-1);
  for (let i = 0;i < xs.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (xs[tails[mid]] < xs[i])
        lo = mid + 1;
      else
        hi = mid;
    }
    if (lo > 0)
      prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const keep = new Set;
  for (let i = tails.length ? tails[tails.length - 1] : -1;i >= 0; i = prev[i])
    keep.add(i);
  return keep;
}
function morphChildren(from, to) {
  const olds = Array.from(from.childNodes);
  const index = new Map(olds.map((n, i) => [n, i]));
  const keyed = new Map;
  const unkeyed = [];
  for (const n of olds) {
    const k = keyOf(n);
    if (k !== null)
      keyed.set(k, [...keyed.get(k) ?? [], n]);
    else
      unkeyed.push(n);
  }
  const news = Array.from(to.childNodes);
  const used = new Set;
  let u = 0;
  const match = news.map((nt) => {
    const k = keyOf(nt);
    if (k !== null) {
      const q = keyed.get(k);
      const m = q?.find((x) => !used.has(x) && same2(x, nt));
      if (m)
        used.add(m);
      return m ?? null;
    }
    for (let j = u;j < unkeyed.length; j++)
      if (!used.has(unkeyed[j]) && same2(unkeyed[j], nt)) {
        used.add(unkeyed[j]);
        u = j + 1;
        return unkeyed[j];
      }
    return null;
  });
  for (const n of olds)
    if (!used.has(n))
      from.removeChild(n);
  const pos = match.map((m) => m ? index.get(m) : -1);
  const at = [];
  pos.forEach((p, i) => p >= 0 && at.push(i));
  const stay = new Set([...lis(at.map((i) => pos[i]))].map((j) => at[j]));
  let ref = null;
  for (let i = news.length - 1;i >= 0; i--) {
    const m = match[i];
    if (m) {
      if (!stay.has(i))
        move(from, m, ref);
      patch(m, news[i]);
      ref = m;
    } else {
      from.insertBefore(news[i], ref);
      ref = news[i];
    }
  }
}
function morphInto(target, html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  morphChildren(target, t.content);
}
function morphElement(target, html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  const b = t.content.firstElementChild;
  if (b)
    patch(target, b);
}

// src/home-glass-card.ts
var css = `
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
var header = (h) => h.kind === "alert" ? `<span class="chip ${h.level}">${h.level === "warning" ? "Warning" : "Caution"}</span>` : h.kind === "offline" ? `<span class="chip offline">Sensor offline</span>` : `<span class="quiet">Air ${h.grade}</span>`;
var well = (r) => {
  const lit = r.level === "caution" || r.level === "warning";
  return `<div class="w ${r.level}${lit ? " lit" : ""}"><div class="wi"><span class="lb">${chem(r.label)}</span><span class="vl"><span class="n">${esc(r.value)}</span>${r.unit ? `<span class="u">${esc(r.unit)}</span>` : ""}</span></div></div>`;
};
var row = (cls, rs) => rs.length ? `<div class="row ${cls}" style="--n:${rs.length}">${rs.map(well).join("")}</div>` : "";

class HomeGlassCard extends HTMLElement {
  config;
  last = [];
  root = this.attachShadow({ mode: "open" });
  _hass;
  today;
  unsubscribe;
  constructor() {
    super();
    this.root.addEventListener("click", (e) => {
      if (e.target.closest('[data-f="clear"]')) {
        this.setFilter({ room: "", show: "all", q: "" }, true);
        return;
      }
      const go = e.target.closest("[data-go]")?.dataset.go;
      if (!go)
        return;
      const [kind, arg] = [go.slice(0, go.indexOf(":")), go.slice(go.indexOf(":") + 1)];
      if (kind === "path") {
        e.preventDefault();
        if (this.config?.layout === "nav" && location.pathname === arg) {
          if (location.search) {
            history.replaceState(history.state, "", arg);
            window.dispatchEvent(new CustomEvent("location-changed"));
          }
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }
        this.root.querySelector("dialog.sheet")?.close();
        history.pushState(null, "", arg);
        window.dispatchEvent(new CustomEvent("location-changed"));
      } else if (kind === "more-info") {
        this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: arg }, bubbles: true, composed: true }));
      } else if (kind === "sheet" && arg === "windows") {
        const d = this.root.querySelector("dialog.sheet");
        if (!d || !this._hass || !this.config?.windows)
          return;
        this.opener = e.target.closest("[data-go]") ?? undefined;
        this.openerGo = go;
        this.winUi = {};
        this.sheetKind = "windows";
        d.innerHTML = renderWindowsSheet(this.windowStates(), this.winUi, Date.now()) + WIN_LIVE;
        d.showModal();
        d.querySelector("#sh-t")?.focus();
      } else if (kind === "win-set" || kind === "win-undo" || kind === "win-fix") {
        this.onWindow(kind, arg);
      } else if (kind === "pur-set" || kind === "pur-undo" || kind === "pur-again" || kind === "pur-all") {
        this.onPurifier(go);
      } else if (kind === "sheet") {
        const d = this.root.querySelector("dialog.sheet");
        if (!d || !this._hass || !this.config)
          return;
        this.sheetKind = "limits";
        const o = this.outdoor();
        const out = o ? outdoorProblem(o) : undefined;
        d.innerHTML = renderSheet(homeView(this.config, this._hass.states, this.today), this.config.status_path ? "path:" + this.config.status_path : "", out ? [out] : []);
        d.showModal();
        d.querySelector("#sh-t")?.focus();
      } else if (kind === "event") {
        const d = this.root.querySelector("dialog.sheet");
        const now = Date.now();
        const entries = this.historyEntries();
        const all = pairEntries(entries, now);
        const item = [...collapseRuns(all, this.metaOf()), ...all].find((i) => itemKey(i) === arg);
        if (!d || !item)
          return;
        this.opener = e.target.closest("[data-go]") ?? undefined;
        this.openerGo = go;
        const story = storyFor(item, this.stories(entries, all, now));
        d.innerHTML = story ? renderStorySheet(story, item, all, now, Math.round((this.config?.hours ?? 240) / 24)) : renderEventSheet(item, this.metaOf()(item), now, all);
        d.showModal();
        d.querySelector("#sh-t")?.focus();
        const here = d.querySelector('[aria-current="step"]');
        const body = d.querySelector(".shb");
        if (here && body) {
          const pin = d.querySelector(".stm");
          const pinned = pin && getComputedStyle(pin).position === "sticky" ? pin.offsetHeight : 0;
          if (here.offsetTop + here.offsetHeight > body.scrollTop + body.clientHeight)
            body.scrollTop = Math.max(0, here.offsetTop - pinned - 8);
        }
      } else if (kind === "fold" || kind === "details") {
        const b = e.target.closest("[data-go]");
        const d = b.closest("dialog");
        if (kind === "fold") {
          const open = b.dataset.open !== "1";
          b.dataset.open = open ? "1" : "";
          d?.querySelectorAll(`[data-fold="${CSS.escape(arg)}"]`).forEach((x) => x.hidden = !open);
          b.textContent = open ? "Show fewer" : `Show all ${b.dataset.n ?? ""}`.trim();
        } else {
          const open = b.getAttribute("aria-expanded") !== "true";
          b.setAttribute("aria-expanded", String(open));
          const x = d?.querySelector("#st-dt");
          if (x)
            x.hidden = !open;
          b.querySelector("ha-icon")?.setAttribute("icon", open ? "mdi:chevron-up" : "mdi:chevron-down");
        }
      } else if (kind === "close") {
        this.root.querySelector("dialog.sheet")?.close();
      } else if (kind === "run") {
        this._hass?.callService?.(arg.split(".")[0], "turn_on", { entity_id: arg });
      }
    });
    this.root.addEventListener("change", (e) => {
      const el = e.target;
      const key = el.dataset?.f;
      if (key === "room" || key === "show")
        this.setFilter({ ...this.filter, [key]: el.value }, true);
    });
    this.root.addEventListener("input", (e) => {
      const el = e.target;
      if (el.dataset?.f !== "q")
        return;
      clearTimeout(this.typing);
      this.typing = window.setTimeout(() => this.setFilter({ ...this.filter, q: el.value.trim() }, false), 150);
    });
  }
  filter = { room: "", show: "all", q: "" };
  typing;
  isLog = () => this.config?.layout === "history" && this.config.mode === "log";
  setFilter(f, redrawControls) {
    this.filter = f;
    history.replaceState(history.state, "", location.pathname + filterQuery(f));
    this.renderLog(redrawControls);
  }
  rooms() {
    return [...new Set(this.logsOf().map((l) => l.room ?? l.label ?? ""))].sort((a, b) => a.localeCompare(b));
  }
  renderLog(redrawControls) {
    const c = this.config;
    const out = this.root.querySelector(".out");
    const results = renderResults(this.historyItems(), Date.now(), this.filter, this.rooms(), this.metaOf(), Math.round((c.hours ?? 240) / 24));
    if (!out || redrawControls) {
      const key = this.root.activeElement?.dataset?.f;
      morphInto(this.frame(`<style>${activityCss}${sheetCss}${eventSheetCss}${storyCss}</style>`, "gl"), `${renderControls(this.filter, this.rooms())}<div class="out">${results}</div>`);
      if (key && !this.root.activeElement)
        this.root.querySelector(`[data-f="${key}"]`)?.focus();
    } else
      morphInto(out, results);
  }
  opener;
  openerGo;
  storyCache;
  stories(entries, items, now) {
    const key = [this.histStart, Math.floor(now / 60000), entries.length, this.feed?.buf.version ?? 0].join("|");
    if (this.storyCache?.key !== key)
      this.storyCache = { key, stories: buildStories(entries, items, this.metaOf(), now, this.histStart, { days: Math.round((this.config?.hours ?? 240) / 24) }) };
    return this.storyCache.stories;
  }
  sheetKind;
  winUi = {};
  winTimer;
  windowStates(now = Date.now()) {
    const w = this.config?.windows;
    const h = this._hass;
    if (!w || !h)
      return [];
    return w.items.map((c) => windowState(c, h.states[c.entity]?.state, this.winRows(c.log), now, h.user?.name ?? ""));
  }
  winRowCache = new Map;
  winRows(log) {
    if (!log)
      return [];
    const v = this.feed?.buf.ver[log] ?? -1;
    const c = this.winRowCache.get(log);
    if (c && c.v === v)
      return c.rows;
    const rows = parseWinRows(this.hist[log] ?? []);
    this.winRowCache.set(log, { v, rows });
    return rows;
  }
  refreshWindows(focus) {
    const d = this.root.querySelector("dialog.sheet");
    if (!d?.open || this.sheetKind !== "windows")
      return;
    this.winKey = this.windowsKey();
    const had = this.root.activeElement?.dataset?.go;
    const sh = d.querySelector(".wsh");
    if (sh)
      morphElement(sh, renderWindowsSheet(this.windowStates(), this.winUi, Date.now()));
    else
      d.innerHTML = renderWindowsSheet(this.windowStates(), this.winUi, Date.now()) + WIN_LIVE;
    if (this.winUi.announce) {
      const live = d.querySelector(".wlive");
      if (live)
        announce(live, this.winUi.announce, (fn) => requestAnimationFrame(fn));
      this.winUi.announce = undefined;
    }
    const want = focus === "#sl-t" ? d.querySelector("#sl-t") : focus ? d.querySelector(`[data-go="${CSS.escape(focus)}"]`) : null;
    const active = this.root.activeElement;
    if (want && want !== active)
      want.focus();
    else if (!want && (!active || !active.isConnected) && had)
      d.querySelector(`[data-go="${CSS.escape(had)}"]`)?.focus();
  }
  winKey = [];
  windowsKey() {
    const items = this.config?.windows?.items ?? [];
    return [this.winUi, Math.floor(Date.now() / 60000), ...items.flatMap((c) => [this._hass?.states[c.entity], c.log ? this.feed?.buf.ver[c.log] ?? -1 : -1])];
  }
  onWindow(kind, arg) {
    const h = this._hass;
    const w = this.config?.windows;
    if (!h || !w)
      return;
    const [script, service] = (w.fix ?? "script.window_fix").split(".");
    const states = this.windowStates();
    const byId = (id) => states.find((s) => s.cfg.id === id);
    const had = (id) => {
      const log = w.items.find((x) => x.id === id)?.log;
      return rowsBefore(this.winRows(log));
    };
    const fix = (id, what, of) => Promise.resolve(h.callService?.(script, service, { window: id, fix: what, ...of !== undefined ? { of } : {} }));
    const failAfter = (id, focus) => {
      clearTimeout(this.winTimer);
      this.winTimer = window.setTimeout(() => {
        if (this.winUi.status?.id !== id || this.winUi.status.kind !== "saving")
          return;
        this.winUi = { status: { id, kind: "failed", text: "Not saved: try again" }, announce: "Not saved: try again" };
        this.refreshWindows(focus);
      }, 1e4);
    };
    if (kind === "win-set") {
      const [id, to] = arg.split(":");
      const s = byId(id);
      if (!s || s.state === to || this.winUi.saving)
        return;
      this.winUi = { saving: { id, to, since: Date.now(), before: had(id) } };
      h.callService?.("input_boolean", to === "open" ? "turn_on" : "turn_off", { entity_id: s.cfg.entity });
      clearTimeout(this.winTimer);
      this.winTimer = window.setTimeout(() => {
        if (this.winUi.saving?.id !== id)
          return;
        this.winUi = { status: { id, kind: "failed", text: "Not saved: try again" }, announce: "Not saved: try again" };
        this.refreshWindows(`win-set:${id}:${to}`);
      }, 1e4);
      this.refreshWindows(`win-set:${id}:${to}`);
    } else if (kind === "win-undo") {
      const s = byId(arg);
      if (!s)
        return;
      const st = this.winUi.status;
      const ofs = st?.id === arg && st.kind === "saved" ? st.ofs : undefined;
      if (!ofs?.length)
        return;
      const back = st.text === "Recorded" ? `Undone: back to ${s.state === "open" ? "closed" : "open"}` : "Undone";
      const focus = `win-set:${arg}:${s.state === "open" ? "closed" : "open"}`;
      this.winUi = { status: { id: arg, kind: "saving", text: "Saving…" } };
      this.refreshWindows(focus);
      (async () => {
        try {
          for (const of of ofs)
            await fix(arg, "undo", of);
          this.winUi = { status: { id: arg, kind: "undone", text: back }, announce: `${s.cfg.label ?? s.cfg.name}: ${back.toLowerCase()}` };
        } catch {
          this.winUi = { status: { id: arg, kind: "failed", text: "Not undone: try again" }, announce: "Not undone: try again" };
        }
        this.refreshWindows(focus);
      })();
    } else if (kind === "win-fix") {
      const [step, id, what] = arg.split(":");
      if (step === "open") {
        this.winUi = { over: { step: "pick" } };
        this.refreshWindows("#sl-t");
      } else if (step === "close") {
        this.winUi = {};
        this.refreshWindows("win-fix:open");
      } else if (step === "back") {
        this.winUi = { over: { step: "pick" } };
        this.refreshWindows("#sl-t");
      } else if (step === "pick" && id) {
        this.winUi = { over: { step: "choose", id } };
        this.refreshWindows("#sl-t");
      } else if (step === "do" && id && what) {
        const s = byId(id);
        if (!s)
          return;
        const a = fixAnnounce(s, what);
        this.winUi = { status: { id, kind: "saving", text: "Saving…", since: Date.now(), want: rowsWritten(what), before: had(id), done: a.status, say: a.announce } };
        failAfter(id, "win-fix:open");
        fix(id, what).then(() => {
          const st = this.winUi.status;
          if (st?.id !== id || st.kind !== "saving")
            return;
          clearTimeout(this.winTimer);
          this.winUi = { status: { ...st, kind: "saved", text: st.done ?? "Recorded" }, announce: st.say };
          this.winUndoRow();
          this.refreshWindows();
        }, () => {
          if (this.winUi.status?.id !== id || this.winUi.status.kind !== "saving")
            return;
          clearTimeout(this.winTimer);
          this.winUi = { status: { id, kind: "failed", text: "Not saved: try again" }, announce: "Not saved: try again" };
          this.refreshWindows("win-fix:open");
        });
        this.refreshWindows("win-fix:open");
      }
    }
  }
  windowsChanged() {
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
    if (k.length === this.winKey.length && k.every((x, i) => x === this.winKey[i]))
      return;
    this.refreshWindows();
  }
  winUndoRow() {
    const st = this.winUi.status;
    if (!st || st.kind !== "saved" && st.kind !== "saving" || st.ofs || st.since === undefined || !st.want || !st.before)
      return;
    const cfg = this.config?.windows?.items.find((w) => w.id === st.id);
    const ofs = cfg?.log ? undoTargets(this.winRows(cfg.log), st.since, st.want, st.before) : undefined;
    if (!ofs)
      return;
    if (st.kind === "saving") {
      clearTimeout(this.winTimer);
      this.winUi = { status: { ...st, kind: "saved", text: st.done ?? "Recorded", ofs }, announce: st.say };
    } else
      st.ofs = ofs;
  }
  purUi = {};
  purTimer;
  purKey = [];
  purArrived = "";
  purEntryCache = new Map;
  purRows(log) {
    if (!log)
      return [];
    const v = this.feed?.buf.ver[log] ?? -1;
    const c = this.purEntryCache.get(log);
    if (c && c.v === v)
      return c.rows;
    const rows = parseEntries(this.hist[log] ?? [], log);
    this.purEntryCache.set(log, { v, rows });
    return rows;
  }
  purStates() {
    const h = this._hass;
    if (!h)
      return [];
    const st = h.states;
    return (this.config?.purifiers?.items ?? []).map((c) => purState(c, st, this.purRows(c.log)));
  }
  purRowsOf = (room) => this.purRows(this.config?.purifiers?.items.find((x) => x.room === room)?.log);
  purifierKey() {
    const items = this.config?.purifiers?.items ?? [];
    return [this.purUi, Math.floor(Date.now() / 60000), ...items.flatMap((c) => [c.fan, c.mode, c.paused, c.resume].map((e) => e ? this._hass?.states[e] : undefined)), ...items.map((c) => c.log ? this.feed?.buf.ver[c.log] ?? -1 : -1)];
  }
  purifierChanged() {
    const next = purSettle(this.purUi, this.purStates(), this.purRowsOf);
    if (next !== this.purUi) {
      if (!next.saving)
        clearTimeout(this.purTimer);
      this.purUi = next;
    }
    const k = this.purifierKey();
    if (k.length === this.purKey.length && k.every((x, i) => x === this.purKey[i]))
      return;
    this.renderPurifier();
  }
  renderPurifier() {
    const p = this.config?.purifiers;
    if (!p || !this._hass)
      return;
    this.purKey = this.purifierKey();
    const states = this.purStates();
    const region = this.frame(`<style>${windowsCss}${purifierCss}</style>`, "pr", false);
    if (!this.root.querySelector(".plive"))
      region.insertAdjacentHTML("afterend", PUR_LIVE);
    const had = this.root.activeElement?.dataset?.go;
    morphInto(region, p.all ? renderPurifierAll(states, this.purUi) : states[0] ? renderPurifierRow(states[0], this.purUi, Date.now()) : "");
    const active = this.root.activeElement;
    if ((!active || !active.isConnected) && had)
      this.root.querySelector(`[data-go="${CSS.escape(had)}"]`)?.focus();
    if (this.purUi.announce) {
      const live = this.root.querySelector(".plive");
      if (live)
        announce(live, this.purUi.announce, (fn) => requestAnimationFrame(fn));
      this.purUi = { ...this.purUi, announce: undefined };
    }
    this.purArrive();
  }
  purArrive() {
    if (!this.isConnected || !purArriving(location.search, location.href, this.purArrived, this.config?.purifiers))
      return;
    this.purArrived = location.href;
    requestAnimationFrame(() => {
      this.scrollIntoView({ block: "center" });
      PUR_FOCUS.map((q) => this.root.querySelector(q)).find(Boolean)?.focus({ preventScroll: true });
    });
  }
  onPurifier(go) {
    const h = this._hass;
    const p = this.config?.purifiers;
    if (!h || !p)
      return;
    const { ui, call } = purTap(this.purUi, go, this.purStates(), p, Date.now());
    if (!call)
      return;
    this.purUi = ui;
    const since = ui.saving.since;
    const fail = () => {
      if (!this.purUi.saving)
        return;
      this.purUi = purFailed(this.purUi);
      this.renderPurifier();
    };
    clearTimeout(this.purTimer);
    this.purTimer = window.setTimeout(fail, 1e4);
    Promise.resolve(h.callService?.(...purServiceCall(call))).then((res) => {
      this.purUi = purCalled(this.purUi, since, contextId(res));
    }, fail);
    this.renderPurifier();
    this.purifierChanged();
  }
  levelGone;
  outdoor() {
    const c = this.config;
    if (!c?.outdoor || !this._hass)
      return;
    const states = this._hass.states;
    const now = Date.now();
    if (states[c.outdoor.level])
      this.levelGone = undefined;
    else
      this.levelGone ??= now;
    return outdoorView(c, states, c.outdoor.log ? this.hist[c.outdoor.log] ?? [] : [], c.windows?.items.length ? this.windowStates() : undefined, now, this.levelGone);
  }
  outdoorHtml() {
    const o = this.outdoor();
    return o ? { level: o.level, html: outdoorPanel(o, Date.now()) } : undefined;
  }
  windowsTile() {
    if (!this.config?.windows?.items.length)
      return;
    const t = tileText(this.windowStates(), Date.now());
    return { html: renderWindowsTile(t), open: t.open };
  }
  wireSheet(d) {
    d.addEventListener("click", (e) => {
      if (e.target === d)
        d.close();
    });
    d.addEventListener("close", () => {
      this.sheetKind = undefined;
      this.winUi = {};
      clearTimeout(this.winTimer);
      const again = this.openerGo ? this.root.querySelector(`[data-go="${CSS.escape(this.openerGo)}"]`) : null;
      const back = this.opener?.isConnected ? this.opener : again ?? this.root.querySelector('[data-go="sheet:limits"]');
      this.opener = undefined;
      this.openerGo = undefined;
      back?.focus();
    });
  }
  hiding = false;
  purPath = "";
  onLocation = () => {
    if (this.config?.layout === "nav")
      this.renderNavBar();
    if (this.config?.layout === "purifier") {
      if (this.purPath && this.purPath !== location.pathname && this.purUi.status)
        this.purUi = {};
      this.purPath = location.pathname;
      if (this._hass)
        this.renderPurifier();
    }
    if (this.isLog()) {
      const f = parseFilter(location.search);
      if (filterQuery(f) !== filterQuery(this.filter)) {
        this.filter = f;
        this.renderLog(true);
      }
    }
  };
  renderNavBar() {
    const c = this.config;
    morphInto(this.frame(`<style>${navCss}</style>`, "nv", false), renderNav(c.tabs, location.pathname, c.label));
  }
  syncTabs() {
    const want = this.isConnected && this.config?.layout === "nav" && this.config.hide_tabs !== false;
    if (want && !this.hiding)
      hideTabs(this);
    if (!want && this.hiding)
      releaseTabs(this);
    this.hiding = !!want;
  }
  feed;
  get hist() {
    return this.feed?.buf.rows ?? {};
  }
  get histStart() {
    return this.feed?.buf.start;
  }
  statusState;
  ticker;
  frameKey = "";
  frame(style, region, dialog = true) {
    const key = style.length + "|" + region;
    let el = this.root.querySelector(`.${region}`);
    if (this.frameKey !== key || !el) {
      this.root.innerHTML = `${style}<div class="${region}"></div>${dialog ? `<dialog class="sheet" data-keep aria-labelledby="sh-t"></dialog>` : ""}`;
      if (dialog)
        this.wireSheet(this.root.querySelector("dialog.sheet"));
      this.frameKey = key;
      el = this.root.querySelector(`.${region}`);
    }
    return el;
  }
  logsOf() {
    const c = this.config;
    if (c.layout === "home")
      return c.activity?.logs ?? [];
    return c.logs?.length ? c.logs : [{ entity: c.entity, label: "" }];
  }
  entryCache;
  historyEntries() {
    const v = this.feed?.buf.version ?? -1;
    if (this.entryCache && this.entryCache.v === v && this.entryCache.start === this.histStart)
      return this.entryCache.entries;
    const entries = this.parseAll();
    this.entryCache = { v, start: this.histStart, entries };
    return entries;
  }
  parseAll() {
    const c = this.config;
    const multi = c.layout === "home" || !!c.logs?.length;
    return this.logsOf().flatMap((l) => parseEntries(this.hist[l.entity] ?? [], multi ? l.entity : undefined, {
      durations: (l.type ?? "purifier") === "purifier",
      windowStart: this.histStart
    }));
  }
  historyItems() {
    return pairEntries(this.historyEntries(), Date.now());
  }
  metaOf() {
    const by = new Map(this.logsOf().map((l) => [l.entity, { room: l.room ?? l.label ?? "", device: l.device ?? "", type: l.type ?? "", entity: l.target, monitor: l.monitor }]));
    const none = { room: "", device: "", type: "" };
    return (i) => by.get(i.entry.source ?? "") ?? none;
  }
  activityHtml() {
    const a = this.config?.activity;
    if (!a?.logs?.length)
      return "";
    const now = Date.now();
    const items = this.historyItems();
    if (a.show === "problems") {
      const p = openProblem(items, now, a.problem_hours ?? 24, this.metaOf());
      const to = a.problems_path ?? a.path;
      return p ? renderHistoryButton([p], now, a.name ?? "Activity log", to ? "path:" + to : "", undefined, this.metaOf()) : "";
    }
    return renderHistoryButton(items, now, a.name ?? "Activity log", a.path ? "path:" + a.path : "", undefined, this.metaOf());
  }
  statusText() {
    const c = this.config;
    const h = this._hass;
    const st = c.status ? h?.states[c.status] : undefined;
    if (!c.status || !st)
      return;
    const parts = (c.status_content ?? ["state"]).map((k) => k === "state" ? h?.formatEntityState?.(st) ?? st.state : h?.formatEntityAttributeValue?.(st, k) ?? String(st.attributes?.[k] ?? ""));
    return { text: parts.filter((x) => x && x !== "unknown").join(" · "), on: st.state === "on" };
  }
  histChanged() {
    this.renderHistory();
    if (this.sheetKind === "windows")
      this.windowsChanged();
  }
  startFeed() {
    const c = this.config;
    const conn = this._hass?.connection;
    const ids = c && c.layout !== "nav" ? this.histIds() : [];
    if (!c || !this.isConnected || !ids.length)
      return;
    const windowMs = (c.hours ?? 240) * 3600000;
    this.feed ??= new HistoryFeed({ now: () => Date.now(), setTimeout: (f, ms) => window.setTimeout(f, ms), clearTimeout: (t) => window.clearTimeout(t) }, windowMs, () => this.histChanged());
    if (conn?.subscribeMessage)
      this.feed.start(conn, ids);
  }
  onTick = () => {
    this.feed?.trim();
    if (this.config?.layout === "purifier") {
      this.purifierChanged();
      return;
    }
    this.renderHistory();
    if (this.sheetKind === "windows")
      this.windowsChanged();
  };
  onVisible = () => {
    if (!document.hidden)
      this.ticker?.visible();
  };
  histIds() {
    const c = this.config;
    const pur = (c?.purifiers?.items ?? []).map((x) => x.log).filter((e) => !!e);
    if (c?.layout === "purifier")
      return [...new Set(pur)];
    const w = c?.layout === "home" ? [...(c.windows?.items ?? []).map((x) => x.log), c.outdoor?.log, ...pur].filter((e) => !!e) : [];
    return [...new Set([...this.logsOf().map((l) => l.entity), ...w])];
  }
  renderHistory() {
    const c = this.config;
    if (c.layout === "purifier") {
      this.purifierChanged();
      return;
    }
    if (c.layout === "home") {
      if (this._hass)
        this.render(this._hass);
      return;
    }
    if (c.mode === "log") {
      this.renderLog(false);
      return;
    }
    const now = Date.now();
    const items = this.historyItems();
    const region = this.frame(`<style>${historyCss}${sheetCss}${eventSheetCss}${storyCss}</style>`, "hv", c.mode === "list");
    morphInto(region, c.mode === "list" ? renderHistoryList(items, now, c.name ?? "Activity log", this.metaOf()) : renderHistoryButton(items, now, c.name ?? "Activity log", c.path ? "path:" + c.path : "", this.statusText()));
  }
  setConfig(config) {
    this.config = validate(config);
    this.syncTabs();
    this.feed?.stop();
    this.feed = undefined;
    this.entryCache = undefined;
    this.winRowCache.clear();
    this.purEntryCache.clear();
    this.purUi = {};
    this.purKey = [];
    if (this.isConnected)
      this.startTicker();
    if (this.config.layout === "history") {
      if (this.config.mode === "log")
        this.filter = parseFilter(location.search);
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
      if (this._hass)
        this.renderPurifier();
      return;
    }
    this.last = [];
    this.startFeed();
    this.stopForecast();
  }
  set hass(hass) {
    this._hass = hass;
    if (hass.user?.name)
      setMe(hass.user.name);
    if (!this.config || this.config.layout === "nav")
      return;
    if (this.config.layout === "history") {
      this.classList.toggle("dark", !!hass.themes?.darkMode);
      this.startFeed();
      const st = this.config.status ? hass.states[this.config.status] : undefined;
      if (st !== this.statusState) {
        this.statusState = st;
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
    if (this.config.layout === "home" && this.config.weather && !this.unsubscribe && this.isConnected)
      this.startForecast();
    if (this.config.layout === "home")
      this.startFeed();
    const dark = !!hass.themes?.darkMode;
    const now = [dark, ...watched(this.config).map((e) => hass.states[e])];
    if (now.length === this.last.length && now.every((s, i) => s === this.last[i]))
      return;
    this.last = now;
    this.classList.toggle("dark", dark);
    this.render(hass);
    if (this.sheetKind === "windows")
      this.windowsChanged();
  }
  connectedCallback() {
    this.syncTabs();
    this.startTicker();
    document.addEventListener("visibilitychange", this.onVisible);
    this.startFeed();
    window.addEventListener("location-changed", this.onLocation);
    window.addEventListener("popstate", this.onLocation);
    this.onLocation();
    if (this._hass && this.config?.layout === "home" && this.config.weather && !this.unsubscribe)
      this.startForecast();
  }
  disconnectedCallback() {
    this.syncTabs();
    this.ticker?.stop();
    this.ticker = undefined;
    document.removeEventListener("visibilitychange", this.onVisible);
    this.feed?.stop();
    window.removeEventListener("location-changed", this.onLocation);
    window.removeEventListener("popstate", this.onLocation);
    this.root.querySelector("dialog.sheet")?.close();
    this.stopForecast();
    clearTimeout(this.purTimer);
    if (this.purUi.status || this.purUi.saving)
      this.purUi = {};
    this.purArrived = "";
  }
  startTicker() {
    const c = this.config;
    const timed = c?.layout === "history" || c?.layout === "purifier" || !!c?.activity?.logs?.length || !!c?.windows?.items.length || !!c?.outdoor || !!c?.purifiers?.items.length;
    this.ticker?.stop();
    this.ticker = timed ? new Ticker({ now: () => Date.now(), setTimeout: (f, ms) => window.setTimeout(f, ms), clearTimeout: (t) => window.clearTimeout(t), hidden: () => document.hidden }, this.onTick) : undefined;
    this.ticker?.start();
  }
  forecastRetry;
  startForecast() {
    const conn = this._hass?.connection;
    if (!conn || !this.config?.weather)
      return;
    this.unsubscribe = conn.subscribeMessage((msg) => {
      this.today = msg.forecast?.[0];
      if (this._hass)
        this.render(this._hass);
    }, { type: "weather/subscribe_forecast", forecast_type: "daily", entity_id: this.config.weather }).catch(() => {
      this.unsubscribe = undefined;
      clearTimeout(this.forecastRetry);
      this.forecastRetry = window.setTimeout(() => {
        if (this.isConnected && this._hass && !this.unsubscribe)
          this.startForecast();
      }, 60000);
      return () => {};
    });
  }
  stopForecast() {
    clearTimeout(this.forecastRetry);
    this.unsubscribe?.then((u) => u());
    this.unsubscribe = undefined;
  }
  render(hass) {
    const config = this.config;
    if (config.layout === "home") {
      const pur = config.purifiers?.items.length ? purHomeLine(this.purStates(), config.purifiers.path, Date.now()) : "";
      morphInto(this.frame(`<style>${homeCss}${historyCss}${windowsCss}${outdoorCss}${purHomeCss}</style>`, "hm"), renderHome(homeView(config, hass.states, this.today), config, this.activityHtml(), this.windowsTile(), this.outdoorHtml(), pur));
      return;
    }
    const rooms = view(config, hass.states);
    morphInto(this.frame(`<style>${css}</style>`, "rooms", false), `${rooms.map((r) => `<button class="room" data-go="${r.path ? "path:" + r.path : ""}" aria-label="${esc(spoken(r.label))}"><div class="hd"><span class="nm">${esc(r.name)}</span>${header(r.header)}</div><div class="wells">${row("r1", r.primary)}${row("r2", r.secondary)}</div></button>`).join("")}`);
  }
  getCardSize() {
    if (this.config?.layout === "nav")
      return 1;
    if (this.config?.layout === "purifier")
      return 2;
    if (this.config?.layout === "history")
      return this.config.mode === "button" || !this.config.mode ? 1 : 6;
    return this.config?.layout === "home" ? 10 : (this.config?.rooms.length ?? 1) * 4;
  }
  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }
}
customElements.define("home-glass-card", HomeGlassCard);
window.customCards ??= [];
window.customCards.push({
  type: "home-glass-card",
  name: "Home Glass Card",
  description: "Each room as a raised console module; only abnormal readings light up."
});
