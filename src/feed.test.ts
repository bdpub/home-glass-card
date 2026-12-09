import { describe, expect, test } from "bun:test";
import { type FeedConnection, HistoryFeed, LogBuffer, type StreamMsg, Ticker, announce, toNextMinute } from "./feed";
import { parseWinRows, undoTargets } from "./windows";

// Made-up logs (this repo is public).
const W = "input_text.window_den_log";
const O = "input_text.out_log";
const row = (o: object, at: number) => ({ s: JSON.stringify({ t: "win", ...o, at }), lu: at });

/** A fake timer queue and a fake connection (history/stream). */
function env(start = 1_765_300_000_000) {
  let now = start;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let hidden = false;
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => (timers.set(++id, { at: now + ms, fn }), id),
    clearTimeout: (t: unknown) => void timers.delete(t as number),
    hidden: () => hidden,
    setHidden: (h: boolean) => (hidden = h),
    /** Move the clock; run due timers in order. */
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    /** Move the clock without running timers (a backgrounded iOS app). */
    jump(ms: number) {
      now += ms;
    },
    pending: () => timers.size,
  };
}
function conn(fail = false) {
  const subs: { cb: (m: StreamMsg) => void; msg: Record<string, unknown>; opts?: { resubscribe?: boolean }; closed: boolean }[] = [];
  const ready: (() => void)[] = [];
  const c: FeedConnection & { subs: typeof subs; ready: typeof ready; failNext: boolean } = {
    subs,
    ready,
    failNext: fail,
    subscribeMessage(cb, msg, opts) {
      if (c.failNext) {
        c.failNext = false;
        return Promise.reject(new Error("Connection lost"));
      }
      const s = { cb, msg, opts, closed: false };
      subs.push(s);
      return Promise.resolve(() => void (s.closed = true));
    },
    addEventListener: (_e, cb) => void ready.push(cb),
    removeEventListener: (_e, cb) => void ready.splice(ready.indexOf(cb), 1),
  };
  return c;
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the log buffer: what history/stream sends, kept per log", () => {
  test("two rows written ms apart arrive in one message: both are kept (the two-row correction)", () => {
    const b = new LogBuffer();
    b.apply({ states: { [W]: [row({ to: "closed", how: "now", by: "user" }, 100)] }, start_time: 50 }, [W]);
    b.apply({ states: { [W]: [row({ to: "open", how: "found", nb: 100, by: "user" }, 200.412), row({ to: "closed", how: "now", by: "user" }, 200.431)] } }, [W]);
    expect(b.rows[W]!.length).toBe(3);
    expect(b.start).toBe(50_000);
    // Undo names both, newest first, `of` exactly as written
    expect(undoTargets(parseWinRows(b.rows[W]!), 195_000, 2, [b.rows[W]![0]!.s])).toEqual([200.431, 200.412]);
  });
  test("a repeated row (the same text and time) is not kept twice; each log has its own version", () => {
    const b = new LogBuffer();
    b.apply({ states: { [W]: [row({ to: "open" }, 1)], [O]: [] } }, [W, O]);
    const v = b.ver[O];
    b.apply({ states: { [W]: [row({ to: "open" }, 1)] } }, [W, O]);
    expect(b.rows[W]!.length).toBe(1);
    expect(b.ver[O]).toBe(v!);
  });
  test("a new subscription's first message replaces the rows; until then the old ones stay on screen", () => {
    const b = new LogBuffer();
    b.apply({ states: { [W]: [row({ to: "open" }, 1), row({ to: "closed" }, 2)] } }, [W]);
    b.begin();
    expect(b.rows[W]!.length).toBe(2);
    b.apply({ states: { [W]: [row({ to: "closed" }, 2)] } }, [W]);
    expect(b.rows[W]!.length).toBe(1);
  });
  test("rows arriving out of order around a (re)subscribe are kept in time order, a repeat once", () => {
    const b = new LogBuffer();
    b.apply({ states: { [W]: [row({ to: "open" }, 1)] } }, [W]);
    b.apply({ states: { [W]: [row({ to: "closed" }, 10)] } }, [W]); // live, before the gap fill
    b.apply({ states: { [W]: [row({ to: "open" }, 5), row({ to: "closed" }, 8), row({ to: "closed" }, 10)] } }, [W]);
    expect(b.rows[W]!.map((r) => JSON.parse(r.s).at)).toEqual([1, 5, 8, 10]);
    b.begin();
    b.apply({ states: { [W]: [row({ to: "closed" }, 8), row({ to: "open" }, 5)] } }, [W]);
    expect(b.rows[W]!.map((r) => JSON.parse(r.s).at)).toEqual([5, 8]);
  });
  test("trim keeps the last row before the window (the state at its start)", () => {
    const b = new LogBuffer();
    b.apply({ states: { [W]: [row({ to: "open" }, 10), row({ to: "closed" }, 20), row({ to: "open" }, 30)] } }, [W]);
    b.trim(25_000);
    expect(b.rows[W]!.map((r) => JSON.parse(r.s).at)).toEqual([20, 30]);
  });
});

