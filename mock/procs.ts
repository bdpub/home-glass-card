// Nothing left running: every headless Chrome the mock tool starts gets its own process group and its own temporary
// profile under STATE, is recorded in STATE/chrome.pids ("<pgid> <driver pid>"), and is killed with its whole group
// when the render ends, fails or is interrupted. teardown() kills whatever a previous run left; verify() checks with
// ps and lsof that no process of the tool and no listening port remains.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

export const STATE = join(process.env.MOCK_STATE_DIR || tmpdir(), `hgc-mock-${userInfo().uid}`);
const PIDS = join(STATE, "chrome.pids");
export const PROFILE_PREFIX = join(STATE, "chrome-"); // every Chrome of ours carries --user-data-dir=<this>…

export function stateDir() {
  mkdirSync(STATE, { recursive: true, mode: 0o700 });
  return STATE;
}

interface Entry { pgid: number; owner: number }
function entries(): Entry[] {
  if (!existsSync(PIDS)) return [];
  return readFileSync(PIDS, "utf8").split("\n").map((l) => l.trim().split(/\s+/).map(Number))
    .filter(([g]) => g > 1).map(([pgid, owner]) => ({ pgid, owner: owner || 0 }));
}
export function track(pgid: number) {
  stateDir();
  appendFileSync(PIDS, `${pgid} ${process.pid}\n`);
}
export function untrack(pgid: number) {
  const rest = entries().filter((e) => e.pgid !== pgid);
  if (existsSync(PIDS)) writeFileSync(PIDS, rest.map((e) => `${e.pgid} ${e.owner}\n`).join(""));
}

const alive = (pid: number) => {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

export interface Proc { pid: number; pgid: number; command: string }
export function ps(): Proc[] {
  const r = spawnSync("ps", ["-A", "-ww", "-o", "pid=,pgid=,command="], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("ps failed: " + r.stderr);
  return r.stdout.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m) => !!m)
    .map((m) => ({ pid: Number(m![1]), pgid: Number(m![2]), command: m![3] }));
}

/**
 * Processes that belong to the tool: a Chrome process that names one of our profiles (the browser, and its crash
 * handler, which runs in a group of its own), or one in a recorded group (helpers). The Chrome test keeps a reused
 * group number from ever matching someone else's processes.
 */
function ours(list: Proc[], groups: Set<number>) {
  return list.filter((p) => p.pid !== process.pid &&
    /chrom/i.test(p.command) && (p.command.includes(PROFILE_PREFIX) || groups.has(p.pgid)));
}

/** Kill one process group: TERM, a short wait, then KILL; returns when it is empty (or after ~3 s). */
export async function killGroup(pgid: number) {
  for (const sig of ["SIGTERM", "SIGKILL"] as const) {
    try { process.kill(-pgid, sig); } catch { /* already gone */ }
    for (let i = 0; i < 15; i++) {
      if (!ps().some((p) => p.pgid === pgid)) return;
      await Bun.sleep(100);
    }
  }
}
/** The same, synchronously, for process exit handlers (no waiting possible there). */
export function killGroupNow(pgid: number) {
  try { process.kill(-pgid, "SIGKILL"); } catch { /* gone */ }
}

interface Listener { pid: number; command: string; name: string }
function listeners(): Listener[] | undefined {
  const r = spawnSync("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"], { encoding: "utf8" });
  if (r.error) return undefined; // no lsof
  const out: Listener[] = [];
  let pid = 0, command = "";
  for (const l of r.stdout.split("\n")) {
    if (l[0] === "p") pid = Number(l.slice(1));
    else if (l[0] === "c") command = l.slice(1);
    else if (l[0] === "n") out.push({ pid, command, name: l.slice(1) });
  }
  return out;
}

