// Redraw without replacing: the new HTML is compared with what is on screen and only what differs is changed, so a
// node that stays keeps its focus and the VoiceOver cursor (a plain `innerHTML` swap detaches every node).
// No framework: the card stays a plain element (CLAUDE.md). Children are matched by key (`data-key`, else `data-go`,
// else `id`), so a new Activity row at the top moves the others instead of rewriting each in place; unkeyed ones by
// position and tag (a wrapper like an Activity row's <li> takes its first element's key; the same key twice, as
// several window rows that all open the sheet, matches in order). An element with `data-keep` (a <dialog>) is never
// changed once it exists.

/** The little of the DOM this needs (so the tests can run it on a small fake). */
export interface MNode {
  nodeType: number; // 1 element, 3 text, 8 comment
  nodeName: string;
  nodeValue: string | null;
  firstChild: MNode | null;
  nextSibling: MNode | null;
  childNodes: ArrayLike<MNode>;
  insertBefore(n: MNode, ref: MNode | null): unknown;
  removeChild(n: MNode): unknown;
}
interface MElement extends MNode {
  attributes: ArrayLike<{ name: string; value: string }>;
  getAttribute(n: string): string | null;
  setAttribute(n: string, v: string): void;
  removeAttribute(n: string): void;
  hasAttribute(n: string): boolean;
}
const el = (n: MNode): n is MElement => n.nodeType === 1;
const ownKey = (n: MNode): string | null => (el(n) ? n.getAttribute("data-key") || n.getAttribute("data-go") || n.getAttribute("id") || null : null);
/** A wrapper without a key of its own (an Activity row's <li>) takes its first element's key ("^event:…"). */
function keyOf(n: MNode): string | null {
  const k = ownKey(n);
  if (k !== null || !el(n) || n.nodeName.includes("-")) return k; // a custom element's content isn't ours
  let c = n.firstChild;
  while (c && c.nodeType !== 1) c = c.nextSibling;
  const ck = c ? ownKey(c) : null;
  return ck === null ? null : "^" + ck;
}
const same = (a: MNode, b: MNode) => a.nodeType === b.nodeType && a.nodeName === b.nodeName;

/** The node has focus in its document or shadow root (its value is the person's while they type). */
const focused = (n: MNode) => (n as unknown as { getRootNode?: () => { activeElement?: unknown } }).getRootNode?.()?.activeElement === n;
type Form = MNode & { value?: string; checked?: boolean; selected?: boolean };

/** Make `a` look like `b` (attributes, form state, then children); `a` keeps its identity. */
export function patch(a: MNode, b: MNode): void {
  if (!el(a) || !el(b)) {
    if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
    return;
  }
  if (a.hasAttribute("data-keep")) return;
  const want = new Map(Array.from(b.attributes, (x) => [x.name, x.value] as const));
  for (const x of Array.from(a.attributes)) if (!want.has(x.name)) a.removeAttribute(x.name);
  for (const [k, v] of want) if (a.getAttribute(k) !== v) a.setAttribute(k, v);
  // a custom element (<ha-icon>) draws its own content: only its attributes are ours
  if (a.nodeName.includes("-")) return;
  morphChildren(a, b);
  // form state lives in properties, not attributes (once a field is edited, its attribute no longer shows): the
  // field the person is typing in is theirs; everything else follows the new HTML ("Clear filters" empties it)
  const f = a as Form;
  if ((a.nodeName === "INPUT" || a.nodeName === "TEXTAREA") && !focused(a)) {
    const v = b.getAttribute("value") ?? (a.nodeName === "TEXTAREA" ? ((b as Form).value ?? "") : "");
    if (f.value !== v) f.value = v;
    if (a.nodeName === "INPUT" && f.checked !== b.hasAttribute("checked")) f.checked = b.hasAttribute("checked");
  } else if (a.nodeName === "OPTION") {
    if (f.selected !== b.hasAttribute("selected")) f.selected = b.hasAttribute("selected");
  }
}

/** Move a connected node without the remove-and-insert that drops its focus, where the browser can (moveBefore). */
function move(parent: MNode, n: MNode, ref: MNode | null) {
  const p = parent as unknown as { moveBefore?: (n: unknown, r: unknown) => void };
  if (typeof p.moveBefore === "function")
    try {
      p.moveBefore(n, ref);
      return;
    } catch {
      /* not movable here: fall back */
    }
  parent.insertBefore(n, ref);
}

/** The indexes of a longest increasing run (in order) of `xs`: the old nodes that can stay where they are. */
export function lis(xs: number[]): Set<number> {
  const tails: number[] = []; // index into xs of the smallest tail for each length
  const prev = new Array<number>(xs.length).fill(-1);
  for (let i = 0; i < xs.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[tails[mid]!]! < xs[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) keep.add(i);
  return keep;
}

/**
 * Make `from`'s children look like `to`'s. First every new child is matched to an old one (by key, else the next
 * unkeyed old child of the same kind); the old ones left over are removed; then only the matched nodes that are out
 * of order are moved (those in the longest run already in order stay put, so a focused node above or below a change
 * is never touched); new ones are inserted.
 */
export function morphChildren(from: MNode, to: MNode): void {
  const olds = Array.from(from.childNodes);
  const index = new Map(olds.map((n, i) => [n, i] as const));
  const keyed = new Map<string, MNode[]>();
  const unkeyed: MNode[] = [];
  for (const n of olds) {
    const k = keyOf(n);
    if (k !== null) keyed.set(k, [...(keyed.get(k) ?? []), n]);
    else unkeyed.push(n);
  }
  const news = Array.from(to.childNodes);
  const used = new Set<MNode>();
  let u = 0;
  const match = news.map((nt): MNode | null => {
    const k = keyOf(nt);
    if (k !== null) {
      const q = keyed.get(k);
      const m = q?.find((x) => !used.has(x) && same(x, nt));
      if (m) used.add(m);
      return m ?? null;
    }
    for (let j = u; j < unkeyed.length; j++)
      if (!used.has(unkeyed[j]!) && same(unkeyed[j]!, nt)) {
        used.add(unkeyed[j]!);
        u = j + 1;
        return unkeyed[j]!;
      }
    return null;
  });
  for (const n of olds) if (!used.has(n)) from.removeChild(n);
  // the matched old nodes, in the new order, by their old position: the longest increasing run stays where it is
  const pos = match.map((m) => (m ? index.get(m)! : -1));
  const at: number[] = [];
  pos.forEach((p, i) => p >= 0 && at.push(i));
  const stay = new Set([...lis(at.map((i) => pos[i]!))].map((j) => at[j]!));
  let ref: MNode | null = null;
  for (let i = news.length - 1; i >= 0; i--) {
    const m = match[i];
    if (m) {
      if (!stay.has(i)) move(from, m, ref);
      patch(m, news[i]!);
      ref = m;
    } else {
      from.insertBefore(news[i]!, ref);
      ref = news[i]!;
    }
  }
}

/** Browser: redraw an element's content from HTML, keeping what stays the same. */
export function morphInto(target: Element, html: string): void {
  const t = document.createElement("template");
  t.innerHTML = html;
  morphChildren(target as unknown as MNode, t.content as unknown as MNode);
}
/** Browser: make one element look like the single element in `html` (it keeps its identity). */
export function morphElement(target: Element, html: string): void {
  const t = document.createElement("template");
  t.innerHTML = html;
  const b = t.content.firstElementChild;
  if (b) patch(target as unknown as MNode, b as unknown as MNode);
}
