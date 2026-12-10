# Home Glass Card

Two layouts, one principle: **overview first, details on demand**, with the dark-cockpit rule
(normal is quiet; only problems surface, in amber or red, never by color alone).

## `layout: home` — the Home screen

Dark cockpit: when nothing needs you, there is **no panel at all**; Home starts with the rooms. When something
does (including a sensor or purifier gone offline), it lights up like an annunciator: **one panel per level**,
worst first: red ⚠ Warning, amber ⓘ Caution, grey Offline (icon shape, colour and word all differ, so it never
rests on colour alone). Only the first panel carries the name "Air" and the "Limits ›" hint:

```
┌ ⚠ Air                     Limits › ┐   red
│   Warning                          │
│ Bedroom        CO₂    2100 ppm     │
│ Office         PM2.5  41 µg/m³     │
└────────────────────────────────────┘
┌ ⓘ Caution                          ┐   amber
│ Bedroom        VOC    260          │
│ +2 more        on the Air screen   │
└────────────────────────────────────┘
```

The `max_problems` cap applies worst-first; a level whose rows are all over the cap still gets its panel with
"+N more", so no level disappears from Home.

**Air changes** (a room's `change` sensor, from Air control): a reading that rose sharply sorts first in its panel,
with "up from 130 since 10:54 AM" under it, and the panel's head says what happened after its level: "Caution: VOC
rose sharply in 2 rooms". A rise still under its limits (PM2.5 0 → 12) gets a quiet, unlit panel of its own:
"Within limits: PM2.5 rose sharply in Office". Nothing changed: Home looks exactly as without the sensor.

Counts aren't shown; screen readers hear them ("Air warning: 2 warnings. Show limits and sources").
Every panel's head opens a **Limits crossed** sheet listing every problem (also those behind "+N more"), the limit
crossed and who sets it, each source a full-width link to the standard, plus "Open the Air screen". Problem rows
stay one tap to their room. Every row is at least 44 px tall (Apple HIG), so a long list may scroll. "CO₂" is drawn
with the font's own "2" (HA's font has no subscript glyph) and spoken as "CO2".

Then one line per room (temperature largest; tap opens the room), then tiles for Lights (how many
on; tap for which), Sunset (runs a script) and Weather, full width: now plus today's high/low, then
labelled wind, humidity, pressure and UV index from the weather entity (any it doesn't report are left out). Long lists cap at
`max_problems` with "+N more" linking to `status_path`.

```yaml
type: custom:home-glass-card
layout: home
status_path: /air-quality          # "+N more" and the sheet's last row open this
max_problems: 5
rooms:
  - name: Living Room
    path: /my-home/living-room
    co2: sensor.airgradient_living_room_carbon_dioxide
    pm25: sensor.airgradient_living_room_pm2_5
    temperature: sensor.airgradient_living_room_temperature
    humidity: sensor.airgradient_living_room_humidity
    voc: sensor.airgradient_living_room_voc_index
    purifier: fan.winix_living_room            # unavailable → Offline
    filter_life: sensor.winix_living_room_filter_life   # < 10 % → Caution
    change: sensor.living_room_air_change      # optional: a reading that rose sharply (Air control)
lights:
  path: /my-home/other
  entities: [light.living_room_couch, light.kitchen_kitchen]
weather: weather.home
sunset: script.sunset              # shorthand for the first action tile
activity:                          # optional: Activity button (newest event across logs), above Weather
  name: Activity
  path: /my-home/activity
  logs:
    - {entity: input_text.winix_living_room_log, label: Living Room purifier}
actions:                           # more one-tap tiles that run a script
  - name: Adaptive Lighting
    script: script.adaptive_lighting
    description: Reset lights
    icon: mdi:sun-clock-outline
```

## `layout: nav` — the app's bottom tab bar

A floating, labelled tab bar (iOS-style: icon above a one-word label; the current tab gets a filled icon, bold
label and a pill, plus `aria-current`, never colour alone). Put it in each view's sticky footer (sections views,
HA 2026.3+); the bar itself is pinned to the bottom of the screen (like an iOS tab bar), so scrolling never moves it, while a spacer keeps room for the last cards. Tabs are real links; tapping the current tab scrolls to the top. While the bar is on screen it hides
HA's view tabs in the top row (☰ and ⋮ stay; nothing changes in edit mode); set `hide_tabs: false` where the
dashboard's own tabs should stay.

