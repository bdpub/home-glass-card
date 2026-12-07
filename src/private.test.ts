// The repo is public: no personal data in it (scripts/check-private.sh; the denylist lives in the private repo,
// so without it the check is skipped here and the git hooks fail closed instead).
import { expect, test } from "bun:test";

test("no personal data in the repo", () => {
  const r = Bun.spawnSync(["bash", "scripts/check-private.sh", "--all"], { cwd: `${import.meta.dir}/..` });
  const out = r.stdout.toString() + r.stderr.toString();
  expect(out).toMatch(/^check-private: (ok|skipped .*)\n$/);
  expect(r.exitCode).toBe(0);
});
