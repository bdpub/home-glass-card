# home-glass-card: working notes for Claude

A Home Assistant dashboard card (TypeScript, no framework). Build: `bun run build` → `dist/home-glass-card.js`.
Tests: `bun test` (they must pass before a release). Release: bump `package.json`, tag `vX.Y.Z`, `gh release create
vX.Y.Z dist/home-glass-card.js`. Public repo: no personal data (names, places, addresses) in code, tests or docs.

## Design principles
Shared by all of the owner's projects; one source, imported here (read before any UI change):

@~/src/home-assistant/docs/design-principles.md

## How to check a UI change
1. Render the real build at 390 px in light and dark (a harness page with a fake `hass`; screenshots).
2. Go through the principles above one by one against the screenshots, especially: is the most important fact of
   each row (did it happen?) in words at the start of its main line? Any meaning carried only by a tag, bracket,
   colour, icon or a secondary line? Any legend? Anything that can be taken away?
3. Tests encode the rules that can be checked mechanically (`src/history.test.ts`: status first, in words).
