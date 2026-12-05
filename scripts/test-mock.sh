#!/bin/bash
# Tests the mock tool in Docker (Chromium on Linux): renders a sheet, checks its size, and checks that nothing is
# left running after a render, an interrupt and --teardown. The image builds once; later runs reuse it.
#   scripts/test-mock.sh            in Docker
#   scripts/test-mock.sh --local    with this Mac's Chrome
set -eu
repo="$(cd "$(dirname "$0")/.." && pwd)"
if [ "${1:-}" = "--local" ]; then
  exec bun "$repo/mock/selftest.ts"
fi
image=home-glass-card-mock-test
docker build -q -t "$image" - < "$repo/Dockerfile.test" >/dev/null
# the repo is read-only in the container; the test works on a copy (dist/ is rebuilt there, not here)
exec docker run --rm --init -v "$repo":/src:ro "$image" \
  sh -c 'cp -R /src/. /work && rm -rf /work/mock/out && bun mock/selftest.ts'
