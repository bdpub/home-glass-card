// Mock sheets: the real card build, rendered for a scenario (fixture JSON) under design variants (CSS / flag
// overlays), light and dark side by side at 390 px, 2× — one headless Chrome call over file://, no server.
// Usage: scripts/mock.sh (README "Mockups"); this file is the logic, the shell script only adds a trap.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { crop, decode, pngSize } from "./png";
import { PROFILE_PREFIX, killGroup, killGroupNow, killProfile, ps, stateDir, teardown, track, untrack, verify } from "./procs";

const REPO = resolve(dirname(import.meta.path), "..");
const MOCK = join(REPO, "mock");
const W = 390, PAD = 16, GAP = 16, CAP = 44, SCALE = 2;

const USAGE = `usage: scripts/mock.sh <scenario> [options]
       scripts/mock.sh --teardown        kill anything a previous run left, then verify (non-zero if not clean)
       scripts/mock.sh --list            scenarios and variants
options:
  --variants a,b,c   design variants (mock/variants/<name>.css|.json|.js); "today" = the build as is (default)
  --themes light,dark
  --fixtures DIR     look for <scenario>.json (and DIR/variants/) here first, e.g. private fixtures outside the repo
  --out DIR          where the PNGs go (default mock/out)
  --cells            also one PNG per cell (<scenario>-<variant>-<theme>.png)
  --height PX        cell height (default: the scenario's "height", else 844)
  --no-build         use dist/home-glass-card.js as it is
  --keep             keep the generated sheet page (open it in a browser to inspect)
  --timeout S        kill Chrome after S seconds (default 60)
environment: CHROME (browser path), MOCK_CHROME_FLAGS (extra Chrome flags, space-separated)`;

interface Args { scenario?: string; variants: string[]; themes: string[]; fixtures?: string; out: string; cells: boolean; height?: number;
  build: boolean; keep: boolean; timeout: number; teardown: boolean; stale: boolean; list: boolean }

