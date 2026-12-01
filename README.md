# Home Glass Card

Each room's comfort and air at a glance: big numbers, small labels, one colored dot for the air grade.

```
Living Room                    ● Good
73°F   54%   444ppm
```

Tap a room to open its dashboard view. That's all it does.

## Config

```yaml
type: custom:home-glass-card
rooms:
  - name: Living Room
    temperature: sensor.airgradient_living_room_temperature
    humidity: sensor.airgradient_living_room_humidity
    co2: sensor.airgradient_living_room_carbon_dioxide
    grade: sensor.living_room_air_quality   # Good / Moderate (or Fair) / Poor
    path: /my-home/living-room              # optional: view to open on tap
```

Every field except `name` is optional; leave one out and it isn't shown. Units come from Home Assistant.
Colors and fonts follow your theme (light and dark).

## Build

```sh
bun test
bun run build        # → dist/home-glass-card.js (no dependencies)
```

The card redraws only when one of its own entities changes.
