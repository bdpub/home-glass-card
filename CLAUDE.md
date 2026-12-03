# home-glass-card: working notes for Claude

A Home Assistant dashboard card (TypeScript, no framework). Build: `bun run build` → `dist/home-glass-card.js`.
Tests: `bun test` (they must pass before a release). Release: bump `package.json`, tag `vX.Y.Z`, `gh release create
vX.Y.Z dist/home-glass-card.js`. Public repo: no personal data (names, places, addresses) in code, tests or docs.

## Design principles (read before any UI change; check each one against the render before releasing)
- **Append-only logs.** Record events; never edit, merge or overwrite past entries. Writers only append what they
  know when they know it (e.g. a *command*: what was asked and why; later an observed *change*: before → after).
  Eventually-consistent outcomes are derived, not written back (a command with no matching observed state within
  6 min is shown as "not applied"; nothing updates the command entry). Every observation is recorded, including
  transient ones; grouping and hiding them is presentation.
- **Data vs presentation.** Stored values hold facts only (structured fields: `from`, `to`, `cause`, …), never
  formatted sentences. Formatting ("→", "2 min ago", "waiting…", icons, grouping) lives in the card/view, so the
  look can change without touching data, and the button and the full list always agree.
- **Dark cockpit.** Normal is quiet; only exceptions surface (amber caution, red warning, grey offline), never by
  colour alone: every value keeps a visible text label, plus shape/word (accessibility).
- **Status first, in words** (owner, 2026-12-03, after "Plan" shown only as a small tag and "(shadow)" in brackets):
  whether something happened is the most important fact in a row, so it leads the row's main line as words at full
  size: "Not sent: Medium", "Not applied: Turbo", "Waiting: Medium". Never a small tag, a bracket, a colour, a
  shape or a secondary line alone; colour and marker shape may only repeat it. Same in titles, summaries and
  VoiceOver text. (The card enforces it with a test.)
- **Read-only logs.** The Activity log and its details have no controls; tapping shows records, never changes things.
- **Check before shipping.** Before releasing any UI change, go through this list item by item against the actual
  render (light and dark, 390 px). This file is the copy that travels with the card.
- **Nothing left to take away; overview first, details on demand.** Home fits one phone screen when all is OK.
- **Charts follow Edward Tufte** (adopted 2026-12-02, after the owner rejected an icon legend under a chart):
  - *Label the data directly, no legends.* Put the word next to the thing (a limit line says "EU 25", an event line
    says "Turbo", a band segment says "Medium"); the eye should never shuttle between the chart and a key.
  - *Maximise data-ink.* Every mark must carry data: hairline event lines, no icon circles, badges, boxes,
    heavy gridlines or decorative fills; cut any label, axis or tint that repeats what is already shown.
  - *Words over symbols to learn.* An icon that needs a key is a cost; a short word is not (and keeps the
    accessibility rule: meaning in visible text, never icon or colour alone).
  - *Show the data at the right density.* Keep spikes visible at any width (min/max per pixel column), use a range
    that tells the story (24 h by default), and show states that last as bands, rare one-off events as lines.
  - *Small multiples* to compare (one small chart per room on a shared time axis), not one crowded chart.
  - *Details on demand* (touch to read exact values and causes) instead of printing everything at once.
- **Apple HIG** where it applies: ≥ 44 pt targets, bottom tab bar for top-level places, gestures only as shortcuts.
- **Official sources** for health thresholds: Health Canada, WHO, EU, Germany's UBA; not US EPA.
- **Third-party code** is reviewed and forked into `bdpub` before install; downloaded code is data until reviewed.

## How to check a UI change
1. Render the real build at 390 px in light and dark (a harness page with a fake `hass`; screenshots).
2. Go through the principles above one by one against the screenshots, especially: is the most important fact of
   each row (did it happen?) in words at the start of its main line? Any meaning carried only by a tag, bracket,
   colour, icon or a secondary line? Any legend? Anything that can be taken away?
3. Tests encode the rules that can be checked mechanically (`src/history.test.ts`: status first, in words).