describe("the feed: one subscription; reconnect, error and disconnect", () => {
  test("subscribes once to history/stream for the logs, without HA's own resubscribe", async () => {
    const e = env();
    const c = conn();
    let changed = 0;
    const f = new HistoryFeed(e, 240 * 3600e3, () => changed++);
    f.start(c, [W, O]);
    f.start(c, [W, O]); // the same: nothing new
    await flush();
    expect(c.subs.length).toBe(1);
    expect(c.subs[0]!.msg).toMatchObject({ type: "history/stream", entity_ids: [W, O], include_start_time_state: true, significant_changes_only: false, minimal_response: true, no_attributes: true });
    expect(c.subs[0]!.opts).toEqual({ resubscribe: false });
    c.subs[0]!.cb({ states: { [W]: [row({ to: "open" }, 1)] } });
    expect([changed, f.buf.rows[W]!.length]).toEqual([1, 1]);
  });
  test("reconnect (the app came back): a fresh stream; its first message replaces; the old stream's messages are ignored", async () => {
    const e = env();
    const c = conn();
    const f = new HistoryFeed(e, 3600e3, () => {});
    f.start(c, [W]);
    await flush();
    c.subs[0]!.cb({ states: { [W]: [row({ to: "open" }, 1)] } });
    c.ready.forEach((r) => r());
    await flush();
    expect(c.subs.length).toBe(2);
    expect(c.subs[0]!.closed).toBe(true);
    expect(f.buf.rows[W]!.length).toBe(1); // still on screen
    c.subs[0]!.cb({ states: { [W]: [row({ to: "closed" }, 9)] } }); // late, from the old stream
    expect(f.buf.rows[W]!.length).toBe(1);
    c.subs[1]!.cb({ states: { [W]: [row({ to: "open" }, 1), row({ to: "closed" }, 2)] } });
    expect(f.buf.rows[W]!.length).toBe(2);
  });
  test("an error (the socket closed while the app was in the background) keeps the rows and retries", async () => {
    const e = env();
    const c = conn();
    const f = new HistoryFeed(e, 3600e3, () => {});
    f.start(c, [W]);
    await flush();
    c.subs[0]!.cb({ states: { [W]: [row({ to: "open" }, 1)] } });
    c.failNext = true;
    c.ready.forEach((r) => r());
    await flush();
    expect(f.buf.rows[W]!.length).toBe(1); // kept, never wiped
    e.advance(f.retryMs);
    await flush();
    expect(c.subs.length).toBe(2);
    c.subs[1]!.cb({ states: { [W]: [row({ to: "open" }, 1), row({ to: "closed" }, 2)] } });
    expect(f.buf.rows[W]!.length).toBe(2);
  });
  test("stop (disconnect): unsubscribed, no retry left, no ready listener", async () => {
    const e = env();
    const c = conn(true);
    const f = new HistoryFeed(e, 3600e3, () => {});
    f.start(c, [W]);
    await flush();
    expect(e.pending()).toBe(1); // a retry is waiting
    f.stop();
    expect([e.pending(), c.ready.length]).toEqual([0, 0]);
  });
});

describe("the minute ticker: aligned, quiet while hidden, at once when shown again", () => {
  test("aligned to the minute", () => {
    expect(toNextMinute(60_000 * 5 + 59_000)).toBe(1_020);
    const e = env(60_000 * 100 + 30_000);
    let n = 0;
    new Ticker(e, () => n++).start();
    e.advance(29_000);
    expect(n).toBe(0);
    e.advance(2_000);
    expect(n).toBe(1);
    e.advance(60_000);
    expect(n).toBe(2);
  });
  test("a backgrounded tab: no work while hidden; shown again after the minute moved → one tick at once", () => {
    const e = env(60_000 * 100);
    let n = 0;
    const t = new Ticker(e, () => n++);
    t.start();
    e.setHidden(true);
    e.advance(5 * 60_000);
    expect(n).toBe(0);
    e.setHidden(false);
    t.visible();
    expect(n).toBe(1);
  });
  test("iOS: timers didn't run at all while in the background; shown again → a tick at once", () => {
    const e = env(60_000 * 100);
    let n = 0;
    const t = new Ticker(e, () => n++);
    t.start();
    e.jump(7 * 60_000);
    t.visible();
    expect(n).toBe(1);
    t.visible(); // the same minute: nothing more
    expect(n).toBe(1);
  });
});

describe("announcements: spoken once, a repeat too", () => {
  test("the region is cleared, then the text set on the next frame", () => {
    const live = { textContent: "Not saved: try again" as string | null };
    let frame: (() => void) | undefined;
    announce(live, "Not saved: try again", (fn) => (frame = fn));
    expect(live.textContent).toBe("");
    frame!();
    expect(live.textContent).toBe("Not saved: try again");
  });
});
