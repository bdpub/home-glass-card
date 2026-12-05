#!/bin/bash
# Mock sheets of the real card build: scenario × variants × light/dark in one PNG. No server; one headless Chrome
# call that exits. Logic in mock/mock.ts; this wrapper only guarantees teardown (trap on exit, error, Ctrl-C).
#   scripts/mock.sh activity --variants today,quiet-routine,bold-changes
#   scripts/mock.sh --teardown
# See README "Mockups".
set -u
repo="$(cd "$(dirname "$0")/.." && pwd)"
bun="${BUN:-bun}"

if [ "${1:-}" = "--teardown" ]; then
  exec "$bun" "$repo/mock/mock.ts" --teardown
fi

# a second line of defence: if the driver dies without cleaning up (killed, crashed), kill what it recorded
cleanup() {
  trap - EXIT INT TERM HUP
  if [ -n "${pid:-}" ]; then kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; fi
  # --stale: only what a dead driver left, never another render still running
  "$bun" "$repo/mock/mock.ts" --teardown --stale >/dev/null 2>&1 || "$bun" "$repo/mock/mock.ts" --teardown --stale >&2
}
on_signal() { cleanup; exit 130; }
trap cleanup EXIT
trap on_signal INT TERM HUP

"$bun" "$repo/mock/mock.ts" "$@" &
pid=$!
wait "$pid"
status=$?
pid=""
# success: the driver stopped its own Chrome and verified; only a failure needs the full teardown
if [ "$status" -eq 0 ]; then trap - EXIT; fi
exit "$status"
