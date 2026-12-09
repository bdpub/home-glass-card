import { describe, expect, test } from "bun:test";
import { type MNode, lis, morphChildren } from "./morph";

// A small fake DOM: just what morph uses (bun's test runner has no DOM).
let focusedNode: N | null = null;
let moves = 0;
const contains = (a: N, b: N | null): boolean => !!b && (a === b || a.kids.some((k) => contains(k, b)));
class N implements MNode {
  parentNode: N | null = null;
  value?: string;
  checked?: boolean;
  selected?: boolean;
  getRootNode = () => ({ activeElement: focusedNode });
  focus = () => void (focusedNode = this);
  kids: N[] = [];
  attrs = new Map<string, string>();
  constructor(
    public nodeType: number,
    public nodeName: string,
    public nodeValue: string | null = null,
  ) {}
  get childNodes() {
    return this.kids;
  }
  get firstChild() {
    return this.kids[0] ?? null;
  }
  get nextSibling(): N | null {
    const p = this.parentNode;
    return p ? (p.kids[p.kids.indexOf(this) + 1] ?? null) : null;
  }
  get attributes() {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  getAttribute = (n: string) => this.attrs.get(n) ?? null;
  setAttribute = (n: string, v: string) => void this.attrs.set(n, v);
  removeAttribute = (n: string) => void this.attrs.delete(n);
  hasAttribute = (n: string) => this.attrs.has(n);
  insertBefore(n: MNode, ref: MNode | null) {
    const x = n as N;
    if (x.parentNode === this) {
      moves++; // a node on screen moved (a new one taken from the template is not a move)
      if (contains(x, focusedNode)) focusedNode = null; // a move removes the node first: focus is lost
    }
    x.parentNode?.kids.splice(x.parentNode.kids.indexOf(x), 1);
    const i = ref ? this.kids.indexOf(ref as N) : this.kids.length;
    this.kids.splice(i < 0 ? this.kids.length : i, 0, x);
    x.parentNode = this;
    return x;
  }
  removeChild(n: MNode) {
    if (contains(n as N, focusedNode)) focusedNode = null;
    this.kids.splice(this.kids.indexOf(n as N), 1);
    (n as N).parentNode = null;
    return n;
  }
  get text(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? "") : this.kids.map((k) => k.text).join("");
  }
}
const h = (tag: string, attrs: Record<string, string> = {}, ...kids: (N | string)[]) => {
  const e = new N(1, tag.toUpperCase());
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.insertBefore(typeof k === "string" ? new N(3, "#text", k) : k, null);
  return e;
};
const rows = (...keys: string[]) => h("ol", {}, ...keys.map((k) => h("li", {}, h("button", { "data-go": `event:${k}` }, `row ${k}`))));

