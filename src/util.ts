/** Escape text for HTML. */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Clock time ("10:54 AM" in the viewer's locale): rows and change lines say when, not "N min ago". */
export const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** How long something lasted: "under a minute", "12 min", "1 h", "2 h 5 min", from 48 h "8 days 22 h" (rounded down). */
export function duration(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h >= 48) return h % 24 ? `${Math.floor(h / 24)} days ${h % 24} h` : `${Math.floor(h / 24)} days`;
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
/** The same for VoiceOver, in full words ("min" and "h" are read as letters or "minimum"): "2 hours 5 minutes". */
export function durationSpoken(ms: number): string {
  const n = (x: number, w: string) => `${x} ${w}${x === 1 ? "" : "s"}`;
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "under a minute";
  if (m < 60) return n(m, "minute");
  const h = Math.floor(m / 60);
  if (h >= 48) return [n(Math.floor(h / 24), "day"), h % 24 ? n(h % 24, "hour") : ""].filter(Boolean).join(" ");
  return [n(h, "hour"), m % 60 ? n(m % 60, "minute") : ""].filter(Boolean).join(" ");
}
/** "CO₂" with the subscript drawn from the font's own "2": HA's font lacks U+2082, so iOS borrows a misaligned glyph. */
export const chem = (t: string) => esc(t).replace(/₂/g, `<span class="sub2">2</span>`);
/** Screen readers get a predictable "CO2". */
export const spoken = (t: string) => t.replace(/₂/g, "2");
/** "4:31–4:35 PM" (the period said once), "11:58 AM–12:04 PM". */
export function clockRange(a: number, b: number): string {
  const x = clock(a), y = clock(b);
  const px = x.match(/\s?[AP]M$/i)?.[0], py = y.match(/\s?[AP]M$/i)?.[0];
  return px && px === py ? `${x.slice(0, -px.length)}–${y}` : `${x}–${y}`;
}
