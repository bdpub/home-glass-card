# Home Glass Card

Two layouts, one principle: **overview first, details on demand**, with the dark-cockpit rule
(normal is quiet; only problems surface, in amber or red, never by color alone).

## `layout: home` — the Home screen

A Status panel in a fixed slot: **"All OK"** when nothing needs you, otherwise problems as an
aligned table, one per line, grouped ▲ Warning / ● Caution / ◌ Offline:

```
2 warnings, 3 cautions, 1 offline
▲ Warning
  Bedroom        VOC            260
  Andrew's Room  PM2.5          41 µg/m³
● Caution
  Bedroom        CO₂            950 ppm
                 Filter         6 % left
  Andrew's Room  Humidity high  68 %
◌ Offline
  Living Room    PM2.5          no data
```

Then one line per room (temperature largest; tap opens the room), then tiles for Lights (how many
on; tap for which), Sunset (runs a script) and Weather (now, plus today's high/low). Long lists cap at
`max_problems` with "+N more" linking to `status_path`.

```yaml
type: custom:home-glass-card
layout: home
status_path: /air-quality          # Status head and "+N more" open this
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
lights:
  path: /my-home/other
  entities: [light.living_room_couch, light.kitchen_kitchen]
weather: weather.home
sunset: script.sunset              # shorthand for the first action tile
actions:                           # more one-tap tiles that run a script
  - name: Adaptive Lighting
    script: script.adaptive_lighting
    description: Reset lights
    icon: mdi:sun-clock-outline
```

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

| Reading | Caution (amber) | Warning (red) |
| --- | --- | --- |
| CO₂ | ≥ 800 ppm | ≥ 1200 ppm |
| PM2.5 | ≥ 12 µg/m³ | ≥ 35 µg/m³ |
| VOC index | ≥ 150 | ≥ 250 |
| Temperature | < 64 or > 78 °F | — |
| Humidity | < 30 or > 65 % | — |

"Air good / moderate / poor" in the header follows CO₂ and PM2.5.

## Build

```sh
bun test
bun run build        # → dist/home-glass-card.js (no dependencies)
```

The card redraws only when one of its own entities (or light/dark mode) changes.
Design: C1 "raised panel" wireframe (4/8/12/16/24 spacing, 4 px baseline, sizes capped to the well width).
