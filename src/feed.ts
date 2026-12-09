// The card's log rows: one `history/stream` subscription (as Home Assistant's history card does), not a re-query of
// 10 days on every new row. The stream sends the window's rows first (from the database, after its pending commit),
// then each new row live from the event bus (batched over 0.35 s: rows written milliseconds apart arrive together),
// so nothing is missed and nothing is guessed. Rows are kept in time order: a live row can arrive before older rows
// of the gap fill around a (re)subscribe. One buffer per log; on reconnect a fresh subscription's first message replaces it; on an error
// the buffer stays and the subscription is retried. Pure (connection and timers are passed in), so it is tested.
import type { RawState } from "./history";

export interface StreamMsg {
  states?: Record<string, RawState[]>;
  start_time?: number; // s
  end_time?: number;
}

const at = (r: RawState) => r.lc ?? r.lu ?? 0;
/** The rows of each log, appended from stream messages; `version` (and each log's own) moves on every change. */
export class LogBuffer {
  rows: Record<string, RawState[]> = {};
  version = 0;
  ver: Record<string, number> = {};
  start?: number; // ms: the window's start (a state dated there began earlier)
  private fresh = true;
  /** A new subscription: its first message replaces what is here (kept until then, so the screen doesn't empty). */
  begin(): void {
    this.fresh = true;
  }
  apply(msg: StreamMsg, entities: string[]): void {
    const st = msg.states ?? {};
    if (this.fresh) {
      this.fresh = false;
      if (typeof msg.start_time === "number") this.start = msg.start_time * 1000;
      for (const e of entities) {
        this.rows[e] = [...(st[e] ?? [])].sort((a, b) => at(a) - at(b));
        this.ver[e] = (this.ver[e] ?? 0) + 1;
      }
    } else
      for (const [e, add] of Object.entries(st)) {
        const rows = (this.rows[e] ??= []);
        let changed = false;
        for (const r of add) {
          // in time order (a stable insert: rows of the same time keep their arrival order); the same row again: once
          let i = rows.length;
          while (i > 0 && at(rows[i - 1]!) > at(r)) i--;
          if (rows.slice(Math.max(0, i - 3), Math.min(rows.length, i + 3)).some((x) => x.s === r.s && at(x) === at(r))) continue;
          rows.splice(i, 0, r);
          changed = true;
        }
        if (changed) this.ver[e] = (this.ver[e] ?? 0) + 1;
      }
    this.version++;
  }
  /** Drop rows older than the window, keeping the last one before it (the state at the window's start). */
  trim(startMs: number): void {
    let any = false;
    for (const [e, rows] of Object.entries(this.rows)) {
      const t = (r: RawState) => (r.lc ?? r.lu ?? 0) * 1000;
      let i = 0;
      while (i + 1 < rows.length && t(rows[i + 1]!) <= startMs) i++;
      if (i > 0) {
        this.rows[e] = rows.slice(i);
        this.ver[e] = (this.ver[e] ?? 0) + 1;
        any = true;
      }
    }
    this.start = startMs;
    if (any) this.version++;
  }
}

/** What the feed needs from Home Assistant's connection. */
export interface FeedConnection {
  subscribeMessage(cb: (msg: StreamMsg) => void, msg: Record<string, unknown>, opts?: { resubscribe?: boolean }): Promise<() => void>;
  addEventListener?(ev: "ready", cb: () => void): void;
  removeEventListener?(ev: "ready", cb: () => void): void;
}
export interface FeedEnv {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

/** One subscription for a set of logs: started, re-started on reconnect, retried on error, stopped on disconnect. */
export class HistoryFeed {
  readonly buf = new LogBuffer();
  private unsub?: Promise<(() => void) | undefined>;
  private retry?: unknown;
  private conn?: FeedConnection;
  private ids: string[] = [];
  private gen = 0;
  constructor(
    private env: FeedEnv,
    private windowMs: number,
    private changed: () => void,
    readonly retryMs = 30_000,
  ) {}
  private onReady = () => this.subscribe(); // the socket came back: a fresh stream, its first message replaces
  /** Start (or keep) the stream for these logs on this connection. */
  start(conn: FeedConnection, ids: string[]): void {
    if (this.conn === conn && this.ids.join("|") === ids.join("|") && this.unsub) return;
    this.stop();
    this.conn = conn;
    this.ids = ids;
    conn.addEventListener?.("ready", this.onReady);
    this.subscribe();
  }
  stop(): void {
    this.env.clearTimeout(this.retry);
    this.retry = undefined;
    this.conn?.removeEventListener?.("ready", this.onReady);
    void this.unsub?.then((u) => u?.());
    this.unsub = undefined;
    this.conn = undefined;
    this.gen++;
  }
  private subscribe(): void {
    const conn = this.conn;
    if (!conn || !this.ids.length) return;
    void this.unsub?.then((u) => u?.());
    this.env.clearTimeout(this.retry);
    const gen = ++this.gen;
    const ids = this.ids;
    this.buf.begin();
    this.unsub = conn
      .subscribeMessage(
        (msg) => {
          if (gen !== this.gen) return; // an older stream's message
          this.buf.apply(msg, ids);
          this.changed();
        },
        {
          type: "history/stream",
          entity_ids: ids,
          start_time: new Date(this.env.now() - this.windowMs).toISOString(),
          include_start_time_state: true,
          significant_changes_only: false,
          minimal_response: true,
          no_attributes: true,
        },
        { resubscribe: false },
      )
      .catch(() => {
        // keep the rows we have; try again later (the socket may be closed while the app is in the background)
        if (gen === this.gen) this.retry = this.env.setTimeout(() => this.subscribe(), this.retryMs);
        return undefined;
      });
  }
  /** The minute tick: drop rows that left the window. */
  trim(): void {
    this.buf.trim(this.env.now() - this.windowMs);
  }
}

/** Ms until the next minute boundary (plus a little, so the new minute has begun). */
export const toNextMinute = (now: number) => 60_000 - (now % 60_000) + 20;

/**
 * One ticker, aligned to the minute (durations like "open for 12 min" never lag); it doesn't run its work while the
 * page is hidden, and ticks at once when it is shown again (iOS resume shows the right times straight away).
 */
export class Ticker {
  private t?: unknown;
  private shown = -1; // the minute last drawn
  constructor(
    private env: FeedEnv & { hidden(): boolean },
    private tick: () => void,
  ) {}
  start(): void {
    this.stop();
    this.shown = Math.floor(this.env.now() / 60_000);
    this.schedule();
  }
  stop(): void {
    this.env.clearTimeout(this.t);
    this.t = undefined;
  }
  private schedule(): void {
    this.t = this.env.setTimeout(() => {
      if (!this.env.hidden()) this.run();
      this.schedule();
    }, toNextMinute(this.env.now()));
  }
  private run(): void {
    this.shown = Math.floor(this.env.now() / 60_000);
    this.tick();
  }
  /**
   * The page is shown again: tick now if the minute moved while it was hidden (timers don't run at all in a
   * backgrounded iOS app), and re-align.
   */
  visible(): void {
    if (this.t === undefined) return;
    if (Math.floor(this.env.now() / 60_000) !== this.shown) this.run();
    this.stop();
    this.schedule();
  }
}

/** Speak a message once: clear the live region, then set the text on the next frame (so a repeat is spoken too). */
export function announce(live: { textContent: string | null }, text: string, nextFrame: (fn: () => void) => void): void {
  live.textContent = "";
  nextFrame(() => {
    live.textContent = text;
  });
}