describe("morph: redraw in place, so focus and the VoiceOver cursor stay", () => {
  test("a sensor update: the tile keeps its node, only its text changes", () => {
    const tile = h("button", { "data-go": "sheet:windows", "aria-label": "Windows: all closed" }, "All closed");
    const root = h("div", {}, h("div", { class: "rooms" }, "71 °F"), tile);
    morphChildren(root, h("div", {}, h("div", { class: "rooms" }, "72 °F"), h("button", { "data-go": "sheet:windows", "aria-label": "Windows: all closed" }, "All closed")));
    expect(root.kids[1]).toBe(tile); // the focused node is still the one on screen
    expect(root.text).toBe("72 °FAll closed");
  });
  test("a new Activity row at the top: the others move, keeping their nodes (keyed by data-go)", () => {
    const list = rows("b", "a");
    const [b, a] = list.kids.map((li) => li.kids[0]);
    morphChildren(list, rows("c", "b", "a"));
    expect(list.kids.map((li) => li.text)).toEqual(["row c", "row b", "row a"]);
    // the button VoiceOver rests on is the same node, still on its own row (the <li> takes its button's key)
    expect(list.kids[1]!.kids[0]).toBe(b!);
    expect(list.kids[2]!.kids[0]).toBe(a!);
  });
  test("keyed children move rather than being rewritten", () => {
    const p = h("div", {}, h("button", { "data-go": "x" }, "X"), h("button", { "data-go": "y" }, "Y"));
    const [x, y] = p.kids;
    morphChildren(p, h("div", {}, h("button", { "data-go": "z" }, "Z"), h("button", { "data-go": "y" }, "Y"), h("button", { "data-go": "x" }, "X")));
    expect(p.kids.map((k) => k.text)).toEqual(["Z", "Y", "X"]);
    expect(p.kids[1]).toBe(y!);
    expect(p.kids[2]).toBe(x!);
  });
  test("the same key twice (two open windows' rows) and an empty data-go: every node stays", () => {
    const p = h("div", {}, h("button", { "data-go": "sheet:windows" }, "Den"), h("button", { "data-go": "sheet:windows" }, "Office"), h("button", { "data-go": "" }, "Studio"));
    const before = [...p.kids];
    morphChildren(p, h("div", {}, h("button", { "data-go": "sheet:windows" }, "Den"), h("button", { "data-go": "sheet:windows" }, "Office"), h("button", { "data-go": "" }, "Studio")));
    expect(p.kids).toEqual(before);
    expect(p.kids.every((k, i) => k === before[i])).toBe(true);
  });
  test("a custom element (<ha-icon>) keeps what it drew; only its attributes change", () => {
    const icon = h("ha-icon", { icon: "mdi:window-closed" }, h("svg"));
    const p = h("span", {}, icon);
    morphChildren(p, h("span", {}, h("ha-icon", { icon: "mdi:window-open" })));
    expect(p.kids[0]).toBe(icon);
    expect([icon.getAttribute("icon"), icon.kids.length]).toEqual(["mdi:window-open", 1]);
  });
  test("focus kept across a change above it: Winix Auto's row re-keyed at the top; nothing below moves", () => {
    const list = rows("run-1", "a", "b");
    const b = list.kids[2]!.kids[0]!;
    b.focus();
    moves = 0;
    morphChildren(list, rows("run-2", "a", "b"));
    expect([focusedNode === b, moves]).toEqual([true, 0]);
    expect(list.kids.map((li) => li.text)).toEqual(["row run-2", "row a", "row b"]);
  });
  test("focus kept on a Home tile when the Outside panel above it goes away", () => {
    const tile = h("button", { "data-go": "sheet:windows" }, "Windows");
    const home = h("div", {}, h("div", { "data-key": "outdoor" }, h("button", { "data-go": "sheet:limits" }, "Outside air")), h("div", { "data-key": "rooms" }, "rooms"), tile);
    tile.focus();
    moves = 0;
    morphChildren(home, h("div", {}, h("div", { "data-key": "rooms" }, "rooms"), h("button", { "data-go": "sheet:windows" }, "Windows")));
    expect([focusedNode === tile, moves, home.kids.length]).toEqual([true, 0, 2]);
  });
  test("a real reorder moves only what moved (the longest run in order stays)", () => {
    expect([...lis([3, 0, 1, 2, 4])].sort()).toEqual([1, 2, 3, 4]);
    const p = h("div", {}, ...["a", "b", "c", "d"].map((k) => h("button", { "data-go": k }, k)));
    const c = p.kids[2]!;
    c.focus();
    moves = 0;
    morphChildren(p, h("div", {}, ...["d", "a", "b", "c"].map((k) => h("button", { "data-go": k }, k))));
    expect(p.kids.map((k) => k.text)).toEqual(["d", "a", "b", "c"]);
    expect([moves, focusedNode === c]).toEqual([1, true]); // only "d" moved
  });
  test("form state: Clear filters empties the search field; the field being typed in is left alone; options follow", () => {
    const q = h("input", { "data-f": "q", value: "" });
    q.value = "bedroom"; // typed: the property, not the attribute
    const sel = h("select", {}, h("option", { value: "", selected: "" }, "All rooms"), h("option", { value: "den" }, "Den"));
    sel.kids[0]!.selected = false;
    sel.kids[1]!.selected = true; // chosen before Back
    const p = h("div", {}, q, sel);
    morphChildren(p, h("div", {}, h("input", { "data-f": "q", value: "" }), h("select", {}, h("option", { value: "", selected: "" }, "All rooms"), h("option", { value: "den" }, "Den"))));
    expect(q.value).toBe("");
    expect([sel.kids[0]!.selected, sel.kids[1]!.selected]).toEqual([true, false]);
    q.value = "bed";
    q.focus();
    morphChildren(p, h("div", {}, h("input", { "data-f": "q", value: "" }), h("select", {}, h("option", { value: "", selected: "" }, "All rooms"), h("option", { value: "den" }, "Den"))));
    expect(q.value).toBe("bed"); // the person is typing: theirs
  });
  test("attributes are set and removed; extra nodes go", () => {
    const p = h("div", {}, h("span", { class: "a", hidden: "" }, "1"), h("span", {}, "2"));
    morphChildren(p, h("div", {}, h("span", { class: "b" }, "1")));
    expect(p.kids.length).toBe(1);
    expect(p.kids[0]!.attributes).toEqual([{ name: "class", value: "b" }]);
  });
  test("data-keep (the sheet's <dialog>) is never touched by a redraw", () => {
    const d = h("dialog", { class: "sheet", "data-keep": "", open: "" }, h("div", {}, "sheet content"));
    const p = h("div", {}, d);
    morphChildren(p, h("div", {}, h("dialog", { class: "sheet", "data-keep": "" })));
    expect(p.kids[0]).toBe(d);
    expect(d.hasAttribute("open")).toBe(true);
    expect(d.text).toBe("sheet content");
  });
  test("the result count (a live region) keeps its node, so its new text is announced", () => {
    const st = h("div", { class: "res", role: "status" }, "12 events");
    const p = h("div", {}, st);
    morphChildren(p, h("div", {}, h("div", { class: "res", role: "status" }, "3 events")));
    expect(p.kids[0]).toBe(st);
    expect(st.text).toBe("3 events");
  });
});
