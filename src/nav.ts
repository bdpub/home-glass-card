// layout: nav — the app's bottom tab bar, placed in each view's sticky footer (HA sections view `footer.card`).
// Icon above a one-word label (Apple HIG, Tab bars); the current tab is marked by a filled icon, bold label and a
// filled pill (not colour alone) plus aria-current="page".

export interface NavTab {
  name: string;
  icon: string; // shown when not current (outline)
  active_icon?: string; // shown when current (filled); defaults to icon
  path: string; // where the tab goes, e.g. /my-home/living-room
  match?: string[]; // other path prefixes that belong to this tab (drill-downs), e.g. ["/air-quality"]
}

export const navCss = `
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Index of the tab owning `pathname`: longest matching prefix among each tab's path and match list; -1 if none. */
export function activeTab(tabs: NavTab[], pathname: string): number {
  let best = -1;
  let len = -1;
  tabs.forEach((t, i) => {
    for (const p of [t.path, ...(t.match ?? [])]) {
      const hit = pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/");
      if (hit && p.length > len) {
        best = i;
        len = p.length;
      }
    }
  });
  return best;
}

export function renderNav(tabs: NavTab[], pathname: string, label = "Sections"): string {
  const cur = activeTab(tabs, pathname);
  return `<div class="slot" aria-hidden="true"></div><div class="pin"><div class="bar${tabs.length <= 3 ? " compact" : ""}"><nav class="tabbar" aria-label="${esc(label)}" style="--n:${tabs.length}">${tabs
    .map((t, i) => {
      const on = i === cur;
      return `<a class="tab" href="${esc(t.path)}" data-go="path:${esc(t.path)}"${on ? ' aria-current="page"' : ""}><ha-icon icon="${esc(
        on ? (t.active_icon ?? t.icon) : t.icon,
      )}" aria-hidden="true"></ha-icon><span class="tl">${esc(t.name)}</span></a>`;
    })
    .join("")}</nav></div></div>`;
}

/** Rules injected into hui-root's shadow root: hide only the view tabs in the top row (☰ and ⋮ stay); never in edit mode.
 *  visibility (not display) keeps ha-tab-group's flex-grow, so the ⋮ stays at the trailing edge. */
export const HIDE_TABS_CSS = `div:not(.edit-mode) > .header .toolbar > ha-tab-group { visibility: hidden; }`;

/** The hui-root that hosts `el`, found by walking up through shadow roots. */
export function findHuiRoot(el: Node): HTMLElement | undefined {
  let n: Node | undefined = el;
  while (n) {
    const r = n.getRootNode();
    if (!(r instanceof ShadowRoot)) return undefined;
    if (r.host.localName === "hui-root") return r.host as HTMLElement;
    n = r.host;
  }
  return undefined;
}

let users = 0; // nav cards currently connected (the next view's card can connect before the old one leaves)
export function hideTabs(el: Node): void {
  users++;
  const sr = findHuiRoot(el)?.shadowRoot;
  if (sr && !sr.getElementById("hgc-hide-tabs")) {
    const st = document.createElement("style");
    st.id = "hgc-hide-tabs";
    st.textContent = HIDE_TABS_CSS;
    sr.appendChild(st);
  }
}
export function releaseTabs(el: Node): void {
  users = Math.max(0, users - 1);
  const sr = findHuiRoot(el)?.shadowRoot;
  requestAnimationFrame(() => {
    if (!users) sr?.getElementById("hgc-hide-tabs")?.remove();
  });
}
