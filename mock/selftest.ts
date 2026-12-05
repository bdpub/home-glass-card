// Tests the mock tool itself (not the card): a sheet renders at the expected size, overlays change the render, and
// nothing is left running afterwards — after a normal render, an interrupted one, and a driver killed outright
// (then --teardown). Run in Docker: scripts/test-mock.sh (or locally: bun mock/selftest.ts).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pngSize } from "./png";
import { PROFILE_PREFIX, STATE, ps } from "./procs";

const REPO = resolve(dirname(import.meta.path), "..");
const MOCK_SH = join(REPO, "scripts", "mock.sh");
const out = mkdtempSync(join(tmpdir(), "hgc-mock-test-"));
let failed = 0;
const ok = (cond: unknown, what: string) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failed++;
};

const toolProcs = () => ps().filter((p) => p.command.includes(PROFILE_PREFIX) && /chrom/i.test(p.command));
const listeningChrome = () => {
  const r = spawnSync("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], { encoding: "utf8" });
  return r.stdout.split("\n").filter((l) => /chrom/i.test(l));
};
const leftovers = () => (existsSync(STATE) ? readdirSync(STATE).filter((f) => /^(chrome|run)-/.test(f)) : []);
function clean(when: string) {
  ok(toolProcs().length === 0, `${when}: no Chrome of the tool running`);
  ok(listeningChrome().length === 0, `${when}: no Chrome listening on a port`);
  ok(leftovers().length === 0, `${when}: no temporary profile or run folder left`);
}
const waitFor = async (cond: () => boolean, ms = 15000) => {
  for (let t = 0; t < ms && !cond(); t += 100) await Bun.sleep(100);
  return cond();
};
const exited = (p: ReturnType<typeof spawn>) => new Promise<number | null>((r) => p.on("exit", (c, s) => r(c ?? (s ? 128 : null))));

// 0. start from a clean slate
ok(spawnSync(MOCK_SH, ["--teardown"], { encoding: "utf8" }).status === 0, "--teardown before the tests exits 0");

// 1. a 3-variant × 2-theme sheet, with cells
const t0 = performance.now();
const r = spawnSync(MOCK_SH, ["activity", "--variants", "today,quiet-routine,bold-changes", "--cells", "--out", out], { encoding: "utf8", timeout: 120_000 });
console.log(r.stdout.trim().split("\n").map((l) => "     " + l).join("\n"));
if (r.status !== 0) console.log(r.stderr);
ok(r.status === 0, `render exits 0 (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
const sheet = join(out, "activity-today-quiet-routine-bold-changes.png");
const H = JSON.parse(readFileSync(join(REPO, "mock", "scenarios", "activity.json"), "utf8")).height;
const want = { width: 2 * (16 * 2 + 6 * 390 + 5 * 16), height: 2 * (16 * 2 + 44 + H) };
ok(existsSync(sheet) && JSON.stringify(pngSize(sheet)) === JSON.stringify(want), `sheet is ${want.width}×${want.height}`);
const cell = (v: string, t: string) => join(out, `activity-${v}-${t}.png`);
ok(["today", "quiet-routine", "bold-changes"].every((v) => ["light", "dark"].every((t) => existsSync(cell(v, t)) && pngSize(cell(v, t)).width === 780 && pngSize(cell(v, t)).height === 2 * H)), "6 cells, 780 px wide");
ok(existsSync(cell("today", "light")) && !readFileSync(cell("today", "light")).equals(readFileSync(cell("quiet-routine", "light"))), "a CSS overlay changes the render");
ok(existsSync(cell("today", "light")) && !readFileSync(cell("today", "light")).equals(readFileSync(cell("today", "dark"))), "light and dark differ");
ok(/verified: no headless Chrome/.test(r.stdout), "the render ends with the ps/lsof check");
clean("after a render");

// 2. interrupted mid-render (as Ctrl-C does: the signal reaches the wrapper)
const p2 = spawn(MOCK_SH, ["activity", "--out", out], { stdio: "ignore" });
ok(await waitFor(() => toolProcs().length > 0), "interrupt: Chrome started");
p2.kill("SIGTERM");
const c2 = await exited(p2);
ok(c2 !== 0, `interrupt: the wrapper exits non-zero (${c2})`);
await waitFor(() => toolProcs().length === 0, 5000);
clean("after an interrupt");

// 3. the driver killed outright (no handler runs): Chrome is orphaned until --teardown
const p3 = spawn(process.execPath, [join(REPO, "mock", "mock.ts"), "activity", "--out", out], { stdio: "ignore" });
ok(await waitFor(() => toolProcs().length > 0), "orphan: Chrome started");
p3.kill("SIGKILL");
await exited(p3);
await Bun.sleep(300);
const orphans = toolProcs().length;
console.log(`     ${orphans} Chrome process(es) orphaned by the killed driver`);
const t = spawnSync(MOCK_SH, ["--teardown"], { encoding: "utf8" });
console.log(t.stdout.trim().split("\n").map((l) => "     " + l).join("\n"));
ok(t.status === 0, "--teardown exits 0");
clean("after --teardown");

rmSync(out, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