```yaml
views:
  - path: home
    footer:
      card:
        type: custom:home-glass-card
        layout: nav
        label: My Home
        tabs:
          - {name: Home, icon: mdi:home-outline, active_icon: mdi:home, path: /my-home/home,
             match: [/my-home/living-room, /my-home/bedroom]}   # rooms count as Home
          - {name: Lights, icon: mdi:lightbulb-group-outline, active_icon: mdi:lightbulb-group, path: /my-home/lights}
          - {name: Air, icon: mdi:air-filter, path: /air-quality}
```

The current tab is the longest match of `path` or `match` against the address. Three tabs or fewer make a compact,
centred bar. Hiding HA's tabs relies on HA's internal markup; if a future HA release changes it, the tabs simply
show again.

## `layout: history` — an append-only log in a text helper

Each value written to the helper (an `input_text`, max 255) is one JSON entry; the helper's recorded history is the
log (10 days with HA's default recorder). Entries hold **data only**, everything shown is derived here:

```json
{"t":"cmd","req":"turbo","pm":32,"op":"ge","lim":25,"ref":"EU","by":"pm25_auto","at":1796250000}
{"t":"chg","from":"Auto · Low speed","to":"Manual · Turbo","src":"","at":1796250002}
{"t":"plan","req":"turbo","pm":105,"op":"ge","lim":37.5,"ref":"WHO-IT3","by":"air_control","mode":"shadow","at":1796250010}
{"t":"chg","from":"off","to":100,"src":"outside","scene":"Concentrate","at":1796250020}
{"t":"obs","what":"voc","dir":"up","from":130,"to":485,"since":1796248440,"also":["Living Room"],"at":1796249880}
```

Codes the card words: `req` auto · medium · high · turbo · plasmawave_off · notify (+ `tier`, `lvl`, `all`) · clear,
`"on":1` to turn on too; a reason is a reading (`pm`, `op` ge|lt, `lim`, `ref` EU · WHO · WHO-IT3 · AQHI+, `avg`
1h) or `why` fan_off · plasmawave · night_cap · sensor_offline · alert · normal · voc_burst (with `voc`, `base`) · voc_clear · voc_vent · odor (with `odor`) · odor_clear · odor_cap; `by` pm25_auto ("Purifier speed") · air_control (+
`mode` shadow). Older entries written as text (`"req":"Turbo","why":"PM2.5 …"`) are shown as written.

An **observation** (`obs`) is a reading that rose sharply (`what`: pm25 · co2 · nox · voc; `since` when it was still
at `from`; `also`: other rooms where it rose too): "VOC rose sharply" with "130 → 485 since 10:54 AM, also in Living
Room" under it. It is about the room's air, so the row reads "Air · Bedroom", stands alone and is listed under Show →
Changes, not Purifiers.

A **plan** is what a controller *would* do (e.g. one running in shadow mode): labelled "Plan", never paired.
A **command** (what was asked, why, by whom) is paired with the first **change** observed within 6 minutes after
it ("applied in 2 s"); without one it is labelled *Waiting…*, then *⚠ Not applied*. Writers only ever append.

**Events, read-only.** The log is eventually consistent (Winix's cloud is polled about every 5 min and briefly reports
old states), so every fact is recorded and the card groups them: one row per event. A command owns the decision
behind it (a plan with the same request within 2 min), repeats sent while it settled, every state observed on the
way, and the first observed state that carries it out ("applied in 61 s"). Tapping any row opens a sheet listing
every record behind it with times to the second (Decided, Command sent, Observed … ✓ confirmed). No controls
anywhere in the log.

Lists are a timeline: a band per day ("Today · December 2"), then one row per event on a rail of device icons
(bulb on/off, purifier, ⚠ for problems): **device · room** and the time, what changed ("Low → Sleep speed", "Turned
on · 100%", "Went offline"), why, then who asked · the result. Rows open the event's details. "2 min ago" on buttons; labels, never colour alone.

Changes may store the cause as a code (`src`: user + `who`, automation / script + `name`, ha, outside, winix_auto,
winix_unit, offline, online; optional `scene`) and light levels as numbers (`"to":100`, `"off"`, `"offline"`); the card
words them. Older entries with a text `why` still read the same.

- `mode: log` — the house-wide log: a search field and two labelled menus (**Room**, **Show**: Everything, Problems,
  Lights, Purifiers, Changes, Commands, Plans). Filters live in the URL (`?room=living-room&show=problems&q=turbo`), so other cards can
  link to it already filtered; tapping the current tab in the nav bar clears them.
- `mode: button` — the newest event; tap goes to `path`. With `status` (an entity) it becomes that device's Status
  tile: the current state (`status_content`, like a tile's `state_content`), then why it is so and since when;
  without `path` it is a plain display, not a button.
- `mode: list` — one log (or several merged) by day, newest first.

Several logs: give `logs` instead of `entity`; each has a `room` (the Room filter), a `device` (shown before the
room, e.g. "Front door"), a `type` (`light`, `purifier`: the Show menu filters on it) and a `target` (the device's
entity, opened by a tap). Merging is presentation only, and a command pairs only with a change from the same log.

```yaml
type: custom:home-glass-card
layout: history
mode: log
logs:
  - {entity: input_text.winix_living_room_log, room: Living Room, device: Purifier, type: purifier, target: fan.winix_living_room}
  - {entity: input_text.light_hallway_front_door_log, room: Hallway, device: Front door, type: light, target: light.hallway_front_door}
```

```yaml
type: custom:home-glass-card
layout: history
mode: button
entity: input_text.winix_living_room_log
status: fan.winix_living_room
status_content: [state, preset_mode, airflow]
name: Activity log
path: /my-home/activity?room=living-room
```

On the Home layout, `system: [{name, entity, caution, warning, unit, note}]` watches numbers about Home Assistant
itself (e.g. storage wear): nothing is shown until one reaches `caution`; then a separate "Home Assistant" panel
(never under "Air") says Caution or Warning, the name, the value and the note.

On the Home layout, `activity: {logs, show: problems, problems_path, problem_hours}` draws the Activity button only
while a problem is unresolved (a command not applied, a device offline; default within 24 h).

**Rows stand out by what they mean** (v0.25.0-beta.1, squint test). *Prominent:* an air rise past a limit, led by its
level as on Home ("Caution: VOC rose sharply", Home's marker, the numbers in primary text; "Warning:" for CO₂ / PM2.5
past their warning level), a command not applied or still waiting, a purifier going offline. The level comes from the
same pinned thresholds as Home, applied to the reading the rise reached, and stays on the row (it's history).
*Standard:* a rise within limits ("Within limits: PM2.5 rose sharply", no colour), our commands, a person's change to a
purifier. *Quiet:* Winix Auto's own speed changes, lights, back online, "VOC back down" and plans: a small dot, what
happened with its time, then place · cause in secondary text (the cause's source detail, e.g. "Hue app, Apple Home or
Siri", is in the details sheet). VoiceOver hears every row's full sentence, a level first ("Caution: Air, Bedroom. …").

**Windows** (v0.26.0-beta.1, the window buttons). A record of which windows are open, kept by people; nothing moves
a window. `windows: {items: [{id, entity, log, name, label, room}], fix}` on the Home layout: `entity` is the window's
helper (`input_boolean`, on = open), `log` its log (an `input_text` with `t:"win"` rows), `name` the short name (tile),
`label` the full one (sheet, stories), `room` the room it airs; `fix` the script for corrections and undo (default
`script.window_fix`, called with `{window: <id>, fix: found_open | found_closed | closed_now | already_open |
already_closed | undo}`, and for undo `of`: the `at` of the row it takes back, exactly as the row has it). A change says "Saving…" until
the rows it writes are in the log; then "Recorded" and Undo. Undo takes back every row the change wrote, newest
first, one undo each: "It was open, and I closed it just now" writes two rows, so its Undo sends two. Home always shows a plain **Windows** tile: "All closed" beside Lights; full width above
Lights when one is open ("Living room open for 12 min", "… for at least 40 min" when it was found open, "All three
open, the longest for 40 min", "open since Sun 2:07 PM" after a day, "Not known"). Its sheet has one row per window: the
name, the state, the last change ("Opened 2:07 PM · Apple Home", "Found open 1:39 PM · opened after 11:02 AM, time not
known") and a **Closed | Open** switch (the current part filled, bold, checked; tapping the other calls
`input_boolean.turn_on` / `turn_off`, never toggle): "Saving…", then "Recorded" with Undo ("Not saved: try again" after
10 s). "Something not right? Fix the record ›" slides a card in over the sheet: which window, then what you found
("It's open", "It was open, and I closed it just now", "It was already closed before the last change"; no time
estimates), then "Recorded: … · Undo". Rows: `{"t":"win","to":"open"|"closed","how":"now"|"found"|"undo","nb":…,
"of":…,"by":"user"|"automation"|"script"|"ha"|"apple_home","who":…,"name":…,"at":…}` (outdoor fields `ot`, `ws`, `wb`,
`opm` may follow); an undo and the row it takes back drop out. The left-open push's `{"t":"nudge","why":…,"min":…}` is
a quiet "Reminder sent: Living room window open 30 min" row, never a window change; `t:"start"` rows are no rows. In the
Activity log (a log with `type: window`, `device` e.g. "Living room window") they are quiet rows ("Living room window
opened / Living Room · Apple Home", "closed · open 17 min", "found open", "Recorded by mistake") with a Show: Windows
filter; a purifier's story gets the steps of the windows in its room, and a found one adds "A window may have been open
during this: it wasn't recorded."

**Outside air** (v0.26.0-beta.2, #51). Facts only, no advice: a panel on Home while the outdoor PM2.5 is at Caution
or Warning, or its readings are missing; nothing at `ok` or `unknown`. `outdoor: {name, level, average, latest, log,
source}` on the Home layout: `level` is the one sensor that owns the level (its state: `ok | unknown | caution | warning | missing`,
hysteresis included; no attributes needed), `average` the 30-minute average sensor, `latest` the source sensor (the
latest reading), `log` the level log (an `input_text` with
`{"t":"lvl","from":…,"to":…,"avg":…,"now":…,"at":…}` rows; `missing` adds `"why"`, `"last"`), `source` the source in
words for the Limits sheet (keep it in your own config). The panel (v0.26.0-beta.3 words): "Caution: PM2.5 above 15, the
WHO 24-hour guideline value" / "Warning: PM2.5 above 25, the EU daily limit value"; the row "Outside · PM2.5, 30-min average · 18 µg/m³" with "latest 21 ·
average above 15 since 9:31 AM" (since the run of Caution-or-higher rows began; "at Warning since …" while the level
is held under its limit); a row per window recorded open in the window buttons' words ("Open for at least 22 min ·
found open 9:57 AM"), or "Windows · All recorded closed"; "Inside · PM2.5 within limits · 8 µg/m³ / highest: <room>"
while every room is within limits. Missing: grey, "Outdoor reading missing since 9:12 AM" (the `last` of the log's newest row, when it is
the one to `missing`; else no time), the window rows, no number. Order: by level, indoor first at the same level; the grey panel below every indoor panel. The head opens
the Limits sheet: WHO 24-hour guideline 15, EU daily limit 25 (Directive 2024/2881, from 2030), each applied here to a
30-minute average. Activity (a log with `type: outdoor`, room e.g. "Outside"): quiet rows "Caution: PM2.5 above 15, the
WHO 24-hour guideline value · 30-min average 16", "Back within limits · 30-min average 13", "Outdoor reading missing since …"; the
left-open push's `why: smoky` reads "Outdoor PM2.5 above 25, the EU daily limit value · 30-min average 26" (with the nudge
row's `avg`). VoiceOver hears the level first and one spoken form ("PM 2.5", "30-minute", minutes).

A level sensor that is `unavailable` for 5 min, or gone, is never read as "fine": a grey "Outdoor level not known
(since …)" panel with the window rows. "Inside · PM2.5 within limits" only while every room's PM2.5 has a value.

**How the card updates** (v0.26.0-beta.3). The logs' rows come from one `history/stream` subscription (as Home
Assistant's history card), not a re-query: rows written milliseconds apart arrive together once the recorder has
committed them; on reconnect (the app back from the background) a fresh stream replaces the rows, which stay on
screen meanwhile; on an error they are kept and the stream retried. Each row is parsed once. Redraws change only what
differs (no `innerHTML` swap), so focus and the VoiceOver cursor stay; the open Windows sheet redraws only when its own
helpers, logs or state change. One ticker, aligned to the minute, paused while the page is hidden, ticks at once when
it is shown again. An announcement is spoken once (cleared, then set on the next frame, so a repeat is spoken too). A
correction says "Recorded" once Home Assistant has run the script; Undo appears when its rows arrive.

**The story behind a row** (v0.25.0-beta.4). Tapping a purifier's row (or an air row) opens the whole episode it
belongs to, oldest first, the tapped step marked "This row". A story belongs to one purifier: it starts at its first
row away from Auto (a decision, a command, a person's change), or earlier at the start of an air rise on the purifier's
monitor (`monitor:` on its log, else its own room) that overlaps it; it ends when the purifier reports Auto again and no
rise is open on that monitor ("Ended after 30 min: PM2.5 rose to 16, High not applied, …"), when a person takes over
(their change starts the next story), when the purifier goes offline or is switched off, or after 12 h. The title is the
tapped row's status; the place and the story's status stay pinned while the steps scroll. Steps: Air rose (at the
rise's start, "noticed at …") · Air control chose / would have chosen (shadow plans quiet) · Command sent (with "Home
Assistant showed High at once" for the echo) · Purifier reported · No report · Person changed · Air back down;
gaps say what they follow ("13 min after the air rose"). Today's rows carry no ids, so the sheet says once: "Linked by
time, not by record." Air control's later fields are used when present: `cid` (a command and its rows, and Winix's
servers from a `trc` row: a grey line, or its own step when slow, failed or missing), `st`, `n` ("Resent: Medium, 2nd
try"), `opt` / `state_source`, and `start` rows (Details: the versions that ran; a change during the story is a step).
Three or more Winix Auto changes fold into one line with "Show all 4". Details (closed) holds every row as recorded,
its ids and time to the millisecond. A row outside any story keeps its records sheet.

**The echo never confirms** (#32, v0.25.0-beta.4, list and sheet together). The state Home Assistant shows at once
after a command (a change with an empty cause within 2 s, or one marked `opt` / `state_source: optimistic`) isn't the
purifier's report: a command is applied only by a report that carries it out. A command's window ends 6 min after its
last send or at the log's next command, whichever comes first; a change that echoes any command is an echo. A `conf`
row (`{"t":"conf","to":"Manual · Medium speed"}`: the purifier confirming the state Home Assistant assumed) carrying it
out applies it ("Purifier confirmed: Medium" in the story; never a row of its own). Air control's own sends assume no
state, so the first change after them is a report. Without any of these it reads "Not confirmed: Medium" (quiet, not
red: the records can't say it failed); with a report of something else, "Not applied: High". After a resend: "applied
on the 2nd try". A restart's restored copy of a log's last row (the same text again) is skipped.

**Air control and its watchdog** (v0.25.0-beta.3). The watchdog taking a room over (`by: "watchdog"`,
`why: "watchdog"`) is a prominent row with Home's amber Caution marker: "Fallback: Auto · Air control stopped
responding · Air control watchdog · applied in 4 s" ("Not applied: Auto" in red if the purifier didn't follow). It is a
problem (Problems filter, Home's Activity button) until Air control writes again for that room (any plan or command,
within 24 h); its sheet says "Air control back in charge at 3:40 PM". Air control's own commands (`by: "air_control"`)
read like any command, from "Air control". An active plan it didn't send says why on its quiet "Not sent" line
(`held`: a person's change, held until …; hourly limit, until …; too soon after the last change; purifier offline;
waiting for the purifier's report); one held as `satisfied` (the purifier already does it) isn't shown.

**Runs** (v0.25.0-beta.2): Winix Auto's own speed changes on one purifier, each within 15 min of the one before and
all within 60 min on one day, are one quiet row at the newest change: "Low → Medium → High speed / Purifier · Kitchen ·
Winix Auto (odor) · 2 changes from 4:31 PM" (from 5 speeds on, or ending where it began: "4 speed changes, ended on
Medium"). A command, a person's change, offline / online, or a Caution / Warning air row for the room whose air the
purifier follows (`monitor:` on its log, else its own room) ends a run; other rows don't. A flip back within 60 s
belongs to the run but isn't counted. Search and filters match a run when any of its changes matches. Its sheet lists
every change ("2 changes by Winix Auto (odor), 4:31–4:35 PM"; flips marked "not counted").

**How long the previous state lasted** (v0.24.0-beta.4, purifier logs only): tapping a change or command row opens its
details sheet, whose header says it directly under the place line: "Was High for 12 min, since 3:27 PM" ("since
yesterday 11:40 PM"; VoiceOver: "12 minutes"). Rows stay as they were: what happened and why (owner: the line was
getting crowded). It's worked out from the log's own times (nothing is stored), before any Room, Show or search filter.
Only the field that changed is named ("Was High", "Was Auto", "Was Auto, Low speed"); a command's sheet names the
field the command asked for. No duration when the start isn't in the loaded log, after a gap, under a minute, or for
the state that's still going. A flip back to the same state within 60 s, and a return to the same state after at most
`RESTORE_MS` (15 min) offline (a restart), count as one stretch; grey notes under the record say so ("Winix briefly
reported Sleep at 3:31 PM", "Includes 3 min offline, 2:10 PM to 2:13 PM"). From 48 h, days ("8 days 22 h"). Lights
have no durations.

## `layout: purifier` — pausing a purifier

v0.27.0-beta.1. **Off, paused**: nothing turns a purifier on until someone chooses Automatic again (vacuuming a vent,
a filter change). One card per purifier, under its room's heading on the Purifiers tab: the status line, status first
("Automatic · Air control runs it", "Automatic · Purifier speed runs it, Air control watching", "Off, paused · 35 min",
"Resuming… Winix can take a few minutes", "Paused, but on: Auto + PlasmaWave since 10:02 AM · Winix app or unit"),
then a two-part switch **Automatic | Off** (the state is the control). A tap says "Saving…" until the helper changes
("Not saved: try again" after 10 s), then "Off, paused" or "Back to automatic" with **Undo** until the next action or
leaving the tab. A purifier switched on at the unit while paused gets **Turn it off again**. A stored Fallback or Off is
named before the tap ("Back to: Fallback (Winix Auto)").

```yaml
type: custom:home-glass-card
layout: purifier
room: den                                  # the slug the scripts take; also the deep link ?room=den
name: Den                                  # "Den purifier" (or `label:` its own name)
fan: fan.den_purifier
mode: input_select.air_control_den         # active | shadow | fallback | off
paused: input_select.purifier_den_paused   # no | off | resuming
resume: input_text.purifier_den_resume     # the mode a resume restores
log: input_text.den_purifier_log           # optional: since when (a restart resets the helpers' own times)
pause_script: script.purifier_pause        # the defaults
resume_script: script.purifier_resume
```

The scripts are started with `script.turn_on` (`variables: {rooms: [<room>]}`; it answers once the run has started,
with the run's context); Turn it off again adds `again: true`; Undo calls the opposite one with `undo_cid`, the
`context.id` Home Assistant returned for the tap's call (the `cid` of that tap's rows), and `undo_of`, the `at` of its
mode row once that row is in the log. Undo rows name the tap by `of_cid` and/or `of`. A
stored `off`, empty or unknown mode resumes as Purifier speed (`shadow`). `all: true` with
`items` (each as above) draws **Back to automatic: all 3** ("both" for two) while two or more are paused, one call
for all. On Home, `purifiers: {path, items}` adds one neutral line while any is paused ("Den purifier off, paused ·
35 min", "3 purifiers off, paused since 9:44 AM"): one paused opens `path?room=<room>` (that row scrolls into view,
focus on its switch), several the top of `path`. Log rows: `{"t":"mode","from":…,"to":…,"why":"pause"|"resume"|"undo"|
"elsewhere"|"","of":…,"by":…,"who":…,"at":…}`; the Activity log shows one row per tap ("Off, paused · applied in 29 s",
"Back to automatic: Air control · on in Auto, applied in 40 s", "Paused and undone"; a tap's cmd and mode rows share
`cid`; "Back to automatic didn't finish" for `why: "not_resumed"`, with "Not resumed: try again" on the tab; "pause ended"
for `why: "elsewhere"`), "On while paused: Auto + PlasmaWave" for a turn-on or mode change during a pause (`chg` rows
with `"paused":1`), "Reminder sent: Den purifier off, paused 1 h" for `{"t":"nudge","why":"paused"}`; a
pause's story runs to its resume ("Paused 1 h 36 min · back to automatic 11:20 AM").

## `layout: rooms` (default) — room detail

Each room as a raised console module. Readings sit in recessed wells: the two that call for action
(CO₂, PM2.5) large, comfort readings (temperature, humidity, VOC) smaller.

**Dark-cockpit rule:** when everything is normal the card is quiet ("Air good", no colors). A reading
that crosses a threshold lights its well amber (caution) or red (warning), goes bold, and the room
shows a Caution / Warning chip. Nothing moves, so rooms stay comparable. Color is never the only
signal: the weight, the chip word and the screen-reader label change too.

Tap a room to open its dashboard view.

## Config

```yaml
type: custom:home-glass-card
rooms:
  - name: Living Room
    co2: sensor.airgradient_living_room_carbon_dioxide
    pm25: sensor.airgradient_living_room_pm2_5
    temperature: sensor.airgradient_living_room_temperature
    humidity: sensor.airgradient_living_room_humidity
    voc: sensor.airgradient_living_room_voc_index
    path: /my-home/living-room   # optional: view to open on tap
```

Every reading is optional; leave one out and its well isn't shown.

## Thresholds

Pinned 2026-12-01 from Health Canada, the WHO, the EU and Germany's UBA (US EPA deliberately not
used). Change them only on purpose.

| Reading | Caution (amber) | Warning (red) | Source |
| --- | --- | --- | --- |
| CO₂ | ≥ 1000 ppm | ≥ 2000 ppm | Health Canada residential limit (2021); UBA indoor guide values |
| PM2.5 | ≥ 15 µg/m³ | ≥ 25 µg/m³ | WHO 2021 24-hour guideline; EU Directive 2024/2881 daily limit |
| VOC index | ≥ 150 | — | Relative to the sensor's own average; no agency limit, so never red |
| Temperature | < 64 °F | — | WHO housing guidelines (18 °C minimum) |
| Temperature | > 78 °F | — | Comfort band (no agency source) |
| Humidity | < 30 or > 50 % | — | Health Canada (mould) |

Humidity is chronic rather than act-now, so it is flagged on its own (underlined on the room line,
amber well on the room card) but never fills the Status panel or raises a room's Caution chip.

"Air good / moderate / poor" in the header follows CO₂ and PM2.5.

## Build

```sh
bun test
bun run build        # → dist/home-glass-card.js (no dependencies)
```

The card redraws only when one of its own entities (or light/dark mode) changes.
Design: C1 "raised panel" wireframe (4/8/12/16/24 spacing, 4 px baseline, sizes capped to the well width).
