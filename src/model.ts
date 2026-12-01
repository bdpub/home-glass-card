// Pure data layer: config + Home Assistant states → what to draw. No DOM, so it's testable.

export interface RoomConfig {
  name: string;
  temperature?: string;
  humidity?: string;
  co2?: string;
  grade?: string; // sensor whose state is Good / Moderate / Poor
  path?: string; // dashboard path to open on tap
}

export interface CardConfig {
  rooms: RoomConfig[];
}

export interface EntityState {
  state: string;
  attributes: Record<string, unknown>;
}

export type States = Record<string, EntityState | undefined>;

export type Grade = "good" | "moderate" | "poor" | "unknown";

export interface Reading {
  value: string; // formatted number, or "–" when unavailable
  unit: string;
}

export interface RoomView {
  name: string;
  grade: Grade;
  gradeLabel: string;
  readings: Reading[];
  path?: string;
}

export function validate(config: unknown): CardConfig {
  const c = config as Partial<CardConfig> | undefined;
  if (!c || !Array.isArray(c.rooms) || c.rooms.length === 0) throw new Error("home-glass-card: add at least one entry under `rooms`");
  for (const r of c.rooms) if (!r || typeof r.name !== "string") throw new Error("home-glass-card: every room needs a `name`");
  return c as CardConfig;
}

/** Every entity the card reads, so it can skip redraws when none of them changed. */
export function watched(config: CardConfig): string[] {
  return config.rooms.flatMap((r) => [r.temperature, r.humidity, r.co2, r.grade].filter((e): e is string => !!e));
}

function number(states: States, entity: string | undefined, unitFallback: string): Reading | undefined {
  if (!entity) return undefined;
  const s = states[entity];
  const n = s ? Number.parseFloat(s.state) : Number.NaN;
  const unit = (s?.attributes.unit_of_measurement as string | undefined) ?? unitFallback;
  return { value: Number.isFinite(n) ? String(Math.round(n)) : "–", unit };
}

export function gradeOf(state: string | undefined): Grade {
  switch ((state ?? "").toLowerCase()) {
    case "good":
      return "good";
    case "moderate":
    case "fair":
      return "moderate";
    case "poor":
    case "very poor":
      return "poor";
    default:
      return "unknown";
  }
}

export function view(config: CardConfig, states: States): RoomView[] {
  return config.rooms.map((r) => {
    const gradeState = r.grade ? states[r.grade]?.state : undefined;
    const grade = gradeOf(gradeState);
    const readings = [
      number(states, r.temperature, "°"),
      number(states, r.humidity, "%"),
      number(states, r.co2, "ppm"),
    ].filter((x): x is Reading => !!x);
    return { name: r.name, grade, gradeLabel: grade === "unknown" ? "" : gradeState!, readings, path: r.path };
  });
}