function parse(argv: string[]): Args {
  const a: Args = { variants: ["today"], themes: ["light", "dark"], out: join(MOCK, "out"), cells: false, build: true, keep: false, timeout: 60, teardown: false, stale: false, list: false };
  const val = (i: number) => {
    if (argv[i + 1] === undefined || argv[i + 1].startsWith("--")) die(`${argv[i]} needs a value\n\n${USAGE}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--variants") a.variants = val(i++).split(",").map((s) => s.trim()).filter(Boolean);
    else if (x === "--themes") a.themes = val(i++).split(",").map((s) => s.trim()).filter(Boolean);
    else if (x === "--fixtures") a.fixtures = resolve(val(i++));
    else if (x === "--out") a.out = resolve(val(i++));
    else if (x === "--height") a.height = Number(val(i++));
    else if (x === "--timeout") a.timeout = Number(val(i++));
    else if (x === "--cells") a.cells = true;
    else if (x === "--no-build") a.build = false;
    else if (x === "--keep") a.keep = true;
    else if (x === "--teardown") a.teardown = true;
    else if (x === "--stale") a.stale = true;
    else if (x === "--list") a.list = true;
    else if (x === "-h" || x === "--help") { console.log(USAGE); process.exit(0); }
    else if (x.startsWith("--")) die(`unknown option ${x}\n\n${USAGE}`);
    else if (!a.scenario) a.scenario = x;
    else die(`one scenario at a time (got ${a.scenario} and ${x})`);
  }
  for (const t of a.themes) if (t !== "light" && t !== "dark") die(`theme must be light or dark, not ${t}`);
  if (!(a.timeout > 0)) die("--timeout must be a number of seconds");
  return a;
}

function die(msg: string): never {
  console.error(msg);
  process.exit(2);
}

// ---------- scenarios and variants ----------

const scenarioDirs = (a: Args) => [...(a.fixtures ? [a.fixtures] : []), join(MOCK, "scenarios")];
const variantDirs = (a: Args) => [...(a.fixtures ? [join(a.fixtures, "variants")] : []), join(MOCK, "variants")];

type Json = Record<string, unknown>;
/** <name>.json from the fixture dirs; "extends" merges a base scenario under it (config merged key by key). */
function loadScenario(a: Args, name: string, seen: string[] = []): { file: string; data: Json } {
  if (seen.includes(name)) die(`scenario ${name}: extends loops (${[...seen, name].join(" → ")})`);
  const file = scenarioDirs(a).map((d) => join(d, `${name}.json`)).find(existsSync);
  if (!file) die(`no scenario "${name}" in ${scenarioDirs(a).join(" or ")}`);
  let data: Json;
  try { data = JSON.parse(readFileSync(file, "utf8")); } catch (e) { die(`${file}: ${(e as Error).message}`); }
  if (typeof data.extends === "string") {
    const base = loadScenario(a, data.extends, [...seen, name]).data;
    data = { ...base, ...data, config: { ...(base.config as Json), ...(data.config as Json) } };
    delete data.extends;
  }
  return { file, data };
}

interface Variant { name: string; label: string; css?: string; script?: string; config?: Json; flags?: Json; files: string[] }
/** A variant: <name>.css (into the card's shadow root), <name>.json ({label, config, flags, css}), <name>.js (runs once after the render). */
function loadVariant(a: Args, name: string): Variant {
  const dir = variantDirs(a).find((d) => [".css", ".json", ".js"].some((ext) => existsSync(join(d, name + ext))));
  if (!dir) {
    if (name === "today") return { name, label: "Today", files: [] };
    die(`no variant "${name}" (looked for ${name}.css / .json / .js in ${variantDirs(a).join(" and ")})`);
  }
  const v: Variant = { name, label: name, files: [] };
  const f = (ext: string) => (existsSync(join(dir, name + ext)) ? (v.files.push(join(dir, name + ext)), readFileSync(join(dir, name + ext), "utf8")) : undefined);
  const json = f(".json");
  if (json) {
    let j: Json;
    try { j = JSON.parse(json); } catch (e) { die(`${join(dir, name)}.json: ${(e as Error).message}`); }
    Object.assign(v, { label: j.label ?? name, config: j.config, flags: j.flags, css: j.css });
  }
  const css = f(".css");
  if (css) {
    v.css = [v.css, css].filter(Boolean).join("\n");
    const first = /^\s*\/\*\s*([^\n*]+)/.exec(css); // the first comment line names it
    if (!json && first) v.label = first[1].trim();
  }
  v.script = f(".js");
  return v;
}

function list(a: Args) {
  for (const [what, dirs] of [["scenarios", scenarioDirs(a)], ["variants", variantDirs(a)]] as const) {
    console.log(what + ":");
    for (const d of dirs) {
      if (!existsSync(d)) continue;
      const names = [...new Set(readdirSync(d).filter((f) => /\.(json|css|js)$/.test(f)).map((f) => f.replace(/\.(json|css|js)$/, "")))].sort();
      console.log(`  ${d}: ${names.join(", ") || "(none)"}${what === "variants" ? "  (+ today: the build as is)" : ""}`);
    }
  }
}

// ---------- the sheet page ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

interface Cell { variant: number; theme: string; x: number; y: number }
function sheetHtml(runJs: string, variants: Variant[], themes: string[], h: number, scenario: string): { html: string; cells: Cell[]; width: number; height: number } {
  const cells: Cell[] = [];
  // theme-major: all light cells, then all dark ones, so variants of one theme sit next to each other
  for (const theme of themes) for (let v = 0; v < variants.length; v++) cells.push({ variant: v, theme, x: PAD + cells.length * (W + GAP), y: PAD + CAP });
  const width = PAD * 2 + cells.length * W + (cells.length - 1) * GAP;
  const height = PAD * 2 + CAP + h;
  const harness = pathToFileURL(join(MOCK, "harness.html")).href;
  const figs = cells.map((c) => {
    const v = variants[c.variant];
    const src = `${harness}?run=${encodeURIComponent(runJs)}&v=${c.variant}&theme=${c.theme}`;
    return `<figure class="${c.theme}" style="left:${c.x}px"><figcaption><b>${esc(v.label)}</b> <span>· ${c.theme}</span></figcaption><iframe src="${esc(src)}" style="height:${h}px" title="${esc(v.label + ", " + c.theme)}"></iframe></figure>`;
  });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(scenario)} mock</title><style>
  html, body { margin: 0; } body { width: ${width}px; height: ${height}px; position: relative; overflow: hidden; background: #8a8f94;
    font: 600 17px/24px -apple-system, system-ui, Roboto, "Noto Sans", sans-serif; }
  figure { position: absolute; top: ${PAD}px; margin: 0; width: ${W}px; }
  figcaption { height: ${CAP}px; box-sizing: border-box; padding: 10px 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  figure.light figcaption { background: #fff; color: #212121; } figure.dark figcaption { background: #000; color: #e1e1e1; }
  figcaption span { font-weight: 400; color: #727272; } figure.dark figcaption span { color: #9b9b9b; }
  iframe { display: block; width: ${W}px; border: 0; }
</style></head><body>
${figs.join("\n")}
</body></html>`;
  return { html, cells, width, height };
}

// ---------- Chrome ----------

function findChrome(): string {
  const c = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"];
  for (const p of c) if (p && existsSync(p)) return p;
  for (const n of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]) {
    const r = spawnSync("sh", ["-c", `command -v ${n}`], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  die("no Chrome or Chromium found (set CHROME=/path/to/chrome)");
}

let current: { child: ChildProcess; profile: string } | undefined;
/** Synchronous cleanup for exit, error and signals: kill Chrome's whole group, remove its profile. */
function cleanupNow() {
  if (!current) return;
  killGroupNow(current.child.pid!);
  for (const p of ps()) if (p.command.includes(current.profile) && /chrom/i.test(p.command)) { try { process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } }
  untrack(current.child.pid!);
  rmSync(current.profile, { recursive: true, force: true });
  current = undefined;
}
process.on("exit", cleanupNow);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(sig, () => {
    cleanupNow();
    console.error(`\ninterrupted (${sig}): Chrome stopped, profile removed`);
    process.exit(130);
  });

/** One headless Chrome, in the foreground with a timeout, in its own process group with its own profile. */
async function screenshot(url: string, out: string, width: number, height: number, a: Args) {
  stateDir();
  const profile = mkdtempSync(PROFILE_PREFIX);
  const args = [
    "--headless=new", `--user-data-dir=${profile}`, `--screenshot=${out}`, `--window-size=${width},${height}`,
    `--force-device-scale-factor=${SCALE}`, "--hide-scrollbars", "--allow-file-access-from-files", "--virtual-time-budget=3000",
    "--lang=en-US", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
    "--disable-background-networking", "--disable-component-update", "--disable-default-apps", "--disable-breakpad",
    "--disable-crash-reporter", "--use-mock-keychain", "--password-store=basic", "--mute-audio", ...(process.env.MOCK_CHROME_FLAGS ? process.env.MOCK_CHROME_FLAGS.split(" ") : []),
    ...(process.getuid?.() === 0 || existsSync("/.dockerenv") ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
    url,
  ];
  rmSync(out, { force: true });
  const child = spawn(findChrome(), args, { detached: true, stdio: ["ignore", "ignore", "pipe"] });
  current = { child, profile };
  track(child.pid!);
  let err = "";
  child.stderr!.on("data", (d) => (err += d));
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; killGroupNow(child.pid!); }, a.timeout * 1000);
  const code = await new Promise<number | null>((ok) => child.on("exit", (c) => ok(c)));
  clearTimeout(timer);
  await killGroup(child.pid!); // helpers that outlive the main process
  await killProfile(profile);
  untrack(child.pid!);
  rmSync(profile, { recursive: true, force: true });
  current = undefined;
  if (timedOut) throw new Error(`Chrome took longer than ${a.timeout} s and was killed`);
  if (!existsSync(out)) throw new Error(`Chrome exited (${code}) without a screenshot:\n${err.split("\n").slice(-15).join("\n")}`);
}

// ---------- main ----------

async function main() {
  const a = parse(process.argv.slice(2));
  if (a.teardown) {
    const c = await teardown(a.stale);
    console.log(c.lines.join("\n"));
    process.exit(c.ok ? 0 : 1);
  }
  if (a.list) return list(a);
  if (!a.scenario) die(USAGE);

  const t0 = performance.now();
  const lap = (() => { let t = t0; return () => { const n = performance.now(); const d = n - t; t = n; return `${(d / 1000).toFixed(2)} s`; }; })();
  const times: string[] = [];

  const sc = loadScenario(a, a.scenario);
  const variants = a.variants.map((n) => loadVariant(a, n));
  const h = a.height ?? (typeof sc.data.height === "number" ? sc.data.height : 844);
  if (a.build) {
    const r = spawnSync(process.execPath, ["build", "src/home-glass-card.ts", "--outfile", "dist/home-glass-card.js", "--target", "browser"], { cwd: REPO, encoding: "utf8" });
    if (r.status !== 0) die(`build failed:\n${r.stdout}${r.stderr}`);
    times.push(`build ${lap()}`);
  }
  if (!existsSync(join(REPO, "dist", "home-glass-card.js"))) die("no dist/home-glass-card.js (drop --no-build)");
  missingIcons(sc.data);

  const run = mkdtempSync(join(stateDir(), "run-"));
  try {
    const runJs = join(run, "run.js");
    writeFileSync(runJs, `window.MOCK = ${JSON.stringify({ scenario: sc.data, variants: variants.map(({ files: _, ...v }) => v) })};\n`);
    const sheet = sheetHtml(pathToFileURL(runJs).href, variants, a.themes, h, a.scenario);
    writeFileSync(join(run, "sheet.html"), sheet.html);
    mkdirSync(a.out, { recursive: true });
    const base = a.scenario + (a.variants.join(",") === "today" ? "" : "-" + a.variants.join("-"));
    const png = join(a.out, `${base}.png`);
    times.push(`prepare ${lap()}`);

    await screenshot(pathToFileURL(join(run, "sheet.html")).href, png, sheet.width, sheet.height, a);
    times.push(`chrome ${lap()}`);
    const size = pngSize(png);
    const want = { width: sheet.width * SCALE, height: sheet.height * SCALE };
    if (size.width !== want.width || size.height !== want.height) throw new Error(`sheet is ${size.width}×${size.height}, expected ${want.width}×${want.height}`);

    const outs = [png];
    if (a.cells) {
      const img = decode(png);
      for (const c of sheet.cells) {
        const f = join(a.out, `${a.scenario}-${variants[c.variant].name}-${c.theme}.png`);
        crop(img, c.x * SCALE, c.y * SCALE, W * SCALE, h * SCALE, f);
        outs.push(f);
      }
      times.push(`cells ${lap()}`);
    }

    console.log(`scenario ${a.scenario} (${sc.file})`);
    for (const v of variants) console.log(`variant  ${v.name}: ${v.label}${v.files.length ? ` (${v.files.map((f) => basename(f)).join(", ")})` : ""}`);
    console.log(`sheet    ${sheet.cells.length} cells (${a.themes.join(", ")} × ${variants.length}), ${size.width}×${size.height} px`);
    for (const f of outs) console.log(`wrote    ${f}`);
    if (a.keep) console.log(`kept     ${join(run, "sheet.html")} (remove with scripts/mock.sh --teardown)`);
  } finally {
    if (!a.keep) rmSync(run, { recursive: true, force: true });
  }
  const check = verify();
  times.push(`verify ${lap()}`);
  console.log(check.lines.join("\n"));
  console.log(`timing   ${times.join(" · ")} · total ${((performance.now() - t0) / 1000).toFixed(2)} s`);
  if (!check.ok) process.exit(1);
}

/** Icons the card (or the scenario) uses that mock/icons.js doesn't have: they would render blank. */
function missingIcons(scenario: Json) {
  const have = readFileSync(join(MOCK, "icons.js"), "utf8");
  const used = new Set([...(readFileSync(join(REPO, "dist", "home-glass-card.js"), "utf8") + JSON.stringify(scenario)).matchAll(/mdi:([a-z0-9-]+)/g)].map((m) => m[1]));
  const missing = [...used].filter((n) => !have.includes(`"${n}":`));
  if (missing.length) console.warn(`warning: icons missing from mock/icons.js (shown blank): ${missing.join(", ")} — run: bun mock/icons.ts`);
}

main().catch((e) => {
  cleanupNow();
  console.error("mock: " + ((e as Error).message ?? e));
  const c = verify();
  console.error(c.lines.join("\n"));
  process.exit(1);
});