export interface Check { ok: boolean; lines: string[] }
/**
 * No process of the tool and no port it listens on. Groups whose driver is still running (another render in
 * progress) are reported but not counted, unless `all`. Other listeners from Bun, Python, Node or Chrome are listed as
 * warnings: not the tool's, but exactly what the "Nothing left running" rule is about.
 */
export function verify(all = false): Check {
  const lines: string[] = [];
  const list = ps();
  const busy = new Set(entries().filter((e) => !all && e.owner !== process.pid && alive(e.owner)).map((e) => e.pgid));
  const groups = new Set(entries().map((e) => e.pgid));
  const mine = ours(list, groups);
  const left = mine.filter((p) => !busy.has(p.pgid));
  for (const p of mine.filter((p) => busy.has(p.pgid))) lines.push(`note: another render in progress: pid ${p.pid}`);
  for (const p of left) lines.push(`LEFT RUNNING: pid ${p.pid} (group ${p.pgid}) ${p.command.slice(0, 160)}`);
  const ls = listeners();
  let portsOk = true;
  if (!ls) {
    lines.push("FAILED: lsof not found, cannot check listening ports");
    portsOk = false;
  } else {
    const pids = new Set(mine.map((p) => p.pid));
    for (const l of ls) {
      if (pids.has(l.pid) && !busy.has(list.find((p) => p.pid === l.pid)?.pgid ?? -1)) {
        lines.push(`LISTENING: ${l.command} pid ${l.pid} on ${l.name}`);
        portsOk = false;
      } else if (/chrom|bun|python|node/i.test(l.command)) lines.push(`warning (not the tool's): ${l.command} pid ${l.pid} listening on ${l.name}`);
    }
  }
  const ok = left.length === 0 && portsOk;
  lines.push(ok ? "verified: no headless Chrome of the mock tool and no listening port left" : "NOT CLEAN: see above");
  return { ok, lines };
}

/**
 * Kill everything a previous run left (recorded groups and any Chrome with one of our profiles), remove the temporary
 * profiles and run folders, then verify. `stale`: spare renders whose driver is still running (the wrapper's trap
 * after a failed render uses this, so it never stops someone else's render).
 */
export async function teardown(stale = false): Promise<Check> {
  const killed: string[] = [];
  const live = new Set(stale ? entries().filter((e) => e.owner !== process.pid && alive(e.owner)).map((e) => e.pgid) : []);
  const list = ps();
  // only groups that hold one of our Chrome processes (never a recorded number since reused by something else)
  const groups = new Set(ours(list, new Set(entries().map((e) => e.pgid))).map((p) => p.pgid));
  for (const g of groups) {
    if (g === process.pid || g <= 1 || live.has(g)) continue;
    killed.push(String(g));
    await killGroup(g);
  }
  const keep = list.filter((p) => live.has(p.pgid)).map((p) => p.command).join("\n");
  if (existsSync(STATE)) {
    for (const f of readdirSync(STATE))
      if (/^chrome-/.test(f) ? !keep.includes(join(STATE, f)) : /^run-/.test(f) && !live.size) rmSync(join(STATE, f), { recursive: true, force: true });
    const rest = entries().filter((e) => live.has(e.pgid));
    if (rest.length) writeFileSync(PIDS, rest.map((e) => `${e.pgid} ${e.owner}\n`).join(""));
    else rmSync(PIDS, { force: true });
  }
  const c = verify(!stale);
  c.lines.unshift(killed.length ? `killed process groups: ${killed.join(", ")}` : "nothing of the mock tool was running");
  return c;
}

/** After a render: anything still naming this profile (the crash handler lives in a group of its own). */
export async function killProfile(profile: string) {
  const left = () => ps().filter((p) => p.pid !== process.pid && p.command.includes(profile) && /chrom/i.test(p.command));
  for (const p of left()) { try { process.kill(p.pid, "SIGTERM"); } catch { /* gone */ } }
  for (let i = 0; i < 15 && left().length; i++) await Bun.sleep(100);
  for (const p of left()) { try { process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } }
}
