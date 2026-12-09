import { describe, expect, test } from "bun:test";
import { homeCss } from "./home-layout";

// #44: at 200 % text Home restructures; it never hides a label (owner rule: restructure instead).
const narrow = homeCss.slice(homeCss.indexOf("@container home (max-width: 300px)"));
const rule = (sel: string) => narrow.match(new RegExp(`\\s${sel.replace(/[.*]/g, (c) => "\\" + c)} \\{([^}]*)\\}`))?.[1] ?? "";

describe("Home at 200 % text (#44): stack, never drop a label", () => {
  test("Home is the container; the narrow layout exists", () => {
    expect(homeCss).toContain(".hm { container: home / inline-size; }");
    expect(narrow.length).toBeGreaterThan(0);
  });
  test("tiles and weather wells go one column (no tile a letter wide)", () => {
    expect(rule(".home")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(rule(".wg")).toContain("grid-template-columns: minmax(0, 1fr)");
  });
  test("a room's name gets its own line and wraps instead of being cut", () => {
    expect(rule(".rn")).toContain("grid-column: 1 / -1");
    expect(rule(".rn")).toContain("white-space: normal");
  });
  test("a panel row stacks; words break only between letters when a word can't fit (CO₂ never letter by letter)", () => {
    expect(rule(".pr")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(narrow).not.toContain("anywhere");
  });
  test("nothing with text is hidden: only empty cells are", () => {
    for (const m of narrow.matchAll(/([^{}]+)\{[^}]*display: none/g)) expect(m[1]!.trim()).toMatch(/^(\.\w+:empty,?\s*)+$/);
  });
});
