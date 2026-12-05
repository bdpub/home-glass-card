// The repo must work from any folder on any machine: no hard-coded home paths (scripts/check-paths.sh).
import { expect, test } from "bun:test";

test("no hard-coded home paths in the repo", () => {
  const r = Bun.spawnSync(["bash", "scripts/check-paths.sh"], { cwd: `${import.meta.dir}/..` });
  const out = r.stdout.toString() + r.stderr.toString();
  expect(out).toBe("check-paths: ok\n");
  expect(r.exitCode).toBe(0);
});
