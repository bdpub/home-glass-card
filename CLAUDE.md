# home-glass-card: working notes for Claude

A Home Assistant dashboard card (TypeScript, no framework). Build: `bun run build` → `dist/home-glass-card.js`.
Tests: `bun test` (they must pass before any release). Releases follow the shared release flow (betas while
iterating: bump `package.json` to `X.Y.Z-beta.N`, tag `vX.Y.Z-beta.N`, `gh release create vX.Y.Z-beta.N
dist/home-glass-card.js --prerelease`; the official `vX.Y.Z` when the owner says a batch is right). Public repo: no personal data (names, places, addresses) in code, tests or docs.

## Design principles
Shared by all of the owner's projects; one source, imported here (read before any UI change):

@../home-assistant/docs/design-principles.md

## Render before you build
For any UI change: wireframes → specialist review → **rendered mockups to the owner** → build → screenshot check →
release. Never ASCII sketches for the owner. Mockups are the real build with design variants laid over it, rendered by
ha-mockup (README "Mockups"; its MCP server `render_mockup` returns the same sheet as an image):
1. Write each option as a variant (`mock/variants/<name>.css`, `.json` flags or `.js`), and a scenario if none fits
   (`mock/scenarios/`, made-up names only; real names live outside this repo: `HA_DEV_ROOT=.. scripts/mock.sh up --fixtures ../<private repo>/mock`).
2. `bun run build`, `scripts/mock.sh up`, then `scripts/mock.sh <scenario> --variants today,a,b` → one sheet, light
   and dark side by side; send that PNG.
3. When the round ends (approved, rejected or sent back), `scripts/mock.sh down`. Never start a preview server.
4. After building, render the same scenario with `today` again for the screenshot check below.

## How to check a UI change
1. Render the real build at 390 px in light and dark: `scripts/mock.sh <scenario>` (README "Mockups").
2. Go through the principles above one by one against the screenshots, especially: is the most important fact of
   each row (did it happen?) in words at the start of its main line? Any meaning carried only by a tag, bracket,
   colour, icon or a secondary line? Any legend? Anything that can be taken away?
3. Tests encode the rules that can be checked mechanically (`src/history.test.ts`: status first, in words).
