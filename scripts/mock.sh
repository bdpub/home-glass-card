#!/bin/bash
# Mockups of this card through ha-mockup (github.com/bdpub/ha-mockup, a dev dependency): README "Mockups".
#   scripts/mock.sh up                                   start the mockup container with this card mounted read-only
#   scripts/mock.sh activity --variants today,quiet-routine     render (in the container; --local: this Mac's Chrome)
#   scripts/mock.sh status | down | list
# HA_MOCKUP=/path/to/ha-mockup uses a checkout instead of node_modules/ha-mockup.
set -eu
repo="$(cd "$(dirname "$0")/.." && pwd)"
tool="${HA_MOCKUP:-$repo/node_modules/ha-mockup}"
if [ ! -f "$tool/bin/ha-mockup.ts" ]; then
  (cd "$repo" && bun install --frozen-lockfile >/dev/null)
fi
cd "$repo"
case "${1:-}" in
  up) shift; set -- up --project "glass=$repo" "$@" ;;
  ""|-h|--help|down|status|render|list|mcp|teardown|fetch-icons) ;;
  *) set -- render "$@" ;;
esac
# a local render needs the project; a container render needs the project's name
case " $* " in
  *" render "*" --local "*|*" list "*" --local "*) set -- "$@" --project "$repo" ;;
  *" render "*|*" list "*) set -- "$@" --project glass ;;
esac
exec bun "$tool/bin/ha-mockup.ts" "$@"
